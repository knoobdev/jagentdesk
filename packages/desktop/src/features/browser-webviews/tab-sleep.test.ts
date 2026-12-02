import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import {
  BrowserTabSleepState,
  GuestDownloadTracker,
  type BrowserTabSleepBusyState,
  type SleepableBrowserGuest,
} from "./tab-sleep";

const IDLE: BrowserTabSleepBusyState = {
  pendingDialog: false,
  downloading: false,
  screencast: false,
};

function fakeGuest(overrides: Partial<SleepableBrowserGuest> = {}) {
  const scripts: string[] = [];
  const guest: SleepableBrowserGuest & { scripts: string[] } = {
    id: 7,
    scripts,
    isDestroyed: () => false,
    getURL: () => "https://example.test/page",
    getTitle: () => "Page",
    isCurrentlyAudible: () => false,
    isDevToolsOpened: () => false,
    executeJavaScriptInIsolatedWorld: async (_worldId, [script]) => {
      scripts.push(script!.code);
      if (script!.code.includes("scrollX")) return { x: 0, y: 1_240 };
      return true;
    },
    ...overrides,
  };
  return guest;
}

describe("BrowserTabSleepState (spec 47.1)", () => {
  it("lets an idle tab sleep and puts its woken guest back at the same scroll position", async () => {
    const state = new BrowserTabSleepState();
    const sleeping = fakeGuest();
    await expect(state.prepare("b1", sleeping, IDLE)).resolves.toEqual({
      ok: true,
      url: "https://example.test/page",
      title: "Page",
    });

    const woken = fakeGuest();
    await expect(state.restore("b1", woken)).resolves.toBe(true);
    expect(woken.scripts).toEqual(["window.scrollTo(0, 1240); true"]);
    // Once per sleep.
    await expect(state.restore("b1", fakeGuest())).resolves.toBe(false);
  });

  it("reads and restores the scroll in an isolated world, never the page's", async () => {
    const worlds: number[] = [];
    const guest = fakeGuest({
      executeJavaScriptInIsolatedWorld: async (worldId) => {
        worlds.push(worldId);
        return { x: 0, y: 10 };
      },
    });
    const state = new BrowserTabSleepState();
    await state.prepare("b1", guest, IDLE);
    await state.restore("b1", guest);
    expect(worlds).toHaveLength(2);
    expect(worlds.every((worldId) => worldId > 0)).toBe(true);
  });

  it.each([
    ["dialog", { ...IDLE, pendingDialog: true }, {}],
    ["download", { ...IDLE, downloading: true }, {}],
    ["screencast", { ...IDLE, screencast: true }, {}],
    ["audible", IDLE, { isCurrentlyAudible: () => true }],
    ["devtools", IDLE, { isDevToolsOpened: () => true }],
    ["gone", IDLE, { isDestroyed: () => true }],
  ] as const)("refuses while the tab has %s", async (reason, busy, overrides) => {
    const state = new BrowserTabSleepState();
    await expect(state.prepare("b1", fakeGuest(overrides), busy)).resolves.toEqual({
      ok: false,
      reason,
    });
  });

  it("refuses a tab main does not know", async () => {
    await expect(new BrowserTabSleepState().prepare("b1", null, IDLE)).resolves.toEqual({
      ok: false,
      reason: "not-found",
    });
  });

  it("refuses when a dialog opens while the scroll is read", async () => {
    let dialog = false;
    const guest = fakeGuest({
      executeJavaScriptInIsolatedWorld: async () => {
        dialog = true;
        return { x: 0, y: 0 };
      },
    });
    const busy = {
      get pendingDialog() {
        return dialog;
      },
      downloading: false,
      screencast: false,
    };
    await expect(new BrowserTabSleepState().prepare("b1", guest, busy)).resolves.toEqual({
      ok: false,
      reason: "dialog",
    });
  });

  it("does not wait forever on a page that never answers", async () => {
    vi.useFakeTimers();
    try {
      const guest = fakeGuest({ executeJavaScriptInIsolatedWorld: () => new Promise(() => {}) });
      const prepared = new BrowserTabSleepState().prepare("b1", guest, IDLE);
      await vi.advanceTimersByTimeAsync(2_000);
      await expect(prepared).resolves.toEqual({
        ok: true,
        url: "https://example.test/page",
        title: "Page",
      });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("GuestDownloadTracker", () => {
  it("counts a guest's unfinished downloads per session, watching each session once", () => {
    const tracker = new GuestDownloadTracker();
    const session = new EventEmitter();
    tracker.watch(session as never);
    tracker.watch(session as never);
    expect(session.listenerCount("will-download")).toBe(1);

    const first = new EventEmitter();
    const second = new EventEmitter();
    session.emit("will-download", {}, first, { id: 7 });
    session.emit("will-download", {}, second, { id: 7 });
    expect(tracker.isDownloading(7)).toBe(true);
    first.emit("done");
    expect(tracker.isDownloading(7)).toBe(true);
    second.emit("done");
    expect(tracker.isDownloading(7)).toBe(false);
    expect(tracker.isDownloading(8)).toBe(false);
  });
});
