import { homedir } from "node:os";
import { basename, extname } from "node:path";
import type { Logger } from "pino";
import {
  AGENT_PROGRESS_SAMPLE_MS,
  AGENT_PROGRESS_STALE_MS,
  type AgentProgress,
  type AgentProgressBoard,
  type AgentProgressCoder,
  type AgentProgressInferred,
  type AgentProgressSummary,
  type AgentProgressWait,
  type ReportProgressInput,
} from "@jagentdesk/protocol/agent-progress";
import { shortCommand } from "../background-work/activity/mask.js";
import { planExtraSources, readScript } from "../background-work/extra-sources.js";
import { detectCoders, type DetectedCoder } from "./coder-detect.js";
import {
  createFileWriterReader,
  readCommandLines,
  readGitActivity,
  readLastLogLine,
  runsCli,
  type CoderLog,
  type FileWriterReader,
  type GitActivity,
} from "./coder-sampler.js";
import { AgentProgressStore, boardCounts } from "./progress-store.js";
import { countChecks, explainWaitLoop, type WaitLoop } from "./wait-explain.js";

/** One shell command the agent ran, from its own timeline. */
export interface ProgressShellCall {
  callId: string;
  command: string;
  cwd: string | null;
  at: string;
}

/** One background work item of the agent, live or recently ended. */
export interface ProgressBackgroundItem {
  id: string;
  command: string | null;
  description: string | null;
  startedAt: string;
  status: string;
  exitCode: number | null;
  cwd: string | null;
}

export interface ProgressLedger {
  goal: string | null;
  openItems: string[];
  nextStep: string | null;
}

export interface ProgressDetachedSource {
  /** Groups found at the last 60 s count; never scans. */
  count(agentId: string): number;
  /** The coder CLIs inside them; `sample` re-reads them. */
  coders(agentId: string, sample: boolean): Promise<AgentProgressCoder[]>;
}

export interface AgentProgressServiceOptions {
  store: AgentProgressStore;
  logger: Logger;
  /** The agent's folder; undefined when the agent is unknown. */
  agentCwd(agentId: string): string | null | undefined;
  shellCalls(agentId: string): ProgressShellCall[];
  backgroundItems(agentId: string): ProgressBackgroundItem[];
  ledger(agentId: string): Promise<ProgressLedger | null>;
  /** The agent's summary changed; its payload should be re-sent. */
  onSummaryChange(agentId: string): void;
  /** ADR-0073 §7: coders found as detached processes (`nohup zsh launch.sh & disown`). */
  detached?: ProgressDetachedSource;
  writers?: FileWriterReader;
  now?: () => number;
  sampleMs?: number;
  home?: string;
}

interface CoderLaunch {
  id: string;
  detected: DetectedCoder;
  label: string;
  startedAt: string;
  backgroundItem: ProgressBackgroundItem | null;
}

interface CoderSample {
  state: "running" | "exited" | "unknown";
  exitCode: number | null;
  lastLogLine: string | null;
  lastLogAt: string | null;
  branch: string | null;
  commits: AgentProgressCoder["commits"];
  seenRunning: boolean;
}

interface Watch {
  listeners: Set<(progress: AgentProgress) => void>;
  timer: NodeJS.Timeout | null;
  waitTimer: NodeJS.Timeout | null;
  last: string | null;
  refreshing: Promise<void> | null;
  again: boolean;
}

interface NudgeState {
  /** A background task ended after the last report. */
  pendingEnd: boolean;
  lastNudgeAtMs: number | null;
}

/**
 * ADR-0073: the agent's progress — the board it reports, and what the daemon infers without a
 * model (ledger, coders started from its shell, what waiting background work waits for).
 * Coder state is sampled every 15 s only while someone is subscribed (as ADR-0066).
 */
