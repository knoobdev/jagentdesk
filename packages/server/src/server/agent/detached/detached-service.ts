import { execFile } from "node:child_process";
import { readlink } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname } from "node:path";
import { promisify } from "node:util";
import type { Logger } from "pino";
import {
  AGENT_DETACHED_COUNT_MS,
  AGENT_DETACHED_SAMPLE_MS,
  type AgentDetached,
  type AgentDetachedGroup,
} from "@jagentdesk/protocol/agent-detached";
import type { AgentProgressCoder } from "@jagentdesk/protocol/agent-progress";
import { shortCommand } from "../background-work/activity/mask.js";
import {
  createProcessTableReader,
  type ProcessSample,
  type ProcessTableReader,
} from "../background-work/activity/process-table.js";
import { planExtraSources, readScript } from "../background-work/extra-sources.js";
import { coderCliOfProcess, detectCoders } from "../progress/coder-detect.js";
import { readLastLogLine } from "../progress/coder-sampler.js";
import { createAgentEnvReader, type AgentEnvReader } from "./agent-env-reader.js";
import {
  groupDetached,
  subtreeOf,
  type DetachedProcessEntry,
  type DetachedProcessGroup,
} from "./detached-groups.js";

const execFileAsync = promisify(execFile);

const PS_TIMEOUT_MS = 3000;
const PS_MAX_BUFFER = 8 * 1024 * 1024;
const PROCESSES_MAX = 20;
const LABEL_MAX_CHARS = 60;
/** Two views opened together share one scan. */
const SCAN_REUSE_MS = 2000;

/** For the progress summary: groups and the coder CLIs found in them. */
export interface AgentDetachedSummary {
  count: number;
  coders: number;
  countedAt: string;
}

/** One shell command the agent ran, from its own timeline. */
export interface DetachedShellCall {
  command: string;
  cwd: string | null;
}

export interface ProcessLister {
  /** The current user's processes; null where the platform has no `ps`. */
  list(): Promise<DetachedProcessEntry[] | null>;
  /** The folder a process runs in, or null. */
  cwd(pid: number): Promise<string | null>;
}

export interface AgentDetachedServiceOptions {
  logger: Logger;
  /** Whether to count an agent id found in a process: live or stored, not internal or archived. */
  isCountable(agentId: string): Promise<boolean>;
  /** Pids whose trees the daemon already shows: providers and background work of every agent. */
  attachedRoots(): number[];
  /** The agent's folder, from the live agent or its stored record. */
  agentCwd(agentId: string): Promise<string | null>;
  shellCalls(agentId: string): DetachedShellCall[];
  onSummaryChange(agentId: string): void;
  env?: AgentEnvReader;
  processes?: ProcessLister;
  table?: ProcessTableReader;
  now?: () => number;
  sampleMs?: number;
  countMs?: number;
  home?: string;
  /** The daemon's own pid; its tree is attached. */
  selfPid?: number;
}

interface Scan {
  at: number;
  table: DetachedProcessEntry[];
  values: Map<number, string>;
  hiddenEnv: Set<number>;
  attached: Set<number>;
}

interface Watch {
  listeners: Set<(detached: AgentDetached) => void>;
  timer: NodeJS.Timeout;
  last: string | null;
  refreshing: Promise<void> | null;
}

/**
 * ADR-0073 §6–7: processes an agent left running with `nohup … & disown`, found by the
 * `JAGENTDESK_AGENT_ID` they inherit. The count for the tracker pill is refreshed every 60 s; the
 * full list (CPU, runtime, last log line) is sampled every 15 s only while someone watches.
 * Nothing here logs a command, a path or a log line.
 */
export class AgentDetachedService {
  private readonly logger: Logger;
  private readonly env: AgentEnvReader;
  private readonly processes: ProcessLister;
  private readonly table: ProcessTableReader;
  private readonly now: () => number;
  private readonly sampleMs: number;
  private readonly countMs: number;
  private readonly home: string;
  private readonly selfPid: number;
  private readonly summaries = new Map<string, AgentDetachedSummary>();
  private readonly watches = new Map<string, Watch>();
  private readonly lastGroups = new Map<string, AgentDetachedGroup[]>();
  private countTimer: NodeJS.Timeout | null = null;
  private scanning: Promise<Scan | null> | null = null;
  private lastScan: Scan | null = null;

