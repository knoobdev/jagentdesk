import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { AgentSessionConfig } from "../agent-sdk-types.js";
import { JAGENTDESK_MCP_SERVER_NAME } from "../runtime-mcp-config.js";

/**
 * `mcp-script:` lines (dev-only mock provider): the turn calls JAgentDesk tools through the MCP
 * server the daemon injected into this launch, exactly like a real provider's MCP client
 * (HTTP `/mcp/agents`, capability token, catalog, permission cards). Drives tool-path features
 * (MCP Manager, spec 46) end to end without a real model.
 *
 *   mcp-script: call <tool> <json arguments>
 *   mcp-script: list tools
 *   mcp-script: show instructions
 */
export type MockMcpStep =
  | { kind: "call"; tool: string; args: Record<string, unknown> }
  | { kind: "list" }
  | { kind: "instructions" };

function parseCallArgs(text: string | undefined): Record<string, unknown> {
  if (!text?.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      return parsed as Record<string, unknown>;
  } catch {
    // Kept as text so the tool reports what it got.
  }
  return { _unparsed: text };
}

function parseStep(body: string): MockMcpStep | null {
  if (/^list tools$/i.test(body)) return { kind: "list" };
  if (/^show instructions$/i.test(body)) return { kind: "instructions" };
  const call = /^call\s+(\S+)\s*(.*)$/i.exec(body);
  return call ? { kind: "call", tool: call[1]!, args: parseCallArgs(call[2]) } : null;
}

export function parseMockMcpScript(text: string): MockMcpStep[] {
  const steps: MockMcpStep[] = [];
  for (const line of text.split("\n")) {
    const match = /^\s*mcp-script:\s*(.+)$/i.exec(line);
    const step = match?.[1] ? parseStep(match[1].trim()) : null;
    if (step) steps.push(step);
  }
  return steps;
}

/** What the launch told the model: system prompt plus daemon and plugin instructions. */
export function mockLaunchInstructions(config: AgentSessionConfig): string {
  return [
    config.systemPrompt ?? "",
    config.daemonAppendSystemPrompt ?? "",
    ...(config.pluginAppendSystemPrompt ?? []),
  ]
    .filter(Boolean)
    .join("\n");
}

export interface MockMcpLaunch {
  url: string;
  headers: Record<string, string>;
}

export function mockMcpLaunch(config: AgentSessionConfig): MockMcpLaunch | null {
  const server = config.mcpServers?.[JAGENTDESK_MCP_SERVER_NAME];
  if (!server || (server.type !== "http" && server.type !== "sse")) return null;
  return { url: server.url, headers: { ...server.headers } };
}

async function withClient<T>(
  launch: MockMcpLaunch,
  work: (client: Client) => Promise<T>,
): Promise<T> {
  // Spec 47.1: the provider registry imports this module, so the MCP client SDK loads on use.
  const [{ Client }, { StreamableHTTPClientTransport }] = await Promise.all([
    import("@modelcontextprotocol/sdk/client/index.js"),
    import("@modelcontextprotocol/sdk/client/streamableHttp.js"),
  ]);
  const client = new Client({ name: "jagentdesk-mock", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(launch.url), {
      requestInit: { headers: launch.headers },
    }),
  );
  try {
    return await work(client);
  } finally {
    await client.close().catch(() => undefined);
  }
}

export async function listMockMcpTools(launch: MockMcpLaunch): Promise<string[]> {
  return withClient(launch, async (client) => {
    const names: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await client.listTools(cursor ? { cursor } : undefined);
      names.push(...page.tools.map((tool) => tool.name));
      cursor = page.nextCursor;
    } while (cursor);
    return names;
  });
}

export async function callMockMcpTool(
  launch: MockMcpLaunch,
  tool: string,
  args: Record<string, unknown>,
): Promise<{ text: string; isError: boolean }> {
  return withClient(launch, async (client) => {
    const result = await client.callTool({ name: tool, arguments: args }, undefined, {
      // Install cards wait for the user.
      timeout: 10 * 60_000,
    });
    const content = (result.content ?? []) as { type: string; text?: string }[];
    return {
      text: content.map((block) => block.text ?? `[${block.type}]`).join("\n"),
      isError: result.isError === true,
    };
  });
}
