import type {
  SentryActivity,
  SentryActor,
  SentryAlertRule,
  SentryCheckIn,
  SentryColumn,
  SentryCronMonitor,
  SentryDashboard,
  SentryDashboardRow,
  SentryEventDetail,
  SentryEventRow,
  SentryIncident,
  SentryIssue,
  SentryIssueDetail,
  SentryIssueTag,
  SentryProject,
  SentryRelease,
  SentryReplay,
  SentrySeries,
  SentryTable,
  SentryTraceDetail,
  SentryTraceRow,
  SentryTraceSpan,
  SentryWidget,
  SentryWidgetResult,
} from "@jagentdesk/protocol/sentry/rpc-schemas";
import type { SentryApi } from "./api.js";
import { SentryError } from "./errors.js";
import type { QueryValue } from "./http.js";
import {
  actor,
  arr,
  display,
  mapActivity,
  mapEventDetail,
  mapEventRow,
  mapIssue,
  mapIssueDetail,
  mapIssueTag,
  mapTagValue,
  ms,
  num,
  obj,
  projectRef,
  str,
  text,
} from "./map.js";

// Sentry operations shared by the cockpit RPCs and the agent tools. Every function returns wire
// DTOs; routes are the ones registered in Sentry 26.11.0 `src/sentry/api/urls.py` and
// `workflow_engine/endpoints/urls.py` (docs/sentry.md "Sentry API used").

export interface PageFilter {
  projects?: number[];
  environments?: string[];
  statsPeriod?: string;
  start_ms?: number;
  end_ms?: number;
}

export interface Paging {
  cursor?: string;
  limit?: number;
}

const MAX_PAGE = 100;

function org(api: SentryApi): string {
  return api.organization ?? "";
}

/** Sentry's page-filter query parameters. */
export function filterQuery(filter: PageFilter, defaultPeriod = "24h"): Record<string, QueryValue> {
  const query: Record<string, QueryValue> = {};
  if (filter.projects && filter.projects.length > 0) query.project = filter.projects;
  if (filter.environments && filter.environments.length > 0)
    query.environment = filter.environments;
  if (filter.start_ms !== undefined && filter.end_ms !== undefined) {
    query.start = new Date(filter.start_ms).toISOString();
    query.end = new Date(filter.end_ms).toISOString();
  } else {
    query.statsPeriod = filter.statsPeriod || defaultPeriod;
  }
  return query;
}

function pagingQuery(paging: Paging, fallback: number, max = MAX_PAGE) {
  return {
    cursor: paging.cursor,
    per_page: Math.max(1, Math.min(paging.limit ?? fallback, max)),
  };
}

export function webBase(api: SentryApi): string {
  return `${api.baseUrl}/organizations/${encodeURIComponent(org(api))}`;
}

// ── projects / environments / people ──────────────────────────────────

export async function listProjects(api: SentryApi): Promise<SentryProject[]> {
  const out: SentryProject[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 10; page += 1) {
    const result = await api.page<unknown[]>(
      { method: "GET", path: api.org("/projects/"), query: { per_page: 100, cursor } },
      "Listing Sentry projects",
    );
    for (const raw of arr(result.body)) {
      const project = obj(raw);
      out.push({
        ...projectRef(project),
        isMember: project.isMember === true,
        hasAccess: project.hasAccess !== false,
        teams: arr(project.teams)
          .map((team) => str(obj(team).slug))
          .filter((slug): slug is string => Boolean(slug)),
        environments: arr(project.environments)
          .map((env) => str(env))
          .filter((env): env is string => Boolean(env)),
        firstEvent_ms: ms(project.firstEvent),
        webUrl: `${webBase(api)}/projects/${encodeURIComponent(text(project.slug))}/`,
      });
    }
    if (!result.nextCursor) break;
    cursor = result.nextCursor;
  }
  return out;
}

export async function listEnvironments(api: SentryApi, projects?: number[]): Promise<string[]> {
  const body = await api.call(
    {
      method: "GET",
      path: api.org("/environments/"),
      query: { project: projects && projects.length ? projects : undefined, visibility: "visible" },
    },
    "Listing Sentry environments",
  );
  return arr(body)
    .map((env) => str(obj(env).name))
    .filter((name): name is string => Boolean(name));
}

export async function listAssignees(
  api: SentryApi,
): Promise<{ users: SentryActor[]; teams: SentryActor[] }> {
  const [members, teams] = await Promise.all([
    api.call(
      { method: "GET", path: api.org("/members/"), query: { per_page: 100 } },
      "Listing Sentry members",
    ),
    api.call(
      { method: "GET", path: api.org("/teams/"), query: { per_page: 100 } },
      "Listing Sentry teams",
    ),
  ]);
  const users = arr(members)
    .map(obj)
    .filter((member) => member.user && typeof member.user === "object")
    .map((member) => {
      const user = obj(member.user);
      return {
        type: "user",
        id: text(user.id),
        name: text(user.name, text(user.email)),
        actor: `user:${text(user.id)}`,
        email: str(user.email),
        avatarUrl: str(obj(user.avatar).avatarUrl),
      };
    });
  return {
    users,
    teams: arr(teams)
      .map(obj)
      .map((team) => ({
        type: "team",
        id: text(team.id),
        name: `#${text(team.slug)}`,
        actor: `team:${text(team.id)}`,
        email: null,
        avatarUrl: null,
      })),
  };
}

// ── issues ─────────────────────────────────────────────────────────────

export interface IssueSearch extends PageFilter, Paging {
  query?: string;
  sort?: string;
  groupStatsPeriod?: string;
}

export async function searchIssues(
  api: SentryApi,
  input: IssueSearch,
): Promise<{ issues: SentryIssue[]; nextCursor: string | null; total: number | null }> {
  const result = await api.page<unknown[]>(
    {
      method: "GET",
      path: api.org("/issues/"),
      query: {
        ...filterQuery(input, "14d"),
        ...pagingQuery(input, 25),
        query: input.query ?? "is:unresolved",
        sort: input.sort || "date",
        groupStatsPeriod: input.groupStatsPeriod ?? "24h",
        shortIdLookup: 1,
      },
    },
    "Searching Sentry issues",
  );
  return {
    issues: arr(result.body).map((issue) => mapIssue(issue, api.baseUrl, org(api))),
    nextCursor: result.nextCursor,
    total: result.total,
  };
}

export async function countIssues(
  api: SentryApi,
  input: PageFilter & { queries: string[] },
): Promise<Record<string, number>> {
  if (input.queries.length === 0) return {};
  const body = obj(
    await api.call(
      {
        method: "GET",
        path: api.org("/issues-count/"),
        query: { ...filterQuery(input, "14d"), query: input.queries },
      },
      "Counting Sentry issues",
    ),
  );
  const counts: Record<string, number> = {};
  for (const query of input.queries) counts[query] = num(body[query]) ?? 0;
  return counts;
}

/** Resolves a short id (`PROJ-1A`) to the numeric issue id; numeric ids pass through. */
export async function resolveIssueId(api: SentryApi, issueId: string): Promise<string> {
  const trimmed = issueId.trim();
  if (/^\d+$/u.test(trimmed)) return trimmed;
  const body = obj(
    await api.call(
      { method: "GET", path: api.org(`/shortids/${encodeURIComponent(trimmed)}/`) },
      `Looking up Sentry issue ${trimmed}`,
    ),
  );
  const id = str(body.groupId) ?? str(obj(body.group).id);
  if (!id) throw new SentryError("not_found", `No Sentry issue ${trimmed}`);
  return id;
}

