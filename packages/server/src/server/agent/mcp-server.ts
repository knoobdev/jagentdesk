import { McpServer } from "@modelcontextprotocol/server";
import type {
  CallToolResult,
  ServerContext,
  StandardSchemaWithJSON,
} from "@modelcontextprotocol/server";

import { z } from "zod";

import {
  CALL_TOOL_TOOL,
  CORE_TOOL_NAMES,
  FIND_TOOLS_TOOL,
  deferredToolsEnabled,
  describeDeferredGroups,
  findTools,
  renderToolCard,
} from "./tools/deferred-tools.js";
import { addModelVisibleStructuredContent } from "./tools/jagentdesk-tool-serialization.js";
import { guardPolling } from "./tools/poll-guard.js";
import { presentedCatalog, toolGroupsEnabled } from "./tools/tool-areas.js";
import {
  createJAgentDeskToolCatalog,
  type JAgentDeskToolHostDependencies,
} from "./tools/jagentdesk-tools.js";
import type { JAgentDeskToolCatalog, JAgentDeskToolResult } from "./tools/types.js";

export type AgentMcpServerOptions = JAgentDeskToolHostDependencies;

type McpToolContext = ServerContext;

function toMcpToolResult(result: JAgentDeskToolResult): CallToolResult {
  const modelVisibleResult = addModelVisibleStructuredContent(result);
  return {
    content: modelVisibleResult.content as CallToolResult["content"],
    ...(modelVisibleResult.structuredContent !== undefined
      ? {
          structuredContent:
            modelVisibleResult.structuredContent as CallToolResult["structuredContent"],
        }
      : {}),
    ...(modelVisibleResult.isError !== undefined ? { isError: modelVisibleResult.isError } : {}),
  };
}

export async function createAgentMcpServer(options: AgentMcpServerOptions): Promise<McpServer> {
  return createAgentMcpServerForCatalog(await createJAgentDeskToolCatalog(options));
}

/**
 * A fresh MCP server over an already built catalog. Stateless HTTP serving needs a new server per
 * request; the catalog behind it can be reused (`AgentToolCatalogCache`).
 */
export function createAgentMcpServerForCatalog(hostCatalog: JAgentDeskToolCatalog): McpServer {
  const server = new McpServer({
    name: "agent-mcp",
    version: "2.0.0",
  });

  // Grouped tools replace the whole list with one tool per area; deferred tools keep a core set.
  const grouped = toolGroupsEnabled();
  const catalog = presentedCatalog(hostCatalog);
  const deferred = !grouped && deferredToolsEnabled();
  for (const tool of catalog.tools.values()) {
    if (deferred && !CORE_TOOL_NAMES.has(tool.name)) continue;
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        // JAgentDesk declares tool schemas through the `zod` root entry; the SDK types
        // its input schema through the `zod/v4` core entry. Both are the same zod
        // runtime, but the two entry points carry distinct type identities, so a
        // single narrowing cast is required at this boundary.
        inputSchema: tool.inputSchema as StandardSchemaWithJSON,
        ...(tool._meta ? { _meta: tool._meta } : {}),
      },
      async (args: unknown, context?: McpToolContext) =>
        toMcpToolResult(
          guardPolling(
            catalog,
            tool.name,
            args,
            await catalog.executeTool(tool.name, args, { signal: context?.mcpReq?.signal }),
          ),
        ),
    );
  }

  if (deferred) registerDeferredToolAccess(server, catalog);
  return server;
}

function deferredToolNames(catalog: JAgentDeskToolCatalog): string {
  return [...catalog.tools.keys()].filter((name) => !CORE_TOOL_NAMES.has(name)).join(", ");
}

function registerDeferredToolAccess(server: McpServer, catalog: JAgentDeskToolCatalog): void {
  server.registerTool(
    FIND_TOOLS_TOOL,
    {
      title: "Find tools",
      description:
        "Search the JAgentDesk tools that are not listed here and get their names and inputs. " +
        "Describe what you need in a few English words (for example: open web page, click " +
        `button, run on device, jira issue). Then run the tool with ${CALL_TOOL_TOOL}. ` +
        `Available groups: ${describeDeferredGroups(catalog.tools.values())}.`,
      inputSchema: z.object({
        query: z.string().min(2).max(200),
        limit: z.number().int().min(1).max(10).optional(),
      }) as unknown as StandardSchemaWithJSON,
    },
    async (args: unknown) => {
      const { query, limit } = args as { query: string; limit?: number };
      const found = findTools(catalog, query, limit ?? 5);
      const text = found.length
        ? found.map(renderToolCard).join("\n\n")
        : `No tool matches "${query}". Try other words, or a group name.`;
      return { content: [{ type: "text", text }] };
    },
  );
  server.registerTool(
    CALL_TOOL_TOOL,
    {
      title: "Call tool",
      // The names are listed, as Claude Code lists its deferred tools: a model that cannot see a
      // tool's name does not go looking for it, and picks the nearest tool it can see instead.
      description:
        `Run any JAgentDesk tool by its exact name, with its input as an object. These tools are ` +
        `not listed separately but you can run them here: ${deferredToolNames(catalog)}. ` +
        `If you do not know a tool's input, call ${FIND_TOOLS_TOOL} with its name first.`,
      inputSchema: z.object({
        name: z.string().min(1).max(128),
        arguments: z.record(z.string(), z.unknown()).optional(),
      }) as unknown as StandardSchemaWithJSON,
    },
    async (args: unknown, context?: McpToolContext) => {
      const { name, arguments: input } = args as { name: string; arguments?: Record<string, unknown> };
      if (!catalog.getTool(name)) {
        return {
          content: [{ type: "text", text: `No tool named "${name}". Use ${FIND_TOOLS_TOOL} first.` }],
          isError: true,
        };
      }
      let result: JAgentDeskToolResult;
      try {
        result = await catalog.executeTool(name, input ?? {}, { signal: context?.mcpReq?.signal });
      } catch (error) {
        // A wrong input comes back with the tool's card, so the next call can be right.
        const reason = error instanceof Error ? error.message : String(error);
        return {
          content: [
            { type: "text", text: `${name} failed: ${reason}\n\n${renderToolCard(catalog.getTool(name)!)}` },
          ],
          isError: true,
        };
      }
      return toMcpToolResult(guardPolling(catalog, name, input ?? {}, result));
    },
  );
}
