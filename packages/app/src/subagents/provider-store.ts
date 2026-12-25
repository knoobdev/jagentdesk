import type {
  AgentStreamEventPayload,
  ProviderSubagentDescriptorPayload,
  SessionOutboundMessage,
} from "@jagentdesk/protocol/messages";
import {
  DaemonConnectionError,
  type DaemonClient,
} from "@jagentdesk/client/internal/daemon-client";
import { create } from "zustand";
import { applyStreamEvent } from "@/types/stream";
import {
  processTimelineResponse,
  processAgentStreamEvent,
  type TimelineCursor,
} from "@/timeline/session-stream-reducers";
import type { StreamItem } from "@/types/stream";
import type { AgentLifecycleStatus } from "@jagentdesk/protocol/agent-lifecycle";

type ProviderSubagentUpdate = Extract<
  SessionOutboundMessage,
  { type: "agent.provider_subagents.update" }
>["payload"];
export type ProviderSubagentTimelineUpdate = Extract<ProviderSubagentUpdate, { kind: "timeline" }>;

export interface ProviderSubagentTimelineState {
  tail: StreamItem[];
  head: StreamItem[];
  epoch: string | null;
  lastSeq: number;
  hasOlder: boolean;
  cursor: TimelineCursor | undefined;
  /** False until the first history page, which may hold no rows, is in. */
  historyRead: boolean;
  /**
   * Rows that streamed past the history read so far. The next page is older than them when it was
   * on its way while they arrived, so they are applied again on top of it.
   */
  ahead: ProviderSubagentTimelineUpdate[];
  needsRefresh: boolean;
}

/** Past this many rows the oldest go; a page too old to join what is left is read again. */
const MAX_ROWS_AHEAD = 200;

interface ProviderSubagentState {
  descriptors: Map<string, ProviderSubagentDescriptorPayload>;
  timelines: Map<string, ProviderSubagentTimelineState>;
  hiddenFromTrack: Set<string>;
  /** Parents whose list this client asked for, so a resubscribed update feed can catch them up. */
  trackedParents: Set<string>;
  trackParent(serverId: string, parentAgentId: string): void;
  hideFinishedForParent(serverId: string, parentAgentId: string): void;
  replaceList(
    serverId: string,
    parentAgentId: string,
    subagents: ProviderSubagentDescriptorPayload[],
  ): void;
  applyUpdate(serverId: string, payload: ProviderSubagentUpdate): void;
  /** Applies streamed rows, in order, as one store change. */
  applyTimelineUpdates(serverId: string, updates: ProviderSubagentTimelineUpdate[]): void;
  replaceTimeline(
    serverId: string,
    payload: Extract<
      SessionOutboundMessage,
      { type: "agent.provider_subagents.timeline.get.response" }
    >["payload"],
  ): void;
}

export function providerSubagentKey(
  serverId: string,
  parentAgentId: string,
  subagentId: string,
): string {
  return `${serverId}\0${parentAgentId}\0${subagentId}`;
}

export function providerSubagentLifecycleStatus(
  status: ProviderSubagentDescriptorPayload["status"],
): AgentLifecycleStatus {
  if (status === "running") return "running";
  if (status === "failed") return "error";
  return "idle";
}

type ProviderSubagentListClient = Pick<DaemonClient, "listProviderSubagents">;

const pendingListRequests = new WeakMap<ProviderSubagentListClient, Map<string, Promise<void>>>();

export function refreshProviderSubagents(
  client: ProviderSubagentListClient,
  serverId: string,
  parentAgentId: string,
): Promise<void> {
  const requestKey = `${serverId}\0${parentAgentId}`;
  let clientRequests = pendingListRequests.get(client);
  if (!clientRequests) {
    clientRequests = new Map();
    pendingListRequests.set(client, clientRequests);
  }
  const pending = clientRequests.get(requestKey);
  if (pending) return pending;

  useProviderSubagentStore.getState().trackParent(serverId, parentAgentId);
  const request = client
    .listProviderSubagents(parentAgentId)
    .then((payload) => {
      useProviderSubagentStore.getState().replaceList(serverId, parentAgentId, payload.subagents);
      return undefined;
    })
    .finally(() => {
      clientRequests?.delete(requestKey);
    });
  clientRequests.set(requestKey, request);
  return request;
}

function parentPrefix(serverId: string, parentAgentId: string): string {
  return `${serverId}\0${parentAgentId}\0`;
}

/**
 * Updates are not replayed across a reconnect, so a child that finished or started while the
 * update feed was down stays stale until its parent is listed again. Call this once the feed has
 * resubscribed, so every update after the list is delivered.
 */
