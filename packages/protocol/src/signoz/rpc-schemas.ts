import { z } from "zod";

// Wire schemas for the SigNoz built-in (spec 43, ADR-0069). Names follow docs/rpc-namespacing.md:
// `signoz.<noun>.<verb>.request|response`; pushes have no direction suffix. The contract is
// documented for the cockpit in docs/signoz.md.
//
// Every DTO is an allowlist the daemon fills field by field from SigNoz responses. Access tokens,
// refresh tokens and API keys travel only inbound (sign-in and save requests) and never appear
// on a response or push. Status, role, kind and error-code fields are plain strings so a newer
// daemon can add a value without breaking older apps; the documented values are listed next to
// each field. Timestamps are epoch milliseconds (`_ms`) unless the name says otherwise.

// ── shared ──────────────────────────────────────────────────────────────

/**
 * Error codes the UI branches on: `no_connection`, `not_found`, `invalid_input`,
 * `sign_in_again` (browser session expired), `unauthorized` (API key rejected), `forbidden`
 * (the SigNoz role does not allow it), `read_only` (write needs Editor/Admin), `unreachable`,
 * `unsupported` (the SigNoz version lacks the API), `signoz_error`.
 */
const errorFields = {
  requestId: z.string(),
  error: z.string().nullable(),
  errorCode: z.string().nullable(),
};

function request<T extends string, S extends z.ZodRawShape>(type: T, shape: S) {
  return z.object({ type: z.literal(type), requestId: z.string(), ...shape });
}

function response<T extends string, S extends z.ZodRawShape>(type: T, shape: S) {
  return z.object({ type: z.literal(type), payload: z.object({ ...errorFields, ...shape }) });
}

/** Omitted or null: the host's Default connection. */
const connectionField = { connectionId: z.string().nullable().optional() };
const rangeFields = { start_ms: z.number(), end_ms: z.number() };

export const SignozStringMapSchema = z.record(z.string(), z.string());

// ── connections ─────────────────────────────────────────────────────────

export const SignozConnectionSchema = z.object({
  id: z.string(), // `sgz_…`
  name: z.string(),
  /** Base URL without a trailing slash, including any base path (`https://host/signoz`). */
  url: z.string(),
  /** `browser` (Sign in with browser) or `api_key`. */
  authMethod: z.string(),
  /** `viewer` | `editor` | `admin`; null until the first successful check. */
  role: z.string().nullable(),
  /** Editor or Admin: write actions are offered (always behind a permission card for agents). */
  canWrite: z.boolean(),
  /**
   * `connected` | `sign_in_again` (browser session expired or never signed in) |
   * `unauthorized` (API key rejected) | `unreachable` (network/TLS/5xx) | `checking`.
   */
  status: z.string(),
  isDefault: z.boolean(),
  /** Email of the signed-in user, or the service account name for an API key. */
  identity: z.string().nullable(),
  /** SigNoz version from `/api/v1/version`. */
  version: z.string().nullable(),
  lastError: z.string().nullable(),
  lastCheckedAt_ms: z.number().nullable(),
  createdAt_ms: z.number(),
});
export type SignozConnection = z.infer<typeof SignozConnectionSchema>;

export const SignozConnectionInputSchema = z.object({
  /** Empty on create; the daemon assigns `sgz_…`. */
  id: z.string(),
  name: z.string().min(1),
  url: z.string().min(1),
  authMethod: z.string(),
  /** `api_key` only: undefined keeps the stored key, a string replaces it. */
  apiKey: z.string().optional(),
});
export type SignozConnectionInput = z.infer<typeof SignozConnectionInputSchema>;

// ── query results ───────────────────────────────────────────────────────

export const SignozPointSchema = z.object({ t_ms: z.number(), v: z.number().nullable() });
export const SignozSeriesSchema = z.object({
  /** Legend text: group values joined with ", ", or the aggregation when there is no group. */
  label: z.string(),
  labels: SignozStringMapSchema,
  /** Index of the aggregation within its query. */
  aggregation: z.number(),
  /** Query name (`A`, `F1`, …) the series belongs to. */
  query: z.string(),
  /** Sorted by time. */
  points: z.array(SignozPointSchema),
});
export type SignozSeries = z.infer<typeof SignozSeriesSchema>;

