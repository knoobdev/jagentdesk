import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { Server, utils } from "ssh2";
import { afterEach, beforeEach, expect, test } from "vitest";

import { createTestAgentClient } from "../test-utils/fake-agent-client.js";
import {
  createTestJAgentDeskDaemon,
  type TestJAgentDeskDaemon,
} from "../test-utils/jagentdesk-daemon.js";
import { DaemonClient } from "../test-utils/daemon-client.js";

/**
 * ADR-0096 end to end on an isolated in-process daemon with the fake provider only. The agent
 * calls `ssh_run` through its JAgentDesk MCP tools against an in-process SSH server: a card with
 * the four actions → "Allow in this chat" → the next call runs without a card → a child agent of
 * the chat runs without a card → Remove → the card is back.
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
const HOST_KEY = utils.generateKeyPairSync("ed25519").private;
const COMMAND = "echo remote-approvals-e2e";

let root: string;
let daemon: TestJAgentDeskDaemon | null = null;
let client: DaemonClient | null = null;
let sshd: Server | null = null;
let sshPort = 0;
/** Commands the fake SSH server ran, in order. */
const ran: string[] = [];

function startFakeSshd(): Promise<void> {
  sshd = new Server({ hostKeys: [HOST_KEY] }, (connection) => {
    connection.on("authentication", (ctx) => {
      if (ctx.method === "password" && ctx.username === "jad" && ctx.password === "pw")
        ctx.accept();
      else ctx.reject(["password"]);
    });
    connection.on("ready", () => {
      connection.on("session", (accept) => {
        const session = accept();
        session.on("exec", (acceptExec, _reject, info) => {
          const stream = acceptExec();
          ran.push(info.command);
          stream.write("remote-ok\n");
          stream.exit(0);
          stream.end();
        });
      });
    });
    connection.on("error", () => undefined);
  });
  return new Promise((resolve) =>
    sshd!.listen(0, "127.0.0.1", () => {
      sshPort = (sshd!.address() as AddressInfo).port;
      resolve();
    }),
  );
}

beforeEach(async () => {
  ran.length = 0;
  root = await mkdtemp(path.join(os.tmpdir(), "jad-remote-approvals-"));
  const home = path.join(root, ".jagentdesk");
  await mkdir(home, { recursive: true });
  // Isolation before the first start: no usage source reads an account, no real provider runs.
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
  await startFakeSshd();
  daemon = await createTestJAgentDeskDaemon({
    jagentdeskHomeRoot: root,
    agentClients: { codex: createTestAgentClient("codex", { supportsMcpServers: true }) },
  });
  client = new DaemonClient({ url: `ws://127.0.0.1:${daemon.port}/ws` });
  await client.connect();
  // The user trusts the fake server's host key when the daemon asks.
  client.subscribeRawMessages((message) => {
    if (message.type === "ssh.hostkey.prompt")
      void client!.sshHostkeyRespond({ promptId: message.promptId, decision: "accept" });
  });
}, 60_000);

