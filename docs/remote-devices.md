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
- The person in the app has a separate session (live view). Their input is on whenever the device is online and the
  owner allowed the session; the agent keeps its lease and both drive the device (`ADR-0074` §1, `ADR-0082` §1). There
  is no Take control button since v0.12.8; the host still answers `remote_devices.control.take` / `.give_back` from
  older apps. The status chip says "In use by you" from the person's first input until 5 s after the last
  (`userControl` in the device view; `noteUserInput` in `service.ts` announces both edges), next to "In use by
  {{agent}}" when an agent holds the lease. Every input step of the person and of the agents
  goes through one queue per target in arrival order (`enqueueInput` in `service.ts`), so a click never lands inside
  someone else's typing. Consent and the sensitive-label card happen before a step joins the queue, so a pending card
  never blocks the person. A step holds the next one until it is answered or for 1 s after it left (`INPUT_STALL_MS`),
  whichever comes first: the device runs input in arrival order anyway, so a slow or lost answer on a congested link
  never freezes the queue for the 30 s request timeout. A lost answer fails as soon as the device answers a later step
  (ordered requests in `device-link.ts`). While the person sent input in the last 5 s, each `device_*` result ends with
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
  a device without `a11y_tree` cannot be checked by label; no standing approval answers these. `device_shell` and
  `device_file_push` ask unless a [standing approval](remote-approvals.md) covers the device.

## Agent tools

`device_list`, `device_screenshot`, `device_click`, `device_drag`, `device_type`, `device_key`, `device_scroll`,
`device_tap`, `device_swipe`, `device_long_press`, `device_ui_tree`, `device_tap_element`, `device_open`,
`device_button`, `device_wait_for`, `device_shell`, `device_shell_output`, `device_file_push`, `device_file_pull`,
`device_file_list`, `device_release`. Action tools take `then: "screenshot" | "ui_tree"`.

Coordinates are pixels of the agent's last screenshot (longest edge ≤ 1280). The engine keeps each agent's last
screenshot mapping per device and display and converts to device pixels; `device_ui_tree` reports boxes in the same
image space of the primary display.