export const SignozColumnSchema = z.object({
  name: z.string(),
  /** `group` | `aggregation` | `field`. */
  kind: z.string(),
  query: z.string(),
});

export const SignozQueryResultSchema = z.object({
  /** `time_series` | `scalar` | `raw` | `empty`. */
  kind: z.string(),
  series: z.array(SignozSeriesSchema),
  /** `scalar`: one column per group key and aggregation. `raw`: the row fields. */
  columns: z.array(SignozColumnSchema),
  /** `scalar`: values in column order. */
  rows: z.array(z.array(z.union([z.string(), z.number(), z.null()]))),
  /** `raw`: one map per row, values stringified. */
  records: z.array(SignozStringMapSchema),
  step_s: z.number().nullable(),
  warnings: z.array(z.string()),
});
export type SignozQueryResult = z.infer<typeof SignozQueryResultSchema>;

// ── services ────────────────────────────────────────────────────────────

export const SignozServiceRowSchema = z.object({
  name: z.string(),
  p99_ms: z.number(),
  avg_ms: z.number(),
  calls: z.number(),
  /** Requests per second over the whole window. */
  callRate: z.number(),
  errors: z.number(),
  /** Percent (0.5 = 0.5 %). */
  errorRate: z.number(),
  fourXXRate: z.number(),
  webUrl: z.string(),
});
export type SignozServiceRow = z.infer<typeof SignozServiceRowSchema>;

export const SignozOperationRowSchema = z.object({
  name: z.string(),
  p50_ms: z.number(),
  p95_ms: z.number(),
  p99_ms: z.number(),
  calls: z.number(),
  errors: z.number(),
});
export type SignozOperationRow = z.infer<typeof SignozOperationRowSchema>;

// ── traces ──────────────────────────────────────────────────────────────

export const SignozTraceRowSchema = z.object({
  traceId: z.string(),
  /** Root span start; null when the root span is outside the window. */
  timestamp_ms: z.number().nullable(),
  rootService: z.string(),
  rootName: z.string(),
  duration_ms: z.number(),
  spanCount: z.number(),
  errorCount: z.number(),
  webUrl: z.string(),
});
export type SignozTraceRow = z.infer<typeof SignozTraceRowSchema>;

export const SignozSpanEventSchema = z.object({
  name: z.string(),
  t_ms: z.number(),
  attributes: SignozStringMapSchema,
});

export const SignozSpanSchema = z.object({
  spanId: z.string(),
  parentSpanId: z.string().nullable(),
  /** Depth in the tree (root 0); spans are listed depth-first, children by start time. */
  depth: z.number(),
  name: z.string(),
  service: z.string(),
  /** `Server` | `Client` | `Internal` | `Producer` | `Consumer` | `Unspecified`. */
  kind: z.string(),
  start_ms: z.number(),
  duration_ms: z.number(),
  hasError: z.boolean(),
  /** `Ok` | `Error` | `Unset`. */
  statusCode: z.string(),
  statusMessage: z.string(),
  attributes: SignozStringMapSchema,
  resource: SignozStringMapSchema,
  events: z.array(SignozSpanEventSchema),
});
export type SignozSpan = z.infer<typeof SignozSpanSchema>;

export const SignozTraceDetailSchema = z.object({
  traceId: z.string(),
  start_ms: z.number(),
  end_ms: z.number(),
  duration_ms: z.number(),
  services: z.array(z.string()),
  spanCount: z.number(),
  errorCount: z.number(),
  spans: z.array(SignozSpanSchema),
  /** More spans exist than `maxSpans`. */
  truncated: z.boolean(),
  webUrl: z.string(),
});
export type SignozTraceDetail = z.infer<typeof SignozTraceDetailSchema>;

