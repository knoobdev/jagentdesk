export type AgentAttentionReason = "finished" | "error" | "permission" | "failover";

/** Reasons every client understands; "failover" became an attention reason later. */
export type LegacyAgentAttentionReason = Exclude<AgentAttentionReason, "failover">;

export interface AgentAttentionNotificationData {
  [key: string]: unknown;
  serverId: string;
  workspaceId?: string;
  agentId: string;
  reason: AgentAttentionReason;
}

export interface AgentAttentionNotificationPayload {
  title: string;
  body: string;
  data: AgentAttentionNotificationData;
}

interface BuildAgentAttentionNotificationPayloadInput {
  reason: AgentAttentionReason;
  serverId: string;
  workspaceId: string;
  agentId: string;
  assistantMessage?: string | null;
  permissionRequest?: NotificationPermissionRequest | null;
}

export interface NotificationPermissionRequest {
  id: string;
  provider: string;
  name: string;
  kind: "tool" | "plan" | "question" | "mode" | "other";
  title?: string;
  description?: string;
  input?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

export type AssistantTimelineItem =
  | { type: "assistant_message"; text: string }
  | { type: string; text?: string };

export function findLatestAssistantMessageFromTimeline(
  timeline: readonly AssistantTimelineItem[],
): string | null {
  // Providers may stream assistant content in consecutive chunks.
  const chunks: string[] = [];
  for (let i = timeline.length - 1; i >= 0; i -= 1) {
    const item = timeline[i];
    if (item.type !== "assistant_message" || typeof item.text !== "string") {
      if (chunks.length > 0) {
        break;
      }
      continue;
    }
    chunks.push(item.text);
  }

  if (chunks.length === 0) {
    return null;
  }

  return chunks.toReversed().join("");
}

export function findLatestPermissionRequest(
  pendingPermissions: ReadonlyMap<string, NotificationPermissionRequest>,
): NotificationPermissionRequest | null {
  let latest: NotificationPermissionRequest | null = null;
  for (const request of pendingPermissions.values()) {
    latest = request;
  }
  return latest;
}

function resolveAgentAttentionTitle(reason: AgentAttentionReason): string {
  if (reason === "permission") return "Agent needs permission";
  if (reason === "failover") return "Agent hit a usage limit";
  if (reason === "error") return "Agent needs attention";
  return "Agent finished";
}

function resolveAgentAttentionFallbackBody(reason: AgentAttentionReason): string {
  if (reason === "permission") return "Permission requested.";
  if (reason === "failover") return "Usage limit reached.";
  if (reason === "error") return "Encountered an error.";
  return "Finished working.";
}

export function buildAgentAttentionNotificationPayload(
  input: BuildAgentAttentionNotificationPayloadInput,
): AgentAttentionNotificationPayload {
  const title = resolveAgentAttentionTitle(input.reason);
  // Push payloads are content-light by design: never send assistant text,
  // permission descriptions, paths, URLs, or tool input through Expo.
  const body = resolveAgentAttentionFallbackBody(input.reason);

  return {
    title,
    body,
    data: {
      serverId: input.serverId,
      workspaceId: input.workspaceId,
      agentId: input.agentId,
      reason: input.reason,
    },
  };
}

/** Spec 40 §4 / spec 49 §5: what a usage limit led to. Provider names are labels. */
export type FailoverAttentionEvent =
  | { kind: "switched"; fromProvider: string; toProvider: string; model: string | null }
  | { kind: "waiting"; fromProvider: string; nextProvider: string }
  | { kind: "no_provider_left"; fromProvider: string }
  | { kind: "rolled_over"; fromProvider: string };

interface BuildFailoverAttentionNotificationPayloadInput {
  event: FailoverAttentionEvent;
  agentTitle: string | null;
  serverId: string;
  workspaceId: string;
  agentId: string;
}

const UNTITLED_AGENT_LABEL = "Your agent";

export function buildFailoverAttentionNotificationPayload(
  input: BuildFailoverAttentionNotificationPayloadInput,
): AgentAttentionNotificationPayload {
  const agentTitle = input.agentTitle?.trim() || UNTITLED_AGENT_LABEL;
  const { event } = input;
  let title: string;
  let body: string;
  if (event.kind === "switched") {
    title = `${event.fromProvider} hit its usage limit`;
    const target = event.model ? `${event.toProvider} · ${event.model}` : event.toProvider;
    body = `${agentTitle} switched to ${target}`;
  } else if (event.kind === "waiting") {
    title = `${event.fromProvider} hit its usage limit`;
    body = `${agentTitle} is waiting — continue with ${event.nextProvider}?`;
  } else if (event.kind === "rolled_over") {
    // Spec 49 §5: trigger 1 only; trigger 2 (idle) stays silent.
    title = `${agentTitle} hit its usage limit`;
    body = "Rolled over to a fresh session";
  } else {
    title = `No provider left for ${agentTitle}`;
    body = `${event.fromProvider} hit its usage limit and no other provider can take over.`;
  }
  return {
    title,
    body,
    data: {
      serverId: input.serverId,
      workspaceId: input.workspaceId,
      agentId: input.agentId,
      reason: "failover",
    },
  };
}

/**
 * COMPAT(attentionFailover): clients and push tokens registered without the attention_failover
 * capability get the same title and body under the reason "error", which they already parse.
 */
export function legacyAttentionReason(reason: AgentAttentionReason): LegacyAgentAttentionReason {
  return reason === "failover" ? "error" : reason;
}

export function legacyAttentionNotificationPayload(
  payload: AgentAttentionNotificationPayload,
): AgentAttentionNotificationPayload {
  if (payload.data.reason !== "failover") return payload;
  return {
    ...payload,
    data: { ...payload.data, reason: legacyAttentionReason(payload.data.reason) },
  };
}
