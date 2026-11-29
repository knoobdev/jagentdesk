import type {
  SentryActivity,
  SentryAlertRule,
  SentryCheckIn,
  SentryConnection,
  SentryCronMonitor,
  SentryDashboard,
  SentryDashboardRow,
  SentryEventDetail,
  SentryEventRow,
  SentryIncident,
  SentryIssue as WireIssue,
  SentryIssueDetail,
  SentryIssueTag,
  SentryPoint,
  SentryRelease,
  SentryReplay,
  SentrySeries,
  SentryTraceDetail,
  SentryTraceRow,
  SentryWidget,
  SentryWidgetResult,
} from "@jagentdesk/protocol/sentry/rpc-schemas";
import type { CockpitConnection } from "./context";
import { normalizeLevel } from "./model";
import type {
  AlertHistoryEntry,
  AlertIncident,
  AlertRuleRow,
  AlertState,
  CheckIn,
  CheckInStatus,
  DashboardDetail,
  DashboardRow,
  DashboardWidget,
  EventContext,
  IssueActivity,
  IssueEventRow,
  IssueStatus,
  IssueSubstatus,
  MonitorRow,
  ReleaseRow,
  ReplayRow,
  SentryEvent,
  SentryIssue,
  SpanSeries,
  StatBucket,
  TagDistribution,
  TraceRow,
  TraceSpan,
  WidgetDisplay,
  WidgetResult,
} from "./types";

// Wire payloads (`@jagentdesk/protocol/sentry/rpc-schemas`, docs/sentry.md) → the cockpit's view
// types. Pure, so `adapt.test.ts` covers the mapping.

export function connection(wire: SentryConnection): CockpitConnection {
  return {
    id: wire.id,
    name: wire.name,
    url: wire.url,
    organization: wire.organization?.slug ?? "",
    organizationName: wire.organization?.name ?? wire.organization?.slug ?? "",
    canTriage: wire.canTriage,
    status: wire.status,
    lastError: wire.lastError,
  };
}

export function buckets(points: readonly SentryPoint[]): StatBucket[] {
  return points.map((point) => [point.t_ms, point.v ?? 0] as const);
}

const ISSUE_STATUSES = new Set(["unresolved", "resolved", "ignored", "reprocessing"]);
const SUBSTATUSES = new Set([
  "ongoing",
  "new",
  "regressed",
  "escalating",
  "archived_until_escalating",
  "archived_until_condition_met",
  "archived_forever",
]);

export function issue(wire: WireIssue | SentryIssueDetail): SentryIssue {
  const detail = "firstRelease" in wire ? wire : null;
  return {
    id: wire.id,
    shortId: wire.shortId,
    title: wire.title,
    culprit: wire.culprit || null,
    metadata: { type: wire.metadataType, value: wire.metadataValue, filename: wire.filename },
    level: normalizeLevel(wire.level),
    status: (ISSUE_STATUSES.has(wire.status) ? wire.status : "unresolved") as IssueStatus,
    substatus: (wire.substatus && SUBSTATUSES.has(wire.substatus)
      ? wire.substatus
      : null) as IssueSubstatus,
    priority:
      wire.priority === "high" || wire.priority === "medium" || wire.priority === "low"
        ? wire.priority
        : null,
    isUnhandled: wire.isUnhandled,
    project: wire.project,
    count: wire.count,
    userCount: wire.userCount,
    firstSeen_ms: wire.firstSeen_ms ?? 0,
    lastSeen_ms: wire.lastSeen_ms ?? 0,
    assignedTo: wire.assignedTo
      ? {
          type: wire.assignedTo.type === "team" ? "team" : "user",
          id: wire.assignedTo.id,
          name: wire.assignedTo.name,
          email: wire.assignedTo.email,
        }
      : null,
    numComments: wire.numComments,
    isBookmarked: wire.isBookmarked,
    hasSeen: wire.hasSeen,
    stats: buckets(wire.stats),
    permalink: wire.webUrl,
    firstRelease: detail?.firstRelease ?? null,
    lastRelease: detail?.lastRelease ?? null,
  };
}

