# FigCraft

The `figcraft` built-in ("FigCraft", off by default) runs the FigCraft design app
(github.com/storytold/figcraft, MIT OR Apache-2.0) inside JAgentDesk: a Tools screen, an embedded
editor, an agent chat, an MCP server for agents, and an optional Figma account. Spec 48 and
ADR-0086 in the spec repo. Code: `plugins/figcraft/`.

## Install

Turning it on downloads the release pinned in `plugins/figcraft/server/release.ts` (the CLI for the
host's OS/arch plus `figcraft-web`) into `$JAGENTDESK_HOME/builtin-plugins/figcraft/<version>/`.
Each archive is hashed while it streams and must match the SHA-256 copied from the release's
`SHA256SUMS.txt`; a mismatch installs nothing and the screen shows the error with Retry. Linux and
Windows have no separate CLI asset, so the app archive is downloaded and only `figcraft-cli` is
used. To update FigCraft, change the version and every hash together.

Every one-shot CLI run (`render`, `convert`, `export`, `run`) passes `--automation-read-root` /
`--automation-write-root`, so a design file cannot make the CLI touch the rest of the disk.

## Protocol

Schemas: `packages/protocol/src/figcraft/rpc-schemas.ts`. Client: `client.figcraft(type, params)`,
gated on `server_info.features.figcraft`. Names follow [RPC namespacing](rpc-namespacing.md), so
spec 48.5's `figcraft.status` is `figcraft.get_status`, `figcraft.web.asset` is
`figcraft.web.get_asset` and `writeAccess` is `write_access`. Added beyond 48.5:
`install.retry`, `files.create`, `files.import`, `files.inspect` (page list for the preview grid)
and `figma.teams.add` (Figma's REST API cannot list a user's teams; the user pastes a team URL).

File bytes travel base64. The web build is served in 2 MB slices (`offset`, `length`); the
25 MB wasm would not fit one message. Pushes: `figcraft.status.changed`, `figcraft.file.changed`
(a design this session read changed on disk), `figcraft.figma.save.progress`,
`figcraft.figma.open.progress` (keyed by the request's `openId`, with `phase`: `loading`,
`converting`, `rendering`), `figcraft.figma.accounts.changed`. `figcraft.figma.open.cancel
{openId}` stops an import.

## The embedded editor

The editor is an `<iframe srcdoc>`. A srcdoc document has the app's origin on every web target
(browser and Electron), which FigCraft's host bridge requires, without a custom protocol, a static
route or a service worker. The app turns the web build's files into `blob:` URLs and rewrites the
glue's `./snippets/…` import to its blob URL (`client/editor-page.ts`).

A srcdoc page has no query string, so `?host=parent&save=managed` cannot be used. The page sets
`data-host="page" data-save="managed"` on FigCraft's canvas instead and the app exchanges the
`figcraft:*` messages as CustomEvents on that canvas (craft-web-host contract v1, same fields).
Build `bytes` with the frame's own `Uint8Array`: FigCraft checks `instanceof` in its realm.

Save is confirmed: the app answers `figcraft:saved` only after `figcraft.files.write` succeeded
(atomic write, `conflict` when the file changed since it was read). Without an answer FigCraft keeps
the changes unsaved and reports it after 30 s. Phones get previews and chat only.

### Editor builds

JAgentDesk builds the editor from `vendor/figcraft` twice (ADR-0088 §3; `packages/figcraft-web`,
CI `.github/workflows/figcraft-web.yml`):

| Build      | Toolchain                                                                     | Canvas renders                       |
| ---------- | ----------------------------------------------------------------------------- | ------------------------------------ |
| `threaded` | pinned nightly, `-Z build-std`, `+atomics`, shared memory, wasm-bindgen-rayon | on rayon's pool of Web Workers       |
| `single`   | FigCraft's own (`rust-toolchain.toml`), its stock flags                       | on the page thread, a band per frame |

`scripts/copy-figcraft-web.mjs` puts both into the app's web export as `figcraft-web/`, so desktop
loads the editor from the app bundle and the daemon's web UI serves it as static files. A bundle
without them (Metro dev, an app older than its host) uses the host's copy through
`figcraft.web.get_asset`, names prefixed with the build (`threaded/…`). The version is FigCraft's
plus the git hash of `vendor/figcraft`, so any vendor patch changes it and the IndexedDB key.

The loader (`client/editor-wasm.ts`) runs `threaded` only when a shared `WebAssembly.Memory`
reaches a Worker. Never gate on `crossOriginIsolated`: it stays false in Electron even when
threads work. Where threads come from:

- **Electron:** `--enable-features=SharedArrayBuffer`, always on (`packages/desktop/src/electron-flags.ts`,
  merged with `JAGENTDESK_ELECTRON_FLAGS`). Electron 41 enforces COOP/COEP but never isolates a
  page. The switch is process-wide: agent-browser `<webview>` guests get `SharedArrayBuffer` and
  its precise timers too. Site isolation stays on, and a per-window scope does not work
  (`additionalArguments` is ignored for this gate).
- **Daemon web UI:** COOP `same-origin` + COEP `credentialless` on `index.html` only, while FigCraft is
  on (`packages/server/src/server/web-ui.ts`; off with `features.webUi.crossOriginIsolation: false`
  or `JAGENTDESK_WEB_UI_CROSS_ORIGIN_ISOLATION=0`). While it is on, cross-origin iframes inside
  artifact and preview HTML don't load, and the web MCP sign-in can't close its popup. Remote images
  still load.
- **No threads, single build:** plain-http LAN or Tailscale addresses (not a secure context), Safari
  (no `credentialless`), proxies that drop the headers.

What the threaded build changes in FigCraft (every patch is marked `JAgentDesk (ADR-0088)`):

- `crates/ui-egui/src/canvas/render_worker/threads.rs` runs the desktop worker's loops on two pool
  threads: preview, settle, band-by-band full render, and the image around the view. A newer request
  stops a full render between two bands.
- The page thread must never wait. `memory.atomic.wait32` traps there and takes the editor down.
  So the caches that renders share with it lock by spinning (`crates/{render,text}/src/nowait.rs`),
  an embedded font decodes without `OnceLock::get_or_init`, and a loop never calls into egui: the
  canvas polls while a request is in flight. Any new lock that both a render and the UI can take must
  go through `nowait`.
- A long-running job queued on the pool can be stolen by a thread waiting inside a parallel render,
  and that job never returns. So the loops start one at a time, each running before the next is
  queued, and only one threaded worker runs at a time.

### Theme

The editor follows the app's theme live. `client/editor-theme.ts` maps `theme.colors` to FigCraft's
`theme::Tokens` names, and the app calls `figcraftSetTheme` in the frame on every change (through
`withUnistyles`, not a page rebuild). FigCraft refuses unknown or malformed tokens and keeps its own
text colour where the app's would fall under 4.5:1. The canvas page colour is document data and
stays.

## Agents

While the plugin is on, it registers `figcraft-cli mcp --headless` in the core registry
`packages/server/src/server/plugins/builtin/plugin-mcp-servers.ts`. MCP Manager lists it as a
built-in server (`builtinPluginId`, command not editable) and gives every agent its tools as
`mcp__figcraft__<tool>`. One process per agent, read and write root = the agent's cwd (Designs when
it has none), stopped after five idle minutes; turning the plugin off stops them all. The tool list
is read once per FigCraft version into `mcp-tools.json`.