export class AgentProgressService {
  private readonly store: AgentProgressStore;
  private readonly logger: Logger;
  private readonly writers: FileWriterReader;
  private readonly now: () => number;
  private readonly sampleMs: number;
  private readonly home: string;
  private readonly samples = new Map<string, Map<string, CoderSample>>();
  private readonly watches = new Map<string, Watch>();
  private readonly nudges = new Map<string, NudgeState>();
  private readonly inferredCounts = new Map<string, number>();
  private readonly scripts = new Map<string, WaitLoop | null>();
  private readonly lastSampledAt = new Map<string, string>();

  constructor(private readonly options: AgentProgressServiceOptions) {
    this.store = options.store;
    this.logger = options.logger.child({ module: "agent", component: "agent-progress" });
    this.writers = options.writers ?? createFileWriterReader();
    this.now = options.now ?? Date.now;
    this.sampleMs = options.sampleMs ?? AGENT_PROGRESS_SAMPLE_MS;
    this.home = options.home ?? homedir();
  }

  async report(agentId: string, input: ReportProgressInput): Promise<AgentProgressBoard> {
    const board = await this.store.report(agentId, input, new Date(this.now()));
    const nudge = this.nudges.get(agentId);
    if (nudge) nudge.pendingEnd = false;
    this.changed(agentId, { sample: false });
    return board;
  }

  /** For the agent payload; never reads the disk or samples. */
  summary(agentId: string): AgentProgressSummary | undefined {
    const board = this.store.peek(agentId);
    const inferred = this.inferredCounts.get(agentId) ?? 0;
    const detached = this.options.detached?.count(agentId) ?? 0;
    if (!board && inferred === 0 && detached === 0) return undefined;
    const counts = board ? boardCounts(board) : { done: 0, total: 0 };
    return {
      ...counts,
      updatedAt: board?.updatedAt ?? null,
      ...(inferred > 0 ? { inferred } : {}),
      ...(detached > 0 ? { detached } : {}),
    };
  }

  /** Loads the stored board so `summary` knows it; the payload builder awaits it. */
  async warm(agentId: string): Promise<void> {
    if (this.store.peek(agentId) === undefined) await this.store.read(agentId);
  }

  async get(agentId: string, options: { sample?: boolean } = {}): Promise<AgentProgress> {
    const { board, history } = await this.store.read(agentId);
    const inferred = await this.infer(agentId, options.sample ?? true);
    return { agentId, board, history, inferred };
  }

  /** The board, the ledger, a tool call or background work changed. */
  changed(agentId: string, options: { sample: boolean }): void {
    this.options.onSummaryChange(agentId);
    const watch = this.watches.get(agentId);
    if (watch) void this.refresh(agentId, watch, options.sample);
  }

  /** A shell tool call completed; it may have started a coder. */
  observeShellCall(agentId: string, command: string, cwd: string | null): void {
    if (detectCoders({ command, cwd, home: this.home }).length === 0) return;
    void this.recount(agentId);
  }

  /** The agent's background work list changed; an ended item arms the nudge. */
  observeBackgroundWork(agentId: string, ended: boolean): void {
    if (ended) {
      const nudge = this.nudges.get(agentId) ?? { pendingEnd: false, lastNudgeAtMs: null };
      nudge.pendingEnd = true;
      this.nudges.set(agentId, nudge);
    }
    void this.recount(agentId);
  }

