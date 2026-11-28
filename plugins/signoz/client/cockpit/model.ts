import type {
  SignozLogRow,
  SignozQueryResult,
  SignozSeries,
  SignozSpan,
} from "@jagentdesk/protocol/signoz/rpc-schemas";

// Pure view-model helpers for the SigNoz cockpit (spec 43.3). No React, no daemon client, so the
// unit tests cover them directly.

export const SIGNOZ_SECTIONS = [
  "services",
  "traces",
  "logs",
  "metrics",
  "dashboards",
  "alerts",
  "exceptions",
] as const;
export type SignozSection = (typeof SIGNOZ_SECTIONS)[number];

/** SigNoz's relative time presets (its time picker's list). */
export const RANGE_PRESETS = [
  "5m",
  "15m",
  "30m",
  "1h",
  "3h",
  "6h",
  "12h",
  "24h",
  "2d",
  "7d",
  "30d",
] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number];

const MINUTE = 60_000;
const PRESET_MS: Record<RangePreset, number> = {
  "5m": 5 * MINUTE,
  "15m": 15 * MINUTE,
  "30m": 30 * MINUTE,
  "1h": 60 * MINUTE,
  "3h": 3 * 60 * MINUTE,
  "6h": 6 * 60 * MINUTE,
  "12h": 12 * 60 * MINUTE,
  "24h": 24 * 60 * MINUTE,
  "2d": 2 * 24 * 60 * MINUTE,
  "7d": 7 * 24 * 60 * MINUTE,
  "30d": 30 * 24 * 60 * MINUTE,
};

/** A custom range keeps fixed ends; a preset follows "now". */
export type TimeRange =
  | { kind: "preset"; preset: RangePreset }
  | { kind: "custom"; start_ms: number; end_ms: number };

export interface ResolvedRange {
  start_ms: number;
  end_ms: number;
}

/**
 * Presets resolve to a window that ends at the current minute, like SigNoz's own time picker, so
 * two requests made a few seconds apart ask for the same window and compare equal.
 */
export function resolveRange(range: TimeRange, now: number): ResolvedRange {
  if (range.kind === "custom") return { start_ms: range.start_ms, end_ms: range.end_ms };
  const end = Math.floor(now / 60_000) * 60_000;
  return { start_ms: end - PRESET_MS[range.preset], end_ms: end };
}

/** Chart step: about 60 points per window, on SigNoz's own minimum of 60 s. */
export function stepForRange(range: ResolvedRange): number {
  const seconds = Math.max(60, (range.end_ms - range.start_ms) / 1000);
  return Math.max(60, Math.ceil(seconds / 60 / 60) * 60);
}

// ── number formatting ───────────────────────────────────────────────────

export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "–";
  if (ms === 0) return "0 ms";
  if (ms < 1) return `${(ms * 1000).toFixed(0)} µs`;
  if (ms < 10) return `${ms.toFixed(2)} ms`;
  if (ms < 1000) return `${ms.toFixed(1)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(2)} s`;
  return `${(ms / 60_000).toFixed(1)} min`;
}

export function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "–";
  if (value === 0) return "0 %";
  if (Math.abs(value) < 0.01) return "< 0.01 %";
  return `${value < 10 ? value.toFixed(2) : value.toFixed(1)} %`;
}

export function formatRate(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "–";
  if (value === 0) return "0";
  if (value < 0.01) return value.toExponential(1);
  if (value < 10) return value.toFixed(3);
  return formatCompact(value);
}