The same registry carries `figma` (ADR-0086 §2b, spec 48.4): while a Figma account is connected and
the Figma connection is `Ready`, the daemon is a local MCP server whose tools are Figma's Remote MCP
tools (`figma/mcp-proxy.ts`), each call forwarded through the Codex transport above. Every agent of
every provider that gets JAgentDesk's MCP tools (Claude Code, Codex, OpenCode, ACP, custom API
providers) sees `mcp__figma__<tool>` without signing in to Figma itself. Risky tools (`use_figma`)
go through MCP Manager's permission card (`askBeforeRiskyCalls`, spec 46.5); read-only ones do not.
Removing the last account, losing the connection or turning the plugin off unregisters it; agents
lose the tools on their next turn.

## Figma

Accounts belong to this plugin (the old Figma built-in stays removed, ADR-0055). Records live in
`builtin-plugins/figcraft/figma/accounts.json`; tokens, OAuth client ids and secrets only in the
built-in secret store under `figcraft/figma/<accountId>/`. A personal access token goes in
`X-Figma-Token`; OAuth tokens in `Authorization: Bearer`.

Never call `GET /v1/files/{key}` without `depth`: Figma answers `400 Request too large. If
applicable, filter by query params.` for big files (spec 48.2c). Opening (`figma/page-loader.ts`)
reads `?depth=1` for the name, version and pages, then each page with `/nodes?ids=<pageId>`. A page
that is still too large is read shallow (`depth=1`) and its top-level frames are fetched in groups
that halve until Figma accepts them. The pieces become the full REST file JSON `figcraft-cli
convert` reads. A page that cannot load opens empty and comes back in `pageErrors`; the other pages
open. The fake Figma (`server/test-support/fake-figma.ts`) refuses unbounded file requests and any
response over 40 nodes the same way, so a test that reads a file whole fails. `nodesDelayMs` and
`browseDelayMs` slow it down to see the dialog's loading states.

