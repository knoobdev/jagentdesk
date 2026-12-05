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
and `figma.teams.add` (the user pastes a team link; teams are browsed with the web session).

File bytes travel base64, except the editor's open on a direct connection: `files.read {stream}`
answers a one-time token for the daemon's `/api/files/download` route (core `BuiltinDownloads`)
and the app streams the file from disk. Relay and SSH hosts have no HTTP path and keep base64.
The web build is served in 2 MB slices (`offset`, `length`); the 25 MB wasm would not fit one
message. Pushes: `figcraft.status.changed`, `figcraft.file.changed`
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

The page also gives itself `?control` (`history.replaceState` before the wasm starts), which turns
on FigCraft's `window.figcraft` command API. Until `document.inspect` answers with the sent
document, FigCraft shows its home screen (Recents, Getting started); the app covers the frame with
"Opening {{file}}… {{percent}}" for that whole time (spec 48.2c). A clicked page tile is opened
with `page.select` through the same API, so the file is not rewritten per open. Without the API
the daemon still prepares a page-selected copy, sent base64.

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

## Figma

ADR-0089: a Figma account is a "Sign in to Figma" and nothing else. Personal access tokens, OAuth
apps, the public REST API, Codex and Figma's Remote MCP (`use_figma`, the `figma` MCP server) are
gone. Figma's private sync protocol is the only way to open and save, so Figma can break it at
any time and its Acceptable Use Policy may get the account suspended: the first sign-in on a host
needs `acceptRisk` (the app's risk dialog, once); later sign-ins don't ask again. Code:
`plugins/figcraft/server/figma/` (protocol notes ported from allan-simon/figma-kiwi-protocol,
MIT; the Kiwi codec from craft-libs `crates/kiwi`, MIT OR Apache-2.0).

### Sign-in and accounts

- The desktop "Sign in to Figma" window (`packages/desktop/src/features/figma-live-sign-in.ts`)
  runs figma.com on a throwaway partition. The user signs in and opens any file; the page's
  `wss://www.figma.com/api/multiplayer/<key>?…` request gives the sync address and the partition's
  figma.com cookies the session. Both go inbound to `figcraft.figma.live.sign_in` and live only in
  the secret store (`figcraft/figma/<id>/live`). No response, push, file or log carries them.
  Phones and plain web say to sign in on the desktop app.
- `accounts.json` (version 2) holds rows without secrets and `riskAccepted_ms`. Who signed in comes
  from the web app's `/api/session/state`, else the sync address's `user-id`; the same Figma user
  signing in again lands in its existing row. Figma refusing the session (sync upgrade 401/403, a
  web call answering 401 or a redirect) deletes it and the row says "Sign in to Figma again".
- Rows saved by v0.12.11–12 with a token or an OAuth app are migrated when the plugin starts: their
  token and OAuth secrets are deleted and the row needs a new sign-in (a row that already had a
  Live sync sign-in keeps it). The Codex those versions downloaded to `codex/` is left on disk,
  unused, until the user agrees to delete it.
- Older apps' `accounts.connect`, `write_access.*` and `live.set_enabled` get `unsupported` with a
  sentence that says to sign in on the desktop app. New apps gate the account UI on
  `features.figmaSignIn`.

### The web session

`figma/web-api.ts` calls the endpoints Figma's web app uses, with the cookies, `Origin` and
`X-Csrf-Bypass: yes`: session state, a team's folders (projects), a folder's `paginated_files`,
`file_metadata` (the file's name and change marker for the "This file changed in Figma" check; no
marker, no check) and `/api/file/<key>/comments` (the only one the reference documents). They are
not a public API: answers are read defensively and an unexpected one becomes a sentence. Pasting a
file link always works without them. Posting a comment has no known endpoint, so the app hides the
field (`comments.add` answers `unsupported`).

### Opening a file

Keep the captured query string byte for byte: Figma rejects a re-serialized one. Only the file
key, `tracking_session_id` and `scenegraph-queries-initial-nodes` are swapped (`live/sync-url.ts`).

Figma loads pages lazily: a connection sends the DOCUMENT, the CANVAS list and the page its
`scenegraph-queries-initial-nodes` names. `live/scene-download.ts` connects once to find the pages,
then once per page, four at a time, and writes every zstd frame to disk as it arrives. The frames
are merged into one Kiwi `Message` (unique nodes by guid, each message's `blobs` appended and the
`…Blob` indexes rewritten, so vector geometry survives) written straight into the message chunk of
a `.fig` canvas (`fig-kiwi`, version 101) that `figcraft-cli convert` imports. Nothing holds the
file in one JS string or object graph: the user's file is 1.75 M nodes (2.3 GB as REST JSON) and
V8 strings stop at about 512 MB. FigCraft 0.19 reads one message chunk of at most 512 MiB
decompressed; a larger file fails with a sentence naming the size.

An import is built in `figma/files/.staging/` and renamed into place only when it is complete. The
copy it replaces waits there until the preview renders finish; if the user cancels during them,
it comes back. A working copy folder holds `<name>.figcraft`, `baseline.figcraft` (the import,
never edited), `figma-tree.jsonl` (`[id, name, childCount]` per node, post-order) and `meta.json`.
Previews of every page come from one `figcraft-cli run` (`page.select` + `file.export` per page,
empty pages skipped) and are cached as each lands, so the grid never starts one process per tile.
Progress pushes carry `phase` (`loading` per page, `converting`, `rendering` per page) and
`elapsed_ms`. The dialog (`client/figma-browser.tsx`) never shows Figma's own error text: it maps
`errorCode` to a sentence (`client/view-model.ts`).

### Save to Figma

Diffs the baseline against the working copy and sends NodeChanges in batches on one connection;
each resolves when the server echoes its `ackID` (`live/plan.ts`). Created layers get the sending
connection's `sessionID` at send time, so a Retry on a new connection still creates them in its own
namespace. Fields missing from the server's `NodeChange` go to "Not saved to Figma"; done batches
are recorded in `meta.json`, so Retry continues with the next one.

The baseline is made on the first Save to Figma, not during the import (it was 106 MB and minutes
for the user's file): `baseline.figcraft` as FigCraft JSON, reduced by `compactDocument` to the
properties the diff turns into changes plus a short hash of every other property, so a change
there still shows in "Not saved to Figma". The FigCraft id → Figma id map comes from a parallel
walk of `figma-tree.jsonl` and that JSON (pairs by order and name). Both sides of a diff are
compacted the same way.

Phase 2 of ADR-0086 (other people's changes appearing live in an open FigCraft) is not built:
connections close after each open or save.

## Test seams

Environment variables read when the service starts: `JAGENTDESK_FIGCRAFT_NATIVE` (another build
of the engine module), `JAGENTDESK_FIGCRAFT_FIGMA_WEB_URL` (figma.com's web endpoints) and
`JAGENTDESK_FIGCRAFT_FIGMA_MULTIPLAYER_ORIGIN` (a local sync origin a sign-in may name besides
figma.com). Tests use the real engine module built for the host (`requireEngine()` in
`server/test-support/release.ts` says how to build it), `server/test-support/fake-multiplayer.ts`
(small file), `fake-multiplayer-large.ts` (≥ 1 M nodes over 20 pages with vectors, cross-page
instances and prototype links) and `fake-figma-web.ts`; never figma.com or a real cookie.
