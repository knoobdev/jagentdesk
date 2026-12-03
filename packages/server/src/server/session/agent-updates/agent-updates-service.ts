import type { BackgroundVisibility } from "../../agent/directory.js";
import type pino from "pino";
import type {
  AgentSnapshotPayload,
  ProjectPlacementPayload,
  SessionInboundMessage,
  SessionOutboundMessage,
} from "../../messages.js";
import type { ManagedAgent } from "../../agent/agent-manager.js";
import type { StoredAgentRecord } from "../../agent/agent-storage.js";
import { resolveEffectiveThinkingOptionId, toAgentPayload } from "../../agent/agent-projections.js";

type AgentUpdatePayload = Extract<SessionOutboundMessage, { type: "agent_update" }>["payload"];
type AgentUpdatesFilter = NonNullable<
  Extract<SessionInboundMessage, { type: "fetch_agents_request" }>["filter"]
>;

interface AgentUpdatesSubscriptionState {
  subscriptionId: string;
  filter?: AgentUpdatesFilter;
  backgroundVisibility?: BackgroundVisibility;
  isBootstrapping: boolean;
  pendingUpdatesByAgentId: Map<string, AgentUpdatePayload>;
  /**
   * Positive directory projection: agent IDs currently present in this subscription on the client.
   * `null` for non-sync paginated subscriptions where the client may have fetched further pages,
   * so removals for agents beyond page 1 are never suppressed.
   */
  includedAgentIds: Set<string> | null;
}

/**
 * Owns the single per-client `agent_update` subscription: when a client subscribes
 * via `fetch_agents_request`, every later agent lifecycle change (live forward,
 * stored-record archive/detach, delete) is filtered against the subscription's
 * filter and either emitted or — while the initial snapshot is still being built —
 * buffered and replayed on flush. Keeping the mutable subscription state, the
 * bootstrap buffer, the provider-visibility gate, and the filter predicate behind
 * one interface stops the rest of session.ts from poking the subscription shape or
 * hand-rolling `agent_update` payloads, and the (previously untested) filter/buffer/
 * flush branches become exercisable through injected fakes.
 *
 * The snapshot listing path applies the SAME filter via the pure
 * `matchesAgentUpdatesFilter` so a subscription's initial page and its live updates
 * stay consistent.
 */
export interface AgentUpdatesService {
  beginSubscription(input: {
    subscriptionId: string;
    filter?: AgentUpdatesFilter;
    backgroundVisibility?: BackgroundVisibility;
  }): void;
  flushBootstrapped(
    subscriptionId: string,
    options?: {
      snapshotUpdatedAtByAgentId?: Map<string, number>;
      snapshotAgentIds?: Iterable<string> | null;
    },
  ): void;
  clearSubscription(subscriptionId: string): void;
  hasSubscription(): boolean;
  includesLiveAgent(agent: ManagedAgent): Promise<boolean>;
  forwardLiveAgent(agent: ManagedAgent): Promise<void>;
  emitStoredRecord(record: StoredAgentRecord): Promise<AgentSnapshotPayload>;
  forwardStoredAgent(record: StoredAgentRecord): Promise<void>;
  removeAgent(agentId: string): Promise<void>;
  /** Await all currently queued agent update emissions so callers can order follow-up broadcasts after them. */
  flushPendingUpdates(): Promise<void>;
  /**
   * Runs a per-agent outbound step (such as forwarding an `agent_stream` event) in strict FIFO
   * order with queued `agent_update` frames for that agent. Runs synchronously when nothing is
   * queued for the agent, and never waits on workspace broadcasts.
   */
  runAfterUpdates(agentId: string, action: () => void): Promise<void>;
  dispose(): void;
}

export interface AgentUpdatesServiceDeps {
  includesWorkspace?(
    agent: AgentSnapshotPayload,
    visibility: BackgroundVisibility,
  ): Promise<boolean>;
  emit(message: SessionOutboundMessage): void;
  enrichAgentPayload(payload: AgentSnapshotPayload): Promise<AgentSnapshotPayload>;
  buildStoredAgentPayload(record: StoredAgentRecord): AgentSnapshotPayload;
  isProviderVisibleToClient(provider: string): boolean;
  buildProjectPlacementForWorkspaceId(workspaceId: string): Promise<ProjectPlacementPayload | null>;
  emitWorkspaceUpdateForWorkspaceId(workspaceId: string): Promise<void>;
  logger: pino.Logger;
}

