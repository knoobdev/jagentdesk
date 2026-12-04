import { afterEach, describe, expect, test } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import type { AgentTimelineItem } from "../agent/agent-sdk-types.js";
import { DaemonClient } from "../test-utils/daemon-client.js";
import {
  createTestJAgentDeskDaemon,
  type TestJAgentDeskDaemon,
} from "../test-utils/jagentdesk-daemon.js";

// Spec 40 §3 (mid-session provider switch) on the fake providers: same agent, same timeline, a
// "Switched to …" row, a handoff for a provider that never ran the agent, a resume with only the
// delta for one that did, and a same-provider pick that stays a model change. The daemon owns the
// history in its database (Paseo #11410), so all of it survives a daemon restart.

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) await cleanup();
});

function gitRepo(): string {
  const cwd = mkdtempSync(path.join(tmpdir(), "daemon-provider-switch-"));
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@t",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@t",
  };
  execFileSync("git", ["init", "-q"], { cwd, env });
  writeFileSync(path.join(cwd, "README.md"), "provider switch test\n");
  execFileSync("git", ["add", "."], { cwd, env });
  execFileSync("git", ["commit", "-qm", "init"], { cwd, env });
  cleanups.push(() => rmSync(cwd, { recursive: true, force: true }));
  return cwd;
}

async function startDaemon(
  options: { jagentdeskHomeRoot?: string; cleanup?: boolean } = {},
): Promise<{ daemon: TestJAgentDeskDaemon; client: DaemonClient }> {
  const daemon = await createTestJAgentDeskDaemon(options);
  const client = new DaemonClient({
    url: `ws://127.0.0.1:${daemon.port}/ws`,
    appVersion: "0.12.11",
  });
  await client.connect();
  await client.fetchAgents({ subscribe: { subscriptionId: "provider-switch" } });
  cleanups.push(() => daemon.close());
  cleanups.push(() => client.close());
  return { daemon, client };
}

async function timelineItems(client: DaemonClient, agentId: string): Promise<AgentTimelineItem[]> {
  const timeline = await client.fetchAgentTimeline(agentId, {
    direction: "tail",
    limit: 0,
    projection: "canonical",
  });
  return timeline.entries.map((entry) => entry.item as AgentTimelineItem);
}

function userTexts(items: AgentTimelineItem[]): string[] {
  return items.flatMap((item) => (item.type === "user_message" ? [item.text] : []));
}

function switchRows(items: AgentTimelineItem[]) {
  return items.flatMap((item) =>
    item.type === "notification" && item.providerSwitch ? [item] : [],
  );
}

async function sendAndFinish(client: DaemonClient, agentId: string, text: string): Promise<void> {
  await client.sendMessage(agentId, text);
  const finish = await client.waitForFinish(agentId, 60_000);
  expect(finish.status).toBe("idle");
}

