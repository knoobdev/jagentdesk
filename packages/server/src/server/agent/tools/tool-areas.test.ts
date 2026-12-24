import { describe, expect, it } from "vitest";
import { z } from "zod";

import { groupedCatalog, groupTools, presentedCatalog, renderSignature } from "./tool-areas.js";
import type { JAgentDeskToolCatalog, JAgentDeskToolDefinition } from "./types.js";

function tool(
  name: string,
  shape: z.ZodRawShape = {},
  description = `${name} does a thing. More.`,
) {
  const calls: unknown[] = [];
  const definition: JAgentDeskToolDefinition = {
    name,
    description,
    inputSchema: z.object(shape),
    handler: async (input) => {
      calls.push(input);
      return { content: [{ type: "text", text: `${name} ran` }] };
    },
  };
  return { definition, calls };
}

function catalogOf(definitions: JAgentDeskToolDefinition[]): JAgentDeskToolCatalog {
  const tools = new Map(definitions.map((definition) => [definition.name, definition]));
  return {
    tools,
    getTool: (name) => tools.get(name),
    executeTool: async (name, input, context = {}) => {
      const found = tools.get(name);
      if (!found) throw new Error(`Unknown tool: ${name}`);
      const parsed = (found.inputSchema as z.ZodType).safeParse(input);
      if (!parsed.success)
        throw new Error(`Invalid input: ${parsed.error.issues[0]?.path.join(".")}`);
      return found.handler(parsed.data, context);
    },
  };
}

const navigate = tool("browser_navigate", { url: z.string(), tabId: z.string().optional() });
const listTerminals = tool("list_terminals");
const sshTerminal = tool("ssh_open_terminal", { serverId: z.string() });
const forge = tool("forge_merge_change_request", { number: z.number() });
const subscribe = tool("subscribe_change_request", { number: z.number() });
const acme = tool("acme_deploy", { env: z.string() }, "Deploy the Acme service. Second sentence.");
const inner = catalogOf(
  [navigate, listTerminals, sshTerminal, forge, subscribe, acme].map((entry) => entry.definition),
);

describe("tool areas", () => {
  // Spec 39.4, A39.15: agents learn about other hosts where they find the agent tools.
  it("puts list_hosts beside send_agent_prompt in the agents area, which names other hosts", () => {
    const names = ["list_hosts", "send_agent_prompt", "create_agent", "list_workspaces"];
    const groups = groupTools(names.map((name) => tool(name).definition));
    const byId = new Map(groups.map((group) => [group.id, group]));
    const toolNames = (id: string) => byId.get(id)?.tools.map((t) => t.name);
    expect(toolNames("agents")).toEqual(
      expect.arrayContaining(["list_hosts", "send_agent_prompt", "create_agent"]),
    );
    expect(byId.get("agents")?.about).toMatch(/other hosts can be called/);
    expect(toolNames("workspace")).toEqual(["list_workspaces"]);
  });

  it("puts each tool in one group, by its name", () => {
    const groups = Object.fromEntries(
      groupTools(inner.tools.values()).map((group) => [group.id, group.tools.map((t) => t.name)]),
    );
    expect(groups).toEqual({
      browser: ["browser_navigate"],
      remote: ["ssh_open_terminal"],
      forge: ["forge_merge_change_request"],
      terminal: ["list_terminals"],
      schedule: ["subscribe_change_request"],
      acme: ["acme_deploy"],
    });
  });

  it("describes a group it does not know from its tools", () => {
    const acmeGroup = groupTools(inner.tools.values()).find((group) => group.id === "acme")!;
    expect(acmeGroup.about).toBe("acme tools: Deploy the Acme service.");
  });

  it("lists one tool per group, with every action name in its schema", () => {
    const grouped = groupedCatalog(inner);
    expect([...grouped.tools.keys()]).toEqual([
      "browser_tools",
      "remote_tools",
      "forge_tools",
      "terminal_tools",
      "schedule_tools",
      "acme_tools",
    ]);
    const schema = z.toJSONSchema(grouped.getTool("browser_tools")!.inputSchema as z.ZodType) as {
      properties: { action: { enum: string[] } };
    };
    expect(schema.properties.action.enum).toEqual(["browser_navigate"]);
  });

  it("runs an action, and takes arguments written beside it", async () => {
    const grouped = groupedCatalog(inner);
    await grouped.executeTool("browser_tools", {
      action: "browser_navigate",
      arguments: { url: "http://a" },
    });
    await grouped.executeTool("browser_tools", { action: "browser_navigate", url: "http://b" });
    expect(navigate.calls).toEqual([{ url: "http://a" }, { url: "http://b" }]);
    const ran = await grouped.executeTool("terminal_tools", { action: "list_terminals" });
    expect(ran.content[0]?.text).toBe("list_terminals ran");
  });

  it("answers with the actions when none is given, and with the inputs when they are missing", async () => {
    const grouped = groupedCatalog(inner);
    const help = await grouped.executeTool("browser_tools", {});
    expect(help.content[0]?.text).toContain("- browser_navigate(url*: string, tabId: string) —");
    const needs = await grouped.executeTool("browser_tools", { action: "browser_navigate" });
    expect(needs.isError).toBeUndefined();
    expect(needs.content[0]?.text).toContain('action "browser_navigate"');
    const before = navigate.calls.length;
    const wrong = await grouped.executeTool("browser_tools", {
      action: "browser_navigate",
      arguments: { link: "http://a" },
    });
    expect(wrong.isError).toBe(true);
    expect(wrong.content[0]?.text).toContain("did not run: Invalid input: url");
    expect(navigate.calls.length).toBe(before);
  });

  it("says where an action lives when it is asked of the wrong group", async () => {
    const grouped = groupedCatalog(inner);
    const result = await grouped.executeTool("terminal_tools", { action: "browser_navigate" });
    expect(result.content[0]?.text).toBe(
      '"browser_navigate" belongs to browser_tools. Call browser_tools with action "browser_navigate".',
    );
  });

  it("is off unless asked for", () => {
    expect(presentedCatalog(inner, {})).toBe(inner);
    expect(presentedCatalog(inner, { JAGENTDESK_TOOL_AREAS: "1" }).tools.size).toBe(6);
    expect(renderSignature(acme.definition)).toBe(
      "acme_deploy(env*: string) — Deploy the Acme service",
    );
  });
});