An import is built in `figma/files/.staging/` and renamed into place only when it is complete. The
copy it replaces waits there until the preview renders finish; if the user cancels during them,
it comes back. Cancel (`AbortSignal` through `FigmaRestClient`) therefore never leaves a half-made
file or loses an earlier working copy. The session warms the render cache at the grid's tile
scale (0.5) during the import, so the previews are there when the dialog closes. The dialog
(`client/figma-browser.tsx`) never shows Figma's own error text: it maps `errorCode` to a sentence
(`client/view-model.ts`, `importErrorKey`).

A page tile opens the editor on that page. The host bridge has no "go to page" message, but a
document opens on its `current_page`, so `figcraft.files.read {page}` sends a copy made with
`figcraft-cli run` and a `page.select` step; the file on disk is not touched.

Opening a Figma file writes `figma/files/<account>/<fileKey>/`: `source.json` (REST file JSON,
image fills in `images/<ref>.png` where `figcraft-cli` looks for them), `<name>.figcraft` (the
working copy), `baseline.json` and `meta.json`. FigCraft renumbers nodes on import, so `meta.json`
keeps the FigCraft id → Figma id map from a parallel walk of both trees (pairs by order and name).

Save to Figma (`server/figma/save-plan.ts`) diffs `baseline.json` against the working copy:
updates in tree order, then created layers (parents first), then deletions. Each batch is one
Plugin API script for `use_figma` on `https://mcp.figma.com/mcp`. Properties FigCraft has and the
mapping does not (gradients, grid layout, reparenting, vector creation) go to "Not saved to Figma".
Done batches are recorded in `meta.json`, so Retry continues with the next one; a timeout or a
declined approval is reported as an unknown outcome to check in Figma before retrying.

### The Codex transport