export async function getIssue(api: SentryApi, issueId: string): Promise<SentryIssueDetail> {
  const id = await resolveIssueId(api, issueId);
  const body = await api.call(
    { method: "GET", path: api.org(`/issues/${id}/`) },
    `Reading Sentry issue ${issueId}`,
  );
  return mapIssueDetail(body, api.baseUrl, org(api));
}

export async function issueEvents(
  api: SentryApi,
  input: Paging &
    Omit<PageFilter, "projects"> & { issueId: string; query?: string; full?: boolean },
): Promise<{ events: SentryEventRow[]; nextCursor: string | null; raw: unknown[] }> {
  const id = await resolveIssueId(api, input.issueId);
  const query: Record<string, QueryValue> = {
    ...pagingQuery(input, 50),
    query: input.query,
    full: input.full ? 1 : undefined,
    environment: input.environments?.length ? input.environments : undefined,
  };
  if (input.start_ms !== undefined && input.end_ms !== undefined) {
    query.start = new Date(input.start_ms).toISOString();
    query.end = new Date(input.end_ms).toISOString();
  } else if (input.statsPeriod) {
    query.statsPeriod = input.statsPeriod;
  }
  const result = await api.page<unknown[]>(
    { method: "GET", path: api.org(`/issues/${id}/events/`), query },
    "Listing issue events",
  );
  const raw = arr(result.body);
  return { events: raw.map(mapEventRow), nextCursor: result.nextCursor, raw };
}

export async function issueTags(
  api: SentryApi,
  input: { issueId: string; environments?: string[]; limit?: number },
): Promise<SentryIssueTag[]> {
  const id = await resolveIssueId(api, input.issueId);
  const body = await api.call(
    {
      method: "GET",
      path: api.org(`/issues/${id}/tags/`),
      query: {
        environment: input.environments?.length ? input.environments : undefined,
        limit: input.limit ?? 9,
      },
    },
    "Reading issue tags",
  );
  return arr(body).map(mapIssueTag);
}

export async function issueTagValues(
  api: SentryApi,
  input: Paging & { issueId: string; key: string; environments?: string[]; sort?: string },
) {
  const id = await resolveIssueId(api, input.issueId);
  const result = await api.page<unknown[]>(
    {
      method: "GET",
      path: api.org(`/issues/${id}/tags/${encodeURIComponent(input.key)}/values/`),
      query: {
        ...pagingQuery(input, 50),
        environment: input.environments?.length ? input.environments : undefined,
        sort: input.sort || "-count",
      },
    },
    `Reading values of tag ${input.key}`,
  );
  return { values: arr(result.body).map(mapTagValue), nextCursor: result.nextCursor };
}

export async function getEvent(
  api: SentryApi,
  input: { issueId?: string; projectSlug?: string; eventId?: string; environments?: string[] },
): Promise<SentryEventDetail> {
  const eventId = input.eventId?.trim() || "latest";
  if (input.issueId) {
    const id = await resolveIssueId(api, input.issueId);
    // The issue event carries `projectID` only; the slug comes from the issue.
    const [body, issue] = await Promise.all([
      api.call(
        {
          method: "GET",
          path: api.org(`/issues/${id}/events/${encodeURIComponent(eventId)}/`),
          query: { environment: input.environments?.length ? input.environments : undefined },
        },
        `Reading event ${eventId} of issue ${input.issueId}`,
      ),
      input.projectSlug
        ? Promise.resolve(null)
        : api.call({ method: "GET", path: api.org(`/issues/${id}/`) }, "Reading the issue"),
    ]);
    const slug = input.projectSlug ?? str(obj(obj(issue).project).slug);
    return mapEventDetail(body, api.baseUrl, org(api), slug);
  }
  if (!input.projectSlug || !/^[0-9a-f-]{32,36}$/iu.test(eventId)) {
    throw new SentryError(
      "invalid_input",
      "Pass issueId, or projectSlug with a 32-character eventId",
    );
  }
  const body = await api.call(
    {
      method: "GET",
      path: api.project(input.projectSlug, `/events/${encodeURIComponent(eventId)}/`),
    },
    `Reading event ${eventId}`,
  );
  return mapEventDetail(body, api.baseUrl, org(api), input.projectSlug);
}

// ── explore / discover ─────────────────────────────────────────────────

export interface ExploreQuery extends PageFilter, Paging {
  dataset?: string;
  fields: string[];
  query?: string;
  sort?: string;
}

function tableFrom(body: unknown, fields: string[]): SentryTable {
  const record = obj(body);
  const meta = obj(record.meta);
  const types = obj(meta.fields);
  const units = obj(meta.units);
  const columns: SentryColumn[] = fields.map((name) => ({
    name,
    type: text(types[name], "string"),
    unit: str(units[name]),
  }));
  const rows = arr(record.data).map((raw) => {
    const row = obj(raw);
    const out: Record<string, string | number | null> = {};
    for (const [key, value] of Object.entries(row)) {
      out[key] =
        typeof value === "number" || typeof value === "string" || value === null
          ? value
          : display(value, 500);
    }
    return out;
  });
  return { columns, rows };
}

export async function exploreQuery(
  api: SentryApi,
  input: ExploreQuery,
): Promise<{ table: SentryTable; nextCursor: string | null }> {
  const result = await api.page(
    {
      method: "GET",
      path: api.org("/events/"),
      query: {
        ...filterQuery(input),
        ...pagingQuery(input, 50),
        dataset: input.dataset || "spans",
        field: input.fields,
        query: input.query,
        sort: input.sort,
        referrer: "api.jagentdesk.explore",
      },
    },
    "Querying Sentry events",
  );
  return { table: tableFrom(result.body, input.fields), nextCursor: result.nextCursor };
}

export interface StatsQuery extends PageFilter {
  dataset?: string;
  yAxis: string[];
  query?: string;
  interval?: string;
  groupBy?: string[];
  topEvents?: number;
  sort?: string;
}

function seriesFrom(data: unknown, label: string, yAxis: string): SentrySeries {
  return {
    label,
    yAxis,
    points: arr(data)
      .filter((bucket): bucket is unknown[] => Array.isArray(bucket) && bucket.length >= 2)
      .map((bucket) => {
        const values = arr(bucket[1]);
        const value = values.length > 0 ? num(obj(values[0]).count) : num(bucket[1]);
        return { t_ms: ms(bucket[0]) ?? 0, v: value };
      }),
  };
}

/** Reads every `events-stats` shape: one series, `{yAxis: series}`, or `{group: {yAxis: series}}`. */
export function parseEventsStats(body: unknown, yAxis: string[], grouped: boolean): SentrySeries[] {
  const record = obj(body);
  if (Array.isArray(record.data)) return [seriesFrom(record.data, yAxis[0], yAxis[0])];
  const out: SentrySeries[] = [];
  const entries = Object.entries(record).filter(([key]) => key !== "meta");
  entries.sort((a, b) => (num(obj(a[1]).order) ?? 0) - (num(obj(b[1]).order) ?? 0));
  for (const [key, value] of entries) {
    const series = obj(value);
    if (Array.isArray(series.data)) {
      out.push(
        seriesFrom(
          series.data,
          grouped || yAxis.length === 1 ? key : key,
          grouped ? yAxis[0] : key,
        ),
      );
      continue;
    }
    // top-N with several yAxis: `{group: {yAxis: {data}}}`
    for (const [axis, nested] of Object.entries(series)) {
      if (Array.isArray(obj(nested).data))
        out.push(seriesFrom(obj(nested).data, `${key} · ${axis}`, axis));
    }
  }
  return out;
}

