import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pino from "pino";
import { afterEach, expect, it, vi } from "vitest";
import type { AgentPromptInput } from "../agent/agent-sdk-types.js";
import { AgentManager } from "../agent/agent-manager.js";
import { AgentStorage } from "../agent/agent-storage.js";
import { configureAgentMessageDelivery } from "../agent/agent-prompt.js";
import { projectAgentMessages } from "../agent/agent-messages/envelope.js";
import { createTestAgentClient } from "../test-utils/fake-agent-client.js";
import { DaemonBotRuntime } from "./daemon-runtime.js";
import { BotStorage } from "./storage.js";

/**
 * ADR-0081 §2: a message from Slack, Telegram (or any bot connector) reaches the bot's agent with
 * its sender in the trailing marker, after the bot's own context, and its row names the sender.
 */

const logger = pino({ level: "silent" });
const cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).toReversed()) await close();
});

async function setup() {
  const home = mkdtempSync(join(tmpdir(), "bots-external-delivery-"));
  cleanup.push(() => rmSync(home, { recursive: true, force: true }));
  const prompts: string[] = [];
  const agentStorage = new AgentStorage(join(home, "agents"), logger);
  const agentManager = new AgentManager({
    clients: {
      claude: createTestAgentClient("claude", {
        onStartTurn(prompt: AgentPromptInput) {
          prompts.push(typeof prompt === "string" ? prompt : JSON.stringify(prompt));
        },
      }),
    },
    registry: agentStorage,
    logger,
  });
  configureAgentMessageDelivery(agentManager, { quietMs: 0 });
  const storage = new BotStorage(join(home, "bots"));
  cleanup.push(() => storage.close());
  const agent = await agentManager.createAgent(
    { provider: "claude", cwd: home, modeId: "bypassPermissions" },
    undefined,
    { workspaceId: undefined },
  );
  const bot = storage.saveBot({
    ...storage.createBot({
      slug: "scout",
      name: "Scout",
      identity: "Watch prod",
      provider: "claude",
      model: "default",
      modeId: "default",
    }),
    agentId: agent.id,
  });
  const runtime = new DaemonBotRuntime({
    agentManager,
    providerSnapshotManager: {} as never,
    create: { agentStorage } as never,
    createWorktree: (() => undefined) as never,
    orchestration: { setBotEscalationHandler: () => undefined } as never,
    storage,
    logger,
  });
  cleanup.push(() => runtime.dispose());
  return { agentManager, agent, bot, runtime, prompts };
}

it.each([
  ["Slack", "slack:U1", "Slack: Alex in #ops"],
  ["Telegram", "telegram:42", "Telegram: Bo"],
])("a %s message reaches the bot with its sender", async (_channel, senderId, title) => {
  const { agentManager, agent, runtime, prompts } = await setup();
  const text = `[${title}]\nIs prod up?`;
  let dispatched = 0;
  await runtime.send(agent.id, text, "evt-1", undefined, {
    senderId,
    title,
    beforeDispatch: () => {
      dispatched += 1;
    },
  });
  await vi.waitFor(() => expect(prompts).toHaveLength(1));
  expect(dispatched).toBe(1);
  const prompt = prompts[0]!;
  // The bot's context comes first, then the person's text, then the marker with the sender.
  expect(prompt.startsWith("You are Scout, a bot that runs in JAgentDesk.")).toBe(true);
  expect(
    prompt.endsWith(
      `\n\n${text}\n\n<jagentdesk-message kind="external-message" message-id="evt-1" sender-id="${senderId}" source-agent-title="${title}" length="${text.length}"/>`,
    ),
  ).toBe(true);
  const row = {
    type: "tool_call",
    callId: "jagentdesk-external-message:evt-1",
    name: "external_message",
    status: "completed",
    error: null,
    detail: { type: "plain_text", label: title, text },
  };
  await vi.waitFor(() =>
    expect(agentManager.getTimeline(agent.id).filter((item) => item.type === "tool_call")).toEqual([
      row,
    ]),
  );
  // Provider history replays the whole prompt, bot context included, as the same row.
  expect(projectAgentMessages({ type: "user_message", text: prompt })).toEqual([row]);
});
