import { z } from "zod";
import type { SignozSpan } from "@jagentdesk/protocol/signoz/rpc-schemas";
import type {
  AgentPermissionResponse,
  JAgentDeskToolDefinition,
  JAgentDeskToolResult,
} from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import { getDashboard, listDashboards } from "./dashboards.js";
import { SignozError } from "./errors.js";
import * as ops from "./ops.js";
import { requireWrite, type ResolvedConnection, type SignozService } from "./service.js";

// signoz_* agent tools (spec 43.2, ADR-0069 §3–4). Reads run without asking. Writes exist only
// in the catalog of an agent launched while some connection is Editor/Admin, check that the
// target connection is, and always raise the JAgentDesk permission card first. Results are
// compact JSON capped at 200 rows / 100 spans with `truncated` and a hint to narrow the query.
// Tokens and keys never reach a result; errors carry SigNoz's message only.

export const MAX_ROWS = 200;
export const MAX_SPANS = 100;

export const SIGNOZ_READ_TOOL_NAMES = [
  "signoz_list_services",
  "signoz_service_operations",
  "signoz_search_traces",
  "signoz_get_trace",
  "signoz_aggregate_traces",
  "signoz_search_logs",
  "signoz_aggregate_logs",
  "signoz_list_metrics",
  "signoz_query_metrics",
  "signoz_list_dashboards",
  "signoz_get_dashboard",
  "signoz_list_alerts",
  "signoz_alert_history",
  "signoz_list_exceptions",
  "signoz_field_keys",
  "signoz_field_values",
] as const;

export const SIGNOZ_WRITE_TOOL_NAMES = [
  "signoz_create_dashboard",
  "signoz_update_dashboard",
  "signoz_create_alert",
  "signoz_update_alert",
  "signoz_set_alert_disabled",
] as const;

export interface SignozToolPermissionRequest {
  name: string;
  kind: "tool";
  title: string;
  description: string;
  input: Record<string, unknown>;
}

export interface SignozAgentToolDependencies {
  service: SignozService;
  callerAgentId: string | null;
  requestPermission: (
    agentId: string,
    request: SignozToolPermissionRequest,
  ) => Promise<AgentPermissionResponse>;
  /** Include the write group (some connection is Editor/Admin when the catalog was built). */
  includeWrites: boolean;
  now?: () => number;
}

/** Launch instruction while the host has SigNoz connections (spec 43.2). */
export function signozAgentInstruction(
  connections: readonly { name: string; url: string; role: string | null; isDefault: boolean }[],
): string {
  const list = connections
    .map(
      (connection) =>
        `${connection.name} (${connection.url}, ${connection.role ?? "role unknown"}${connection.isDefault ? ", default" : ""})`,
    )
    .join("; ");
  return [
    `SigNoz: JAgentDesk is connected to ${list}.`,
    "For traces, logs, metrics, dashboards, alerts and exceptions on these instances use the JAgentDesk `signoz_*` tools (for example `signoz_search_traces` then `signoz_get_trace`); if your tools are deferred, find them with tool search first.",
    "Do not use another SigNoz MCP server or connector for these instances. Pass `connection` to use a connection other than the default.",
  ].join(" ");
}

class ToolFailure extends Error {}

const connectionInput = z
  .string()
  .optional()
  .describe("SigNoz connection name or id. Omit for the host's Default connection.");
const sinceInput = z
  .string()
  .optional()
  .describe(
    "Relative window ending now: 15m, 1h, 6h, 24h, 7d (default 1h). Ignored when start_ms is set.",
  );
const startInput = z.number().optional().describe("Window start, epoch milliseconds.");
const endInput = z.number().optional().describe("Window end, epoch milliseconds (default now).");
const filterInput = z
  .string()
  .optional()
  .describe(
    "SigNoz filter expression, e.g. service.name = 'checkout' AND http.response.status_code >= 500. Quote strings with single quotes. Discover keys with signoz_field_keys.",
  );
const limitInput = z.number().int().positive().optional();

const windowShape = {
  connection: connectionInput,
  since: sinceInput,
  start_ms: startInput,
  end_ms: endInput,
};

export function parseSince(value: string | undefined): number {
  const match = /^(\d+(?:\.\d+)?)\s*(s|m|h|d|w)$/u.exec((value ?? "1h").trim());
  if (!match) throw new ToolFailure(`since must look like 15m, 1h, 6h, 24h or 7d (got "${value}")`);
  const amount = Number(match[1]);
  const unit = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 }[
    match[2] as "s"
  ];
  return amount * unit;
}

