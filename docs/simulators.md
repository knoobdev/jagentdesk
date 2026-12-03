# Devices and iOS simulators (SimFleet)

SimFleet is one control plane for the host's iOS simulators, Android emulators and physical
devices, shared by the human UI (**Devices** in the sidebar's Tools group) and agents (the `sim_*`
tools on the `jagentdesk` MCP server). It is the `devices` [built-in](builtin-plugins.md) (on by
default); Workbench requires it. The destination appears only on hosts that report a simulator,
emulator or physical-device capability ([Host tools](host-tools.md)).

Simulators are macOS-only: the daemon shells out to `xcrun simctl`, plus `idb` or Maestro for
input. Off macOS it reports `availability.simctl = false` instead of erroring.

Code: `plugins/devices/` (`server/simulator/` for simulators, `server/devices/` for physical
devices and emulators, `client/` for the UI). Wire schemas are in
`packages/protocol/src/simulator/rpc-schemas.ts`.

Sideload (signing with an Apple ID, installs, the 7-day refresh) is its own `sideload` built-in in
`plugins/sideload/` with its own Tools item (ADR-0085). Its RPC and tool names did not change.
Devices signs WebDriverAgent through Sideload's port; with Sideload off, Enable touch shows "Turn on
Sideload" and Sideload's data stays in `$JAGENTDESK_HOME/sideload`. A host that had Devices before
the split gets Sideload in the same state (`COMPAT(sideloadBuiltin)` in `daemon-config-store.ts`).

## Input backends

Tap / swipe / type and the element tree need a device-level HID driver; macOS mouse events
don't reach the Simulator (`CGEventPostToPid` is ignored, and a global post moves the user's
cursor).

| Backend                   | Used when                            | Notes                                                                                                                                                                                                               |
| ------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `idb` (+ `idb_companion`) | `idb list-targets` succeeds          | Fast, native HID. Current companion builds need macOS 15 / Xcode 26. `idb --version` is not a valid probe.                                                                                                          |
| Maestro                   | idb is missing, `maestro` is on PATH | On-device XCUITest driver. First `maestro hierarchy` on a device starts the driver and can take ~1 min — the UI shows "Preparing touch input…". Point coordinates must be **integer** percentages (decimals throw). |
| none                      | neither                              | Lifecycle, screenshots, logs and deep links still work.                                                                                                                                                             |

Hardware buttons (Home / Lock) are idb-only.

## Headless, and why Simulator.app still matters

`simctl boot` never opens Simulator.app. But if the user _already_ has Simulator.app open, it
attaches a window to every booted device in the default device set, and by default quitting
it or closing that window **shuts the device down**, killing a simulator an agent is driving.
Before booting, the daemon sets Simulator.app's `DetachOnAppQuit` and `DetachOnWindowClose`
preferences so quit/close only detach the window.

- `AttachBootedOnStart = NO` does not stop the adoption; don't rely on it.
- A private device set (`simctl --set <dir>`) would hide devices from Simulator.app entirely,
  but Maestro only sees the default set ("Device … is not connected"), so SimFleet stays on
  the default set while Maestro is the input backend.

## Screenshots are JPEG, sized to the view

A full-resolution PNG is 1.2–4.6 MB per frame (4.6 MB for an iPad). Polling a fleet of those
over the daemon WebSocket starved the liveness ping, and the app dropped the connection with
`Transport closed (code 1006)`. Live views request `format: "jpeg"` plus a `maxDim` long-edge
cap sized to what they draw: tiles 480 px (~20 KB), the detail view 1600 px (~150 KB), and
agents 1568 px, the model's own downsampling limit. Downscaling uses macOS `sips`. The next
frame is only requested after the previous one lands, so slow captures can't pile up.

Omitting `format` still returns the original full PNG in `pngBase64`; newer clients read
`imageBase64` + `mimeType` + the frame's pixel `width`/`height`.

## Device mockups

The UI draws each device as the real hardware, not a generic phone, so a screenshot fills the
screen with zero crop:

- Classification uses Apple's **device type name** (the daemon maps each device's
  `deviceTypeIdentifier` through `simctl list devicetypes`), never the user-chosen device
  name, which can be anything.
- Touch-ID devices (iPhone SE / 6s–8, iPod touch, home-button iPads) get a rectangular screen
  with forehead, chin and home button. Face-ID devices get Apple's per-generation screen
  corner radius and a uniform bezel.
- Bezels come from Apple's tech-spec enclosure size (mm) versus the active display size
  (native px ÷ ppi), per model. The table and the corner radii live in
  `plugins/devices/client/sim-device-spec.ts` with unit tests next to it.
- The screen aspect comes from the frame's actual pixel size, so an unknown future model
  still fits exactly.

## Fleet refresh

`simctl` has no event stream, so the fleet is a 2.5 s sweep of `simctl list devices`. After its
own actions (boot, create, delete…) the UI re-lists immediately rather than waiting for the
sweep. The sweep deliberately does not read the "slim" state: that spawns `launchctl` per
booted device on every tick. `sim_slim` / `sim_unslim` report the state they leave behind.

Nothing polls while nobody watches (spec 47.1). The host stack keeps a plugin screen mounted under
the route the user moved to, so `builtinPluginScreenLayout` marks it inactive until its route is
focused again, and `useSurfaceInView()` is also false while the window is hidden or minimised. The
fleet subscription, screenshots, live screens and Sideload's device list
(`sideload.devices.list`, which runs `go-ios list` and `adb devices`) all stop on it.

