import { createHmac, randomBytes, randomUUID } from "node:crypto";
import {
  BrowserAutomationExecuteRequestSchema,
  BrowserAutomationExecuteResponseSchema,
  type BrowserAutomationCommand,
  type BrowserAutomationCommandName,
  type BrowserAutomationExecuteRequest,
  type BrowserAutomationExecuteResponse,
} from "@jagentdesk/protocol/browser-automation/rpc-schemas";
import {
  browserToolsFailure,
  type BrowserHostTarget,
  type BrowserToolsResponsePayload,
} from "./errors.js";

export interface BrowserHostClient {
  id: string;
  hostKind: string;
  label?: string;
  instanceId?: string;
  supportedCommands: readonly BrowserAutomationCommandName[];
  sendBrowserAutomationRequest(request: BrowserAutomationExecuteRequest): void | Promise<void>;
}

export interface BrowserToolsExecuteInput {
  command: BrowserAutomationCommand;
  agentId?: string;
  cwd?: string;
  workspaceId?: string;
  requestId?: string;
  timeoutMs?: number;
  browserHostId?: string;
}

interface PendingBrowserToolsRequest {
  host: RegisteredBrowserHost;
  rememberAffinity: boolean;
  agentId?: string;
  workspaceId?: string;
  timeout: ReturnType<typeof setTimeout>;
  resolve: (payload: BrowserToolsResponsePayload) => void;
}

interface RegisteredBrowserHost {
  client: BrowserHostClient;
  target: BrowserHostTarget;
  registeredAt: number;
  supportedCommands: ReadonlySet<BrowserAutomationCommandName>;
}

type HostSelection =
  | { ok: true; value: RegisteredBrowserHost }
  | { ok: false; payload: BrowserToolsResponsePayload };

export interface BrowserToolsBrokerOptions {
  defaultTimeoutMs?: number;
  createRequestId?: () => string;
  now?: () => number;
}

/**
 * A tab an agent opened, remembered by the daemon so every client can list it (spec 04 §27f,
 * ADR-0071). It outlives its desktop: with the app closed the tab is listed as unavailable.
 */
export interface AgentBrowserTabRecord {
  browserId: string;
  agentId: string;
  workspaceId?: string;
  url: string;
  title: string;
  isLoading?: boolean;
  browserHostId: string;
  device: string;
  openedAt: number;
}

export interface AgentBrowserTab extends Omit<AgentBrowserTabRecord, "browserHostId"> {
  available: boolean;
  live: boolean;
}

/** Local files agents open are served over loopback; this maps such a URL back to its file. */
export interface BrowserLocalFiles {
  resolveUrl(url: string): Promise<string | null>;
  /** The loopback URL that serves an absolute .html/.htm/.svg/.pdf file to the in-app browser. */
  shareFile(filePath: string): Promise<{ url: string } | { error: string }>;
}

const MAX_AGENT_TABS = 500;
const AGENT_TABS_REFRESH_TIMEOUT_MS = 4_000;

// A busy host can take tens of seconds to attach a new guest webContents and
// register it; keep the per-command ceiling generous so browser_new_tab does not
// fail spuriously under load (it still resolves as soon as the host responds).
const DEFAULT_BROWSER_TOOLS_TIMEOUT_MS = 90_000;

export class BrowserToolsBroker {
  private readonly defaultTimeoutMs: number;
  private readonly createRequestId: () => string;
  private readonly clients = new Map<string, RegisteredBrowserHost>();
  private readonly pending = new Map<string, PendingBrowserToolsRequest>();
  private readonly browserHostByBrowserId = new Map<string, string>();
  private readonly hostIdKey = randomBytes(32);
  private registrationSequence = 0;
  private readonly agentTabs = new Map<string, AgentBrowserTabRecord>();
  private readonly agentTabsListeners = new Set<(agentIds: string[]) => void>();
  private readonly hostGoneListeners = new Set<(browserHostId: string) => void>();
  private localFiles: BrowserLocalFiles | null = null;
  private readonly now: () => number;

  public constructor(options: BrowserToolsBrokerOptions) {
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? DEFAULT_BROWSER_TOOLS_TIMEOUT_MS;
    this.createRequestId = options.createRequestId ?? (() => `browser_${randomUUID()}`);
    this.now = options.now ?? Date.now;
  }

