import { describe, expect, test } from "vitest";
import { guardPolling, POLL_NOTE_AFTER } from "./poll-guard.js";
import type { JAgentDeskToolCatalog, JAgentDeskToolResult } from "./types.js";

const catalog = { tools: new Map(), getTool: () => undefined, executeTool: async () => ({ content: [] }) } as unknown as JAgentDeskToolCatalog;
const output = (text: string): JAgentDeskToolResult => ({ content: [{ type: "text", text }] });
const noted = (result: JAgentDeskToolResult) => JSON.stringify(result.content).includes("jagentdesk-note");

describe("poll guard", () => {
  test("notes the third unchanged status check and resets when the output changes", () => {
    const input = { terminalId: "t1" };
    expect(noted(guardPolling(catalog, "capture_terminal", input, output("building"), 1_000))).toBe(false);
    expect(noted(guardPolling(catalog, "capture_terminal", input, output("building"), 2_000))).toBe(false);
    const third = guardPolling(catalog, "capture_terminal", input, output("building"), 3_000);
    expect(POLL_NOTE_AFTER).toBe(3);
    expect(noted(third)).toBe(true);
    expect(noted(guardPolling(catalog, "capture_terminal", input, output("done"), 4_000))).toBe(false);
  });

  test("leaves other tools, other inputs, errors and slow repeats alone", () => {
    for (let i = 0; i < 5; i += 1) {
      expect(noted(guardPolling(catalog, "browser_snapshot", {}, output("same"), i))).toBe(false);
      expect(noted(guardPolling(catalog, "remote_job_output", { jobId: `j${i}` }, output("same"), i))).toBe(false);
      expect(noted(guardPolling(catalog, "docker_logs", {}, { ...output("same"), isError: true }, i))).toBe(false);
      expect(noted(guardPolling(catalog, "schedule_logs", {}, output("same"), i * 500_000))).toBe(false);
    }
  });

  test("points a remote job poller at remote_job_wait", () => {
    let last = output("");
    for (let i = 0; i < 3; i += 1) last = guardPolling(catalog, "remote_job_output", { jobId: "x" }, output("running"), i);
    expect(JSON.stringify(last.content)).toContain("remote_job_wait");
  });
});
