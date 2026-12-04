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

const execFileAsync = promisify(execFile);
const COMMAND_TIMEOUT_MS = 1500;
export const MEMORY_REFRESH_MS = 10_000;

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
  const { stdout } = await execFileAsync(command, args, {
    timeout: COMMAND_TIMEOUT_MS,
    windowsHide: true,
    maxBuffer: 1024 * 1024,
  });
  return stdout;
}

/**
 * The OS sources per ADR-0066. Linux reads `/proc` only. macOS has no `/proc`, so it asks one
 * long-lived helper (command-helper.ts) for `netstat -ibn` once per reading and `vm_stat` at most
 * every `MEMORY_REFRESH_MS`; Windows runs `netstat -e`. The disk is the volume
 * holding `diskPath` (the daemon's home); its mount point is looked up once.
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
  let volume: Promise<string> | null = null;
  const resolveVolume = (): Promise<string> => {
    volume ??= findVolume(input.diskPath, platform);
    return volume;
  };
  // Spec 47.1: memory moves slowly and on macOS each reading spawns `vm_stat`, so it is read at
  // most every MEMORY_REFRESH_MS; CPU (no spawn) and network (a rate) are read every interval.
  const memory = reuseFor(
    MEMORY_REFRESH_MS,
    () => readMemory(platform, helper),
    input.now ?? Date.now,
  );
  return {
    cpuTimes: () => sumCpuTimes(os.cpus()),
    memory: platform === "linux" ? () => readMemory(platform, helper) : memory,
    network: () => readNetwork(platform, helper),
    close: () => helper?.close(),
    disk: async () => {
      const usage = diskFromStatfs(await statfs(input.diskPath));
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

async function findVolume(diskPath: string, platform: NodeJS.Platform): Promise<string> {
  if (platform === "win32") return path.win32.parse(path.win32.resolve(diskPath)).root;
  try {
    return parseDfMountPoint(await run("df", ["-P", diskPath])) ?? diskPath;
  } catch {
    return diskPath;
  }
}

/**
 * `read`, answered from its last successful result until that is `maxAgeMs` old. Concurrent
 * calls share one read; a failed read is not kept.
 */
export function reuseFor<T>(
  maxAgeMs: number,
  read: () => Promise<T>,
  now: () => number = Date.now,
): () => Promise<T> {
  let last: { atMs: number; value: T } | null = null;
  let pending: Promise<T> | null = null;
  return () => {
    if (last && now() - last.atMs < maxAgeMs) return Promise.resolve(last.value);
    pending ??= read()
      .then((value) => {
        last = { atMs: now(), value };
        return value;
      })
      .finally(() => {
        pending = null;
      });
    return pending;
  };
}