// ── logs ────────────────────────────────────────────────────────────────

export const SignozLogRowSchema = z.object({
  id: z.string(),
  timestamp_ms: z.number(),
  /** Nanosecond timestamp as a decimal string (cursor for live tail and exact ordering). */
  timestampNs: z.string(),
  severity: z.string(),
  severityNumber: z.number(),
  body: z.string(),
  service: z.string(),
  traceId: z.string(),
  spanId: z.string(),
  attributes: SignozStringMapSchema,
  resources: SignozStringMapSchema,
});
export type SignozLogRow = z.infer<typeof SignozLogRowSchema>;

// ── metrics ─────────────────────────────────────────────────────────────

export const SignozMetricSchema = z.object({
  name: z.string(),
  /** `sum` | `gauge` | `histogram` | `exponential_histogram` | `summary`. */
  type: z.string(),
  unit: z.string(),
  description: z.string(),
  temporality: z.string(),
  isMonotonic: z.boolean(),
});
export type SignozMetric = z.infer<typeof SignozMetricSchema>;

// ── dashboards ──────────────────────────────────────────────────────────

export const SignozDashboardSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  /** `key:value` (or the bare key). */
  tags: z.array(z.string()),
  locked: z.boolean(),
  /** `user` | `system` | …; only `user` dashboards are editable. */
  source: z.string(),
  updatedAt_ms: z.number().nullable(),
  updatedBy: z.string().nullable(),
  webUrl: z.string(),
});
export type SignozDashboardSummary = z.infer<typeof SignozDashboardSummarySchema>;

export const SignozDashboardVariableSchema = z.object({
  name: z.string(),
  label: z.string(),
  /** `dynamic` (values from a field) | `custom` | `text` | `query` | `unsupported`. */
  kind: z.string(),
  multi: z.boolean(),
  /** `dynamic`: read values with `signoz.fields.values.request`. */
  signal: z.string().nullable(),
  attribute: z.string().nullable(),
  /** `custom`: the fixed values. */
  options: z.array(z.string()),
  defaultValue: z.array(z.string()),
});
export type SignozDashboardVariable = z.infer<typeof SignozDashboardVariableSchema>;

export const SignozPanelSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  /**
   * `time_series` | `bar` | `value` | `table` | `list` | `pie` | `histogram` | `text` |
   * `unsupported` (render "Open in SigNoz").
   */
  kind: z.string(),
  /** The SigNoz panel plugin, e.g. `signoz/TimeSeriesPanel`. */
  pluginKind: z.string(),
  /** Y-axis / value unit (`ns`, `ms`, `percent`, `bytes`, …) or empty. */
  unit: z.string(),
  /** `text` panels: the Markdown body. */
  text: z.string().nullable(),
  /** 12-column grid. */
  layout: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }),
  /** Signals the panel's queries read. */
  signals: z.array(z.string()),
  /** The daemon can run this panel's queries (`signoz.dashboard.panel.query.request`). */
  queryable: z.boolean(),
});
export type SignozPanel = z.infer<typeof SignozPanelSchema>;

export const SignozDashboardSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  tags: z.array(z.string()),
  locked: z.boolean(),
  source: z.string(),
  variables: z.array(SignozDashboardVariableSchema),
  panels: z.array(SignozPanelSchema),
  webUrl: z.string(),
});
export type SignozDashboard = z.infer<typeof SignozDashboardSchema>;

// ── alerts ──────────────────────────────────────────────────────────────

export const SignozAlertSchema = z.object({
  fingerprint: z.string(),
  name: z.string(),
  ruleId: z.string().nullable(),
  severity: z.string(),
  /** Alertmanager state: `active` | `suppressed` | `unprocessed`. */
  state: z.string(),
  startsAt_ms: z.number().nullable(),
  endsAt_ms: z.number().nullable(),
  summary: z.string(),
  description: z.string(),
  labels: SignozStringMapSchema,
  webUrl: z.string(),
});
export type SignozAlert = z.infer<typeof SignozAlertSchema>;