export interface IssueDetailView {
  issue: SentryIssue;
  stats24h: StatBucket[];
  stats30d: StatBucket[];
  activity: IssueActivity[];
  participants: string[];
}

export function issueDetail(wire: SentryIssueDetail): IssueDetailView {
  return {
    issue: issue(wire),
    stats24h: buckets(wire.stats24h),
    stats30d: buckets(wire.stats30d),
    activity: wire.activity.map(activity),
    participants: wire.participants,
  };
}

export function activity(wire: SentryActivity): IssueActivity {
  return {
    id: wire.id,
    type: wire.type,
    user: wire.user,
    data: { text: wire.text },
    dateCreated_ms: wire.date_ms,
  };
}

export function event(wire: SentryEventDetail): SentryEvent {
  const contexts: EventContext[] = Object.entries(wire.contexts)
    .filter(([, map]) => Object.keys(map).some((name) => name !== "type"))
    .map(([key, map]) => ({
      key,
      type: map.type ?? key,
      title: key,
      entries: Object.entries(map).filter(([name]) => name !== "type"),
    }));
  const user = wire.user
    ? {
        id: wire.user.id ?? null,
        email: wire.user.email ?? null,
        username: wire.user.username ?? null,
        ip: wire.user.ip_address ?? wire.user.ip ?? null,
      }
    : null;
  return {
    id: wire.eventId,
    groupId: wire.issueId,
    title: wire.title,
    message: wire.logentry ?? (wire.message || null),
    platform: wire.platform,
    dateCreated_ms: wire.dateCreated_ms ?? 0,
    release: wire.release,
    environment: wire.environment,
    exceptions: wire.exceptions.map((exception) => ({
      type: exception.type,
      value: exception.value,
      module: exception.module,
      mechanism: exception.mechanism
        ? { type: exception.mechanism, handled: exception.handled }
        : null,
      frames: exception.frames.map((frame) => ({
        filename: frame.filename,
        absPath: frame.absPath,
        module: frame.module,
        function: frame.function,
        lineNo: frame.lineNo,
        colNo: frame.colNo,
        inApp: frame.inApp,
        context: frame.context,
        vars: Object.keys(frame.vars).length > 0 ? frame.vars : null,
        package: frame.package,
        platform: frame.platform,
      })),
      framesOmitted: exception.framesOmitted,
    })),
    breadcrumbs: wire.breadcrumbs.map((crumb) => ({
      timestamp_ms: crumb.timestamp_ms,
      type: crumb.type,
      category: crumb.category,
      level: normalizeLevel(crumb.level),
      message: crumb.message,
      data: Object.keys(crumb.data).length > 0 ? crumb.data : null,
    })),
    tags: wire.tags,
    contexts,
    user,
    request: wire.request
      ? {
          method: wire.request.method,
          url: wire.request.url,
          query: wire.request.query
            ? wire.request.query
                .split("&")
                .filter(Boolean)
                .map((pair) => {
                  const [key, ...rest] = pair.split("=");
                  return [decodeSafe(key), decodeSafe(rest.join("="))] as [string, string];
                })
            : [],
          headers: Object.entries(wire.request.headers),
        }
      : null,
    traceId: wire.traceId,
    sdk: wire.sdk?.name ? { name: wire.sdk.name, version: wire.sdk.version ?? "" } : null,
    previousEventId: wire.previousEventId,
    nextEventId: wire.nextEventId,
    webUrl: wire.webUrl,
  };
}

function decodeSafe(text: string): string {
  try {
    return decodeURIComponent(text.replace(/\+/g, " "));
  } catch {
    return text;
  }
}

export function tag(wire: SentryIssueTag): TagDistribution {
  return {
    key: wire.key,
    name: wire.name,
    totalValues: wire.totalValues,
    topValues: wire.topValues.map((value) => ({
      value: value.name || value.value,
      count: value.count,
    })),
  };
}