  public setLocalFiles(localFiles: BrowserLocalFiles | null): void {
    this.localFiles = localFiles;
  }

  public async shareLocalFile(filePath: string): Promise<{ url: string } | { error: string }> {
    if (!this.localFiles) return { error: "This host cannot open local files in its browser." };
    return this.localFiles.shareFile(filePath);
  }

  /** Called with the agents whose tab list changed. */
  public onAgentTabsChanged(listener: (agentIds: string[]) => void): () => void {
    this.agentTabsListeners.add(listener);
    return () => this.agentTabsListeners.delete(listener);
  }

  /** Called when a browser host disconnects. */
  public onHostGone(listener: (browserHostId: string) => void): () => void {
    this.hostGoneListeners.add(listener);
    return () => this.hostGoneListeners.delete(listener);
  }

  /** The tabs an agent opened, newest last, each with whether a connected desktop holds it. */
  public async listAgentTabs(
    agentId: string,
  ): Promise<Array<AgentBrowserTab & { filePath?: string }>> {
    const records = [...this.agentTabs.values()].filter((record) => record.agentId === agentId);
    return Promise.all(
      records.map(async (record) => {
        const host = this.clients.get(record.browserHostId);
        const filePath = await this.localFiles?.resolveUrl(record.url);
        const tab: AgentBrowserTab & { filePath?: string } = {
          browserId: record.browserId,
          agentId: record.agentId,
          url: record.url,
          title: record.title,
          device: record.device,
          openedAt: record.openedAt,
          available: host !== undefined,
          live: host?.supportedCommands.has("view_screencast") === true,
        };
        if (record.workspaceId) tab.workspaceId = record.workspaceId;
        if (record.isLoading !== undefined) tab.isLoading = record.isLoading;
        if (filePath) tab.filePath = filePath;
        return tab;
      }),
    );
  }

  public getAgentTab(browserId: string): AgentBrowserTabRecord | null {
    return this.agentTabs.get(browserId) ?? null;
  }

  /** The connection id of the desktop holding a tab, or null when none does. */
  public getTabHostClientId(browserId: string): string | null {
    const browserHostId =
      this.agentTabs.get(browserId)?.browserHostId ?? this.browserHostByBrowserId.get(browserId);
    return browserHostId ? (this.clients.get(browserHostId)?.client.id ?? null) : null;
  }

  public getTabHostId(browserId: string): string | null {
    const browserHostId =
      this.agentTabs.get(browserId)?.browserHostId ?? this.browserHostByBrowserId.get(browserId);
    return browserHostId && this.clients.has(browserHostId) ? browserHostId : null;
  }

  /**
   * Asks every connected desktop for its tabs and reconciles the agent tabs it holds: titles and
   * URLs catch up, tabs the user closed in the app drop out. A desktop that does not answer in
   * time keeps its tabs as they were.
   */
  public async refreshAgentTabs(): Promise<void> {
    const hosts = [...this.clients.values()].filter((host) =>
      host.supportedCommands.has("list_tabs"),
    );
    const changed = new Set<string>();
    await Promise.all(
      hosts.map(async (host) => {
        if (
          ![...this.agentTabs.values()].some((r) => r.browserHostId === host.target.browserHostId)
        )
          return;
        const payload = await this.sendRequest({
          host,
          request: {
            type: "browser.automation.execute.request",
            requestId: `agent-tabs:${this.createRequestId()}`,
            command: { command: "list_tabs", args: {} },
          },
          rememberAffinity: false,
          timeoutMs: AGENT_TABS_REFRESH_TIMEOUT_MS,
        });
        if (!payload.ok || payload.result.command !== "list_tabs") return;
        if (this.clients.get(host.target.browserHostId) !== host) return;
        const live = new Map(payload.result.tabs.map((tab) => [tab.browserId, tab]));
        for (const record of this.agentTabs.values()) {
          if (record.browserHostId !== host.target.browserHostId) continue;
          const tab = live.get(record.browserId);
          if (!tab) {
            this.agentTabs.delete(record.browserId);
            changed.add(record.agentId);
            continue;
          }
          if (
            tab.url !== record.url ||
            tab.title !== record.title ||
            tab.isLoading !== record.isLoading
          ) {
            record.url = tab.url;
            record.title = tab.title;
            record.isLoading = tab.isLoading;
            changed.add(record.agentId);
          }
        }
      }),
    );
    this.emitAgentTabsChanged([...changed]);
  }

