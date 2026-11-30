# Remote devices

The Remote devices built-in (`plugins/remote-devices/`, spec `45`, `ADR-0072`) lets agents and the person in the app
control computers and phones that run a device agent. Device agents dial out to the relay; the wire protocol is in
[remote-devices-protocol.md](remote-devices-protocol.md). On by default; with no paired device it adds no tools.

## Where things live

| Piece                            | Path                                                                                                                       |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Wire schemas (device ↔ daemon)   | `packages/protocol/src/remote-devices/wire.ts`                                                                             |
| App RPC schemas                  | `packages/protocol/src/remote-devices/rpc-schemas.ts`                                                                      |
| Relay `device` role, setup codes | `packages/relay/src/cloudflare-adapter.ts` (`MAX_RELAY_DEVICES_PER_SERVER`, `MAX_RELAY_DEVICE_FRAME_BYTES` in `limits.ts`) |
| Routing `dev_` relay sockets     | `packages/server/src/server/bootstrap.ts` → `remote-devices/device-ingress.ts`                                             |
| Engine                           | `plugins/remote-devices/server/service.ts` (sessions, transfers, shells, pairing, registry, audit in sibling files)        |
| `device_*` tools                 | `plugins/remote-devices/server/agent-tools.ts`                                                                             |
| `remote_*` on devices            | `plugins/remote-devices/server/jobs.ts`, consumed by Remote tasks through the `remote-devices.exec` port                   |
| Simulated device agent           | `packages/server/src/server/remote-devices/sim/`                                                                           |
| App (Devices section)            | `plugins/remote-devices/client/` (view logic in `model.ts`, live streams in `live.ts`, push-synced store in `store.ts`)    |

Device sockets never reach the app session protocol: bootstrap secures them in protected Noise mode and hands them to
the ingress, which refuses them (`4006`) while the built-in is off.

## State on disk

`$JAGENTDESK_HOME/remote-devices/`:

- `devices.json` (0600) — paired devices: id, Ed25519 public key, info, owner policy, capabilities, file roots, and
  `disconnectedByHost` after Disconnect. Removing a device deletes its record; its key stops passing admission and its
  socket closes with `4003`.
- `audit.jsonl` — append-only, one line per action: `ts_ms`, `device_id`, `actor` (`agent` / `user` / `owner` /
  `daemon`), `agent_id`, `action`, `ok`, `detail`. Details are paths, button names, sizes, first word of a command —
  never screenshots, typed text, file contents or shell output.
- `jobs.json` (0600) — the newest 200 device jobs (`remote_run` on `device:<id>`): the job record, device, actor and
  device shell id. `jobs/` — transient `remote_run` archives.
- `downloads/` — files the app downloaded from devices.

Screenshots and live frames are never written to disk or logs.

## Lease, consent, Stop

- One agent holds a target at a time. The first `device_*` call takes the lease; others get `Device in use by <agent
title>` (`Agent` when the agent has no title). The lease ends after 2 idle minutes or `device_release`.
- Opening a lease sends `device.session.request`. "Ask me each time" devices answer when the owner decides (≤ 2 min);
  the agent gets `The device owner declined` or `No answer from the device owner` and no command is sent.
- Owner Stop fails every in-flight request of that device's sessions at once and the agent's next call with `The device
owner stopped control`; the call after that asks for consent again.
- The person in the app has a separate session (live view, Take control). Take control only turns their input on; the
  agent keeps its lease and both drive the device (`ADR-0074` §1). Every input step of the person and of the agents
  goes through one queue per target in arrival order (`enqueueInput` in `service.ts`), so a click never lands inside
  someone else's typing. Consent and the sensitive-label card happen before a step joins the queue, so a pending card
  never blocks the person. While the person sent input in the last 5 s, each `device_*` result ends with
  `The user is also controlling this device.`
- Pause agent refuses every agent call on the target with `Paused by the user`, including a step already queued; the
  lease stays. Resume agent lifts it. Only another agent gets `Device in use by <agent title>`.
- Disconnect (`ADR-0074` §5) ends the device's sessions, sets `disconnectedByHost`, and answers the device's admission
  with `device.rejected { reason: "host_disconnected" }` without closing the socket. The device waits on that parked
  socket and does not redial; Reconnect in the app welcomes the parked socket at once, and the owner's Reconnect on
  the device sends `device.reconnect`. An agent from before this answers the rejection by retrying every 30 s, so it
  also stays offline and comes back within 30 s of Reconnect. The pairing stays; Remove forgets the device.
