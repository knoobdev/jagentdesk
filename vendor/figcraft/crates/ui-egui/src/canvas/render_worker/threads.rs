//! JAgentDesk (ADR-0088): the canvas renders off the page thread in the browser, on rayon's pool of
//! Web Workers (the threaded build, `+atomics`; upstream #1500). This is the desktop [`Worker`]'s
//! loop moved to pool threads: a render loop (preview first when one is due, the full image band by
//! band) and a loop for the image around the view ([`Surround`]), so egui keeps its frames while a
//! zoom's image is drawn.
//!
//! What differs from the desktop:
//! - The page thread may not wait (`memory.atomic.wait32` traps there), so it only `try_lock`s the
//!   slots it shares with the loops, and never wakes egui from a loop: while a request is in flight
//!   the canvas asks for the next frame and polls ([`Threaded::poll`]).
//! - A full render is drawn in steps ([`Renders::refine_for`]), and a newer request stops it between
//!   two bands: one of another zoom starts over (with its preview), a pan or an edit at the same
//!   zoom carries on with the bands drawn. The desktop can't stop a render once started.
//! - A render from scratch that runs past [`PREVIEW_AFTER_MS`] gets its coarse preview from the
//!   render loop itself between two bands (the desktop has a watchdog thread for it).
//! - Images always come whole: the canvas may skip one when two arrive in a frame, so patches of
//!   an image it never showed can't be applied.
//!
//! Until the host has started the pool ([`figcraft_render::wasm_par::set_threads`]) and while the
//! loops can't start, [`Worker`] renders inline, as the single-thread build does.

use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering::SeqCst};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, TryLockError};
use std::time::Duration;

use figcraft_render::Retained;
use web_time::Instant;

use super::{Done, Inline, Job, PREVIEW_AFTER_MS, Refined, Renders, SETTLE_MS, Surround, better, preview_with};

/// One threaded worker at a time: its two loops hold pool threads for as long as it lives.
static RUNNING: AtomicBool = AtomicBool::new(false);
/// How long the page thread waits for a loop to start before it renders inline instead.
const START_MS: f64 = 2000.0;

/// `m` locked without waiting (spinning): what the page thread may do.
fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    loop {
        match m.try_lock() {
            Ok(guard) => return guard,
            Err(TryLockError::Poisoned(p)) => return PoisonError::into_inner(p),
            Err(TryLockError::WouldBlock) => std::hint::spin_loop(),
        }
    }
}

fn take<T>(slot: &Mutex<Option<T>>) -> Option<T> {
    lock(slot).take()
}

#[derive(Default)]
struct Shared {
    /// The newest request (older ones not yet taken are skipped, as on the desktop).
    job: Mutex<Option<(u64, Job)>>,
    /// Finished images, oldest first.
    done: Mutex<Vec<Done>>,
    /// The newest request refined, for the image around the view.
    around_job: Mutex<Option<(u64, Job)>>,
    /// The newest image around the view.
    around: Mutex<Option<Done>>,
    /// The newest request the render loop is done with.
    finished: AtomicU64,
    /// The newest request handed to the surround loop, and the newest it is done with.
    surround_asked: AtomicU64,
    surround_done: AtomicU64,
    /// The loops' threads, for the page thread to wake them.
    threads: Mutex<Vec<std::thread::Thread>>,
    started: AtomicUsize,
    exited: AtomicUsize,
    stop: AtomicBool,
}

impl Shared {
    fn hand(&self, d: Done) {
        lock(&self.done).push(d);
    }

    fn stopped(&self) -> bool {
        self.stop.load(SeqCst)
    }

    fn wake(&self) {
        for t in lock(&self.threads).iter() {
            t.unpark();
        }
    }

    /// A newer request within `wait` (on a pool thread, which may sleep).
    fn newer_within(&self, wait: Duration) -> Option<(u64, Job)> {
        let until = Instant::now() + wait;
        loop {
            if let Some(job) = take(&self.job) {
                return Some(job);
            }
            let left = until.saturating_duration_since(Instant::now());
            if left.is_zero() || self.stopped() {
                return None;
            }
            // `submit` unparks the loops, so the wait ends as soon as a request comes.
            std::thread::park_timeout(left);
        }
    }
}

