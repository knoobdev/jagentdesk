import { promises as fs } from "node:fs";
import type { Logger } from "pino";
import { z } from "zod";
import {
  AgentProgressBoardSchema,
  type AgentProgressBoard,
  type AgentProgressHistoryEntry,
  type ReportProgressInput,
} from "@jagentdesk/protocol/agent-progress";
import { writeJsonFileAtomic } from "../../atomic-file.js";

/** Earlier boards kept per agent. */
export const PROGRESS_HISTORY_LIMIT = 20;

const StoredAgentProgressSchema = z.object({
  version: z.literal(1),
  agentId: z.string(),
  board: AgentProgressBoardSchema.nullable(),
  history: z.array(AgentProgressBoardSchema),
});

type StoredAgentProgress = z.infer<typeof StoredAgentProgressSchema>;

/** Resolves the progress file of an agent; it sits next to the agent record. */
export type ProgressPathResolver = (agentId: string) => Promise<string | null>;

/**
 * ADR-0073 §1: the board each agent writes with `report_progress`, one `<agentId>.progress.json`
 * next to its record. A report replaces the board; the replaced one moves into the history.
 * Writes for one agent are serialized.
 */
export class AgentProgressStore {
  private readonly cache = new Map<string, StoredAgentProgress>();
  private readonly queues = new Map<string, Promise<unknown>>();
  private readonly logger: Logger;

  constructor(
    private readonly resolvePath: ProgressPathResolver,
    logger: Logger,
  ) {
    this.logger = logger.child({ module: "agent", component: "agent-progress" });
  }

  async read(agentId: string): Promise<{
    board: AgentProgressBoard | null;
    history: AgentProgressHistoryEntry[];
  }> {
    await (this.queues.get(agentId) ?? Promise.resolve()).catch(() => undefined);
    const stored = await this.load(agentId);
    return { board: stored.board, history: stored.history.map(toHistoryEntry) };
  }

  /** The cached board, without touching the disk; undefined when not loaded yet. */
  peek(agentId: string): AgentProgressBoard | null | undefined {
    return this.cache.get(agentId)?.board;
  }

  report(
    agentId: string,
    input: ReportProgressInput,
    now: Date = new Date(),
  ): Promise<AgentProgressBoard> {
    const previous = this.queues.get(agentId) ?? Promise.resolve();
    const next = previous
      .catch(() => undefined)
      .then(async () => {
        const current = await this.load(agentId);
        const board: AgentProgressBoard = {
          title: input.title?.trim() || null,
          items: input.items.map((item) => ({
            id: item.id,
            label: item.label,
            ...(item.done ? { done: item.done } : {}),
            ...(item.doing ? { doing: item.doing } : {}),
            ...(item.waitingOn ? { waitingOn: item.waitingOn } : {}),
            status: item.status,
            ...(item.progress
              ? {
                  progress: {
                    current: Math.min(item.progress.current, item.progress.total),
                    total: item.progress.total,
                  },
                }
              : {}),
          })),
          next: input.next?.map((step) => step.trim()).filter(Boolean) ?? [],
          updatedAt: now.toISOString(),
          revision: (current.board?.revision ?? 0) + 1,
        };
        const history = current.board
          ? [current.board, ...current.history].slice(0, PROGRESS_HISTORY_LIMIT)
          : current.history;
        const updated: StoredAgentProgress = { version: 1, agentId, board, history };
        const filePath = await this.resolvePath(agentId);
        if (filePath) await writeJsonFileAtomic(filePath, updated);
        this.cache.set(agentId, updated);
        return board;
      });
    const tracked = next.finally(() => {
      if (this.queues.get(agentId) === tracked) this.queues.delete(agentId);
    });
    this.queues.set(agentId, tracked);
    return tracked;
  }

  forget(agentId: string): void {
    this.cache.delete(agentId);
  }

  private async load(agentId: string): Promise<StoredAgentProgress> {
    const cached = this.cache.get(agentId);
    if (cached) return cached;
    const filePath = await this.resolvePath(agentId);
    let stored: StoredAgentProgress = { version: 1, agentId, board: null, history: [] };
    if (filePath) {
      try {
        const parsed = StoredAgentProgressSchema.safeParse(
          JSON.parse(await fs.readFile(filePath, "utf8")),
        );
        if (parsed.success) stored = parsed.data;
        else this.logger.warn({ agentId }, "Ignoring invalid progress board file");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          this.logger.warn({ err: error, agentId }, "Failed to read progress board file");
        }
      }
    }
    this.cache.set(agentId, stored);
    return stored;
  }
}

export function boardCounts(board: AgentProgressBoard): { done: number; total: number } {
  return {
    done: board.items.filter((item) => item.status === "done").length,
    total: board.items.length,
  };
}

function toHistoryEntry(board: AgentProgressBoard): AgentProgressHistoryEntry {
  return {
    revision: board.revision,
    updatedAt: board.updatedAt,
    title: board.title,
    ...boardCounts(board),
  };
}
