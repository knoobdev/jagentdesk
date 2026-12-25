import { randomBytes } from "node:crypto";
import { rm } from "node:fs/promises";
import path from "node:path";
import type { Logger } from "pino";
import type {
  McpAuthField,
  McpCandidate,
  McpInstallCard,
  McpLogLine,
  McpServerDetail,
  McpServerSummary,
  McpTool,
} from "@jagentdesk/protocol/mcp-manager/rpc-schemas";
import type {
  PluginMcpServer,
  PluginMcpServers,
  SecretStore,
} from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import { McpConnection, NeedsSignInError, StartFailedError } from "./connection.js";
import { agentToolName, isValidServerId, toolNeedsApproval, uniqueServerId } from "./names.js";
import { startOAuthFlow, type OAuthFlow, type StoredClient } from "./oauth.js";
import {
  commandLine,
  DEFAULT_ENDPOINTS,
  InstallSourceError,
  InstallSources,
  isAllowedRemoteUrl,
  type InstallPlan,
  type RegistryEndpoints,
} from "./registry.js";
import { McpSecrets } from "./secrets.js";
import { McpStore, type CachedTool, type LaunchSpec, type ServerRecord } from "./store.js";

// The MCP Manager's daemon-wide state (spec 46, ADR-0078): installed servers (per host), their
// live sessions, install proposals, sign-in flows and each agent's "using" list.

const PROPOSAL_TTL_MS = 10 * 60_000;
const USE_WHEN_MAX = 200;

export class McpManagerError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
  }
}

export interface McpManagerAgentHooks {
  /** Appends a plugin timeline item to the agent's chat. */
  appendTimeline(
    agentId: string,
    kind: string,
    id: string,
    data: Record<string, unknown>,
  ): Promise<void>;
  /** Starts the agent's next turn with a system note (it continues its unfinished work). */
  promptAgent(agentId: string, text: string): Promise<void>;
  agentExists(agentId: string): boolean;
}

export interface McpManagerServiceOptions {
  home: string;
  secretStore: SecretStore;
  logger: Logger;
  hostName: () => string;
  /** `https://<relay>` for the OAuth hand-off page; null while the relay is off. */
  relayBaseUrl: () => string | null;
  endpoints?: Partial<RegistryEndpoints>;
  fetchFn?: typeof fetch;
  idleStopMs?: number;
  /** MCP servers built-ins ship (spec 48.4); listed read-only, their tools go to every agent. */
  pluginServers?: PluginMcpServers;
  /**
   * Whether a built-in server's tool group is on under Settings → Tools & prompts → Enable tools
   * (ADR-0087). Absent: every built-in server reaches agents.
   */
  pluginServerToolGroupEnabled?: (id: string) => boolean;
  flowTimeoutMs?: number;
}

export interface InstalledMatch {
  kind: "same" | "update";
  record: ServerRecord;
}

interface Proposal {
  token: string;
  id: string;
  plan: InstallPlan;
  card: McpInstallCard;
  expiresAt: number;
}

interface FinishResult {
  ok: boolean;
  reason: string | null;
  error: string | null;
  toolCount: number | null;
}

interface AuthState {
  connected: boolean;
  set: Set<string>;
}

type Listener = () => void;

export class McpManagerService {
  readonly store: McpStore;
  readonly secrets: McpSecrets;
  readonly sources: InstallSources;
  private readonly connections = new Map<string, McpConnection>();
  private readonly proposals = new Map<string, Proposal>();
  private readonly flows = new Map<string, OAuthFlow>();
  /** Per flow: settles after the post-connect check. */
  private readonly finished = new Map<string, Promise<FinishResult>>();
  private readonly auth = new Map<string, AuthState>();
  private readonly changeListeners = new Set<Listener>();
  private readonly agentListeners = new Set<(agentId: string, ids: string[]) => void>();
  private readonly finishListeners = new Set<
    (event: {
      flowId: string;
      id: string;
      ok: boolean;
      reason: string | null;
      error: string | null;
      toolCount: number | null;
    }) => void
  >();
  private hooks: McpManagerAgentHooks | null = null;
  /** Fire-and-forget work (tool cache, auth refresh) that stop waits for. */
  private readonly pending = new Set<Promise<unknown>>();
  private running = true;

