import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { AgentBackgroundWorkActivityPayload } from "@jagentdesk/protocol/messages";
import {
  createDaemonTestContext,
  type DaemonTestContext,
} from "./test-utils/daemon-test-context.js";
import {
  createProcessTableReader,
  descendantsOf,
} from "./agent/background-work/activity/process-table.js";

// ADR-0068 / A4.27c.9 through a daemon and its client. The fake Codex provider runs the
// background command for real as the daemon's child and, like Codex and Claude, reports no pid
// for it, so the daemon finds the tree through the file the command writes.

/** A real npm project whose test script runs three test files one after another. */
function writeSampleProject(cwd: string): void {
  writeFileSync(
    join(cwd, "package.json"),
    JSON.stringify(
      {
        name: "activity-sample",
        version: "1.0.0",
        private: true,
        scripts: { test: "node scripts/run-tests.js --token abc123" },
      },
      null,
      2,
    ),
  );
  mkdirSync(join(cwd, "scripts"));
  mkdirSync(join(cwd, "test"));
  writeFileSync(
    join(cwd, "scripts", "run-tests.js"),
    [
      'const { spawnSync } = require("node:child_process");',
      'const { readdirSync } = require("node:fs");',
      'const files = readdirSync("test").filter((f) => f.endsWith(".test.js")).sort();',
      "let passed = 0;",
      "let failed = 0;",
      "files.forEach((file, index) => {",
      "  console.log(`Running test ${index + 1}/${files.length}: test/${file}`);",
      '  const run = spawnSync(process.execPath, [`test/${file}`], { stdio: "inherit" });',
      "  if (run.status === 0) passed++;",
      "  else failed++;",
      "});",
      "console.log(`Tests: ${passed} passed, ${failed} failed`);",
      "process.exit(failed ? 1 : 0);",
      "",
    ].join("\n"),
  );
  for (const name of ["a", "b", "c"]) {
    writeFileSync(
      join(cwd, "test", `${name}.test.js`),
      [
        'const assert = require("node:assert");',
        "setTimeout(() => {",
        `  assert.strictEqual(${name === "b" ? "2 + 2" : "1 + 1"}, ${name === "b" ? 4 : 2});`,
        `  console.log("ok - ${name}");`,
        "}, 3000);",
        "",
      ].join("\n"),
    );
  }
}

