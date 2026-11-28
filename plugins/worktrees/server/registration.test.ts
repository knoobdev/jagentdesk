import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import pino from "pino";
import { afterEach, describe, expect, it } from "vitest";
import { MutableDaemonConfigSchema } from "@jagentdesk/protocol/messages";
import {
  BuiltinPluginState,
  BuiltinServerRegistry,
  DaemonConfigStore,
} from "../../../packages/server/src/server/plugins/builtin/host-test-api.js";
import type {
  BuiltinWorktreeAccess,
  SessionOutboundMessage,
} from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import { register } from "./index.js";

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@localhost",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@localhost",
  HOME: os.tmpdir(),
};
function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    env: GIT_ENV,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function start() {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "jad-worktrees-plugin-")));
  roots.push(root);
  const repo = path.join(root, "repo");
  await mkdir(repo);
  git(repo, "init", "-q", "-b", "main");
  await writeFile(path.join(repo, "a.txt"), "a\n");
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "init");
  git(repo, "worktree", "add", "-q", "-b", "feature", path.join(root, "feature"));

  const home = path.join(root, "home");
  await mkdir(home);
  const config = new DaemonConfigStore(
    home,
    MutableDaemonConfigSchema.parse({ mcp: { injectIntoAgents: false } }),
  );
  const state = new BuiltinPluginState(config);
  const registry = new BuiltinServerRegistry();
  register(registry.forPlugin("worktrees"));
  const access: BuiltinWorktreeAccess = {
    listProjects: async () => [
      { projectId: "prj", name: "repo", rootPath: repo, kind: "git", archivedAt: null },
    ],
    listWorkspaces: async () => [],
    archiveWorkspace: async () => ({ archivedAgentIds: [] }),
    focusedAgentIds: () => [],
    botName: () => null,
    scheduleName: async () => null,
    isJAgentDeskOwnedPath: async () => false,
    runGit: async (args, cwd) => {
      try {
        return { stdout: git(cwd, ...args), stderr: "", exitCode: 0 };
      } catch (error) {
        return { stdout: "", stderr: String(error), exitCode: 1 };
      }
    },
    invalidateWorktrees: () => {},
  };
  const logger = pino({ level: "silent" });
  const daemon = await registry.start(
    state,
    { home, logger, config } as never,
    {
      agentManager: { getAgent: () => null },
      agentStorage: { list: async () => [] },
      worktrees: access,
    } as never,
  );
  const pushed: SessionOutboundMessage[] = [];
  const session = registry.session(state, {
    home,
    logger,
    config,
    daemon,
    service: () => undefined,
    provided: () => undefined,
    push: (message: SessionOutboundMessage) => pushed.push(message),
  } as never);
  return { state, session, pushed, daemon };
}

describe("worktrees built-in", () => {
  it("is on by default and lists worktrees", async () => {
    const { state, session, pushed, daemon } = await start();
    expect(state.isEnabled("worktrees")).toBe(true);
    expect(state.featureFlags().worktreeManagement).toBe(true);
    await session.dispatch({ type: "worktrees.list.request", requestId: "r1" });
    const response = pushed.find((message) => message.type === "worktrees.list.response");
    expect(response?.type === "worktrees.list.response" && response.payload.worktrees).toHaveLength(
      1,
    );
    await daemon.stop();
  });

  it("when turned off, answers plugin_disabled and drops the feature flag", async () => {
    const { state, session, pushed, daemon } = await start();
    await state.set("worktrees", false);
    expect(state.featureFlags().worktreeManagement).toBe(false);
    for (const type of [
      "worktrees.list.request",
      "worktrees.size.refresh.request",
      "worktrees.cleanup_idle.request",
    ] as const) {
      await expect(session.dispatch({ type, requestId: type })).rejects.toMatchObject({
        code: "plugin_disabled",
      });
    }
    await expect(
      session.dispatch({ type: "worktrees.remove.request", requestId: "rm", path: "/x" }),
    ).rejects.toMatchObject({ code: "plugin_disabled" });
    await expect(
      session.dispatch({ type: "worktrees.prune.request", requestId: "pr", repoRoot: "/x" }),
    ).rejects.toMatchObject({ code: "plugin_disabled" });
    expect(pushed).toEqual([]);
    await state.set("worktrees", true);
    await session.dispatch({ type: "worktrees.list.request", requestId: "again" });
    expect(pushed.map((message) => message.type)).toEqual(["worktrees.list.response"]);
    await daemon.stop();
  });
});
