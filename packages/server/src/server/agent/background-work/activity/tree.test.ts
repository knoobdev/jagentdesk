import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import {
  createProcessTableReader,
  descendantsOf,
  parseClock,
  parseLinks,
  parseSamples,
} from "./process-table.js";
import { findActivityRoot, topmostWriter } from "./root.js";
import { ActivityTreeTracker, describeProcess, WAITING_AFTER_MS } from "./tree.js";

describe("ps parsing", () => {
  test("clock fields from macOS and Linux", () => {
    expect(parseClock("0:00.01")).toBeCloseTo(0.01);
    expect(parseClock("53:21.80")).toBeCloseTo(3201.8);
    expect(parseClock("00:01:05")).toBe(65);
    expect(parseClock("04-10:55:20")).toBe(4 * 86_400 + 10 * 3600 + 55 * 60 + 20);
  });

  test("links and samples", () => {
    expect(parseLinks("    1     0\n  310     1\n\n")).toEqual([
      { pid: 1, ppid: 0 },
      { pid: 310, ppid: 1 },
    ]);
    expect(
      parseSamples(
        "43711 43706 S       0:00.20   1,5   2640       01:05 node /repo/node_modules/.bin/vitest run --token ••••\n" +
          "43712 43711 Z+      0:00.00   0.0      0       00:00 <defunct>\n",
      ),
    ).toEqual([
      {
        pid: 43711,
        ppid: 43706,
        state: "S",
        cpuTimeMs: 200,
        cpuPercent: 1.5,
        memoryBytes: 2640 * 1024,
        elapsedSeconds: 65,
        args: "node /repo/node_modules/.bin/vitest run --token ••••",
      },
      {
        pid: 43712,
        ppid: 43711,
        state: "Z+",
        cpuTimeMs: 0,
        cpuPercent: 0,
        memoryBytes: 0,
        elapsedSeconds: 0,
        args: "<defunct>",
      },
    ]);
  });
});

describe("describeProcess", () => {
  test.each([
    ["/bin/sh -c npm test", "sh", "sh"],
    ["-zsh", "zsh", "zsh"],
    ["node /usr/local/lib/node_modules/npm/bin/npm-cli.js test", "npm", "node"],
    ["node /repo/node_modules/.bin/vitest run", "vitest", "node"],
    ["/opt/node/bin/node /repo/node_modules/vitest/dist/workers/forks.js", "vitest", "node"],
    ["node /repo/node_modules/@playwright/test/cli.js test", "@playwright/test", "node"],
    ["node scripts/run-tests.js", "run-tests", "node"],
    ["node --test test/", "node", "node"],
    ["python3.11 -m pytest -x", "python3.11", "python3.11"],
    ["git fetch origin", "git", "git"],
  ])("%s", (args, name, executable) => {
    expect(describeProcess(args)).toEqual({ name, executable });
  });
});

describe("topmostWriter", () => {
  const links = [
    { pid: 10, ppid: 1 }, // provider
    { pid: 11, ppid: 10 }, // claude's shell wrapper, holds the output file
    { pid: 12, ppid: 11 }, // npm, inherits it
    { pid: 13, ppid: 12 }, // sh -c vitest
    { pid: 20, ppid: 10 }, // another task of the same agent writing elsewhere
  ];

  test("the writer no other writer is above", () => {
    expect(topmostWriter(links, new Set([12, 13, 11]), new Set([10]))).toBe(11);
  });

  test("two unrelated writers: the one with more writers under it", () => {
    expect(topmostWriter(links, new Set([20, 12, 13]), new Set([10]))).toBe(12);
  });
});

