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
  The portal is asked for one monitor (`multiple: false`): the owner picks it in the portal dialog and the device
  reports one display, so a Wayland machine has no display picker.
- **"All displays" is stitched in `control`, not in the backends** (`AllDisplays` in `internal/control/control.go`).
  Every backend already reports monitors in one desktop pixel space (X11 RandR, `EnumDisplayMonitors` with negative
  coordinates left of the primary, the macOS `Layout` that scales point origins by the largest factor so mixed
  Retina setups leave gaps instead of overlapping). The union of those rects is the `"all"` display: each frame grabs
  every monitor through its fast path (DXGI or StretchBlt per output, MIT-SHM, ScreenCaptureKit) scaled to its slot
  size and copied in, gaps black; input adds the union origin and refuses points in a gap. The monitor list behind it is
  refreshed when the stream re-resolves its display, about once a second.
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

## Shell tab

The Shell tab is `device.shell.start` with `pty`. The daemon sends `$SHELL -l || /bin/sh` or, for Windows,
`powershell.exe -NoLogo`; a Windows agent treats that (or an empty command) as "open a shell" and picks one itself
(`internal/shell/winterm.go`).

| OS            | Terminal                    | Shell                                                                                                                       |
| ------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| macOS, Linux  | creack/pty                  | `$SHELL -l`, else `/bin/sh`                                                                                                 |
| Windows 1809+ | ConPTY (`shell_windows.go`) | `pwsh`, else Windows PowerShell, else `cmd.exe`, in the user's home, console in UTF-8; other commands run as `cmd /d /s /c` |
| Windows older | none                        | `pty` fails with "interactive terminals need Windows 10 version 1809 or later"; commands without `pty` still run            |

- **Windows: the shell must switch the console to UTF-8.** A ConPTY starts in the OEM code page (437, 1258…), where
  Vietnamese and box drawing from native commands come out wrong. PowerShell starts with `-NoExit -Command` setting
  `[Console]` encodings and `$OutputEncoding`; cmd.exe runs `chcp 65001` first.
- **Windows: ConPTY output never reaches EOF on its own.** The agent closes the pseudo console when the shell exits,
  after 200 ms without output (conhost renders on a timer, so closing at once loses the last lines). Closing can block
  until the output is read, so it never runs under the shell manager's lock.
- **Windows: SIGINT in a terminal is Ctrl+C,** written to the console; the shell survives. SIGTERM and SIGKILL end the
  process tree (`taskkill /T`) and close the console, which ends what is still attached to it.

## H.264 live view

