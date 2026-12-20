import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AutoRolloverCoordinator,
  type AutoRolloverDeps,
  type AutoRolloverSnapshot,
} from "./auto-rollover.js";
import { AUTO_ROLLOVER_DEFAULTS, type AutoRolloverConfig } from "./failover/failover-policy.js";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });

const DEFAULT_CONFIG: AutoRolloverConfig = { ...AUTO_ROLLOVER_DEFAULTS };

interface Harness {
  coordinator: AutoRolloverCoordinator;
  config: AutoRolloverConfig;
  snapshot: AutoRolloverSnapshot | null;
  rollovers: Array<{ agentId: string; reason: string }>;
  nudges: string[];
}

function harness(overrides?: {
  config?: Partial<AutoRolloverConfig>;
  snapshot?: Partial<AutoRolloverSnapshot> | null;
}): Harness {
  const h: Harness = {
    coordinator: null as unknown as AutoRolloverCoordinator,
    config: { ...DEFAULT_CONFIG, ...overrides?.config },
    snapshot: {
      idle: true,
      lastTurnEndedAtMs: 0,
      contextUsedTokens: 150_000,
      contextWindowTokens: 200_000,
      ledgerFresh: true,
      autoRolloverState: null,
      turnsSinceAutoRollover: null,
      ...overrides?.snapshot,
    },
    rollovers: [],
    nudges: [],
  };
  const deps: AutoRolloverDeps = {
    logger: { warn: () => undefined },
    resolveConfig: async () => h.config,
    snapshot: async () => h.snapshot,
    rollover: async (agentId, reason) => {
      h.rollovers.push({ agentId, reason });
    },
    nudgeLedger: async (agentId) => {
      h.nudges.push(agentId);
    },
  };
  h.coordinator = new AutoRolloverCoordinator(deps);
  return h;
}

