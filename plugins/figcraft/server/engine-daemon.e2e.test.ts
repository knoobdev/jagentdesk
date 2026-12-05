import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { existsSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { MockLoadTestAgentClient } from "../../../packages/server/src/server/agent/providers/mock-load-test-agent.js";
import { DaemonClient } from "../../../packages/server/src/server/test-utils/daemon-client.js";
import { createTestAgentClients } from "../../../packages/server/src/server/test-utils/fake-agent-client.js";
import {
  createTestJAgentDeskDaemon,
  type TestJAgentDeskDaemon,
} from "../../../packages/server/src/server/test-utils/jagentdesk-daemon.js";
import { requireEngine } from "./test-support/release.js";

// ADR-0088 end to end on an isolated in-process daemon: FigCraft turned on, a design created over
// the app's RPC, an agent (the repo's `mock` provider, its `mcp-script:` lines calling tools
// through the MCP server the daemon injects, no model) drawing in it with FigCraft's own MCP
// tools, then previews, the saved .figcraft and a .fig export over `figcraft.*`. Everything runs
// through @jagentdesk/figcraft-native in the daemon process: no figcraft-cli, no download.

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
const REAL_PROVIDERS = ["claude", "codex", "copilot", "opencode", "pi", "omp"];

let root: string;
let daemon: TestJAgentDeskDaemon;
let client: DaemonClient;

/** Every process under this one whose command names FigCraft (there must be none). */
function figcraftProcesses(): string[] {
  const rows = execFileSync("ps", ["-A", "-o", "pid=,ppid=,comm="])
    .toString()
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .filter((cols) => cols.length >= 3)
    .map(([pid, ppid, ...comm]) => ({
      pid: Number(pid),
      ppid: Number(ppid),
      comm: comm.join(" "),
    }));
  const mine = new Set([process.pid]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const row of rows)
      if (mine.has(row.ppid) && !mine.has(row.pid)) {
        mine.add(row.pid);
        grew = true;
      }
  }
  return rows
    .filter((row) => mine.has(row.pid) && /figcraft/i.test(row.comm))
    .map((row) => row.comm);
}

async function turn(agentId: string, text: string) {
  const manager = daemon.daemon.agentManager;
  const before = manager.getTimeline(agentId).length;
  await client.sendMessage(agentId, text);
  for (;;) {
    const result = await client.waitForFinish(agentId, 120_000);
    if (result.status === "permission") {
      const card = [...manager.getAgent(agentId)!.pendingPermissions.values()][0] as {
        id: string;
        actions?: { id: string }[];
      };
      await client.respondToPermission(agentId, card.id, {
        behavior: "allow",
        ...(card.actions?.[0] ? { selectedActionId: card.actions[0].id } : {}),
      });
      continue;
    }
    if (result.status !== "idle") throw new Error(`Turn ended ${result.status}: ${result.error}`);
    break;
  }
  return manager
    .getTimeline(agentId)
    .slice(before)
    .filter((item) => item.type === "tool_call") as {
    name: string;
    status: string;
    detail: { output?: unknown };
  }[];
}

beforeAll(async () => {
  requireEngine();
  root = realpathSync(await mkdtemp(path.join(os.tmpdir(), "figcraft-daemon-e2e-")));
  const home = path.join(root, ".jagentdesk");
  await mkdir(home);
  process.env.XDG_STATE_HOME = path.join(root, "xdg-state");
  process.env.OPENCODE_CONFIG_DIR = path.join(root, "opencode");
  // Isolation (common brief) before the first start: usage sources and real providers off.
  await writeFile(
    path.join(home, "config.json"),
    JSON.stringify({
      builtinPlugins: {
        ...Object.fromEntries(USAGE_SOURCES.map((id) => [id, { enabled: false }])),
        figcraft: { enabled: true },
      },
      agents: {
        providers: Object.fromEntries(REAL_PROVIDERS.map((id) => [id, { enabled: false }])),
      },
    }),
  );
  const logger = pino({ level: "silent" });
  daemon = await createTestJAgentDeskDaemon({
    jagentdeskHomeRoot: root,
    cleanup: false,
    logger,
    agentClients: { ...createTestAgentClients(), mock: new MockLoadTestAgentClient(logger) },
  });
  client = new DaemonClient({ url: `ws://127.0.0.1:${daemon.port}/ws`, appVersion: "0.12.12" });
  await client.connect();
}, 120_000);

