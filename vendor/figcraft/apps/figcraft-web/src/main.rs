//! FigCraft in the browser.
//!
//! Runs the same [`figcraft_ui_egui::FigApp`] as the desktop app through eframe's web runner
//! (wgpu: WebGPU where available, WebGL2 otherwise). Build with `trunk build --release` from this
//! directory; the site lands in `dist/web` (see `packaging/web/README.md`).
//!
//! Differences from the desktop app:
//! - no TCP control server (browsers can't listen on sockets);
//! - no native file dialogs yet: the session starts with one new document;
//! - links open in a new browser tab;
//! - of the preferences, the page keeps only your name across reloads (`kept.rs`);
//! - an internal error (a panic) can't be caught, so it stops the page: the files with unsaved
//!   changes are kept in the page's storage and open again on the next reload (`recovery.rs`);
//! - fonts: the built-in ones, and on request (the font menu's "Use fonts installed on this
//!   computer…", Chromium's Local Font Access) the computer's, each read when text uses it
//!   (`local_fonts.rs`);
//! - live sessions: it joins sessions a desktop app hosts (File ▸ Join live session…) and files on
//!   a `figcraft-server`, and publishes files to a server (Share ▸ Online, Share ▸ Publish to
//!   server…), but can't host a session. A page served over `https://` reaches only `wss://`
//!   servers and the same computer (browsers block `ws://` from secure pages); serve it over
//!   `http://` on a trusted network to reach plain `ws://` hosts on other machines.
//! - host mode: `?host=parent` (a same-origin page embedding FigCraft in an `<iframe>`) or
//!   `data-host="page"` on the canvas (the page's own document) hands the page the app's files
//!   instead of downloading them and reports unsaved changes (`host`); with `?save=managed` (or
//!   `data-save="managed"`) a document save waits for the page's confirmation (`host_saves`);
//!
//! URL query flags: `?webgl` forces the WebGL2 backend instead of WebGPU; `?control` installs
//! `window.figcraft`, the page's control channel (`api.rs`), which is off without it; `?host=parent`
//! (inside an `<iframe>`) talks to a same-origin parent page instead: it sends the document to open
//! and stores what FigCraft saves. `&author=` names the user for comments and board notes in either
//! host mode, and `&save=managed` makes document saves wait for the host's `saved`.
//!
//! URL fragment: `#join=<invite link or join code>` joins that live session once the page has
//! loaded, so a bookmark opens a shared file. `join` takes the rest of the fragment: put it last.
//! The link carries the session's secret; a fragment is never sent to the web host, but the address
//! bar and the browser history keep it, so the URL is as private as the link itself.

#[cfg(target_arch = "wasm32")]
mod api;
#[cfg(target_arch = "wasm32")]
mod host;
#[cfg(any(target_arch = "wasm32", test))]
mod host_saves;
#[cfg(any(target_arch = "wasm32", test))]
mod hostmode;
#[cfg(any(target_arch = "wasm32", test))]
mod kept;
#[cfg(target_arch = "wasm32")]
mod local_fonts;
#[cfg(target_arch = "wasm32")]
mod pasted;
#[cfg(any(target_arch = "wasm32", test))]
mod query;
#[cfg(test)]
mod query_tests;
#[cfg(any(target_arch = "wasm32", test))]
mod recovery;
#[cfg(test)]
mod recovery_tests;
#[cfg(any(target_arch = "wasm32", test))]
mod saved_files;
#[cfg(target_arch = "wasm32")]
mod web;

#[cfg(target_arch = "wasm32")]
fn main() {
    // JAgentDesk (ADR-0088): a threaded build instantiates this module on every Web Worker of
    // rayon's pool too; only the page's own thread starts the app.
    if web_sys::window().is_none() {
        return;
    }
    web::start();
}

#[cfg(not(target_arch = "wasm32"))]
fn main() {
    eprintln!("figcraft-web only runs in the browser: build it with `trunk build --release` in apps/figcraft-web");
}

/// JAgentDesk (ADR-0088): `initThreadPool(n)` for the page's loader (wasm-bindgen-rayon), and the
/// call that lets canvas renders use the pool once it is up.
#[cfg(all(target_arch = "wasm32", target_feature = "atomics"))]
pub use wasm_bindgen_rayon::init_thread_pool;

#[cfg(all(target_arch = "wasm32", target_feature = "atomics"))]
#[wasm_bindgen::prelude::wasm_bindgen(js_name = figcraftThreadsReady)]
pub fn figcraft_threads_ready(threads: usize) {
    figcraft_render::wasm_par::set_threads(threads);
    log::info!("figcraft-web: canvas renders use {threads} threads");
}

/// JAgentDesk (ADR-0088): the host's theme. `json`: `null` (FigCraft's own again) or
/// `{"dark": bool | null, "light": {token: "#rrggbb[aa]"}, "darkTokens": {token: "#rrggbb[aa]"}}`
/// with `figcraft_ui_egui::theme::tokens_with`'s token names. Returns the names it skipped (unknown,
/// malformed, or text that would fall under the contrast floor) as a JSON array.
#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen(js_name = figcraftSetTheme)]
pub fn figcraft_set_theme(json: &str) -> String {
    use figcraft_ui_egui::theme::{self, HostTheme, Tokens};
    use serde_json::Value;
    let v: Value = match serde_json::from_str(json) {
        Ok(v) => v,
        Err(e) => return serde_json::json!({ "error": e.to_string() }).to_string(),
    };
    if v.is_null() {
        theme::set_host_theme(None);
        web::request_repaint();
        return "[]".into();
    }
    let pairs = |key: &str| -> Vec<(String, String)> {
        v.get(key)
            .and_then(Value::as_object)
            .map(|o| o.iter().filter_map(|(n, c)| c.as_str().map(|c| (n.clone(), c.to_owned()))).collect())
            .unwrap_or_default()
    };
    let (light, mut skipped) = theme::tokens_with(Tokens::light(), &pairs("light"));
    let (dark_tokens, dark_skipped) = theme::tokens_with(Tokens::dark(), &pairs("darkTokens"));
    skipped.extend(dark_skipped.into_iter().map(|n| format!("dark.{n}")));
    theme::set_host_theme(Some(HostTheme { dark: v.get("dark").and_then(Value::as_bool), light, dark_tokens }));
    web::request_repaint();
    serde_json::to_string(&skipped).unwrap_or_default()
}
