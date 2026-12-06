import type { AgentProvider, AgentTimelineItem } from "../agent-sdk-types.js";
import type {
  AgentTimelineFetchOptions,
  AgentTimelineFetchResult,
  AgentTimelineRow,
} from "../agent-timeline-store-types.js";
import { AgentTimeline, type TimelineScope } from "../timeline/index.js";

export type ProviderSubagentStatus = "running" | "completed" | "failed" | "canceled";

export interface ProviderSubagentDescriptor {
  id: string;
  parentAgentId: string;
  /** Direct provider-subagent parent. Null identifies a child of the managed agent. */
  parentSubagentId: string | null;
  provider: AgentProvider;
  title: string | null;
  description: string | null;
  status: ProviderSubagentStatus;
  createdAt: string;
  updatedAt: string;
  toolCallId: string | null;
  cwd: string | null;
  subtitle: string | null;
}

export type ProviderSubagentInputEvent =
  | {
      type: "upsert";
      id: string;
      parentSubagentId?: string | null;
      title?: string | null;
      description?: string | null;
      /**
       * Omit to keep the stored status. A presentation-only upsert says nothing about whether the
       * child is still running, and must not revert a finished one.
       */
      status?: ProviderSubagentStatus;
      toolCallId?: string | null;
      cwd?: string | null;
      subtitle?: string | null;
      timestamp?: string;
    }
  | {
      type: "timeline";
      id: string;
      item: AgentTimelineItem;
      timestamp?: string;
    }
  | { type: "remove"; id: string }
  /**
   * The provider no longer has the child's session. Its saved history stays; a child still
   * marked running becomes canceled, a finished one keeps its status.
   */
  | { type: "ended"; id: string; timestamp?: string };

export type ProviderSubagentStoreEvent =
  | { type: "upsert"; subagent: ProviderSubagentDescriptor }
  | {
      type: "timeline";
      parentAgentId: string;
      subagentId: string;
      provider: AgentProvider;
      row: AgentTimelineRow;
      epoch: string;
    }
  | { type: "remove"; parentAgentId: string; subagentId: string };

function childScope(parentAgentId: string, subagentId: string): TimelineScope {
  return { agentId: parentAgentId, subagentId };
}

/**
 * Sticky upsert semantics for a descriptor field: an omitted value preserves what is stored, an
 * explicit `null` clears it. Providers observe these fields incrementally, so a partial upsert
 * must never blank fields it says nothing about.
 */
function stickyField<T>(next: T | undefined, previous: T | null | undefined): T | null {
  return next === undefined ? (previous ?? null) : next;
}

/**
 * Applies provider child events to the parent's timeline, which stores each child's descriptor
 * and history next to the parent's own history (Paseo #11410), so they outlive the process.
 */
export class ProviderSubagentStore {
  constructor(private readonly timeline: AgentTimeline = new AgentTimeline()) {}

  /** Returns null when the event belongs to a retired child; nothing is recorded. */
  apply(
    parentAgentId: string,
    provider: AgentProvider,
    event: ProviderSubagentInputEvent,
  ): ProviderSubagentStoreEvent | null {
    const scope = childScope(parentAgentId, event.id);
    if (event.type === "remove") {
      if (!this.timeline.removeChild(scope)) return null;
      return { type: "remove", parentAgentId, subagentId: event.id };
    }

    if (event.type === "ended") {
      const known = this.get(parentAgentId, event.id);
      if (known?.status !== "running") return null;
      const subagent = this.timeline.recordChild(scope, (previous) => ({
        ...(previous ?? known),
        status: "canceled",
        updatedAt: event.timestamp ?? new Date().toISOString(),
      }));
      return subagent ? { type: "upsert", subagent } : null;
    }

    if (event.type === "timeline") {
      const commits = this.timeline.recordChildEntries(scope, [
        { item: event.item, provider, timestamp: event.timestamp },
      ]);
      if (!commits) return null;
      const [{ row, epoch }] = commits;
      return {
        type: "timeline",
        parentAgentId,
        subagentId: event.id,
        provider,
        row,
        epoch,
      };
    }

    const subagent = this.timeline.recordChild(scope, (previous) => {
      const timestamp = event.timestamp ?? new Date().toISOString();
      return {
        id: event.id,
        parentAgentId,
        provider,
        title: stickyField(event.title, previous?.title),
        description: stickyField(event.description, previous?.description),
        status: event.status ?? previous?.status ?? "running",
        createdAt: previous?.createdAt ?? timestamp,
        updatedAt: timestamp,
        toolCallId: stickyField(event.toolCallId, previous?.toolCallId),
        cwd: stickyField(event.cwd, previous?.cwd),
        subtitle: stickyField(event.subtitle, previous?.subtitle),
        parentSubagentId: stickyField(event.parentSubagentId, previous?.parentSubagentId),
      };
    });
    return subagent ? { type: "upsert", subagent } : null;
  }

  /** The parent's listed children, oldest first. Retired children are not listed. */
  list(parentAgentId: string): ProviderSubagentDescriptor[] {
    return this.timeline
      .listChildren(parentAgentId)
      .flatMap((child) => (!child.retired && child.descriptor ? [child.descriptor] : []))
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  }

  get(parentAgentId: string, subagentId: string): ProviderSubagentDescriptor | null {
    return this.list(parentAgentId).find((child) => child.id === subagentId) ?? null;
  }

  fetchTimeline(
    parentAgentId: string,
    subagentId: string,
    options?: AgentTimelineFetchOptions,
  ): AgentTimelineFetchResult {
    return this.timeline.fetch(childScope(parentAgentId, subagentId), options);
  }

  /**
   * Removes the parent's children, retired ones included, and returns the removals for the listed
   * ones. The parent's own history stays.
   */
  deleteParent(parentAgentId: string): ProviderSubagentStoreEvent[] {
    const listed = this.list(parentAgentId);
    this.timeline.transaction(parentAgentId, () => {
      for (const child of this.timeline.listChildren(parentAgentId)) {
        this.timeline.delete(childScope(parentAgentId, child.subagentId));
      }
    });
    return listed.map((child) => ({ type: "remove", parentAgentId, subagentId: child.id }));
  }
}