describe("daemon E2E (fake providers) - spec 40 §3 provider switch", () => {
  test("a switch keeps the agent, its workspace and timeline, and records the switch", async () => {
    const { client } = await startDaemon();
    const agent = await client.createAgent({ provider: "codex", cwd: gitRepo() });
    await sendAndFinish(client, agent.id, "Remember that the secret code is 4417.");

    await client.switchAgentProvider(agent.id, "claude", null);

    const fetched = (await client.fetchAgent({ agentId: agent.id }))?.agent;
    expect(fetched).toMatchObject({ id: agent.id, provider: "claude", cwd: agent.cwd });
    expect(fetched?.workspaceId).toBe(agent.workspaceId);
    const items = await timelineItems(client, agent.id);
    expect(userTexts(items)).toContain("Remember that the secret code is 4417.");
    const [row] = switchRows(items);
    expect(row?.message).toMatch(/^Switched to Claude/);
    expect(row?.providerSwitch).toMatchObject({
      fromProvider: "codex",
      toProvider: "claude",
      reason: "manual",
      mode: "handoff",
    });
  });

  test("a provider that never ran the agent gets a handoff with the earlier request", async () => {
    const { client } = await startDaemon();
    const agent = await client.createAgent({ provider: "codex", cwd: gitRepo() });
    await sendAndFinish(client, agent.id, "Remember that the secret code is 4417.");

    await client.switchAgentProvider(agent.id, "claude", null);

    const ledger = (await client.getAgentLedger(agent.id)).ledger;
    const handoff = ledger?.handoffs.at(-1);
    expect(handoff).toMatchObject({ mode: "handoff", toProvider: "Claude" });
    expect(handoff?.text).toContain("Remember that the secret code is 4417.");
    // The next turn runs on the new provider, in the same chat.
    await sendAndFinish(client, agent.id, "What is the secret code?");
    expect(userTexts(await timelineItems(client, agent.id))).toEqual([
      "Remember that the secret code is 4417.",
      "What is the secret code?",
    ]);
  });

  test("switching back resumes the earlier provider's own session with only the delta", async () => {
    const { client } = await startDaemon();
    const agent = await client.createAgent({ provider: "codex", cwd: gitRepo() });
    await sendAndFinish(client, agent.id, "First request on Codex.");
    const codexSessionId = (await client.fetchAgent({ agentId: agent.id }))?.agent.persistence
      ?.sessionId;
    expect(codexSessionId).toBeTruthy();

    await client.switchAgentProvider(agent.id, "claude", null);
    await sendAndFinish(client, agent.id, "A request on Claude.");
    await client.switchAgentProvider(agent.id, "codex", null);

    const ledger = (await client.getAgentLedger(agent.id)).ledger;
    const delta = ledger?.handoffs.at(-1);
    expect(delta).toMatchObject({ mode: "delta", toProvider: "Codex" });
    expect(delta?.text).toContain("A request on Claude.");
    expect(delta?.text).not.toContain("First request on Codex.");
    const current = ledger?.providerSessions.find((entry) => entry.current);
    expect(current).toMatchObject({ provider: "codex", sessionId: codexSessionId });
    const rows = switchRows(await timelineItems(client, agent.id));
    expect(rows.map((row) => row.providerSwitch?.mode)).toEqual(["handoff", "resume"]);
  });

  test("the history survives a daemon restart, and a switch after the restart keeps it", async () => {
    const homeRoot = mkdtempSync(path.join(tmpdir(), "daemon-provider-switch-home-"));
    cleanups.push(() => rmSync(homeRoot, { recursive: true, force: true }));
    const cwd = gitRepo();
    const first = await startDaemon({ jagentdeskHomeRoot: homeRoot, cleanup: false });
    const agent = await first.client.createAgent({ provider: "codex", cwd });
    await sendAndFinish(first.client, agent.id, "Remember that the secret code is 4417.");
    const codexSessionId = (await first.client.fetchAgent({ agentId: agent.id }))?.agent.persistence
      ?.sessionId;
    await first.client.switchAgentProvider(agent.id, "claude", null);
    await sendAndFinish(first.client, agent.id, "A request on Claude.");
    const before = await timelineItems(first.client, agent.id);
    expect(userTexts(before)).toEqual([
      "Remember that the secret code is 4417.",
      "A request on Claude.",
    ]);
    await first.client.close();
    await first.daemon.close();

    // The fake providers keep no history of their own in the new daemon: what shows is the
    // daemon's own.
    const second = await startDaemon({ jagentdeskHomeRoot: homeRoot });
    expect(await timelineItems(second.client, agent.id)).toEqual(before);

    await second.client.switchAgentProvider(agent.id, "codex", null);
    const ledger = (await second.client.getAgentLedger(agent.id)).ledger;
    expect(ledger?.handoffs.at(-1)).toMatchObject({ mode: "delta", toProvider: "Codex" });
    expect(ledger?.providerSessions.find((entry) => entry.current)).toMatchObject({
      provider: "codex",
      sessionId: codexSessionId,
    });
    await sendAndFinish(second.client, agent.id, "Back on Codex after the restart.");
    const after = await timelineItems(second.client, agent.id);
    expect(after.slice(0, before.length)).toEqual(before);
    expect(userTexts(after)).toEqual([
      "Remember that the secret code is 4417.",
      "A request on Claude.",
      "Back on Codex after the restart.",
    ]);
    expect(switchRows(after).map((row) => row.providerSwitch?.mode)).toEqual(["handoff", "resume"]);
  });

  test("a model of the agent's own provider stays a model change", async () => {
    const { client } = await startDaemon();
    const agent = await client.createAgent({ provider: "codex", cwd: gitRepo() });
    await sendAndFinish(client, agent.id, "Hello.");

    await client.switchAgentProvider(agent.id, "codex", "gpt-5.1-codex");

    const fetched = (await client.fetchAgent({ agentId: agent.id }))?.agent;
    expect(fetched).toMatchObject({ id: agent.id, provider: "codex" });
    expect(switchRows(await timelineItems(client, agent.id))).toEqual([]);
  });
});