export const SignozAlertRuleSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  /** `firing` | `pending` | `inactive` | `nodata` | `disabled` | …. */
  state: z.string(),
  severity: z.string(),
  disabled: z.boolean(),
  alertType: z.string(),
  ruleType: z.string(),
  labels: SignozStringMapSchema,
  updatedAt_ms: z.number().nullable(),
  updatedBy: z.string().nullable(),
  webUrl: z.string(),
});
export type SignozAlertRule = z.infer<typeof SignozAlertRuleSchema>;

export const SignozAlertHistoryEntrySchema = z.object({
  ruleId: z.string(),
  ruleName: z.string(),
  state: z.string(),
  overallState: z.string(),
  t_ms: z.number(),
  value: z.number().nullable(),
  labels: SignozStringMapSchema,
});
export type SignozAlertHistoryEntry = z.infer<typeof SignozAlertHistoryEntrySchema>;

// ── exceptions ──────────────────────────────────────────────────────────

export const SignozExceptionGroupSchema = z.object({
  groupId: z.string(),
  type: z.string(),
  message: z.string(),
  service: z.string(),
  count: z.number(),
  firstSeen_ms: z.number().nullable(),
  lastSeen_ms: z.number().nullable(),
  /** Exact last-seen time in nanoseconds; pass it to `signoz.exception.get.request`. */
  lastSeenNs: z.string(),
  webUrl: z.string(),
});
export type SignozExceptionGroup = z.infer<typeof SignozExceptionGroupSchema>;

export const SignozExceptionDetailSchema = z.object({
  errorId: z.string(),
  groupId: z.string(),
  type: z.string(),
  message: z.string(),
  stacktrace: z.string(),
  escaped: z.boolean(),
  service: z.string(),
  traceId: z.string(),
  spanId: z.string(),
  timestamp_ms: z.number().nullable(),
  webUrl: z.string(),
});
export type SignozExceptionDetail = z.infer<typeof SignozExceptionDetailSchema>;

// ── fields ──────────────────────────────────────────────────────────────

export const SignozFieldKeySchema = z.object({
  name: z.string(),
  signal: z.string(),
  /** `resource` | `attribute` | `span` | `log` | `scope` | …. */
  fieldContext: z.string(),
  fieldDataType: z.string(),
});
export type SignozFieldKey = z.infer<typeof SignozFieldKeySchema>;

// ── requests / responses ────────────────────────────────────────────────

const connectionsPayload = {
  connections: z.array(SignozConnectionSchema),
  defaultId: z.string().nullable(),
};

export const SignozConnectionsListRequestSchema = request("signoz.connections.list.request", {});
export const SignozConnectionsListResponseSchema = response(
  "signoz.connections.list.response",
  connectionsPayload,
);
/** Creates or updates; an `api_key` connection is checked before the response. */
export const SignozConnectionsSaveRequestSchema = request("signoz.connections.save.request", {
  connection: SignozConnectionInputSchema,
});
export const SignozConnectionsSaveResponseSchema = response("signoz.connections.save.response", {
  connection: SignozConnectionSchema.nullable(),
});
export const SignozConnectionsDeleteRequestSchema = request("signoz.connections.delete.request", {
  id: z.string(),
});
export const SignozConnectionsDeleteResponseSchema = response(
  "signoz.connections.delete.response",
  {},
);
export const SignozConnectionsSetDefaultRequestSchema = request(
  "signoz.connections.set_default.request",
  { id: z.string() },
);
export const SignozConnectionsSetDefaultResponseSchema = response(
  "signoz.connections.set_default.response",
  {},
);
/** Re-reads version, identity and role (refreshing the session if needed). */
export const SignozConnectionsCheckRequestSchema = request("signoz.connections.check.request", {
  id: z.string(),
});
export const SignozConnectionsCheckResponseSchema = response("signoz.connections.check.response", {
  connection: SignozConnectionSchema.nullable(),
});
/**
 * Desktop "Sign in with browser" result: the pair the SigNoz web app stored after login. The
 * daemon verifies it with `/api/v2/users/me` before storing it.
 */
