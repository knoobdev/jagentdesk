# FigCraft engine module

`@jagentdesk/figcraft-native` (`packages/figcraft-native`) is FigCraft's Rust engine, built from
`vendor/figcraft` as a Node-API module that the daemon loads in-process (ADR-0088 §2). The FigCraft
built-in uses it for everything `figcraft-cli` used to do: open, render, convert, export, apply
agent commands and serve FigCraft's MCP tools. [FigCraft](figcraft.md) covers the feature; this doc
covers the module.

## Rules

- **Nothing is downloaded at run time.** The module ships prebuilt in the desktop app. A host
  without a module for its OS/arch reports `unsupported` or `failed` in `figcraft.get_status`, and
  the feature says so. It never falls back to fetching a binary.
- **No network from the engine.** The engine has two outbound paths: `font.download`
  (craft-font-store over HTTPS) and live sessions (collab-net). `src/offline.rs` forbids the first
  for the whole process and moves the font store to a private folder (`<plugin data>/font-store`),
  so the user's FigCraft "download fonts" setting is never read. `src/mcp.rs` builds the headless
  MCP backend without a network link, so `collab.*` can't connect. Fonts come from the embedded
  craft-fonts faces and the system's fonts.
- **Load it on first use.** Turning the plugin on reads the cached MCP tool list
  (`mcp-tools.json`, per engine version) and checks that the prebuild exists (`locate.js`). The
  module is first `require`d when a design is opened, rendered or converted.

## Shape

- **One OS thread per open document** (`src/actor.rs`). The engine's `Session` is not `Send`, and
  a large Figma file takes seconds to render and minutes to encode. Calls are queued to the
  document's thread and answer through a promise that thread settles. napi's `AsyncTask` would
  hold one of libuv's four pool threads for the whole render, and the daemon's `fs`, `dns` and
  `crypto` share those threads.
- **Save encodes from a snapshot** (`FileSnapshot`) on a thread of its own, so renders and agent
  edits keep running while a large `.figcraft` encodes. Edits made during the encode stay unsaved.
- **`writeCopy` encodes a copy 30× faster than `saveFigcraft`** (a 50 k-layer Figma page: 0.3 s
  against 8.5 s). FigCraft's encoder (`figcraft_format::save_bytes_with_history`) serializes
  `document.json` straight into the zip's deflater, one small write per JSON token, and flate2
  zero-fills its output buffer on every write; it also renders a thumbnail of the first page.
  `writeCopy` serializes into memory first, deflates once and stores the thumbnail it is given.
  A document with versions, branches or a published library falls back to FigCraft's encoder.
  The same cost is in every `.figcraft` save FigCraft makes, the editor's included; the upstream
  fix is a buffered writer in craft-libs `add_document_json`.
- **One document stays open, briefly.** `plugins/figcraft/server/engine.ts` keeps one document
  open, keyed by path and mtime, and closes it after 30 idle seconds. A render after an import or a
  convert reuses the parsed document and never re-encodes. A file that changed on disk opens
  again.
- **Large data never crosses into JS as one value.** Files are opened by path. JSON goes to a
  file (`exportJson`). PNGs arrive one page at a time through the `renderPages` callback.
- **`.fig` opens with FigCraft's raised layer budget** (`higherFigLimits`, up to 2,000,000 layers).
  The default budget follows the compressed size and refuses large Figma files.

## CPU and memory budget

Spec 48 §48.2a sets what the engine may take while FigCraft is used. `src/budget.rs` enforces the
engine's side:

- **Threads.** FigCraft's render band pool and rayon's global pool get half the cores, at least 2.
  The band pool is sized through the `configure_band_pool` patch in `crates/render`.
- **Priority.** Engine threads run at utility QoS on macOS and nice 10 on Linux; Windows is
  unchanged. Background QoS would keep a large import on the efficiency cores. Threads a document
  thread starts inherit its priority.
- **Renders.** At most two pages render at once in the process (`RenderSlot`), whichever
  documents ask.
