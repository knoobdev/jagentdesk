import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { readdirSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { DaemonClient } from "../../../packages/server/src/server/test-utils/daemon-client.js";
import {
  createTestAgentClient,
  createTestAgentClients,
} from "../../../packages/server/src/server/test-utils/fake-agent-client.js";
import {
  createTestJAgentDeskDaemon,
  type TestJAgentDeskDaemon,
} from "../../../packages/server/src/server/test-utils/jagentdesk-daemon.js";
import { CODEX_RELEASE_URL_ENV } from "./codex/installer.js";
import { FIGMA_REMOTE_ENDPOINT_ENV } from "./figma/remote.js";
import { serveRealCodexRelease } from "./test-support/fake-codex-release.js";
import { FAKE_TOKEN, startFakeFigma, type FakeFigma } from "./test-support/fake-figma.js";
import { startFakeFigmaMcp, type FakeFigmaMcp } from "./test-support/fake-figma-mcp.js";
import { linkInstalledRelease } from "./test-support/release.js";

// A48.3e on an isolated in-process daemon: with a Figma account connected and "Allow saving to
// Figma" done, MCP Manager lists the built-in server `figma`, and agents of every provider kind —
// the repo's fake `claude`, `codex` and `opencode` clients and one registered under an ACP
// provider id — call Figma's tools as `mcp__figma__*` through the MCP server the daemon injects
// into each launch (the same `/mcp/agents` path real providers use). The daemon forwards each
// call through the plugin's pinned Codex 0.173.0 (archive served locally after one public
// download; private CODEX_HOME and HOME, no OpenAI key) to a LOCAL fake Figma MCP. No figma.com,
// no account, no model turn anywhere.

const USAGE_SOURCES = [
  "claude-usage-source",
  "codex-usage-source",
  "copilot-usage-source",
  "cursor-usage-source",
  "grok-usage-source",
  "kimi-usage-source",
  "minimax-usage-source",
  "opencode-go-usage-source",
  "openrouter-host-usage-source",
  "zai-usage-source",
];
/** Stands in for an ACP-backed provider (the fake client behind an ACP provider id). */
const ACP_KIND = "acp-agent";

let root: string;
let daemon: TestJAgentDeskDaemon;
let client: DaemonClient;
let figma: FakeFigma;
let figmaMcp: FakeFigmaMcp;
let codexRelease: Awaited<ReturnType<typeof serveRealCodexRelease>>;
let accountId = "";
const env = { ...process.env };

async function waitFor<T>(
  read: () => Promise<T | null | undefined | false> | T | null | undefined | false,
  timeoutMs = 60_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error("Timed out");
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

/** MCP Manager's entry for `figma`, or null. */
async function figmaEntry(): Promise<Record<string, unknown> | null> {
  const list = await client.mcpManager("mcp_manager.servers.list.request", {});
  return (list.servers as { id: string }[]).find((server) => server.id === "figma") ?? null;
}

function manager() {
  return daemon.daemon.agentManager;
}

async function runTurn(agentId: string, text: string, allow = 0) {
  const before = manager().getTimeline(agentId).length;
  await client.sendMessage(agentId, text);
  let answered = 0;
  for (;;) {
    const result = await client.waitForFinish(agentId, 120_000);
    if (result.status === "permission") {
      const card = [...manager().getAgent(agentId)!.pendingPermissions.values()][0] as {
        id: string;
        title?: string;
        actions?: { id: string }[];
      };
      if (answered >= allow) throw new Error(`Unexpected card ${card.title}`);
      answered += 1;
      await client.respondToPermission(agentId, card.id, {
        behavior: "allow",
        ...(card.actions?.[0] ? { selectedActionId: card.actions[0].id } : {}),
      });
      continue;
    }
    if (result.status !== "idle") throw new Error(`Turn ended ${result.status}: ${result.error}`);
    break;
  }
  const tools = manager()
    .getTimeline(agentId)
    .slice(before)
    .filter((item) => item.type === "tool_call") as {
    name: string;
    status: string;
    detail: { output?: unknown };
  }[];
  return (name: string) => {
    const found = tools.findLast((item) => item.name === name);
    if (!found) throw new Error(`No ${name} in ${tools.map((item) => item.name).join(",")}`);
    return { status: found.status, output: String(found.detail.output ?? "") };
  };
}

beforeAll(async () => {
  figma = await startFakeFigma();
  figmaMcp = await startFakeFigmaMcp();
  codexRelease = await serveRealCodexRelease();
  root = realpathSync(await mkdtemp(path.join(os.tmpdir(), "figcraft-figma-mcp-")));
  const home = path.join(root, ".jagentdesk");
  await mkdir(path.join(root, "user-home", ".codex"), { recursive: true });
  process.env.JAGENTDESK_TAILSCALE_ENABLED = "0";
  process.env.JAGENTDESK_RELAY_ENABLED = "0";
  process.env.JAGENTDESK_NODE_INSPECT = "0";
  process.env.HOME = path.join(root, "user-home");
  process.env.OPENAI_API_KEY = "sk-must-not-reach-codex";
  process.env.JAGENTDESK_FIGCRAFT_FIGMA_API_URL = figma.url;
  process.env[FIGMA_REMOTE_ENDPOINT_ENV] = figmaMcp.url;
  process.env[CODEX_RELEASE_URL_ENV] = codexRelease.baseUrl;
  await mkdir(home, { recursive: true });
  await writeFile(
    path.join(home, "config.json"),
    JSON.stringify({
      builtinPlugins: {
        ...Object.fromEntries(USAGE_SOURCES.map((id) => [id, { enabled: false }])),
        figcraft: { enabled: true },
      },
      features: { dictation: { enabled: false }, voiceMode: { enabled: false } },
    }),
  );
  // FigCraft itself is installed already (its own install is A48.1).
  await linkInstalledRelease(path.join(home, "builtin-plugins", "figcraft"));
  const logger = pino({ level: "silent" });
  daemon = await createTestJAgentDeskDaemon({
    jagentdeskHomeRoot: root,
    cleanup: false,
    logger,
    agentClients: { ...createTestAgentClients(), [ACP_KIND]: createTestAgentClient(ACP_KIND) },
  });
  client = new DaemonClient({ url: `ws://127.0.0.1:${daemon.port}/ws`, appVersion: "0.12.11" });
  await client.connect();
}, 600_000);

afterAll(async () => {
  await client?.close();
  await daemon?.close();
  await figma?.close();
  await figmaMcp?.close();
  await codexRelease?.close();
  process.env = env;
  if (root) await rm(root, { recursive: true, force: true });
});

describe("Figma MCP for every provider (A48.3e)", () => {
  test("a Ready Figma connection puts the built-in server `figma` in MCP Manager", async () => {
    await waitFor(
      async () =>
        (await client.figcraft("figcraft.get_status.request", {})).status?.state === "ready",
    );
    const before = await client.mcpManager("mcp_manager.servers.list.request", {});
    expect(before.servers.map((server: { id: string }) => server.id)).not.toContain("figma");
    const connected = await client.figcraft("figcraft.figma.accounts.connect.request", {
      method: "token",
      token: FAKE_TOKEN,
    });
    accountId = connected.account?.id ?? "";
    expect(accountId).not.toBe("");
    // "Allow saving to Figma": the daemon downloads its pinned Codex (local server), runs it.
    const begun = await client.figcraft(
      "figcraft.figma.write_access.begin.request",
      {},
      { timeout: 300_000 },
    );
    expect(begun.access).toMatchObject({ state: "ready", client: "codex" });
    expect(codexRelease.requests.length).toBe(1);
    const listed = await waitFor(figmaEntry);
    expect(listed).toMatchObject({ name: "Figma", builtinPluginId: "figcraft", toolCount: 3 });
    // The user's HOME/.codex is untouched; the transport used the plugin's CODEX_HOME.
    expect(readdirSync(path.join(root, "user-home", ".codex"))).toEqual([]);
  }, 600_000);

  for (const provider of ["claude", "codex", "opencode", ACP_KIND]) {
    test(`a ${provider} agent sees and calls Figma's tools`, async () => {
      const agent = await manager().createAgent(
        { provider, cwd: daemon.jagentdeskHome, title: `${provider} agent` },
        undefined,
        {},
      );
      const before = figmaMcp.calls.length;
      const tool = await runTurn(
        agent.id,
        [
          "mcp-script: list tools",
          'mcp-script: call mcp__figma__get_design_context {"fileKey":"FileKeySample01","nodeId":"1:2"}',
        ].join("\n"),
      );
      expect(tool("list_tools").output).toContain("mcp__figma__use_figma");
      expect(tool("list_tools").output).toContain("mcp__figma__get_design_context");
      const read = tool("mcp__figma__get_design_context");
      expect(read.status).toBe("completed");
      expect(read.output).toContain('Frame "Card" (1:2) in FileKeySample01');
      expect(figmaMcp.calls.slice(before)).toEqual([
        { tool: "get_design_context", args: { fileKey: "FileKeySample01", nodeId: "1:2" } },
      ]);
    }, 300_000);
  }

  test("use_figma changes a real file, so it asks first (spec 46.5) and then goes through", async () => {
    const agent = await manager().createAgent(
      { provider: "claude", cwd: daemon.jagentdeskHome, title: "writer" },
      undefined,
      {},
    );
    const tool = await runTurn(
      agent.id,
      'mcp-script: call mcp__figma__use_figma {"fileKey":"FileKeySample01","code":"figma.currentPage.name"}',
      1,
    );
    expect(tool("mcp__figma__use_figma").status).toBe("completed");
    expect(figmaMcp.calls.at(-1)).toMatchObject({
      tool: "use_figma",
      args: { fileKey: "FileKeySample01" },
    });
  }, 300_000);

  test("turning FigCraft off takes `figma` away; turning it on brings it back without a new sign-in", async () => {
    const hasFigma = async () => (await figmaEntry()) !== null;
    await client.setBuiltinPlugin("figcraft", false);
    await waitFor(async () => !(await hasFigma()));
    await client.setBuiltinPlugin("figcraft", true);
    // The plugin resumes its pinned Codex (no download: still one request) and re-registers.
    await waitFor(hasFigma, 120_000);
    expect(codexRelease.requests.length).toBe(1);
  }, 300_000);

  test("removing the last Figma account takes `figma` away", async () => {
    await client.figcraft("figcraft.figma.accounts.remove.request", { accountId });
    await waitFor(async () => (await figmaEntry()) === null);
  }, 120_000);
});
