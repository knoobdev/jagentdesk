import { replaceWithCanonicalStream } from "@/types/stream";
import {
  planTimelineCatchUpAfter,
  planTimelineCatchUpPastApplied,
  planTimelineTailFetch,
  planTimelineResumeFetch,
  type ProjectedTimelineForwardFetchPlan,
} from "./timeline-sync-plan";
import type { CachedTimeline } from "@/runtime/replica-cache";
import {
  selectAgentTimelineState,
  selectAgentUnsettledTurn,
  useSessionStore,
  type AgentTimelineCursorState,
  type AgentTimelineState,
  type SessionState,
} from "@/stores/session-store";
import { useCreateFlowStore } from "@/stores/create-flow-store";
import type { AgentSnapshotPayload, SessionOutboundMessage } from "@jagentdesk/protocol/messages";
import { getSendingClientMessageIds } from "@/composer/submission/model";
import {
  getInitDeferred,
  getInitKey,
  rejectInitDeferred,
  resolveInitDeferred,
} from "@/utils/agent-initialization";
import {
  createSessionAgentStreamReducerQueue,
  type AgentStreamReducerEvent,
  type ProcessTimelineResponseOutput,
  processTimelineResponse,
} from "./session-stream-reducers";
import { isTimelineResumeSnapshotAuthoritative } from "./timeline-sync-plan";
import { estimateTimelineText } from "./resident-timeline-size";

export interface TimelineReplicaStorage {
  readTimeline(serverId: string, agentId: string): Promise<CachedTimeline | undefined>;
  commitTimeline(serverId: string, agentId: string, timeline: CachedTimeline): void;
}

async function prepareCachedTimeline(input: {
  serverId: string;
  agentId: string;
  storage: TimelineReplicaStorage;
  prepareAgent: (agentId: string) => Promise<void>;
  isTurnSettled: () => boolean;
}): Promise<CachedTimeline | undefined> {
  const before = useSessionStore.getState().sessions[input.serverId];
  const beforeTimeline = selectAgentTimelineState(before, input.agentId);
  if (beforeTimeline.status === "synced") return undefined;
  const [stored] = await Promise.all([
    input.storage.readTimeline(input.serverId, input.agentId),
    input.prepareAgent(input.agentId),
  ]);
  if (!stored) return undefined;
  const session = useSessionStore.getState().sessions[input.serverId];
  const currentTimeline = selectAgentTimelineState(session, input.agentId);
  const currentHead = session?.agentStreamHead.get(input.agentId);
  if (currentTimeline.status === "synced") return undefined;
  if (!stored.range) {
    if (beforeTimeline.status === "painted") {
      return currentTimeline.status === "painted" && currentTimeline.items === beforeTimeline.items
        ? stored
        : undefined;
    }
    if (currentTimeline.status !== "cold") return undefined;
  }
  const liveItems =
    currentTimeline.status === "painted"
      ? [...currentTimeline.items, ...(currentHead ?? [])]
      : (currentHead ?? []);
  const replacement = replaceWithCanonicalStream({
    canonical: stored.items,
    previousTail: [],
    previousHead: liveItems,
    sendingClientMessageIds: getSendingClientMessageIds(
      session?.messageSubmissions.get(input.agentId),
    ),
    preserveContinuity: true,
    // Display-only rows claim no coverage over the live head.
    canonicalCoverage: stored.range ?? {
      epoch: liveItems.find((item) => item.timelineCursor)?.timelineCursor?.epoch ?? "",
      endSeq: null,
    },
  });
  useSessionStore.getState().applyAgentTimelineResponseState(input.serverId, input.agentId, {
    items: replacement.tail,
    head: replacement.head,
    range: stored.range,
    older: stored.hasOlder ? "available" : "none",
    newer: false,
    synchronized: false,
    acknowledgedClientMessageIds: replacement.acknowledgedClientMessageIds,
    unsettledTurn: input.isTurnSettled() ? undefined : stored.unsettledTurn,
  });
  return stored;
}

export interface TimelineReplica {
  prepare(agentId: string): Promise<void>;
  readCursor(agentId: string): { epoch: string; endSeq: number } | undefined;
  readRange(agentId: string): AgentTimelineCursorState | undefined;
  timelineUpdated(agentId: string): void;
  catchUpOwed(agentId: string): void;
  catchUpSettled(agentId: string): void;
  /** Forgets a released chat's cached range, so showing it again reads the cache afresh. */
  release(agentId: string): void;
}

class TimelineReplicaOwner implements TimelineReplica {
  private readonly cachedRanges = new Map<string, AgentTimelineCursorState>();
  private readonly preparations = new Map<string, Promise<void>>();
  // A cache read in flight still carries the turn as it was saved. Once the catch-up has
  // settled, that turn must not come back with the cached messages.
  private readonly settledDuringPreparation = new Set<string>();

  constructor(
    private readonly serverId: string,
    private readonly storage: TimelineReplicaStorage,
    private readonly prepareAgent: (agentId: string) => Promise<void>,
  ) {}

  async prepare(agentId: string): Promise<void> {
    const existing = this.preparations.get(agentId);
    if (existing) return existing;
    const timeline = selectAgentTimelineState(
      useSessionStore.getState().sessions[this.serverId],
      agentId,
    );
    // A route and the visible-chat owner can both prepare before catch-up finishes.
    // Repainting that same cache would treat its history as a live head.
    if (timeline.status !== "cold" && this.cachedRanges.has(agentId)) {
      return;
    }
    const preparation = this.load(agentId).finally(() => {
      if (this.preparations.get(agentId) === preparation) {
        this.preparations.delete(agentId);
        this.settledDuringPreparation.delete(agentId);
      }
    });
    this.preparations.set(agentId, preparation);
    return preparation;
  }

  private async load(agentId: string): Promise<void> {
    const stored = await prepareCachedTimeline({
      serverId: this.serverId,
      agentId,
      storage: this.storage,
      prepareAgent: this.prepareAgent,
      isTurnSettled: () => this.settledDuringPreparation.has(agentId),
    }).finally(() => useSessionStore.getState().markCachedTimelineRestored(this.serverId, agentId));
    if (!stored) return;
    if (stored.range) {
      this.cachedRanges.set(agentId, stored.range);
    }
  }

  readCursor(agentId: string): { epoch: string; endSeq: number } | undefined {
    const range = this.cachedRanges.get(agentId);
    return range ? { epoch: range.epoch, endSeq: range.endSeq } : undefined;
  }

  readRange(agentId: string): AgentTimelineCursorState | undefined {
    return this.cachedRanges.get(agentId);
  }