  constructor(private readonly options: McpManagerServiceOptions) {
    this.store = new McpStore(path.join(options.home, "mcp"));
    this.secrets = new McpSecrets(options.secretStore);
    this.sources = new InstallSources(
      { ...DEFAULT_ENDPOINTS, ...options.endpoints },
      options.fetchFn ?? fetch,
    );
    // A built-in server arriving, leaving or learning its tools changes the list and the
    // agents' catalogs (toolsVersion).
    options.pluginServers?.onChange(() => this.emitChange());
  }

  get logger(): Logger {
    return this.options.logger;
  }

  setAgentHooks(hooks: McpManagerAgentHooks): void {
    this.hooks = hooks;
  }

  async initialize(): Promise<void> {
    this.running = true;
    for (const record of this.store.list()) await this.refreshAuth(record.id);
  }

  /** Plugin turned off or daemon stopping: stop every session and flow; data stays. */
  async stopAll(): Promise<void> {
    this.running = false;
    for (const flow of this.flows.values()) flow.cancel();
    this.flows.clear();
    await Promise.all([...this.connections.values()].map((connection) => connection.stop()));
    while (this.pending.size) await Promise.allSettled(this.pending);
    await this.store.settled();
  }

  private track(work: Promise<unknown>): void {
    this.pending.add(work);
    void work.catch(() => undefined).finally(() => this.pending.delete(work));
  }

  // ── events ──