- Presses on controls labelled Send, Pay, Buy, Delete, Transfer, Confirm payment… or the Vietnamese equivalents
  (`plugins/remote-devices/server/sensitive.ts`) raise the JAgentDesk permission card first. Detection needs the UI tree;
  a device without `a11y_tree` cannot be checked by label. `device_shell` and `device_file_push` always ask.

## Agent tools

`device_list`, `device_screenshot`, `device_click`, `device_drag`, `device_type`, `device_key`, `device_scroll`,
`device_tap`, `device_swipe`, `device_long_press`, `device_ui_tree`, `device_tap_element`, `device_open`,
`device_button`, `device_wait_for`, `device_shell`, `device_shell_output`, `device_file_push`, `device_file_pull`,
`device_file_list`, `device_release`. Action tools take `then: "screenshot" | "ui_tree"`.

Coordinates are pixels of the agent's last screenshot (longest edge ≤ 1280). The engine keeps each agent's last
screenshot mapping per device and converts to device pixels; `device_ui_tree` reports boxes in the same image space.

`remote_targets` / `remote_run` / `remote_job_*` (spec 33) list paired desktop devices that allow shell and files as
`device:<id>` targets. A device run packs the snapshot (same secret and source rules) into one tar, pushes it through
the resumable file engine, unpacks with `tar -xf` under `<first file root>/.jagentdesk-jobs/<job id>/src` and runs the
command as a device shell. The app's job cards read device jobs through the same `remote_exec.*` RPCs and
`remote_exec.job_updated` pushes as SSH jobs.

After a daemon restart a running device job keeps following its shell: the device keeps shells and their output across
reconnects, but `device.shell.read` needs a session, so the output is caught up on the next `remote_job_wait` /
`remote_job_output` / job card read under the job's own actor. Opening that session on an "Ask me each time" device
asks the owner again. A job that was still uploading its snapshot fails with
`daemon_restarted`.

## RPCs for the app

Every request is `{ type, requestId, …params }`; every response is `{ type, payload: { requestId, error, …result } }`
with `error: string | null`. Gate the surface on `server_info.features.remoteDevices`. From the client package use
`client.remoteDevices(type, params)`.