  timelineUpdated(agentId: string): void {
    const session = useSessionStore.getState().sessions[this.serverId];
    const timeline = selectAgentTimelineState(session, agentId);
    if (timeline.status === "cold") return;
    if (timeline.status === "synced") this.cachedRanges.delete(agentId);
    this.storage.commitTimeline(this.serverId, agentId, {
      agentId,
      items: [...timeline.items, ...(session?.agentStreamHead.get(agentId) ?? [])],
      range: timeline.status === "synced" ? timeline.range : null,
      hasOlder: timeline.status === "synced" && timeline.older === "available",
      unsettledTurn: selectAgentUnsettledTurn(session, agentId),
    });
  }

  catchUpOwed(agentId: string): void {
    this.settledDuringPreparation.delete(agentId);
    const store = useSessionStore.getState();
    const openTurn = selectAgentUnsettledTurn(store.sessions[this.serverId], agentId);
    if (openTurn) store.setAgentTimelineUnsettledTurn(this.serverId, agentId, openTurn);
  }

  catchUpSettled(agentId: string): void {
    if (this.preparations.has(agentId)) this.settledDuringPreparation.add(agentId);
    useSessionStore.getState().setAgentTimelineUnsettledTurn(this.serverId, agentId, null);
  }

  release(agentId: string): void {
    this.cachedRanges.delete(agentId);
  }
}

export function createTimelineReplica(input: {
  serverId: string;
  storage: TimelineReplicaStorage;
  prepareAgent: (agentId: string) => Promise<void>;
}): TimelineReplica {
  return new TimelineReplicaOwner(input.serverId, input.storage, input.prepareAgent);
}

export interface TimelinePageResult {
  hasNewer: boolean;
  endCursor: { epoch: string; seq: number } | null;
}

export type TimelineResponsePayload = Extract<
  SessionOutboundMessage,
  { type: "fetch_agent_timeline_response" }
>["payload"];

function clearAgentInitializingFlag(serverId: string, agentId: string): void {
  useSessionStore.getState().setInitializingAgents(serverId, (previous) => {
    if (previous.get(agentId) !== true) return previous;
    const next = new Map(previous);
    next.set(agentId, false);
    return next;
  });
}

function commitProcessedTimeline(input: {
  serverId: string;
  payload: TimelineResponsePayload;
  result: ProcessTimelineResponseOutput;
  timeline: AgentTimelineState;
  currentCursor: AgentTimelineCursorState | undefined;
  synchronized: boolean;
}): void {
  const { serverId, payload, result, timeline, currentCursor, synchronized } = input;
  const agentId = payload.agentId;
  const store = useSessionStore.getState();
  if (result.commit !== "discard") {
    store.applyAgentTimelineResponseState(serverId, agentId, {
      items: result.tail,
      head: result.head,
      range: result.cursorChanged ? (result.cursor ?? null) : (currentCursor ?? null),
      older: result.older,
      newer:
        payload.direction === "before"
          ? timeline.status === "synced" && timeline.newer === "available"
          : payload.hasNewer,
      synchronized,
      acknowledgedClientMessageIds: result.acknowledgedClientMessageIds,
    });
    return;
  }
  if (result.acknowledgedClientMessageIds.length > 0) {
    store.setAgentStreamState(serverId, agentId, {
      acknowledgedClientMessageIds: result.acknowledgedClientMessageIds,
    });
  }
  if (payload.direction !== "before") {
    store.setAgentTimelineHasNewer(serverId, (current) => {
      const next = new Map(current);
      next.set(agentId, payload.hasNewer);
      return next;
    });
  }
  store.markAgentHistorySynchronized(serverId, agentId);
  if (synchronized) store.setAgentTimelineUnsettledTurn(serverId, agentId, null);
}

function finalizeProcessedTimeline(input: {
  serverId: string;
  agentId: string;
  initKey: string;
  result: ProcessTimelineResponseOutput;
  synchronized: boolean;
  recoverGap: (agentId: string, cursor: { epoch: string; endSeq: number }) => void;
}): void {
  for (const effect of input.result.sideEffects) {
    if (effect.type === "catch_up") input.recoverGap(input.agentId, effect.cursor);
  }
  if (input.result.clearInitializing) {
    clearAgentInitializingFlag(input.serverId, input.agentId);
  }
  if (input.synchronized) {
    useCreateFlowStore
      .getState()
      .clearByAgent({ serverId: input.serverId, agentId: input.agentId });
  }
  if (input.result.initResolution === "resolve") resolveInitDeferred(input.initKey);
}

function applyAuthoritativeTimelineResponse(input: {
  serverId: string;
  payload: TimelineResponsePayload;
  cachedCursor?: AgentTimelineCursorState;
  recoverGap: (agentId: string, cursor: { epoch: string; endSeq: number }) => void;
}): boolean {
  const { serverId, payload } = input;
  const agentId = payload.agentId;
  const initKey = getInitKey(serverId, agentId);
  const session = useSessionStore.getState().sessions[serverId];
  const timeline = selectAgentTimelineState(session, agentId);
  const activeInitDeferred = getInitDeferred(initKey);
  const currentCursor =
    timeline.status === "synced" ? (timeline.range ?? undefined) : input.cachedCursor;
  const result = processTimelineResponse({
    payload,
    currentTail: timeline.status === "cold" ? [] : timeline.items,
    currentHead: session?.agentStreamHead.get(agentId) ?? [],
    currentCursor,
    isInitializing: session?.initializingAgents.get(agentId) === true,
    hasActiveInitDeferred: Boolean(activeInitDeferred),
    initRequestDirection: activeInitDeferred?.requestDirection ?? "tail",
    sendingClientMessageIds: getSendingClientMessageIds(session?.messageSubmissions.get(agentId)),
  });

  if (result.error) {
    if (result.clearInitializing) clearAgentInitializingFlag(serverId, agentId);
    if (result.initResolution === "reject") rejectInitDeferred(initKey, new Error(result.error));
    return false;
  }

  const synchronized = isTimelineResumeSnapshotAuthoritative({
    direction: payload.direction,
    hasNewer: payload.hasNewer,
    error: payload.error,
  });
  commitProcessedTimeline({ serverId, payload, result, timeline, currentCursor, synchronized });
  finalizeProcessedTimeline({
    serverId,
    agentId,
    initKey,
    result,
    synchronized,
    recoverGap: input.recoverGap,
  });
  return true;
}

/**
 * Measured on a dev daemon: set_subscription answers in a mean of 1.4 ms, p99 per-window max
 * 107 ms, max 227 ms. A check slower than this is slow enough to say so on screen.
 */
export const FRESHNESS_CHECK_QUIET_MS = 500;

export type TimelineFreshness = "current" | "behind";