export function intervalFor(filter: PageFilter): string {
  const span =
    filter.start_ms !== undefined && filter.end_ms !== undefined
      ? filter.end_ms - filter.start_ms
      : periodMs(filter.statsPeriod || "24h");
  if (span <= 2 * 3_600_000) return "1m";
  if (span <= 6 * 3_600_000) return "5m";
  if (span <= 48 * 3_600_000) return "30m";
  if (span <= 14 * 86_400_000) return "3h";
  return "1d";
}

/** Rows Sentry accepts from one events-stats query (buckets × series); more answers 400. */
const MAX_STATS_ROWS = 5_000;

/**
 * The requested interval, or the window's default when it would make too many buckets — a
 * dashboard widget saved with `5m` viewed over 14 days, for example (Sentry's UI widens it too).
 */
export function usableInterval(filter: PageFilter & { interval?: string }, series: number): string {
  const fallback = intervalFor(filter);
  if (!filter.interval) return fallback;
  const span =
    filter.start_ms !== undefined && filter.end_ms !== undefined
      ? filter.end_ms - filter.start_ms
      : periodMs(filter.statsPeriod || "24h");
  const buckets = span / periodMs(filter.interval);
  return buckets * series > MAX_STATS_ROWS ? fallback : filter.interval;
}

export function periodMs(period: string): number {
  const match = /^(\d+)([smhdw])$/u.exec(period.trim());
  if (!match) return 86_400_000;
  const unit = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 }[
    match[2] as "s"
  ];
  return Number(match[1]) * unit;
}

export async function exploreStats(
  api: SentryApi,
  input: StatsQuery,
): Promise<{ series: SentrySeries[]; interval_ms: number }> {
  const grouped = Boolean(input.groupBy?.length && input.topEvents);
  const interval = usableInterval(input, grouped ? (input.topEvents ?? 5) + 1 : 1);
  const body = await api.call(
    {
      method: "GET",
      path: api.org("/events-stats/"),
      query: {
        ...filterQuery(input),
        dataset: input.dataset || "spans",
        yAxis: input.yAxis,
        query: input.query,
        interval,
        field: grouped ? [...(input.groupBy ?? []), ...input.yAxis] : undefined,
        topEvents: grouped ? input.topEvents : undefined,
        orderby: grouped ? (input.sort ?? `-${input.yAxis[0]}`) : undefined,
        excludeOther: grouped ? 0 : undefined,
        // Without `partial`, Sentry rounds the window end down to the interval and drops the
        // newest bucket (the Sentry UI sends it too).
        partial: 1,
        referrer: "api.jagentdesk.explore-stats",
      },
    },
    "Reading Sentry event counts over time",
  );
  return { series: parseEventsStats(body, input.yAxis, grouped), interval_ms: periodMs(interval) };
}

// ── traces ─────────────────────────────────────────────────────────────

export function traceWebUrl(api: SentryApi, traceId: string): string {
  return `${webBase(api)}/explore/traces/trace/${encodeURIComponent(traceId)}/`;
}

export async function listTraces(
  api: SentryApi,
  input: PageFilter & Paging & { query?: string; sort?: string },
): Promise<{ traces: SentryTraceRow[]; nextCursor: string | null }> {
  const result = await api.page(
    {
      method: "GET",
      path: api.org("/traces/"),
      query: {
        ...filterQuery(input),
        ...pagingQuery(input, 25),
        query: input.query,
        sort: input.sort || "-timestamp",
        dataset: "spans",
      },
    },
    "Listing Sentry traces",
  );
  const traces = arr(obj(result.body).data).map((raw) => {
    const trace = obj(raw);
    const traceId = text(trace.trace);
    const start = ms(trace.start);
    const end = ms(trace.end);
    return {
      traceId,
      name: str(trace.name),
      project: str(trace.project),
      start_ms: start,
      end_ms: end,
      duration_ms: num(trace.duration) ?? (start !== null && end !== null ? end - start : null),
      numSpans: num(trace.numSpans) ?? 0,
      numErrors: num(trace.numErrors) ?? 0,
      numOccurrences: num(trace.numOccurrences) ?? 0,
      breakdowns: arr(trace.breakdowns).map((slice) => {
        const part = obj(slice);
        return {
          project: str(part.project),
          sdkName: str(part.sdkName),
          start_ms: ms(part.start) ?? 0,
          end_ms: ms(part.end) ?? 0,
        };
      }),
      webUrl: traceWebUrl(api, traceId),
    };
  });
  return { traces, nextCursor: result.nextCursor };
}

function traceIssue(raw: unknown, kind: string) {
  const issue = obj(raw);
  return {
    issueId: text(issue.issue_id),
    shortId: str(issue.short_id),
    eventId: text(issue.event_id),
    title: text(issue.description, text(issue.title)),
    level: text(issue.level, kind === "error" ? "error" : "info"),
    projectSlug: text(issue.project_slug),
    t_ms: ms(issue.start_timestamp ?? issue.timestamp),
    kind,
  };
}

/** Flattens `/trace/{id}/` (a forest of spans with `children`) depth-first, children by start. */
export function flattenTrace(roots: unknown[], maxSpans: number) {
  const spans: SentryTraceSpan[] = [];
  const orphanErrors: ReturnType<typeof traceIssue>[] = [];
  let total = 0;
  const visit = (raw: unknown, depth: number, parent: string | null) => {
    const item = obj(raw);
    const type = text(item.event_type, "span");
    if (type === "error" || type === "occurrence") {
      total += 0;
      orphanErrors.push(traceIssue(item, type));
      return;
    }
    total += 1;
    const spanId = text(item.event_id);
    const start = ms(item.start_timestamp) ?? 0;
    const end = ms(item.end_timestamp);
    if (spans.length < maxSpans) {
      spans.push({
        spanId,
        parentSpanId: str(item.parent_span_id) ?? parent,
        depth,
        op: text(item.op, "default"),
        description: text(item.description),
        name: str(item.name),
        projectSlug: text(item.project_slug),
        transaction: str(item.transaction),
        isTransaction: item.is_transaction === true,
        transactionId: str(item.transaction_id),
        start_ms: start,
        duration_ms: num(item.duration) ?? (end !== null ? end - start : 0),
        sdkName: str(item.sdk_name),
        errors: arr(item.errors).map((error) => traceIssue(error, "error")),
        occurrences: arr(item.occurrences).map((occurrence) =>
          traceIssue(occurrence, "occurrence"),
        ),
        measurements: Object.fromEntries(
          Object.entries(obj(item.measurements))
            .map(([key, value]) => [key, num(obj(value).value ?? value)] as const)
            .filter((entry): entry is readonly [string, number] => entry[1] !== null),
        ),
      });
    }
    const children = arr(item.children)
      .slice()
      .sort((a, b) => (ms(obj(a).start_timestamp) ?? 0) - (ms(obj(b).start_timestamp) ?? 0));
    for (const child of children) visit(child, depth + 1, spanId);
  };
  const sorted = roots
    .slice()
    .sort((a, b) => (ms(obj(a).start_timestamp) ?? 0) - (ms(obj(b).start_timestamp) ?? 0));
  for (const root of sorted) visit(root, 0, null);
  return { spans, orphanErrors, total };
}

