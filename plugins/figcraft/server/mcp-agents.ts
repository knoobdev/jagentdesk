import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Logger } from "pino";
import type {
  PluginMcpCallResult,
  PluginMcpServer,
  PluginMcpTool,
} from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import type { NativeModule } from "./engine.js";

// FigCraft's MCP server for agents (spec 48.4, ADR-0088 §4): the engine's own MCP server (the
// `figcraft-mcp` crate, the tools `figcraft-cli mcp --headless` serves) running in the daemon
// through `@jagentdesk/figcraft-native`. One session per agent that uses it, confined to the
// agent's workspace (read and write root), closed after five idle minutes (spec 47.1). Registered
// in MCP Manager's built-in list while the plugin is on; MCP Manager hands its tools to agents as
// `mcp__figcraft__<tool>`. The tool list is cached per engine version in `mcp-tools.json`, so
// turning the plugin on does not load the native module.

export const FIGCRAFT_MCP_ID = "figcraft";
export const FIGCRAFT_MCP_IDLE_MS = 5 * 60_000;
const CALL_TIMEOUT_MS = 180_000;

interface McpSessionLike {
  handle(line: string): Promise<string | null>;
  close(): void;
}

interface AgentSession {
  session: McpSessionLike;
  root: string;
  idleTimer: NodeJS.Timeout | null;
  busy: number;
  nextId: number;
}

export interface FigcraftMcpPoolOptions {
  /** The native module, loaded on first use. */
  native: () => NativeModule;
  version: string;
  /** Where the cached tool list lives. */
  dataDir: string;
  /** The agent's workspace when it has none of its own (Designs). */
  fallbackRoot: string;
  logger: Logger;
  idleMs?: number;
  onChange?: () => void;
}

export class FigcraftMcpPool implements PluginMcpServer {
  readonly id = FIGCRAFT_MCP_ID;
  readonly name = "FigCraft";
  readonly pluginId = "figcraft";
  readonly description =
    "Design interfaces with FigCraft: create and edit pages, frames, text and components, run any FigCraft command, inspect the document and render PNGs.";
  readonly useWhen =
    "Use for UI design work on .figcraft files (and Figma files opened in FigCraft) in your workspace: create or change layers, then screenshot or export to look at the result.";
  readonly command = "Built in: FigCraft engine in the daemon, confined to the agent's workspace";
  private readonly sessions = new Map<string, AgentSession>();
  private toolList: PluginMcpTool[] = [];
  private lastError: string | null = null;
  private stopped = false;

  constructor(private readonly options: FigcraftMcpPoolOptions) {}

  tools(): PluginMcpTool[] {
    return this.toolList;
  }

  status() {
    return {
      status: this.sessions.size > 0 ? "running" : "stopped",
      processes: this.sessions.size,
      lastError: this.lastError,
    };
  }

  /** Agents with an open session (tests, diagnostics). */
  runningAgents(): string[] {
    return [...this.sessions.keys()];
  }

  /** Loads the cached tool list, or reads it from the engine. */
  async loadTools(): Promise<void> {
    this.stopped = false;
    const cache = path.join(this.options.dataDir, "mcp-tools.json");
    try {
      const parsed = JSON.parse(await readFile(cache, "utf8")) as {
        version: string;
        tools: PluginMcpTool[];
      };
      if (parsed.version === this.options.version && parsed.tools.length) {
        this.toolList = parsed.tools;
        this.options.onChange?.();
        return;
      }
    } catch {
      // read it from the engine below
    }
    const tools = JSON.parse(this.options.native().mcpToolDefinitions()) as PluginMcpTool[];
    this.toolList = tools.map(toPluginTool);
    await writeFile(cache, JSON.stringify({ version: this.options.version, tools: this.toolList }));
    this.options.onChange?.();
  }

  private async request(entry: AgentSession, method: string, params: unknown): Promise<unknown> {
    const id = entry.nextId++;
    const reply = await entry.session.handle(
      JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    );
    if (reply === null) throw new Error(`FigCraft sent no reply to ${method}`);
    const message = JSON.parse(reply) as { result?: unknown; error?: { message?: string } };
    if (message.error) throw new Error(message.error.message ?? "MCP error");
    return message.result;
  }