function agentThinkingOptionMatchesFilter(
  agent: AgentSnapshotPayload,
  filter: AgentUpdatesFilter,
): boolean {
  if (filter.thinkingOptionId === undefined) {
    return true;
  }
  const expectedThinkingOptionId = resolveEffectiveThinkingOptionId({
    configuredThinkingOptionId: filter.thinkingOptionId ?? null,
  });
  const resolvedThinkingOptionId =
    agent.effectiveThinkingOptionId ??
    resolveEffectiveThinkingOptionId({
      runtimeInfo: agent.runtimeInfo,
      configuredThinkingOptionId: agent.thinkingOptionId ?? null,
    });
  return resolvedThinkingOptionId === expectedThinkingOptionId;
}

function matchesAgentStructuralFilter(
  agent: AgentSnapshotPayload,
  project: ProjectPlacementPayload,
  filter: AgentUpdatesFilter,
): boolean {
  if (filter.statuses && filter.statuses.length > 0) {
    const statuses = new Set(filter.statuses);
    if (!statuses.has(agent.status)) {
      return false;
    }
  }

  if (typeof filter.requiresAttention === "boolean") {
    const requiresAttention = agent.requiresAttention ?? false;
    if (requiresAttention !== filter.requiresAttention) {
      return false;
    }
  }

  if (filter.projectKeys && filter.projectKeys.length > 0) {
    const projectKeys = new Set(filter.projectKeys.filter((item) => item.trim().length > 0));
    if (projectKeys.size > 0 && !projectKeys.has(project.projectKey)) {
      return false;
    }
  }
  return true;
}

/**
 * Pure predicate shared by the live subscription stream and the snapshot listing
 * pager: does an agent (with its resolved project placement) satisfy a
 * `fetch_agents` filter?
 */
export function matchesAgentUpdatesFilter(input: {
  agent: AgentSnapshotPayload;
  project: ProjectPlacementPayload;
  filter?: AgentUpdatesFilter;
  backgroundVisibility?: BackgroundVisibility;
}): boolean {
  const { agent, project, filter } = input;

  if (filter?.labels) {
    const matchesLabels = Object.entries(filter.labels).every(
      ([key, value]) => agent.labels[key] === value,
    );
    if (!matchesLabels) {
      return false;
    }
  }

  const includeArchived = filter?.includeArchived ?? false;
  if (!includeArchived && agent.archivedAt) {
    return false;
  }

  if (filter && !agentThinkingOptionMatchesFilter(agent, filter)) {
    return false;
  }

  if (filter && !matchesAgentStructuralFilter(agent, project, filter)) {
    return false;
  }

  return true;
}

function agentUpdateTargetId(update: AgentUpdatePayload): string {
  return update.kind === "remove" ? update.agentId : update.agent.id;
}