function windowOf(
  input: { since?: string; start_ms?: number; end_ms?: number },
  now: number,
): { start_ms: number; end_ms: number } {
  const end_ms = input.end_ms ?? now;
  const start_ms = input.start_ms ?? end_ms - parseSince(input.since);
  if (start_ms >= end_ms) throw new ToolFailure("start_ms must be before end_ms");
  return { start_ms, end_ms };
}

function json(value: unknown): JAgentDeskToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value) }] };
}

function cap<T>(
  rows: readonly T[],
  max: number,
  hint: string,
): { rows: T[]; truncated: boolean; hint?: string } {
  if (rows.length <= max) return { rows: [...rows], truncated: false };
  return { rows: rows.slice(0, max), truncated: true, hint };
}

function round(value: number, digits = 3): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

interface ToolSpec<Shape extends z.ZodRawShape> {
  name: string;
  title: string;
  description: string;
  inputSchema: Shape;
  /** Present for writes: what the permission card shows. */
  permission?: (
    input: z.infer<z.ZodObject<Shape>>,
    connection: ResolvedConnection,
  ) => {
    title: string;
    description: string;
  };
  run: (
    input: z.infer<z.ZodObject<Shape>>,
    connection: ResolvedConnection,
    now: number,
  ) => Promise<unknown>;
}

function define<Shape extends z.ZodRawShape>(
  deps: SignozAgentToolDependencies,
  spec: ToolSpec<Shape>,
): JAgentDeskToolDefinition {
  const schema = z.object(spec.inputSchema);
  const suffix = spec.permission
    ? " Needs an Editor or Admin SigNoz account and the user's approval."
    : " Read-only, auto-approved.";
  return {
    name: spec.name,
    title: spec.title,
    description: spec.description + suffix,
    inputSchema: spec.inputSchema,
    async handler(raw: unknown) {
      try {
        const input = schema.parse(raw ?? {});
        await deps.service.ready();
        const connectionName = (input as { connection?: string }).connection;
        const connection = deps.service.resolve(connectionName ?? null);
        if (spec.permission) {
          requireWrite(connection.record);
          if (!deps.callerAgentId) {
            throw new ToolFailure(`${spec.name} is only available to agents.`);
          }
          const ask = spec.permission(input, connection);
          const decision = await deps.requestPermission(deps.callerAgentId, {
            name: spec.name,
            kind: "tool",
            title: ask.title,
            description: ask.description,
            input: input as Record<string, unknown>,
          });
          if (decision.behavior !== "allow") throw new ToolFailure("Denied by user.");
        }
        const result = await spec.run(input, connection, deps.now?.() ?? Date.now());
        deps.service.noteSuccess(connection.record.id);
        return json({ connection: connection.record.name, ...(result as Record<string, unknown>) });
      } catch (error) {
        return { content: [{ type: "text", text: toolErrorText(error) }], isError: true };
      }
    },
  };
}

function toolErrorText(error: unknown): string {
  if (error instanceof SignozError) return `${error.code}: ${error.message}`;
  if (error instanceof ToolFailure) return error.message;
  if (error instanceof z.ZodError) {
    const issues = error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
    return `invalid_input: ${issues.join("; ")}`;
  }
  return error instanceof Error ? error.message : String(error);
}

/** Error spans, their ancestors, then the rest in tree order — at most `max`. */
export function pickSpans(spans: readonly SignozSpan[], max: number): SignozSpan[] {
  if (spans.length <= max) return [...spans];
  const byId = new Map(spans.map((span) => [span.spanId, span]));
  const keep = new Set<string>();
  const add = (span: SignozSpan) => {
    let current: SignozSpan | undefined = span;
    const chain: string[] = [];
    while (current && !keep.has(current.spanId)) {
      chain.push(current.spanId);
      current = current.parentSpanId ? byId.get(current.parentSpanId) : undefined;
    }
    if (keep.size + chain.length <= max) for (const id of chain) keep.add(id);
  };
  for (const span of spans) if (span.depth === 0) add(span);
  for (const span of spans) if (span.hasError) add(span);
  for (const span of spans) {
    if (keep.size >= max) break;
    keep.add(span.spanId);
  }
  return spans.filter((span) => keep.has(span.spanId));
}

