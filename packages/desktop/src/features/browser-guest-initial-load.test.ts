import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import type { IdentityOutcome } from "./browser-stealth.js";
import { watchGuestTeardown } from "./guest-teardown.js";

vi.mock("electron-log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const {
  IDENTITY_LOAD_TIMEOUT_MS,
  MAX_HELD_LOAD_RESTARTS,
  RENDERER_EXIT_SETTLE_MS,
  loadHeldGuestUrlAfterIdentity,
} = await import("./browser-guest-initial-load.js");

const URL = "https://example.com/";

class FakeGuestDebugger extends EventEmitter {
  public attached = false;

  public isAttached(): boolean {
    return this.attached;
  }

  public attach(): void {
    this.attached = true;
  }

  public detach(): void {
    if (!this.attached) {
      return;
    }
    this.attached = false;
    this.emit("detach", {}, "target closed");
  }
}

class FakeGuest extends EventEmitter {
  public readonly id = 7;
  public readonly debugger = new FakeGuestDebugger();
  public readonly loads: string[] = [];
  public destroyed = false;
  public crashed = false;
  /** Next loads: the renderer exits while the load runs (Chromium rejects it with ERR_FAILED). */
  public killRendererOnLoad = 0;
  /** Next loads fail with this error while the renderer stays alive. */
  public readonly failingLoads: string[] = [];
  /** Report the renderer gone only after the failed load (seen with Electron's event order). */
  public reportExitLate = false;

  public constructor() {
    super();
    watchGuestTeardown(this);
  }

  public isDestroyed(): boolean {
    return this.destroyed;
  }

  public isCrashed(): boolean {
    return this.crashed;
  }

  public async loadURL(url: string): Promise<void> {
    this.loads.push(url);
    // A navigation starts a renderer for a crashed guest.
    this.crashed = false;
    if (this.killRendererOnLoad > 0) {
      this.killRendererOnLoad -= 1;
      if (this.reportExitLate) {
        setTimeout(() => (this.crashed = true), 50);
      } else {
        this.crashed = true;
      }
      throw new Error(`ERR_FAILED (-2) loading '${url}'`);
    }
    const failure = this.failingLoads.shift();
    if (failure) {
      throw new Error(`${failure} loading '${url}'`);
    }
  }

  /** Electron's navigationHistory, fed by loadURL (every load adds an entry here). */
  public readonly navigationHistory = {
    length: () => this.loads.length,
    getEntryAtIndex: (index: number) => ({ url: this.loads[index] ?? "" }),
    removeEntryAtIndex: (index: number) => {
      if (index >= this.loads.length - 1) return false;
      this.loads.splice(index, 1);
      return true;
    },
  };

  public closeTarget(): void {
    this.debugger.attached = false;
    this.debugger.emit("detach", {}, "target closed");
  }
}

