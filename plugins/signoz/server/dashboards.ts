import type {
  SignozDashboard,
  SignozDashboardSummary,
  SignozDashboardVariable,
  SignozPanel,
  SignozQueryResult,
} from "@jagentdesk/protocol/signoz/rpc-schemas";
import type { SignozApi } from "./api.js";
import { SignozError } from "./errors.js";
import { queryV5, webUrl } from "./ops.js";
import {
  aggregationNames,
  nameResult,
  queryRange,
  type QueryEnvelope,
  toMs,
  toQueryResult,
} from "./query.js";

// Dashboards (spec 43.3). SigNoz v0.15x serves v6 (Perses-schema) dashboards from
// `/api/v2/dashboards`: `spec.panels` is a map of panels, `spec.layouts[0].spec.items` places them
// on a 12-column grid through `content.$ref`, and each panel query is a v5 builder query wrapped
// in a query plugin. The daemon runs a panel by turning its query plugins into v5 envelopes
// (signoz/BuilderQuery → builder_query, signoz/CompositeQuery → its queries, signoz/Formula →
// builder_formula, signoz/PromQLQuery → promql, signoz/ClickHouseSQL → clickhouse_sql,
// signoz/TraceOperator → builder_trace_operator) with the panel query's kind as requestType.
// Older SigNoz builds only have `/api/v1/dashboards` (widgets); those are listed and opened, but
// their panels are `unsupported` ("Open in SigNoz").

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

const PANEL_KINDS: Record<string, string> = {
  "signoz/TimeSeriesPanel": "time_series",
  "signoz/AreaChartPanel": "time_series",
  "signoz/BarChartPanel": "bar",
  "signoz/NumberPanel": "value",
  "signoz/TablePanel": "table",
  "signoz/TopListPanel": "table",
  "signoz/ListPanel": "list",
  "signoz/PieChartPanel": "pie",
  "signoz/HistogramPanel": "histogram",
  "signoz/TextPanel": "text",
};

const QUERY_PLUGIN_ENVELOPES: Record<string, string> = {
  "signoz/BuilderQuery": "builder_query",
  "signoz/AIBuilderQuery": "builder_ai_query",
  "signoz/Formula": "builder_formula",
  "signoz/TraceOperator": "builder_trace_operator",
  "signoz/PromQLQuery": "promql",
  "signoz/ClickHouseSQL": "clickhouse_sql",
};

const RUNNABLE_REQUEST_TYPES = new Set(["time_series", "scalar", "raw"]);

function tagsOf(value: unknown): string[] {
  return asArray(value)
    .map((entry) => {
      if (typeof entry === "string") return entry;
      const tag = asRecord(entry);
      const key = str(tag.key);
      const tagValue = str(tag.value);
      return key && tagValue ? `${key}:${tagValue}` : key || tagValue;
    })
    .filter(Boolean);
}

function dashboardUrl(api: SignozApi, id: string): string {
  return webUrl(api, `/dashboard/${encodeURIComponent(id)}`);
}

export async function listDashboards(
  api: SignozApi,
  input: { search?: string; limit?: number; offset?: number },
): Promise<{ dashboards: SignozDashboardSummary[]; total: number }> {
  const limit = Math.min(Math.max(input.limit ?? 100, 1), 1000);
  const offset = Math.max(input.offset ?? 0, 0);
  const search = input.search?.trim();
  const v2 = await api.callOptional(
    {
      method: "GET",
      path: "/api/v2/dashboards",
      query: {
        limit,
        offset,
        ...(search ? { query: `name CONTAINS '${search.replace(/'/gu, "\\'")}'` } : {}),
      },
    },
    "Listing dashboards",
  );
  if (v2 !== null) {
    const data = asRecord(v2);
    const dashboards = asArray(data.dashboards).map((entry) => {
      const dashboard = asRecord(entry);
      const display = asRecord(asRecord(dashboard.spec).display);
      const id = str(dashboard.id);
      return {
        id,
        title: str(display.name) || str(dashboard.name),
        description: str(display.description),
        tags: tagsOf(dashboard.tags),
        locked: dashboard.locked === true,
        source: str(dashboard.source) || "user",
        updatedAt_ms: toMs(dashboard.updatedAt),
        updatedBy: typeof dashboard.updatedBy === "string" ? dashboard.updatedBy : null,
        webUrl: dashboardUrl(api, id),
      };
    });
    return { dashboards, total: typeof data.total === "number" ? data.total : dashboards.length };
  }
  const legacy = asArray(
    await api.call({ method: "GET", path: "/api/v1/dashboards" }, "Listing dashboards"),
  );
  const all = legacy.map((entry) => {
    const dashboard = asRecord(entry);
    const data = asRecord(dashboard.data);
    const id = str(dashboard.id) || str(dashboard.uuid);
    return {
      id,
      title: str(data.title),
      description: str(data.description),
      tags: tagsOf(data.tags),
      locked: dashboard.isLocked === true || dashboard.locked === true,
      source: "user",
      updatedAt_ms: toMs(dashboard.updatedAt ?? dashboard.updated_at),
      updatedBy: typeof dashboard.updatedBy === "string" ? dashboard.updatedBy : null,
      webUrl: dashboardUrl(api, id),
    };
  });
  const filtered = search
    ? all.filter((dashboard) => dashboard.title.toLowerCase().includes(search.toLowerCase()))
    : all;
  return { dashboards: filtered.slice(offset, offset + limit), total: filtered.length };
}

