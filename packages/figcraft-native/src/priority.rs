//! The engine's threads run below the daemon's own (spec 48.2a: FigCraft must not make the host
//! busy). A document thread lowers itself when it starts; the threads it creates (the render band
//! pool, save and copy encoders) inherit its priority on macOS and Linux. Windows keeps the
//! default priority.

/// Lowers the calling thread: macOS QoS `utility` (Apple's class for long work the user is told
/// about, like an import; it still runs on the performance cores, `background` would not), Linux
/// nice 10.
pub fn lower_this_thread() {
    #[cfg(target_os = "macos")]
    // SAFETY: sets the calling thread's own QoS class; no pointers, no shared state.
    unsafe {
        libc::pthread_set_qos_class_self_np(libc::qos_class_t::QOS_CLASS_UTILITY, 0);
    }
    #[cfg(target_os = "linux")]
    // SAFETY: gettid has no arguments; setpriority on our own thread id only changes its nice value.
    unsafe {
        let tid = libc::syscall(libc::SYS_gettid) as libc::id_t;
        libc::setpriority(libc::PRIO_PROCESS, tid, 10);
    }
}

#[cfg(target_os = "macos")]
unsafe extern "C" {
    /// libmalloc: hand free pages of every zone back to the OS (`goal` 0: as much as possible).
    fn malloc_zone_pressure_relief(zone: *mut std::ffi::c_void, goal: usize) -> usize;
}

/// Returns memory the allocator keeps after documents closed (spec 48.2a: back to idle).
pub fn release_memory() {
    #[cfg(target_os = "macos")]
    // SAFETY: a null zone means every zone; libmalloc takes its own locks.
    unsafe {
        malloc_zone_pressure_relief(std::ptr::null_mut(), 0);
    }
    #[cfg(all(target_os = "linux", target_env = "gnu"))]
    // SAFETY: glibc's malloc_trim takes its own arena locks.
    unsafe {
        libc::malloc_trim(0);
    }
}