function compactSpan(span: SignozSpan, traceStart: number) {
  return {
    spanId: span.spanId,
    parentSpanId: span.parentSpanId,
    depth: span.depth,
    service: span.service,
    name: span.name,
    kind: span.kind,
    offset_ms: round(span.start_ms - traceStart),
    duration_ms: round(span.duration_ms),
    ...(span.hasError ? { error: true, statusMessage: span.statusMessage } : {}),
    attributes: span.attributes,
    ...(span.events.length
      ? {
          events: span.events.map((event) => ({
            name: event.name,
            offset_ms: round(event.t_ms - traceStart),
            attributes: event.attributes,
          })),
        }
      : {}),
  };
}

// oxlint-disable-next-line max-lines-per-function
function readTools(deps: SignozAgentToolDependencies): JAgentDeskToolDefinition[] {
  return [
    define(deps, {
      name: "signoz_list_services",
      title: "List SigNoz services",
      description:
        "Traced services with RED metrics over a window: p99_ms, avg_ms, calls, callRate (req/s), errors, errorRate (percent).",
      inputSchema: { ...windowShape },
      async run(input, { api }, now) {
        const window = windowOf(input, now);
        const services = await ops.listServices(api, window.start_ms, window.end_ms);
        const page = cap(services, MAX_ROWS, "Narrow with a shorter window.");
        return {
          ...window,
          services: page.rows.map(({ webUrl: _url, ...row }) => ({
            ...row,
            p99_ms: round(row.p99_ms),
            avg_ms: round(row.avg_ms),
            callRate: round(row.callRate, 4),
            errorRate: round(row.errorRate),
          })),
          truncated: page.truncated,
          ...(page.hint ? { hint: page.hint } : {}),
        };
      },
    }),
    define(deps, {
      name: "signoz_service_operations",
      title: "List a service's operations",
      description:
        "Operations of one service, highest p99 first, with p50/p95/p99 (ms), calls and errors.",
      inputSchema: { ...windowShape, service: z.string().min(1) },
      async run(input, { api }, now) {
        const window = windowOf(input, now);
        const operations = await ops.serviceOperations(
          api,
          input.service,
          window.start_ms,
          window.end_ms,
        );
        const page = cap(
          operations,
          MAX_ROWS,
          "Use signoz_aggregate_traces for a filtered breakdown.",
        );
        return {
          ...window,
          service: input.service,
          operations: page.rows,
          truncated: page.truncated,
          ...(page.hint ? { hint: page.hint } : {}),
        };
      },
    }),
    define(deps, {
      name: "signoz_search_traces",
      title: "Search SigNoz traces",
      description:
        "Find traces: filter by service, operation, status (error|ok), duration and any span attribute. Returns trace ids with root service/operation, duration, span and error counts, newest first. Open one with signoz_get_trace.",
      inputSchema: {
        ...windowShape,
        service: z.string().optional(),
        operation: z.string().optional(),
        status: z.enum(["error", "ok", "any"]).optional(),
        minDuration_ms: z.number().optional(),
        maxDuration_ms: z.number().optional(),
        filter: filterInput,
        limit: limitInput.describe(`Default 20, at most ${MAX_ROWS}.`),
        offset: z.number().int().min(0).optional(),
      },
      async run(input, { api }, now) {
        const window = windowOf(input, now);
        const limit = Math.min(input.limit ?? 20, MAX_ROWS);
        const { traces, nextOffset } = await ops.searchTraces(api, {
          ...window,
          service: input.service,
          operation: input.operation,
          status: input.status,
          minDuration_ms: input.minDuration_ms,
          maxDuration_ms: input.maxDuration_ms,
          filter: input.filter,
          limit,
          offset: input.offset,
        });
        return {
          ...window,
          traces: traces.map((row) => Object.assign(row, { duration_ms: round(row.duration_ms) })),
          truncated: nextOffset !== null,
          ...(nextOffset !== null
            ? { nextOffset, hint: "More traces match; narrow the filter or pass nextOffset." }
            : {}),
        };
      },
    }),
    define(deps, {
      name: "signoz_get_trace",
      title: "Get a SigNoz trace",
      description: `One trace as a span tree (depth-first; offset_ms from the trace start). At most ${MAX_SPANS} spans: error spans and their ancestors are kept first. Error spans carry error: true, statusMessage and exception events.`,
      inputSchema: { connection: connectionInput, traceId: z.string().min(1) },
      async run(input, { api }) {
        const trace = await ops.getTrace(api, input.traceId, 5000);
        if (!trace) throw new SignozError("not_found", `No trace ${input.traceId}`);
        const spans = pickSpans(trace.spans, MAX_SPANS);
        const truncated = trace.truncated || spans.length < trace.spans.length;
        return {
          traceId: trace.traceId,
          start_ms: trace.start_ms,
          duration_ms: round(trace.duration_ms),
          services: trace.services,
          spanCount: trace.spanCount,
          errorCount: trace.errorCount,
          errorSpans: trace.spans
            .filter((span) => span.hasError)
            .slice(0, 20)
            .map((span) => ({
              spanId: span.spanId,
              service: span.service,
              name: span.name,
              statusMessage: span.statusMessage,
            })),
          spans: spans.map((span) => compactSpan(span, trace.start_ms)),
          truncated,
          ...(truncated
            ? {
                hint: `Showing ${spans.length} of ${trace.spanCount}${trace.truncated ? "+" : ""} spans.`,
              }
            : {}),
          webUrl: trace.webUrl,
        };
      },
    }),
    define(deps, {
      name: "signoz_aggregate_traces",
      title: "Aggregate SigNoz spans",
      description:
        "Counts, percentiles or averages over spans, optionally grouped and over time. Aggregations: count(), countIf(has_error = true), p50/p90/p95/p99(duration_nano), avg/sum/min/max(field). For a service's requests filter isEntryPoint = true OR isRoot = true. duration_nano is nanoseconds.",
      inputSchema: {
        ...windowShape,
        aggregations: z.array(z.string()).min(1).max(5),
        filter: filterInput,
        groupBy: z.array(z.string()).max(5).optional(),
        overTime: z
          .boolean()
          .optional()
          .describe("Return series per step instead of one value per group."),
        step_s: z.number().optional(),
        limit: limitInput,
      },
      run: (input, connection, now) => aggregateTool("traces", input, connection, now),
    }),
    define(deps, {
      name: "signoz_search_logs",
      title: "Search SigNoz logs",
      description:
        "Log lines, newest first: timestamp, severity, service, body, trace/span ids and attributes. Filter examples: severity_text = 'ERROR', body CONTAINS 'timeout', trace_id = '…'.",
      inputSchema: {
        ...windowShape,
        filter: filterInput,
        limit: limitInput.describe(`Default 50, at most ${MAX_ROWS}.`),
        offset: z.number().int().min(0).optional(),
      },
      async run(input, { api }, now) {
        const window = windowOf(input, now);
        const limit = Math.min(input.limit ?? 50, MAX_ROWS);
        const { logs, nextOffset } = await ops.searchLogs(api, {
          ...window,
          filter: input.filter,
          limit,
          offset: input.offset,
        });
        return {
          ...window,
          logs: logs.map((log) => ({
            timestamp: new Date(log.timestamp_ms).toISOString(),
            severity: log.severity,
            service: log.service,
            body: log.body.length > 2000 ? `${log.body.slice(0, 2000)}…` : log.body,
            traceId: log.traceId || undefined,
            spanId: log.spanId || undefined,
            attributes: log.attributes,
          })),
          truncated: nextOffset !== null,
          ...(nextOffset !== null
            ? {
                nextOffset,
                hint: "More logs match; narrow the filter or the window, or pass nextOffset.",
              }
            : {}),
        };
      },
    }),
    define(deps, {
      name: "signoz_aggregate_logs",
      title: "Aggregate SigNoz logs",
      description:
        "Log counts and aggregations, optionally grouped (e.g. count() by service.name, severity_text) and over time.",
      inputSchema: {
        ...windowShape,
        aggregations: z.array(z.string()).min(1).max(5),
        filter: filterInput,
        groupBy: z.array(z.string()).max(5).optional(),
        overTime: z.boolean().optional(),
        step_s: z.number().optional(),
        limit: limitInput,
      },
      run: (input, connection, now) => aggregateTool("logs", input, connection, now),
    }),
    define(deps, {
      name: "signoz_list_metrics",
      title: "List SigNoz metrics",
      description: "Metric names with type, unit, temporality and description; search by name.",
      inputSchema: { ...windowShape, search: z.string().optional(), limit: limitInput },
      async run(input, { api }, now) {
        const window = windowOf({ ...input, since: input.since ?? "24h" }, now);
        const metrics = await ops.listMetrics(api, {
          ...window,
          search: input.search,
          limit: Math.min(input.limit ?? 100, MAX_ROWS) + 1,
        });
        const page = cap(
          metrics,
          Math.min(input.limit ?? 100, MAX_ROWS),
          "Pass search to narrow the list.",
        );
        return {
          metrics: page.rows,
          truncated: page.truncated,
          ...(page.hint ? { hint: page.hint } : {}),
        };
      },
    }),
    define(deps, {
      name: "signoz_query_metrics",
      title: "Query a SigNoz metric",
      description:
        "Time series (or one value per group) of a metric. Defaults follow the metric type: monotonic sums → rate + sum, gauges → avg, histograms (name.bucket) → p90. spaceAggregation: sum|avg|min|max|count|p50|p75|p90|p95|p99; timeAggregation: rate|increase|avg|sum|min|max|latest|count.",
      inputSchema: {
        ...windowShape,
        metricName: z.string().min(1),
        timeAggregation: z.string().optional(),
        spaceAggregation: z.string().optional(),
        groupBy: z.array(z.string()).max(5).optional(),
        filter: filterInput,
        overTime: z
          .boolean()
          .optional()
          .describe("Default true; false returns one value per group."),
        step_s: z.number().optional(),
      },
      async run(input, { api }, now) {
        const window = windowOf(input, now);
        const { metric, result } = await ops.queryMetric(api, {
          ...window,
          metricName: input.metricName,
          timeAggregation: input.timeAggregation,
          spaceAggregation: input.spaceAggregation,
          groupBy: input.groupBy,
          filter: input.filter,
          step_s: input.step_s,
          requestType: input.overTime === false ? "scalar" : "time_series",
        });
        return { ...window, metric, ...shapeResult(result) };
      },
    }),
    define(deps, {
      name: "signoz_list_dashboards",
      title: "List SigNoz dashboards",
      description: "Dashboards with id, title, tags and whether they are locked.",
      inputSchema: {
        connection: connectionInput,
        search: z.string().optional(),
        limit: limitInput,
        offset: z.number().int().min(0).optional(),
      },
      async run(input, { api }) {
        const limit = Math.min(input.limit ?? 50, MAX_ROWS);
        const { dashboards, total } = await listDashboards(api, {
          search: input.search,
          limit,
          offset: input.offset,
        });
        return { total, dashboards, truncated: total > (input.offset ?? 0) + dashboards.length };
      },
    }),
    define(deps, {
      name: "signoz_get_dashboard",
      title: "Get a SigNoz dashboard",
      description:
        "A dashboard's variables and panels (title, kind, unit, signals, grid layout). Set includeDefinition for the stored JSON (needed before signoz_update_dashboard).",
      inputSchema: {
        connection: connectionInput,
        id: z.string().min(1),
        includeDefinition: z.boolean().optional(),
      },
      async run(input, { api }) {
        const loaded = await getDashboard(api, input.id);
        const definition = input.includeDefinition ? JSON.stringify(loaded.raw) : null;
        if (!definition) return { dashboard: loaded.dashboard };
        if (definition.length <= 60_000) return { dashboard: loaded.dashboard, definition };
        return {
          dashboard: loaded.dashboard,
          definition: definition.slice(0, 60_000),
          truncated: true,
          hint: "Definition cut at 60 000 characters.",
        };
      },
    }),
    define(deps, {
      name: "signoz_list_alerts",
      title: "List SigNoz alerts",
      description:
        "Firing alerts (name, severity, since, summary) and the alert rules with their state.",
      inputSchema: {
        connection: connectionInput,
        includeRules: z.boolean().optional().describe("Default true."),
      },
      async run(input, { api }) {
        const firing = await ops.listAlerts(api);
        const rules = input.includeRules === false ? [] : await ops.listAlertRules(api);
        const firingPage = cap(
          firing,
          MAX_ROWS,
          "Many alerts are firing; use the cockpit for the full list.",
        );
        const rulePage = cap(rules, MAX_ROWS, "Many rules; use the cockpit for the full list.");
        return {
          firing: firingPage.rows.map((alert) => ({
            name: alert.name,
            ruleId: alert.ruleId,
            severity: alert.severity,
            state: alert.state,
            since: alert.startsAt_ms ? new Date(alert.startsAt_ms).toISOString() : null,
            summary: alert.summary,
            description: alert.description,
            labels: alert.labels,
          })),
          rules: rulePage.rows.map(({ webUrl: _url, ...rule }) => rule),
          truncated: firingPage.truncated || rulePage.truncated,
        };
      },
    }),
    define(deps, {
      name: "signoz_alert_history",
      title: "SigNoz alert history",
      description:
        "State changes of one alert rule over a window (firing, resolved, …) with the value at each change.",
      inputSchema: { ...windowShape, ruleId: z.string().min(1), limit: limitInput },
      async run(input, { api }, now) {
        const window = windowOf({ ...input, since: input.since ?? "24h" }, now);
        const limit = Math.min(input.limit ?? 50, MAX_ROWS);
        const entries = await ops.alertHistory(api, {
          ruleId: input.ruleId,
          ...window,
          limit: limit + 1,
        });
        const page = cap(entries, limit, "Narrow the window.");
        return {
          ...window,
          entries: page.rows.map((entry) => ({ ...entry, t: new Date(entry.t_ms).toISOString() })),
          truncated: page.truncated,
        };
      },
    }),
    define(deps, {
      name: "signoz_list_exceptions",
      title: "List SigNoz exceptions",
      description:
        "Exception groups by type and service with count, first/last seen. Set includeStacktrace to read the latest stack trace of each group (at most 10 groups).",
      inputSchema: {
        ...windowShape,
        service: z.string().optional(),
        exceptionType: z.string().optional(),
        limit: limitInput,
        includeStacktrace: z.boolean().optional(),
      },
      async run(input, { api }, now) {
        const window = windowOf(input, now);
        const limit = Math.min(input.limit ?? 50, MAX_ROWS);
        const { groups, total } = await ops.listExceptions(api, {
          ...window,
          service: input.service,
          exceptionType: input.exceptionType,
          limit,
        });
        const details = input.includeStacktrace
          ? await Promise.all(
              groups
                .slice(0, 10)
                .map((group) =>
                  ops.getException(api, group.groupId, group.lastSeenNs).catch(() => null),
                ),
            )
          : [];
        return {
          ...window,
          total,
          groups: groups.map((group, index) => ({
            groupId: group.groupId,
            type: group.type,
            message: group.message,
            service: group.service,
            count: group.count,
            firstSeen: group.firstSeen_ms ? new Date(group.firstSeen_ms).toISOString() : null,
            lastSeen: group.lastSeen_ms ? new Date(group.lastSeen_ms).toISOString() : null,
            ...(details[index]
              ? {
                  stacktrace: details[index]?.stacktrace.slice(0, 4000),
                  traceId: details[index]?.traceId,
                  spanId: details[index]?.spanId,
                }
              : {}),
          })),
          truncated: total !== null && total > groups.length,
        };
      },
    }),
    define(deps, {
      name: "signoz_field_keys",
      title: "SigNoz field keys",
      description:
        "Attribute and resource keys for filters and group-by (signal traces|logs|metrics; fieldContext resource|attribute|span|log).",
      inputSchema: {
        connection: connectionInput,
        signal: z.enum(["traces", "logs", "metrics"]),
        search: z.string().optional(),
        fieldContext: z.string().optional(),
        metricName: z.string().optional(),
        limit: limitInput,
      },
      async run(input, { api }) {
        const { keys, complete } = await ops.fieldKeys(api, {
          ...input,
          limit: Math.min(input.limit ?? 100, MAX_ROWS),
        });
        return { keys, truncated: !complete };
      },
    }),
    define(deps, {
      name: "signoz_field_values",
      title: "SigNoz field values",
      description: "Values seen for one key (e.g. service.name, deployment.environment).",
      inputSchema: {
        connection: connectionInput,
        signal: z.enum(["traces", "logs", "metrics"]),
        name: z.string().min(1),
        search: z.string().optional(),
        metricName: z.string().optional(),
        limit: limitInput,
      },
      async run(input, { api }) {
        const { values, complete } = await ops.fieldValues(api, {
          ...input,
          limit: Math.min(input.limit ?? 100, MAX_ROWS),
        });
        return { values, truncated: !complete };
      },
    }),
  ];
}

