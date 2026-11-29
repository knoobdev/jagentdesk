import type {
  CheckIn,
  CheckInStatus,
  ExceptionValue,
  SentryLevel,
  StackFrame,
  StatBucket,
  TraceSpan,
} from "./types";

// Pure view-model helpers for the Sentry cockpit (spec 44.3). No React, no daemon client, so the
// unit tests cover them directly.

export const SENTRY_SECTIONS = [
  "issues",
  "traces",
  "releases",
  "alerts",
  "crons",
  "dashboards",
  "replays",
] as const;
export type SentrySection = (typeof SENTRY_SECTIONS)[number];

// ── time range ──────────────────────────────────────────────────────────

/** Sentry's page-filter presets ("Last 24 hours" is its default). */
export const RANGE_PRESETS = ["1h", "24h", "7d", "14d", "30d", "90d"] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number];

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const PRESET_MS: Record<RangePreset, number> = {
  "1h": HOUR,
  "24h": DAY,
  "7d": 7 * DAY,
  "14d": 14 * DAY,
  "30d": 30 * DAY,
  "90d": 90 * DAY,
};

export type TimeRange =
  | { kind: "preset"; preset: RangePreset }
  | { kind: "custom"; start_ms: number; end_ms: number };

export interface ResolvedRange {
  start_ms: number;
  end_ms: number;
}

/** Presets end at the current minute, so requests made seconds apart compare equal. */
export function resolveRange(range: TimeRange, now: number): ResolvedRange {
  if (range.kind === "custom") return { start_ms: range.start_ms, end_ms: range.end_ms };
  const end = Math.floor(now / MINUTE) * MINUTE;
  return { start_ms: end - PRESET_MS[range.preset], end_ms: end };
}

/** Sentry's `statsPeriod` for a preset ("24h", "14d"); custom ranges send start/end instead. */
export function statsPeriodOf(range: TimeRange): string | null {
  return range.kind === "preset" ? range.preset : null;
}

/** The chart interval Sentry picks for a window (its `getInterval` medium fidelity). */
export function intervalForRange(range: ResolvedRange): string {
  const span = range.end_ms - range.start_ms;
  if (span <= HOUR) return "1m";
  if (span <= DAY) return "15m";
  if (span <= 7 * DAY) return "1h";
  if (span <= 30 * DAY) return "4h";
  return "1d";
}

// ── formatting ──────────────────────────────────────────────────────────

/** Sentry's `<Count>`: 999, 1k, 1.2k, 12k, 1.2m. */
export function formatCount(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  const units: [number, string][] = [
    [1e9, "b"],
    [1e6, "m"],
    [1e3, "k"],
  ];
  for (const [size, suffix] of units) {
    if (abs >= size) {
      const scaled = value / size;
      const text = Math.abs(scaled) >= 10 ? Math.round(scaled).toString() : scaled.toFixed(1);
      return `${text.replace(/\.0$/, "")}${suffix}`;
    }
  }
  return Math.round(value).toString();
}

/** Durations the way Sentry's tables print them: 450ms, 1.25s, 2.5min, 3.1hr. */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "—";
  if (ms < 1) return `${(ms * 1000).toFixed(0)}μs`;
  if (ms < 1000) return `${ms < 10 ? ms.toFixed(2) : ms.toFixed(0)}ms`;
  if (ms < MINUTE) return `${(ms / 1000).toFixed(2)}s`;
  if (ms < HOUR) return `${(ms / MINUTE).toFixed(2)}min`;
  if (ms < DAY) return `${(ms / HOUR).toFixed(2)}hr`;
  return `${(ms / DAY).toFixed(2)}d`;
}

/** Replay length as Sentry prints it: 00:42, 12:05, 1:02:11. */
export function formatClockDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => n.toString().padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/**
 * Elapsed time in Sentry's compact units ("5min", "3hr", "2d", "4mo"); null under a minute.
 * Components wrap it: `sentryCockpit.time.ago` → "5min ago", or "just now" for null.
 */
export function formatAge(ms: number | null | undefined, now: number): string | null {
  if (ms === null || ms === undefined) return null;
  const delta = Math.max(0, now - ms);
  if (delta < MINUTE) return null;
  if (delta < HOUR) return `${Math.floor(delta / MINUTE)}min`;
  if (delta < DAY) return `${Math.floor(delta / HOUR)}hr`;
  if (delta < 30 * DAY) return `${Math.floor(delta / DAY)}d`;
  if (delta < 365 * DAY) return `${Math.floor(delta / (30 * DAY))}mo`;
  return `${Math.floor(delta / (365 * DAY))}yr`;
}

