import { describe, expect, test } from "vitest";
import type { AgentProgressWait } from "@jagentdesk/protocol/agent-progress";
import { i18n } from "@/i18n/i18next";
import { describeWait, formatInterval, itemStatus } from "./format";

function wait(overrides: Partial<AgentProgressWait>): AgentProgressWait {
  return {
    itemId: "bg-1",
    label: "wait",
    condition: { kind: "file-exists", target: "done" },
    intervalSeconds: 120,
    checks: 1,
    startedAt: "2026-11-30T10:00:00.000Z",
    nextCheckAt: "2026-11-30T10:02:00.000Z",
    ...overrides,
  };
}

describe("progress format", () => {
  test("the wait sentence of spec 04 §27g", async () => {
    await i18n.changeLanguage("en");
    expect(describeWait(wait({}))).toBe(
      "Waits for done to exist · checks every 2 min · 1 check so far",
    );
    expect(
      describeWait(
        wait({
          condition: { kind: "log-match", target: "apply.log", pattern: "Apply complete" },
          intervalSeconds: 30,
          checks: 7,
        }),
      ),
    ).toBe("Waits for “Apply complete” in apply.log · checks every 30 s · 7 checks so far");
    expect(describeWait(wait({ condition: null, intervalSeconds: null, checks: null }))).toBe(
      "Waits for a condition in its loop",
    );
  });

  test("intervals and unknown statuses", async () => {
    await i18n.changeLanguage("en");
    expect(formatInterval(90)).toBe("1.5 min");
    expect(formatInterval(7200)).toBe("2 h");
    expect(itemStatus("paused")).toBe("todo");
    expect(itemStatus("blocked")).toBe("blocked");
  });
});