Multi-monitor computers (`ADR-0082` §3): `device_list` gives `displays` numbered from 1 in the order of the device's
hello, the same numbers as the app's "Display {{n}}". `device_screenshot`, `device_click`, `device_drag`,
`device_scroll` and `device_type` take `display` (that number, the device's display id, or `"all"`); without it the
device uses its primary display. `"all"` is every monitor in one picture at its `x`/`y` from the union's top-left, and
its coordinates are that picture's. Results name the display ("on display 2 (HDMI-1, 1280×1024)"). Resolving lives in
`server/displays.ts`; `"all"` needs the device's `features.allDisplays`, else the agent is told to update the device
agent. The sensitive-label check reads the UI tree of the display the click goes to.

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

| Request                                             | Params                                                                                                                 | Result                                            | Permission |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | ---------- |
| `remote_devices.list`                               | `query?`, `platform?`, `state?`                                                                                        | `devices[]`                                       | read       |
| `remote_devices.get`                                | `key`                                                                                                                  | `device`                                          | read       |
| `remote_devices.remove`                             | `deviceId`                                                                                                             | `removed`                                         | manage     |
| `remote_devices.disconnect`                         | `deviceId` (ends all sessions, refused until Reconnect; stays paired)                                                  | —                                                 | manage     |
| `remote_devices.reconnect`                          | `deviceId` (lets a disconnected device back in)                                                                        | —                                                 | manage     |
| `remote_devices.pairing.begin`                      | —                                                                                                                      | `offer` (`link` for QR, `setupCode`, `expiresAt`) | manage     |
| `remote_devices.pairing.list`                       | —                                                                                                                      | `offers[]`                                        | read       |
| `remote_devices.pairing.approve`                    | `offerId`, `accepted`                                                                                                  | `offer`                                           | manage     |
| `remote_devices.pairing.cancel`                     | `offerId`                                                                                                              | —                                                 | manage     |
| `remote_devices.live.start`                         | `key`, `maxFps?` (page 30 on H.264 / 15 on JPEG, grid 0.5), `codecs?`, `maxKbps?`, `cursor?`, `clipboard?`, `display?` | `streamId`, `codec`                               | manage     |
| `remote_devices.live.stop`                          | `key`                                                                                                                  | —                                                 | manage     |
| `remote_devices.live.keyframe` / `.feedback`        | `key`, `reason?` / the viewer's `fps`, `kbps`, `latencyMs`, `decodeMs`, `rttMs`, `dropped`                             | —                                                 | manage     |
| `remote_devices.clipboard.set` / `.get`             | `key`, `text?` / `key`                                                                                                 | — / `text?`                                       | manage     |
| `remote_devices.control.take` / `.give_back`        | `key` (apps up to v0.12.7; input is always on now)                                                                     | —                                                 | manage     |
| `remote_devices.agent.pause` / `.resume`            | `key` (gate on `features.remoteDevicesCoControl`)                                                                      | —                                                 | manage     |
| `remote_devices.input`                              | `key`, `action` (device pixels), `display?` (watched display id or `"all"`)                                            | —                                                 | manage     |
| `remote_devices.button`                             | `key`, `button`                                                                                                        | —                                                 | manage     |
| `remote_devices.files.list` / `.mkdir`              | `key`, `path`                                                                                                          | `entries[]`, `truncated`                          | manage     |
| `remote_devices.files.upload`                       | `key`, `localPath` (daemon path, e.g. `file.upload.response.file.path`), `remotePath`, `overwrite?`                    | `transfer`                                        | manage     |
| `remote_devices.files.download`                     | `key`, `remotePath`                                                                                                    | `transfer` (`localPath` under `downloads/`)       | manage     |
| `remote_devices.transfers.list`                     | `key?`                                                                                                                 | `transfers[]`                                     | read       |
| `remote_devices.transfers.cancel`                   | `transferId`                                                                                                           | —                                                 | manage     |
| `remote_devices.shell.open`                         | `key`, `cols`, `rows`, `cwd?`                                                                                          | `shellId`                                         | manage     |
| `remote_devices.shell.input` / `.resize` / `.close` | `shellId`, …                                                                                                           | —                                                 | manage     |
| `remote_devices.activity.list`                      | `key?`, `agentId?`, `limit?`                                                                                           | `entries[]` (audit lines, newest first)           | read       |

Pushes: `remote_devices.device.changed { key, device | null }`, `remote_devices.pairing.changed { offer }` (when
`offer.state` is `comparing`, show `offer.code` next to the device's 6 digits and an Approve button),
`remote_devices.transfer.changed { transfer }` (`state`: `running`, `waiting` while the device is offline, `done`,
`failed`, `cancelled`), `remote_devices.activity.appended { entry }`. Only to the session that asked:
`remote_devices.live.frame { key, seq, width, height, sourceWidth, sourceHeight, jpegBase64, capturedAtMs?, stats? }`,
`remote_devices.live.video { key, seq, keyframe, tsUs, width, height, sourceWidth, sourceHeight, codecString?, dataBase64, capturedAtMs?, stats? }`,
`remote_devices.live.cursor { key, x, y, visible, shapeId?, …, imagePngBase64? }`, `remote_devices.clipboard.changed
{ key, text? }`, `remote_devices.shell.output { shellId, offset, data }`, `remote_devices.shell.exited`. Gate the
video, cursor, clipboard and keyframe/feedback surface on `server_info.features.remoteDevicesVideo`.

A finished download is fetched like any daemon file: `file_download_token_request { cwd: dirname(localPath), path:
localPath }`. Live view and terminals end when the app session closes.

## The app

Tools → **Devices** (`/h/:serverId/remote-devices?device=<key>&tab=<tab>`). The Gumloop sidebar used to label
Simulators "Devices"; that name belongs to this section now and Simulators keep their own title.

The H.264 viewer, its keyframe gate and stats, the corner badge and the typing field live in core
(`packages/app/src/live-view/`, exported by the app host API; the daemon's video pusher in
`packages/server/src/server/live-video/`) because Sims shows phones with the same viewer
([simulators.md](simulators.md#physical-devices-phones-tablets-adb-emulators)).

- **One live stream per device per session.** The device page and the grid (0.5 fps) share it in `live.ts`; it runs
  at the highest rate asked for, in H.264 only when every viewer decodes it (the grid's thumbnails are JPEG, so an open
  grid keeps the stream on JPEG), and stops with the last viewer. Ask for more than 4 fps only when
  `server_info.features.remoteDevicesLive15` is set: older hosts refuse it. The daemon merges the viewers of all
  sessions the same way (`mergeLiveOptions` in `server/service.ts`).
- **H.264 first, JPEG when it has to** (ADR-0076). The page lists `codecs: ["h264", "jpeg"]` when the app decodes
  H.264; the daemon asks the device for H.264 only when its `features.videoEncoders` has one, and the device answers
  `codec: "jpeg"` when its encoder does not start. A device whose encoder dies, or whose owner turns OpenH264 off,
  sends JPEG frames in the same stream; the app follows whichever arrives. A Linux device that streams JPEG for lack
  of an encoder gets a muted line in the View menu pointing at the agent's tray (`showsOpenH264Hint` in
  `client/model.ts`); the app cannot turn the codec on ([device-agent.md](device-agent.md#h264-live-view)). Electron and browsers decode with WebCodecs onto a canvas
  (`packages/app/src/live-view/video-surface.web.tsx`, `optimizeForLatency`, each frame drawn as it leaves the decoder). The phone app
  has no decoder of its own, so it hosts the same decoder in a WebView page (`packages/app/src/live-view/video-surface.tsx`): iOS 17+
  WKWebView and Android's WebView have WebCodecs, the page says so at load, and without it the view goes back to
  JPEG. A native decoder module would save the base64 hop through the bridge but costs a native build per platform;
  the WebView is the cheapest path that works.
- **A P-frame needs every packet since its keyframe.** Nobody drops one H.264 packet: the daemon's per-session pusher
  (`packages/server/src/server/live-video/live-video-push.ts`) drops everything up to the next keyframe once more than 256 KB wait on the app
  socket, and asks the device for a keyframe; the app's `VideoGate` (`packages/app/src/live-view/video.ts`) does the same after a join,
  a gap in `seq`, a decode error or a decoder more than 4 frames behind. A viewer that joins a running stream gets a
  keyframe request at once and the last pointer image from the daemon's cache.
- **A slow app link fills queues the daemon cannot see.** Kernel socket buffers and the relay hold seconds of video
  while `bufferedAmount` stays 0, and RPC answers wait behind them (measured: 10 s input round trips on a 2 Mbit/s
  link). So when a viewer's `live.feedback` reports more than 400 ms capture → render, the daemon holds that session's
  video for 1.5 s (renewed while it stays behind), then resumes at the next keyframe; the drops also reach the device
  as `dropped`, which lowers its bitrate. The first input upgrades the person's
  session from `screen` to `screen,input`; the device ends the old session's stream and the daemon restarts it on the
  new session under the same `streamId`.
- **A device reconnect keeps the stream.** The daemon keeps the person's streams and their granted session when the
  device drops, and restarts them under the same `streamId` once the device is back (`remote_device_live_resumed`);
  devices keep granted sessions for 2 minutes, so nobody is asked again (ADR-0074 §4). The client still starts a
  stream again after it has been quiet for three frame intervals (at least 6 s). `remote_device_offline` logs the
  close `code`, `reason`, how long the link was up and how long the device had been silent.
- **JPEG frames and pointer positions to the app are newest-wins** (`server/live-push.ts`). While the session's
  transport holds more than 512 KB, the newest per device waits and replaces the one before it, so a slow phone or
  relay path never builds a backlog in the daemon or the relay. Video never waits there either (above), so RPC
  answers and input acks on the same socket stay ahead of it.
- **Corner badge:** `{fps} fps · {latency} ms · {Mbit/s} · H.264|JPEG` — frames drawn and bits received in the last
  second, and capture → draw time. The device stamps `capturedAtMs` on its own clock; `frameLatencyMs` uses it while
  it agrees with the sum of the measured legs (device encode, half the device ack round trip, half the app ↔ daemon
  round trip of `live.feedback`, decode) and the sum when the clocks disagree. A still screen sends nothing (JPEG) or
  one tiny frame a second (H.264), so ≤ 1 fps reads "Idle". While H.264 plays the page sends `live.feedback` once a
  second; the daemon adds its own queue and drops and passes the worst viewer's numbers to the device's bitrate
  control.
- **The device's agent chat is the app's agent pane** (`client/device-chat.tsx`): on desktop a full-height, resizable
  column on the right of the device page while the Screen tab is open (open by default, "Chat" reopens it), on phones
  a sheet. Its header row is the workspace inspector's (64 px in the Gumloop shell, `HEADER_INNER_HEIGHT` otherwise);
  below it is `EmbeddedAgentPaneProvider` + `AgentConversationPanel` with the pane's own composer, and before the
  agent exists the host API's `DockDraftChat` (see [builtin-plugins.md](builtin-plugins.md#client-host)), which keeps
  the first message on screen while the agent is created. Do not build a composer card of its own here: the user
  checks that its bottom edge lines up with the normal agent chat (850 px at 1440×900, 830 px at 390×844). There is
  no agent picker: the page talks to the device's own agent, created on the first send as `"<device> agent"` with the
  label `jagentdesk.remote-device.key = <device key>`, in its own workspace of the first project (else `~`), with the
  device in its system prompt; the header shows its name and opens the full chat. Every message carries the device
  context line (`client/chat-model.ts`) as a text attachment through the pane's `composerHiddenAttachments`: the
  agent gets it, the user's bubble does not show it (the daemon leaves attachment text out of `user_message`).
  Messages queued while the agent runs are sent later without it; the system prompt still names the device.
- **Typing goes straight into the live view** (`packages/app/src/live-view/keyboard-sink*.tsx`, ADR-0074 §3). A click or tap on the view
  focuses a hidden text field inside it; a muted chip "Typing goes to <device> — click outside to stop" at the bottom
  edge of the view is the only sign (no colored border); focus anywhere else ends it. There is no type box and no capture button. On web, named keys and chords leave from keydown
  (`liveKeyDown`, so Tab, Esc and Enter stay out of the page); printable keys, IME composition and paste land in the
  field and are typed once committed, which is how Vietnamese Telex/VNI arrives as finished letters. Cmd/Ctrl+V is
  never sent as a chord: the browser's paste event delivers the clipboard text. On native the field keeps one space
  and each change is diffed (`textEditToActions`), so Backspace on an "empty" field and IME rewrites ("a" → "â")
  still reach the device. The press that focuses has to call `focus()` inside the gesture or a phone browser keeps
  its keyboard closed; on web the stage's mousedown is cancelled so the click does not move focus first. Phones get
  a keyboard toggle in the view's corner. Typing needs the `input` capability.
- **Input is in device pixels** of the latest frame (`sourceWidth × sourceHeight`), mapped from the picture's own
  box (`clientToDevice`), so fit, 100 % (one device pixel per screen pixel), pinch zoom and scrolling all map the
  same way. On web (`client/live-input.web.ts`) the mouse works like a remote desktop: press and release go out as
  `button_down` / `button_up` to devices with `features.pointerButtons` (drag-select, window drags and the device's own
  double-click timing), else as one click or drag on release; every move goes out, newest-wins, one request in flight
  (a move unanswered for 1 s stops counting), ≤ 60 Hz (`MoveCoalescer`), and the person's own moves are not written to the audit log. The wheel and trackpad send
  pixel deltas batched per frame to devices with `features.pixelScroll`, fractional notches to the rest; Ctrl+wheel
  and trackpad pinch zoom the view. The device pointer is drawn by the app from the device's cursor image and hotspot
  (`live.cursor`), at the person's own pointer while it is over the picture, so it never waits for a frame; the
  device leaves it out of the video. Pointer lock (View menu, Esc leaves) sends relative moves of a virtual pointer.
  The Keys menu sends chords the local OS keeps for itself (Ctrl+Alt+Del, Alt+Tab, Win, Cmd+Tab, Cmd+Space…) and the
  phone buttons. On a phone browser: tap = click, hold = right click (long press on a phone target), one-finger drag
  = drag, two fingers = scroll, pinch = zoom; the phone app's responder does tap, hold and two-finger scroll.
  A press that moves less than 6–8 px is a click or tap.
- **Clipboard sync** (View menu, on by default where the device owner allows it: `policy.allowClipboard` and
  `features.clipboardText`). Text copied on the device reaches the local clipboard (`clipboard.changed`, toast "Copied
  from …"); the local clipboard goes to the device when the view takes the keyboard, and a paste in the view puts its
  text on the device clipboard and presses the device's paste keys (Cmd+V on macOS, Ctrl+V elsewhere). Without sync a
  paste is typed.
- **Multi-monitor** (`ADR-0082` §2): a device with `features.displays` and two or more `displays[]` gets "Display 1 ▾"
  in the toolbar after View (phone: the same bar above the view): each monitor with the OS name and size, then "All
  displays" when the device has `features.allDisplays`. The choice is kept per host and device
  (`client/display-store.ts`) and falls back to the primary when that monitor is gone. The stream asks for the
  display, and every `remote_devices.input` carries it, so the person's input reaches the display they watch even
  when another session's viewer moved the shared stream. In "All displays" a press in the gap between monitors that do
  not touch is dropped in the app (`actionOnDisplays` in `client/model.ts`); typing goes to whichever window has focus
  on the device. The grid tile shows the primary display and says "2 displays".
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

## iPhone and iPad

An iPhone or iPad is a child of a macOS or Linux device agent in host mode
([device-agent.md](device-agent.md#ios-host)); the daemon lists it as `<deviceId>/<childId>`. On the host:

1. Plug the iPhone in by cable, unlock it and tap **Trust**.
2. On the iPhone: Settings → Privacy & Security → **Developer Mode** → on, restart, confirm.
3. Tray → **Add iPhone / iPad**, or `jagentdesk-device-agent settings --ios-host on`. The agent downloads
   iphone-control and the iPhone shows up under the host in the app.
4. iOS 17–26: tray → **iPhone / iPad host: on** → **Sign in with Apple ID…**. A Terminal window runs
   `iphone-control --data-dir <agent home>/ios/data --socket <agent home>/ios/run/ctl.sock login`, then `sign`. Type
   the Apple ID, password and two-factor code there; a free Apple ID works and the signature lasts 7 days.
5. If the iPhone reports an untrusted developer: Settings → General → **VPN & Device Management** → the Apple ID →
   Trust.

iOS 27 and later skip steps 4 and 5. The app's chip shows `childState`: "Signing needed", "Passcode needed after
reboot", "Re-sign due in n days" or "Unavailable". "Signing needed" adds a line telling the owner to choose "Sign in
with Apple ID…" in the host's tray menu (`childStateHintKey` in `client/model.ts`). `childState` is the child's
`stateDetail` when it has one, else its `state`; online/offline follows `state`, so an older app shows a phone that
needs signing as offline with the raw `signing_needed`.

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
`stop` to press Stop on all of them. `--video` announces an H.264 encoder and streams real H.264 by piping the screen
into `ffmpeg -c:v libopenh264` (`sim/video.ts`; needs ffmpeg with libopenh264 on PATH, test tool only — real agents
use the OS encoder). ffmpeg cannot be told "IDR now" through a pipe, so a keyframe request restarts the encoder, and so
does a bitrate step. `--animate` keeps a block moving 30 times a second, `--clipboard` lets the owner share the
clipboard. The simulated desktop always has the pointer, held buttons (drag-select in the editor), pixel scrolling and
text clipboard; right/middle clicks and scrolls show in its status line.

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
