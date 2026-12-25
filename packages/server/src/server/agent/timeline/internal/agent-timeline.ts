import type { AgentMetric, AgentTimelineItem } from "../../agent-sdk-types.js";
import { limitAgentTimelineItemContent } from "../../agent-timeline-content.js";
import type {
  AgentTimelineFetchOptions,
  AgentTimelineFetchResult,
  AgentTimelineRow,
} from "../../agent-timeline-store-types.js";
import type { ProjectedTimelineRow } from "../../timeline-projection.js";
import type { ProviderSubagentDescriptor } from "../../provider-subagents/store.js";
import type {
  AgentTimelineBackend,
  TimelineChild,
  TimelineEntry,
  TimelineHead,
  TimelineProjectedSnapshot,
  TimelinePrompt,
  TimelineScope,
  TimelineSeed,
} from "./backend.js";
import { UnknownTimelineError } from "./backend.js";
import { MemoryTimelineBackend } from "./memory-backend.js";
import { planProviderHistory, type ProviderHistoryPlan } from "./provider-history.js";

export type {
  TimelineChild,
  TimelineEntry,
  TimelineHead,
  TimelineProjectedSnapshot,
  TimelineScope,
  TimelineSeed,
  TimelineSnapshotSource,
} from "./backend.js";
export { UnknownTimelineError } from "./backend.js";
export type { ProviderHistoryPlan } from "./provider-history.js";

export interface TimelineCommit {
  row: AgentTimelineRow;
  epoch: string;
}

/**
 * Where a new history lives. `inMemory` keeps an agent's history, its children included, in
 * process memory only, for agents that must leave nothing on disk; it ends with the process.
 */
export interface TimelineRetention {
  inMemory?: boolean;
}

/**
 * Owner of agent timeline history (Paseo #11410): item identity, sequence numbers, projection,
 * and reads, for an agent's root history and its provider children.
 *
 * Paseo's owner is asynchronous and serializes calls per agent. JAgentDesk's agent manager reads
 * and writes its timelines synchronously, and both backends are synchronous (the daemon database
 * runs on the caller's thread), so this owner is synchronous: every call is a whole commit or a
 * consistent read, and calls never interleave.
 */
export class AgentTimeline {
  /** Agents whose history lives only in `memory`; see `TimelineRetention`. */
  private readonly memoryAgents = new Set<string>();

  constructor(
    private readonly backend: AgentTimelineBackend = new MemoryTimelineBackend(),
    private readonly memory: AgentTimelineBackend = new MemoryTimelineBackend(),
  ) {}

  /** Whether the agent's history lives in process memory only; see `TimelineRetention`. */
  retainsInMemory(agentId: string): boolean {
    return this.memoryAgents.has(agentId);
  }

  /** Size of the in-memory-only histories, for runtime memory diagnostics. */
  memoryRetentionStats(): { agents: number; rows: number } {
    let rows = 0;
    for (const agentId of this.memoryAgents) {
      rows += this.memory.head({ agentId })?.size ?? 0;
    }
    return { agents: this.memoryAgents.size, rows };
  }

  describe(scope: TimelineScope): TimelineHead | null {
    return this.backendFor(scope).head(scope);
  }

  /** Creates the scope's history with a new identity, replacing any existing history. */
  create(
    scope: TimelineScope,
    seed: TimelineSeed = {},
    options: TimelineRetention = {},
  ): TimelineHead {
    this.retain(scope, options);
    return this.backendFor(scope).create(scope, {
      ...seed,
      ...(seed.entries ? { entries: seed.entries.map(boundEntry) } : {}),
    });
  }

  /** Creates the scope's history from projected rows as they are; see the backend. */
  restore(scope: TimelineScope, snapshot: TimelineProjectedSnapshot): TimelineHead {
    return this.backendFor(scope).restore(scope, snapshot);
  }

