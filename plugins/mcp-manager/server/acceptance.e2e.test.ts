import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { MockLoadTestAgentClient } from "../../../packages/server/src/server/agent/providers/mock-load-test-agent.js";
import { DaemonClient } from "../../../packages/server/src/server/test-utils/daemon-client.js";
import { createTestAgentClients } from "../../../packages/server/src/server/test-utils/fake-agent-client.js";
import {
  createTestJAgentDeskDaemon,
  type TestJAgentDeskDaemon,
} from "../../../packages/server/src/server/test-utils/jagentdesk-daemon.js";
import { type FakeRegistry, startFakeRegistry } from "./test-support/fake-registry.js";
import { type OAuthMcpServer, startOAuthMcpServer } from "./test-support/oauth-mcp-server.js";

// Spec 46.7 on an isolated in-process daemon. Agents are the repo's fake providers (`claude`,
// `codex`, `opencode` fakes and the `mock` provider); their `mcp-script:` lines call JAgentDesk
// tools through the MCP server the daemon injected into each launch (`/mcp/agents`, capability
// token, catalog, permission gate) — the real tool path, without a model or a real account.
// Install cards and tool cards are answered over the WebSocket like the app does.

const STDIO_SERVER = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "test-support",
  "stdio-server.mjs",
);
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

let root: string;
let logFile: string;
let daemon: TestJAgentDeskDaemon;
let client: DaemonClient;
let registry: FakeRegistry;
let plain: OAuthMcpServer;
let oauth: OAuthMcpServer;
const wire: string[] = [];
const secrets: string[] = [];

function sh(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}