export function eventRow(wire: SentryEventRow): IssueEventRow {
  return {
    id: wire.eventId,
    title: wire.title,
    dateCreated_ms: wire.dateCreated_ms ?? 0,
    release: wire.release,
    environment: wire.environment,
    user: wire.user,
    traceId: wire.tags.trace ?? null,
  };
}

export function series(wire: readonly SentrySeries[]): SpanSeries[] {
  return wire.map((entry) => ({ label: entry.label, points: entry.points }));
}

export function traceRow(wire: SentryTraceRow): TraceRow {
  const start = wire.start_ms ?? 0;
  return {
    traceId: wire.traceId,
    rootName: wire.name ?? wire.traceId,
    rootOp: null,
    project: wire.project,
    start_ms: start,
    duration_ms: wire.duration_ms ?? Math.max(0, (wire.end_ms ?? start) - start),
    spanCount: wire.numSpans,
    errorCount: wire.numErrors,
    breakdown: wire.breakdowns.map((slice) => ({
      project: slice.project ?? "",
      start_ms: slice.start_ms,
      duration_ms: Math.max(0, slice.end_ms - slice.start_ms),
    })),
    webUrl: wire.webUrl,
  };
}

export interface TraceDetailView {
  traceId: string;
  start_ms: number;
  end_ms: number;
  spans: TraceSpan[];
  projects: string[];
  errorCount: number;
  truncated: boolean;
  webUrl: string;
}

export function traceDetail(wire: SentryTraceDetail): TraceDetailView {
  return {
    traceId: wire.traceId,
    start_ms: wire.start_ms,
    end_ms: wire.end_ms,
    projects: wire.projects,
    errorCount: wire.errorCount,
    truncated: wire.truncated,
    webUrl: wire.webUrl,
    spans: wire.spans.map((span) => ({
      spanId: span.spanId,
      parentSpanId: span.parentSpanId,
      op: span.op,
      description: span.description || span.name,
      project: span.projectSlug || null,
      transaction: span.transaction,
      start_ms: span.start_ms,
      duration_ms: span.duration_ms,
      status: null,
      isTransaction: span.isTransaction,
      errors: [...span.errors, ...span.occurrences].map((error) => ({
        id: error.eventId,
        issueId: error.issueId,
        title: error.title,
        level: normalizeLevel(error.level),
        issueShortId: error.shortId,
      })),
      data: Object.entries(span.measurements).map(
        ([key, value]) => [key, String(value)] as [string, string],
      ),
    })),
  };
}

/** Release health is per project; the row shows the first project's numbers (one in most orgs). */
export function release(wire: SentryRelease): ReleaseRow {
  const health =
    wire.projects.find((project) => project.crashFreeSessions !== null) ?? wire.projects[0] ?? null;
  return {
    version: wire.version,
    shortVersion: wire.shortVersion,
    projects: wire.projects.map((project) => ({
      id: project.id,
      slug: project.slug,
      name: project.name,
      platform: project.platform,
    })),
    dateCreated_ms: wire.dateCreated_ms ?? 0,
    lastEvent_ms: wire.lastEvent_ms,
    newGroups: wire.newGroups,
    commitCount: wire.commitCount,
    authors: wire.authors,
    adoption: health?.sessionsAdoption ?? health?.adoption ?? null,
    crashFreeSessions: health?.crashFreeSessions ?? null,
    crashFreeUsers: health?.crashFreeUsers ?? null,
    sessions: health?.sessions ?? null,
    sessionStats: [],
    projectHealth: wire.projects.map((project) => ({
      id: project.id,
      slug: project.slug,
      adoption: project.sessionsAdoption ?? project.adoption,
      crashFreeSessions: project.crashFreeSessions,
      crashFreeUsers: project.crashFreeUsers,
      sessions: project.sessions,
      newGroups: project.newGroups,
    })),
    lastDeploy: wire.lastDeploy
      ? { environment: wire.lastDeploy.environment, finished_ms: wire.lastDeploy.dateFinished_ms }
      : null,
    webUrl: wire.webUrl,
  };
}

function alertState(state: string): AlertState {
  return state === "triggered" || state === "ok" || state === "disabled" ? state : "unknown";
}