The protocol side is in [remote-devices-protocol.md](remote-devices-protocol.md#h264-video-adr-0076). Encoders come
from the OS only; `internal/video` tries them in this order and the stream falls back to JPEG when none opens.

| OS      | Encoder                                                                             | Notes                                                                  |
| ------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Windows | Media Foundation H.264 MFT, hardware first, then Microsoft's software MFT           | Sync and async MFTs; Windows N without the Media Feature Pack has none |
| macOS   | VideoToolbox, hardware with low-latency rate control, then Apple's software encoder | The software encoder ignores constrained baseline and emits Main       |
| Linux   | Cisco's OpenH264 2.0–2.5, loaded at run time once the owner turned it on            | No VAAPI encoder yet: a Linux machine without OpenH264 streams JPEG    |

- **OpenH264 is downloaded when the owner turns it on** (ADR-0077). The tray's **H.264 video (OpenH264)** checkbox,
  or `jagentdesk-device-agent openh264 enable` on a machine without a tray, asks first ("Download the OpenH264 video
  codec from Cisco (about 1 MB) for smoother screen sharing?" with Cisco's attribution and license link; `--yes` is
  required without a terminal), then `internal/openh264` fetches Cisco's file and the next `live.start` offers H.264.
  No restart: the loader retries a failed load, and the agent sends `device.update` with the new `videoEncoders`.
  `disable` stops every OpenH264 use and moves running H.264 streams to JPEG under the same stream id
  (`agent/live_codec.go`); the file stays, so turning it on again does not download. `remove` deletes the file.
- **Each step follows a condition of Cisco's license.** Its patent license covers only its own binary, and only if
  ([BINARY_LICENSE.txt](http://www.openh264.org/BINARY_LICENSE.txt)): (1) it is downloaded separately to the
  person's machine, never bundled — so the agent never ships it and never downloads before the owner says yes; (2) the
  person can turn it on, off and on again — the switch is on the device only, the app only shows a hint
  ("This device streams JPEG. Turn on H.264 video in the device agent's tray menu."); (3) "OpenH264 Video Codec provided
  by Cisco Systems, Inc." is shown where they control it — the tray item under the checkbox, the consent dialog and
  `openh264 status`; (4) the license text is reproduced where licenses are shown — **About / Licenses** in the tray
  and `jagentdesk-device-agent licenses`, from `openh264.BinaryLicense` (Cisco's file byte for byte, a test pins its
  SHA-256).
- **The pin is a version and two hashes per architecture** (`internal/openh264/table.go`): Cisco 2.5.1
  `linux64` / `linux-arm64`, only from `ciscobinary.openh264.org` over Cisco's plain HTTP (no mirror, no redirect, 60 s).
  Cisco publishes an MD5 of the decompressed `.so`, not of the `.bz2`, so the SHA-256 of the `.so` is the pin that
  matters; the `.bz2` is pinned too so a wrong download is refused before it is decompressed. The `.so` is written
  atomically (0644) into `$XDG_DATA_HOME/jagentdesk/openh264/` (`~/.local/share/...`) and checked again at every start
  and every re-enable; a mismatch deletes it and reports "Download failed verification". Change the pin only with a
  release, after diffing the new `codec_api.h`/`codec_app_def.h` against `openh264_abi.go`: 2.6.0 and 2.7.0 add
  `rPsnr` to `SLayerBSInfo` and three bools to `SSourcePicture`, so the loader refuses 2.6+ (soname `.8`).
- **The switch governs OpenH264 installed by hand too.** `$JAGENTDESK_OPENH264_LIB`, other `libopenh264*.so*` in the
  data directory and the system `libopenh264.so.7` still load while the owner has never used the switch
  (`openh264.json` in the agent's state directory is absent), so a machine set up by hand keeps H.264; once the owner
  turns it off, nothing loads until they turn it on again. The load goes through purego, so the Linux build stays
  `CGO_ENABLED=0`; the struct layouts in `openh264_abi.go` come from `offsetof` on the 2.5.0 headers (2.5.1 has the
  same ones) and every output length is checked against the frame size. A loaded library is never unloaded: an
  encoder's threads may still run in it.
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

## iOS host

On macOS and Linux the agent hosts iPhones and iPads plugged in by cable (spec 45.4; owner steps in
[remote-devices.md](remote-devices.md#iphone-and-ipad)). `internal/ioshost` runs iphone-control 0.3.3 (MIT, pinned and
signature-checked by `install.go`) as two child processes, `daemon` and `mcp --local`, both with the agent's own
`--data-dir <home>/ios/data --socket <home>/ios/run/ctl.sock`. Its log is `<home>/ios/daemon.log`.

- **Never pass `--instance`.** In iphone-control it names an instance registered with `instance add`, which installs
  its own launchd/systemd service; an unregistered name fails every start (`没有名叫 jagentdesk 的实例`, v0.12.7 on a
  real Mac). The sidecar also runs without `IPHONE_CONTROL_INSTANCE`, `IPHONE_CONTROL_URL`, `IPHONE_CONTROL_CA`,
  `ICTL_DATA_DIR` and `ICTL_SOCKET`, which would point it elsewhere.
- **State comes from the control socket, commands from MCP.** `iphone_list_devices` and `iphone_status` answer Chinese
  text with no `structuredContent`. The host sends `{"op":"daemon"}` as one JSON line to the socket and reads
  `state.state` (iphone-control's DeviceState), `device`, `devices[]` and `persisted.profile_expires`. On every connect
  it checks `tools/list` against the tools and argument names it sends (`usedTools` in `contract.go`) and stops with
  the mismatch in its status instead of failing each command later.
- **Only the controlled phone has a state.** iphone-control drives one device at a time. Other connected devices are
  listed `ready` and selected by the first command for them (`iphone_select_device`; WDA then takes 10–60 s).
- **Off means stopped.** Turning host mode off sends SIGTERM and waits for the daemon to exit, so it lets go of the
  device lease and the socket before the next start.
- **The Apple ID stays in the terminal.** "Sign in with Apple ID…" writes `<home>/ios/sign-in-with-apple-id.command`
  and opens it with `open -a Terminal` (macOS) or the first of x-terminal-emulator, gnome-terminal, konsole,
  xfce4-terminal, xterm (Linux; with none, a dialog shows the command). The script runs iphone-control `login`, then
  `sign`, with the agent's data dir and socket. The agent never reads or stores the Apple ID, password or code.

| iphone-control DeviceState                                                               | child `state`, `stateDetail`                      |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `ready`, `needs_selection`                                                               | `ready`; `resign_due` within 2 days of the expiry |
| `needs_signing` on iOS ≤ 26                                                              | `unavailable`, `signing_needed`                   |
| `needs_signing` on iOS 27+ (CoreDevice HID route)                                        | `ready`                                           |
| `needs_unlock`                                                                           | `passcode_needed`                                 |
| `absent`, `needs_trust`, `developer_mode_off`, `wda_starting`, `preparing`, anything new | `unavailable`                                     |

`profile_expires` has not been seen on a signed phone yet; seconds, milliseconds and RFC 3339 are all accepted.
`settings.iosHost` takes effect while the agent runs (`ioshost.Manager`): the tray's "Add iPhone / iPad", "iPhone /
iPad host: on" → "Turn off", `settings --ios-host on|off` and the owner API all change it; the settings page shows it
read-only.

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
`get-openh264.sh` installs Cisco's binary by hand inside the container (the path an owner without the switch uses).
`go test -tags xvfb -run OpenH264EnableWithoutRestart ./test/video/` is A45.17: the agent starts without OpenH264,
`openh264 enable --yes` downloads the pinned file from Cisco inside the container, the next `live.start` is H.264 in
the same process, `disable` turns the running stream into JPEG, and a file with one changed byte fails verification
(`VIDEO_XVFB_IMAGE` picks another image tag). `go test -c ./internal/video` run in the container exercises the real
encoder and writes the stream for ffmpeg; `remote-devices.video.go-agent.e2e.test.ts` measures fps, latency,
bitrate and input round trip through `wrangler dev`. `go test -run VideoToolbox ./internal/video` on a Mac encodes
synthetic frames (no screen access).

iOS host: `go test ./internal/ioshost` runs the host against `testdata/fake-iphone-control`, which answers with the
shapes recorded from the real iphone-control 0.3.3 and an unsigned iPhone 13 (`contract/*.json`; UDID and names
redacted) and fails on what the real one refuses. Against a real binary, with or without a phone attached (it only
starts the daemon and MCP and reads state):

```bash
JAGENTDESK_REAL_IPHONE_CONTROL=/abs/path/iphone-control go test -run TestRealIPhoneControl -v ./internal/ioshost/
```

`JAGENTDESK_INTEROP=1 go test ./internal/relay -run Interop` drives the TypeScript daemon side of the relay handshake
from `packages/relay/dist`; build that package first.