  markProviderHistoryImported(scope: TimelineScope): TimelineHead {
    return this.backendFor(scope).markProviderHistoryImported(scope);
  }

  clearSnapshotSource(scope: TimelineScope): TimelineHead {
    return this.backendFor(scope).clearSnapshotSource(scope);
  }

  /** Runs `fn` as one commit of the agent's backend: all of its writes apply, or none. */
  transaction<T>(agentId: string, fn: () => T): T {
    return this.backendFor({ agentId }).transaction(fn);
  }

  /** Deleting an agent's root history deletes all of its children's too. */
  delete(scope: TimelineScope): void {
    this.backendFor(scope).delete(scope);
    if (scope.subagentId === undefined) this.memoryAgents.delete(scope.agentId);
  }

  append(scope: TimelineScope, entries: readonly TimelineEntry[]): TimelineCommit[] {
    if (entries.length === 0) return [];
    const { rows, head } = this.backendFor(scope).append(scope, entries.map(boundEntry));
    return rows.map((row) => ({ row, epoch: head.epoch }));
  }

  /**
   * Plans bringing in what the provider's history has after the owned history, which is never
   * changed: `append` names the provider entries to add, from the first whole new turn. When the
   * histories differ in any compared content the plan is `diverged`. Writes nothing; see
   * `planProviderHistory` for what is compared and what continuation is supported.
   */
  planProviderHistory(
    scope: TimelineScope,
    entries: readonly TimelineEntry[],
  ): ProviderHistoryPlan {
    const backend = this.backendFor(scope);
    const head = this.requireHead(scope);
    return planProviderHistory({
      rows: backend.readRows(scope),
      prompts: backend.promptRows(scope).map(toTimelinePrompt),
      provider: entries.map(providerHistoryEntry),
      activeSegmentStartSeq: head.activeSegmentStartSeq,
    });
  }

  attachProviderMessageId(
    scope: TimelineScope,
    clientMessageId: string,
    providerMessageId: string,
    options?: { providerPromptText?: string },
  ): AgentTimelineRow | null {
    return this.backendFor(scope).attachProviderMessageId(
      scope,
      clientMessageId,
      providerMessageId,
      options,
    );
  }

  /** Records a completed turn's metrics on its footer row. Null when the turn has none. */
  stampTurnMetrics(
    scope: TimelineScope,
    metrics: AgentMetric[],
    options?: { turnId?: string },
  ): ProjectedTimelineRow | null {
    return this.backendFor(scope).stampTurnMetrics(scope, metrics, options);
  }

  findSubmittedPrompt(scope: TimelineScope, clientMessageId: string): AgentTimelineRow | null {
    return this.backendFor(scope).findSubmittedPrompt(scope, clientMessageId);
  }

  fetch(scope: TimelineScope, options: AgentTimelineFetchOptions = {}): AgentTimelineFetchResult {
    return this.backendFor(scope).fetch(scope, options);
  }

  readRows(scope: TimelineScope): ProjectedTimelineRow[] {
    return this.backendFor(scope).readRows(scope);
  }

  /** JAgentDesk: the first `limit` (all when absent) active rows anchored at or after `fromSeq`. */
  readRowsFrom(scope: TimelineScope, fromSeq: number, limit?: number): ProjectedTimelineRow[] {
    return this.backendFor(scope).readRowsFrom(scope, fromSeq, limit);
  }

  /** JAgentDesk: see `AgentTimelineBackend.firstRowTouchedAfter`. */
  firstRowTouchedAfter(scope: TimelineScope, seq: number): number | null {
    return this.backendFor(scope).firstRowTouchedAfter(scope, seq);
  }

  /** JAgentDesk: the newest active row of an item type, read without the other rows. */
  lastRowOfType(
    scope: TimelineScope,
    itemType: AgentTimelineItem["type"],
  ): ProjectedTimelineRow | null {
    return this.backendFor(scope).lastRowOfType(scope, itemType);
  }

