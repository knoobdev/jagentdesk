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
the daemon still prepares a page-selected copy, sent base64. A Figma copy opens one page's
document instead (below).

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
`X-Csrf-Bypass: yes`. Observed on a real account (2026-12-06, keys only):

| Need                           | Endpoint                                                  | Note                                                                          |
| ------------------------------ | --------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Who signed in                  | `/api/session/state`                                      | Lists only some of the user's teams                                           |
| Every team (the team switcher) | `/api/user/state` → `meta.teams`                          | Also in `/api/user/plans`                                                     |
| A team's folders               | `/api/teams/<id>/folders` → `meta.folder_rows`            | All folders at once; `parent_folder_id` nests them                            |
| A folder's files               | `/api/folders/<id>/paginated_files`                       | `meta.folder.team_id` finds the sub-folders                                   |
| Breadcrumb, folder             | `/api/folders/<id>/ancestor_folders`, `/api/folders/<id>` | Not called yet                                                                |
| File name, change marker       | `/api/file_metadata/<key>`                                | No marker, no "changed in Figma" check                                        |
| Comments                       | `/api/file/<key>/comments`                                | Writes are inferred, see [Who is viewing, comments](#who-is-viewing-comments) |

Recents is not an HTTP call: figma.com's file browser reads it, like most of its lists, over
the LiveGraph socket (`wss://www.figma.com/api/livegraph`). `figma/livegraph-recents.ts` does what
the Recents page does:

1. GET `/files/recents-and-sharing/recently-viewed` (it redirects under the user's team) and read
   the page's `<script type="application/json" data-initial>`: `INITIAL_OPTIONS.page_load_token`
   (a signed `pv`/`pr`/`pt`/`ph` query), `user_data.id`, `release_manifest_git_commit` and
   `livegraph_preload_views`, `{viewName: {hash, args}}`.
2. Open the socket with the token's parameters, `userId`, `clientType=web`, `commitHash`,
   `preload` (only `FileBrowserRecentResourcesByPlanView`), `requestedProtocolVersion=2`,
   `clientUrl`, `connectionType=initial`, `reconnect=0`, and send `auth`.
3. Rows arrive in `denormalizedPendingMutations`: `mutations` keyed by `[viewName, args]`, then by
   entity: `UserRecentResource` (`actionAt`, `isActive`) → `UserRecentResourceFile`
   (`resourceIdOrKey`) → `File` (`_name`, `trashedAt`; `name`, `touchedAt`,
   `signedThumbnailUrl` under `computations`).

You can't subscribe to the view with a `subscribe` frame alone: its `viewHash` changes with
Figma's deploys and the page gets it only through `livegraph_preload_views`. That is also why
capturing frames after the page loaded never shows the Recents subscription. The URL's
parameter order and the `preload` shape were seen on a real account (2026-12-06, keys only). The
`auth` frame is copied from the web app's. The whole exchange is tested against a fake, not yet
against figma.com. None of this is a public API: answers are read defensively and an unexpected one
becomes a sentence. Pasting a file link always works without it.

### Opening a file

Keep the captured query string byte for byte: Figma rejects a re-serialized one. Only the file
key, `tracking_session_id` and `scenegraph-queries-initial-nodes` are swapped (`live/sync-url.ts`).

Drop the parameters that belong to the one page load the sign-in window made (`PER_LOAD_PARAMS`
in `live/sync-url.ts`). figma.com's loader opens a file from a checkpoint when the page offers
one: it downloads a snapshot over HTTP, then connects with `reconnect-key`,
`reconnect-sequence-number`, `initialFileVersion` and `previousLoadMode=full`, and without
`scenegraph-queries-initial-nodes`. Replay that address and the server sends only the changes
since the snapshot: no DOCUMENT, no pages. This is how the first real-account import failed with
"Figma sent no pages". The loader's code is in the `mpGlobal.url` function of the early script
inlined in every figma.com page, the login page included, so you can read the current parameter
list without signing in.

Figma loads pages lazily: a connection sends the DOCUMENT, the CANVAS list and the page its
`scenegraph-queries-initial-nodes` names, with what that page uses (components from other pages).
`live/scene-download.ts` connects once to find the pages, then once per page, four at a time, and
writes every zstd frame to that page's file as it arrives. When the first connection (page `0:1`)
lists no pages, it asks once more without naming a page. If that lists none either, the error
names the message types, `access` and SIGNAL names each connection received.

JAgentDesk keeps the file the same way: a page at a time (`figma/paged-copy.ts`). Each page's
frames, plus the hidden `internalOnly` canvas of local styles and variables, are merged on their
own into one Kiwi `Message` (unique nodes by guid, each message's `blobs` appended and the
`…Blob` indexes rewritten, so vector geometry survives) written straight into a `.fig` canvas
(`fig-kiwi`, version 101, zstd: the engine opens `.fig` with the raised layer budget). No step
merges, converts or holds the whole file, so memory follows the biggest page: the user's file is
1.75 M nodes with pages of ~380 k, and FigCraft 0.19 refuses a message over 512 MiB or 2 M layers.
Nothing holds a page in one JS string or object graph either (V8 strings stop at about 512 MB).

A working copy folder holds `meta.json` (the page list, `layout: "pages"`) and per page
`pages/<n>/`: `<name>.fig` (as Figma sent it, never edited), `figma-tree.jsonl` (`[id, name,
childCount]` per node, post-order), and `<name>.figcraft` once the page is made. Its listed path
`<dir>/<name>.figcraft` names the file and does not exist on disk. An import is built in
`figma/files/.staging/` and renamed into place only when complete; the copy it replaces comes back
if the import fails or is cancelled. Copies opened before paging (one `<name>.figcraft` with
`baseline.figcraft`) keep working as one unit.

A page too heavy to open whole (spec 48.2a "Trang quá nặng") is kept in parts by top-level frame:
over `DEFAULT_PART_NODES` layers (`figma/paged-copy.ts`, measured so the engine's open stays under
F1 and the editor under F3; `JAGENTDESK_FIGCRAFT_PART_NODES` overrides it), the merge writes
`pages/<n>/parts/<k>/` instead of the page's `.fig`, ⌈layers / threshold⌉ parts of even size. Each
part holds its frames, the components its instances name (with the frames holding those, nothing
else of them; `kiwi-walk.ts` reads `symbolID`, `overriddenSymbolID` and instance-swap values),
and everything off the page, so instances resolve. A part is a page entry of its own in
`meta.pages[].parts` (`part: {n, m, frames, frameIds}`): it previews, opens (`files.read {page,
part}`), saves and goes to Figma with its own tree file and id map (`pageIdMaps["<n>.<k>"]`). The
grid shows one tile per part, `Part n of m · frames`. Prototype links between frames of two parts
point at a layer the other part's document does not hold.

The import answers as soon as every page is merged; the previews follow page by page, smallest
first, each cached as it lands, so the grid fills while the biggest pages are still drawing. Page
work (previews, making a page) runs one page at a time in the daemon, a page the user is opening
ahead of previews; with the engine's limits below, that is spec 48.2a's budget. Drawing a page's preview opens its `.fig` once and also writes the page's
`.figcraft` from that open, with the preview as thumbnail, so after the previews every page opens
without waiting. The addon's `writeCopy` writes it: FigCraft's own `.figcraft` encoder takes 30×
longer on a Figma page (see [FigCraft engine module](figcraft-native.md)).

The editor opens one page's document. `files.read {page}` streams that page's `.figcraft` and
answers `page` and `pages`; picking another page in FigCraft's page list saves the page left when
it changed, closes its tab and opens the picked page's document. The app reads
`document.inspect`'s `currentPage` once after each click or key press in the frame, never on a
timer, so an idle editor costs no CPU (spec 48.2a). `files.write {page}` saves a page; Save (⌘S) never writes the whole
file. `export {page}` exports one page. Progress pushes carry `phase` (`loading` per page,
`converting` per page merged, `rendering` per preview) and `elapsed_ms`. The dialog
(`client/figma-browser.tsx`) never shows Figma's own error text: it maps `errorCode` to a sentence
(`client/view-model.ts`).

### Save to Figma

Diffs each page saved in the editor (`editedAt_ms` in `meta.json`) against that page's baseline
and sends NodeChanges in batches on one connection, a page after the other, each page with its own
FigCraft id → Figma id map (`pageIdMaps`: FigCraft ids are per document). Each batch resolves when
the server echoes its `ackID` (`live/plan.ts`). Created layers get the sending connection's
`sessionID` at send time, so a Retry on a new connection still creates them in its own namespace.
Fields missing from the server's `NodeChange` go to "Not saved to Figma"; done batches and the page
in progress are recorded in `meta.json`, so Retry continues with the next batch.

A page's baseline is made on its first Save to Figma, not during the import: the page's `.fig` as
FigCraft JSON, reduced by `compactDocument` to the properties the diff turns into changes plus a
short hash of every other property, so a change there still shows in "Not saved to Figma". The id
map comes from a parallel walk of the page's `figma-tree.jsonl` and that JSON (pairs by order and
name). Both sides of a diff are compacted the same way. What a save sent becomes the page's new
baseline.

Phase 2 of ADR-0086 (other people's changes appearing live in an open FigCraft) is not built: open
and save connections close when done. Only presence listens for longer (below).

### Who is viewing, comments

Spec 48.2e. While a Figma copy is open in the editor, the app holds a presence watch
(`figma.presence.watch`, renewed every 30 s; the daemon drops it 90 s after the last renewal and on
`unwatch`). The daemon keeps one listening sync connection per file for every watcher
(`figma/presence-hub.ts`), asks for `0:1` like the page listing, sends nothing, and reconnects at
most 8 times in a row. It decodes only `USER_CHANGES` / `CLIENT_BROADCAST` / `JOIN_START`: a frame
over 256 KiB is skipped unread, a smaller one by its first field (`Message.type`), so the
scenegraph streaming past costs a zstd inflate of small frames and nothing else. Pushes
(`figma.presence`) are coalesced to 20 a second and sent only when something changed.

figma-kiwi-protocol names the message types but not the fields of a presence entry. `live/presence.ts`
reads each by a few spellings (`mouse`/`cursor`, `viewport.canvasSpaceBounds`/`left…bottom`,
`canvasGuid`/`currentPage`, `selection`); check them against a real capture before trusting a
missing cursor or page. Our own session (`JOIN_START`) is never listed.

FigCraft keeps no Figma ids, so a selected layer or a comment pinned to a layer travels as its path
from the page, `[name, nth]` per step (the nth child of that name), made from the page's
`figma-tree.jsonl` (`figma/node-paths.ts`, streamed, answers cached per tree file). Page
coordinates are used as they are: the import keeps Figma's canvas coordinates.

The editor draws people with FigCraft's own live-session code through `collab.bridge`, a
JAgentDesk vendor command (`vendor/figcraft/crates/engine/src/sharing/live/bridge.rs`): cursors,
selection outlines, the follow frame and `collab.follow`, which stops when you pan or zoom. A
bridged session has no link or client, so nothing reaches FigCraft's network code. People on
other pages are in the avatar row only; following one first opens their page's document. The app
calls the bridge only when what it shows changed, and asks it about a stop or a clicked pin only
after a click, key or wheel in the frame, never on a timer.

Comments: the list keeps threads (`parent_id`), the page and the pin (`client_meta`: a point, or
`node_id` + `node_offset`). Writing uses the web sign-in: `POST /api/file/<key>/comments` (`message`,
`message_meta`, `parent_id` for a reply, `client_meta` for a pin) and `PUT …/comments/<id>`
(`resolved_at`). These were inferred from the listing and Figma's REST comment fields, not
observed: a real account was off limits. Anything but a comment in the answer is an error; nothing
is retried, so a refused write never doubles. A new comment is pinned to the selected layer (its
path, turned back into a Figma id from the tree) or to the middle of the view.

## Test seams

Environment variables read when the service starts: `JAGENTDESK_FIGCRAFT_NATIVE` (another build
of the engine module), `JAGENTDESK_FIGCRAFT_FIGMA_WEB_URL` (figma.com's web endpoints) and
`JAGENTDESK_FIGCRAFT_FIGMA_MULTIPLAYER_ORIGIN` (a local sync origin a sign-in may name besides
figma.com). Tests use the real engine module built for the host (`requireEngine()` in
`server/test-support/release.ts` says how to build it), `server/test-support/fake-multiplayer.ts`
(small file), `fake-multiplayer-large.ts` (≥ 1 M nodes over 20 pages with vectors, cross-page
instances and prototype links), `fake-presence.ts` (other people on both fakes, two pages, scripted
moves) and `fake-figma-web.ts` (comment writes recorded); never figma.com or a real cookie.