export async function resyncProviderSubagents(
  client: ProviderSubagentListClient,
  serverId: string,
): Promise<void> {
  const serverPrefix = `${serverId}\0`;
  const parentAgentIds = [...useProviderSubagentStore.getState().trackedParents]
    .filter((key) => key.startsWith(serverPrefix))
    .map((key) => key.slice(serverPrefix.length, -1));
  await Promise.all(
    parentAgentIds.map((parentAgentId) =>
      // A parent that was archived meanwhile has nothing left to catch up.
      refreshProviderSubagents(client, serverId, parentAgentId).catch(() => undefined),
    ),
  );
}

const EMPTY_TIMELINE: ProviderSubagentTimelineState = {
  tail: [],
  head: [],
  epoch: null,
  lastSeq: 0,
  hasOlder: false,
  cursor: undefined,
  historyRead: false,
  ahead: [],
  needsRefresh: false,
};

function providerSubagentTerminalEvent(
  subagent: ProviderSubagentDescriptorPayload,
): AgentStreamEventPayload | null {
  if (subagent.status === "running") {
    return null;
  }
  if (subagent.status === "failed") {
    return { type: "turn_failed", provider: subagent.provider, error: "Subagent failed" };
  }
  if (subagent.status === "canceled") {
    return { type: "turn_canceled", provider: subagent.provider, reason: "canceled" };
  }
  return { type: "turn_completed", provider: subagent.provider };
}

function settleTimeline(
  timeline: ProviderSubagentTimelineState,
  descriptor?: ProviderSubagentDescriptorPayload,
): ProviderSubagentTimelineState {
  const event = descriptor ? providerSubagentTerminalEvent(descriptor) : null;
  if (!event || !descriptor) return timeline;
  return {
    ...timeline,
    ...applyStreamEvent({
      tail: timeline.tail,
      head: timeline.head,
      event,
      timestamp: new Date(descriptor.updatedAt),
    }),
  };
}

function appendRowAhead(
  ahead: ProviderSubagentTimelineUpdate[],
  update: ProviderSubagentTimelineUpdate,
): ProviderSubagentTimelineUpdate[] {
  const kept = ahead.slice(1 - MAX_ROWS_AHEAD);
  const { item } = update;
  if (item.type !== "tool_call") return [...kept, update];
  // Each update of a tool call repeats its whole output, so its earlier rows share the newest.
  for (const [index, row] of kept.entries()) {
    if (row.item.type === "tool_call" && row.item.callId === item.callId) {
      kept[index] = { ...row, item };
    }
  }
  return [...kept, update];
}

function applyTimelineUpdate(
  current: ProviderSubagentTimelineState,
  update: ProviderSubagentTimelineUpdate,
): ProviderSubagentTimelineState {
  if ((current.epoch && current.epoch !== update.epoch) || update.seq <= current.lastSeq) {
    return current;
  }
  const next = processAgentStreamEvent({
    currentTail: current.tail,
    currentHead: current.head,
    currentCursor: current.cursor,
    hasAuthoritativeBaseline: current.historyRead,
    event: { type: "timeline", provider: update.provider, item: update.item },
    timestamp: new Date(update.timestamp),
    seq: update.seq,
    epoch: update.epoch,
  });
  const isGap = next.sideEffects.some((effect) => effect.type === "catch_up");
  return {
    ...current,
    tail: next.tail,
    head: next.head,
    epoch: update.epoch,
    lastSeq: update.seq,
    cursor: next.cursor ?? current.cursor,
    ahead: isGap || !current.historyRead ? appendRowAhead(current.ahead, update) : current.ahead,
    needsRefresh: current.needsRefresh || isGap,
  };
}

/** How many panes show each child. A child no pane shows keeps no streamed rows (spec 47.1). */
const watchers = new Map<string, number>();
function watchedSubagents(serverId: string): Array<{ parentAgentId: string; subagentId: string }> {
  return [...watchers.keys()].flatMap((key) => {
    const [watchedServerId, parentAgentId, subagentId] = key.split("\0");
    return watchedServerId === serverId ? [{ parentAgentId, subagentId }] : [];
  });
}

/** Children whose last pane closed, oldest first; they paint from their rows when reopened. */
const closedChildren = new Set<string>();
const CLOSED_CHILD_CAP = 16;

