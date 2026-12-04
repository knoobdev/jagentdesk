import { expect, test } from "vitest";
import {
  BUILTIN_PLUGIN_TOOL_GROUPS,
  PLUGIN_MCP_SERVER_TOOL_GROUPS,
} from "@jagentdesk/protocol/tool-groups";
import { builtinPluginsWithToolPrefixes } from "./gates.js";
import { builtinServerRegistry } from "./loaded.js";

// ADR-0087: "Enable tools" lists one group per built-in that gives agents tools. Browser tools
// keep their own card, so they are the one built-in left out of the list.
test("every built-in that gives agents tools has a tool group", () => {
  const giving = new Set<string>([
    ...builtinServerRegistry.agentToolPluginIds(),
    ...builtinPluginsWithToolPrefixes(),
  ]);
  giving.delete("browser-tools");
  expect([...BUILTIN_PLUGIN_TOOL_GROUPS].sort()).toEqual([...giving].sort());
});

test("FigCraft's MCP servers are tool groups", () => {
  expect(PLUGIN_MCP_SERVER_TOOL_GROUPS.map((server) => server.id)).toEqual(["figcraft", "figma"]);
});
