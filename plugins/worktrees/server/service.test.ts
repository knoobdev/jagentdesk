import { execFile, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { WorktreeEntry, WorktreeSize } from "@jagentdesk/protocol/worktrees";
import type {
  BuiltinWorktreeAccess,
  BuiltinWorktreeWorkspace,
} from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import { measureDirectorySize } from "./size.js";
import { isCleanupCandidate, WorktreeService, type WorktreeAgentRecord } from "./service.js";

const run = promisify(execFile);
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
  return execFileSync("git", args, { cwd, env: GIT_ENV, encoding: "utf8" });
}

async function runGit(args: string[], cwd: string) {
  try {
    const { stdout, stderr } = await run("git", args, { cwd, env: GIT_ENV });
    return { stdout, stderr, exitCode: 0 };
  } catch (error) {
    const failed = error as { stdout?: string; stderr?: string; code?: number | string };
    return {
      stdout: failed.stdout ?? "",
      stderr: failed.stderr ?? String(error),
      exitCode: typeof failed.code === "number" ? failed.code : null,
    };
  }
}

interface Fixture {
  root: string;
  repo: string;
  worktreesRoot: string;
  workspaces: BuiltinWorktreeWorkspace[];
  agents: WorktreeAgentRecord[];
  statuses: Map<string, string>;
  focused: string[];
  archived: string[];
  published: { sizes?: { path: string; size: WorktreeSize }[]; listChanged?: boolean }[];
  service: WorktreeService;
}

const NOW = "2026-11-29T10:00:00.000Z";

function workspace(input: {
  id: string;
  path: string;
  repo: string;
  owned?: boolean;
  createdBy?: BuiltinWorktreeWorkspace["createdBy"];
  createdAt?: string;
}): BuiltinWorktreeWorkspace {
  return {
    workspaceId: input.id,
    projectId: "prj_1",
    cwd: input.path,
    worktreeRoot: input.path,
    kind: "worktree",
    branch: null,
    isJAgentDeskOwnedWorktree: input.owned ?? true,
    mainRepoRoot: input.repo,
    createdAt: input.createdAt ?? NOW,
    updatedAt: NOW,
    archivedAt: null,
    ...(input.createdBy ? { createdBy: input.createdBy } : {}),
  };
}

function agent(id: string, workspaceId: string, extra: Partial<WorktreeAgentRecord> = {}) {
  return {
    id,
    workspaceId,
    title: `Agent ${id}`,
    createdAt: NOW,
    updatedAt: NOW,
    archivedAt: null,
    labels: {},
    ...extra,
  } satisfies WorktreeAgentRecord;
}