export async function getTrace(
  api: SentryApi,
  input: { traceId: string; timestamp_ms?: number; statsPeriod?: string; maxSpans?: number },
): Promise<SentryTraceDetail> {
  const maxSpans = Math.max(1, Math.min(input.maxSpans ?? 2000, 10_000));
  const body = await api.call(
    {
      method: "GET",
      path: api.org(`/trace/${encodeURIComponent(input.traceId)}/`),
      query: {
        timestamp: input.timestamp_ms !== undefined ? input.timestamp_ms / 1000 : undefined,
        statsPeriod: input.timestamp_ms === undefined ? input.statsPeriod || "14d" : undefined,
        project: -1,
        referrer: "api.jagentdesk.trace",
      },
      timeoutMs: 60_000,
    },
    `Reading trace ${input.traceId}`,
  );
  const roots = arr(body);
  const { spans, orphanErrors, total } = flattenTrace(roots, maxSpans);
  if (spans.length === 0 && orphanErrors.length === 0)
    throw new SentryError(
      "not_found",
      `No spans or errors for trace ${input.traceId} in the window`,
    );
  const starts = spans.map((span) => span.start_ms);
  const ends = spans.map((span) => span.start_ms + span.duration_ms);
  const start_ms = starts.length ? Math.min(...starts) : (orphanErrors[0]?.t_ms ?? 0);
  const end_ms = ends.length ? Math.max(...ends) : start_ms;
  const errorCount =
    orphanErrors.filter((error) => error.kind === "error").length +
    spans.reduce((sum, span) => sum + span.errors.length, 0);
  return {
    traceId: input.traceId,
    start_ms,
    end_ms,
    duration_ms: end_ms - start_ms,
    projects: [...new Set(spans.map((span) => span.projectSlug).filter(Boolean))],
    spanCount: total,
    errorCount,
    spans,
    orphanErrors,
    truncated: total > spans.length,
    webUrl: traceWebUrl(api, input.traceId),
  };
}

/** Every attribute of one span from the spans dataset (the span panel). */
export async function getSpanAttributes(
  api: SentryApi,
  input: { traceId: string; spanId: string; projectSlug?: string; statsPeriod?: string },
): Promise<Record<string, string>> {
  const body = await api.callOptional(
    {
      method: "GET",
      path: api.org(`/trace-items/${encodeURIComponent(input.spanId)}/`),
      query: {
        trace_id: input.traceId,
        item_type: "spans",
        statsPeriod: input.statsPeriod || "14d",
        project: -1,
        referrer: "api.jagentdesk.span",
      },
    },
    "Reading span attributes",
  );
  if (body) {
    const attributes: Record<string, string> = {};
    for (const raw of arr(obj(body).attributes)) {
      const attribute = obj(raw);
      const name = str(attribute.name);
      if (name) attributes[name] = display(attribute.value, 2000);
    }
    if (Object.keys(attributes).length > 0) return attributes;
  }
  // Fallback: the common span columns.
  const fields = [
    "id",
    "span.op",
    "span.description",
    "span.duration",
    "span.status",
    "transaction",
    "project",
    "timestamp",
  ];
  const { table } = await exploreQuery(api, {
    dataset: "spans",
    fields,
    query: `id:${input.spanId} trace:${input.traceId}`,
    statsPeriod: input.statsPeriod || "14d",
    limit: 1,
  });
  const row = table.rows[0] ?? {};
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [key, value === null ? "" : String(value)]),
  );
}

// ── releases ───────────────────────────────────────────────────────────

export function releaseWebUrl(api: SentryApi, version: string): string {
  return `${webBase(api)}/releases/${encodeURIComponent(version)}/`;
}

export function mapRelease(raw: unknown, api: SentryApi): SentryRelease {
  const release = obj(raw);
  const version = text(release.version);
  const lastDeploy = obj(release.lastDeploy);
  return {
    version,
    shortVersion: text(release.shortVersion, version),
    dateCreated_ms: ms(release.dateCreated),
    dateReleased_ms: ms(release.dateReleased),
    firstEvent_ms: ms(release.firstEvent),
    lastEvent_ms: ms(release.lastEvent),
    newGroups: num(release.newGroups) ?? 0,
    commitCount: num(release.commitCount) ?? 0,
    deployCount: num(release.deployCount) ?? 0,
    authors: arr(release.authors)
      .map((author) => str(obj(author).name) ?? str(obj(author).email))
      .filter((name): name is string => Boolean(name)),
    lastDeploy: release.lastDeploy
      ? {
          environment: text(lastDeploy.environment),
          dateFinished_ms: ms(lastDeploy.dateFinished),
        }
      : null,
    projects: arr(release.projects).map((entry) => {
      const project = obj(entry);
      const health = obj(project.healthData);
      const ref = projectRef(project);
      return {
        id: ref.id,
        slug: ref.slug,
        name: ref.name,
        platform: ref.platform,
        newGroups: num(project.newGroups) ?? 0,
        adoption: num(health.adoption),
        sessionsAdoption: num(health.sessionsAdoption),
        crashFreeSessions: num(health.crashFreeSessions),
        crashFreeUsers: num(health.crashFreeUsers),
        sessions: num(health.totalSessions ?? health.sessionsCount),
      };
    }),
    webUrl: releaseWebUrl(api, version),
  };
}

export async function listReleases(
  api: SentryApi,
  input: PageFilter & Paging & { query?: string; sort?: string; status?: string },
): Promise<{ releases: SentryRelease[]; nextCursor: string | null }> {
  const filter = filterQuery(input, "14d");
  const result = await api.page(
    {
      method: "GET",
      path: api.org("/releases/"),
      query: {
        project: filter.project,
        environment: filter.environment,
        ...pagingQuery(input, 25),
        query: input.query,
        sort: input.sort || "date",
        status: input.status || "open",
        health: 1,
        summaryStatsPeriod: filter.statsPeriod ?? "14d",
        healthStatsPeriod: "24h",
        adoptionStages: 1,
      },
    },
    "Listing Sentry releases",
  );
  return {
    releases: arr(result.body).map((release) => mapRelease(release, api)),
    nextCursor: result.nextCursor,
  };
}

