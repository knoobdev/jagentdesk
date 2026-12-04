import { promises as fs } from "node:fs";
import path from "node:path";
import type { Logger } from "pino";
import type { ProjectedTimelineRow } from "./timeline-projection.js";
import type { ProviderSubagentDescriptor } from "./provider-subagents/store.js";
import type { AgentTimeline } from "./timeline/index.js";

/**
 * The per-agent JSON snapshot v0.12.10 wrote to `$JAGENTDESK_HOME/agent-timelines/{agentId}.json`:
 * an agent's projected timeline and its provider children, with the provider history they were
 * projected from.
 */
interface StoredAgentTimelineSnapshot {
  version: 1;
  agentId: string;
  provider: string;
  sessionId: string;
  historyVersion: string;
  writtenAt: string;
  timeline: { epoch: string; nextSeq: number; rows: ProjectedTimelineRow[] };
  subagents: {
    subagent: ProviderSubagentDescriptor;
    timeline: { epoch: string; nextSeq: number; rows: ProjectedTimelineRow[] } | null;
  }[];
}

export interface AgentTimelineSnapshotImportResult {
  /** Agents whose snapshot is now in the timeline store; their files are deleted. */
  imported: string[];
  /** Files left in place, with the reason. A kept file is never deleted. */
  kept: { file: string; reason: string }[];
}

function isProjectedTimeline(
  value: unknown,
): value is { epoch: string; nextSeq: number; rows: ProjectedTimelineRow[] } {
  if (!value || typeof value !== "object") return false;
  const timeline = value as { epoch?: unknown; nextSeq?: unknown; rows?: unknown };
  return (
    typeof timeline.epoch === "string" &&
    typeof timeline.nextSeq === "number" &&
    Array.isArray(timeline.rows) &&
    timeline.rows.every(isProjectedRow)
  );
}

function isProjectedRow(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const row = value as Partial<ProjectedTimelineRow>;
  return (
    typeof row.seqStart === "number" &&
    typeof row.seqEnd === "number" &&
    typeof row.timestamp === "string" &&
    typeof row.item?.type === "string" &&
    Array.isArray(row.sourceSeqRanges)
  );
}

function isStoredSnapshot(value: unknown, agentId: string): value is StoredAgentTimelineSnapshot {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<StoredAgentTimelineSnapshot>;
  return (
    record.version === 1 &&
    record.agentId === agentId &&
    typeof record.provider === "string" &&
    typeof record.sessionId === "string" &&
    typeof record.historyVersion === "string" &&
    isProjectedTimeline(record.timeline) &&
    Array.isArray(record.subagents) &&
    record.subagents.every(
      (child) =>
        typeof child?.subagent?.id === "string" &&
        (child.timeline === null || isProjectedTimeline(child.timeline)),
    )
  );
}

/**
 * Moves the v0.12.10 timeline snapshots into the timeline store (Paseo #11410), once, before any
 * agent loads. Each agent imports in one transaction, keeping its epoch and sequence numbers so
 * the cursors clients hold stay valid. A file is deleted only after its import committed; a file
 * that cannot be read or imported stays where it is, and the agent replays its provider history
 * as it did before. An agent the store already holds is left alone, file included.
 *
 * An imported history keeps the provider history version its snapshot named. The agent manager
 * checks it when the agent first loads, as the snapshot reader did: a changed history replays.
 */
export async function importAgentTimelineSnapshots(input: {
  directory: string;
  timeline: AgentTimeline;
  logger: Logger;
}): Promise<AgentTimelineSnapshotImportResult> {
  const logger = input.logger.child({ module: "agent-timeline-snapshot-import" });
  const result: AgentTimelineSnapshotImportResult = { imported: [], kept: [] };
  let files: string[];
  try {
    files = (await fs.readdir(input.directory)).filter((file) => file.endsWith(".json")).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return result;
    throw error;
  }
  const startedAt = performance.now();
  for (const file of files) {
    const kept = await importSnapshotFile({ ...input, file, logger });
    if (kept) {
      result.kept.push({ file, reason: kept });
      logger.warn({ file, reason: kept }, "Kept agent timeline snapshot");
    } else {
      result.imported.push(decodeAgentId(file));
    }
  }
  if (files.length > 0) {
    logger.info(
      {
        imported: result.imported.length,
        kept: result.kept.length,
        durationMs: Math.round(performance.now() - startedAt),
      },
      "Imported agent timeline snapshots",
    );
  }
  if (result.kept.length === 0) {
    // Only an empty directory goes; anything else in it stays.
    await fs.rmdir(input.directory).catch(() => undefined);
  }
  return result;
}

function decodeAgentId(file: string): string {
  return decodeURIComponent(file.slice(0, -".json".length));
}

/** Imports one file; returns why it was kept, or null once it is imported and deleted. */
async function importSnapshotFile(input: {
  directory: string;
  file: string;
  timeline: AgentTimeline;
  logger: Logger;
}): Promise<string | null> {
  const filePath = path.join(input.directory, input.file);
  let agentId: string;
  try {
    agentId = decodeAgentId(input.file);
  } catch {
    return "The file name is not an agent id";
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(await fs.readFile(filePath, "utf8"));
  } catch (error) {
    return `Unreadable: ${error instanceof Error ? error.message : String(error)}`;
  }
  if (!isStoredSnapshot(parsed, agentId)) return "Unknown snapshot shape";
  const snapshot = parsed;
  const { timeline } = input;
  if (timeline.describe({ agentId })) return "The timeline store already holds this agent";
  try {
    timeline.transaction(agentId, () => {
      timeline.restore(
        { agentId },
        {
          ...snapshot.timeline,
          source: {
            provider: snapshot.provider,
            sessionId: snapshot.sessionId,
            historyVersion: snapshot.historyVersion,
          },
        },
      );
      for (const child of snapshot.subagents) {
        const scope = { agentId, subagentId: child.subagent.id };
        if (child.timeline) timeline.restore(scope, child.timeline);
        timeline.recordChild(scope, () => ({ ...child.subagent, parentAgentId: agentId }));
      }
    });
  } catch (error) {
    return `Import failed: ${error instanceof Error ? error.message : String(error)}`;
  }
  try {
    await fs.rm(filePath, { force: true });
  } catch (error) {
    input.logger.warn(
      { err: error, agentId },
      "Imported agent timeline snapshot; failed to delete its file",
    );
  }
  return null;
}
