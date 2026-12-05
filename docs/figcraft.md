# FigCraft

The `figcraft` built-in ("FigCraft", off by default) runs the FigCraft design app
(github.com/storytold/figcraft, MIT OR Apache-2.0) inside JAgentDesk: a Tools screen, an embedded
editor, an agent chat, an MCP server for agents, and an optional Figma account. Spec 48 and
ADR-0086/0088/0089 in the spec repo. Code: `plugins/figcraft/`.

## Engine

FigCraft is built from `vendor/figcraft` and ships with JAgentDesk; nothing is downloaded. The
daemon runs the engine in-process through `@jagentdesk/figcraft-native`, loaded on first use while
the plugin is on (`server/engine.ts`; build, CI and the no-network rule in
[FigCraft engine module](figcraft-native.md)). `figcraft.get_status` reports `ready`, or
`unsupported` / `failed` when the build has no module for the host; `figcraft.install.retry` only
reports again. The editor's web build is the bundled `@jagentdesk/figcraft-web` `dist`
(`manifest.json` lists `threaded/` and `single/`); `figcraft.web.get_asset` serves only files the
manifest lists.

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
the changes unsaved and reports it after 30 s. Downloaded bytes stay in IndexedDB per version and
hash. Phones get previews and chat only.

## Agents

While the plugin is on, it registers FigCraft's MCP server (the engine's `figcraft-mcp` crate, the
tools `figcraft-cli mcp --headless` serves) in the core registry
`packages/server/src/server/plugins/builtin/plugin-mcp-servers.ts`. MCP Manager lists it as a
built-in server (`builtinPluginId`, command not editable) and gives every agent its tools as
`mcp__figcraft__<tool>`; `mcp_call` does not reach built-in servers. One in-process session per
agent, read and write root = the agent's cwd (Designs when it has none), closed after five idle
minutes; turning the plugin off closes them all. The tool list is cached per engine version in
`mcp-tools.json`.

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

Environment variables read when the service starts: `JAGENTDESK_FIGCRAFT_NATIVE` (another build
of the engine module), `JAGENTDESK_FIGCRAFT_FIGMA_API_URL` and `_FIGMA_AUTH_URL` (Figma REST and OAuth),
`JAGENTDESK_FIGCRAFT_FIGMA_MCP_URL` (the endpoint given to the Codex client),
`JAGENTDESK_FIGCRAFT_CODEX_RELEASE_URL` (Codex downloads; the pinned hashes still apply),
`JAGENTDESK_FIGCRAFT_FIGMA_MULTIPLAYER_ORIGIN` (a local multiplayer origin Live sync may accept
besides figma.com). Tests use the real engine module built for the host (`requireEngine()` in
`server/test-support/release.ts` says how to build it),
`server/test-support/fake-figma.ts`, `fake-figma-mcp.ts`, `fake-codex.ts`, `fake-codex-release.ts`
and `fake-multiplayer.ts`; never the real Figma API, figma.com or a real cookie. Two tests run the
real pinned Codex (its archive downloaded once from GitHub and served locally) against the local
fake Figma MCP: `codex/transport.e2e.test.ts` and `figma-mcp-agents.e2e.test.ts` (A48.3e).