export const SignozAuthBrowserCompleteRequestSchema = request(
  "signoz.auth.browser_complete.request",
  { id: z.string(), accessToken: z.string().min(1), refreshToken: z.string().min(1) },
);
export const SignozAuthBrowserCompleteResponseSchema = response(
  "signoz.auth.browser_complete.response",
  { connection: SignozConnectionSchema.nullable() },
);
/** Ends the SigNoz session (best effort) and forgets its tokens; status becomes `sign_in_again`. */
export const SignozAuthSignOutRequestSchema = request("signoz.auth.sign_out.request", {
  id: z.string(),
});
export const SignozAuthSignOutResponseSchema = response("signoz.auth.sign_out.response", {
  connection: SignozConnectionSchema.nullable(),
});

export const SignozServicesListRequestSchema = request("signoz.services.list.request", {
  ...connectionField,
  ...rangeFields,
});
export const SignozServicesListResponseSchema = response("signoz.services.list.response", {
  services: z.array(SignozServiceRowSchema),
});
/** Latency p50/p90/p99 (ms), throughput (ops/s) and error rate (%) series of entry spans. */
export const SignozServiceOverviewRequestSchema = request("signoz.service.overview.request", {
  ...connectionField,
  ...rangeFields,
  service: z.string().min(1),
  step_s: z.number().optional(),
});
export const SignozServiceOverviewResponseSchema = response("signoz.service.overview.response", {
  latency: z.array(SignozSeriesSchema),
  throughput: z.array(SignozSeriesSchema),
  errorRate: z.array(SignozSeriesSchema),
  step_s: z.number().nullable(),
});
export const SignozServiceOperationsRequestSchema = request("signoz.service.operations.request", {
  ...connectionField,
  ...rangeFields,
  service: z.string().min(1),
});
export const SignozServiceOperationsResponseSchema = response(
  "signoz.service.operations.response",
  { operations: z.array(SignozOperationRowSchema) },
);

export const SignozTracesSearchRequestSchema = request("signoz.traces.search.request", {
  ...connectionField,
  ...rangeFields,
  service: z.string().optional(),
  operation: z.string().optional(),
  /** `error` | `ok` | `any` (default). */
  status: z.string().optional(),
  minDuration_ms: z.number().optional(),
  maxDuration_ms: z.number().optional(),
  /** Extra SigNoz filter expression, ANDed with the fields above. */
  filter: z.string().optional(),
  limit: z.number().int().optional(),
  offset: z.number().int().optional(),
});
export const SignozTracesSearchResponseSchema = response("signoz.traces.search.response", {
  traces: z.array(SignozTraceRowSchema),
  nextOffset: z.number().nullable(),
});
export const SignozTraceGetRequestSchema = request("signoz.trace.get.request", {
  ...connectionField,
  traceId: z.string().min(1),
  /** Default 2000, at most 10000. */
  maxSpans: z.number().int().optional(),
});
export const SignozTraceGetResponseSchema = response("signoz.trace.get.response", {
  trace: SignozTraceDetailSchema.nullable(),
});

export const SignozLogsSearchRequestSchema = request("signoz.logs.search.request", {
  ...connectionField,
  ...rangeFields,
  filter: z.string().optional(),
  limit: z.number().int().optional(),
  offset: z.number().int().optional(),
  /** `desc` (default) | `asc`. */
  order: z.string().optional(),
});
export const SignozLogsSearchResponseSchema = response("signoz.logs.search.response", {
  logs: z.array(SignozLogRowSchema),
  nextOffset: z.number().nullable(),
});
/** Live tail: the daemon polls every 2 s and pushes `signoz.logs.tail.batch`. */
export const SignozLogsTailSubscribeRequestSchema = request("signoz.logs.tail.subscribe.request", {
  ...connectionField,
  filter: z.string().optional(),
});
export const SignozLogsTailSubscribeResponseSchema = response(
  "signoz.logs.tail.subscribe.response",
  { subscriptionId: z.string().nullable() },
);
export const SignozLogsTailUnsubscribeRequestSchema = request(
  "signoz.logs.tail.unsubscribe.request",
  { subscriptionId: z.string() },
);
export const SignozLogsTailUnsubscribeResponseSchema = response(
  "signoz.logs.tail.unsubscribe.response",
  {},
);