afterAll(async () => {
  await client?.close();
  await daemon?.close();
  delete process.env.XDG_STATE_HOME;
  delete process.env.OPENCODE_CONFIG_DIR;
  if (!root) return;
  // The host-capabilities Maestro probe can outlive the daemon and write its analytics into
  // XDG_STATE_HOME after close: remove the root until it stays gone.
  for (let pass = 0; pass < 10; pass++) {
    await rm(root, { recursive: true, force: true });
    await new Promise((resolve) => setTimeout(resolve, 1000));
    if (!existsSync(root)) break;
  }
});

describe("FigCraft through the in-process engine (ADR-0088)", () => {
  test("create → agent edit → previews → save → export .fig, with no figcraft-cli", async () => {
    const status = await client.figcraft("figcraft.get_status.request", {});
    expect(status.error).toBeNull();
    expect(status.status?.state).toBe("ready");
    expect(status.status?.receivedBytes).toBeNull();

    const created = await client.figcraft("figcraft.files.create.request", { name: "E2E" });
    expect(created.error).toBeNull();
    const file = created.file!.path;
    const designs = path.dirname(file);

    const agent = await daemon.daemon.agentManager.createAgent(
      {
        provider: "mock",
        cwd: designs,
        title: "FigCraft agent",
        providerOptions: { mockAssistantResponse: "Done." },
      },
      undefined,
      {},
    );
    // Built-in servers reach agents as their own tools, mcp__figcraft__<tool> (MCP Manager, spec 48.4).
    const call = (tool: string, args: Record<string, unknown>) =>
      `mcp-script: call mcp__figcraft__${tool} ${JSON.stringify(args)}`;
    const tools = await turn(
      agent.id,
      [
        call("open_file", { path: file }),
        call("create_node", { type: "frame", name: "Agent frame", width: 320, height: 200 }),
        call("save_file", { path: file }),
      ].join("\n"),
    );
    const outputs = tools.filter((item) => item.name.startsWith("mcp__figcraft__"));
    expect(outputs).toHaveLength(3);
    for (const item of outputs) expect(item.status, JSON.stringify(item.detail)).toBe("completed");

    const inspected = await client.figcraft("figcraft.files.inspect.request", { path: file });
    expect(inspected.error).toBeNull();
    expect(inspected.pages.length).toBeGreaterThan(0);
    for (const page of inspected.pages) {
      const preview = await client.figcraft("figcraft.render.request", {
        path: file,
        page: page.name,
        scale: 0.5,
      });
      expect(preview.error).toBeNull();
      expect(preview.empty).toBe(false);
      expect(Buffer.from(preview.pngBase64!, "base64").subarray(1, 4).toString()).toBe("PNG");
    }

    const read = await client.figcraft("figcraft.files.read.request", { path: file });
    expect(read.error).toBeNull();
    const saved = Buffer.from(read.bytesBase64!, "base64");
    // A .figcraft is a zip.
    expect(saved.subarray(0, 2).toString()).toBe("PK");

    const exported = await client.figcraft("figcraft.export.request", {
      path: file,
      format: "fig",
    });
    expect(exported.error).toBeNull();
    expect(exported.name).toBe("E2E.fig");
    const fig = Buffer.from(exported.bytesBase64!, "base64");
    expect(fig.length).toBeGreaterThan(100);
    // The export opens again as a design with the agent's frame.
    const imported = await client.figcraft("figcraft.files.import.request", {
      name: "Round trip.fig",
      bytesBase64: fig.toString("base64"),
    });
    expect(imported.error).toBeNull();
    const roundTrip = await client.figcraft("figcraft.render.request", {
      path: imported.file!.path,
      scale: 0.5,
    });
    expect(roundTrip.empty).toBe(false);

    expect(figcraftProcesses()).toEqual([]);
  }, 240_000);
});
