import { execSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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

async function restartDaemon(staticDir: string): Promise<DaemonTestContext> {
  await ctx?.cleanup();
  ctx = undefined;
  return startDaemon(staticDir);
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

const home = () => path.join(root, ".jagentdesk");

function agentRecordFile(agentId: string): string {
  const base = path.join(home(), "agents");
  for (const entry of readdirSync(base, { withFileTypes: true })) {
    const candidate = path.join(base, entry.name, `${agentId}.json`);
    if (entry.isDirectory() && existsSync(candidate)) return candidate;
  }
  throw new Error(`No stored record for ${agentId}`);
}

/** Rewrites stored records while the daemon is stopped, the way an older version left them. */
async function storeAsOlderVersion(input: {
  agentId: string;
  workspaceId: string;
  labels?: Record<string, string>;
  workspaceBackground: boolean;
}): Promise<void> {
  const agentFile = agentRecordFile(input.agentId);
  const agent = JSON.parse(await readFile(agentFile, "utf8"));
  await writeFile(
    agentFile,
    JSON.stringify({ ...agent, background: true, labels: { ...agent.labels, ...input.labels } }),
  );
  const workspacesFile = path.join(home(), "projects", "workspaces.json");
  const workspaces = JSON.parse(await readFile(workspacesFile, "utf8")) as Array<{
    workspaceId: string;
    background?: boolean;
  }>;
  const stored = workspaces.find((workspace) => workspace.workspaceId === input.workspaceId);
  if (!stored) throw new Error(`No stored workspace ${input.workspaceId}`);
  stored.background = input.workspaceBackground;
  await writeFile(workspacesFile, JSON.stringify(workspaces));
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

test("a stored hidden pair from another host shows after a restart, once; a same-host pair stays hidden", async () => {
  const fromLaptopDir = await directory("from-laptop");
  const hereDir = await directory("hidden-here");
  const { client } = await startDaemon(fromLaptopDir);
  const fromLaptop = await client.createAgent({ provider: "codex", cwd: fromLaptopDir });
  const hiddenHere = await client.createAgent({ provider: "codex", cwd: hereDir });
  await ctx!.cleanup();
  ctx = undefined;
  await storeAsOlderVersion({
    agentId: fromLaptop.id,
    workspaceId: fromLaptop.workspaceId!,
    labels: FROM_LAPTOP,
    workspaceBackground: true,
  });
  await storeAsOlderVersion({
    agentId: hiddenHere.id,
    workspaceId: hiddenHere.workspaceId!,
    workspaceBackground: true,
  });

  const afterUpdate = await listed((await startDaemon(fromLaptopDir)).client);
  expect(afterUpdate.agents).toContain(fromLaptop.id);
  expect(afterUpdate.workspaces).toContain(fromLaptop.workspaceId);
  expect(afterUpdate.agents).not.toContain(hiddenHere.id);
  expect(afterUpdate.workspaces).not.toContain(hiddenHere.workspaceId);

  // Hidden again later (by hand here): the next start leaves it alone.
  await ctx!.cleanup();
  ctx = undefined;
  await storeAsOlderVersion({
    agentId: fromLaptop.id,
    workspaceId: fromLaptop.workspaceId!,
    labels: FROM_LAPTOP,
    workspaceBackground: true,
  });
  const later = await listed((await restartDaemon(fromLaptopDir)).client);
  expect(later.workspaces).not.toContain(fromLaptop.workspaceId);
}, 90_000);
