//! The CPU and memory the engine may take from the machine (spec 48 §48.2a): at most half the
//! cores (at least 2), at low priority, at most two pages rendering at once, and memory handed
//! back to the system once a document closes.

use std::sync::{Condvar, Mutex, Once};

/// Pages that may render at the same time across every open document (§48.2a F5).
const RENDER_SLOTS: usize = 2;

/// Threads the engine's parallel work may use: half the cores, at least 2 (§48.2a F1).
pub fn engine_threads() -> usize {
    let cores = std::thread::available_parallelism().map_or(2, std::num::NonZeroUsize::get);
    (cores / 2).max(2)
}

/// Size FigCraft's thread pools and make their threads low priority. Runs once, before the first
/// document or agent session starts, so no pool exists yet.
pub fn init() {
    static INIT: Once = Once::new();
    INIT.call_once(|| {
        let threads = engine_threads();
        // Bands of one render.
        figcraft_render::configure_band_pool(threads, lower_this_thread);
        // Blurs of large pixmaps run on rayon's global pool.
        let _ = rayon::ThreadPoolBuilder::new()
            .num_threads(threads)
            .thread_name(|i| format!("figcraft-rayon-{i}"))
            .start_handler(|_| lower_this_thread())
            .build_global();
    });
}

/// Lower the calling thread's priority: utility QoS on macOS (it still runs on the performance
/// cores, unlike background QoS, which keeps a large import on the efficiency cores), nice 10 on
/// Linux (per thread there). Windows: unchanged.
pub fn lower_this_thread() {
    #[cfg(target_vendor = "apple")]
    // SAFETY: sets the calling thread's own QoS class; no pointers are passed.
    unsafe {
        libc::pthread_set_qos_class_self_np(libc::qos_class_t::QOS_CLASS_UTILITY, 0);
    }
    #[cfg(target_os = "linux")]
    // SAFETY: `gettid` and `setpriority` on the calling thread's own id; no pointers are passed.
    unsafe {
        let tid = libc::gettid();
        libc::setpriority(libc::PRIO_PROCESS, tid as libc::id_t, 10);
    }
}

/// Hand memory freed by the engine back to the system (a closed document's, §48.2a F2).
///
/// mimalloc keeps freed pages in the heap of the thread that allocated them, so every render-pool
/// thread collects too: without that, the idle render threads kept about 250 MB after a large
/// file's previews. The system allocator is asked to return every zone's free pages.
pub fn release_memory() {
    #[cfg(feature = "mimalloc")]
    {
        // The pools must exist as `init` makes them (a broadcast would make a default global pool).
        init();
        collect_this_thread();
        figcraft_render::on_band_threads(collect_this_thread);
        if rayon::current_thread_index().is_none() {
            rayon::broadcast(|_| collect_this_thread());
        }
    }
    #[cfg(all(not(feature = "mimalloc"), target_vendor = "apple"))]
    // SAFETY: a null zone means every zone; libmalloc takes its own locks.
    unsafe {
        malloc_zone_pressure_relief(std::ptr::null_mut(), 0);
    }
    #[cfg(all(not(feature = "mimalloc"), target_os = "linux", target_env = "gnu"))]
    // SAFETY: glibc's malloc_trim takes its own arena locks.
    unsafe {
        libc::malloc_trim(0);
    }
}

#[cfg(feature = "mimalloc")]
fn collect_this_thread() {
    // SAFETY: mimalloc's own collection entry point; it takes no pointers.
    unsafe { libmimalloc_sys::mi_collect(true) };
}

#[cfg(all(not(feature = "mimalloc"), target_vendor = "apple"))]
unsafe extern "C" {
    /// libmalloc: hand free pages of every zone back to the OS (`goal` 0: as much as possible).
    fn malloc_zone_pressure_relief(zone: *mut std::ffi::c_void, goal: usize) -> usize;
}

static SLOTS: Mutex<usize> = Mutex::new(0);
static SLOT_FREED: Condvar = Condvar::new();

/// A turn to render one page; at most [`RENDER_SLOTS`] are held at once, process-wide.
pub struct RenderSlot(());

impl RenderSlot {
    pub fn take() -> Self {
        let mut held = SLOTS.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        while *held >= RENDER_SLOTS {
            held = SLOT_FREED.wait(held).unwrap_or_else(std::sync::PoisonError::into_inner);
        }
        *held += 1;
        Self(())
    }
}

impl Drop for RenderSlot {
    fn drop(&mut self) {
        let mut held = SLOTS.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        *held = held.saturating_sub(1);
        SLOT_FREED.notify_one();
    }
}