function shapeResult(result: Awaited<ReturnType<typeof ops.aggregate>>) {
  if (result.kind === "time_series") {
    let points = 0;
    const series = [];
    let truncated = result.truncated;
    for (const entry of result.series) {
      if (series.length >= 50 || points >= MAX_ROWS * 5) {
        truncated = true;
        break;
      }
      const kept = entry.points.slice(-MAX_ROWS);
      if (kept.length < entry.points.length) truncated = true;
      points += kept.length;
      series.push({
        label: entry.label,
        labels: entry.labels,
        aggregation: entry.aggregation,
        points: kept.map((point) => [point.t_ms, point.v]),
      });
    }
    return {
      kind: "time_series",
      step_s: result.step_s,
      series,
      truncated,
      ...(truncated ? { hint: "Group by fewer keys or use a larger step_s." } : {}),
      ...(result.warnings.length ? { warnings: result.warnings } : {}),
    };
  }
  const page = cap(result.rows, MAX_ROWS, "Group by fewer keys or add a filter.");
  return {
    kind: result.kind,
    columns: result.columns.map((column) => column.name),
    rows: page.rows,
    truncated: page.truncated || result.truncated,
    ...(page.hint ? { hint: page.hint } : {}),
    ...(result.warnings.length ? { warnings: result.warnings } : {}),
  };
}

