import type { ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import type { Logger } from "pino";
import {
  spawnProcess,
  type PluginMcpCallResult,
  type PluginMcpServer,
  type PluginMcpTool,
} from "../../../packages/server/src/server/plugins/builtin/host-api.js";

// FigCraft's MCP server for agents (spec 48.4, ADR-0086 §3): `figcraft-cli mcp --headless`, one
// process per agent that uses it, confined to the agent's workspace (read and write root), stopped
// after five idle minutes (spec 47.1). Registered in MCP Manager's built-in list while the plugin
// is on; MCP Manager hands its tools to agents as `mcp__figcraft__<tool>`. The tool list is read
// once per FigCraft version from a throwaway process and kept in `mcp-tools.json`.

export const FIGCRAFT_MCP_ID = "figcraft";
export const FIGCRAFT_MCP_IDLE_MS = 5 * 60_000;
const CALL_TIMEOUT_MS = 180_000;
const START_TIMEOUT_MS = 30_000;
const PROTOCOL_VERSION = "2025-06-18";

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

/** A newline-delimited JSON-RPC MCP client over one child's stdio. */
export class StdioMcpClient {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private closed = false;
  readonly exited: Promise<void>;

  constructor(private readonly child: ChildProcess) {
    if (!child.stdout || !child.stdin) throw new Error("figcraft-cli started without stdio");
    const lines = createInterface({ input: child.stdout });
    lines.on("line", (line) => this.onLine(line));
    this.exited = new Promise((resolve) => child.once("exit", () => resolve()));
    void this.exited.then(() => this.onExit());
    child.stderr?.resume();
  }

  private onExit(): void {
    this.closed = true;
    for (const [, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(new Error("FigCraft MCP server exited"));
    }
    this.pending.clear();
  }

  get pid(): number | undefined {
    return this.child.pid;
  }

  private onLine(line: string): void {
    let message: { id?: number; result?: unknown; error?: { message?: string } };
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (typeof message.id !== "number") return;
    const pending = this.pending.get(message.id);
    if (!pending) return;
    this.pending.delete(message.id);
    clearTimeout(pending.timer);
    if (message.error) pending.reject(new Error(message.error.message ?? "MCP error"));
    else pending.resolve(message.result);
  }

  request(
    method: string,
    params: unknown,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<unknown> {
    if (this.closed) return Promise.reject(new Error("FigCraft MCP server exited"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`FigCraft ${method} timed out`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      signal?.addEventListener("abort", () => {
        if (!this.pending.delete(id)) return;
        clearTimeout(timer);
        reject(new Error("Cancelled"));
      });
      this.child.stdin?.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  }

  notify(method: string): void {
    if (!this.closed) this.child.stdin?.write(`${JSON.stringify({ jsonrpc: "2.0", method })}\n`);
  }

  async initialize(): Promise<void> {
    await this.request(
      "initialize",
      {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "jagentdesk", version: "1" },
      },
      START_TIMEOUT_MS,
    );
    this.notify("notifications/initialized");
  }

  async stop(): Promise<void> {
    if (this.closed) return;
    this.child.stdin?.end();
    this.child.kill("SIGTERM");
    const killer = setTimeout(() => this.child.kill("SIGKILL"), 3000);
    await this.exited;
    clearTimeout(killer);
  }
}

interface AgentProcess {
  client: StdioMcpClient;
  root: string;
  idleTimer: NodeJS.Timeout | null;
  busy: number;
}

export interface FigcraftMcpPoolOptions {
  binary: () => string | null;
  version: string;
  /** Where the cached tool list and the throwaway tool-list root live. */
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
  private readonly processes = new Map<string, AgentProcess>();
  private readonly starting = new Map<string, Promise<AgentProcess>>();
  private toolList: PluginMcpTool[] = [];
  private lastError: string | null = null;
  private stopped = false;

  constructor(private readonly options: FigcraftMcpPoolOptions) {}

  get command(): string {
    return "figcraft-cli mcp --headless --automation-read-root <workspace> --automation-write-root <workspace>";
  }

  tools(): PluginMcpTool[] {
    return this.toolList;
  }

  status() {
    return {
      status: this.processes.size > 0 ? "running" : "stopped",
      processes: this.processes.size,
      lastError: this.lastError,
    };
  }

  /** OS process ids of the running servers (tests, diagnostics). */
  processIds(): number[] {
    return [...this.processes.values()].flatMap((entry) =>
      entry.client.pid ? [entry.client.pid] : [],
    );
  }

  /** Agents with a running process (tests, diagnostics). */
  runningAgents(): string[] {
    return [...this.processes.keys()];
  }

  /** Loads the cached tool list, or asks a throwaway process for it. */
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
      // read it from FigCraft below
    }
    const root = path.join(this.options.dataDir, "mcp-probe");
    await mkdir(root, { recursive: true });
    const client = await this.spawn(root);
    try {
      const listed = (await client.request("tools/list", {}, START_TIMEOUT_MS)) as {
        tools?: PluginMcpTool[];
      };
      this.toolList = (listed.tools ?? []).map(toPluginTool);
      await writeFile(
        cache,
        JSON.stringify({ version: this.options.version, tools: this.toolList }),
      );
      this.options.onChange?.();
    } finally {
      await client.stop();
    }
  }

  private async spawn(root: string): Promise<StdioMcpClient> {
    const binary = this.options.binary();
    if (!binary) throw new Error("FigCraft is not installed on this host.");
    const child = spawnProcess(
      binary,
      ["mcp", "--headless", "--automation-read-root", root, "--automation-write-root", root],
      { cwd: root, stdio: ["pipe", "pipe", "pipe"], env: process.env },
    );
    const client = new StdioMcpClient(child);
    await client.initialize();
    return client;
  }

  private async processFor(agentId: string, root: string): Promise<AgentProcess> {
    const existing = this.processes.get(agentId);
    if (existing && existing.root === root) return existing;
    if (existing) await this.stopAgent(agentId);
    let starting = this.starting.get(agentId);
    if (!starting) {
      starting = this.spawn(root).then((client) => {
        const entry: AgentProcess = { client, root, idleTimer: null, busy: 0 };
        this.processes.set(agentId, entry);
        void client.exited.then(() => this.forget(agentId, entry));
        this.options.onChange?.();
        return entry;
      });
      this.starting.set(agentId, starting);
      void starting.finally(() => this.starting.delete(agentId)).catch(() => undefined);
    }
    return starting;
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
    let entry: AgentProcess;
    try {
      entry = await this.processFor(input.agentId, root);
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error);
      throw error;
    }
    if (entry.idleTimer) clearTimeout(entry.idleTimer);
    entry.idleTimer = null;
    entry.busy += 1;
    try {
      const result = (await entry.client.request(
        "tools/call",
        { name: input.tool, arguments: input.args },
        CALL_TIMEOUT_MS,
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
      if (entry.busy === 0 && this.processes.get(input.agentId) === entry) {
        entry.idleTimer = setTimeout(() => {
          void this.stopAgent(input.agentId);
        }, this.options.idleMs ?? FIGCRAFT_MCP_IDLE_MS);
        entry.idleTimer.unref?.();
      }
    }
  }

  private forget(agentId: string, entry: AgentProcess): void {
    if (this.processes.get(agentId) !== entry) return;
    this.processes.delete(agentId);
    this.options.onChange?.();
  }

  async stopAgent(agentId: string): Promise<void> {
    const entry = this.processes.get(agentId);
    if (!entry) return;
    this.processes.delete(agentId);
    if (entry.idleTimer) clearTimeout(entry.idleTimer);
    await entry.client.stop();
    this.options.onChange?.();
  }

  /** Plugin off or daemon stopping: no `figcraft-cli` stays behind (A48.5). */
  async stopAll(): Promise<void> {
    this.stopped = true;
    await Promise.allSettled(this.starting.values());
    await Promise.all([...this.processes.keys()].map((agentId) => this.stopAgent(agentId)));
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
