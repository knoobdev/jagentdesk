import { z } from "zod";

export const ProviderModelRefSchema = z.object({
  provider: z.string(),
  model: z.string().nullable(),
});

export const FailoverConfigSchema = z.object({
  enabled: z.boolean(),
  order: z.array(ProviderModelRefSchema),
});

export const CrossProviderChildrenConfigSchema = z.object({
  enabled: z.boolean(),
  allowed: z.array(ProviderModelRefSchema),
});

export type ProviderModelRef = z.infer<typeof ProviderModelRefSchema>;
export type FailoverConfig = z.infer<typeof FailoverConfigSchema>;
export type CrossProviderChildrenConfig = z.infer<typeof CrossProviderChildrenConfigSchema>;

/** Spec 49 §6: roll over to a fresh session to save quota instead of paying a cold cache. */
export const AutoRolloverConfigSchema = z.object({
  enabled: z.boolean(),
  /** Trigger 1: roll over immediately when the usage limit hits and failover did not take over. */
  onUsageLimit: z.boolean(),
  /** Trigger 2: idle minutes before "idle with a large context" is evaluated. */
  idleMinutes: z.number().int().positive(),
  /** Trigger 2: context threshold as % of the model's window. */
  contextPct: z.number().int().min(1).max(100),
});
export type AutoRolloverConfig = z.infer<typeof AutoRolloverConfigSchema>;

/** Per-agent overrides; an absent key falls back to the host setting. */
export const AgentContinuityOverridesSchema = z.object({
  failover: FailoverConfigSchema.nullable().optional(),
  crossProviderChildren: CrossProviderChildrenConfigSchema.nullable().optional(),
  /** Spec 49 §6: per-agent auto-rollover override; an absent key falls back to the host setting. */
  autoRollover: AutoRolloverConfigSchema.nullable().optional(),
});
export type AgentContinuityOverrides = z.infer<typeof AgentContinuityOverridesSchema>;

export const FAILOVER_DISABLED: FailoverConfig = { enabled: false, order: [] };
export const CROSS_PROVIDER_CHILDREN_DISABLED: CrossProviderChildrenConfig = {
  enabled: false,
  allowed: [],
};

/** Spec 49 §6 defaults. */
export const AUTO_ROLLOVER_DEFAULTS: AutoRolloverConfig = {
  enabled: true,
  onUsageLimit: true,
  idleMinutes: 10,
  contextPct: 60,
};

/** Why a session was rolled over away from (spec 49 §3). */
export const RolledOverSessionReasonSchema = z.enum(["usage_limit", "idle_context"]);
export type RolledOverSessionReason = z.infer<typeof RolledOverSessionReasonSchema>;

/**
 * A native session the daemon rolled over away from (spec 49 §3). Kept for lookup only —
 * demand paging reads its timeline window and "Reopen previous session" resumes it;
 * nothing resumes a rolled-over session automatically.
 */
export const RolledOverSessionSchema = z.object({
  sessionId: z.string(),
  at: z.string(),
  atMs: z.number().int(),
  reason: RolledOverSessionReasonSchema,
  /** Timeline seq window the rolled-over native session covered: [seqFrom, seqTo). */
  seqFrom: z.number().int(),
  seqTo: z.number().int(),
  /**
   * The native persistence handle of the session, captured when it was rolled over —
   * "Reopen previous session" (A49.12) resumes from it. Providers that can resume from
   * the session id alone work without it; the reopen then falls back to a handoff.
   */
  persistence: z
    .object({
      provider: z.string(),
      sessionId: z.string(),
      nativeHandle: z.any().optional(),
      metadata: z.record(z.string(), z.any()).optional(),
    })
    .optional(),
});
export type RolledOverSession = z.infer<typeof RolledOverSessionSchema>;

/** Immunity bookkeeping for trigger 2 (spec 49 §4): 24 h or ≥ 10 new turns, whichever first. */
export const AutoRolloverStateSchema = z.object({
  lastAutoRolloverAtMs: z.number().int(),
  /** Timeline seq of the rollover row; the turn count baseline for the new session. */
  seq: z.number().int(),
});
export type AutoRolloverState = z.infer<typeof AutoRolloverStateSchema>;

export const AUTO_ROLLOVER_IMMUNITY_MS = 24 * 60 * 60 * 1000;
/** New turns (user-initiated) after which trigger 2's immunity ends early. */
export const AUTO_ROLLOVER_IMMUNITY_TURNS = 10;

export const FAILOVERS_PER_HOUR = 3;
const HOUR_MS = 60 * 60 * 1000;

/** At most {@link FAILOVERS_PER_HOUR} automatic failovers per agent in any rolling hour. */
export class FailoverRateLimiter {
  private readonly history = new Map<string, number[]>();

  constructor(private readonly limit = FAILOVERS_PER_HOUR) {}

  canFailover(agentId: string, now: number): boolean {
    return this.recent(agentId, now).length < this.limit;
  }

  record(agentId: string, now: number): void {
    this.history.set(agentId, [...this.recent(agentId, now), now]);
  }

  private recent(agentId: string, now: number): number[] {
    return (this.history.get(agentId) ?? []).filter((at) => now - at < HOUR_MS);
  }
}

/**
 * The first entry in `order` that is not the provider that just hit its limit, is enabled on
 * this host, and is not itself out of quota according to Usage.
 */
export function pickFailoverTarget(input: {
  order: readonly ProviderModelRef[];
  currentProvider: string;
  isAvailable: (provider: string) => boolean;
  isExhausted: (provider: string) => boolean;
}): ProviderModelRef | null {
  return (
    input.order.find(
      (entry) =>
        entry.provider !== input.currentProvider &&
        input.isAvailable(entry.provider) &&
        !input.isExhausted(entry.provider),
    ) ?? null
  );
}