/** Aggregations over spans or logs (`count()`, `p99(duration_nano)`, `avg(field)`, …). */
export const SignozQueryAggregateRequestSchema = request("signoz.query.aggregate.request", {
  ...connectionField,
  ...rangeFields,
  /** `traces` | `logs`. */
  signal: z.string(),
  aggregations: z.array(z.string()).min(1),
  filter: z.string().optional(),
  groupBy: z.array(z.string()).optional(),
  /** `time_series` (default) | `scalar`. */
  requestType: z.string().optional(),
  step_s: z.number().optional(),
  limit: z.number().int().optional(),
  /** Order key (an aggregation expression or group key) and `asc`/`desc`. */
  orderBy: z.string().optional(),
  orderDirection: z.string().optional(),
});
export const SignozQueryAggregateResponseSchema = response("signoz.query.aggregate.response", {
  result: SignozQueryResultSchema.nullable(),
});

export const SignozMetricsListRequestSchema = request("signoz.metrics.list.request", {
  ...connectionField,
  ...rangeFields,
  search: z.string().optional(),
  limit: z.number().int().optional(),
});
export const SignozMetricsListResponseSchema = response("signoz.metrics.list.response", {
  metrics: z.array(SignozMetricSchema),
});
/** Defaults from the metric type: sums → rate/sum, gauges → avg/avg, histograms → p90. */
export const SignozMetricsQueryRequestSchema = request("signoz.metrics.query.request", {
  ...connectionField,
  ...rangeFields,
  metricName: z.string().min(1),
  timeAggregation: z.string().optional(),
  spaceAggregation: z.string().optional(),
  groupBy: z.array(z.string()).optional(),
  filter: z.string().optional(),
  step_s: z.number().optional(),
  /** `time_series` (default) | `scalar`. */
  requestType: z.string().optional(),
});
export const SignozMetricsQueryResponseSchema = response("signoz.metrics.query.response", {
  metric: SignozMetricSchema.nullable(),
  result: SignozQueryResultSchema.nullable(),
});

export const SignozDashboardsListRequestSchema = request("signoz.dashboards.list.request", {
  ...connectionField,
  search: z.string().optional(),
  limit: z.number().int().optional(),
  offset: z.number().int().optional(),
});
export const SignozDashboardsListResponseSchema = response("signoz.dashboards.list.response", {
  dashboards: z.array(SignozDashboardSummarySchema),
  total: z.number(),
});
export const SignozDashboardGetRequestSchema = request("signoz.dashboard.get.request", {
  ...connectionField,
  id: z.string().min(1),
});
export const SignozDashboardGetResponseSchema = response("signoz.dashboard.get.response", {
  dashboard: SignozDashboardSchema.nullable(),
});
/** Runs one panel's queries in the daemon with the given variable values. */
export const SignozDashboardPanelQueryRequestSchema = request(
  "signoz.dashboard.panel.query.request",
  {
    ...connectionField,
    ...rangeFields,
    dashboardId: z.string().min(1),
    panelId: z.string().min(1),
    variables: z.record(z.string(), z.array(z.string())).optional(),
  },
);
export const SignozDashboardPanelQueryResponseSchema = response(
  "signoz.dashboard.panel.query.response",
  { panelId: z.string(), result: SignozQueryResultSchema.nullable() },
);

