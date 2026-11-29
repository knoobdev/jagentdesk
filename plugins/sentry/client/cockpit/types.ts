// The cockpit's view types (spec 44.3). They follow the shapes of Sentry's Web API (`/api/0/`)
// as the `sentry.*` RPCs return them (docs/sentry.md), trimmed to what the pages draw. `adapt.ts`
// maps RPC payloads onto them so the presentational components stay independent of the wire.

export type SentryLevel = "fatal" | "error" | "warning" | "info" | "debug" | "sample" | "unknown";

export type IssueStatus = "unresolved" | "resolved" | "ignored" | "reprocessing";
export type IssueSubstatus =
  | "ongoing"
  | "new"
  | "regressed"
  | "escalating"
  | "archived_until_escalating"
  | "archived_until_condition_met"
  | "archived_forever"
  | null;

export interface SentryProjectRef {
  id: string;
  slug: string;
  name: string;
  platform: string | null;
}

export interface SentryActor {
  type: "user" | "team";
  id: string;
  name: string;
  email: string | null;
}

/** One bucket of an issue's event histogram: `[t_ms, count]`. */
export type StatBucket = readonly [number, number];

export interface SentryIssue {
  id: string;
  shortId: string;
  title: string;
  /** "where": the transaction or function the error came from. */
  culprit: string | null;
  /** Exception type / value split of the title, when Sentry provides it. */
  metadata: { type?: string | null; value?: string | null; filename?: string | null };
  level: SentryLevel;
  status: IssueStatus;
  substatus: IssueSubstatus;
  priority: "high" | "medium" | "low" | null;
  isUnhandled: boolean;
  project: SentryProjectRef;
  count: number;
  userCount: number;
  firstSeen_ms: number;
  lastSeen_ms: number;
  assignedTo: SentryActor | null;
  numComments: number;
  isBookmarked: boolean;
  hasSeen: boolean;
  /** Histogram for the stream's trend column (24h or 14d buckets). */
  stats: readonly StatBucket[];
  permalink: string | null;
  /** Release the issue was first/last seen in, on the details page. */
  firstRelease: string | null;
  lastRelease: string | null;
}

export interface StackFrame {
  filename: string | null;
  absPath: string | null;
  module: string | null;
  function: string | null;
  lineNo: number | null;
  colNo: number | null;
  inApp: boolean;
  /** `[lineNo, code]` around the frame's line. */
  context: readonly (readonly [number, string])[];
  vars: Record<string, string> | null;
  package: string | null;
  platform: string | null;
}

export interface ExceptionValue {
  type: string | null;
  value: string | null;
  module: string | null;
  mechanism: { type: string | null; handled: boolean | null } | null;
  /** Innermost call last, the way Sentry stores it. */
  frames: readonly StackFrame[];
  framesOmitted: number;
}

export interface Breadcrumb {
  timestamp_ms: number | null;
  type: string;
  category: string | null;
  level: SentryLevel;
  message: string | null;
  data: Record<string, string> | null;
}

export interface EventTag {
  key: string;
  value: string;
}

/** One context block (browser, os, device, runtime, trace, …) as label → value pairs. */
export interface EventContext {
  key: string;
  type: string;
  title: string;
  entries: readonly [string, string][];
}

export interface EventRequest {
  method: string | null;
  url: string | null;
  query: readonly [string, string][];
  headers: readonly [string, string][];
}

export interface SentryEvent {
  id: string;
  groupId: string | null;
  title: string;
  message: string | null;
  platform: string | null;
  dateCreated_ms: number;
  release: string | null;
  environment: string | null;
  exceptions: readonly ExceptionValue[];
  breadcrumbs: readonly Breadcrumb[];
  tags: readonly EventTag[];
  contexts: readonly EventContext[];
  user: {
    id: string | null;
    email: string | null;
    username: string | null;
    ip: string | null;
  } | null;
  request: EventRequest | null;
  traceId: string | null;
  sdk: { name: string; version: string } | null;
  /** Neighbours for the event navigation (older / newer). */
  previousEventId: string | null;
  nextEventId: string | null;
  webUrl: string | null;
}

/** One tag's distribution on an issue: the bars under the event chart. */
export interface TagDistribution {
  key: string;
  name: string;
  totalValues: number;
  topValues: readonly { value: string; count: number }[];
}

export interface IssueActivity {
  id: string;
  type: string;
  user: string | null;
  data: Record<string, string>;
  dateCreated_ms: number;
}

export interface IssueEventRow {
  id: string;
  title: string;
  dateCreated_ms: number;
  release: string | null;
  environment: string | null;
  user: string | null;
  traceId: string | null;
}

// ── traces ──────────────────────────────────────────────────────────────

export interface TraceRow {
  traceId: string;
  rootName: string;
  rootOp: string | null;
  project: string | null;
  start_ms: number;
  duration_ms: number;
  spanCount: number;
  errorCount: number;
  /** Per-project share of the trace's span time: the breakdown bar of Sentry's traces table. */
  breakdown: readonly { project: string; start_ms: number; duration_ms: number }[];
  webUrl: string | null;
}

export interface TraceSpan {
  spanId: string;
  parentSpanId: string | null;
  op: string;
  description: string | null;
  project: string | null;
  transaction: string | null;
  start_ms: number;
  duration_ms: number;
  status: string | null;
  isTransaction: boolean;
  errors: readonly {
    id: string;
    issueId: string;
    title: string;
    level: SentryLevel;
    issueShortId: string | null;
  }[];
  data: readonly [string, string][];
}

