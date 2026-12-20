import type {
  AutoRolloverConfig,
  AutoRolloverState,
  RolledOverSessionReason,
} from "./failover/failover-policy.js";
import {
  AUTO_ROLLOVER_IMMUNITY_MS,
  AUTO_ROLLOVER_IMMUNITY_TURNS,
} from "./failover/failover-policy.js";

/**
 * Everything trigger 2 needs to decide (spec 49 §2, §4). Server-only; the coordinator
 * never calls the model — every field is read from state the daemon already has.
 */
export interface AutoRolloverSnapshot {
  /** No turn in flight, no queued/background work, and the agent is open. */
  idle: boolean;
  /** Epoch ms the last turn ended at; null when the agent has not run in this process. */
  lastTurnEndedAtMs: number | null;
  /** Context tokens the provider reported for the last turn; null when unknown. */
  contextUsedTokens: number | null;
  /** The current model's context window; null when unknown. */
  contextWindowTokens: number | null;
  /** Spec 49 §4 gate: the ledger is at or after the last turn that used a tool. */
  ledgerFresh: boolean;
  /** Immunity bookkeeping written by the last auto rollover, if any. */
  autoRolloverState: AutoRolloverState | null;
  /** User-initiated turns since the last auto rollover; null when there was none. */
  turnsSinceAutoRollover: number | null;
}

export interface AutoRolloverDeps {
  logger: {
    warn: (entry: Record<string, unknown>, message: string) => void;
  };
  resolveConfig(agentId: string): Promise<AutoRolloverConfig>;
  /** null when the agent is unknown or closed — evaluation then does nothing. */
  snapshot(agentId: string): Promise<AutoRolloverSnapshot | null>;
  /** Performs the rollover itself (spec 49 §3): fresh session + handoff, 0 model calls. */
  rollover(agentId: string, reason: RolledOverSessionReason): Promise<void>;
  /** Sends the warm-cache ledger nudge as one visible turn (spec 49 §3). */
  nudgeLedger(agentId: string): Promise<void>;
}

/**
 * Spec 49: roll over to a fresh session to save quota. Two triggers, evaluated in order:
 *
 * 1. usage limit + failover did not take over + `onUsageLimit` → roll over now;
 * 2. idle for `idleMinutes` + context over `contextPct`% of the window + the ledger is
 *    fresh → roll over quietly.
 *
 * The coordinator owns only timing and gates; the mechanism (handoff, session switch,
 * timeline rows, immunity bookkeeping) lives in AgentManager.
 */
export class AutoRolloverCoordinator {
  private readonly idleTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /**
   * Agents already nudged in the current large-context episode (spec 49 §3, A49.10):
   * one nudge per episode; the flag clears once the ledger is fresh again. Without it a
   * nudge turn that fails to update the ledger would re-nudge forever.
   */
  private readonly nudged = new Set<string>();

  constructor(private readonly deps: AutoRolloverDeps) {}

  /**
   * Trigger 1 (spec 49 §4): the usage limit hit and failover did not take over.
   * Returns whether a rollover actually happened (config could be off).
   */
  async onUsageLimit(agentId: string): Promise<boolean> {
    const config = await this.deps.resolveConfig(agentId);
    if (!config.enabled || !config.onUsageLimit) return false;
    await this.deps.rollover(agentId, "usage_limit");
    return true;
  }

  /**
   * A turn ended. Sends the warm-cache ledger nudge when the context is large and the
   * ledger is stale (A49.10), then arms trigger 2's evaluation for `idleMinutes` later.
   */
  async onTurnEnded(agentId: string, now = Date.now()): Promise<void> {
    this.clearIdleTimer(agentId);
    const config = await this.deps.resolveConfig(agentId);
    if (!config.enabled) return;
    const snapshot = await this.deps.snapshot(agentId);
    if (!snapshot) return;
    if (snapshot.ledgerFresh) {
      // The ledger caught up: the episode is over, a later stale episode may nudge again.
      this.nudged.delete(agentId);
    }
    if (!this.isContextOverThreshold(snapshot, config)) {
      // Context under the threshold (or unknown): the episode is over, a later large
      // context may nudge again.
      this.nudged.delete(agentId);
      return;
    }
    if (!snapshot.ledgerFresh && !this.nudged.has(agentId)) {
      this.nudged.add(agentId);
      try {
        await this.deps.nudgeLedger(agentId);
      } catch (error) {
        this.nudged.delete(agentId);
        this.deps.logger.warn({ err: error, agentId }, "Warm-cache ledger nudge failed");
      }
    }
    this.armIdleTimer(agentId, config.idleMinutes, now);
  }

