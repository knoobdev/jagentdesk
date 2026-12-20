import type { Logger } from "pino";
import type { AgentPromptInput, UsageLimitNotice } from "../agent-sdk-types.js";
import {
  FailoverRateLimiter,
  pickFailoverTarget,
  type FailoverConfig,
  type ProviderModelRef,
} from "./failover-policy.js";
import { classifyTurnFailure, type TurnFailureInput } from "./turn-failure-classification.js";

export interface FailoverCoordinatorDeps {
  /** The agent's override, else the host setting. */
  resolveConfig: (agentId: string) => Promise<FailoverConfig>;
  /** Providers enabled on this host, in host order. */
  listEnabledProviders: () => string[];
  /** True when Usage reports the provider out of quota. */
  isExhausted: (provider: string) => boolean;
  /** Spec 40 §3 switch with reason "failover"; a running turn is interrupted. */
  switchProvider: (agentId: string, target: ProviderModelRef) => Promise<SwitchedProvider>;
  /** Starts a turn with the failed turn's message on the agent's current provider. */
  resend: (agentId: string, prompt: AgentPromptInput) => Promise<void>;
  /** The last user message of the agent, used when the daemon restarted since the turn. */
  readLastUserMessage: (agentId: string) => Promise<string | null>;
  appendUsageLimitNotice: (agentId: string, notice: UsageLimitNotice) => Promise<void>;
  /** Push/OS notification of what the usage limit led to (spec 40 §4, spec 49 §5). */
  notify: (agentId: string, outcome: FailoverAttentionOutcome) => void;
  logger: Logger;
  now?: () => number;
}

export function networkRetryDelays(env: NodeJS.ProcessEnv = process.env): number[] {
  const raw = env.JAGENTDESK_NETWORK_RETRY_DELAYS_MS ?? "30000,120000";
  return raw
    .split(",")
    .map((part) => Number(part.trim()))
    .filter((value) => Number.isFinite(value) && value > 0);
}

export interface SwitchedProvider {
  /** The model the agent runs on after the switch, when known. */
  model: string | null;
}

/** Provider ids; the daemon turns them into labels for the notification. */
export type FailoverOutcome =
  | { kind: "switched"; fromProvider: string; toProvider: string; model: string | null }
  | { kind: "waiting"; fromProvider: string; nextProvider: string }
  | { kind: "no_provider_left"; fromProvider: string }
  | { kind: "rolled_over"; fromProvider: string }
  | {
      kind: "notice";
      reason: "off" | "repeat" | "exhausted" | "capped";
      /** The provider a "Continue with …" would move to; null when nothing qualifies. */
      suggestion: ProviderModelRef | null;
    };

/** The outcomes that reach the attention/push path; a notice is resolved by the caller. */
export type FailoverAttentionOutcome = Exclude<FailoverOutcome, { kind: "notice" }>;

export interface TurnFailureEvent extends TurnFailureInput {
  agentId: string;
  provider: string;
}

/**
 * Spec 40 §4. A usage-limit failure moves the agent in place to the next usable entry of its
 * failover order and resends the failed turn's message, at most once per turn and three times an
 * hour per agent. When failover is off or used up, the daemon appends a usage-limit row the app
 * renders with "Continue with …".
 */
export class FailoverCoordinator {
  private readonly limiter = new FailoverRateLimiter();
  private readonly lastPrompts = new Map<string, AgentPromptInput>();
  /** Agents whose current turn is a failover resend; a second limit in it does not fail over. */
  private readonly resending = new Set<string>();
  private readonly networkRetries = new Map<
    string,
    { attempts: number; timer?: ReturnType<typeof setTimeout> }
  >();

  constructor(private readonly deps: FailoverCoordinatorDeps) {}

  rememberPrompt(agentId: string, prompt: AgentPromptInput): void {
    this.lastPrompts.set(agentId, prompt);
    // A message sent while a retry was waiting replaces it: the newer message is what runs.
    this.cancelNetworkRetryTimer(agentId);
  }

  /** A turn of the agent ended without failing; it is no longer a resend. */
  settleTurn(agentId: string): void {
    this.resending.delete(agentId);
    this.cancelNetworkRetryTimer(agentId);
    this.networkRetries.delete(agentId);
  }

  forget(agentId: string): void {
    this.lastPrompts.delete(agentId);
    this.resending.delete(agentId);
    this.cancelNetworkRetryTimer(agentId);
    this.networkRetries.delete(agentId);
  }

  private cancelNetworkRetryTimer(agentId: string): void {
    const state = this.networkRetries.get(agentId);
    if (state?.timer) clearTimeout(state.timer);
    if (state) state.timer = undefined;
  }