export const SignozAlertsListRequestSchema = request("signoz.alerts.list.request", {
  ...connectionField,
});
export const SignozAlertsListResponseSchema = response("signoz.alerts.list.response", {
  alerts: z.array(SignozAlertSchema),
});
export const SignozAlertRulesListRequestSchema = request("signoz.alert_rules.list.request", {
  ...connectionField,
});
export const SignozAlertRulesListResponseSchema = response("signoz.alert_rules.list.response", {
  rules: z.array(SignozAlertRuleSchema),
});
export const SignozAlertRuleGetRequestSchema = request("signoz.alert_rule.get.request", {
  ...connectionField,
  id: z.string().min(1),
});
export const SignozAlertRuleGetResponseSchema = response("signoz.alert_rule.get.response", {
  rule: SignozAlertRuleSchema.nullable(),
  /** The rule as SigNoz stores it (JSON text), for display. */
  definitionJson: z.string().nullable(),
});
export const SignozAlertHistoryRequestSchema = request("signoz.alert.history.request", {
  ...connectionField,
  ...rangeFields,
  ruleId: z.string().min(1),
  limit: z.number().int().optional(),
});
export const SignozAlertHistoryResponseSchema = response("signoz.alert.history.response", {
  entries: z.array(SignozAlertHistoryEntrySchema),
});
/** Editor/Admin only (`read_only` otherwise). */
export const SignozAlertRuleSetDisabledRequestSchema = request(
  "signoz.alert_rule.set_disabled.request",
  { ...connectionField, id: z.string().min(1), disabled: z.boolean() },
);
export const SignozAlertRuleSetDisabledResponseSchema = response(
  "signoz.alert_rule.set_disabled.response",
  { rule: SignozAlertRuleSchema.nullable() },
);

export const SignozExceptionsListRequestSchema = request("signoz.exceptions.list.request", {
  ...connectionField,
  ...rangeFields,
  service: z.string().optional(),
  exceptionType: z.string().optional(),
  limit: z.number().int().optional(),
  offset: z.number().int().optional(),
  /** `lastSeen` (default) | `firstSeen` | `exceptionCount` | `serviceName` | `exceptionType`. */
  orderBy: z.string().optional(),
});
export const SignozExceptionsListResponseSchema = response("signoz.exceptions.list.response", {
  groups: z.array(SignozExceptionGroupSchema),
  total: z.number().nullable(),
});
export const SignozExceptionGetRequestSchema = request("signoz.exception.get.request", {
  ...connectionField,
  groupId: z.string().min(1),
  /** `lastSeenNs` from the list row. */
  timestampNs: z.string().min(1),
});
export const SignozExceptionGetResponseSchema = response("signoz.exception.get.response", {
  exception: SignozExceptionDetailSchema.nullable(),
});

export const SignozFieldsKeysRequestSchema = request("signoz.fields.keys.request", {
  ...connectionField,
  /** `traces` | `logs` | `metrics`. */
  signal: z.string(),
  search: z.string().optional(),
  fieldContext: z.string().optional(),
  metricName: z.string().optional(),
  limit: z.number().int().optional(),
});
export const SignozFieldsKeysResponseSchema = response("signoz.fields.keys.response", {
  keys: z.array(SignozFieldKeySchema),
  complete: z.boolean(),
});
export const SignozFieldsValuesRequestSchema = request("signoz.fields.values.request", {
  ...connectionField,
  signal: z.string(),
  name: z.string().min(1),
  search: z.string().optional(),
  metricName: z.string().optional(),
  limit: z.number().int().optional(),
});
export const SignozFieldsValuesResponseSchema = response("signoz.fields.values.response", {
  values: z.array(z.string()),
  complete: z.boolean(),
});

// ── pushes ──────────────────────────────────────────────────────────────

export const SignozConnectionsChangedSchema = z.object({
  type: z.literal("signoz.connections.changed"),
  payload: z.object(connectionsPayload),
});
export const SignozLogsTailBatchSchema = z.object({
  type: z.literal("signoz.logs.tail.batch"),
  payload: z.object({
    subscriptionId: z.string(),
    /** Oldest first. */
    logs: z.array(SignozLogRowSchema),
    error: z.string().nullable(),
    errorCode: z.string().nullable(),
  }),
});

