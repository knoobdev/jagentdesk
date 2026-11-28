import type {
  SignozAlert,
  SignozAlertHistoryEntry,
  SignozAlertRule,
  SignozExceptionDetail,
  SignozExceptionGroup,
  SignozFieldKey,
  SignozLogRow,
  SignozMetric,
  SignozOperationRow,
  SignozQueryResult,
  SignozSeries,
  SignozServiceRow,
  SignozSpan,
  SignozTraceDetail,
  SignozTraceRow,
} from "@jagentdesk/protocol/signoz/rpc-schemas";
import type { SignozApi } from "./api.js";
import { SignozError } from "./errors.js";
import {
  aggregationNames,
  andFilters,
  builderQuery,
  defaultStep,
  isoToNanos,
  nameResult,
  nsString,
  orderBy,
  parseLogRow,
  parseSeries,
  queryRange,
  quote,
  rawRows,
  readV5,
  stringify,
  stringMap,
  toMs,
  toQueryResult,
} from "./query.js";

// SigNoz HTTP API calls behind the `signoz.*` RPCs and `signoz_*` tools. Endpoints (v0.152.0;
// see docs/signoz.md for the full table and fallbacks):
//   services        POST /api/v2/services            (fallback /api/v1/services)
//   top operations  POST /api/v2/service/top_operations (fallback /api/v1/…)
//   traces/logs/metrics/aggregates  POST /api/v5/query_range
//   metrics list    GET  /api/v2/metrics, metadata GET /api/v2/metrics/metadata
//   alerts          GET  /api/v1/alerts (Alertmanager), rules GET /api/v3/rules (fallback v1),
//                   rule GET/PUT/PATCH /api/v2/rules/{id}, history GET /api/v2/rules/{id}/history/timeline
//   exceptions      POST /api/v1/listErrors + /api/v1/countErrors, GET /api/v1/errorFromGroupID
//   fields          GET  /api/v1/fields/keys, /api/v1/fields/values

const QUERY_RANGE = "/api/v5/query_range";

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function num(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value !== "" && Number.isFinite(Number(value)))
    return Number(value);
  return fallback;
}

function str(value: unknown): string {
  if (typeof value === "string") return value;
  return value === null || value === undefined ? "" : String(value);
}

export function webUrl(api: SignozApi, path: string, query?: Record<string, string>): string {
  const url = new URL(`${api.baseUrl}${path}`);
  for (const [key, value] of Object.entries(query ?? {})) url.searchParams.set(key, value);
  return url.toString();
}

export async function queryV5(api: SignozApi, body: unknown, what: string): Promise<unknown> {
  try {
    return await api.call({ method: "POST", path: QUERY_RANGE, body, timeoutMs: 60_000 }, what);
  } catch (error) {
    if (error instanceof SignozError && error.code === "not_found") {
      throw new SignozError(
        "unsupported",
        "This SigNoz version has no query builder v5 (/api/v5/query_range); update SigNoz to use JAgentDesk's SigNoz features",
        error.status,
      );
    }
    throw error;
  }
}

async function postWithFallback(
  api: SignozApi,
  paths: readonly string[],
  body: unknown,
  what: string,
): Promise<unknown> {
  for (const [index, path] of paths.entries()) {
    try {
      return await api.call({ method: "POST", path, body }, what);
    } catch (error) {
      const last = index === paths.length - 1;
      if (!last && error instanceof SignozError && error.code === "not_found") continue;
      throw error;
    }
  }
  return null;
}

// ── version ─────────────────────────────────────────────────────────────

export async function readVersion(api: SignozApi): Promise<string | null> {
  try {
    const data = asRecord(
      await api.callPublic(
        { method: "GET", path: "/api/v1/version" },
        "Reading the SigNoz version",
      ),
    );
    return typeof data.version === "string" ? data.version : null;
  } catch (error) {
    if (error instanceof SignozError && error.code !== "unreachable") return null;
    throw error;
  }
}

// ── services ────────────────────────────────────────────────────────────

const NS_PER_MS = 1_000_000;

