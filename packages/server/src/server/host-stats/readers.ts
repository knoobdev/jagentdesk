import { execFile } from "node:child_process";
import { readFile, statfs } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  type CpuTimes,
  type DiskUsage,
  type MemoryUsage,
  type NetworkTotals,
  diskFromStatfs,
  memoryFromTotals,
  parseDfMountPoint,
  parseNetstatE,
  parseNetstatIb,
  parseProcMeminfo,
  parseProcNetDev,
  parseVmStat,
  sumCpuTimes,
} from "./parse.js";
import { LineCommandHelper } from "./command-helper.js";
import { withDeadline } from "./deadline.js";

const execFileAsync = promisify(execFile);
const COMMAND_TIMEOUT_MS = 1500;
export const MEMORY_REFRESH_MS = 10_000;
/**
 * The longest one part may take. The helper answers `netstat` and `vm_stat` one after the other,
 * each within its own 1.5 s timeout, so a memory reading queued behind a network reading can need
 * both.
 */
export const READ_DEADLINE_MS = 2 * COMMAND_TIMEOUT_MS + 500;
/** A `df` that failed or hung is tried again no sooner than this, not on every reading. */
const VOLUME_RETRY_MS = 60_000;

export interface VolumeUsage extends DiskUsage {
  volume: string;
}

/** Where one reading of each part comes from. Each read returns null when the host can't say. */
export interface HostStatsSource {
  cpuTimes(): CpuTimes;
  memory(): Promise<MemoryUsage | null>;
  network(): Promise<NetworkTotals | null>;
  disk(): Promise<VolumeUsage | null>;
  /** Releases what the readings hold between subscriptions (the macOS helper process). */
  close?(): void;
}

async function run(command: string, args: string[]): Promise<string> {
  // execFile's own timeout only sends the kill; it settles when the child's pipes close, which a
  // child stuck in the kernel can postpone indefinitely.
  const { stdout } = await withDeadline(
    execFileAsync(command, args, {
      timeout: COMMAND_TIMEOUT_MS,
      windowsHide: true,
      maxBuffer: 1024 * 1024,
    }),
    READ_DEADLINE_MS,
    command,
  );
  return stdout;
}

/**
 * The OS sources per ADR-0066. Linux reads `/proc` only. macOS has no `/proc`, so it asks one
 * long-lived helper (command-helper.ts) for `netstat -ibn` once per reading and `vm_stat` at most
 * every `MEMORY_REFRESH_MS`; Windows runs `netstat -e`. The disk is the volume
 * holding `diskPath` (the daemon's home); its mount point is looked up once, and again at most every
 * `VOLUME_RETRY_MS` while `df` fails or hangs.
 * Every read has a deadline (`READ_DEADLINE_MS`), and a `statfs` still pending in the libuv pool
 * is shared instead of queueing another behind it.
 */
export function createPlatformHostStatsSource(input: {
  diskPath: string;
  platform?: NodeJS.Platform;
  now?: () => number;
}): HostStatsSource {
  const platform = input.platform ?? process.platform;
  const helper =
    platform === "darwin"
      ? new LineCommandHelper({ commands: { net: "netstat -ibn", mem: "vm_stat" } })
      : null;
  const now = input.now ?? Date.now;
  let volume: string | null = null;
  let volumeRetryAtMs = 0;
  const lookUpVolume = shareInFlight(() => findVolume(input.diskPath, platform));
  const resolveVolume = async (): Promise<string> => {
    if (volume !== null) return volume;
    if (now() < volumeRetryAtMs) return input.diskPath;
    const found = await withDeadline(lookUpVolume(), READ_DEADLINE_MS, "df").catch(() => null);
    if (found === null) volumeRetryAtMs = now() + VOLUME_RETRY_MS;
    else volume = found;
    return found ?? input.diskPath;
  };
  const readStatfs = shareInFlight(() => statfs(input.diskPath));
  // Spec 47.1: memory moves slowly and on macOS each reading spawns `vm_stat`, so it is read at
  // most every MEMORY_REFRESH_MS; CPU (no spawn) and network (a rate) are read every interval.
  const memory = reuseFor(MEMORY_REFRESH_MS, () => readMemory(platform, helper), now, {
    deadlineMs: READ_DEADLINE_MS,
  });
  return {
    cpuTimes: () => sumCpuTimes(os.cpus()),
    memory:
      platform === "linux"
        ? () => withDeadline(readMemory(platform, helper), READ_DEADLINE_MS, "memory")
        : memory,
    network: () => withDeadline(readNetwork(platform, helper), READ_DEADLINE_MS, "network"),
    close: () => helper?.close(),
    disk: async () => {
      const usage = diskFromStatfs(await withDeadline(readStatfs(), READ_DEADLINE_MS, "statfs"));
      return usage ? { ...usage, volume: await resolveVolume() } : null;
    },
  };
}

async function readMemory(
  platform: NodeJS.Platform,
  helper: LineCommandHelper | null,
): Promise<MemoryUsage | null> {
  if (platform === "darwin") {
    const output = helper ? await helper.run("mem") : await run("vm_stat", []);
    return parseVmStat(output, os.totalmem());
  }
  if (platform === "linux") return parseProcMeminfo(await readFile("/proc/meminfo", "utf8"));
  return memoryFromTotals(os.totalmem(), os.freemem());
}

async function readNetwork(
  platform: NodeJS.Platform,
  helper: LineCommandHelper | null,
): Promise<NetworkTotals | null> {
  if (platform === "darwin") {
    return parseNetstatIb(helper ? await helper.run("net") : await run("netstat", ["-ibn"]));
  }
  if (platform === "linux") return parseProcNetDev(await readFile("/proc/net/dev", "utf8"));
  if (platform === "win32") return parseNetstatE(await run("netstat", ["-e"]));
  return null;
}

/**
 * The mount point holding `diskPath`; `diskPath` itself when `df` answers in a shape we can't
 * read; null when `df` failed, so the caller tries again later.
 */
async function findVolume(diskPath: string, platform: NodeJS.Platform): Promise<string | null> {
  if (platform === "win32") return path.win32.parse(path.win32.resolve(diskPath)).root;
  try {
    return parseDfMountPoint(await run("df", ["-P", diskPath])) ?? diskPath;
  } catch {
    return null;
  }
}

/** `read`, with calls made while one is pending sharing it rather than starting another. */
function shareInFlight<T>(read: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | null = null;
  return () => {
    pending ??= read().finally(() => {
      pending = null;
    });
    return pending;
  };
}

export interface ReuseForOptions {
  /** A read still pending after this is dropped: its callers get an error, the next call reads again. */
  deadlineMs?: number;
}

/**
 * `read`, answered from its last successful result until that is `maxAgeMs` old. Concurrent
 * calls share one read; a failed read is not kept, and with `deadlineMs` neither is one that
 * hangs.
 */
export function reuseFor<T>(
  maxAgeMs: number,
  read: () => Promise<T>,
  now: () => number = Date.now,
  options: ReuseForOptions = {},
): () => Promise<T> {
  let last: { atMs: number; value: T } | null = null;
  let pending: Promise<T> | null = null;
  return () => {
    if (last && now() - last.atMs < maxAgeMs) return Promise.resolve(last.value);
    if (pending) return pending;
    const reading = read().then((value) => {
      last = { atMs: now(), value };
      return value;
    });
    const bounded =
      options.deadlineMs === undefined
        ? reading
        : withDeadline(reading, options.deadlineMs, "Host stats reading");
    const shared = bounded.finally(() => {
      if (pending === shared) pending = null;
    });
    pending = shared;
    return shared;
  };
}
