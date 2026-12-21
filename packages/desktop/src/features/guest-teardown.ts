/**
 * Teardown safety for guest webContents (agentic-browser webviews and their popups).
 *
 * When a guest is destroyed (tab closed, webview remounted, the app window's renderer
 * reloading or dying), Electron's debugger rejects its pending `sendCommand` promises
 * ("target closed while handling command") and emits `detach`. The rejections' promise
 * continuations run in the microtask checkpoint that closes that native event, while the
 * guest is being torn down and `isDestroyed()` still returns false. A continuation that
 * calls back into the guest from there (`loadURL` did, in the user's crashes) hits a
 * CHECK in the main process: SIGTRAP on CrBrowserMain, and the whole app is gone.
 *
 * So: a `detach` with reason "target closed" or `destroyed` marks the guest gone, and
 * code that touches a guest after an await goes through {@link isGuestGone} or
 * {@link runWhenGuestSettled}.
 *
 * Detaching proactively: Electron leaves a `webContents.debugger` client registered with
 * content even after the wrapper is destroyed (`~Debugger()` never detaches, see upstream
 * electron/electron#53376). When the guest then goes away while sessions are still attached,
 * the next CDP notification or teardown force-detach dispatches into freed memory and the
 * whole app dies with SIGSEGV on CrBrowserMain (EXC_BAD_ACCESS at 0x10 — the beta.1 crashes).
 * So `watchGuestTeardown` detaches the debugger itself, on the internal `will-destroy` event
 * (fires at the start of the wrapper's Destroy(), while the guest and its agent hosts are
 * still alive) and again on `destroyed` as a fallback.
 */

interface TeardownDebugger {
  isAttached(): boolean;
  detach(): void;
  on(event: "detach", listener: (event: unknown, reason: string) => void): unknown;
}

export interface TeardownWatchable {
  isDestroyed(): boolean;
  // Loose `string` on purpose: the internal `will-destroy` event (used below) is not in
  // Electron's per-event typings, and a literal would not typecheck against them.
  once(event: string, listener: () => void): unknown;
  readonly debugger: TeardownDebugger;
}

const goneGuests = new WeakSet<object>();
const watchedGuests = new WeakSet<object>();

/** Electron's reasons for a debugger losing its target for good. */
const TARGET_CLOSED_MESSAGES = ["target closed while handling command", "No target available"];

/** Watch a guest for teardown. Idempotent. */
export function watchGuestTeardown(contents: TeardownWatchable): void {
  if (watchedGuests.has(contents)) {
    return;
  }
  watchedGuests.add(contents);
  // Detach while the guest and its DevTools agent hosts are still alive: an explicitly
  // detached client is unregistered from content, so the wrapper's later destruction
  // cannot leave a dangling client behind (electron/electron#53376).
  contents.once("will-destroy", () => {
    detachGuestDebugger(contents);
  });
  contents.debugger.on("detach", (_event, reason) => {
    // Electron's only reason is "target closed" (the guest is going away, or the
    // debugger was detached explicitly, which only the two handlers below do).
    if (reason === "target closed") {
      goneGuests.add(contents);
    }
  });
  contents.once("destroyed", () => {
    detachGuestDebugger(contents);
    goneGuests.add(contents);
  });
}

/** Detach the guest's debugger without ever letting teardown throw. */
function detachGuestDebugger(contents: TeardownWatchable): void {
  try {
    if (contents.debugger.isAttached()) {
      contents.debugger.detach();
    }
  } catch {
    // The guest is going away regardless; teardown must never crash the main process.
  }
}

/** True once the guest is being torn down or is destroyed: do not call into it. */
export function isGuestGone(contents: { isDestroyed(): boolean }): boolean {
  return goneGuests.has(contents) || contents.isDestroyed();
}

/** A CDP error meaning the debugger's target is gone for good. */
export function isTargetClosedError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return TARGET_CLOSED_MESSAGES.some((text) => message.includes(text));
}

/** A CDP error meaning the renderer died while the command was in flight. */
export function isTargetCrashedError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("Target crashed");
}

export class GuestGoneError extends Error {
  constructor() {
    super("Browser tab was closed");
    this.name = "GuestGoneError";
  }
}

/**
 * Run `task` on a later macrotask, and only if the guest is still alive then. A promise
 * continuation may be running inside the guest's teardown, where calling into the guest
 * crashes the main process; by the next macrotask the teardown has finished and
 * `isDestroyed()` tells the truth.
 */
export function runWhenGuestSettled(contents: { isDestroyed(): boolean }, task: () => void): void {
  setImmediate(() => {
    if (!isGuestGone(contents)) {
      task();
    }
  });
}

/** Promise form of {@link runWhenGuestSettled}: rejects with {@link GuestGoneError} if the guest went away. */
export function whenGuestSettled<T>(
  contents: { isDestroyed(): boolean },
  task: () => T | Promise<T>,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    setImmediate(() => {
      if (isGuestGone(contents)) {
        reject(new GuestGoneError());
        return;
      }
      try {
        resolve(task());
      } catch (error) {
        reject(error);
      }
    });
  });
}