/** Percent with Sentry's crash-free precision: 99.123% → "99.123%", 100 → "100%". */
export function formatPercent(value: number | null | undefined, digits = 3): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const rounded = Number(value.toFixed(digits));
  return `${rounded}%`;
}

function pad2(n: number): string {
  return n.toString().padStart(2, "0");
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Nov 29, 2026 6:41:07 AM" — Sentry's DateTime with seconds. */
export function formatDateTime(ms: number | null | undefined, withSeconds = true): string {
  if (ms === null || ms === undefined) return "—";
  const d = new Date(ms);
  const h = d.getHours() % 12 || 12;
  const ampm = d.getHours() < 12 ? "AM" : "PM";
  const time = withSeconds
    ? `${h}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())} ${ampm}`
    : `${h}:${pad2(d.getMinutes())} ${ampm}`;
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()} ${time}`;
}

/** "2026-11-29 06:41" for inputs. */
export function formatInputDateTime(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** Breadcrumb clock: "06:41:07.123". */
export function formatClockMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "—";
  const d = new Date(ms);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}.${d.getMilliseconds().toString().padStart(3, "0")}`;
}

/** Axis label: clock for short windows, "Nov 29" for long ones. */
export function formatAxisTime(ms: number, spanMs: number): string {
  const d = new Date(ms);
  if (spanMs <= 2 * DAY) return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  return `${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

export function utcOffsetLabel(now: number): string {
  const offset = -new Date(now).getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  const abs = Math.abs(offset);
  const minutes = abs % 60;
  return `UTC${sign}${Math.floor(abs / 60)}${minutes ? `:${pad2(minutes)}` : ""}`;
}

/** The top of a y axis: 1, 2 or 5 × 10ⁿ above the peak. */
export function niceMax(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 1;
  const exponent = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 2, 2.5, 5, 10]) if (value <= step * exponent) return step * exponent;
  return 10 * exponent;
}

// ── levels and status ───────────────────────────────────────────────────

export function normalizeLevel(level: string | null | undefined): SentryLevel {
  switch (level) {
    case "fatal":
    case "error":
    case "warning":
    case "info":
    case "debug":
    case "sample":
      return level;
    default:
      return "unknown";
  }
}

/** Issue-stream tabs, as Sentry's default saved searches. */
export const ISSUE_TABS = [
  "unresolved",
  "forReview",
  "regressed",
  "escalating",
  "archived",
] as const;
export type IssueTab = (typeof ISSUE_TABS)[number];

/** The query Sentry runs for each tab. */
export const ISSUE_TAB_QUERY: Record<IssueTab, string> = {
  unresolved: "is:unresolved",
  forReview: "is:unresolved is:for_review assigned_or_suggested:[me, my_teams, none]",
  regressed: "is:regressed",
  escalating: "is:escalating",
  archived: "is:archived",
};

/** Sentry 26's sort menu, "Recommended" first (the Feed's default). */
export const ISSUE_SORTS = ["recommended", "date", "new", "trends", "freq", "user"] as const;
export type IssueSort = (typeof ISSUE_SORTS)[number];

// ── search syntax suggestions ───────────────────────────────────────────

/** Sentry's issue search keys the suggestion list offers first, with example values. */
export const ISSUE_SEARCH_KEYS: readonly { key: string; values: readonly string[] }[] = [
  {
    key: "is",
    values: [
      "unresolved",
      "resolved",
      "archived",
      "assigned",
      "unassigned",
      "for_review",
      "regressed",
      "escalating",
      "new",
    ],
  },
  { key: "level", values: ["fatal", "error", "warning", "info", "debug"] },
  { key: "assigned", values: ["me", "my_teams", "none"] },
  { key: "release", values: ["latest"] },
  { key: "environment", values: [] },
  { key: "error.type", values: [] },
  { key: "error.handled", values: ["true", "false"] },
  { key: "error.unhandled", values: ["true", "false"] },
  { key: "transaction", values: [] },
  { key: "url", values: [] },
  { key: "user.email", values: [] },
  { key: "browser.name", values: [] },
  { key: "os.name", values: [] },
  { key: "firstSeen", values: ["-24h", "-7d", "-14d"] },
  { key: "lastSeen", values: ["-1h", "-24h", "-7d"] },
  { key: "times_seen", values: [">10", ">100"] },
  { key: "issue.priority", values: ["high", "medium", "low"] },
  { key: "issue.category", values: ["error", "outage", "performance"] },
];

export type SearchCompletion =
  | { kind: "key"; prefix: string; start: number }
  | { kind: "value"; key: string; prefix: string; start: number }
  | null;

/** What the token under the caret (the end of the text) is: a key being typed or a value. */
export function completionAt(text: string): SearchCompletion {
  const start = text.lastIndexOf(" ") + 1;
  const token = text.slice(start);
  const negated = token.startsWith("!");
  const body = negated ? token.slice(1) : token;
  const offset = start + (negated ? 1 : 0);
  const colon = body.indexOf(":");
  if (colon === -1) return { kind: "key", prefix: body, start: offset };
  return {
    kind: "value",
    key: body.slice(0, colon),
    prefix: body.slice(colon + 1),
    start: offset + colon + 1,
  };
}

export function applyCompletion(
  text: string,
  completion: NonNullable<SearchCompletion>,
  choice: string,
): string {
  const head = text.slice(0, completion.start);
  return completion.kind === "key" ? `${head}${choice}:` : `${head}${choice} `;
}

export function suggestionsFor(
  completion: SearchCompletion,
  extraKeys: readonly string[] = [],
): string[] {
  if (!completion) return [];
  if (completion.kind === "key") {
    const prefix = completion.prefix.toLowerCase();
    const keys = [...ISSUE_SEARCH_KEYS.map((entry) => entry.key), ...extraKeys];
    return [...new Set(keys)].filter((key) => key.toLowerCase().startsWith(prefix)).slice(0, 12);
  }
  const entry = ISSUE_SEARCH_KEYS.find((candidate) => candidate.key === completion.key);
  const prefix = completion.prefix.toLowerCase();
  return (entry?.values ?? []).filter((value) => value.toLowerCase().startsWith(prefix));
}

// ── histograms ──────────────────────────────────────────────────────────

export function statsMax(stats: readonly StatBucket[]): number {
  let max = 0;
  for (const [, count] of stats) max = Math.max(max, count);
  return max;
}

export function statsTotal(stats: readonly StatBucket[]): number {
  let total = 0;
  for (const [, count] of stats) total += count;
  return total;
}

// ── tags ────────────────────────────────────────────────────────────────

/** The tags Sentry's issue preview shows first (`issueTagsPreview`), then the rest by name. */
const TAG_PRIORITY = [
  "user",
  "release",
  "environment",
  "browser",
  "os",
  "os.name",
  "device",
  "runtime",
  "url",
  "transaction",
  "mechanism",
];

export function rankTags<T extends { key: string }>(tags: readonly T[]): T[] {
  const rank = (key: string) => {
    const index = TAG_PRIORITY.indexOf(key);
    return index === -1 ? TAG_PRIORITY.length : index;
  };
  return [...tags].sort((a, b) => rank(a.key) - rank(b.key) || a.key.localeCompare(b.key));
}

// ── stack traces ────────────────────────────────────────────────────────

/** A frame row of the stack trace: frames in display order plus runs of collapsed system frames. */
export type FrameRow =
  | { kind: "frame"; frame: StackFrame; index: number; isTop: boolean }
  | { kind: "collapsed"; count: number; firstIndex: number };

/**
 * Sentry's default stack trace view: newest frame first, app frames shown, consecutive
 * non-app frames folded into "N more frames" unless `fullStack`. With no app frames at all every
 * frame shows.
 */
export function frameRows(
  exception: ExceptionValue,
  fullStack: boolean,
  newestFirst = true,
): FrameRow[] {
  const frames = exception.frames.map((frame, index) => ({ frame, index }));
  const ordered = newestFirst ? frames.toReversed() : frames;
  const topIndex = exception.frames.length - 1;
  const hasApp = exception.frames.some((frame) => frame.inApp);
  const rows: FrameRow[] = [];
  let pending: { index: number }[] = [];
  const flush = () => {
    if (pending.length === 0) return;
    rows.push({ kind: "collapsed", count: pending.length, firstIndex: pending[0].index });
    pending = [];
  };
  for (const { frame, index } of ordered) {
    const show = fullStack || !hasApp || frame.inApp || index === topIndex;
    if (show) {
      flush();
      rows.push({ kind: "frame", frame, index, isTop: index === topIndex });
    } else pending.push({ index });
  }
  flush();
  return rows;
}

/** The frame Sentry opens by default: the newest in-app frame, else the newest frame. */
export function defaultExpandedFrame(exception: ExceptionValue): number | null {
  for (let index = exception.frames.length - 1; index >= 0; index -= 1)
    if (exception.frames[index].inApp) return index;
  return exception.frames.length > 0 ? exception.frames.length - 1 : null;
}

export function frameLocation(frame: StackFrame): string {
  return frame.filename ?? frame.module ?? frame.absPath ?? "<unknown>";
}

// ── traces ──────────────────────────────────────────────────────────────

export interface WaterfallRow {
  span: TraceSpan;
  depth: number;
  childCount: number;
  /** Ancestors that have further siblings below: the tree's vertical connector lines. */
  connectors: readonly number[];
  isLastChild: boolean;
}

/**
 * The trace view's rows: the span tree depth first, children by start time, with collapsed
 * subtrees left out. Spans whose parent is missing become roots.
 */
export function layoutWaterfall(
  spans: readonly TraceSpan[],
  collapsed: ReadonlySet<string>,
): WaterfallRow[] {
  const ids = new Set(spans.map((span) => span.spanId));
  const children = new Map<string | null, TraceSpan[]>();
  for (const span of spans) {
    const parent = span.parentSpanId && ids.has(span.parentSpanId) ? span.parentSpanId : null;
    const list = children.get(parent) ?? [];
    list.push(span);
    children.set(parent, list);
  }
  for (const list of children.values()) list.sort((a, b) => a.start_ms - b.start_ms);
  const rows: WaterfallRow[] = [];
  const walk = (parent: string | null, depth: number, connectors: number[]) => {
    const list = children.get(parent) ?? [];
    list.forEach((span, position) => {
      const isLast = position === list.length - 1;
      const kids = children.get(span.spanId) ?? [];
      rows.push({ span, depth, childCount: kids.length, connectors, isLastChild: isLast });
      if (kids.length > 0 && !collapsed.has(span.spanId))
        walk(span.spanId, depth + 1, isLast ? connectors : [...connectors, depth]);
    });
  };
  walk(null, 0, []);
  return rows;
}

export function traceBounds(
  spans: readonly TraceSpan[],
): { start_ms: number; end_ms: number } | null {
  if (spans.length === 0) return null;
  let start = Number.POSITIVE_INFINITY;
  let end = Number.NEGATIVE_INFINITY;
  for (const span of spans) {
    start = Math.min(start, span.start_ms);
    end = Math.max(end, span.start_ms + span.duration_ms);
  }
  return { start_ms: start, end_ms: end === start ? start + 1 : end };
}

/** A stable categorical slot for a span op or project, so one op keeps its colour. */
export function colorSlot(name: string, slots: number): number {
  let hash = 0;
  for (let index = 0; index < name.length; index += 1)
    hash = (hash * 31 + name.charCodeAt(index)) | 0;
  return Math.abs(hash) % slots;
}

/** Op group Sentry colours by: "http.client" → "http", "db.sql.query" → "db". */
export function opFamily(op: string): string {
  const dot = op.indexOf(".");
  return dot === -1 ? op : op.slice(0, dot);
}

// ── crons ───

/** Common crontab shapes in words, like Sentry's `scheduleAsText`; null → show the expression. */
export function crontabWords(
  expression: string,
): { key: string; count?: number; at?: string } | null {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const [minute, hour, day, month, weekday] = parts;
  const rest = day === "*" && month === "*" && weekday === "*";
  if (minute === "*" && hour === "*" && rest) return { key: "everyMinute" };
  const stepMinute = /^\*\/(\d+)$/.exec(minute);
  if (stepMinute && hour === "*" && rest)
    return { key: "everyNMinutes", count: Number(stepMinute[1]) };
  if (/^\d+$/.test(minute) && hour === "*" && rest) return { key: "everyHour" };
  if (/^\d+$/.test(minute) && /^\d+$/.test(hour) && rest)
    return { key: "everyDayAt", at: `${hour.padStart(2, "0")}:${minute.padStart(2, "0")}` };
  return null;
}

// ── crons (timeline) ───────────────────────────────────────────────────────────────

export interface CheckInTick {
  start_ms: number;
  end_ms: number;
  /** The worst status in the bucket, and how many of each. */
  status: CheckInStatus;
  counts: Partial<Record<CheckInStatus, number>>;
}

const STATUS_RANK: Record<CheckInStatus, number> = {
  error: 5,
  timeout: 4,
  missed: 3,
  in_progress: 2,
  ok: 1,
  unknown: 0,
};

/**
 * The crons timeline strip: the window split into `buckets` slots, consecutive slots with the
 * same status merged into one tick, like Sentry's `CheckInTimeline`.
 */
export function checkInTicks(
  checkIns: readonly CheckIn[],
  range: ResolvedRange,
  buckets: number,
): CheckInTick[] {
  if (buckets <= 0) return [];
  const width = (range.end_ms - range.start_ms) / buckets;
  const slots: (CheckInTick | null)[] = Array.from({ length: buckets }, () => null);
  for (const checkIn of checkIns) {
    if (checkIn.dateCreated_ms < range.start_ms || checkIn.dateCreated_ms > range.end_ms) continue;
    const slot = Math.min(
      buckets - 1,
      Math.floor((checkIn.dateCreated_ms - range.start_ms) / width),
    );
    const current = slots[slot] ?? {
      start_ms: range.start_ms + slot * width,
      end_ms: range.start_ms + (slot + 1) * width,
      status: checkIn.status,
      counts: {},
    };
    current.counts[checkIn.status] = (current.counts[checkIn.status] ?? 0) + 1;
    if (STATUS_RANK[checkIn.status] > STATUS_RANK[current.status]) current.status = checkIn.status;
    slots[slot] = current;
  }
  const ticks: CheckInTick[] = [];
  for (const slot of slots) {
    if (!slot) continue;
    const last = ticks[ticks.length - 1];
    if (last && last.status === slot.status && Math.abs(last.end_ms - slot.start_ms) < 1) {
      last.end_ms = slot.end_ms;
      for (const [status, count] of Object.entries(slot.counts) as [CheckInStatus, number][])
        last.counts[status] = (last.counts[status] ?? 0) + count;
    } else ticks.push({ ...slot, counts: { ...slot.counts } });
  }
  return ticks;
}

// ── ask agent ───────────────────────────────────────────────────────────

export type AskSubject =
  | {
      kind: "issue";
      shortId: string;
      title: string;
      culprit: string | null;
      project: string;
      url: string | null;
    }
  | {
      kind: "event";
      eventId: string;
      issueShortId: string | null;
      title: string;
      url: string | null;
    }
  | { kind: "trace"; traceId: string; rootName: string; url: string | null }
  | { kind: "release"; version: string; projects: string; url: string | null }
  | { kind: "alert"; name: string; status: string; url: string | null }
  | { kind: "monitor"; slug: string; name: string; url: string | null }
  | { kind: "replay"; replayId: string; user: string | null; url: string | null };

/** The draft "Ask agent about this" puts in a composer: what it is, where, and the link. */
export function buildAskDraft(
  subject: AskSubject,
  connection: string,
  organization: string,
): string {
  const where = `Sentry connection "${connection}", organization "${organization}"`;
  const link = subject.url ? `\nLink: ${subject.url}` : "";
  switch (subject.kind) {
    case "issue":
      return `Look into Sentry issue ${subject.shortId} (${subject.project}): ${subject.title}${subject.culprit ? ` — in ${subject.culprit}` : ""}.\n${where}.${link}\nUse the sentry_* tools to read the latest event and stack trace, then tell me the likely cause.`;
    case "event":
      return `Look into Sentry event ${subject.eventId}${subject.issueShortId ? ` of issue ${subject.issueShortId}` : ""}: ${subject.title}.\n${where}.${link}\nUse sentry_get_event to read the exception, frames and breadcrumbs.`;
    case "trace":
      return `Look into Sentry trace ${subject.traceId} (${subject.rootName}).\n${where}.${link}\nUse sentry_get_trace to find the slow or failing spans.`;
    case "release":
      return `Look into Sentry release ${subject.version} (${subject.projects}).\n${where}.${link}\nUse sentry_get_release for its commits, new issues and crash-free rate.`;
    case "alert":
      return `Look into Sentry alert "${subject.name}" (${subject.status}).\n${where}.${link}\nUse sentry_list_alerts and the related issues to explain why it fired.`;
    case "monitor":
      return `Look into Sentry cron monitor "${subject.name}" (${subject.slug}).\n${where}.${link}\nUse sentry_list_crons to read its recent check-ins.`;
    case "replay":
      return `Look into Sentry replay ${subject.replayId}${subject.user ? ` of ${subject.user}` : ""}.\n${where}.${link}`;
  }
}

/** Stable React keys for rows that may repeat a label. */
export function keyed<T>(
  items: readonly T[],
  label: (item: T) => string,
): { item: T; key: string; index: number }[] {
  const seen = new Map<string, number>();
  return items.map((item, index) => {
    const base = label(item);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return { item, key: count === 0 ? base : `${base}#${count}`, index };
  });
}
