import type { AgentMetric, AgentTimelineItem } from "./agent-sdk-types.js";
import type {
  AgentTimelineFetchOptions,
  AgentTimelineFetchResult,
  AgentTimelineRow,
} from "./agent-timeline-store-types.js";
import type { ProjectedTimelineRow } from "./timeline-projection.js";
import { AgentTimeline, type TimelineHead, type TimelineScope } from "./timeline/index.js";

export interface SeedAgentTimelineOptions {
  items?: readonly AgentTimelineItem[];
  rows?: readonly AgentTimelineRow[];
  epoch?: string;
  nextSeq?: number;
  timestamp?: string;
  /** Keep the history in process memory only (internal agents leave nothing on disk). */
  inMemory?: boolean;
  /** The provider's own history still has to be read into this one; see `TimelineSeed`. */
  providerHistoryPending?: boolean;
}

function root(agentId: string): TimelineScope {
  return { agentId };
}

/**
 * An agent's root timeline by agent id, over the timeline owner (Paseo #11410). With the daemon
 * database behind the owner, the history outlives the process: `delete` removes it for good.
 */
export class AgentTimelineStore {
  constructor(readonly timeline: AgentTimeline) {}

  has(agentId: string): boolean {
    return this.timeline.describe(root(agentId)) !== null;
  }

  /** Whether the agent's provider history is still to be imported into its history. */
  isProviderHistoryPending(agentId: string): boolean {
    return this.timeline.describe(root(agentId))?.providerHistoryPending === true;
  }

  /** Size of the in-memory-only histories, for runtime memory diagnostics. */
  getMemoryRetentionStats(): { agents: number; rows: number } {
    return this.timeline.memoryRetentionStats();
  }

  markProviderHistoryImported(agentId: string): void {
    this.timeline.markProviderHistoryImported(root(agentId));
  }

  /** Creates the agent's history with a new identity, replacing any existing history. */
  initialize(agentId: string, options?: SeedAgentTimelineOptions): void {
    this.timeline.create(
      root(agentId),
      {
        ...(options?.rows?.length ? { rows: options.rows } : {}),
        ...(options?.items?.length
          ? { entries: options.items.map((item) => ({ item, timestamp: options.timestamp })) }
          : {}),
        ...(options?.epoch ? { epoch: options.epoch } : {}),
        ...(options?.nextSeq !== undefined ? { nextSeq: options.nextSeq } : {}),
        ...(options?.timestamp ? { timestamp: options.timestamp } : {}),
        ...(options?.providerHistoryPending ? { providerHistoryPending: true } : {}),
      },
      { inMemory: options?.inMemory === true },
    );
  }

  /** Removes the agent's history and its provider children's. */
  delete(agentId: string): void {
    this.timeline.delete(root(agentId));
  }

  /** Runs `fn` as one commit of the agent's history: all of its writes apply, or none. */
  transaction<T>(agentId: string, fn: () => T): T {
    return this.timeline.transaction(agentId, fn);
  }

  getItems(agentId: string): AgentTimelineItem[] {
    return this.timeline.readRows(root(agentId)).map((row) => row.item);
  }

  getRows(agentId: string): ProjectedTimelineRow[] {
    return this.timeline.readRows(root(agentId));
  }

  /** The first `limit` (all when absent) active rows anchored at or after `fromSeq`. */
  getRowsFrom(agentId: string, fromSeq: number, limit?: number): ProjectedTimelineRow[] {
    return this.timeline.readRowsFrom(root(agentId), fromSeq, limit);
  }

  /** See `AgentTimelineBackend.firstRowTouchedAfter`. */
  firstRowTouchedAfter(agentId: string, seq: number): number | null {
    return this.timeline.firstRowTouchedAfter(root(agentId), seq);
  }

  /** The newest row of an item type, read without the other rows. */
  getLastRowOfType(
    agentId: string,
    itemType: AgentTimelineItem["type"],
  ): ProjectedTimelineRow | null {
    return this.timeline.lastRowOfType(root(agentId), itemType);
  }

  /** The `seq` of every row of a type, oldest first, read without the rows. */
  getRowSeqsOfType(agentId: string, itemType: AgentTimelineItem["type"]): number[] {
    return this.timeline.rowSeqsOfType(root(agentId), itemType);
  }

  /** The user prompt rows, read without the rest of the history. */
  getPromptRows(agentId: string): ProjectedTimelineRow[] {
    return this.timeline.readPromptRows(root(agentId));
  }

  /** Projected (displayed) row count, read without the rows. */
  size(agentId: string): number {
    return this.requireHead(agentId).size;
  }

  getSubmittedUserMessage(agentId: string, clientMessageId: string): AgentTimelineRow | null {
    return this.timeline.findSubmittedPrompt(root(agentId), clientMessageId);
  }

  enrichSubmittedUserMessage(
    agentId: string,
    clientMessageId: string,
    providerMessageId: string,
  ): AgentTimelineRow | null {
    return this.timeline.attachProviderMessageId(root(agentId), clientMessageId, providerMessageId);
  }

  /** Records a completed turn's metrics on its footer row. Null when the turn has none. */
  stampTurnMetrics(
    agentId: string,
    metrics: AgentMetric[],
    options?: { turnId?: string },
  ): AgentTimelineRow | null {
    return this.timeline.stampTurnMetrics(root(agentId), metrics, options);
  }

  getEpoch(agentId: string): string {
    return this.requireHead(agentId).epoch;
  }

  getHead(agentId: string): { epoch: string; seq: number } {
    const head = this.requireHead(agentId);
    return { epoch: head.epoch, seq: head.seq };
  }

  /** The head with the rewinds applied so far; a rewind changes rows without a new epoch. */
  getVersionedHead(agentId: string): { epoch: string; seq: number; retirementCount: number } {
    const head = this.requireHead(agentId);
    return { epoch: head.epoch, seq: head.seq, retirementCount: head.retirementCount };
  }

  fetch(agentId: string, options?: AgentTimelineFetchOptions): AgentTimelineFetchResult {
    return this.timeline.fetch(root(agentId), options);
  }

  append(
    agentId: string,
    item: AgentTimelineItem,
    options?: { timestamp?: string; providerMessageId?: string; turnId?: string },
  ): AgentTimelineRow {
    const [commit] = this.timeline.append(root(agentId), [
      {
        item,
        ...(options?.timestamp ? { timestamp: options.timestamp } : {}),
        ...(options?.turnId ? { turnId: options.turnId } : {}),
        ...(options?.providerMessageId ? { providerMessageId: options.providerMessageId } : {}),
      },
    ]);
    return commit.row;
  }

  getLastItem(agentId: string): AgentTimelineItem | null {
    return this.timeline.lastItem(root(agentId));
  }

  getLastAssistantMessage(agentId: string): string | null {
    return this.timeline.lastAssistantMessage(root(agentId));
  }

  private requireHead(agentId: string): TimelineHead {
    const head = this.timeline.describe(root(agentId));
    if (!head) throw new Error(`Unknown agent '${agentId}'`);
    return head;
  }
}

/** Timelines kept in process memory only: tests, and callers that must leave nothing on disk. */
export class InMemoryAgentTimelineStore extends AgentTimelineStore {
  constructor() {
    super(new AgentTimeline());
  }
}
