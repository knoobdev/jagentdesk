# Agentic browser: identity and dialogs

The agentic browser runs each tab in an Electron `<webview>` on the desktop app. Agents drive it with
the `browser_*` tools. It is the `browser-tools` [built-in](builtin-plugins.md), off by default; turn
it on in Settings → host → Plugins.

- `plugins/browser-tools/` registers the `browser_*` and fingerprint profile tools and the Settings →
  Agents cards.
- The broker that routes commands to desktop windows stays in core
  (`packages/server/src/server/browser-tools/`).
- The desktop main process executes the commands
  (`packages/desktop/src/features/browser-automation/`).

## Pages open in the app, never the system browser

Spec 04 §27b.3. A `browser_new_tab` tab opens selected in the inspector pane beside the chat, and
opens a closed inspector when the window shows that workspace. Opening the inspector never takes
focus from the tab it shows; only an explicit request (`setExplorerTab*`, which bumps
`explorerTabRequest`) brings Files or Changes to the front
(`packages/app/src/screens/workspace/explorer-pane-sync.ts`). When a launch carries browser tools (`AgentLaunchContext.inAppBrowser`):

- The system instructions require the `browser_*` tools for every page and forbid `open`,
  `xdg-open`, `start` and `Start-Process` with a URL and the provider's own browser tools.
- Codex starts with `-c skills.config=[…]` turning off its bundled `browser:control-in-app-browser`
  and `chrome:control-chrome` skills. Without this, "use the browser" made Codex drive the user's
  Chrome through its Browser plugin before it used the app. `-c skills.config` merges with the
  user's own skill switches.
- Claude disallows `mcp__claude-in-chrome`, and a `PreToolUse` Bash hook denies commands that open a
  URL in the system browser (`packages/server/src/server/agent/system-browser.ts`), in every
  permission mode.
- OpenCode ships no browser of its own; the instructions cover it.

Instructions alone did not hold: agents ran `open report.html` to show a page, and a project with
Vite's `server.open: true` opened `localhost` in the real Chrome on every `npm run dev`. So every
agent launch, with or without browser tools, also gets shims (spec 04 §27b item 3b,
`packages/server/src/server/agent-browser-shim/`):

- `$JAGENTDESK_HOME/agent-bin` first on `PATH`, holding `open` and `xdg-open`, and `BROWSER`
  pointing at `jagentdesk-browser.js` in the same directory. On macOS and Linux one file is a
  `/bin/sh` program inside a CommonJS file, so a shell, Python's `webbrowser` and Node all run it;
  Node only hands the arguments back to `/bin/sh`. Keep the shell part POSIX (Debian's `/bin/sh` is
  dash; the shim test also runs it under `/bin/dash`) and free of the `*/` comment terminator.
- The shim never runs the daemon's runtime (ADR-0075 §1). The packaged daemon runs on the Electron
  helper inside `JAgentDesk.app`; an old shim exec'd that path, so after the user deleted the app
  and copied in a new one, a detached coder's `open <url>` started the new, unapproved build and
  macOS asked for permissions. The shell talks to the daemon with `curl` (part of macOS); the
  daemon's Node is used instead only when the daemon is a plain Node, never Electron.
- The shim refuses anything that would start JAgentDesk itself: `open -a JAgentDesk`, `-b` with a
  JAgentDesk bundle id, a `JAgentDesk.app` or AppImage path, a `jagentdesk:` link. A folder that is
  only named `jagentdesk` still opens.
- `BROWSER` must end in `.js`. Vite (and Create React App) run such a file with Node and the URL as
  the last argument. With `BROWSER` unset, Vite on macOS drives an already-open Chrome through
  `osascript` and never calls `open`, so a PATH shim alone misses it.
