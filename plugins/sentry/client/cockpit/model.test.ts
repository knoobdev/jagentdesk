import { describe, expect, it } from "vitest";
import {
  applyCompletion,
  checkInTicks,
  completionAt,
  defaultExpandedFrame,
  formatAge,
  formatClockDuration,
  formatCount,
  formatDuration,
  formatPercent,
  frameRows,
  intervalForRange,
  layoutWaterfall,
  niceMax,
  resolveRange,
  statsPeriodOf,
  suggestionsFor,
  traceBounds,
} from "./model";
import type { ExceptionValue, StackFrame, TraceSpan } from "./types";

function frame(name: string, inApp: boolean): StackFrame {
  return {
    filename: `${name}.js`,
    absPath: null,
    module: null,
    function: name,
    lineNo: 1,
    colNo: null,
    inApp,
    context: [],
    vars: null,
    package: null,
    platform: null,
  };
}

function exception(frames: StackFrame[]): ExceptionValue {
  return { type: "TypeError", value: "x", module: null, mechanism: null, frames, framesOmitted: 0 };
}

function span(
  spanId: string,
  parentSpanId: string | null,
  start_ms: number,
  duration_ms: number,
): TraceSpan {
  return {
    spanId,
    parentSpanId,
    op: "http.client",
    description: spanId,
    project: "web",
    transaction: null,
    start_ms,
    duration_ms,
    status: null,
    isTransaction: parentSpanId === null,
    errors: [],
    data: [],
  };
}

describe("time range", () => {
  it("ends presets at the current minute and passes statsPeriod through", () => {
    const now = Date.UTC(2026, 10, 29, 6, 41, 37);
    const range = resolveRange({ kind: "preset", preset: "24h" }, now);
    expect(range.end_ms).toBe(Date.UTC(2026, 10, 29, 6, 41));
    expect(range.end_ms - range.start_ms).toBe(86_400_000);
    expect(statsPeriodOf({ kind: "preset", preset: "14d" })).toBe("14d");
    expect(statsPeriodOf({ kind: "custom", start_ms: 1, end_ms: 2 })).toBeNull();
  });

  it("picks Sentry's interval per window", () => {
    expect(intervalForRange({ start_ms: 0, end_ms: 3_600_000 })).toBe("1m");
    expect(intervalForRange({ start_ms: 0, end_ms: 86_400_000 })).toBe("15m");
    expect(intervalForRange({ start_ms: 0, end_ms: 14 * 86_400_000 })).toBe("4h");
    expect(intervalForRange({ start_ms: 0, end_ms: 90 * 86_400_000 })).toBe("1d");
  });
});

describe("formatting", () => {
  it("prints counts like Sentry's <Count>", () => {
    expect(formatCount(999)).toBe("999");
    expect(formatCount(1000)).toBe("1k");
    expect(formatCount(1234)).toBe("1.2k");
    expect(formatCount(12_345)).toBe("12k");
    expect(formatCount(2_500_000)).toBe("2.5m");
    expect(formatCount(null)).toBe("—");
  });

  it("prints durations, clock durations, ages and percents", () => {
    expect(formatDuration(4.25)).toBe("4.25ms");
    expect(formatDuration(450)).toBe("450ms");
    expect(formatDuration(1250)).toBe("1.25s");
    expect(formatClockDuration(42_000)).toBe("00:42");
    expect(formatClockDuration(3_731_000)).toBe("1:02:11");
    const now = 10 * 86_400_000;
    expect(formatAge(now - 30_000, now)).toBeNull();
    expect(formatAge(now - 5 * 60_000, now)).toBe("5min");
    expect(formatAge(now - 3 * 3_600_000, now)).toBe("3hr");
    expect(formatAge(now - 2 * 86_400_000, now)).toBe("2d");
    expect(formatPercent(99.1234)).toBe("99.123%");
    expect(formatPercent(100)).toBe("100%");
    expect(niceMax(7)).toBe(10);
    expect(niceMax(180)).toBe(200);
  });
});