  private recordAgentTab(record: AgentBrowserTabRecord): void {
    this.agentTabs.delete(record.browserId);
    this.agentTabs.set(record.browserId, record);
    if (this.agentTabs.size > MAX_AGENT_TABS) {
      const oldest = this.agentTabs.keys().next().value;
      if (oldest !== undefined) this.agentTabs.delete(oldest);
    }
    this.emitAgentTabsChanged([record.agentId]);
  }

  private forgetAgentTab(browserId: string): void {
    const record = this.agentTabs.get(browserId);
    if (!record) return;
    this.agentTabs.delete(browserId);
    this.emitAgentTabsChanged([record.agentId]);
  }

  private agentsOnHost(browserHostId: string): string[] {
    const agentIds = new Set<string>();
    for (const record of this.agentTabs.values()) {
      if (record.browserHostId === browserHostId) agentIds.add(record.agentId);
    }
    return [...agentIds];
  }

  private emitAgentTabsChanged(agentIds: string[]): void {
    if (agentIds.length === 0) return;
    for (const listener of this.agentTabsListeners) listener(agentIds);
  }

  public registerClient(client: BrowserHostClient): () => void {
    // The discovery ID must not allow another connection to claim this window.
    const browserHostId = createHmac("sha256", this.hostIdKey)
      .update(client.instanceId ? `instance:${client.instanceId}` : `connection:${client.id}`)
      .digest("hex");
    this.unregisterHost(browserHostId);
    const registeredAt = ++this.registrationSequence;
    const label = client.label?.trim() || `${client.hostKind} · Connection ${registeredAt}`;
    const supportedCommands = new Set(client.supportedCommands);
    this.clients.set(browserHostId, {
      client,
      target: Object.freeze({
        browserHostId,
        label,
        canOpenTabs: supportedCommands.has("new_tab"),
      }),
      registeredAt,
      supportedCommands,
    });
    this.emitAgentTabsChanged(this.agentsOnHost(browserHostId));
    return () => this.unregisterHost(browserHostId, registeredAt);
  }

  private unregisterHost(browserHostId: string, registeredAt?: number): void {
    const current = this.clients.get(browserHostId);
    if (!current || (registeredAt !== undefined && current.registeredAt !== registeredAt)) {
      return;
    }
    this.clients.delete(browserHostId);
    for (const listener of this.hostGoneListeners) listener(browserHostId);
    this.emitAgentTabsChanged(this.agentsOnHost(browserHostId));

    for (const [requestId, pending] of this.pending) {
      if (pending.host !== current) continue;
      this.pending.delete(requestId);
      clearTimeout(pending.timeout);
      pending.resolve(
        browserToolsFailure({
          requestId,
          code: "browser_no_host",
          message: "The browser automation host disconnected before responding.",
          retryable: true,
        }),
      );
    }
  }

  public getPendingRequestCount(): number {
    return this.pending.size;
  }

  public getRegisteredClientCount(): number {
    return this.clients.size;
  }

  public listBrowserHosts(): BrowserHostTarget[] {
    return Array.from(this.clients.values(), ({ target }) => target);
  }

