import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

// A local stand-in for Figma's Remote MCP (spec A48.3e) speaking real Streamable HTTP, so the
// pinned Codex's MCP client and the fake Codex both reach it. Tool names and parameter names follow
// Figma's (`use_figma` with `fileKey` + `code`, `get_design_context`, `whoami`); results are
// neutral fixtures. Every call is recorded. Never figma.com, never an account.

export interface FakeFigmaMcpCall {
  tool: string;
  args: Record<string, unknown>;
}

export interface FakeFigmaMcp {
  url: string;
  calls: FakeFigmaMcpCall[];
  close(): Promise<void>;
}

function build(calls: FakeFigmaMcpCall[]): McpServer {
  const server = new McpServer({ name: "figma", version: "1.0.0" });
  server.registerTool(
    "use_figma",
    {
      description: "Run Figma Plugin API code in a file.",
      inputSchema: {
        fileKey: z.string(),
        code: z.string(),
        description: z.string().optional(),
        skillNames: z.string().optional(),
      },
    },
    async (args) => {
      calls.push({ tool: "use_figma", args });
      return { content: [{ type: "text", text: JSON.stringify({ created: {} }) }] };
    },
  );
  server.registerTool(
    "get_design_context",
    {
      description: "Design context of a node.",
      inputSchema: { fileKey: z.string(), nodeId: z.string() },
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      calls.push({ tool: "get_design_context", args });
      return {
        content: [{ type: "text", text: `Frame "Card" (${args.nodeId}) in ${args.fileKey}` }],
      };
    },
  );
  server.registerTool(
    "whoami",
    {
      description: "The signed-in Figma user.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      calls.push({ tool: "whoami", args: {} });
      return { content: [{ type: "text", text: "Sample User" }] };
    },
  );
  return server;
}

export async function startFakeFigmaMcp(port = 0): Promise<FakeFigmaMcp> {
  const calls: FakeFigmaMcpCall[] = [];
  const server: Server = createServer(async (request, response) => {
    if (!request.url?.startsWith("/mcp")) {
      response.writeHead(404).end();
      return;
    }
    let body = "";
    for await (const chunk of request) body += String(chunk);
    const mcp = build(calls);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    await mcp.connect(transport);
    response.on("close", () => {
      void transport.close();
      void mcp.close();
    });
    await transport.handleRequest(request, response, body ? JSON.parse(body) : undefined);
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`,
    calls,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
