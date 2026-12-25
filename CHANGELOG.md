# Changelog

All notable changes to JAgentDesk are documented here. JAgentDesk versions its
own release line (now `0.16.1`); the many `v0.1.x`–`v1.0.x` tags in history are
inherited from the upstream [Paseo](https://github.com/getpaseo/paseo) fork and
do not correspond to JAgentDesk releases.

## v0.16.1 — 2026-12-26

A repair release for the phone app. An open Thinking sheet or running Shell command keeps receiving text,
choosing a host switches the whole app to it, and New workspace is one card above the message box. Fixed:
the subagents panel that counted agents but showed none, host tabs touching the edge, the crash when opening
a subagent's background task, blank Shell details on iOS, and paired machines listed as `srv_…`. The daemon
is unchanged. Full notes: [docs/releases/v0.16.1.md](docs/releases/v0.16.1.md).

## v0.16.0 — 2026-12-25

Speed and stability across linked hosts. The app keeps one workspace screen instead of stacking a hidden
copy on every trip from Settings or Devices, long chats open without freezing the daemon or the app, and
hidden long chats leave memory and come back where you left them. The first message shows at once in every
built-in chat, a subagent's thought is one "Thinking" row, and only open subagents stream their text. The
daemon no longer stops when a paired device refuses a shell request. The agents panel has one tab per host,
the project list never filters itself, agents created on another host show there at once, and remote-machine
tools can be approved once, in the chat, or always. Full notes: [docs/releases/v0.16.0.md](docs/releases/v0.16.0.md).

## v0.15.0 — 2026-12-24

Agents on one machine can find, message and start agents on another, including agents that were
already there. Settings → your host → Connected hosts links two hosts with one tap; the calling
chat shows a "Remote calls" group with the live state of each called agent and opens its real chat;
the receiving chat names the caller and its host; and devices paired with one host reach the hosts
linked to it. A reply interrupted by a message no longer repeats or loses a part when the chat is
opened mid-turn. Full notes: [docs/releases/v0.15.0.md](docs/releases/v0.15.0.md).

## v0.14.1 — 2026-12-22

Second release of the 0.14.0 line: the Generative UI plugin shipped in v0.14.0 actually renders
now (its hooks still destructured the Paseo SDK and crashed on every turn), Claude Opus 5.6 and
Sonnet 5.6 join the model manifest, the mobile compact header's ⋯ menu becomes the full Workspace
actions sheet (closing the last two gaps: reopen closed tab and archived agents), and two
browser input-safety fixes stop agent typing from reaching the chat composer or crashing the
tab. Full notes: [docs/releases/v0.14.1.md](docs/releases/v0.14.1.md).

## v0.14.0 — 2026-12-22

First stable release of the 0.14.0 line: the daemon no longer fails to start when a restored
finish subscription's child already finished (startup crash-loop), and the desktop SIGSEGV fix
plus latest-release workflow change from v0.13.0-beta.3. Full
notes: [docs/releases/v0.14.0.md](docs/releases/v0.14.0.md).

## v0.13.0-beta.3 — 2026-12-22

Third beta of the 0.13.0 line: the desktop app no longer dies with SIGSEGV after long sessions
(DevTools protocol notification dispatched into a freed `webContents.debugger` client — worked
around in the app by detaching the debugger before teardown, upstream electron/electron#53376).
Full notes: [docs/releases/v0.13.0-beta.3.md](docs/releases/v0.13.0-beta.3.md).

## v0.13.0-beta.2 — 2026-12-21

Second beta of the 0.13.0 line: the mobile subagent panel no longer crashes with "Unable to show
this panel" (the sheet context bridge now carries the command center registry), plus memory
diagnostics for the daemon (loopback-only V8 inspector flag, `memoryRetainedTimelines` metric,
structural memory soak suite). Full
notes: [docs/releases/v0.13.0-beta.2.md](docs/releases/v0.13.0-beta.2.md).

## v0.13.0-beta.1 — 2026-12-21

First beta of the 0.13.0 line: the 20261220 daemon update, usage-limit auto-rollover with demand
paging and Reopen (spec 49), Force stop (spec 50), failover/rollover push notifications, the
Paseo 0.20.3 + main small-fix port, the first two Paseo 0.22.1 security ports (upload frame
validation, per-agent MCP capability tokens), and the skills picker "Loading skills…" fix. Full
notes: [docs/releases/v0.13.0-beta.1.md](docs/releases/v0.13.0-beta.1.md).

## v0.12.16 — 2026-12-09

Ports the Paseo 0.20.1 and 0.20.2 release fixes and the small valuable fixes on main since 0.20.0
(24 ported, 1 partial, of 65 commits; ledger in [docs/paseo-port/0.20.1-0.20.2-and-main.md](docs/paseo-port/0.20.1-0.20.2-and-main.md)).
A hung Codex app-server no longer wedges the agent: a second Stop escalates to killing and restarting
it, with loud kill-failure and pending-request rejection folded in. Also: structured error codes for
failed agent creation, the caller-policy simplification, importable-session and worktree-cleanup fixes,
plugin notification isolation, and app fixes (math rendering, popstate, color scheme). Full notes:
[docs/releases/v0.12.16.md](docs/releases/v0.12.16.md).

## v0.12.15 — 2026-12-08

Hotfix: the phone app no longer crashes with "Invariant failed" when opening a workspace. The v0.12.14 phone
tab switcher was the only component that registered the workspace panels and only renders while its workspace
is focused, so a retained but unfocused workspace crashed while rendering its mounted tabs. Panel registration
now happens when the pane content model is built. Full notes:
[docs/releases/v0.12.15.md](docs/releases/v0.12.15.md).

## v0.12.14 — 2026-12-08

FigCraft removed (designs kept on disk); Tailscale on the host gets an Enable switch, sign-out from the host's own app and a
Remove that sticks; the phone top bar switches between a workspace's agents; a Reconnecting bar above the composer with queued
sends that survive a restart; host stats no longer stuck on "–"; lower idle CPU and memory; most of Paseo 0.20.0 (security,
~40 fixes, faster startup, compressed connections, LaTeX, workspace switcher, Command Center sub-lists, plugin shortcuts,
live daemon passwords). Breaking: Claude Code with MCP servers needs 2.1.326 or later. Full notes:
[docs/releases/v0.12.14.md](docs/releases/v0.12.14.md).

## v0.12.13 — 2026-12-07

The host daemon's memory stays flat (closed OpenCode sessions no longer stay alive, about 70 MB an hour); OpenCode
agents with subagents load their history again; FigCraft is built into JAgentDesk and opens heavy Figma files page by
page, with Figma account sign-in only, team switcher, Recents, All folders, who is viewing and comments; Settings →
Host → Tailscale shows the host's node and signs it out; Paseo 0.19.2 and 0.19.3 (inline skills for OpenCode and
Codex, no finish-notice wake loops, Desktop attachments across windows). Breaking: Figma personal access tokens and
OAuth are removed. Full notes: [docs/releases/v0.12.13.md](docs/releases/v0.12.13.md).

## v0.12.12 — 2026-12-05

The phone app no longer crashes (sideways lists outside the side panels) and shows last-known projects, agents and
saved messages while the host is offline. FigCraft reworked: click to open, real page tiles, page-by-page Figma import,
a new Import dialog with progress and Cancel, a settings card and clearer Live sync sign-in. The Sideload tool notes
moved into the Device card. Paseo 0.19.1: queued messages kept on direct sends, held batches, agent messages default
to steer. Full notes: [docs/releases/v0.12.12.md](docs/releases/v0.12.12.md).

## v0.12.11 — 2026-12-04

One app shell for every theme; a back button on device pages; Sideload as its own plugin; FigCraft (off by default)
with Figma accounts, Save to Figma for every provider and opt-in Live sync; the Paseo 0.19.0 port with durable
message queues and chat history owned by the host; Enable tools groups, Connected clients and plugin approval; another
performance round (about 430 MB idle against Paseo's 577 MB). Breaking: relay requires protected end-to-end
encryption, so update desktop and phone together; the CLI and daemon need Node.js 22.16 or later.
Full notes: [docs/releases/v0.12.11.md](docs/releases/v0.12.11.md).

## v0.12.10 — 2026-12-02

Performance release: lighter desktop/CLI startup, on-demand plugin surfaces and Kubernetes/SSH/database drivers,
less background work while hidden, bounded timeline and highlight caches, and smoother Markdown streaming and
workspace switching. Voice mode releases the microphone after a disconnect.
Full notes: [docs/releases/v0.12.10.md](docs/releases/v0.12.10.md).

## v0.12.9 — 2026-12-01

Fix release: agents open again in the desktop app (chat view seeded with the real connection state after the relay →
local switch, Paseo #11029); iPhone touch in Sims (the codesign path now signs nested `.xctest` bundles and their
frameworks); clearer WebDriverAgent start errors with re-sign from Enable touch; WebDriverAgent exit output logged.
Full notes: [docs/releases/v0.12.9.md](docs/releases/v0.12.9.md).

## v0.12.8 — 2026-12-01

MCP Manager (agents find, install with approval, connect and use any MCP on every provider); Remote devices without "Take
control", multi-monitor display picker and All displays for people and agents; a real Windows Shell tab (ConPTY) and a fix for
resumed uploads on Windows; Sims iPhone touch fixed and 30 fps live view with direct typing; iPhone through a Mac/Linux host
on the real iphone-control. Full notes: [docs/releases/v0.12.8.md](docs/releases/v0.12.8.md).

### Changes

- MCP Manager built-in plugin (ADR-0078): registry search, approval card with pinned versions, OAuth/API-key Connect on
  desktop and phones (relay hand-off page), `mcp__<server>__<tool>` tools for every provider, "Use when", Settings → MCP
  servers, MCP pill; one install per host (same server → reuse, other version → update card).
- Remote devices (ADR-0082): no Take control; "Display 1 ▾" picker with All displays; `display` on device tools.
- Windows device agent: Shell tab through ConPTY; Ctrl+C reaches the shell; Go tests run on Windows in CI.
- Sims (ADR-0080): WDA MJPEG 30 fps, scrcpy H.264 pass-through, direct typing, shared live view with Remote devices.
- iOS host: no named iphone-control instance; state from the control socket; tray Add iPhone / iPad and Sign in with
  Apple ID; "Signing needed".
- Agent messages (ADR-0081): trailing markers, compact child turn-end rows, both formats read.
- Upstream fixes and features from Paseo 0.18.0–0.18.2.

### Fixes

- Sims iPhone touch: the WebDriverAgent record is found after signing ("Touch is not on for this device yet").
- Windows uploads: rename retried while another process holds the file.
- Agent panel history-sync notice is a compact row with a labelled Retry.

## v0.12.7 — 2026-12-01

Remote devices like remote desktop software: H.264 live view with OS encoders (30–60 fps, adaptive, JPEG fallback), pointer
drawn in the app, two-way clipboard, typing straight into the device, Keys/View menus; a per-device agent chat; co-control
with Pause agent; real Disconnect; one-click OpenH264 on Linux; Windows agent crash and 30 s input stall fixed; the app no
longer starts by itself. Full notes: [docs/releases/v0.12.7.md](docs/releases/v0.12.7.md).

### Changes

- H.264 device video (ADR-0076): Windows Media Foundation + DXGI, macOS VideoToolbox, Android MediaCodec, Linux OpenH264;
  WebCodecs decoding (WebView on phones); bitrate/picture-size control; keyframe requests; cursor and clipboard channels.
- Remote-desktop input: app-drawn pointer, button down/up, pixel scroll, Keys menu, fullscreen, fit/100 %, pointer lock,
  phone gestures; type straight into the focused live view (ADR-0074 §3).
- Device page: the device's own agent pane with its composer docked; no Send-to picker; co-control with Pause/Resume agent;
  Disconnect keeps the device offline until Reconnect (ADR-0074).
- Linux device agent: "H.264 video (OpenH264)" tray switch / `openh264` CLI downloads Cisco's pinned, hash-checked binary
  (ADR-0077); app hint in the View menu.
- Prioritized writer per relay connection; adaptive 15 fps JPEG live view; resume after a device drop (ADR-0074 §2, §4).
- No silent app launch (ADR-0075): shims never run the bundle, `jagentdesk open` never starts the app from an agent, Stop all
  detached processes, Quit and stop the daemon, quit when the bundle is replaced, launch-cause log.

### Fixes

- Windows device agent crashed every 3–4 min while its screen was watched (system callback limit).
- Input froze for 30 s on a slow link with a busy device (bitrate control index panic hung the stream and read loop); the
  daemon no longer waits > 1 s behind an unanswered input, lost answers fail at once, the app no longer holds pointer moves.
- A failed live start no longer leaves a stale stream that resumed twice after every reconnect.
- H.264 encoder no longer closed while encoding (silent agent exit on a picture-size change).

## v0.12.6 — 2026-11-30

Remote devices (AI computer use over the relay: Windows/macOS/Linux/Android device agents, iPhone through a host; shell and
two-way files; remote_run on devices), agent progress board, detached processes, bot chat trackers, the agent's browser
tabs on phones, Ledger tab fix, worktrees in non-git folders. Full notes: [docs/releases/v0.12.6.md](docs/releases/v0.12.6.md).

### Changes

- Remote devices built-in (ADR-0072, default on): relay `device` role with setup codes, device agents (Go desktop, Kotlin
  Android, iOS host via iphone-control), `device_*` agent tools with owner consent, lease, sensitive-action approval, audit;
  chunked resumable file transfer; `remote_run` on device agents; Devices section (list, grid, Screen, Files, Shell, Activity).
- Agent progress board (ADR-0073): `report_progress`, inferred ledger/coders/wait loops, no-model reminder, Progress pill.
- Detached processes found by `JAGENTDESK_AGENT_ID` with a "detached" pill and Stop (ADR-0073 §6–8).
- Bot chats get the agent chat's tracker rail; OpenCode v2 `subagent` tool recognised (spec 37.4.2).
- Phones see the agent's desktop browser tabs: Globe pill, file viewer, live view with touch input (ADR-0071).
- Worktrees lists repositories inside non-git project folders and credits agents that ran `git worktree add`.

### Fixes

- Ledger tab view capped (~64 KB) and fitted in ~1 s; phones refetch at most every 5 s.
- Model picker list scrolls again; desktop-app uploads no longer hang; no nested buttons in sidebar rows; agent tool
  catalog cached per agent.

## v0.12.5 — 2026-11-29

Sentry plugin (sign in from your own browser, scope-aware agent tools with triage behind permission cards, PII masked for
agents, cockpit after Sentry's pages) and the composer's model list scrolls again. Full notes:
[docs/releases/v0.12.5.md](docs/releases/v0.12.5.md).

### Changes

- Sentry built-in plugin (ADR-0070, default off): `sentry_*` agent tools (issues, events, traces, releases, alerts, crons,
  replays; triage and comments for Can triage connections behind permission cards), Sign in with browser (device
  authorization or OAuth + PKCE through the system browser) or auth token, cockpit for Issues, Issue details, Traces,
  Releases, Alerts, Crons, Dashboards, Replays.

### Fixes

- Model picker popover: the model list owns its scrolling inside a bounded box again (port of Paseo's combobox body), so
  long lists scroll.

## v0.12.4 — 2026-11-29

SigNoz plugin (agent tools by role, browser sign-in or API key, full cockpit), "Thinking…" row that stayed on fixed,
Worktrees page (built-in plugin), machine stats under Usage, background task Activity tree, remote-workspace browser tabs
through their host, collapsible Agentic browser steps column. Full notes: [docs/releases/v0.12.4.md](docs/releases/v0.12.4.md).

### Changes

- SigNoz built-in plugin (ADR-0069, default off): `signoz_*` agent tools (read for Viewer; writes for Editor/Admin behind
  permission cards), Sign in with browser or API key, cockpit for Services, Traces, Logs, Metrics, Dashboards, Alerts,
  Exceptions.
- Worktrees built-in plugin (ADR-0067, default on): worktrees page with attribution, size, status, remove/clean up; an
  agent's worktrees.
- Machine stats row (CPU/RAM/Disk/Net) under Usage, sampled only while watched (ADR-0066).
- Background task Activity tab: process tree cards and progress milestones (ADR-0068).
- Browser tabs of a remote workspace load through that host's daemon over relay or direct (Paseo #10944, ADR-0065).
- Agentic browser steps column can be closed and is remembered.

### Fixes

- "Thinking…" row and timer no longer stick after a chain of autonomous turns (timeline sync kept its catch-up duty; the
  held footer ends with its turn); a Claude turn whose own reply is aborted ends instead of running.
- Desktop dev overrides for userData/home are resolved to absolute paths.

## v0.12.3 — 2026-11-28

Notification list behind the bell, background task output files and scripts, resizable inspector with no-reload pane moves,
favicon identity fix, phone Memory and background-sheet fixes, push batch fix, steadier chat, Paseo 0.18.1. Full notes:
[docs/releases/v0.12.3.md](docs/releases/v0.12.3.md).

### Changes

- Bell with an unread count and a notification list kept by the daemon (500 items / 30 days), read state shared by devices.
- Background task details follow redirect files, show the script and the agent's last read (ADR-0064).
- Resizable inspector, Open in main pane, Show into the main pane, pages kept alive across panes (Paseo permanent surfaces).
- Browser tabs count next to the bell and a pill above the agent's composer.
- Workspace agents on phones; bot tree keeps Home Chat and workers after a restart.
- Paseo 0.18.1: Pi queueing, OpenCode v2 approvals and idle unload, ACP reopen after idle exit, GitLab fork MR jobs, Kimi/GLM/
  enterprise usage, host-wide metadata instructions (commit messages and PR text only), Command Center order, ref picker,
  composer autocomplete, iOS status bar.

### Fixes

- Favicons fetched with the tab's identity (no host UA/Accept-Language leak); agent tabs open the inspector on that tab.
- One settled compaction row; theme colours for notices; re-grounding/handoff sheets steady while streaming; bot item notes
  one line and folded.
- Background work popover/sheet no longer opens by itself (desktop and phones); one header on phone pages; Memory layout.
- Expo pushes split per project, malformed tokens dropped, error codes logged; Android pushes at high priority.
- New Workspace existing-worktree and ref actions restored.

## v0.12.2 — 2026-11-27

The desktop app no longer quits when a browser tab or its window renderer dies; background browser tabs are visible; bot
automations on Schedules; bot and Telegram fixes; Paseo 0.18.0. Full notes: [docs/releases/v0.12.2.md](docs/releases/v0.12.2.md).

### Changes

- In-app browser tabs: a count next to the notifications bell and a pill above the agent's composer list every live tab
  (title, host, workspace, agent, Loading / Not responding / Crashed) with Show, Close and Close all.
- Bot automations are core schedules owned by the bot, listed on the Schedules screen with a bot filter; existing ones move
  over on first start.
- Paseo 0.18.0: per-device notification settings and a plugin notification API, diff/patch highlighting, agent-profile system
  prompts, reliable OpenCode turn stops, Pi steering, PR fetch from the right remote, gentler ACP probing, Antigravity
  thinking levels.

### Fixes

- Desktop main process no longer stops when a browser tab is torn down during its identity apply, when a held tab never gets
  a renderer, or when the window renderer is killed; the identity apply times out after 10 s and the tab shows Not
  responding. Closing a tab no longer leaves an empty profile folder; empty ones are removed on start.
- Bots: first-run screen leaves when the bot speaks, with Try again on failure; Telegram owner linking with a deep link and a
  live Linked state; clearer approval cards, Needs you rows and item activity.
- Phones: a chat reopened after hours reaches its newest messages without restarting the app (bounded catch-up, Paseo #3329).
- Chat: a table written directly under a line of text renders as a table (Paseo #8485).
- Composer send button shows only with something to send and matches the size of the buttons next to it (Paseo 0.18.0).
- Composer and sidebar: failed subagents first, one-line background rows with Dismiss all, steady command block on phones,
  Usage summary back after a window reload, spaced from the Connection card, with each provider's own icon.

## v0.12.1 — 2026-11-27

Fixes Devices, Clusters, Data and Workbench crashing with "Invariant failed" when they show their agent chat. Full notes:
[docs/releases/v0.12.1.md](docs/releases/v0.12.1.md).

### Fixes

- Embedded agent chats outside a workspace get one shared set-up from the plugin host API; without a workspace sheet host the
  composer tracker pills no longer open a sheet.

## v0.12.0 — 2026-11-27

Bots that work and look like Orca's, reachable from GitHub, GitLab and Telegram and shareable by link; background task details
with live output; Paseo 0.17.6. Full notes: [docs/releases/v0.12.0.md](docs/releases/v0.12.0.md).

### Changes

- Bots: sidebar section with mascots, status and worker tree; bot page with Home Chat and Home/Connectors/Chats/Files panel;
  workers in new worktrees; items with quick answers; Look around and Tidy memory; Soul and Memory editors; templates; Hand to
  bot; optional Review before done; phone drawer, bot panel sheet and quick replies.
- Bot connectors for GitHub (HMAC) and GitLab (secret token) webhooks and Telegram through the relay Worker; the gh polling is
  removed.
- Share a bot by an encrypted link (needs the relay's R2 bucket).
- Background task detail with live output (Claude, OpenCode).
- Composer trackers as one row of pills; Paseo 0.17.6 (Settings by device and host, model picker keys, archive restore, git
  fetch without D-Bus, AppImage env).

### Fixes

- iPhone/Android: chat no longer goes blank when the keyboard opens.
- Sidebar Usage summary stays through reconnects and reloads.
- After a daemon restart a bot continues only the turn the restart cut.

## v0.11.1 — 2026-11-27

Phones connect after pairing again; long agents stop redoing old work; agents never open the system browser; bot permission
cards answer; Paseo 0.17.4–0.17.5 ported. Full notes: [docs/releases/v0.11.1.md](docs/releases/v0.11.1.md).

### Changes

- OpenCode agents get JAgentDesk tools through the OpenCode plugin and run their own MCP servers on a shared server
  (per-session path on OpenCode ≥ 2.0.29, `mcp.add` fallback on older servers).
- Settings → Diagnostics → Connection log with Copy logs.
- From Paseo 0.17.4–0.17.5: redesigned host picker, multi-select archiving in the sidebar, agent profiles settings and drawer,
  Add project sheet, Import Session provider errors, plugin worktree managers and sandbox launcher, Claude MCP over stdin,
  parent notifications while a child has background work, Git watcher and Push/Pull improvements, performance fixes.

### Fixes

- iPhone/Android: the phone validator lacked the envelope and per-message validators, so every daemon message was rejected
  after pairing ("challenge timed out").
- The per-turn goal reminder no longer recites the oldest user message; handoffs list user messages newest first; agents know
  their own id.
- `open`, `xdg-open`, `$BROWSER` and dev servers' auto-open (Vite `server.open`) open in the app, never the system browser.
- Bot permission cards: requests OpenCode forgot are dropped, failed answers stop the spinner, cards sit under Needs you, cards
  show the request; closing a bot's tab no longer archives the bot.
- Closing an agent tab no longer opens several blank New Agent tabs.
- Failover/child-provider Add provider form; sidebar Usage summary; desktop uses the local route to its own daemon; Codex no
  longer asks twice before JAgentDesk tools.

## v0.11.0 — 2026-11-26

Agents that keep their context across providers, compactions and sessions. Full notes:
[docs/releases/v0.11.0.md](docs/releases/v0.11.0.md).

### Changes

- Switch an agent to another provider mid-conversation with a structured handoff (session ledger), and resume a provider's own
  session when switching back.
- Failover to the next provider when one hits its usage limit, with push notifications; child agents on other providers.
- Memory (project + global) with automatic recall, "Used N memories", and Remember this.
- Re-grounding after compaction, ledger reminder at 80 %, cited lessons with validation and expiry, project rules from lessons,
  Rollover and Capture lessons.
- Native fork for Claude; forks never archive the source.

### Fixes

- Phone pairing over the relay (QR replaced on connection change, re-pair of a known device, empty device signature on iOS);
  relay Worker close handling and log volume.
- JAgentDesk tools recomputed every turn and self-healing for every provider; browser agent stays in the app; agents use
  JAgentDesk's Jira tools; Jira key chips in the composer.
- Provider refresh no longer piles up OpenCode/Claude helper processes; reopening long agents is fast.
- Archive shortcut ignored while typing (Undo 8 s); background-task track, rows and Recents line; Settings descriptions, scroll
  divider and empty states; paired devices list with Revoke.

## v0.10.1 — 2026-11-26

A fix release for v0.10.0. Full notes: [docs/releases/v0.10.1.md](docs/releases/v0.10.1.md).

### Fixes

- iOS app no longer crashes on launch (`navigator` polyfill installed before any module loads; Paseo #6734).
- Desktop plugins load again: `typescript` ships with the app and built-in plugins compile from
  `app.asar.unpacked`.
- Docker: `docker events` watchers no longer pile up (local and SSH).
- Bots: a bot can be created with an empty Identity; each form field shows its own error.
- The desktop's own daemon is labelled Local and its hello is device-signed on the probe path too.
- Releases are no longer marked Latest before their files are checked.
- Desktop: page title rows drag and zoom the window; macOS traffic lights line up with the logo.

### Changes

- First run: no "Connect type" chooser. Desktop connects to its own daemon; phones pair by QR code or link
  through the relay, with Tailscale optional (ADR-0056).
- Bots: searchable Provider and Model pickers, slug from name, in-app help (empty-state card, field hints,
  How to ask, How bots work).
- Full-width pages with one 32 px margin, a description line on every page, 14 px sidebar/buttons/menus, Tools
  open by default under the main menu.
- 44 px rows in History, Docker, Kubernetes, Databases, SSH servers, Schedules and bot items.
- iOS IPA built with Xcode 26.

## v0.10.0 — 2026-11-26

A new app, a second way to reach your daemon, and features you can switch off per host. The Gumloop theme
replaces ClickUp with one sidebar on desktop and a drawer on phones. An encrypted relay works alongside
Tailscale. Docker, Kubernetes, Databases and fourteen other features are built-in plugins. Bots replace
Team mode, daemons can connect to each other, and Usage shows your plan limits. JAgentDesk now includes
Paseo 0.11 through 0.17.3.

### New UI (Gumloop theme, one sidebar, mobile drawer)

- Gumloop light and dark themes are the new default and replace ClickUp; ClickUp, ClickUp Dark and the
  automatic theme switch over. Other colour themes stay available with the classic layout.
- One desktop sidebar: host, New agent, Home, History, Schedules, Skills, Bots, Market, Usage, Insights,
  a Tools group, Projects, and a footer with plan usage, the connection card and Pair device / Settings /
  Notifications / More. Workspaces, Settings and tools drill in with a back arrow. ⌘\ / Ctrl+\ collapses
  it.
- Phones: no tab bar; the sidebar opens as a drawer, panes open as sheets, Settings are grouped tiles,
  Scripts have their own pages.
- Composer with a gradient frame, fullscreen editing and model / effort / permission pills.

### Relay alongside Tailscale

- An end-to-end encrypted relay (Cloudflare Worker) reaches the daemon in addition to the embedded
  Tailscale listener. Pairing links carry both routes; the app fails over between them; Settings → host →
  Connections enables the relay per connection.
- `jagentdesk relay reset` clears the relay ownership pin after moving a daemon.

### Built-in plugins with per-host toggles

- Docker, Kubernetes, Databases, Argo CD, SSH servers, Remote tasks, Custom API providers, Jira, Forge
  Hub, Devices & simulators, Workbench, Skills, Spec mode, Autonomous run, Insights, Session sharing and
  Agentic browser are built-in plugins, listed in Settings → host → Plugins with a switch each.
- Turning one off hides its screens and agent tools on that host and stops its services; data is kept.
  Autonomous run, Session sharing and Agentic browser are off by default.
- Bundled provider plugins: Antigravity, Muse Code, Hoplite, fx and goose. Worktree include and the Usage
  sources are built-ins too.

### Bots replace Team mode

- Team mode and the agent forum are removed. Bots are long-lived assistants on Supervisor → Lead → Peer
  with chat, items, memory, schedules and settings; workers run in their own worktrees and BA / Tester /
  Pentester cross-review checks their results.
- Slack: a bot can talk in Slack; events reach the daemon through the relay Worker.

### Connected hosts

- Pair one daemon with another (SAS codes, no password or SSH); agents start and message agents on the
  other host, files move between hosts, and remote finishes are tracked across restarts.
- `jagentdesk host ls | add | update` manages connected hosts.

### Usage and Insights

- Usage cards per account (Claude, Codex, Copilot, Cursor, OpenCode Go, OpenRouter, Kimi, Grok, MiniMax,
  Z.ai) with limits, reset times and run-out forecasts; reorder, hide, pick the host, turn sources on or
  off; usage in the sidebar footer and in each agent's context details.
- `jagentdesk usage ls` and `usage inspect`.
- Insights stays as a built-in plugin, now with per-turn metrics.

### Paseo 0.11 → 0.17.3

- Terminal: 10,000 rows replayed as ANSI on reattach; terminals survive daemon restarts and updates;
  native renderer on iOS and Android; paste and drop files.
- Composer: skills in the slash menu, long-press Send to queue, ↑/↓ recall, send-shortcut choice.
- Chat: completed turns fold behind "Worked for …", tool calls group, a rebuilt native chat list,
  per-turn metrics.
- Markdown: one enriched renderer for chat and files; file panel with Preview and editable CodeMirror
  Source; selectable diffs.
- Command Center tabs, recent and archived workspaces, rewind; workspaces from existing worktrees,
  branches or pull requests; archive with undo.
- OMP as a first-class provider, Codex Fast/Ultrafast, provider updates in Settings, model catalogs
  refreshed every 30 minutes, new Claude models.
- Expo 57 / React Native 0.86.

### Agent lifecycle and messaging

- Idle agents release their process after one hour and resume on the next message (Settings → host →
  Agents → Release idle agents).
- Agent-to-agent messages queue until the recipient's turn ends (`steer` and `interrupt` remain).
- Parents are woken after a daemon restart; background work and heartbeats can be listed and stopped.

### Security

- SAS pairing for desktop and mobile: both screens show a six-digit code and you approve on both.
  **Apps older than 0.10.0 cannot pair new devices with this daemon — update the app.** Paired devices
  keep working.
- Signed reconnect, tailnet node pinning for every device kind, and WhoIs admission in the embedded
  Tailscale bridge (peers must be on the same Tailscale account).
- Embedded Tailscale 1.80.0 → 1.106.1.

### Removed

- Team mode and the agent forum (data kept on disk), Activity graph and Figma (old config keys are
  ignored; stored Figma credentials and cache are deleted once at start), the ClickUp theme.

### Fixes

- The daemon no longer crashes when a client disconnects while a message is being delivered; a reload
  no longer fails with "Session delivery is closed".
- Phones recover a dead host connection within seconds of returning to the foreground.
- Hundreds of upstream fixes across chat, Markdown, diffs, workspaces, schedules, terminals, the CLI and
  the Claude, Codex, OpenCode, Pi, OMP and ACP providers. The release notes list them all:
  [docs/releases/v0.10.0.md](docs/releases/v0.10.0.md).

## v0.9.59 — 2026-11-16

Custom API providers: point JAgentDesk at any OpenAI- or Anthropic-compatible model server — including
one you installed on your PC — and use its models in chat. Bypass mode now really skips permission
cards, OpenCode agents see JAgentDesk tools from the first message, and the phone reconnects after
coming back from the background.

### Added

- **Custom API providers** (Settings → Providers → Custom API providers). Add an OpenAI-compatible or
  Anthropic-compatible endpoint, pick its models (or press **Discover models**), and they show up in the
  composer right away — no daemon restart. OpenAI-compatible endpoints run through OpenCode, Anthropic-
  compatible ones through Claude Code; each thinking option you define is sent as the matching reasoning
  setting.
- **Three routes:** _Direct_; _JAgentDesk Tailscale_ for a server listening on its tailnet address; and
  _Through SSH server_ for a model that only listens on `127.0.0.1` of a machine you already added under
  SSH (for example the PC used for remote tasks). For the last two the daemon opens a local port on this
  machine and forwards it, so agents reach the model even when the Mac has no Tailscale app running.
- **Agents can manage providers:** `provider_list`, `provider_test`, `provider_add`, `provider_update`,
  `provider_remove`. Ask an agent to install a model server on your PC with `remote_run` and add it —
  adding, changing and removing ask for permission (not in bypass mode); the card never shows the key.
- **API keys stay in the daemon's encrypted secret store.** They are never written to `config.json`, never
  returned to the app or to agents, and never logged. An Anthropic-compatible provider never inherits your
  own Anthropic key or Claude login.
- `ssh_forward_start` / `ssh_forward_stop` are available to every agent with a working folder, so a shell
  command on this machine can reach a port on a remote machine.

### Fixed

- **Bypass mode is respected.** When an agent runs unattended (Claude _bypass permissions_, Codex _full
  access_, OpenCode auto-accept), JAgentDesk tools no longer stop for a permission card.
- **One permission card, with details.** Claude no longer asks a second time (with "No additional
  details") for JAgentDesk tools that already ask through their own card.
- **The right tool for remote machines.** From a project chat, `ssh_run` on a machine enabled for remote
  tasks now tells the agent to use `remote_run` (with `sendCode: false` when no project code is needed, e.g.
  installing software), so installs and jobs show as job cards.
- **OpenCode agents see JAgentDesk tools from the first message.** OpenCode reported its MCP connection
  before the tools were listed; the daemon now waits until the session has the `jagentdesk_` tools.
- **Phone reconnects after the background.** iOS can reclaim the app's sockets while it is suspended; the
  embedded Tailscale bridge then never accepted connections again until the app was killed. On returning
  to the foreground the app now reopens the local port (same port when possible), checks the tailnet within
  5 seconds, restarts the embedded Tailscale node from its saved state if needed (no new sign-in) and
  reconnects. The bridge no longer spins on a dead port.

### Verification and current limits

- Custom providers were checked against a real model server (Ollama) reachable only through an SSH host:
  Discover models through the SSH route, live composer update after save, chat with tool calls through
  OpenCode, `low`/`high` thinking sent as `reasoning_effort` (seen in the server's request log), no key in
  config, logs or app messages, three permission cards in normal mode and none in bypass mode.
- Not yet checked live: the _JAgentDesk Tailscale_ route and an Anthropic-compatible endpoint (covered by
  tests only). Small models on a CPU may not finish an OpenCode turn: OpenCode's prompt is long, so give the
  model server a large context window.
- The phone fix is covered by bridge and app tests and rebuilt iOS/Android libraries; it has not yet been
  confirmed on a physical iPhone after a long time in the background.
- Permission cards of other providers' MCP tools still show "No additional details" when the tool gives none.
- Protocol: new `providers.custom.*` requests; provider entries may omit `description`. Older apps ignore
  them.

## v0.9.58 — 2026-11-10

Remote tasks from any folder: `remote_run` no longer needs git, can send only the folders you name,
or run without sending code. `ssh_run` results now show as a card, and job cards render for every
agent provider.

### Added and changed

- **No git required.** By default `remote_run` sends the agent's current folder. Outside a git
  repository it skips dependency, cache and VCS folders (`node_modules`, `.venv`, `__pycache__`, `.next`,
  `.git` and similar); every git repository found inside keeps following its own `.gitignore`. `.env`,
  private keys and similar files are still never sent; limits stay 1 GiB per run and 100 MiB per file,
  and size limits are now checked before any file is read, then files are hashed as a stream.
- **Choose what to send.** `source` sends only the folders you name (one or several, inside the
  current folder); each lives in its own `sources/<name>` on the target and
  keeps its dependencies between runs. `sendCode: false` runs a command in a separate empty `nocode/`
  folder without sending anything. The permission card lists every source, or says no code is sent.
- **`ssh_run` result card:** server name, command, exit code, output and a separate stderr box.
- **Job cards for every provider.** Claude delivers tool results inside a wrapper, so v0.9.57 showed
  only a collapsed "Remote run" row for Claude agents; the job card and the `ssh_run` card now read
  the result shapes of Claude, Codex, OpenCode and ACP agents.
- **Clearer tool choice.** `remote_run` is described for project work on a copy of the code;
  `ssh_run` for quick commands on the server itself.
- Protocol: optional `noCode` and `sources` fields on remote jobs; older apps ignore them.

### Verification and current limits

- Checked on the real Windows 11 PC (WSL2) over the tailnet with the Tailscale app on the Mac stopped:
  a non-git folder holding two git repositories and a plain folder (ignored build output, `node_modules`
  and both `.env` files left out, zero files on re-run); `sendCode: false` in an empty `nocode/` folder;
  `source` with one and two folders, every refused source (outside the folder, symlink escape, missing,
  duplicate name, more than eight) refused before any permission card; earlier sources and the default
  copy left untouched. Regression: re-run, running-job refusal, Stop, a 90-second job across a
  20-second Tailscale freeze, no secrets in daemon files.
- In the app, a Claude agent's `ssh_run` calls (exit 0 and exit 2 with stderr), a two-source job and a
  no-code job rendered as cards.
- A whole folder of many repositories can exceed 1 GiB: the run is refused (measured: 22 seconds for a
  multi-GB folder, no file content read) with a hint to use `source`.
- Repository typecheck, focused server/protocol/app tests and the real OpenSSH end-to-end suite (19)
  passed; the full app suite has the same 39 pre-existing failures as v0.9.57.
- OpenCode agents with Code Mode enabled may not see the remote tools directly.

## v0.9.57 — 2026-11-09

Remote tasks: ask the agent in chat to run something on another machine — for example a Windows PC
through WSL2 — and get the output back in the same chat. The project and the agent stay on the
daemon machine; the other machine only receives a copy of the code.

### Added

- **Run on another machine from chat.** Agents get `remote_targets`, `remote_run`,
  `remote_job_wait`, `remote_job_output`, `remote_job_stop` and `remote_jobs`. `remote_run` and
  `remote_job_stop` ask for permission first; the card shows the target, command, folder, file count
  and size, and how many secret files were left out.
- **JAgentDesk Tailscale route for SSH servers.** A server can use **Route → JAgentDesk Tailscale**:
  SSH goes through the daemon's embedded Tailscale node (a loopback-only SOCKS5 proxy with a per-run
  credential), so the daemon machine does not need the Tailscale app running. If the embedded node is
  not connected, the connection fails with `tailnet_unavailable` instead of trying a direct route.
- **Workspace copy, not a remote checkout.** Tracked files plus new files that are not ignored,
  including uncommitted changes. `.env`, private keys and similar secret files are never sent.
  Re-runs only send changed files and delete removed ones; dependencies and caches installed on the
  target (for example `node_modules`) are kept.
- **Jobs that keep running.** Jobs run detached on the target: they survive network drops, closing
  the app and daemon restarts, and output resumes from the last byte. Stop ends the whole process
  group. One active job per workspace and target; a second run is refused with the running job's id.
- **Remote tasks in the server form**: enable a server for remote tasks, choose its work folder and
  run **Check** (OS, shell, free space, writable folder, required tools).
- **Job card in chat**: the tool call shows as a card with live status, sync summary, exit code, the
  end of the output and a **Stop** button.
- Protocol: additive `remote_exec.*` RPCs, the `remote_exec.job_updated` event and optional `via` /
  `remoteExec` fields on SSH servers. Older apps ignore them.

### Verification and current limits

- All 12 acceptance checks passed against a real Windows 11 PC (Ubuntu 20.04 on WSL2) over the
  tailnet with the Tailscale app on the Mac stopped: SSH terminal and host-key check, `tailnet_unavailable`
  in 3 ms with Tailscale off, target check, run, incremental sync with `.env` excluded, zero-byte
  re-run, a 90-second job surviving a 20-second Tailscale freeze and a daemon restart with all 90
  output lines exactly once, Stop in 1.9–2.9 seconds with no process left, the running-job refusal,
  no secret in daemon files or client messages, and the live job card with Stop in the app.
- Stop was also checked at eight moments between 0.3 and 4.5 seconds after starting, including while
  the copy was still being sent.
- Repository typecheck, focused server/protocol/app tests and a real OpenSSH end-to-end suite passed.
  The full app suite has the same 39 pre-existing failures as v0.9.56 and no new ones.
- Targets need a POSIX shell, `tar` and `setsid`: Linux and WSL2 work; macOS targets do not ship
  `setsid`, so **Check** reports it missing. Plain Windows without WSL is not supported. Results from a
  Linux target do not prove macOS or iOS behaviour.
- A snapshot is limited to 1 GiB (100 MiB per file). Files are not copied back from the target.
- In a repository whose own OpenCode configuration enables Code Mode, OpenCode agents may not see
  the remote tools directly.
- The app was checked through the desktop renderer (web build); the iOS/Android form and card share
  the same components but were not exercised on devices.

## v0.9.56 — 2026-11-08

Figma connection-state fixes, an in-app browser for tracked files, and page-scoped loading.
This release ships the current fixes; first-load performance and full Figma Design parity remain unfinished.

### Fixed and changed

- **Connections update immediately:** completed OAuth sign-in and Remove publish their results to
  the shared account/file cache. Removed accounts cannot return through an older in-flight read.
- **Simpler connection screen:** remove the separate editing setup and raw editing identity output
  from the OAuth screen. Restore the basic sign-in scope set so optional catalog scopes do not
  break login with "Invalid scopes for app". Pending browser sign-in can be cancelled.
- **Browse files stays in JAgentDesk:** show files already tracked by the daemon using the existing
  REST connection, without opening the Figma website login. This is not automatic discovery of
  every file, team or folder in the account; folder browsing remains incomplete.
- **Sections and zoom:** selecting a Section fits its child screens and loads all required visible
  previews without clicking each frame. Preview quality follows zoom and display density;
  cached images can paint while missing exports load, and failures notify the canvas.
- **Load one page at a time:** a lightweight page index and selected-page outline share one pinned
  snapshot between sidebar and canvas. Unloaded, empty, failed and ready pages stay distinct.
  Mismatched cache versions and malformed file/page responses are rejected before reuse.
- **Retry after a disconnected host:** reconnect the paired host and read through its current client;
  missing pages show an error instead of leaving the previous canvas visible.
- **Prototype flows across pages:** choose another page's flows without changing the background
  canvas or current playback; selecting a flow starts its frame at the same version. Long page
  and flow menus scroll within the window, and flow labels reset with their snapshot.
- New page-scoped viewing requires an updated host advertising `figmaPagedOutline`. Older clients'
  existing full-outline requests retain their wire format and behavior.

### Verification and current limits

- Focused regression checks, repository typecheck, affected-file lint/format and daemon build passed.
  Real macOS Electron checks covered page navigation, disconnect/reconnect/Retry, invalid pages,
  all 49 flows of another page, pinned playback, menu scrolling and preserving the background page.
- **First-load speed is still below target.** With all local design/font caches empty and a fresh
  daemon/Electron runtime, a wide viewport of 65 previews took **24.68 seconds** from file click to
  complete content; its Figma PNG-export request alone waited **17.64 seconds**. A four-screen
  Section took **6.75–6.91 seconds** from file click, including **1.84–2.00 seconds** after selecting
  the Section. Figma-side cache state was uncontrolled; these are observations, not an SLA.
- Experimental SVG previews, a replacement renderer and extra PNG export groups were not adopted.
- Complete folder discovery, authenticated editing of the original file, multi-user presence/follow
  and full Figma Design parity remain unfinished. Native iOS/Android viewing, standalone browser and
  Windows/Linux Electron have not passed the same real-file checks as macOS Electron.

## v0.9.55 — 2026-11-06

Figma browsing, rendering and prototype playback improvements. JAgentDesk draws designs and
plays frames itself; viewing and playback do not require Figma Desktop or the Figma Link plugin.
This is an incremental release, not full Figma Design feature parity.

### Changed

- **Browse files:** a desktop file picker opens Figma's Files website in an isolated guest.
  Selecting a supported file URL hands it to JAgentDesk's canvas. Website sign-in remains separate
  from the daemon's REST connection. Manual file/team URLs and Link controls move under Advanced.
- **Large-file navigation:** include frames nested in Sections, preserve flow starting points,
  expand truncated Section metadata on demand and load detailed frame trees only where needed.
  Overview, loading, failed content and ready content have distinct visible states.
- **Sharper canvas:** unavailable fonts use Figma-exported outlined SVG glyphs. Raster fallback
  resolution follows zoom and display density, with separate cache keys for version, format and
  bounds. Correct fallback placement, opacity, shadows, linear-gradient handles and stroke alignment.
  Complex stroke clipping uses a node fallback rather than dropping parts of the outline.
- **Scoped prototype playback:** fetch only the frames currently needed for the stage, overlays
  and transitions, in batches of at most ten. Reuse the canvas's versioned frame cache, release
  unused frame assets and show loading/failure with targeted Retry until required images and
  glyphs have painted. A mounted canvas is no longer reported as complete content.
- **Sections and editing connection:** add Section selection and move-preview handling, plus
  an independent editing-connection panel. A write requires the connector's authorization and
  readback; a local preview or pending operation is not presented as a saved Figma change.
  Chat keeps the provider and model selected by the user.
- **Comments:** improve search, sorting, filters, refresh and desktop/compact layouts. Comment
  region data can travel through the protocol without being collapsed to a point.
- **Less repeated work:** coalesce identical in-flight reads, reuse freshly verified metadata
  and stop unchanged-version polls from clearing the canvas. Historical reads cannot replace
  the live-version memo; stale poll results cannot roll back a confirmed write readback.
- File-access errors identify the connected account and preserve Figma's denial details.

### Verification and current limits

- Focused regression tests, app typecheck and daemon build passed. Real Electron checks used
  a file with over 3,600 frame nodes; the same design frame was visually compared at 100%,
  200% and 332% zoom on a DPR-2 display.
- Continuous pan on a loaded viewport measured about 56–58 compositor frames per second.
  One open/play/close run measured approximately 184 MB peak app-process-tree growth; these
  measurements are not a performance guarantee for every file or platform.
- **Cold loading still misses the three-second target:** the latest real file needed about
  29 seconds for complete viewport content. Initial prototype content can also take many
  seconds while Figma API/export requests finish. A warm UI reopen completed its viewport in 0.44 seconds with no new REST requests in that run.
- Website sign-in and file selection, authenticated writes to the original design, native mobile
  rendering and multi-user presence/follow have not passed end-to-end acceptance. This release
  does not claim full Figma collaboration or editing support.
- Some context-dependent backdrop exports and advanced prototype behavior can still differ
  from Figma. Comment pins, mentions, resolve/reopen and other unimplemented Design features
  remain outside this release's verified behavior.

## v0.9.54 — 2026-11-06

Fixes the Figma sign-in crash and Apple App ID rejection when enabling touch on an iPhone.

### Fixed

- **Figma sign-in:** consume the completed sign-in before navigating to files. While the connection
  query was catching up, repeated navigation could crash the app with React error #185. Reopening
  Connections and React StrictMode no longer replay the completed sign-in.
- **iPhone touch:** sign a newly prepared WebDriverAgent with a stable JAgentDesk bundle identifier
  for the Apple team, instead of trying to register `com.facebook.WebDriverAgentRunner.xctrunner`
  and receiving Apple error 9401. Retries use the same identifier. Reinstalling with the same account
  keeps the identifier already stored for that device; switching accounts does not inherit it.
- The WebDriverAgent bundle override reaches the existing Sideload provisioning/signing pipeline
  and remains part of its saved auto-refresh options.

### Verification

- 7 React DOM component tests and 23 daemon tests passed, including the regression cases, WDA
  signing adapter, device hub, and IPA bundle-editing fixture.
- Full repository typecheck, focused lint and formatting checks, and daemon/CLI build passed.
- Live Figma OAuth and signing/installing WebDriverAgent on a physical iPhone were not exercised.

## v0.9.53 — 2026-11-05

Figma inside JAgentDesk: sign in with your own Figma account, open big files in a light viewer
JAgentDesk draws itself (no Figma desktop canvas, no heavy WebView), inspect and export, play
prototypes, read and answer comments, and design or edit through the new **Figma Link** plugin or a
chat agent. The mobile drawer menu no longer pushes the project list off the screen.

### Figma — sign in

- **OAuth with your own private Figma app.** Figma only gives API access to OAuth apps, and a private
  app in your own team needs no review. The connect screen walks through it: create the app, copy the
  callback URL, tick the listed scopes (Copy all), paste the client ID and secret. The secret and the
  tokens stay on the daemon (`$JAGENTDESK_HOME/figma`, files 0600) and never reach the apps or the logs.
- **System browser only.** Desktop opens your browser and catches the answer on
  `127.0.0.1:8766/figma/callback`; you can always paste the final URL instead. On a phone, **Sign in on a
  desktop** finishes the sign-in on a paired desktop.
- One token manager for the whole daemon: a refresh happens once even when several requests hit an
  expired token, and an account that needs signing in again says so.

### Figma — files and the canvas

- **Figma section with its own left column** (desktop rail and the mobile drawer): connections, Add file
  (paste a `figma.com/design|file|proto/…` link), pinned and recent files, teams by URL, files open in
  Figma (through Link), and Figma Link status.
- **A viewer JAgentDesk draws itself.** Figma has no light viewer to embed, so JAgentDesk renders the
  nodes on its own canvas: frames, groups, clips, vector paths, rectangles/ellipses/polygons/stars/lines,
  corner radii, solid/linear/radial/angular/diamond gradients, image fills, strokes, drop and inner
  shadows, blurs, opacity, blend modes, masks and text with its own fonts. A node the renderer cannot
  draw yet is shown with Figma's own render of that one node, in place.
- **Only what you look at is loaded.** Opening a file loads pages and top-level frames; a frame's layers
  load once when it comes into view and are cached per file version, so panning and zooming cost no
  extra Figma requests. Fit shows every frame of the page; 100 % and centring use the canvas size.
- **Badge**: **Live** when the file comes from Figma Link, **Snapshot · version** when it comes from the
  REST API. Open files are checked for a new version once a minute (only while open).
- **Deep links** (`node=1-61`) and comment clicks select and zoom to the layer, nested layers included.
- **Inspect**: size, position, auto layout (direction, gap, padding per side, sizing), fills (gradients
  shown as gradients with their stops), strokes, effects, text, component or instance (local component
  or team library), and generated **CSS** to copy (gradient angle from Figma's handle positions,
  shadows with blur and spread). **Export** PNG/JPG/SVG/PDF at 1–4× through the daemon.
- **Versions**: list them and open the canvas at an older version (read only).
- REST limits are respected per tier, with `Retry-After`; a 429 shows your plan tier and Figma's upgrade
  link and is never retried in a loop.

### Figma — prototypes

- **A prototype player JAgentDesk wrote** (Figma has no playback API): flows from the file, hotspots on
  nodes with interactions, on click / on hover / while pressed / after delay, navigate, back, overlays,
  swap and close overlay, scroll to, open URL, and the instant / dissolve / move / push / slide
  transitions with their easing. **Smart animate** matches layers by name between two frames and
  animates position, size, opacity, colour and corner radius.
- The first flow starts by itself; a file without flows starts at its first frame, and the flow name
  stays on the flow you started. Overlays are drawn at the same scale as the frame under them, which
  stays visible, and the buttons inside an overlay work. Text is drawn in the file's fonts.

### Figma — comments

- Comments per file and per layer, pinned on the canvas, with replies, reactions (shown as emoji),
  posting and deleting your own. Clicking a comment goes to its layer or its point on the canvas.

### Figma — design and edit (Figma Link)

- Figma only accepts changes from a Figma client, so JAgentDesk ships **JAgentDesk Figma Link**, a Figma
  desktop plugin built on [figma-mcp-forge](https://github.com/HieuAnh87/figma-mcp-forge) (MIT,
  credited). The daemon installs it under `$JAGENTDESK_HOME/figma/plugin`; the Link panel shows the
  manifest path to import once (Figma desktop → Plugins → Development → Import plugin from manifest…).
- **Pairing.** The bridge listens on `127.0.0.1:1995` only. The first time the plugin connects it shows a
  6-digit code you enter in JAgentDesk; after that it uses a 32-byte key you can revoke. Connections with
  a web `Origin` or from another machine are refused before the socket opens, and an unpaired client
  cannot run anything. If another tool already uses port 1995 (for example figma-mcp-forge itself), the
  panel says so.
- **Edit from the canvas**: rename, hide, lock, delete, duplicate, reorder, text, fill colour, corner
  radius, size, position, auto layout, create frame/text/rectangle, components and instances, swap, and
  prototype reactions. With Link connected the change happens in Figma and shows on the canvas.
- **Edit queue without Link.** Edits made while Figma Link is not connected are drawn on the canvas at
  once and kept in a queue (Review, drop one, Discard all). When Link connects, **Apply N changes** sends
  them through the plugin and stops on any value changed in Figma meanwhile (Keep mine / Keep Figma).
  `run_script` stays off unless you turn it on.

### Figma — chat agent

- **Ask AI** on a file, frame or layer opens a chat that knows the file, page and selection. Agents get
  `figma_*` tools to read through REST (outline, nodes, renders, comments, versions, components, styles,
  CSS, prototype) and `figma_link_*` tools for every figma-mcp-forge read and write tool; writes,
  comments and the edit queue ask for permission first.

### Mobile drawer menu

- The drawer's 16+ menu rows are now a compact grid of tiles (5 per row, icon and short name) above the
  projects list, which gets the rest of the screen and scrolls. New sections (Figma) appear in the grid
  by themselves. The grid can be collapsed with the **Menu** header; the choice is remembered.

### Tested

- 212 daemon Figma tests and 877 app tests (Figma and shared components), with the fake Figma API
  answering in the shapes Figma documents; app and repository typecheck clean. The renderer is checked against 60 recorded fixtures, including REST-shaped nodes.
- A real daemon with the web app, headless, three rounds: sign-in screens, adding a file, canvas, Fit,
  pan and zoom, deep links, inspect and CSS, prototype with overlays, comments, the Link panel (Origin
  refused with 403, unpaired clients do nothing) and the phone drawer and canvas (screenshots in the
  README).
- Not tested here: a real Figma account and Figma desktop with the plugin — that needs your own private
  OAuth app, and port 1995 free.

## v0.9.52 — 2026-11-04

A cabled iPhone stayed on "Connecting…" / "Starting the screen…" after Enable control. Fixed and
checked on a real iPhone (iPhone14,5, iOS 18.5, USB).

### iPhone screen over the cable

- **Cause.** On iOS 17 and later the screen goes through go-ios' userspace tunnel. go-ios writes its
  RemotePairing identity (`selfIdentity.plist`) into the current working directory, and the packaged
  daemon runs with `/` as its working directory, which is read-only. The tunnel therefore exited with
  code 1 at once, the daemon started it again on every screen request, and no frame ever arrived.
- **Fix.** go-ios now runs in its own writable directory, `$JAGENTDESK_HOME/devices/go-ios` (0700),
  and the tunnel keeps its pair records there (`--pair-record-path`). A tunnel that fails is logged
  with go-ios' own messages (never pairing material) and is retried after 10 seconds instead of on
  every request.
- **Measured on the real iPhone** with a built daemon: first frame after 2.9 s, then about 1.5 frames
  per second at 592 × 1280 while only viewing (no WebDriverAgent); the faster WebDriverAgent stream
  takes over once touch is on. `packages/server/scripts/iphone-screen-check.mjs <port>` repeats this
  check (it counts frames and sizes, it never stores a frame).
- Tests cover the working directory and the pair-record path given to every go-ios command.

### Apple ID sign-in

- "Apple is limiting sign-in attempts from this host (HTTP 429)" is Apple pausing sign-ins from one
  machine and network after many attempts in a short time (today's attempts plus test probes made from
  the same machine). Nothing is wrong with the account; it clears after a while. JAgentDesk never
  retries a sign-in by itself.

## v0.9.51 — 2026-11-04

An iPhone plugged in with its cable now shows its screen as soon as you enable control — no Apple ID,
no setup step — and the first touch sets up the rest in place. Adding an Apple ID that works in
Sideloadly no longer stops at "Developer Services listTeams returned 200 without a plist". (v0.9.50
was withdrawn before its files were built; its changes are part of this release.)

### iPhone and iPad over the cable — view first, touch when you want

- **The screen shows right away.** After **Enable control**, a cabled iPhone or iPad streams its screen
  through the device's own screenshot service over the cable (go-ios; the Developer Disk Image is
  mounted automatically, the personalized one on iOS 17+). No Apple ID and no helper app are needed to
  watch it. The view is marked "View only" until touch is on. If Developer Mode is off, the device says
  so (`needs_developer_mode`).
- **Touch turns on where you are.** Apple only lets a computer tap and type on an iPhone through a
  small XCTest app signed with an Apple ID — WebDriverAgent, the open-source app Appium and Maestro use.
  The first tap, swipe, text or button press (or the **Enable touch** button) opens one dialog in
  place: with one Apple account saved in Sideload it is used directly; with several you pick one; with
  none the Add Apple ID form (with two-factor code) is right there — no separate "Prepare device" step
  and no trip to the Sideload tab. The dialog shows each step (download, sign, install, launch) and
  then performs the touch you made. The account is saved for Sideload too.
- **After that it just works.** When WebDriverAgent runs, the screen switches to its faster MJPEG stream
  without dropping viewers. A free account uses one of its 3 app slots for it and the signature lasts 7
  days; Sideload's auto refresh renews it, and if it ever expires the next touch repeats the dialog.
- **Chat agents.** `sim_screenshot`, logs and app tools work on an iPhone without WebDriverAgent. A
  touch tool sets it up with the saved Apple account (after the per-device permission card); with no
  account saved it returns `apple_account_required` and tells you to add one; with several it reuses the
  account that signed this device, otherwise asks you to pick one in Sims.
- Protocol: one optional field (`SimDevice.screenAvailable`) and new error codes; older daemons keep
  their previous behaviour.
- Checked with tests and a built daemon driving a stand-in for go-ios; not yet on a real iPhone.

### Sideload — Apple ID sign-in reaches your teams

- **Signing service request updated.** Sign-in itself (anisette, password, two-factor code, the
  signing token) already succeeded; the next call, which lists the account's teams, got an answer
  that was not a property list. JAgentDesk introduced itself to Apple's signing service as a 2019
  client version (`X-Xcode-Version: 11.2 (11B41)`). Like Sideloadly and other current tools, it now
  sends the current version (`16.4 (16F6)`, as the maintained open-source implementations do). This
  is only the name every free-account sideloader uses with Apple's signing service; nothing needs
  to be installed.
- **Compressed and JSON answers.** Responses from Apple's signing service are now decompressed
  (gzip, deflate, brotli — including gzip sent without a header), and JSON error answers are read and
  shown with Apple's own message.
- **Errors that say what happened.** If Apple still answers with something that is not a property
  list, the error now states the HTTP status, the kind of content (empty, JSON, XML, or an HTML page
  with its title), its type and size — never its content — so the next step is clear.
- Tests cover gzip with and without the header and the description of non-plist answers.

## v0.9.49 — 2026-11-04

Fixes for the first real-world use of v0.9.48: signing in with an Apple ID on macOS works with the
Mac's own anisette, the Add Apple ID dialog is as short as Sideloadly's, and Jira boards load every
issue, scroll, show links correctly and display attachments.

### Sideload — Apple ID sign-in on macOS

- **HTTP 503 from Apple fixed.** With the default `native` anisette, Apple's sign-in service refused
  every request ("refused the request (HTTP 503) … anisette data"). Tested one variable at a time
  against Apple: the request described itself as Xcode (`X-MMe-Client-Info` ending in
  `com.apple.dt.Xcode/…`) next to this Mac's own AuthKit one-time password, and Apple rejects that
  pair. The native source now sends the Mac's real identity from AuthKit's `AKDevice`: its own client
  description (`serverFriendlyDescription`), device id (`uniqueDeviceIdentifier`), local user id and
  serial number, the matching `akd` user agent for this Mac's CFNetwork and Darwin versions, the
  device locale and time zone, and AltServer's routing info. With these headers Apple answers the
  first sign-in step normally (checked with a made-up Apple ID: HTTP 200 and "account information
  entered incorrectly" instead of 503). The random identity is now used only for a `remote` anisette
  server.
- **Clearer errors.** A 503 says which anisette source Apple refused and how to switch to a remote
  server under Advanced; HTTP 429 says Apple is rate-limiting sign-ins from this network.
- **Add Apple ID like Sideloadly.** The dialog now shows only Apple ID, Password and "Keep me signed
  in for automatic refresh". A line under the password explains that Apple requires the Apple ID
  password to sign apps (Sideloadly asks for it too) and that it goes only to this host and to Apple.
  The anisette source moved into a collapsed **Advanced** section; on Linux, where a remote server is
  required, the dialog opens Advanced with Remote selected after the first attempt. Two-factor codes
  are still typed in the app.
- **"Sign in again" keeps the account's anisette source** instead of resetting a remote account to
  native.
- Still to confirm with a real Apple ID: the steps after the first one (password check, two-factor
  code, the developer token). An opt-in probe for the first step ships as a local test
  (`JAD_GSA_PROBE=1`, macOS only, never in CI).

### Jira

- **Whole boards.** Boards were cut at 500 issues with a red "only the first 500 are shown" banner.
  Boards, backlogs and sprint completion now page through every issue (Jira Cloud page by page, Data
  Center four pages at a time once the total is known) with the board's Kanban sub-filter on every
  page, so the columns match the web board. A safety ceiling of 5,000 issues remains; above it a
  neutral note suggests a quick filter. Projects and quick filters also load past 500. Agent tools
  keep their 500 default so an agent's context is not flooded.
- **Scrolling.** The board could not scroll on web and desktop because its columns had no height.
  Each column is now its own virtualized list that scrolls vertically (only the visible cards are
  drawn, so an 800-card Done column stays smooth), and the board scrolls horizontally. With
  swimlanes on, lanes scroll together and each cell shows 50 cards with "Show more".
- **Links.** Smart links in descriptions and comments showed as `<https: host path …>` because they
  were converted to `<url>` and read as an HTML tag. Smart links (`inlineCard`, `blockCard`,
  `embedCard`), Data Center `[url]` / `[text|url]` and bare URLs now render as clickable, coloured
  links that open in the system browser.
- **Attachments you can see.** Images and files embedded in descriptions and comments showed only as
  `[attachment: name]`. They are now matched by file name to the issue's attachments (newest wins if
  names repeat) and shown in place: images inline with a full-screen viewer on tap, other files as a
  download chip; Data Center `!image.png!`, `!x|thumbnail!`, `[^file]` and `[label|^file]` work the
  same way. Bytes still come only through the daemon (`jira.issue.attachments.download`); the app
  never receives a Jira URL.
- **Attachment downloads fixed.** Every download asked Jira for JSON, which Jira's file endpoints
  refuse, so no attachment could be previewed. Downloads now accept any content type, and images over
  10 MB preview through Jira's thumbnail.

### Verification

- Root typecheck clean; Jira and Sideload suites pass (server 102, app 58), including new tests for
  native anisette headers, board paging with the sub-filter, the ADF / wiki converters and media
  mapping.
- Built daemon starts without errors; `six-features-smoke.mjs` passes 7/7; the Jira daemon check
  passes 12/12 against the fake Jira site (a 1,200-issue Kanban board loads fully in 12 pages); the
  browser end-to-end test passes 6/6, asserting both scroll directions, the clickable link and the
  inline image on desktop and phone sizes.

## v0.9.48 — 2026-11-04

Six new areas: **Jira** and **Argo CD** you sign in to and work with inside JAgentDesk, a
Sideloadly-class **iOS sideload** with your Apple ID (plus Android APK install), **real iPhones,
iPads and Android phones** in Sims with live screen and control, **Spec mode** that runs GitHub Spec
Kit's spec-driven workflow phase by phase in the agent chat, and an **activity graph** drawn with
archify that shows what the agent did, is doing and still has to do. The Android APK is back in
the release assets.

### Jira (new "Jira" section, desktop and mobile)

![Jira board in JAgentDesk: Jira left column with connections, projects and boards; sprint board with WIP limit, epics, labels, estimates and assignees](docs/media/jira-board.png)

- **Sign in inside JAgentDesk, three ways.** Jira Cloud with email + API token; Jira Cloud with
  OAuth 2.0 (3LO) using an Atlassian app you register yourself (step-by-step guide and a copy button
  for the callback URL; the client secret stays in the daemon); Jira Data Center / Server with a
  Personal Access Token. On desktop the browser login returns to a local listener on
  `127.0.0.1:8765`; if the developer console rejects that callback you paste the final URL instead;
  on mobile you can "Sign in on a desktop" through a paired desktop.
- **Tokens never leave the daemon.** API tokens, PATs, OAuth access/refresh tokens and client
  secrets live in the daemon's own secret store under `jira/`; one credential manager refreshes each
  connection one request at a time (two parallel requests on an expired token cause exactly one
  refresh), writing the rotated refresh token before using the new access token.
- **Its own left column.** Your work, Search, Filters, then each connection with its sign-in state,
  its projects and their boards.
- **Boards like the web.** Kanban boards and the active sprint of Scrum boards: columns from the board
  configuration with issue counts and WIP limits (highlighted when exceeded); cards with key,
  summary, type, priority, assignee, estimate, epic/parent and labels. **Drag a card to another column
  to transition it** — transitions with a required screen open a dialog with exactly those fields —
  and drag within a column to rank. Mobile gets "Move to…". Swimlanes (none, assignee, epic/parent or
  your own JQL queries, saved per board), quick filters, search and filters by assignee, epic, label
  and type; sprint name, days left and Complete sprint; quick-create in a column.
- **Backlog and sprints.** Sprints above the backlog; create, start and complete sprints (dates, goal,
  where unfinished issues go); drag to rank or move into a sprint; epic and version panels;
  multi-select to change status, assignee or sprint.
- **Issues.** Header with key, type, parent, status change and watch; summary and description written
  in Markdown and converted to Jira's format (ADF on Cloud, wiki markup on Data Center), with a
  read-only view and "Open in Jira" for content that cannot be converted safely (complex tables,
  panels, macros); subtasks, linked issues, web links; attachments with image preview, upload and
  delete, all proxied by the daemon so the app never receives a URL carrying credentials; side fields
  from `editmeta` (assignee + "Assign to me", reporter, labels, priority, sprint, story points, fix
  version, component, due date, basic custom fields); Activity with comments (mentions), history and
  work log.
- **Your work, JQL search with suggestions and a basic mode, filters** (mine, favourites, save new).
- **Live while you look.** An open board, backlog or issue re-reads changes every 15 s with an
  `updated >=` JQL query; leaving the view stops it. No background polling.
- **A chat agent that works the issue.** **Ask AI** on a project, board or issue opens a chat bound to
  the connection; attach an issue to any composer (typing a key such as `ABC-123` suggests it).
  **Work on this issue** starts an agent in the workspace you choose with the issue, its acceptance
  criteria and text attachments in a visible prompt; the agent uses git and Forge Hub to open the PR.
  `jira_*` tools: reads (search, issue, comments, changelog, worklogs, transitions, create meta,
  boards, sprints, backlog, users, filters, attachments with a size cap) run directly; writes (create,
  update, transition, assign, comment, worklog, links, attachments, sprint moves, rank, create/update
  sprint) show a permission card; there are no delete tools.

### Argo CD (new "Argo CD" section, desktop and mobile)

![Argo CD application in JAgentDesk: instances and applications in the left column, actions bar, health and sync panels, resource graph of the guestbook app](docs/media/argocd-app.png)

- **Instances.** Sign in with username + password, an API token, or **SSO** like `argocd login --sso`
  (PKCE; the desktop opens a listener on `127.0.0.1:8085`, mobile asks a paired desktop). Sessions are
  kept alive while you look, re-login with a remembered password if you turned that on, SSO refreshes
  itself. Skip TLS verify, a custom CA, mTLS and custom headers per instance. Argo CD 2.14 and newer
  (checked against 2.14.9 and 3.5.7 on kind clusters).
- **Applications.** List and tiles, filters (sync, health, project, label, cluster, namespace, repo,
  auto-sync, operation), search, and bulk Sync / Refresh. The left column lists instances and the open
  instance's apps with health and sync dots.
- **Application detail.** Sync, Refresh / Hard refresh, History and rollback, Diff, Confirm pruning,
  Terminate, Delete (type the name to confirm), auto-sync on/off; health, sync, revision and commit,
  last sync and conditions; the resource graph left to right like the Argo CD UI, plus List and Pods
  views (an indented tree on mobile) with filters. Resource detail: Summary, Manifest (read-only),
  Diff, Events, Logs (follow, tail, filter, previous) and resource actions. The sync dialog covers
  revision, prune, dry run, apply out-of-sync only, force, resource selection and sync options, and
  shows how many resources change or get pruned first.
- **ApplicationSets, Projects, Repositories and Clusters** tabs (read-only, fields filtered).
- **Live updates** through one narrow application stream per instance; detail and resource-tree
  streams open only while someone looks.
- **Open in Clusters.** A resource jumps to JAgentDesk's Kubernetes cockpit when its destination is a
  linked, connected cluster (`in-cluster` is matched by reading a resource UID).
- **Chat agent.** **Ask AI** on an instance, app or resource; `argocd_*` tools read directly and ask for
  permission before sync, rollback, refresh, terminate or resource actions.

### Sideload — sign and install iOS apps with your Apple ID, install Android APKs (Sims → Sideload)

![Sims → Sideload → Install with the Browse host dialog: folders and only .ipa files on the daemon machine, with sizes](docs/media/sideload.png)

- **Your Apple ID inside JAgentDesk**, free or paid: email + password in the app, two-factor code (or
  "Send SMS instead") typed in the app and passed to the daemon, never stored. Paid accounts can use an
  **App Store Connect API key** (Issuer ID, Key ID, `.p8`) instead. The first Apple ID shows Apple's
  terms and recommends a secondary Apple ID. **Keep me signed in for automatic refresh** is off by
  default.
- **The daemon does the signing.** It registers the device, creates or reuses the certificate, App ID
  and provisioning profile, signs the IPA (zsign, `codesign` on macOS) and installs over USB or Wi-Fi.
  Options: app name, icon, bundle ID (install side by side), minimum iOS, remove device restrictions,
  file sharing, remove extensions, inject `.dylib` / `.framework` / `.bundle`. Modes: Sign & install,
  Install as-is, Export signed IPA. Step-by-step progress and a log with "Hide sensitive info".
- **Free-account limits checked before calling Apple:** at most 3 sideloaded apps per device and 10
  new App IDs per 7 days, with the date the next App ID becomes available.
- **Auto refresh.** An hourly daemon job (no agent, no model) re-signs apps within 2 days of expiry
  with the same App ID and installs over them, keeping app data; it warns every paired client 12
  hours before expiry and asks you to sign in again when needed. Refresh now / Refresh all.
- **Anisette** from macOS (`native`) or a self-hosted anisette v3 server you enter (`remote`); errors
  are shown verbatim with a hint to switch.
- **Android:** install `.apk` (`adb install -r`) and split `.apks` (`install-multiple`) on a phone
  plugged in with its USB cable.
- **Picking the file:** **Choose file…** or drag and drop uploads it from the device you use the app
  on; **Browse host…** opens the daemon machine's home folder and lists only sub-folders and `.ipa`
  (or `.apk` / `.apks`) files with their size, with a breadcrumb to go up. There is no path field.
- **Agent tools:** `sideload_list_apps` and `sideload_list_accounts` run directly; `sideload_install`
  and `android_install` ask for permission. No tool sees passwords, tokens, certificates or 2FA codes.
- **Not in this release:** native anisette on Windows, bundling ElleKit for `.deb` tweaks, app groups,
  downloading an exported IPA to the device. macOS native anisette returned HTTP 503 from Apple in our
  tests with a test account — switch to a `remote` anisette server if you see it.

### Real devices in Sims — iPhone, iPad and Android over cable

![Sims → Sideload with no phone attached: "Plug the phone in with its cable and unlock it. iPhone or iPad: tap Trust… Android: allow USB debugging…"](docs/media/devices.png)

- **Physical devices next to simulators.** Plug the phone in with its cable: Android through `adb`
  over USB, iPhone and iPad through go-ios over USB (iOS 17+ through go-ios' userspace tunnel, no
  root). Cable only — there is no wireless pairing, and the daemon never runs `adb pair`,
  `adb connect` or `adb tcpip`; an iPhone seen only over Wi-Fi sync is not offered for control.
  Readiness guides you through Trust This Computer, Developer Mode, unlocking, USB debugging and the
  RSA prompt.
- **Control is off until you turn it on.** A new physical device shows only its name, model, OS,
  connection and readiness; **Enable control** (with a clear warning) unlocks the screen, logs, UI tree,
  input and app install. Simulators and emulators keep their current behaviour.
- **Live screen.** Android via the bundled `scrcpy-server` 5.0.1 decoded by ffmpeg (falls back to
  screenshots without ffmpeg), iOS via WebDriverAgent's MJPEG; frames are pushed as binary JPEG
  WebSocket frames (up to 15 fps, long side ≤ 1280 px, older frames dropped when the client is slow, 2
  fps per grid tile). Older clients keep polling screenshots.
- **Input:** tap, swipe, text, Home, Back (Android), App switch, volume, power/lock and rotation (Android);
  installed apps, logs, screenshots and open URL as for simulators.
- **Prepare device (iOS)** downloads WebDriverAgent (pinned SHA-256), signs it with an Apple account
  from Sideload and installs it; Sideload's auto refresh keeps it signed.
- **Agents:** the `sim_*` tools work on physical devices too (plus `sim_press_button` and
  `sim_logs`); the first use of a device by an agent asks "Allow <agent> to view and control
  <device>", and the grant ends with that agent session.
- **Nothing leaves loopback:** WebDriverAgent, MJPEG and scrcpy listen only on the daemon's loopback.
- Physical-device paths are covered by unit tests and a built daemon; they have not yet been run
  against real hardware.

### Spec mode — GitHub Spec Kit in the agent chat

![Activity graph Plan view with Spec mode on: Spec mode · Implement, tasks.md phases and tasks, done tasks green, planned ones dashed, [P] parallel marks](docs/media/spec-mode-plan.png)

![Spec mode phase review: "Tasks is ready for review" with the tasks.md link, Approve & continue and Revise](docs/media/spec-mode-review.png)

- **A toggle in the composer.** When on, the agent follows Spec-Driven Development phase by phase:
  Constitution (once per project) → Specify → Clarify (optional) → Plan → Checklist (optional) →
  Tasks → Analyze (optional) → Implement → Converge. Off, the chat works as before.
- **You approve every phase.** After a turn the daemon checks the phase's files on disk (no model);
  when the phase is done a **Phase review** bar lists the files it created or changed (open them in
  the viewer or diff) with **Approve & continue** and **Revise** (your note goes back with the same
  phase). The daemon only sends the next phase command when you approve — it never starts turns on
  its own.
- **A clean chat.** Phase messages show only "Spec mode · <phase>" and what you wrote (your request,
  your Revise note, or "Approved — continue to <phase>"); the spec-kit command itself stays behind a
  collapsed **Show command**. The phase strip and the review bar sit together on top of the composer.
- **Set up with your consent.** The first time, the app lists the files it will write (the pinned
  spec-kit 1.3.0 templates and scripts, and the provider's command folder) and writes nothing until
  you press **Set up**; an existing `.specify/` is used as-is. Works with Claude Code, Codex, OpenCode,
  Pi, OMP and Copilot commands; generic ACP providers get the rendered command as a visible prompt.
  Several agents on one checkout get their own `specs/NNN-…` folder.
- **Progress you can see:** the current phase on the toggle, a phase strip above the composer, and the
  activity graph's Plan view showing the phases and tasks of `tasks.md` (parallel `[P]` tasks marked).
- Spec mode and autonomous run exclude each other. Needs `bash` + `jq` or `python3` (PowerShell 5.1+ on
  Windows); missing tools disable the toggle with an Install button. Based on GitHub Spec Kit (MIT);
  its license ships with the daemon.

### Activity graph — what the agent did, is doing and still has to do

<img src="docs/media/activity-graph-flow.png" alt="Activity graph, Flow view: the prompt, grouped tool calls, a running subagent branch and the agent's upcoming todos as dashed nodes, live" width="420" />

- **A canvas you can show or hide** from the chat header: a resizable panel on desktop, a full-screen
  sheet with pinch-zoom on mobile, light and dark themes.
- **Flow** lays one turn out top to bottom — your prompt, grouped tool calls, subagents and permission
  waits as side branches, compaction and errors, the final answer — with the agent's unfinished todos
  as dashed nodes after the running one. **Plan** shows the request with its todos, or Spec mode's
  phases and `tasks.md` tasks. Pick any of the last 10 turns; Fit to the panel.
- **Live without flicker.** Structure changes re-render at most every 1.5 s per agent and view;
  status changes (running, waiting, done, failed) recolour nodes in place without reloading, so pan and
  zoom stay. Long turns fold the oldest finished steps into "N earlier steps" (at most 40 nodes).
- **Click a node** to scroll the chat to that step (subagent nodes open the subagent panel).
- **Drawn by algorithm, rendered by archify 3.2.0** (MIT) inside the daemon in the same sandbox as
  Team mode diagrams (no network, no storage); upcoming steps come only from structured data (todos,
  Spec mode phases, `tasks.md`). Turning the graph on never adds a model request.

### Release pipeline

- **Android APK fixed.** The v0.9.47 APK job lost its runner right after the JavaScript bundle was
  written. The cause: the protocol's generated (zod-aot) message validator is a single ~6 MB function,
  and Hermes needed more than 10 GB of memory to compile it. Android bundles now validate daemon
  messages with zod's own parser for the same schema (`packages/app/metro.config.cjs`); Hermes then
  compiles the whole app in about 1.6 GB, and the Android bundle shrinks from 26.7 MB to 20.9 MB.
  Web, desktop and iOS keep the generated validator. The build logs memory and disk every minute, and
  a release can re-cut only its Android APK (`workflow_dispatch` with `only: android`).

### Under the hood

- New capabilities and flags are optional and backwards compatible: client capabilities
  `specMode`, `activityGraph`, `binaryScreenFrames`, `argocdSsoLoopback`, `jira`, `sideload`; server
  features `specMode`, `activityGraph`, `argocd`, `sideload`, `sideloadHostBrowse`, `jira`; host
  capabilities `specKit`,
  `iosSideload`, `androidPhysical`, `iosPhysical`; host tools `zsign`, `go-ios` (pinned SHA-256) and
  `ffmpeg`.
- Every new RPC is registered both in the session allowlist and in its handler.
- `packages/server/scripts/six-features-smoke.mjs <port>` calls one real RPC per new area against a
  built daemon.

## v0.9.47 — 2026-11-03

SSH servers come to JAgentDesk as a Termius-class client built into the daemon: saved servers and a
keychain, SSH terminals that survive closing the app, SFTP, port forwarding, jump hosts and proxies,
snippets on many servers, session logs and import — plus a per-server chat agent that understands
what runs on the server and can work with its Docker, databases and Kubernetes. Also the first
security fixes from Paseo 0.14.

![SSH session: dark terminal, one-row header with environment chips, server list on the left](docs/media/ssh-terminal.png)

### SSH servers (new "Servers" section, desktop and mobile)

- **Servers, groups and tags.** Save servers with address, port, user, tags and a group; groups pass
  their settings down (nearest group wins, field by field). Search by name, address or tag, filter
  by tags, duplicate a server, "connect all" for a group.
- **Keychain.** Generate Ed25519/RSA/ECDSA keys (with a passphrase), import keys, export the public
  key, and keep identities (user + key or password). **Install public key** appends it to the
  server's `~/.ssh/authorized_keys` with the right permissions and does nothing if it is already
  there.
- **Secrets stay in the daemon.** Passwords, private keys and passphrases live only in the daemon's
  secret store; they are never written to the JSON files, never sent to the app and never logged.
  The **Password** key (tab header on desktop, accessory keyboard on mobile) asks the daemon to type
  the saved password into the session.
- **Host keys like OpenSSH.** The first connection shows the SHA-256 fingerprint (the same as
  `ssh-keygen -lf`) and waits up to 120 s for Trust or Reject; a changed key blocks the connection
  with both fingerprints and a "trust new key" action.
- **Authentication** by password, key or keyboard-interactive, in the order you choose; prompts are
  relayed to the app. The server banner shows in the terminal.
- **SSH terminals without a workspace.** Sessions run in the daemon: close the app while `top` is
  running, reopen it, and the tab and screen are still there. Tab dot: green for unseen output,
  amber while waiting for input, red on error or lost connection.
- **Connection features.** Jump chains (each hop asks for its own host key), SOCKS5 and HTTP CONNECT
  proxies, environment variables, a startup snippet, keepalive, automatic reconnect (1, 2, 4, 8, 16,
  30 s, up to 10 minutes, keeping the tab and its screen), agent forwarding through the daemon's own
  agent (never your system `SSH_AUTH_SOCK`), and Telnet (marked as unencrypted).
- **SFTP.** Two-pane browser (local ↔ server and server ↔ server), upload from the device, a transfer
  queue with pause, resume, cancel and conflict choices, and editing remote files in the code editor
  with a conflict check on save. A 100 MB download paused and resumed ends with the same SHA-256 as
  the source.
- **Port forwarding.** Local, remote and dynamic (SOCKS5) rules per server, started on demand or when
  the server connects; a busy port is reported as `port_in_use`.
- **Snippets.** A snippet library with packages, run (type + Enter) or paste into the current tab,
  **run on many servers** (a new workspace with one pane per server), per-server command history with
  "save as snippet", split view up to 16 panes with **broadcast input** (Cmd+B on macOS,
  Ctrl+Alt+B elsewhere), workspace templates, and terminal theme and font size per server or group.
- **Session logs** (off by default, per server): terminal output without escape codes and without
  anything typed while echo is off, search, and bookmarks with comments.
- **Import** from the daemon's `~/.ssh` (config, known hosts, keys), a pasted ssh_config, or CSV;
  `ProxyJump` becomes a jump chain and `ProxyCommand` is reported as skipped.

### Inside the server

- **Server environment.** On connect (switchable per server) the daemon detects the OS, kernel,
  architecture, CPU, memory, disk, shell, Docker/Podman, kubectl, PostgreSQL/MySQL/Redis clients and
  running services over one channel, and shows them on the server screen.
- **Per-server chat agent.** Chats about a server get `ssh_run`, `ssh_read_file`, `ssh_write_file`,
  `ssh_list_dir`, `ssh_terminal_send`, `ssh_terminal_capture` and `ssh_forward_start/stop`, plus the
  Docker tools with a `serverId`. Reading tools run directly; anything that changes the server
  (commands, writes, terminal input, forwards, container restarts) asks for permission first. No
  tool returns secrets.
- **Docker on the server.** When the server has Docker, the server screen shows the Docker cockpit
  for that server through a forwarded Docker socket (opened on demand, closed when idle): the
  container list matches `docker ps -a` on the server and exec opens a shell in the container.
  Without Docker the section is hidden.
- **Databases and Kubernetes through the server.** "Add database via this server" opens a forward to
  a database only the server can reach and adds it to Databases; "Import Kubernetes cluster via this
  server" reads the kubeconfig on the server and connects through a forward while TLS still checks
  the real API server name.

### Security fixes from Paseo 0.14

- Background Git fetches no longer open login prompts.
- Oversized provider output is rejected before it is parsed.
- The local speech library path is kept out of agent environments.
- Claude skips user and project hooks for internal agents.
- OpenCode asks before running a JAgentDesk tool.
- Codex answers every approval callback that shares one item.

### Verified

All 14 acceptance criteria of the SSH spec pass against a real daemon and real OpenSSH servers
(fingerprints, reject and key change, key install, reopen during `top`, 100 MB SFTP pause/resume,
forwarding to PostgreSQL and `port_in_use`, two-hop jump chain, 20 s network drop and reconnect,
snippet on three servers, chat agent with Docker and the permission card, Docker list and exec, a
server without Docker, `~/.ssh/config` import, no secrets in the daemon log).

### Known limits

- Mosh, serial, X11, cloud sync, SSO and PuTTY/MobaXterm/SecureCRT import are out of scope.
- Kubeconfigs whose users authenticate with `exec` or auth-provider plugins run those plugins on the
  daemon machine and may fail there.
- The forwarded Docker socket path must fit the macOS 104-byte limit; keep `$JAGENTDESK_HOME` short.
- The SFTP transfer queue lives in memory: transfers still in progress are lost when the daemon
  restarts.
- Remote files can be edited on web and desktop; on phones the SFTP editor shows the same "edit on
  web and desktop" notice as other files.

## v0.9.46 — 2026-10-01

The agentic browser stops leaking the app and the machine behind its identity, and fingerprint
profiles take their timezone, locale and languages from the location of their exit IP.

### Agentic browser

- **Shared workers no longer announce the app.** They used Electron's default User-Agent
  ("JAgentDesk/x … Electron/x") even with a profile active; they now present the same identity as
  the page. The app's own window keeps Electron's User-Agent.
- **No more development tokens.** In development builds the User-Agent no longer carries the package
  name.
- **Restored tabs wait for the profile.** Tabs reopened at startup used to load before the profile
  arrived, and anything they started kept the missing identity; they now wait for it (at most 5 s).
- **Camera, microphone, location and more are refused.** Electron granted every permission, so pages
  could read the names of cameras and microphones and the real location. Agentic tabs now refuse
  camera/microphone, geolocation, screen capture, local fonts, window management and USB/HID/serial
  access; pages see one unnamed device per kind, like Chrome before the user allows access.
- **No app globals in pages.** The logging library no longer adds a `__electronLog` global to every
  page.
- **Service workers** get the profile like other workers.
- **Clean without a profile.** Chrome's `chrome.loadTimes` / `chrome.csi` are now provided the way
  Chrome defines them, without patching `Function.prototype.toString`, and `navigator.webdriver` is
  left alone when it is already `false`. Measured with CreepJS on macOS arm64: 0% headless, 0%
  stealth, no lies (previously 33% headless, 20% stealth).
- A profile claiming a different OS than the machine running the browser remains detectable (fonts,
  GPU, shared worker values, JavaScript patches); use a profile on the host's own OS.

### Fingerprint profiles follow the IP location

- **Timezone, locale and languages match the exit IP.** When a profile is applied, its exit IP is
  asked through the profile's proxy and located on this device with the DB-IP City Lite database
  (downloaded once a month); the IP is not sent to any lookup service. The timezone comes from the
  location and the languages from the country (for example Asia/Saigon, vi-VN, "vi-VN, vi, en-US,
  en" from a Vietnamese IP).
- **On by default.** Setting a timezone by hand turns it off for that profile. Settings → host →
  Browser fingerprint profiles has a "Match IP location" switch, and the profile agent tools take
  `matchIpLocation`.
- If the first lookup has to download the database, the profile is applied with its own values and
  located as soon as the lookup finishes.

## v0.9.45 — 2026-09-30

Agents decide browser dialogs themselves, the agentic browser's anti-detect identity now holds from
the first request, hosts report what they can run and install missing tools for their own OS, and a
selective port of Paseo 0.10.2.

### Agentic browser

- **The agent decides JavaScript dialogs.** `alert`, `confirm` and `prompt` in an agentic tab no
  longer open a native box over the app. The dialog waits for an answer: the command that opened it
  returns right away with the dialog's text, and the agent answers with the new `browser_dialog`
  tool (accept = OK, dismiss = Cancel, text for a prompt). Other commands on that tab are refused
  until it is answered; screenshots, logs and navigation still run.
- **You can answer too.** A bar in the browser tab shows the dialog with OK / Cancel and a text
  field for prompts. Whoever answers first wins, and the agent is told about your answer on its next
  command.
- **`prompt()` works.** Electron replaced the page's `prompt()` with a function that throws; agentic
  tabs now get a working prompt that waits for the agent or you.
- **"Leave site?" dialogs** leave the page and are reported to the agent. HTML modals (`<dialog>`,
  `aria-modal`) appear in the agent's snapshot as `dialog [modal=true]`.
- **Anti-detect profiles apply before the first request, everywhere.** Choosing a profile now
  reaches the browser (it silently did not before), the first page load waits until the identity is
  in place, and open tabs, popups, cross-site iframes and workers all get it. Profiles and the
  active profile survive a daemon restart.
- **No profile looks like plain Chrome.** Without a profile the browser no longer announces
  "JAgentDesk" or "Electron" in its User-Agent; Client Hints match Chrome's, including on
  navigation requests.
- **Passes iphey and PixelScan on the host's own OS.** Chrome APIs Electron lacks are shimmed (iphey
  used to crash on them and pop an alert over the app), `navigator.webdriver` is `false`, patched
  functions no longer reveal their source, canvas and audio noise no longer alter solid fills or
  silence, and a profile on the host's OS reports the real GPU. Measured on macOS arm64: no profile
  and a macOS profile score 100 on iphey and "consistent, no masking" on PixelScan. A Windows
  profile on a Mac scores 100 on iphey but PixelScan still detects the claimed GPU, and faking a
  location needs a proxy.

### Hosts on every platform

- **Hosts report what they can run.** The daemon checks, in the background, for iOS simulators,
  Android devices, Docker (missing or stopped), helm, the system proxy, Frida, cloudflared, Maestro,
  Java 17+ and gh / glab / tea, with a reason for anything unavailable. Older apps ignore it.
- **Tool installer for macOS, Linux and Windows, without root.** gh, glab, tea, helm, cloudflared
  and maestro install through a user-level package manager (Homebrew, winget, Scoop) or the vendor's
  release for the host's OS and CPU, checked against its SHA-256 before extraction. You see the plan
  (method, version, source, size, checksum) before anything is installed. Forge Hub's CLI installer
  now uses it and no longer runs `sudo`.
- **Settings → host → Tools** lists each capability with its state and version, checks again on
  demand, and installs a missing tool with live output.
- **Agents only get tools the host can run.** Simulator, Frida and simulator-certificate tools are
  offered only on macOS hosts, and proxy capture lists only the modes the host supports. The
  Simulators entry opens on a host that can run simulators and is hidden when none can.

### Skills

- **SkillsMP as a source.** Adding `https://skillsmp.com` no longer fails: it becomes a searchable
  directory. Search from the Skills screen, open a result to see its files before installing, and
  install or uninstall it like any GitHub skill. An optional API key is stored on the daemon (file
  mode 0600) and sent only to SkillsMP; rate limits and a rejected key show clear messages.

### Plugins

- **Paseo marketplace plugins install**, including shared-browser: 29 of the 35 plugins that failed
  now install from Git, and commands, token-ledger and shared-browser from npm.
- `requirements.paseo` is checked against the Paseo plugin API JAgentDesk implements (0.8.0 to
  0.10.2), so plugins needing Paseo 0.10 are no longer rejected. Type-only imports of the host
  packages pass validation, and helper packages elsewhere in a plugin's repository are rebranded
  too.
- Marketplace entries install from npm when they have a release and fall back to Git. Catalog
  caveats are shown, and entries without a manifest say "Can't install".
- The plugin detail view is wider on desktop, with larger screenshots, and its images open in the
  zoomable viewer.

### Ported from Paseo 0.10.2 (OpenCode v2)

- Long OpenCode v2 turns stay alive until the run finishes.
- Completed edits keep their text, and GPT models' `patch` edits show as diffs.
- Question cards show the question and accept a typed answer.
- The context meter fills during OpenCode v2 turns.

## v0.9.44 — 2026-09-29

Long chats that stay smooth, native skills for every agent provider, interactive architecture
diagrams in Team mode, and a selective port of Paseo 0.8.0–0.10.1.

### Performance

- **Long chats stay smooth while an agent streams.** Streaming no longer re-measures the whole
  history on every token. Measured on a 40-turn chat that keeps streaming: renderer CPU 0.46 → 0.28 of
  a core, p95 frame time 25.5 → 15.5 ms, frames over 50 ms 5.6 → 0.8 per 3 seconds.
- **Chats open with only the recent turns mounted.** Older loaded turns are revealed as you scroll up
  before more history is fetched; Find and the chat outline still reach messages outside that window.
- **History rows re-render only when they change**, and the chat outline no longer re-renders on
  every token.
- **Hidden chats stop rendering.** Chats in other tabs or workspaces no longer render while their
  agents stream.
- **The sidebar "running" dot animates with CSS** instead of a per-frame JavaScript animation that
  kept the renderer busy whenever any agent was running.
- **Switching tabs keeps your place.** A desktop pane now keeps up to 8 tabs mounted (was 3), so
  returning to a chat no longer reloads it from the top and scrolls down.
- **Very long assistant messages** (over 32,000 characters) are capped when rendered, with a note
  showing the full size; the timeline keeps the full text.
- **Markdown parsers are shared** across messages instead of being rebuilt for each one.
- **Daemon memory.** The timeline keeps one row per item instead of a full copy of every progress
  update from a running tool: 2,000 cumulative updates went from about 192 MiB to 0.6 MiB of extra memory. Forking at a
  checkpoint inside a tool call that changed afterwards is refused with a clear message.
- **Mobile.** Chat lists mount fewer rows per batch, and only the active workspace stays mounted.

### Skills

- **One skill format for every provider.** Skills are standard SKILL.md folders read by Claude,
  Codex, OpenCode, Cursor, Copilot, Pi, Oh My Pi, Kimi and Kiro. Existing JAgentDesk skills are
  migrated automatically.
- **See every skill in one place.** The Skills screen lists the skills on this machine and in the
  current project, shows which providers can see each one, and groups copies of the same skill in
  different provider folders into one family (with a "Copies differ" badge when their contents
  differ).
- **Install from anywhere.** Browse a marketplace built from your sources: the official Anthropic and
  OpenAI skill repositories by default, plus any GitHub repository (optionally a sub-folder or
  branch), npm package, JSON skill index or local folder you add. Claude and Codex plugin
  marketplaces already added on the machine are listed too.
- **Fast browsing, minimal downloads.** Listing reads only the file list and each skill's
  front matter, and installing downloads only the chosen skill. First browse of both official
  repositories dropped from 72 s to about 2.4 s; cached browsing is instant.
- **Safe installs.** Install for the whole machine or a single project; uninstall removes exactly
  what JAgentDesk wrote; a skill JAgentDesk did not install is never overwritten; disabling a skill
  can be undone exactly; a trust warning and the file list are shown before every install.
- **Use skills in chat.** Pick skills in the composer and the daemon invokes them natively for the
  agent's provider (`/name`, `$name` or `/skill:name`, a plain request for OpenCode); with several skills, the first is invoked
  directly and the agent is asked to load the rest. Also available from the CLI (`agent send --skill`)
  and agent-to-agent prompts.
- **Train skills.** Approve a lesson from a reply and it is written into the skill itself; training a
  skill JAgentDesk does not own first creates your own copy.
- **Create and edit skills** as SKILL.md from the app or through the agent tools.
- **Removed keyword auto-load.** It attached unrelated skills; providers already pick skills from
  their descriptions.

### Team mode

- **Interactive architecture diagrams.** The ARCH tab shows diagrams drawn with archify: light and
  dark themes, search, upstream/downstream tracing and an animated trace with a Replay button. They
  are rendered by the daemon and shown sandboxed (no network access) on desktop and mobile; older
  apps see a note asking to update. Invalid diagrams are returned to the lead agent with each error so
  it can fix them.
- **Fixed:** Team mode no longer shows your first prompt again at the bottom of the lead's chat after a
  reconnect, and the Team toggle switches off once a team has started so follow-up messages do not
  open another team.

### Plugins

- Settings → Plugins installs plugins from a folder, Git or npm source and shows each plugin's
  status, source and revision, with enable/disable and an actions menu. The CLI gains
  `plugin update` with a preview before applying.

### Ported from Paseo 0.8.0–0.10.1

- **App:** workspace-relative file links on Windows, OSC 8 terminal links, scrollable theme list,
  dates for last week's messages, Backspace in custom shortcuts, voice reply timing, Android back
  button for sheets, Android clipboard image paste, multi-select questions keep the "Other" answer,
  multi-step shortcuts with modifiers, keyboard listeners no longer re-register on every render,
  skills in the `/` menu refresh when the branch changes, model picker rows without nested buttons,
  Android tablet model picker, reload to the project picker after an app error, Find in the file
  editor, and plugins can open external links.
- **Providers:** Codex keeps approvals with you in every mode except Auto-review; OpenCode runs under
  the permission rules it was given; Claude slash commands and rewind fixes; Sonnet 5.5 in the model
  list; Cursor thinking options per model and models without a Fast variant; Pi and Oh My Pi fixes;
  the daemon keeps running when an ACP agent fails to start; ACP terminals carry the agent's
  identity; custom Codex providers in import, archive and rewind; OpenCode v2 with automatic version
  selection (falls back to v1).
- **Daemon and CLI:** the daemon starts with a stray file in the schedules folder, an empty pid file,
  a config file saved with a byte-order mark, or an unwritable log; upload file names are kept; fork
  pull requests are detected; archived worktrees restore with their commits; plugin sessions survive
  an expired lease; file watching uses less CPU; faster first diffs; clearer CLI errors and full
  permission ids.

### Fixes

- Find jumps reliably to matches in older, virtualized parts of a long chat.
- Team mode live updates are delivered through each app connection.

## v0.9.43 — 2026-09-27

Workbench: a Burp Suite Community–style intercepting-proxy security workbench for the iOS
simulators running on this host — capture, inspect and replay their traffic — now scoped so it
records only the simulator you target and leaves your own browsing alone.

### Added

- **Workbench screen (WB).** A security workbench with the tools a tester expects: Captures, Proxy
  (Intercept, HTTP history, WebSockets), Target (Site map, Scope), Repeater, Intruder, Sequencer,
  Decoder and Comparer.
- **Capture simulators (system-proxy mode).** Routes the Mac's HTTP and HTTPS through an in-process
  MITM proxy built on Node core with a pure-JS certificate authority (no native modules), trusts the
  CA on the chosen simulator and decrypts its HTTPS. iOS simulators ignore per-app proxy settings and
  share the Mac's network, so the host proxy is the reliable path; the listener is restored to its
  previous state when capture stops.
- **Simulator-scoped recording.** Even though the host proxy is machine-wide, only the target
  simulator's traffic is stored: each connection's source process is resolved and kept only when it
  belongs to the target device (matched by the files it holds open under the device's data directory,
  since the simulator's network process runs from the shared runtime and does not carry the device id
  in its command line). The host's own traffic still flows through the proxy but is never recorded.
- **Frida mode.** Launches the target app and auto-bypasses SSL pinning with a generic unpin script
  (BoringSSL custom-verify, SecTrustEvaluate, TrustKit and AFNetworking). When Frida is not installed
  the session still captures non-pinned TLS and offers a one-click guided install rather than failing.
- **HTTP history.** One row per transaction with method, host, URL, status, length, MIME and time; a
  right-click / long-press menu to copy the URL, copy as cURL, send to Repeater or Intruder, highlight,
  comment, delete a row or clear the history. Response bodies are decompressed (brotli, gzip, deflate)
  and JSON is pretty-printed.
- **Repeater.** Multiple tabs that can be renamed, duplicated and closed; a method dropdown, header
  suggestions, a structured request editor, JSON formatting and a response view.
- **Message editor.** Request and response side by side, each with Pretty, Raw and Hex views.
- **Manual listener and CA certificate export.**
- **Agent control.** `proxy_*` tools let chat agents start and stop capture, list sessions, query and
  clear history, fetch and replay a request, run Intruder, export and trust the CA, and check or
  install Frida; a Workbench chat dock is available on the screen.
- **Batch app install (SimFleet).** Install any `.app` or `.ipa` onto many simulators at once from the
  UI (with a file browser) or from the SimFleet chat agent.
- **Workbench on mobile.** The Workbench is now reachable from the phone navigation drawer.

### Changed

- **Resizable panels across the Workbench.** The HTTP history table and its request/response detail,
  the request/response message editor, the Target site map (host tree, request table and editor) and
  the Repeater request/response all have draggable dividers with a visible grip and the correct
  resize cursor.
- **Responsive Workbench on phones.** On a phone the HTTP history renders as stacked cards (method,
  host, colour-coded status, then URL and metadata) instead of a wide grid, and every side-by-side
  split (request/response, site-map tree/table, Repeater) stacks vertically.
- **Forge under the ClickUp theme** no longer draws its own navigation rail — the shell rail already
  provides those destinations, so the duplicate column is dropped.

### Fixed

- **Capture no longer records the host's browser.** Previously system-proxy capture stored every app's
  traffic on the Mac, including your own browser; it is now limited to the target simulator.
- **Drag-to-resize actually works.** The Workbench dividers now use pointer events with pointer
  capture, so a divider tracks the drag instead of not responding.
- **CA certificate is written with LF line endings** so `simctl` accepts it when trusting the root on a
  simulator.
- **Forge "Switch repo" on mobile** shows a loading placeholder while connections and repositories are
  still loading, instead of prematurely showing "Connect an account" / "No repositories".
- **Capture config dialog** no longer flashes the manual-listener dialog when the simulator picker is
  cancelled.

## v0.9.42 — 2026-09-26

The phone layout, cleaned up: nothing overlaps any more, every page has a back button, and
every page opens with the same header.

### Changed

- **One page header everywhere.** History, Schedules, Shared sessions, Team forum, Skills,
  Marketplace, Docker, Simulators, Databases, Clusters, Usage & Cost and Forge share the same
  header: the section's icon and a bold title on one row, same-size buttons on the right, and a
  one-line description of the page below. Titles sit at the same height on every page and are
  left-aligned (no longer centered on phones).
- **Primary actions live in the header.** “New schedule”, “Add connection” and “Create skill”
  are the same violet button in the header; Docker's “Live” indicator and the Simulators device
  count sit beside the title's actions.
- The Marketplace no longer shows its title twice, and the Team forum's intro became the
  page's description.

### Fixed

- **Back button on every page on phones.** Pages reached from the tab bar or the drawer
  (History, Schedules, Shared sessions, Team forum, Skills, Marketplace, Simulators, Databases,
  Clusters, Usage, Forge, Docker) lead with a back arrow; it goes back, or Home when the page
  was opened directly.
- **Overlapping UI on phones.**
  - The drawer's “Workspaces” title and “+ New” button no longer sit under the drawer's close
    button.
  - A workspace on a phone shows the compact header instead of the desktop breadcrumb, which
    ran into the header buttons.
  - Docker's container detail keeps a real tab row (Logs / Stats / Inspect / Files / Exec) on
    phones instead of labels drawn over each other; table column headers use sentence case in
    the ClickUp theme.
  - The Usage & Cost header wraps its buttons instead of pushing them off screen.
  - The Orchestration panel drops its text label on phones, leaving the icon (with an
    accessibility label).
  - The font family field in Settings › Appearance fits the row on phones.

## v0.9.41 — 2026-09-25

A ClickUp theme that is now the default — not just its colors but ClickUp's whole shell, on
desktop and phones. Plugins built for Paseo's new split client/server API load again, the
Marketplace has a real Themes gallery, chat images zoom, and Simulator / Database / Cluster
chats get their own workspace in the project.

### Added

- **ClickUp theme (new default).** A light theme measured from ClickUp's own web and iOS UI
  (violet `#6149e7`, `#f9f9f9` / `#ffffff` surfaces), plus an opt-in **ClickUp Dark**. It
  brings ClickUp's shell, not only its palette:
  - a global top bar with the host switcher, a centered **Search ⌘K** pill and help;
  - a violet vertical icon rail with every destination (Home, History, Schedules, Shared,
    Team, Skills, Market, Docker, Sims, Data, Clusters, Usage, Forge, plugin entries, Pair,
    Settings) that stays when the sidebar is collapsed;
  - the sidebar and content inside one rounded, bordered panel, a “Workspaces” header with a
    violet **+ New** button, and projects listed below;
  - a ClickUp Brain composer with a cyan → violet → magenta gradient border and a gradient
    send button;
  - chat messages laid out like ClickUp chat: round avatar, bold name and time for your
    messages, provider mark + model at the start of each agent turn;
  - a breadcrumb workspace header (`project / workspace`) and underlined view tabs;
  - on phones, a bottom tab bar (Home, Workspaces, violet Create, History, Settings) and
    centered screen titles.
    Every screen follows it: bold titles, underlined text tabs instead of pills, white cards on
    a gray canvas, ClickUp list groups (`TODAY`, `THIS WEEK`) with row dividers, sentence-case
    column headers and lavender filter chips — Settings, History, Skills, Docker, Marketplace,
    Clusters, Databases, Forge, Team (now with a full light variant), Usage, Simulators, Shared
    sessions and Schedules. Every previous theme is still available and renders unchanged.
- **Marketplace › Themes.** Themes have their own tab with a live preview card per theme
  (a mini app window painted with its palette), variant dots, Dark / Light tags, search and an
  All / Dark / Light filter — instead of a wall of name chips. Installed plugin themes appear
  in Settings › Appearance and apply immediately.
- **Paseo's split plugin API.** Plugins with separate `index.client` / `index.server` entries
  run each side in its own runtime, with `registerSettings`, plugin settings screens, the
  `client` / `server` / `server/provider` SDK subpaths, update preview / apply, and npm /
  GitHub / git sources. Plugins written for Paseo are rebranded on install; older
  single-entry plugins still load, and a plugin without declared requirements is accepted.
- **Zoomable images.** Images open in a lightbox with zoom in / out / reset, wheel zoom around
  the cursor, drag to pan, double-click to reset and Escape to close (without interrupting a
  running agent). Images in agent answers now open the lightbox too, image files zoom in place
  in the file pane, and Mermaid diagrams get a fullscreen viewer. Pinch and double-tap on
  phones.
- **Screen chats live in the project.** A Simulator, Database or Cluster chat is created in
  its own workspace in the chosen project, so it is listed under the project like any chat
  and still shows in its screen's agent dock. Opening one from History or Search lands on its
  screen with the dock showing it.

### Fixed

- **`Plugin failed to load: client.addSettingsScreen is not a function`.** The client entry
  of split plugins was compiled for the server; each entry now runs where it belongs.
- **Installed plugins survive a daemon restart.** The plugin list and the global plugins
  switch are saved in `config.json`; removing a plugin no longer leaves it behind.
- **Plugin settings are stored on the host** instead of failing with “settings storage is
  unavailable”.
- **Screen chats no longer open as a tab in another conversation.** A Simulator / Database /
  Cluster chat was filed into whichever workspace already used the project folder and showed
  up as a tab there.

### Notes

- Plugin lifecycle hooks and plugin-provided agent providers are accepted but not run yet;
  the plugin log says so.
- Theme reference and measurements: `docs/themes.md`; plugin differences from Paseo:
  `docs/plugins.md`.

## v0.9.40 — 2026-09-25

SimFleet: one control plane for the host's iOS simulators, shared by a new **Simulators**
screen and agent tools, with a Simulator agent chat right on the screen. Plus a batch of
Paseo 0.9.2 fixes and plugin install fixes.

### Added

- **SimFleet — iOS simulators for agents and humans.** A **Simulators** screen lists every
  simulator on the host as a live device mockup, and a resizable detail panel shows a live,
  tappable **Screen** tab and a streaming **Logs** tab. It can boot, shut down, erase
  (confirmed) and delete (confirmed) devices and press Home / Lock. Agents get the same
  control through `sim_*` tools on the `jagentdesk` MCP server: `sim_list`,
  `sim_device_types`, `sim_create`, `sim_boot` / `sim_shutdown` / `sim_erase` /
  `sim_delete`, `sim_describe_ui` (element tree, so taps target element centers),
  `sim_tap` / `sim_swipe` / `sim_type` / `sim_button`, `sim_screenshot`,
  `sim_install_app` / `sim_launch_app` / `sim_terminate_app`, and `sim_open_url`.
  See [docs/simulators.md](docs/simulators.md).
- **Simulator agent chat.** The SimFleet screen has its own agent dock, open beside the fleet
  on desktop and a floating button on phones. The agent is created on the first message and
  grounded in the current fleet and the open device. Earlier chats are listed in its history.
- **Create simulators from the app or from chat.** “New simulator” offers every device type ×
  installed iOS runtime pair from `simctl list runtimes`, plus a name, a quantity (1–10, with
  copies named “iPhone 15 Pro 2”, “… 3”) and create or create‑and‑boot. Agents use
  `sim_device_types` + `sim_create`.
- **Device‑accurate mockups.** Tiles and the detail view draw the real hardware. Touch‑ID
  devices (iPhone SE / 6s–8, iPod touch, home‑button iPads) get a rectangular screen with
  forehead, chin and home button. Face‑ID devices get Apple's per‑generation screen corner
  radius. Bezels come from each model's enclosure size versus its display size, and the
  screenshot fills the screen with no crop.
- **Maestro input backend.** Tap / swipe / type and the element tree work through Maestro's
  on‑device driver where idb can't be installed (macOS 14); idb is still preferred when
  present.
- **Loading states everywhere.** Waits show a skeleton or spinner instead of an empty or
  jumping screen: the fleet, the device catalog, a booting device, the first frame, “Preparing
  touch input…”, and each action button.
- **Phone layout.** The device detail slides in from the right; “New simulator” is a
  scrollable bottom sheet.

### Fixed

- **`Transport closed (code 1006)` while viewing simulators.** Live frames are now JPEG capped
  to the drawn size (~20 KB per tile instead of 1–5 MB PNG), fetched one at a time, so the
  socket no longer starves the liveness ping.
- **Quitting Simulator.app no longer kills running simulators.** Before booting, SimFleet sets
  Simulator.app to detach (not shut down) on quit / window close.
- **Plugins that call `addSettingsScreen` install again.** The server build now strips the
  client‑only registration (`client.addSettingsScreen is not a function`), and the
  marketplace counts installed plugins from monorepo siblings correctly.
- **Paseo 0.9.2 ports.** New branches are created with `--no-track`, so a first push can't
  land on `main`. Sidebar order keys ending in whitespace can't hang the app. Degraded git
  polling backs off instead of pinning a CPU core. Directory suggestions in Add Project stop
  timing out. A refreshed agent keeps one copy of its timeline. Workspaces on an unmounted
  disk or share are kept instead of dropped.

## v0.9.39 — 2026-09-24

End-to-end Docker for the team — agents stand up and manage their own containers, and a
Docker Desktop-class cockpit lets the human watch and control them. Plus agent-registered
database connections, a versioned architecture diagram the team publishes for the human,
event-driven realtime browsing, the return of in-app code editing, and a plugin settings fix.

### Added

- **Docker for the team (agent tools + human cockpit).** Team-mode agents (devops/dev/lead)
  stand up and manage containers themselves via host-`docker` tools — `docker_ps` /
  `docker_images` / `docker_logs` / `docker_inspect` (read) and `docker_run` / `docker_exec`
  / `docker_build` / `docker_stop` / `docker_rm` (write, through the normal tool-approval
  flow). The human watches and controls them from a **realtime cockpit**: a host screen that
  streams live `docker events` (no polling) into a container table with Compose-project
  grouping, and a container detail view with **Logs** (find/follow), **Stats**, **Inspect**
  (JSON tree), **Files**, and a **real interactive Exec terminal**. The **Files** manager
  copies both ways with `docker cp`, offers a right-click context menu (view / edit / rename
  / delete / mkdir) with native OS file/dir pickers, a bounded file viewer, and volumes +
  images tabs. Columns collapse responsively on mobile.
- **Agents register the databases they work on (`sql_connect`).** Agents could already query
  connected databases but not create a connection, so a DB a dev/devops peer provisioned
  never surfaced for the human. The new `sql_connect` tool registers and opens a connection
  (engine + host/port/database/user/password, a DSN, or a SQLite file) through the existing
  registry, so it appears in the human's **Databases** panel — they can watch the schema and
  data the team designs — and returns a `databaseId` for `sql_query` / `sql_exec`.
- **Versioned architecture diagram (ARCH tab).** The team publishes the architecture it's
  designing so the human can see it: a `forum.set_diagram` agent tool appends a new
  **Mermaid** diagram version each call, and an **ARCH** tab renders the current diagram with
  a pill per version so the human can step back through how the design evolved (the lead
  publishes the agreed architecture during planning and revises it whenever the design
  changes).
- **In-app code editing is back.** Workspace files open in a CodeMirror 6 editor (ported from
  upstream) wired into the file pane, with autosave to disk. Viewing files and diffs still
  works as before; editing is now available again alongside it.

### Changed

- **The browser agent monitors in real time instead of polling.** For continuous tasks (watch
  an inbox, a feed/chat/dashboard for live changes) `browser_snapshot`'s guidance now steers
  every model to engineer event-driven capture — a content-script it writes and loads that
  hooks the page's own updates (MutationObserver / fetch / XHR / WebSocket), or
  `browser_cdp` Fetch/Network interception — and read what it relays, rather than
  re-snapshotting on a loop. Model-agnostic (lives in the tool description).

### Fixed

- **Plugins that call `defineSettings` now enable.** Enabling such a plugin failed with
  "defineSettings is not a function" — the SDK never exported it. `defineSettings` /
  `settingsRpc` / `SettingsDefinition` (a brand-neutral zod + `defineRpc` helper) are now
  exported from `@jagentdesk/plugin` and `/server` and exposed on both the server-side and
  client-side runtimes plugins receive, so plugins declaring settings load and enable.

## v0.9.38 — 2026-09-23

A stronger agentic browser (it sees and reaches more of the page, and knows when to
scroll), plus fixes to the marketplace install, agent-tab handling, and Team-mode forum.

### Added

- **The browser agent sees and clicks inside web components and iframes.** The page
  snapshot now pierces open **shadow DOM** and recurses into **same-origin iframes**, so
  elements rendered inside custom elements or embedded frames get refs and are clickable
  (the click hit-test and coordinates follow through shadow roots and into frames). Modern
  component-based sites and embedded forms/editors are no longer invisible to the agent.
- **The browser agent scrolls on its own.** Every snapshot reports scroll position and, when
  the page is scrollable with content below the fold (or the snapshot was truncated), tells
  the agent to scroll and snapshot again before concluding something isn't there — so you no
  longer have to prompt it to "scroll down and look".
- **Automated tabs stay full-speed off screen.** Focus emulation + disabled background
  throttling keep an agent-driven tab's timers and layout running when it isn't the visible
  tab.

### Fixed

- **Marketplace install of Paseo plugins** that import `@getpaseo/plugin/client/react-native`
  (and other client subpaths) — the rebrand now maps every Paseo SDK subpath onto the fork's
  real entry points, so installs no longer fail with "subpath not defined by exports".
- **Switching agent tabs no longer re-sends a queued message.** A message queued while an
  agent was initializing was re-drained every time authoritative history re-applied; returning
  to the tab surprise-sent it. It now drains only when the agent first becomes ready.
- **Team-mode forum:** the thread post count now counts only real discussion posts (status /
  review / handback / system entries are activity, counted separately) instead of showing an
  inflated total; peers — not just the lead — reply when the human writes and banter again
  (the whole active team is woken, with role-aware prompts so they don't pile on); and a
  follow-up request in a finished thread now reopens to building and always assigns a coder
  instead of leaving a task unassigned in review.

## v0.9.37 — 2026-09-23

A Plugin & Theme Marketplace that installs any Paseo plugin (auto-rebranded on the
way in), a large batch of upstream Paseo 0.9.0 / 0.9.1 features ported into the fork
(chat Find, terminal Find, chronological history search, pending attachments, Opus 5.5,
Codex import paging, faster voice replies), and a round of Team-mode reliability fixes.

### Added

- **Plugin & Theme Marketplace.** A new host screen (reachable from the left sidebar and
  from Settings → Plugins) that browses the community catalog at `paseo.cafe`: 106
  plugins across 18 categories with search, category/platform filters, sort
  (popular / recently added / recently released / A–Z), an overview dashboard (totals,
  top plugins by stars, category distribution), a dedicated themes gallery, and a detail
  sheet with screenshots, a Markdown-rendered description, health indicators, caveats and
  the version requirement. A **Browse / Installed** tab pair marks what the host already
  has, and Browse pages incrementally with a **Load more** control.
- **Install any Paseo plugin, auto-rebranded.** Installing from the marketplace clones the
  plugin's Git repo (GitHub `/tree/<branch>/<subdir>` monorepo paths are understood) and
  rewrites the checked-out copy — on a throwaway staging copy, never the author's tree —
  so it runs on JAgentDesk: `paseo-plugin.json` → `jagentdesk-plugin.json`, the
  `requirements.paseo` gate → `jagentdesk`, the SDK scope `@getpaseo|@paseo/plugin` →
  `@jagentdesk/plugin` (the `/client` subpath collapses to the package root), and a Paseo
  `index.client.*` entry is bridged to the fork's single `index.ts`. Git-source plugin
  installation (previously stubbed out) is now wired end to end.
- **Chat Find.** Cmd/Ctrl+F in the agent chat searches the whole conversation timeline —
  the daemon locates matches across history, the web client highlights them with the CSS
  Custom Highlight API, and next/previous step through every occurrence with a
  whole-chat position count ("N of M"). Opens even when focus is in the composer.
- **Terminal Find.** Cmd/Ctrl+F searches the terminal scrollback via `@xterm/addon-search`,
  with a floating find widget, viewport preservation, and match decorations.
- **Pending file attachments.** The composer shows attachments while they upload and keeps
  the UI responsive during large uploads (chunked, yielding, abort-aware).
- **Claude Opus 5.5** with its model capabilities (1M context, medium default effort,
  always-on thinking).
- **Team image attachments & authorization context.** Posts and team-chat messages carry
  images; an operator can inject a persistent authorization/operator context that is
  prepended to agent system prompts.

### Changed

- **Chronological history search** matches within a single whitespace-delimited word and
  anchors highlight ranges to the matched word.
- **Codex "Import session" reaches every conversation** — the adapter pages through Codex
  `thread/list` (previously capped at the newest 100) with a `scanLimit`, bounded against
  cursor cycles.
- **Faster voice replies** — reduced reply latency in the speech pipeline.
- **Team chat feels human and stays on-topic** — peers and the lead reply when a human
  chats, reviewers (BA / Tester / Pentester) post their findings, the lead posts in
  topics, peers no longer mis-identify as "lead", Enter sends in the chat composer, and
  code blocks render cleanly instead of the oversized green box.

### Fixed

- **Team mode no longer creates duplicate agents/threads** — a race in bootstrap could turn
  one requested agent into four; a dedupe guard (per-lead, race-safe) prevents it.
- **Mobile team board** — the task detail opens as a slide-in panel that scrolls, instead
  of a popup that could not be scrolled.
- **Marketplace card** no longer nests an install `<button>` inside a `<button>` (invalid
  HTML / hydration warning); the plugin detail sheet scrolls correctly on mobile; input
  focus no longer paints a blue outline.

## v0.9.36 — 2026-09-18

Team mode gets a life of its own: a realistic live "office", a Telegram-style team
banter chat where the agents actually hang out, app-wide activity notifications, a
self-following thread, and a branding fix.

### Added

- **Team chat — the "chém gió" rooms.** A new CHAT tab on every topic: a casual,
  Telegram-style banter channel that runs alongside the task thread. Agents drop in
  organically while they work — via new MCP tools `forum.chat`, `forum.chat_sticker`,
  `forum.chat_react` and `forum.open_chat_room` — so the team reads like real coworkers
  (jokes, coffee runs, roasting each other's variable names, tabs-vs-spaces), not a
  status meeting. They reply/quote each other and spin up side rooms (e.g. `#random`).
  You can join too: type with emoji, send stickers, and tap emoji reactions. Rooms live
  on the topic (`chatRooms` / `chatMessages`) and stream live via `forum.stream`;
  reactions, replies, and 14 built-in original vector stickers all render. Human RPCs
  `forum/chat-post`, `forum/chat-react` and `forum/chat-room` back the composer.
- **App-wide team notifications.** A global watcher raises an in-app toast for team
  activity on any screen: a new teammate post (`"<author> posted in <topic>"`, with
  question/review/decision variants), a task shipping (`"Task <title> shipped in
<topic>"`), and a topic wrapping up. The first sighting of a topic is silent so
  opening the app never floods the backlog; bursts collapse into an "N new posts" toast.

### Changed

- **The virtual office feels alive and human.** The OFFICE scene was reworked into a
  shaded, characterful room: seated 3/4 characters in office chairs, modelled faces
  (skin shading, hair with volume, blinking eyes, a wandering gaze, a mood mouth), a
  laptop whose screen-glow spills onto the face while working, perspective desks with a
  wood gradient, contact shadows that ground everything, a perspective floor, warm
  ambient light, a window, a wall clock with a sweeping second hand, and drifting dust.
  Behaviour is activity-driven (informed by petdex): typing intensity + code glow +
  spark particles while working, a calmer tap while reviewing, coffee sips and
  stretch-breaks when idle, and a floating vector emote per state. Runs on a smooth
  ~30fps framerate-independent clock.
- **The thread follows the conversation.** When a new post/activity row lands on a later
  page and you were on the last page, the thread now turns to the newest page
  automatically (it leaves you put if you've paged back to read older content). Page
  turns — manual and auto — use a smooth slide+fade transition.

### Fixed

- **JAgentDesk 'J' status favicons.** The runtime status favicons that get swapped into
  the browser tab on every page (including the shared-session guest page) were still the
  upstream Paseo mark. They are now the JAgentDesk 'J' (with the running/attention status
  dots preserved).

## v0.9.35 — 2026-09-18

Team mode one-shot arming: toggling Team mode on a brand-new workspace now turns the
very first message into a team, instead of silently running it as a solo agent.

### Fixed

- **One-shot Team mode on a new workspace.** Previously, arming Team mode on the
  new-workspace composer and sending the first message created a lone agent and ran the
  prompt as an ordinary turn — the forum never opened. The arming state lived under the
  new-workspace composer's draft key, but the agent is actually provisioned later by the
  workspace draft tab under a different key, so the flag was lost across that handoff. The
  fix carries the armed flag across the handoff and provisions the team correctly:
  - The workspace draft tab now performs the one-shot itself — it creates the real agent
    first, then (when Team mode is armed) opens a forum topic with that **real** agent as
    origin/lead via `forumCreate({ bootstrapLead: true })`, rather than running the prompt
    as a solo turn. Verified live: first message → real agent created → forum topic opened
    with that agent as origin → team bootstrap dispatched → lead starts planning.
  - The composer's team-mode short-circuit is now skipped for parent-managed create
    (draft) composers. A draft has no real agent yet, so routing there would have opened a
    forum whose origin points at a non-existent draft id; team routing now happens after
    the agent exists.
  - The new-workspace screen transfers the armed flag from the composer's draft key onto
    the draft id the workspace tab reads, so the one-shot survives the navigation handoff.
  - Once consumed, the flag is cleared so a follow-up solo agent on the same tab is never
    silently forced into a forum.
- **Team-lead tab stuck on "loading agent title".** A one-shot lead never runs the prompt as
  its own turn, so the usual first-message title generation never fired and its workspace tab
  sat on the loading skeleton forever. The lead is now created with an explicit title derived
  from the brief (same first-line/120-char rule as the forum topic), so the tab reads
  correctly the moment it opens.

### Changed

- Removed a dead `Button` import and marked an unreferenced orchestration handler in the
  new-workspace screen intentionally-unused, clearing two latent lint errors in the file.

## v0.9.34 — 2026-09-18

Team mode follow-up: a live "virtual office", code review integrated into the daemon
core (open-code-review), an in-thread + native "ask the boss" flow, mobile responsive,
and workspace/agent-creation fixes.

### Added

- **Virtual office (OFFICE tab)** — a live, animated scene of the team working: each
  participant is an original vector character at a desk whose pose + status badge are
  derived from the topic (working with a lit monitor + typing bob, reviewing, waiting on
  the boss, talking, shipped ✓, or idle). Built with react-native-svg so it runs on
  desktop and mobile without a GPU dependency (a team is only a handful of agents).
  Architecture informed by petdex/archify (state-machine + lifecycle→pose mapping).
- **Structured code review in the core (open-code-review methodology).** New protocol
  types `ForumReviewFinding` (path + line range + category + severity + content +
  suggestion) and `ForumTaskReview` (role, findings, coverage, verdict); tasks carry
  `reviews[]`. `forum.review_task` now takes structured findings + coverage — the agent no
  longer sets the verdict. The **daemon derives it**: any critical/high finding, or a
  medium in the role's own dimension (BA = maintainability/docs, Tester = test/bug,
  Pentester = security) → `request_changes`; otherwise `approve`. A task is `done` only
  when BA, Tester **and** Pentester all approve; one `request_changes` returns it to
  `in_progress`. The task detail renders a real review panel (per-role verdict + coverage;
  each finding a severity badge + category + file:line + issue + suggestion).
- **Ask the boss** — the team lead now escalates human decisions two ways at once:
  `forum.ask_human` posts the question into the thread (board shows "waiting on boss") and
  the native **AskUserQuestion** tool pops a real prompt in the agent chat. Recording the
  boss's answer as a `decision` clears the pending state.

### Changed

- **Mobile responsive Team screen** (Unistyles `xs`/`md`): the dashboard stats wrap, the
  status donut + legend stack, the kanban goes one-column, the postbit/avatar shrink, post
  headers wrap, and the task-detail modal becomes a near-full-height bottom sheet.
- Team-lead brief rewritten: reviewers follow the open-code-review dimensions with
  evidence-carrying findings, precision-over-recall, a reflection pass, and no
  workspace/cwd argument when spawning peers (peers inherit the lead's workspace).

### Fixed

- **Team-mode peers scattering into duplicate workspaces** — workspace provisioning now
  reuses an existing active workspace for a directory instead of always minting a new one
  when a create resolves via cwd (e.g. an agent-to-agent `create_agent`).
- **Creating a workspace could spawn two agents** — `createAgent` is now idempotent by
  `clientMessageId`; a double dispatch / WS resend returns the already-created agent.
- **Team-mode toggle missing on a new workspace** — the draft composer now renders the
  Team-mode toggle (gated by the `agentForum` host feature).

## v0.9.33 — 2026-09-18

Team mode (Agent Forum) — hand a coding request to a team of agents that plan it,
split it into tasks, assign to each other, and build it, all visible on a new
forum + task-board screen.

### Forum overhaul (vBulletin + Jira feel)

- **vBulletin-style discussion** — posts render Markdown (fenced **code blocks** with a
  clean renderer, inline code, quotes, links, images), with reply/quote, @mentions, and
  👍/👎 **reactions** + a rep score (`forum.vote`). Status/review events are no longer
  posts — they fold into a separate, independently-**paginated activity** stream below the
  opening post. Threads, posts, and activity each paginate on their own, with smooth
  fade-in + skeleton loading.
- **Team dashboard** on the forum index — overview stats plus a tasks-by-status **donut**
  and a tasks-by-epic bar chart (react-native-svg), aggregated from topic summaries.
- **Jira-style board** — all six columns incl. **Done** (wrap-to-fit), epic filter, and a
  **task detail** modal: status, epic, assignee, **reporter**, **hour estimates**
  (~1h/~2h/~4h/~1d/~2d), Markdown description, a **comment thread** (`forum.comment_task`,
  and every role review lands here), and **re-open tracking** (count + reasons from history).
- **Human tone** — the team-lead brief is a human-persona vibe: discuss in the **user's
  language**, real personality + emoji, cite sources when researching, vote when a point
  lands — encouraged, never mandated.
- **Human in the loop** — the lead asks the human through the native **AskUserQuestion**
  prompt (shows in chat) and records the answer back in the thread; `forum.ask_human` +
  `pendingHumanQuestion` back this on the wire.
- **Human management** — delete/manage old topics from the index (`forum/delete`); the
  human can also post + vote in a thread (`forum/post`, `forum/vote`).

### Added

- **Team mode toggle** in the chat composer (Users icon). Turn it on and your next
  coding request opens a **topic**: the daemon hands the agent a team-lead brief and
  it plans the work, breaks it into tasks/subtasks, spawns peer agents, assigns,
  estimates, and moves task status — reusing the existing Supervisor/Lead/Peer
  orchestration + `create_agent`/`send_agent_prompt`. Opt-in per session; combine with
  the Autonomous (∞) toggle for continuous drive within the existing cost caps.
- **"Team" screen** in the main menu (docs/plans/active → completed): a topic list
  (per host, live) and a topic detail with a **kanban task board** (Backlog / To do /
  In progress / Review / Blocked / Done, with assignee + estimate + subtasks) and the
  agents' **discussion thread**. Updates live via `forum.stream`.
- **Agent forum tools** (`forum.post_message`, `create_task`, `create_subtask`,
  `assign_task`, `claim_task`, `estimate_task`, `set_task_status`, `get_topic`) so
  agents run the shared board like a human team. Task status transitions are
  idempotent and the topic status is derived from its tasks (open-code-review
  discipline). Topics persist under `~/.jagentdesk/forums/{topicId}.json`.
- Daemon advertises the new `agentForum` feature; the composer toggle only appears on
  supporting hosts.

## v0.9.32 — 2026-09-17

Session sharing v2 polish — live capability toggles, guest notifications, and management-card
styling.

### Added

- **Live capability toggles reach connected guests** — when the host grants a capability (Files,
  Terminal, Artifacts, model/mode, read-only) from the share sheet, the daemon re-scopes the live
  guest session AND pushes the new capabilities to the guest surface. Tabs appear/disappear and the
  granted panels work immediately — no page reload.
- **Guest access banner** — the guest sees a brief in-app notice ("The host enabled Files &
  changes", "The host made this chat read-only", …) whenever the host changes their access. If the
  active tab's capability is revoked, the guest falls back to Chat instead of a dead panel.

### Fixed

- **Toggling one capability no longer resets the others** — the set-options request used
  `SessionShareCapabilitiesSchema.partial()`, which keeps the `.default(false)` on `readOnly`/
  `artifacts` (zod default trap), so a `{ files: … }` patch silently reset those siblings. Partial
  capability requests now use an explicit no-default schema, so each toggle changes only itself
  (e.g. turning Files off no longer turns Read-only off).
- **"Session is not authorized" after a live grant** — a guest who was already connected kept its
  connect-time scope, so a newly-granted tab's request was denied until reload. The daemon now
  re-scopes live guest sessions on toggle.
- **Shared sessions card styling** — the card's title/rows had no inner padding, so text sat flush
  against the card background and overflowed. It now uses the standard settings row padding. The
  redundant copy inside Settings → Agents is removed (management lives on the dedicated Shared
  sessions page).

## v0.9.31 — 2026-09-17

Session sharing v2 — the guest joins the **real app** (scoped to one agent by the daemon), instead
of a bespoke mini-page (ADR-0019). This supersedes the v0.9.14 guest surface and rolls up the whole
v2 line (0.9.15–0.9.31).

### Added

- **Real-app guest surface (ADR-0019)** — a guest connects a real client to a scoped `/ws` on the
  per-share server using the guest token; the daemon confines it by capability scope + per-agent
  guard + workspace path-containment. The guest sees the same chat, panels, and composer the host
  uses — not a hand-rolled page.
- **Per-share capabilities** — beyond chat (always on), the host can grant **Files**, **Changes**,
  **Terminal**, **model/mode**, **read-only** (chat-only, composer hidden), and **Artifacts**. Each
  defaults **off**. The guest scope gates both inbound requests and outbound frames; file/terminal
  access is contained to the shared agent's workspace.
- **Artifacts canvas** — a dedicated panel that live-renders the substantial fenced blocks the agent
  produces (HTML/SVG in a sandboxed iframe, Mermaid diagrams, Markdown, code), derived from the
  timeline the guest already has — no extra daemon scope.
- **Dedicated "Shared sessions" page** — manage every live share across connected hosts from the
  main menu (outside a chat and outside Settings), showing each guest's device and a live
  **typing…** indicator per agent.
- **Pairing code countdown** — the 6-digit code shows a live expiry countdown with a refresh path.

### Changed

- **Guests cannot fork or re-share** — the assistant fork menu (both the completed-turn and
  in-flight-turn footers) and the Share button are hidden on the guest surface; `fork_context` and
  the host share RPCs are out of the guest scope regardless.
- **Presence typing reaches the host** — the guest signals typing from the composer draft; the
  daemon flips `member.typing` and re-emits the share so the host (chat manage sheet and the global
  Shared sessions page) sees who is typing on which agent.

### Fixed

- **Model/mode change no longer fails** with `Session is not authorized for
switch_agent_provider_request` when the host granted "change model & mode" — the guest scope now
  includes the provider/thinking/feature switch request+response types.
- **Guest reconnects** through idle, screen-lock, network changes, and browser refresh (F5): the
  guest token persists and remote (tunnel) guests are exempt from the non-tailnet local-retry cap
  that used to disable reconnect after three tries.
- **Shared sessions screen renders the full app shell** — the left sidebar (and every nav entry:
  Home, Schedules, Settings, workspaces, …) stays mounted on `/shared-sessions`, matching
  `/sessions` and `/schedules`. It was previously a full-screen page with no sidebar and no way back
  (the route was missing from the layout's app-chrome allowlist); now you can navigate away normally.
- **Artifacts tab no longer crashes the app** (React #185 infinite render loop) when opened over a
  non-empty timeline — the canvas now selects a stable store reference and derives artifacts in a
  memo instead of returning a fresh array from the store selector each render.
- **Windows desktop build** — the desktop `build:renderer` script set its env var with bash-only
  inline syntax (`VAR=value cmd`), which npm runs through `cmd.exe` on Windows and fails; it now uses
  `cross-env`, so the Windows release binary builds again (macOS/Linux were unaffected).

## v0.9.14 — 2026-09-16

Session sharing — hand one agent chat to someone outside your tailnet through a
web link, with your approval and a 6-digit code.

### Added

- **Session sharing (spec §21 / ADR-0018)** — a **Share button** in the chat
  composer turns the current agent's chat into a public **Cloudflare quick-tunnel
  web link**. A guest opens it **in any browser — no app install** — asks to join,
  and (once you approve) enters a **6-digit code** to chat in that session. Default
  **OFF**; enable it in **Settings → Host** (takes effect after the daemon restarts).
- **Host approves every guest** — when someone asks to join, an **Accept/Reject
  dialog pops up automatically on every one of your devices** (desktop + mobile).
  The 6-digit code is minted by the **daemon** (single source) so the dialogs never
  hand out conflicting codes. Reject, or **Kick** / **Stop sharing** at any time.
- **Presence** — you see each guest viewing, and who is **typing…**, live; the guest
  sees the agent's turns stream in as you do.
- **Scoped by construction** — the tunnel exposes only a bespoke, minimal guest
  surface for that **one agent** (read its transcript, send prompts, presence) — not
  the daemon's main `/ws`, no other agent, no files/terminal/git/config.
- **Dangerous actions still ask you** — a guest-triggered turn runs under the real
  agent; any permission request routes to the **host app**, never the guest (the
  guest isn't a trusted session).
- **Model/mode stays yours by default** — guests can't change the agent's model or
  mode unless you flip **"Let guests change the agent's mode"** in the share sheet
  (`allowGuestModelMode`, off by default). Even then the daemon re-checks the grant
  on every change — the hidden control isn't the guard.
- **Ephemeral + revocable** — the tunnel is a child process of the daemon: stopping
  the share or the daemon kills it and the URL dies; shares expire after 60 minutes.
  Needs `cloudflared` on the host; if it's missing, sharing reports `cloudflared_missing`
  with install guidance.

## v0.9.13 — 2026-09-16

Autonomous run — keep an agent working unattended, reacting to events over time.

### Added

- **Autonomous run (spec §20 / ADR-0017)** — a **∞ toggle** in the chat composer
  turns on _autonomous mode_ for the current agent. The daemon re-invokes the
  **same agent/session** turn after turn (keeping its open browser tab + context)
  so it keeps working toward what you asked — one agent driven back-to-back, **not**
  cron/schedule.
- **Reacts over time, not one batch** — when the agent reports "nothing to do
  right now" (e.g. waiting for replies) the run does **not** stop; it stays alive,
  re-checks on a growing backoff (30s→5m), and acts when something new appears.
  Only a genuine `done`, the user turning it off, repeated errors, or hidden safety
  caps (2000 turns / 12h / \$50) end it.
- **Never repeats work** — a compact, durable `doneItems` record lives on disk
  (`$JAGENTDESK_HOME/autoruns/{agentId}.json`), is fed back into every turn, and
  survives context compaction + daemon restart, so the agent skips what it already did.
- **User keeps control** — off by default (`daemon.autorun.enabled`, Settings toggle,
  restart to apply); autonomous never changes the model or mode you chose in the composer.
- **Protocol/UI** — `autorun.start/stop/get {agentId}` + `autorun.list` + `autorun.stream`
  events; capability `features.autorun` (+ `features.autorunApproval`); a per-agent toggle
  in the composer (`AutonomousControl`), a Settings opt-in card, and a stopped-run push.

## v0.9.12 — 2026-09-15

Forge Hub readability + a workspace-creation fix.

### Fixed

- **New workspace no longer occasionally creates two agents** — a submit race
  (two events both passing the async guard) could create a duplicate
  workspace/agent; the submit is now guarded synchronously.
- **Pipeline logs are readable** — the raw runner output (ANSI colour codes like
  `\x1b[0;m`, erase-line codes, GitLab `section_*` fold markers) is now parsed and
  rendered with real colours, a line-number gutter, and a **Refresh** button; the
  Copy action emits clean, escape-free text.
- **Code viewer has line numbers** — the file viewer shows a line-number gutter
  alongside syntax highlighting, and the code font is a bit larger.
- **Pull requests show real conflict status** — merge/conflict now comes from the
  forge (previously it only checked "is the PR open"), with a conflict banner in the
  detail and a "conflict" chip in the list; the Merge button is disabled on conflict.
- **Pull request tab counts show up front** — Commits / Files-changed counts come
  from the list where the forge provides them, instead of only after opening a tab.
- **Switch-repo loading placeholder on mobile** — the skeleton shows whenever repos
  are still loading and an account is connected.

### Added

- **Author on Pipelines & Releases** — the run-detail shows who triggered a pipeline
  (GitHub + GitLab); releases show who published them.
- **Resizable Forge assistant** — the desktop assistant is a first-class right dock,
  open by default, with a drag handle to resize and a toggle to collapse it.

## v0.9.11 — 2026-09-13

Repository Members management, plus mobile Forge navigation upgrades.

### Added

- **Members** — a new per-repo section to manage who has access: list members
  (avatar · name · handle · role) and **invite** by username with a neutral role
  (Read · Triage · Write · Maintainer · Admin), or remove a member. Works across
  GitHub and GitLab (Bitbucket lists best-effort); driven by new
  `forge.member.list/add/remove` RPCs. Reachable from the sidebar, the mobile
  section tabs, and an Overview quick-link.
- **Always-visible section tabs on mobile** — a horizontal, scrollable tab strip
  (Overview · Code · Commits · Pull requests · Pipelines · Releases · Issues ·
  Members) now sits in the content header on every repo screen, so switching
  sections no longer means backing out to the nav menu. Opening a repo still lands
  on Code.

### Fixed

- **Clearer "Switch repo" loading state** — the sidebar quick-switch list now shows
  a repo-shaped skeleton (badge block + name bar) while repositories load, on both
  desktop and mobile, instead of appearing empty.

## v0.9.10 — 2026-09-13

Forge Hub polish: Issues get real bodies and comments, and a batch of mobile
layout fixes across Pipelines, Pull requests, Commits, Connections, and the chat
assistant.

### Added

- **Issue detail — body + comments** — opening an issue now shows its full
  description and the comment thread (rendered as markdown), across GitHub, GitLab
  and Bitbucket, instead of just the title. Backed by a new `forge.issue.get` RPC.
  The issues list also shows number, age, author, labels and comment count per row.

### Fixed

- **Issue detail RPC never answered** — `forge.issue.get.request` was missing from
  the daemon's forge-request allowlist in `session.ts`, so the request reached the
  daemon but was never routed to `ForgeHubSession.handle()` — no response was
  emitted and the client timed out (detail showed title only). Now routed.
- **Mobile Pipelines are usable** — pipeline title is legible, the run detail shows
  a stage → job graph, an in-app log viewer (auto-scroll + copy), a clean
  retry/rerun/cancel toolbar and a "Rerun failed jobs" action bar.
- **Mobile Pull request tabs** — Conversation / Commits / Files changed counts now
  populate up front (no tap required) and the tab row scrolls horizontally so the
  last tab is no longer clipped.
- **Mobile Commits** — long commit titles wrap inside the card instead of
  overflowing off the right edge.
- **Mobile Connections** — the accounts table no longer overflows (badge/text
  overlap, cut-off buttons); on compact it stacks into a card. The connection-list
  footer is redesigned into a slim "N connected · Manage" row on desktop and mobile.
- **Loading placeholders** — repo/commit/code lists now show skeletons while
  loading instead of a bare "loading repository" string.
- **Forge assistant repo scope** — after switching repositories, opening the chat
  now targets the currently selected repo with a fresh context, instead of reusing
  the previously selected repo's assistant.

## v0.9.9 — 2026-09-12

Forge Hub: manage GitHub / GitLab / Bitbucket from afar — plus a Forge chat
assistant, mobile support, and a selective port of new features from Paseo 0.8.0.

### Added

- **Forge Hub** — manage **GitHub · GitLab · Bitbucket** (cloud + self‑hosted)
  remotely, like their web apps but inside JAgentDesk: connections (OAuth device
  flow via `gh`/`glab`, or PAT/API token stored encrypted in the daemon secret
  store), a repositories browser across all accounts, **Code** (server‑side file
  tree), **Commits**, **Pull/Merge requests** (list · review · merge/squash/rebase
  · auto‑merge), **Pipelines/CI** (run → stage → job → log, rerun/cancel,
  artifacts), **Releases & tags**, and **Issues**. Not local git — it drives the
  forges' own APIs (`gh`/`glab` CLIs + Bitbucket REST) from the daemon; tokens
  never leave it.
- **Forge assistant (chat agent)** — a chat panel inside Forge that operates the
  forges via `forge_*` agent tools (list repos/PRs/pipelines/issues, read files &
  commits; and gated writes: comment, create issue, rerun pipeline, merge PR,
  create PR — each write asks for pairing approval). The `forge_*` tools are in the
  shared agent tool catalog, so any workspace agent can use them too. On mobile a
  floating chat widget opens the assistant from anywhere in Forge.
- **Paseo 0.8.0 selective port** — Gajae Code ACP provider, Android Studio editor
  target, and a `workspace rename` CLI command (rebranded; additive only). Full
  gap analysis + remaining plan tracked separately.

### Fixed

- **Forge on mobile now renders** — the compact layout stacked the nav over the
  content pane and squeezed it to zero height, so opening a repo showed nothing;
  compact now uses a master‑detail (nav ⟷ content) and the repo Code/Commits views
  render. The sign‑in/card/log backgrounds were hard‑coded to the mockup's dark
  colours and showed as black boxes on the light theme — they now use theme tokens
  and adapt. The detail toolbar clears the status bar, and the wide repo/commit
  tables collapse into readable stacked rows on phones.
- **Removing a Forge connection clears its repos** — the Switch‑repo list, the
  jump‑to‑repo filter, and any open repo from the removed account are now reset
  instead of leaving a stale list.

## v0.2.8 — 2026-09-08

Data-grid column correctness + sidebar record counts.

### Fixed

- **Values are under the right columns** — the grid built its headers from schema
  introspection (`databaseColumns`) but its rows from `select *`, and the two can
  return columns in different orders, so cells landed under the wrong headers (and
  PK-keyed edits/deletes could target the wrong cell). The grid now orders columns by
  the actual query result and looks up type/PK/FK metadata by name, so header ↔ cell
  always match. This was a data-ordering bug, not the earlier scroll issue.
- **Sidebar shows the record count, not the column count** — each table/view in the
  object tree showed its _column_ count, which read as a wrong row count. It now shows
  the estimated **record** count (Postgres planner estimate, DataGrip-style, compact
  like `12.3k`), falling back to the column count on engines that don't report one yet.

## v0.2.7 — 2026-09-08

Database explorer: an interactive ER canvas and DataGrip-style open-object tabs.

### Added

- **ER diagram is a real canvas** — plain mouse-wheel zooms centered on the cursor (no
  modifier), dragging empty space pans, and dragging a table card moves just that table
  (its foreign-key edges follow while the others stay put). Mobile gets pinch-to-zoom,
  one-finger pan, and card dragging. Built on a single viewport transform (translate +
  scale) instead of nested scroll views; the +/−/reset buttons remain.
- **Open tables/views as tabs** — opening a table, the SQL console, the ER diagram, or
  search now adds a tab to a strip above the content pane; click a tab to switch back,
  and ✕ to close it (closing the active tab moves to a neighbour, or the overview when
  none are left). Data/Structure stays as the sub-toggle within a table tab.

## v0.2.6 — 2026-09-08

Data-grid correctness + right-click menu (follow-ups to the v0.2.5 scroll rewrite).

### Fixed

- **Columns no longer misalign when scrolled sideways** — v0.2.5 pinned the header
  with `position:sticky`, which did NOT track horizontal scroll, so once you scrolled
  right the values drifted under the wrong headers. The header now lives in its own
  horizontal viewport whose scroll offset is driven to match the body, so header and
  rows share the exact same horizontal position and columns always line up (both
  scrollbars still pin to the viewport edges).
- **No more green focus ring / selected-cell box** — the focus outline on the grid is
  suppressed, and a selected cell now shows a subtle tint instead of an accent border.
- **Clicking a row number after a cell no longer leaves two selections** — a plain row
  select clears the single-cell marker, so you don't end up with a highlighted cell in
  one row and a selected different row.

### Added

- **Right-click menu on the grid (web)** — replaces Electron's default page menu with a
  DataGrip-style menu: Copy value, Copy row, Go to referenced row (on a foreign key),
  Open record, and (editable tables) Set NULL / Delete row.

## v0.2.5 — 2026-09-08

Database grids scroll like DataGrip, and the SQL console got a real UI.

### Fixed

- **Vertical scrollbar is pinned to the viewport (both grids)** — the table data view
  and the SQL result table nested a vertical scroller inside the horizontal one, so
  the scrollbar sat at the right edge of the _content_ (only reachable after scrolling
  fully right). On web both grids now use a single `overflow:auto` container with a
  `position:sticky` header, so both scrollbars pin to the viewport edges, the header
  stays pinned, and columns stay aligned. (Native keeps nested scrollers.) Extracted
  to a shared `GridScroll`.
- **SQL console query editor** — no longer a naked, unbounded textarea that overflowed
  upward; it's a fixed-height, bordered, scrollable editor box.
- **SQL console shows results with a footer** — row count, elapsed ms, column count
  (and a truncated marker) show under the result grid, so you no longer have to switch
  to the Output tab to see how many rows came back. Result rows now have a number
  gutter (`#`).
- **SQL console autocomplete is a vertical dropdown** — columns/tables/keywords in a
  proper list under the editor (↑/↓ to move, Enter/Tab to accept, Esc to close),
  replacing the horizontal chip strip that only worked on the first token.

## v0.2.4 — 2026-09-08

Database-grid follow-ups after v0.2.3 — make the fixes actually land on the desktop.

### Fixed

- **Data grid shows a scrollbar and fills the pane** — the row body's viewport height
  measured 0 via RN `onLayout` inside the horizontal scroll on the packaged desktop
  build, so it fell back to a `70vh` cap: the table ended short with dead space below
  and (on macOS) the overlay scrollbar stayed hidden. The body is now measured with a
  `ResizeObserver` (native keeps `onLayout`), so it fills the available height, and a
  classic always-visible scrollbar is forced for the grid body on web.
- **WHERE filter autocomplete is now context-aware (DataGrip-style)** — instead of a
  flat chip bar mixing column names with literals, the filter shows a vertical dropdown
  that adapts to where the caret is: **columns** at the start / after `AND`/`OR` / after
  `(`, **operators** (`=`, `LIKE`, `IN`, `IS NULL`, …) right after a column, and
  `AND`/`OR` after a complete condition. Picking a column immediately offers operators;
  ↑/↓ navigate, Enter/Tab accept, Esc closes. The phase logic is unit-tested.

## v0.2.3 — 2026-09-07

Database-grid usability + skill auto-load precision.

### Fixed

- **Database grid scrolls vertically on desktop** — the mouse-wheel handler was
  attaching to the react-native-web `ScrollView` _instance_ instead of its scrollable
  DOM node (`getScrollableNode()`), so `scrollTop`/the `wheel` listener silently
  no-op'd and rows couldn't be scrolled down (only sideways). It now targets the real
  node, and on web the row body keeps a bounded height even before the viewport is
  measured, so it always overflows and scrolls.
- **WHERE filter now has autocomplete and a real input** — typing in the filter bar
  suggests the current table's **column names** first, then WHERE operators/keywords
  (`and`, `or`, `is null`, `in`, `like`, `between`, …); picking one inserts it (quoting
  mixed-case/reserved identifiers). The field is now a proper bordered input instead of
  a bare label + naked text field.
- **Skill auto-load no longer injects unrelated skills** — auto-matching fired on a
  single incidental description-word overlap (and was uncapped), so a skill used in one
  chat (e.g. the database chat) could bleed its context into an unrelated workspace
  chat. Auto-load now requires a strong signal — a tag or name hit, or ≥2 description
  hits — and is capped to 3 skills per message. Manual attachment is unchanged.

## v0.2.2 — 2026-09-07

Usage-cost clarity + agentic-browser extension fixes.

### Added

- **Prompt-cache savings in Usage & Cost** — the dashboard now shows how much prompt
  caching saved: an aggregate "served N tokens from cache · saved ≈ $X (estimated)"
  line, plus per-model and per-agent cached-token counts and estimated savings.
  Estimate-only (from a static per-model price table keyed on cache-read ≈ 0.1–0.5×
  input); the headline COST stays provider-reported. Deep research (Claude Code
  harness + provider docs) confirmed the CLIs already auto-optimize caching/TTL, so
  JAgentDesk surfaces the benefit rather than overriding the CLI (which would raise
  cost for API-key users) — see docs.

### Fixed

- **Agent-loaded extensions now inject** — after `browser_load_extension` (or a
  profile with extensions activates), the open browser guests are reloaded so the
  extension's content scripts actually run; previously they only applied to a tab
  opened afterwards.
- **Usage & Cost no longer looks inflated** — cache-READ tokens (the cached context
  re-read every turn) are excluded from the TOKENS total and shown separately, so a
  session no longer reads tens of millions of tokens next to a ~200k context window.
- **Fingerprint-profile detail box** — the expanded profile details (User-Agent,
  WebGL, etc.) stack cleanly instead of overflowing a fixed-width label column.

## v0.2.1 — 2026-09-06

Agentic-browser follow-ups: more agent tools, browser tools on by default, and a
batch of fixes found testing v0.2.0.

### Added

- **Agent browser customization tools** — `browser_cdp` (raw Chrome DevTools
  Protocol: inject scripts before page load to bypass CSP, intercept requests, drive
  any DevTools domain), `browser_scaffold_extension` (write a working MV3 extension
  skeleton) + `browser_load_extension` (load it), so an agent can author and run its
  own Chromium extension for event-driven page work instead of cron polling.
- **More fingerprint-profile tools** — `browser_profile_update` (change proxy /
  timezone / locale / extensions / init scripts / spoofing / WebRTC on an existing
  profile) and `browser_profile_delete`.
- **Fingerprint profiles UI** now shows each profile's fingerprint (User-Agent,
  WebGL, timezone, screen, seeds, …), lets you configure a **proxy** (server + auth),
  toggle spoofing, and cycle the WebRTC policy.
- **Browser tools are ON by default** — agents can drive the agentic browser out of
  the box (set `browserTools.enabled: false` to turn off).

### Fixed

- **Browser tools no longer disable themselves** — editing/selecting/deleting a
  fingerprint profile patched the daemon config in a way that silently reset
  `browserTools.enabled` to false (a `.partial()` schema still applied the field
  default), so any action in the profiles box turned browser tools off. Config
  patches now leave `enabled` untouched unless explicitly set.
- **Fingerprint profiles card** layout/text no longer overflows.
- **Default/starter skills removed** — the store no longer seeds K8s Doctor / PR
  Reviewer / E2E Browser Tester, and pristine leftovers from older builds are
  removed once on upgrade (a starter you trained is kept). `create_skill`'s
  description now steers agents to create a JAgentDesk skill (shown in the Skills
  screen) instead of a model-native skill file.
- **Database grid — clear selection by tapping outside** now works on mobile
  (native tap), not just desktop.
- **Mobile Tailscale reconnect** — returning to the app after the screen was off no
  longer sticks on "reconnecting"; a resume now force-reconnects (drops the stale
  socket + frozen backoff timer) instead of waiting on a suspended timer.

## v0.2.0 — 2026-09-06

The agentic-browser anti-detect release: coherent fingerprint profiles the agent
or user can create, reuse, and switch — plus database-grid and usage fixes.

### Added — Agentic browser fingerprint profiles

- **Coherent fingerprint profiles** — a per-profile device identity (User-Agent +
  UA Client Hints, WebGL vendor/renderer, timezone, locale, screen, hardware,
  seeded canvas/audio noise) generated from real-device templates so no signal
  contradicts another. Stored in the daemon config (`browserTools.profiles` /
  `activeProfileId`).
- **Engine-level spoofing** — the desktop host applies the active profile via CDP
  `Network.setUserAgentOverride` (UA + UA-CH), `Emulation.setTimezoneOverride` /
  `setLocaleOverride`, and a before-page init script (webdriver/navigator/WebGL/
  screen + canvas/audio noise) that masks itself as native code.
- **Proxy & WebRTC** — per-profile proxy (the only real way to change the observed
  IP) with authenticated-proxy support, and a WebRTC IP-leak guard
  (`force-proxy` / `disable`).
- **Extensions & custom init scripts** — load unpacked Chromium extensions and
  inject custom JS so the agent can fully customise the browser.
- **UI + agent tools** — manage profiles under **Settings → Host** (list / create
  per-OS / select / delete / “Real identity”); agents get `browser_profile_list`,
  `browser_profile_create`, and `browser_profile_use`.
- **Verified** in real Chromium (playwright) and a real Electron webContents
  (`scripts/verify-fingerprint-electron.cjs`).

### Fixed

- **Database grid selection** — selection and staged deletes are keyed by a stable
  row identity (primary key), so they persist correctly across pages instead of
  “ghosting” onto whatever row reuses an index; clicking outside the table now
  clears the selection (including the last row).
- **Usage & Cost token totals** — `formatTokenCount` kept one fractional digit, so
  large totals no longer collapse (e.g. 1.0m–1.49m all showing “1m”); the headline
  TOKENS, per-model rows, and avg/agent now read at full precision.

### Security

- Removed a hardcoded absolute repo path (username) from `orc/k8s/verify-k8s-e2e.sh`
  and genericised real tailnet/device names in test fixtures.

## v0.0.4 — 2026-09-02

The multi-database (IDE-class) release, plus first-run and mobile
connection fixes.

### Added — Multi-database workspace

- **Multiple databases per connection** — list, switch, and cross-database
  compare (structure + data) on a single server.
- **Seven engines live** — PostgreSQL, MySQL, SQLite, SQL Server, Oracle,
  MongoDB, ClickHouse, behind one provider-agnostic `DbClient` contract.
- **IDE-style explorer** — schemas, tables, columns, indexes, foreign
  keys, views, sequences, routines, with per-node counts (tables per database,
  columns per table).
- **Data grid** — inline cell editing, `WHERE` filter bar, column sort, two-axis
  scroll, clone row, CSV import, export to CSV/JSON/SQL, aggregate view, record
  view, and transaction isolation levels.
- **SQL console** — schema-aware autocomplete, inspections, multiple result
  tabs, `EXPLAIN` / query plan, and query history.
- **Foreign-key navigation** and **full-text search** across textual columns.
- **Graphical ER diagram** (react-native-svg), **DDL view**, and **schema diff**.
- **AI chat with SQL MCP tools** grounded on the live schema.
- **Value editor** as a bottom-docked panel for long text / JSON / BLOB.

### Fixed

- **Desktop host picker draggable** — the first-run Tailscale/Local connect
  screen was the only top-level screen missing a titlebar drag region, so the
  window could not be moved until a host was chosen. It is now draggable.
- **Mobile DB cold-connection race** — over Tailscale the schema tree fired
  introspection (`schemas`/`objects`) before the connection was ready, so tables
  showed empty (only the Routines placeholder) until a manual refresh.
  Introspection now retries while the connection is coming up and the tree fills
  on first open.
- **SQLite in the packaged app** — upgraded better-sqlite3 11 → 13 (N-API).
- **SQL console** infinite-render loop.
- **Mobile deep-link** — load schema/tables after connect lands; gate browse and
  nav fetches on a live host session.
- **Data grid** scrolls on both axes; **SQL console toolbar** wraps instead of
  clipping Query Plan / Output.
- **Chat empty-state** names only what is actually missing.

### Contributors

- **[knoobdev](https://github.com/knoobdev)** — maintainer.
- **Claude** (Anthropic) — feature development & engineering.
- **DeepSeek** — engineering support.