  rowSeqsOfType(scope: TimelineScope, itemType: AgentTimelineItem["type"]): number[] {
    return this.backendFor(scope).rowSeqsOfType(scope, itemType);
  }

  /** The active user prompt rows, read without replies or tool output (the chat outline). */
  readPromptRows(scope: TimelineScope): ProjectedTimelineRow[] {
    return this.backendFor(scope).promptRows(scope);
  }

  lastItem(scope: TimelineScope): AgentTimelineItem | null {
    return this.backendFor(scope).lastItem(scope);
  }

  /**
   * The text of the trailing run of assistant messages, joined in order (providers stream one
   * reply as several messages). Null when the history has no assistant message.
   */
  lastAssistantMessage(scope: TimelineScope): string | null {
    return this.backendFor(scope).lastAssistantMessage(scope);
  }

  /** The agent's provider children, retired ones included. */
  listChildren(agentId: string): TimelineChild[] {
    return this.backendFor({ agentId }).children(agentId);
  }

  /**
   * Stores the descriptor `update` derives from the child's current one, creating the child when
   * absent. A retired child is left as it is and returns null.
   */
  recordChild(
    scope: TimelineScope,
    update: (previous: ProviderSubagentDescriptor | null) => ProviderSubagentDescriptor,
  ): ProviderSubagentDescriptor | null {
    const backend = this.backendFor(scope);
    return backend.transaction(() => {
      const child = backend.child(scope);
      if (child?.retired) return null;
      const descriptor = update(child?.descriptor ?? null);
      backend.setChild(scope, descriptor);
      return descriptor;
    });
  }

  /** Appends to a child's history, creating the child when absent. A retired child returns null. */
  recordChildEntries(
    scope: TimelineScope,
    entries: readonly TimelineEntry[],
  ): TimelineCommit[] | null {
    const backend = this.backendFor(scope);
    return backend.transaction(() => {
      const child = backend.child(scope);
      if (child?.retired) return null;
      if (!child) backend.create(scope, {});
      return this.append(scope, entries);
    });
  }

  /** Deletes a child's history. A retired child stays stored and returns false. */
  removeChild(scope: TimelineScope): boolean {
    const backend = this.backendFor(scope);
    return backend.transaction(() => {
      const child = backend.child(scope);
      if (child?.retired) return false;
      backend.delete(scope);
      return true;
    });
  }

  private requireHead(scope: TimelineScope): TimelineHead {
    const head = this.backendFor(scope).head(scope);
    if (!head) throw new UnknownTimelineError(scope);
    return head;
  }

  private backendFor(scope: TimelineScope): AgentTimelineBackend {
    return this.memoryAgents.has(scope.agentId) ? this.memory : this.backend;
  }

  /** An agent stays in memory until its history is deleted. */
  private retain(scope: TimelineScope, options: TimelineRetention): void {
    if (options.inMemory && scope.subagentId === undefined) this.memoryAgents.add(scope.agentId);
  }
}

function boundEntry(entry: TimelineEntry): TimelineEntry {
  return { ...entry, item: limitAgentTimelineItemContent(entry.item) };
}

/** Replay proves delivery even when the provider includes JAgentDesk's original client ID. */
function providerHistoryEntry(entry: TimelineEntry): TimelineEntry {
  const { item } = entry;
  const providerMessageId =
    entry.providerMessageId ??
    (item.type === "user_message" && item.clientMessageId ? item.messageId : undefined);
  return boundEntry({ ...entry, ...(providerMessageId ? { providerMessageId } : {}) });
}

function toTimelinePrompt(row: ProjectedTimelineRow): TimelinePrompt {
  const item = row.item as Extract<AgentTimelineItem, { type: "user_message" }>;
  return {
    seqStart: row.seqStart,
    messageId: item.messageId,
    providerMessageId: row.providerMessageId,
    submitted: item.clientMessageId !== undefined,
  };
}
