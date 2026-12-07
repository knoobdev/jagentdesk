//! One open document (`FigcraftDoc`), the way `figcraft-cli` handles a file, but kept open: a
//! large Figma file is parsed once, then rendered, edited and saved from memory. Nothing is
//! encoded until `saveFigcraft` asks for it, and that encode runs off the document's thread, so
//! renders and edits go on meanwhile.

use std::io::Write;
use std::path::Path;
use std::time::Instant;

use figcraft_doc::{Document, ExportFormat, ExportSetting, NodeId};
use figcraft_engine::cmd::file::FileSnapshot;
use figcraft_engine::{BatchScope, BatchStep, DocState, Session};
use napi::bindgen_prelude::*;
use napi::threadsafe_function::{ThreadsafeFunction, ThreadsafeFunctionCallMode};
use napi_derive::napi;
use serde_json::{Value, json};

use crate::actor::{Actor, panic_message};

type R<T> = std::result::Result<T, String>;

fn text(e: impl std::fmt::Display) -> String {
    e.to_string()
}

/// Largest side of any page render, as `figcraft-cli render`.
const MAX_RENDER_SIDE: f64 = 16_384.0;

#[napi(object)]
pub struct PageInfo {
    pub index: u32,
    /// The page's node id.
    pub id: f64,
    pub name: String,
    /// Layers on the page (the page itself not counted).
    pub nodes: u32,
}

#[napi(object)]
pub struct DocInfo {
    pub name: String,
    /// Layers in the document.
    pub nodes: u32,
    pub pages: Vec<PageInfo>,
    /// What opening repaired, approximated or left out (import warnings).
    pub notes: Vec<String>,
    /// Milliseconds the call took on the engine thread.
    pub ms: f64,
}

#[napi(object)]
pub struct RenderOptions {
    /// Page indexes; all pages when absent.
    pub pages: Option<Vec<u32>>,
    pub scale: f64,
    /// Shrink a page so its longer side fits this many pixels (previews).
    pub max_side: Option<u32>,
}

#[napi(object)]
pub struct PageRender {
    pub index: u32,
    pub name: String,
    /// PNG bytes; absent for an empty page, a failed page, or in the summary of a streamed run.
    pub png: Option<Buffer>,
    pub width: u32,
    pub height: u32,
    pub empty: bool,
    pub error: Option<String>,
    pub ms: f64,
}

#[napi(object)]
pub struct RenderSummary {
    pub rendered: u32,
    pub empty: u32,
    pub failed: u32,
    /// Every page's result, with its PNG when no `onPage` callback streamed them.
    pub pages: Vec<PageRender>,
    pub ms: f64,
}

#[napi(object)]
pub struct WriteResult {
    pub bytes: f64,
    pub warnings: Vec<String>,
    pub ms: f64,
}

/// A page result without napi types, built on the engine thread.
struct Rendered {
    index: u32,
    name: String,
    png: Option<Vec<u8>>,
    width: u32,
    height: u32,
    empty: bool,
    error: Option<String>,
    ms: f64,
}

impl Rendered {
    fn into_js(self, keep_png: bool) -> PageRender {
        PageRender {
            index: self.index,
            name: self.name,
            png: if keep_png { self.png.map(Buffer::from) } else { None },
            width: self.width,
            height: self.height,
            empty: self.empty,
            error: self.error,
            ms: self.ms,
        }
    }
}

type OnPage = ThreadsafeFunction<PageRender, (), PageRender, Status, false>;

struct Opened {
    notes: Vec<String>,
}

#[napi]
pub struct FigcraftDoc {
    actor: Actor<Session>,
}

fn doc_of(s: &Session) -> R<&Document> {
    s.doc().map_err(text)
}