  constructor(private readonly options: AgentDetachedServiceOptions) {
    this.logger = options.logger.child({ module: "agent", component: "agent-detached" });
    this.env = options.env ?? createAgentEnvReader();
    this.processes = options.processes ?? createProcessLister();
    this.table = options.table ?? createProcessTableReader();
    this.now = options.now ?? Date.now;
    this.sampleMs = options.sampleMs ?? AGENT_DETACHED_SAMPLE_MS;
    this.countMs = options.countMs ?? AGENT_DETACHED_COUNT_MS;
    this.home = options.home ?? homedir();
    this.selfPid = options.selfPid ?? process.pid;
  }

  get available(): boolean {
    return this.env.available;
  }

  /** Starts the 60 s recount; the first runs right away. */
  start(): void {
    if (!this.env.available || this.countTimer) return;
    this.countTimer = setInterval(() => void this.recount(), this.countMs);
    this.countTimer.unref?.();
    void this.recount();
  }

  stop(): void {
    if (this.countTimer) clearInterval(this.countTimer);
    this.countTimer = null;
    for (const watch of this.watches.values()) clearInterval(watch.timer);
    this.watches.clear();
  }

  /** For the agent payload; never scans. */
  summary(agentId: string): AgentDetachedSummary | undefined {
    return this.summaries.get(agentId);
  }

  async recount(): Promise<void> {
    try {
      const scan = await this.scan({ fresh: true });
      if (!scan) return;
      const seen = new Set<string>();
      for (const agentId of new Set(scan.values.values())) {
        if (!(await this.options.isCountable(agentId))) continue;
        seen.add(agentId);
        this.setSummary(agentId, this.groupsOf(scan, agentId));
      }
      for (const agentId of Array.from(this.summaries.keys())) {
        if (!seen.has(agentId)) this.setSummary(agentId, []);
      }
    } catch (error) {
      this.logger.debug({ err: errorCode(error) }, "agent_detached.count_failed");
    }
  }

  async get(agentId: string): Promise<AgentDetached> {
    const sampledAt = new Date(this.now()).toISOString();
    if (!this.env.available) {
      return {
        agentId,
        status: "unavailable",
        unavailableReason: this.env.reason,
        groups: [],
        sampledAt,
      };
    }
    const scan = await this.scan({ fresh: false });
    if (!scan) {
      return {
        agentId,
        status: "unavailable",
        unavailableReason: "Process list not available",
        groups: [],
        sampledAt,
      };
    }
    const found = this.groupsOf(scan, agentId);
    this.setSummary(agentId, found);
    const groups = await this.describe(agentId, found);
    this.lastGroups.set(agentId, groups);
    return { agentId, status: "available", unavailableReason: null, groups, sampledAt };
  }

  /**
   * ADR-0073 §3/§7: the coder CLIs inside the agent's detached groups, for the Progress board.
   * `sample` re-reads them; otherwise the last list is used.
   */
  async coders(agentId: string, sample: boolean): Promise<AgentProgressCoder[]> {
    if (!this.env.available) return [];
    const groups = sample ? (await this.get(agentId)).groups : (this.lastGroups.get(agentId) ?? []);
    const coders: AgentProgressCoder[] = [];
    for (const group of groups) {
      for (const coder of group.coders) {
        coders.push({
          id: `detached:${group.id}:${coder.pid}`,
          label: group.label,
          cli: coder.cli,
          command: coder.command,
          startedAt: new Date(this.now() - coder.elapsedSeconds * 1000).toISOString(),
          state: "running",
          exitCode: null,
          logFile: group.logFile,
          lastLogLine: group.lastLogLine,
          lastLogAt: group.lastLogAt,
          workdir: null,
          branch: null,
          commits: [],
          detachedGroupId: group.id,
        });
      }
    }
    return coders;
  }

  subscribe(agentId: string, listener: (detached: AgentDetached) => void): () => void {
    let watch = this.watches.get(agentId);
    if (!watch) {
      const created: Watch = {
        listeners: new Set(),
        timer: setInterval(() => void this.refresh(agentId, created), this.sampleMs),
        last: null,
        refreshing: null,
      };
      created.timer.unref?.();
      this.watches.set(agentId, created);
      watch = created;
    }
    watch.listeners.add(listener);
    const owned = watch;
    return () => {
      owned.listeners.delete(listener);
      if (owned.listeners.size > 0 || this.watches.get(agentId) !== owned) return;
      this.watches.delete(agentId);
      clearInterval(owned.timer);
    };
  }

  /** Marks `detached` as already sent, so the next refresh pushes only a change. */
  primed(agentId: string, detached: AgentDetached): void {
    const watch = this.watches.get(agentId);
    if (watch) watch.last = serialize(detached);
  }

