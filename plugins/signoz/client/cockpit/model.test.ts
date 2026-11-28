import { describe, expect, it } from "vitest";
import type {
  SignozLogRow,
  SignozQueryResult,
  SignozSpan,
} from "@jagentdesk/protocol/signoz/rpc-schemas";
import {
  appendCondition,
  applyCompletion,
  buildAskDraft,
  combineFilter,
  completionAt,
  epochDigitsToMs,
  fixed2,
  flameRows,
  formatCompact,
  formatPreciseTime,
  subtreeSizes,
  formatDuration,
  formatPercent,
  formatUnitValue,
  histogramBuckets,
  keyed,
  layoutWaterfall,
  mergeTailBatch,
  niceMax,
  resolveRange,
  scalarEntries,
  severityTone,
  stepForRange,
  traceLogsFilter,
} from "./model";

function span(input: Partial<SignozSpan> & Pick<SignozSpan, "spanId" | "depth">): SignozSpan {
  return {
    parentSpanId: null,
    name: input.spanId,
    service: "svc",
    kind: "Server",
    start_ms: 0,
    duration_ms: 10,
    hasError: false,
    statusCode: "",
    statusMessage: "",
    attributes: {},
    resource: {},
    events: [],
    ...input,
  };
}

function log(id: string): SignozLogRow {
  return {
    id,
    timestamp_ms: 0,
    timestampNs: "0",
    severity: "INFO",
    severityNumber: 9,
    body: id,
    service: "svc",
    traceId: "",
    spanId: "",
    attributes: {},
    resources: {},
  };
}

describe("time ranges", () => {
  it("ends presets at the current minute so repeated requests ask for the same window", () => {
    const now = Date.UTC(2026, 10, 29, 10, 30, 42);
    const range = resolveRange({ kind: "preset", preset: "1h" }, now);
    expect(range.end_ms).toBe(Date.UTC(2026, 10, 29, 10, 30));
    expect(range.end_ms - range.start_ms).toBe(60 * 60_000);
  });

  it("keeps about 60 points and never steps below 60 s", () => {
    expect(stepForRange({ start_ms: 0, end_ms: 15 * 60_000 })).toBe(60);
    expect(stepForRange({ start_ms: 0, end_ms: 24 * 60 * 60_000 })).toBe(1440);
  });
});

describe("formatting", () => {
  it("formats durations, percents and SigNoz units", () => {
    expect(formatDuration(0)).toBe("0 ms");
    expect(formatDuration(0.25)).toBe("250 µs");
    expect(formatDuration(123.45)).toBe("123.5 ms");
    expect(formatDuration(2500)).toBe("2.50 s");
    expect(formatPercent(0)).toBe("0 %");
    expect(formatPercent(25.123)).toBe("25.1 %");
    expect(formatUnitValue(1_500_000, "ns")).toBe("1.50 ms");
    expect(formatUnitValue(0.5, "percentunit")).toBe("50.0 %");
    expect(formatUnitValue(2048, "bytes")).toBe("2.0 KB");
    expect(formatUnitValue(3, "reqps")).toBe("3.000 req/s");
    expect(formatUnitValue(12, "widgets")).toBe("12 widgets");
    expect(formatUnitValue(null, "ms")).toBe("–");
  });

  it("rounds axis maxima up to 1, 2, 2.5 or 5 × 10^n", () => {
    expect(niceMax(0)).toBe(1);
    expect(niceMax(7)).toBe(10);
    expect(niceMax(180)).toBe(200);
    expect(niceMax(2.2)).toBe(2.5);
  });
});

describe("query results", () => {
  it("reads scalar rows as group label → aggregation value", () => {
    const result: SignozQueryResult = {
      kind: "scalar",
      series: [],
      columns: [
        { name: "service.name", kind: "group", query: "A" },
        { name: "count()", kind: "aggregation", query: "A" },
      ],
      rows: [
        ["checkout", 12],
        ["payments", "3"],
      ],
      records: [],
      step_s: null,
      warnings: [],
    };
    expect(scalarEntries(result)).toEqual([
      { label: "checkout", value: 12 },
      { label: "payments", value: 3 },
    ]);
  });

  it("buckets histogram values and keys repeated labels uniquely", () => {
    const buckets = histogramBuckets(
      [
        {
          label: "a",
          labels: {},
          aggregation: 0,
          query: "A",
          points: [0, 1, 2, 3, 10].map((v, t) => ({ t_ms: t, v })),
        },
      ],
      2,
    );
    expect(buckets.map((bucket) => bucket.count)).toEqual([4, 1]);
    expect(keyed(["x", "x", "y"], (label) => label).map((entry) => entry.key)).toEqual([
      "x",
      "x#2",
      "y",
    ]);
  });
});