  /**
   * A turn that ended on a network error is sent again by the daemon, for any provider: after a
   * short wait, then a longer one, and then no more (`JAGENTDESK_NETWORK_RETRY_DELAYS_MS`, default
   * "30000,120000"; "0" turns it off). Before this a turn lost to a dropped connection stayed
   * failed until the person came back and sent the message again. The count starts over when a
   * turn ends without failing.
   */
  private scheduleNetworkRetry(agentId: string): void {
    const delays = networkRetryDelays();
    const state = this.networkRetries.get(agentId) ?? { attempts: 0 };
    this.networkRetries.set(agentId, state);
    if (state.attempts >= delays.length) {
      this.deps.logger.info({ agentId, attempts: state.attempts }, "network_retry_gave_up");
      return;
    }
    const delayMs = delays[state.attempts]!;
    state.attempts += 1;
    const attempt = state.attempts;
    this.cancelNetworkRetryTimer(agentId);
    state.timer = setTimeout(() => {
      state.timer = undefined;
      void (async () => {
        const prompt =
          this.lastPrompts.get(agentId) ?? (await this.deps.readLastUserMessage(agentId));
        if (!prompt) return;
        this.deps.logger.info({ agentId, attempt }, "network_retry_resend");
        await this.deps.resend(agentId, prompt);
      })().catch((error) =>
        this.deps.logger.warn({ agentId, err: String(error) }, "network_retry_failed"),
      );
    }, delayMs);
    state.timer.unref?.();
    this.deps.logger.info({ agentId, attempt, delayMs }, "network_retry_scheduled");
  }

  async handleTurnFailure(
    event: TurnFailureEvent,
  ): Promise<"failover" | "ignored" | Extract<FailoverOutcome, { kind: "notice" }>> {
    const wasResend = this.resending.delete(event.agentId);
    const kind = classifyTurnFailure(event);
    if (kind === "network") {
      this.scheduleNetworkRetry(event.agentId);
      return "ignored";
    }
    if (kind !== "usage_limit") return "ignored";
    const config = await this.deps.resolveConfig(event.agentId);
    const enabled = new Set(this.deps.listEnabledProviders());
    const target = pickFailoverTarget({
      order: config.order,
      currentProvider: event.provider,
      isAvailable: (provider) => enabled.has(provider),
      isExhausted: this.deps.isExhausted,
    });
    const now = (this.deps.now ?? Date.now)();
    if (config.enabled && target && !wasResend && this.limiter.canFailover(event.agentId, now)) {
      this.limiter.record(event.agentId, now);
      await this.failoverTo(event.agentId, target, (switched) => {
        this.deps.notify(event.agentId, {
          kind: "switched",
          fromProvider: event.provider,
          toProvider: target.provider,
          model: switched.model ?? target.model,
        });
      });
      return "failover";
    }
    const reason = this.noticeReason({ config, target, wasResend });
    const suggestion = target ?? this.suggestOtherProvider(event.provider, enabled);
    await this.deps.appendUsageLimitNotice(event.agentId, {
      provider: event.provider,
      failover: reason,
      suggestion,
    });
    // Spec 49 §5: whether the agent is actually stuck is only known after the caller has
    // given the auto rollover its chance — a "waiting" push emitted here would be false
    // by the time it is read, and the feed keeps only the first unread failover push, so
    // it would also swallow the "rolled over" one. The caller emits the attention from
    // the suggestion returned below.
    return { kind: "notice", reason, suggestion };
  }

  /** "Continue with …": the user picked the provider, so the caps do not apply. */
  async continueWith(agentId: string, target: ProviderModelRef): Promise<void> {
    await this.failoverTo(agentId, target);
  }

  private async failoverTo(
    agentId: string,
    target: ProviderModelRef,
    onSwitched?: (switched: SwitchedProvider) => void,
  ): Promise<void> {
    const prompt = this.lastPrompts.get(agentId) ?? (await this.deps.readLastUserMessage(agentId));
    const switched = await this.deps.switchProvider(agentId, target);
    onSwitched?.(switched);
    if (!prompt) {
      this.deps.logger.warn(
        { agentId },
        "Failover switched provider but found no message to resend",
      );
      return;
    }
    this.resending.add(agentId);
    try {
      await this.deps.resend(agentId, prompt);
    } catch (error) {
      this.resending.delete(agentId);
      throw error;
    }
  }

  private noticeReason(input: {
    config: FailoverConfig;
    target: ProviderModelRef | null;
    wasResend: boolean;
  }): "off" | "repeat" | "exhausted" | "capped" {
    if (!input.config.enabled) return "off";
    if (input.wasResend) return "repeat";
    if (!input.target) return "exhausted";
    return "capped";
  }

  private suggestOtherProvider(current: string, enabled: Set<string>): ProviderModelRef | null {
    for (const provider of enabled) {
      if (provider !== current && !this.deps.isExhausted(provider))
        return { provider, model: null };
    }
    return null;
  }
}