  /**
   * SIGTERM to every process of the group, re-found from a fresh scan so only processes that are
   * still the agent's are signalled, and to its process group when all of that group is in it.
   */
  async stopGroup(agentId: string, groupId: string): Promise<number> {
    const scan = await this.freshScan();
    const group = this.groupsOf(scan, agentId).find((found) => groupIdOf(found) === groupId);
    if (!group) throw new Error("These processes are no longer running");
    const signalled = this.signalGroup(scan, group);
    this.afterStop(agentId, signalled);
    return signalled;
  }

  /** ADR-0075 §3: every group of the agent, each as {@link stopGroup} stops one. */
  async stopAll(agentId: string): Promise<number> {
    const scan = await this.freshScan();
    let signalled = 0;
    for (const group of this.groupsOf(scan, agentId)) signalled += this.signalGroup(scan, group);
    this.afterStop(agentId, signalled);
    return signalled;
  }

  private async freshScan(): Promise<Scan> {
    if (!this.env.available) throw new Error(this.env.reason);
    const scan = await this.scan({ fresh: true });
    if (!scan) throw new Error("Process list not available");
    return scan;
  }

  private signalGroup(scan: Scan, group: DetachedProcessGroup): number {
    let signalled = 0;
    const members = new Set(group.pids);
    const pgid = group.pgid;
    const ownPgid = scan.table.find((entry) => entry.pid === this.selfPid)?.pgid ?? null;
    const wholeGroup =
      pgid !== null &&
      pgid > 1 &&
      pgid !== ownPgid &&
      scan.table.every((entry) => entry.pgid !== pgid || members.has(entry.pid));
    if (wholeGroup && pgid !== null) {
      try {
        process.kill(-pgid, "SIGTERM");
      } catch {
        // Gone already, or not ours: the pids below still get the signal.
      }
    }
    for (const pid of group.pids) {
      if (pid <= 1 || pid === this.selfPid) continue;
      try {
        process.kill(pid, "SIGTERM");
        signalled++;
      } catch {
        // Already gone.
      }
    }
    return signalled;
  }

  private afterStop(agentId: string, signalled: number): void {
    this.lastScan = null;
    this.logger.info({ agentId, signalled }, "agent_detached.stopped");
    setTimeout(() => {
      void this.recount();
      const watch = this.watches.get(agentId);
      if (watch) void this.refresh(agentId, watch);
    }, 500).unref?.();
  }

  forget(agentId: string): void {
    this.summaries.delete(agentId);
    this.lastGroups.delete(agentId);
  }

  private async refresh(agentId: string, watch: Watch): Promise<void> {
    if (watch.refreshing) return watch.refreshing;
    watch.refreshing = (async () => {
      try {
        const detached = await this.get(agentId);
        if (this.watches.get(agentId) !== watch) return;
        const serialized = serialize(detached);
        if (serialized === watch.last) return;
        watch.last = serialized;
        for (const listener of watch.listeners) listener(detached);
      } catch (error) {
        this.logger.debug({ agentId, err: errorCode(error) }, "agent_detached.refresh_failed");
      } finally {
        watch.refreshing = null;
      }
    })();
    return watch.refreshing;
  }

  private setSummary(agentId: string, groups: readonly DetachedProcessGroup[]): void {
    const previous = this.summaries.get(agentId);
    if (groups.length === 0) {
      if (previous) {
        this.summaries.delete(agentId);
        this.options.onSummaryChange(agentId);
      }
      return;
    }
    const coders = groups.reduce((sum, group) => sum + group.carriers.length, 0);
    if (previous && previous.count === groups.length && previous.coders === coders) return;
    this.summaries.set(agentId, {
      count: groups.length,
      coders,
      countedAt: new Date(this.now()).toISOString(),
    });
    this.options.onSummaryChange(agentId);
  }

  private groupsOf(scan: Scan, agentId: string): DetachedProcessGroup[] {
    return groupDetached({
      table: scan.table,
      values: scan.values,
      hiddenEnv: scan.hiddenEnv,
      attached: scan.attached,
      agentId,
    });
  }

  private scan(input: { fresh: boolean }): Promise<Scan | null> {
    if (!input.fresh && this.lastScan && this.now() - this.lastScan.at < SCAN_REUSE_MS) {
      return Promise.resolve(this.lastScan);
    }
    if (this.scanning) return this.scanning;
    this.scanning = (async () => {
      try {
        if (!this.env.available) return null;
        const table = await this.processes.list();
        if (!table) return null;
        const attached = subtreeOf(table, [this.selfPid, ...this.options.attachedRoots()]);
        const candidates = table
          .map((entry) => entry.pid)
          .filter((pid) => pid > 1 && !attached.has(pid));
        const readout = await this.env.read(candidates);
        const scan: Scan = { at: this.now(), table, attached, ...readout };
        this.lastScan = scan;
        return scan;
      } finally {
        this.scanning = null;
      }
    })();
    return this.scanning;
  }

