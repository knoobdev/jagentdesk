# Android device agent

The APK in `packages/device-agent-android` that lets a JAgentDesk host see and control an Android phone or tablet
through the relay (spec `45`, `ADR-0072`). It speaks the wire contract in
[remote-devices-protocol.md](remote-devices-protocol.md); the daemon side is [remote-devices.md](remote-devices.md).

## Not on Google Play

The agent is installed from the release asset `JAgentDesk-Device-Agent-<version>-android.apk`, never from Play.
Play's Accessibility API policy forbids apps that use `AccessibilityService` to act on the user's behalf
autonomously (support.google.com/googleplay/android-developer/answer/10964491), which this agent
does. Two consequences the owner sees:

- Android 13+ greys out the accessibility toggle for sideloaded apps until the owner allows **restricted settings**
  (App info → ⋮ → "Allow restricted settings"). The app's setup checklist opens App info and says what to tap.
- Android's developer verification for sideloaded apps (2027) will need a registered signing key; the release
  keystore is that key.

## Layout

| Module | What it holds                                                                                                                                                                                                                              |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `core` | Plain Kotlin/JVM: Noise NK + protected records, relay secure channel, pairing, admission, sessions/consent/Stop, commands, resumable files, shells, audit log. Mirrors the Go desktop agent (`packages/device-agent`) file for file.       |
| `app`  | Android: `ControlService` (accessibility), `Projection` (MediaProjection), `AgentService` (foreground service + notification), consent/pairing/setup screens, Storage Access Framework folders, the optional remote keyboard (`AgentIme`). |

`core` has no Android imports so its tests run on the JVM in seconds. Gradle is pinned by the wrapper (sha256 in
`gradle-wrapper.properties`); JDK 17+ and the SDK in `local.properties` (`sdk.dir`) build it.

## How commands map to Android

| Wire                                      | Android                                                                                                                                                                                                                                                                                                                                               |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `device.screenshot`                       | `AccessibilityService.takeScreenshot` (11+, about 3 per second, retried on the rate limit). Android 8–10: a MediaProjection the owner allows on the device. Secure windows → `screen_unavailable`.                                                                                                                                                    |
| `device.live.*`                           | Asks for MediaProjection (system prompt on the device, every session on 14+); frames come from it at the adaptive rate (protocol § Live view), from takeScreenshot (≈ 3 fps) until the owner answers. Capture stops with the last viewer.                                                                                                             |
| `device.live.*` with `codec: "h264"`      | MediaCodec `video/avc` fed by an input Surface on the MediaProjection. Android 14+ allows one VirtualDisplay per projection, so it is resized onto the encoder Surface while video runs (screenshots then come from the accessibility service); older versions get a second VirtualDisplay. If the codec dies, the same `streamId` continues as JPEG. |
| `device.clipboard.*`                      | `ClipboardManager`. Writing works in the background; Android 10+ lets only the focused app or the active keyboard read, so changes made while the agent is in the background are not seen.                                                                                                                                                            |
| `tap` `long_press` `swipe` `click` `drag` | `dispatchGesture`. Right click = long press, drag = 600 ms hold then move.                                                                                                                                                                                                                                                                            |
| `scroll`                                  | A swipe: one notch ≈ 8 % of the screen.                                                                                                                                                                                                                                                                                                               |
| `type`                                    | Inserted at the cursor of the focused field with `ACTION_SET_TEXT` (any Unicode). When the owner picked "JAgentDesk remote keyboard" as the keyboard, `commitText` instead (web views, games).                                                                                                                                                        |
| `key`                                     | Accessibility actions: IME enter (11+), backspace/delete/space by editing the text, ctrl+a/c/x/v, arrows, home/end, tab (focus search), escape (= back). Other chords need the remote keyboard.                                                                                                                                                       |
| `device.button`                           | Global actions (home, back, recents, lock 9+, power dialog); volume through `AudioManager`.                                                                                                                                                                                                                                                           |
| `device.ui_tree`                          | All on-screen windows, top-most first; role = widget class, `label` = content description or hint, `value` = state (checked…). Invisible and zero-size nodes are skipped.                                                                                                                                                                             |
| `device.open`                             | Launcher entry by package or label (`<queries>` for launcher intents, no `QUERY_ALL_PACKAGES`); URLs with `ACTION_VIEW`.                                                                                                                                                                                                                              |
| `device.shell.*`                          | `sh -c` as the app's own Linux user: it reaches only the app sandbox and what the app may open. No pty (`pty` runs without a terminal, resize answers `bad_request`). Off by default.                                                                                                                                                                 |
| `device.file.*`                           | Roots: the app-specific folder `/storage/emulated/0/Android/data/dev.jagentdesk.deviceagent/files` (also reachable over USB) and folders the owner picks, on the wire as `/saf/<id>/…`.                                                                                                                                                               |