  public async execute(input: BrowserToolsExecuteInput): Promise<BrowserToolsResponsePayload> {
    const requestId = input.requestId ?? this.createRequestId();

    const request = BrowserAutomationExecuteRequestSchema.safeParse({
      type: "browser.automation.execute.request",
      requestId,
      ...(input.agentId ? { agentId: input.agentId } : {}),
      ...(input.cwd ? { cwd: input.cwd } : {}),
      ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
      command: input.command,
    });

    if (!request.success) {
      return browserToolsFailure({
        requestId,
        code: "browser_unknown_error",
        message: formatBrowserAutomationValidationError(request.error.issues[0]?.message),
      });
    }

    if (request.data.command.command === "list_tabs") {
      return this.executeListTabs({
        request: request.data,
        timeoutMs: input.timeoutMs ?? this.defaultTimeoutMs,
      });
    }

    const command = request.data.command;
    const host =
      command.command === "new_tab"
        ? this.selectHostForNewTab(requestId, input.browserHostId)
        : this.selectHostForTab(command.args.browserId, requestId);
    if (!host.ok) {
      return host.payload;
    }

    const unsupported = this.unsupportedCommandFailure({
      host: host.value,
      commandName: request.data.command.command,
      requestId,
    });
    if (unsupported) {
      return unsupported;
    }

    return this.sendRequest({
      host: host.value,
      request: request.data,
      timeoutMs: input.timeoutMs ?? this.defaultTimeoutMs,
    });
  }

  public receiveResponse(
    response: BrowserAutomationExecuteResponse,
    clientIds?: readonly string[],
  ): boolean {
    const parsed = BrowserAutomationExecuteResponseSchema.safeParse(response);
    if (!parsed.success) {
      const requestId = getBrowserAutomationResponseRequestId(response);
      if (!requestId) {
        return false;
      }

      const pending = this.pending.get(requestId);
      if (!pending || (clientIds && !clientIds.includes(pending.host.client.id))) {
        return false;
      }

      this.pending.delete(requestId);
      clearTimeout(pending.timeout);
      pending.resolve(
        browserToolsFailure({
          requestId,
          code: "browser_unknown_error",
          message: formatBrowserAutomationResponseValidationError(parsed.error.issues[0]?.message),
        }),
      );
      return true;
    }

    const pending = this.pending.get(parsed.data.payload.requestId);
    if (!pending || (clientIds && !clientIds.includes(pending.host.client.id))) {
      return false;
    }

    this.pending.delete(parsed.data.payload.requestId);
    clearTimeout(pending.timeout);
    if (pending.rememberAffinity && parsed.data.payload.ok) {
      this.rememberBrowserHostForPayload(pending.host.target.browserHostId, parsed.data.payload);
      this.trackAgentTabs(pending, parsed.data.payload);
    }
    pending.resolve(attachBrowserHost(parsed.data.payload, pending.host.target));
    return true;
  }

  private async executeListTabs(params: {
    request: BrowserAutomationExecuteRequest;
    timeoutMs: number;
  }): Promise<BrowserToolsResponsePayload> {
    const hosts = Array.from(this.clients.values());
    if (hosts.length === 0) {
      return this.noBrowserHostFailure(params.request.requestId);
    }

    for (const host of hosts) {
      const unsupported = this.unsupportedCommandFailure({
        host,
        commandName: "list_tabs",
        requestId: params.request.requestId,
      });
      if (unsupported) {
        return unsupported;
      }
    }

    if (hosts.length === 1) {
      return this.sendRequest({
        host: hosts[0],
        request: params.request,
        timeoutMs: params.timeoutMs,
      });
    }

    const hostResponses = await Promise.all(
      hosts.map(async (host) => ({
        host,
        payload: await this.sendRequest({
          host,
          request: {
            ...params.request,
            requestId: `${params.request.requestId}:${host.client.id}`,
          },
          rememberAffinity: false,
          timeoutMs: params.timeoutMs,
        }),
      })),
    );

    const failed = hostResponses.find(({ payload }) => !payload.ok);
    if (failed) {
      return withBrowserToolsRequestId(failed.payload, params.request.requestId);
    }

    for (const { host, payload } of hostResponses) {
      if (payload.ok && this.clients.get(host.target.browserHostId) === host) {
        this.rememberBrowserHostForPayload(host.target.browserHostId, payload);
      }
    }

    return {
      requestId: params.request.requestId,
      ok: true,
      result: {
        command: "list_tabs",
        tabs: hostResponses.flatMap(({ payload }) =>
          payload.ok && payload.result.command === "list_tabs" ? payload.result.tabs : [],
        ),
      },
    };
  }

