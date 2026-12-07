//! JAgentDesk (ADR-0088): parallel bands in a browser build with threads (`+atomics`, rayon's
//! global pool on Web Workers through wasm-bindgen-rayon).
//!
//! The page's main thread may not block: `Atomics.wait` (which std's futex, and so rayon's
//! `join`/`scope`/`install`, use) traps there. So from the page thread the bands go to the pool
//! with `rayon::spawn` and the caller spins on a counter; it takes no lock while the bands run
//! (only the allocator's, which spins on wasm). On a pool thread (the canvas's render loop,
//! [`spawn`]) they run as a parallel iterator, the caller drawing its share. The pool is used only
//! once the host said it is up ([`set_threads`]).

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, OnceLock};

use figcraft_doc::{Document, NodeId};
use tiny_skia::Pixmap;

use crate::{Options, View};

static THREADS: AtomicUsize = AtomicUsize::new(0);

/// The host started rayon's pool with `n` threads (0: none, render on the calling thread).
pub fn set_threads(n: usize) {
    THREADS.store(n, Ordering::Relaxed);
}

/// Threads bands may use (0 before [`set_threads`]).
pub fn threads() -> usize {
    THREADS.load(Ordering::Relaxed)
}

/// Run `f` on a pool thread for as long as it takes: the canvas's render loops, which hold a
/// thread each while the editor runs. Queue one only while no pool thread is inside a parallel
/// render: one waiting there could take the loop up and never return.
pub fn spawn(f: impl FnOnce() + Send + 'static) {
    rayon::spawn(f);
}

/// `job(0..n)` on the pool, results in order; on the page thread, spins until all are done.
fn map<T: Send + Sync + 'static>(n: usize, job: impl Fn(usize) -> Option<T> + Send + Sync + 'static) -> Vec<Option<T>> {
    if rayon::current_thread_index().is_some() {
        use rayon::prelude::*;
        return (0..n).into_par_iter().map(job).collect();
    }
    let job = Arc::new(job);
    let slots: Arc<Vec<OnceLock<Option<T>>>> = Arc::new((0..n).map(|_| OnceLock::new()).collect());
    let done = Arc::new(AtomicUsize::new(0));
    for i in 0..n {
        let (job, slots, done) = (job.clone(), slots.clone(), done.clone());
        rayon::spawn(move || {
            let r = job(i);
            let _ = slots[i].set(r);
            // Let go of the shared parts before counting, so the caller holds the last reference.
            drop(slots);
            drop(job);
            done.fetch_add(1, Ordering::Release);
        });
    }
    while done.load(Ordering::Acquire) < n {
        std::hint::spin_loop();
    }
    match Arc::try_unwrap(slots) {
        Ok(slots) => slots.into_iter().map(|s| s.into_inner().flatten()).collect(),
        Err(_) => Vec::new(),
    }
}

/// `view` as `bands` row bands rendered in parallel (`render_bands_with` on the pool).
pub(crate) fn rows(doc: &Arc<Document>, page: NodeId, view: &View, opts: &Options, bands: u32, backdrop: f64) -> Option<Pixmap> {
    let band_h = view.height.div_ceil(bands.max(1));
    let overlap = crate::overlap_for(backdrop, view, band_h)?;
    let (d, v, o) = (doc.clone(), view.clone(), opts.clone());
    let parts = map(bands as usize, move |i| crate::render_band(&d, page, &v, &o, i as u32 * band_h, band_h, overlap));
    if parts.len() != bands as usize {
        return None;
    }
    let mut out = crate::new_pixmap(view.width, view.height)?;
    for (i, part) in parts.into_iter().enumerate() {
        crate::put_band(&mut out, i as u32 * band_h, &part?);
    }
    Some(out)
}

/// `view` as `bands` columns rendered in parallel (`render_columns_with` on the pool).
pub(crate) fn columns(doc: &Arc<Document>, page: NodeId, view: &View, opts: &Options, bands: u32, backdrop: f64) -> Option<Pixmap> {
    let band_w = view.width.div_ceil(bands.max(1));
    let overlap = crate::overlap_for(backdrop, view, band_w)?;
    let (d, v, o) = (doc.clone(), view.clone(), opts.clone());
    let parts = map(bands as usize, move |i| {
        let x0 = i as u32 * band_w;
        let w = band_w.min(v.width.saturating_sub(x0)).max(1);
        let left = x0.saturating_sub(overlap);
        let right = (x0 + w + overlap).min(v.width).max(x0 + w);
        let s = v.scale.max(1e-9);
        let sub = View { origin: (v.origin.0 + f64::from(left) / s, v.origin.1), scale: v.scale, width: right - left, height: v.height };
        let own = tiny_skia::IntRect::from_xywh((x0 - left) as i32, 0, w, v.height.clamp(1, 16_384));
        crate::render_one(&d, page, &sub, &o).zip(own).and_then(|(p, r)| p.clone_rect(r))
    });
    if parts.len() != bands as usize {
        return None;
    }
    let mut out = crate::new_pixmap(view.width, view.height)?;
    let copy = tiny_skia::PixmapPaint { blend_mode: tiny_skia::BlendMode::Source, ..Default::default() };
    for (i, part) in parts.into_iter().enumerate() {
        out.draw_pixmap((i as u32 * band_w) as i32, 0, part?.as_ref(), &copy, tiny_skia::Transform::identity(), None);
    }
    Some(out)
}

/// Rows `y0..` of a `Steps` render, `count` bands of `band_h` at once.
pub(crate) fn step_bands(
    doc: &Arc<Document>,
    page: NodeId,
    view: &View,
    opts: &Options,
    y0: u32,
    band_h: u32,
    overlap: u32,
    count: u32,
) -> Vec<Option<Pixmap>> {
    let (d, v, o) = (doc.clone(), view.clone(), opts.clone());
    map(count as usize, move |i| crate::render_band(&d, page, &v, &o, y0 + i as u32 * band_h, band_h, overlap))
}