  onChange(listener: Listener): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }
  onAgentChange(listener: (agentId: string, ids: string[]) => void): () => void {
    this.agentListeners.add(listener);
    return () => this.agentListeners.delete(listener);
  }
  onConnectFinished(
    listener: Parameters<McpManagerService["finishListeners"]["add"]>[0],
  ): () => void {
    this.finishListeners.add(listener);
    return () => this.finishListeners.delete(listener);
  }
  private emitChange(): void {
    for (const listener of this.changeListeners) listener();
  }
  private emitAgent(agentId: string): void {
    const ids = this.store.using(agentId);
    for (const listener of this.agentListeners) listener(agentId, ids);
  }

  // ── reads ──

  private requireRecord(id: string): ServerRecord {
    const record = this.store.get(id);
    if (!record) throw new McpManagerError(`${id} is not installed — call mcp_search`, "not_found");
    return record;
  }

  /** Accepts an id or a display name ("Mobbin"). */
  resolveId(idOrName: string): string | null {
    if (this.store.get(idOrName)) return idOrName;
    const lower = idOrName.trim().toLowerCase();
    return (
      this.store.list().find((record) => record.name.toLowerCase() === lower)?.id ??
      this.store.list().find((record) => record.registryName?.toLowerCase() === lower)?.id ??
      null
    );
  }

  connection(id: string): McpConnection {
    let connection = this.connections.get(id);
    if (!connection) {
      connection = new McpConnection({
        record: () => this.requireRecord(id),
        dir: this.store.serverDir(id),
        secrets: this.secrets,
        storedClient: () => this.secrets.json<StoredClient>(id, "oauth.client"),
        onStatus: () => this.emitChange(),
        onOAuthDiscovered: () => {
          this.track(this.store.update(id, { authKind: "oauth" }).then(() => this.refreshAuth(id)));
        },
        onTools: (tools, instructions) => {
          this.track(this.setTools(id, tools, instructions));
        },
        idleStopMs: this.options.idleStopMs,
        fetchFn: this.options.fetchFn,
      });
      this.connections.set(id, connection);
    }
    return connection;
  }

  private async setTools(
    id: string,
    tools: CachedTool[],
    instructions: string | null,
  ): Promise<void> {
    const record = this.store.get(id);
    if (!record) return;
    const sameTools = JSON.stringify(record.tools) === JSON.stringify(tools);
    if (sameTools && record.instructions === instructions) return;
    await this.store.update(id, {
      tools,
      instructions,
      autoUseWhen: buildUseWhen(record.description, instructions, tools),
    });
    this.emitChange();
  }

  private async refreshAuth(id: string): Promise<void> {
    const record = this.store.get(id);
    if (!record) {
      this.auth.delete(id);
      return;
    }
    const set = new Set<string>();
    for (const field of record.fields)
      if (await this.secrets.value(id, field.name)) set.add(field.name);
    const fieldsOk = record.fields.every((field) => !field.required || set.has(field.name));
    const tokensOk =
      record.authKind !== "oauth" || (await this.secrets.json(id, "oauth.tokens")) !== undefined;
    this.auth.set(id, { connected: fieldsOk && tokensOk, set });
    this.emitChange();
  }

  status(id: string): { status: string; lastError: string | null } {
    const connection = this.connections.get(id);
    const auth = this.auth.get(id);
    if (connection && connection.status !== "stopped")
      return { status: connection.status, lastError: connection.lastError };
    if (auth && !auth.connected) return { status: "needs_sign_in", lastError: null };
    return { status: "stopped", lastError: connection?.lastError ?? null };
  }

  private authKind(record: ServerRecord): string {
    if (record.authKind === "oauth") return "oauth";
    if (record.fields.length > 0) return "api_key";
    return "none";
  }

  authFields(record: ServerRecord): McpAuthField[] {
    const set = this.auth.get(record.id)?.set ?? new Set<string>();
    return record.fields.map((field) => ({
      name: field.name,
      label: field.label,
      description: field.description,
      kind: field.kind,
      required: field.required,
      secret: field.secret,
      set: set.has(field.name),
    }));
  }

  summary(record: ServerRecord): McpServerSummary {
    const { status, lastError } = this.status(record.id);
    const kind = this.authKind(record);
    return {
      id: record.id,
      name: record.name,
      publisher: record.publisher,
      sourceUrl: record.sourceUrl,
      sourceKind: record.sourceKind,
      official: record.official,
      version: record.version,
      transport: record.launch.transport,
      remoteTransport: record.launch.transport === "remote" ? record.launch.remoteTransport : null,
      command: commandLine(record.launch),
      url: record.launch.transport === "remote" ? record.launch.url : null,
      status,
      lastError,
      useWhen: readUseWhen(record),
      useWhenEdited: record.userUseWhen !== null,
      toolCount: record.tools.length,
      agentIds: this.store.agentsUsing(record.id),
      auth: {
        kind,
        connected: this.auth.get(record.id)?.connected ?? kind === "none",
        ...(record.fields.length ? { fields: this.authFields(record) } : {}),
      },
      installedAt_ms: record.installedAt_ms,
    };
  }

  tools(record: ServerRecord): McpTool[] {
    return record.tools.map((tool) => ({
      name: tool.name,
      agentToolName: agentToolName(record.id, tool.name),
      description: tool.description,
      ...(tool.annotations ? { annotations: tool.annotations } : {}),
      needsApproval: toolNeedsApproval(tool.name, tool.annotations),
    }));
  }

  list(): McpServerSummary[] {
    return [
      ...this.pluginServers().map((server) => this.pluginSummary(server)),
      ...this.store.list().map((record) => this.summary(record)),
    ];
  }

  /** Built-in servers, while the built-in that ships each one is on. */
  pluginServers(): PluginMcpServer[] {
    return this.options.pluginServers?.list() ?? [];
  }

  /** Built-in servers whose tools reach agents: listed, and their tool group is on. */
  agentPluginServers(): PluginMcpServer[] {
    const enabled = this.options.pluginServerToolGroupEnabled;
    const servers = this.pluginServers();
    return enabled ? servers.filter((server) => enabled(server.id)) : servers;
  }

  private pluginSummary(server: PluginMcpServer): McpServerSummary {
    const status = server.status();
    return {
      id: server.id,
      name: server.name,
      publisher: null,
      sourceUrl: null,
      sourceKind: "command",
      official: true,
      version: null,
      transport: "stdio",
      remoteTransport: null,
      command: server.command,
      url: null,
      status: status.status === "running" ? "ready" : "stopped",
      lastError: status.lastError,
      useWhen: server.useWhen,
      useWhenEdited: false,
      toolCount: server.tools().length,
      agentIds: [],
      auth: { kind: "none", connected: true },
      installedAt_ms: 0,
      builtinPluginId: server.pluginId,
    };
  }

  detail(id: string): McpServerDetail | null {
    const plugin = this.options.pluginServers?.get(id);
    if (plugin)
      return {
        ...this.pluginSummary(plugin),
        tools: plugin.tools().map((tool) => {
          const entry: McpTool = {
            name: tool.name,
            agentToolName: agentToolName(plugin.id, tool.name),
            description: tool.description,
            needsApproval: false,
          };
          if (tool.annotations) entry.annotations = tool.annotations;
          return entry;
        }),
        instructions: plugin.description,
      };
    const record = this.store.get(id);
    if (!record) return null;
    return {
      ...this.summary(record),
      tools: this.tools(record),
      instructions: record.instructions,
    };
  }

  logs(id: string, limit?: number): McpLogLine[] {
    this.requireRecord(id);
    return this.connection(id).recentLogs(limit);
  }

  async updateUseWhen(id: string, useWhen: string | null): Promise<McpServerSummary> {
    this.requireRecord(id);
    const text = useWhen === null ? null : oneLine(useWhen).slice(0, USE_WHEN_MAX) || null;
    await this.store.update(id, { userUseWhen: text });
    this.emitChange();
    return this.summary(this.requireRecord(id));
  }

  // ── install ──

  card(plan: InstallPlan, id: string): McpInstallCard {
    const needs = plan.fields.map((field) => field.label);
    return {
      id,
      name: plan.name,
      publisher: plan.publisher,
      sourceUrl: plan.sourceUrl,
      official: plan.official,
      transport: plan.launch.transport,
      command: commandLine(plan.launch),
      url: plan.launch.transport === "remote" ? plan.launch.url : null,
      version: plan.version,
      needs,
      host: this.options.hostName(),
      replaces: this.store.get(id) !== undefined,
      previousVersion: this.store.get(id)?.version ?? null,
    };
  }

  /**
   * The installed server this plan is (ADR-0078 §2: installed once per host). `same` → nothing
   * to install, the caller points at `mcp_use`; `update` → the plan pins another version of it,
   * and installing replaces that record.
   */
  installedMatch(plan: InstallPlan): InstalledMatch | null {
    for (const record of this.store.list()) {
      const kind = matchKind(record, plan);
      if (kind) return { kind, record };
    }
    return null;
  }

  /** The installed id an install of this plan uses: same source → same id (an update). */
  idFor(plan: InstallPlan): string {
    return this.installedMatch(plan)?.record.id ?? uniqueServerId(plan.name, this.store.ids());
  }

  async candidates(query: string, limit?: number): Promise<McpCandidate[]> {
    const plans = await this.sources.search(query, limit).catch((error: unknown) => {
      throw toManagerError(error);
    });
    return plans.map((plan) => ({
      registryName: plan.registryName ?? plan.name,
      description: plan.description,
      verified: plan.verified,
      card: this.card(plan, this.idFor(plan)),
    }));
  }

  async resolve(input: string): Promise<InstallPlan> {
    return this.sources.resolve(input).catch((error: unknown) => {
      throw toManagerError(error);
    });
  }

  propose(plan: InstallPlan): Proposal {
    const now = Date.now();
    for (const [token, proposal] of this.proposals)
      if (proposal.expiresAt < now) this.proposals.delete(token);
    const id = this.idFor(plan);
    const proposal: Proposal = {
      token: randomBytes(16).toString("hex"),
      id,
      plan,
      card: this.card(plan, id),
      expiresAt: now + PROPOSAL_TTL_MS,
    };
    this.proposals.set(proposal.token, proposal);
    return proposal;
  }

  cancelProposal(token: string): void {
    this.proposals.delete(token);
  }

  async confirm(token: string): Promise<McpServerSummary> {
    const proposal = this.proposals.get(token);
    this.proposals.delete(token);
    if (!proposal || proposal.expiresAt < Date.now())
      throw new McpManagerError("This install card expired; resolve it again", "not_found");
    return this.install(proposal.plan, proposal.id);
  }

  /** Writes the record (pinned) and starts the server once (initialize + tools/list). */
  async install(plan: InstallPlan, id = this.idFor(plan)): Promise<McpServerSummary> {
    if (!isValidServerId(id)) throw new McpManagerError(`Invalid id ${id}`, "invalid_input");
    if (plan.launch.transport === "remote" && !isAllowedRemoteUrl(plan.launch.url))
      throw new McpManagerError("Remote servers must use HTTPS", "invalid_input");
    const previous = this.store.get(id);
    if (previous) await this.connections.get(id)?.stop();
    this.connections.delete(id);
    const record: ServerRecord = {
      id,
      name: plan.name,
      publisher: plan.publisher,
      sourceUrl: plan.sourceUrl,
      sourceKind: plan.sourceKind,
      official: plan.official,
      registryName: plan.registryName,
      version: plan.version,
      launch: plan.launch,
      fields: plan.fields,
      authKind: initialAuthKind(previous, plan),
      description: plan.description,
      autoUseWhen: buildUseWhen(plan.description, null, []),
      userUseWhen: previous?.userUseWhen ?? null,
      tools: previous?.tools ?? [],
      instructions: previous?.instructions ?? null,
      installedAt_ms: Date.now(),
    };
    await this.store.put(record);
    this.logger.info({ mcpServer: id, transport: record.launch.transport }, "MCP server installed");
    await this.refreshAuth(id);
    await this.tryStart(id);
    return this.summary(this.requireRecord(id));
  }

  /** Starts once and reports the outcome in the status; never throws. */
  async tryStart(id: string): Promise<void> {
    try {
      await this.connection(id).ensure();
    } catch (error) {
      if (!(error instanceof NeedsSignInError))
        this.logger.warn(
          { mcpServer: id, err: this.secrets.redact(errorText(error)) },
          "MCP server start failed",
        );
    }
    await this.refreshAuth(id);
  }

  async restart(id: string): Promise<McpServerSummary> {
    this.requireRecord(id);
    await this.connection(id).stop();
    await this.tryStart(id);
    return this.summary(this.requireRecord(id));
  }

  /** Stop the process, delete its secrets, drop it from every agent (next turn). */
  async remove(id: string): Promise<void> {
    const record = this.requireRecord(id);
    for (const [flowId, flow] of this.flows)
      if (flow.serverId === id) {
        flow.cancel();
        this.flows.delete(flowId);
      }
    await this.connections.get(id)?.stop();
    this.connections.delete(id);
    await this.secrets.deleteAll(
      id,
      record.fields.map((field) => field.name),
    );
    const agents = this.store.agentsUsing(id);
    await this.store.remove(id);
    this.auth.delete(id);
    await rm(this.store.serverDir(id), { recursive: true, force: true }).catch(() => undefined);
    this.logger.info({ mcpServer: id }, "MCP server removed");
    this.emitChange();
    for (const agentId of agents) this.emitAgent(agentId);
  }

  async disconnect(id: string): Promise<McpServerSummary> {
    const record = this.requireRecord(id);
    await this.connections.get(id)?.stop();
    await this.secrets.deleteOAuth(id);
    for (const field of record.fields) await this.secrets.setValue(id, field.name, "");
    await this.refreshAuth(id);
    return this.summary(record);
  }

  // ── sign-in ──

  async saveValues(
    id: string,
    values: Record<string, string>,
    agentId: string | null,
  ): Promise<McpServerSummary> {
    const record = this.requireRecord(id);
    const known = new Set(record.fields.map((field) => field.name));
    for (const [name, value] of Object.entries(values)) {
      if (!known.has(name))
        throw new McpManagerError(`${record.name} has no field ${name}`, "invalid_input");
      await this.secrets.setValue(id, name, value);
    }
    await this.connections.get(id)?.stop();
    await this.refreshAuth(id);
    if (this.auth.get(id)?.connected) await this.verifyConnected(id, agentId);
    return this.summary(this.requireRecord(id));
  }

  async startConnect(id: string, redirect: string, agentId: string | null): Promise<OAuthFlow> {
    const record = this.requireRecord(id);
    if (record.launch.transport !== "remote")
      throw new McpManagerError(
        `${record.name} signs in with values, not a browser`,
        "uses_api_key",
      );
    if (record.authKind !== "oauth") {
      if (record.fields.length)
        throw new McpManagerError(`${record.name} signs in with an API key`, "uses_api_key");
      // Not known yet: a start learns it from the first 401.
      await this.tryStart(id);
      if (this.requireRecord(id).authKind !== "oauth")
        throw new McpManagerError(`${record.name} does not need sign-in`, "no_sign_in");
    }
    if (redirect !== "loopback" && redirect !== "deep_link")
      throw new McpManagerError("redirect must be loopback or deep_link", "invalid_input");
    for (const [flowId, flow] of this.flows)
      if (flow.serverId === id) {
        flow.cancel();
        this.flows.delete(flowId);
      }
    const launch = this.requireRecord(id).launch;
    if (launch.transport !== "remote")
      throw new McpManagerError("Not a remote server", "invalid_input");
    let flow: OAuthFlow;
    try {
      flow = await startOAuthFlow({
        serverId: id,
        serverUrl: launch.url,
        redirect,
        relayBaseUrl: this.options.relayBaseUrl(),
        stored: await this.secrets.json<StoredClient>(id, "oauth.client"),
        agentId,
        fetchFn: this.options.fetchFn,
        timeoutMs: this.options.flowTimeoutMs,
      });
    } catch (error) {
      const message = this.secrets.redact(errorText(error));
      this.connection(id).log("event", `Sign-in could not start: ${message}`);
      throw new McpManagerError(
        `${record.name} sign-in could not start: ${message}`,
        "oauth_error",
      );
    }
    this.flows.set(flow.flowId, flow);
    this.connection(id).log("event", `Sign-in started (${flow.redirectKind})`);
    // Saving the tokens or checking the server can fail after the browser came back; that is a
    // failed sign-in for whoever waits, not a rejection nobody handles.
    const finished = flow.result
      .then((outcome) => this.finishFlow(flow, outcome))
      .catch((error: unknown) => this.failFlow(flow, error));
    this.finished.set(flow.flowId, finished);
    this.track(finished);
    void finished.finally(() => {
      setTimeout(() => this.finished.delete(flow.flowId), 60_000).unref?.();
    });
    return flow;
  }

  private failFlow(flow: OAuthFlow, error: unknown): FinishResult {
    const id = flow.serverId;
    const message = this.secrets.redact(errorText(error));
    this.logger.warn({ mcpServer: id, err: message }, "MCP sign-in could not finish");
    const result: FinishResult = { ok: false, reason: "error", error: message, toolCount: null };
    for (const listener of this.finishListeners) listener({ flowId: flow.flowId, id, ...result });
    return result;
  }

  private async finishFlow(
    flow: OAuthFlow,
    outcome: Awaited<OAuthFlow["result"]>,
  ): Promise<FinishResult> {
    this.flows.delete(flow.flowId);
    const id = flow.serverId;
    if (!this.store.get(id) || !this.running)
      return { ok: false, reason: "cancelled", error: "The server was removed", toolCount: null };
    let toolCount: number | null = null;
    let ok = outcome.ok;
    let reason: string | null = outcome.ok ? null : outcome.reason;
    let error: string | null = outcome.ok ? null : outcome.error;
    if (outcome.ok) {
      await this.secrets.setJson(id, "oauth.client", outcome.client);
      await this.secrets.setJson(id, "oauth.tokens", outcome.tokens);
      await this.store.update(id, { authKind: "oauth" });
      await this.refreshAuth(id);
      const verified = await this.verifyConnected(id, flow.agentId);
      ok = verified.ok;
      toolCount = verified.toolCount;
      if (!verified.ok) {
        reason = "error";
        error = verified.error;
      }
    }
    this.connection(id).log("event", ok ? "Signed in" : `Sign-in ended: ${reason}`);
    for (const listener of this.finishListeners)
      listener({ flowId: flow.flowId, id, ok, reason, error, toolCount });
    return { ok, reason, error, toolCount };
  }

  /**
   * Post-connect check (initialize + tools/list), then the "connected" row and a system note to
   * the agent that asked, so it continues its unfinished work.
   */
  async verifyConnected(
    id: string,
    agentId: string | null,
  ): Promise<{ ok: true; toolCount: number } | { ok: false; toolCount: null; error: string }> {
    const record = this.requireRecord(id);
    try {
      const listed = await this.connection(id).check();
      await this.setTools(id, listed.tools, listed.instructions);
      const toolCount = listed.tools.length;
      if (agentId && this.hooks?.agentExists(agentId)) {
        if (!this.store.using(agentId).includes(id)) await this.use(agentId, id);
        await this.hooks.appendTimeline(
          agentId,
          "mcp_manager.connected",
          `mcp-connected-${id}-${Date.now()}`,
          {
            mcpId: id,
            name: record.name,
            toolCount,
          },
        );
        await this.hooks
          .promptAgent(
            agentId,
            `${record.name} MCP is connected (${toolCount} tools). Continue the task that needed it: call its tools with mcp_call("${id}", tool, arguments) now; from your next turn they are also real tools named mcp__${id}__<tool>.`,
          )
          .catch((promptError: unknown) =>
            this.logger.warn({ err: promptError, agentId }, "MCP connected note was not delivered"),
          );
      }
      return { ok: true, toolCount };
    } catch (error) {
      return { ok: false, toolCount: null, error: this.secrets.redact(errorText(error)) };
    }
  }

  async completeConnect(input: {
    state: string;
    code?: string | undefined;
    error?: string | undefined;
    errorDescription?: string | undefined;
  }): Promise<McpServerSummary> {
    const flow = [...this.flows.values()].find((candidate) => candidate.state === input.state);
    if (!flow)
      throw new McpManagerError("This sign-in expired or was not started here", "flow_not_found");
    const finished = this.finished.get(flow.flowId);
    await flow.complete(input);
    const result = await finished;
    const record = this.requireRecord(flow.serverId);
    if (!result?.ok)
      throw new McpManagerError(
        result?.error ?? "Sign-in did not finish",
        result?.reason === "timeout" || result?.reason === "cancelled"
          ? result.reason
          : "oauth_error",
      );
    return this.summary(record);
  }

  cancelConnect(flowId: string): void {
    this.flows.get(flowId)?.cancel();
  }

  /** Agent `mcp_connect`: the Connect card in its chat. */
  async requestConnect(agentId: string, id: string): Promise<McpServerSummary> {
    const record = this.requireRecord(id);
    if (this.hooks?.agentExists(agentId)) {
      const kind =
        this.authKind(record) === "oauth" ||
        (record.launch.transport === "remote" && record.fields.length === 0)
          ? "oauth"
          : "api_key";
      await this.hooks.appendTimeline(
        agentId,
        "mcp_manager.connect",
        `mcp-connect-${id}-${Date.now()}`,
        {
          mcpId: id,
          name: record.name,
          auth: kind,
          ...(kind === "api_key" ? { fields: this.authFields(record) } : {}),
        },
      );
    }
    return this.summary(record);
  }

  // ── per agent ──

  using(agentId: string): string[] {
    return this.store.using(agentId);
  }

  async use(agentId: string, id: string): Promise<string[]> {
    this.requireRecord(id);
    const ids = this.store.using(agentId);
    if (!ids.includes(id)) {
      await this.store.setUsing(agentId, [...ids, id]);
      this.emitAgent(agentId);
      this.emitChange();
    }
    return this.store.using(agentId);
  }

  async stopUsing(agentId: string, id: string): Promise<string[]> {
    const ids = this.store.using(agentId);
    if (ids.includes(id)) {
      await this.store.setUsing(
        agentId,
        ids.filter((entry) => entry !== id),
      );
      this.emitAgent(agentId);
      this.emitChange();
    }
    return this.store.using(agentId);
  }

  /** Changes whenever this agent's real MCP tools change (catalog cache key). */
  toolsVersion(agentId: string | null): string {
    if (!agentId) return "";
    const builtin = this.agentPluginServers()
      .map(
        (server) =>
          `${server.id}=${server
            .tools()
            .map((tool) => tool.name)
            .join(",")}`,
      )
      .join(";");
    const installed = this.store
      .using(agentId)
      .map((id) => {
        const record = this.store.get(id);
        return `${id}=${record ? record.tools.map((tool) => tool.name).join(",") : ""}`;
      })
      .join(";");
    // Unchanged for hosts without built-in servers, so their catalogs keep their cache key.
    return builtin ? `${builtin}|${installed}` : installed;
  }

  // ── tool calls ──

  async callTool(id: string, tool: string, args: Record<string, unknown>, signal?: AbortSignal) {
    const record = this.requireRecord(id);
    try {
      return await this.connection(id).callTool(tool, args, signal);
    } catch (error) {
      if (error instanceof NeedsSignInError) {
        await this.refreshAuth(id);
        throw new McpManagerError(error.message, "needs_sign_in");
      }
      if (error instanceof StartFailedError)
        throw new McpManagerError(error.message, "start_failed");
      throw new McpManagerError(
        `${record.name} ${tool} failed: ${this.secrets.redact(errorText(error))}`,
        "tool_error",
      );
    }
  }
}

