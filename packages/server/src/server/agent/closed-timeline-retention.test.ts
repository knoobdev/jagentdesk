import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pino from "pino";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createTestAgentClient } from "../test-utils/fake-agent-client.js";
import { AgentManager, MAX_RETAINED_CLOSED_TIMELINES } from "./agent-manager.js";

// Spec 47.1 (B8): every agent ever opened used to keep its projected timeline in memory after it
// closed, until the daemon restarted. Only the most recently closed ones stay now.

const logger = pino({ level: "silent" });
let workdir: string;

beforeEach(() => {
  workdir = mkdtempSync(join(tmpdir(), "closed-timeline-retention-"));
});

afterEach(() => {
  rmSync(workdir, { recursive: true, force: true });
});

function timelineStoreOf(manager: AgentManager): { has(agentId: string): boolean } {
  return (manager as unknown as { timelineStore: { has(agentId: string): boolean } }).timelineStore;
}

async function openAgent(manager: AgentManager): Promise<string> {
  const agent = await manager.createAgent({ provider: "claude", cwd: workdir }, undefined, {
    workspaceId: undefined,
  });
  return agent.id;
}

test("keeps the timelines of the most recently closed agents and drops older ones", async () => {
  const manager = new AgentManager({
    clients: { claude: createTestAgentClient("claude") },
    logger,
  });
  const store = timelineStoreOf(manager);
  const open = await openAgent(manager);
  const closed: string[] = [];
  for (let index = 0; index < MAX_RETAINED_CLOSED_TIMELINES + 2; index += 1) {
    const agentId = await openAgent(manager);
    expect(store.has(agentId)).toBe(true);
    await manager.closeAgent(agentId);
    closed.push(agentId);
  }

  expect(closed.slice(0, 2).map((agentId) => store.has(agentId))).toEqual([false, false]);
  expect(closed.slice(2).every((agentId) => store.has(agentId))).toBe(true);
  // An agent that is still open keeps its timeline whatever closes around it.
  expect(store.has(open)).toBe(true);
  await manager.closeAgent(open);
});