/** The empty after page the daemon would have returned for a cursor already at the head. */
function buildCurrentTimelinePage(
  agentId: string,
  cursor: { epoch: string; endSeq: number },
): TimelineResponsePayload {
  return {
    requestId: "",
    agentId,
    agent: null,
    direction: "after",
    projection: "projected",
    epoch: cursor.epoch,
    reset: false,
    staleCursor: false,
    gap: false,
    window: { minSeq: 0, maxSeq: cursor.endSeq, nextSeq: cursor.endSeq + 1 },
    startCursor: null,
    endCursor: null,
    hasOlder: false,
    hasNewer: false,
    entries: [],
    error: null,
  };
}

export interface TimelineSubscriptionAnswer {
  timelines?: Record<string, TimelineFreshness>;
  agents?: Record<string, AgentSnapshotPayload>;
}

export interface ViewedTimelineSyncPorts {
  initialDeliveryMode: TimelineDeliveryMode;
  readCursor(agentId: string): { epoch: string; endSeq: number } | undefined;
  prepare(agentId: string): Promise<void>;
  /**
   * Whether the agent left the active list: it, or its workspace, is archived. A hidden chat
   * of an archived agent leaves the opened chats, so showing it again reads it afresh.
   */
  isArchived(agentId: string): boolean;
  replaceDemandedAgentIds(agentIds: string[]): void;
  onCatchUpOwed(agentId: string): void;
  onCatchUpSettled(agentId: string): void;
  canCheckFreshness(): boolean;
  setSubscription(
    agentIds: string[],
    cursors?: Record<string, { epoch: string; seq: number }>,
  ): Promise<TimelineSubscriptionAnswer | void>;
  applyCurrentTimeline(agentId: string): void;
  fetchPage(
    agentId: string,
    request: ProjectedTimelineForwardFetchPlan,
  ): Promise<TimelinePageResult>;
  /**
   * Installs the daemon's latest bounded tail in place of the chat's history. A resume whose
   * first page reports more newer history lands here instead of replaying every missed page.
   */
  fetchLatestTail(agentId: string): Promise<TimelinePageResult>;
  reportError(error: unknown): void;
  schedule(task: () => void, delayMs: number): () => void;
}

export type TimelineDeliveryMode = "legacy" | "selective";
type FreshnessCheckReason = "open" | "reconnect" | "resume";

export type ViewedTimelineStatus =
  | "ready"
  | "checking"
  | "reattaching"
  | "pending"
  | "error"
  // A retry the user asked for and that has not settled yet.
  | "retrying";

export interface ViewedTimelineUiBridge {
  replaceVisibleAgentIds(sourceId: string, agentIds: string[]): void;
  subscribe(listener: () => void): () => void;
  getAgentTimelineStatus(agentId: string): ViewedTimelineStatus;
  getAgentTimelineError(agentId: string): string | null;
  retryVisibleAgentTimeline(agentId: string): void;
}

export interface ViewedTimelineSync extends ViewedTimelineUiBridge {
  setActive(active: boolean): void;
  setConnected(connected: boolean): void;
  setDeliveryMode(mode: TimelineDeliveryMode): void;
  reconcileAgent(agentId: string): void;
  recoverGap(agentId: string, cursor: { epoch: string; endSeq: number }): void;
  dispose(): void;
}

/** What the timeline owner needs from membership beyond the UI-facing surface. */
export interface ViewedTimelineMembership extends ViewedTimelineSync {
  isVisible(agentId: string): boolean;
  /** Re-reads `isArchived` for the opened chats, after the active list changed. */
  archiveChanged(): void;
}

export type ViewedTimelineOwnerPorts = Omit<
  ViewedTimelineSyncPorts,
  | "prepare"
  | "isArchived"
  | "replaceDemandedAgentIds"
  | "onCatchUpOwed"
  | "onCatchUpSettled"
  | "applyCurrentTimeline"
>;

export interface ViewedTimelineOwner extends ViewedTimelineSync {
  applyTimelineResponse(payload: TimelineResponsePayload): void;
  enqueueStreamEvent(agentId: string, event: AgentStreamReducerEvent): void;
  flushStreamAgent(agentId: string): void;
}