export function formatCompact(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "–";
  const abs = Math.abs(value);
  if (abs >= 1e9) return `${(value / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
  if (abs >= 1e4) return `${(value / 1e3).toFixed(1)}K`;
  if (Number.isInteger(value)) return String(value);
  // Trailing zeros dropped: "62.5", not "62.50".
  if (abs >= 100) return String(Number(value.toFixed(1)));
  if (abs >= 1) return String(Number(value.toFixed(2)));
  return String(Number(value.toPrecision(3)));
}

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB"];

const DURATION_UNIT_MS: Record<string, number> = { ns: 1e-6, µs: 1e-3, us: 1e-3, ms: 1, s: 1000 };
// "1" and "{thing}" are OpenTelemetry's dimensionless units.
const PLAIN_UNITS = new Set(["", "none", "short", "1"]);
const RATE_SUFFIX: Record<string, string> = {
  reqps: "req/s",
  rps: "req/s",
  ops: "ops/s",
  opsps: "ops/s",
};

function formatBytes(value: number): string {
  let scaled = value;
  let index = 0;
  while (Math.abs(scaled) >= 1024 && index < BYTE_UNITS.length - 1) {
    scaled /= 1024;
    index += 1;
  }
  return `${index === 0 ? scaled.toFixed(0) : scaled.toFixed(1)} ${BYTE_UNITS[index]}`;
}

/**
 * Formats a panel value in the panel's SigNoz unit. Unknown units fall back to a compact number
 * with the unit name appended, so nothing is silently rescaled.
 */
export function formatUnitValue(value: number | null | undefined, unit: string): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "–";
  if (PLAIN_UNITS.has(unit) || /^\{.*\}$/.test(unit)) return formatCompact(value);
  const durationScale = DURATION_UNIT_MS[unit];
  if (durationScale !== undefined) return formatDuration(value * durationScale);
  if (unit === "percent") return formatPercent(value);
  if (unit === "percentunit") return formatPercent(value * 100);
  if (unit === "bytes" || unit === "decbytes") return formatBytes(value);
  const rate = RATE_SUFFIX[unit];
  if (rate) return `${formatRate(value)} ${rate}`;
  return `${formatCompact(value)} ${unit}`;
}

/** Epoch digits in ns, µs or ms (by length) as milliseconds. */
export function epochDigitsToMs(digits: string): number {
  // Cut the digits instead of dividing: ns values are past 2^53 and divide inexactly.
  if (digits.length >= 18) return Number(digits.slice(0, -6));
  if (digits.length >= 15) return Number(digits.slice(0, -3));
  return Number(digits);
}

/** Y-axis tick: like `formatUnitValue` without the per-second suffix, so it fits the gutter. */
export function formatAxisValue(value: number, unit: string): string {
  if (value === 0) return "0";
  if (RATE_SUFFIX[unit]) return formatCompact(value);
  return formatUnitValue(value, unit);
}

export function formatClock(ms: number | null | undefined, withSeconds = true): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "–";
  const date = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}${withSeconds ? `:${pad(date.getSeconds())}` : ""}`;
  return time;
}

