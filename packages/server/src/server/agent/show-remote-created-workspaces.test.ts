import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createTestLogger } from "../../test-utils/test-logger.js";
import {
  createPersistedWorkspaceRecord,
  FileBackedWorkspaceRegistry,
} from "../workspace-registry.js";
import type { StoredAgentRecord } from "./agent-storage.js";
import { showRemoteCreatedWorkspaces } from "./show-remote-created-workspaces.js";

const HERE = "srv_pc";
const FROM_LAPTOP = {
  "jagentdesk.parent-agent-id": "planner",
  "jagentdesk.parent-server-id": "srv_laptop",
};
const timestamp = "2026-12-01T00:00:00.000Z";

let dir: string;
let registry: FileBackedWorkspaceRegistry;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "remote-created-workspaces-"));
  registry = new FileBackedWorkspaceRegistry(path.join(dir, "workspaces.json"), createTestLogger());
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function workspace(id: string, background: boolean, archivedAt: string | null = null) {
  await registry.upsert({
    ...createPersistedWorkspaceRecord({
      workspaceId: id,
      projectId: "project",
      cwd: `/repo/${id}`,
      kind: "directory",
      displayName: id,
      createdAt: timestamp,
      updatedAt: timestamp,
      background,
    }),
    archivedAt,
  });
}

function agent(id: string, workspaceId: string, labels: Record<string, string> = {}) {
  return {
    id,
    provider: "codex",
    cwd: `/repo/${workspaceId}`,
    workspaceId,
    labels,
    createdAt: timestamp,
    updatedAt: timestamp,
  } as StoredAgentRecord;
}

function run(agents: StoredAgentRecord[]) {
  return showRemoteCreatedWorkspaces({
    serverId: HERE,
    agents,
    workspaceRegistry: registry,
    statePath: path.join(dir, "shown.json"),
    logger: createTestLogger(),
  });
}

const background = async (id: string) => (await registry.get(id))?.background;

test("shows a hidden workspace that holds an agent another host created, archived agents too (spec 39.4)", async () => {
  await workspace("ws-laptop", true);
  await workspace("ws-laptop-archived-agent", true);
  await workspace("ws-here", true);
  await workspace("ws-archived", true, timestamp);

  const shown = await run([
    agent("from-laptop", "ws-laptop", FROM_LAPTOP),
    { ...agent("old-from-laptop", "ws-laptop-archived-agent", FROM_LAPTOP), archivedAt: timestamp },
    agent("hidden-here", "ws-here", { "jagentdesk.parent-agent-id": "planner" }),
    agent("in-archived", "ws-archived", FROM_LAPTOP),
  ]);

  expect(shown).toEqual(["ws-laptop", "ws-laptop-archived-agent"]);
  expect(await background("ws-laptop")).toBe(false);
  expect(await background("ws-laptop-archived-agent")).toBe(false);
  expect(await background("ws-here")).toBe(true);
  expect(await background("ws-archived")).toBe(true);
});

test("shows a workspace once: hidden again later, it stays hidden", async () => {
  await workspace("ws-laptop", true);
  const agents = [agent("from-laptop", "ws-laptop", FROM_LAPTOP)];
  expect(await run(agents)).toEqual(["ws-laptop"]);

  await registry.update("ws-laptop", (record) => ({ ...record, background: true }));
  expect(await run(agents)).toEqual([]);
  expect(await background("ws-laptop")).toBe(true);
});

test("does no work when there is nothing to change", async () => {
  await workspace("ws-here", true);
  expect(await run([agent("hidden-here", "ws-here")])).toEqual([]);
  await expect(readFile(path.join(dir, "shown.json"), "utf8")).rejects.toMatchObject({
    code: "ENOENT",
  });
});

test("a state file it cannot read never stops the daemon from starting", async () => {
  await workspace("ws-laptop", true);
  await writeFile(path.join(dir, "shown.json"), "{ not json");

  expect(await run([agent("from-laptop", "ws-laptop", FROM_LAPTOP)])).toEqual([]);
  expect(await background("ws-laptop")).toBe(true);
});

test("a registry it cannot write never stops the daemon, and the next start tries again", async () => {
  await workspace("ws-laptop", true);
  const agents = [agent("from-laptop", "ws-laptop", FROM_LAPTOP)];
  const shown = await showRemoteCreatedWorkspaces({
    serverId: HERE,
    agents,
    workspaceRegistry: {
      list: () => registry.list(),
      update: async () => {
        throw new Error("ENOSPC: no space left on device");
      },
    },
    statePath: path.join(dir, "shown.json"),
    logger: createTestLogger(),
  });

  expect(shown).toEqual([]);
  expect(await run(agents)).toEqual(["ws-laptop"]);
});
