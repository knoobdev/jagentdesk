import type { Logger } from "pino";
import {
  isNativeMcpUnknownMethod,
  spawnCodexNativeMcpClient,
  type NativeMcpRpcClient,
  type PluginMcpTool,
} from "../../../../packages/server/src/server/plugins/builtin/host-api.js";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import type { CodexInstaller } from "../codex/installer.js";

// Save to Figma's transport (spec 48.3b, ADR-0086 §2, ADR-0040): Figma's Remote MCP
// (`https://mcp.figma.com/mcp`, tool `use_figma`) through a private `codex app-server` acting as
// the MCP client. Only native MCP methods run (`mcpServerStatus/list`, `mcpServer/oauth/login`,
// `mcpServer/tool/call`) on one ephemeral thread: no `turn/start`, no model. Ported from the
// removed Figma built-in's connector (ADR-0055 removed the slow viewer, not this proven path).
//
// Claude Code is not used: it has no way to call an MCP tool without a model turn (its CLI and
// Agent SDK only reach MCP tools through a turn), so Codex is the one client (report, spec 48.2b).
//
// One call at a time; a timeout, a restart mid-call or a declined approval is an unknown outcome
// (`FigmaRemoteOutcomeUnknownError`): the caller never marks that batch done and never replays
// it silently.

export const FIGMA_REMOTE_SERVER_NAME = "figma";
export const FIGMA_REMOTE_ENDPOINT = "https://mcp.figma.com/mcp";
/** Points the Codex thread at a local MCP double in tests; never a proxy. */
export const FIGMA_REMOTE_ENDPOINT_ENV = "JAGENTDESK_FIGCRAFT_FIGMA_MCP_URL";
/** `use_figma` code ceiling (ADR-0040): 64 KiB UTF-8. */
export const FIGMA_REMOTE_MAX_CODE_BYTES = 64 * 1024;

export type RemoteState =
  | "not_set_up"
  | "preparing"
  | "connecting"
  | "needs_sign_in"
  | "ready"
  | "unavailable"
  | "error";

export interface RemoteStatus {
  state: RemoteState;
  client: "codex" | null;
  message: string | null;
}

export interface RemoteCallResult {
  content: { type: string; text?: string }[];
  isError?: boolean;
}

export class FigmaRemoteOutcomeUnknownError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FigmaRemoteOutcomeUnknownError";
  }
}

export interface FigmaRemoteOptions {
  logger: Logger;
  /** The plugin's pinned Codex (ADR-0086 §2b); the transport never runs another binary. */
  installer: CodexInstaller;
  /** Marks that the user allowed saving to Figma, so a daemon restart resumes the connection. */
  allowedFile?: string;
  /** Tests replace the spawned `codex app-server` with a fake client. */
  createClient?: (binary: string) => Promise<NativeMcpRpcClient>;
  timeouts?: Partial<typeof DEFAULT_TIMEOUTS>;
}