  /**
   * ADR-0073 §2: one line to append to a tool result or background notification the agent
   * receives anyway, or null. Due after a background task ended since the last report, or when
   * the board is older than 10 minutes while work still runs (then at most once per 10 minutes).
   */
  takeNudge(agentId: string): string | null {
    const nudge = this.nudges.get(agentId) ?? { pendingEnd: false, lastNudgeAtMs: null };
    const board = this.store.peek(agentId);
    const now = this.now();
    const ageMs = board ? now - Date.parse(board.updatedAt) : null;
    const stale = ageMs === null || ageMs > AGENT_PROGRESS_STALE_MS;
    const recentlyNudged =
      nudge.lastNudgeAtMs !== null && now - nudge.lastNudgeAtMs < AGENT_PROGRESS_STALE_MS;
    let due = false;
    if (nudge.pendingEnd) due = true;
    else if (stale && !recentlyNudged && this.hasRunningWork(agentId)) due = true;
    if (!due) return null;
    nudge.pendingEnd = false;
    nudge.lastNudgeAtMs = now;
    this.nudges.set(agentId, nudge);
    const age =
      ageMs === null
        ? "There is no progress board yet"
        : `Progress board is ${Math.max(1, Math.round(ageMs / 60_000))} min old`;
    return `[JAgentDesk] ${age} — update it with report_progress if anything changed.`;
  }

  subscribe(agentId: string, listener: (progress: AgentProgress) => void): () => void {
    let watch = this.watches.get(agentId);
    if (!watch) {
      watch = {
        listeners: new Set(),
        timer: null,
        waitTimer: null,
        last: null,
        refreshing: null,
        again: false,
      };
      this.watches.set(agentId, watch);
      const started = watch;
      started.timer = setInterval(() => void this.refresh(agentId, started, true), this.sampleMs);
      started.timer.unref?.();
    }
    watch.listeners.add(listener);
    const owned = watch;
    return () => {
      owned.listeners.delete(listener);
      if (owned.listeners.size > 0 || this.watches.get(agentId) !== owned) return;
      this.watches.delete(agentId);
      if (owned.timer) clearInterval(owned.timer);
      if (owned.waitTimer) clearTimeout(owned.waitTimer);
    };
  }

  /** Marks `progress` as already sent, so the next refresh pushes only a change. */
  primed(agentId: string, progress: AgentProgress): void {
    const watch = this.watches.get(agentId);
    if (watch) {
      watch.last = JSON.stringify(progress);
      this.scheduleWaitTick(agentId, watch, progress.inferred.waits);
    }
  }

  forget(agentId: string): void {
    this.store.forget(agentId);
    this.samples.delete(agentId);
    this.nudges.delete(agentId);
    this.inferredCounts.delete(agentId);
  }

  private async refresh(agentId: string, watch: Watch, sample: boolean): Promise<void> {
    if (watch.refreshing) {
      watch.again = true;
      return watch.refreshing;
    }
    watch.refreshing = (async () => {
      try {
        const progress = await this.get(agentId, { sample });
        if (this.watches.get(agentId) !== watch) return;
        this.scheduleWaitTick(agentId, watch, progress.inferred.waits);
        const serialized = JSON.stringify(progress);
        if (serialized === watch.last) return;
        watch.last = serialized;
        for (const listener of watch.listeners) listener(progress);
      } catch (error) {
        // Never logs commands, paths or log lines.
        this.logger.debug({ agentId, err: errorCode(error) }, "agent_progress.refresh_failed");
      } finally {
        watch.refreshing = null;
      }
    })();
    await watch.refreshing;
    if (watch.again) {
      watch.again = false;
      await this.refresh(agentId, watch, false);
    }
  }

  /** ADR-0073 §4: a waiting task's count moves with each loop, so push at its next check. */
  private scheduleWaitTick(agentId: string, watch: Watch, waits: readonly AgentProgressWait[]) {
    if (watch.waitTimer) clearTimeout(watch.waitTimer);
    watch.waitTimer = null;
    const next = Math.min(
      ...waits
        .map((wait) => (wait.nextCheckAt ? Date.parse(wait.nextCheckAt) : Number.NaN))
        .filter(Number.isFinite),
    );
    if (!Number.isFinite(next)) return;
    const delay = Math.max(250, next - this.now() + 50);
    if (delay >= this.sampleMs) return;
    watch.waitTimer = setTimeout(() => void this.refresh(agentId, watch, false), delay);
    watch.waitTimer.unref?.();
  }