async function createFixture(): Promise<Fixture> {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "jad-worktrees-")));
  const repo = path.join(root, "repo");
  const worktreesRoot = path.join(root, "jad-worktrees");
  await mkdir(repo);
  await mkdir(worktreesRoot);
  git(repo, "init", "-q", "-b", "main");
  await writeFile(path.join(repo, "README.md"), "hello\n");
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "init");
  const wt = (name: string) => path.join(worktreesRoot, name);
  for (const name of ["running", "idle", "dirty", "missing"]) {
    git(repo, "worktree", "add", "-q", "-b", name, wt(name));
  }
  // A3.18.1: one uncommitted change, one directory deleted by hand, one worktree made by hand.
  await writeFile(path.join(wt("dirty"), "README.md"), "changed\n");
  await writeFile(path.join(wt("dirty"), "new.txt"), "new\n");
  await rm(wt("missing"), { recursive: true, force: true });
  git(repo, "worktree", "add", "-q", "-b", "manual", path.join(root, "manual"));

  const fixture = {
    root,
    repo,
    worktreesRoot,
    workspaces: [
      workspace({
        id: "ws-running",
        path: wt("running"),
        repo,
        createdBy: { kind: "agent", agentId: "parent" },
      }),
      workspace({
        id: "ws-idle",
        path: wt("idle"),
        repo,
        createdBy: { kind: "agent", agentId: "parent" },
      }),
      workspace({
        id: "ws-dirty",
        path: wt("dirty"),
        repo,
        createdBy: { kind: "bot", botId: "bot-1" },
      }),
      workspace({ id: "ws-missing", path: wt("missing"), repo }),
      workspace({ id: "ws-parent", path: repo, repo, owned: false }),
    ],
    agents: [
      agent("parent", "ws-parent"),
      agent("child", "ws-running", { labels: { "jagentdesk.parent-agent-id": "parent" } }),
      agent("idle-agent", "ws-idle"),
      agent("worker", "ws-dirty"),
      agent("first", "ws-missing", { createdAt: "2026-11-29T09:00:00.000Z" }),
      agent("other", "ws-parent"),
    ],
    statuses: new Map([
      ["child", "running"],
      ["idle-agent", "idle"],
      ["worker", "idle"],
    ]),
    focused: [] as string[],
    archived: [] as string[],
    published: [] as Fixture["published"],
  } as Omit<Fixture, "service">;
  const access: BuiltinWorktreeAccess = {
    listProjects: async () => [
      { projectId: "prj_1", name: "repo", rootPath: repo, kind: "git", archivedAt: null },
    ],
    listWorkspaces: async () => fixture.workspaces,
    archiveWorkspace: async (workspaceId) => {
      fixture.archived.push(workspaceId);
      fixture.workspaces = fixture.workspaces.map((entry) =>
        entry.workspaceId === workspaceId ? { ...entry, archivedAt: NOW } : entry,
      );
      fixture.agents = fixture.agents.map((entry) =>
        entry.workspaceId === workspaceId ? { ...entry, archivedAt: NOW } : entry,
      );
      return { archivedAgentIds: [] };
    },
    focusedAgentIds: () => fixture.focused,
    botName: (botId) => (botId === "bot-1" ? "Triage bot" : null),
    scheduleName: async () => null,
    isJAgentDeskOwnedPath: async (target) => target.startsWith(worktreesRoot + path.sep),
    runGit: (args, cwd) => runGit(args, cwd),
    invalidateWorktrees: () => {},
  };
  const service = new WorktreeService({
    access,
    agents: {
      list: async () => fixture.agents,
      status: (agentId) => fixture.statuses.get(agentId) ?? null,
    },
    logger: { info() {}, warn() {} },
    publish: (payload) => fixture.published.push(payload),
  });
  return { ...fixture, service } as Fixture;
}

function byName(entries: WorktreeEntry[]): Record<string, WorktreeEntry> {
  return Object.fromEntries(entries.map((entry) => [entry.name, entry]));
}

