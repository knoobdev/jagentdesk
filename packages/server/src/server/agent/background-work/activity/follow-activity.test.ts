import { describe, expect, test } from "vitest";
import type { AgentBackgroundWorkActivityPayload } from "@jagentdesk/protocol/messages";
import { followBackgroundWorkActivity, type ActivityTaskState } from "./follow-activity.js";
import type { ProcessLink, ProcessSample, ProcessTableReader } from "./process-table.js";

/** A process table the test edits between samples. */
function scriptedTable() {
  const table = {
    links: [] as ProcessLink[],
    samples: [] as ProcessSample[],
    sampled: [] as number[][],
  };
  const reader: ProcessTableReader = {
    links: async () => table.links,
    sample: async (pids) => {
      table.sampled.push([...pids]);
      return table.samples.filter((entry) => pids.includes(entry.pid));
    },
    openers: async () => [],
  };
  return { table, reader };
}

function sample(pid: number, ppid: number, args: string): ProcessSample {
  return {
    pid,
    ppid,
    args,
    cpuTimeMs: 0,
    cpuPercent: 0,
    memoryBytes: 1024,
    elapsedSeconds: 1,
    state: "S",
  };
}

function lastHasEnd(pushes: readonly AgentBackgroundWorkActivityPayload[]): boolean {
  return pushes.at(-1)?.milestones.some((milestone) => milestone.kind === "end") === true;
}

async function until(read: () => boolean): Promise<void> {
  const deadline = Date.now() + 3000;
  while (!read()) {
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe("followBackgroundWorkActivity", () => {
  test("samples only the task's tree, ends it with the exit code, and remembers it", async () => {
    const { table, reader } = scriptedTable();
    table.links = [
      { pid: 1, ppid: 0 },
      { pid: 10, ppid: 1 }, // provider
      { pid: 11, ppid: 10 }, // the task (reported pid)
      { pid: 12, ppid: 11 },
      { pid: 99, ppid: 1 }, // unrelated
    ];
    table.samples = [
      sample(11, 10, "sh -c npm test"),
      sample(12, 11, "npm test"),
      sample(99, 1, "x"),
    ];
    let task: ActivityTaskState = { status: "running", exitCode: null, providerPid: 11 };
    const pushes: AgentBackgroundWorkActivityPayload[] = [];
    const stop = await followBackgroundWorkActivity({
      cacheKey: "agent-1/item-1",
      task: () => task,
      providerProcessIds: () => [10],
      outputs: [],
      reader,
      intervalMs: 10,
      onUpdate: (activity) => pushes.push(activity),
    });
    try {
      expect(pushes[0].tree.status).toBe("available");
      expect(pushes[0].tree.processes.map((process) => process.pid)).toEqual([11, 12]);
      expect(table.sampled.every((pids) => !pids.includes(99) && !pids.includes(1))).toBe(true);

      table.links = table.links.filter((link) => link.pid !== 12);
      table.samples = table.samples.filter((entry) => entry.pid !== 12);
      await until(() => pushes.at(-1)?.tree.processes[1]?.state === "exited");

      task = { status: "failed", exitCode: 2, providerPid: 11 };
      await until(() => lastHasEnd(pushes));
      const ended = pushes.at(-1) as AgentBackgroundWorkActivityPayload;
      expect(
        ended.tree.processes.map((process) => [process.pid, process.state, process.exitCode]),
      ).toEqual([
        [11, "exited", 2],
        [12, "exited", null],
      ]);
      expect(ended.milestones.at(-1)).toMatchObject({ kind: "end", status: "failed", exitCode: 2 });
    } finally {
      stop();
    }

    // A viewer who opens the ended task later still sees what ran; nothing is sampled.
    const sampledBefore = table.sampled.length;
    const later: AgentBackgroundWorkActivityPayload[] = [];
    const stopLater = await followBackgroundWorkActivity({
      cacheKey: "agent-1/item-1",
      task: () => task,
      providerProcessIds: () => [10],
      outputs: [],
      reader,
      intervalMs: 10,
      onUpdate: (activity) => later.push(activity),
    });
    stopLater();
    expect(later[0].tree.processes.map((process) => process.state)).toEqual(["exited", "exited"]);
    expect(table.sampled.length).toBe(sampledBefore);
  });

  test("no root: searching for a few samples, then unavailable", async () => {
    const { table, reader } = scriptedTable();
    table.links = [{ pid: 10, ppid: 1 }];
    const pushes: AgentBackgroundWorkActivityPayload[] = [];
    const stop = await followBackgroundWorkActivity({
      task: () => ({ status: "running", exitCode: null, providerPid: null }),
      providerProcessIds: () => [10],
      outputs: [],
      reader,
      intervalMs: 10,
      onUpdate: (activity) => pushes.push(activity),
    });
    try {
      expect(pushes[0].tree).toEqual({ status: "searching", processes: [] });
      await until(() => pushes.at(-1)?.tree.status === "unavailable");
      expect(pushes.at(-1)?.tree).toEqual({
        status: "unavailable",
        reason: "not-found",
        processes: [],
      });
    } finally {
      stop();
    }
  });

  test("a platform without ps says unsupported", async () => {
    const pushes: AgentBackgroundWorkActivityPayload[] = [];
    const stop = await followBackgroundWorkActivity({
      task: () => ({ status: "running", exitCode: null, providerPid: 5 }),
      providerProcessIds: () => [],
      outputs: [],
      reader: { links: async () => null, sample: async () => [], openers: async () => null },
      onUpdate: (activity) => pushes.push(activity),
    });
    stop();
    expect(pushes[0].tree).toEqual({ status: "unavailable", reason: "unsupported", processes: [] });
  });
});
