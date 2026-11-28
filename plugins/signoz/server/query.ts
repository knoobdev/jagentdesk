import type {
  SignozLogRow,
  SignozQueryResult,
  SignozSeries,
} from "@jagentdesk/protocol/signoz/rpc-schemas";

// Builders and parsers for SigNoz's query builder v5 (`POST /api/v5/query_range`). Request
// shape (verified against v0.152.0):
//   { schemaVersion: "v1", start, end (epoch ms), requestType: "time_series"|"scalar"|"raw"|"trace",
//     compositeQuery: { queries: [{ type: "builder_query", spec: { name, signal, filter:
//     { expression }, aggregations, groupBy: [{ name }], order, limit, offset, stepInterval } }] },
//     formatOptions: { formatTableResultForUI: false, fillGaps: false }, variables: {} }
// Responses: `data.type` plus `data.data.results[]`; time series under `aggregations[].series[]`
// (values unsorted), scalars as `columns` + `data` rows, raw rows under `rows[].data`.

export interface QueryEnvelope {
  type: string;
  spec: Record<string, unknown>;
}

export interface QueryRangeBody {
  schemaVersion: "v1";
  start: number;
  end: number;
  requestType: string;
  compositeQuery: { queries: QueryEnvelope[] };
  formatOptions: { formatTableResultForUI: boolean; fillGaps: boolean };
  variables: Record<string, { type: string; value: unknown }>;
}

export function queryRange(
  start_ms: number,
  end_ms: number,
  requestType: string,
  queries: QueryEnvelope[],
  variables: Record<string, string[]> = {},
): QueryRangeBody {
  return {
    schemaVersion: "v1",
    start: Math.floor(start_ms),
    end: Math.floor(end_ms),
    requestType,
    compositeQuery: { queries },
    formatOptions: { formatTableResultForUI: false, fillGaps: false },
    variables: Object.fromEntries(
      Object.entries(variables).map(([name, values]) => [
        name,
        { type: "query", value: values.length === 1 ? values[0] : values },
      ]),
    ),
  };
}

export function builderQuery(spec: Record<string, unknown>): QueryEnvelope {
  return { type: "builder_query", spec: { name: "A", disabled: false, ...spec } };
}

/** Single-quoted SigNoz filter literal. */
export function quote(value: string): string {
  return `'${value.replace(/\\/gu, "\\\\").replace(/'/gu, "\\'")}'`;
}

export function andFilters(parts: readonly (string | null | undefined | false)[]): string {
  const kept = parts.filter(
    (part): part is string => typeof part === "string" && part.trim() !== "",
  );
  if (kept.length <= 1) return kept[0] ?? "";
  return kept.map((part) => `(${part})`).join(" AND ");
}

export function orderBy(key: string, direction = "desc") {
  return { key: { name: key }, direction: direction === "asc" ? "asc" : "desc" };
}

/** SigNoz step for a window: about 60–120 points, at least 60 s for metrics. */
export function defaultStep(start_ms: number, end_ms: number, minimum = 10): number {
  const seconds = Math.max(1, (end_ms - start_ms) / 1000);
  const candidates = [10, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400, 21600, 43200, 86400];
  const step = candidates.find((candidate) => seconds / candidate <= 120) ?? 86400;
  return Math.max(step, minimum);
}

// ── parsing ─────────────────────────────────────────────────────────────

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function stringify(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint")
    return String(value);
  return JSON.stringify(value);
}

export function stringMap(value: unknown): Record<string, string> {
  return Object.fromEntries(
    Object.entries(asRecord(value)).map(([key, entry]) => [key, stringify(entry)]),
  );
}

function num(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value)))
    return Number(value);
  return null;
}

export interface V5Data {
  type: string;
  results: Record<string, unknown>[];
  warnings: string[];
  stepIntervals: Record<string, number>;
}

/** `data` of a v5 response (already unwrapped from the success envelope). */
export function readV5(data: unknown): V5Data {
  const record = asRecord(data);
  const inner = asRecord(record.data);
  const meta = asRecord(record.meta);
  const results = Array.isArray(inner.results)
    ? inner.results.map((result) => asRecord(result))
    : [];
  const warning = asRecord(record.warning);
  const warnings: string[] = [];
  if (typeof warning.message === "string" && warning.message) warnings.push(warning.message);
  if (Array.isArray(warning.warnings)) {
    for (const entry of warning.warnings) {
      const message = asRecord(entry).message;
      if (typeof message === "string" && message) warnings.push(message);
    }
  }
  const steps = asRecord(meta.stepIntervals);
  return {
    type: typeof record.type === "string" ? record.type : "",
    results,
    warnings,
    stepIntervals: Object.fromEntries(
      Object.entries(steps)
        .map(([name, value]) => [name, num(value)])
        .filter((entry): entry is [string, number] => entry[1] !== null),
    ),
  };
}

