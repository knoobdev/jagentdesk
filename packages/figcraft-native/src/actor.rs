//! One engine `Session` (or MCP server) per OS thread.
//!
//! The engine's `Session` is not `Send` (it holds plug-in hosts and live-session links), and an
//! open document of a large Figma file takes seconds to render and minutes to encode. So every
//! open document lives on a thread of its own: calls are queued to it and answer through a
//! JavaScript promise settled from that thread. The daemon's event loop never waits, and none of
//! libuv's four pool threads (shared with `fs`, `dns` and `crypto`) is held by a render.

use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::Mutex;
use std::sync::mpsc::{Sender, channel};

use napi::bindgen_prelude::*;

pub type Job<S> = Box<dyn FnOnce(&mut S) + Send + 'static>;

/// Engine work recurses through deep layer trees (nested auto layout, boolean groups): give the
/// thread the room FigCraft's own render threads get, and more for import.
const STACK_BYTES: usize = 256 << 20;

pub struct Actor<S: 'static> {
    tx: Mutex<Option<Sender<Job<S>>>>,
}

impl<S: 'static> Actor<S> {
    pub fn spawn(name: &str, make: impl FnOnce() -> S + Send + 'static) -> Result<Self> {
        let (tx, rx) = channel::<Job<S>>();
        crate::budget::init();
        std::thread::Builder::new()
            .name(name.into())
            .stack_size(STACK_BYTES)
            .spawn(move || {
                // Engine work is background work (spec 48 §48.2a F1); threads it starts inherit this.
                crate::budget::lower_this_thread();
                crate::offline::ensure();
                let mut state = make();
                for job in rx {
                    job(&mut state);
                }
                // The channel closed (`close`, or the JS object was collected): the document is
                // dropped here, on its own thread, and its memory goes back to the system (F2).
                drop(state);
                crate::budget::release_memory();
            })
            .map_err(|e| Error::from_reason(format!("couldn't start the FigCraft engine thread: {e}")))?;
        Ok(Self { tx: Mutex::new(Some(tx)) })
    }

    pub fn send(&self, job: Job<S>) -> Result<()> {
        let guard = self.tx.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let tx = guard.as_ref().ok_or_else(|| Error::from_reason("this FigCraft document is closed"))?;
        tx.send(job).map_err(|_| Error::from_reason("this FigCraft document is closed"))
    }

    /// A sender for work that finishes elsewhere and reports back to this thread (a background
    /// encode marking the document saved).
    pub fn sender(&self) -> Option<Sender<Job<S>>> {
        self.tx.lock().unwrap_or_else(std::sync::PoisonError::into_inner).clone()
    }

    /// Stop taking calls; queued ones still run, then the thread drops the session and ends.
    pub fn close(&self) {
        self.tx.lock().unwrap_or_else(std::sync::PoisonError::into_inner).take();
    }

    pub fn is_closed(&self) -> bool {
        self.tx.lock().unwrap_or_else(std::sync::PoisonError::into_inner).is_none()
    }

    /// Run `work` on the session's thread and settle the returned promise with `to_js` of its
    /// result (converted on the JavaScript thread). A panic in the engine rejects the promise; the
    /// thread keeps serving.
    pub fn run<'env, R, D>(
        &self,
        env: &'env Env,
        work: impl FnOnce(&mut S) -> std::result::Result<R, String> + Send + 'static,
        to_js: impl FnOnce(Env, R) -> Result<D> + Send + 'static,
    ) -> Result<Object<'env>>
    where
        R: Send + 'static,
        D: ToNapiValue + 'static,
    {
        let (deferred, promise) = env.create_deferred()?;
        self.send(Box::new(move |state: &mut S| {
            let result = catch_unwind(AssertUnwindSafe(|| work(state))).unwrap_or_else(|p| Err(panic_message(p.as_ref())));
            match result {
                Ok(value) => deferred.resolve(move |env| to_js(env, value)),
                Err(message) => deferred.reject(Error::from_reason(message)),
            }
        }))?;
        Ok(promise)
    }
}

pub fn panic_message(payload: &(dyn std::any::Any + Send)) -> String {
    let what = payload.downcast_ref::<&str>().map(ToString::to_string).or_else(|| payload.downcast_ref::<String>().cloned());
    format!("FigCraft failed: {}", what.unwrap_or_else(|| "internal error".into()))
}
