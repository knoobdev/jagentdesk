import { mkdirSync } from "node:fs";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import type { McpLogLine } from "@jagentdesk/protocol/mcp-manager/rpc-schemas";
import { StoredOAuthProvider, type StoredClient } from "./oauth.js";
import type { McpSecrets } from "./secrets.js";
import type { CachedTool, ServerRecord } from "./store.js";

// Spec 47.1: the MCP client SDK (~4 MB of daemon heap) loads with the first server that starts,
// not with the daemon. An SDK error can only exist once this has resolved.
async function importMcpSdk() {
  const [client, auth, sse, stdio, streamableHttp] = await Promise.all([
    import("@modelcontextprotocol/sdk/client/index.js"),
    import("@modelcontextprotocol/sdk/client/auth.js"),
    import("@modelcontextprotocol/sdk/client/sse.js"),
    import("@modelcontextprotocol/sdk/client/stdio.js"),
    import("@modelcontextprotocol/sdk/client/streamableHttp.js"),
  ]);
  return {
    Client: client.Client,
    UnauthorizedError: auth.UnauthorizedError,
    SSEClientTransport: sse.SSEClientTransport,
    StdioClientTransport: stdio.StdioClientTransport,
    StreamableHTTPClientTransport: streamableHttp.StreamableHTTPClientTransport,
    StreamableHTTPError: streamableHttp.StreamableHTTPError,
  };
}

type McpSdk = Awaited<ReturnType<typeof importMcpSdk>>;
let mcpSdk: McpSdk | null = null;
let mcpSdkLoad: Promise<McpSdk> | null = null;

function loadMcpSdk(): Promise<McpSdk> {
  mcpSdkLoad ??= importMcpSdk().then((sdk) => {
    mcpSdk = sdk;
    return sdk;
  });
  return mcpSdkLoad;
}

// One installed server's live session (ADR-0078 §2): stdio child process in `<home>/mcp/<id>/`
// with only its declared env (plus the SDK's PATH/USER/SHELL/TERM and HOME = its own folder), or
// a remote server over Streamable HTTP (legacy SSE when that is all it speaks). Starts on demand,
// reconnects once on a dropped session, stops after 10 idle minutes.

export const IDLE_STOP_MS = 10 * 60_000;
const CONNECT_TIMEOUT_MS = 60_000;
const CALL_TIMEOUT_MS = 5 * 60_000;
const LOG_LINES = 500;

export type ConnectionStatus = "ready" | "needs_sign_in" | "starting" | "error" | "stopped";

export class NeedsSignInError extends Error {
  constructor(name: string) {
    super(`${name} needs sign-in — call mcp_connect`);
  }
}

export class StartFailedError extends Error {
  constructor(name: string, reason: string) {
    super(`${name} failed to start: ${reason}`);
  }
}

export interface ConnectionDeps {
  record: () => ServerRecord;
  dir: string;
  secrets: McpSecrets;
  storedClient: () => Promise<StoredClient | undefined>;
  onStatus: () => void;
  /** First 401 of a remote server: it signs in with OAuth. */
  onOAuthDiscovered: () => void;
  onTools: (tools: CachedTool[], instructions: string | null) => void;
  idleStopMs?: number;
  fetchFn?: typeof fetch;
}

export interface ListedTools {
  tools: CachedTool[];
  instructions: string | null;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function withDeadline<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
      timer.unref?.();
    }),
  ]).finally(() => clearTimeout(timer));
}

export class McpConnection {
  status: ConnectionStatus = "stopped";
  lastError: string | null = null;
  private client: Client | null = null;
  private starting: Promise<Client> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private generation = 0;
  private readonly logs: McpLogLine[] = [];
  private inFlight = 0;

  constructor(private readonly deps: ConnectionDeps) {}

  private get name(): string {
    return this.deps.record().name;
  }

  log(stream: "stderr" | "stdout" | "event", text: string): void {
    for (const line of text.split(/\r?\n/u)) {
      if (!line.trim()) continue;
      this.logs.push({
        t_ms: Date.now(),
        stream,
        text: this.deps.secrets.redact(line).slice(0, 2000),
      });
    }
    if (this.logs.length > LOG_LINES) this.logs.splice(0, this.logs.length - LOG_LINES);
  }

  recentLogs(limit = LOG_LINES): McpLogLine[] {
    return this.logs.slice(-Math.min(Math.max(limit, 1), 1000));
  }

