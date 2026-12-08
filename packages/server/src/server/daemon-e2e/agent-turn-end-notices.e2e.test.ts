import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";

import type { AgentPromptInput, AgentTimelineItem } from "../agent/agent-sdk-types.js";
import { createTestAgentClient } from "../test-utils/fake-agent-client.js";
import {
  createTestJAgentDeskDaemon,
  type TestJAgentDeskDaemon,
} from "../test-utils/jagentdesk-daemon.js";
import { DaemonClient } from "../test-utils/daemon-client.js";

/**
 * ADR-0081 end to end on an isolated in-process daemon with the fake provider only. The lead
 * delegates through its JAgentDesk MCP tools (`mcp-script:`), the child ends its turn with a
 * background shell running, and the lead hears each turn end as one compact "Agent finished"
 * row: first with the pending-work note, then without it once the shell exits.
 */

const USAGE_SOURCES = [
  "claude-usage-source",
  "codex-usage-source",
  "copilot-usage-source",
  "cursor-usage-source",
  "grok-usage-source",
  "kimi-usage-source",
  "minimax-usage-source",
  "omp-usage-source",
  "opencode-go-usage-source",
  "openrouter-host-usage-source",
  "zai-usage-source",
];
const REAL_PROVIDERS = [
  "claude",
  "copilot",
  "opencode",
  "pi",
  "omp",
  "cursor",
  "kimi",
  "kiro",
  "gemini",
];

let root: string;
let daemon: TestJAgentDeskDaemon | null = null;
let client: DaemonClient | null = null;
const prompts: Array<{ title: string | undefined; prompt: string }> = [];

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "jad-turn-end-notices-"));
  const home = path.join(root, ".jagentdesk");
  await mkdir(home, { recursive: true });
  // Isolation before the first start: no usage source reads an account, no real provider runs.
  // `codex` here is the in-process fake below, never the codex CLI.
  await writeFile(
    path.join(home, "config.json"),
    JSON.stringify({
      version: 1,
      usage: { enabled: false },
      builtinPlugins: Object.fromEntries(USAGE_SOURCES.map((id) => [id, { enabled: false }])),
      agents: {
        providers: Object.fromEntries(REAL_PROVIDERS.map((id) => [id, { enabled: false }])),
      },
    }),
  );
  prompts.length = 0;
  daemon = await createTestJAgentDeskDaemon({
    jagentdeskHomeRoot: root,
    agentClients: {
      codex: createTestAgentClient("codex", {
        supportsMcpServers: true,
        backgroundShellsWake: true,
        onStartTurn(prompt: AgentPromptInput, config) {
          prompts.push({
            title: config.title ?? undefined,
            prompt: typeof prompt === "string" ? prompt : JSON.stringify(prompt),
          });
        },
      }),
    },
  });
  client = new DaemonClient({ url: `ws://127.0.0.1:${daemon.port}/ws` });
  await client.connect();
}, 60_000);

afterEach(async () => {
  await client?.close();
  await daemon?.close();
  client = null;
  daemon = null;
  await rm(root, { recursive: true, force: true });
}, 60_000);

async function waitFor<T>(label: string, check: () => T | null, timeoutMs = 30_000): Promise<T> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const result = check();
    if (result !== null) return result;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function notices(items: AgentTimelineItem[]) {
  return items.flatMap((item) =>
    item.type === "tool_call" && item.name === "agent_finished" && item.detail.type === "plain_text"
      ? [{ label: item.detail.label, text: item.detail.text ?? "" }]
      : [],
  );
}