export interface LoadedDashboard {
  dashboard: SignozDashboard;
  /** v6 only: the raw panels map, for running queries. */
  panels: Record<string, Record<string, unknown>>;
  /** The stored dashboard as SigNoz returned it. */
  raw: Record<string, unknown>;
}

function defaultValues(spec: Record<string, unknown>): string[] {
  const list = asArray(spec.defaultValue);
  if (list.length) return list.map(String);
  if (typeof spec.defaultValue === "string" && spec.defaultValue) return [spec.defaultValue];
  if (typeof spec.value === "string" && spec.value) return [spec.value];
  return [];
}

function variableOf(entry: unknown): SignozDashboardVariable {
  const variable = asRecord(entry);
  const spec = asRecord(variable.spec);
  const plugin = asRecord(spec.plugin);
  const pluginSpec = asRecord(plugin.spec);
  const display = asRecord(spec.display);
  const name = str(spec.name);
  const defaults = defaultValues(spec);
  let kind = "unsupported";
  if (variable.kind === "TextVariable") kind = "text";
  else if (plugin.kind === "signoz/DynamicVariable") kind = "dynamic";
  else if (plugin.kind === "signoz/CustomVariable") kind = "custom";
  else if (plugin.kind === "signoz/QueryVariable") kind = "query";
  return {
    name,
    label: str(display.name) || name,
    kind,
    multi: spec.allowMultiple === true,
    signal: kind === "dynamic" ? str(pluginSpec.signal) || null : null,
    attribute: kind === "dynamic" ? str(pluginSpec.name) || null : null,
    options:
      kind === "custom"
        ? str(pluginSpec.customValue)
            .split(",")
            .map((value) => value.trim())
            .filter(Boolean)
        : [],
    defaultValue: defaults,
  };
}

function panelQueries(
  panelSpec: Record<string, unknown>,
): { requestType: string; envelopes: QueryEnvelope[] } | null {
  const queries = asArray(panelSpec.queries);
  if (queries.length === 0) return null;
  // SigNoz panels carry one query (a CompositeQuery when several are combined).
  const query = asRecord(queries[0]);
  const requestType = str(query.kind);
  const plugin = asRecord(asRecord(query.spec).plugin);
  const pluginKind = str(plugin.kind);
  const spec = asRecord(plugin.spec);
  if (pluginKind === "signoz/CompositeQuery") {
    const envelopes = asArray(spec.queries)
      .map((entry) => asRecord(entry))
      .filter((entry) => typeof entry.type === "string")
      .map((entry) => ({ type: str(entry.type), spec: asRecord(entry.spec) }));
    return envelopes.length ? { requestType, envelopes } : null;
  }
  const envelope = QUERY_PLUGIN_ENVELOPES[pluginKind];
  return envelope ? { requestType, envelopes: [{ type: envelope, spec }] } : null;
}

function signalsOf(envelopes: readonly QueryEnvelope[]): string[] {
  const signals = new Set<string>();
  for (const envelope of envelopes) {
    const signal = envelope.spec.signal;
    if (typeof signal === "string" && signal) signals.add(signal);
    else if (envelope.type === "promql") signals.add("metrics");
  }
  return [...signals];
}