| Request                                             | Params                                                                                              | Result                                            | Permission |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------- | ---------- |
| `remote_devices.list`                               | `query?`, `platform?`, `state?`                                                                     | `devices[]`                                       | read       |
| `remote_devices.get`                                | `key`                                                                                               | `device`                                          | read       |
| `remote_devices.remove`                             | `deviceId`                                                                                          | `removed`                                         | manage     |
| `remote_devices.disconnect`                         | `deviceId` (ends all sessions, refused until Reconnect; stays paired)                               | —                                                 | manage     |
| `remote_devices.reconnect`                          | `deviceId` (lets a disconnected device back in)                                                     | —                                                 | manage     |
| `remote_devices.pairing.begin`                      | —                                                                                                   | `offer` (`link` for QR, `setupCode`, `expiresAt`) | manage     |
| `remote_devices.pairing.list`                       | —                                                                                                   | `offers[]`                                        | read       |
| `remote_devices.pairing.approve`                    | `offerId`, `accepted`                                                                               | `offer`                                           | manage     |
| `remote_devices.pairing.cancel`                     | `offerId`                                                                                           | —                                                 | manage     |
| `remote_devices.live.start`                         | `key`, `maxFps?` (≤ 20, older hosts ≤ 4; page 15, grid 0.5)                                         | `streamId`                                        | manage     |
| `remote_devices.live.stop`                          | `key`                                                                                               | —                                                 | manage     |
| `remote_devices.control.take` / `.give_back`        | `key` (the person's input on/off; agents keep working)                                              | —                                                 | manage     |
| `remote_devices.agent.pause` / `.resume`            | `key` (gate on `features.remoteDevicesCoControl`)                                                   | —                                                 | manage     |
| `remote_devices.input`                              | `key`, `action` (device pixels)                                                                     | —                                                 | manage     |
| `remote_devices.button`                             | `key`, `button`                                                                                     | —                                                 | manage     |
| `remote_devices.files.list` / `.mkdir`              | `key`, `path`                                                                                       | `entries[]`, `truncated`                          | manage     |
| `remote_devices.files.upload`                       | `key`, `localPath` (daemon path, e.g. `file.upload.response.file.path`), `remotePath`, `overwrite?` | `transfer`                                        | manage     |
| `remote_devices.files.download`                     | `key`, `remotePath`                                                                                 | `transfer` (`localPath` under `downloads/`)       | manage     |
| `remote_devices.transfers.list`                     | `key?`                                                                                              | `transfers[]`                                     | read       |
| `remote_devices.transfers.cancel`                   | `transferId`                                                                                        | —                                                 | manage     |
| `remote_devices.shell.open`                         | `key`, `cols`, `rows`, `cwd?`                                                                       | `shellId`                                         | manage     |
| `remote_devices.shell.input` / `.resize` / `.close` | `shellId`, …                                                                                        | —                                                 | manage     |
| `remote_devices.activity.list`                      | `key?`, `agentId?`, `limit?`                                                                        | `entries[]` (audit lines, newest first)           | read       |

Pushes: `remote_devices.device.changed { key, device | null }`, `remote_devices.pairing.changed { offer }` (when
`offer.state` is `comparing`, show `offer.code` next to the device's 6 digits and an Approve button),
`remote_devices.transfer.changed { transfer }` (`state`: `running`, `waiting` while the device is offline, `done`,
`failed`, `cancelled`), `remote_devices.activity.appended { entry }`. Only to the session that asked:
`remote_devices.live.frame { key, seq, width, height, sourceWidth, sourceHeight, jpegBase64, capturedAtMs?, stats? }`,
`remote_devices.shell.output { shellId, offset, data }`, `remote_devices.shell.exited`.

A finished download is fetched like any daemon file: `file_download_token_request { cwd: dirname(localPath), path:
localPath }`. Live view and terminals end when the app session closes.

## The app

Tools → **Devices** (`/h/:serverId/remote-devices?device=<key>&tab=<tab>`). The Gumloop sidebar used to label
Simulators "Devices"; that name belongs to this section now and Simulators keep their own title.

- **One live stream per device per session.** The device page (15 fps) and the grid (0.5 fps) share it in `live.ts`;
  it runs at the highest rate asked for and stops with the last viewer. Ask for more than 4 fps only when
  `server_info.features.remoteDevicesLive15` is set: older hosts refuse it. The first input upgrades the person's
  session from `screen` to `screen,input`; the device ends the old session's stream and the daemon restarts it on the
  new session under the same `streamId`.
- **A device reconnect keeps the stream.** The daemon keeps the person's streams and their granted session when the
  device drops, and restarts them under the same `streamId` once the device is back (`remote_device_live_resumed`);
  devices keep granted sessions for 2 minutes, so nobody is asked again (ADR-0074 §4). The client still starts a
  stream again after it has been quiet for three frame intervals (at least 6 s). `remote_device_offline` logs the
  close `code`, `reason`, how long the link was up and how long the device had been silent.
- **Frames to the app are newest-wins** (`server/live-push.ts`). While the session's transport holds more than
  512 KB, the newest frame per device waits and replaces the one before it, so a slow phone or relay path never
  builds a backlog in the daemon or the relay.
- **FPS / latency overlay.** The device page shows the frames received in the last second and the device's ack round
  trip (`stats.rttMs`) in the corner of the view. A device sends nothing while its screen is unchanged, so a second
  without frames reads "Idle", not "0 fps".
- **The device's agent chat is the app's agent pane** (`client/device-chat.tsx`): on desktop a full-height, resizable
  column on the right of the device page while the Screen tab is open (open by default, "Chat" reopens it), on phones
  a sheet. Its header row is the workspace inspector's (64 px in the Gumloop shell, `HEADER_INNER_HEIGHT` otherwise);
  below it is `EmbeddedAgentPaneProvider` + `AgentConversationPanel` with the pane's own composer, and before the
  first send the app's `ComposerDock` with the draft composer. Do not build a composer card of its own here: the user
  checks that its bottom edge lines up with the normal agent chat (850 px at 1440×900, 830 px at 390×844). There is
  no agent picker: the page talks to the device's own agent, created on the first send as `"<device> agent"` with the
  label `jagentdesk.remote-device.key = <device key>`, in its own workspace of the first project (else `~`), with the
  device in its system prompt; the header shows its name and opens the full chat. Every message carries the device
  context line (`client/chat-model.ts`) as a text attachment through the pane's `composerHiddenAttachments`: the
  agent gets it, the user's bubble does not show it (the daemon leaves attachment text out of `user_message`).
  Messages queued while the agent runs are sent later without it; the system prompt still names the device.
- **Typing goes straight into the live view** (`client/keyboard-sink*.tsx`, ADR-0074 §3). A click or tap on the view
  focuses a hidden text field inside it; a muted chip "Typing goes to <device> — click outside to stop" at the bottom
  edge of the view is the only sign (no colored border); focus anywhere else ends it. There is no type box and no capture button. On web, named keys and chords leave from keydown
  (`liveKeyDown`, so Tab, Esc and Enter stay out of the page); printable keys, IME composition and paste land in the
  field and are typed once committed, which is how Vietnamese Telex/VNI arrives as finished letters. Cmd/Ctrl+V is
  never sent as a chord: the browser's paste event delivers the clipboard text. On native the field keeps one space
  and each change is diffed (`textEditToActions`), so Backspace on an "empty" field and IME rewrites ("a" → "â")
  still reach the device. The press that focuses has to call `focus()` inside the gesture or a phone browser keeps
  its keyboard closed; on web the stage's mousedown is cancelled so the click does not move focus first. Phones get
  a keyboard toggle in the view's corner. Typing needs the `input` capability.
- **Input is in device pixels** of the latest frame (`sourceWidth × sourceHeight`). A press that moves less than 6 px
  is a click or tap; a held touch is a long press.
- **Uploads** go through `client.uploadFile` (the daemon stages the file) and then `files.upload` with the staged path.
  `uploadFile` sends the binary frames right behind its JSON request without waiting; on a local socket they can reach
  the daemon's upload store first, so the store holds them (≤ 10 s) until the request registers
  (`packages/server/src/server/file-upload/index.ts`).
- **Downloads** finish in the app's download flow. Electron has no `will-download` handler, so a scripted desktop run
  must intercept the final save or Electron shows its own Save dialog.
- **Shell output** from an agent that runs a pipe instead of a PTY has bare LF line ends; the Shell tab turns them into
  CRLF until the stream shows a CRLF of its own.
- Agent download links follow the host's release (`JAgentDesk-Device-Agent-<version>-<os>-<arch>.*`); a dev build
  (`0.0.0-…`) links to the releases page instead.

## Relay limits for devices

Device sockets have their own budgets so a fleet does not crowd out app clients: 512 devices per server (`4430`
beyond), 12 MiB per frame on a `dev_` connection (`4009`), and 600 connects per IP per minute for device sockets and the
daemon's data sockets for them (app clients keep 60). Each device costs two relay sockets: its own and the daemon's
data socket.

## Testing

The simulated agent (`sim/agent.ts`) pairs from an offer link, keeps its identity in its data folder, and serves a
synthetic 1920 × 1080 "Notes" desktop (text area, Save, a "Pay now" button for the sensitive guard), a sandboxed files
root and `/bin/sh` shells. `dropConnection()` cuts the relay socket; `ownerStop()` presses Stop. `sim/fleet.ts` hosts
several simulated devices in one child process, driven over JSON lines.

To run simulated devices against a daemon by hand (for the app UI):

```bash
cd packages/server
npx tsx scripts/remote-devices-sim.ts --dir /abs/sims --link 'jagentdesk://device-pair#…'      # or --code ABCD-EFGH --relay host:port
npx tsx scripts/remote-devices-sim.ts --dir /abs/sims                                           # reconnect the paired ones
```

`sim/fake-acp-device-agent.mjs` is an ACP agent with no model: configured as a custom ACP provider (`extends: "acp"`,
`command: [node, <abs path>]`) it reads the device context line, then calls `device_screenshot` and `device_open` for
"open <App>" through the daemon's real MCP server, each shown as a tool call. `remote-devices.devcompose.e2e.test.ts`
runs A45.11, A45.13 and A45.14 with it and the simulated device (`JAGENTDESK_A45_14_HOLD_MS` sets the offline hold).

`--ask` answers consent dialogs from the terminal, `--phone` makes a touch device, `--count N` pairs N devices; type
`stop` to press Stop on all of them.

Acceptance against a local relay (port 8973 is free for this; the daemon listens on 6967):

```bash
cd packages/relay && npx wrangler dev --local --ip 127.0.0.1 --port 8973
cd packages/server && JAGENTDESK_REMOTE_DEVICES_RELAY=127.0.0.1:8973 \
  npx vitest run src/server/remote-devices/remote-devices.local.e2e.test.ts --maxWorkers=1
```

`-t "A45.3"` and friends run one criterion. A45.7 runs its fleet in child processes
(`JAGENTDESK_REMOTE_DEVICES_PER_PROCESS`, default 5) with one persistent MCP session per agent and measures three rounds
after a warm-up; `JAGENTDESK_REMOTE_DEVICES_SCALE` sets the fleet size (default 50) and
`JAGENTDESK_REMOTE_DEVICES_METRICS` appends the latency summary to a file. The daemon logs the device round trip alone
as `remote_device_screenshot_timing` and each agent tool catalog build as `agent_tool_catalog_built` (debug); a catalog
built per request instead of once per agent pushed p95 past 2 s. The test writes an isolated `config.json` with usage
sources and real providers off; agents are the fake test clients calling tools over `/mcp/agents`.

The relay must be redeployed (`wrangler deploy` in `packages/relay`) before real device agents can use the `device`
role, setup codes and the device connect budget.