function watchProviderSubagentTimeline(key: string): () => void {
  watchers.set(key, (watchers.get(key) ?? 0) + 1);
  closedChildren.delete(key);
  let watching = true;
  return () => {
    if (!watching) return;
    watching = false;
    const remaining = (watchers.get(key) ?? 1) - 1;
    if (remaining > 0) {
      watchers.set(key, remaining);
      return;
    }
    watchers.delete(key);
    closedChildren.add(key);
    const evicted = [...closedChildren].slice(0, -CLOSED_CHILD_CAP);
    if (evicted.length === 0) return;
    for (const evictedKey of evicted) closedChildren.delete(evictedKey);
    useProviderSubagentStore.setState((state) => {
      const timelines = new Map(state.timelines);
      for (const evictedKey of evicted) timelines.delete(evictedKey);
      return { timelines };
    });
  };
}

export const useProviderSubagentStore = create<ProviderSubagentState>((set, get) => ({
  descriptors: new Map(),
  timelines: new Map(),
  hiddenFromTrack: new Set(),
  trackedParents: new Set(),
  trackParent(serverId, parentAgentId) {
    set((state) => {
      const prefix = parentPrefix(serverId, parentAgentId);
      if (state.trackedParents.has(prefix)) return state;
      return { trackedParents: new Set(state.trackedParents).add(prefix) };
    });
  },
  hideFinishedForParent(serverId, parentAgentId) {
    set((state) => {
      const prefix = parentPrefix(serverId, parentAgentId);
      const hiddenFromTrack = new Set(state.hiddenFromTrack);
      for (const [key, subagent] of state.descriptors) {
        if (key.startsWith(prefix) && subagent.status !== "running") {
          hiddenFromTrack.add(key);
        }
      }
      return { hiddenFromTrack };
    });
  },
  replaceList(serverId, parentAgentId, subagents) {
    set((state) => {
      const prefix = parentPrefix(serverId, parentAgentId);
      const descriptors = new Map(
        [...state.descriptors].filter(([key]) => !key.startsWith(prefix)),
      );
      const hiddenFromTrack = new Set(state.hiddenFromTrack);
      for (const subagent of subagents) {
        const key = providerSubagentKey(serverId, parentAgentId, subagent.id);
        descriptors.set(key, subagent);
        if (subagent.status === "running") {
          hiddenFromTrack.delete(key);
        }
      }
      const retainedKeys = new Set(descriptors.keys());
      const timelines = new Map(
        [...state.timelines].filter(([key]) => !key.startsWith(prefix) || retainedKeys.has(key)),
      );
      for (const subagent of subagents) {
        const key = providerSubagentKey(serverId, parentAgentId, subagent.id);
        const current = timelines.get(key);
        const previous = state.descriptors.get(key);
        if (current && previous?.status !== subagent.status) {
          timelines.set(key, settleTimeline(current, subagent));
        }
      }
      return { descriptors, timelines, hiddenFromTrack };
    });
  },
  applyUpdate(serverId, payload) {
    if (payload.kind === "timeline") {
      get().applyTimelineUpdates(serverId, [payload]);
      return;
    }
    set((state) => {
      if (payload.kind === "upsert") {
        const key = providerSubagentKey(
          serverId,
          payload.subagent.parentAgentId,
          payload.subagent.id,
        );
        const descriptors = new Map(state.descriptors);
        const hiddenFromTrack = new Set(state.hiddenFromTrack);
        const previous = descriptors.get(key);
        descriptors.set(key, payload.subagent);
        if (payload.subagent.status === "running") {
          hiddenFromTrack.delete(key);
        }
        let timelines = state.timelines;
        const current = state.timelines.get(key);
        if (current && previous?.status !== payload.subagent.status) {
          timelines = new Map(state.timelines);
          timelines.set(key, settleTimeline(current, payload.subagent));
        }
        return { descriptors, timelines, hiddenFromTrack };
      }
      const key = providerSubagentKey(serverId, payload.parentAgentId, payload.subagentId);
      const descriptors = new Map(state.descriptors);
      descriptors.delete(key);
      const timelines = new Map(state.timelines);
      timelines.delete(key);
      return { descriptors, timelines };
    });
  },
  applyTimelineUpdates(serverId, updates) {
    set((state) => {
      const changed = new Map<string, ProviderSubagentTimelineState>();
      for (const update of updates) {
        const key = providerSubagentKey(serverId, update.parentAgentId, update.subagentId);
        if (!watchers.has(key)) continue;
        const current = changed.get(key) ?? state.timelines.get(key) ?? EMPTY_TIMELINE;
        const next = applyTimelineUpdate(current, update);
        if (next !== current) changed.set(key, next);
      }
      if (changed.size === 0) return state;
      const timelines = new Map(state.timelines);
      for (const [key, timeline] of changed) {
        timelines.set(key, settleTimeline(timeline, state.descriptors.get(key)));
      }
      return { timelines };
    });
  },
  replaceTimeline(serverId, payload) {
    const provider = payload.provider;
    if (!provider) {
      return;
    }
    set((state) => {
      const key = providerSubagentKey(serverId, payload.parentAgentId, payload.subagentId);
      const current = state.timelines.get(key) ?? EMPTY_TIMELINE;
      const isOlderPage = payload.direction === "before";
      // Normalize optional wire metadata at the child timeline boundary. Legacy
      // notices are complete singleton items; history always comes from a projected host.
      const entries = payload.rows.map((row) => ({
        ...row,
        provider,
        seqStart: row.seqStart ?? row.seq,
        seqEnd: row.seqEnd ?? row.seq,
      }));
      const result = processTimelineResponse({
        payload: {
          ...payload,
          agentId: payload.subagentId,
          projection: "projected",
          startCursor:
            payload.startCursor ??
            (entries.length ? { seq: Math.min(...entries.map((entry) => entry.seqStart)) } : null),
          endCursor:
            payload.endCursor ??
            (entries.length ? { seq: Math.max(...entries.map((entry) => entry.seqEnd)) } : null),
          entries,
        },
        // Rows shown before the first page are all in `ahead`, so they are not merged into it.
        currentTail: current.historyRead ? current.tail : [],
        currentHead: current.historyRead ? current.head : [],
        currentCursor: current.cursor,
        isInitializing: current.cursor === undefined,
        hasActiveInitDeferred: current.cursor === undefined,
        initRequestDirection: "tail",
        sendingClientMessageIds: [],
      });
      const cursor = result.cursor ?? undefined;
      const endSeq = cursor?.endSeq ?? 0;
      let next: ProviderSubagentTimelineState = {
        tail: result.tail,
        head: result.head,
        epoch: payload.epoch,
        lastSeq: isOlderPage ? current.lastSeq : endSeq,
        cursor,
        historyRead: true,
        ahead: isOlderPage ? current.ahead : [],
        hasOlder: result.older === "unchanged" ? current.hasOlder : result.older === "available",
        needsRefresh: isOlderPage
          ? current.needsRefresh
          : payload.hasNewer && result.sideEffects.some((effect) => effect.type === "catch_up"),
      };
      if (!isOlderPage) {
        for (const update of current.ahead) next = applyTimelineUpdate(next, update);
      }
      const timelines = new Map(state.timelines);
      timelines.set(key, settleTimeline(next, state.descriptors.get(key)));
      return { timelines };
    });
  },
}));

