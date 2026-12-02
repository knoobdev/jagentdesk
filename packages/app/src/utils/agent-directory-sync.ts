import equal from "fast-deep-equal";
import type { FetchAgentsEntry } from "@jagentdesk/client/internal/daemon-client";
import type { PendingPermission } from "@/types/shared";
import { type Agent, useSessionStore } from "@/stores/session-store";
import { derivePendingPermissionKey, normalizeAgentSnapshot } from "@/utils/agent-snapshots";
import { resolveProjectPlacement } from "@/utils/project-placement";
import type { SessionOutboundMessage } from "@jagentdesk/protocol/messages";
import { clearArchiveAgentPending } from "@/hooks/use-archive-agent";
import { clearUnarchiveAgentPending } from "@/stores/unarchive-agent-store";
import { queryClient } from "@/data/query-client";
import { acceptAgentDirectoryUpdate } from "@/utils/agent-directory-update-policy";
import { getInitDeferred, getInitKey, rejectInitDeferred } from "@/utils/agent-initialization";

type AgentDirectoryFetchEntry = FetchAgentsEntry;
export type AgentDirectoryDelta = Extract<
  SessionOutboundMessage,
  { type: "agent_update" }
>["payload"];

export function applyAgentDirectoryDelta(input: { serverId: string; delta: AgentDirectoryDelta }): {
  agentId: string;
  stoppedRunning: boolean;
} {
  if (input.delta.kind === "remove") {
    removeAgentDirectoryReplica(input.serverId, input.delta.agentId);
    return { agentId: input.delta.agentId, stoppedRunning: false };
  }
  return upsertAgentDirectoryReplica(input.serverId, input.delta);
}

type AgentUpsertDelta = Extract<AgentDirectoryDelta, { kind: "upsert" }>;

function upsertAgentDirectoryReplica(
  serverId: string,
  delta: AgentUpsertDelta,
): { agentId: string; stoppedRunning: boolean } {
  const normalized = normalizeAgentSnapshot(delta.agent, serverId);
  const session = useSessionStore.getState().sessions[serverId];
  const previousAgent =
    session?.agents.get(normalized.id) ?? session?.agentDetails.get(normalized.id);
  const legacyWorkspaceId =
    previousAgent?.workspaceId ??
    Array.from(session?.workspaces.values() ?? []).find(
      (workspace) =>
        session?.serverInfo?.features?.workspaceMultiplicity !== true &&
        workspace.workspaceDirectory === normalized.cwd,
    )?.id;
  const agent: Agent = {
    ...normalized,
    workspaceId: normalized.workspaceId ?? legacyWorkspaceId,
    projectPlacement:
      resolveProjectPlacement({ projectPlacement: delta.project, cwd: normalized.cwd }) ??
      previousAgent?.projectPlacement,
  };
  const acceptedAgent = upsertAgentReplica(serverId, agent);
  if (acceptedAgent.archivedAt) {
    clearArchiveAgentPending({ queryClient, serverId, agentId: acceptedAgent.id });
  }
  replaceAgentPendingPermissions(serverId, acceptedAgent);
  useSessionStore.getState().setAgentLastActivity(acceptedAgent.id, acceptedAgent.lastActivityAt);
  return {
    agentId: acceptedAgent.id,
    stoppedRunning: previousAgent?.status === "running" && acceptedAgent.status !== "running",
  };
}

export function upsertAgentReplica(serverId: string, agent: Agent): Agent {
  let acceptedAgent = agent;
  useSessionStore.getState().setAgents(serverId, (current) => {
    const currentAgent = current.get(agent.id);
    acceptedAgent = acceptAgentDirectoryUpdate(currentAgent, agent);
    if (acceptedAgent === currentAgent) return current;
    const next = new Map(current);
    next.set(agent.id, acceptedAgent);
    return next;
  });
  if (!acceptedAgent.archivedAt) {
    clearUnarchiveAgentPending({ serverId, agentId: acceptedAgent.id });
    removeAgentDetails(serverId, acceptedAgent.id);
  }
  applyAgentTurnSnapshot(serverId, acceptedAgent);
  return acceptedAgent;
}

export function removeAgentDetails(serverId: string, agentId: string): void {
  useSessionStore.getState().setAgentDetails(serverId, (current) => {
    if (!current.has(agentId)) return current;
    const next = new Map(current);
    next.delete(agentId);
    return next;
  });
}

function applyAgentTurnSnapshot(serverId: string, agent: Agent): void {
  useSessionStore.getState().applyAgentTurnLiveness(serverId, agent.id, {
    type: "snapshot",
    activeTurn: agent.activeTurn,
  });
}

/** Most agent updates carry the same permissions; those leave the store untouched. */
export function replaceAgentPendingPermissions(serverId: string, agent: Agent): void {
  useSessionStore.getState().setPendingPermissions(serverId, (current) => {
    if (holdsExactly(current, agent)) return current;
    const pending = new Map(current);
    for (const [key, entry] of pending) if (entry.agentId === agent.id) pending.delete(key);
    for (const request of agent.pendingPermissions) {
      const key = derivePendingPermissionKey(agent.id, request);
      pending.set(key, { key, agentId: agent.id, request });
    }
    return pending;
  });
}

