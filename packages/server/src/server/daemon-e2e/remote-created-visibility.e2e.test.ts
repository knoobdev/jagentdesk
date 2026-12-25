import { execSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createDaemonTestContext, type DaemonTestContext } from "../test-utils/index.js";

/**
 * Spec 39.4 / A39.19: what another host's agent creates is visible here, together with the
 * workspace made for it, even when an older laptop (v0.15.0) still asks for `background: true`.
 */
const FROM_LAPTOP = {
  "jagentdesk.parent-agent-id": "agent_on_laptop",
  "jagentdesk.parent-server-id": "srv_older_laptop",
};

let root: string;
let ctx: DaemonTestContext | undefined;

beforeEach(async () => {
  const artifacts = path.resolve(".artifacts");
  await mkdir(artifacts, { recursive: true });
  root = await mkdtemp(path.join(artifacts, "remote-created-"));
});

afterEach(async () => {
  await ctx?.cleanup();
  ctx = undefined;
  await rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
});

async function startDaemon(staticDir: string): Promise<DaemonTestContext> {
  ctx = await createDaemonTestContext({
    jagentdeskHomeRoot: root,
    staticDir,
    cleanup: false,
    mcpEnabled: false,
  });
  return ctx;
}

async function directory(name: string): Promise<string> {
  const dir = path.join(root, name);
  await mkdir(dir, { recursive: true });
  return dir;
}

async function listed(client: DaemonTestContext["client"]) {
  const agents = (await client.fetchAgents()).entries.map(({ agent }) => agent.id);
  const workspaces = (await client.fetchWorkspaces()).entries.map((entry) => entry.id);
  return { agents, workspaces };
}

test("an older laptop's hidden create without workspaceId shows the agent and its workspace", async () => {
  const fromLaptopDir = await directory("from-laptop");
  const hereDir = await directory("hidden-here");
  const { client } = await startDaemon(fromLaptopDir);

  const fromLaptop = await client.createAgent({
    provider: "codex",
    cwd: fromLaptopDir,
    background: true,
    labels: FROM_LAPTOP,
  });
  const hiddenHere = await client.createAgent({
    provider: "codex",
    cwd: hereDir,
    background: true,
  });

  const { agents, workspaces } = await listed(client);
  expect(agents).toContain(fromLaptop.id);
  expect(workspaces).toContain(fromLaptop.workspaceId);
  expect(agents).not.toContain(hiddenHere.id);
  expect(workspaces).not.toContain(hiddenHere.workspaceId);
}, 60_000);

test("an older laptop's hidden create into a new worktree shows the agent and its workspace", async () => {
  const repo = await directory("repo");
  execSync("git init -b main", { cwd: repo, stdio: "pipe" });
  await writeFile(path.join(repo, "file.txt"), "hello\n");
  execSync("git add . && git -c commit.gpgsign=false commit -m initial", {
    cwd: repo,
    stdio: "pipe",
  });
  const { client } = await startDaemon(repo);

  const fromLaptop = await client.createAgent({
    provider: "codex",
    cwd: repo,
    background: true,
    labels: FROM_LAPTOP,
    worktree: { mode: "branch-off", newBranch: "remote-fix", base: "main" },
  });

  const { agents, workspaces } = await listed(client);
  expect(agents).toContain(fromLaptop.id);
  expect(workspaces).toContain(fromLaptop.workspaceId);
}, 60_000);