export const SignozRequestSchemas = [
  SignozConnectionsListRequestSchema,
  SignozConnectionsSaveRequestSchema,
  SignozConnectionsDeleteRequestSchema,
  SignozConnectionsSetDefaultRequestSchema,
  SignozConnectionsCheckRequestSchema,
  SignozAuthBrowserCompleteRequestSchema,
  SignozAuthSignOutRequestSchema,
  SignozServicesListRequestSchema,
  SignozServiceOverviewRequestSchema,
  SignozServiceOperationsRequestSchema,
  SignozTracesSearchRequestSchema,
  SignozTraceGetRequestSchema,
  SignozLogsSearchRequestSchema,
  SignozLogsTailSubscribeRequestSchema,
  SignozLogsTailUnsubscribeRequestSchema,
  SignozQueryAggregateRequestSchema,
  SignozMetricsListRequestSchema,
  SignozMetricsQueryRequestSchema,
  SignozDashboardsListRequestSchema,
  SignozDashboardGetRequestSchema,
  SignozDashboardPanelQueryRequestSchema,
  SignozAlertsListRequestSchema,
  SignozAlertRulesListRequestSchema,
  SignozAlertRuleGetRequestSchema,
  SignozAlertHistoryRequestSchema,
  SignozAlertRuleSetDisabledRequestSchema,
  SignozExceptionsListRequestSchema,
  SignozExceptionGetRequestSchema,
  SignozFieldsKeysRequestSchema,
  SignozFieldsValuesRequestSchema,
] as const;

export const SignozResponseSchemas = [
  SignozConnectionsListResponseSchema,
  SignozConnectionsSaveResponseSchema,
  SignozConnectionsDeleteResponseSchema,
  SignozConnectionsSetDefaultResponseSchema,
  SignozConnectionsCheckResponseSchema,
  SignozAuthBrowserCompleteResponseSchema,
  SignozAuthSignOutResponseSchema,
  SignozServicesListResponseSchema,
  SignozServiceOverviewResponseSchema,
  SignozServiceOperationsResponseSchema,
  SignozTracesSearchResponseSchema,
  SignozTraceGetResponseSchema,
  SignozLogsSearchResponseSchema,
  SignozLogsTailSubscribeResponseSchema,
  SignozLogsTailUnsubscribeResponseSchema,
  SignozQueryAggregateResponseSchema,
  SignozMetricsListResponseSchema,
  SignozMetricsQueryResponseSchema,
  SignozDashboardsListResponseSchema,
  SignozDashboardGetResponseSchema,
  SignozDashboardPanelQueryResponseSchema,
  SignozAlertsListResponseSchema,
  SignozAlertRulesListResponseSchema,
  SignozAlertRuleGetResponseSchema,
  SignozAlertHistoryResponseSchema,
  SignozAlertRuleSetDisabledResponseSchema,
  SignozExceptionsListResponseSchema,
  SignozExceptionGetResponseSchema,
  SignozFieldsKeysResponseSchema,
  SignozFieldsValuesResponseSchema,
] as const;

export const SignozPushSchemas = [
  SignozConnectionsChangedSchema,
  SignozLogsTailBatchSchema,
] as const;

export const SIGNOZ_REQUEST_TYPES = SignozRequestSchemas.map(
  (schema) => schema.shape.type.value,
) as readonly SignozRequest["type"][];

/** Requests that change SigNoz or the stored connections (`daemon.manage`). */
export const SIGNOZ_MANAGE_REQUEST_TYPES = [
  "signoz.connections.save.request",
  "signoz.connections.delete.request",
  "signoz.connections.set_default.request",
  "signoz.auth.browser_complete.request",
  "signoz.auth.sign_out.request",
  "signoz.alert_rule.set_disabled.request",
] as const satisfies readonly SignozRequest["type"][];

export type SignozRequest = z.infer<(typeof SignozRequestSchemas)[number]>;
export type SignozResponse = z.infer<(typeof SignozResponseSchemas)[number]>;
export type SignozPush = z.infer<(typeof SignozPushSchemas)[number]>;
