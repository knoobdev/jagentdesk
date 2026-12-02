// Spec 47.1 "sleep when unused": a parked agentic tab nobody uses for 5 minutes gives its renderer
// process back. The window decides when (packages/app/src/desktop/browser/tab-sleep.ts); main
// refuses while the tab holds something a reload would lose, and keeps the scroll position for
// the guest that replaces it.

/** Why a tab must stay awake. */
export type BrowserTabSleepRefusal =
  | "not-found"
  | "gone"
  | "dialog"
  | "audible"
  | "devtools"
  | "download"
  | "screencast";

export type BrowserTabSleepPreparation =
  | { ok: true; url: string; title: string }
  | { ok: false; reason: BrowserTabSleepRefusal };

export interface SleepableBrowserGuest {
  readonly id: number;
  isDestroyed(): boolean;
  getURL(): string;
  getTitle(): string;
  isCurrentlyAudible(): boolean;
  isDevToolsOpened(): boolean;
  executeJavaScriptInIsolatedWorld(
    worldId: number,
    scripts: Array<{ code: string }>,
  ): Promise<unknown>;
}

export interface BrowserTabSleepBusyState {
  /** An alert/confirm/prompt waiting for an answer (ADR-0025): a reload would cancel it. */
  pendingDialog: boolean;
  /** A download started by this tab that has not finished. */
  downloading: boolean;
  /** A phone or the web app is watching the tab (spec 04 §27f). */
  screencast: boolean;
}

interface ScrollPosition {
  x: number;
  y: number;
}

// A world of our own: reading or restoring the scroll position never runs in the page's world,
// so the page cannot observe it (agentic-browser.md "Identity").
const SLEEP_ISOLATED_WORLD_ID = 1_047;
const SCRIPT_TIMEOUT_MS = 1_500;
const READ_SCROLL_SCRIPT = "({ x: window.scrollX, y: window.scrollY })";

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(resolve, ms, undefined);
  });
  return Promise.race([promise.catch(() => undefined), timeout]).finally(() => {
    clearTimeout(timer);
  });
}

function readScrollPosition(value: unknown): ScrollPosition | null {
  if (typeof value !== "object" || value === null) return null;
  const { x, y } = value as { x?: unknown; y?: unknown };
  if (typeof x !== "number" || typeof y !== "number") return null;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (x === 0 && y === 0) return null;
  return { x: Math.round(x), y: Math.round(y) };
}

export class BrowserTabSleepState {
  private readonly scrollByBrowserId = new Map<string, ScrollPosition>();

  /**
   * Checks the tab can sleep and remembers its scroll position. The caller destroys the guest
   * only after `ok: true`.
   */
  async prepare(
    browserId: string,
    guest: SleepableBrowserGuest | null,
    busy: BrowserTabSleepBusyState,
  ): Promise<BrowserTabSleepPreparation> {
    if (!guest) return { ok: false, reason: "not-found" };
    if (guest.isDestroyed()) return { ok: false, reason: "gone" };
    const refusal = this.refusal(guest, busy);
    if (refusal) return { ok: false, reason: refusal };
    const scroll = readScrollPosition(
      await withTimeout(
        guest.executeJavaScriptInIsolatedWorld(SLEEP_ISOLATED_WORLD_ID, [
          { code: READ_SCROLL_SCRIPT },
        ]),
        SCRIPT_TIMEOUT_MS,
      ),
    );
    // The guest can die or open a dialog while the script runs.
    if (guest.isDestroyed()) return { ok: false, reason: "gone" };
    const lateRefusal = this.refusal(guest, busy);
    if (lateRefusal) return { ok: false, reason: lateRefusal };
    if (scroll) this.scrollByBrowserId.set(browserId, scroll);
    else this.scrollByBrowserId.delete(browserId);
    return { ok: true, url: guest.getURL(), title: guest.getTitle() };
  }

  /** Puts the woken guest back where the sleeping one was scrolled. Runs once per sleep. */
  async restore(browserId: string, guest: SleepableBrowserGuest | null): Promise<boolean> {
    const scroll = this.scrollByBrowserId.get(browserId);
    if (!scroll || !guest || guest.isDestroyed()) return false;
    this.scrollByBrowserId.delete(browserId);
    const code = `window.scrollTo(${scroll.x}, ${scroll.y}); true`;
    const result = await withTimeout(
      guest.executeJavaScriptInIsolatedWorld(SLEEP_ISOLATED_WORLD_ID, [{ code }]),
      SCRIPT_TIMEOUT_MS,
    );
    return result === true;
  }

  forget(browserId: string): void {
    this.scrollByBrowserId.delete(browserId);
  }

  private refusal(
    guest: SleepableBrowserGuest,
    busy: BrowserTabSleepBusyState,
  ): BrowserTabSleepRefusal | null {
    if (busy.pendingDialog) return "dialog";
    if (busy.downloading) return "download";
    if (busy.screencast) return "screencast";
    if (guest.isCurrentlyAudible()) return "audible";
    if (guest.isDevToolsOpened()) return "devtools";
    return null;
  }
}

interface DownloadItemLike {
  once(event: "done", listener: () => void): unknown;
}

interface DownloadSessionLike {
  on(
    event: "will-download",
    listener: (event: unknown, item: DownloadItemLike, contents: { id: number } | null) => void,
  ): unknown;
}

/** Counts unfinished downloads per guest, for every session a guest uses. */
export class GuestDownloadTracker {
  private readonly watchedSessions = new WeakSet<object>();
  private readonly activeByContentsId = new Map<number, number>();

  watch(session: DownloadSessionLike): void {
    if (this.watchedSessions.has(session)) return;
    this.watchedSessions.add(session);
    session.on("will-download", (_event, item, contents) => {
      if (!contents) return;
      const contentsId = contents.id;
      this.activeByContentsId.set(contentsId, (this.activeByContentsId.get(contentsId) ?? 0) + 1);
      item.once("done", () => {
        const remaining = (this.activeByContentsId.get(contentsId) ?? 1) - 1;
        if (remaining > 0) this.activeByContentsId.set(contentsId, remaining);
        else this.activeByContentsId.delete(contentsId);
      });
    });
  }

  isDownloading(contentsId: number): boolean {
    return (this.activeByContentsId.get(contentsId) ?? 0) > 0;
  }
}