  /** CPU, runtime, coders, the log and its last line for each group. */
  private async describe(
    agentId: string,
    groups: readonly DetachedProcessGroup[],
  ): Promise<AgentDetachedGroup[]> {
    if (groups.length === 0) return [];
    const samples = new Map<number, ProcessSample>();
    const all = groups.flatMap((group) => group.pids);
    for (const sample of await this.table.sample(all).catch(() => [] as ProcessSample[])) {
      if (!sample.state.startsWith("Z")) samples.set(sample.pid, sample);
    }
    const agentCwd = await this.options.agentCwd(agentId);
    const calls = this.options.shellCalls(agentId);
    const described: AgentDetachedGroup[] = [];
    for (const group of groups) {
      const root = samples.get(group.root);
      const live = group.pids.filter((pid) => samples.has(pid));
      if (!root || live.length === 0) continue;
      const processes = live.map((pid) => samples.get(pid) as ProcessSample);
      const coders = processes
        .map((sample) => ({ sample, cli: coderCliOfProcess(sample.args) }))
        .filter((found): found is { sample: ProcessSample; cli: string } => found.cli !== null)
        .map(({ sample, cli }) => ({
          pid: sample.pid,
          cli,
          command: shortCommand(sample.args, this.home),
          elapsedSeconds: sample.elapsedSeconds,
          cpuPercent: sample.cpuPercent,
        }));
      const launcherCwd = await this.processes.cwd(group.root).catch(() => null);
      const logPath = await this.findLog({
        launcher: root.args,
        launcherCwd,
        agentCwd,
        calls,
        clis: coders.map((coder) => coder.cli),
      });
      const log = logPath ? await readLastLogLine({ path: logPath, agentCwd }) : null;
      described.push({
        id: groupIdOf(group),
        label: labelOf(root.args, this.home),
        command: shortCommand(root.args, this.home),
        pid: group.root,
        pgid: group.pgid,
        startedAt: new Date(this.now() - root.elapsedSeconds * 1000).toISOString(),
        elapsedSeconds: root.elapsedSeconds,
        cpuPercent: round(processes.reduce((sum, sample) => sum + sample.cpuPercent, 0)),
        memoryBytes: processes.reduce((sum, sample) => sum + sample.memoryBytes, 0),
        processCount: processes.length,
        coders,
        logFile: logPath ? basename(logPath) : null,
        lastLogLine: log?.line ?? null,
        lastLogAt: log?.modifiedAt ?? null,
        processes: processes.slice(0, PROCESSES_MAX).map((sample) => ({
          pid: sample.pid,
          ppid: sample.ppid,
          command: shortCommand(sample.args, this.home),
          cpuPercent: round(sample.cpuPercent),
          memoryBytes: sample.memoryBytes,
          elapsedSeconds: sample.elapsedSeconds,
        })),
      });
    }
    return described;
  }

  /**
   * ADR-0064 §1–2 applied to a detached launcher: the coder's redirect in the script the launcher
   * runs, then a redirect in the agent's own shell call that started it, then one in the
   * launcher's own command line. Paths pass the same folder and secret rules when read.
   */
  private async findLog(input: {
    launcher: string;
    launcherCwd: string | null;
    agentCwd: string | null;
    calls: readonly DetachedShellCall[];
    clis: readonly string[];
  }): Promise<string | null> {
    const { launcher, launcherCwd, agentCwd } = input;
    const plan = planExtraSources({ command: launcher, workCwd: launcherCwd, agentCwd });
    if (plan.script) {
      const script = await readScript(plan.script);
      if (script) {
        const content = withScriptFolder(script.content, dirname(plan.script.path));
        const found = detectCoders({ command: content, cwd: launcherCwd, home: this.home });
        const logged = found.filter((coder) => coder.logPath);
        const match = logged.find((coder) => input.clis.includes(coder.cli)) ?? logged[0];
        if (match?.logPath) return match.logPath;
        const redirect = planExtraSources({
          command: content,
          workCwd: launcherCwd,
          agentCwd,
        }).redirects[0];
        if (redirect) return redirect.path;
      }
    }
    const key = launchKey(launcher);
    if (key) {
      for (const call of input.calls.toReversed()) {
        if (!call.command.includes(key)) continue;
        const cwd = call.cwd ?? agentCwd;
        const coder = detectCoders({ command: call.command, cwd, home: this.home }).find(
          (found) => found.logPath && input.clis.includes(found.cli),
        );
        if (coder?.logPath) return coder.logPath;
        const redirect = planExtraSources({ command: call.command, workCwd: cwd, agentCwd })
          .redirects[0];
        if (redirect) return redirect.path;
      }
    }
    return plan.redirects[0]?.path ?? null;
  }
}

