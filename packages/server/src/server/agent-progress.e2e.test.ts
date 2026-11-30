import { execFileSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { AgentProgress, AgentProgressCoder } from "@jagentdesk/protocol/agent-progress";
import type { AgentSnapshotPayload } from "@jagentdesk/protocol/messages";
import {
  createDaemonTestContext,
  type DaemonTestContext,
} from "./test-utils/daemon-test-context.js";

// ADR-0073 / spec 04 §27g through a daemon, its client, and the agent MCP endpoint the agent
// itself calls. The fake Codex provider runs "Run shell:" and "Start background shell:" commands
// for real, so the coders below are real processes writing real logs and commits.

const FOUR_PARTS = {
  title: "Ship the API",
  items: [
    { id: "schema", label: "Schema", status: "done", done: "Tables and migrations" },
    {
      id: "handlers",
      label: "Handlers",
      status: "doing",
      doing: "Orders endpoint",
      progress: { current: 3, total: 6 },
    },
    { id: "review", label: "Review", status: "waiting", waitingOn: "CI on PR #12" },
    { id: "docs", label: "Docs", status: "todo" },
  ],
  next: ["Merge after CI"],
};

/** A stand-in `claude` CLI: prints, commits in its folder, prints again, then waits for a flag. */
function writeFakeClaude(bin: string): void {
  writeFileSync(
    join(bin, "claude"),
    [
      "#!/bin/sh",
      'name="$(basename "$PWD")"',
      'echo "[$name] reading the brief"',
      "sleep 1",
      'echo "change from $name" > "change-$name.txt"',
      'git add . && git commit -q -m "feat($name): first change"',
      'echo "[$name] committed the first change"',
      'while [ ! -f "$STOP_FILE" ]; do sleep 0.2; done',
      'echo "[$name] done"',
      "",
    ].join("\n"),
  );
  chmodSync(join(bin, "claude"), 0o755);
}

function git(cwd: string, ...args: string[]): void {
  execFileSync("git", args, { cwd, stdio: "ignore" });
}

describe("agent progress", () => {
  let ctx: DaemonTestContext;
  let root: string;
  let mcp: Client | null = null;

  beforeEach(async () => {
    ctx = await createDaemonTestContext();
    root = realpathSync(mkdtempSync(join(tmpdir(), "agent-progress-e2e-")));
  }, 30_000);

  afterEach(async () => {
    writeFileSync(join(root, "stop"), "");
    await mcp?.close().catch(() => undefined);
    mcp = null;
    await ctx.cleanup();
    rmSync(root, { recursive: true, force: true });
  }, 30_000);

  async function agentMcp(agentId: string): Promise<Client> {
    const client = new Client({ name: "agent-progress-e2e", version: "1" });
    await client.connect(
      new StreamableHTTPClientTransport(
        new URL(`http://127.0.0.1:${ctx.daemon.port}/mcp/agents?callerAgentId=${agentId}`),
      ),
    );
    mcp = client;
    return client;
  }

  function latestPayload(agentId: string): () => AgentSnapshotPayload | null {
    let latest: AgentSnapshotPayload | null = null;
    ctx.client.on("agent_update", (message) => {
      if (message.payload.kind === "upsert" && message.payload.agent.id === agentId)
        latest = message.payload.agent;
    });
    return () => latest;
  }

  test("A4.27g.1: report_progress shows on the pill and the panel within a second", async () => {
    const agent = await ctx.client.createAgent({ provider: "codex", cwd: root, title: "board" });
    expect(ctx.client.getLastServerInfoMessage()?.features?.agentProgress).toBe(true);
    const payload = latestPayload(agent.id);
    const pushes: Array<{ at: number; progress: AgentProgress }> = [];
    const release = await ctx.client.subscribeAgentProgress({
      agentId: agent.id,
      onProgress: (progress) => pushes.push({ at: Date.now(), progress }),
    });
    try {
      const tools = await agentMcp(agent.id);
      const listed = await tools.listTools();
      expect(listed.tools.map((tool) => tool.name)).toContain("report_progress");

      const calledAt = Date.now();
      const result = await tools.callTool({ name: "report_progress", arguments: FOUR_PARTS });
      expect(result.isError).not.toBe(true);
      await expect
        .poll(() => payload()?.progress, { timeout: 1000, interval: 25 })
        .toEqual({
          done: 1,
          total: 4,
          updatedAt: expect.any(String),
        });
      await expect
        .poll(() => pushes.at(-1)?.progress.board?.revision, { timeout: 1000, interval: 25 })
        .toBe(1);
      expect(pushes.at(-1)!.at - calledAt).toBeLessThanOrEqual(1000);
      expect(pushes.at(-1)!.progress.board).toMatchObject({
        title: "Ship the API",
        next: ["Merge after CI"],
        items: [
          { id: "schema", status: "done", done: "Tables and migrations" },
          { id: "handlers", status: "doing", progress: { current: 3, total: 6 } },
          { id: "review", status: "waiting", waitingOn: "CI on PR #12" },
          { id: "docs", status: "todo" },
        ],
      });

      const changedAt = Date.now();
      await tools.callTool({
        name: "report_progress",
        arguments: {
          ...FOUR_PARTS,
          items: FOUR_PARTS.items.map((item) =>
            item.id === "handlers" ? { ...item, progress: { current: 4, total: 6 } } : item,
          ),
        },
      });
      await expect
        .poll(() => pushes.at(-1)?.progress.board?.items[1]?.progress, {
          timeout: 1000,
          interval: 25,
        })
        .toEqual({ current: 4, total: 6 });
      expect(pushes.at(-1)!.at - changedAt).toBeLessThanOrEqual(1000);
      expect(pushes.at(-1)!.progress.history).toEqual([
        expect.objectContaining({ revision: 1, done: 1, total: 4 }),
      ]);

      // A restarted reader gets the same board from disk.
      const fetched = await ctx.client.getAgentProgress(agent.id);
      expect(fetched.board?.revision).toBe(2);
    } finally {
      release();
    }
  }, 30_000);

  test("A4.27g.2: two coders started from the shell and a wait loop are inferred", async () => {
    const bin = join(root, "bin");
    mkdirSync(bin);
    writeFakeClaude(bin);
    const repo = join(root, "repo");
    mkdirSync(repo);
    git(repo, "init", "-q", "-b", "main");
    git(
      repo,
      "-c",
      "user.email=t@t",
      "-c",
      "user.name=t",
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      "init",
    );
    for (const name of ["wt-a", "wt-b"])
      git(repo, "worktree", "add", "-q", "-b", name, join(root, name));
    writeFileSync(join(root, "brief-api.md"), "Write the API");
    writeFileSync(join(root, "brief-ui.md"), "Write the UI");
    const env = `PATH=${bin}:$PATH STOP_FILE=${join(root, "stop")} GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t`;

    const agent = await ctx.client.createAgent({ provider: "codex", cwd: root, title: "orc" });
    await ctx.client.sendMessage(
      agent.id,
      // `cd x; cmd > log &` (not `cd x && cmd &`): only the coder is backgrounded, so the shell
      // call returns at once instead of holding its output pipe open.
      `Run shell: cd wt-a; ${env} claude -p "$(cat ../brief-api.md)" > ${join(root, "logA")} 2>&1 &\n` +
        `cd ../wt-b; ${env} claude -p "$(cat ../brief-ui.md)" > ${join(root, "logB")} 2>&1 &`,
    );
    await ctx.client.waitForFinish(agent.id, 15_000);
    await ctx.client.sendMessage(
      agent.id,
      "Start background shell: while ! [ -f done ]; do sleep 120; done",
    );
    await ctx.client.waitForFinish(agent.id, 15_000);

    const pushes: AgentProgress[] = [];
    const release = await ctx.client.subscribeAgentProgress({
      agentId: agent.id,
      onProgress: (progress) => pushes.push(progress),
    });
    try {
      const coders = () => pushes.at(-1)?.inferred.coders ?? [];
      expect(coders().map(labelOf).sort()).toEqual(["brief-api", "brief-ui"]);
      // The first commit and the line after it land within one 15 s sample.
      await expect
        .poll(() => coders().map(coderView), { timeout: 17_000, interval: 250 })
        .toEqual(
          expect.arrayContaining([
            {
              label: "brief-api",
              state: "running",
              line: "[wt-a] committed the first change",
              commits: ["feat(wt-a): first change"],
              workdir: "wt-a",
            },
            {
              label: "brief-ui",
              state: "running",
              line: "[wt-b] committed the first change",
              commits: ["feat(wt-b): first change"],
              workdir: "wt-b",
            },
          ]),
        );
      expect(
        coders()
          .map((coder) => coder.branch)
          .sort(),
      ).toEqual(["wt-a", "wt-b"]);
      expect(pushes.at(-1)!.inferred.waits).toEqual([
        expect.objectContaining({
          condition: { kind: "file-exists", target: "done" },
          intervalSeconds: 120,
          checks: 1,
        }),
      ]);

      // The coders finish: the log's last line changes and they read as exited.
      writeFileSync(join(root, "stop"), "");
      await expect
        .poll(() => coders().map(stateLine).sort(), { timeout: 17_000, interval: 250 })
        .toEqual(["exited:[wt-a] done", "exited:[wt-b] done"]);
    } finally {
      release();
      writeFileSync(join(root, "done"), "");
    }
  }, 60_000);

  test("A4.27g.3: a stale board gets one reminder line after a background task ends, without a turn", async () => {
    const agent = await ctx.client.createAgent({ provider: "codex", cwd: root, title: "nudge" });
    const tools = await agentMcp(agent.id);
    await tools.callTool({ name: "report_progress", arguments: FOUR_PARTS });
    // Age the stored board past 10 minutes, as if it was written then, and drop the cache.
    const manager = ctx.daemon.daemon.agentManager;
    const file = readdirSync(join(ctx.daemon.jagentdeskHome, "agents"), { recursive: true })
      .map(String)
      .find((name) => name.endsWith(`${agent.id}.progress.json`));
    expect(file).toBeDefined();
    const path = join(ctx.daemon.jagentdeskHome, "agents", file!);
    const stored = JSON.parse(readFileSync(path, "utf8"));
    stored.board.updatedAt = new Date(Date.now() - 11 * 60_000).toISOString();
    writeFileSync(path, JSON.stringify(stored));
    manager.progress.forget(agent.id);

    await ctx.client.sendMessage(agent.id, `Start background shell: sleep 1`);
    await ctx.client.waitForFinish(agent.id, 15_000);
    const turnsBefore = countTurns(manager.fetchTimeline(agent.id, { limit: 0 }).rows);
    await expect
      .poll(async () => (await ctx.client.listAgentBackgroundWork(agent.id)).length, {
        timeout: 10_000,
        interval: 200,
      })
      .toBe(0);

    const listed = await tools.callTool({ name: "list_agents", arguments: {} });
    const text = JSON.stringify(listed.content);
    expect(text).toContain(
      "[JAgentDesk] Progress board is 11 min old — update it with report_progress if anything changed.",
    );
    // Once only: the next tool result has no reminder.
    const again = await tools.callTool({ name: "list_agents", arguments: {} });
    expect(JSON.stringify(again.content)).not.toContain("report_progress");
    // No turn was started for it.
    expect(countTurns(manager.fetchTimeline(agent.id, { limit: 0 }).rows)).toBe(turnsBefore);
  }, 30_000);
});

/** Messages either side wrote; a turn nobody sent would add assistant text. */
function countTurns(rows: readonly { item: { type: string } }[]): number {
  return rows.filter(
    (row) => row.item.type === "user_message" || row.item.type === "assistant_message",
  ).length;
}

function labelOf(coder: AgentProgressCoder): string {
  return coder.label;
}

function coderView(coder: AgentProgressCoder) {
  return {
    label: coder.label,
    state: coder.state,
    line: coder.lastLogLine,
    commits: coder.commits.map(subjectOf),
    workdir: coder.workdir,
  };
}

function subjectOf(commit: AgentProgressCoder["commits"][number]): string {
  return commit.subject;
}

function stateLine(coder: AgentProgressCoder): string {
  return `${coder.state}:${coder.lastLogLine}`;
}