/** Owns child history bootstrap and recovery while a pane observes the child. */
export function observeProviderSubagentTimeline({
  client,
  serverId,
  parentAgentId,
  subagentId,
  limit,
  reportError,
}: {
  client: Pick<
    DaemonClient,
    "fetchProviderSubagentTimeline" | "setProviderSubagentTimelineSubscription"
  >;
  serverId: string;
  parentAgentId: string;
  subagentId: string;
  limit: number;
  reportError: (error: unknown) => void;
}): () => void {
  const key = providerSubagentKey(serverId, parentAgentId, subagentId);
  const announceWatched = () => {
    client
      .setProviderSubagentTimelineSubscription(watchedSubagents(serverId))
      .catch((error: unknown) => {
        // The pane observes the child again after a reconnect, which announces it again.
        if (!(error instanceof DaemonConnectionError)) reportError(error);
      });
  };
  const stopWatching = watchProviderSubagentTimeline(key);
  // Before the history read, so no row falls between the page and the live rows.
  announceWatched();
  let active = true;
  let fetching = false;
  let disconnected = false;
  const refresh = async () => {
    if (!active || fetching) return;
    fetching = true;
    disconnected = false;
    let succeeded = false;
    try {
      const payload = await client.fetchProviderSubagentTimeline(parentAgentId, subagentId, {
        direction: "tail",
        limit,
      });
      if (active) useProviderSubagentStore.getState().replaceTimeline(serverId, payload);
      succeeded = true;
    } catch (error) {
      // A later stream update or reopening the pane retries a disconnected read.
      if (!(error instanceof DaemonConnectionError)) throw error;
      disconnected = true;
    } finally {
      fetching = false;
      if (
        succeeded &&
        active &&
        useProviderSubagentStore.getState().timelines.get(key)?.needsRefresh
      )
        requestRefresh();
    }
  };
  const requestRefresh = () => {
    void refresh().catch(reportError);
  };
  const unsubscribe = useProviderSubagentStore.subscribe((state, previous) => {
    const timeline = state.timelines.get(key);
    const streamed = timeline !== previous.timelines.get(key);
    if (timeline?.needsRefresh || (disconnected && streamed)) requestRefresh();
  });
  requestRefresh();
  return () => {
    active = false;
    unsubscribe();
    stopWatching();
    announceWatched();
  };
}