function matchKind(record: ServerRecord, plan: InstallPlan): InstalledMatch["kind"] | null {
  const byVersion = (): InstalledMatch["kind"] =>
    plan.version && record.version && plan.version !== record.version ? "update" : "same";
  if (plan.registryName && record.registryName === plan.registryName) return byVersion();
  const a = record.launch;
  const b = plan.launch;
  if (a.transport === "remote" && b.transport === "remote")
    return normalizeServerUrl(a.url) === normalizeServerUrl(b.url) ? byVersion() : null;
  if (a.transport !== "stdio" || b.transport !== "stdio") return null;
  const installed = packageOf(a);
  const wanted = packageOf(b);
  if (installed && wanted && installed.kind === wanted.kind && installed.name === wanted.name)
    return installed.version === wanted.version ? "same" : "update";
  return a.command === b.command && sameWords(a.args, b.args) ? "same" : null;
}

function sameWords(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((word, index) => word === b[index]);
}

/** Host lowercased, default port, fragment and trailing slash dropped. */
export function normalizeServerUrl(text: string): string {
  try {
    const url = new URL(text);
    url.hash = "";
    url.pathname = url.pathname.replace(/\/+$/u, "");
    return url.toString().replace(/\/(\?|$)/u, "$1");
  } catch {
    return text.trim();
  }
}