fn ms_since(t0: Instant) -> f64 {
    t0.elapsed().as_secs_f64() * 1000.0
}

/// A loop's thread: registered for wake-ups, counted in and out.
fn run_loop(shared: Arc<Shared>, body: fn(&Shared)) {
    lock(&shared.threads).push(std::thread::current());
    shared.started.fetch_add(1, SeqCst);
    body(&shared);
    if shared.exited.fetch_add(1, SeqCst) + 1 == 2 {
        RUNNING.store(false, SeqCst);
    }
}

/// Bands of a full render on the pool: each is split over the threads, and a newer request can
/// stop the render between two (fewer parts, each walking the page's layers, against how soon a
/// zoom that goes on gets its preview).
const POOL_BANDS: u32 = 2;

fn render_loop(shared: &Shared) {
    let mut renders = Renders::default().with_max_bands(POOL_BANDS);
    // The late preview's own image, as the desktop watchdog keeps one.
    let mut late = Retained::default();
    let mut next: Option<(u64, Job)> = None;
    while !shared.stopped() {
        let Some((seq, job)) = next.take().or_else(|| take(&shared.job)) else {
            // Idle: sleep until `submit` or `Drop` unparks this thread (no polling, spec 48.2a F4).
            // A wake-up that came before the park leaves the token set, so none is lost.
            std::thread::park();
            continue;
        };
        if let Some(d) = renders.preview(&job) {
            shared.hand(Done { seq, ..d });
            // Refined only once the zoom has paused (as the browser and the desktop do).
            let wait = Duration::try_from_secs_f64(renders.full_ms_so_far() / 1000.0)
                .map_or(Duration::ZERO, |full| full.min(Duration::from_millis(SETTLE_MS)));
            if let Some(newer) = shared.newer_within(wait) {
                next = Some(newer);
                continue;
            }
        }
        let late_due = renders.wants_late_preview(&job);
        let t0 = Instant::now();
        let mut previewed = false;
        let refined = loop {
            match renders.refine_for(&job, 0.0, None) {
                Refined::Done(d) => break Some(d),
                Refined::Shown(d) => shared.hand(Done { seq, ..d }),
                Refined::More => {}
            }
            if late_due && !previewed && ms_since(t0) >= PREVIEW_AFTER_MS {
                previewed = true;
                if let Some(d) = preview_with(&job, &mut late) {
                    renders.late_preview_stayed(d.uid, d.page, d.view.clone());
                    shared.hand(Done { seq, ..d });
                }
            }
            if let Some(newer) = take(&shared.job) {
                next = Some(newer);
                break None;
            }
            if shared.stopped() {
                return;
            }
        };
        // Superseded: the newer request carries on (its own `finished` comes later).
        let Some(done) = refined else { continue };
        if let Some(d) = done {
            // Asked before the image is handed over and the request counts as done, so
            // `in_flight` holds until the surround loop is done with it.
            shared.surround_asked.store(seq, SeqCst);
            *lock(&shared.around_job) = Some((seq, job));
            shared.wake();
            shared.hand(Done { seq, ..d });
        }
        shared.finished.store(seq, SeqCst);
    }
}

fn surround_loop(shared: &Shared) {
    let mut surround = Surround::default();
    while !shared.stopped() {
        let Some((seq, job)) = take(&shared.around_job) else {
            // Idle until the render loop hands a request over (it unparks both loops).
            std::thread::park();
            continue;
        };
        if let Some(d) = surround.render(&job) {
            *lock(&shared.around) = Some(d);
        }
        shared.surround_done.store(seq, SeqCst);
    }
}

/// The page thread's side of the loops.
pub struct Threaded {
    ctx: egui::Context,
    shared: Arc<Shared>,
    submitted: u64,
}

