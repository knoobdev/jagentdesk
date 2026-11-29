import { describe, expect, test } from "vitest";
import { countChecks, explainWaitLoop } from "./wait-explain.js";

describe("explainWaitLoop", () => {
  test("waits for a file to exist (A4.27g.2)", () => {
    expect(explainWaitLoop("while ! [ -f done ]; do sleep 120; done")).toEqual({
      condition: { kind: "file-exists", target: "done" },
      intervalSeconds: 120,
    });
    expect(explainWaitLoop("until test -e /tmp/run/ready.flag\ndo\n  sleep 2m\ndone")).toEqual({
      condition: { kind: "file-exists", target: "ready.flag" },
      intervalSeconds: 120,
    });
  });

  test("waits for a process to exit", () => {
    expect(explainWaitLoop("while kill -0 4242 2>/dev/null; do sleep 30; done")).toEqual({
      condition: { kind: "process-exit", target: "4242" },
      intervalSeconds: 30,
    });
  });

  test("waits for a line in a log, written as while true … break", () => {
    const script = [
      "#!/bin/zsh",
      "# wait for the apply to finish",
      "while true; do",
      '  if grep -q "Apply complete" /tmp/apply.log; then',
      "    break",
      "  fi",
      "  sleep 60",
      "done",
      "echo done",
    ].join("\n");
    expect(explainWaitLoop(script)).toEqual({
      condition: { kind: "log-match", target: "apply.log", pattern: "Apply complete" },
      intervalSeconds: 60,
    });
  });

  test("an unknown condition is shown as its command, and no loop is nothing", () => {
    expect(explainWaitLoop("until curl -sf localhost:3000/health; do sleep 5; done")).toEqual({
      condition: { kind: "command", target: "curl -sf localhost:3000/health" },
      intervalSeconds: 5,
    });
    expect(explainWaitLoop("npm test > t.log 2>&1")).toBeNull();
  });
});

describe("countChecks", () => {
  test("one at start plus one per full interval", () => {
    const startedAtMs = Date.parse("2026-11-30T10:00:00Z");
    expect(countChecks({ startedAtMs, nowMs: startedAtMs + 1000, intervalSeconds: 120 })).toEqual({
      checks: 1,
      nextCheckAtMs: startedAtMs + 120_000,
    });
    expect(
      countChecks({ startedAtMs, nowMs: startedAtMs + 250_000, intervalSeconds: 120 }),
    ).toEqual({ checks: 3, nextCheckAtMs: startedAtMs + 360_000 });
  });
});