const DEFAULT_TIMEOUTS = {
  initialize: 20_000,
  threadStart: 40_000,
  serverStatus: 40_000,
  oauthLogin: 30_000,
  toolCall: 120_000,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Only an official Figma HTTPS URL may be handed to a browser (32.2 rule, kept). */
export function validateFigmaAuthorizationUrl(url: unknown): string | null {
  if (typeof url !== "string" || !url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
    if (parsed.port && parsed.port !== "443") return null;
    return ["figma.com", "www.figma.com", "api.figma.com"].includes(parsed.hostname.toLowerCase())
      ? url
      : null;
  } catch {
    return null;
  }
}

export class FigmaRemote {
  private readonly timeouts: typeof DEFAULT_TIMEOUTS;
  private readonly createClient: (binary: string) => Promise<NativeMcpRpcClient>;
  private readonly listeners = new Set<() => void>();
  private client: NativeMcpRpcClient | null = null;
  private threadId: string | null = null;
  private starting: Promise<void> | null = null;
  private generation = 0;
  private state: RemoteState = "not_set_up";
  private message: string | null = null;
  private tools: Record<string, unknown> = {};
  private queue: Promise<void> = Promise.resolve();
  private activeCall: { elicited: boolean } | null = null;

  constructor(private readonly options: FigmaRemoteOptions) {
    this.timeouts = { ...DEFAULT_TIMEOUTS, ...options.timeouts };
    this.createClient =
      options.createClient ??
      ((binary) =>
        spawnCodexNativeMcpClient({
          command: binary,
          codexHome: options.installer.codexHome,
          workDir: options.installer.workDir,
        }));
  }

  /** State or tool list changed (the `figma` MCP server for agents follows it). */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    if (this.state === "ready" && this.options.allowedFile)
      void writeFile(this.options.allowedFile, JSON.stringify({ allowed: true })).catch(
        () => undefined,
      );
    for (const listener of this.listeners) listener();
  }

  /**
   * Daemon start: when the user allowed saving to Figma before and the pinned Codex is installed,
   * start the transport again (no download, no sign-in prompt), so the `figma` MCP server returns.
   */
  async resume(): Promise<void> {
    if (!this.options.allowedFile || !existsSync(this.options.allowedFile)) return;
    const install = await this.options.installer.load();
    if (install.state !== "ready") return;
    await this.ensureStarted();
  }

  /** A status read never downloads, spawns or signs in, except to re-check a process owned. */
  async status(): Promise<RemoteStatus> {
    if (this.client && this.threadId) await this.refreshStatus(this.generation);
    if (!this.client && this.state === "not_set_up") {
      const install = this.options.installer.current();
      if (install.state === "preparing")
        return { state: "preparing", client: "codex", message: null };
      if (install.state === "unsupported")
        return { state: "unavailable", client: null, message: install.error };
    }
    return this.snapshot();
  }

  private snapshot(): RemoteStatus {
    return { state: this.state, client: "codex", message: this.message };
  }

  /** The Figma tools the transport sees (empty unless `ready`). */
  toolList(): PluginMcpTool[] {
    if (this.state !== "ready") return [];
    return Object.entries(this.tools).flatMap(([name, raw]) => {
      if (!isRecord(raw)) return [];
      const tool: PluginMcpTool = {
        name,
        description: typeof raw.description === "string" ? raw.description : null,
        inputSchema: isRecord(raw.inputSchema) ? raw.inputSchema : { type: "object" },
      };
      if (isRecord(raw.annotations))
        tool.annotations = raw.annotations as PluginMcpTool["annotations"];
      return [tool];
    });
  }

  get ready(): boolean {
    return this.state === "ready";
  }

  /**
   * "Allow saving to Figma": install the pinned Codex when needed ("Preparing Figma
   * connection…"), start it, and return Figma's OAuth URL when Figma needs a sign-in.
   */
  async begin(): Promise<{ status: RemoteStatus; authorizationUrl: string | null }> {
    if (!this.client) {
      const install = await this.options.installer.ensure();
      if (install.state !== "ready") {
        this.state = "unavailable";
        this.message =
          install.state === "failed" || install.state === "unsupported"
            ? install.error
            : "Codex is not ready.";
        this.emit();
        return { status: this.snapshot(), authorizationUrl: null };
      }
    }
    await this.ensureStarted();
    if (this.state !== "ready") await this.refreshStatus(this.generation);
    if (this.state !== "needs_sign_in" || !this.client || !this.threadId)
      return { status: this.snapshot(), authorizationUrl: null };
    try {
      const response = await this.client.request(
        "mcpServer/oauth/login",
        { threadId: this.threadId, name: FIGMA_REMOTE_SERVER_NAME },
        this.timeouts.oauthLogin,
      );
      return {
        status: this.snapshot(),
        authorizationUrl: validateFigmaAuthorizationUrl(
          isRecord(response) ? response.authorizationUrl : undefined,
        ),
      };
    } catch (error) {
      this.fail(error, "native MCP OAuth login");
      return { status: this.snapshot(), authorizationUrl: null };
    }
  }

  private fail(error: unknown, what: string): void {
    if (isNativeMcpUnknownMethod(error)) {
      this.state = "unavailable";
      this.message = `This Codex version does not support ${what}. Update Codex.`;
    } else {
      this.state = "error";
      this.message = error instanceof Error ? error.message : String(error);
    }
  }

  private ensureStarted(): Promise<void> {
    if (this.client) return Promise.resolve();
    if (!this.starting) {
      const starting = this.start().finally(() => {
        if (this.starting === starting) this.starting = null;
      });
      this.starting = starting;
    }
    return this.starting;
  }

  private async start(): Promise<void> {
    const generation = ++this.generation;
    this.state = "connecting";
    this.message = null;
    let client: NativeMcpRpcClient;
    try {
      const install = this.options.installer.current();
      if (install.state !== "ready") throw new Error("The Figma connection is not prepared yet.");
      client = await this.createClient(install.binary);
    } catch (error) {
      if (generation !== this.generation) return;
      this.state = "unavailable";
      this.message = error instanceof Error ? error.message : String(error);
      return;
    }
    if (generation !== this.generation) {
      await client.dispose().catch(() => undefined);
      return;
    }
    client.setNotificationHandler((method, params) => {
      if (generation !== this.generation || !isRecord(params)) return;
      if (params.name !== FIGMA_REMOTE_SERVER_NAME) return;
      if (
        method === "mcpServer/startupStatus/updated" ||
        method === "mcpServer/oauthLogin/completed"
      )
        void this.refreshStatus(generation);
    });
    // An approval request the connector cannot judge is declined, never blanket-accepted.
    client.setRequestHandler("mcpServer/elicitation/request", () => {
      if (this.activeCall) this.activeCall.elicited = true;
      return { action: "decline", content: null };
    });
    client.setUnexpectedTerminationHandler(() => {
      if (generation !== this.generation) return;
      this.generation++;
      this.client = null;
      this.threadId = null;
      this.tools = {};
      this.state = "error";
      this.message = "The Figma connection stopped unexpectedly. Allow saving to Figma again.";
      this.emit();
    });
    try {
      await client.request(
        "initialize",
        {
          clientInfo: {
            name: "jagentdesk_figcraft_save",
            title: "JAgentDesk FigCraft",
            version: "1",
          },
          capabilities: { experimentalApi: true },
        },
        this.timeouts.initialize,
      );
      if (generation !== this.generation) throw new Error("abandoned");
      client.notify("initialized");
      const started = await client.request(
        "thread/start",
        {
          cwd: this.options.installer.workDir,
          ephemeral: true,
          sandbox: "read-only",
          approvalPolicy: "never",
          config: {
            mcp_servers: {
              [FIGMA_REMOTE_SERVER_NAME]: {
                url: process.env[FIGMA_REMOTE_ENDPOINT_ENV] ?? FIGMA_REMOTE_ENDPOINT,
                // Safe: every call is one the user started with Save to Figma.
                default_tools_approval_mode: "auto",
              },
            },
          },
        },
        this.timeouts.threadStart,
      );
      const threadId = isRecord(started) && isRecord(started.thread) ? started.thread.id : null;
      if (typeof threadId !== "string" || !threadId)
        throw new Error("Codex did not create the thread");
      if (generation !== this.generation) throw new Error("abandoned");
      this.client = client;
      this.threadId = threadId;
    } catch (error) {
      await client.dispose().catch(() => undefined);
      if (generation === this.generation) this.fail(error, "native MCP calls");
      return;
    }
    await this.refreshStatus(generation);
  }

  private async refreshStatus(generation: number): Promise<void> {
    const before = `${this.state}|${Object.keys(this.tools).join(",")}`;
    await this.readStatus(generation);
    if (`${this.state}|${Object.keys(this.tools).join(",")}` !== before) this.emit();
  }

  private async readStatus(generation: number): Promise<void> {
    const client = this.client;
    const threadId = this.threadId;
    if (!client || !threadId) return;
    let response: unknown;
    try {
      response = await client.request(
        "mcpServerStatus/list",
        { threadId, serverName: FIGMA_REMOTE_SERVER_NAME, detail: "toolsAndAuthOnly" },
        this.timeouts.serverStatus,
      );
    } catch (error) {
      if (generation === this.generation && this.client === client)
        this.fail(error, "native MCP status");
      return;
    }
    if (generation !== this.generation || this.client !== client) return;
    const data = isRecord(response) && Array.isArray(response.data) ? response.data : [];
    const entry = data.find((item) => isRecord(item) && item.name === FIGMA_REMOTE_SERVER_NAME);
    if (!isRecord(entry)) {
      this.state = "error";
      this.message = "Codex does not list Figma's MCP server.";
      return;
    }
    if (String(entry.authStatus ?? "") === "notLoggedIn") {
      this.state = "needs_sign_in";
      this.message = null;
      this.tools = {};
      return;
    }
    const runtime = String(entry.runtimeStatus ?? "");
    if (runtime === "connected") {
      this.state = "ready";
      this.message = null;
      this.tools = isRecord(entry.tools) ? entry.tools : {};
      return;
    }
    if (runtime === "starting") {
      this.state = "connecting";
      return;
    }
    this.state = "error";
    this.message = `Figma's MCP server reported "${runtime || "unknown"}".`;
  }

  /** Runs one Plugin API script with `use_figma`. Requires `ready`. */
  async useFigma(input: {
    fileKey: string;
    code: string;
    description: string;
  }): Promise<RemoteCallResult> {
    if (this.state !== "ready" || !this.client || !this.threadId)
      throw new Error("Saving to Figma is not allowed yet. Allow saving to Figma first.");
    const bytes = Buffer.byteLength(input.code, "utf8");
    if (bytes === 0 || bytes > FIGMA_REMOTE_MAX_CODE_BYTES)
      throw new Error(
        `use_figma code must be 1..${FIGMA_REMOTE_MAX_CODE_BYTES} bytes (got ${bytes}).`,
      );
    const tool = this.tools.use_figma;
    const props = isRecord(tool) && isRecord(tool.inputSchema) ? tool.inputSchema.properties : null;
    if (!isRecord(props) || !Object.hasOwn(props, "fileKey") || !Object.hasOwn(props, "code"))
      throw new Error("Figma's MCP server does not offer use_figma with fileKey and code.");
    return this.callTool("use_figma", {
      fileKey: input.fileKey,
      code: input.code,
      description: input.description,
      skillNames: "figma-use",
    });
  }

  /**
   * One `mcpServer/tool/call` to Figma's Remote MCP on the ephemeral thread (never `turn/start`).
   * Calls run one at a time; a timeout, a restart mid-call or a declined approval is an unknown
   * outcome. Used by Save to Figma and by the `figma` MCP server agents call.
   */
  async callTool(
    name: string,
    args: Record<string, unknown>,
  ): Promise<RemoteCallResult & { structuredContent?: unknown }> {
    if (this.state !== "ready" || !this.client || !this.threadId)
      throw new Error("The Figma connection is not ready. Allow saving to Figma first.");
    if (!Object.hasOwn(this.tools, name))
      throw new Error(`Figma's MCP server has no tool ${name}.`);
    const generation = this.generation;
    const client = this.client;
    const threadId = this.threadId;
    const run = async (): Promise<unknown> => {
      if (generation !== this.generation || this.client !== client)
        throw new FigmaRemoteOutcomeUnknownError(
          "The Figma connection restarted; outcome unverified.",
        );
      const call = { elicited: false };
      this.activeCall = call;
      try {
        const response = await client.request(
          "mcpServer/tool/call",
          { threadId, server: FIGMA_REMOTE_SERVER_NAME, tool: name, arguments: args },
          this.timeouts.toolCall,
        );
        if (call.elicited)
          throw new FigmaRemoteOutcomeUnknownError(
            `Figma asked for an approval during ${name}; it was declined and the outcome is unverified.`,
          );
        return response;
      } catch (error) {
        if (error instanceof FigmaRemoteOutcomeUnknownError) throw error;
        if (
          generation !== this.generation ||
          (error instanceof Error && error.message.includes("timed out"))
        )
          throw new FigmaRemoteOutcomeUnknownError(
            `${name} did not answer (${error instanceof Error ? error.message : String(error)}); outcome unverified.`,
          );
        throw error;
      } finally {
        if (this.activeCall === call) this.activeCall = null;
      }
    };
    const result = this.queue.then(run, run);
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    const response = await result;
    if (!isRecord(response) || !Array.isArray(response.content))
      throw new FigmaRemoteOutcomeUnknownError(
        `Figma returned a malformed ${name} result; outcome unverified.`,
      );
    return {
      content: response.content as RemoteCallResult["content"],
      ...(response.structuredContent !== undefined
        ? { structuredContent: response.structuredContent }
        : {}),
      ...(typeof response.isError === "boolean" ? { isError: response.isError } : {}),
    };
  }

  async dispose(): Promise<void> {
    const client = this.client;
    this.generation++;
    this.client = null;
    this.threadId = null;
    this.state = "not_set_up";
    this.tools = {};
    this.emit();
    if (client) await client.dispose().catch(() => undefined);
  }
}