  private selectHostForNewTab(requestId: string, browserHostId: string | undefined): HostSelection {
    if (browserHostId !== undefined) {
      const host = this.clients.get(browserHostId);
      if (host) return { ok: true, value: host };
      return {
        ok: false,
        payload: browserToolsFailure({
          requestId,
          code: "browser_no_host",
          message:
            "The selected browser host is not connected. Call browser_list_hosts to choose a connected host.",
        }),
      };
    }

    if (this.clients.size === 0)
      return { ok: false, payload: this.noBrowserHostFailure(requestId) };
    const eligible = Array.from(this.clients.values()).filter(({ target }) => target.canOpenTabs);
    if (eligible.length === 1) return { ok: true, value: eligible[0] };
    if (eligible.length === 0) {
      return {
        ok: false,
        payload: browserToolsFailure({
          requestId,
          code: "browser_unsupported",
          message: "None of the connected browser hosts support opening tabs.",
        }),
      };
    }
    return {
      ok: false,
      payload: browserToolsFailure({
        requestId,
        code: "browser_host_ambiguous",
        message: "Choose a browser host and retry with its browserHostId.",
        browserHosts: eligible.map(({ target }) => target),
      }),
    };
  }

  private selectHostForTab(browserId: string, requestId: string): HostSelection {
    const browserHostId = this.browserHostByBrowserId.get(browserId);
    if (browserHostId) {
      const host = this.clients.get(browserHostId);
      return host
        ? { ok: true, value: host }
        : { ok: false, payload: this.strandedBrowserTabFailure({ requestId, browserId }) };
    }

    const firstHost = this.clients.values().next().value;
    if (!firstHost) {
      return { ok: false, payload: this.noBrowserHostFailure(requestId) };
    }
    if (this.clients.size === 1) return { ok: true, value: firstHost };

    return {
      ok: false,
      payload: browserToolsFailure({
        requestId,
        code: "browser_tab_not_found",
        message: `Browser tab ${browserId} is not associated with a connected browser automation host. Call browser_list_tabs and use one of the returned browserId values.`,
      }),
    };
  }

  private unsupportedCommandFailure(params: {
    host: RegisteredBrowserHost;
    commandName: BrowserAutomationCommandName;
    requestId: string;
  }): BrowserToolsResponsePayload | null {
    if (params.host.supportedCommands.has(params.commandName)) {
      return null;
    }
    return browserToolsFailure({
      requestId: params.requestId,
      code: "browser_unsupported",
      message: `Browser automation command "${params.commandName}" is not supported by the ${describeBrowserHost(params.host)}.`,
    });
  }

  private noBrowserHostFailure(requestId: string): BrowserToolsResponsePayload {
    return browserToolsFailure({
      requestId,
      code: "browser_no_host",
      message: "No browser automation host is connected.",
      retryable: true,
    });
  }

  private strandedBrowserTabFailure(params: {
    requestId: string;
    browserId: string;
  }): BrowserToolsResponsePayload {
    return browserToolsFailure({
      requestId: params.requestId,
      code: "browser_no_host",
      message: `The app hosting browser tab ${params.browserId} disconnected.`,
      retryable: true,
    });
  }

  private trackAgentTabs(
    pending: PendingBrowserToolsRequest,
    payload: Extract<BrowserAutomationExecuteResponse["payload"], { ok: true }>,
  ): void {
    const result = payload.result;
    if (result.command === "new_tab" && pending.agentId) {
      this.recordAgentTab({
        browserId: result.browserId,
        agentId: pending.agentId,
        workspaceId: result.workspaceId,
        url: result.url,
        title: "",
        browserHostId: pending.host.target.browserHostId,
        device: pending.host.target.label,
        openedAt: this.now(),
      });
      return;
    }
    if (result.command === "close_tab") {
      this.forgetAgentTab(result.browserId);
      return;
    }
    if (result.command === "navigate") {
      const record = this.agentTabs.get(result.browserId);
      if (record && record.url !== result.url) {
        record.url = result.url;
        this.emitAgentTabsChanged([record.agentId]);
      }
    }
  }

  private rememberBrowserHostForPayload(
    browserHostId: string,
    payload: Extract<BrowserAutomationExecuteResponse["payload"], { ok: true }>,
  ): void {
    if (payload.result.command === "list_tabs") {
      for (const tab of payload.result.tabs) {
        this.browserHostByBrowserId.set(tab.browserId, browserHostId);
      }
      return;
    }

    if (payload.result.command === "close_tab") {
      this.browserHostByBrowserId.delete(payload.result.browserId);
      return;
    }

    if ("browserId" in payload.result) {
      this.browserHostByBrowserId.set(payload.result.browserId, browserHostId);
    }
  }