export function createViewedTimelineOwner(input: {
  serverId: string;
  replica: TimelineReplica;
  replaceDemandedAgentIds: (agentIds: string[]) => void;
  ports: ViewedTimelineOwnerPorts;
}): ViewedTimelineOwner {
  const isArchived = (agentId: string) =>
    isAgentArchived(useSessionStore.getState().sessions[input.serverId], agentId);
  // Active chats stay resident while hidden so switching back needs no fetch, but only the
  // most recently shown ones (spec 47.1 "bounded data"): one session of opening agents must not
  // keep every timeline it touched. A chat pushed past the cap is released like a hidden archived
  // one, and showing it again paints it from the replica cache and catches up from its cursor.
  // An archived chat is resident only while it is shown, as when it is open from History.
  // The cap counts chats and text: a tail page holds the whole last turn, which can be thousands
  // of rows of tool output, so sixteen hidden long chats held gigabytes (spec 47.2 B13). The
  // most recently hidden chat always stays, so switching back and forth never refetches.
  const recentlyShown = new Set<string>();
  const pushedOut = new Set<string>();
  const hiddenTimelineText = (agentId: string) => {
    const session = useSessionStore.getState().sessions[input.serverId];
    return (
      estimateTimelineText(session?.agentStreamTail.get(agentId)) +
      estimateTimelineText(session?.agentStreamHead.get(agentId))
    );
  };
  const markShown = (agentIds: readonly string[]) => {
    for (const agentId of agentIds) {
      recentlyShown.delete(agentId);
      recentlyShown.add(agentId);
      pushedOut.delete(agentId);
    }
  };
  // Runs after the visible set changed, so the chat that was just hidden counts as hidden.
  const pushOutHidden = (): boolean => {
    let pushed = false;
    let hiddenCount = 0;
    let hiddenText = 0;
    const newestLast = [...recentlyShown];
    for (let index = newestLast.length - 1; index >= 0; index -= 1) {
      const agentId = newestLast[index]!;
      if (sync.isVisible(agentId)) continue;
      hiddenCount += 1;
      hiddenText += hiddenTimelineText(agentId);
      const fits =
        hiddenCount <= RESIDENT_HIDDEN_TIMELINE_CAP &&
        hiddenText <= RESIDENT_HIDDEN_TIMELINE_TEXT_BUDGET;
      if (hiddenCount === 1 || fits) continue;
      recentlyShown.delete(agentId);
      pushedOut.add(agentId);
      pushed = true;
    }
    return pushed;
  };
  const hasSendingMessage = (agentId: string) =>
    getSendingClientMessageIds(
      useSessionStore.getState().sessions[input.serverId]?.messageSubmissions.get(agentId),
    ).length > 0;
  const isReleasable = (agentId: string) =>
    isArchived(agentId) || (pushedOut.has(agentId) && !hasSendingMessage(agentId));
  const isResident = (agentId: string) => sync.isVisible(agentId) || !isReleasable(agentId);
  const sync = createViewedTimelineSync({
    ...input.ports,
    isArchived: isReleasable,
    prepare: async (agentId) => {
      await input.replica.prepare(agentId);
      // A cache read that lands after its archived chat was left paints a chat nobody shows.
      releaseHiddenArchivedTimelines();
    },
    readCursor: (agentId) => input.replica.readCursor(agentId) ?? input.ports.readCursor(agentId),
    replaceDemandedAgentIds: input.replaceDemandedAgentIds,
    applyCurrentTimeline: (agentId) => {
      const cursor = input.replica.readCursor(agentId) ?? input.ports.readCursor(agentId);
      if (!cursor) return;
      const accepted = applyAuthoritativeTimelineResponse({
        serverId: input.serverId,
        payload: buildCurrentTimelinePage(agentId, cursor),
        cachedCursor: input.replica.readRange(agentId),
        recoverGap: (id, gapCursor) => sync.recoverGap(id, gapCursor),
      });
      if (accepted) input.replica.timelineUpdated(agentId);
    },

    onCatchUpOwed: (agentId) => input.replica.catchUpOwed(agentId),
    onCatchUpSettled: (agentId) => input.replica.catchUpSettled(agentId),
  });
  const streamQueue = createSessionAgentStreamReducerQueue({
    serverId: input.serverId,
    setAgentStreamState: (...args) => useSessionStore.getState().setAgentStreamState(...args),
    setAgentTimelineCursor: (...args) => useSessionStore.getState().setAgentTimelineCursor(...args),
    recoverTimelineGap: (agentId, cursor) => sync.recoverGap(agentId, cursor),
    onCommitted: (agentId) => input.replica.timelineUpdated(agentId),
  });
  const releaseHiddenArchivedTimelines = () => {
    const session = useSessionStore.getState().sessions[input.serverId];
    if (!session) return;
    for (const agentId of selectResidentTimelineAgentIds(session)) {
      if (isResident(agentId)) continue;
      streamQueue.flushAgent(agentId);
      input.replica.release(agentId);
      useSessionStore.getState().releaseAgentTimeline(input.serverId, agentId);
    }
  };
  // Archiving an agent or its workspace reaches this host as the agent leaving the active list.
  let observedSession = useSessionStore.getState().sessions[input.serverId];
  const stopObservingArchive = useSessionStore.subscribe((state) => {
    const session = state.sessions[input.serverId];
    const changed =
      session?.agents !== observedSession?.agents ||
      session?.agentDetails !== observedSession?.agentDetails ||
      session?.hasHydratedAgents !== observedSession?.hasHydratedAgents ||
      session?.workspaces !== observedSession?.workspaces ||
      session?.hasHydratedWorkspaces !== observedSession?.hasHydratedWorkspaces;
    observedSession = session;
    if (!changed) return;
    sync.archiveChanged();
    releaseHiddenArchivedTimelines();
  });
  return {
    ...sync,
    replaceVisibleAgentIds(sourceId, agentIds) {
      markShown(agentIds);
      sync.replaceVisibleAgentIds(sourceId, agentIds);
      // A chat pushed out by this change leaves the opened chats, as an archived one does.
      if (pushOutHidden()) sync.archiveChanged();
      releaseHiddenArchivedTimelines();
    },
    applyTimelineResponse(payload) {
      // A read that answers after its archived chat was released must not bring it back.
      if (!isResident(payload.agentId)) return;
      const accepted = applyAuthoritativeTimelineResponse({
        serverId: input.serverId,
        payload,
        cachedCursor: input.replica.readRange(payload.agentId),
        recoverGap: (agentId, cursor) => sync.recoverGap(agentId, cursor),
      });
      if (accepted) input.replica.timelineUpdated(payload.agentId);
    },
    enqueueStreamEvent(agentId, event) {
      if (!isResident(agentId)) return;
      streamQueue.enqueue(agentId, event);
    },
    flushStreamAgent(agentId) {
      streamQueue.flushAgent(agentId);
    },
    dispose() {
      stopObservingArchive();
      streamQueue.dispose({ flush: true });
      sync.dispose();
    },
  };
}

/**
 * An agent is archived once the hydrated active list lacks it, its row carries an archive
 * timestamp, or the hydrated workspace list lacks its workspace. Workspace archive can leave
 * an agent row without a timestamp. Until a list hydrates, it rules nothing out.
 */
function isAgentArchived(session: SessionState | undefined, agentId: string): boolean {
  if (!session?.hasHydratedAgents) return false;
  const agent = session.agents.get(agentId) ?? session.agentDetails.get(agentId);
  if (!agent || agent.archivedAt != null) return true;
  return (
    session.hasHydratedWorkspaces &&
    agent.workspaceId !== undefined &&
    !session.workspaces.has(agent.workspaceId)
  );
}

function selectResidentTimelineAgentIds(session: SessionState): Set<string> {
  return new Set([
    ...session.agentStreamTail.keys(),
    ...session.agentStreamHead.keys(),
    ...session.agentTimelineCursor.keys(),
    ...session.agentAuthoritativeHistoryApplied.keys(),
  ]);
}

const RETRY_DELAY_MS = 1_000;
/** Hidden active chats whose timelines stay in memory; older ones reload from the replica cache. */
export const RESIDENT_HIDDEN_TIMELINE_CAP = 16;
/**
 * Text (UTF-16 units) the hidden resident timelines may hold together, beyond the latest one.
 * Ten chats whose last turns hold 5,000 rows of tool output (about 7.7 M each) fit, so the B11
 * reopen of the 47.3 open cycle stays resident; chats whose live turns grew past that reload.
 */
export const RESIDENT_HIDDEN_TIMELINE_TEXT_BUDGET = 100_000_000;
export const VIEWED_TIMELINE_UNSUBSCRIBE_GRACE_MS = 30_000;

type CatchUpStatus = "running" | "complete" | "error";

interface CatchUpState {
  generation: number;
  status: CatchUpStatus;
  request?: ProjectedTimelineForwardFetchPlan;
  /** A resume: one page from the cursor, then the latest tail if more is newer. */
  bounded?: boolean;
  cancelRetry?: () => void;
}

function isSameCatchUpRequest(
  left: ProjectedTimelineForwardFetchPlan | undefined,
  right: ProjectedTimelineForwardFetchPlan | undefined,
): boolean {
  if (!left || !right || left.direction !== right.direction) return false;
  if (left.direction !== "after" || right.direction !== "after") return true;
  return left.cursor.epoch === right.cursor.epoch && left.cursor.seq === right.cursor.seq;
}