fn info_of(s: &Session, notes: Vec<String>, started: Instant) -> R<DocInfo> {
    let doc = doc_of(s)?;
    let pages = doc
        .pages
        .iter()
        .enumerate()
        .filter_map(|(i, p)| {
            let node = doc.node(*p)?;
            Some(PageInfo { index: i as u32, id: p.0 as f64, name: node.name.clone(), nodes: doc.subtree(*p).len().saturating_sub(1) as u32 })
        })
        .collect();
    Ok(DocInfo { name: doc.name.clone(), nodes: doc.node_count() as u32, pages, notes, ms: elapsed(started) })
}

fn elapsed(started: Instant) -> f64 {
    started.elapsed().as_secs_f64() * 1e3
}

fn page_at(doc: &Document, index: u32) -> R<NodeId> {
    doc.pages.get(index as usize).copied().ok_or_else(|| format!("no page {index} (the document has {})", doc.pages.len()))
}

fn page_named(doc: &Document, name: Option<&str>) -> R<NodeId> {
    match name {
        None => doc.first_open_page().or_else(|| doc.first_page()).ok_or_else(|| "the document has no pages".to_string()),
        Some(n) => doc
            .pages
            .iter()
            .copied()
            .find(|p| doc.node(*p).is_some_and(|pn| pn.name == n))
            .or_else(|| doc.pages.iter().copied().find(|p| doc.node(*p).is_some_and(|pn| pn.name.eq_ignore_ascii_case(n))))
            .ok_or_else(|| format!("no page named `{n}`")),
    }
}

/// `figcraft-cli render`'s framing: the page's content bounds at `scale`; `None` for an empty page.
fn render_page(doc: &Document, page: NodeId, scale: f64, max_side: Option<u32>) -> R<Option<(Vec<u8>, u32, u32)>> {
    // At most two pages render at once across every open document (spec 48 §48.2a F5).
    let _slot = crate::budget::RenderSlot::take();
    let Some(b) = doc.page_content_bounds(page) else { return Ok(None) };
    let side = b.width().max(b.height()).max(1e-6);
    let cap = max_side.map_or(MAX_RENDER_SIDE, |m| f64::from(m.max(1)).min(MAX_RENDER_SIDE));
    let scale = scale.clamp(0.01, 16.0).min(cap / side);
    let view = figcraft_render::View {
        origin: (b.x0, b.y0),
        scale,
        width: (b.width() * scale).ceil().max(1.0) as u32,
        height: (b.height() * scale).ceil().max(1.0) as u32,
    };
    let pix = figcraft_render::render_view(doc, page, &view, &Default::default()).ok_or("render failed")?;
    let png = figcraft_render::encode_export(&pix, ExportFormat::Png, doc.color_profile)?;
    Ok(Some((png, pix.width(), pix.height())))
}

/// Write `bytes` through a temp file and a rename (the reader never sees half a file).
/// A `.figcraft` archive of `doc`. FigCraft's encoder serializes `document.json` straight into the
/// deflater, one small write per JSON token, and flate2 zero-fills its output buffer on every
/// write: 7–13 s for a 50 k-layer page. Serialized into memory first and deflated in one go, the
/// same archive takes a fraction of that. Documents with a version history, branches or a
/// published library keep FigCraft's own encoder, which writes those too.
fn copy_bytes(doc: &Document, thumbnail: Option<&[u8]>, versions: &[figcraft_format::Version], branches: &[figcraft_format::Branch]) -> R<Vec<u8>> {
    if !versions.is_empty() || !branches.is_empty() || doc.published.is_some() {
        return figcraft_format::save_bytes_with_history(doc, thumbnail, versions, branches).map_err(text);
    }
    let mut json = Vec::new();
    figcraft_format::write_json(doc, &mut json).map_err(text)?;
    let mut z = craft_figcraft_format::ArchiveWriter::new();
    z.add("document.json", &json, craft_figcraft_format::Compression::Level(3)).map_err(text)?;
    drop(json);
    for (hash, image) in &doc.images {
        z.add(&format!("images/{hash}"), image.bytes.as_slice(), craft_figcraft_format::Compression::Stored).map_err(text)?;
    }
    if let Some(png) = thumbnail {
        z.add("thumbnail.png", png, craft_figcraft_format::Compression::Stored).map_err(text)?;
    }
    z.finish().map_err(text)
}

