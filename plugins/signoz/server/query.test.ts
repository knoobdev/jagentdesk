import { describe, expect, it } from "vitest";
import { normalizeBaseUrl } from "./http.js";
import { orderSpans, traceFilter } from "./ops.js";
import { andFilters, isoToNanos, nameResult, quote, toMs, toQueryResult } from "./query.js";

describe("timestamps", () => {
  it("keeps nanoseconds of RFC 3339 times", () => {
    expect(isoToNanos("2026-11-28T19:37:53.091Z")).toBe("1795894673091000000");
    expect(isoToNanos("2026-11-28T19:37:53.091234567Z")).toBe("1795894673091234567");
    expect(isoToNanos("2026-11-28T19:37:53Z")).toBe("1795894673000000000");
  });

  it("reads seconds, milliseconds and nanoseconds by size", () => {
    expect(toMs("2026-11-28T19:37:53.091Z")).toBe(1795894673091);
    expect(toMs(1795894673091)).toBe(1795894673091);
    expect(toMs(1795894673091000000)).toBe(1795894673091);
    expect(toMs(1795894673)).toBe(1795894673000);
    expect(toMs(null)).toBeNull();
  });
});

describe("filters", () => {
  it("quotes literals and ANDs parts", () => {
    expect(quote("it's")).toBe("'it\\'s'");
    expect(andFilters(["a = 1", "", null, "b = 2"])).toBe("(a = 1) AND (b = 2)");
    expect(
      traceFilter({
        start_ms: 0,
        end_ms: 1,
        service: "payments",
        status: "error",
        minDuration_ms: 5,
      }),
    ).toBe("(service.name = 'payments') AND (has_error = true) AND (duration_nano >= 5000000)");
  });

  it("keeps the base path of a pasted SigNoz page URL", () => {
    expect(normalizeBaseUrl("https://signoz.corp.test/signoz/services/")).toBe(
      "https://signoz.corp.test/signoz",
    );
    expect(normalizeBaseUrl(" https://signoz.corp.test/login ")).toBe("https://signoz.corp.test");
    expect(() => normalizeBaseUrl("ftp://x")).toThrow();
  });
});

describe("v5 results", () => {
  const timeSeries = {
    type: "time_series",
    meta: { stepIntervals: { A: 60 } },
    data: {
      results: [
        {
          queryName: "A",
          aggregations: [
            {
              index: 0,
              alias: "__result_0",
              series: [
                {
                  labels: [{ key: { name: "service.name" }, value: "payments" }],
                  values: [
                    { timestamp: 120_000, value: 2 },
                    { timestamp: 60_000, value: 1 },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  };

  it("sorts series points and names aggregations", () => {
    const result = nameResult(toQueryResult(timeSeries), { A: ["count()"] });
    expect(result.kind).toBe("time_series");
    expect(result.step_s).toBe(60);
    expect(result.series[0]).toMatchObject({
      label: "payments",
      labels: { "service.name": "payments" },
    });
    expect(result.series[0]?.points.map((point) => point.t_ms)).toEqual([60_000, 120_000]);
  });

  it("caps scalar rows and renames __result columns", () => {
    const scalar = {
      type: "scalar",
      data: {
        results: [
          {
            queryName: "A",
            columns: [
              { name: "service.name", columnType: "group" },
              { name: "__result_0", columnType: "aggregation" },
            ],
            data: [
              ["a", 1],
              ["b", 2],
              ["c", 3],
            ],
          },
        ],
      },
    };
    const result = nameResult(toQueryResult(scalar, 2), { A: ["count()"] });
    expect(result.columns.map((column) => column.name)).toEqual(["service.name", "count()"]);
    expect(result.rows).toEqual([
      ["a", 1],
      ["b", 2],
    ]);
    expect(result.truncated).toBe(true);
  });

  it("flattens raw log attribute maps", () => {
    const raw = {
      type: "raw",
      data: {
        results: [
          { queryName: "A", rows: [{ data: { body: "x", attributes_string: { route: "/a" } } }] },
        ],
      },
    };
    expect(toQueryResult(raw).records).toEqual([{ body: "x", route: "/a" }]);
  });
});

describe("orderSpans", () => {
  const span = (spanId: string, parentSpanId: string | null, start_ms: number) => ({
    spanId,
    parentSpanId,
    name: spanId,
    service: "s",
    kind: "Server",
    start_ms,
    duration_ms: 1,
    hasError: false,
    statusCode: "Ok",
    statusMessage: "",
    attributes: {},
    resource: {},
    events: [],
  });

  it("lists spans depth-first with children by start, orphans as roots", () => {
    const ordered = orderSpans([
      span("c2", "r", 5),
      span("r", null, 0),
      span("c1", "r", 1),
      span("g", "c1", 2),
      span("o", "gone", 3),
    ]);
    expect(ordered.map((entry) => [entry.spanId, entry.depth])).toEqual([
      ["r", 0],
      ["c1", 1],
      ["g", 2],
      ["c2", 1],
      ["o", 0],
    ]);
  });
});
