import { execFile } from "node:child_process";
import { readdir, readlink } from "node:fs/promises";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * ADR-0068 §1: what the activity tree reads about processes. Only `pid`/`ppid` pairs are read
 * for the whole machine, to find which processes belong to a background task; names, command
 * lines and usage are read only for the processes inside that task's tree.
 */

export interface ProcessLink {
  pid: number;
  ppid: number;
}

export interface ProcessSample {
  pid: number;
  ppid: number;
  /** Total CPU time used so far, in milliseconds. */
  cpuTimeMs: number;
  /** The kernel's own CPU %, used for the first sample before there is a delta. */
  cpuPercent: number;
  /** Resident memory in bytes. */
  memoryBytes: number;
  /** Seconds since the process started. */
  elapsedSeconds: number;
  /** `ps` state letters: `Z` is a zombie that already exited. */
  state: string;
  args: string;
}

export interface ProcessTableReader {
  /** Every live process's pid and parent; null where the platform has no `ps`. */
  links(): Promise<ProcessLink[] | null>;
  /** Detail for exactly these pids; pids that are gone are missing from the result. */
  sample(pids: readonly number[]): Promise<ProcessSample[]>;
  /** Which of `pids` hold one of `paths` open; null when the platform cannot tell. */
  openers(input: { pids: readonly number[]; paths: readonly string[] }): Promise<number[] | null>;
}

const PS_TIMEOUT_MS = 3000;
const PS_MAX_BUFFER = 8 * 1024 * 1024;
/** lsof's argument list stays well under ARG_MAX; more pids are read in batches. */
const LSOF_PID_BATCH = 400;

export function createProcessTableReader(
  platform: NodeJS.Platform = process.platform,
): ProcessTableReader {
  if (platform === "win32") {
    return {
      links: async () => null,
      sample: async () => [],
      openers: async () => null,
    };
  }
  return {
    links: readLinks,
    sample: readSamples,
    openers: platform === "linux" ? linuxOpeners : lsofOpeners,
  };
}

async function readLinks(): Promise<ProcessLink[]> {
  const { stdout } = await execFileAsync("ps", ["-A", "-o", "pid=,ppid="], {
    timeout: PS_TIMEOUT_MS,
    maxBuffer: PS_MAX_BUFFER,
  });
  return parseLinks(stdout);
}

export function parseLinks(stdout: string): ProcessLink[] {
  const links: ProcessLink[] = [];
  for (const line of stdout.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s*$/.exec(line);
    if (match) links.push({ pid: Number(match[1]), ppid: Number(match[2]) });
  }
  return links;
}

async function readSamples(pids: readonly number[]): Promise<ProcessSample[]> {
  if (pids.length === 0) return [];
  try {
    const { stdout } = await execFileAsync(
      "ps",
      ["-o", "pid=,ppid=,stat=,time=,%cpu=,rss=,etime=,args=", "-p", pids.join(",")],
      { timeout: PS_TIMEOUT_MS, maxBuffer: PS_MAX_BUFFER },
    );
    return parseSamples(stdout);
  } catch (error) {
    // `ps -p` exits 1 when none of the pids is alive any more.
    if (isExitCode(error, 1)) return parseSamples(stdoutOf(error));
    throw error;
  }
}

const SAMPLE_LINE = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+([\d.,]+)\s+(\d+)\s+(\S+)\s(.*)$/;

export function parseSamples(stdout: string): ProcessSample[] {
  const samples: ProcessSample[] = [];
  for (const line of stdout.split("\n")) {
    const match = SAMPLE_LINE.exec(line);
    if (!match) continue;
    samples.push({
      pid: Number(match[1]),
      ppid: Number(match[2]),
      state: match[3],
      cpuTimeMs: parseClock(match[4]) * 1000,
      cpuPercent: Number(match[5].replace(",", ".")) || 0,
      memoryBytes: Number(match[6]) * 1024,
      elapsedSeconds: parseClock(match[7]),
      args: match[8].trim(),
    });
  }
  return samples;
}

/**
 * `ps` clock fields: `[[dd-]hh:]mm:ss[.cc]` (macOS `time` is `m:ss.cc`, Linux `hh:mm:ss`).
 * Returns seconds.
 */
export function parseClock(value: string): number {
  const dayMatch = /^(\d+)-(.*)$/.exec(value);
  const days = dayMatch ? Number(dayMatch[1]) : 0;
  const rest = dayMatch ? dayMatch[2] : value;
  const parts = rest.split(":").map(Number);
  if (parts.some((part) => !Number.isFinite(part))) return 0;
  let seconds = 0;
  for (const part of parts) seconds = seconds * 60 + part;
  return days * 86_400 + seconds;
}

async function lsofOpeners(input: {
  pids: readonly number[];
  paths: readonly string[];
}): Promise<number[] | null> {
  if (input.pids.length === 0 || input.paths.length === 0) return [];
  const found = new Set<number>();
  for (let start = 0; start < input.pids.length; start += LSOF_PID_BATCH) {
    const batch = input.pids.slice(start, start + LSOF_PID_BATCH);
    let stdout: string;
    try {
      // `-a` ANDs the pid list with the file list, so only these pids are looked at.
      ({ stdout } = await execFileAsync(
        "lsof",
        ["-a", "-w", "-n", "-P", "-p", batch.join(","), "-Fp", "--", ...input.paths],
        { timeout: PS_TIMEOUT_MS, maxBuffer: PS_MAX_BUFFER },
      ));
    } catch (error) {
      // lsof exits 1 when nothing matched (or a path does not exist yet).
      if (isExitCode(error, 1)) stdout = stdoutOf(error);
      else if (isMissingCommand(error)) return null;
      else throw error;
    }
    for (const line of stdout.split("\n")) {
      if (line.startsWith("p")) found.add(Number(line.slice(1)));
    }
  }
  return [...found];
}

/** Linux: each pid's open descriptors under /proc, for the given pids only. */
async function linuxOpeners(input: {
  pids: readonly number[];
  paths: readonly string[];
}): Promise<number[]> {
  const wanted = new Set(input.paths);
  const found: number[] = [];
  for (const pid of input.pids) {
    const fds = await readdir(`/proc/${pid}/fd`).catch(() => [] as string[]);
    for (const fd of fds) {
      const target = await readlink(`/proc/${pid}/fd/${fd}`).catch(() => null);
      if (target && wanted.has(target)) {
        found.push(pid);
        break;
      }
    }
  }
  return found;
}

function isExitCode(error: unknown, code: number): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

function isMissingCommand(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

function stdoutOf(error: unknown): string {
  if (typeof error === "object" && error !== null && "stdout" in error) {
    const { stdout } = error;
    return typeof stdout === "string" ? stdout : "";
  }
  return "";
}

/** Every pid under `roots` (the roots included), from a pid/ppid table. */
export function descendantsOf(
  links: readonly ProcessLink[],
  roots: readonly number[],
): Set<number> {
  const children = childrenIndex(links);
  const seen = new Set<number>();
  const queue = roots.filter((pid) => links.some((link) => link.pid === pid));
  while (queue.length > 0) {
    const pid = queue.pop() as number;
    if (seen.has(pid)) continue;
    seen.add(pid);
    for (const child of children.get(pid) ?? []) queue.push(child);
  }
  return seen;
}

export function childrenIndex(links: readonly ProcessLink[]): Map<number, number[]> {
  const children = new Map<number, number[]>();
  for (const { pid, ppid } of links) {
    if (pid === ppid) continue;
    const list = children.get(ppid) ?? [];
    list.push(pid);
    children.set(ppid, list);
  }
  return children;
}
