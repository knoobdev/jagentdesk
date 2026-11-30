import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { WorktreeEntry } from "@jagentdesk/protocol/worktrees";
import type {
  AgentTimelineItem,
  BuiltinWorktreeAccess,
} from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import { WorktreeCreations, type CreationTimelineRow } from "./creations.js";
import { isCleanupCandidate, WorktreeService, type WorktreeAgentRecord } from "./service.js";

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@localhost",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@localhost",
  GIT_CONFIG_NOSYSTEM: "1",
  HOME: os.tmpdir(),
};

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, env: GIT_ENV, encoding: "utf8", stdio: "pipe" });
}

/** What the agent's shell tool ran: the command line as the agent wrote it, through `sh -c`. */
function sh(cwd: string, command: string): string {
  return execFileSync("sh", ["-c", command], {
    cwd,
    env: GIT_ENV,
    encoding: "utf8",
    stdio: "pipe",
  });
}

function shellCall(command: string, cwd?: string): AgentTimelineItem {
  return {
    type: "tool_call",
    callId: `call-${command}`,
    name: "Bash",
    status: "completed",
    error: null,
    detail: { type: "shell", command, ...(cwd ? { cwd } : {}), output: "", exitCode: 0 },
  };
}

async function runGit(args: string[], cwd: string) {
  try {
    return { stdout: git(cwd, ...args), stderr: "", exitCode: 0 };
  } catch (error) {
    const failed = error as { stdout?: string; stderr?: string; status?: number };
    return {
      stdout: failed.stdout ?? "",
      stderr: failed.stderr ?? String(error),
      exitCode: failed.status ?? null,
    };
  }
}

const NOW = "2026-11-30T10:00:00.000Z";

interface Fixture {
  root: string;
  hdc: string;
  store: string;
  agents: WorktreeAgentRecord[];
  statuses: Map<string, string>;
  timelines: Map<string, CreationTimelineRow[]>;
  creations: WorktreeCreations;
  service: WorktreeService;
  published: unknown[];
}

async function commitRepo(at: string): Promise<void> {
  await mkdir(at, { recursive: true });
  git(at, "init", "-q", "-b", "main");
  await writeFile(path.join(at, "README.md"), `${path.basename(at)}\n`);
  git(at, "add", ".");
  git(at, "commit", "-q", "-m", "init");
}

async function createFixture(): Promise<Fixture> {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "jad-wt-nongit-")));
  // A3.18.6: a project folder that is not a repository, holding three repositories.
  const hdc = path.join(root, "hdc");
  for (const name of ["repoA", "repoB", "repoC"]) await commitRepo(path.join(hdc, name));
  const store = path.join(root, "home", "worktrees");
  const agents: WorktreeAgentRecord[] = [
    {
      id: "coder",
      title: "Coder",
      cwd: hdc,
      createdAt: NOW,
      updatedAt: NOW,
      archivedAt: null,
      labels: {},
    },
    {
      id: "kid",
      title: "Kid",
      cwd: hdc,
      createdAt: NOW,
      updatedAt: NOW,
      archivedAt: null,
      labels: { "jagentdesk.parent-agent-id": "coder" },
    },
    {
      id: "bystander",
      title: "Bystander",
      cwd: hdc,
      createdAt: NOW,
      updatedAt: NOW,
      archivedAt: null,
      labels: {},
    },
  ];
  const timelines = new Map<string, CreationTimelineRow[]>();
  const creations = new WorktreeCreations({
    dir: store,
    readTimeline: async (agentId) => timelines.get(agentId) ?? null,
  });
  const statuses = new Map<string, string>([["coder", "running"]]);
  const published: unknown[] = [];
  const access: BuiltinWorktreeAccess = {
    listProjects: async () => [
      { projectId: "prj_hdc", name: "hdc", rootPath: hdc, kind: "non_git", archivedAt: null },
    ],
    listWorkspaces: async () => [],
    archiveWorkspace: async () => ({ archivedAgentIds: [] }),
    focusedAgentIds: () => [],
    botName: () => null,
    scheduleName: async () => null,
    isJAgentDeskOwnedPath: async () => false,
    runGit: (args, cwd) => runGit(args, cwd),
    invalidateWorktrees: () => {},
  };
  const service = new WorktreeService({
    access,
    creations,
    agents: {
      list: async () => agents,
      status: (agentId) => statuses.get(agentId) ?? null,
    },
    logger: { info() {}, warn() {} },
    publish: (payload) => published.push(payload),
  });
  return { root, hdc, store, agents, statuses, timelines, creations, service, published };
}