- http(s) URLs and local `.html`/`.htm`/`.svg`/`.pdf` files go to `POST /api/agent-browser/open`
  (loopback, per-run agent token from `agent-bin/.endpoint.json`), which runs the same broker
  `new_tab` as `browser_new_tab` in the agent's workspace. `file:` URLs go as `fileUrl` and the
  daemon decodes them; percent-decoding in POSIX sh is not portable. A local file is served from
  `/api/agent-files/<token>/…` with its directory, so its relative CSS and images load. Any other
  argument (`open -a Preview x.png`, `open data.xlsx`) runs the real command unchanged. With no
  daemon or no browser host the shim exits 1 ("Could not reach JAgentDesk…" or "No JAgentDesk
  browser is connected; tell the user the path instead") and never falls back to the system
  browser.
- Codex rebuilds each command's shell from a snapshot of the user's login shell, which replaced
  `PATH` and dropped the shim. Codex starts with `-c shell_environment_policy.set.PATH/BROWSER`,
  which it applies on top of the snapshot. Claude Code's shell snapshot and OpenCode's session
  environment keep the shim first as is.
- OpenCode applies `PATH` and `BROWSER` per session, so they do not force a dedicated server.
- Windows: `explorer.cmd` and `BROWSER` only, still the Node program run with the daemon's runtime.
  `start` and `Start-Process` are shell built-ins that no PATH entry replaces; the instructions
  cover them.

## Pane layout

The browser pane shows the agent's steps in a 248 px column left of the page. The leftmost toolbar
button (`PanelLeft`, "Hide browser steps" / "Show browser steps") opens and closes it at every pane
width; closed, the page takes the full width.

- 760 px and wider: the column sits beside the page and the choice is stored per client
  (`steps-column-store.ts`), shared by every browser tab.
- Narrower: the column starts closed, the toggle opens it over the page for that pane only, and the
  Stealth and logins pills drop their text. The inspector opens at 525 px, where an inline column
  left the page about 270 px. Opening it there does not change the stored choice, so a narrow
  inspector does not reopen the column in every wide pane.

The page surface follows the page area through the pane's ResizeObserver when the column comes or
goes; the webview stays the same and does not reload.

A tab moves between panes without reloading because its webview never changes parent; the pane
only positions the webview's surface ([browser-capture-harness.md](browser-capture-harness.md#mechanism)).

## Desktop selection

`browser_list_hosts` lists connected windows, including windows with no tabs. With multiple
windows, `browser_new_tab` requires a `browserHostId` from that list. Existing tab commands
follow their tab's window. Copy the window name from Command Center to identify it; the name
and instance identity survive a renderer reload or daemon reconnect in that window.

## Open tabs list and per-tab profiles

Spec 04 §27d. Tabs the user is not looking at stay alive as webviews parked 1 × 1 px in the main
window (`packages/app/src/desktop/browser/resident-webviews.ts`) until they sleep (below), so the
desktop app lists every live webview, with Show, Close and Close all. Two entry points open the
same popover (`packages/app/src/desktop/browser/live-tabs/`):

- A globe button with a count badge in the sidebar host row, right before Notifications, listing
  every live tab. It is absent while no webview is alive. The badge turns warning or danger when a
  tab is Not responding or Crashed.
- A globe pill in an agent's composer track rail, listing only the tabs that agent opened
  (`openedBy` on the browser record). Its Close all closes only those tabs.

Keep the count out of the footer text rows: the user rejected a "N browser tabs open" line above the
Usage summary as easy to miss and crowding Usage.

- The list comes from the main process, not from tab state. Main sees every attached guest, including
  one whose browser id never registered, and its crash and hang events
  (`packages/desktop/src/features/browser-webviews/live-tabs.ts`). The renderer adds webview elements
  that have not attached yet and names each row from the tab that shows it.
- A webview no tab owns still gets a row, "Not in a workspace". Show gives it a tab in the workspace
  that opened it, or the open workspace.
- Show moves an inspector tab to the workspace's main pane (spec 38 §4.5), the same move as the
  inspector's "Open in main pane" button. The tab keeps its browser id, so the main pane adopts the
  same webview without a reload. Only a workspace with no main pane keeps the tab in the inspector,
  which renders only while the file explorer is open: Show opens it and selects the tab again after
  the explorer's own effect has focused Files or Changes.
- A hung CDP command marks its row "Not responding" through `setJAgentDeskBrowserNotResponding`
  (`browser-webviews/index.ts`).

## Sleeping tabs (spec 47.1, B9)

A tab no pane shows and no agent command touches for 5 minutes sleeps: the window destroys its
webview, which ends the tab's renderer process. The tab keeps its id, workspace tab, URL, title,
favicon and partition (cookies and storage live in the partition), and main keeps its scroll
position. Showing the tab, or any browser tool that needs the page, wakes it: the command waits
until main has registered the new guest and the page stopped loading, then runs. `list_tabs` keeps
listing a sleeping tab, so the broker does not drop the agent's tab id. A sleeping tab has no
webview, so the open tabs list leaves it out.

- **Who decides.** The window sweeps every 30 s (`packages/app/src/desktop/browser/tab-sleep.ts`).
  Main refuses while the tab has a pending dialog (ADR-0025), an unfinished download, a live view,
  audio or DevTools open (`packages/desktop/src/features/browser-webviews/tab-sleep.ts`).
- **Identity.** A woken tab is a new guest, so it goes through the identity apply before its first
  request like any other tab. The scroll position is read and restored in an isolated world; the
  page never sees it.
- **Lost on sleep.** Back/forward history and in-page state that is not in the partition (form
  input, JS memory). A tab the user or an agent keeps using never sleeps.
- `JAGENTDESK_BROWSER_TAB_SLEEP_MS` shortens the 5 minutes for tests and the perf bench. The
  `tab-sleep` group of the capture harness measures B9 in real Electron
  ([browser-capture-harness.md](browser-capture-harness.md)).

Before v0.1.108 every tab had its own partition, `persist:jagentdesk-browser-<id>`. Closing a tab still
clears that legacy partition, and `session.fromPartition` creates the directory when it is missing,
which left one empty directory per closed tab. Only a per-tab directory that already exists is
cleared now. At startup, per-tab directories without cookie rows, Local Storage origins or IndexedDB
databases are deleted (`packages/desktop/src/features/browser-profile-cleanup.ts`); ones with data
stay and get one log line. The shared `jagentdesk-browser` partition and every other partition never
match.

## Tabs on phones and the browser web app (ADR-0071)

Spec 04 §27f. A client without the webview (phone, browser web app) lists an agent's tabs from the
daemon, not from a desktop: `browser.tabs.list` and the `browser.tabs.changed` event, gated on
`server_info.features.browserTabsView` (`packages/app/src/browser-tabs-view/`).

- The daemon's list comes from the broker (`browser-tools/broker.ts`): a successful `new_tab` with
  an `agentId` records the tab, `close_tab` drops it, and each list request reconciles titles, URLs
  and tabs the user closed by asking every connected desktop for `list_tabs`. A tab whose desktop
  disconnected stays listed with `available: false` ("Open on a desktop to view"). The list lives in
  memory: a daemon restart forgets it.
- A tab showing a file inside the agent's workspace opens in the client's file viewer, which renders
  HTML. The broker maps the tab's `/api/agent-files/<token>/…` URL back to the file.
  `browser_new_tab` takes `file://` URLs and absolute paths of `.html`, `.htm`, `.svg` and `.pdf`
  through the same share as the `open` shim.
- Any other page opens the live view. The daemon starts the desktop's CDP screencast with the first
  watcher and stops it with the last (`browser-tools/tab-viewers.ts`), including when a client's last
  socket closes; it does not wait for the reconnect grace. Main
  (`browser-automation/screencast.ts`) sends JPEG at most 1280 px on the long side and 4 frames a
  second, drops unchanged repaints and asks a still page for a repaint once a second. Never stream PNG
  screenshots instead: polling full PNGs flooded the socket until it closed with 1006.
- Viewer input is the host command `view_input`: points and scroll distances are fractions of the
  viewport, so they survive any frame scaling. `view_screencast` and `view_input` stay out of the
  agent tools and the cockpit steps.
- Testing: desktop dev's Metro sets `JAGENTDESK_WEB_PLATFORM=electron`, so a browser pointed at it gets
  the Electron modules ("Browser is desktop-only"). Point the "phone" browser at a second, plain web
  Metro.

## Tabs of a workspace on another host (ADR-0065)

A tab of a workspace whose host is not local uses that host's partition,
`persist:jagentdesk-browser-host-<sha256(serverId)[:16]>`, so logins stay per host. "Clear browser data"
clears the shared partition and every host partition, including ones only left on disk.

- **Same identity.** Main installs the agentic-browser hooks (session identity, navigation Client
  Hints, permission policy, profile extensions) on a host partition before any webview may attach to
  it (`prepareHostBrowserSession` in `packages/desktop/src/main.ts`). Profile, stealth and IP-location
  changes reach every partition. A proxied partition keeps WebRTC on proxied UDP whatever the profile
  says.
- **Routing.** Loopback destinations (`localhost`, `*.localhost`, `127.0.0.0/8`, `::1`) go to the
  host's daemon; everything else goes to the active profile's proxy, or direct. A PAC script cannot
  do this: Chromium applies its implicit loopback bypass to PAC results, with or without
  `<-loopback>`. So the partition sends everything to a local SOCKS5 listener and the listener
  splits per destination (`packages/desktop/src/features/browser-proxy/internal/proxy-manager.ts`,
  `upstream-connect.ts`). The listener authenticates to the profile proxy itself, so the app's
  `login` handler never sees those requests. It is half-open: a client half-close must not cut the
  reply.
- **Tunnel.** The renderer mints a single-use ticket over the host's session (`workspace.write`);
  main opens a second WebSocket that starts with `tunnel_hello`. A relay or paired socket first gets
  the device-pairing `challenge`, which the tunnel skips. The daemon dials only its own loopback.
- **Routed hosts** (reached through another daemon, [Connected hosts](connected-hosts.md)) tunnel
  through that origin: main opens a client session to the origin and sends `tunnel_hello` as the
  first frame of a host channel; the origin forwards it and the destination redeems the ticket,
  refusing it when the link's admitted ceiling lacks `workspace.write`. Both daemons must advertise
  `routedNetworkTunnel`. Main can only authenticate to an origin on the local socket or pipe or on
  direct TCP (with its password): relay and tailnet origins need the paired-device signature that
  only the renderer holds (`desktop/src/features/browser-proxy/internal/routed-tunnel.ts`).
- **Hosts without the tunnel** (older daemon, tailnet connection, routed host whose origin main
  cannot reach) open the tab on this computer's network with the strip "This page loads from this
  computer, not from {{host}}". Tailnet is listed because the desktop's tsnet proxy address does
  not take a per-host target.
- **Testing on one machine.** Add the second daemon as `[::ffff:127.0.0.1]:<port>`: the app treats
  it as remote while it stays bound to loopback. Prove a page came through the tunnel by the owner
  process of the server-side connection (`lsof`), since both hosts share 127.0.0.1.

## Identity

A tab presents either the active fingerprint profile or, when none is chosen, a plain Chrome
identity.

- **Before the first request.** Electron starts loading a `<webview>`'s `src` before
  `did-attach-webview`, so the first URL is held until the identity (User-Agent, Client Hints,
  platform, timezone, locale and init scripts) is applied, then loaded. CDP commands wait for the
  tab's renderer; if it exits mid-apply, the tab gets a new one from `about:blank` and the apply
  starts over. With a profile, a tab whose identity cannot be applied, or is still pending after
  20 s, stays unloaded until it lands; without one the session's plain Chrome UA is the whole
  identity, so the tab loads.
- **Teardown.** When a tab is destroyed, the debugger's pending commands reject while
  `isDestroyed()` still returns false, and calling into the tab from those continuations kills the
  main process. Check `isGuestGone` (`packages/desktop/src/features/guest-teardown.ts`) after every
  await on a tab. For the same reason the window reloads a dead renderer on the next macrotask, not
  inside `render-process-gone`.
- **Everywhere.** Open tabs and popups get a new profile when it changes; cross-site iframes,
  dedicated workers and service workers get it through `Target.setAutoAttach`, including
  `navigator.platform` in workers. Shared workers are not CDP children of the page and take the
  process default User-Agent, so `app.userAgentFallback` follows the identity; the app window pins
  Electron's own UA.
- **Favicons.** Electron only reports a tab's favicon URLs; the app's tab strip and browser tabs
  list must never load them. An `<Image>` in the app window goes through the app's own session:
  Electron UA, the host's Accept-Language, no profile proxy. Every v0.12.2/v0.12.3 favicon request
  leaked the host identity that way. Main fetches the icon through the tab's session with the tab's
  identity headers (`packages/desktop/src/features/browser-webviews/favicons.ts`) and the UI renders
  only the `data:` URL it returns (`packages/app/src/desktop/browser/favicon-source.ts`).
- **At startup.** Tabs restored at launch wait (at most 5 s) for the app to send the active profile,
  so nothing they start — a shared worker in particular — keeps a missing identity.
- **Permissions.** The agentic session refuses `media`, `geolocation`, `display-capture`,
  `local-fonts`, `window-management`, `hid`, `serial`, `usb`, `midiSysex`, `idle-detection` and
  `speaker-selection` (Electron grants everything by default). `enumerateDevices` then lists one
  unnamed device per kind, like Chrome before the user allows access.
- **No app globals.** electron-log's preload is installed only in the app's own session, so pages
  do not see `__electronLog`.
- **Plain Chrome without a profile.** The User-Agent has no app or Electron tokens, Client Hints match
  Chrome's (also on navigation requests, which Electron does not send by itself), and the UA follows
  the engine's Chrome version.
- **Fingerprint checks.** Chrome APIs Electron lacks (`window.chrome.loadTimes`, `csi`, `app`) are
  shimmed with bound functions shaped like Chrome's (anonymous, with a prototype, printing
  `function () { [native code] }`), so no `Function.prototype.toString` patch is needed without a
  profile. `navigator.webdriver` is only patched when the engine does not already report `false`.
  With a profile, patched functions answer `[native code]` to `Function.prototype.toString`, canvas
  noise leaves solid fills exact and audio noise leaves silence silent, the reported screen is never
  smaller than the window, and a profile on the host's own OS reports the real GPU.
