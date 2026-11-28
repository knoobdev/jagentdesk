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

const execFileAsync = promisify(execFile);
const COMMAND_TIMEOUT_MS = 1500;

export interface VolumeUsage extends DiskUsage {
  volume: string;
}

/** Where one reading of each part comes from. Each read returns null when the host can't say. */
export interface HostStatsSource {
  cpuTimes(): CpuTimes;
  memory(): Promise<MemoryUsage | null>;
  network(): Promise<NetworkTotals | null>;
  disk(): Promise<VolumeUsage | null>;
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
 * The OS sources per ADR-0066. Linux reads `/proc` only. macOS has no `/proc`, so it runs
 * `vm_stat` and `netstat -ibn` once per reading; Windows runs `netstat -e`. The disk is the volume
 * holding `diskPath` (the daemon's home); its mount point is looked up once.
 */
export function createPlatformHostStatsSource(input: {
  diskPath: string;
  platform?: NodeJS.Platform;
}): HostStatsSource {
  const platform = input.platform ?? process.platform;
  let volume: Promise<string> | null = null;
  const resolveVolume = (): Promise<string> => {
    volume ??= findVolume(input.diskPath, platform);
    return volume;
  };
  return {
    cpuTimes: () => sumCpuTimes(os.cpus()),
    memory: () => readMemory(platform),
    network: () => readNetwork(platform),
    disk: async () => {
      const usage = diskFromStatfs(await statfs(input.diskPath));
      return usage ? { ...usage, volume: await resolveVolume() } : null;
    },
  };
}

async function readMemory(platform: NodeJS.Platform): Promise<MemoryUsage | null> {
  if (platform === "darwin") return parseVmStat(await run("vm_stat", []), os.totalmem());
  if (platform === "linux") return parseProcMeminfo(await readFile("/proc/meminfo", "utf8"));
  return memoryFromTotals(os.totalmem(), os.freemem());
}

async function readNetwork(platform: NodeJS.Platform): Promise<NetworkTotals | null> {
  if (platform === "darwin") return parseNetstatIb(await run("netstat", ["-ibn"]));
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