async function waitFor(check: () => boolean, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("Timed out waiting");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function publishedSizePaths(): string[] {
  return fixture.published.flatMap((event) => event.sizes ?? []).map((entry) => entry.path);
}

let fixture: Fixture;
beforeEach(async () => {
  fixture = await createFixture();
});
afterEach(async () => {
  fixture.service.stop();
  await rm(fixture.root, { recursive: true, force: true });
});

describe("worktree list", () => {
  it("shows every linked worktree with its statuses and creator (A3.18.1)", async () => {
    const { worktrees, projects } = await fixture.service.list();
    expect(worktrees).toHaveLength(5);
    expect(projects).toEqual([
      { projectId: "prj_1", name: "repo", repoRoot: fixture.repo, count: 5 },
    ]);
    const rows = byName(worktrees);
    expect(rows.running!.statuses).toEqual(["in_use"]);
    expect(rows.running!.runningAgentIds).toEqual(["child"]);
    expect(rows.idle!.statuses).toEqual(["idle"]);
    expect(rows.dirty!.statuses).toEqual(["idle", "uncommitted"]);
    expect(rows.dirty!.uncommittedFiles).toBe(2);
    expect(rows.missing!.statuses).toEqual(["missing"]);
    expect(rows.manual!.statuses).toEqual(["idle"]);

    expect(rows.running!.createdBy).toMatchObject({ kind: "agent", agentId: "parent" });
    expect(rows.idle!.createdBy).toMatchObject({ kind: "agent", agentId: "parent" });
    expect(rows.dirty!.createdBy).toMatchObject({
      kind: "bot",
      botName: "Triage bot",
      agentId: "worker",
    });
    // No recorded creator: the workspace's first agent.
    expect(rows.missing!.createdBy).toMatchObject({ kind: "agent", agentId: "first" });
    expect(rows.manual!.createdByJAgentDesk).toBe(false);
    expect(rows.manual!.createdBy).toBeNull();
    for (const name of ["running", "idle", "dirty", "missing"])
      expect(rows[name]!.createdByJAgentDesk).toBe(true);
  });

  it("counts commits not pushed against the default branch when there is no remote", async () => {
    const idle = path.join(fixture.worktreesRoot, "idle");
    await writeFile(path.join(idle, "feature.txt"), "x\n");
    git(idle, "add", ".");
    git(idle, "commit", "-q", "-m", "feature");
    const rows = byName((await fixture.service.list()).worktrees);
    expect(rows.idle!.unpushedCommits).toBe(1);
    expect(rows.idle!.statuses).toEqual(["idle", "unpushed"]);
    expect(rows.idle!.branchSafeToDelete).toBe(false);
    expect(rows.running!.branchSafeToDelete).toBe(true);
  });

  it("counts commits against the branch's upstream when it has one", async () => {
    const remote = path.join(fixture.root, "remote.git");
    git(fixture.root, "init", "-q", "--bare", remote);
    git(fixture.repo, "remote", "add", "origin", remote);
    git(fixture.repo, "push", "-q", "origin", "main", "idle");
    const idle = path.join(fixture.worktreesRoot, "idle");
    git(idle, "branch", "-q", "--set-upstream-to=origin/idle");
    await writeFile(path.join(idle, "a.txt"), "a\n");
    git(idle, "add", ".");
    git(idle, "commit", "-q", "-m", "a");
    await writeFile(path.join(idle, "b.txt"), "b\n");
    git(idle, "add", ".");
    git(idle, "commit", "-q", "-m", "b");
    expect(byName((await fixture.service.list()).worktrees).idle!.unpushedCommits).toBe(2);
    git(idle, "push", "-q");
    const pushed = byName((await fixture.service.list()).worktrees).idle!;
    expect(pushed.unpushedCommits).toBe(0);
    expect(pushed.branchSafeToDelete).toBe(true);
  });

  it("marks a worktree open in a visible client in use", async () => {
    fixture.focused.push("idle-agent");
    expect(byName((await fixture.service.list()).worktrees).idle!.statuses).toEqual(["in_use"]);
  });

  it("lists only what an agent and its child agents created (A3.18.5)", async () => {
    // "child" (a child of "parent") created one more worktree.
    git(
      fixture.repo,
      "worktree",
      "add",
      "-q",
      "-b",
      "by-child",
      path.join(fixture.worktreesRoot, "by-child"),
    );
    fixture.workspaces.push(
      workspace({
        id: "ws-by-child",
        path: path.join(fixture.worktreesRoot, "by-child"),
        repo: fixture.repo,
        createdBy: { kind: "agent", agentId: "child" },
      }),
    );
    const names = async (agentId: string) =>
      (await fixture.service.list({ agentId })).worktrees.map((entry) => entry.name).sort();
    expect(await names("parent")).toEqual(["by-child", "idle", "running"]);
    expect(await names("child")).toEqual(["by-child"]);
    expect(await names("other")).toEqual([]);
    expect(await names("first")).toEqual(["missing"]);
  });
});

describe("worktree sizes", () => {
  it("matches du -sk within 1 %, skips symlinked trees and counts dependencies", async () => {
    const target = path.join(fixture.worktreesRoot, "idle");
    await mkdir(path.join(target, "node_modules", "pkg"), { recursive: true });
    await writeFile(path.join(target, "node_modules", "pkg", "index.js"), "x".repeat(300_000));
    await mkdir(path.join(target, "src"));
    for (let index = 0; index < 50; index += 1)
      await writeFile(path.join(target, "src", `f${index}.ts`), "y".repeat(5_000 + index * 97));
    const outside = path.join(fixture.root, "big-outside");
    await mkdir(outside);
    await writeFile(path.join(outside, "blob.bin"), Buffer.alloc(2_000_000, 1));
    await symlink(outside, path.join(target, "linked"));

    const size = await measureDirectorySize(target, { timeLimitMs: 30_000 });
    const duKb = Number.parseInt(execFileSync("du", ["-sk", target], { encoding: "utf8" }), 10);
    const ours = size.bytes / 1024;
    expect(Math.abs(ours - duKb) / duKb).toBeLessThanOrEqual(0.01);
    expect(size.partial).toBe(false);
    expect(size.bytes).toBeLessThan(2_000_000);
    expect(size.dependencyBytes).toBeGreaterThanOrEqual(300_000);
  });

  it("lists before sizing finishes, then publishes sizes and caches them (A3.18.2)", async () => {
    const first = byName((await fixture.service.list()).worktrees);
    expect(first.idle!.size).toMatchObject({ bytes: null, pending: true });
    expect(first.missing!.size).toMatchObject({ bytes: null, pending: false });
    await waitFor(() => publishedSizePaths().includes(path.join(fixture.worktreesRoot, "idle")));
    await waitFor(() => publishedSizePaths().length >= 4);
    const second = byName((await fixture.service.list()).worktrees);
    expect(second.idle!.size.pending).toBe(false);
    expect(second.idle!.size.bytes).toBeGreaterThan(0);
    // Cached: a second list queues nothing new.
    expect(await fixture.service.refreshSizes([])).toBe(0);
    expect(await fixture.service.refreshSizes([path.join(fixture.worktreesRoot, "idle")])).toBe(1);
  });
});

describe("worktree removal", () => {
  it("never removes a worktree with a running agent (A3.18.4)", async () => {
    const result = await fixture.service.remove({
      path: path.join(fixture.worktreesRoot, "running"),
      force: true,
    });
    expect(result).toMatchObject({ removed: false, blocker: "agent_running" });
    expect(existsSync(path.join(fixture.worktreesRoot, "running"))).toBe(true);
    expect(fixture.archived).toEqual([]);
  });

  it("asks for confirmation before deleting uncommitted changes, then deletes (A3.18.4)", async () => {
    const dirty = path.join(fixture.worktreesRoot, "dirty");
    const refused = await fixture.service.remove({ path: dirty });
    expect(refused).toMatchObject({ removed: false, blocker: "needs_confirmation" });
    expect(existsSync(dirty)).toBe(true);
    const removed = await fixture.service.remove({ path: dirty, force: true });
    expect(removed).toMatchObject({ removed: true, archivedWorkspaceIds: ["ws-dirty"] });
    expect(existsSync(dirty)).toBe(false);
    // The branch stays unless asked.
    expect(git(fixture.repo, "branch", "--list", "dirty").trim()).toContain("dirty");
    expect(fixture.published.at(-1)).toEqual({ listChanged: true });
  });

  it("deletes the branch only when it is merged or pushed", async () => {
    const idle = path.join(fixture.worktreesRoot, "idle");
    await writeFile(path.join(idle, "feature.txt"), "x\n");
    git(idle, "add", ".");
    git(idle, "commit", "-q", "-m", "feature");
    const refused = await fixture.service.remove({ path: idle, force: true, deleteBranch: true });
    expect(refused).toMatchObject({ removed: false, blocker: "not_eligible" });
    const manual = path.join(fixture.root, "manual");
    const removed = await fixture.service.remove({ path: manual, deleteBranch: true });
    expect(removed).toMatchObject({ removed: true, deletedBranch: "manual" });
    expect(git(fixture.repo, "branch", "--list", "manual").trim()).toBe("");
  });

  it("refuses the main worktree", async () => {
    expect(await fixture.service.remove({ path: fixture.repo })).toMatchObject({
      removed: false,
      blocker: "main_worktree",
    });
  });

  it("cleans up only idle, clean, pushed worktrees JAgentDesk created (A3.18.3)", async () => {
    const { worktrees } = await fixture.service.list();
    expect(worktrees.filter(isCleanupCandidate).map((entry) => entry.name)).toEqual(["idle"]);
    const result = await fixture.service.cleanupIdle({});
    expect(result.removedPaths).toEqual([path.join(fixture.worktreesRoot, "idle")]);
    expect(result.failed).toEqual([]);
    expect(fixture.archived).toEqual(["ws-idle"]);
    expect(existsSync(path.join(fixture.worktreesRoot, "idle"))).toBe(false);
    expect(git(fixture.repo, "branch", "--list", "idle").trim()).toContain("idle");
    // Everything else is still there, including the hand-made worktree.
    for (const kept of ["running", "dirty"])
      expect(existsSync(path.join(fixture.worktreesRoot, kept))).toBe(true);
    expect(existsSync(path.join(fixture.root, "manual"))).toBe(true);
    expect((await fixture.service.list()).worktrees).toHaveLength(4);
  });

  it("prunes a missing worktree and archives its workspace (A3.18.4)", async () => {
    const result = await fixture.service.prune(fixture.repo);
    expect(result).toEqual({
      prunedPaths: [path.join(fixture.worktreesRoot, "missing")],
      error: null,
    });
    expect(fixture.archived).toEqual(["ws-missing"]);
    const names = (await fixture.service.list()).worktrees.map((entry) => entry.name);
    expect(names).not.toContain("missing");
  });
});