  private hasRunningWork(agentId: string): boolean {
    const items = this.options.backgroundItems(agentId);
    if (items.some((item) => item.status === "running")) return true;
    for (const sample of this.samples.get(agentId)?.values() ?? []) {
      if (sample.state === "running") return true;
    }
    return false;
  }

  private async recount(agentId: string): Promise<void> {
    try {
      const count = this.launches(agentId).length + (await this.waits(agentId)).length;
      if (this.inferredCounts.get(agentId) !== count) {
        this.inferredCounts.set(agentId, count);
      }
      this.changed(agentId, { sample: true });
    } catch (error) {
      this.logger.debug({ agentId, err: errorCode(error) }, "agent_progress.recount_failed");
    }
  }

  private async infer(agentId: string, sample: boolean): Promise<AgentProgressInferred> {
    const [ledger, waits] = await Promise.all([this.options.ledger(agentId), this.waits(agentId)]);
    const launches = this.launches(agentId);
    this.inferredCounts.set(agentId, launches.length + waits.length);
    const known = this.samples.get(agentId) ?? new Map<string, CoderSample>();
    this.samples.set(agentId, known);
    const sampledAt = sample ? new Date(this.now()).toISOString() : null;
    if (sample) await this.sampleCoders(agentId, launches, known);
    const coders = launches.map((launch) => toCoder(launch, known.get(launch.id)));
    coders.push(...(await this.detachedCoders(agentId, sample, coders)));
    return {
      ledger: ledger && hasLedgerContent(ledger) ? ledger : null,
      coders,
      waits,
      sampledAt: sampledAt ?? this.lastSampledAt.get(agentId) ?? null,
    };
  }

  /**
   * ADR-0073 §7: coders running in detached groups, less those the agent's own command already
   * shows (a `nohup claude -p … > a.log &` is both).
   */
  private async detachedCoders(
    agentId: string,
    sample: boolean,
    known: readonly AgentProgressCoder[],
  ): Promise<AgentProgressCoder[]> {
    if (!this.options.detached) return [];
    const found = await this.options.detached.coders(agentId, sample).catch((error: unknown) => {
      this.logger.debug({ agentId, err: errorCode(error) }, "agent_progress.detached_failed");
      return [] as AgentProgressCoder[];
    });
    return found.filter(
      (coder) =>
        !known.some(
          (other) =>
            other.cli === coder.cli && other.logFile !== null && other.logFile === coder.logFile,
        ),
    );
  }

  /** Coders started from the agent's shell calls and background work, oldest first. */
  private launches(agentId: string): CoderLaunch[] {
    const agentCwd = this.options.agentCwd(agentId) ?? null;
    const launches: CoderLaunch[] = [];
    const seen = new Set<string>();
    for (const item of this.options.backgroundItems(agentId)) {
      if (!item.command) continue;
      const found = detectCoders({
        command: item.command,
        cwd: item.cwd ?? agentCwd,
        home: this.home,
      });
      found.forEach((detected, index) => {
        seen.add(launchKey(detected));
        launches.push({
          id: `bg:${item.id}:${index}`,
          detected,
          label: (found.length === 1 && item.description?.trim()) || labelOf(detected),
          startedAt: item.startedAt,
          backgroundItem: found.length === 1 ? item : null,
        });
      });
    }
    for (const call of this.options.shellCalls(agentId)) {
      const found = detectCoders({
        command: call.command,
        cwd: call.cwd ?? agentCwd,
        home: this.home,
      });
      found.forEach((detected, index) => {
        const key = launchKey(detected);
        if (seen.has(key)) return;
        seen.add(key);
        launches.push({
          id: `call:${call.callId}:${index}`,
          detected,
          label: labelOf(detected),
          startedAt: call.at,
          backgroundItem: null,
        });
      });
    }
    return launches.sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
  }