  /** A turn started: the agent is busy again, so trigger 2's evaluation is postponed. */
  onTurnStarted(agentId: string): void {
    this.clearIdleTimer(agentId);
  }

  /** The agent closed or was forgotten: drop its timer and nudge state. */
  forget(agentId: string): void {
    this.clearIdleTimer(agentId);
    this.nudged.delete(agentId);
  }

  /**
   * Trigger 2's evaluation. Runs `idleMinutes` after a turn ends; safe to call any time
   * (config reload, tests). Rolls over only when every gate in spec 49 §4 holds.
   */
  async evaluateIdle(agentId: string, now = Date.now()): Promise<void> {
    this.clearIdleTimer(agentId);
    const config = await this.deps.resolveConfig(agentId);
    if (!config.enabled) return;
    const snapshot = await this.deps.snapshot(agentId);
    if (!snapshot || !snapshot.idle) return;
    if (
      snapshot.lastTurnEndedAtMs != null &&
      now - snapshot.lastTurnEndedAtMs < config.idleMinutes * 60_000
    ) {
      // Not idle for long enough yet (e.g. an explicit re-evaluation right after a turn).
      return;
    }
    if (!this.isContextOverThreshold(snapshot, config)) return;
    if (this.isImmune(snapshot, now)) return;
    // A49.11: after the warm-cache nudge the ledger is still stale — the daemon must not
    // gamble the unrecorded state away. The composer surfaces the manual chip instead.
    if (!snapshot.ledgerFresh) return;
    await this.deps.rollover(agentId, "idle_context");
  }

  /** True when the composer should show the "Context is large — Roll over?" chip (A49.11). */
  async shouldShowManualChip(agentId: string, now = Date.now()): Promise<boolean> {
    const config = await this.deps.resolveConfig(agentId);
    if (!config.enabled) return false;
    const snapshot = await this.deps.snapshot(agentId);
    if (!snapshot || !snapshot.idle) return false;
    if (!this.isContextOverThreshold(snapshot, config)) return false;
    if (this.isImmune(snapshot, now)) return false;
    return !snapshot.ledgerFresh;
  }

  private isContextOverThreshold(snapshot: AutoRolloverSnapshot, config: AutoRolloverConfig) {
    const { contextUsedTokens, contextWindowTokens } = snapshot;
    if (contextUsedTokens == null || contextWindowTokens == null || contextWindowTokens <= 0)
      return false;
    return contextUsedTokens * 100 > contextWindowTokens * config.contextPct;
  }

  /** Spec 49 §4: 24 h from the rollover or until ≥ 10 new user turns, whichever first. */
  private isImmune(snapshot: AutoRolloverSnapshot, now: number) {
    const state = snapshot.autoRolloverState;
    if (!state) return false;
    if (now - state.lastAutoRolloverAtMs >= AUTO_ROLLOVER_IMMUNITY_MS) return false;
    return (snapshot.turnsSinceAutoRollover ?? 0) < AUTO_ROLLOVER_IMMUNITY_TURNS;
  }

  private armIdleTimer(agentId: string, idleMinutes: number, now: number) {
    this.clearIdleTimer(agentId);
    const timer = setTimeout(() => {
      this.idleTimers.delete(agentId);
      void this.evaluateIdle(agentId, now + idleMinutes * 60_000).catch((error: unknown) =>
        this.deps.logger.warn({ err: error, agentId }, "Auto-rollover idle evaluation failed"),
      );
    }, idleMinutes * 60_000);
    timer.unref?.();
    this.idleTimers.set(agentId, timer);
  }

  private clearIdleTimer(agentId: string) {
    const timer = this.idleTimers.get(agentId);
    if (!timer) return;
    clearTimeout(timer);
    this.idleTimers.delete(agentId);
  }
}
