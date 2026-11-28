import type { HostStatsSample } from "@jagentdesk/protocol/host-stats";

// The sidebar's machine stats row (spec 38 §4.2, ADR-0066): what each cell shows, its tone, and
// the numbers its tooltip spells out. Pure, so the thresholds and units are tested without React.

export type HostStatTone = "normal" | "warning" | "danger";
export type HostStatKey = "cpu" | "memory" | "disk" | "network";

/** At or above these percents a number turns `statusWarning` / `statusDanger`. */
export const HOST_STATS_WARNING_PERCENT = 70;
export const HOST_STATS_DANGER_PERCENT = 90;

const KIB = 1024;
const GIB = KIB ** 3;

export interface HostStatCell {
  key: HostStatKey;
  /** What the cell shows, `–` until the host reports it. */
  text: string;
  tone: HostStatTone;
  /** Inputs for the tooltip copy; null until the host reports the part. */
  detail: HostStatDetail | null;
}

export type HostStatDetail =
  | { key: "cpu"; percent: string }
  | { key: "memory"; used: string; total: string }
  | { key: "disk"; used: string; total: string; volume: string }
  | { key: "network"; rx: string; tx: string };

export const HOST_STAT_PLACEHOLDER = "–";

export function hostStatTone(percent: number): HostStatTone {
  if (percent >= HOST_STATS_DANGER_PERCENT) return "danger";
  if (percent >= HOST_STATS_WARNING_PERCENT) return "warning";
  return "normal";
}

/** `2.1%` under 10 %, whole numbers from there: `42%`, `100%`. */
export function formatHostPercent(percent: number): string {
  const clamped = Math.min(100, Math.max(0, percent));
  if (clamped < 10) return `${trimZero(clamped.toFixed(1))}%`;
  return `${Math.round(clamped)}%`;
}

/** Gigabytes (binary) for the tooltips: `13.4`, `32`, `460`. */
export function formatGigabytes(bytes: number): string {
  const value = bytes / GIB;
  if (value >= 100) return String(Math.round(value));
  return trimZero(value.toFixed(1));
}

interface ByteUnit {
  short: string;
  long: string;
  size: number;
}

const BYTE_UNITS: readonly ByteUnit[] = [
  { short: "G", long: "GB", size: GIB },
  { short: "M", long: "MB", size: KIB ** 2 },
  { short: "K", long: "KB", size: KIB },
  { short: "B", long: "B", size: 1 },
];

function scaleBytes(bytes: number): { value: string; unit: ByteUnit } {
  const safe = Math.max(0, bytes);
  const unit = BYTE_UNITS.find((candidate) => safe >= candidate.size) ?? BYTE_UNITS[3];
  const scaled = safe / unit.size;
  const value =
    unit.size === 1 || scaled >= 10 ? String(Math.round(scaled)) : trimZero(scaled.toFixed(1));
  return { value, unit };
}

/** The row's rate: `32K`, `1.5M`, `0B` (per second, B/K/M/G). */
export function formatRateShort(bytesPerSec: number): string {
  const { value, unit } = scaleBytes(bytesPerSec);
  return `${value}${unit.short}`;
}

/** The tooltip's rate: `32 KB`, `1.5 MB` (the copy adds `/s`). */
export function formatRateLong(bytesPerSec: number): string {
  const { value, unit } = scaleBytes(bytesPerSec);
  return `${value} ${unit.long}`;
}

function percentCell(
  key: "cpu" | "memory" | "disk",
  percent: number | null,
  detail: HostStatDetail | null,
): HostStatCell {
  if (percent === null) return { key, text: HOST_STAT_PLACEHOLDER, tone: "normal", detail: null };
  return { key, text: formatHostPercent(percent), tone: hostStatTone(percent), detail };
}

/** The four cells, in row order: CPU, memory, disk, network. */
export function describeHostStats(sample: HostStatsSample | null): HostStatCell[] {
  const cpu = sample?.cpuPercent ?? null;
  const memory = sample?.memory ?? null;
  const disk = sample?.disk ?? null;
  const network = sample?.network ?? null;
  const memoryPercent =
    memory && memory.totalBytes > 0 ? (memory.usedBytes / memory.totalBytes) * 100 : null;
  const diskCapacity = disk ? disk.usedBytes + disk.availableBytes : 0;
  const diskPercent = disk && diskCapacity > 0 ? (disk.usedBytes / diskCapacity) * 100 : null;
  return [
    percentCell("cpu", cpu, cpu === null ? null : { key: "cpu", percent: formatHostPercent(cpu) }),
    percentCell(
      "memory",
      memoryPercent,
      memory
        ? {
            key: "memory",
            used: formatGigabytes(memory.usedBytes),
            total: formatGigabytes(memory.totalBytes),
          }
        : null,
    ),
    percentCell(
      "disk",
      diskPercent,
      disk
        ? {
            key: "disk",
            used: formatGigabytes(disk.usedBytes),
            total: formatGigabytes(disk.totalBytes),
            volume: disk.volume,
          }
        : null,
    ),
    network
      ? {
          key: "network",
          text: `${formatRateShort(network.rxBytesPerSec)} / ${formatRateShort(network.txBytesPerSec)}`,
          tone: "normal",
          detail: {
            key: "network",
            rx: formatRateLong(network.rxBytesPerSec),
            tx: formatRateLong(network.txBytesPerSec),
          },
        }
      : { key: "network", text: HOST_STAT_PLACEHOLDER, tone: "normal", detail: null },
  ];
}

/**
 * A fresh subscription starts with a baseline reading that has no CPU or network rate yet; until
 * the next reading the row keeps the rates it last showed instead of blinking to `–`.
 */
export function mergeHostStatsSample(
  previous: HostStatsSample | null,
  next: HostStatsSample,
): HostStatsSample {
  if (!previous) return next;
  return {
    ...next,
    cpuPercent: next.cpuPercent ?? previous.cpuPercent,
    network: next.network ?? previous.network,
  };
}

function trimZero(value: string): string {
  return value.endsWith(".0") ? value.slice(0, -2) : value;
}