/** The pinned package a stdio launch runs: `npx pkg@1`, `uvx pkg==1`, `docker run image:tag`. */
export function packageOf(
  launch: Extract<LaunchSpec, { transport: "stdio" }>,
): { kind: "npm" | "pypi" | "oci"; name: string; version: string | null } | null {
  const words = launch.args.filter((arg) => !arg.startsWith("-"));
  if (launch.command === "npx" || launch.command === "bunx") {
    const spec = words[0];
    if (!spec) return null;
    const at = spec.lastIndexOf("@");
    return at > 0
      ? { kind: "npm", name: spec.slice(0, at), version: spec.slice(at + 1) }
      : { kind: "npm", name: spec, version: null };
  }
  if (launch.command === "uvx") {
    const spec = words[0];
    if (!spec) return null;
    const [name, version] = spec.split("==");
    return { kind: "pypi", name: name!, version: version ?? null };
  }
  if (launch.command === "docker") {
    // Volumes (`/a:/b`) and env pairs (`A=b`) also carry a colon; the image does not start a path.
    const image = words.find(
      (word) =>
        word !== "run" && /[:@]/u.test(word) && !/^[/.~]/u.test(word) && !word.includes("="),
    );
    if (!image) return null;
    const at = image.indexOf("@");
    if (at > 0) return { kind: "oci", name: image.slice(0, at), version: image.slice(at + 1) };
    const colon = image.lastIndexOf(":");
    return { kind: "oci", name: image.slice(0, colon), version: image.slice(colon + 1) };
  }
  return null;
}