export function parseV6Dashboard(api: SignozApi, raw: Record<string, unknown>): LoadedDashboard {
  const spec = asRecord(raw.spec);
  const display = asRecord(spec.display);
  const panelsMap = asRecord(spec.panels);
  const layoutItems = asArray(asRecord(asRecord(asArray(spec.layouts)[0]).spec).items);
  const layoutById = new Map<string, { x: number; y: number; w: number; h: number }>();
  for (const entry of layoutItems) {
    const item = asRecord(entry);
    const ref = str(asRecord(item.content).$ref);
    const id = ref.replace(/^#\/spec\/panels\//u, "");
    if (!id) continue;
    layoutById.set(id, {
      x: Number(item.x) || 0,
      y: Number(item.y) || 0,
      w: Number(item.width) || 12,
      h: Number(item.height) || 6,
    });
  }
  const panels: SignozPanel[] = [];
  const rawPanels: Record<string, Record<string, unknown>> = {};
  for (const [id, entry] of Object.entries(panelsMap)) {
    const panel = asRecord(entry);
    const panelSpec = asRecord(panel.spec);
    rawPanels[id] = panelSpec;
    const panelDisplay = asRecord(panelSpec.display);
    const plugin = asRecord(panelSpec.plugin);
    const pluginKind = str(plugin.kind);
    const pluginSpec = asRecord(plugin.spec);
    const kind = PANEL_KINDS[pluginKind] ?? "unsupported";
    const queries = panelQueries(panelSpec);
    panels.push({
      id,
      title: str(panelDisplay.name) || id,
      description: str(panelDisplay.description),
      kind,
      pluginKind,
      unit: str(asRecord(pluginSpec.formatting).unit) || str(pluginSpec.unit),
      text: kind === "text" ? str(pluginSpec.text) || str(pluginSpec.content) : null,
      layout: layoutById.get(id) ?? { x: 0, y: 0, w: 12, h: 6 },
      signals: queries ? signalsOf(queries.envelopes) : [],
      queryable:
        kind !== "unsupported" &&
        kind !== "text" &&
        queries !== null &&
        RUNNABLE_REQUEST_TYPES.has(queries.requestType),
    });
  }
  panels.sort((a, b) => a.layout.y - b.layout.y || a.layout.x - b.layout.x);
  const id = str(raw.id);
  return {
    dashboard: {
      id,
      title: str(display.name) || str(raw.name),
      description: str(display.description),
      tags: tagsOf(raw.tags),
      locked: raw.locked === true,
      source: str(raw.source) || "user",
      variables: asArray(spec.variables).map(variableOf),
      panels,
      webUrl: dashboardUrl(api, id),
    },
    panels: rawPanels,
    raw,
  };
}

function parseLegacyDashboard(api: SignozApi, raw: Record<string, unknown>): LoadedDashboard {
  const data = asRecord(raw.data);
  const layout = new Map<string, { x: number; y: number; w: number; h: number }>();
  for (const entry of asArray(data.layout)) {
    const item = asRecord(entry);
    layout.set(str(item.i), {
      x: Number(item.x) || 0,
      y: Number(item.y) || 0,
      w: Number(item.w) || 12,
      h: Number(item.h) || 6,
    });
  }
  const id = str(raw.id) || str(raw.uuid);
  return {
    dashboard: {
      id,
      title: str(data.title),
      description: str(data.description),
      tags: tagsOf(data.tags),
      locked: raw.isLocked === true,
      source: "user",
      variables: [],
      panels: asArray(data.widgets).map((entry) => {
        const widget = asRecord(entry);
        const widgetId = str(widget.id);
        return {
          id: widgetId,
          title: str(widget.title) || widgetId,
          description: str(widget.description),
          kind: "unsupported",
          pluginKind: str(widget.panelTypes),
          unit: str(widget.yAxisUnit),
          text: null,
          layout: layout.get(widgetId) ?? { x: 0, y: 0, w: 12, h: 6 },
          signals: [],
          queryable: false,
        };
      }),
      webUrl: dashboardUrl(api, id),
    },
    panels: {},
    raw,
  };
}

export async function getDashboard(api: SignozApi, id: string): Promise<LoadedDashboard> {
  const v2 = await api.callOptional(
    { method: "GET", path: `/api/v2/dashboards/${encodeURIComponent(id)}` },
    "Reading the dashboard",
  );
  if (v2 !== null) return parseV6Dashboard(api, asRecord(v2));
  const legacy = await api.call(
    { method: "GET", path: `/api/v1/dashboards/${encodeURIComponent(id)}` },
    "Reading the dashboard",
  );
  return parseLegacyDashboard(api, asRecord(legacy));
}

/** Runs one panel with the given variable values (defaults fill the rest). */
export async function runPanel(
  api: SignozApi,
  loaded: LoadedDashboard,
  input: {
    panelId: string;
    start_ms: number;
    end_ms: number;
    variables?: Record<string, string[]>;
  },
  maxRows = 1000,
): Promise<SignozQueryResult & { truncated: boolean }> {
  const panel = loaded.dashboard.panels.find((entry) => entry.id === input.panelId);
  if (!panel) throw new SignozError("not_found", `No panel ${input.panelId} on this dashboard`);
  const spec = loaded.panels[input.panelId];
  const queries = spec ? panelQueries(spec) : null;
  if (!panel.queryable || !queries) {
    throw new SignozError(
      "unsupported",
      `JAgentDesk can't draw "${panel.title}" (${panel.pluginKind || "unknown"}); open it in SigNoz`,
    );
  }
  const values: Record<string, string[]> = {};
  for (const variable of loaded.dashboard.variables) {
    const chosen = input.variables?.[variable.name];
    const picked = chosen && chosen.length > 0 ? chosen : variable.defaultValue;
    if (picked.length > 0) values[variable.name] = picked;
  }
  const body = queryRange(
    input.start_ms,
    input.end_ms,
    queries.requestType,
    queries.envelopes,
    values,
  );
  const result = toQueryResult(await queryV5(api, body, `Running panel "${panel.title}"`), maxRows);
  return nameResult(result, aggregationNames(queries.envelopes));
}