export interface SpanSeriesPoint {
  t_ms: number;
  v: number | null;
}

export interface SpanSeries {
  label: string;
  points: readonly SpanSeriesPoint[];
}

// ── releases ────────────────────────────────────────────────────────────

export interface ReleaseRow {
  version: string;
  shortVersion: string;
  projects: readonly SentryProjectRef[];
  dateCreated_ms: number;
  lastEvent_ms: number | null;
  newGroups: number;
  commitCount: number;
  authors: readonly string[];
  /** 0–100, null when the release has no session data. */
  adoption: number | null;
  crashFreeSessions: number | null;
  crashFreeUsers: number | null;
  sessions: number | null;
  /** Session counts per bucket, for the row's sparkline. */
  sessionStats: readonly StatBucket[];
  lastDeploy: { environment: string; finished_ms: number | null } | null;
  /** Release health per project: one table row each in Sentry's release card. */
  projectHealth: readonly {
    id: string;
    slug: string;
    adoption: number | null;
    crashFreeSessions: number | null;
    crashFreeUsers: number | null;
    sessions: number | null;
    newGroups: number;
  }[];
  webUrl: string | null;
}

export interface ReleaseCommit {
  id: string;
  message: string;
  author: string | null;
  dateCreated_ms: number | null;
}

// ── alerts ──────────────────────────────────────────────────────────────

/** Sentry 26 splits these: Monitors (detectors) raise issues, Alerts (workflows) act on them. */
export type AlertState = "triggered" | "ok" | "disabled" | "unknown";

export interface AlertRuleRow {
  id: string;
  /** "monitor" (detector / metric rule) or "alert" (workflow / issue rule). */
  group: "monitor" | "alert";
  /** The wire kind, sent back for history (`workflow`, `detector`, `issue_rule`, `metric_rule`). */
  kind: string;
  /** Detector type (`metric_issue`, `uptime_domain_failure`, `monitor_check_in_failure`, …). */
  type: string | null;
  name: string;
  enabled: boolean;
  state: AlertState;
  projects: readonly string[];
  environment: string | null;
  owner: string | null;
  lastTriggered_ms: number | null;
  dateCreated_ms: number | null;
  summary: string;
  linkedCount: number;
  openIssue: {
    id: string;
    shortId: string;
    title: string;
    status: string;
    lastSeen_ms: number | null;
  } | null;
  webUrl: string | null;
}

export interface AlertHistoryEntry {
  issueId: string;
  shortId: string | null;
  title: string;
  count: number;
  lastTriggered_ms: number | null;
}

export interface AlertIncident {
  id: string;
  title: string;
  status: string;
  start_ms: number | null;
  end_ms: number | null;
  issueId: string | null;
  webUrl: string | null;
}

// ── crons ───────────────────────────────────────────────────────────────

export type CheckInStatus = "ok" | "error" | "missed" | "timeout" | "in_progress" | "unknown";

export interface MonitorEnvironment {
  name: string;
  status: string;
  isMuted: boolean;
  lastCheckIn_ms: number | null;
  nextCheckIn_ms: number | null;
}

export interface MonitorRow {
  id: string;
  slug: string;
  name: string;
  project: SentryProjectRef | null;
  status: "active" | "disabled";
  isMuted: boolean;
  scheduleType: string | null;
  /** "0 * * * *" or "5 minute". */
  schedule: string | null;
  timezone: string | null;
  checkinMargin_min: number | null;
  maxRuntime_min: number | null;
  environments: readonly MonitorEnvironment[];
  webUrl: string | null;
}

export interface CheckIn {
  id: string;
  environment: string;
  status: CheckInStatus;
  dateCreated_ms: number;
  duration_ms: number | null;
}

// ── dashboards ──────────────────────────────────────────────────────────

export type WidgetDisplay = "line" | "area" | "bar" | "big_number" | "table" | "top_n" | "other";

export interface DashboardRow {
  id: string;
  title: string;
  widgetCount: number;
  prebuilt: boolean;
  createdBy: string | null;
  dateCreated_ms: number | null;
  webUrl: string | null;
}

export interface DashboardWidget {
  id: string;
  title: string;
  description: string | null;
  display: WidgetDisplay;
  widgetType: string;
  /** Grid placement on Sentry's 6-column layout. */
  layout: { x: number; y: number; w: number; h: number } | null;
  supported: boolean;
}

export interface DashboardDetail {
  id: string;
  title: string;
  widgets: readonly DashboardWidget[];
  webUrl: string | null;
}

export interface WidgetTable {
  columns: readonly { name: string; type: string; unit: string | null }[];
  rows: readonly Record<string, string | number | null>[];
}

export interface WidgetResult {
  kind: "time_series" | "table" | "big_number" | "unsupported";
  series: readonly SpanSeries[];
  table: WidgetTable | null;
  value: number | null;
  valueType: string | null;
  valueUnit: string | null;
  warnings: readonly string[];
}

// ── replays ─────────────────────────────────────────────────────────────

export interface ReplayRow {
  id: string;
  user: string | null;
  project: string | null;
  startedAt_ms: number | null;
  duration_ms: number | null;
  countErrors: number;
  countDeadClicks: number;
  countRageClicks: number;
  url: string | null;
  urlCount: number;
  browser: string | null;
  os: string | null;
  device: string | null;
  webUrl: string | null;
}
