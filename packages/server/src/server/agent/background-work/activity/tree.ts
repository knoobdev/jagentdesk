import type { AgentBackgroundWorkActivityProcessPayload } from "@jagentdesk/protocol/messages";
import { shortCommand } from "./mask.js";
import { descendantsOf, type ProcessLink, type ProcessSample } from "./process-table.js";

/**
 * ADR-0068 §1: one background task's process tree across samples. A process that leaves the
 * table stays in the tree as exited, so the canvas still shows what ran; the root keeps the
 * task's exit code once the task ends.
 */

/** The most processes kept; exited ones go first when a tree grows past it. */
export const MAX_TRACKED_PROCESSES = 150;
/** ADR-0068 / spec 04 §27c: no CPU for this long reads as "Waiting". */
export const WAITING_AFTER_MS = 30_000;
/** Below this CPU % a process counts as idle. */
const IDLE_CPU_PERCENT = 1;
/** Two samples of the same pid more than this far apart in start time are two processes. */
const START_JITTER_MS = 2500;

interface TrackedProcess {
  pid: number;
  parentPid: number | null;
  name: string;
  executable: string;
  command: string;
  startedAtMs: number;
  endedAtMs: number | null;
  exitCode: number | null;
  cpuPercent: number | null;
  memoryBytes: number | null;
  cpuTimeMs: number | null;
  sampledAtMs: number | null;
  idleSinceMs: number | null;
  order: number;
}

export class ActivityTreeTracker {
  private readonly processes = new Map<number, TrackedProcess>();
  private ended = false;
  private nextOrder = 0;

  constructor(readonly rootPid: number) {}

  get finished(): boolean {
    return this.ended;
  }

  /** The pids to sample now: the root and everything under it in the live table. */
  livePids(links: readonly ProcessLink[]): number[] {
    return [...descendantsOf(links, [this.rootPid])];
  }

  /**
   * Folds one sample in. `samples` covers the live pids; a tracked process missing from it has
   * exited. Returns false once the root itself is gone.
   */
  update(input: { samples: readonly ProcessSample[]; now: number }): boolean {
    if (this.ended) return false;
    const { now } = input;
    const live = new Map<number, ProcessSample>();
    for (const sample of input.samples) {
      // A zombie has exited; its parent has not reaped it yet.
      if (!sample.state.startsWith("Z")) live.set(sample.pid, sample);
    }
    for (const sample of live.values()) this.record(sample, now);
    for (const process of this.processes.values()) {
      if (process.endedAtMs === null && !live.has(process.pid)) this.markExited(process, now);
    }
    this.prune();
    if (!live.has(this.rootPid)) {
      this.ended = true;
      return false;
    }
    return true;
  }

  /** The task ended: every process still listed is over; the root takes the task's exit code. */
  finish(input: { now: number; exitCode: number | null }): void {
    for (const process of this.processes.values()) {
      if (process.endedAtMs === null) this.markExited(process, input.now);
    }
    const root = this.processes.get(this.rootPid);
    if (root && input.exitCode !== null) root.exitCode = input.exitCode;
    this.ended = true;
  }

  /** Every running process's command line, for the phase milestones. */
  runningCommands(): string[] {
    const commands: string[] = [];
    for (const process of this.processes.values()) {
      if (process.endedAtMs === null) commands.push(process.command);
    }
    return commands;
  }

  snapshot(now: number): AgentBackgroundWorkActivityProcessPayload[] {
    const idle = this.idleSubtrees(now);
    return [...this.processes.values()]
      .sort((a, b) => a.order - b.order)
      .map((process) => toPayload(process, process.pid === this.rootPid, idle));
  }

  private record(sample: ProcessSample, now: number): void {
    const startedAtMs = now - sample.elapsedSeconds * 1000;
    let known = this.processes.get(sample.pid);
    if (known && Math.abs(known.startedAtMs - startedAtMs) > START_JITTER_MS) {
      // The pid was reused by a new process; the old one is gone.
      this.processes.delete(sample.pid);
      known = undefined;
    }
    const cpuPercent =
      known?.cpuTimeMs != null && known.sampledAtMs != null && now > known.sampledAtMs
        ? Math.max(0, ((sample.cpuTimeMs - known.cpuTimeMs) / (now - known.sampledAtMs)) * 100)
        : sample.cpuPercent;
    const idle = cpuPercent < IDLE_CPU_PERCENT;
    // `ps` shows `(node)` for a process whose argv is gone (exiting, or between fork and
    // exec); the last real command line stays.
    const placeholder = /^\((.+)\)$/.exec(sample.args.trim());
    const identity =
      placeholder && known
        ? { name: known.name, executable: known.executable, command: known.command }
        : {
            ...describeProcess(placeholder ? placeholder[1] : sample.args),
            command: shortCommand(placeholder ? placeholder[1] : sample.args),
          };
    this.processes.set(sample.pid, {
      pid: sample.pid,
      parentPid: sample.pid === this.rootPid ? null : sample.ppid,
      ...identity,
      startedAtMs: known?.startedAtMs ?? startedAtMs,
      endedAtMs: null,
      exitCode: null,
      cpuPercent: Math.round(cpuPercent * 10) / 10,
      memoryBytes: sample.memoryBytes,
      cpuTimeMs: sample.cpuTimeMs,
      sampledAtMs: now,
      idleSinceMs: idle ? idleSince(known, sample, now) : null,
      order: known?.order ?? this.nextOrder++,
    });
  }

