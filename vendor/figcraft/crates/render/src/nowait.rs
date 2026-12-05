//! JAgentDesk (ADR-0088): the locks of caches that canvas renders on Web Workers share with the
//! browser's page thread (the threaded wasm build). The page thread may not wait:
//! `memory.atomic.wait32`, which std's `Mutex`/`RwLock` fall back to after a short spin, traps
//! there and takes the editor down. In that build these spin on `try_lock` instead (the caches are
//! held for a lookup, an insert or a face load); everywhere else they are std's own locks.

#[cfg(not(all(target_arch = "wasm32", target_feature = "atomics")))]
use std::sync::PoisonError;
use std::sync::{Mutex, MutexGuard, RwLock, RwLockReadGuard, RwLockWriteGuard};

#[cfg(all(target_arch = "wasm32", target_feature = "atomics"))]
fn spin<G>(mut attempt: impl FnMut() -> std::sync::TryLockResult<G>) -> G {
    loop {
        match attempt() {
            Ok(guard) => return guard,
            Err(std::sync::TryLockError::Poisoned(p)) => return p.into_inner(),
            Err(std::sync::TryLockError::WouldBlock) => std::hint::spin_loop(),
        }
    }
}

/// `m.lock()`, recovering from a poisoned lock.
pub(crate) fn lock<T: ?Sized>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    #[cfg(all(target_arch = "wasm32", target_feature = "atomics"))]
    return spin(|| m.try_lock());
    #[cfg(not(all(target_arch = "wasm32", target_feature = "atomics")))]
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// `l.read()`, recovering from a poisoned lock.
#[allow(dead_code)]
pub(crate) fn read<T: ?Sized>(l: &RwLock<T>) -> RwLockReadGuard<'_, T> {
    #[cfg(all(target_arch = "wasm32", target_feature = "atomics"))]
    return spin(|| l.try_read());
    #[cfg(not(all(target_arch = "wasm32", target_feature = "atomics")))]
    l.read().unwrap_or_else(PoisonError::into_inner)
}

/// `l.write()`, recovering from a poisoned lock.
#[allow(dead_code)]
pub(crate) fn write<T: ?Sized>(l: &RwLock<T>) -> RwLockWriteGuard<'_, T> {
    #[cfg(all(target_arch = "wasm32", target_feature = "atomics"))]
    return spin(|| l.try_write());
    #[cfg(not(all(target_arch = "wasm32", target_feature = "atomics")))]
    l.write().unwrap_or_else(PoisonError::into_inner)
}