export function alertRule(wire: SentryAlertRule, group: "monitor" | "alert"): AlertRuleRow {
  return {
    id: wire.id,
    group,
    kind: wire.kind,
    type: wire.type,
    name: wire.name,
    enabled: wire.enabled,
    state: alertState(wire.state),
    projects: wire.projects,
    environment: wire.environment,
    owner: wire.owner,
    lastTriggered_ms: wire.lastTriggered_ms,
    dateCreated_ms: wire.dateCreated_ms,
    summary: wire.summary,
    linkedCount: wire.linkedIds.length,
    openIssue: wire.openIssue,
    webUrl: wire.webUrl,
  };
}

export function historyEntry(wire: {
  issueId: string;
  shortId: string | null;
  title: string;
  count: number;
  lastTriggered_ms: number | null;
}): AlertHistoryEntry {
  return {
    issueId: wire.issueId,
    shortId: wire.shortId,
    title: wire.title,
    count: wire.count,
    lastTriggered_ms: wire.lastTriggered_ms,
  };
}

export function incident(wire: SentryIncident): AlertIncident {
  return {
    id: wire.id,
    title: wire.title,
    status: wire.status,
    start_ms: wire.start_ms,
    end_ms: wire.end_ms,
    issueId: wire.issueId,
    webUrl: wire.webUrl,
  };
}

export function monitor(wire: SentryCronMonitor): MonitorRow {
  return {
    id: wire.id,
    slug: wire.slug,
    name: wire.name,
    project: wire.project,
    status: wire.status === "disabled" ? "disabled" : "active",
    isMuted: wire.isMuted,
    scheduleType: wire.scheduleType,
    schedule: wire.schedule,
    timezone: wire.timezone,
    checkinMargin_min: wire.checkinMargin_min,
    maxRuntime_min: wire.maxRuntime_min,
    environments: wire.environments,
    webUrl: wire.webUrl,
  };
}

const CHECK_IN_STATUSES = new Set(["ok", "error", "missed", "timeout", "in_progress"]);

export function checkIn(wire: SentryCheckIn): CheckIn {
  return {
    id: wire.id,
    environment: wire.environment ?? "",
    status: (CHECK_IN_STATUSES.has(wire.status) ? wire.status : "unknown") as CheckInStatus,
    dateCreated_ms: wire.dateCreated_ms ?? wire.expectedTime_ms ?? 0,
    duration_ms: wire.duration_ms,
  };
}

export function dashboardRow(wire: SentryDashboardRow): DashboardRow {
  return {
    id: wire.id,
    title: wire.title,
    widgetCount: wire.widgetCount,
    prebuilt: wire.prebuilt,
    createdBy: wire.createdBy,
    dateCreated_ms: wire.dateCreated_ms,
    webUrl: wire.webUrl,
  };
}

const DISPLAYS = new Set(["line", "area", "bar", "big_number", "table", "top_n"]);

export function widget(wire: SentryWidget): DashboardWidget {
  return {
    id: wire.id,
    title: wire.title,
    description: wire.description,
    display: (DISPLAYS.has(wire.displayType) ? wire.displayType : "other") as WidgetDisplay,
    widgetType: wire.widgetType,
    layout: wire.layout,
    supported: wire.supported,
  };
}

export function dashboard(wire: SentryDashboard): DashboardDetail {
  return { id: wire.id, title: wire.title, widgets: wire.widgets.map(widget), webUrl: wire.webUrl };
}

const RESULT_KINDS = new Set(["time_series", "table", "big_number"]);

export function widgetResult(wire: SentryWidgetResult): WidgetResult {
  return {
    kind: (RESULT_KINDS.has(wire.kind) ? wire.kind : "unsupported") as WidgetResult["kind"],
    series: series(wire.series),
    table: wire.table,
    value: wire.value,
    valueType: wire.valueType,
    valueUnit: wire.valueUnit,
    warnings: wire.warnings,
  };
}

export function replay(wire: SentryReplay): ReplayRow {
  return { ...wire };
}
