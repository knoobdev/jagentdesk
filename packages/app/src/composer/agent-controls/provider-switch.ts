import type { AgentProvider, ProviderSnapshotEntry } from "@jagentdesk/protocol/agent-types";
import {
  buildSelectableProviderSelectorProviders,
  type ProviderSelectorProvider,
} from "@/provider-selection/provider-selection";

// Mid-session provider switching for a live agent (spec 40 §3 and §6, ADR-0057). The model menu
// of an open agent lists every enabled provider; a pick from another provider moves this agent
// there with `switch_agent_provider_request` and keeps its agentId and context. A pick from the
// agent's own provider stays a plain model change. Covered by provider-switch.test.ts and
// provider-switch.browser.test.tsx; keep both green when the picker changes.

export interface LiveAgentModelPickClient {
  setAgentModel(agentId: string, modelId: string | null): Promise<void>;
  switchAgentProvider(
    agentId: string,
    provider: AgentProvider,
    modelId: string | null,
  ): Promise<void>;
}

export type LiveAgentModelPick = "model" | "provider";

/** Which request a pick in a live agent's model menu sends. */
export function resolveLiveAgentModelPick(
  agentProvider: string,
  pickedProvider: string,
): LiveAgentModelPick {
  return pickedProvider === agentProvider ? "model" : "provider";
}

export async function applyLiveAgentModelPick(input: {
  client: LiveAgentModelPickClient;
  agentId: string;
  agentProvider: string;
  provider: AgentProvider;
  modelId: string;
}): Promise<LiveAgentModelPick> {
  const kind = resolveLiveAgentModelPick(input.agentProvider, input.provider);
  if (kind === "model") {
    await input.client.setAgentModel(input.agentId, input.modelId);
  } else {
    await input.client.switchAgentProvider(input.agentId, input.provider, input.modelId);
  }
  return kind;
}

/**
 * The providers a live agent's model menu lists. A host with cross-provider continuity lists
 * every enabled provider, each with its own models; other hosts list only the agent's provider.
 * Returns null when the snapshot cannot answer, so the caller falls back to its own list.
 */
export function buildLiveAgentModelSelectorProviders(input: {
  canSwitchProvider: boolean;
  agentProvider: string | null;
  snapshotEntries: ProviderSnapshotEntry[] | undefined;
  agentSnapshotEntry: ProviderSnapshotEntry | null | undefined;
}): ProviderSelectorProvider[] | null {
  const selectedProvider = input.agentProvider;
  if (input.canSwitchProvider && input.snapshotEntries && input.snapshotEntries.length > 0) {
    return buildSelectableProviderSelectorProviders(input.snapshotEntries, { selectedProvider });
  }
  if (input.agentSnapshotEntry) {
    return buildSelectableProviderSelectorProviders([input.agentSnapshotEntry], {
      selectedProvider,
    });
  }
  return null;
}

/** The provider a switch starts from, or null when this agent cannot switch. */
export function resolveLiveAgentSwitchFrom(
  canSwitchProvider: boolean,
  agentProvider: string | null | undefined,
): string | null {
  return canSwitchProvider && agentProvider ? agentProvider : null;
}