  private async open(root: string): Promise<AgentSession> {
    const native = this.options.native();
    const entry: AgentSession = {
      session: new native.McpSession([root], [root]),
      root,
      idleTimer: null,
      busy: 0,
      nextId: 1,
    };
    await this.request(entry, "initialize", {
      protocolVersion: native.mcpProtocolVersion(),
      capabilities: {},
      clientInfo: { name: "jagentdesk", version: "1" },
    });
    await entry.session.handle(
      JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    );
    return entry;
  }

  private async sessionFor(agentId: string, root: string): Promise<AgentSession> {
    const existing = this.sessions.get(agentId);
    if (existing && existing.root === root) return existing;
    if (existing) this.stopAgent(agentId);
    const entry = await this.open(root);
    const raced = this.sessions.get(agentId);
    if (raced && raced.root === root) {
      entry.session.close();
      return raced;
    }
    this.sessions.set(agentId, entry);
    this.options.onChange?.();
    return entry;
  }

  async callTool(input: {
    agentId: string;
    cwd: string | null;
    tool: string;
    args: Record<string, unknown>;
    signal?: AbortSignal;
  }): Promise<PluginMcpCallResult> {
    if (this.stopped) throw new Error("FigCraft is turned off on this host.");
    const root = input.cwd && existsSync(input.cwd) ? input.cwd : this.options.fallbackRoot;
    let entry: AgentSession;
    try {
      entry = await this.sessionFor(input.agentId, root);
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error);
      throw error;
    }
    if (entry.idleTimer) clearTimeout(entry.idleTimer);
    entry.idleTimer = null;
    entry.busy += 1;
    try {
      // The engine finishes a call it started; a cancel or timeout only stops waiting for it.
      const result = (await raceCall(
        this.request(entry, "tools/call", { name: input.tool, arguments: input.args }),
        input.tool,
        input.signal,
      )) as PluginMcpCallResult;
      return {
        content: Array.isArray(result?.content) ? result.content : [],
        ...(result?.structuredContent !== undefined
          ? { structuredContent: result.structuredContent }
          : {}),
        ...(typeof result?.isError === "boolean" ? { isError: result.isError } : {}),
      };
    } finally {
      entry.busy -= 1;
      if (entry.busy === 0 && this.sessions.get(input.agentId) === entry) {
        entry.idleTimer = setTimeout(() => {
          this.stopAgent(input.agentId);
        }, this.options.idleMs ?? FIGCRAFT_MCP_IDLE_MS);
        entry.idleTimer.unref?.();
      }
    }
  }

  stopAgent(agentId: string): void {
    const entry = this.sessions.get(agentId);
    if (!entry) return;
    this.sessions.delete(agentId);
    if (entry.idleTimer) clearTimeout(entry.idleTimer);
    entry.session.close();
    this.options.onChange?.();
  }

  /** Plugin off or daemon stopping: every agent's session closes (A48.5). */
  async stopAll(): Promise<void> {
    this.stopped = true;
    for (const agentId of this.sessions.keys()) this.stopAgent(agentId);
  }
}

async function raceCall<T>(call: Promise<T>, tool: string, signal?: AbortSignal): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  let onAbort: (() => void) | undefined;
  const stop = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`FigCraft ${tool} timed out`)), CALL_TIMEOUT_MS);
    onAbort = () => reject(new Error("Cancelled"));
    if (signal?.aborted) onAbort();
    else signal?.addEventListener("abort", onAbort, { once: true });
  });
  try {
    return await Promise.race([call, stop]);
  } finally {
    clearTimeout(timer);
    if (onAbort) signal?.removeEventListener("abort", onAbort);
  }
}

function toPluginTool(tool: PluginMcpTool): PluginMcpTool {
  const out: PluginMcpTool = {
    name: tool.name,
    description: tool.description ?? null,
    inputSchema: tool.inputSchema ?? { type: "object" },
  };
  if (tool.annotations) out.annotations = tool.annotations;
  return out;
}
