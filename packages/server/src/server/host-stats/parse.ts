// Pure parsers and rate math for the host stats sampler (ADR-0066). Every input is the text or
// numbers one OS source returns, so the tests can feed captured outputs.

export interface CpuTimes {
  /** Sum of every core's ticks in every state. */
  total: number;
  idle: number;
}

export interface MemoryUsage {
  usedBytes: number;
  totalBytes: number;
}

export interface NetworkTotals {
  rxBytes: number;
  txBytes: number;
}

export interface DiskUsage {
  usedBytes: number;
  availableBytes: number;
  totalBytes: number;
}

interface CpuInfoLike {
  times: { user: number; nice: number; sys: number; idle: number; irq: number };
}

/** Folds `os.cpus()` into one counter pair for the whole machine. */
export function sumCpuTimes(cpus: readonly CpuInfoLike[]): CpuTimes {
  let total = 0;
  let idle = 0;
  for (const { times } of cpus) {
    total += times.user + times.nice + times.sys + times.idle + times.irq;
    idle += times.idle;
  }
  return { total, idle };
}

/** Busy share of all cores between two readings, 0–100; null when no time passed. */
export function cpuPercentBetween(previous: CpuTimes, next: CpuTimes): number | null {
  const total = next.total - previous.total;
  const idle = next.idle - previous.idle;
  if (total <= 0 || idle < 0) return null;
  return clampPercent(((total - idle) / total) * 100);
}

/**
 * Bytes per second between two counter readings. A counter that went backwards (an interface
 * went away, a counter reset) reads as 0 for that interval rather than a negative rate.
 */
export function networkRateBetween(
  previous: NetworkTotals,
  next: NetworkTotals,
  elapsedMs: number,
): { rxBytesPerSec: number; txBytesPerSec: number } | null {
  if (elapsedMs <= 0) return null;
  const seconds = elapsedMs / 1000;
  return {
    rxBytesPerSec: Math.max(0, next.rxBytes - previous.rxBytes) / seconds,
    txBytesPerSec: Math.max(0, next.txBytes - previous.txBytes) / seconds,
  };
}

/**
 * macOS `vm_stat`: used = active + wired + compressed (pages occupied by the compressor), times
 * the page size from the header. Inactive, speculative and purgeable pages are cache the kernel
 * frees under pressure, so they do not count.
 */
export function parseVmStat(output: string, totalBytes: number): MemoryUsage | null {
  const pageSize = /page size of (\d+) bytes/.exec(output)?.[1];
  if (!pageSize) return null;
  const pages = (label: string): number | null => {
    const match = new RegExp(`^${label}:\\s+(\\d+)\\.?\\s*$`, "m").exec(output);
    return match ? Number(match[1]) : null;
  };
  const active = pages("Pages active");
  const wired = pages("Pages wired down");
  const compressed = pages("Pages occupied by compressor");
  if (active === null || wired === null || compressed === null || totalBytes <= 0) return null;
  const usedBytes = (active + wired + compressed) * Number(pageSize);
  return { usedBytes: Math.min(usedBytes, totalBytes), totalBytes };
}

/** Linux `/proc/meminfo`: used = MemTotal − MemAvailable (values are in kB). */
export function parseProcMeminfo(text: string): MemoryUsage | null {
  const kb = (label: string): number | null => {
    const match = new RegExp(`^${label}:\\s+(\\d+)\\s*kB`, "m").exec(text);
    return match ? Number(match[1]) * 1024 : null;
  };
  const total = kb("MemTotal");
  const available = kb("MemAvailable");
  if (total === null || available === null || total <= 0) return null;
  return { usedBytes: Math.max(0, total - available), totalBytes: total };
}

/**
 * Windows: Node's `os.freemem()` is `GlobalMemoryStatusEx().ullAvailPhys` there, which already
 * leaves standby cache out of "used".
 */
export function memoryFromTotals(totalBytes: number, freeBytes: number): MemoryUsage | null {
  if (totalBytes <= 0) return null;
  return { usedBytes: Math.max(0, totalBytes - freeBytes), totalBytes };
}

/** Linux `/proc/net/dev`: receive bytes is the first counter, transmit bytes the ninth. */
export function parseProcNetDev(text: string): NetworkTotals | null {
  let rxBytes = 0;
  let txBytes = 0;
  let found = false;
  for (const line of text.split("\n")) {
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const name = line.slice(0, colon).trim();
    const fields = line
      .slice(colon + 1)
      .trim()
      .split(/\s+/)
      .map(Number);
    if (fields.length < 9 || fields.some(Number.isNaN)) continue;
    found = true;
    if (name === "lo") continue;
    rxBytes += fields[0];
    txBytes += fields[8];
  }
  return found ? { rxBytes, txBytes } : null;
}

/**
 * macOS `netstat -ibn`: one `<Link#N>` row per interface carries its totals (the address rows
 * repeat them). The MAC address column is empty for some interfaces, so the byte columns are read
 * from the end: … Ibytes Opkts Oerrs Obytes Coll.
 */
export function parseNetstatIb(output: string): NetworkTotals | null {
  let rxBytes = 0;
  let txBytes = 0;
  let found = false;
  const seen = new Set<string>();
  for (const line of output.split("\n")) {
    const tokens = line.trim().split(/\s+/);
    if (tokens.length < 9 || !tokens[2]?.startsWith("<Link#")) continue;
    const name = tokens[0].replace(/\*$/, "");
    if (seen.has(name)) continue;
    const ibytes = Number(tokens[tokens.length - 5]);
    const obytes = Number(tokens[tokens.length - 2]);
    if (Number.isNaN(ibytes) || Number.isNaN(obytes)) continue;
    seen.add(name);
    found = true;
    if (name.startsWith("lo")) continue;
    rxBytes += ibytes;
    txBytes += obytes;
  }
  return found ? { rxBytes, txBytes } : null;
}

/**
 * Windows `netstat -e`: the first row that ends in two counters is "Bytes  <received>  <sent>".
 * Matched by shape, not by label, because Windows translates the labels.
 */
export function parseNetstatE(output: string): NetworkTotals | null {
  for (const line of output.split("\n")) {
    const match = /\s(\d+)\s+(\d+)\s*$/.exec(line);
    if (match) return { rxBytes: Number(match[1]), txBytes: Number(match[2]) };
  }
  return null;
}

/** `df -P <path>`: the last column of the data row is the mount point (it may contain spaces). */
export function parseDfMountPoint(output: string): string | null {
  const row = output.split("\n").find((line, index) => index > 0 && line.trim().length > 0);
  if (!row) return null;
  const match = /\s\d+%\s+(.+)$/.exec(row.trim());
  return match ? match[1] : null;
}

interface StatFsLike {
  bsize: number;
  blocks: number;
  bfree: number;
  bavail: number;
}

/** `fs.statfs`: used = blocks − free; available is what a non-root user can still write. */
export function diskFromStatfs(stats: StatFsLike): DiskUsage | null {
  if (stats.blocks <= 0 || stats.bsize <= 0) return null;
  return {
    usedBytes: (stats.blocks - stats.bfree) * stats.bsize,
    availableBytes: stats.bavail * stats.bsize,
    totalBytes: stats.blocks * stats.bsize,
  };
}

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, value));
}