`core/conn/Client.kt` has one writer per connection: messages leave in order, and a live frame goes out only when
nothing else waits and OkHttp's own queue holds less than 256 KB. OkHttp counts a frame as sent once it is queued
(up to 4 MiB here, 16 MiB before OkHttp closes the socket), so without that check a response or a pong could wait
behind seconds of frames on a slow uplink. The rate controller (`core/agent/LiveRate.kt`) is the Go agent's, line for
line; `LiveRateTest` runs both against the same simulated bottleneck. The H.264 path ports `internal/video` the same way
(`core/video/`: Annex-B/SPS helpers, packetizer, `VideoRate`). MediaCodec produces frames on its own, so while the window
is full the encoder is paused with `PARAMETER_KEY_SUSPEND` instead of dropping encoded packets.

Activities are started from the accessibility service's context: an enabled accessibility service is exempt from
Android's background activity start limits, which keeps `device_open` and the consent screen working while the
agent runs in the background.

## Owner side

- **Pairing:** setup code (or the QR / `jagentdesk://device-pair#…` link) → both screens show the same 6 digits →
  "Codes match" → Approve in the app. Name, "Ask me each time" / "Allow unattended", shell and files are set on the
  same screen first, so the policy travels in `device.pair.hello`. The **Relay server** field overrides the relay in
  the offer (local or self-hosted relays).
- **Consent:** a full-screen request (also over the lock screen) plus a heads-up notification with Allow / Deny.
  Shell and files can be unticked. No answer in 2 minutes = timeout.
- **Being controlled:** the foreground notification turns red ("Being controlled by …") with **Stop** and **Pause
  control**. Stop announces `device.session.stopped` first, then cancels in-flight commands.
- **Identity:** the Ed25519 seed is wrapped with an AES-GCM key in the Android Keystore. Unpair forgets the pairing.
- **Clipboard:** "Share clipboard with the host" (off by default) next to shell and files.
- **Activity:** `files/activity.jsonl` (metadata only), shown on the main screen and in the activity log.

## Testing

```bash
cd packages/device-agent-android
./gradlew :core:test                                           # JVM: Noise vectors, SAS vector, in-process daemon e2e
JAGENTDESK_INTEROP_NODE=$(which node) ./gradlew :core:test     # + live interop with packages/relay (build it first)
./gradlew :app:assembleDebug
```

The Noise vectors are packages/relay's fixture and the SAS vector `092289` is shared with the TS and Go tests, so a
change in any of the three implementations fails somewhere.

End to end on an emulator (A45.5): `packages/server/src/server/remote-devices/remote-devices.android-agent.e2e.test.ts`
starts a local relay (`wrangler dev`) and an isolated daemon, installs the APK, pairs by typing the setup code on the
emulator, and drives the owner's taps with `adb`. Run the emulator headless with `-no-snapshot`; the header of the
test file has the command. `uiautomator dump` suspends other accessibility services while it runs; the agent waits up
to 5 s for its service to come back, so keep dumps out of the middle of a tool call.

## Releases

`.github/workflows/device-agent-android.yml` runs the core tests and attaches `JAgentDesk-Device-Agent-<version>-android.apk`
(+ `.sha256`) to the tag's release. With the secrets `ANDROID_AGENT_KEYSTORE_BASE64`, `ANDROID_AGENT_KEYSTORE_PASSWORD`,
`ANDROID_AGENT_KEY_ALIAS`, `ANDROID_AGENT_KEY_PASSWORD` it builds the R8-shrunk release APK signed with that key;
without them it attaches the debug-signed APK and warns. Keep the keystore: Android refuses an update signed with a
different key, so a lost key means every owner reinstalls and pairs again.
