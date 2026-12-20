import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";

import { describeCheckForAgent, runScheduleCheck } from "./check.js";

describe("schedule check", () => {
  it("needs no agent when the command exits 0", async () => {
    const result = await runScheduleCheck({ command: "echo all good", cwd: tmpdir() });
    expect(result).toMatchObject({ needsAgent: false, exitCode: 0, timedOut: false, output: "all good" });
  });

  it("needs the agent when the command fails, and keeps what it printed", async () => {
    const result = await runScheduleCheck({ command: "echo 2 tests failed >&2; exit 3", cwd: tmpdir() });
    expect(result).toMatchObject({ needsAgent: true, exitCode: 3, output: "2 tests failed" });
    expect(describeCheckForAgent("npm test", result)).toBe(
      "Before this run the check command `npm test` exited with code 3, which is why you were started. Its output (last lines):\n2 tests failed",
    );
  });

  it("stops a command that runs past its time and starts the agent", async () => {
    const result = await runScheduleCheck({ command: "sleep 30", cwd: tmpdir(), timeoutSeconds: 1 });
    expect(result).toMatchObject({ needsAgent: true, timedOut: true });
    expect(result.durationMs).toBeLessThan(5000);
  });
});
