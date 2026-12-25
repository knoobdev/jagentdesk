import type { SessionInboundMessage, SessionOutboundMessage } from "@jagentdesk/protocol/messages";
import type { RemoteApprovalRule as WireRule } from "@jagentdesk/protocol/remote-approvals";
import type { RemoteApprovalsState, RemoteApprovalStore } from "./agent/remote-approvals.js";
import type { SessionDelivery } from "./session/owned-subscriptions/index.js";

type Request<T extends SessionInboundMessage["type"]> = Extract<SessionInboundMessage, { type: T }>;

export interface RemoteApprovalsSessionDeps {
  store: () => RemoteApprovalStore | null;
  chatTitle: (agentId: string) => Promise<string | null>;
  delivery: Pick<SessionDelivery, "begin">;
  emit: (message: SessionOutboundMessage) => void;
}

/**
 * `remote.approvals.*` (spec 07.5.12, ADR-0096). `daemon.manage` is enforced before dispatch
 * (operation-permissions.ts). There is deliberately no RPC that creates a rule.
 */
export class RemoteApprovalsSession {
  constructor(private readonly deps: RemoteApprovalsSessionDeps) {}

  dispatch(message: SessionInboundMessage): Promise<void> | undefined {
    if (!message.type.startsWith("remote.approvals.")) return;
    return this.handle(message).catch((error: unknown) => {
      if (!("requestId" in message) || typeof message.requestId !== "string") return;
      this.deps.emit({
        type: "rpc_error",
        payload: {
          requestId: message.requestId,
          requestType: message.type,
          code: "remote_approvals_failed",
          error: error instanceof Error ? error.message : String(error),
        },
      });
    });
  }

  private requireStore(): RemoteApprovalStore {
    const store = this.deps.store();
    if (!store) throw new Error("Remote approvals are unavailable on this host");
    return store;
  }

  private async handle(message: SessionInboundMessage): Promise<void> {
    switch (message.type) {
      case "remote.approvals.list.request":
        return this.list(message);
      case "remote.approvals.set_bypass.request": {
        await this.requireStore().setBypass(message.bypass);
        this.deps.emit({
          type: "remote.approvals.set_bypass.response",
          payload: { requestId: message.requestId, bypass: message.bypass },
        });
        return;
      }
      case "remote.approvals.remove.request": {
        await this.requireStore().remove(message.ruleId);
        this.deps.emit({
          type: "remote.approvals.remove.response",
          payload: { requestId: message.requestId, ruleId: message.ruleId },
        });
        return;
      }
    }
  }

  private async describe(state: RemoteApprovalsState): Promise<WireRule[]> {
    return Promise.all(
      state.rules.map(async (rule): Promise<WireRule> => {
        const scope: WireRule["scope"] =
          rule.scope.kind === "host"
            ? { kind: "host" }
            : {
                kind: "chat",
                agentId: rule.scope.agentId,
                title: await this.deps.chatTitle(rule.scope.agentId),
              };
        return {
          id: rule.id,
          scope,
          target: { ...rule.target },
          createdAt_ms: rule.createdAt_ms,
          lastUsedAt_ms: rule.lastUsedAt_ms,
        };
      }),
    );
  }

  private async list(message: Request<"remote.approvals.list.request">): Promise<void> {
    const store = this.requireStore();
    if (!message.observe) {
      const state = await store.snapshot();
      this.deps.emit({
        type: "remote.approvals.list.response",
        payload: {
          requestId: message.requestId,
          bypass: state.bypass,
          rules: await this.describe(state),
        },
      });
      return;
    }
    let stop = () => {};
    const owner = this.deps.delivery.begin("remote-approvals", undefined, () => stop());
    // Describing a state is async (chat titles), so changes go out one at a time and a state
    // that a newer one overtook while it was described is dropped: the last state wins. The
    // queue is held until the list response is out, so no change arrives before it.
    let latest: RemoteApprovalsState | null = null;
    let sending = true;
    // Read through a function: TypeScript keeps `latest` narrowed to null across the await.
    const overtaken = (): boolean => latest !== null;
    const send = async (): Promise<void> => {
      if (sending) return;
      sending = true;
      try {
        while (latest) {
          const state: RemoteApprovalsState = latest;
          latest = null;
          const rules = await this.describe(state);
          if (overtaken()) continue;
          owner.emit({
            type: "remote.approvals.changed",
            payload: { subscriptionId: owner.id, bypass: state.bypass, rules },
          });
        }
      } finally {
        sending = false;
      }
    };
    const sendLatest = () => {
      void send().catch(() => owner.release());
    };
    try {
      stop = store.observe((state) => {
        latest = state;
        sendLatest();
      });
      const state = await store.snapshot();
      this.deps.emit({
        type: "remote.approvals.list.response",
        payload: {
          requestId: message.requestId,
          subscriptionId: owner.id,
          bypass: state.bypass,
          rules: await this.describe(state),
        },
      });
    } catch (error) {
      await owner.release();
      throw error;
    }
    sending = false;
    sendLatest();
  }
}
