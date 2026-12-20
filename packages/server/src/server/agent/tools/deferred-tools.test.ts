import { describe, expect, test } from "vitest";
import { z } from "zod";
import { createAgentMcpServerForCatalog } from "../mcp-server.js";
import { CORE_TOOL_NAMES, describeDeferredGroups, findTools, renderToolCard } from "./deferred-tools.js";
import type { JAgentDeskToolCatalog, JAgentDeskToolDefinition } from "./types.js";

function tool(name: string, description: string): JAgentDeskToolDefinition {
  return {
    name,
    description,
    inputSchema: { target: z.string().optional() },
    handler: async (input) => ({ content: [{ type: "text", text: `${name}:${JSON.stringify(input)}` }] }),
  };
}

function catalogOf(tools: JAgentDeskToolDefinition[]): JAgentDeskToolCatalog {
  const map = new Map(tools.map((entry) => [entry.name, entry]));
  return {
    tools: map,
    getTool: (name) => map.get(name),
    executeTool: (name, input, context) => map.get(name)!.handler(input, context ?? {}),
  };
}

const catalog = catalogOf([
  tool("create_terminal", "Open a terminal that stays running."),
  tool("browser_new_tab", "Open a URL in a new browser tab. Returns the browserId."),
  tool("browser_click", "Click an element in a browser tab."),
  tool("device_shell", "Runs a command in the device's shell."),
  tool("jira_add_comment", "Add a comment to a Jira issue."),
]);

describe("deferred tools", () => {
  test("ranks by rare words and by where they appear", () => {
    expect(findTools(catalog, "open web page in browser", 1)[0]?.name).toBe("browser_new_tab");
    expect(findTools(catalog, "run command on device", 1)[0]?.name).toBe("device_shell");
    expect(findTools(catalog, "jira_add_comment", 1)[0]?.name).toBe("jira_add_comment");
    expect(findTools(catalog, "weather tomorrow")).toEqual([]);
  });

  test("describes what is hidden and renders a card with the input schema", () => {
    expect(describeDeferredGroups(catalog.tools.values())).toBe("browser (2), device (1), jira (1)");
    expect(renderToolCard(catalog.getTool("device_shell")!)).toContain('"target"');
  });

  test("the MCP server lists only core tools plus find_tools and call_tool when deferred", () => {
    process.env.JAGENTDESK_DEFER_TOOLS = "1";
    try {
      const server = createAgentMcpServerForCatalog(catalog);
      const names = Object.keys(Reflect.get(server, "_registeredTools") as Record<string, unknown>);
      expect(names.toSorted()).toEqual(["call_tool", "create_terminal", "find_tools"]);
      expect(CORE_TOOL_NAMES.has("create_terminal")).toBe(true);
    } finally {
      delete process.env.JAGENTDESK_DEFER_TOOLS;
    }
    const all = createAgentMcpServerForCatalog(catalog);
    expect(Object.keys(Reflect.get(all, "_registeredTools") as Record<string, unknown>)).toHaveLength(5);
  });
});