export async function getRelease(
  api: SentryApi,
  input: { version: string; project?: number; statsPeriod?: string },
) {
  const versionPath = encodeURIComponent(input.version);
  const [detail, commits, deploys, newIssues] = await Promise.all([
    api.call(
      {
        method: "GET",
        path: api.org(`/releases/${versionPath}/`),
        query: {
          project: input.project,
          health: input.project !== undefined ? 1 : undefined,
          summaryStatsPeriod: input.statsPeriod || "14d",
          adoptionStages: 1,
        },
      },
      `Reading release ${input.version}`,
    ),
    api
      .callOptional(
        { method: "GET", path: api.org(`/releases/${versionPath}/commits/`) },
        "Reading release commits",
      )
      .catch(() => null),
    api
      .callOptional(
        { method: "GET", path: api.org(`/releases/${versionPath}/deploys/`) },
        "Reading release deploys",
      )
      .catch(() => null),
    searchIssues(api, {
      query: `first-release:"${input.version.replace(/"/gu, '\\"')}"`,
      sort: "freq",
      limit: 25,
      statsPeriod: "90d",
      projects: input.project !== undefined ? [input.project] : undefined,
    }).catch(() => ({ issues: [] as SentryIssue[] })),
  ]);
  return {
    release: mapRelease(detail, api),
    commits: arr(commits).map((raw) => {
      const commit = obj(raw);
      return {
        id: text(commit.id),
        message: text(commit.message),
        author: str(obj(commit.author).name) ?? str(obj(commit.author).email),
        date_ms: ms(commit.dateCreated),
        repository: str(obj(commit.repository).name),
      };
    }),
    deploys: arr(deploys).map((raw) => {
      const deploy = obj(raw);
      return {
        id: text(deploy.id),
        environment: text(deploy.environment),
        name: str(deploy.name),
        dateStarted_ms: ms(deploy.dateStarted),
        dateFinished_ms: ms(deploy.dateFinished),
      };
    }),
    newIssues: newIssues.issues,
  };
}

// ── alerts ─────────────────────────────────────────────────────────────

function idList(value: unknown): string[] {
  return arr(value)
    .map((entry) => str(entry))
    .filter((entry): entry is string => Boolean(entry));
}

function ownerName(value: unknown): string | null {
  if (typeof value === "string") return value;
  const owner = obj(value);
  return str(owner.name) ?? str(owner.email) ?? str(owner.id);
}

function workflowSummary(workflow: Record<string, unknown>): string {
  const triggers = arr(obj(workflow.triggers).conditions).map((condition) =>
    text(obj(condition).type).replace(/_/gu, " "),
  );
  const actions = arr(workflow.actionFilters).flatMap((filter) =>
    arr(obj(filter).actions).map((action) => text(obj(action).type)),
  );
  const parts = [];
  if (triggers.length) parts.push(`When ${triggers.join(" or ")}`);
  if (actions.length) parts.push(`notify via ${[...new Set(actions)].join(", ")}`);
  return parts.join(", ");
}

function mapWorkflow(raw: unknown, api: SentryApi, projects: Map<string, string>): SentryAlertRule {
  const workflow = obj(raw);
  const id = text(workflow.id);
  const enabled = workflow.enabled !== false;
  return {
    id,
    kind: "workflow",
    type: str(workflow.type),
    name: text(workflow.name, `Alert ${id}`),
    enabled,
    state: enabled ? "ok" : "disabled",
    projects: [],
    environment: str(workflow.environment),
    owner: ownerName(workflow.owner),
    lastTriggered_ms: ms(workflow.lastTriggered),
    dateCreated_ms: ms(workflow.dateCreated),
    summary: workflowSummary(workflow),
    linkedIds: idList(workflow.detectorIds),
    openIssue: null,
    webUrl: `${webBase(api)}/monitors/alerts/${encodeURIComponent(id)}/`,
    ...(projects.size ? {} : {}),
  };
}

function detectorState(enabled: boolean, firing: boolean): string {
  if (!enabled) return "disabled";
  return firing ? "triggered" : "ok";
}

function mapDetector(raw: unknown, api: SentryApi, projects: Map<string, string>): SentryAlertRule {
  const detector = obj(raw);
  const id = text(detector.id);
  const enabled = detector.enabled !== false;
  const latest = obj(detector.latestGroup);
  const latestStatus = str(latest.status);
  const firing = Boolean(latest.id) && latestStatus === "unresolved";
  const projectId = str(detector.projectId);
  const query = arr(detector.dataSources)
    .map((source) => obj(obj(source).queryObj))
    .map((source) => {
      const snuba = obj(source.snubaQuery);
      return [str(snuba.aggregate), str(snuba.query)].filter(Boolean).join(" where ");
    })
    .filter(Boolean)
    .join("; ");
  return {
    id,
    kind: "detector",
    type: str(detector.type),
    name: text(detector.name, `Monitor ${id}`),
    enabled,
    state: detectorState(enabled, firing),
    projects: projectId ? [projects.get(projectId) ?? projectId] : [],
    environment: null,
    owner: ownerName(detector.owner),
    lastTriggered_ms: latest.id ? ms(latest.lastSeen) : null,
    dateCreated_ms: ms(detector.dateCreated),
    summary: query || text(detector.type).replace(/_/gu, " "),
    linkedIds: idList(detector.workflowIds),
    openIssue: latest.id
      ? {
          id: text(latest.id),
          shortId: text(latest.shortId, text(latest.id)),
          title: text(latest.title),
          status: text(latest.status),
          lastSeen_ms: ms(latest.lastSeen),
        }
      : null,
    webUrl: `${webBase(api)}/monitors/${encodeURIComponent(id)}/`,
  };
}

/** Metric incidents: 10 warning, 20 critical (firing); issue rules have no state. */
function legacyRuleState(isMetric: boolean, incidentStatus: number | null): string {
  if (!isMetric) return "unknown";
  return incidentStatus === 10 || incidentStatus === 20 ? "triggered" : "ok";
}

function mapLegacyRule(raw: unknown, api: SentryApi): SentryAlertRule {
  const rule = obj(raw);
  const id = text(rule.id);
  const isMetric = text(rule.type) === "alert_rule" || "aggregate" in rule;
  const status = num(rule.status);
  const projects = idList(rule.projects);
  return {
    id,
    kind: isMetric ? "metric_rule" : "issue_rule",
    type: str(rule.type),
    name: text(rule.name),
    enabled: text(rule.status) !== "disabled" && status !== 1,
    state: legacyRuleState(isMetric, num(obj(rule.latestIncident).status)),
    projects,
    environment: str(rule.environment),
    owner: ownerName(rule.owner),
    lastTriggered_ms: ms(rule.lastTriggered),
    dateCreated_ms: ms(rule.dateCreated),
    summary: isMetric
      ? [str(rule.aggregate), str(rule.query)].filter(Boolean).join(" where ")
      : arr(rule.conditions)
          .map((condition) => text(obj(condition).name))
          .join("; "),
    linkedIds: [],
    openIssue: null,
    webUrl: isMetric
      ? `${webBase(api)}/alerts/rules/details/${encodeURIComponent(id)}/`
      : `${webBase(api)}/alerts/rules/${encodeURIComponent(projects[0] ?? "")}/${encodeURIComponent(id)}/details/`,
  };
}