export function createAgentUpdatesService(deps: AgentUpdatesServiceDeps): AgentUpdatesService {
  let subscription: AgentUpdatesSubscriptionState | null = null;
  const liveAgentUpdateTails = new Map<string, Promise<void>>();
  const pendingWorkspaceUpdates = new Set<Promise<void>>();

  function emitLiveUpdate(sub: AgentUpdatesSubscriptionState, payload: AgentUpdatePayload): void {
    if (subscription !== sub) return;
    if (payload.kind === "upsert") {
      if (!deps.isProviderVisibleToClient(payload.agent.provider)) return;
      sub.includedAgentIds?.add(payload.agent.id);
      deps.emit({ type: "agent_update", payload });
      return;
    }

    // Never emit a removal for an agent that is not currently present in this
    // subscription's directory.
    if (sub.includedAgentIds !== null) {
      if (!sub.includedAgentIds.has(payload.agentId)) return;
      sub.includedAgentIds.delete(payload.agentId);
    }
    deps.emit({ type: "agent_update", payload });
  }

  function bufferOrEmit(sub: AgentUpdatesSubscriptionState, payload: AgentUpdatePayload): void {
    if (payload.kind === "upsert" && !deps.isProviderVisibleToClient(payload.agent.provider)) {
      return;
    }
    if (sub.isBootstrapping) {
      sub.pendingUpdatesByAgentId.set(agentUpdateTargetId(payload), payload);
      return;
    }
    emitLiveUpdate(sub, payload);
  }

  function beginSubscription(input: {
    subscriptionId: string;
    filter?: AgentUpdatesFilter;
    backgroundVisibility?: BackgroundVisibility;
  }): void {
    subscription = {
      subscriptionId: input.subscriptionId,
      filter: input.filter,
      backgroundVisibility: input.backgroundVisibility,
      isBootstrapping: true,
      pendingUpdatesByAgentId: new Map(),
      includedAgentIds: new Set(),
    };
  }

  function flushBootstrapped(
    subscriptionId: string,
    options?: {
      snapshotUpdatedAtByAgentId?: Map<string, number>;
      snapshotAgentIds?: Iterable<string> | null;
    },
  ): void {
    if (!subscription || subscription.subscriptionId !== subscriptionId) {
      return;
    }
    if (!subscription.isBootstrapping) {
      return;
    }

    subscription.isBootstrapping = false;
    if (options?.snapshotAgentIds === null) {
      subscription.includedAgentIds = null;
    } else {
      const initialIds = options?.snapshotAgentIds ?? options?.snapshotUpdatedAtByAgentId?.keys();
      if (initialIds) {
        subscription.includedAgentIds ??= new Set();
        for (const id of initialIds) subscription.includedAgentIds.add(id);
      }
    }
    const sub = subscription;
    const pending = Array.from(subscription.pendingUpdatesByAgentId.values());
    subscription.pendingUpdatesByAgentId.clear();

    for (const payload of pending) {
      if (payload.kind === "upsert") {
        const snapshotUpdatedAt = options?.snapshotUpdatedAtByAgentId?.get(payload.agent.id);
        if (typeof snapshotUpdatedAt === "number") {
          const updateUpdatedAt = Date.parse(payload.agent.updatedAt);
          if (!Number.isNaN(updateUpdatedAt) && updateUpdatedAt < snapshotUpdatedAt) {
            continue;
          }
        }
      }

      emitLiveUpdate(sub, payload);
    }
  }

  function clearSubscription(subscriptionId: string): void {
    if (subscription && subscription.subscriptionId === subscriptionId) {
      subscription = null;
    }
  }

  function hasSubscription(): boolean {
    return subscription !== null;
  }

  async function includesLiveAgent(agent: ManagedAgent): Promise<boolean> {
    const activeSubscription = subscription;
    if (!activeSubscription) return false;

    const payload = await deps.enrichAgentPayload(toAgentPayload(agent));
    if (subscription !== activeSubscription || !deps.isProviderVisibleToClient(payload.provider)) {
      return false;
    }
    const project = payload.workspaceId
      ? await deps.buildProjectPlacementForWorkspaceId(payload.workspaceId)
      : null;
    return (
      subscription === activeSubscription &&
      project !== null &&
      ((await deps.includesWorkspace?.(
        payload,
        activeSubscription.backgroundVisibility ?? false,
      )) ??
        true) &&
      matchesAgentUpdatesFilter({
        agent: payload,
        project,
        filter: activeSubscription.filter,
      })
    );
  }

  async function emitStoredRecord(record: StoredAgentRecord): Promise<AgentSnapshotPayload> {
    const payload = deps.buildStoredAgentPayload(record);
    const sub = subscription;
    if (!sub) {
      return payload;
    }

    const project = payload.workspaceId
      ? await deps.buildProjectPlacementForWorkspaceId(payload.workspaceId)
      : null;
    if (
      !project ||
      !((await deps.includesWorkspace?.(payload, sub.backgroundVisibility ?? false)) ?? true)
    ) {
      bufferOrEmit(sub, {
        kind: "remove",
        agentId: payload.id,
      });
      return payload;
    }

    const matches = matchesAgentUpdatesFilter({
      agent: payload,
      project,
      filter: sub.filter,
    });
    bufferOrEmit(
      sub,
      matches
        ? {
            kind: "upsert",
            agent: payload,
            project,
          }
        : {
            kind: "remove",
            agentId: payload.id,
          },
    );
    return payload;
  }

  function triggerWorkspaceUpdate(workspaceId: string): Promise<void> {
    const update = deps.emitWorkspaceUpdateForWorkspaceId(workspaceId).catch((error) => {
      deps.logger.error({ err: error }, "Failed to emit agent update");
    });
    pendingWorkspaceUpdates.add(update);
    void update.finally(() => {
      pendingWorkspaceUpdates.delete(update);
    });
    return update;
  }

  /** Publishes the agent row and returns the workspace whose update it owes. */
  async function emitLiveAgentUpdate(payload: AgentSnapshotPayload): Promise<string | undefined> {
    try {
      const sub = subscription;
      payload = await deps.enrichAgentPayload(payload);
      if (sub) {
        const project = payload.workspaceId
          ? await deps.buildProjectPlacementForWorkspaceId(payload.workspaceId)
          : null;
        if (
          !project ||
          !((await deps.includesWorkspace?.(payload, sub.backgroundVisibility ?? false)) ?? true)
        ) {
          bufferOrEmit(sub, {
            kind: "remove",
            agentId: payload.id,
          });
        } else {
          const matches = matchesAgentUpdatesFilter({
            agent: payload,
            project,
            filter: sub.filter,
          });

          if (matches) {
            bufferOrEmit(sub, {
              kind: "upsert",
              agent: payload,
              project,
            });
          } else {
            bufferOrEmit(sub, {
              kind: "remove",
              agentId: payload.id,
            });
          }
        }
      }

      // A lifecycle change updates exactly the agent's owning workspace, never
      // every workspace sharing its cwd. Ownership is the agent's workspaceId.
      return payload.workspaceId;
    } catch (error) {
      deps.logger.error({ err: error }, "Failed to emit agent update");
      return undefined;
    }
  }

  function enqueueAgentUpdate(
    agentId: string,
    emitUpdate: () => void | Promise<void>,
  ): Promise<void> {
    const previous = liveAgentUpdateTails.get(agentId) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(emitUpdate);
    liveAgentUpdateTails.set(agentId, next);
    void next.finally(() => {
      if (liveAgentUpdateTails.get(agentId) === next) {
        liveAgentUpdateTails.delete(agentId);
      }
    });
    return next;
  }

  function forwardLiveAgent(agent: ManagedAgent): Promise<void> {
    const payload = toAgentPayload(agent);
    // Keep workspace broadcasts off the per-agent queue so a slow workspace rebuild cannot
    // stall a subsequent agent_update (for example, running -> idle) or agent_stream frame.
    let workspaceUpdate: Promise<void> | null = null;
    const agentUpdate = enqueueAgentUpdate(payload.id, async () => {
      const workspaceId = await emitLiveAgentUpdate(payload);
      if (workspaceId) workspaceUpdate = triggerWorkspaceUpdate(workspaceId);
    });
    return agentUpdate.then(() => workspaceUpdate ?? undefined);
  }

  async function forwardStoredAgent(record: StoredAgentRecord): Promise<void> {
    await emitStoredRecord(record);
    if (record.workspaceId) await deps.emitWorkspaceUpdateForWorkspaceId(record.workspaceId);
  }

  function removeAgent(agentId: string): Promise<void> {
    return enqueueAgentUpdate(agentId, () => {
      if (subscription) {
        bufferOrEmit(subscription, { kind: "remove", agentId });
      }
    });
  }

  async function flushPendingUpdates(): Promise<void> {
    if (liveAgentUpdateTails.size === 0 && pendingWorkspaceUpdates.size === 0) return;
    // Await currently queued agent updates first (which may trigger workspace broadcasts),
    // then settle any pending workspace updates.
    if (liveAgentUpdateTails.size > 0) {
      await Promise.allSettled(liveAgentUpdateTails.values());
    }
    if (pendingWorkspaceUpdates.size > 0) {
      await Promise.allSettled(pendingWorkspaceUpdates);
    }
  }

  function runAfterUpdates(agentId: string, action: () => void): Promise<void> {
    if (!liveAgentUpdateTails.has(agentId)) {
      action();
      return Promise.resolve();
    }
    return enqueueAgentUpdate(agentId, action);
  }

  function dispose(): void {
    subscription = null;
  }

  return {
    beginSubscription,
    flushBootstrapped,
    clearSubscription,
    hasSubscription,
    includesLiveAgent,
    forwardLiveAgent,
    emitStoredRecord,
    forwardStoredAgent,
    removeAgent,
    flushPendingUpdates,
    runAfterUpdates,
    dispose,
  };
}
