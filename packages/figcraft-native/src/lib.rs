//! Spike (ADR-0088): FigCraft's engine in the daemon process through Node-API.
//!
//! One `FigcraftDoc` is one engine `Session` holding one open document. Every call here is
//! synchronous and runs on the caller's thread; the product version runs them as `AsyncTask`s on
//! the libuv pool so a large render never blocks the daemon's event loop (renders already fan out
//! across FigCraft's own rayon band pool).

use figcraft_doc::{Document, ExportFormat, NodeId};
use figcraft_engine::{BatchScope, BatchStep, Session};
use napi::bindgen_prelude::*;
use napi_derive::napi;
use serde_json::{Value, json};

fn fail(e: impl std::fmt::Display) -> Error {
    Error::from_reason(e.to_string())
}

#[napi(object)]
pub struct PageInfo {
    pub index: u32,
    pub id: String,
    pub name: String,
}

#[napi]
pub struct FigcraftDoc {
    session: Session,
}

/// Open a document the way `figcraft-cli run --in` does (`file.open`): REST file JSON, .fig,
/// .figcraft, .penpot, .sketch, SVG, images.
#[napi]
pub fn open_rest_json(path: String) -> Result<FigcraftDoc> {
    let mut session = Session::empty();
    session.execute("file.open", &json!({ "path": path })).map_err(fail)?;
    Ok(FigcraftDoc { session })
}

fn page_at(doc: &Document, index: u32) -> Result<NodeId> {
    doc.pages.get(index as usize).copied().ok_or_else(|| fail(format!("no page {index} (the document has {})", doc.pages.len())))
}

/// `figcraft-cli render`'s framing: the page's content bounds at `scale`, capped at 16,384 px a side.
fn render_page(doc: &Document, page: NodeId, scale: f64) -> Result<figcraft_render::Pixmap> {
    let b = doc.page_content_bounds(page).ok_or_else(|| fail("the page is empty: nothing to render"))?;
    let side = b.width().max(b.height()).max(1e-6);
    let scale = scale.min(16_384.0 / side);
    let view = figcraft_render::View {
        origin: (b.x0, b.y0),
        scale,
        width: (b.width() * scale).ceil().max(1.0) as u32,
        height: (b.height() * scale).ceil().max(1.0) as u32,
    };
    figcraft_render::render_view(doc, page, &view, &Default::default()).ok_or_else(|| fail("render failed"))
}

#[napi]
impl FigcraftDoc {
    #[napi]
    pub fn pages(&self) -> Result<Vec<PageInfo>> {
        let doc = self.session.doc().map_err(fail)?;
        Ok(doc
            .pages
            .iter()
            .enumerate()
            .map(|(i, id)| PageInfo { index: i as u32, id: format!("{id:?}"), name: doc.node(*id).map(|n| n.name.clone()).unwrap_or_default() })
            .collect())
    }

    /// Write the document as `.figcraft` (with the thumbnail the app writes), like
    /// `figcraft-cli convert in.json out.figcraft`.
    #[napi]
    pub fn save_figcraft(&self, out: String) -> Result<u32> {
        let doc = self.session.doc().map_err(fail)?;
        let thumb = figcraft_engine::cmd::file::thumbnail(doc);
        let bytes = figcraft_format::save_bytes(doc, thumb.as_deref()).map_err(fail)?;
        std::fs::write(&out, &bytes).map_err(fail)?;
        Ok(bytes.len() as u32)
    }

    /// Where `save_figcraft`'s time goes (spike measurement): `[thumbnail ms, encode ms]`.
    #[napi]
    pub fn save_timing(&self) -> Result<Vec<f64>> {
        let doc = self.session.doc().map_err(fail)?;
        let t = std::time::Instant::now();
        let thumb = figcraft_engine::cmd::file::thumbnail(doc);
        let thumb_ms = t.elapsed().as_secs_f64() * 1e3;
        let t = std::time::Instant::now();
        figcraft_format::save_bytes(doc, thumb.as_deref()).map_err(fail)?;
        Ok(vec![thumb_ms, t.elapsed().as_secs_f64() * 1e3])
    }

    /// A page as PNG bytes.
    #[napi]
    pub fn render_page(&self, index: u32, scale: f64) -> Result<Buffer> {
        let doc = self.session.doc().map_err(fail)?;
        let pix = render_page(doc, page_at(doc, index)?, scale)?;
        let png = figcraft_render::encode_export(&pix, ExportFormat::Png, doc.color_profile).map_err(fail)?;
        Ok(png.into())
    }

    /// A page rendered without encoding (pixels only): width × height.
    #[napi]
    pub fn render_page_raw(&self, index: u32, scale: f64) -> Result<Vec<u32>> {
        let doc = self.session.doc().map_err(fail)?;
        let pix = render_page(doc, page_at(doc, index)?, scale)?;
        Ok(vec![pix.width(), pix.height()])
    }

    /// Apply a script of engine commands (`[{"command", "params"}]`, as `figcraft-cli run` takes)
    /// as one undo step, all-or-nothing. Returns the results as JSON.
    #[napi]
    pub fn apply_commands(&mut self, script: String) -> Result<String> {
        let steps: Vec<Value> = match serde_json::from_str::<Value>(&script).map_err(fail)? {
            Value::Array(a) => a,
            v @ Value::Object(_) => vec![v],
            _ => return Err(fail("a script is an array of {\"command\", \"params\"} objects")),
        };
        let steps = steps
            .into_iter()
            .enumerate()
            .map(|(i, s)| {
                let cmd = s.get("command").and_then(Value::as_str).ok_or_else(|| fail(format!("step {i}: `command` is required")))?;
                figcraft_engine::batch::refuse_unknown_step_keys(i, &s).map_err(fail)?;
                let params = s.get("params").cloned().filter(Value::is_object).unwrap_or_else(|| json!({}));
                let name = figcraft_engine::batch::step_name(i, &s).map_err(fail)?;
                Ok(BatchStep { name, ..BatchStep::new(cmd, params) })
            })
            .collect::<Result<Vec<_>>>()?;
        let mut scope = BatchScope::new(&steps).map_err(fail)?;
        self.session
            .grouped("agent commands", |s| {
                for step in &steps {
                    s.batch_step(&mut scope, &step.command, &step.params)?;
                    s.ui_requests.clear();
                }
                Ok(())
            })
            .map_err(fail)?;
        serde_json::to_string(&scope.results()).map_err(fail)
    }
}
