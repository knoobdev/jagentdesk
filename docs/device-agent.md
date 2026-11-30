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
| `internal/video`     | H.264 for the live view: packetizer, bitrate control, the OS encoders (below)                 |
| `internal/wincom`    | COM calls through vtables without cgo (Media Foundation, DXGI)                                |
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
- **The live view grabs through MIT-SHM on X11** (`internal/backend/x11/shm_linux.go`) and DXGI Desktop Duplication
  on Windows (`dxgi.go`; GDI StretchBlt when duplication is unavailable: RDP, secure desktop, three failures in a row),
  scaled during the copy. A core `GetImage` of a 1600 × 1000 desktop moves 6.4 MB through the X socket (100–180 ms
  in the Xvfb test, 30 ms with MIT-SHM). A remote X server or another IPC namespace falls back to `GetImage`.
- **Windows: the agent must run in the user's session.** The installer registers a service (`install --system`) whose
  only job is to start `run` in the active console session; session 0 sees no desktop. `SendInput` cannot reach
  elevated windows or UAC prompts (UIPI).
- **Updates install only when the build carries `update.PublicKey`** and the release's checksums file has a matching
  `.sig`. Unsigned builds log that an update exists and do nothing else.

## H.264 live view

The protocol side is in [remote-devices-protocol.md](remote-devices-protocol.md#h264-video-adr-0076). Encoders come
from the OS only; `internal/video` tries them in this order and the stream falls back to JPEG when none opens.

| OS      | Encoder                                                                             | Notes                                                                  |
| ------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Windows | Media Foundation H.264 MFT, hardware first, then Microsoft's software MFT           | Sync and async MFTs; Windows N without the Media Feature Pack has none |
| macOS   | VideoToolbox, hardware with low-latency rate control, then Apple's software encoder | The software encoder ignores constrained baseline and emits Main       |
| Linux   | Cisco's OpenH264 2.x, loaded at run time if the owner installed it                  | No VAAPI encoder yet: a Linux machine without OpenH264 streams JPEG    |

- **OpenH264 is the owner's download.** Only Cisco's own binary carries Cisco's patent license, so the agent never
  ships or fetches it. The owner downloads `libopenh264-2.x.x-linux64.7.so.bz2` (or `-linux-arm64`) from
  `http://ciscobinary.openh264.org/`, unpacks it into `~/.local/share/jagentdesk/openh264/` and restarts the agent;
  `$JAGENTDESK_OPENH264_LIB` and the system path (`libopenh264.so.7`) also work. The load goes through purego, so the
  Linux build stays `CGO_ENABLED=0`; the struct layouts in `openh264_abi.go` come from `offsetof` on the 2.5.0 headers
  and every output length is checked against the frame size.
- **OpenH264 settings that matter:** frame skipping on (it cannot hold a bitrate without it and says so on stderr),
  scene-change detection and long-term references off (both insert IDRs: a window switch would become a burst, and LTR
  waits for feedback the stream never sends).
- **VideoToolbox hardware sessions in low-latency mode do not report `UsingHardwareAcceleratedVideoEncoder`**; the
  session was created with `RequireHardwareAcceleratedVideoEncoder`, so the agent reports hardware from that. They
  drop frames to hold the bitrate.
- **A packet is never dropped on the device.** The next frame depends on it; the stream captures only when the last
  packet left and the window has room. A packet that fails to leave makes the next one an IDR.
- `JAGENTDESK_DEVICE_VIDEO=off` keeps a machine on JPEG. `JAGENTDESK_DEVICE_LOG_LEVEL=debug` logs every daemon
  request the agent receives and answers (type, requestId, ms) and relay writes slower than 500 ms; the daemon logs
  the same requestId (`remote_device_request_sent`, `remote_device_request_timeout`), so a missing answer shows which
  side held it. At that level the agent also logs every goroutine's stack once nothing has arrived from the host for
  20 s (the host pings every 15 s): a reader waiting on a lock instead of the network is a hung stream, not the link.
- **Nothing in a stream may hold `ls.mu` across code that can panic.** The connection's read loop takes it for every
  ack and feedback; a stream that died holding it stopped all input until the 45 s heartbeat (the v0.12.7 input
  stall: a picture-size rung past the ladder in `Rate.Edge`). Stream goroutines recover and end only their stream.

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

H.264 (A45.15): `test/video` is an Xvfb image with a scrolling xterm and ffmpeg (a test-only decoder);
`get-openh264.sh` downloads Cisco's binary inside the container. `go test -c ./internal/video` run in it exercises the
real encoder and writes the stream for ffmpeg; `remote-devices.video.go-agent.e2e.test.ts` measures fps, latency,
bitrate and input round trip through `wrangler dev`. `go test -run VideoToolbox ./internal/video` on a Mac encodes
synthetic frames (no screen access).

`JAGENTDESK_INTEROP=1 go test ./internal/relay -run Interop` drives the TypeScript daemon side of the relay handshake
from `packages/relay/dist`; build that package first.