impl Threaded {
    /// The loops, started one at a time on the pool, each running before the next is queued (a loop
    /// still queued could be taken up by a pool thread waiting inside a parallel render, which it
    /// would never leave). `None` without the pool, while another worker's loops run, or when a
    /// loop doesn't start in time.
    pub fn start(ctx: &egui::Context) -> Option<Self> {
        if figcraft_render::wasm_par::threads() == 0 || RUNNING.swap(true, SeqCst) {
            return None;
        }
        let shared = Arc::new(Shared::default());
        let loops: [fn(&Shared); 2] = [surround_loop, render_loop];
        for (i, body) in loops.into_iter().enumerate() {
            let s = shared.clone();
            figcraft_render::wasm_par::spawn(move || run_loop(s, body));
            let t0 = Instant::now();
            while shared.started.load(SeqCst) <= i {
                if ms_since(t0) > START_MS {
                    // The loops that start later see `stop` and leave; the next worker renders inline.
                    log::warn!("figcraft canvas: the render loops didn't start, rendering on the page thread");
                    shared.stop.store(true, SeqCst);
                    return None;
                }
                std::hint::spin_loop();
            }
        }
        log::info!("figcraft canvas: rendering on {} pool threads", figcraft_render::wasm_par::threads());
        Some(Self { ctx: ctx.clone(), shared, submitted: 0 })
    }

    pub fn submit(&mut self, job: Job) {
        self.submitted += 1;
        *lock(&self.shared.job) = Some((self.submitted, job));
        self.shared.wake();
    }

    pub fn in_flight(&self) -> bool {
        let s = &self.shared;
        s.finished.load(SeqCst) < self.submitted
            || !lock(&s.done).is_empty()
            || s.surround_done.load(SeqCst) < s.surround_asked.load(SeqCst)
            || lock(&s.around).is_some()
    }

    /// The best image finished since the last poll ([`better`]); while a request is in flight, the
    /// next frame polls again (a loop can't wake egui: see the module doc).
    pub fn poll(&mut self) -> Option<Done> {
        let best = std::mem::take(&mut *lock(&self.shared.done)).into_iter().fold(None, |best, d| Some(better(best, d)));
        if self.in_flight() {
            self.ctx.request_repaint();
        }
        best
    }

    pub fn surround(&mut self) -> Option<Done> {
        take(&self.shared.around)
    }
}

impl Drop for Threaded {
    fn drop(&mut self) {
        self.shared.stop.store(true, SeqCst);
        self.shared.wake();
    }
}

/// The browser's canvas worker in the threaded build: the loops on the pool once it is up, inline
/// rendering until then (or when they can't start).
pub enum Worker {
    Inline(Inline),
    Threads(Threaded),
}

impl Worker {
    pub fn new(ctx: egui::Context) -> Self {
        Self::Inline(Inline::new(ctx))
    }

    pub fn submit(&mut self, job: Job) {
        // The host starts the pool after the app: move to it at the first request that finds it up
        // with nothing left to render inline.
        if let Self::Inline(inline) = self
            && !inline.in_flight()
            && figcraft_render::wasm_par::threads() > 0
            && let Some(threaded) = Threaded::start(&inline.ctx)
        {
            *self = Self::Threads(threaded);
        }
        match self {
            Self::Inline(w) => w.submit(job),
            Self::Threads(w) => w.submit(job),
        }
    }

    pub fn in_flight(&self) -> bool {
        match self {
            Self::Inline(w) => w.in_flight(),
            Self::Threads(w) => w.in_flight(),
        }
    }

    pub fn surround(&mut self) -> Option<Done> {
        match self {
            Self::Inline(w) => w.surround(),
            Self::Threads(w) => w.surround(),
        }
    }

    /// Only inline renders hand over patches; the loops' images come whole.
    pub fn texture_holds(&mut self, frame: Option<u64>) {
        if let Self::Inline(w) = self {
            w.texture_holds(frame);
        }
    }

    pub fn poll(&mut self) -> Option<Done> {
        match self {
            Self::Inline(w) => w.poll(),
            Self::Threads(w) => w.poll(),
        }
    }
}