Figma's Remote MCP accepts only clients in its catalog, so the plugin uses Codex as an MCP client,
never as a provider (ADR-0086 §2b). On "Allow saving to Figma" it downloads the Codex release pinned
in `plugins/figcraft/server/codex/installer.ts` (openai/codex, Apache-2.0; hashes checked as for
FigCraft) into `builtin-plugins/figcraft/codex/<version>/` and always runs that binary: never a
`codex` on PATH, never `~/.codex`. `codex app-server` gets the plugin's own CODEX*HOME
(`codex/home`, which also keeps Figma's OAuth tokens), no `OPENAI*\_`/`CODEX\_\_` variables
(`nativeMcpEnv`), and only native MCP methods on one ephemeral thread (`mcpServerStatus/list`,
`mcpServer/oauth/login`, `mcpServer/tool/call`), never `turn/start`, so no OpenAI account and no
model are involved. Claude Code cannot be the transport: it has no MCP tool call outside a model
turn.

Status texts: `Not set up` · `Preparing Figma connection…` (the download) · `Needs sign-in on
{{host}}` · `Ready` · `Unavailable: {{reason}}` (a failed download or hash, an unsupported
platform). `codex/figma-allowed.json` marks that the user allowed saving, so a daemon restart or
turning the plugin back on starts the transport again without a download or a sign-in prompt.
An account with Live sync on saves without the transport.

## Live sync (unofficial, opt-in)

"Live sync like the Figma app (unofficial)" is a per-account switch, off by default. It uses
Figma's private multiplayer protocol, so Figma can break it at any time and its Acceptable Use
Policy may get the account suspended; the daemon refuses to turn it on without `acceptRisk`,
which the app sends only after the risk dialog. Code: `plugins/figcraft/server/figma/live/`
(protocol notes ported from allan-simon/figma-kiwi-protocol, MIT; the Kiwi codec from craft-libs
`crates/kiwi`, MIT OR Apache-2.0).

- A personal access token or OAuth token cannot drive the sync channel; it needs a figma.com web
  session. Turning the switch on stores `not_signed_in` and the desktop app opens the sign-in
  window right after the risk dialog. `sign_in_again` means Figma refused a stored session.
  Records written before `not_signed_in` existed hold `sign_in_again` with no error; the account
  summary reads those as `not_signed_in`.
- Sign-in: the desktop "Sign in to Figma" window (`packages/desktop/src/features/figma-live-sign-in.ts`)
  runs figma.com on a throwaway partition. The user signs in and opens any file; the page's
  `wss://www.figma.com/api/multiplayer/<key>?…` request gives the sync address and the partition's
  figma.com cookies the session. Both go inbound to `figcraft.figma.live.sign_in` and live only in
  the secret store (`figcraft/figma/<id>/live`). No response, push, file or log carries them.
  Phones and plain web say to sign in on the desktop app.
- Keep the captured query string byte for byte: Figma rejects a re-serialized one. Only the file
  key and `tracking_session_id` are swapped (`multiplayerTemplate`, `urlForFile`).
- Frames: the first is `fig-wire` + version + the compressed binary schema; every later one is a
  zstd Kiwi `Message`. Read the schema from that frame on every connection; never ship one.
  zstd comes from `node:zlib` (Node 22.15+).
- Open: the initial NODE_CHANGES become a `.fig` canvas (`fig-kiwi`, version 101, deflated schema
  and message) that `figcraft-cli convert` imports. Name and version still come from one REST
  `?depth=1` call, so the version dialog works as on the official path.
- Save to Figma: the same diff as the official path, as NodeChanges (`live/plan.ts`), sent in
  batches on one connection; each resolves when the server echoes its `ackID`. Created layers get
  the sending connection's `sessionID` at send time, so a Retry on a new connection still creates
  them in its own namespace. Fields missing from the server's `NodeChange` go to "Not saved to
  Figma". A save Live sync began always finishes over Live sync, so the official path never
  replays its batches.
- Failure: a refused cookie (401/403) → `sign_in_again` and the cookie is deleted; anything else
  → `unavailable` for 10 minutes, during which open and save use the official path without
  trying Live sync (the notice says why). Turning the switch off and on, or signing in again,
  clears the wait.
- Phase 2 of ADR-0086 (other people's changes appearing live in an open FigCraft) is not built:
  connections close after each open or save.

## Test seams

Environment variables read when the service starts: `JAGENTDESK_FIGCRAFT_RELEASE_URL` (release
downloads), `JAGENTDESK_FIGCRAFT_FIGMA_API_URL` and `_FIGMA_AUTH_URL` (Figma REST and OAuth),
`JAGENTDESK_FIGCRAFT_FIGMA_MCP_URL` (the endpoint given to the Codex client),
`JAGENTDESK_FIGCRAFT_CODEX_RELEASE_URL` (Codex downloads; the pinned hashes still apply),
`JAGENTDESK_FIGCRAFT_FIGMA_MULTIPLAYER_ORIGIN` (a local multiplayer origin Live sync may accept
besides figma.com). Tests use the real pinned release (downloaded once into the OS temp dir),
`server/test-support/fake-figma.ts`, `fake-figma-mcp.ts`, `fake-codex.ts`, `fake-codex-release.ts`
and `fake-multiplayer.ts`; never the real Figma API, figma.com or a real cookie. Two tests run the
real pinned Codex (its archive downloaded once from GitHub and served locally) against the local
fake Figma MCP: `codex/transport.e2e.test.ts` and `figma-mcp-agents.e2e.test.ts` (A48.3e).