afterEach(async () => {
  await client?.close();
  await daemon?.close();
  sshd?.close();
  client = null;
  daemon = null;
  sshd = null;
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

function commandRuns(): number {
  return ran.filter((command) => command === COMMAND).length;
}

test("Allow in this chat skips the card for the chat and its child until the rule is removed", async () => {
  const manager = daemon!.daemon.agentManager;
  const cwd = path.join(root, "project");
  await mkdir(cwd, { recursive: true });
  const saved = await client!.sshServersSave({
    server: {
      id: "",
      label: "Fake box",
      address: "127.0.0.1",
      port: sshPort,
      username: "jad",
      authMethods: ["password"],
      detectEnvironment: false,
    },
    password: "pw",
  });
  if (!saved.server) throw new Error(`save failed: ${saved.error ?? "unknown"}`);
  const serverId = saved.server.id;
  const call = `mcp-script: call ssh_run ${JSON.stringify({ serverId, command: COMMAND })}`;

  const chat = await client!.createAgent({
    provider: "codex",
    cwd,
    title: "Lane",
    modeId: "default",
  });
  await waitFor("chat idle", () => (manager.getAgent(chat.id)?.lifecycle === "idle" ? true : null));
  const pendingOf = (agentId: string) => [
    ...(manager.getAgent(agentId)?.pendingPermissions.values() ?? []),
  ];

  // 1. No rule: a card with the four actions; Allow in this chat from the user's session.
  await client!.sendMessage(chat.id, call);
  const card = await waitFor("first card", () => pendingOf(chat.id)[0] ?? null).catch(
    (error: unknown) => {
      throw new Error(`${String(error)}: ${JSON.stringify(manager.getTimeline(chat.id))}`);
    },
  );
  expect(card.name).toBe("ssh_run");
  expect(card.actions?.map((action) => action.label)).toEqual([
    "Allow once",
    "Allow in this chat",
    "Always allow on Fake box",
    "Deny",
  ]);
  expect(commandRuns()).toBe(0);
  await client!.respondToPermission(chat.id, card.id, {
    behavior: "allow",
    selectedActionId: "allow_chat",
  });
  await waitFor("first run", () => (commandRuns() === 1 ? true : null));
  await waitFor("chat idle", () => (manager.getAgent(chat.id)?.lifecycle === "idle" ? true : null));

  // 2. Same chat, same machine: runs without a card.
  await client!.sendMessage(chat.id, call);
  await waitFor("second run", () => (commandRuns() === 2 ? true : null));
  await waitFor("chat idle", () => (manager.getAgent(chat.id)?.lifecycle === "idle" ? true : null));

  // 3. A child the chat creates on this host runs without a card too.
  await client!.sendMessage(
    chat.id,
    `mcp-script: call create_agent ${JSON.stringify({
      relationship: { kind: "subagent" },
      workspace: { kind: "current" },
      title: "Child lane",
      provider: "codex/gpt-5.4",
      settings: { modeId: "default" },
      initialPrompt: call,
    })}`,
  );
  await waitFor("child run", () => (commandRuns() === 3 ? true : null)).catch((error: unknown) => {
    const child = manager.listAgents().find((agent) => agent.config.title === "Child lane");
    throw new Error(
      `${String(error)}: child pending ${JSON.stringify(child ? pendingOf(child.id) : null)}`,
    );
  });
  const child = manager.listAgents().find((agent) => agent.config.title === "Child lane")!;
  expect(pendingOf(child.id)).toEqual([]);
  expect(pendingOf(chat.id)).toEqual([]);

  // The rule is visible over remote.approvals.* and names the machine and the chat.
  const observation = client!.observeRemoteApprovals();
  const listed = await observation.ready;
  expect(listed.bypass).toBe(false);
  expect(listed.rules).toHaveLength(1);
  expect(listed.rules[0]).toMatchObject({
    scope: { kind: "chat", agentId: chat.id, title: "Lane" },
    target: { key: `ssh:${serverId}`, label: "Fake box" },
  });
  expect(listed.rules[0]!.lastUsedAt_ms).not.toBeNull();
  await observation.release();

  // 4. Remove: the next call shows the card again.
  await client!.removeRemoteApproval(listed.rules[0]!.id);
  await waitFor("chat idle", () => (manager.getAgent(chat.id)?.lifecycle === "idle" ? true : null));
  await client!.sendMessage(chat.id, call);
  const again = await waitFor("card after remove", () => pendingOf(chat.id)[0] ?? null);
  expect(again.name).toBe("ssh_run");
  expect(commandRuns()).toBe(3);
  await client!.respondToPermission(chat.id, again.id, {
    behavior: "deny",
    selectedActionId: "deny",
  });
  await waitFor("chat idle", () => (manager.getAgent(chat.id)?.lifecycle === "idle" ? true : null));
  expect(commandRuns()).toBe(3);

  // The rules file names machines and scopes only.
  const file = await readFile(path.join(daemon!.jagentdeskHome, "remote-approvals.json"), "utf8");
  expect(file).not.toContain(COMMAND);
  expect(JSON.parse(file)).toEqual({ bypass: false, rules: [] });

  // 5. A rule's last use is saved once a minute; the newer time is listed from memory and saved
  // when the daemon stops.
  await client!.sendMessage(chat.id, call);
  const last = await waitFor("card for a new rule", () => pendingOf(chat.id)[0] ?? null);
  await client!.respondToPermission(chat.id, last.id, {
    behavior: "allow",
    selectedActionId: "allow_chat",
  });
  await waitFor("fourth run", () => (commandRuns() === 4 ? true : null));
  await waitFor("chat idle", () => (manager.getAgent(chat.id)?.lifecycle === "idle" ? true : null));
  for (const runs of [5, 6]) {
    await client!.sendMessage(chat.id, call);
    await waitFor(`run ${runs}`, () => (commandRuns() === runs ? true : null));
    await waitFor("chat idle", () =>
      manager.getAgent(chat.id)?.lifecycle === "idle" ? true : null,
    );
  }
  const store = manager.getRemoteApprovals()!;
  await store.idle();
  const lastUse = (await store.snapshot()).rules[0]!.lastUsedAt_ms!;
  const savedLastUse = async () =>
    (
      JSON.parse(
        await readFile(path.join(daemon!.jagentdeskHome, "remote-approvals.json"), "utf8"),
      ) as { rules: { lastUsedAt_ms: number | null }[] }
    ).rules[0]!.lastUsedAt_ms;
  expect(await savedLastUse()).toBeLessThan(lastUse);
  await client!.close();
  client = null;
  await daemon!.daemon.stop();
  expect(await savedLastUse()).toBe(lastUse);
}, 120_000);