  private setStatus(status: ConnectionStatus, error: string | null = null): void {
    const changed = this.status !== status || this.lastError !== error;
    this.status = status;
    this.lastError = error;
    if (changed) this.deps.onStatus();
  }

  /** Missing required values block the start: `needs_sign_in` without spawning anything. */
  private async missingValues(): Promise<boolean> {
    const record = this.deps.record();
    for (const field of record.fields) {
      if (!field.required) continue;
      if (!(await this.deps.secrets.value(record.id, field.name))) return true;
    }
    return false;
  }

  async ensure(): Promise<Client> {
    if (this.client) {
      this.touch();
      return this.client;
    }
    if (this.starting) return this.starting;
    const generation = ++this.generation;
    this.starting = this.open(generation).finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  private async open(generation: number): Promise<Client> {
    const record = this.deps.record();
    if (await this.missingValues()) {
      this.setStatus("needs_sign_in");
      throw new NeedsSignInError(record.name);
    }
    if (record.authKind === "oauth" && !(await this.deps.secrets.json(record.id, "oauth.tokens"))) {
      this.setStatus("needs_sign_in");
      throw new NeedsSignInError(record.name);
    }
    this.setStatus("starting");
    this.log("event", `Starting ${record.name}`);
    try {
      const client = await this.connectClient(record);
      if (generation !== this.generation) {
        await client.close().catch(() => undefined);
        throw new Error("Stopped while starting");
      }
      this.client = client;
      // The SDK exposes `onclose` as a property, not an event target.
      // oxlint-disable-next-line unicorn/prefer-add-event-listener
      client.onclose = () => {
        if (this.client !== client) return;
        this.client = null;
        this.clearIdle();
        this.log("event", "Session closed");
        if (this.status === "ready") this.setStatus("stopped");
      };
      const listed = await this.listTools(client);
      this.deps.onTools(listed.tools, listed.instructions);
      this.setStatus("ready");
      this.log("event", `Ready · ${listed.tools.length} tools`);
      this.touch();
      return client;
    } catch (error) {
      if (error instanceof NeedsSignInError) throw error;
      if (isUnauthorized(error)) {
        if (record.launch.transport === "remote" && record.authKind === "none")
          this.deps.onOAuthDiscovered();
        this.log("event", "The server asked for sign-in");
        this.setStatus("needs_sign_in");
        throw new NeedsSignInError(record.name);
      }
      const reason = this.deps.secrets.redact(errorText(error));
      this.log("event", `Start failed: ${reason}`);
      this.setStatus("error", reason);
      throw new StartFailedError(record.name, reason);
    }
  }

  private async connectClient(record: ServerRecord): Promise<Client> {
    const { SSEClientTransport, StdioClientTransport, StreamableHTTPClientTransport } =
      await loadMcpSdk();
    if (record.launch.transport === "stdio") {
      mkdirSync(this.deps.dir, { recursive: true });
      const env: Record<string, string> = { ...record.launch.env, HOME: this.deps.dir };
      for (const field of record.fields)
        if (field.kind === "env") {
          const value = await this.deps.secrets.value(record.id, field.name);
          if (value) env[field.name] = value;
        }
      const transport = new StdioClientTransport({
        command: record.launch.command,
        args: record.launch.args,
        env,
        cwd: this.deps.dir,
        stderr: "pipe",
      });
      transport.stderr?.on("data", (chunk: Buffer) => this.log("stderr", chunk.toString("utf8")));
      return this.connectWith(transport);
    }
    const launch = record.launch;
    const headers: Record<string, string> = { ...launch.headers };
    for (const field of record.fields)
      if (field.kind === "header") {
        const value = await this.deps.secrets.value(record.id, field.name);
        if (value)
          headers[field.name] = field.format ? field.format.replace("{value}", value) : value;
      }
    const authProvider =
      record.authKind === "oauth"
        ? new StoredOAuthProvider(record.id, this.deps.secrets, await this.deps.storedClient())
        : undefined;
    const url = new URL(launch.url);
    const options = { requestInit: { headers }, authProvider, fetch: this.deps.fetchFn };
    if (launch.remoteTransport === "sse")
      return this.connectWith(new SSEClientTransport(url, options));
    try {
      return await this.connectWith(new StreamableHTTPClientTransport(url, options));
    } catch (error) {
      // Legacy servers answer the Streamable HTTP POST with 404/405 (spec back-compat section).
      if (
        launch.remoteTransport === "auto" &&
        mcpSdk !== null &&
        error instanceof mcpSdk.StreamableHTTPError &&
        (error.code === 404 || error.code === 405)
      ) {
        this.log("event", "Streamable HTTP refused; trying the legacy SSE transport");
        return this.connectWith(new SSEClientTransport(url, options));
      }
      throw error;
    }
  }

  private async connectWith(transport: Transport): Promise<Client> {
    const { Client } = await loadMcpSdk();
    const client = new Client({ name: "JAgentDesk", version: "1.0.0" });
    try {
      await withDeadline(
        client.connect(transport),
        CONNECT_TIMEOUT_MS,
        `did not answer initialize within ${CONNECT_TIMEOUT_MS / 1000} seconds`,
      );
      return client;
    } catch (error) {
      await client.close().catch(() => undefined);
      throw error;
    }
  }

  private async listTools(client: Client): Promise<ListedTools> {
    const tools: CachedTool[] = [];
    let cursor: string | undefined;
    do {
      const page = await client.listTools(cursor ? { cursor } : undefined);
      for (const tool of page.tools as Tool[])
        tools.push({
          name: tool.name,
          description: tool.description ?? null,
          inputSchema: tool.inputSchema as Record<string, unknown>,
          ...(tool.annotations ? { annotations: pickAnnotations(tool.annotations) } : {}),
        });
      cursor = page.nextCursor;
    } while (cursor && tools.length < 1000);
    return { tools, instructions: client.getInstructions() ?? null };
  }

  /** initialize + tools/list (the post-connect check). */
  async check(): Promise<ListedTools> {
    await this.stop();
    const client = await this.ensure();
    return this.listTools(client);
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<CallToolResult> {
    this.inFlight += 1;
    try {
      for (let attempt = 0; ; attempt++) {
        const client = await this.ensure();
        try {
          return (await client.callTool({ name, arguments: args }, undefined, {
            signal,
            timeout: CALL_TIMEOUT_MS,
            resetTimeoutOnProgress: true,
          })) as CallToolResult;
        } catch (error) {
          if (isUnauthorized(error)) {
            await this.stop();
            this.setStatus("needs_sign_in");
            throw new NeedsSignInError(this.name);
          }
          // A dropped stdio process or an expired HTTP session: reconnect once.
          if (attempt === 0 && !signal?.aborted && isTransportFailure(error)) {
            this.log("event", `Reconnecting after: ${this.deps.secrets.redact(errorText(error))}`);
            await this.stop();
            continue;
          }
          throw error;
        }
      }
    } finally {
      this.inFlight -= 1;
      this.touch();
    }
  }

  private touch(): void {
    this.clearIdle();
    if (!this.client) return;
    this.idleTimer = setTimeout(() => {
      if (this.inFlight > 0) return this.touch();
      this.log("event", "Stopped after 10 idle minutes");
      void this.stop();
    }, this.deps.idleStopMs ?? IDLE_STOP_MS);
    this.idleTimer.unref?.();
  }

  private clearIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }

  /** Closes the session (kills a stdio process); the next call starts it again. */
  async stop(): Promise<void> {
    this.generation += 1;
    this.clearIdle();
    const client = this.client;
    this.client = null;
    this.starting = null;
    if (client) await client.close().catch(() => undefined);
    if (this.status === "ready" || this.status === "starting") this.setStatus("stopped");
  }

  /** After sign-out or new values. */
  reset(status: ConnectionStatus = "stopped"): Promise<void> {
    return this.stop().then(() => this.setStatus(status));
  }
}

function pickAnnotations(annotations: NonNullable<Tool["annotations"]>): CachedTool["annotations"] {
  const out: NonNullable<CachedTool["annotations"]> = {};
  if (typeof annotations.title === "string") out.title = annotations.title;
  for (const key of ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"] as const)
    if (typeof annotations[key] === "boolean") out[key] = annotations[key];
  return out;
}

function isUnauthorized(error: unknown): boolean {
  if (mcpSdk && error instanceof mcpSdk.UnauthorizedError) return true;
  if (mcpSdk && error instanceof mcpSdk.StreamableHTTPError && error.code === 401) return true;
  return /\b401\b|unauthorized/iu.test(errorText(error)) && !/forbidden/iu.test(errorText(error));
}

function isTransportFailure(error: unknown): boolean {
  if (mcpSdk && error instanceof mcpSdk.StreamableHTTPError && error.code === 404) return true;
  return /not connected|connection closed|closed|EPIPE|ECONNRESET|session/iu.test(errorText(error));
}