export async function listServices(
  api: SignozApi,
  start_ms: number,
  end_ms: number,
): Promise<SignozServiceRow[]> {
  const data = await postWithFallback(
    api,
    ["/api/v2/services", "/api/v1/services"],
    { start: nsString(start_ms), end: nsString(end_ms), tags: [] },
    "Listing services",
  );
  return asArray(data)
    .map((entry) => {
      const row = asRecord(entry);
      const name = str(row.serviceName);
      return {
        name,
        p99_ms: num(row.p99) / NS_PER_MS,
        avg_ms: num(row.avgDuration) / NS_PER_MS,
        calls: num(row.numCalls),
        callRate: num(row.callRate),
        errors: num(row.numErrors),
        errorRate: num(row.errorRate),
        fourXXRate: num(row.fourXXRate),
        webUrl: webUrl(api, `/services/${encodeURIComponent(name)}`),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function serviceOperations(
  api: SignozApi,
  service: string,
  start_ms: number,
  end_ms: number,
): Promise<SignozOperationRow[]> {
  const data = await postWithFallback(
    api,
    ["/api/v2/service/top_operations", "/api/v1/service/top_operations"],
    { start: nsString(start_ms), end: nsString(end_ms), service, tags: [], limit: 5000 },
    "Listing operations",
  );
  return asArray(data).map((entry) => {
    const row = asRecord(entry);
    return {
      name: str(row.name),
      p50_ms: num(row.p50) / NS_PER_MS,
      p95_ms: num(row.p95) / NS_PER_MS,
      p99_ms: num(row.p99) / NS_PER_MS,
      calls: num(row.numCalls),
      errors: num(row.errorCount),
    };
  });
}

function scaleSeries(series: SignozSeries[], factor: number, label?: string): SignozSeries[] {
  return series.map((entry) => ({
    ...entry,
    label: label ?? entry.label,
    points: entry.points.map((point) => ({
      t_ms: point.t_ms,
      v: point.v === null ? null : point.v * factor,
    })),
  }));
}

/** Entry-span latency percentiles (ms), ops/s and error % of one service. */
export async function serviceOverview(
  api: SignozApi,
  input: { service: string; start_ms: number; end_ms: number; step_s?: number },
): Promise<{
  latency: SignozSeries[];
  throughput: SignozSeries[];
  errorRate: SignozSeries[];
  step_s: number;
}> {
  const step = input.step_s ?? defaultStep(input.start_ms, input.end_ms, 60);
  const filter = andFilters([
    `service.name = ${quote(input.service)}`,
    "isEntryPoint = true OR isRoot = true",
  ]);
  const body = queryRange(input.start_ms, input.end_ms, "time_series", [
    builderQuery({
      signal: "traces",
      stepInterval: step,
      filter: { expression: filter },
      aggregations: [
        { expression: "p50(duration_nano)" },
        { expression: "p90(duration_nano)" },
        { expression: "p99(duration_nano)" },
        { expression: "count()" },
        { expression: "countIf(has_error = true)" },
      ],
    }),
  ]);
  const series = parseSeries(readV5(await queryV5(api, body, "Reading service metrics")));
  const pick = (index: number) => series.filter((entry) => entry.aggregation === index);
  const latency = [
    ...scaleSeries(pick(0), 1 / NS_PER_MS, "p50"),
    ...scaleSeries(pick(1), 1 / NS_PER_MS, "p90"),
    ...scaleSeries(pick(2), 1 / NS_PER_MS, "p99"),
  ];
  const counts = pick(3)[0];
  const errors = pick(4)[0];
  const throughput = counts ? scaleSeries([counts], 1 / step, "ops/s") : [];
  const errorByTime = new Map(errors?.points.map((point) => [point.t_ms, point.v ?? 0]) ?? []);
  const errorRate: SignozSeries[] = counts
    ? [
        {
          ...counts,
          label: "error %",
          points: counts.points.map((point) => ({
            t_ms: point.t_ms,
            v: point.v ? ((errorByTime.get(point.t_ms) ?? 0) / point.v) * 100 : 0,
          })),
        },
      ]
    : [];
  return { latency, throughput, errorRate, step_s: step };
}

// ── traces ──────────────────────────────────────────────────────────────

export interface TraceSearchInput {
  start_ms: number;
  end_ms: number;
  service?: string;
  operation?: string;
  status?: string;
  minDuration_ms?: number;
  maxDuration_ms?: number;
  filter?: string;
  limit?: number;
  offset?: number;
}

function statusFilter(status: string | undefined): string | null {
  if (status === "error") return "has_error = true";
  if (status === "ok") return "has_error = false";
  return null;
}

export function traceFilter(input: TraceSearchInput): string {
  return andFilters([
    input.service ? `service.name = ${quote(input.service)}` : null,
    input.operation ? `name = ${quote(input.operation)}` : null,
    statusFilter(input.status),
    input.minDuration_ms !== undefined
      ? `duration_nano >= ${Math.round(input.minDuration_ms * NS_PER_MS)}`
      : null,
    input.maxDuration_ms !== undefined
      ? `duration_nano <= ${Math.round(input.maxDuration_ms * NS_PER_MS)}`
      : null,
    input.filter,
  ]);
}

export async function searchTraces(
  api: SignozApi,
  input: TraceSearchInput,
): Promise<{ traces: SignozTraceRow[]; nextOffset: number | null }> {
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 500);
  const offset = Math.max(input.offset ?? 0, 0);
  const list = await queryV5(
    api,
    queryRange(input.start_ms, input.end_ms, "trace", [
      builderQuery({
        signal: "traces",
        filter: { expression: traceFilter(input) },
        limit: limit + 1,
        offset,
        order: [orderBy("timestamp", "desc")],
      }),
    ]),
    "Searching traces",
  );
  const rows = rawRows(readV5(list));
  const more = rows.length > limit;
  const page = rows.slice(0, limit);
  const ids = page.map((row) => str(row.trace_id)).filter(Boolean);
  const stats = new Map<string, { spans: number; errors: number; start: number | null }>();
  if (ids.length > 0) {
    const detail = await queryV5(
      api,
      queryRange(input.start_ms - 3_600_000, input.end_ms + 3_600_000, "scalar", [
        builderQuery({
          signal: "traces",
          filter: { expression: `trace_id IN [${ids.map(quote).join(", ")}]` },
          aggregations: [
            { expression: "count()" },
            { expression: "countIf(has_error = true)" },
            { expression: "min(timestamp)" },
          ],
          groupBy: [{ name: "trace_id" }],
          limit: ids.length,
          order: [orderBy("count()", "desc")],
        }),
      ]),
      "Reading trace sizes",
    );
    const table = toQueryResult(detail, ids.length + 10);
    for (const row of table.rows) {
      const [traceId, spans, errors, start] = row;
      stats.set(String(traceId), {
        spans: typeof spans === "number" ? spans : num(spans),
        errors: typeof errors === "number" ? errors : num(errors),
        start: toMs(start),
      });
    }
  }
  const traces = page.map((row) => {
    const traceId = str(row.trace_id);
    const stat = stats.get(traceId);
    return {
      traceId,
      timestamp_ms: stat?.start ?? null,
      rootService: str(row["service.name"]),
      rootName: str(row.name),
      duration_ms: num(row.duration_nano) / NS_PER_MS,
      spanCount: stat?.spans ?? num(row.span_count),
      errorCount: stat?.errors ?? 0,
      webUrl: webUrl(api, `/trace/${encodeURIComponent(traceId)}`),
    };
  });
  return { traces, nextOffset: more ? offset + limit : null };
}

const STATUS_NAMES: Record<number, string> = { 1: "Ok", 2: "Error" };

const KIND_NAMES: Record<number, string> = {
  0: "Unspecified",
  1: "Internal",
  2: "Server",
  3: "Client",
  4: "Producer",
  5: "Consumer",
};

function spanFromRow(row: Record<string, unknown>): Omit<SignozSpan, "depth"> {
  const resource = stringMap(row.resource ?? row.resources_string);
  const attributes = {
    ...stringMap(row.attributes),
    ...stringMap(row.attributes_string),
    ...stringMap(row.attributes_number),
    ...stringMap(row.attributes_bool),
  };
  const start = toMs(row.timestamp) ?? 0;
  const statusCode = num(row.status_code);
  const parent = str(row.parent_span_id);
  return {
    spanId: str(row.span_id),
    parentSpanId: parent ? parent : null,
    name: str(row.name),
    service: resource["service.name"] ?? str(row["service.name"]),
    kind: str(row.kind_string) || KIND_NAMES[num(row.kind)] || "Unspecified",
    start_ms: start,
    duration_ms: num(row.duration_nano) / NS_PER_MS,
    hasError: row.has_error === true || statusCode === 2,
    statusCode: str(row.status_code_string) || STATUS_NAMES[statusCode] || "Unset",
    statusMessage: str(row.status_message),
    attributes,
    resource,
    events: asArray(row.events).map((entry) => {
      const event = asRecord(entry);
      return {
        name: str(event.name),
        t_ms: toMs(event.timeUnixNano) ?? start,
        attributes: stringMap(event.attributes),
      };
    }),
  };
}

/** Depth-first order, children by start time; orphans (parent outside the result) become roots. */
export function orderSpans(spans: Omit<SignozSpan, "depth">[]): SignozSpan[] {
  const byId = new Map(spans.map((span) => [span.spanId, span]));
  const children = new Map<string | null, Omit<SignozSpan, "depth">[]>();
  for (const span of spans) {
    const parent = span.parentSpanId && byId.has(span.parentSpanId) ? span.parentSpanId : null;
    const list = children.get(parent) ?? [];
    list.push(span);
    children.set(parent, list);
  }
  for (const list of children.values()) list.sort((a, b) => a.start_ms - b.start_ms);
  const out: SignozSpan[] = [];
  const visit = (parent: string | null, depth: number) => {
    for (const span of children.get(parent) ?? []) {
      out.push({ ...span, depth });
      visit(span.spanId, depth + 1);
    }
  };
  visit(null, 0);
  return out;
}

export async function getTrace(
  api: SignozApi,
  traceId: string,
  maxSpans = 2000,
): Promise<SignozTraceDetail | null> {
  const cap = Math.min(Math.max(maxSpans, 1), 10_000);
  // SigNoz narrows a trace_id lookup to the trace's own time range, so the window only has to
  // contain it (the official MCP server uses the same 2001 → now window).
  const data = await queryV5(
    api,
    queryRange(1_000_000_000_000, Date.now(), "raw", [
      builderQuery({
        signal: "traces",
        filter: { expression: `trace_id = ${quote(traceId)}` },
        limit: cap + 1,
        order: [orderBy("timestamp", "asc")],
      }),
    ]),
    "Reading the trace",
  );
  const rows = rawRows(readV5(data));
  if (rows.length === 0) return null;
  const truncated = rows.length > cap;
  const spans = orderSpans(rows.slice(0, cap).map(spanFromRow));
  const start = Math.min(...spans.map((span) => span.start_ms));
  const end = Math.max(...spans.map((span) => span.start_ms + span.duration_ms));
  return {
    traceId,
    start_ms: start,
    end_ms: end,
    duration_ms: end - start,
    services: [...new Set(spans.map((span) => span.service).filter(Boolean))],
    spanCount: spans.length,
    errorCount: spans.filter((span) => span.hasError).length,
    spans,
    truncated,
    webUrl: webUrl(api, `/trace/${encodeURIComponent(traceId)}`),
  };
}

// ── logs ────────────────────────────────────────────────────────────────

export async function searchLogs(
  api: SignozApi,
  input: {
    start_ms: number;
    end_ms: number;
    filter?: string;
    limit?: number;
    offset?: number;
    order?: string;
  },
): Promise<{ logs: SignozLogRow[]; nextOffset: number | null }> {
  const limit = Math.min(Math.max(input.limit ?? 100, 1), 1000);
  const offset = Math.max(input.offset ?? 0, 0);
  const direction = input.order === "asc" ? "asc" : "desc";
  const data = await queryV5(
    api,
    queryRange(input.start_ms, input.end_ms, "raw", [
      builderQuery({
        signal: "logs",
        filter: { expression: input.filter ?? "" },
        limit: limit + 1,
        offset,
        order: [orderBy("timestamp", direction), orderBy("id", direction)],
      }),
    ]),
    "Searching logs",
  );
  const rows = rawRows(readV5(data));
  return {
    logs: rows.slice(0, limit).map(parseLogRow),
    nextOffset: rows.length > limit ? offset + limit : null,
  };
}

// ── aggregates ──────────────────────────────────────────────────────────

export interface AggregateInput {
  signal: string;
  start_ms: number;
  end_ms: number;
  aggregations: string[];
  filter?: string;
  groupBy?: string[];
  requestType?: string;
  step_s?: number;
  limit?: number;
  orderBy?: string;
  orderDirection?: string;
}

export async function aggregate(
  api: SignozApi,
  input: AggregateInput,
  maxRows = 1000,
): Promise<SignozQueryResult & { truncated: boolean }> {
  if (input.signal !== "traces" && input.signal !== "logs") {
    throw new SignozError("invalid_input", "signal must be traces or logs");
  }
  const requestType = input.requestType === "scalar" ? "scalar" : "time_series";
  const step = input.step_s ?? defaultStep(input.start_ms, input.end_ms);
  const envelope = builderQuery({
    signal: input.signal,
    ...(requestType === "time_series" ? { stepInterval: step } : {}),
    filter: { expression: input.filter ?? "" },
    aggregations: input.aggregations.map((expression) => ({ expression })),
    ...(input.groupBy?.length ? { groupBy: input.groupBy.map((name) => ({ name })) } : {}),
    limit: Math.min(Math.max(input.limit ?? 100, 1), 1000),
    order: [orderBy(input.orderBy ?? input.aggregations[0] ?? "count()", input.orderDirection)],
  });
  const data = await queryV5(
    api,
    queryRange(input.start_ms, input.end_ms, requestType, [envelope]),
    "Running the aggregation",
  );
  return nameResult(toQueryResult(data, maxRows), aggregationNames([envelope]));
}

// ── metrics ─────────────────────────────────────────────────────────────

function metricFromRow(row: Record<string, unknown>, name?: string): SignozMetric {
  return {
    name: name ?? str(row.metricName ?? row.name),
    type: str(row.type).toLowerCase(),
    unit: str(row.unit),
    description: str(row.description),
    temporality: str(row.temporality).toLowerCase(),
    isMonotonic: row.isMonotonic === true,
  };
}

export async function listMetrics(
  api: SignozApi,
  input: { start_ms: number; end_ms: number; search?: string; limit?: number },
): Promise<SignozMetric[]> {
  const data = asRecord(
    await api.call(
      {
        method: "GET",
        path: "/api/v2/metrics",
        query: {
          start: Math.floor(input.start_ms),
          end: Math.floor(input.end_ms),
          limit: Math.min(Math.max(input.limit ?? 100, 1), 1000),
          searchText: input.search,
        },
      },
      "Listing metrics",
    ),
  );
  return asArray(data.metrics).map((entry) => metricFromRow(asRecord(entry)));
}

export async function metricMetadata(
  api: SignozApi,
  metricName: string,
): Promise<SignozMetric | null> {
  const data = await api.callOptional(
    { method: "GET", path: "/api/v2/metrics/metadata", query: { metricName } },
    "Reading metric metadata",
  );
  return data ? metricFromRow(asRecord(data), metricName) : null;
}

/** SigNoz's defaults for a metric type (the Metrics Explorer picks the same). */
export function metricDefaults(metric: SignozMetric | null): {
  timeAggregation?: string;
  spaceAggregation: string;
} {
  switch (metric?.type) {
    case "sum":
      return metric.isMonotonic
        ? { timeAggregation: "rate", spaceAggregation: "sum" }
        : { timeAggregation: "avg", spaceAggregation: "sum" };
    case "gauge":
      return { timeAggregation: "avg", spaceAggregation: "avg" };
    case "histogram":
    case "exponential_histogram":
      return { spaceAggregation: "p90" };
    default:
      return { timeAggregation: "avg", spaceAggregation: "avg" };
  }
}

export async function queryMetric(
  api: SignozApi,
  input: {
    metricName: string;
    start_ms: number;
    end_ms: number;
    timeAggregation?: string;
    spaceAggregation?: string;
    groupBy?: string[];
    filter?: string;
    step_s?: number;
    requestType?: string;
  },
  maxRows = 1000,
): Promise<{ metric: SignozMetric | null; result: SignozQueryResult & { truncated: boolean } }> {
  const metric = await metricMetadata(api, input.metricName);
  const defaults = metricDefaults(metric);
  const requestType = input.requestType === "scalar" ? "scalar" : "time_series";
  const step = input.step_s ?? defaultStep(input.start_ms, input.end_ms, 60);
  const timeAggregation = input.timeAggregation ?? defaults.timeAggregation;
  const envelope = builderQuery({
    signal: "metrics",
    stepInterval: step,
    filter: { expression: input.filter ?? "" },
    aggregations: [
      {
        metricName: input.metricName,
        ...(metric?.temporality && metric.temporality !== "unspecified"
          ? { temporality: metric.temporality }
          : {}),
        ...(timeAggregation ? { timeAggregation } : {}),
        spaceAggregation: input.spaceAggregation ?? defaults.spaceAggregation,
        ...(requestType === "scalar" ? { reduceTo: "avg" } : {}),
      },
    ],
    ...(input.groupBy?.length ? { groupBy: input.groupBy.map((name) => ({ name })) } : {}),
  });
  const data = await queryV5(
    api,
    queryRange(input.start_ms, input.end_ms, requestType, [envelope]),
    "Querying the metric",
  );
  return { metric, result: nameResult(toQueryResult(data, maxRows), aggregationNames([envelope])) };
}

// ── alerts ──────────────────────────────────────────────────────────────

export async function listAlerts(api: SignozApi): Promise<SignozAlert[]> {
  const data = await api.call({ method: "GET", path: "/api/v1/alerts" }, "Listing alerts");
  return asArray(data).map((entry) => {
    const alert = asRecord(entry);
    const labels = stringMap(alert.labels);
    const annotations = stringMap(alert.annotations);
    const ruleId = labels.ruleId ?? null;
    return {
      fingerprint: str(alert.fingerprint),
      name: labels.alertname ?? "",
      ruleId,
      severity: labels.severity ?? "",
      state: str(asRecord(alert.status).state),
      startsAt_ms: toMs(alert.startsAt),
      endsAt_ms: toMs(alert.endsAt),
      summary: annotations.summary ?? "",
      description: annotations.description ?? "",
      labels,
      webUrl: ruleId ? webUrl(api, "/alerts/overview", { ruleId }) : webUrl(api, "/alerts"),
    };
  });
}

function ruleFromRecord(api: SignozApi, rule: Record<string, unknown>): SignozAlertRule {
  const labels = stringMap(rule.labels);
  const id = str(rule.id);
  const disabled = rule.disabled === true;
  return {
    id,
    name: str(rule.alert ?? rule.name),
    description: str(rule.description),
    state: disabled ? "disabled" : str(rule.state) || "inactive",
    severity: labels.severity ?? "",
    disabled,
    alertType: str(rule.alertType),
    ruleType: str(rule.ruleType),
    labels,
    updatedAt_ms: toMs(rule.updatedAt ?? rule.updateAt),
    updatedBy: typeof rule.updatedBy === "string" ? rule.updatedBy : null,
    webUrl: webUrl(api, "/alerts/overview", { ruleId: id }),
  };
}

export async function listAlertRules(api: SignozApi): Promise<SignozAlertRule[]> {
  const rules: SignozAlertRule[] = [];
  const v3 = await api.callOptional(
    { method: "GET", path: "/api/v3/rules", query: { limit: 1000 } },
    "Listing alert rules",
  );
  const source =
    v3 ?? (await api.call({ method: "GET", path: "/api/v1/rules" }, "Listing alert rules"));
  for (const entry of asArray(asRecord(source).rules))
    rules.push(ruleFromRecord(api, asRecord(entry)));
  return rules;
}

export async function getAlertRule(
  api: SignozApi,
  id: string,
): Promise<{ rule: SignozAlertRule; definition: Record<string, unknown> }> {
  const v2 = await api.callOptional(
    { method: "GET", path: `/api/v2/rules/${encodeURIComponent(id)}` },
    "Reading the alert rule",
  );
  const data =
    v2 ??
    (await api.call(
      { method: "GET", path: `/api/v1/rules/${encodeURIComponent(id)}` },
      "Reading the alert rule",
    ));
  const definition = asRecord(data);
  return { rule: ruleFromRecord(api, definition), definition };
}

export async function alertHistory(
  api: SignozApi,
  input: { ruleId: string; start_ms: number; end_ms: number; limit?: number },
): Promise<SignozAlertHistoryEntry[]> {
  const data = asRecord(
    await api.call(
      {
        method: "GET",
        path: `/api/v2/rules/${encodeURIComponent(input.ruleId)}/history/timeline`,
        query: {
          start: Math.floor(input.start_ms),
          end: Math.floor(input.end_ms),
          limit: Math.min(Math.max(input.limit ?? 100, 1), 1000),
          order: "desc",
        },
      },
      "Reading alert history",
    ),
  );
  return asArray(data.items).map((entry) => {
    const item = asRecord(entry);
    const labels: Record<string, string> = {};
    for (const label of asArray(item.labels)) {
      const record = asRecord(label);
      const key = asRecord(record.key).name;
      if (typeof key === "string") labels[key] = stringify(record.value);
    }
    return {
      ruleId: str(item.ruleId),
      ruleName: str(item.ruleName),
      state: str(item.state),
      overallState: str(item.overallState),
      t_ms: num(item.unixMilli),
      value: typeof item.value === "number" ? item.value : null,
      labels,
    };
  });
}

export async function setAlertRuleDisabled(
  api: SignozApi,
  id: string,
  disabled: boolean,
): Promise<SignozAlertRule> {
  const { definition } = await getAlertRule(api, id);
  await api.call(
    {
      method: "PUT",
      path: `/api/v2/rules/${encodeURIComponent(id)}`,
      body: ruleUpdateBody(definition, { disabled }),
    },
    disabled ? "Disabling the alert rule" : "Enabling the alert rule",
  );
  return (await getAlertRule(api, id)).rule;
}

/** A GET rule body with server-owned fields removed, ready for PUT. */
export function ruleUpdateBody(
  definition: Record<string, unknown>,
  patch: Record<string, unknown> = {},
): Record<string, unknown> {
  const {
    id: _id,
    state: _state,
    createdAt: _c,
    updatedAt: _u,
    createdBy: _cb,
    updatedBy: _ub,
    ...rest
  } = definition;
  return { ...rest, ...patch };
}

// ── exceptions ──────────────────────────────────────────────────────────

export async function listExceptions(
  api: SignozApi,
  input: {
    start_ms: number;
    end_ms: number;
    service?: string;
    exceptionType?: string;
    limit?: number;
    offset?: number;
    orderBy?: string;
  },
): Promise<{ groups: SignozExceptionGroup[]; total: number | null }> {
  const body = {
    start: nsString(input.start_ms),
    end: nsString(input.end_ms),
    order: "descending",
    orderParam: input.orderBy ?? "lastSeen",
    limit: Math.min(Math.max(input.limit ?? 50, 1), 500),
    offset: Math.max(input.offset ?? 0, 0),
    exceptionType: input.exceptionType ?? "",
    serviceName: input.service ?? "",
    tags: [],
  };
  const [list, count] = await Promise.all([
    api.call({ method: "POST", path: "/api/v1/listErrors", body }, "Listing exceptions"),
    api
      .call(
        {
          method: "POST",
          path: "/api/v1/countErrors",
          body: {
            start: body.start,
            end: body.end,
            exceptionType: body.exceptionType,
            serviceName: body.serviceName,
            tags: [],
          },
        },
        "Counting exceptions",
      )
      .catch(() => null),
  ]);
  const groups = asArray(list).map((entry) => {
    const row = asRecord(entry);
    const lastSeen = str(row.lastSeen);
    const groupId = str(row.groupID);
    return {
      groupId,
      type: str(row.exceptionType),
      message: str(row.exceptionMessage),
      service: str(row.serviceName),
      count: num(row.exceptionCount),
      firstSeen_ms: toMs(row.firstSeen),
      lastSeen_ms: toMs(lastSeen),
      lastSeenNs: lastSeen ? isoToNanos(lastSeen) : "0",
      webUrl: webUrl(api, "/error-detail", {
        groupId,
        timestamp: lastSeen ? isoToNanos(lastSeen) : "0",
      }),
    };
  });
  return { groups, total: typeof count === "number" ? count : null };
}

export async function getException(
  api: SignozApi,
  groupId: string,
  timestampNs: string,
): Promise<SignozExceptionDetail | null> {
  let data: unknown;
  try {
    data = await api.call(
      {
        method: "GET",
        path: "/api/v1/errorFromGroupID",
        query: { groupID: groupId, timestamp: timestampNs },
      },
      "Reading the exception",
    );
  } catch (error) {
    if (error instanceof SignozError && error.code === "not_found") return null;
    throw error;
  }
  const row = asRecord(data);
  return {
    errorId: str(row.errorId),
    groupId: str(row.groupID) || groupId,
    type: str(row.exceptionType),
    message: str(row.exceptionMessage),
    stacktrace: str(row.exceptionStacktrace),
    escaped: row.exceptionEscaped === true,
    service: str(row.serviceName),
    traceId: str(row.traceID),
    spanId: str(row.spanID),
    timestamp_ms: toMs(row.timestamp),
    webUrl: webUrl(api, "/error-detail", { groupId, timestamp: timestampNs }),
  };
}

// ── fields ──────────────────────────────────────────────────────────────

export async function fieldKeys(
  api: SignozApi,
  input: {
    signal: string;
    search?: string;
    fieldContext?: string;
    metricName?: string;
    limit?: number;
  },
): Promise<{ keys: SignozFieldKey[]; complete: boolean }> {
  const data = asRecord(
    await api.call(
      {
        method: "GET",
        path: "/api/v1/fields/keys",
        query: {
          signal: input.signal,
          searchText: input.search,
          fieldContext: input.fieldContext,
          metricName: input.metricName,
          limit: Math.min(Math.max(input.limit ?? 50, 1), 1000),
        },
      },
      "Listing field keys",
    ),
  );
  const keys: SignozFieldKey[] = [];
  for (const variants of Object.values(asRecord(data.keys))) {
    for (const entry of asArray(variants)) {
      const key = asRecord(entry);
      keys.push({
        name: str(key.name),
        signal: str(key.signal) || input.signal,
        fieldContext: str(key.fieldContext),
        fieldDataType: str(key.fieldDataType),
      });
    }
  }
  return { keys, complete: data.complete !== false };
}

export async function fieldValues(
  api: SignozApi,
  input: { signal: string; name: string; search?: string; metricName?: string; limit?: number },
): Promise<{ values: string[]; complete: boolean }> {
  const data = asRecord(
    await api.call(
      {
        method: "GET",
        path: "/api/v1/fields/values",
        query: {
          signal: input.signal,
          name: input.name,
          searchText: input.search,
          metricName: input.metricName,
          limit: Math.min(Math.max(input.limit ?? 50, 1), 1000),
        },
      },
      "Listing field values",
    ),
  );
  const values = asRecord(data.values);
  const out: string[] = [];
  for (const list of Object.values(values))
    for (const value of asArray(list)) out.push(stringify(value));
  return { values: [...new Set(out)], complete: data.complete !== false };
}