  private async sampleCoders(
    agentId: string,
    launches: readonly CoderLaunch[],
    known: Map<string, CoderSample>,
  ): Promise<void> {
    const agentCwd = this.options.agentCwd(agentId) ?? null;
    const holders = await this.logHolders(launches);
    const git = new Map<string, Promise<GitActivity | null>>();
    for (const launch of launches) {
      const { detected } = launch;
      const previous = known.get(launch.id);
      const log = detected.logPath
        ? await readLastLogLine({ path: detected.logPath, agentCwd })
        : null;
      const activity = await gitActivityOf(launch, git);
      const { state, exitCode } = coderState({ launch, previous, log, holders });
      known.set(launch.id, toSample({ state, exitCode, log, activity, previous }));
    }
    this.lastSampledAt.set(agentId, new Date(this.now()).toISOString());
  }

  /** For each log file, the processes holding it with their command lines; null if unknown. */
  private async logHolders(launches: readonly CoderLaunch[]): Promise<LogHolders | null> {
    const paths = [
      ...new Set(launches.map((launch) => launch.detected.logPath).filter((path) => path !== null)),
    ];
    if (paths.length === 0) return null;
    const writers = await this.writers(paths).catch(() => null);
    if (!writers) return null;
    const pids = [...new Set([...writers.values()].flat())];
    const lines = await readCommandLines(pids).catch(() => new Map<number, string>());
    return new Map(
      [...writers].map(([path, owners]) => [path, owners.map((pid) => lines.get(pid) ?? "")]),
    );
  }

  /** Running background work whose command or script is a wait loop. */
  private async waits(agentId: string): Promise<AgentProgressWait[]> {
    const agentCwd = this.options.agentCwd(agentId) ?? null;
    const waits: AgentProgressWait[] = [];
    for (const item of this.options.backgroundItems(agentId)) {
      if (item.status !== "running" || !item.command) continue;
      if (
        detectCoders({ command: item.command, cwd: item.cwd ?? agentCwd, home: this.home }).length >
        0
      )
        continue;
      const loop = await this.loopOf(agentId, item, agentCwd);
      if (!loop) continue;
      const { checks, nextCheckAtMs } = countChecks({
        startedAtMs: Date.parse(item.startedAt),
        nowMs: this.now(),
        intervalSeconds: loop.intervalSeconds,
      });
      waits.push({
        itemId: item.id,
        label: item.description?.trim() || shortCommand(item.command, this.home),
        condition: loop.condition,
        intervalSeconds: loop.intervalSeconds,
        checks,
        startedAt: item.startedAt,
        nextCheckAt: nextCheckAtMs === null ? null : new Date(nextCheckAtMs).toISOString(),
      });
    }
    return waits;
  }

  private async loopOf(
    agentId: string,
    item: ProgressBackgroundItem,
    agentCwd: string | null,
  ): Promise<WaitLoop | null> {
    const command = item.command ?? "";
    const inline = explainWaitLoop(command);
    if (inline) return inline;
    const key = `${agentId}\u0000${item.id}`;
    if (this.scripts.has(key)) return this.scripts.get(key) ?? null;
    const plan = planExtraSources({ command, workCwd: item.cwd, agentCwd });
    const script = plan.script ? await readScript(plan.script) : null;
    const loop = script ? explainWaitLoop(script.content) : null;
    this.scripts.set(key, loop);
    return loop;
  }
}

/** The coder folder's branch and new commits; one read per folder and start time. */
function gitActivityOf(
  launch: CoderLaunch,
  cache: Map<string, Promise<GitActivity | null>>,
): Promise<GitActivity | null> {
  const { workdir } = launch.detected;
  if (!workdir) return Promise.resolve(null);
  const key = `${workdir}\u0000${launch.startedAt}`;
  let read = cache.get(key);
  if (!read) {
    read = readGitActivity({ workdir, sinceMs: Date.parse(launch.startedAt) });
    cache.set(key, read);
  }
  return read;
}

