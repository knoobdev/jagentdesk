import type { AgentMetric, AgentProvider, AgentTimelineItem } from "../../agent-sdk-types.js";
import type {
  AgentTimelineFetchOptions,
  AgentTimelineFetchResult,
  AgentTimelineRow,
} from "../../agent-timeline-store-types.js";
import type { ProjectedTimelineRow, TimelineRetirement } from "../../timeline-projection.js";
import type { ProviderSubagentDescriptor } from "../../provider-subagents/store.js";

/**
 * What a conversation rewind removed from the provider session (Paseo's rewind contract, stored
 * with a rewind intent). `at_target`: the target prompt and everything after it. `after`: the
 * provider kept history through the prompt `retainedMessageId` only (null: it kept nothing).
 */
export type ConversationRewindCut =
  | { kind: "at_target" }
  | { kind: "after"; retainedMessageId: string | null };

/** Root history uses `agentId` alone; provider-child history adds the child's id. */
export interface TimelineScope {
  agentId: string;
  subagentId?: string;
}

export interface TimelineEntry {
  item: AgentTimelineItem;
  /** The provider that wrote the entry. */
  provider?: AgentProvider;
  timestamp?: string;
  turnId?: string;
  providerMessageId?: string;
  providerPromptText?: string;
  rejected?: boolean;
  turnMetrics?: AgentMetric[];
}

export interface TimelineSeed {
  entries?: readonly TimelineEntry[];
  /** Already-sequenced rows, e.g. an imported session. Takes precedence over `entries`. */
  rows?: readonly AgentTimelineRow[];
  nextSeq?: number;
  epoch?: string;
  timestamp?: string;
  /**
   * JAgentDesk: the provider's own history has not been read into this history yet. An agent
   * resumed without a stored history gets an empty one marked pending; the first history read
   * imports into it and clears the mark, so a restart in between imports again.
   */
  providerHistoryPending?: boolean;
}

/** Projected rows as an earlier projection produced them, with the identity they belong to. */
export interface TimelineProjectedSnapshot {
  epoch: string;
  nextSeq: number;
  rows: readonly ProjectedTimelineRow[];
  /** The provider history the rows were projected from; see `TimelineHead.snapshotSource`. */
  source?: TimelineSnapshotSource;
}

/** JAgentDesk: the provider history an imported snapshot file was projected from. */
export interface TimelineSnapshotSource {
  provider: string;
  sessionId: string;
  historyVersion: string;
}

export interface TimelineHead {
  epoch: string;
  /** The last sequence number committed, a retirement's included; 0 before any commit. */
  seq: number;
  /** Projected (displayed) row count. */
  size: number;
  /** Rewinds applied since the history was created. */
  retirementCount: number;
  /** Seq of the latest active provider_switch marker, or 0 if never switched. */
  activeSegmentStartSeq: number;
  /** The rewind in progress, or one whose provider outcome is not settled yet. */
  rewind: TimelineRewindIntent | null;
  /** See `TimelineSeed.providerHistoryPending`. */
  providerHistoryPending: boolean;
  /**
   * JAgentDesk: the history came from an old snapshot file and is trusted once the provider still
   * reports this history version; null when there is nothing to check.
   */
  snapshotSource: TimelineSnapshotSource | null;
}

/**
 * A conversation rewind between its start and its retirement commit. It refuses new prompts and
 * other rewinds. Without `cut` the provider outcome is unknown; with it the provider applied the
 * rewind and only the local commit is outstanding.
 */
export interface TimelineRewindIntent {
  id: string;
  /** The rewound prompt's `messageId`. */
  messageId: string;
  /** The rewound prompt's anchor. */
  targetSeq: number;
  cut?: ConversationRewindCut;
}

/** An active user prompt: what a rewind addresses. */
/** What the timeline knows about an active prompt row; see `toTimelinePrompt`. */
export interface TimelinePrompt {
  seqStart: number;
  messageId: string | undefined;
  /** The provider's id for the prompt, when it differs from `messageId`. */
  providerMessageId: string | undefined;
  /** Submitted by JAgentDesk; the provider knows it only once `providerMessageId` is attached. */
  submitted: boolean;
}

/** A provider child of an agent: its listing, stored with the child's scope. */
export interface TimelineChild {
  subagentId: string;
  /** Null until the provider describes the child; such a child is not listed. */
  descriptor: ProviderSubagentDescriptor | null;
  /** Spawned by a rewound turn. Its rows stay stored; it is no longer listed. */
  retired: boolean;
}

/** Picks the children a retirement takes with it, from the rows it retires. */
export type RetiredChildSelector = (
  retiredRows: readonly ProjectedTimelineRow[],
  children: readonly TimelineChild[],
) => readonly string[];

export interface TimelineBackendAppendResult {
  rows: AgentTimelineRow[];
  head: TimelineHead;
}

export interface TimelineBackendRetireResult {
  retirement: TimelineRetirement;
  /** The rows that left the active conversation. They stay stored. */
  retiredRows: ProjectedTimelineRow[];
  /** The children the retirement marked retired. */
  retiredChildIds: string[];
  head: TimelineHead;
}

