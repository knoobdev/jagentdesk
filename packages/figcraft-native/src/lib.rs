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
mod budget;
mod doc;
mod mcp;
mod offline;

use napi_derive::napi;

/// Every Rust allocation in this module goes through mimalloc; Node's own heap is untouched. A
/// 380 k-layer `.fig` import took 35 % less CPU time than with the system allocator, the document
/// built byte-for-byte the same. Measured in a daemon on the 1.75 M-node fake (spec 48.2a), both
/// allocators met F1 and F2 (mimalloc 1.94 GB peak, 87 MB at 60 s idle; system 1.99 GB, 100 MB),
/// and mimalloc drew every preview in 100 s against 174 s.
#[global_allocator]
static ALLOCATOR: mimalloc::MiMalloc = mimalloc::MiMalloc;

/// Hand memory the engine freed back to the system (spec 48 §48.2a F2). A closing document does
/// this itself once its thread has dropped it; the daemon may call it after closing documents.
#[napi]
pub fn release_memory() {
    budget::release_memory();
}

/// Threads the engine's parallel work uses: half the cores, at least 2 (spec 48 §48.2a F1).
#[napi]
pub fn engine_threads() -> u32 {
    budget::engine_threads() as u32
}

/// Lower the calling thread's priority as the engine's own threads are (utility QoS on macOS, nice
/// 10 on Linux): the daemon's import workers call it so the whole import runs as background work
/// (spec 48 §48.2a F1). Never call it on the daemon's main thread.
#[napi]
pub fn lower_this_thread() {
    budget::lower_this_thread();
}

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

/// Whether `font.download` is refused in this process (always true once a document opened).
#[napi]
pub fn font_downloads_allowed() -> bool {
    offline::ensure();
    figcraft_engine::fonts::downloads_allowed()
}