async function aggregateTool(
  signal: "traces" | "logs",
  input: {
    since?: string;
    start_ms?: number;
    end_ms?: number;
    aggregations: string[];
    filter?: string;
    groupBy?: string[];
    overTime?: boolean;
    step_s?: number;
    limit?: number;
  },
  { api }: ResolvedConnection,
  now: number,
) {
  const window = windowOf(input, now);
  const result = await ops.aggregate(
    api,
    {
      signal,
      ...window,
      aggregations: input.aggregations,
      filter: input.filter,
      groupBy: input.groupBy,
      requestType: input.overTime ? "time_series" : "scalar",
      step_s: input.step_s,
      limit: Math.min(input.limit ?? 50, MAX_ROWS),
    },
    MAX_ROWS + 1,
  );
  return { ...window, ...shapeResult(result) };
}

const jsonObjectInput = z.string().min(2).describe("The full JSON object as text.");

function parseJsonObject(text: string, what: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new ToolFailure(`${what} is not valid JSON: ${(error as Error).message}`);
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new ToolFailure(`${what} must be a JSON object`);
  return value as Record<string, unknown>;
}

// oxlint-disable-next-line max-lines-per-function
function writeTools(deps: SignozAgentToolDependencies): JAgentDeskToolDefinition[] {
  return [
    define(deps, {
      name: "signoz_create_dashboard",
      title: "Create a SigNoz dashboard",
      description:
        'Create a v6 dashboard (POST /api/v2/dashboards). dashboard: {"schemaVersion":"v6","generateName":true,"tags":[],"spec":{"display":{"name":…},"variables":[],"panels":{…},"layouts":[{"kind":"Grid","spec":{"items":[…]}}]}}. Read an existing one with signoz_get_dashboard includeDefinition for the panel format.',
      inputSchema: { connection: connectionInput, dashboard: jsonObjectInput },
      permission: (input, { record }) => {
        const body = parseJsonObject(input.dashboard, "dashboard");
        const name = String(
          (body.spec as { display?: { name?: unknown } } | undefined)?.display?.name ?? "untitled",
        );
        return {
          title: `Create SigNoz dashboard "${name}"`,
          description: `On ${record.name} (${record.url})`,
        };
      },
      async run(input, { api }) {
        const data = (await api.call(
          {
            method: "POST",
            path: "/api/v2/dashboards",
            body: parseJsonObject(input.dashboard, "dashboard"),
          },
          "Creating the dashboard",
        )) as { id?: string } | null;
        const id = data?.id ?? "";
        return {
          created: true,
          id,
          webUrl: ops.webUrl(api, `/dashboard/${encodeURIComponent(id)}`),
        };
      },
    }),
    define(deps, {
      name: "signoz_update_dashboard",
      title: "Update a SigNoz dashboard",
      description:
        "Replace a dashboard (PUT /api/v2/dashboards/{id}) with its full post-update JSON; read it first with signoz_get_dashboard includeDefinition and keep unchanged fields. Locked and system dashboards are rejected by SigNoz.",
      inputSchema: {
        connection: connectionInput,
        id: z.string().min(1),
        dashboard: jsonObjectInput,
      },
      permission: (input, { record }) => ({
        title: `Update SigNoz dashboard ${input.id}`,
        description: `On ${record.name} (${record.url})`,
      }),
      async run(input, { api }) {
        const body = parseJsonObject(input.dashboard, "dashboard");
        for (const key of [
          "id",
          "createdAt",
          "updatedAt",
          "createdBy",
          "updatedBy",
          "orgId",
          "source",
          "legacy",
        ])
          delete body[key];
        await api.call(
          { method: "PUT", path: `/api/v2/dashboards/${encodeURIComponent(input.id)}`, body },
          "Updating the dashboard",
        );
        return {
          updated: true,
          id: input.id,
          webUrl: ops.webUrl(api, `/dashboard/${encodeURIComponent(input.id)}`),
        };
      },
    }),
    define(deps, {
      name: "signoz_create_alert",
      title: "Create a SigNoz alert rule",
      description:
        'Create an alert rule (POST /api/v2/rules, schemaVersion "v2alpha1"): alert, alertType (TRACES_BASED_ALERT|LOGS_BASED_ALERT|METRIC_BASED_ALERT), ruleType threshold_rule, condition {compositeQuery {queryType:"builder", panelType:"graph", queries:[…]}, selectedQueryName, thresholds {kind:"basic", spec:[{name, op, target, matchType, channels}]}}, evaluation {kind:"rolling", spec {evalWindow, frequency}}, notificationSettings, labels.',
      inputSchema: { connection: connectionInput, rule: jsonObjectInput },
      permission: (input, { record }) => {
        const body = parseJsonObject(input.rule, "rule");
        return {
          title: `Create SigNoz alert "${String(body.alert ?? "untitled")}"`,
          description: `On ${record.name} (${record.url})`,
        };
      },
      async run(input, { api }) {
        const data = (await api.call(
          { method: "POST", path: "/api/v2/rules", body: parseJsonObject(input.rule, "rule") },
          "Creating the alert rule",
        )) as { id?: string } | null;
        const id = data?.id ?? "";
        return { created: true, id, webUrl: ops.webUrl(api, "/alerts/overview", { ruleId: id }) };
      },
    }),
    define(deps, {
      name: "signoz_update_alert",
      title: "Update a SigNoz alert rule",
      description:
        "Replace an alert rule (PUT /api/v2/rules/{id}) with its full JSON; keep unchanged fields from the current rule.",
      inputSchema: { connection: connectionInput, id: z.string().min(1), rule: jsonObjectInput },
      permission: (input, { record }) => ({
        title: `Update SigNoz alert rule ${input.id}`,
        description: `On ${record.name} (${record.url})`,
      }),
      async run(input, { api }) {
        await api.call(
          {
            method: "PUT",
            path: `/api/v2/rules/${encodeURIComponent(input.id)}`,
            body: ops.ruleUpdateBody(parseJsonObject(input.rule, "rule")),
          },
          "Updating the alert rule",
        );
        return { updated: true, id: input.id };
      },
    }),
    define(deps, {
      name: "signoz_set_alert_disabled",
      title: "Turn a SigNoz alert rule off or on",
      description: "Disable (disabled: true) or enable an alert rule.",
      inputSchema: { connection: connectionInput, id: z.string().min(1), disabled: z.boolean() },
      permission: (input, { record }) => ({
        title: `${input.disabled ? "Disable" : "Enable"} SigNoz alert rule ${input.id}`,
        description: `On ${record.name} (${record.url})`,
      }),
      async run(input, { api }) {
        const rule = await ops.setAlertRuleDisabled(api, input.id, input.disabled);
        return { id: rule.id, name: rule.name, disabled: rule.disabled, state: rule.state };
      },
    }),
  ];
}

export function createSignozAgentTools(
  deps: SignozAgentToolDependencies,
): JAgentDeskToolDefinition[] {
  return [...readTools(deps), ...(deps.includeWrites ? writeTools(deps) : [])];
}

/** Whether any connection's account may write (decides the write group at catalog build). */
export function anyWritableConnection(service: SignozService): boolean {
  return service.records().some((record) => record.role === "editor" || record.role === "admin");
}