- **Timezone, locale and languages from the exit IP** (profile field `geoFromIp`, on unless a
  timezone is set by hand; "Match IP location" in settings; `matchIpLocation` on the profile agent
  tools). The exit IP is asked through the profile's proxy (`api.ipify.org`) and located on this
  device with DB-IP City Lite (downloaded monthly into `<userData>/geoip`, CC BY 4.0, "IP
  Geolocation by DB-IP"); the timezone comes from the coordinates (`@photostructure/tz-lookup`) and
  the language from the country (Unicode CLDR likely subtags). If the first lookup has to download
  the database, the profile is applied with its own values and located when the lookup finishes.
- **Persistence.** Fingerprint profiles and the active profile are stored in `config.json` and
  survive a daemon restart.

Measured on macOS arm64:

- 2026-10-01, CreepJS without a profile: 0% headless, 0% stealth, no lies.
- 2026-09-30: no profile and a macOS profile score 100 on iphey and "consistent, no masking" on
  PixelScan.
- A profile claiming another OS than the host stays detectable: CreepJS finds the JavaScript
  patches ("lies"), the host's fonts and GPU, and a shared worker's real `navigator.platform` and
  core count. PixelScan detects the claimed GPU. Use a profile on the host's own OS.

## JavaScript dialogs (ADR-0025)

`alert`, `confirm` and `prompt` in an agentic tab do not open a native box. The dialog becomes the
tab's **pending dialog** — `{ id, type, message, defaultValue?, url, openedAtMs }` — and the page
stays paused until someone answers it. Nothing is answered automatically and there is no timeout;
navigating away or closing the tab cancels it.

- **Command that opens a dialog.** It returns immediately with `pendingDialog` (result
  `{ command: "dialog", pendingDialog, handled: null }`).
- **Commands on a waiting tab.** They are refused with `browser_denied` and `pendingDialog`, because
  the page cannot run script. `screenshot`, `logs` and the navigation commands still run.
- **Agent answer.** `browser_dialog { browserId, action: "accept" | "dismiss" | "status", text? }`.
  `accept` presses OK, `dismiss` presses Cancel, `text` is the prompt's input (default: its default
  value).
- **User answer.** A bar in the browser tab shows the dialog with OK / Cancel and a text field for
  prompts. The first answer wins; the user's answer is reported to the agent in `dialogs` on its next
  command on that tab.
- **`prompt()` in the main frame.** Electron replaces it with a function that throws. The tab's
  preload (`browser-keyboard/guest-preload.ts`) installs a prompt that blocks on a synchronous IPC to
  the main process until the dialog is answered (OK returns the text, Cancel returns `null`).
- **"Leave site?"** (`beforeunload`) leaves the page and is reported in `dialogs`.
- **HTML modals.** `<dialog>` and `aria-modal` elements appear in snapshots as
  `dialog "<name>" [modal=true]`; the agent clicks their buttons like any other element.
- **Popups** opened with `window.open` are separate windows the user sees; they keep Electron's
  native dialogs.

Code: `guest-dialogs.ts` (pending dialogs), `service.ts` (`withDialogCapture`, the `dialog`
command), `packages/app/src/desktop/browser/pane/dialog-bar.tsx` (the bar).
