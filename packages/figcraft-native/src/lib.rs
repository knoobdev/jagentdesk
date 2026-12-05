//! `@jagentdesk/figcraft-native` (ADR-0088 §2, §4): FigCraft's engine inside the daemon process.
//!
//! - [`doc::FigcraftDoc`]: one open document on a thread of its own (open `.figcraft`, `.fig`,
//!   REST file JSON, SVG; render pages, apply commands, save `.figcraft`, export `.fig`/JSON/PNG/
//!   SVG/PDF). Every heavy call returns a promise.
//! - [`mcp::McpSession`]: FigCraft's MCP server (the `figcraft-mcp` crate, the same tools as
//!   `figcraft-cli mcp --headless`) for one agent, confined to its automation roots.
//!
//! Nothing here reaches the network ([`offline`]).

mod actor;
mod doc;
mod mcp;
mod offline;
mod priority;

use napi_derive::napi;

// The system allocator, not mimalloc (spec 48.2a). mimalloc made a 380 k-layer `.fig` import 35 %
// cheaper in CPU, but after the document closed it kept 5–6 GB resident for over a minute, with
// `mi_collect(true)`, `MIMALLOC_PURGE_DELAY=0` and `MIMALLOC_PURGE_DECOMMITS=1` alike; the system
// allocator gives it back (`release_memory`).

/// FigCraft's version this module is built from (`vendor/figcraft`).
#[napi]
pub fn engine_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[napi(object)]
pub struct ConfigureOptions {
    /// A private folder for the engine's font store. Without it a folder under the OS temp
    /// directory is used. Never the user's own FigCraft font store.
    pub font_store_dir: Option<String>,
}

/// Process-wide settings; only the first call before any document opens counts. Returns whether
/// it took effect.
#[napi]
pub fn configure(options: ConfigureOptions) -> bool {
    match options.font_store_dir {
        Some(dir) => offline::set_store_dir(dir.into()),
        None => false,
    }
}

/// Returns memory the allocator keeps cached after documents closed (call when idle).
#[napi]
pub fn release_memory() {
    priority::release_memory();
}

/// Whether `font.download` is refused in this process (always true once a document opened).
#[napi]
pub fn font_downloads_allowed() -> bool {
    offline::ensure();
    figcraft_engine::fonts::downloads_allowed()
}
