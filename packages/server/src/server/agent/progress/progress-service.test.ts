import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pino from "pino";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { progressNudgeHooks } from "../providers/claude/agent.js";
import { AgentProgressService, type ProgressBackgroundItem } from "./progress-service.js";
import { AgentProgressStore } from "./progress-store.js";

const START = Date.parse("2026-11-30T10:00:00Z");
const BOARD = {
  items: [
    { id: "a", label: "A", status: "done" as const },
    { id: "b", label: "B", status: "doing" as const, progress: { current: 9, total: 6 } },
  ],
};

describe("AgentProgressService", () => {
  let dir: string;
  let now: number;
  let items: ProgressBackgroundItem[];
  let changes: string[];
  let service: AgentProgressService;

  beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), "agent-progress-")));
    now = START;
    items = [];
    changes = [];
    service = new AgentProgressService({
      store: new AgentProgressStore(
        async (agentId) => join(dir, `${agentId}.progress.json`),
        pino({ level: "silent" }),
      ),
      logger: pino({ level: "silent" }),
      agentCwd: () => dir,
      shellCalls: () => [],
      backgroundItems: () => items,
      ledger: async () => ({ goal: "Ship it", openItems: ["Docs"], nextStep: null }),
      onSummaryChange: (agentId) => changes.push(agentId),
      writers: async (paths) => new Map(paths.map((path) => [path, []])),
      now: () => now,
    });
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test("detached coders join the inferred coders and the summary counts their groups", async () => {
    const detachedCoder = {
      id: "detached:4242:4243",
      label: "launch.sh",
      cli: "claude",
      command: "node ~/fake/claude -p apply",
      startedAt: new Date(START).toISOString(),
      state: "running",
      exitCode: null,
      logFile: "coder.log",
      lastLogLine: "step 3",
      lastLogAt: null,
      workdir: null,
      branch: null,
      commits: [],
      detachedGroupId: "4242",
    };
    const samples: boolean[] = [];
    const withDetached = new AgentProgressService({
      store: new AgentProgressStore(
        async (agentId) => join(dir, `${agentId}.progress.json`),
        pino({ level: "silent" }),
      ),
      logger: pino({ level: "silent" }),
      agentCwd: () => dir,
      shellCalls: () => [],
      backgroundItems: () => [],
      ledger: async () => null,
      onSummaryChange: () => undefined,
      detached: {
        count: () => 1,
        coders: async (_agentId, sample) => {
          samples.push(sample);
          return [detachedCoder];
        },
      },
      writers: async (paths) => new Map(paths.map((path) => [path, []])),
      now: () => now,
    });
    expect(withDetached.summary("agent")).toEqual({
      done: 0,
      total: 0,
      updatedAt: null,
      detached: 1,
    });
    const progress = await withDetached.get("agent");
    expect(progress.inferred.coders).toEqual([detachedCoder]);
    expect(samples).toEqual([true]);
  });

  test("a report replaces the board, keeps the old one in history and survives a restart", async () => {
    await service.report("agent", BOARD);
    expect(service.summary("agent")).toEqual({
      done: 1,
      total: 2,
      updatedAt: new Date(START).toISOString(),
    });
    now += 60_000;
    await service.report("agent", { ...BOARD, title: "Second" });
    expect(changes).toEqual(["agent", "agent"]);
    const progress = await service.get("agent", { sample: false });
    expect(progress.board).toMatchObject({ title: "Second", revision: 2 });
    // A count past its total is clamped.
    expect(progress.board?.items[1].progress).toEqual({ current: 6, total: 6 });
    expect(progress.history).toEqual([
      { revision: 1, updatedAt: new Date(START).toISOString(), title: null, done: 1, total: 2 },
    ]);
    expect(progress.inferred.ledger).toEqual({
      goal: "Ship it",
      openItems: ["Docs"],
      nextStep: null,
    });

    service.forget("agent");
    expect(service.summary("agent")).toBeUndefined();
    await service.warm("agent");
    expect(service.summary("agent")?.total).toBe(2);
  });

  test("the reminder: after a background task ends, and when the board is 10 min old while work runs", async () => {
    await service.report("agent", BOARD);
    expect(service.takeNudge("agent")).toBeNull();

    // A background task ends two minutes later: one reminder, then none.
    now += 2 * 60_000;
    service.observeBackgroundWork("agent", true);
    expect(service.takeNudge("agent")).toBe(
      "[JAgentDesk] Progress board is 2 min old — update it with report_progress if anything changed.",
    );
    expect(service.takeNudge("agent")).toBeNull();

    // Reporting clears a pending end.
    service.observeBackgroundWork("agent", true);
    await service.report("agent", BOARD);
    expect(service.takeNudge("agent")).toBeNull();

    // Old board but nothing runs: no reminder.
    now += 11 * 60_000;
    expect(service.takeNudge("agent")).toBeNull();
    // Old board while work runs: one reminder, then quiet for 10 minutes.
    items = [running("bg-1", "sleep 600")];
    expect(service.takeNudge("agent")).toContain("Progress board is 11 min old");
    now += 5 * 60_000;
    expect(service.takeNudge("agent")).toBeNull();
    now += 6 * 60_000;
    expect(service.takeNudge("agent")).toContain("Progress board is 22 min old");
  });

  test("no board yet while work runs", () => {
    items = [running("bg-1", "sleep 600")];
    expect(service.takeNudge("agent")).toBe(
      "[JAgentDesk] There is no progress board yet — update it with report_progress if anything changed.",
    );
  });

  test("a waiting task is explained from its script, counting checks as the loop runs", async () => {
    const script = join(dir, "wait-apply.sh");
    writeFileSync(
      script,
      "#!/bin/zsh\nuntil grep -q 'Apply complete' /tmp/apply.log; do\n  sleep 120\ndone\n",
    );
    items = [{ ...running("bg-1", `zsh ${script}`), description: "Wait for the apply" }];
    now = START + 5 * 60_000;
    const { inferred } = await service.get("agent", { sample: false });
    expect(inferred.waits).toEqual([
      {
        itemId: "bg-1",
        label: "Wait for the apply",
        condition: { kind: "log-match", target: "apply.log", pattern: "Apply complete" },
        intervalSeconds: 120,
        checks: 3,
        startedAt: new Date(START).toISOString(),
        nextCheckAt: new Date(START + 6 * 60_000).toISOString(),
      },
    ]);
    expect(service.summary("agent")?.inferred).toBe(1);
  });

  test("a coder started as background work exits with its code and keeps its last log line", async () => {
    const log = join(dir, "logA");
    writeFileSync(log, "starting\n\u001b[32mphase 2/3 done\u001b[0m\n\n");
    items = [
      {
        ...running("bg-2", `claude -p "$(cat brief-auth.md)" > ${log} 2>&1`),
        status: "failed",
        exitCode: 3,
      },
    ];
    const { inferred } = await service.get("agent", { sample: true });
    expect(inferred.coders).toEqual([
      expect.objectContaining({
        label: "brief-auth",
        cli: "claude",
        state: "exited",
        exitCode: 3,
        logFile: "logA",
        lastLogLine: "phase 2/3 done",
      }),
    ]);
  });
});

describe("progressNudgeHooks", () => {
  test("adds the due reminder to the next tool result once", async () => {
    const due = ["[JAgentDesk] remind"];
    const [matcher] = progressNudgeHooks(() => due.shift() ?? null);
    const run = () =>
      matcher.hooks[0]({ hook_event_name: "PostToolUse", tool_name: "Bash" } as never, undefined, {
        signal: new AbortController().signal,
      });
    expect(await run()).toEqual({
      hookSpecificOutput: {
        hookEventName: "PostToolUse",
        additionalContext: "[JAgentDesk] remind",
      },
    });
    expect(await run()).toEqual({});
    expect(progressNudgeHooks(undefined)).toEqual([]);
  });
});

function running(id: string, command: string): ProgressBackgroundItem {
  return {
    id,
    command,
    description: null,
    startedAt: new Date(START).toISOString(),
    status: "running",
    exitCode: null,
    cwd: null,
  };
}