type CatchUpDecision = "keep" | "keep-and-park" | "replace";

function decideCatchUp(input: {
  current: CatchUpState | undefined;
  request: ProjectedTimelineForwardFetchPlan;
  supersede: boolean;
}): CatchUpDecision {
  if (!input.current) return "replace";
  if (input.supersede) {
    if (
      input.current.status === "running" &&
      isSameCatchUpRequest(input.current.request, input.request)
    ) {
      return "keep";
    }
    if (input.current.status === "running" && input.current.request?.direction === "tail") {
      return "keep-and-park";
    }
    return "replace";
  }
  return input.current.status === "running" || input.current.status === "complete"
    ? "keep"
    : "replace";
}

function normalizeAgentIds(agentIds: string[]): string[] {
  return [...new Set(agentIds)].filter(Boolean).sort();
}

function sameAgentIds(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((agentId, index) => agentId === right[index]);
}

export function createViewedTimelineSync(ports: ViewedTimelineSyncPorts): ViewedTimelineMembership {
  const sources = new Map<string, string[]>();
  const catchUps = new Map<string, CatchUpState>();
  const catchUpGenerations = new Map<string, number>();
  // Authoritative fetch owed but not runnable yet: disconnected, unacknowledged, or parked.
  // Acknowledgement and tail completion are the only drain points.
  const pendingCatchUps = new Map<string, ProjectedTimelineForwardFetchPlan>();
  const lingeringRemovals = new Map<string, () => void>();
  const visibilityCatchUpPending = new Set<string>();
  const visibilityCatchUpErrors = new Map<string, string>();
  // User-initiated retries only. Background retries stay silent; a retry the user asked for
  // owes them a pending state until it settles.
  const manualRetries = new Set<string>();
  const loadedCache = new Set<string>();
  const cacheLoads = new Map<string, Promise<void>>();
  const freshnessChecks = new Map<
    string,
    { quiet: boolean; reason: FreshnessCheckReason; timer: ReturnType<typeof setTimeout> | null }
  >();
  let freshnessCheckOwed = false;
  // Opened chats without a cursor (for example, a display-only cache) cannot ask the daemon's
  // freshness check, so they keep the same FRESHNESS_CHECK_QUIET_MS quiet window across their
  // initial subscribe + tail catch-up before reporting "pending".
  const openCatchUpQuiet = new Map<string, ReturnType<typeof setTimeout>>();
  const listeners = new Set<() => void>();
  let active = true;
  let connected = false;
  let deliveryMode = ports.initialDeliveryMode;
  let disposed = false;
  let desired: string[] = [];
  let acknowledged: string[] = [];
  let membershipGeneration = 0;
  let reconciling = false;
  let reconcileRequested = false;
  let membershipNeedsRetry = false;
  let cancelMembershipRetry: (() => void) | null = null;

  const visibleAgentIds = () => (active ? normalizeAgentIds([...sources.values()].flat()) : []);
  const effectiveAgentIds = () =>
    normalizeAgentIds([...visibleAgentIds(), ...lingeringRemovals.keys()]);

  const isAcknowledged = (agentId: string) => acknowledged.includes(agentId);
  const isDesired = (agentId: string) => desired.includes(agentId);
  const ownsCatchUp = (agentId: string, generation: number) =>
    !disposed &&
    connected &&
    isDesired(agentId) &&
    isAcknowledged(agentId) &&
    catchUps.get(agentId)?.generation === generation;

  const notifyListeners = () => {
    for (const listener of listeners) listener();
  };

  const startOpenCatchUpQuiet = (agentId: string) => {
    if (openCatchUpQuiet.has(agentId)) return;
    const timer = setTimeout(() => {
      openCatchUpQuiet.delete(agentId);
      notifyListeners();
    }, FRESHNESS_CHECK_QUIET_MS);
    openCatchUpQuiet.set(agentId, timer);
  };

  const endOpenCatchUpQuiet = (agentId: string) => {
    const timer = openCatchUpQuiet.get(agentId);
    if (!timer) return;
    clearTimeout(timer);
    openCatchUpQuiet.delete(agentId);
  };

  const endAllOpenCatchUpQuiet = () => {
    for (const agentId of openCatchUpQuiet.keys()) endOpenCatchUpQuiet(agentId);
  };

  const setVisibilityCatchUpReady = (agentId: string) => {
    endOpenCatchUpQuiet(agentId);
    ports.onCatchUpSettled(agentId);
    const wasPending = visibilityCatchUpPending.delete(agentId);
    const hadError = visibilityCatchUpErrors.delete(agentId);
    const wasRetrying = manualRetries.delete(agentId);
    if (wasPending || hadError || wasRetrying) notifyListeners();
  };

  const setVisibilityCatchUpError = (agentIds: string[], error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    let changed = false;
    for (const agentId of agentIds) {
      endOpenCatchUpQuiet(agentId);
      ports.onCatchUpSettled(agentId);
      if (manualRetries.delete(agentId)) changed = true;
      if (visibilityCatchUpPending.delete(agentId)) changed = true;
      if (visibilityCatchUpErrors.get(agentId) !== message) {
        visibilityCatchUpErrors.set(agentId, message);
        changed = true;
      }
    }
    if (changed) notifyListeners();
  };

  const startFreshnessCheck = (agentId: string, reason: FreshnessCheckReason = "open") => {
    if (freshnessChecks.has(agentId)) return;
    freshnessChecks.set(agentId, { reason, quiet: true, timer: null });
  };

  // The delay measures the daemon's answer, after any cache read. Only opening a chat
  // escalates: reconnecting already has feedback, and a subscribed resume stays quiet.
  // A socket that died quietly is caught by the foreground liveness probe.
  const startFreshnessCheckDelay = (agentId: string) => {
    const check = freshnessChecks.get(agentId);
    if (!check || check.timer || check.reason !== "open") return;
    check.timer = setTimeout(() => {
      check.quiet = false;
      notifyListeners();
    }, FRESHNESS_CHECK_QUIET_MS);
  };

  const endFreshnessCheck = (agentId: string) => {
    const check = freshnessChecks.get(agentId);
    if (!check) return;
    if (check.timer) clearTimeout(check.timer);
    freshnessChecks.delete(agentId);
  };

  const endAllFreshnessChecks = () => {
    for (const agentId of freshnessChecks.keys()) endFreshnessCheck(agentId);
  };

  const cancelCatchUp = (agentId: string) => {
    catchUpGenerations.set(agentId, (catchUpGenerations.get(agentId) ?? 0) + 1);
    catchUps.get(agentId)?.cancelRetry?.();
    catchUps.delete(agentId);
    pendingCatchUps.delete(agentId);
  };

  const finishCatchUp = (agentId: string, generation: number) => {
    catchUps.set(agentId, { generation, status: "complete" });
    const pendingCatchUp = pendingCatchUps.get(agentId);
    if (pendingCatchUp) {
      startCatchUp(agentId, { request: pendingCatchUp, supersede: true });
      return;
    }
    setVisibilityCatchUpReady(agentId);
  };

  // A resume is bounded: one page from the cursor, then the latest tail when more is newer. A
  // long absence would otherwise replay every missed page, which over a slow link keeps the chat
  // short of its end for as long as the backlog takes, and lands it as one huge append. History
  // the tail skips stays reachable by scrolling up. Live gap recovery pages until current.
  const fetchUntilCurrent = async (
    agentId: string,
    generation: number,
    request: ProjectedTimelineForwardFetchPlan,
    fallbackToLatestTailOnOverflow: boolean,
  ): Promise<void> => {
    if (!ownsCatchUp(agentId, generation)) return;

    try {
      const page = await ports.fetchPage(agentId, request);
      if (!ownsCatchUp(agentId, generation)) return;
      if (page.hasNewer && page.endCursor) {
        if (request.direction === "after" && fallbackToLatestTailOnOverflow) {
          await ports.fetchLatestTail(agentId);
          if (!ownsCatchUp(agentId, generation)) return;
          finishCatchUp(agentId, generation);
          return;
        }
        await fetchUntilCurrent(
          agentId,
          generation,
          planTimelineCatchUpAfter(page.endCursor),
          false,
        );
        return;
      }
      if (page.hasNewer) {
        throw new Error(`Timeline page for ${agentId} hasNewer without an end cursor`);
      }
      finishCatchUp(agentId, generation);
    } catch (error) {
      if (catchUps.get(agentId)?.generation === generation) {
        const cancelRetry = ports.schedule(() => {
          const current = catchUps.get(agentId);
          if (current?.generation !== generation || current.status !== "error") return;
          startCatchUp(agentId, { bounded: current.bounded });
        }, RETRY_DELAY_MS);
        catchUps.set(agentId, {
          generation,
          status: "error",
          request,
          bounded: fallbackToLatestTailOnOverflow,
          cancelRetry,
        });
        setVisibilityCatchUpError([agentId], error);
        ports.reportError(error);
      }
    }
  };

  const ensureCacheLoaded = (agentId: string): void => {
    if (loadedCache.has(agentId) || cacheLoads.has(agentId)) return;
    const load: Promise<void> = ports
      .prepare(agentId)
      .catch((error) => ports.reportError(error))
      .finally(() => {
        // A released chat forgot this load; showing it again starts its own.
        if (cacheLoads.get(agentId) !== load) return;
        cacheLoads.delete(agentId);
        loadedCache.add(agentId);
        const pending = pendingCatchUps.get(agentId);
        startCatchUp(agentId, { request: pending, supersede: Boolean(pending) });
      });
    cacheLoads.set(agentId, load);
  };

  const startCatchUp = (
    agentId: string,
    options: {
      request?: ProjectedTimelineForwardFetchPlan;
      supersede?: boolean;
      /** Keeps a retried resume bounded. Without a request the catch-up is a resume. */
      bounded?: boolean;
    } = {},
  ) => {
    const { request, supersede = false } = options;
    if (freshnessChecks.has(agentId)) {
      if (request) pendingCatchUps.set(agentId, request);
      return;
    }
    if (!connected || !isDesired(agentId) || !isAcknowledged(agentId)) {
      if (request) pendingCatchUps.set(agentId, request);
      return;
    }
    if (!loadedCache.has(agentId)) {
      if (request) pendingCatchUps.set(agentId, request);
      ensureCacheLoaded(agentId);
      return;
    }
    const applied = ports.readCursor(agentId);
    // A request parked behind another catch-up starts after the rows applied meanwhile.
    const nextRequest = request
      ? planTimelineCatchUpPastApplied(request, applied)
      : planTimelineResumeFetch(applied);
    const bounded = options.bounded ?? !request;
    const current = catchUps.get(agentId);
    const decision = decideCatchUp({ current, request: nextRequest, supersede });
    if (decision === "keep-and-park") {
      pendingCatchUps.set(agentId, nextRequest);
      return;
    }
    if (decision === "keep") {
      return;
    }
    current?.cancelRetry?.();
    const generation = (catchUpGenerations.get(agentId) ?? 0) + 1;
    catchUpGenerations.set(agentId, generation);
    catchUps.set(agentId, { generation, status: "running", request: nextRequest, bounded });
    pendingCatchUps.delete(agentId);
    void fetchUntilCurrent(agentId, generation, nextRequest, bounded);
  };

  const startAcknowledgedCatchUps = () => {
    for (const agentId of acknowledged) {
      const pendingCatchUp = pendingCatchUps.get(agentId);
      startCatchUp(agentId, {
        request: pendingCatchUp,
        supersede: Boolean(pendingCatchUp),
      });
    }
  };

  const collectFreshnessCursors = (requested: string[]) => {
    const cursors: Record<string, { epoch: string; seq: number }> = {};
    for (const agentId of requested) {
      if (catchUps.has(agentId) || pendingCatchUps.has(agentId)) continue;
      const cursor = ports.readCursor(agentId);
      if (cursor) cursors[agentId] = { epoch: cursor.epoch, seq: cursor.endSeq };
    }
    return cursors;
  };

  const completeCurrentCatchUp = (agentId: string) => {
    const generation = (catchUpGenerations.get(agentId) ?? 0) + 1;
    catchUpGenerations.set(agentId, generation);
    catchUps.set(agentId, { generation, status: "complete" });
    ports.applyCurrentTimeline(agentId);
    setVisibilityCatchUpReady(agentId);
  };

  const applyFreshnessAnswer = (
    checked: string[],
    timelines: Record<string, TimelineFreshness> | undefined,
  ) => {
    for (const agentId of checked) {
      endFreshnessCheck(agentId);
      // A gap found during the check still needs its fetch; "current" only speaks for the cursor.
      if (timelines?.[agentId] === "current" && !pendingCatchUps.has(agentId)) {
        completeCurrentCatchUp(agentId);
      }
    }
    if (checked.length > 0) notifyListeners();
  };

  const askDaemonAboutFreshness = (checked: string[]) => {
    for (const agentId of checked) {
      endOpenCatchUpQuiet(agentId);
      startFreshnessCheck(agentId);
      startFreshnessCheckDelay(agentId);
    }
    for (const [agentId, check] of freshnessChecks.entries()) {
      if (checked.includes(agentId)) continue;
      const shouldKeepOpenQuiet = check.reason === "open" && check.quiet;
      endFreshnessCheck(agentId);
      if (shouldKeepOpenQuiet) startOpenCatchUpQuiet(agentId);
    }
  };

  const isReconcileSuperseded = (generation: number) =>
    disposed || !connected || generation !== membershipGeneration;
  const membershipIsSettled = (requested: string[]) =>
    !membershipNeedsRetry && !freshnessCheckOwed && sameAgentIds(requested, acknowledged);
  const canStartFreshnessCheck = () => connected && ports.canCheckFreshness();

  const reconcileLatestMembership = async (): Promise<void> => {
    if (disposed || !connected || deliveryMode !== "selective") return;
    const generation = membershipGeneration;
    const requested = desired;
    if (membershipIsSettled(requested)) return;
    const canCheck = ports.canCheckFreshness();
    if (canCheck) {
      await Promise.all(requested.map((agentId) => cacheLoads.get(agentId)));
      if (isReconcileSuperseded(generation)) return;
    }
    const tookFreshnessCheck = freshnessCheckOwed;
    membershipNeedsRetry = false;
    freshnessCheckOwed = false;
    const cursors = canCheck ? collectFreshnessCursors(requested) : undefined;
    const checked = Object.keys(cursors ?? {});
    askDaemonAboutFreshness(checked);
    notifyListeners();
    // A pass that a newer membership change supersedes drops its answer. It took over the owed
    // freshness checks, so it hands them back: otherwise the next pass finds the membership
    // settled, the chats wait on a check nobody answers, and a held running footer never clears.
    const handBackFreshnessCheck = () => {
      if (tookFreshnessCheck || checked.length > 0) freshnessCheckOwed = true;
    };
    let timelines: Record<string, TimelineFreshness> | undefined;
    try {
      const answer = await ports.setSubscription(requested, cursors);
      timelines = answer?.timelines;
    } catch (error) {
      if (isReconcileSuperseded(generation)) {
        handBackFreshnessCheck();
        return;
      }
      for (const agentId of checked) endFreshnessCheck(agentId);
      membershipNeedsRetry = true;
      setVisibilityCatchUpError(requested, error);
      cancelMembershipRetry?.();
      cancelMembershipRetry = ports.schedule(() => {
        cancelMembershipRetry = null;
        if (
          disposed ||
          !connected ||
          membershipGeneration !== generation ||
          !sameAgentIds(desired, requested)
        ) {
          return;
        }
        void reconcileMembership();
      }, RETRY_DELAY_MS);
      ports.reportError(error);
      return;
    }
    cancelMembershipRetry?.();
    cancelMembershipRetry = null;
    if (disposed || !connected || deliveryMode !== "selective") return;
    acknowledged = requested;
    if (generation !== membershipGeneration) {
      handBackFreshnessCheck();
      await reconcileLatestMembership();
      return;
    }
    applyFreshnessAnswer(checked, timelines);
    startAcknowledgedCatchUps();
    if (!sameAgentIds(desired, acknowledged)) await reconcileLatestMembership();
  };

  const reconcileMembership = async () => {
    if (reconciling) {
      reconcileRequested = true;
      return;
    }
    if (disposed || !connected) return;
    reconciling = true;
    try {
      await reconcileLatestMembership();
    } finally {
      reconciling = false;
      if (reconcileRequested && !disposed && connected && deliveryMode === "selective") {
        reconcileRequested = false;
        void reconcileMembership();
      } else if (
        !disposed &&
        connected &&
        deliveryMode === "selective" &&
        !membershipNeedsRetry &&
        !sameAgentIds(desired, acknowledged)
      ) {
        void reconcileMembership();
      }
    }
  };

  const retryFailedCatchUps = () => {
    for (const agentId of acknowledged) {
      const failed = catchUps.get(agentId);
      if (failed?.status === "error") startCatchUp(agentId, { bounded: failed.bounded });
    }
  };

  const commitDesiredMembership = (
    nextDesired: string[],
    options: { resetCatchUpStatus?: boolean } = {},
  ) => {
    let statusChanged = false;
    if (options.resetCatchUpStatus) {
      for (const agentId of nextDesired) {
        if (!visibilityCatchUpPending.has(agentId)) {
          visibilityCatchUpPending.add(agentId);
          ports.onCatchUpOwed(agentId);
          statusChanged = true;
        }
        if (visibilityCatchUpErrors.delete(agentId)) statusChanged = true;
      }
    }
    if (sameAgentIds(nextDesired, desired)) {
      if (statusChanged) notifyListeners();
      if (deliveryMode === "selective" && !membershipIsSettled(nextDesired))
        void reconcileMembership();
      retryFailedCatchUps();
      return;
    }

    for (const agentId of desired) {
      if (!nextDesired.includes(agentId)) {
        cancelCatchUp(agentId);
        endFreshnessCheck(agentId);
        endOpenCatchUpQuiet(agentId);
        visibilityCatchUpPending.delete(agentId);
        visibilityCatchUpErrors.delete(agentId);
      }
    }
    for (const agentId of nextDesired) {
      if (!desired.includes(agentId)) {
        visibilityCatchUpPending.add(agentId);
        ports.onCatchUpOwed(agentId);
        visibilityCatchUpErrors.delete(agentId);
        manualRetries.delete(agentId);
        if (canStartFreshnessCheck()) startFreshnessCheck(agentId);
        // A chat shown again owes a pass even when the daemon still counts it as subscribed (its
        // removal failed or was superseded); a pass skipped as "settled" never answers its check.
        freshnessCheckOwed = true;
        ensureCacheLoaded(agentId);
      }
    }
    cancelMembershipRetry?.();
    cancelMembershipRetry = null;
    desired = nextDesired;
    ports.replaceDemandedAgentIds(desired);
    membershipGeneration += 1;
    notifyListeners();
    if (deliveryMode === "legacy") {
      acknowledged = connected ? desired : [];
      if (connected) startAcknowledgedCatchUps();
      return;
    }
    void reconcileMembership();
  };

  const clearLingeringRemovals = () => {
    for (const cancel of lingeringRemovals.values()) cancel();
    lingeringRemovals.clear();
  };

  // A hidden archived chat forgets its cache load, so showing it again reads the cache afresh.
  const forgetHiddenArchivedCaches = () => {
    const visible = new Set([...sources.values()].flat());
    for (const agentId of [...loadedCache, ...cacheLoads.keys()]) {
      if (visible.has(agentId) || !ports.isArchived(agentId)) continue;
      loadedCache.delete(agentId);
      cacheLoads.delete(agentId);
    }
  };

  const publishVisibleMembership = (allowGrace: boolean) => {
    forgetHiddenArchivedCaches();
    const visible = visibleAgentIds();
    for (const agentId of visible) {
      lingeringRemovals.get(agentId)?.();
      lingeringRemovals.delete(agentId);
    }

    if (allowGrace && connected && deliveryMode === "selective") {
      for (const agentId of desired) {
        if (visible.includes(agentId) || lingeringRemovals.has(agentId)) continue;
        const cancel = ports.schedule(() => {
          lingeringRemovals.delete(agentId);
          commitDesiredMembership(effectiveAgentIds());
        }, VIEWED_TIMELINE_UNSUBSCRIBE_GRACE_MS);
        lingeringRemovals.set(agentId, cancel);
      }
    } else {
      clearLingeringRemovals();
    }

    commitDesiredMembership(effectiveAgentIds());
  };

  const getUnconfirmedStatus = (agentId: string): ViewedTimelineStatus => {
    const check = freshnessChecks.get(agentId);
    if (check) {
      if (check.reason === "reconnect") return "reattaching";
      return check.quiet ? "checking" : "pending";
    }
    if (openCatchUpQuiet.has(agentId)) return "checking";
    if (!ports.canCheckFreshness()) return "pending";
    if (!connected) return "reattaching";
    return isDesired(agentId) ? "pending" : "checking";
  };

  const retryVisibleAgentTimeline = (agentId: string) => {
    if (!isDesired(agentId) || manualRetries.has(agentId)) return;
    const catchUp = catchUps.get(agentId);
    const membershipRetryable = deliveryMode === "selective" && membershipNeedsRetry && connected;
    if (catchUp?.status !== "error" && !membershipRetryable) return;
    manualRetries.add(agentId);
    notifyListeners();
    if (catchUp?.status === "error") {
      catchUp.cancelRetry?.();
      startCatchUp(agentId, {
        request: catchUp.request,
        supersede: true,
        bounded: catchUp.bounded,
      });
      return;
    }
    cancelMembershipRetry?.();
    cancelMembershipRetry = null;
    membershipNeedsRetry = false;
    void reconcileMembership();
  };
  return {
    retryVisibleAgentTimeline,
    isVisible(agentId) {
      for (const agentIds of sources.values()) if (agentIds.includes(agentId)) return true;
      return false;
    },
    archiveChanged() {
      publishVisibleMembership(true);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getAgentTimelineStatus(agentId) {
      if (manualRetries.has(agentId)) return "retrying";
      if (visibilityCatchUpErrors.has(agentId)) return "error";
      if (isDesired(agentId) && !visibilityCatchUpPending.has(agentId)) return "ready";
      return getUnconfirmedStatus(agentId);
    },
    getAgentTimelineError(agentId) {
      return visibilityCatchUpErrors.get(agentId) ?? null;
    },
    replaceVisibleAgentIds(sourceId, agentIds) {
      const normalized = normalizeAgentIds(agentIds);
      if (normalized.length === 0) sources.delete(sourceId);
      else sources.set(sourceId, normalized);
      publishVisibleMembership(true);
    },
    setActive(nextActive) {
      if (active === nextActive) return;
      active = nextActive;
      if (active && connected && ports.canCheckFreshness()) {
        for (const agentId of visibleAgentIds()) {
          if (
            catchUps.get(agentId)?.status !== "complete" ||
            pendingCatchUps.has(agentId) ||
            !ports.readCursor(agentId)
          )
            continue;
          catchUps.delete(agentId);
          visibilityCatchUpPending.add(agentId);
          ports.onCatchUpOwed(agentId);
          startFreshnessCheck(agentId, "resume");
          freshnessCheckOwed = true;
        }
      }
      publishVisibleMembership(true);
    },
    setConnected(nextConnected) {
      if (connected === nextConnected) return;
      connected = nextConnected;
      if (!connected) {
        clearLingeringRemovals();
        commitDesiredMembership(visibleAgentIds(), { resetCatchUpStatus: true });
        cancelMembershipRetry?.();
        cancelMembershipRetry = null;
        acknowledged = [];
        membershipGeneration += 1;
        freshnessCheckOwed = false;
        endAllFreshnessChecks();
        endAllOpenCatchUpQuiet();
        for (const agentId of desired) cancelCatchUp(agentId);
        return;
      }
      if (ports.canCheckFreshness()) {
        for (const agentId of desired) {
          if (visibilityCatchUpPending.has(agentId)) startFreshnessCheck(agentId, "reconnect");
        }
      }
      membershipGeneration += 1;
      notifyListeners();
      if (deliveryMode === "legacy") {
        acknowledged = desired;
        startAcknowledgedCatchUps();
      } else {
        void reconcileMembership();
      }
    },
    setDeliveryMode(nextMode) {
      if (deliveryMode === nextMode) return;
      deliveryMode = nextMode;
      clearLingeringRemovals();
      cancelMembershipRetry?.();
      cancelMembershipRetry = null;
      membershipNeedsRetry = false;
      membershipGeneration += 1;
      for (const agentId of desired) cancelCatchUp(agentId);
      const visible = active ? visibleAgentIds() : [];
      desired = visible;
      ports.replaceDemandedAgentIds(desired);
      visibilityCatchUpPending.clear();
      visibilityCatchUpErrors.clear();
      for (const agentId of desired) {
        visibilityCatchUpPending.add(agentId);
        ports.onCatchUpOwed(agentId);
      }
      acknowledged = deliveryMode === "legacy" && connected ? desired : [];
      notifyListeners();
      if (deliveryMode === "selective" && connected) void reconcileMembership();
      else if (connected) startAcknowledgedCatchUps();
    },
    reconcileAgent(agentId) {
      if (!isDesired(agentId)) return;
      const request = planTimelineTailFetch();
      if (catchUps.get(agentId)?.status === "running") {
        pendingCatchUps.set(agentId, request);
        return;
      }
      startCatchUp(agentId, { request, supersede: true });
    },
    recoverGap(agentId, cursor) {
      if (!isDesired(agentId)) return;
      startCatchUp(agentId, {
        request: planTimelineCatchUpAfter({ epoch: cursor.epoch, seq: cursor.endSeq }),
        supersede: true,
      });
    },
    dispose() {
      disposed = true;
      clearLingeringRemovals();
      cancelMembershipRetry?.();
      cancelMembershipRetry = null;
      sources.clear();
      membershipGeneration += 1;
      for (const agentId of desired) cancelCatchUp(agentId);
      desired = [];
      ports.replaceDemandedAgentIds([]);
      acknowledged = [];
      loadedCache.clear();
      cacheLoads.clear();
      visibilityCatchUpPending.clear();
      visibilityCatchUpErrors.clear();
      endAllFreshnessChecks();
      endAllOpenCatchUpQuiet();
      notifyListeners();
      listeners.clear();
    },
  };
}
