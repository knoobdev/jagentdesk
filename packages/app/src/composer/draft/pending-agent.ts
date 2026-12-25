import type { AgentCapabilityFlags } from "@jagentdesk/protocol/agent-types";
import type { DraftAgentControlsProps } from "@/composer/agent-controls";
import type { Agent } from "@/stores/session-store";

const PENDING_AGENT_CAPABILITIES: AgentCapabilityFlags = {
  supportsStreaming: true,
  supportsSessionPersistence: false,
  supportsDynamicModes: false,
  supportsMcpServers: false,
  supportsReasoningStream: false,
  supportsToolInvocations: false,
};

export interface PendingDraftAgentInput {
  serverId: string;
  /** The draft's tab id; the stream view keys its state by it until the real agent exists. */
  tabId: string;
  cwd: string;
  timestamp: Date;
  provider: string;
  model: string | null;
  thinkingOptionId: string | null;
  modeId: string | null;
  agentControls: Pick<DraftAgentControlsProps, "optionControls" | "options">;
}

/**
 * The stand-in agent a draft shows its sent message under while `agent.create` runs: running,
 * with the draft's own provider and model, so the conversation looks the way it will once the
 * real agent arrives (A45.19).
 */
export function buildPendingDraftAgent(input: PendingDraftAgentInput): Agent {
  const { timestamp: now, provider, model, modeId } = input;
  return {
    serverId: input.serverId,
    id: input.tabId,
    provider,
    status: "running",
    activeTurn: null,
    createdAt: now,
    updatedAt: now,
    lastUserMessageAt: now,
    lastActivityAt: now,
    capabilities: PENDING_AGENT_CAPABILITIES,
    currentModeId: modeId,
    availableModes: [],
    pendingPermissions: [],
    persistence: null,
    runtimeInfo: { provider, sessionId: null, model, modeId },
    title: "Agent",
    cwd: input.cwd,
    model,
    controls: input.agentControls.optionControls?.controls,
    options: input.agentControls.options,
    thinkingOptionId: input.thinkingOptionId,
    parentAgentId: null,
    labels: {},
  };
}