export async function listAlerts(
  api: SentryApi,
  input: { projects?: number[]; query?: string },
): Promise<{ alerts: SentryAlertRule[]; monitors: SentryAlertRule[] }> {
  const project = input.projects?.length ? input.projects : undefined;
  const workflows = await api.callOptional(
    {
      method: "GET",
      path: api.org("/workflows/"),
      query: { project, query: input.query, per_page: 100 },
    },
    "Listing Sentry alerts",
  );
  if (workflows !== null) {
    const [detectors, projectList] = await Promise.all([
      api.call(
        {
          method: "GET",
          path: api.org("/detectors/"),
          query: { project: project ?? -1, query: input.query, per_page: 100 },
        },
        "Listing Sentry monitors",
      ),
      listProjects(api).catch(() => [] as SentryProject[]),
    ]);
    const projects = new Map(projectList.map((entry) => [entry.id, entry.slug]));
    return {
      alerts: arr(workflows).map((workflow) => mapWorkflow(workflow, api, projects)),
      // Sentry's Monitors list hides the per-project system "issue_stream" detectors.
      monitors: arr(detectors)
        .filter((detector) => obj(detector).type !== "issue_stream")
        .map((detector) => mapDetector(detector, api, projects)),
    };
  }
  // Sentry before the workflow engine: combined issue + metric rules.
  const rules = await api.call(
    {
      method: "GET",
      path: api.org("/combined-rules/"),
      query: { project: project ?? -1, name: input.query, per_page: 100, expand: "latestIncident" },
    },
    "Listing Sentry alert rules",
  );
  const mapped = arr(rules).map((rule) => mapLegacyRule(rule, api));
  return {
    alerts: mapped.filter((rule) => rule.kind === "issue_rule"),
    monitors: mapped.filter((rule) => rule.kind === "metric_rule"),
  };
}

export async function alertHistory(
  api: SentryApi,
  input: PageFilter & Paging & { alertId: string; kind: string; projectSlug?: string },
) {
  const filter = filterQuery(input, "14d");
  let path: string;
  if (input.kind === "workflow")
    path = api.org(`/workflows/${encodeURIComponent(input.alertId)}/group-history/`);
  else if (input.kind === "issue_rule" && input.projectSlug)
    path = api.project(
      input.projectSlug,
      `/rules/${encodeURIComponent(input.alertId)}/group-history/`,
    );
  else
    throw new SentryError(
      "unsupported",
      "History is available for alerts (workflows) and issue alert rules",
    );
  const result = await api.page(
    {
      method: "GET",
      path,
      query: {
        statsPeriod: filter.statsPeriod,
        start: filter.start,
        end: filter.end,
        ...pagingQuery(input, 25),
      },
    },
    "Reading alert history",
  );
  return {
    entries: arr(result.body).map((raw) => {
      const entry = obj(raw);
      const group = obj(entry.group);
      return {
        issueId: text(group.id),
        shortId: str(group.shortId),
        title: text(group.title),
        count: num(entry.count) ?? 0,
        lastTriggered_ms: ms(entry.lastTriggered),
        eventId: str(entry.eventId),
      };
    }),
    nextCursor: result.nextCursor,
  };
}

function mapOpenPeriod(raw: unknown, api: SentryApi, monitorId: string): SentryIncident {
  const period = obj(raw);
  const end = ms(period.end);
  const id = text(period.id);
  return {
    id,
    title: text(period.title, `Open period ${id}`),
    status: end === null || period.isOpen === true ? "open" : "closed",
    start_ms: ms(period.start),
    end_ms: end,
    alertId: monitorId,
    issueId: str(period.groupId) ?? str(obj(period.group).id),
    webUrl: `${webBase(api)}/monitors/${encodeURIComponent(monitorId)}/`,
  };
}

/** Detector types that open incidents (metric, uptime, cron); error/issue-stream ones do not. */
const INCIDENT_DETECTORS = new Set([
  "metric_issue",
  "uptime_domain_failure",
  "monitor_check_in_failure",
]);

/**
 * Sentry 26.x: open periods of monitors (`/open-periods/?detectorId=`, one detector per call;
 * without `monitorId` the daemon asks each metric/uptime/cron monitor, at most 20). Older Sentry:
 * metric-alert `/incidents/`.
 */
export async function listIncidents(
  api: SentryApi,
  input: PageFilter & Paging & { monitorId?: string },
): Promise<{ incidents: SentryIncident[]; nextCursor: string | null }> {
  const filter = filterQuery(input, "14d");
  const window = { statsPeriod: filter.statsPeriod, start: filter.start, end: filter.end };
  const detectors = await api.callOptional(
    { method: "GET", path: api.org("/detectors/"), query: { project: -1, per_page: 100 } },
    "Listing Sentry monitors",
  );
  if (detectors !== null) {
    const ids = input.monitorId
      ? [input.monitorId]
      : arr(detectors)
          .map(obj)
          .filter((detector) => INCIDENT_DETECTORS.has(text(detector.type)))
          .map((detector) => text(detector.id))
          .slice(0, 20);
    const pages = await Promise.all(
      ids.map((detectorId) =>
        api
          .page(
            {
              method: "GET",
              path: api.org("/open-periods/"),
              query: { detectorId, ...window, ...pagingQuery(input, 50) },
            },
            "Reading monitor open periods",
          )
          .then((page) => ({ detectorId, page })),
      ),
    );
    const incidents = pages
      .flatMap(({ detectorId, page }) =>
        arr(page.body).map((period) => mapOpenPeriod(period, api, detectorId)),
      )
      .sort((a, b) => (b.start_ms ?? 0) - (a.start_ms ?? 0));
    return {
      incidents,
      nextCursor: input.monitorId ? (pages[0]?.page.nextCursor ?? null) : null,
    };
  }
  const legacy = await api.page(
    {
      method: "GET",
      path: api.org("/incidents/"),
      query: { ...filter, alertRule: input.monitorId, ...pagingQuery(input, 50) },
    },
    "Listing Sentry incidents",
  );
  const statusName: Record<number, string> = { 2: "resolved", 10: "warning", 20: "critical" };
  return {
    incidents: arr(legacy.body).map((raw) => {
      const incident = obj(raw);
      const id = text(incident.identifier, text(incident.id));
      return {
        id,
        title: text(incident.title),
        status: statusName[num(incident.status) ?? 0] ?? text(incident.status),
        start_ms: ms(incident.dateStarted),
        end_ms: ms(incident.dateClosed),
        alertId: str(obj(incident.alertRule).id),
        issueId: null,
        webUrl: `${webBase(api)}/alerts/${encodeURIComponent(id)}/`,
      };
    }),
    nextCursor: legacy.nextCursor,
  };
}

// ── crons ──────────────────────────────────────────────────────────────

function mapMonitor(raw: unknown, api: SentryApi): SentryCronMonitor {
  const monitor = obj(raw);
  const config = obj(monitor.config);
  const project = projectRef(monitor.project);
  const slug = text(monitor.slug);
  const schedule = config.schedule;
  return {
    id: text(monitor.id),
    slug,
    name: text(monitor.name, slug),
    status: text(monitor.status, "active"),
    isMuted: monitor.isMuted === true,
    project,
    scheduleType: str(config.schedule_type),
    schedule: Array.isArray(schedule) ? schedule.join(" ") : str(schedule),
    timezone: str(config.timezone),
    checkinMargin_min: num(config.checkin_margin),
    maxRuntime_min: num(config.max_runtime),
    environments: arr(monitor.environments).map((entry) => {
      const env = obj(entry);
      return {
        name: text(env.name),
        status: text(env.status),
        isMuted: env.isMuted === true,
        lastCheckIn_ms: ms(env.lastCheckIn),
        nextCheckIn_ms: ms(env.nextCheckIn),
      };
    }),
    webUrl: `${webBase(api)}/alerts/rules/crons/${encodeURIComponent(project.slug)}/${encodeURIComponent(slug)}/details/`,
  };
}