async function waitFor<T>(
  read: () => T | null | undefined | false,
  timeoutMs = 20_000,
  explain?: () => string,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting ${explain?.() ?? ""}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

function manager() {
  return daemon.daemon.agentManager;
}

async function createAgent(provider: string): Promise<string> {
  const agent = await manager().createAgent(
    {
      provider,
      cwd: daemon.jagentdeskHome,
      title: `${provider} agent`,
      ...(provider === "mock"
        ? { providerOptions: { mockAssistantResponse: "Continuing the task." } }
        : {}),
    },
    undefined,
    {},
  );
  return agent.id;
}

function findPluginItem(agentId: string, kind: string) {
  return manager()
    .getTimeline(agentId)
    .find((item) => item.type === "plugin" && (item as { kind: string }).kind === kind);
}

function findItemWithText(agentId: string, text: string) {
  return manager()
    .getTimeline(agentId)
    .find((item) => JSON.stringify(item).includes(text));
}

function timelineTail(agentId: string): string {
  return JSON.stringify(manager().getTimeline(agentId).slice(-4)).slice(0, 2000);
}

interface Card {
  id: string;
  title?: string;
  description?: string;
  metadata?: Record<string, unknown>;
  actions?: { id: string }[];
}

/**
 * Sends one message and answers permission cards in order, like the app. Returns the cards seen
 * and the timeline items the turn added.
 */
async function turn(agentId: string, text: string, answers: ("allow" | "deny")[] = []) {
  const before = manager().getTimeline(agentId).length;
  await client.sendMessage(agentId, text);
  const cards: Card[] = [];
  for (;;) {
    const result = await client.waitForFinish(agentId, 60_000);
    if (result.status === "permission") {
      const agent = manager().getAgent(agentId)!;
      const card = [...agent.pendingPermissions.values()][0] as Card;
      const answer = answers[cards.length];
      if (!answer) throw new Error(`Unexpected card: ${card.title}`);
      cards.push(card);
      await client.respondToPermission(
        agentId,
        card.id,
        answer === "allow"
          ? {
              behavior: "allow",
              ...(card.actions?.[0] ? { selectedActionId: card.actions[0].id } : {}),
            }
          : { behavior: "deny", message: "Cancel" },
      );
      continue;
    }
    if (result.status !== "idle") throw new Error(`Turn ended ${result.status}: ${result.error}`);
    break;
  }
  const items = manager().getTimeline(agentId).slice(before);
  const tools = items.filter((item) => item.type === "tool_call") as {
    name: string;
    status: string;
    detail: { output?: unknown };
  }[];
  return {
    cards,
    items,
    tool: (name: string) => {
      const found = tools.findLast((item) => item.name === name);
      if (!found) throw new Error(`No ${name} call in ${tools.map((item) => item.name).join(",")}`);
      return { status: found.status, output: sh(found.detail.output) };
    },
    text: items
      .filter((item) => item.type === "assistant_message")
      .map((item) => (item as { text: string }).text)
      .join("\n"),
  };
}

function homeText(dir: string): string {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(
      (entry) => entry.isFile() && entry.name !== "secrets.json" && !entry.name.endsWith(".key"),
    )
    .map((entry) => {
      try {
        return readFileSync(path.join(entry.parentPath, entry.name), "latin1");
      } catch {
        return "";
      }
    })
    .join("\n");
}

beforeAll(async () => {
  plain = await startOAuthMcpServer({ requireAuth: false });
  oauth = await startOAuthMcpServer();
  registry = await startFakeRegistry([
    {
      name: "com.testdesign/mcp",
      title: "Test Design",
      description: "Design references for onboarding screens.",
      version: "1.4.0",
      websiteUrl: "https://testdesign.com",
      remotes: [{ type: "streamable-http", url: plain.mcpUrl }],
    },
    {
      name: "com.keyed/mcp",
      title: "Keyed",
      description: "Keyed test server.",
      version: "0.1.0",
      remotes: [
        {
          type: "streamable-http",
          url: `${plain.mcpUrl}?tenant=keyed`,
          headers: [
            { name: "X-Api-Key", isRequired: true, isSecret: true, description: "API key" },
          ],
        },
      ],
    },
  ]);
  process.env.JAGENTDESK_MCP_REGISTRY_URL = registry.url;
  process.env.JAGENTDESK_MCP_NPM_REGISTRY_URL = `${registry.url}/npm`;
  root = realpathSync(await mkdtemp(path.join(os.tmpdir(), "mcp-manager-e2e-")));
  const home = path.join(root, ".jagentdesk");
  await mkdir(home);
  // Isolation (common brief): usage sources off before the first start.
  await writeFile(
    path.join(home, "config.json"),
    JSON.stringify({
      builtinPlugins: Object.fromEntries(USAGE_SOURCES.map((id) => [id, { enabled: false }])),
    }),
  );
  logFile = path.join(root, "daemon.log");
  const logger = pino({ level: "trace" }, pino.destination({ dest: logFile, sync: true }));
  daemon = await createTestJAgentDeskDaemon({
    jagentdeskHomeRoot: root,
    cleanup: false,
    logger,
    agentClients: { ...createTestAgentClients(), mock: new MockLoadTestAgentClient(logger) },
  });
  client = new DaemonClient({
    url: `ws://127.0.0.1:${daemon.port}/ws`,
    appVersion: "0.12.8",
    onWebSocket: (socket) => {
      socket.on("message", (data: Buffer) => wire.push(data.toString("utf8")));
      const send = socket.send.bind(socket);
      socket.send = ((payload: string, ...rest: unknown[]) => {
        wire.push(String(payload));
        return (send as (...args: unknown[]) => void)(payload, ...rest);
      }) as typeof socket.send;
    },
  });
  await client.connect();
}, 120_000);

afterAll(async () => {
  await client?.close();
  await daemon?.close();
  await registry?.close();
  await plain?.close();
  await oauth?.close();
  delete process.env.JAGENTDESK_MCP_REGISTRY_URL;
  delete process.env.JAGENTDESK_MCP_NPM_REGISTRY_URL;
  if (root) await rm(root, { recursive: true, force: true });
});

describe("MCP Manager acceptance (spec 46.7)", () => {
  let first: string;

  test("server_info advertises mcpManager and the list starts empty", async () => {
    const list = await client.mcpManager("mcp_manager.servers.list.request", {});
    expect(list.error).toBeNull();
    expect(list.servers).toEqual([]);
  });

  test("A46.1: search → install card (Cancel installs nothing; Install → ready, mcp_call now, real tool next turn)", async () => {
    first = await createAgent("mock");
    const declined = await turn(
      first,
      [
        "mcp-script: call mcp_catalog {}",
        'mcp-script: call mcp_search {"query":"testdesign"}',
        'mcp-script: call mcp_install {"candidate":"com.testdesign/mcp"}',
      ].join("\n"),
      ["deny"],
    );
    expect(declined.tool("mcp_catalog").output).toContain("No MCP servers are installed");
    expect(declined.tool("mcp_search").output).toContain("com.testdesign/mcp");
    const card = declined.cards[0]!;
    expect(card.title).toBe("Install Test Design MCP?");
    expect(card.metadata?.mcpInstall).toMatchObject({
      name: "Test Design",
      publisher: "testdesign.com",
      official: true,
      transport: "remote",
      url: plain.mcpUrl,
      command: null,
    });
    expect((card.metadata!.mcpInstall as { host: string }).host.length).toBeGreaterThan(0);
    expect(card.actions?.map((action) => action.id)).toEqual(["install", "cancel"]);
    expect(declined.tool("mcp_install").output).toContain(
      "The user declined installing Test Design.",
    );
    expect((await client.mcpManager("mcp_manager.servers.list.request", {})).servers).toEqual([]);

    const installed = await turn(
      first,
      [
        'mcp-script: call mcp_install {"candidate":"com.testdesign/mcp"}',
        'mcp-script: call mcp_call {"id":"test_design","tool":"list_screens","arguments":{"query":"onboarding"}}',
      ].join("\n"),
      ["allow"],
    );
    expect(installed.tool("mcp_install").output).toContain(
      "Installed Test Design (test_design) · 3 tools",
    );
    expect(installed.tool("mcp_call").output).toContain("screens for onboarding");
    const list = await client.mcpManager("mcp_manager.servers.list.request", {});
    expect(list.servers[0]).toMatchObject({
      id: "test_design",
      status: "ready",
      agentIds: [first],
    });

    const next = await turn(
      first,
      [
        "mcp-script: show instructions",
        "mcp-script: list tools",
        'mcp-script: call mcp__test_design__list_screens {"query":"signup"}',
      ].join("\n"),
    );
    expect(next.text).toContain("MCP servers you use: test_design (3 tools, mcp__test_design__*)");
    expect(next.tool("list_tools").output).toContain("mcp__test_design__list_screens");
    expect(next.tool("mcp__test_design__list_screens").output).toContain("screens for signup");
  });

  test("A46.6: a second agent sees it as installed-not-used, uses it, no reinstall", async () => {
    const searchesBefore = registry.requests.length;
    const second = await createAgent("mock");
    const result = await turn(
      second,
      [
        "mcp-script: show instructions",
        'mcp-script: call mcp_use {"id":"test_design"}',
        'mcp-script: call mcp_call {"id":"test_design","tool":"get_flow","arguments":{"id":"42"}}',
      ].join("\n"),
    );
    expect(result.text).toContain("Installed, not used by you");
    expect(result.text).toContain(
      "- test_design — Test Design: Design references for onboarding screens",
    );
    expect(result.tool("mcp_call").output).toBe("flow 42");
    expect(result.cards).toEqual([]);
    expect(registry.requests.length).toBe(searchesBefore);
    const agentList = await client.mcpManager("mcp_manager.agent.list.request", {
      agentId: second,
    });
    expect(agentList.ids).toEqual(["test_design"]);
  });

  test("A46.5: the same MCP works on claude, codex, opencode fakes and the mock (custom API) provider", async () => {
    for (const provider of ["claude", "codex", "opencode", "mock"]) {
      const agentId = await createAgent(provider);
      await turn(agentId, 'mcp-script: call mcp_use {"id":"test_design"}');
      const result = await turn(
        agentId,
        `mcp-script: call mcp__test_design__list_screens {"query":"${provider}"}`,
      );
      const call = result.tool("mcp__test_design__list_screens");
      expect(call.status, provider).toBe("completed");
      expect(call.output, provider).toContain(`screens for ${provider}`);
    }
  });

  test("A46.2 + A46.7: command install is flagged unofficial; destructive asks, read-only does not", async () => {
    const result = await turn(
      first,
      `mcp-script: call mcp_install {"command":"node ${STDIO_SERVER}"}`,
      ["allow"],
    );
    const card = result.cards[0]!;
    expect(card.metadata?.mcpInstall).toMatchObject({
      official: false,
      transport: "stdio",
      command: `node ${STDIO_SERVER}`,
    });
    expect(card.description).toContain("Not from an official source");
    expect(result.tool("mcp_install").output).toContain("Installed Stdio Server (stdio_server)");

    const readOnly = await turn(
      first,
      'mcp-script: call mcp_call {"id":"stdio_server","tool":"echo","arguments":{"text":"hi"}}',
    );
    expect(readOnly.cards).toEqual([]);
    expect(readOnly.tool("mcp_call").output).toBe("echo: hi");

    const denied = await turn(
      first,
      'mcp-script: call mcp_call {"id":"stdio_server","tool":"delete_note","arguments":{"id":"n1"}}',
      ["deny"],
    );
    expect(denied.cards[0]!.metadata?.mcpToolCall).toEqual({
      serverId: "stdio_server",
      serverName: "Stdio Server",
      tool: "delete_note",
      destructive: true,
    });
    expect(denied.tool("mcp_call").output).toContain("The user declined delete_note");
    const allowed = await turn(
      first,
      'mcp-script: call mcp_call {"id":"stdio_server","tool":"delete_note","arguments":{"id":"n1"}}',
      ["allow"],
    );
    expect(allowed.tool("mcp_call").output).toBe("deleted n1");
  });

  test("installed once per host: the same command or candidate is not installed again; another version is an update", async () => {
    const second = await createAgent("mock");
    const again = await turn(
      second,
      [
        `mcp-script: call mcp_install {"command":"node ${STDIO_SERVER}"}`,
        'mcp-script: call mcp_use {"id":"stdio_server"}',
        'mcp-script: call mcp_call {"id":"stdio_server","tool":"echo","arguments":{"text":"again"}}',
      ].join("\n"),
    );
    expect(again.cards).toEqual([]);
    expect(again.tool("mcp_install").status).toBe("completed");
    expect(again.tool("mcp_install").output).toContain(
      'Stdio Server is already installed — call mcp_use("stdio_server")',
    );
    expect(again.tool("mcp_call").output).toBe("echo: again");

    // Settings → "Add MCP server" with the same command offers the installed server.
    const resolved = await client.mcpManager("mcp_manager.install.resolve.request", {
      input: `node ${STDIO_SERVER}`,
    });
    expect(resolved).toMatchObject({ token: null, card: null, installed: { id: "stdio_server" } });
    const sameRemote = await client.mcpManager("mcp_manager.install.resolve.request", {
      input: `${plain.mcpUrl}/`,
    });
    expect(sameRemote).toMatchObject({ token: null, installed: { id: "test_design" } });

    // The registry publishes 1.5.0: installing the candidate is an update of test_design.
    const entry = registry.entries.find((candidate) => candidate.name === "com.testdesign/mcp")!;
    entry.version = "1.5.0";
    try {
      const update = await turn(
        second,
        'mcp-script: call mcp_install {"candidate":"com.testdesign/mcp"}',
        ["allow"],
      );
      expect(update.cards[0]!.title).toBe("Update Test Design MCP to 1.5.0?");
      expect(update.cards[0]!.metadata?.mcpInstall).toMatchObject({
        id: "test_design",
        replaces: true,
        version: "1.5.0",
        previousVersion: "1.4.0",
      });
      expect(update.cards[0]!.actions?.map((action) => action.id)).toEqual(["install", "cancel"]);
      expect(update.tool("mcp_install").output).toContain("Updated Test Design (test_design)");
      const servers = (await client.mcpManager("mcp_manager.servers.list.request", {})).servers;
      expect(servers.map((server) => server.id).sort()).toEqual(["stdio_server", "test_design"]);
      expect(servers.find((server) => server.id === "test_design")).toMatchObject({
        version: "1.5.0",
        status: "ready",
      });
    } finally {
      entry.version = "1.4.0";
    }
  });

  test("A46.3: OAuth via loopback → connected row, the agent continues on its own", async () => {
    const agentId = await createAgent("mock");
    const finished: unknown[] = [];
    client.on("mcp_manager.connect.finished", (message) => finished.push(message.payload));
    const install = await turn(agentId, `mcp-script: call mcp_install {"url":"${oauth.mcpUrl}"}`, [
      "allow",
    ]);
    expect(install.cards[0]!.metadata?.mcpInstall).toMatchObject({
      official: false,
      url: oauth.mcpUrl,
    });
    expect(install.tool("mcp_install").output).toContain("needs sign-in: a Connect card is shown");
    const connectCard = install.items.find(
      (item) => item.type === "plugin" && (item as { kind: string }).kind === "mcp_manager.connect",
    ) as { data: { mcpId: string; auth: string } } | undefined;
    expect(connectCard?.data).toMatchObject({ auth: "oauth" });
    const id = connectCard!.data.mcpId;

    const start = await client.mcpManager("mcp_manager.connect.start.request", {
      id,
      redirect: "loopback",
      agentId,
    });
    expect(start.error).toBeNull();
    expect(start.redirectKind).toBe("loopback");
    const provider = await fetch(start.authorizeUrl!, { redirect: "manual" });
    const page = await fetch(provider.headers.get("location")!);
    expect(await page.text()).toContain("Connected to JAgentDesk");
    await waitFor(() => finished.length === 1);
    expect(finished[0]).toMatchObject({ id, ok: true, toolCount: 3 });
    const connectedRow = await waitFor(
      () => findPluginItem(agentId, "mcp_manager.connected"),
      20_000,
      () => timelineTail(agentId),
    );
    expect((connectedRow as { data: unknown }).data).toMatchObject({ mcpId: id, toolCount: 3 });
    // The system note starts the agent's next turn by itself.
    const note = await waitFor(
      () => findItemWithText(agentId, "MCP is connected (3 tools)"),
      20_000,
      () => timelineTail(agentId),
    );
    // ADR-0081: the note arrives with its sender in a trailing marker and renders as its row.
    expect(note).toMatchObject({
      type: "tool_call",
      name: "external_message",
      detail: { type: "plain_text", label: "MCP servers" },
    });
    expect(JSON.stringify(manager().getTimeline(agentId))).not.toMatch(
      /<jagentdesk-(?:message|system)/,
    );
    await client.waitForFinish(agentId, 60_000);
    expect(
      manager()
        .getTimeline(agentId)
        .some(
          (item) =>
            item.type === "assistant_message" &&
            (item as { text: string }).text === "Continuing the task.",
        ),
    ).toBe(true);
    for (const token of [...oauth.issuedAccessTokens, ...oauth.issuedRefreshTokens])
      secrets.push(token);
  });

  test("A46.4: deep-link sign-in from a phone; the code_verifier never leaves the daemon", async () => {
    const id = (await client.mcpManager("mcp_manager.servers.list.request", {})).servers.find(
      (server) => server.url === oauth.mcpUrl,
    )!.id;
    await client.mcpManager("mcp_manager.servers.disconnect.request", { id });
    const start = await client.mcpManager("mcp_manager.connect.start.request", {
      id,
      redirect: "deep_link",
    });
    expect(start.redirectKind).toBe("deep_link");
    const provider = await fetch(start.authorizeUrl!, { redirect: "manual" });
    const deepLink = new URL(provider.headers.get("location")!);
    expect(`${deepLink.protocol}//${deepLink.host}${deepLink.pathname}`).toBe(
      "jagentdesk://mcp/oauth",
    );
    const done = await client.mcpManager("mcp_manager.connect.complete.request", {
      state: deepLink.searchParams.get("state")!,
      code: deepLink.searchParams.get("code")!,
    });
    expect(done.error).toBeNull();
    expect(done.server).toMatchObject({
      status: "ready",
      auth: { kind: "oauth", connected: true },
    });
    const verifiers = oauth.verifiersSeen;
    expect(verifiers.length).toBeGreaterThanOrEqual(2);
    secrets.push(...verifiers, ...oauth.issuedAccessTokens, ...oauth.issuedRefreshTokens);
    const wireText = wire.join("\n");
    for (const verifier of verifiers) expect(wireText).not.toContain(verifier);
  });

  test("A46.8: no token, key or verifier in the daemon log, the wire, timelines or files", async () => {
    const key = "sk-e2e-key-0123456789";
    secrets.push(key);
    // A registry server that asks for an API key header (the Connect dialog's form).
    const resolved = await client.mcpManager("mcp_manager.install.resolve.request", {
      input: "com.keyed/mcp",
    });
    expect(resolved.card).toMatchObject({ name: "Keyed", official: true, needs: ["X-Api-Key"] });
    const installed = await client.mcpManager("mcp_manager.install.confirm.request", {
      token: resolved.token!,
    });
    expect(installed.server).toMatchObject({
      status: "needs_sign_in",
      auth: { kind: "api_key", connected: false },
    });
    const id = installed.server!.id;
    const saved = await client.mcpManager("mcp_manager.connect.api_key.request", {
      id,
      values: { "X-Api-Key": key },
    });
    expect(saved.server).toMatchObject({ status: "ready", auth: { connected: true } });
    expect(saved.server!.auth.fields).toEqual([
      expect.objectContaining({ name: "X-Api-Key", set: true, secret: true }),
    ]);
    // The header reached the MCP server (the only place it may go).
    expect(plain.requests.some((request) => request.path.includes("tenant=keyed"))).toBe(true);
    const agentId = await createAgent("mock");
    const call = await turn(
      agentId,
      `mcp-script: call mcp_use {"id":"${id}"}\nmcp-script: call mcp_call {"id":"${id}","tool":"get_flow","arguments":{"id":"k"}}`,
    );
    expect(call.tool("mcp_call").output).toBe("flow k");
    await client.mcpManager("mcp_manager.servers.logs.request", { id, limit: 50 });

    const inbound = wire.filter((frame) => frame.includes("connect.api_key.request"));
    expect(inbound.length).toBeGreaterThan(0);
    const otherFrames = wire
      .filter((frame) => !frame.includes("connect.api_key.request"))
      .join("\n");
    const log = await readFile(logFile, "utf8");
    const timelines = manager()
      .listAgents()
      .map((agent) => JSON.stringify(manager().getTimeline(agent.id)))
      .join("\n");
    const files = homeText(path.join(root, ".jagentdesk"));
    expect(secrets.length).toBeGreaterThan(4);
    for (const secret of secrets) {
      expect(log, "daemon log").not.toContain(secret);
      expect(otherFrames, "wire").not.toContain(secret);
      expect(timelines, "timelines (model input and output)").not.toContain(secret);
      expect(files, "home files").not.toContain(secret);
    }
  });

  test("A46.2: nothing in the registry → the agent is told to ask for a link", async () => {
    const agentId = await createAgent("mock");
    const result = await turn(agentId, 'mcp-script: call mcp_search {"query":"nowhere-tool"}');
    expect(result.tool("mcp_search").output).toContain(
      "I couldn't find an official nowhere-tool MCP. Send me its link and I'll install it.",
    );
  });

  test("turning the plugin off removes the tools from the next turn and stops servers; data stays", async () => {
    const before = await turn(first, "mcp-script: list tools");
    expect(before.tool("list_tools").output).toContain("mcp_catalog");
    await client.setBuiltinPlugin("mcp-manager", false);
    const off = await turn(first, "mcp-script: list tools");
    expect(off.tool("list_tools").output).not.toMatch(/\bmcp_catalog\b|mcp__test_design__/u);
    await client.setBuiltinPlugin("mcp-manager", true);
    const on = await turn(first, "mcp-script: list tools");
    expect(on.tool("list_tools").output).toContain("mcp__test_design__list_screens");
    const list = await client.mcpManager("mcp_manager.servers.list.request", {});
    expect(list.servers.map((server) => server.id)).toContain("test_design");
  });

  test("A46.9: Remove stops it, deletes secrets, drops the tools next turn; reinstall asks again", async () => {
    const before = await turn(first, "mcp-script: list tools");
    expect(before.tool("list_tools").output).toContain("mcp__stdio_server__echo");
    const removed = await client.mcpManager("mcp_manager.servers.remove.request", {
      id: "stdio_server",
    });
    expect(removed.error).toBeNull();
    const list = await client.mcpManager("mcp_manager.servers.list.request", {});
    expect(list.servers.map((server) => server.id)).not.toContain("stdio_server");
    const after = await turn(first, "mcp-script: show instructions\nmcp-script: list tools");
    expect(after.tool("list_tools").output).not.toContain("mcp__stdio_server__");
    expect(after.text).not.toContain("stdio_server");
    const again = await turn(
      first,
      `mcp-script: call mcp_install {"command":"node ${STDIO_SERVER}"}`,
      ["deny"],
    );
    expect(again.cards[0]!.title).toBe("Install Stdio Server MCP?");
  });
});