describe("search completion", () => {
  it("completes keys, then values of a known key", () => {
    const key = completionAt("is:unresolved lev");
    expect(key).toEqual({ kind: "key", prefix: "lev", start: 14 });
    expect(suggestionsFor(key)).toContain("level");
    const text = applyCompletion("is:unresolved lev", key!, "level");
    expect(text).toBe("is:unresolved level:");
    const value = completionAt(text);
    expect(value).toEqual({ kind: "value", key: "level", prefix: "", start: 20 });
    expect(suggestionsFor(value)).toEqual(["fatal", "error", "warning", "info", "debug"]);
    expect(applyCompletion(text, value!, "error")).toBe("is:unresolved level:error ");
  });

  it("keeps a negation in front of the key", () => {
    expect(completionAt("!lev")).toEqual({ kind: "key", prefix: "lev", start: 1 });
  });
});

describe("stack trace", () => {
  const frames = [
    frame("main", false),
    frame("lib1", false),
    frame("handler", true),
    frame("lib2", false),
    frame("throw", false),
  ];

  it("shows app frames and the top frame, folding system runs, newest first", () => {
    const rows = frameRows(exception(frames), false);
    expect(
      rows.map((row) => (row.kind === "frame" ? row.frame.function : `+${row.count}`)),
    ).toEqual(["throw", "+1", "handler", "+2"]);
  });

  it("shows every frame for the full stack and when nothing is in-app", () => {
    expect(frameRows(exception(frames), true)).toHaveLength(5);
    expect(
      frameRows(exception(frames.map((entry) => ({ ...entry, inApp: false }))), false),
    ).toHaveLength(5);
  });

  it("opens the newest in-app frame by default", () => {
    expect(defaultExpandedFrame(exception(frames))).toBe(2);
  });
});

describe("trace waterfall", () => {
  const spans = [
    span("root", null, 0, 100),
    span("b", "root", 50, 10),
    span("a", "root", 10, 30),
    span("a1", "a", 12, 5),
    span("orphan", "missing", 90, 5),
  ];

  it("lays out the tree depth first with children by start time; missing parents become roots", () => {
    const rows = layoutWaterfall(spans, new Set());
    expect(rows.map((row) => `${row.span.spanId}@${row.depth}`)).toEqual([
      "root@0",
      "a@1",
      "a1@2",
      "b@1",
      "orphan@0",
    ]);
    expect(rows[0].childCount).toBe(2);
  });

  it("drops a collapsed span's subtree", () => {
    const rows = layoutWaterfall(spans, new Set(["a"]));
    expect(rows.map((row) => row.span.spanId)).toEqual(["root", "a", "b", "orphan"]);
  });

  it("bounds the trace by its spans", () => {
    expect(traceBounds(spans)).toEqual({ start_ms: 0, end_ms: 100 });
  });
});

describe("crons timeline", () => {
  it("buckets check-ins, keeps the worst status and merges equal neighbours", () => {
    const range = { start_ms: 0, end_ms: 100 };
    const ticks = checkInTicks(
      [
        { id: "1", environment: "prod", status: "ok", dateCreated_ms: 5, duration_ms: 1 },
        { id: "2", environment: "prod", status: "ok", dateCreated_ms: 15, duration_ms: 1 },
        { id: "3", environment: "prod", status: "error", dateCreated_ms: 55, duration_ms: 1 },
        { id: "4", environment: "prod", status: "ok", dateCreated_ms: 57, duration_ms: 1 },
        { id: "5", environment: "prod", status: "missed", dateCreated_ms: 95, duration_ms: null },
      ],
      range,
      10,
    );
    expect(ticks.map((tick) => [tick.status, tick.start_ms, tick.end_ms])).toEqual([
      ["ok", 0, 20],
      ["error", 50, 60],
      ["missed", 90, 100],
    ]);
    expect(ticks[0].counts.ok).toBe(2);
    expect(ticks[1].counts).toEqual({ error: 1, ok: 1 });
  });
});