  private markExited(process: TrackedProcess, now: number): void {
    process.endedAtMs = now;
    process.cpuPercent = null;
    process.memoryBytes = null;
    process.idleSinceMs = null;
  }

  /**
   * Running processes where nothing has happened for 30 s: no CPU in the process or anything
   * under it, and no child started or ended. A test runner between two test files is not
   * waiting; a `sleep` is.
   */
  private idleSubtrees(now: number): Set<number> {
    const children = new Map<number, TrackedProcess[]>();
    for (const process of this.processes.values()) {
      if (process.parentPid === null) continue;
      const list = children.get(process.parentPid) ?? [];
      list.push(process);
      children.set(process.parentPid, list);
    }
    const memo = new Map<number, number>();
    const lastActive = (process: TrackedProcess, depth: number): number => {
      const cached = memo.get(process.pid);
      if (cached !== undefined) return cached;
      let latest = process.endedAtMs ?? process.idleSinceMs ?? now;
      latest = Math.max(latest, process.startedAtMs);
      if (depth < 64) {
        for (const child of children.get(process.pid) ?? []) {
          latest = Math.max(latest, lastActive(child, depth + 1));
        }
      }
      memo.set(process.pid, latest);
      return latest;
    };
    const idle = new Set<number>();
    for (const process of this.processes.values()) {
      if (process.endedAtMs !== null) continue;
      if (now - lastActive(process, 0) >= WAITING_AFTER_MS) idle.add(process.pid);
    }
    return idle;
  }

  private prune(): void {
    if (this.processes.size <= MAX_TRACKED_PROCESSES) return;
    const exited = [...this.processes.values()]
      .filter((process) => process.endedAtMs !== null && process.pid !== this.rootPid)
      .sort((a, b) => (a.endedAtMs ?? 0) - (b.endedAtMs ?? 0));
    for (const process of exited) {
      if (this.processes.size <= MAX_TRACKED_PROCESSES) break;
      this.processes.delete(process.pid);
    }
  }
}

/**
 * First sight of an idle process: one that has used almost no CPU in its whole life (a `sleep`,
 * a watcher) has been idle since it started, not since the viewer arrived.
 */
function idleSince(known: TrackedProcess | undefined, sample: ProcessSample, now: number): number {
  if (known) return known.idleSinceMs ?? now;
  const lifeMs = sample.elapsedSeconds * 1000;
  const lifetimeIdle = lifeMs > 0 && sample.cpuTimeMs / lifeMs < IDLE_CPU_PERCENT / 100;
  return lifetimeIdle ? now - lifeMs : now;
}

function toPayload(
  process: TrackedProcess,
  isRoot: boolean,
  idle: ReadonlySet<number>,
): AgentBackgroundWorkActivityProcessPayload {
  const running = process.endedAtMs === null;
  const payload: AgentBackgroundWorkActivityProcessPayload = {
    pid: process.pid,
    parentPid: isRoot ? null : process.parentPid,
    name: process.name,
    executable: process.executable,
    command: process.command,
    state: running ? "running" : "exited",
    exitCode: process.exitCode,
    cpuPercent: running ? process.cpuPercent : null,
    memoryBytes: running ? process.memoryBytes : null,
    startedAt: new Date(process.startedAtMs).toISOString(),
    endedAt: process.endedAtMs === null ? null : new Date(process.endedAtMs).toISOString(),
  };
  if (running && idle.has(process.pid)) payload.waiting = true;
  return payload;
}

/** Interpreters whose script names the tool that runs (`node …/npm-cli.js` is npm). */
const INTERPRETERS = new Set([
  "node",
  "nodejs",
  "bun",
  "deno",
  "python",
  "python3",
  "ruby",
  "perl",
  "php",
]);

/**
 * What the card calls a process. `executable` is the program's base name; `name` is the tool
 * when an interpreter runs a known package's script (`node …/node_modules/vitest/…` → vitest).
 */
export function describeProcess(args: string): { name: string; executable: string } {
  const words = splitArgs(args);
  const first = words[0] ?? "";
  // Login shells show as "-zsh".
  const executable = baseName(first).replace(/^-/, "") || first;
  if (!INTERPRETERS.has(executable.replace(/\d+(\.\d+)*$/, ""))) {
    return { name: executable, executable };
  }
  const script = words.slice(1).find((word) => !word.startsWith("-"));
  if (!script || !/[/\\]|\.(c|m)?[jt]s$|\.py$/.test(script))
    return { name: executable, executable };
  return { name: toolName(script) ?? executable, executable };
}

function toolName(script: string): string | null {
  const parts = script.split(/[/\\]/);
  const modules = parts.lastIndexOf("node_modules");
  if (modules >= 0 && modules + 1 < parts.length) {
    const next = parts[modules + 1];
    if (next === ".bin") return parts[modules + 2] ?? null;
    if (next.startsWith("@") && modules + 2 < parts.length) return `${next}/${parts[modules + 2]}`;
    return next;
  }
  const base = baseName(script)
    .replace(/\.(c|m)?[jt]s$|\.py$/, "")
    .replace(/-cli$/, "");
  return base || null;
}

function baseName(path: string): string {
  const parts = path.split(/[/\\]/);
  return parts[parts.length - 1] ?? path;
}

/** `ps` joins argv with spaces; quotes are not kept, so words are split on spaces. */
function splitArgs(args: string): string[] {
  return args.trim().split(/\s+/).filter(Boolean);
}