  private sendRequest(params: {
    host: RegisteredBrowserHost;
    request: BrowserAutomationExecuteRequest;
    rememberAffinity?: boolean;
    timeoutMs: number;
  }): Promise<BrowserToolsResponsePayload> {
    const { host, request, timeoutMs } = params;
    const client = host.client;

    return new Promise<BrowserToolsResponsePayload>((resolve) => {
      const timeout = setTimeout(() => {
        if (!this.pending.delete(request.requestId)) {
          return;
        }
        resolve(
          browserToolsFailure({
            requestId: request.requestId,
            code: "browser_timeout",
            message: `Browser automation timed out after ${timeoutMs}ms.`,
            retryable: true,
          }),
        );
      }, timeoutMs);

      this.pending.set(request.requestId, {
        host,
        rememberAffinity: params.rememberAffinity ?? true,
        ...(request.agentId ? { agentId: request.agentId } : {}),
        ...(request.workspaceId ? { workspaceId: request.workspaceId } : {}),
        timeout,
        resolve,
      });

      try {
        Promise.resolve(client.sendBrowserAutomationRequest(request)).catch((error: unknown) => {
          resolveSendFailure({
            requestId: request.requestId,
            pending: this.pending,
            timeout,
            resolve,
            error,
          });
        });
      } catch (error) {
        resolveSendFailure({
          requestId: request.requestId,
          pending: this.pending,
          timeout,
          resolve,
          error,
        });
      }
    });
  }
}

function attachBrowserHost(
  payload: BrowserAutomationExecuteResponse["payload"],
  target: BrowserHostTarget,
): BrowserToolsResponsePayload {
  if (!payload.ok) return payload;
  const result = payload.result;
  if (result.command === "new_tab") {
    return { ...payload, result: { ...result, browserHost: target } };
  }
  if (result.command === "list_tabs") {
    const tabs = result.tabs.map((tab) => ({ ...tab, browserHost: target }));
    return { ...payload, result: { ...result, tabs } };
  }
  return { ...payload, result };
}

function describeBrowserHost(host: RegisteredBrowserHost): string {
  const hostKind = host.client.hostKind.trim();
  return hostKind || "browser host";
}

function withBrowserToolsRequestId(
  payload: BrowserToolsResponsePayload,
  requestId: string,
): BrowserToolsResponsePayload {
  return { ...payload, requestId } as BrowserToolsResponsePayload;
}

function resolveSendFailure(params: {
  requestId: string;
  pending: Map<string, PendingBrowserToolsRequest>;
  timeout: ReturnType<typeof setTimeout>;
  resolve: (payload: BrowserToolsResponsePayload) => void;
  error: unknown;
}): void {
  if (!params.pending.delete(params.requestId)) {
    return;
  }
  clearTimeout(params.timeout);
  params.resolve(
    browserToolsFailure({
      requestId: params.requestId,
      code: "browser_unknown_error",
      message: formatBrowserAutomationSendError(params.error),
    }),
  );
}

function formatBrowserAutomationValidationError(message: string | undefined): string {
  if (!message) {
    return "Browser automation request is invalid.";
  }
  return `Browser automation request is invalid: ${message}.`;
}

function formatBrowserAutomationResponseValidationError(message: string | undefined): string {
  if (!message) {
    return "Browser automation response is invalid.";
  }
  return `Browser automation response is invalid: ${message}.`;
}

function formatBrowserAutomationSendError(error: unknown): string {
  if (error instanceof Error && error.message) {
    return `Browser automation request failed to send: ${error.message}`;
  }
  return `Browser automation request failed to send: ${String(error)}`;
}

function getBrowserAutomationResponseRequestId(response: unknown): string | null {
  if (!isRecord(response)) {
    return null;
  }
  const payload = response.payload;
  if (!isRecord(payload) || typeof payload.requestId !== "string") {
    return null;
  }
  return payload.requestId;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