While a fleet subscription runs, physical devices are re-listed when usbmuxd (`Listen`) or
`adb track-devices` reports a change, and otherwise every 15 s for readiness that has no event (a
phone unlocked, WebDriverAgent installed). A watch that ends falls back to listing every sweep
(`watchFleet()` in `server/devices/hub.ts`).

## Verifying changes

Drive the real app through CDP (`--remote-debugging-port`), never the host mouse. The desktop
app keeps hidden copies of screens mounted, so filter to elements with a non-zero bounding
box or measurements hit the hidden copy. Erase / Delete confirm through a **native** macOS
dialog (`desktopApi.dialog.ask`). Clicking them from an automated test pops a real dialog on
the user's screen.

## Physical devices (phones, tablets, adb emulators)

`plugins/devices/server/devices/` owns them through one daemon-wide `PhysicalDeviceHub` (session
and agent tools share it); udids are
`android:serial:<serial>` and `ios:<udid>`. Physical devices (`kind: "physical"`) start with
control off (`$JAGENTDESK_HOME/devices/physical.json`); while off, every capture, log, UI-tree,
input and install call answers `control_disabled`, and agents also need the card that lasts until
the agent's session ends (`server/sim-device-target.ts`, `server/devices/agent-grants.ts`). Emulators
that adb finds keep simulator behaviour: no switch, no card.

Gotchas that cost time:

- **scrcpy-server `cleanup=true` deletes its jar on exit.** Push it on every session start.
- **The open device uses the Remote devices viewer** (ADR-0080; code in `packages/app/src/live-view/`,
  see [remote-devices.md](remote-devices.md#the-app)). A client lists `codecs` on
  `simulator/screen/subscribe`; Android's scrcpy H.264 then goes to it untouched as opcode `0x21`
  frames. The daemon puts the last SPS/PPS in front of each IDR: scrcpy sends them as a separate
  config packet and WebCodecs without a `description` needs them in-band. ffmpeg decodes to JPEG
  only while a JPEG viewer watches (grid tiles, old clients, phones without a decoder).
- **Keyframes come from `TYPE_RESET_VIDEO` (17).** The value was read from the bundled v5.0.1 jar's
  dex; a wrong control type kills scrcpy's control socket. A new H.264 viewer and every keyframe
  request reset the encoder, at most once per 500 ms per device.
- **No `-fflags nobuffer` on the ffmpeg decoder.** With the raw `h264` demuxer it discards every
  frame and ffmpeg exits 0 with no output.
- **scrcpy only encodes when the screen changes.** A static screen yields no frames, so a late JPEG
  subscriber is handed the last frame and an H.264 one gets an encoder reset; measure fps while
  something moves.
- **WDA streams MJPEG at 10 fps until a session sets `mjpegServerFramerate`.** The settings
  (30 fps, quality 70) go out when the stream opens, not at the first touch. The per-client cap
  takes a frame up to a quarter interval early: a 30 fps source with jitter otherwise lands near
  21 fps under a 30 fps cap.
- **The signer must sign `PlugIns/WebDriverAgentRunner.xctest` and its `WebDriverAgentLib.framework`.**
  The runner installs and launches with them unsigned, then AMFI refuses to map the test bundle
  ("mapped file has no cdhash") and go-ios reports `Failed to load the test bundle (Error code: 103,
XCTestErrorDomain)`. The daemon classifies that as `wda_rejected`: readiness `wda_expired`, error
  `wda_failed`, and Enable touch signs again. zsign signs `.xctest`; the codesign fallback walks
  it in `nestedCode()` (`plugins/sideload/server/signer.ts`). `signer.local.e2e.test.ts` checks both with
  `JAD_WDA_IPA_PATH` pointing at a copy of the runner IPA (and `JAD_ZSIGN_PATH` for zsign).
- **`ios forward` and `ios ui run` bind `0.0.0.0`.** WebDriverAgent is reached through the
  daemon's own usbmux forward on `127.0.0.1` (`usbmux.ts`); the go-ios tunnel agent binds
  `127.0.0.1` already.
- **Cable only.** `adb.ts` refuses `adb tcpip`, `adb pair` and `adb connect` at the
  one place every adb call goes through; there is no wireless debugging. Android serials that are
  network addresses (`<ip>:<port>`, `adb-…._adb-tls-connect._tcp`) and iOS devices go-ios reports
  with `ConnectionType: "Network"` (Wi-Fi sync) are left out of the physical-device list, so
  `connection` is always `"usb"`. (Sideload still installs on iOS devices over Wi-Fi sync.)
- Screen frames are binary opcode `0x20` only for clients advertising `binary_screen_frames`;
  older clients keep polling `simulator/screenshot`, which works for physical devices too.
- **Testing without a phone.** `devices/test-utils/` has an ffmpeg-made H.264 clip served in scrcpy
  framing with a fake `adb` (point `ANDROID_HOME` at it), a fake WebDriverAgent behind a fake
  usbmuxd (`JAGENTDESK_USBMUXD_SOCKET`), and a go-ios fake that can have WDA installed.
  `smooth-screen.test.ts` drives the real hub with them; `e2e/browser/sims-smooth-screen.spec.ts`
  measures the app. WebCodecs exists only in a secure context, so a probe page must be on
  `localhost`, not `about:blank`.