/**
 * Storage for the timeline owner. Each mutating call is one atomic commit: it either applies
 * fully and returns, or throws having changed nothing. JAgentDesk's backends are synchronous (the
 * daemon database runs on the caller's thread), so calls never interleave. Callers outside the
 * timeline module never see a backend.
 */
export interface AgentTimelineBackend {
  create(scope: TimelineScope, seed: TimelineSeed): TimelineHead;
  /**
   * JAgentDesk: creates the scope from projected rows as they are, keeping their epoch and
   * sequence numbers, replacing any existing history. Imports the old per-agent snapshot files.
   */
  restore(scope: TimelineScope, snapshot: TimelineProjectedSnapshot): TimelineHead;
  /** JAgentDesk: clears `providerHistoryPending` once the provider's history is in. */
  markProviderHistoryImported(scope: TimelineScope): TimelineHead;
  /** JAgentDesk: clears `snapshotSource` once the snapshot is verified. */
  clearSnapshotSource(scope: TimelineScope): TimelineHead;
  /**
   * JAgentDesk: runs `fn` as one commit, so a multi-step write (a provider history import) is
   * all or nothing. Nested calls join the outer commit.
   */
  transaction<T>(fn: () => T): T;
  /** Deleting a root scope deletes every child scope of the agent too, retired ones included. */
  delete(scope: TimelineScope): void;
  head(scope: TimelineScope): TimelineHead | null;
  /** Allocates the next sequence numbers and folds the entries into the projection. */
  append(scope: TimelineScope, entries: readonly TimelineEntry[]): TimelineBackendAppendResult;
  /** Whether a new entry would land on retired history (see `TimelineProjection.isRetired`). */
  isRetired(scope: TimelineScope, entry: TimelineEntry): boolean;
  /** Active user prompt rows in display order, read without the rest of the history. */
  promptRows(scope: TimelineScope): ProjectedTimelineRow[];
  setRewind(scope: TimelineScope, rewind: TimelineRewindIntent | null): TimelineHead;
  /**
   * Allocates the next sequence number for a retirement of the active rows anchored at or after
   * `retireFromSeq`, marks the children `selectChildren` picks retired, and clears the rewind
   * intent, in one commit. `selectChildren` is pure.
   */
  retire(
    scope: TimelineScope,
    input: { retireFromSeq: number; selectChildren: RetiredChildSelector },
  ): TimelineBackendRetireResult;
  /** The agent's children, retired ones included, in no particular order. */
  children(agentId: string): TimelineChild[];
  /** The child of a child scope; null when the scope does not exist. */
  child(scope: TimelineScope): TimelineChild | null;
  /** Stores a child's descriptor, creating its scope when absent. */
  setChild(scope: TimelineScope, descriptor: ProviderSubagentDescriptor): void;
  attachProviderMessageId(
    scope: TimelineScope,
    clientMessageId: string,
    providerMessageId: string,
    options?: { providerPromptText?: string },
  ): AgentTimelineRow | null;
  /** Records a completed turn's metrics on its footer row. Null when the turn has none. */
  stampTurnMetrics(
    scope: TimelineScope,
    metrics: AgentMetric[],
    options?: { turnId?: string },
  ): ProjectedTimelineRow | null;
  findSubmittedPrompt(scope: TimelineScope, clientMessageId: string): AgentTimelineRow | null;
  fetch(scope: TimelineScope, options: AgentTimelineFetchOptions): AgentTimelineFetchResult;
  readRows(scope: TimelineScope): ProjectedTimelineRow[];
  /** JAgentDesk: the first `limit` (all when absent) active rows anchored at or after `fromSeq`. */
  readRowsFrom(scope: TimelineScope, fromSeq: number, limit?: number): ProjectedTimelineRow[];
  /**
   * JAgentDesk: the smallest `seqStart` of an active row a source seq after `seq` added or folded
   * into; null when none. Edits outside the fold (provider message ids, turn metrics) take no
   * source seq and are not reported. Lets a reader refold only what changed (the session ledger).
   */
  firstRowTouchedAfter(scope: TimelineScope, seq: number): number | null;
  /** JAgentDesk: the newest active row of an item type, read without the other rows. */
  lastRowOfType(
    scope: TimelineScope,
    itemType: AgentTimelineItem["type"],
  ): ProjectedTimelineRow | null;
  /** The `seq` of every active row of the type, oldest first, read without the rows. */
  rowSeqsOfType(scope: TimelineScope, itemType: AgentTimelineItem["type"]): number[];
  lastItem(scope: TimelineScope): AgentTimelineItem | null;
  /** The trailing run of assistant messages joined, skipping later non-assistant rows. */
  lastAssistantMessage(scope: TimelineScope): string | null;
}

/** The scope has no history: it was never created, or it was deleted. */
export class UnknownTimelineError extends Error {
  constructor(readonly scope: TimelineScope) {
    super(
      scope.subagentId === undefined
        ? `Unknown agent '${scope.agentId}'`
        : `Unknown timeline '${scope.agentId}/${scope.subagentId}'`,
    );
    this.name = "UnknownTimelineError";
  }
}