/** A new sample; what this round could not read keeps the previous value. */
function toSample(input: {
  state: CoderSample["state"];
  exitCode: number | null;
  log: CoderLog | null;
  activity: GitActivity | null;
  previous: CoderSample | undefined;
}): CoderSample {
  const { state, exitCode, log, activity, previous } = input;
  return {
    state,
    exitCode,
    lastLogLine: log?.line ?? previous?.lastLogLine ?? null,
    lastLogAt: log?.modifiedAt ?? previous?.lastLogAt ?? null,
    branch: activity?.branch ?? previous?.branch ?? null,
    commits: activity?.commits ?? previous?.commits ?? [],
    seenRunning: Boolean(previous?.seenRunning) || state === "running",
  };
}

/** Command lines of the processes holding each log file open. */
type LogHolders = Map<string, string[]>;

/**
 * Running while its background item runs or a process other than a reader (`tail -f`) holds its
 * log; exited when its item ended (with the item's code) or its log is no longer held.
 */
function coderState(input: {
  launch: CoderLaunch;
  previous: CoderSample | undefined;
  log: CoderLog | null;
  holders: LogHolders | null;
}): { state: CoderSample["state"]; exitCode: number | null } {
  const { launch, previous, log, holders } = input;
  const { detected, backgroundItem: item } = launch;
  const owners = detected.logPath ? (holders?.get(detected.logPath) ?? null) : null;
  const alive = owners?.some((line) => runsCli(line, detected.cli) || !isLogReader(line));
  if (item?.status === "running" || alive) return { state: "running", exitCode: null };
  if (item) return { state: "exited", exitCode: item.exitCode };
  if (owners !== null && (previous?.seenRunning || log?.exists)) {
    return { state: "exited", exitCode: previous?.exitCode ?? null };
  }
  return { state: "unknown", exitCode: null };
}

function launchKey(coder: DetectedCoder): string {
  return JSON.stringify([coder.cli, coder.segment, coder.logPath]);
}

const LABEL_MAX_CHARS = 60;

function labelOf(coder: DetectedCoder): string {
  if (coder.promptFile) {
    const name = basename(coder.promptFile);
    return name.slice(0, name.length - extname(name).length) || name;
  }
  if (coder.prompt) {
    const first =
      coder.prompt
        .split("\n")
        .find((line) => line.trim())
        ?.trim() ?? coder.prompt;
    const short = shortCommand(first);
    return short.length > LABEL_MAX_CHARS ? `${short.slice(0, LABEL_MAX_CHARS - 1)}…` : short;
  }
  return coder.logPath ? basename(coder.logPath) : coder.cli;
}

function toCoder(launch: CoderLaunch, sample: CoderSample | undefined): AgentProgressCoder {
  const { detected } = launch;
  return {
    id: launch.id,
    label: launch.label,
    cli: detected.cli,
    command: shortCommand(detected.segment),
    startedAt: launch.startedAt,
    state: sample?.state ?? "unknown",
    exitCode: sample?.exitCode ?? null,
    logFile: detected.logPath ? basename(detected.logPath) : null,
    lastLogLine: sample?.lastLogLine ?? null,
    lastLogAt: sample?.lastLogAt ?? null,
    workdir: detected.workdir ? basename(detected.workdir) : null,
    branch: sample?.branch ?? null,
    commits: sample?.commits ?? [],
  };
}

function hasLedgerContent(ledger: ProgressLedger): boolean {
  return Boolean(ledger.goal || ledger.nextStep || ledger.openItems.length > 0);
}

function errorCode(error: unknown): string | undefined {
  if (typeof error === "object" && error !== null && "code" in error) {
    return String((error as { code: unknown }).code);
  }
  return error instanceof Error ? error.name : undefined;
}

const LOG_READERS = new Set(["tail", "cat", "less", "more", "head", "grep", "bat"]);

function isLogReader(commandLine: string): boolean {
  const program = commandLine.trim().split(/\s+/)[0] ?? "";
  return LOG_READERS.has(basename(program));
}