/** Whether the store's pending permissions for the agent are exactly the ones it carries. */
function holdsExactly(pending: ReadonlyMap<string, PendingPermission>, agent: Agent): boolean {
  let held = 0;
  for (const entry of pending.values()) if (entry.agentId === agent.id) held += 1;
  if (held !== agent.pendingPermissions.length) return false;
  return agent.pendingPermissions.every((request) =>
    equal(pending.get(derivePendingPermissionKey(agent.id, request))?.request, request),
  );
}

export function removeAgentDirectoryReplica(serverId: string, agentId: string): void {
  const store = useSessionStore.getState();
  clearArchiveAgentPending({ queryClient, serverId, agentId });
  const removeKey = <T>(current: Map<string, T>): Map<string, T> => {
    if (!current.has(agentId)) return current;
    const next = new Map(current);
    next.delete(agentId);
    return next;
  };
  store.setAgents(serverId, removeKey);
  // Leaving the active directory (for example an archived agent loaded for history) must not
  // wipe an archived detail snapshot that an open pane is currently displaying.
  store.setAgentDetails(serverId, (current) => {
    const existing = current.get(agentId);
    if (!existing || existing.archivedAt != null) return current;
    const next = new Map(current);
    next.delete(agentId);
    return next;
  });
  store.setQueuedMessages(serverId, removeKey);
  store.setInitializingAgents(serverId, removeKey);
  store.setPendingPermissions(serverId, (current) => {
    const next = new Map(current);
    for (const [key, pending] of next) {
      if (pending.agentId === agentId) next.delete(key);
    }
    return next.size === current.size ? current : next;
  });
  // Deleting the agent destroys its transcript: rows, cursors, paging and sync marks.
  store.releaseAgentTimeline(serverId, agentId);
  store.applyAgentTurnLiveness(serverId, agentId, { type: "destructive_close" });
  useSessionStore.setState((state) => {
    if (!state.agentLastActivity.has(agentId)) return state;
    const agentLastActivity = new Map(state.agentLastActivity);
    agentLastActivity.delete(agentId);
    return { ...state, agentLastActivity };
  });
  const initKey = getInitKey(serverId, agentId);
  if (getInitDeferred(initKey)) {
    rejectInitDeferred(initKey, new Error("Agent was removed during initialization"));
  }
}

interface PendingPermissionEntry {
  key: string;
  agentId: string;
  request: Agent["pendingPermissions"][number];
}

export function buildAgentDirectoryState(input: {
  serverId: string;
  entries: AgentDirectoryFetchEntry[];
}): {
  agents: Map<string, Agent>;
  pendingPermissions: Map<string, PendingPermissionEntry>;
} {
  const agents = new Map<string, Agent>();
  const pendingPermissions = new Map<string, PendingPermissionEntry>();

  for (const entry of input.entries) {
    const normalized = normalizeAgentSnapshot(entry.agent, input.serverId);
    const projectPlacement = resolveProjectPlacement({
      projectPlacement: entry.project,
      cwd: normalized.cwd,
    });
    const agent: Agent = {
      ...normalized,
      projectPlacement,
    };
    agents.set(agent.id, agent);

    for (const request of agent.pendingPermissions) {
      const key = derivePendingPermissionKey(agent.id, request);
      pendingPermissions.set(key, { key, agentId: agent.id, request });
    }
  }

  return { agents, pendingPermissions };
}

export function replaceFetchedAgentDirectory(input: {
  serverId: string;
  entries: FetchAgentsEntry[];
}): { agents: Map<string, Agent> } {
  const { agents: fetchedAgents, pendingPermissions } = buildAgentDirectoryState(input);
  const store = useSessionStore.getState();
  for (const agent of fetchedAgents.values()) {
    if (agent.archivedAt) {
      clearArchiveAgentPending({ queryClient, serverId: input.serverId, agentId: agent.id });
    } else {
      clearUnarchiveAgentPending({ serverId: input.serverId, agentId: agent.id });
    }
  }

  store.setAgents(input.serverId, fetchedAgents);
  for (const agent of fetchedAgents.values()) {
    applyAgentTurnSnapshot(input.serverId, agent);
  }
  store.setAgentDetails(input.serverId, (prev) => {
    let next: Map<string, Agent> | null = null;
    for (const agentId of fetchedAgents.keys()) {
      if (!prev.has(agentId)) {
        continue;
      }
      next ??= new Map(prev);
      next.delete(agentId);
    }
    return next ?? prev;
  });

  const lastActivityByAgentId = new Map<string, Date>();
  for (const agent of fetchedAgents.values()) {
    lastActivityByAgentId.set(agent.id, agent.lastActivityAt);
  }
  store.setAgentLastActivityBatch(lastActivityByAgentId);

  store.setPendingPermissions(input.serverId, new Map(pendingPermissions));
  store.setHasHydratedAgents(input.serverId, true);
  return { agents: fetchedAgents };
}