/**
 * `cd "$(dirname "$0")"` and its variants mean the script's own folder; written out, the coder
 * detector can resolve the script's relative redirects (`> ./coder.log`).
 */
const SCRIPT_FOLDER_IDIOMS = [
  // `"$(cd "$(dirname "$0")" && pwd)"` first: it contains the plain form.
  /"\$\(cd\s+"\$\(dirname\s+"?\$0"?\)"\s*&&\s*pwd\)"/g,
  /"\$\(dirname\s+"?\$0"?\)"/g,
  /\$\(dirname\s+"?\$0"?\)/g,
  /"\$\{0%\/\*\}"/g,
  /"\$\{0:a:h\}"/g,
];

export function withScriptFolder(content: string, folder: string): string {
  const quoted = `'${folder.replaceAll("'", "'\\''")}'`;
  return SCRIPT_FOLDER_IDIOMS.reduce((text, idiom) => text.replace(idiom, quoted), content);
}

export function groupIdOf(group: DetachedProcessGroup): string {
  return `${group.root}`;
}

const INTERPRETER = /^(?:sh|bash|zsh|dash|fish|node|bun|deno|python[\d.]*|ruby|perl|nohup|nice)$/;

/** The script or program and its arguments, without interpreters: `launch-apply.sh X`. */
function commandWords(args: string): string[] {
  const words = args.trim().split(/\s+/).filter(Boolean);
  let index = 0;
  while (index < words.length - 1 && INTERPRETER.test(basename(words[index]))) {
    index++;
    while (index < words.length - 1 && words[index].startsWith("-")) index++;
  }
  return words.slice(index);
}

function labelOf(args: string, home: string): string {
  const [program, ...rest] = commandWords(args);
  const label = shortCommand([basename(program ?? ""), ...rest].join(" "), home);
  return label.length > LABEL_MAX_CHARS ? `${label.slice(0, LABEL_MAX_CHARS - 1)}…` : label;
}

/** What the agent's shell call must contain to have started this launcher: its script's name. */
function launchKey(args: string): string | null {
  const [program] = commandWords(args);
  const name = program ? basename(program) : "";
  return name.length >= 3 ? name : null;
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}

function serialize(detached: AgentDetached): string {
  // `sampledAt` moves every round; only a change in the groups is worth a push.
  return JSON.stringify(detached.groups) + detached.status;
}

function errorCode(error: unknown): string | undefined {
  if (typeof error === "object" && error !== null && "code" in error) {
    return String((error as { code: unknown }).code);
  }
  return error instanceof Error ? error.name : undefined;
}

export function createProcessLister(platform: NodeJS.Platform = process.platform): ProcessLister {
  if (platform === "win32") return { list: async () => null, cwd: async () => null };
  return {
    list: listOwnProcesses,
    cwd: platform === "linux" ? linuxCwd : lsofCwd,
  };
}

async function listOwnProcesses(): Promise<DetachedProcessEntry[]> {
  const { stdout } = await execFileAsync("ps", ["-A", "-o", "pid=,ppid=,pgid=,uid="], {
    timeout: PS_TIMEOUT_MS,
    maxBuffer: PS_MAX_BUFFER,
  });
  return parseProcessList(stdout, process.getuid?.() ?? null);
}

export function parseProcessList(stdout: string, uid: number | null): DetachedProcessEntry[] {
  const entries: DetachedProcessEntry[] = [];
  for (const line of stdout.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*$/.exec(line);
    if (!match) continue;
    if (uid !== null && Number(match[4]) !== uid) continue;
    entries.push({ pid: Number(match[1]), ppid: Number(match[2]), pgid: Number(match[3]) });
  }
  return entries;
}

async function linuxCwd(pid: number): Promise<string | null> {
  return readlink(`/proc/${pid}/cwd`).catch(() => null);
}

async function lsofCwd(pid: number): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(
      "lsof",
      ["-a", "-w", "-n", "-P", "-p", String(pid), "-d", "cwd", "-Fn"],
      { timeout: PS_TIMEOUT_MS },
    );
    const line = stdout.split("\n").find((entry) => entry.startsWith("n"));
    return line ? line.slice(1) : null;
  } catch {
    return null;
  }
}