function labelsOf(series: Record<string, unknown>): Record<string, string> {
  const labels: Record<string, string> = {};
  if (Array.isArray(series.labels)) {
    for (const entry of series.labels) {
      const record = asRecord(entry);
      const key = asRecord(record.key).name;
      if (typeof key === "string") labels[key] = stringify(record.value);
    }
  }
  return labels;
}

export function parseSeries(v5: V5Data): SignozSeries[] {
  const out: SignozSeries[] = [];
  for (const result of v5.results) {
    const query = typeof result.queryName === "string" ? result.queryName : "A";
    const aggregations = Array.isArray(result.aggregations) ? result.aggregations : [];
    for (const aggregationEntry of aggregations) {
      const aggregation = asRecord(aggregationEntry);
      const index = num(aggregation.index) ?? 0;
      const alias = typeof aggregation.alias === "string" ? aggregation.alias : "";
      const series = Array.isArray(aggregation.series) ? aggregation.series : [];
      for (const seriesEntry of series) {
        const record = asRecord(seriesEntry);
        const labels = labelsOf(record);
        const values = Array.isArray(record.values) ? record.values : [];
        const points = values
          .map((value) => {
            const point = asRecord(value);
            return { t_ms: num(point.timestamp) ?? 0, v: num(point.value) };
          })
          .sort((a, b) => a.t_ms - b.t_ms);
        const groupText = Object.values(labels).join(", ");
        const fallback = alias && !alias.startsWith("__result") ? alias : query;
        out.push({ label: groupText || fallback, labels, aggregation: index, query, points });
      }
    }
  }
  return out;
}

export function emptyResult(kind = "empty"): SignozQueryResult {
  return { kind, series: [], columns: [], rows: [], records: [], step_s: null, warnings: [] };
}

/** Turns any v5 response into the wire result. `maxRows` caps raw and scalar rows. */
export function toQueryResult(
  data: unknown,
  maxRows = 1000,
): SignozQueryResult & {
  truncated: boolean;
} {
  const v5 = readV5(data);
  const step = Object.values(v5.stepIntervals)[0] ?? null;
  let truncated = false;
  if (v5.type === "time_series") {
    return {
      ...emptyResult("time_series"),
      series: parseSeries(v5),
      step_s: step,
      warnings: v5.warnings,
      truncated,
    };
  }
  if (v5.type === "scalar") {
    const result = { ...emptyResult("scalar"), step_s: step, warnings: v5.warnings };
    for (const entry of v5.results) {
      const query = typeof entry.queryName === "string" ? entry.queryName : "A";
      const columns = Array.isArray(entry.columns) ? entry.columns : [];
      const parsedColumns = columns.map((column) => {
        const record = asRecord(column);
        const kind = record.columnType === "group" ? "group" : "aggregation";
        return { name: stringify(record.name), kind, query };
      });
      if (result.columns.length === 0) result.columns = parsedColumns;
      const rows = Array.isArray(entry.data) ? entry.data : [];
      for (const row of rows) {
        if (result.rows.length >= maxRows) {
          truncated = true;
          break;
        }
        const cells = Array.isArray(row) ? row : [];
        result.rows.push(
          cells.map((cell): string | number | null => {
            if (typeof cell === "number") return cell;
            return cell === null || cell === undefined ? null : stringify(cell);
          }),
        );
      }
    }
    return { ...result, truncated };
  }
  if (v5.type === "raw" || v5.type === "trace") {
    const result = { ...emptyResult(v5.type), step_s: step, warnings: v5.warnings };
    const names = new Set<string>();
    for (const entry of v5.results) {
      const rows = Array.isArray(entry.rows) ? entry.rows : [];
      for (const row of rows) {
        if (result.records.length >= maxRows) {
          truncated = true;
          break;
        }
        const record = flattenRow(asRecord(asRecord(row).data));
        for (const key of Object.keys(record)) names.add(key);
        result.records.push(record);
      }
    }
    result.columns = [...names].map((name) => ({ name, kind: "field", query: "A" }));
    return { ...result, truncated };
  }
  return { ...emptyResult(), warnings: v5.warnings, truncated };
}

