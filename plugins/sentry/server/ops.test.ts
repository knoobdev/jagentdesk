import { describe, expect, it } from "vitest";
import { pickFrames } from "./agent-tools.js";
import { nextCursor, normalizeBaseUrl } from "./http.js";
import { ms } from "./map.js";
import { filterQuery, flattenTrace, parseEventsStats, updateBody } from "./ops.js";
import { maskValue } from "./pii.js";

describe("sentry http", () => {
  it("normalizes Sentry URLs", () => {
    expect(normalizeBaseUrl("https://acme.sentry.io/issues/?project=1")).toBe("https://sentry.io");
    expect(normalizeBaseUrl("https://sentry.example.org/organizations/acme/issues/")).toBe(
      "https://sentry.example.org",
    );
    expect(normalizeBaseUrl("http://127.0.0.1:19000/")).toBe("http://127.0.0.1:19000");
  });

  it("reads the next cursor only when Sentry says more results exist", () => {
    const more = new Headers({
      link: '<https://s/x?cursor=0:0:1>; rel="previous"; results="false"; cursor="0:0:1", <https://s/x?cursor=0:25:0>; rel="next"; results="true"; cursor="0:25:0"',
    });
    expect(nextCursor(more)).toBe("0:25:0");
    const done = new Headers({
      link: '<https://s/x>; rel="previous"; results="false"; cursor="0:0:1", <https://s/x>; rel="next"; results="false"; cursor="0:25:0"',
    });
    expect(nextCursor(done)).toBeNull();
  });
});

describe("sentry mapping", () => {
  it("parses ISO, epoch seconds and ms", () => {
    expect(ms("2026-11-29T06:40:00Z")).toBe(Date.UTC(2026, 10, 29, 6, 40));
    expect(ms(1764398400.5)).toBe(1764398400500);
    expect(ms(1764398400500)).toBe(1764398400500);
  });

  it("builds page filters", () => {
    expect(filterQuery({ projects: [2], environments: ["production"] })).toEqual({
      project: [2],
      environment: ["production"],
      statsPeriod: "24h",
    });
    expect(filterQuery({ start_ms: 0, end_ms: 1000 })).toMatchObject({
      start: "1970-01-01T00:00:00.000Z",
      end: "1970-01-01T00:00:01.000Z",
    });
  });

  it("flattens the trace forest depth-first with errors on spans", () => {
    const roots = [
      {
        event_type: "span",
        event_id: "root",
        op: "http.server",
        description: "POST /checkout",
        project_slug: "web-js",
        start_timestamp: 100,
        end_timestamp: 101,
        duration: 1000,
        is_transaction: true,
        errors: [],
        occurrences: [],
        children: [
          {
            event_type: "span",
            event_id: "b",
            parent_span_id: "root",
            op: "http.client",
            description: "GET /api",
            project_slug: "web-js",
            start_timestamp: 100.5,
            end_timestamp: 100.7,
            duration: 200,
            children: [],
            errors: [
              {
                issue_id: 7,
                event_id: "e",
                description: "KeyError",
                level: "error",
                project_slug: "api-python",
                start_timestamp: 100.6,
              },
            ],
          },
          {
            event_type: "span",
            event_id: "a",
            op: "db.query",
            description: "SELECT",
            project_slug: "web-js",
            start_timestamp: 100.1,
            end_timestamp: 100.2,
            duration: 100,
            children: [],
            errors: [],
          },
        ],
      },
      {
        event_type: "error",
        event_id: "orphan",
        issue_id: 9,
        description: "Lonely",
        level: "error",
        project_slug: "x",
      },
    ];
    const { spans, orphanErrors, total } = flattenTrace(roots, 10);
    expect(spans.map((span) => [span.spanId, span.depth])).toEqual([
      ["root", 0],
      ["a", 1],
      ["b", 1],
    ]);
    expect(spans[2].errors[0]).toMatchObject({ issueId: "7", title: "KeyError" });
    expect(spans[1].parentSpanId).toBe("root");
    expect(orphanErrors).toHaveLength(1);
    expect(total).toBe(3);
  });

  it("reads events-stats single, multi-axis and top-N shapes", () => {
    const single = {
      data: [
        [1000, [{ count: 3 }]],
        [2000, [{ count: 0 }]],
      ],
    };
    expect(parseEventsStats(single, ["count()"], false)).toEqual([
      {
        label: "count()",
        yAxis: "count()",
        points: [
          { t_ms: 1_000_000, v: 3 },
          { t_ms: 2_000_000, v: 0 },
        ],
      },
    ]);
    const top = {
      "http.client": { data: [[1000, [{ count: 2 }]]], order: 1 },
      "db.query": { data: [[1000, [{ count: 5 }]]], order: 0 },
    };
    expect(parseEventsStats(top, ["count()"], true).map((series) => series.label)).toEqual([
      "db.query",
      "http.client",
    ]);
  });

  it("maps triage actions to Sentry's issue-stream bodies", () => {
    expect(updateBody({ status: "resolvedInNextRelease" })).toEqual({
      status: "resolved",
      statusDetails: { inNextRelease: true },
      substatus: null,
    });
    expect(updateBody({ status: "ignored" })).toMatchObject({
      substatus: "archived_until_escalating",
    });
    expect(updateBody({ assignedTo: "" })).toEqual({ assignedTo: "" });
    expect(() => updateBody({})).toThrow(/Nothing to change/u);
  });

  it("keeps in-app frames and the crashing frame when cutting a stack", () => {
    const frames = Array.from({ length: 50 }, (_, index) => ({
      filename: `f${index}`,
      absPath: null,
      module: null,
      function: `fn${index}`,
      lineNo: index,
      colNo: null,
      inApp: index === 3 || index === 49,
      context: [],
      vars: {},
      package: null,
      platform: null,
    }));
    const { frames: picked, omitted } = pickFrames(frames, 30);
    expect(picked).toHaveLength(30);
    expect(omitted).toBe(20);
    expect(picked.map((frame) => frame.function)).toContain("fn3");
    expect(picked.at(-1)?.function).toBe("fn49");
  });

  it("masks PII for agents", () => {
    expect(
      maskValue({
        user: { email: "a@b.co", ip_address: "1.2.3.4", id: "u1" },
        request: { data: '{"card":"x"}', headers: { Cookie: "s=1", Accept: "x" } },
        message: "failed for bob@example.org from 10.0.0.1",
      }),
    ).toEqual({
      user: { email: "[masked]", ip_address: "[masked]", id: "u1" },
      request: { data: "[masked]", headers: { Cookie: "[masked]", Accept: "x" } },
      message: "failed for [masked] from [masked]",
    });
  });
});

describe("sentry stats interval", () => {
  it("widens a saved interval that would make too many buckets", async () => {
    const { usableInterval } = await import("./ops.js");
    expect(usableInterval({ statsPeriod: "14d", interval: "5m" }, 6)).toBe("3h");
    expect(usableInterval({ statsPeriod: "24h", interval: "5m" }, 6)).toBe("5m");
    expect(usableInterval({ statsPeriod: "24h" }, 1)).toBe("30m");
  });
});
