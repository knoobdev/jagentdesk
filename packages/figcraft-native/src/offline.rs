//! No hidden network (ADR-0088 §1): the engine's only outbound requests are `font.download`
//! (craft-font-store over HTTPS) and live sessions (collab-net). This module turns the first off
//! for the whole process before any session exists; the second is never installed (see
//! `mcp.rs`: the headless backend is built without a network link).
//!
//! The font store is also moved to a folder of the host's choosing, so the engine never reads
//! the user's FigCraft font-store settings (where "download fonts" may be turned on).

use std::path::PathBuf;
use std::sync::{Mutex, Once};

static ONCE: Once = Once::new();
static STORE_DIR: Mutex<Option<PathBuf>> = Mutex::new(None);

/// Set the private font-store folder. Takes effect only before the first document opens.
pub fn set_store_dir(dir: PathBuf) -> bool {
    if ONCE.is_completed() {
        return false;
    }
    *STORE_DIR.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = Some(dir);
    true
}

pub fn ensure() {
    ONCE.call_once(|| {
        figcraft_engine::fonts::download::forbid_downloads();
        let dir = STORE_DIR
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
            .unwrap_or_else(|| std::env::temp_dir().join("jagentdesk-figcraft-font-store"));
        figcraft_engine::fonts::download::use_store_dir(dir);
    });
}
