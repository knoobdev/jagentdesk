import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MemorySecretStore } from "../../../packages/server/src/server/database/secret-store.js";
import { PluginMcpServers } from "../../../packages/server/src/server/plugins/builtin/plugin-mcp-servers.js";
import { FigcraftService } from "./service.js";
import { requireEngine, silentLogger } from "./test-support/release.js";

// Spec 48.4 / A48.4 / A48.5 with FigCraft's real MCP server running in-process through
// `@jagentdesk/figcraft-native`: the tools an agent gets, one session per agent confined to its
// workspace, a design the agent saves reaching the editor as "This file changed on disk.", the
// five-minute idle close (shortened here), and no session or child process left once the plugin
// is off.

let root: string;
let workspace: string;
let service: FigcraftService;

/** Child processes of this test process named figcraft-cli (there must be none). */
function figcraftChildren(): string[] {
  const out = execFileSync("ps", ["-A", "-o", "ppid=,comm="]).toString();
  return out
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith(`${process.pid} `) && line.includes("figcraft"));
}

function textOf(result: { content: unknown[] }): string {
  return result.content.map((block) => (block as { text?: string }).text ?? "").join("\n");
}

beforeAll(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "figcraft-mcp-"));
  workspace = path.join(root, "workspace");
  await mkdir(workspace, { recursive: true });
  requireEngine();
  service = new FigcraftService({
    rootDir: path.join(root, "data"),
    secrets: new MemorySecretStore(),
    logger: silentLogger,
    projects: () => ({
      list: async () => [{ projectId: "p1", name: "Sample project", rootPath: workspace }],
      forAgent: async () => null,
    }),
    hostName: () => "test-host",
    mcpIdleMs: 1500,
  });
  await service.start();
}, 600_000);

afterAll(async () => {
  await service.stop();
  await rm(root, { recursive: true, force: true });
});

describe("FigCraft MCP server for agents", () => {
  it("lists FigCraft's tools", () => {
    const names = service.mcp.tools().map((tool) => tool.name);
    expect(names).toEqual(
      expect.arrayContaining(["create_node", "save_file", "screenshot", "open_file"]),
    );
  });

  it("an agent's tools create a frame in its workspace and the open editor hears the change", async () => {
    const design = path.join(workspace, "Agent design.figcraft");
    const created = await service.createFile({ name: "Agent design", workspaceId: "p1" });
    expect(created.path).toBe(design);
    const changes: (number | null)[] = [];
    const unwatch = service.watch(design, (mtime) => changes.push(mtime));
    const call = (tool: string, args: Record<string, unknown>) =>
      service.mcp.callTool({ agentId: "agent-1", cwd: workspace, tool, args });
    const opened = await call("open_file", { path: design });
    expect(opened.isError ?? false).toBe(false);
    const frame = await call("create_node", {
      type: "frame",
      name: "Agent frame",
      width: 200,
      height: 120,
    });
    expect(frame.isError ?? false, textOf(frame)).toBe(false);
    const saved = await call("save_file", { path: design });
    expect(saved.isError ?? false, textOf(saved)).toBe(false);
    await expect.poll(() => changes.length, { timeout: 10_000 }).toBeGreaterThan(0);
    unwatch();
    // Read back from disk by a fresh engine document, not the agent's session.
    service.engine.release(design);
    const tree = await service.engine.toJson(design);
    expect(Object.values(tree.nodes).map((node) => node.name)).toContain("Agent frame");
    expect(service.mcp.runningAgents()).toEqual(["agent-1"]);
  }, 120_000);

  it("refuses a path outside the agent's workspace", async () => {
    const outside = path.join(root, "outside.figcraft");
    const result = await service.mcp.callTool({
      agentId: "agent-1",
      cwd: workspace,
      tool: "save_file",
      args: { path: outside },
    });
    expect(result.isError).toBe(true);
    expect(existsSync(outside)).toBe(false);
  }, 60_000);

  it("closes an agent's session after it is idle", async () => {
    await service.mcp.callTool({
      agentId: "agent-2",
      cwd: workspace,
      tool: "inspect_document",
      args: {},
    });
    expect(service.mcp.runningAgents()).toContain("agent-2");
    await expect
      .poll(() => service.mcp.runningAgents().includes("agent-2"), { timeout: 10_000 })
      .toBe(false);
  }, 60_000);

  it("registers in MCP Manager's list while on and leaves nothing running once off (A48.5)", async () => {
    const registry = new PluginMcpServers();
    const unregister = registry.register(service.mcp);
    expect(registry.get("figcraft")?.tools().length).toBeGreaterThan(0);
    await service.mcp.callTool({
      agentId: "agent-3",
      cwd: workspace,
      tool: "inspect_document",
      args: {},
    });
    expect(service.mcp.runningAgents()).toContain("agent-3");
    expect(figcraftChildren()).toEqual([]);
    unregister();
    await service.stop();
    expect(registry.list()).toEqual([]);
    expect(service.mcp.runningAgents()).toEqual([]);
    expect(service.engine.openPaths()).toEqual([]);
    await expect(
      service.mcp.callTool({
        agentId: "agent-3",
        cwd: workspace,
        tool: "inspect_document",
        args: {},
      }),
    ).rejects.toThrow(/turned off/);
  }, 60_000);
});