test("a child's turn end with a background task is one compact row with the note, then one without", async () => {
  const manager = daemon!.daemon.agentManager;
  const cwd = path.join(root, "project");
  await mkdir(cwd, { recursive: true });
  const lead = await client!.createAgent({
    provider: "codex",
    cwd,
    title: "Lead",
    modeId: "full-access",
  });
  await waitFor("lead idle", () => (manager.getAgent(lead.id)?.lifecycle === "idle" ? true : null));

  await client!.sendMessage(
    lead.id,
    `mcp-script: call create_agent ${JSON.stringify({
      relationship: { kind: "subagent" },
      workspace: { kind: "current" },
      title: "Child",
      provider: "codex/gpt-5.4",
      notifyOnFinish: true,
      settings: { modeId: "full-access" },
      initialPrompt: "Start background shell: sleep 4",
    })}`,
  );

  const child = await waitFor(
    "child created",
    () => manager.listAgents().find((agent) => agent.config.title === "Child") ?? null,
  ).catch((error: unknown) => {
    throw new Error(`${String(error)}: ${JSON.stringify(manager.getTimeline(lead.id))}`);
  });
  // The child's first prompt is the lead's text at character 0, marked at the end.
  const childFirst = await waitFor(
    "child prompt",
    () => prompts.find((entry) => entry.title === "Child") ?? null,
  );
  expect(childFirst.prompt).toMatch(
    /^Start background shell: sleep 4\n\n<jagentdesk-message kind="agent-message" message-id="[^"]+" source-agent-id="[^"]+" source-agent-title="Lead" length="31"\/>$/,
  );

  const first = await waitFor("first notice", () => {
    const rows = notices(manager.getTimeline(lead.id));
    return rows.length ? rows : null;
  });
  // The shell is still running: exactly one row so far, and it says so.
  expect(manager.hasPendingWakeup(child.id)).toBe(true);
  expect(first).toHaveLength(1);
  expect(first[0]!.label).toBe("Child");
  expect(first[0]!.text).toContain(
    `Agent ${child.id} (Child) finished.\n\nIt still has background work that will wake it. You will be notified again when it settles, errors, or needs permission.`,
  );

  const both = await waitFor(
    "settled notice",
    () => {
      const rows = notices(manager.getTimeline(lead.id));
      return rows.length >= 2 ? rows : null;
    },
    40_000,
  );
  expect(both).toHaveLength(2);
  expect(both[1]!.label).toBe("Child");
  expect(both[1]!.text).toContain(`Agent ${child.id} (Child) finished.`);
  expect(both[1]!.text).not.toContain("It still has");

  const timeline = manager.getTimeline(lead.id);
  const serialized = JSON.stringify(timeline);
  expect(serialized).not.toContain("still working");
  expect(serialized).not.toMatch(/<jagentdesk-(?:message|system)/);
  // Every notice of the child is a compact row; nothing from it is a message bubble.
  expect(
    timeline.filter(
      (item) =>
        item.type === "tool_call" &&
        item.agentMessage?.sender.id === child.id &&
        item.name !== "agent_finished",
    ),
  ).toEqual([]);

  // The lead's provider read each notice as a marked prompt, the body first.
  const leadNotices = prompts.filter(
    (entry) => entry.title === "Lead" && entry.prompt.includes('kind="agent-notification"'),
  );
  expect(
    leadNotices.map((entry) => entry.prompt.startsWith(`Agent ${child.id} (Child) finished.`)),
  ).toEqual([true, true]);
}, 120_000);

test("an agent's /compact reaches the other agent's provider at character 0, and launches describe both formats", async () => {
  const manager = daemon!.daemon.agentManager;
  const cwd = path.join(root, "project");
  await mkdir(cwd, { recursive: true });
  const target = await client!.createAgent({
    provider: "codex",
    cwd,
    title: "Target",
    modeId: "full-access",
  });
  const lead = await client!.createAgent({
    provider: "codex",
    cwd,
    title: "Lead",
    modeId: "full-access",
  });
  await waitFor("agents idle", () =>
    manager.getAgent(target.id)?.lifecycle === "idle" &&
    manager.getAgent(lead.id)?.lifecycle === "idle"
      ? true
      : null,
  );

  await client!.sendMessage(
    lead.id,
    [
      "mcp-script: show instructions",
      `mcp-script: call send_agent_prompt ${JSON.stringify({ agentId: target.id, prompt: "/compact keep the plan" })}`,
    ].join("\n"),
  );

  const delivered = await waitFor(
    "target prompt",
    () => prompts.find((entry) => entry.title === "Target") ?? null,
  );
  expect(delivered.prompt).toMatch(
    new RegExp(
      `^/compact keep the plan\\n\\n<jagentdesk-message kind="agent-message" message-id="[^"]+" source-agent-id="${lead.id}" source-agent-title="Lead" length="22"/>$`,
    ),
  );

  const instructions = await waitFor("instructions", () => {
    const item = manager
      .getTimeline(lead.id)
      .find(
        (entry) => entry.type === "assistant_message" && entry.text.includes("jagentdesk-message"),
      );
    return item?.type === "assistant_message" ? item.text : null;
  });
  expect(instructions).toContain('<jagentdesk-message kind="agent-message"');
  expect(instructions).toContain('<jagentdesk-system version="1"');
}, 120_000);