describe("ActivityTreeTracker", () => {
  const start = Date.parse("2026-11-29T12:00:00.000Z");
  const sample = (pid: number, ppid: number, args: string, cpuTimeMs: number, elapsed: number) => ({
    pid,
    ppid,
    args,
    cpuTimeMs,
    cpuPercent: 0,
    memoryBytes: 50 * 1024 * 1024,
    elapsedSeconds: elapsed,
    state: "S",
  });

  test("tracks CPU from deltas, keeps exited children, ends with the task's exit code", () => {
    const tree = new ActivityTreeTracker(100);
    tree.update({
      now: start,
      samples: [
        sample(100, 50, "sh -c npm test > /tmp/t.log 2>&1", 10, 5),
        sample(101, 100, "node /usr/lib/node_modules/npm/bin/npm-cli.js test", 500, 4),
        sample(102, 101, "sh -c node scripts/run-tests.js --token abc", 0, 3),
      ],
    });
    expect(
      tree.update({
        now: start + 2000,
        samples: [
          sample(100, 50, "sh -c npm test > /tmp/t.log 2>&1", 10, 7),
          sample(101, 100, "node /usr/lib/node_modules/npm/bin/npm-cli.js test", 1500, 6),
        ],
      }),
    ).toBe(true);
    const nodes = tree.snapshot(start + 2000);
    expect(nodes.map((node) => [node.pid, node.parentPid, node.name, node.state])).toEqual([
      [100, null, "sh", "running"],
      [101, 100, "npm", "running"],
      [102, 101, "sh", "exited"],
    ]);
    // 1000 ms of CPU over 2000 ms.
    expect(nodes[1].cpuPercent).toBe(50);
    expect(nodes[2].command).toBe("sh -c node scripts/run-tests.js --token ••••");
    expect(nodes[2].endedAt).toBe("2026-11-29T12:00:02.000Z");
    expect(nodes[0].startedAt).toBe("2026-11-29T11:59:55.000Z");

    tree.finish({ now: start + 4000, exitCode: 1 });
    const ended = tree.snapshot(start + 4000);
    expect(ended.every((node) => node.state === "exited")).toBe(true);
    expect(ended[0].exitCode).toBe(1);
    expect(ended[0].cpuPercent).toBeNull();
  });

  test("a process idle for 30 s with an idle subtree is waiting; its busy parent is not", () => {
    const tree = new ActivityTreeTracker(1);
    const tick = (now: number, cpu: number) =>
      tree.update({
        now,
        samples: [
          sample(1, 0, "sh -c work", 0, (now - start) / 1000 + 1),
          sample(2, 1, "node busy.js", cpu, (now - start) / 1000 + 1),
          sample(3, 1, "sleep 900", 0, (now - start) / 1000 + 1),
        ],
      });
    tick(start, 0);
    tick(start + WAITING_AFTER_MS, 20_000);
    tick(start + WAITING_AFTER_MS + 2000, 21_000);
    const nodes = tree.snapshot(start + WAITING_AFTER_MS + 2000);
    expect(nodes.find((node) => node.pid === 3)?.waiting).toBe(true);
    expect(nodes.find((node) => node.pid === 2)?.waiting).toBeUndefined();
    expect(nodes.find((node) => node.pid === 1)?.waiting).toBeUndefined();
  });

  test("a process idle for its whole life reads as waiting on first sight", () => {
    const tree = new ActivityTreeTracker(1);
    tree.update({
      now: start,
      samples: [sample(1, 0, "sh -c run", 5, 60), sample(2, 1, "sleep 900", 0, 45)],
    });
    const nodes = tree.snapshot(start);
    expect(nodes.find((node) => node.pid === 2)?.waiting).toBe(true);
    // The parent used 5 ms in 60 s and its only child waits, so it waits too.
    expect(nodes.find((node) => node.pid === 1)?.waiting).toBe(true);
    const fresh = new ActivityTreeTracker(5);
    fresh.update({ now: start, samples: [sample(5, 0, "sleep 900", 0, 10)] });
    expect(fresh.snapshot(start)[0].waiting).toBeUndefined();
  });

  test("a runner between two test files is not waiting", () => {
    const tree = new ActivityTreeTracker(1);
    // The runner and its reporter have been idle for a minute; a test file just ended.
    tree.update({
      now: start,
      samples: [
        sample(1, 0, "node run-tests.js", 0, 60),
        sample(2, 1, "sleep 900", 0, 60),
        sample(3, 1, "node test/a.test.js", 900, 1),
      ],
    });
    tree.update({
      now: start + 2000,
      samples: [sample(1, 0, "node run-tests.js", 0, 62), sample(2, 1, "sleep 900", 0, 62)],
    });
    const nodes = tree.snapshot(start + 2000);
    expect(nodes.find((node) => node.pid === 1)?.waiting).toBeUndefined();
    expect(nodes.find((node) => node.pid === 2)?.waiting).toBe(true);
  });

  test("an exiting process's (node) placeholder keeps the real command", () => {
    const tree = new ActivityTreeTracker(1);
    tree.update({
      now: start,
      samples: [sample(1, 0, "sh -c x", 0, 5), sample(2, 1, "node test/b.test.js", 50, 1)],
    });
    tree.update({
      now: start + 2000,
      samples: [sample(1, 0, "sh -c x", 0, 7), sample(2, 1, "(node)", 60, 3)],
    });
    const fresh = new ActivityTreeTracker(3);
    fresh.update({ now: start, samples: [sample(3, 0, "(node)", 0, 0)] });
    expect(tree.snapshot(start + 2000)[1]).toMatchObject({
      name: "b.test",
      command: "node test/b.test.js",
    });
    expect(fresh.snapshot(start)[0]).toMatchObject({ name: "node", command: "node" });
  });

  test("the root leaving the table ends the tree", () => {
    const tree = new ActivityTreeTracker(7);
    tree.update({ now: start, samples: [sample(7, 1, "sleep 1", 0, 0)] });
    expect(tree.update({ now: start + 2000, samples: [] })).toBe(false);
    expect(tree.finished).toBe(true);
    expect(tree.snapshot(start + 2000)[0].state).toBe("exited");
  });
});