describe("background work activity", () => {
  let ctx: DaemonTestContext;
  let cwd: string;

  beforeEach(async () => {
    ctx = await createDaemonTestContext();
    cwd = realpathSync(mkdtempSync(join(tmpdir(), "bg-activity-e2e-")));
  }, 30_000);

  afterEach(async () => {
    await ctx.cleanup();
    rmSync(cwd, { recursive: true, force: true });
  }, 30_000);

  test("a sequential npm test run shows its tree, growing progress and the summary", async () => {
    writeSampleProject(cwd);
    const log = join(cwd, "t.log");
    const agent = await ctx.client.createAgent({ provider: "codex", cwd, title: "activity" });
    await ctx.client.sendMessage(
      agent.id,
      `Start background shell: sh -c "npm_config_update_notifier=false npm test > ${log} 2>&1"`,
    );
    await ctx.client.waitForFinish(agent.id, 15_000);
    const [item] = await ctx.client.listAgentBackgroundWork(agent.id);
    expect(ctx.client.getLastServerInfoMessage()?.features?.backgroundWorkActivity).toBe(true);

    const pushes: Array<{ at: number; activity: AgentBackgroundWorkActivityPayload }> = [];
    const release = await ctx.client.subscribeAgentBackgroundWorkActivity({
      agentId: agent.id,
      itemId: item.id,
      onActivity: (activity) => pushes.push({ at: Date.now(), activity }),
    });
    const reader = createProcessTableReader();
    let deepest = 0;
    let outsideTree = 0;
    try {
      // While it runs: a tree of at least three levels whose every process is under its root.
      const checkLatest = async () => {
        const processes = pushes.at(-1)?.activity.tree.processes ?? [];
        const running = runningOf(processes);
        const root = processes.find(isRoot);
        if (!root || running.length === 0) return 0;
        const underRoot = descendantsOf((await reader.links()) ?? [], [root.pid]);
        for (const process of running) if (!underRoot.has(process.pid)) outsideTree++;
        deepest = Math.max(deepest, depthOf(processes));
        return deepest;
      };
      await expect.poll(checkLatest, { timeout: 10_000, interval: 300 }).toBeGreaterThanOrEqual(3);

      const ended = () => pushes.at(-1)?.activity.milestones.some(isEnd);
      await expect.poll(ended, { timeout: 20_000, interval: 300 }).toBe(true);
    } finally {
      release();
    }

    const final = pushes.at(-1)?.activity as AgentBackgroundWorkActivityPayload;
    const processes = final.tree.processes;
    const names = processes.map((process) => process.name);
    // Both `sh -c` levels exec into their only command (bash does for a single simple
    // command), so the root is npm itself: npm → the runner (npm's own `sh -c` exec'd too) →
    // one node per test file, one after another.
    expect(processes.find((process) => process.parentPid === null)?.name).toBe("npm");
    // A file that ran before the first sample is not in the tree; the later ones are.
    expect(names).toEqual(expect.arrayContaining(["npm", "run-tests", "b.test", "c.test"]));
    const runnerPid = processes.find((process) => process.name === "run-tests")?.pid;
    const testFiles = processes.filter((process) => process.name.endsWith(".test"));
    expect(testFiles.length).toBeGreaterThanOrEqual(2);
    for (const file of testFiles) expect(file.parentPid).toBe(runnerPid);
    expect(processes.every((process) => process.state === "exited")).toBe(true);
    expect(processes.find((process) => process.parentPid === null)?.exitCode).toBe(0);
    expect(outsideTree).toBe(0);
    expect(processes.some((process) => process.pid === process.parentPid)).toBe(false);
    expect(processes.some((process) => process.pid === globalThis.process.pid)).toBe(false);

    // The runner's `--token abc123` is masked wherever a command line shows it.
    const runner = processes.find((process) => process.name === "run-tests");
    expect(runner?.command).toContain("--token ••••");
    expect(JSON.stringify(pushes)).not.toContain("abc123");

    // The bar follows the tests that ran, in order, up to all three.
    const progress = pushes
      .map((push) => push.activity.progress)
      .filter((value) => value !== undefined)
      .map((value) => `${value.current}/${value.total} ${value.unit}`);
    const steps = [...new Set(progress)];
    expect(steps.length).toBeGreaterThanOrEqual(2);
    expect(steps).toEqual(["1/3 tests", "2/3 tests", "3/3 tests"].slice(3 - steps.length));

    // Milestones: the test phase, the summary, the end.
    expect(final.milestones.map((milestone) => milestone.kind)).toEqual(["phase", "tests", "end"]);
    expect(final.milestones[0]).toMatchObject({ phase: "test" });
    expect(final.milestones[1]).toMatchObject({ passed: 3, failed: 0 });
    expect(final.milestones[2]).toMatchObject({ status: "finished", exitCode: 0 });

    // Updates while running come at least every 2 s (one sample period plus slack).
    const running = pushes.filter((push) => runningOf(push.activity.tree.processes).length > 0);
    for (let index = 1; index < running.length; index++) {
      expect(running[index].at - running[index - 1].at).toBeLessThanOrEqual(2600);
    }
  }, 60_000);

  test("another agent's item and daemon items are refused", async () => {
    const agent = await ctx.client.createAgent({ provider: "codex", cwd, title: "a" });
    const other = await ctx.client.createAgent({ provider: "codex", cwd, title: "b" });
    await ctx.client.sendMessage(agent.id, "Start background shell: sleep 20");
    await ctx.client.waitForFinish(agent.id, 15_000);
    const [item] = await ctx.client.listAgentBackgroundWork(agent.id);
    await expect(
      ctx.client.subscribeAgentBackgroundWorkActivity({
        agentId: other.id,
        itemId: item.id,
        onActivity: () => undefined,
      }),
    ).rejects.toThrow(/not found|inventory/i);
    const pushes: AgentBackgroundWorkActivityPayload[] = [];
    const release = await ctx.client.subscribeAgentBackgroundWorkActivity({
      agentId: agent.id,
      itemId: item.id,
      onActivity: (activity) => pushes.push(activity),
    });
    try {
      // `sleep 20` writes no file, so there is nothing to find its process by.
      await expect
        .poll(() => pushes.at(-1)?.tree.status, { timeout: 10_000, interval: 300 })
        .toBe("unavailable");
      expect(pushes.at(-1)?.tree).toEqual({
        status: "unavailable",
        reason: "not-found",
        processes: [],
      });
    } finally {
      release();
      await ctx.client.stopAgentBackgroundWork(agent.id, item).catch(() => undefined);
    }
  }, 30_000);
});

type ActivityProcess = AgentBackgroundWorkActivityPayload["tree"]["processes"][number];

function runningOf(processes: readonly ActivityProcess[]): ActivityProcess[] {
  return processes.filter((process) => process.state === "running");
}

function isRoot(process: ActivityProcess): boolean {
  return process.parentPid === null;
}

function isEnd(milestone: AgentBackgroundWorkActivityPayload["milestones"][number]): boolean {
  return milestone.kind === "end";
}

function depthOf(processes: AgentBackgroundWorkActivityPayload["tree"]["processes"]): number {
  const parent = new Map(processes.map((process) => [process.pid, process.parentPid]));
  let deepest = 0;
  for (const process of processes) {
    let depth = 1;
    let up = parent.get(process.pid);
    while (up !== null && up !== undefined && depth < 64) {
      depth++;
      up = parent.get(up);
    }
    deepest = Math.max(deepest, depth);
  }
  return deepest;
}