export async function listCrons(
  api: SentryApi,
  input: { projects?: number[]; environments?: string[]; query?: string },
): Promise<SentryCronMonitor[]> {
  const body = await api.call(
    {
      method: "GET",
      path: api.org("/monitors/"),
      query: {
        project: input.projects?.length ? input.projects : -1,
        environment: input.environments?.length ? input.environments : undefined,
        query: input.query,
        per_page: 100,
      },
    },
    "Listing Sentry cron monitors",
  );
  return arr(body).map((monitor) => mapMonitor(monitor, api));
}

export async function cronCheckins(
  api: SentryApi,
  input: Paging & {
    projectSlug: string;
    monitorSlug: string;
    environments?: string[];
    statsPeriod?: string;
    start_ms?: number;
    end_ms?: number;
  },
): Promise<{ checkins: SentryCheckIn[]; nextCursor: string | null }> {
  const filter = filterQuery({ ...input, projects: undefined }, "24h");
  const result = await api.page(
    {
      method: "GET",
      path: api.project(
        input.projectSlug,
        `/monitors/${encodeURIComponent(input.monitorSlug)}/checkins/`,
      ),
      query: { ...filter, ...pagingQuery(input, 50) },
    },
    `Reading check-ins of ${input.monitorSlug}`,
  );
  return {
    checkins: arr(result.body).map((raw) => {
      const checkin = obj(raw);
      return {
        id: text(checkin.id),
        status: text(checkin.status, "unknown"),
        environment: str(checkin.environment),
        dateCreated_ms: ms(checkin.dateCreated) ?? ms(checkin.dateAdded),
        expectedTime_ms: ms(checkin.expectedTime),
        duration_ms: num(checkin.duration),
      };
    }),
    nextCursor: result.nextCursor,
  };
}

// ── dashboards ─────────────────────────────────────────────────────────

const SUPPORTED_DISPLAY = new Set(["line", "area", "bar", "table", "big_number", "top_n"]);
const DATASET_OF_WIDGET: Record<string, string> = {
  "error-events": "errors",
  "transaction-like": "transactions",
  spans: "spans",
  discover: "discover",
  logs: "ourlogs",
};

export function dashboardWebUrl(api: SentryApi, id: string): string {
  return `${webBase(api)}/dashboard/${encodeURIComponent(id)}/`;
}

function mapDashboardRow(raw: unknown, api: SentryApi): SentryDashboardRow {
  const dashboard = obj(raw);
  const id = text(dashboard.id);
  return {
    id,
    title: text(dashboard.title),
    dateCreated_ms: ms(dashboard.dateCreated),
    createdBy: str(obj(dashboard.createdBy).name) ?? str(obj(dashboard.createdBy).email),
    widgetCount: arr(dashboard.widgetDisplay ?? dashboard.widgetPreview ?? dashboard.widgets)
      .length,
    prebuilt:
      id === "default-overview" ||
      (dashboard.prebuiltId !== undefined && dashboard.prebuiltId !== null),
    webUrl: dashboardWebUrl(api, id),
  };
}

export async function listDashboards(
  api: SentryApi,
  input: Paging & { query?: string },
): Promise<{ dashboards: SentryDashboardRow[]; nextCursor: string | null }> {
  const result = await api.page(
    {
      method: "GET",
      path: api.org("/dashboards/"),
      query: { ...pagingQuery(input, 50), query: input.query, sort: "title" },
    },
    "Listing Sentry dashboards",
  );
  return {
    dashboards: arr(result.body).map((dashboard) => mapDashboardRow(dashboard, api)),
    nextCursor: result.nextCursor,
  };
}

function mapWidget(raw: unknown): SentryWidget {
  const widget = obj(raw);
  const displayType = text(widget.displayType, "line");
  const widgetType = text(widget.widgetType, "discover");
  const layout = obj(widget.layout);
  return {
    id: text(widget.id),
    title: text(widget.title),
    description: str(widget.description),
    displayType,
    widgetType,
    interval: str(widget.interval),
    limit: num(widget.limit),
    queries: arr(widget.queries).map((rawQuery) => {
      const query = obj(rawQuery);
      return {
        name: text(query.name),
        fields: idList(query.fields),
        aggregates: idList(query.aggregates),
        columns: idList(query.columns),
        conditions: text(query.conditions),
        orderby: text(query.orderby),
      };
    }),
    layout:
      widget.layout && typeof layout.x === "number"
        ? {
            x: num(layout.x) ?? 0,
            y: num(layout.y) ?? 0,
            w: num(layout.w) ?? 2,
            h: num(layout.h) ?? 2,
          }
        : null,
    supported: SUPPORTED_DISPLAY.has(displayType) && widgetType in DATASET_OF_WIDGET,
  };
}

export async function getDashboard(api: SentryApi, id: string): Promise<SentryDashboard> {
  const body = obj(
    await api.call(
      { method: "GET", path: api.org(`/dashboards/${encodeURIComponent(id)}/`) },
      `Reading dashboard ${id}`,
    ),
  );
  const filters = obj(body.filters);
  return {
    ...mapDashboardRow(body, api),
    widgetCount: arr(body.widgets).length,
    widgets: arr(body.widgets).map(mapWidget),
    projects: arr(body.projects)
      .map((project) => num(project))
      .filter((project): project is number => project !== null && project !== -1),
    environments: idList(body.environment),
    statsPeriod: str(body.period) ?? str(filters.period) ?? null,
  };
}

// oxlint-disable-next-line complexity
export async function runWidget(
  api: SentryApi,
  dashboard: SentryDashboard,
  widgetId: string,
  filter: PageFilter,
): Promise<SentryWidgetResult> {
  const widget = dashboard.widgets.find((entry) => entry.id === widgetId);
  if (!widget) throw new SentryError("not_found", `No widget ${widgetId} on this dashboard`);
  const empty: SentryWidgetResult = {
    kind: "unsupported",
    series: [],
    table: null,
    value: null,
    valueType: null,
    valueUnit: null,
    warnings: [],
  };
  if (!widget.supported) return empty;
  const effective: PageFilter = {
    ...filter,
    projects: filter.projects?.length ? filter.projects : dashboard.projects,
    environments: filter.environments?.length ? filter.environments : dashboard.environments,
    statsPeriod:
      filter.statsPeriod ?? (filter.start_ms ? undefined : (dashboard.statsPeriod ?? undefined)),
  };
  const dataset = DATASET_OF_WIDGET[widget.widgetType] ?? "discover";
  if (widget.displayType === "table" || widget.displayType === "big_number") {
    const query = widget.queries[0];
    if (!query) return empty;
    const fields = query.fields.length ? query.fields : [...query.columns, ...query.aggregates];
    const { table } = await exploreQuery(api, {
      ...effective,
      dataset,
      fields,
      query: query.conditions,
      sort: query.orderby || undefined,
      limit: widget.displayType === "big_number" ? 1 : Math.min(widget.limit ?? 20, 100),
    });
    if (widget.displayType === "big_number") {
      const field = query.aggregates[0] ?? fields[0];
      const raw = table.rows[0]?.[field] ?? null;
      const column = table.columns.find((entry) => entry.name === field);
      return {
        ...empty,
        kind: "big_number",
        table,
        value: typeof raw === "number" ? raw : num(raw),
        valueType: column?.type ?? null,
        valueUnit: column?.unit ?? null,
      };
    }
    return { ...empty, kind: "table", table };
  }
  const series: SentrySeries[] = [];
  const warnings: string[] = [];
  for (const query of widget.queries) {
    const yAxis = query.aggregates.length
      ? query.aggregates
      : query.fields.filter((f) => f.includes("("));
    if (yAxis.length === 0) continue;
    const grouped = query.columns.length > 0;
    const result = await exploreStats(api, {
      ...effective,
      dataset,
      yAxis,
      query: query.conditions,
      interval: widget.interval ?? undefined,
      groupBy: grouped ? query.columns : undefined,
      topEvents: grouped ? Math.min(widget.limit ?? 5, 10) : undefined,
      sort: query.orderby || undefined,
    });
    for (const entry of result.series)
      series.push({ ...entry, label: query.name ? `${query.name}: ${entry.label}` : entry.label });
  }
  if (series.length === 0) warnings.push("The widget has no aggregate to chart");
  return { ...empty, kind: "time_series", series, warnings };
}