// A real process tree: a "provider" shell runs a task whose subshell writes the task's log,
// and an unrelated process outside the provider also holds the log open.
describe.skipIf(process.platform === "win32")("root detection with real processes", () => {
  let dir: string;
  const started: ChildProcess[] = [];

  beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), "bg-activity-root-")));
  });

  afterEach(() => {
    for (const child of started.splice(0)) {
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {
        // Already gone.
      }
    }
    rmSync(dir, { recursive: true, force: true });
  });

  function start(command: string): ChildProcess {
    const child = spawn("/bin/sh", ["-c", command], { detached: true, stdio: "ignore" });
    started.push(child);
    return child;
  }

  async function waitFor<T>(read: () => Promise<T | null>): Promise<T> {
    const deadline = Date.now() + 8000;
    for (;;) {
      const value = await read();
      if (value !== null) return value;
      if (Date.now() > deadline) throw new Error("timed out");
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  test("finds the topmost writer under the provider and samples only its tree", async () => {
    const log = join(dir, "t.log");
    // `; :` keeps each shell from exec'ing into its last command, so the levels stay.
    const provider = start(`sh -c '(sh -c "sleep 30; :" & sleep 30; wait) > ${log} 2>&1; :' ; :`);
    const outsider = start(`sleep 0.2; tail -f ${log} > /dev/null; :`);
    const reader = createProcessTableReader();
    const providerPid = provider.pid as number;

    const root = await waitFor(async () => {
      const links = await reader.links();
      if (!links) throw new Error("ps is required for this test");
      const outsiderUp = (
        await reader.openers({
          pids: [...descendantsOf(links, [outsider.pid as number])],
          paths: [log],
        })
      )?.length;
      if (!outsiderUp) return null;
      return findActivityRoot({
        reader,
        links,
        providerPid: null,
        providerProcessIds: [providerPid],
        files: [log],
      });
    });

    const links = (await reader.links()) ?? [];
    const underProvider = descendantsOf(links, [providerPid]);
    const outsiderTree = descendantsOf(links, [outsider.pid as number]);
    expect(underProvider.has(root)).toBe(true);
    expect(root).not.toBe(providerPid);
    expect(outsiderTree.has(root)).toBe(false);

    const tree = new ActivityTreeTracker(root);
    const samples = await reader.sample(tree.livePids(links));
    tree.update({ samples, now: Date.now() });
    const nodes = tree.snapshot(Date.now());
    // The subshell, the inner `sh -c`, and two sleeps; three levels deep.
    expect(nodes[0]).toMatchObject({ pid: root, parentPid: null, state: "running" });
    expect(nodes.filter((node) => node.name === "sleep")).toHaveLength(2);
    expect(nodes.some((node) => node.parentPid !== root && node.parentPid !== null)).toBe(true);
    // Nothing from outside the task's tree, not even the outsider holding the same file.
    for (const node of nodes) expect(outsiderTree.has(node.pid)).toBe(false);
    for (const node of nodes) expect(underProvider.has(node.pid)).toBe(true);

    process.kill(-providerPid, "SIGTERM");
    await waitFor(async () => {
      const next = (await reader.links()) ?? [];
      const alive = await reader.sample(tree.livePids(next));
      return tree.update({ samples: alive, now: Date.now() }) ? null : true;
    });
    expect(tree.snapshot(Date.now()).every((node) => node.state === "exited")).toBe(true);
  }, 20_000);

  test("a pid the provider reported wins", async () => {
    const child = start("sleep 30; :");
    const reader = createProcessTableReader();
    const links = (await reader.links()) ?? [];
    await expect(
      findActivityRoot({
        reader,
        links,
        providerPid: child.pid as number,
        providerProcessIds: [],
        files: [],
      }),
    ).resolves.toBe(child.pid);
  });

  test("nothing writes the files yet: no root", async () => {
    const provider = start("sleep 30; :");
    const reader = createProcessTableReader();
    const links = (await reader.links()) ?? [];
    await expect(
      findActivityRoot({
        reader,
        links,
        providerPid: null,
        providerProcessIds: [provider.pid as number],
        files: [join(dir, "never.log")],
      }),
    ).resolves.toBeNull();
  });
});
