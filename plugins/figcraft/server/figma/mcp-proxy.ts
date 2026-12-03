import type {
  PluginMcpCallResult,
  PluginMcpServer,
  PluginMcpTool,
} from "../../../../packages/server/src/server/plugins/builtin/host-api.js";
import type { FigmaRemote } from "./remote.js";

// The built-in MCP server `figma` (spec 48.4, ADR-0086 §2b): the daemon is a local MCP server
// whose tools are Figma's Remote MCP tools, each call forwarded with `mcpServer/tool/call` through
// the plugin's pinned Codex on its ephemeral thread (never `turn/start`, no OpenAI account). MCP
// Manager lists it and gives every agent `mcp__figma__<tool>`, so agents of every provider that
// get MCP (Claude Code, Codex, OpenCode, ACP, custom API providers…) see the same Figma tools
// without signing in to Figma themselves. Registered only while the plugin is on, a Figma account
// is connected and the connection is Ready.

export class FigmaMcpProxy implements PluginMcpServer {
  readonly id = "figma";
  readonly name = "Figma";
  readonly pluginId = "figcraft";
  readonly description =
    "Figma's own MCP tools (read designs, screenshots, variables, and use_figma to change files) for the Figma account connected in FigCraft.";
  readonly command =
    "Figma Remote MCP (https://mcp.figma.com/mcp) through FigCraft's Codex transport";
  readonly useWhen =
    "Use for work in real Figma files: read design context, take screenshots, or change a file with use_figma (the user approves changes).";
  readonly askBeforeRiskyCalls = true;

  constructor(private readonly remote: FigmaRemote) {}

  tools(): PluginMcpTool[] {
    return this.remote.toolList();
  }

  status() {
    return {
      status: this.remote.ready ? "running" : "stopped",
      processes: this.remote.ready ? 1 : 0,
      lastError: null,
    };
  }

  async callTool(input: {
    tool: string;
    args: Record<string, unknown>;
  }): Promise<PluginMcpCallResult> {
    return this.remote.callTool(input.tool, input.args);
  }
}