// ── replays ────────────────────────────────────────────────────────────

const REPLAY_FIELDS = [
  "id",
  "project_id",
  "user",
  "started_at",
  "finished_at",
  "duration",
  "count_errors",
  "count_dead_clicks",
  "count_rage_clicks",
  "count_urls",
  "urls",
  "browser",
  "os",
  "device",
];

export async function listReplays(
  api: SentryApi,
  input: PageFilter & Paging & { query?: string; sort?: string },
  projectSlugs?: Map<string, string>,
): Promise<{ replays: SentryReplay[]; nextCursor: string | null }> {
  const result = await api.page(
    {
      method: "GET",
      path: api.org("/replays/"),
      query: {
        ...filterQuery(input),
        ...pagingQuery(input, 25),
        field: REPLAY_FIELDS,
        query: input.query,
        sort: input.sort || "-started_at",
      },
    },
    "Listing Sentry replays",
  );
  return {
    replays: arr(obj(result.body).data).map((raw) => {
      const replay = obj(raw);
      const user = obj(replay.user);
      const urls = idList(replay.urls);
      const id = text(replay.id);
      const projectId = str(replay.project_id);
      const durationS = num(replay.duration);
      return {
        id,
        user:
          str(user.display_name) ?? str(user.email) ?? str(user.username) ?? str(user.id) ?? null,
        project: projectId ? (projectSlugs?.get(projectId) ?? projectId) : null,
        startedAt_ms: ms(replay.started_at),
        finishedAt_ms: ms(replay.finished_at),
        duration_ms: durationS !== null ? durationS * 1000 : null,
        countErrors: num(replay.count_errors) ?? 0,
        countDeadClicks: num(replay.count_dead_clicks) ?? 0,
        countRageClicks: num(replay.count_rage_clicks) ?? 0,
        url: urls[0] ?? null,
        urlCount: num(replay.count_urls) ?? urls.length,
        browser:
          [str(obj(replay.browser).name), str(obj(replay.browser).version)]
            .filter(Boolean)
            .join(" ") || null,
        os:
          [str(obj(replay.os).name), str(obj(replay.os).version)].filter(Boolean).join(" ") || null,
        device: str(obj(replay.device).name) ?? str(obj(replay.device).family),
        webUrl: `${webBase(api)}/replays/${encodeURIComponent(id)}/`,
      };
    }),
    nextCursor: result.nextCursor,
  };
}

// ── search suggestions ─────────────────────────────────────────────────

export async function tagKeys(api: SentryApi, input: PageFilter & { dataset?: string }) {
  const body = await api.call(
    {
      method: "GET",
      path: api.org("/tags/"),
      query: { ...filterQuery(input, "14d"), dataset: input.dataset || "events", use_cache: 1 },
    },
    "Listing Sentry tags",
  );
  return arr(body).map((raw) => {
    const tag = obj(raw);
    return {
      key: text(tag.key),
      name: text(tag.name, text(tag.key)),
      totalValues: num(tag.totalValues),
    };
  });
}

export async function tagValues(
  api: SentryApi,
  input: PageFilter & { key: string; search?: string; dataset?: string },
) {
  const body = await api.call(
    {
      method: "GET",
      path: api.org(`/tags/${encodeURIComponent(input.key)}/values/`),
      query: { ...filterQuery(input, "14d"), query: input.search, dataset: input.dataset },
    },
    `Listing values of ${input.key}`,
  );
  return arr(body).map((raw) => {
    const value = obj(raw);
    return { value: text(value.value), count: num(value.count) };
  });
}

// ── triage ─────────────────────────────────────────────────────────────

export interface IssueUpdate {
  status?: string;
  ignoreUntilEscalating?: boolean;
  ignoreDuration_min?: number;
  ignoreCount?: number;
  assignedTo?: string;
  isBookmarked?: boolean;
  hasSeen?: boolean;
}

/** The `PUT …/issues/` body Sentry's issue stream sends for each action. */
export function updateBody(update: IssueUpdate): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  switch (update.status) {
    case undefined:
      break;
    case "resolved":
      body.status = "resolved";
      body.statusDetails = {};
      body.substatus = null;
      break;
    case "resolvedInNextRelease":
      body.status = "resolved";
      body.statusDetails = { inNextRelease: true };
      body.substatus = null;
      break;
    case "unresolved":
      body.status = "unresolved";
      body.statusDetails = {};
      body.substatus = "ongoing";
      break;
    case "ignored": {
      body.status = "ignored";
      const details: Record<string, unknown> = {};
      if (update.ignoreDuration_min) details.ignoreDuration = update.ignoreDuration_min;
      if (update.ignoreCount) details.ignoreCount = update.ignoreCount;
      body.statusDetails = details;
      body.substatus = "archived_until_escalating";
      if (update.ignoreUntilEscalating === false) body.substatus = "archived_forever";
      if (update.ignoreDuration_min || update.ignoreCount)
        body.substatus = "archived_until_condition_met";
      break;
    }
    default:
      throw new SentryError(
        "invalid_input",
        "status must be resolved, resolvedInNextRelease, unresolved or ignored",
      );
  }
  if (update.assignedTo !== undefined) body.assignedTo = update.assignedTo;
  if (update.isBookmarked !== undefined) body.isBookmarked = update.isBookmarked;
  if (update.hasSeen !== undefined) body.hasSeen = update.hasSeen;
  if (Object.keys(body).length === 0) throw new SentryError("invalid_input", "Nothing to change");
  return body;
}

export async function updateIssues(
  api: SentryApi,
  issueIds: string[],
  update: IssueUpdate,
): Promise<SentryIssue[]> {
  const body = updateBody(update);
  const ids = await Promise.all(issueIds.map((id) => resolveIssueId(api, id)));
  await api.call(
    { method: "PUT", path: api.org("/issues/"), query: { id: ids }, body },
    "Updating Sentry issues",
  );
  // The bulk route answers with the changed fields only; read the issues back.
  const result = await api.call(
    {
      method: "GET",
      path: api.org("/issues/"),
      query: { group: ids, query: "", statsPeriod: "14d", groupStatsPeriod: "" },
    },
    "Reading updated issues",
  );
  return arr(result).map((issue) => mapIssue(issue, api.baseUrl, org(api)));
}

export async function addComment(
  api: SentryApi,
  issueId: string,
  textValue: string,
): Promise<SentryActivity> {
  const id = await resolveIssueId(api, issueId);
  const body = await api.call(
    { method: "POST", path: api.org(`/issues/${id}/comments/`), body: { text: textValue } },
    "Adding a comment",
  );
  return mapActivity(body);
}

export { actor as mapActor };