function initialAuthKind(
  previous: ServerRecord | undefined,
  plan: InstallPlan,
): ServerRecord["authKind"] {
  if (previous?.authKind === "oauth") return "oauth";
  return plan.fields.length ? "api_key" : "none";
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function toManagerError(error: unknown): McpManagerError {
  if (error instanceof McpManagerError) return error;
  if (error instanceof InstallSourceError) return new McpManagerError(error.message, error.code);
  return new McpManagerError(errorText(error), "registry_error");
}

function oneLine(text: string): string {
  return text.replace(/\s+/gu, " ").trim();
}

export function readUseWhen(record: ServerRecord): string {
  return record.userUseWhen ?? record.autoUseWhen;
}

/** From the registry description, the server's instructions and its tool names; no model call. */
export function buildUseWhen(
  description: string | null,
  instructions: string | null,
  tools: readonly CachedTool[],
): string {
  const firstSentence = (text: string | null) => {
    if (!text) return "";
    const line = oneLine(text);
    const end = line.search(/[.!?](\s|$)/u);
    return end > 0 ? line.slice(0, end) : line;
  };
  const base = firstSentence(description) || firstSentence(instructions);
  const names = tools.slice(0, 5).map((tool) => tool.name);
  const toolText = names.length
    ? `tools: ${names.join(", ")}${tools.length > names.length ? ", …" : ""}`
    : "";
  const text = [base, toolText].filter(Boolean).join(" — ");
  return (text || "No description yet").slice(0, USE_WHEN_MAX);
}