describe("AutoRolloverCoordinator", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe("trigger 1 — usage limit", () => {
    it("rolls over when enabled and onUsageLimit is on", async () => {
      const h = harness();
      await expect(h.coordinator.onUsageLimit("a")).resolves.toBe(true);
      expect(h.rollovers).toEqual([{ agentId: "a", reason: "usage_limit" }]);
    });

    it("does nothing when the feature is off", async () => {
      const h = harness({ config: { enabled: false } });
      await expect(h.coordinator.onUsageLimit("a")).resolves.toBe(false);
      expect(h.rollovers).toEqual([]);
    });

    it("does nothing when onUsageLimit is off (trigger 1 only)", async () => {
      const h = harness({ config: { onUsageLimit: false } });
      await expect(h.coordinator.onUsageLimit("a")).resolves.toBe(false);
      expect(h.rollovers).toEqual([]);
    });
  });

  describe("trigger 2 — idle with a large context", () => {
    it("rolls over after idleMinutes when every gate holds", async () => {
      const h = harness();
      await h.coordinator.onTurnEnded("a", 0);
      expect(h.rollovers).toEqual([]);
      await vi.advanceTimersByTimeAsync(DEFAULT_CONFIG.idleMinutes * 60_000);
      expect(h.rollovers).toEqual([{ agentId: "a", reason: "idle_context" }]);
    });

    it("does not roll over while the context is under the threshold", async () => {
      const h = harness({ snapshot: { contextUsedTokens: 60_000 } });
      await h.coordinator.onTurnEnded("a", 0);
      await vi.advanceTimersByTimeAsync(DEFAULT_CONFIG.idleMinutes * 60_000);
      expect(h.rollovers).toEqual([]);
    });

    it("does not roll over when the agent is not idle", async () => {
      const h = harness({ snapshot: { idle: false } });
      await h.coordinator.onTurnEnded("a", 0);
      await vi.advanceTimersByTimeAsync(DEFAULT_CONFIG.idleMinutes * 60_000);
      expect(h.rollovers).toEqual([]);
    });

    it("does not roll over while the ledger is stale — the chip takes over (A49.11)", async () => {
      const h = harness({ snapshot: { ledgerFresh: false } });
      await h.coordinator.onTurnEnded("a", 0);
      await vi.advanceTimersByTimeAsync(DEFAULT_CONFIG.idleMinutes * 60_000);
      expect(h.rollovers).toEqual([]);
      expect(await h.coordinator.shouldShowManualChip("a")).toBe(true);
    });

    it("respects the 24-hour immunity window (A49.7)", async () => {
      const h = harness({
        snapshot: {
          autoRolloverState: { lastAutoRolloverAtMs: -60_000, seq: 5 },
          turnsSinceAutoRollover: 1,
        },
      });
      await h.coordinator.onTurnEnded("a", 0);
      await vi.advanceTimersByTimeAsync(DEFAULT_CONFIG.idleMinutes * 60_000);
      expect(h.rollovers).toEqual([]);
    });

    it("ends the immunity early once ≥ 10 new user turns happened (A49.7)", async () => {
      const h = harness({
        snapshot: {
          autoRolloverState: { lastAutoRolloverAtMs: -60_000, seq: 5 },
          turnsSinceAutoRollover: 10,
        },
      });
      await h.coordinator.onTurnEnded("a", 0);
      await vi.advanceTimersByTimeAsync(DEFAULT_CONFIG.idleMinutes * 60_000);
      expect(h.rollovers).toEqual([{ agentId: "a", reason: "idle_context" }]);
    });

    it("drops the immunity after 24 hours even with no new turns", async () => {
      const h = harness({
        snapshot: {
          autoRolloverState: { lastAutoRolloverAtMs: -25 * 60 * 60 * 1000, seq: 5 },
          turnsSinceAutoRollover: 0,
        },
      });
      await h.coordinator.onTurnEnded("a", 0);
      await vi.advanceTimersByTimeAsync(DEFAULT_CONFIG.idleMinutes * 60_000);
      expect(h.rollovers).toEqual([{ agentId: "a", reason: "idle_context" }]);
    });
  });

  describe("warm-cache ledger nudge (A49.10)", () => {
    it("nudges once when the context is large and the ledger is stale", async () => {
      const h = harness({ snapshot: { ledgerFresh: false } });
      await h.coordinator.onTurnEnded("a", 0);
      expect(h.nudges).toEqual(["a"]);
    });

    it("does not re-nudge on the next stale turn end in the same episode", async () => {
      const h = harness({ snapshot: { ledgerFresh: false } });
      await h.coordinator.onTurnEnded("a", 0);
      await h.coordinator.onTurnEnded("a", 1);
      expect(h.nudges).toEqual(["a"]);
    });

    it("nudges again after the ledger became fresh and went stale again", async () => {
      const h = harness({ snapshot: { ledgerFresh: false } });
      await h.coordinator.onTurnEnded("a", 0);
      h.snapshot = { ...h.snapshot!, ledgerFresh: true };
      await h.coordinator.onTurnEnded("a", 1);
      h.snapshot = { ...h.snapshot!, ledgerFresh: false };
      await h.coordinator.onTurnEnded("a", 2);
      expect(h.nudges).toEqual(["a", "a"]);
    });

    it("does not nudge when the context is under the threshold", async () => {
      const h = harness({ snapshot: { ledgerFresh: false, contextUsedTokens: 10_000 } });
      await h.coordinator.onTurnEnded("a", 0);
      expect(h.nudges).toEqual([]);
    });

    it("does not arm trigger 2 when the feature is off", async () => {
      const h = harness({ config: { enabled: false } });
      await h.coordinator.onTurnEnded("a", 0);
      await vi.advanceTimersByTimeAsync(DEFAULT_CONFIG.idleMinutes * 60_000);
      expect(h.rollovers).toEqual([]);
      expect(h.nudges).toEqual([]);
    });
  });

  it("a turn start postpones the idle evaluation", async () => {
    const h = harness();
    await h.coordinator.onTurnEnded("a", 0);
    h.coordinator.onTurnStarted("a");
    await vi.advanceTimersByTimeAsync(DEFAULT_CONFIG.idleMinutes * 60_000 * 2);
    expect(h.rollovers).toEqual([]);
  });

  it("forget drops the timer and the nudge state", async () => {
    const h = harness({ snapshot: { ledgerFresh: false } });
    await h.coordinator.onTurnEnded("a", 0);
    h.coordinator.forget("a");
    await vi.advanceTimersByTimeAsync(DEFAULT_CONFIG.idleMinutes * 60_000);
    expect(h.rollovers).toEqual([]);
  });
});
