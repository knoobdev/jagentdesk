# Desktop device agent

`packages/device-agent` is the Go program the owner installs on a Windows, macOS or Linux computer so a JAgentDesk host
can control it ([remote-devices-protocol.md](remote-devices-protocol.md) is the wire contract; the daemon side is
[remote-devices.md](remote-devices.md)). It is a separate Go module, not an npm workspace, and builds with `go` alone:
`scripts/build.sh <goos> <goarch> <version> <out> [update-public-key]`. Release assets come from
`.github/workflows/device-agent.yml` as `JAgentDesk-Device-Agent-<version>-<os>-<arch>.*`.

Dependencies stay permissive (BSD/MIT/ISC/Apache): x/crypto, x/sys, x/image, coder/websocket, jezek/xgb, godbus,
creack/pty, fyne.io/systray. No RustDesk or other GPL/AGPL code. GStreamer (Wayland frames), zenity/kdialog (Linux
dialogs), PowerShell (Windows UI Automation) and iphone-control run as separate processes, never linked.

## Layout

| Package              | Owns                                                                                          |
| -------------------- | --------------------------------------------------------------------------------------------- |
| `internal/noise`     | Byte-exact port of `packages/relay/src/noise` and protected records                           |
| `internal/relay`     | WebSocket + `e2ee_hello`/`e2ee_ready` client; the agent refuses legacy mode                   |
| `internal/wire`      | Go side of `wire.ts`; when they disagree, `wire.ts` wins                                      |
| `internal/conn`      | Pairing, admission, heartbeats, reconnect, dispatch                                           |
| `internal/agent`     | Sessions, consent, Stop/Pause, the command target for this computer                           |
| `internal/backend/*` | `x11`, `wayland`, `atspi`, `darwin`, `windows`; everything above talks to `internal/platform` |
| `internal/owner`     | Loopback owner API, settings page, consent prompter                                           |
| `internal/ioshost`   | iPhone/iPad host mode around iphone-control                                                   |
| `internal/simdaemon` | Test double of the daemon side; not product code                                              |

## Rules and gotchas

- **The device never listens beyond loopback.** The owner API binds `127.0.0.1:0`, writes its port and a token to
  `control.json` (0600) and rejects any `Host` other than loopback. The CLI (`stop`, `consent allow`, `settings`…) and
  the settings page use it.
- **Coordinates on the wire are pixels of the primary display.** The agent adds the display origin. macOS maps pixels to
  points per display; origins are scaled by the largest factor so mixed Retina setups never overlap.
- **Sessions survive a relay drop for 2 minutes.** Streams and transfers stop, the `sessionId` stays valid, and a
  repeated `device.session.request` for a granted session is answered without asking again. Without this, "Ask me
  each time" re-asks after every network blip. Stop, Pause and `device.session.end` still end sessions at once.
- **File senders rewind once per stall.** Every ack below the send position is normal while chunks are in flight; a
  sender that rewinds on each one floods the link with duplicates (70 KB/s instead of 25 MB/s in the Xvfb test).
- **Linux needs the session's D-Bus.** AT-SPI, the Wayland portal and dialogs read `DBUS_SESSION_BUS_ADDRESS`; start
  the agent from the session (systemd user unit, XDG autostart), not from a shell without it, or godbus autolaunches a
  separate bus and the UI tree comes back empty.
- **Wayland asks the owner once.** The RemoteDesktop portal's `restore_token` is kept in the state directory; deleting
  it brings the prompt back. Frames need `gst-launch-1.0` with the PipeWire plugin, else the Screenshot portal is used.
- **macOS grants belong to the signed bundle.** Screen Recording and Accessibility attach to the `.app`'s signature,
  so the updater replaces the whole bundle; replacing only the executable silently revokes both. An ad-hoc signed
  build loses its grants on every update.
- **macOS 15 SDK has no `CGDisplayCreateImage`.** It is resolved with `dlsym` for macOS 13; 14+ uses
  `SCScreenshotManager`.
- **Windows: register Win32 callbacks once.** `syscall.NewCallback` keeps every distinct function value for the life
  of the process and the runtime aborts after 2000 (`too many callback functions`). A closure made per call registers
  a new one each time: v0.12.6 did that in `Displays()`, which the live view called three times per frame, so a
  watched Windows device crashed after 2–4 minutes and came back when the service restarted it (the relay shows the
  daemon's data socket closing with 1001 "Client disconnected"). Keep callbacks package-level.
- **One writer per connection** (`internal/conn/sink.go`). Responses, acks and pings leave in order; live frames wait
  behind them and a newer frame replaces a waiting one. Writes carry no context deadline: cancelling a context in the
  middle of a coder/websocket write closes the socket. The heartbeat (45 s without a message) catches a dead link.
- **The live view grabs through MIT-SHM on X11** (`internal/backend/x11/shm_linux.go`) and StretchBlt on Windows,
  scaled during the copy. A core `GetImage` of a 1600 × 1000 desktop moves 6.4 MB through the X socket (100–180 ms
  in the Xvfb test, 30 ms with MIT-SHM). A remote X server or another IPC namespace falls back to `GetImage`.
- **Windows: the agent must run in the user's session.** The installer registers a service (`install --system`) whose
  only job is to start `run` in the active console session; session 0 sees no desktop. `SendInput` cannot reach
  elevated windows or UAC prompts (UIPI).
- **Updates install only when the build carries `update.PublicKey`** and the release's checksums file has a matching
  `.sig`. Unsigned builds log that an update exists and do nothing else.

## Testing

Never point the agent at the real screen of the machine you work on. Unit and in-process end-to-end tests run
anywhere: `cd packages/device-agent && go test -race ./...`. The Linux end-to-end test runs the agent in Docker (Xvfb,
openbox, mousepad, zenity) against the simulated daemon on host loopback:

```bash
docker build -t jagentdesk-devdesktop-xvfb:test test/xvfb
XVFB_EVIDENCE_DIR=/abs/dir go test -tags xvfb -run XvfbAgent -v ./test/xvfb/
```

Against the real daemon and relay, `packages/server/src/server/remote-devices/remote-devices.go-agent.e2e.test.ts`
pairs the same container through `wrangler dev --local` (started and restarted by the test to cut the network) and
drives `device_*` tools over `/mcp/agents`; set `JAGENTDESK_GO_AGENT_BIN_DIR` to a directory holding the Linux build.
The container dials the relay as `host.docker.internal`, which is why `pair` takes `--relay http://host:port`. In
"Ask me each time" the device asks again whenever the daemon widens a session's scopes or the app opens its own session
(a download), so the test's owner answers every prompt while a call runs.

On Stop the agent announces `device.session.stopped` before anything in flight fails with `no_session`, and no live
frame leaves after it. A `no_session` that arrives first reads to the daemon as a device that lost its session.

GTK's save dialog swallows Enter after a typed path (autocompletion); click **Save** from `device.ui_tree` the way a
model would. `jagentdesk-device-agent diag --tree` dumps displays, one capture and the UI tree on the machine it runs
on, which is the first thing to ask an owner for when capture or the tree misbehaves.

`JAGENTDESK_INTEROP=1 go test ./internal/relay -run Interop` drives the TypeScript daemon side of the relay handshake
from `packages/relay/dist`; build that package first.