fn write_atomic(path: &str, bytes: &[u8]) -> R<()> {
    figcraft_format::write_file_atomic(Path::new(path), bytes).map_err(|e| format!("couldn't write {path}: {e}"))
}

fn open_doc(s: &mut Session, doc: Document, notes: Vec<String>) -> Opened {
    *s = Session::empty();
    s.docs.push(DocState::new(doc, None));
    s.active = 0;
    Opened { notes }
}

fn notes_of(result: &Value) -> Vec<String> {
    ["warnings", "repairs"]
        .iter()
        .filter_map(|k| result.get(*k).and_then(Value::as_array))
        .flatten()
        .filter_map(|v| v.as_str().map(str::to_string))
        .collect()
}

#[napi]
impl FigcraftDoc {
    /// A document slot with its own engine thread; open something into it next.
    #[napi(constructor)]
    pub fn new() -> Result<Self> {
        Ok(Self { actor: Actor::spawn("figcraft-doc", Session::empty)? })
    }

    /// Open a file by path: `.figcraft`, `.fig` (raised layer budget, up to FigCraft's 2,000,000
    /// layers), REST API file JSON (with an `images` folder next to it), `.svg`, `.penpot`,
    /// `.sketch`. Replaces what this slot had open.
    #[napi(ts_return_type = "Promise<DocInfo>")]
    pub fn open_file<'env>(&self, env: &'env Env, path: String) -> Result<Object<'env>> {
        self.actor.run(
            env,
            move |s| {
                let started = Instant::now();
                *s = Session::empty();
                let r = s.execute("file.open", &json!({ "path": path, "higherFigLimits": true })).map_err(text)?;
                info_of(s, notes_of(&r), started)
            },
            |_, info| Ok(info),
        )
    }

    /// Open `.fig` (or any other supported file's) bytes held in memory; `name` gives the format
    /// by its extension and the document name.
    #[napi(ts_return_type = "Promise<DocInfo>")]
    pub fn open_bytes<'env>(&self, env: &'env Env, bytes: Buffer, name: String) -> Result<Object<'env>> {
        let bytes = bytes.to_vec();
        self.actor.run(
            env,
            move |s| {
                let started = Instant::now();
                let (doc, notes) = figcraft_engine::cmd::file::load_bytes_higher(&bytes, &name).map_err(text)?;
                drop(bytes);
                let opened = open_doc(s, doc, notes);
                info_of(s, opened.notes, started)
            },
            |_, info| Ok(info),
        )
    }

    /// A new document with one empty page.
    #[napi(ts_return_type = "Promise<DocInfo>")]
    pub fn create_empty<'env>(&self, env: &'env Env, name: String) -> Result<Object<'env>> {
        self.actor.run(
            env,
            move |s| {
                let started = Instant::now();
                *s = Session::new();
                if let Ok(doc) = s.doc_mut() {
                    doc.name = name;
                }
                info_of(s, Vec::new(), started)
            },
            |_, info| Ok(info),
        )
    }

    #[napi(ts_return_type = "Promise<DocInfo>")]
    pub fn info<'env>(&self, env: &'env Env) -> Result<Object<'env>> {
        self.actor.run(env, |s| info_of(s, Vec::new(), Instant::now()), |_, info| Ok(info))
    }

    /// Render pages to PNG in one call, one after another (each render already uses every core).
    /// `onPage` gets each page as soon as it is done; then the summary leaves the PNGs out.
    #[napi(ts_return_type = "Promise<RenderSummary>")]
    pub fn render_pages<'env>(&self, env: &'env Env, options: RenderOptions, on_page: Option<OnPage>) -> Result<Object<'env>> {
        let streamed = on_page.is_some();
        self.actor.run(
            env,
            move |s| {
                let started = Instant::now();
                let doc = doc_of(s)?;
                let indexes: Vec<u32> = options.pages.clone().unwrap_or_else(|| (0..doc.pages.len() as u32).collect());
                let mut out = Vec::with_capacity(indexes.len());
                for index in indexes {
                    let t = Instant::now();
                    let page = page_at(doc, index);
                    let name = page.as_ref().ok().and_then(|p| doc.node(*p)).map(|n| n.name.clone()).unwrap_or_default();
                    let result = page.and_then(|p| {
                        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| render_page(doc, p, options.scale, options.max_side)))
                            .unwrap_or_else(|e| Err(panic_message(e.as_ref())))
                    });
                    let r = match result {
                        Ok(Some((png, width, height))) => {
                            Rendered { index, name, png: Some(png), width, height, empty: false, error: None, ms: elapsed(t) }
                        }
                        Ok(None) => Rendered { index, name, png: None, width: 0, height: 0, empty: true, error: None, ms: elapsed(t) },
                        Err(e) => Rendered { index, name, png: None, width: 0, height: 0, empty: false, error: Some(e), ms: elapsed(t) },
                    };
                    if let Some(cb) = &on_page {
                        let event = Rendered { png: r.png.clone(), name: r.name.clone(), error: r.error.clone(), ..r };
                        cb.call(event.into_js(true), ThreadsafeFunctionCallMode::Blocking);
                        out.push(Rendered { png: None, ..r });
                    } else {
                        out.push(r);
                    }
                }
                Ok((out, elapsed(started)))
            },
            move |_, (pages, ms): (Vec<Rendered>, f64)| {
                let rendered = pages.iter().filter(|p| p.png.is_some() || (streamed && !p.empty && p.error.is_none())).count() as u32;
                let empty = pages.iter().filter(|p| p.empty).count() as u32;
                let failed = pages.iter().filter(|p| p.error.is_some()).count() as u32;
                Ok(RenderSummary { rendered, empty, failed, pages: pages.into_iter().map(|p| p.into_js(!streamed)).collect(), ms })
            },
        )
    }

    /// Run a script of engine commands (`[{"command", "params"}]`, as `figcraft-cli run` takes) as
    /// one undo step, all-or-nothing. Resolves with the results as JSON.
    #[napi(ts_return_type = "Promise<string>")]
    pub fn apply<'env>(&self, env: &'env Env, script: String) -> Result<Object<'env>> {
        self.actor.run(env, move |s| apply_script(s, &script), |_, out| Ok(out))
    }

    /// Save as `.figcraft` (content, thumbnail, version history), atomically. The encode runs on a
    /// thread of its own from a snapshot, so this document keeps answering meanwhile; edits made
    /// during the encode stay unsaved.
    /// A `.figcraft` copy of this document with its current page as the opening page, encoded
    /// off the document's thread without rendering a thumbnail (`thumbnail` is stored as given:
    /// the daemon passes the page preview it already drew). The document stays unsaved: the copy
    /// is another file (a Figma page's document made from its `.fig`).
    #[napi(ts_return_type = "Promise<WriteResult>")]
    pub fn write_copy<'env>(&self, env: &'env Env, path: String, thumbnail: Option<Buffer>) -> Result<Object<'env>> {
        let (deferred, promise) = env.create_deferred::<WriteResult, _>()?;
        let thumbnail = thumbnail.map(|b| b.to_vec());
        self.actor.send(Box::new(move |s: &mut Session| {
            let started = Instant::now();
            let (doc, page, versions, branches) = match s.ds() {
                Ok(ds) => (ds.doc.clone(), ds.page, ds.versions.clone(), ds.branches.clone()),
                Err(e) => return deferred.reject(Error::from_reason(e.to_string())),
            };
            let spawned = std::thread::Builder::new().name("figcraft-copy".into()).stack_size(256 << 20).spawn(move || {
                crate::budget::lower_this_thread();
                let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| -> R<usize> {
                    let mut doc = (*doc).clone();
                    doc.current_page = Some(page);
                    let bytes = copy_bytes(&doc, thumbnail.as_deref(), &versions, &branches)?;
                    write_atomic(&path, &bytes)?;
                    Ok(bytes.len())
                }))
                .unwrap_or_else(|p| Err(panic_message(p.as_ref())));
                match result {
                    Ok(len) => deferred.resolve(move |_| Ok(WriteResult { bytes: len as f64, warnings: Vec::new(), ms: elapsed(started) })),
                    Err(e) => deferred.reject(Error::from_reason(e)),
                }
            });
            // A thread that failed to start drops the deferred, which rejects the promise.
            let _ = spawned;
        }))?;
        Ok(promise)
    }

    #[napi(ts_return_type = "Promise<WriteResult>")]
    pub fn save_figcraft<'env>(&self, env: &'env Env, path: String) -> Result<Object<'env>> {
        let (deferred, promise) = env.create_deferred::<WriteResult, _>()?;
        let back = self.actor.sender();
        self.actor.send(Box::new(move |s: &mut Session| {
            let started = Instant::now();
            let snapshot = match s.ds() {
                Ok(ds) => FileSnapshot::of(ds),
                Err(e) => return deferred.reject(Error::from_reason(e.to_string())),
            };
            let spawned = std::thread::Builder::new().name("figcraft-save".into()).stack_size(256 << 20).spawn(move || {
                crate::budget::lower_this_thread();
                let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| -> R<usize> {
                    let bytes = snapshot.encode().map_err(text)?;
                    write_atomic(&path, &bytes)?;
                    Ok(bytes.len())
                }))
                .unwrap_or_else(|p| Err(panic_message(p.as_ref())));
                match result {
                    Ok(len) => {
                        // Saved as of the snapshot, when it is still this document's own file.
                        if let Some(back) = back {
                            let _ = back.send(Box::new(move |s: &mut Session| {
                                snapshot.delivered(s);
                            }));
                        }
                        deferred.resolve(move |_| Ok(WriteResult { bytes: len as f64, warnings: Vec::new(), ms: elapsed(started) }));
                    }
                    Err(e) => deferred.reject(Error::from_reason(e)),
                }
            });
            if let Err(e) = spawned {
                // The deferred moved into the closure that failed to start; it rejects on drop.
                let _ = e;
            }
        }))?;
        Ok(promise)
    }

    /// The whole document as a `.fig` file (FigCraft's exporter is experimental: the warnings say
    /// what was left out).
    #[napi(ts_return_type = "Promise<WriteResult>")]
    pub fn export_fig<'env>(&self, env: &'env Env, path: String) -> Result<Object<'env>> {
        self.actor.run(
            env,
            move |s| {
                let started = Instant::now();
                let (bytes, warnings) = figcraft_engine::cmd::file::fig_bytes(doc_of(s)?).map_err(text)?;
                write_atomic(&path, &bytes)?;
                Ok(WriteResult { bytes: bytes.len() as f64, warnings, ms: elapsed(started) })
            },
            |_, r| Ok(r),
        )
    }

    /// The document as FigCraft JSON, streamed to `path` (never one JS string: a large file's JSON
    /// is gigabytes).
    #[napi(ts_return_type = "Promise<WriteResult>")]
    pub fn export_json<'env>(&self, env: &'env Env, path: String) -> Result<Object<'env>> {
        self.actor.run(
            env,
            move |s| {
                let started = Instant::now();
                let tmp = format!("{path}.tmp-figcraft-{}", std::process::id());
                let file = std::fs::File::create(&tmp).map_err(|e| format!("couldn't write {tmp}: {e}"))?;
                let mut w = std::io::BufWriter::with_capacity(1 << 20, file);
                let written = figcraft_format::write_json(doc_of(s)?, &mut w).map_err(text).and_then(|()| w.flush().map_err(text));
                drop(w);
                if let Err(e) = written {
                    let _ = std::fs::remove_file(&tmp);
                    return Err(e);
                }
                std::fs::rename(&tmp, &path).map_err(|e| format!("couldn't write {path}: {e}"))?;
                let bytes = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
                Ok(WriteResult { bytes: bytes as f64, warnings: Vec::new(), ms: elapsed(started) })
            },
            |_, r| Ok(r),
        )
    }

    /// One page (by name; the opening page without one) as `png`, `svg` or `pdf`, as
    /// `figcraft-cli export -o out.<format>` writes it.
    #[napi(ts_return_type = "Promise<WriteResult>")]
    pub fn export_page<'env>(&self, env: &'env Env, format: String, path: String, page: Option<String>, scale: Option<f64>) -> Result<Object<'env>> {
        self.actor.run(
            env,
            move |s| {
                let started = Instant::now();
                // A page export renders like a preview: one of the two render turns (§48.2a F5).
                let _slot = crate::budget::RenderSlot::take();
                let doc = doc_of(s)?;
                let page = page_named(doc, page.as_deref())?;
                let kids = doc.node(page).map(|p| p.children.clone()).unwrap_or_default();
                if kids.is_empty() {
                    return Err("the page is empty: nothing to export".into());
                }
                let fmt = match format.to_ascii_lowercase().as_str() {
                    "png" => ExportFormat::Png,
                    "svg" => ExportFormat::Svg,
                    "pdf" => ExportFormat::Pdf,
                    other => return Err(format!("unsupported export format {other}")),
                };
                let (bytes, warnings) = if fmt == ExportFormat::Pdf && doc.top_frames(page).iter().any(|f| doc.node(*f).is_some_and(|n| n.visible)) {
                    (figcraft_engine::cmd::file::frames_pdf(doc, page, &Default::default()).map_err(text)?.0, Vec::new())
                } else {
                    let setting = ExportSetting { format: fmt, ..Default::default() };
                    figcraft_engine::cmd::file::export_file(doc, &kids, &setting, scale.unwrap_or(1.0)).map_err(text)?
                };
                write_atomic(&path, &bytes)?;
                Ok(WriteResult { bytes: bytes.len() as f64, warnings, ms: elapsed(started) })
            },
            |_, r| Ok(r),
        )
    }

    /// Whether the document has changes since it was opened or last saved.
    #[napi(ts_return_type = "Promise<boolean>")]
    pub fn is_dirty<'env>(&self, env: &'env Env) -> Result<Object<'env>> {
        self.actor.run(env, |s| Ok(s.ds().map(|d| d.is_dirty()).unwrap_or(false)), |_, d| Ok(d))
    }

    /// Release the document: queued calls finish, then its memory is freed on its thread.
    #[napi]
    pub fn close(&self) {
        self.actor.close();
    }

    #[napi(getter)]
    pub fn closed(&self) -> bool {
        self.actor.is_closed()
    }
}

