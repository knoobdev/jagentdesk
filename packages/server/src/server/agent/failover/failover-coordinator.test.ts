import pino from "pino";
import { describe, expect, it } from "vitest";
import type { UsageLimitNotice } from "../agent-sdk-types.js";
import { FailoverCoordinator } from "./failover-coordinator.js";
import type { FailoverConfig, ProviderModelRef } from "./failover-policy.js";

const USAGE_LIMIT = "You've hit your usage limit. Try again at 9:00 PM.";

function harness(config: FailoverConfig) {
  const switches: Array<{ agentId: string; target: ProviderModelRef }> = [];
  const resends: Array<{ agentId: string; prompt: unknown }> = [];
  const notices: UsageLimitNotice[] = [];
  const notifications: Array<{ agentId: string; outcome: unknown }> = [];
  let now = 1_000_000;
  const coordinator = new FailoverCoordinator({
    resolveConfig: async () => config,
    listEnabledProviders: () => ["claude", "codex", "opencode"],
    isExhausted: () => false,
    switchProvider: async (agentId, target) => {
      switches.push({ agentId, target });
      return { model: target.model };
    },
    resend: async (agentId, prompt) => {
      resends.push({ agentId, prompt });
    },
    readLastUserMessage: async () => "from the timeline",
    appendUsageLimitNotice: async (_agentId, notice) => {
      notices.push(notice);
    },
    notify: (agentId, outcome) => {
      notifications.push({ agentId, outcome });
    },
    logger: pino({ level: "silent" }),
    now: () => now,
  });
  return {
    coordinator,
    switches,
    resends,
    notices,
    notifications,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

const enabled: FailoverConfig = { enabled: true, order: [{ provider: "codex", model: null }] };

describe("FailoverCoordinator", () => {
  it("switches along the order and resends the failed turn's exact prompt", async () => {
    const h = harness(enabled);
    h.coordinator.rememberPrompt("a", "turn three");
    const result = await h.coordinator.handleTurnFailure({
      agentId: "a",
      provider: "claude",
      error: USAGE_LIMIT,
    });
    expect(result).toBe("failover");
    expect(h.switches).toEqual([{ agentId: "a", target: { provider: "codex", model: null } }]);
    expect(h.resends).toEqual([{ agentId: "a", prompt: "turn three" }]);
  });

  it("ignores network, auth and tool failures", async () => {
    const h = harness(enabled);
    for (const error of ["fetch failed: ECONNRESET", "401 Unauthorized", "Edit failed"]) {
      expect(
        await h.coordinator.handleTurnFailure({ agentId: "a", provider: "claude", error }),
      ).toBe("ignored");
    }
    expect(h.switches).toEqual([]);
    expect(h.notices).toEqual([]);
  });

  it("fails over at most once per turn: a limit on the resend leaves a notice", async () => {
    const h = harness({
      enabled: true,
      order: [
        { provider: "codex", model: null },
        { provider: "opencode", model: null },
      ],
    });
    await h.coordinator.handleTurnFailure({ agentId: "a", provider: "claude", error: USAGE_LIMIT });
    const second = await h.coordinator.handleTurnFailure({
      agentId: "a",
      provider: "codex",
      error: USAGE_LIMIT,
    });
    expect(second).toEqual({
      kind: "notice",
      reason: "repeat",
      suggestion: { provider: "opencode", model: null },
    });
    expect(h.switches).toHaveLength(1);
    expect(h.notices[0]).toEqual({
      provider: "codex",
      failover: "repeat",
      suggestion: { provider: "opencode", model: null },
    });
  });

  it("caps automatic failovers at three an hour per agent", async () => {
    const h = harness(enabled);
    for (let index = 0; index < 3; index += 1) {
      await h.coordinator.handleTurnFailure({
        agentId: "a",
        provider: "claude",
        error: USAGE_LIMIT,
      });
      h.coordinator.settleTurn("a");
      h.advance(60_000);
    }
    expect(
      await h.coordinator.handleTurnFailure({
        agentId: "a",
        provider: "claude",
        error: USAGE_LIMIT,
      }),
    ).toEqual({
      kind: "notice",
      reason: "capped",
      suggestion: { provider: "codex", model: null },
    });
    expect(h.notices.at(-1)?.failover).toBe("capped");
    h.advance(60 * 60 * 1000);
    expect(
      await h.coordinator.handleTurnFailure({
        agentId: "a",
        provider: "claude",
        error: USAGE_LIMIT,
      }),
    ).toBe("failover");
  });

  it("with failover off, leaves the suggestion to the caller instead of a waiting push (spec 49 §5)", async () => {
    const h = harness({ enabled: false, order: [] });
    expect(
      await h.coordinator.handleTurnFailure({
        agentId: "a",
        provider: "claude",
        error: USAGE_LIMIT,
      }),
    ).toEqual({
      kind: "notice",
      reason: "off",
      suggestion: { provider: "codex", model: null },
    });
    // The coordinator must not push "waiting" itself: the caller only knows after the
    // auto rollover ran whether the agent is stuck (spec 49 §5), and the feed keeps one
    // unread failover push per agent.
    expect(h.notifications).toEqual([]);
    expect(h.notices[0]).toEqual({
      provider: "claude",
      failover: "off",
      suggestion: { provider: "codex", model: null },
    });
    await h.coordinator.continueWith("a", { provider: "codex", model: null });
    expect(h.resends).toEqual([{ agentId: "a", prompt: "from the timeline" }]);
  });

  it("notifies a switched failover with the target provider and model (spec 40 §4)", async () => {
    const h = harness({ enabled: true, order: [{ provider: "codex", model: "gpt-5" }] });
    await h.coordinator.handleTurnFailure({ agentId: "a", provider: "claude", error: USAGE_LIMIT });
    expect(h.notifications).toEqual([
      {
        agentId: "a",
        outcome: {
          kind: "switched",
          fromProvider: "claude",
          toProvider: "codex",
          model: "gpt-5",
        },
      },
    ]);
  });

  it("leaves the waiting push to the caller: a notice only returns the suggestion (spec 49 §5)", async () => {
    const h = harness({ enabled: false, order: [] });
    expect(
      await h.coordinator.handleTurnFailure({
        agentId: "a",
        provider: "claude",
        error: USAGE_LIMIT,
      }),
    ).toEqual({
      kind: "notice",
      reason: "off",
      suggestion: { provider: "codex", model: null },
    });
    // The caller pushes "waiting" only when the auto rollover did not take over; pushing
    // it here would be false by the time it is read and would swallow the "rolled over"
    // push in the feed (one unread failover push per agent).
    expect(h.notifications).toEqual([]);
  });

  it("returns the exhausted notice with its suggestion for the caller to push (spec 49 §5)", async () => {
    const h = harness({
      enabled: true,
      order: [{ provider: "codex", model: null }],
    });
    expect(
      await h.coordinator.handleTurnFailure({
        agentId: "a",
        provider: "codex",
        error: USAGE_LIMIT,
      }),
    ).toEqual({
      kind: "notice",
      reason: "exhausted",
      suggestion: { provider: "claude", model: null },
    });
    // The order ran out, so the caller pushes "no provider left" even though another
    // provider could take over — and the coordinator pushes nothing itself.
    expect(h.notifications).toEqual([]);
  });
});

describe("FailoverCoordinator network retry", () => {
  it("resends a turn that ended on a network error, twice at most, and starts over after a good turn", async () => {
    const previous = process.env.JAGENTDESK_NETWORK_RETRY_DELAYS_MS;
    process.env.JAGENTDESK_NETWORK_RETRY_DELAYS_MS = "5,5";
    try {
      const h = harness({ enabled: false, order: [] } as never);
      const fail = () =>
        h.coordinator.handleTurnFailure({
          agentId: "a",
          provider: "claude",
          error: "network error: connection reset",
        });
      const wait = () => new Promise((resolve) => setTimeout(resolve, 30));
      h.coordinator.rememberPrompt("a", "do the thing");
      expect(await fail()).toBe("ignored");
      await wait();
      expect(h.resends).toEqual([{ agentId: "a", prompt: "do the thing" }]);
      await fail();
      await wait();
      expect(h.resends).toHaveLength(2);
      // A third failure in a row is left alone.
      await fail();
      await wait();
      expect(h.resends).toHaveLength(2);
      // After a turn that ended well the count starts over.
      h.coordinator.settleTurn("a");
      await fail();
      await wait();
      expect(h.resends).toHaveLength(3);
      // A message sent while a retry waits replaces it.
      h.coordinator.settleTurn("a");
      await fail();
      h.coordinator.rememberPrompt("a", "something newer");
      await wait();
      expect(h.resends).toHaveLength(3);
    } finally {
      if (previous === undefined) delete process.env.JAGENTDESK_NETWORK_RETRY_DELAYS_MS;
      else process.env.JAGENTDESK_NETWORK_RETRY_DELAYS_MS = previous;
    }
  });
});
