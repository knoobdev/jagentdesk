import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  writeFileAtomic,
  type AgentTimelineItem,
} from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import { canonicalPath } from "./git.js";
import { worktreeAddsOfToolCall } from "./worktree-commands.js";

/** Agents whose timelines one backfill pass reads, most recently updated first. */
export const BACKFILL_AGENTS_PER_PASS = 25;
/** Rows of one agent's timeline the backfill reads, newest first. */
export const BACKFILL_ROWS_PER_AGENT = 5_000;
/** Remembered creations; the oldest drop first. */
const MAX_RECORDS = 5_000;

export interface WorktreeCreationRecord {
  /** Canonical worktree path. */
  path: string;
  agentId: string;
  atMs: number;
}

interface StoredCreations {
  version: 1;
  records: WorktreeCreationRecord[];
  /** Agent id → the agent's `updatedAt` its timeline was last read at. */
  scanned: Record<string, string>;
}

export interface CreationAgent {
  id: string;
  updatedAt: string;
  cwd: string | null;
}

export interface CreationTimelineRow {
  item: AgentTimelineItem;
  timestamp: string;
}

export interface WorktreeCreationsDeps {
  /** Folder of `created-by-agents.json`; null keeps records in memory only. */
  dir: string | null;
  /** Committed timeline rows of a stored agent, loaded or not; null when none are kept. */
  readTimeline(agentId: string): Promise<CreationTimelineRow[] | null>;
  home?: string;
  now?: () => number;
  onWarn?: (error: unknown, message: string) => void;
}

/**
 * Which agent created which worktree with a shell command (spec 03 §18 "Created by"): recorded
 * live from finished shell tool calls, and backfilled lazily from stored timelines, a bounded
 * number of agents per pass. Persisted so it survives a daemon restart and timeline trimming.
 */
export class WorktreeCreations {
  private readonly byPath = new Map<string, WorktreeCreationRecord>();
  private scanned: Record<string, string> = {};
  private loaded: Promise<void> | null = null;
  private backfillChain: Promise<unknown> = Promise.resolve();
  /** Read in this process: live tool calls cover these agents from then on. */
  private readonly readThisRun = new Set<string>();
  private writing: Promise<void> = Promise.resolve();
  private readonly home: string;

  constructor(private readonly deps: WorktreeCreationsDeps) {
    this.home = deps.home ?? homedir();
  }

  private file(): string | null {
    return this.deps.dir ? join(this.deps.dir, "created-by-agents.json") : null;
  }

  private load(): Promise<void> {
    this.loaded ??= (async () => {
      const file = this.file();
      if (!file) return;
      let raw: string;
      try {
        raw = await readFile(file, "utf8");
      } catch {
        return;
      }
      try {
        const stored = JSON.parse(raw) as Partial<StoredCreations>;
        for (const record of stored.records ?? []) {
          if (typeof record.path === "string" && typeof record.agentId === "string")
            this.byPath.set(record.path, record);
        }
        this.scanned = { ...stored.scanned };
      } catch (error) {
        this.deps.onWarn?.(error, "worktrees: unreadable created-by-agents.json, starting empty");
      }
    })();
    return this.loaded;
  }

  private persist(): Promise<void> {
    const file = this.file();
    if (!file) return Promise.resolve();
    const records = [...this.byPath.values()]
      .sort((left, right) => left.atMs - right.atMs)
      .slice(-MAX_RECORDS);
    const body: StoredCreations = { version: 1, records, scanned: this.scanned };
    this.writing = this.writing
      .then(() => writeFileAtomic(file, `${JSON.stringify(body, null, 2)}\n`))
      .catch((error: unknown) => this.deps.onWarn?.(error, "worktrees: saving creations failed"));
    return this.writing;
  }

  /** The agent that created the worktree at this canonical path, if one did with a command. */
  async creatorOf(path: string): Promise<WorktreeCreationRecord | null> {
    await this.load();
    return this.byPath.get(path) ?? null;
  }

  async all(): Promise<WorktreeCreationRecord[]> {
    await this.load();
    return [...this.byPath.values()];
  }

  /** One timeline item of a live agent; true when it recorded a new worktree. */
  async recordToolCall(input: {
    agentId: string;
    agentCwd: string | null;
    item: AgentTimelineItem;
    atMs?: number;
  }): Promise<boolean> {
    const adds = worktreeAddsOfToolCall(input.item, { agentCwd: input.agentCwd, home: this.home });
    if (adds.length === 0) return false;
    await this.load();
    let changed = false;
    for (const add of adds) {
      if (await this.remember(add.path, input.agentId, input.atMs ?? this.now())) changed = true;
    }
    if (changed) await this.persist();
    return changed;
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  /** A later creation of the same path (removed, then added again) takes over. */
  private async remember(rawPath: string, agentId: string, atMs: number): Promise<boolean> {
    const path = await canonicalPath(rawPath);
    const existing = this.byPath.get(path);
    if (existing && (existing.atMs > atMs || existing.agentId === agentId)) return false;
    this.byPath.set(path, { path, agentId, atMs });
    return true;
  }

  /**
   * Reads the timelines of agents not read yet, newest first, at most `BACKFILL_AGENTS_PER_PASS`
   * per call; passes run one after another. An agent read by an earlier daemon run is read again
   * only when it changed since (its tool calls were not watched while the built-in was off). True
   * when it recorded a new worktree.
   */
  backfill(agents: readonly CreationAgent[]): Promise<boolean> {
    const pass = this.backfillChain.then(() => this.runBackfill(agents));
    this.backfillChain = pass.catch(() => undefined);
    return pass;
  }

  private isDue(agent: CreationAgent): boolean {
    return !this.readThisRun.has(agent.id) && this.scanned[agent.id] !== agent.updatedAt;
  }

  private async runBackfill(agents: readonly CreationAgent[]): Promise<boolean> {
    await this.load();
    const due = agents
      .filter((agent) => this.isDue(agent))
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
      .slice(0, BACKFILL_AGENTS_PER_PASS);
    if (due.length === 0) return false;
    let changed = false;
    for (const agent of due) {
      let rows: CreationTimelineRow[] | null = null;
      try {
        rows = await this.deps.readTimeline(agent.id);
      } catch (error) {
        this.deps.onWarn?.(error, "worktrees: reading an agent timeline failed");
      }
      for (const row of (rows ?? []).slice(-BACKFILL_ROWS_PER_AGENT)) {
        const adds = worktreeAddsOfToolCall(row.item, { agentCwd: agent.cwd, home: this.home });
        const atMs = Date.parse(row.timestamp);
        for (const add of adds) {
          if (await this.remember(add.path, agent.id, Number.isFinite(atMs) ? atMs : 0))
            changed = true;
        }
      }
      this.scanned[agent.id] = agent.updatedAt;
      this.readThisRun.add(agent.id);
    }
    await this.persist();
    return changed;
  }
}