- **Memory back.** The module's allocator is mimalloc: a `.fig` import is millions of small
  allocations, and with the system allocator they took a third of its CPU time. A closing document's
  thread runs `mi_collect` on itself and on every pool thread, because mimalloc keeps freed pages
  in the heap of the thread that allocated them. `engine.ts` keeps one document open, closes it
  after 30 idle seconds and calls `releaseMemory()` 2 s after a close.

On macOS, check memory with `footprint -p <pid>` (`phys_footprint`, and `phys_footprint_peak`
for the peak), not `ps` RSS. mimalloc gives pages back with `MADV_FREE_REUSABLE`: they leave the
footprint at once, but `ps` keeps counting them as resident until the system is short of memory.
On an idle machine the XL import below reads 2.5 GB of RSS before and 90 s after it, while the
footprint goes back to the daemon's idle. `footprint` shows those pages under "IOAccelerator",
because macOS names mimalloc's default VM tag (100) that way; they are not GPU memory. RSS
figures therefore depend on memory pressure: the allocator table below was measured under load
16–37, which is why its idle RSS ends below the daemon's own idle.

Measured inside a daemon (dist build, isolated home) importing the 1.75 M-node XL fake
(`test-support/fake-multiplayer-large.ts`) with pages split at 130 k layers (spec 48.2a, see
[FigCraft](figcraft.md#opening-a-file)), same machine, back to back:

| Allocator | Import answered | First / all previews (26) | Peak daemon RSS | RSS 30 s / 60 s after |
| --------- | --------------- | ------------------------- | --------------- | --------------------- |
| mimalloc  | 7.6 s           | 9.8 s / 100 s             | 1.94 GB         | 628 MB / 87 MB        |
| system    | 10.5 s          | 15.8 s / 174 s            | 1.99 GB         | 84 MB / 100 MB        |

The same import measured by footprint and by whole-daemon CPU over 1 s windows (2026-12-07, load
4–5, two runs each, back to back), before and after the 568-byte `Node` and the one-walk merge:

| Build                           | Import answered | First / all previews | Peak footprint | CPU peak (8 cores) |
| ------------------------------- | --------------- | -------------------- | -------------- | ------------------ |
| 568-byte `Node`, one-walk merge | 2.6–2.9 s       | 3.9–4.4 s / 54 s     | 1.51 GB        | 3.0–3.4 cores      |
| before                          | 3.1–3.6 s       | 4.6–5.2 s / 55 s     | 1.58 GB        | 4.7–4.8 cores      |

F1 counts the whole daemon, and the CPU peak comes from the page merges (`scene-merge.ts`, JS on
worker threads), not from the engine. Most of a merge is walking Kiwi bytes, so the merge walks
each page's frames once and copies byte ranges afterwards. A split page used to be walked once
per part, twice over. Two workers (half of F1's half) then keep the daemon near 3 cores; four still
reached 4–5 because libuv's file and zstd threads, the daemon's own thread and V8's GC come on
top. Each worker calls the module's `lowerThisThread()` first, so it runs at the engine's utility
QoS (`ps -M` shows the merge threads at priority 20, the daemon's own thread at 31).

One page's open and preview alone, by size (sync layers → FigCraft layers; peak footprint of the
process, 568-byte `Node`):

| Page or part | FigCraft layers | Peak footprint |
| ------------ | --------------- | -------------- |
| 100 k        | 149 k           | 1.07 GB        |
| 127 k        | 189 k           | 1.35 GB        |
| 190 k        | 283 k           | 2.00 GB        |
| 380 k        | 567 k           | 3.98 GB        |

The peak is the import's transient data, not the document. The Kiwi message is decoded into a
tree and mapped to REST file JSON (each JSON object costs a B-tree leaf), and those dominate the
peak at about 10.5 MB per 1 k sync layers. The document they build is about 1 KB a layer. The
`.fig` import frees each layer's JSON once its node is built (`import_with_networks_owned`). So
F1, not the editor's F3, sets the part threshold: parts stay at 130 k sync layers until the
import's transient data shrinks (craft-fig).

## Build and layout

```bash
CRAFT_FONTS_DIR=/path/to/craft-fonts npm run build --workspace=@jagentdesk/figcraft-native
```

This writes `prebuilds/<platform>-<arch>/figcraft-native.node`, the layout better-sqlite3 uses, and
the one `locate.js` loads. `JAGENTDESK_FIGCRAFT_NATIVE` points at another build. Rust 1.95.0
(`rust-toolchain.toml`). Without `CRAFT_FONTS_DIR` the module embeds no fonts and renders text in
system faces, so its output no longer matches FigCraft's own builds. CI and releases set
`CRAFT_FONTS_REQUIRED=1`.

When you compare two builds for speed, build both with the same `CRAFT_FONTS_DIR`. Embedded fonts
change how long text takes to shape, and a page preview with them ran 5–7 % faster on the XL
fake than without. A comparison across that line once looked like a 6–7 % render regression.

The crate has its own Cargo workspace, and its `Cargo.lock` started from FigCraft's. Keep shared
crates at FigCraft's versions: after `cargo update`, compare the two locks and pin back with
`cargo update -p <crate> --precise <version>`. Only FigCraft's `krilla` patch is listed. The egui
and winit forks are UI-only, and listing them breaks the offline build. The craft-libs crates
JAgentDesk patches come from `vendor/craft-libs` through `[patch]` in both workspaces
(`vendor/craft-libs/README.md`).

## CI and packaging

`.github/workflows/figcraft-native.yml` builds six targets on native runners: darwin arm64/x64,
win32 x64/arm64, and linux x64/arm64 against glibc 2.28 through cargo-zigbuild. Each target loads
in Node and renders a page before upload. One job runs `cargo vendor` for the lock and checks out
craft-fonts at the commit FigCraft 0.19.0 pins. It caches the zstd tarball keyed on the locks, and
every target builds from it with `--offline --locked`. release.yml calls the workflow and copies
each target's module into its desktop build.

electron-builder already copies `node_modules` and unpacks `**/*.node`.
`packages/desktop/scripts/after-pack.js` keeps only the installer's own prebuild. With
`JAGENTDESK_REQUIRE_FIGCRAFT_NATIVE=1`, as in release.yml, it fails the build when the module is
missing or empty: native modules once shipped as empty folders.

The npm-published daemon (`@jagentdesk/server`) does not depend on the module, which is private.
A headless daemon installed from npm reports FigCraft as missing from the build.

## Upgrading FigCraft

1. Replace `vendor/figcraft` with the new tag. Re-apply the patches marked `JAgentDesk
(ADR-0088)`, found with `rg "JAgentDesk \(ADR-0088\)" vendor/figcraft`. If FigCraft moved its
   craft-libs rev, follow `vendor/craft-libs/README.md`.
2. Update `packages/figcraft-native/Cargo.lock` from the new FigCraft lock, and the
   `CRAFT_FONTS_REF` in the workflow if FigCraft's CI moved it.
3. Bump the package version. The MCP tool cache is keyed on `FIGCRAFT_ENGINE_VERSION` in
   `engine.ts`.
4. `CRAFT_FONTS_DIR=… npm run notices --workspace=@jagentdesk/figcraft-native` regenerates
   FigCraft's part of `THIRD_PARTY_NOTICES`: FigCraft's licence, every crate without an MIT or
   Apache choice with the licence files it ships, and the embedded OFL fonts.

## Size

The darwin-arm64 module is 94.0 MB raw. A UDZO dmg grows by 50.5 MB, a zip by 46.1 MB, and LZMA
(NSIS) by about 32 MB. 45 MB of the module is the 25 embedded craft-fonts families. Simplified
Chinese is already left out (FigCraft's `FIGCRAFT_EMBED_CJK` is off). The Japanese and Korean faces
(BIZ UD Mincho/PGothic, Shippori Mincho, Nanum Gothic) are 25.6 MB. FigCraft embeds them on
desktop, so leaving them out changes how those documents render on a host without the font.

Keep `opt-level = 3`. `opt-level = "s"` with fat LTO saves 15.7 MB raw (5.5 MB gzip) but renders
pages 2–3× slower (20 pages of a 141k-node file: 17.5–23.8 s instead of 8.3 s), and previews are
the hot path.