describe("waterfall", () => {
  const spans = [
    span({ spanId: "root", depth: 0, start_ms: 1000, duration_ms: 100 }),
    span({ spanId: "child", depth: 1, parentSpanId: "root", start_ms: 1050, duration_ms: 25 }),
    span({
      spanId: "leaf",
      depth: 2,
      parentSpanId: "child",
      start_ms: 1060,
      duration_ms: 0,
      hasError: true,
    }),
    span({ spanId: "sibling", depth: 1, parentSpanId: "root", start_ms: 1080, duration_ms: 20 }),
  ];
  const trace = { start_ms: 1000, duration_ms: 100 };

  it("places bars by offset and width of the trace, with a sliver for 0 ms spans", () => {
    const rows = layoutWaterfall(spans, trace, new Set());
    expect(rows.map((row) => row.span.spanId)).toEqual(["root", "child", "leaf", "sibling"]);
    expect(rows[1].offset).toBeCloseTo(0.5);
    expect(rows[1].width).toBeCloseTo(0.25);
    expect(rows[2].width).toBeGreaterThan(0);
    expect(rows[0].hasChildren).toBe(true);
    expect(rows[2].hasChildren).toBe(false);
  });

  it("hides the subtree of a collapsed span only", () => {
    const rows = layoutWaterfall(spans, trace, new Set(["child"]));
    expect(rows.map((row) => row.span.spanId)).toEqual(["root", "child", "sibling"]);
  });
});

describe("logs", () => {
  it("maps OpenTelemetry severity numbers and text to tones", () => {
    expect(severityTone("ERROR", 17)).toBe("danger");
    expect(severityTone("WARN", 13)).toBe("warning");
    expect(severityTone("INFO", 9)).toBe("info");
    expect(severityTone("fatal", 0)).toBe("danger");
    expect(severityTone("", 0)).toBe("muted");
  });

  it("puts a tail batch newest first and drops ids already shown", () => {
    const merged = mergeTailBatch([log("b"), log("a")], [log("b"), log("c"), log("d")], 3);
    expect(merged.map((row) => row.id)).toEqual(["d", "c", "b"]);
  });

  it("quotes a trace id filter without letting quotes through", () => {
    expect(traceLogsFilter("ab'c")).toBe("trace_id = 'abc'");
  });
});

describe("ask drafts", () => {
  it("names the entity, its link and the connection, and ends ready for the question", () => {
    const text = buildAskDraft(
      {
        kind: "trace",
        traceId: "t1",
        webUrl: "http://127.0.0.1:13301/trace/t1",
        summary: "frontend · GET /api/cart",
      },
      "Local SigNoz",
      "Last 1h",
    );
    expect(text).toContain("SigNoz trace t1: frontend · GET /api/cart");
    expect(text).toContain("Link: http://127.0.0.1:13301/trace/t1");
    expect(text).toContain("Connection: Local SigNoz");
    expect(text.endsWith("\n\n")).toBe(true);
  });
});

describe("query bar and facets", () => {
  it("ANDs the query with facet exclusions and skips the facet being counted", () => {
    const exclusions = { severity_text: ["INFO", "it's"], "service.name": [] };
    expect(combineFilter("a = 1 OR b = 2", exclusions)).toBe(
      "(a = 1 OR b = 2) AND severity_text NOT IN ['INFO', 'it\\'s']",
    );
    expect(combineFilter("", exclusions, "severity_text")).toBe("");
    expect(appendCondition("", "service.name", "!=", "frontend")).toBe(
      "service.name != 'frontend'",
    );
    expect(appendCondition("x = 1", "k", "=", "v")).toBe("x = 1 AND k = 'v'");
  });

  it("suggests keys for a bare word and values after an operator", () => {
    expect(completionAt("service.na")).toEqual({ kind: "key", prefix: "service.na", start: 0 });
    expect(completionAt("x = 1 AND sev")).toMatchObject({ kind: "key", prefix: "sev" });
    expect(completionAt("service.name = 'pay")).toMatchObject({
      kind: "value",
      key: "service.name",
      prefix: "pay",
    });
    expect(completionAt("x = 1 AND ")).toBeNull();
    const value = completionAt("service.name = pa");
    expect(value && applyCompletion("service.name = pa", value, "payments")).toBe(
      "service.name = 'payments' ",
    );
    const key = completionAt("sev");
    expect(key && applyCompletion("sev", key, "severity_text")).toBe("severity_text ");
  });
});

describe("trace layout extras", () => {
  const spans = [
    span({ spanId: "root", depth: 0, start_ms: 1000, duration_ms: 100 }),
    span({ spanId: "child", depth: 1, parentSpanId: "root", start_ms: 1050, duration_ms: 25 }),
    span({ spanId: "leaf", depth: 2, parentSpanId: "child", start_ms: 1060, duration_ms: 5 }),
  ];

  it("counts each span's subtree including itself", () => {
    const sizes = subtreeSizes(spans);
    expect(sizes.get("root")).toBe(3);
    expect(sizes.get("child")).toBe(2);
    expect(sizes.get("leaf")).toBe(1);
  });

  it("puts one flame row per depth", () => {
    const rows = flameRows(spans, { start_ms: 1000, duration_ms: 100 });
    const ids = (row: (typeof rows)[number]) => row.map((bar) => bar.span.spanId);
    expect(rows.map(ids)).toEqual([["root"], ["child"], ["leaf"]]);
    expect(rows[1][0].offset).toBeCloseTo(0.5);
  });
});

describe("explorer formatting", () => {
  it("prints SigNoz-style numbers and timestamps", () => {
    expect(fixed2(513.849)).toBe("513.85");
    expect(formatCompact(62.5)).toBe("62.5");
    expect(epochDigitsToMs("1795901396790000000")).toBe(1795901396790);
    expect(epochDigitsToMs("1795901396790")).toBe(1795901396790);
    expect(formatPreciseTime(new Date(2026, 10, 29, 4, 5, 6, 7).getTime())).toBe(
      "2026-11-29 04:05:06.007",
    );
  });
});