fn apply_script(s: &mut Session, script: &str) -> R<String> {
    let steps: Vec<Value> = match serde_json::from_str::<Value>(script).map_err(text)? {
        Value::Array(a) => a,
        v @ Value::Object(_) => vec![v],
        _ => return Err("a script is an array of {\"command\", \"params\"} objects".into()),
    };
    let steps = steps
        .into_iter()
        .enumerate()
        .map(|(i, step)| {
            let cmd = step.get("command").and_then(Value::as_str).ok_or_else(|| format!("step {i}: `command` is required"))?;
            figcraft_engine::batch::refuse_unknown_step_keys(i, &step).map_err(text)?;
            let params = step.get("params").cloned().filter(Value::is_object).unwrap_or_else(|| json!({}));
            let name = figcraft_engine::batch::step_name(i, &step).map_err(text)?;
            Ok(BatchStep { name, ..BatchStep::new(cmd, params) })
        })
        .collect::<R<Vec<_>>>()?;
    let mut scope = BatchScope::new(&steps).map_err(text)?;
    s.grouped("agent commands", |s| {
        for step in &steps {
            s.batch_step(&mut scope, &step.command, &step.params)?;
            s.ui_requests.clear();
        }
        Ok(())
    })
    .map_err(text)?;
    serde_json::to_string(&scope.results()).map_err(text)
}