/** `YYYY-MM-DD HH:mm:ss.SSS`, the log explorer's timestamp column. */
export function formatPreciseTime(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "–";
  const date = new Date(ms);
  const pad = (n: number, width = 2) => String(n).padStart(width, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
}

/** The viewer's UTC offset as SigNoz shows it: "UTC + 7:00". */
export function utcOffsetLabel(now: number): string {
  const minutes = -new Date(now).getTimezoneOffset();
  const sign = minutes >= 0 ? "+" : "-";
  const abs = Math.abs(minutes);
  return `UTC ${sign} ${Math.floor(abs / 60)}:${String(abs % 60).padStart(2, "0")}`;
}

/** Fixed two-decimal number, as SigNoz's services and operations tables print. */
export function fixed2(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "–";
  return value.toFixed(2);
}

export function formatDateTime(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "–";
  const date = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${formatClock(ms)}`;
}

/** Axis tick label: clock time for windows up to a day, date + hour beyond. */
export function formatAxisTime(ms: number, spanMs: number): string {
  if (spanMs <= 24 * 60 * 60_000) return formatClock(ms, false);
  const date = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}h`;
}

// ── series statistics (legend values) ───────────────────────────────────

export interface SeriesStats {
  avg: number | null;
  max: number | null;
  last: number | null;
}

export function seriesStats(series: SignozSeries): SeriesStats {
  const values = series.points
    .map((point) => point.v)
    .filter((value): value is number => value !== null && Number.isFinite(value));
  if (values.length === 0) return { avg: null, max: null, last: null };
  const sum = values.reduce((total, value) => total + value, 0);
  return { avg: sum / values.length, max: Math.max(...values), last: values[values.length - 1] };
}

export function seriesBounds(series: readonly SignozSeries[]): {
  minT: number;
  maxT: number;
  maxV: number;
  minV: number;
} | null {
  let minT = Number.POSITIVE_INFINITY;
  let maxT = Number.NEGATIVE_INFINITY;
  let maxV = Number.NEGATIVE_INFINITY;
  let minV = Number.POSITIVE_INFINITY;
  for (const entry of series) {
    for (const point of entry.points) {
      minT = Math.min(minT, point.t_ms);
      maxT = Math.max(maxT, point.t_ms);
      if (point.v !== null && Number.isFinite(point.v)) {
        maxV = Math.max(maxV, point.v);
        minV = Math.min(minV, point.v);
      }
    }
  }
  if (!Number.isFinite(minT) || !Number.isFinite(maxV)) return null;
  return { minT, maxT, maxV, minV };
}

/** "Nice" axis maximum: 1, 2, 2.5 or 5 times a power of ten, at least the data maximum. */
export function niceMax(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 1;
  const exponent = Math.floor(Math.log10(value));
  const base = 10 ** exponent;
  for (const step of [1, 2, 2.5, 5, 10]) {
    if (step * base >= value) return step * base;
  }
  return 10 * base;
}

/** A scalar result as label → value pairs (value, pie, bar and table panels). */
export function scalarEntries(
  result: SignozQueryResult,
): { label: string; value: number | null }[] {
  if (result.kind === "time_series") {
    return result.series.map((entry) => ({ label: entry.label, value: seriesStats(entry).last }));
  }
  if (result.kind !== "scalar" || result.columns.length === 0) return [];
  const valueIndex = lastNumericColumn(result);
  if (valueIndex < 0) return [];
  return result.rows.map((row) => {
    const label = result.columns
      .map((column, index) => (column.kind === "group" ? row[index] : null))
      .filter((cell) => cell !== null && cell !== "")
      .join(" · ");
    return { label, value: cellNumber(row[valueIndex]) };
  });
}

function cellNumber(raw: string | number | null | undefined): number | null {
  if (typeof raw === "number") return raw;
  if (raw === null || raw === undefined || raw === "") return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

function lastNumericColumn(result: SignozQueryResult): number {
  for (let index = result.columns.length - 1; index >= 0; index -= 1) {
    if (result.columns[index].kind === "aggregation") return index;
  }
  for (let index = result.columns.length - 1; index >= 0; index -= 1) {
    if (result.rows.some((row) => typeof row[index] === "number")) return index;
  }
  return -1;
}

/** Histogram buckets over every point value of a series result. */
export function histogramBuckets(
  series: readonly SignozSeries[],
  bucketCount = 20,
): { from: number; to: number; count: number }[] {
  const values = series.flatMap((entry) =>
    entry.points
      .map((point) => point.v)
      .filter((v): v is number => v !== null && Number.isFinite(v)),
  );
  if (values.length === 0) return [];
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (min === max) return [{ from: min, to: max, count: values.length }];
  const width = (max - min) / bucketCount;
  const buckets = Array.from({ length: bucketCount }, (_, index) => ({
    from: min + index * width,
    to: min + (index + 1) * width,
    count: 0,
  }));
  for (const value of values) {
    const index = Math.min(bucketCount - 1, Math.floor((value - min) / width));
    buckets[index].count += 1;
  }
  return buckets;
}

/** React keys for a list whose labels may repeat: "a", "a#2", … in order. */
export function uniqueKeys(labels: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return labels.map((label) => {
    const count = (seen.get(label) ?? 0) + 1;
    seen.set(label, count);
    return count === 1 ? label : `${label}#${count}`;
  });
}

/** Items paired with a unique key and their position, for lists drawn in order. */
export function keyed<T>(
  items: readonly T[],
  labelOf: (item: T) => string,
): { item: T; key: string; index: number }[] {
  const keys = uniqueKeys(items.map(labelOf));
  return items.map((item, index) => ({ item, key: keys[index] ?? String(index), index }));
}

// ── trace waterfall ─────────────────────────────────────────────────────

export interface WaterfallRow {
  span: SignozSpan;
  /** Fraction of the trace width where the bar starts, 0..1. */
  offset: number;
  /** Fraction of the trace width the bar covers; at least a sliver so 0 ms spans show. */
  width: number;
  /** The span's subtree has children (for the expand chevron). */
  hasChildren: boolean;
}

/**
 * Lays out the daemon's depth-first span list as waterfall rows. Spans under a collapsed span are
 * hidden; the daemon already orders children after their parent.
 */
export function layoutWaterfall(
  spans: readonly SignozSpan[],
  trace: { start_ms: number; duration_ms: number },
  collapsed: ReadonlySet<string>,
): WaterfallRow[] {
  const total = Math.max(trace.duration_ms, 0.001);
  const parents = new Set(spans.map((span) => span.parentSpanId).filter(Boolean) as string[]);
  const rows: WaterfallRow[] = [];
  let hideBelowDepth: number | null = null;
  for (const span of spans) {
    if (hideBelowDepth !== null) {
      if (span.depth > hideBelowDepth) continue;
      hideBelowDepth = null;
    }
    const offset = clamp01((span.start_ms - trace.start_ms) / total);
    const width = Math.max(0.002, Math.min(1 - offset, span.duration_ms / total));
    rows.push({ span, offset, width, hasChildren: parents.has(span.spanId) });
    if (collapsed.has(span.spanId)) hideBelowDepth = span.depth;
  }
  return rows;
}

/** Spans in each span's subtree, itself included — the waterfall's count badge. */
export function subtreeSizes(spans: readonly SignozSpan[]): Map<string, number> {
  const parentOf = new Map(spans.map((span) => [span.spanId, span.parentSpanId]));
  const sizes = new Map<string, number>();
  for (const span of spans) {
    let id: string | null | undefined = span.spanId;
    const seen = new Set<string>();
    while (id && !seen.has(id) && parentOf.has(id)) {
      seen.add(id);
      sizes.set(id, (sizes.get(id) ?? 0) + 1);
      id = parentOf.get(id);
    }
  }
  return sizes;
}

export interface FlameBar {
  span: SignozSpan;
  offset: number;
  width: number;
}

/** Flame graph rows: one row per depth, each span placed by its start and duration. */
export function flameRows(
  spans: readonly SignozSpan[],
  trace: { start_ms: number; duration_ms: number },
): FlameBar[][] {
  const total = Math.max(trace.duration_ms, 0.001);
  const rows: FlameBar[][] = [];
  for (const span of spans) {
    const offset = clamp01((span.start_ms - trace.start_ms) / total);
    const width = Math.max(0.004, Math.min(1 - offset, span.duration_ms / total));
    (rows[span.depth] ??= []).push({ span, offset, width });
  }
  return rows.filter(Boolean);
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/** Stable colour slot per service name, so a service keeps its colour across traces. */
export function serviceColorIndex(service: string, slots: number): number {
  let hash = 0;
  for (let index = 0; index < service.length; index += 1) {
    hash = (hash * 31 + service.charCodeAt(index)) >>> 0;
  }
  return hash % slots;
}

// ── logs ────────────────────────────────────────────────────────────────

export type SeverityTone = "danger" | "warning" | "info" | "debug" | "muted";

/** OpenTelemetry severity numbers: 1–4 trace, 5–8 debug, 9–12 info, 13–16 warn, 17+ error/fatal. */
export function severityTone(severity: string, severityNumber: number): SeverityTone {
  if (severityNumber >= 17) return "danger";
  if (severityNumber >= 13) return "warning";
  if (severityNumber >= 9) return "info";
  if (severityNumber >= 1) return "debug";
  const text = severity.toLowerCase();
  if (/(err|fatal|crit|alert|emerg)/.test(text)) return "danger";
  if (text.startsWith("warn")) return "warning";
  if (text.startsWith("info")) return "info";
  if (text.startsWith("debug") || text.startsWith("trace")) return "debug";
  return "muted";
}

/** Merges a live-tail batch into the newest-first list, dropping ids already shown. */
export function mergeTailBatch(
  current: readonly SignozLogRow[],
  batchOldestFirst: readonly SignozLogRow[],
  cap: number,
): SignozLogRow[] {
  const seen = new Set(current.map((row) => row.id));
  const fresh: SignozLogRow[] = [];
  for (let index = batchOldestFirst.length - 1; index >= 0; index -= 1) {
    const row = batchOldestFirst[index];
    if (!seen.has(row.id)) {
      seen.add(row.id);
      fresh.push(row);
    }
  }
  return [...fresh, ...current].slice(0, cap);
}

/** SigNoz filter expression for one trace's logs. */
export function traceLogsFilter(traceId: string): string {
  return `trace_id = '${traceId.replace(/'/g, "")}'`;
}

// ── query filters ───────────────────────────────────────────────────────

/** Facet selection per field: the values left unticked (all ticked = no filter). */
export type FacetExclusions = Readonly<Record<string, readonly string[]>>;

export function quoteValue(value: string): string {
  return `'${value.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
}

/**
 * The query bar's expression AND every facet's exclusions. An exclusion keeps rows without the
 * field (SigNoz's NOT IN also matches missing fields, which is what unticking means here).
 */
export function combineFilter(
  expression: string,
  exclusions: FacetExclusions,
  skipField?: string,
): string {
  const parts: string[] = [];
  const trimmed = expression.trim();
  if (trimmed) parts.push(trimmed.includes(" OR ") ? `(${trimmed})` : trimmed);
  for (const [field, values] of Object.entries(exclusions)) {
    if (field === skipField || values.length === 0) continue;
    parts.push(`${field} NOT IN [${values.map(quoteValue).join(", ")}]`);
  }
  return parts.join(" AND ");
}

/** Appends `field op 'value'` to a query, as the detail drawer's filter in/out buttons do. */
export function appendCondition(
  expression: string,
  field: string,
  op: "=" | "!=",
  value: string,
): string {
  const condition = `${field} ${op} ${quoteValue(value)}`;
  const trimmed = expression.trim();
  return trimmed ? `${trimmed} AND ${condition}` : condition;
}

export type QueryCompletion =
  | { kind: "key"; prefix: string; start: number }
  | { kind: "value"; key: string; prefix: string; start: number }
  | null;

/**
 * What the query bar should suggest at the end of `text`: a field key while the last word is a
 * bare identifier, a value after `key =` / `key !=` / `key IN [`, nothing inside other syntax.
 */
export function completionAt(text: string): QueryCompletion {
  // An unquoted value has no spaces; a quoted one runs to the end of the text.
  const value =
    /([A-Za-z_][\w.]*)\s*(=|!=|IN \[|IN\[|LIKE|CONTAINS)\s*(?:'([^']*)|([^\s'\]]*))$/i.exec(text);
  if (value) {
    const prefix = value[3] ?? value[4] ?? "";
    return { kind: "value", key: value[1], prefix, start: text.length - prefix.length };
  }
  const key = /(^|[\s(])([A-Za-z_][\w.]*)$/.exec(text);
  if (key && !/^(AND|OR|NOT|IN|LIKE|EXISTS|CONTAINS)$/i.test(key[2])) {
    return { kind: "key", prefix: key[2], start: text.length - key[2].length };
  }
  return null;
}

/** Applies a picked suggestion at the completion point. */
export function applyCompletion(
  text: string,
  completion: NonNullable<QueryCompletion>,
  picked: string,
): string {
  const head = text.slice(0, completion.start);
  if (completion.kind === "key") return `${head}${picked} `;
  const quoted = head.endsWith("'") ? head : `${head}'`;
  return `${quoted}${picked.replace(/'/g, "\\'")}' `;
}

// ── "Ask agent about this" drafts ───────────────────────────────────────

export type AskSubject =
  | { kind: "service"; name: string; webUrl: string; summary: string }
  | { kind: "trace"; traceId: string; webUrl: string; summary: string }
  | { kind: "span"; traceId: string; spanId: string; webUrl: string; summary: string }
  | { kind: "log"; id: string; traceId: string; webUrl: string | null; summary: string }
  | { kind: "alert"; name: string; webUrl: string; summary: string }
  | { kind: "exception"; groupId: string; traceId: string; webUrl: string; summary: string }
  | { kind: "dashboard"; id: string; title: string; webUrl: string }
  | { kind: "metric"; name: string; summary: string };

/**
 * The composer draft for "Ask agent about this": the entity, its ids and link, and which SigNoz
 * connection it came from, so the agent's `signoz_*` tools can look it up. The user finishes the
 * question; nothing is sent.
 */
export function buildAskDraft(
  subject: AskSubject,
  connectionName: string,
  rangeLabel: string,
): string {
  const lines: string[] = [];
  switch (subject.kind) {
    case "service":
      lines.push(`SigNoz service "${subject.name}" (${rangeLabel}): ${subject.summary}`);
      break;
    case "trace":
      lines.push(`SigNoz trace ${subject.traceId}: ${subject.summary}`);
      break;
    case "span":
      lines.push(`SigNoz span ${subject.spanId} in trace ${subject.traceId}: ${subject.summary}`);
      break;
    case "log":
      lines.push(`SigNoz log line ${subject.id}: ${subject.summary}`);
      if (subject.traceId) lines.push(`Trace id: ${subject.traceId}`);
      break;
    case "alert":
      lines.push(`SigNoz alert "${subject.name}": ${subject.summary}`);
      break;
    case "exception":
      lines.push(`SigNoz exception group ${subject.groupId}: ${subject.summary}`);
      if (subject.traceId) lines.push(`Trace id: ${subject.traceId}`);
      break;
    case "dashboard":
      lines.push(`SigNoz dashboard "${subject.title}" (${subject.id}, ${rangeLabel})`);
      break;
    case "metric":
      lines.push(`SigNoz metric ${subject.name} (${rangeLabel}): ${subject.summary}`);
      break;
  }
  const webUrl = "webUrl" in subject ? subject.webUrl : null;
  if (webUrl) lines.push(`Link: ${webUrl}`);
  lines.push(`Connection: ${connectionName} (use the signoz_* tools).`);
  lines.push("");
  return `${lines.join("\n")}\n`;
}