function byName(entries: WorktreeEntry[]): Record<string, WorktreeEntry> {
  return Object.fromEntries(entries.map((entry) => [entry.name, entry]));
}

const A_COMMAND = "git -C repoA worktree add ../.wt/repoA-x -b x";
const B_COMMAND = "cd repoB && git worktree add ../.wt/repoB-y -b y";

/** The coder agent runs both A3.18.6 commands; its tool calls reach the service live. */
async function coderCreatesTwo(fixture: Fixture): Promise<void> {
  for (const command of [A_COMMAND, B_COMMAND]) {
    sh(fixture.hdc, command);
    await fixture.creations.recordToolCall({
      agentId: "coder",
      agentCwd: fixture.hdc,
      item: shellCall(command),
    });
  }
}

let fixture: Fixture;
beforeEach(async () => {
  fixture = await createFixture();
});
afterEach(async () => {
  fixture.service.stop();
  await rm(fixture.root, { recursive: true, force: true });
});

describe("worktrees of a non-git project folder (spec 03 §18)", () => {
  it("lists the child repositories' worktrees under the project, grouped by repo (A3.18.6)", async () => {
    await coderCreatesTwo(fixture);
    // Made by hand, outside JAgentDesk.
    git(
      path.join(fixture.hdc, "repoC"),
      "worktree",
      "add",
      "-q",
      "-b",
      "manual",
      "../.wt/repoC-manual",
    );

    const { worktrees, projects } = await fixture.service.list();
    const wt = path.join(fixture.hdc, ".wt");
    expect(worktrees.map((entry) => entry.path)).toEqual([
      path.join(wt, "repoA-x"),
      path.join(wt, "repoB-y"),
      path.join(wt, "repoC-manual"),
    ]);
    for (const entry of worktrees) {
      expect(entry.projectId).toBe("prj_hdc");
      expect(entry.projectName).toBe("hdc");
    }
    expect(projects).toEqual([
      {
        projectId: "prj_hdc",
        name: "hdc",
        repoRoot: path.join(fixture.hdc, "repoA"),
        count: 3,
        repos: [
          { repoRoot: path.join(fixture.hdc, "repoA"), name: "repoA", count: 1 },
          { repoRoot: path.join(fixture.hdc, "repoB"), name: "repoB", count: 1 },
          { repoRoot: path.join(fixture.hdc, "repoC"), name: "repoC", count: 1 },
        ],
      },
    ]);

    const rows = byName(worktrees);
    for (const name of ["repoA-x", "repoB-y"]) {
      expect(rows[name]!.createdByJAgentDesk).toBe(true);
      expect(rows[name]!.createdBy).toEqual({
        kind: "agent",
        agentId: "coder",
        agentTitle: "Coder",
      });
      // The creating agent still runs, so the row is in use and cannot be deleted.
      expect(rows[name]!.statuses).toEqual(["in_use"]);
      expect(rows[name]!.runningAgentIds).toEqual(["coder"]);
    }
    expect(rows["repoA-x"]!.branch).toBe("x");
    expect(rows["repoB-y"]!.branch).toBe("y");
    expect(rows["repoC-manual"]!.createdByJAgentDesk).toBe(false);
    expect(rows["repoC-manual"]!.createdBy).toBeNull();
    expect(rows["repoC-manual"]!.statuses).toEqual(["idle"]);
  });

  it("lists an agent's command-made worktrees and its child agent's in the agent (A3.18.5/6)", async () => {
    await coderCreatesTwo(fixture);
    // The child agent made one before this daemon run; only its stored timeline knows.
    const kidCommand = "git -C repoA worktree add ../.wt/repoA-kid -b kid";
    sh(fixture.hdc, kidCommand);
    fixture.timelines.set("kid", [
      { item: shellCall(kidCommand), timestamp: new Date().toISOString() },
    ]);

    const names = async (agentId: string) =>
      (await fixture.service.list({ agentId })).worktrees.map((entry) => entry.name).sort();
    expect(await names("coder")).toEqual(["repoA-kid", "repoA-x", "repoB-y"]);
    expect(await names("kid")).toEqual(["repoA-kid"]);
    expect(await names("bystander")).toEqual([]);
  });

  it("keeps the attribution across a restart", async () => {
    await coderCreatesTwo(fixture);
    const reloaded = new WorktreeCreations({ dir: fixture.store, readTimeline: async () => null });
    const records = await reloaded.all();
    expect(records.map((record) => [path.basename(record.path), record.agentId]).sort()).toEqual([
      ["repoA-x", "coder"],
      ["repoB-y", "coder"],
    ]);
  });

  it("does not credit an agent for a worktree made again later at the same path", async () => {
    sh(fixture.hdc, A_COMMAND);
    await fixture.creations.recordToolCall({
      agentId: "coder",
      agentCwd: fixture.hdc,
      item: shellCall(A_COMMAND),
      atMs: Date.now() - 60 * 60 * 1000,
    });
    const rows = byName((await fixture.service.list()).worktrees);
    expect(rows["repoA-x"]!.createdByJAgentDesk).toBe(false);
  });

  it("cleans up command-made worktrees only once their agent stopped, clean and pushed", async () => {
    await coderCreatesTwo(fixture);
    git(
      path.join(fixture.hdc, "repoC"),
      "worktree",
      "add",
      "-q",
      "-b",
      "manual",
      "../.wt/repoC-manual",
    );
    // Running creator: nothing of its goes.
    expect((await fixture.service.list()).worktrees.filter(isCleanupCandidate)).toEqual([]);
    expect((await fixture.service.cleanupIdle({})).removedPaths).toEqual([]);

    fixture.statuses.set("coder", "idle");
    await writeFile(path.join(fixture.hdc, ".wt", "repoB-y", "wip.txt"), "wip\n");
    const candidates = (await fixture.service.list()).worktrees.filter(isCleanupCandidate);
    expect(candidates.map((entry) => entry.name)).toEqual(["repoA-x"]);
    const result = await fixture.service.cleanupIdle({});
    expect(result.removedPaths).toEqual([path.join(fixture.hdc, ".wt", "repoA-x")]);
    expect(existsSync(path.join(fixture.hdc, ".wt", "repoB-y"))).toBe(true);
    expect(existsSync(path.join(fixture.hdc, ".wt", "repoC-manual"))).toBe(true);
    // The branch stays.
    expect(git(path.join(fixture.hdc, "repoA"), "branch", "--list", "x")).toContain("x");
  });

  it("cleans up one repository of the folder when asked to", async () => {
    await coderCreatesTwo(fixture);
    fixture.statuses.set("coder", "idle");
    const result = await fixture.service.cleanupIdle({
      projectId: "prj_hdc",
      repoRoot: path.join(fixture.hdc, "repoB"),
    });
    expect(result.removedPaths).toEqual([path.join(fixture.hdc, ".wt", "repoB-y")]);
    expect(existsSync(path.join(fixture.hdc, ".wt", "repoA-x"))).toBe(true);
  });

  it("finds a new repository on Refresh, not before the cached search expires", async () => {
    expect((await fixture.service.list()).worktrees).toEqual([]);
    const repoD = path.join(fixture.hdc, "team", "repoD");
    await commitRepo(repoD);
    git(repoD, "worktree", "add", "-q", "-b", "d", path.join(fixture.hdc, ".wt", "repoD-d"));
    expect((await fixture.service.list()).worktrees).toEqual([]);
    await fixture.service.refreshSizes();
    expect((await fixture.service.list()).worktrees.map((entry) => entry.name)).toEqual([
      "repoD-d",
    ]);
  });
});