function deferred(): {
  promise: Promise<IdentityOutcome>;
  resolve: (outcome: IdentityOutcome) => void;
} {
  let resolve: (outcome: IdentityOutcome) => void = () => undefined;
  const promise = new Promise<IdentityOutcome>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const settle = async (ms = 0) => {
  await new Promise<void>((resolve) => setTimeout(resolve, ms));
  await new Promise<void>((resolve) => setImmediate(resolve));
};

function hold(
  guest: FakeGuest,
  identity: Promise<IdentityOutcome>,
  options: { protectedIdentity?: boolean; timeoutMs?: number } = {},
): void {
  loadHeldGuestUrlAfterIdentity({
    contents: guest,
    initialUrl: URL,
    identity,
    identityProtected: () => options.protectedIdentity ?? true,
    timeoutMs: options.timeoutMs ?? 10_000,
  });
}

describe("loadHeldGuestUrlAfterIdentity", () => {
  it("loads the held URL once the identity is applied", async () => {
    const guest = new FakeGuest();
    const identity = deferred();
    hold(guest, identity.promise);
    await settle();
    expect(guest.loads).toEqual([]);

    identity.resolve("applied");
    await settle();

    expect(guest.loads).toEqual([URL]);
  });

  it("never touches a guest whose target closed while the identity was pending", async () => {
    const guest = new FakeGuest();
    const identity = deferred();
    hold(guest, identity.promise);

    // The user's crash: the target closes, the apply settles in the same microtask
    // checkpoint, and isDestroyed() is still false.
    guest.closeTarget();
    identity.resolve("failed");
    await settle();

    expect(guest.isDestroyed()).toBe(false);
    expect(guest.loads).toEqual([]);
  });

  it("does not load a closed guest", async () => {
    const guest = new FakeGuest();
    hold(guest, Promise.resolve("closed"));
    await settle();
    expect(guest.loads).toEqual([]);
  });

  it("keeps the URL held when a protected identity could not be applied", async () => {
    const guest = new FakeGuest();
    hold(guest, Promise.resolve("unavailable"));
    await settle();
    expect(guest.loads).toEqual([]);
  });

  it("loads with the session identity when no profile is active", async () => {
    const guest = new FakeGuest();
    hold(guest, Promise.resolve("unavailable"), { protectedIdentity: false });
    await settle();
    expect(guest.loads).toEqual([URL]);
  });

  it("loads after the timeout without a profile, once", async () => {
    const guest = new FakeGuest();
    const identity = deferred();
    hold(guest, identity.promise, { protectedIdentity: false, timeoutMs: 5 });
    await settle(20);
    expect(guest.loads).toEqual([URL]);

    identity.resolve("applied");
    await settle();
    expect(guest.loads).toEqual([URL]);
  });

  it("holds past the timeout with a profile and loads when the identity lands", async () => {
    const guest = new FakeGuest();
    const identity = deferred();
    hold(guest, identity.promise, { timeoutMs: 5 });
    await settle(20);
    expect(guest.loads).toEqual([]);

    identity.resolve("applied");
    await settle();
    expect(guest.loads).toEqual([URL]);
  });

  it("marks the tab not responding at the timeout and clears it when the identity lands", async () => {
    const guest = new FakeGuest();
    const identity = deferred();
    const states: boolean[] = [];
    loadHeldGuestUrlAfterIdentity({
      contents: guest,
      initialUrl: URL,
      identity: identity.promise,
      identityProtected: () => true,
      setNotResponding: (notResponding) => states.push(notResponding),
      timeoutMs: 5,
    });
    await settle(20);
    expect(states).toEqual([true]);
    expect(guest.loads).toEqual([]);

    identity.resolve("applied");
    await settle();
    expect(states).toEqual([true, false]);
    expect(guest.loads).toEqual([URL]);
  });

  it("drops the blank page that started the guest's renderer from its history", async () => {
    const guest = new FakeGuest();
    // browser-stealth.ts loaded about:blank to give the held guest a renderer.
    await guest.loadURL("about:blank");
    hold(guest, Promise.resolve("applied"));
    await settle();
    await settle();
    expect(guest.loads).toEqual([URL]);
  });

  it("keeps a history that does not start with that blank page", async () => {
    const guest = new FakeGuest();
    hold(guest, Promise.resolve("applied"));
    await settle();
    await settle();
    expect(guest.loads).toEqual([URL]);
  });

  // Spec 04 §27d.3 / A4.27e.4: the renderer is killed after the identity was applied, while the
  // held first URL loads. The tab stayed on the blank renderer-start page for good.
  describe("renderer exit during the held first load", () => {
    function holdWithReapply(
      guest: FakeGuest,
      outcomes: IdentityOutcome[],
      options: { protectedIdentity?: boolean } = {},
    ): { reapplies: () => number } {
      let reapplies = 0;
      loadHeldGuestUrlAfterIdentity({
        contents: guest,
        initialUrl: URL,
        identity: Promise.resolve("applied"),
        identityProtected: () => options.protectedIdentity ?? true,
        reapplyIdentity: async () => {
          const outcome = outcomes[reapplies] ?? "applied";
          reapplies += 1;
          // browser-stealth.ts starts a renderer with the blank page before applying.
          if (outcome === "applied") guest.crashed = false;
          return outcome;
        },
        timeoutMs: 10_000,
      });
      return { reapplies: () => reapplies };
    }

    it("re-applies the identity and loads the held URL again", async () => {
      const guest = new FakeGuest();
      guest.killRendererOnLoad = 1;
      const run = holdWithReapply(guest, ["applied"]);
      await settle();
      await settle();
      await settle();
      expect(run.reapplies()).toBe(1);
      expect(guest.loads.at(-1)).toBe(URL);
      expect(guest.isCrashed()).toBe(false);
    });

    it("waits for a renderer exit reported after the failed load", async () => {
      const guest = new FakeGuest();
      guest.killRendererOnLoad = 1;
      guest.reportExitLate = true;
      const run = holdWithReapply(guest, ["applied"]);
      await settle();
      await settle();
      expect(run.reapplies()).toBe(0);
      await settle(RENDERER_EXIT_SETTLE_MS + 50);
      await settle();
      await settle();
      expect(run.reapplies()).toBe(1);
      expect(guest.loads.at(-1)).toBe(URL);
    });

    it("does not reload after a failed load whose renderer is alive (error page)", async () => {
      const guest = new FakeGuest();
      guest.failingLoads.push("ERR_CONNECTION_REFUSED (-102)");
      const run = holdWithReapply(guest, ["applied"]);
      await settle(RENDERER_EXIT_SETTLE_MS + 50);
      await settle();
      expect(run.reapplies()).toBe(0);
      expect(guest.loads).toEqual([URL]);
    });

    it("keeps the URL held when the identity cannot be applied again", async () => {
      const guest = new FakeGuest();
      guest.killRendererOnLoad = 1;
      const run = holdWithReapply(guest, ["unavailable"]);
      await settle();
      await settle();
      await settle();
      expect(run.reapplies()).toBe(1);
      expect(guest.loads).toEqual([URL]);
    });

    it("stops when the guest closed during the re-apply", async () => {
      const guest = new FakeGuest();
      guest.killRendererOnLoad = 1;
      const run = holdWithReapply(guest, ["closed"]);
      await settle();
      await settle();
      await settle();
      expect(run.reapplies()).toBe(1);
      expect(guest.loads).toEqual([URL]);
    });

    it("gives up after a bounded number of restarts", async () => {
      const guest = new FakeGuest();
      guest.killRendererOnLoad = 10;
      const run = holdWithReapply(guest, []);
      for (let i = 0; i < 12; i += 1) await settle();
      expect(run.reapplies()).toBe(MAX_HELD_LOAD_RESTARTS);
      expect(MAX_HELD_LOAD_RESTARTS).toBe(2);
      expect(guest.loads).toEqual([URL, URL, URL]);
    });

    it("does nothing extra without a re-apply hook", async () => {
      const guest = new FakeGuest();
      guest.killRendererOnLoad = 1;
      hold(guest, Promise.resolve("applied"));
      await settle();
      await settle();
      expect(guest.loads).toEqual([URL]);
    });
  });

  it("waits 10 s by default (spec 04 §27d.3)", () => {
    expect(IDENTITY_LOAD_TIMEOUT_MS).toBe(10_000);
  });
});