/** Raw rows: nested attribute maps (`attributes_string`, `resources_string`, …) become top-level keys. */
function flattenRow(data: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(data)) {
    if (
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      /^(attributes|resources?|scope)(_string|_number|_bool)?$/u.test(key)
    ) {
      for (const [inner, innerValue] of Object.entries(value as Record<string, unknown>))
        out[inner] = stringify(innerValue);
      continue;
    }
    out[key] = stringify(value);
  }
  return out;
}

export function rawRows(v5: V5Data): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const entry of v5.results) {
    const rows = Array.isArray(entry.rows) ? entry.rows : [];
    for (const row of rows) out.push(asRecord(asRecord(row).data));
  }
  return out;
}

/** Epoch ms from a SigNoz timestamp: ISO text, or a number of s/ms/µs/ns by digit count. */
export function toMs(value: unknown): number | null {
  if (typeof value === "string" && value && !/^\d+$/u.test(value)) {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  const n = num(value);
  if (n === null || n <= 0) return null;
  if (n >= 1e17) return n / 1e6;
  if (n >= 1e14) return n / 1e3;
  if (n >= 1e11) return n;
  return n * 1000;
}

/** Exact nanoseconds (decimal string) of an RFC 3339 timestamp with up to 9 fraction digits. */
export function isoToNanos(iso: string): string {
  const match = /^(.*?)(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/u.exec(iso);
  if (!match) {
    const ms = Date.parse(iso);
    return Number.isNaN(ms) ? "0" : `${ms}000000`;
  }
  const [, head, fraction = "", zone] = match;
  const seconds = Math.floor(Date.parse(`${head}${zone}`) / 1000);
  if (!Number.isFinite(seconds)) return "0";
  return `${seconds}${fraction.padEnd(9, "0")}`;
}

export function nsString(ms: number): string {
  return `${Math.floor(ms)}000000`;
}

function nanosOf(timestamp: unknown): string {
  if (typeof timestamp === "number") return BigInt(Math.round(timestamp)).toString();
  if (typeof timestamp !== "string") return "0";
  return /^\d+$/u.test(timestamp) ? timestamp : isoToNanos(timestamp);
}

export function parseLogRow(data: Record<string, unknown>): SignozLogRow {
  const timestamp = data.timestamp;
  const timestampNs = nanosOf(timestamp);
  const attributes = {
    ...stringMap(data.attributes_string),
    ...stringMap(data.attributes_number),
    ...stringMap(data.attributes_bool),
  };
  const resources = stringMap(data.resources_string);
  return {
    id: stringify(data.id),
    timestamp_ms: toMs(timestampNs) ?? 0,
    timestampNs,
    severity: stringify(data.severity_text),
    severityNumber: num(data.severity_number) ?? 0,
    body: stringify(data.body),
    service: resources["service.name"] ?? "",
    traceId: stringify(data.trace_id),
    spanId: stringify(data.span_id),
    attributes,
    resources,
  };
}

/** Aggregation display names (alias, expression or metric) per query name, in index order. */
export function aggregationNames(envelopes: readonly QueryEnvelope[]): Record<string, string[]> {
  const names: Record<string, string[]> = {};
  for (const envelope of envelopes) {
    const name = typeof envelope.spec.name === "string" ? envelope.spec.name : "A";
    const aggregations = Array.isArray(envelope.spec.aggregations)
      ? envelope.spec.aggregations
      : [];
    names[name] = aggregations.map((entry) => {
      const record = asRecord(entry);
      if (typeof record.alias === "string" && record.alias) return record.alias;
      if (typeof record.expression === "string" && record.expression) return record.expression;
      if (typeof record.metricName === "string") {
        const space = typeof record.spaceAggregation === "string" ? record.spaceAggregation : "";
        return space ? `${space}(${record.metricName})` : record.metricName;
      }
      return name;
    });
  }
  return names;
}

/** Replaces SigNoz's `__result_N` column names and bare query-name labels with readable names. */
export function nameResult<T extends SignozQueryResult>(
  result: T,
  names: Record<string, string[]>,
): T {
  const multi = (query: string) => (names[query]?.length ?? 0) > 1;
  return {
    ...result,
    columns: result.columns.map((column) => {
      const match = /^__result_(\d+)$/u.exec(column.name);
      const name = match ? names[column.query]?.[Number(match[1])] : undefined;
      return name ? { ...column, name } : column;
    }),
    series: result.series.map((series) => {
      const aggregation = names[series.query]?.[series.aggregation];
      if (!aggregation) return series;
      if (series.label === series.query) return { ...series, label: aggregation };
      if (multi(series.query)) return { ...series, label: `${series.label} · ${aggregation}` };
      return series;
    }),
  };
}
