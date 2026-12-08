import type { BrowserAutomationHostCapability } from "@jagentdesk/protocol/browser-automation/capabilities";
import { BROWSER_AUTOMATION_COMMAND_NAMES } from "@jagentdesk/protocol/browser-automation/rpc-schemas";
import type { SessionInboundMessage, SessionOutboundMessage } from "@jagentdesk/protocol/messages";
import type {
  BrowserScreencastEndedMessage,
  BrowserScreencastFrameMessage,
} from "@jagentdesk/protocol/browser-automation/agent-tabs";
import {
  getDesktopHost,
  type DesktopAutomationExecutionContext,
  type DesktopHostBridge,
} from "@/desktop/host";
import { syncFingerprintProfileNow } from "@/desktop/browser/fingerprint-profile-sync";
import {
  ensureResidentBrowserWebview as ensureResidentBrowserWebviewDefault,
  removeResidentBrowserWebview,
  resizeResidentBrowserWebview,
} from "@/desktop/browser/resident-webviews";
import {
  installBrowserProxyRendererBridge,
  prepareHostBrowserPartition as prepareHostBrowserPartitionDefault,
  readHostBrowserRouting as readHostBrowserRoutingDefault,
} from "@/desktop/browser/proxy";
import { installBrowserFocusGuardBridge } from "./focus-guard";
import { createWorkspaceBrowser, getBrowserRecord, useBrowserStore } from "@/desktop/browser/store";
import { useSessionStore } from "@/stores/session-store";
import { collectAllTabs, useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
import { buildWorkspaceTabPersistenceKey } from "@/workspace-tabs/model";
import { useBrowserActivityStore } from "@/desktop/browser/automation/activity-store";
import { isShownWorkspace, openWorkspaceInspector } from "@/desktop/browser/inspector";
import {
  holdBrowserTabAwake,
  installBrowserTabSleep,
  listSleepingBrowserTabs,
  setBrowserTabWatchCheck,
  wakeBrowserTab,
} from "@/desktop/browser/tab-sleep";

function readArgBrowserId(request: BrowserAutomationExecuteRequest): string | null {
  const args = request.command.args as Record<string, unknown> | undefined;
  return typeof args?.browserId === "string" ? args.browserId : null;
}

type BrowserAutomationExecuteRequest = Extract<
  SessionOutboundMessage,
  { type: "browser.automation.execute.request" }
>;
type BrowserAutomationExecuteResponse = Extract<
  SessionInboundMessage,
  { type: "browser.automation.execute.response" }
>;
type BrowserAutomationResponsePayload = BrowserAutomationExecuteResponse["payload"];
type BrowserAutomationFailurePayload = Extract<BrowserAutomationResponsePayload, { ok: false }>;
type BrowserAutomationErrorCode = BrowserAutomationFailurePayload["error"]["code"];

interface BrowserAutomationClient {
  on(
    type: "browser.automation.execute.request",
    handler: (message: BrowserAutomationExecuteRequest) => void,
  ): () => void;
  sendBrowserAutomationExecuteResponse(response: BrowserAutomationExecuteResponse): void;
  /** Spec 04 §27f: forwards a tab's live-view frames to the daemon that asked for them. */
  sendBrowserScreencastFrame?(frame: Omit<BrowserScreencastFrameMessage, "type">): boolean;
  sendBrowserScreencastEnded?(input: Omit<BrowserScreencastEndedMessage, "type">): void;
}

// Spec 04 §27f: main streams a tab's frames to this window; each goes to the daemon connection
// that started the live view. A window can be connected to several hosts.
const screencastClientsByBrowserId = new Map<string, BrowserAutomationClient>();
let screencastBridgeInstalled = false;

function installScreencastBridge(getHost: () => DesktopHostBridge | null): void {
  if (screencastBridgeInstalled) return;
  const on = getHost()?.events?.on;
  if (!on) return;
  screencastBridgeInstalled = true;
  void on("browser-screencast-frame", (payload) => {
    const frame = payload as Omit<BrowserScreencastFrameMessage, "type">;
    screencastClientsByBrowserId.get(frame.browserId)?.sendBrowserScreencastFrame?.(frame);
  });
  void on("browser-screencast-ended", (payload) => {
    const ended = payload as Omit<BrowserScreencastEndedMessage, "type">;
    const client = screencastClientsByBrowserId.get(ended.browserId);
    screencastClientsByBrowserId.delete(ended.browserId);
    client?.sendBrowserScreencastEnded?.(ended);
  });
}

function trackScreencastClient(
  request: BrowserAutomationExecuteRequest,
  client: BrowserAutomationClient,
): void {
  if (request.command.command !== "view_screencast") return;
  const { browserId, action } = request.command.args;
  if (action === "start") screencastClientsByBrowserId.set(browserId, client);
  else if (screencastClientsByBrowserId.get(browserId) === client)
    screencastClientsByBrowserId.delete(browserId);
}

function isViewerCommand(request: BrowserAutomationExecuteRequest): boolean {
  return request.command.command === "view_screencast" || request.command.command === "view_input";
}

export interface BrowserAutomationHandlerOptions {
  client: BrowserAutomationClient;
  serverId?: string;
  getHost?: () => DesktopHostBridge | null;
  ensureResidentBrowserWebview?: typeof ensureResidentBrowserWebviewDefault;
  readHostBrowserRouting?: typeof readHostBrowserRoutingDefault;
  prepareHostBrowserPartition?: typeof prepareHostBrowserPartitionDefault;
  registrationWaitTimeoutMs?: number;
  registrationPollIntervalMs?: number;
  /** Runs before a tab opens, e.g. to push the latest fingerprint profile to main. */
  beforeOpenTab?: () => Promise<void>;
}

export function mountBrowserAutomationHandler(
  options: BrowserAutomationHandlerOptions,
): () => void {
  installBrowserProxyRendererBridge();
  installBrowserFocusGuardBridge();
  const getHost = options.getHost ?? getDesktopHost;
  installScreencastBridge(getHost);
  // A tab someone watches on a phone stays awake (spec 47.1).
  setBrowserTabWatchCheck((browserId) => screencastClientsByBrowserId.has(browserId));
  installBrowserTabSleep();
  const activity = useBrowserActivityStore.getState();
  const unsubscribe = options.client.on("browser.automation.execute.request", (request) => {
    // A phone watching a tab is not an agent step: keep it out of the cockpit timeline.
    if (isViewerCommand(request)) {
      trackScreencastClient(request, options.client);
      void handleBrowserAutomationRequest({
        client: options.client,
        getHost,
        request,
        serverId: options.serverId,
        ensureResidentBrowserWebview:
          options.ensureResidentBrowserWebview ?? ensureResidentBrowserWebviewDefault,
        readHostBrowserRouting: options.readHostBrowserRouting ?? readHostBrowserRoutingDefault,
        prepareHostBrowserPartition:
          options.prepareHostBrowserPartition ?? prepareHostBrowserPartitionDefault,
      });
      return;
    }
    // Record every agent browser command as a live step for the cockpit timeline.
    const argBrowserId = readArgBrowserId(request);
    activity.begin({
      requestId: request.requestId,
      command: request.command.command,
      browserId: argBrowserId,
      agentId: request.agentId,
      args: request.command.args as Record<string, unknown> | undefined,
    });
    // Wrap the response send so we mark the step done/failed and resolve the
    // new_tab browserId from the result — without touching the branchy handler.
    const instrumentedClient: BrowserAutomationClient = {
      on: options.client.on.bind(options.client),
      sendBrowserAutomationExecuteResponse: (response) => {
        const payload = response.payload;
        const resultBrowserId =
          payload.ok && "browserId" in payload.result
            ? (payload.result.browserId as string)
            : argBrowserId;
        activity.finish({
          requestId: payload.requestId,
          ok: payload.ok,
          browserId: resultBrowserId,
          errorCode: payload.ok ? undefined : payload.error.code,
        });
        options.client.sendBrowserAutomationExecuteResponse(response);
      },
    };
    void handleBrowserAutomationRequest({
      client: instrumentedClient,
      getHost,
      request,
      serverId: options.serverId,
      ensureResidentBrowserWebview:
        options.ensureResidentBrowserWebview ?? ensureResidentBrowserWebviewDefault,
      ...(options.beforeOpenTab ? { beforeOpenTab: options.beforeOpenTab } : {}),
      readHostBrowserRouting: options.readHostBrowserRouting ?? readHostBrowserRoutingDefault,
      prepareHostBrowserPartition:
        options.prepareHostBrowserPartition ?? prepareHostBrowserPartitionDefault,
      ...(options.registrationWaitTimeoutMs !== undefined
        ? { registrationWaitTimeoutMs: options.registrationWaitTimeoutMs }
        : {}),
      ...(options.registrationPollIntervalMs !== undefined
        ? { registrationPollIntervalMs: options.registrationPollIntervalMs }
        : {}),
    });
  });
  return () => {
    unsubscribe();
    for (const [browserId, client] of screencastClientsByBrowserId) {
      if (client === options.client) screencastClientsByBrowserId.delete(browserId);
    }
  };
}

export function getDesktopBrowserHostRegistration(): BrowserAutomationHostCapability | null {
  const desktop = getDesktopHost();
  if (typeof desktop?.browser?.executeAutomationCommand !== "function") return null;
  return {
    hostKind: "desktop app",
    label: desktop.browserHostLabel,
    instanceId: desktop.browserHostInstanceId,
    supportedCommands: [...BROWSER_AUTOMATION_COMMAND_NAMES],
  };
}

export function mountBrowserAutomationDaemonClientHandler(
  client: unknown,
  options?: { serverId?: string },
): () => void {
  return mountBrowserAutomationHandler({
    client: client as BrowserAutomationClient,
    ...(options?.serverId ? { serverId: options.serverId } : {}),
    beforeOpenTab: () => syncFingerprintProfileNow(client as object),
  });
}

type BrowserAutomationRequestParams = Parameters<typeof runBrowserAutomationRequest>[0];

/** Commands that need the tab's page; closing, resizing or stopping a live view do not. */
function commandNeedsAwakeTab(request: BrowserAutomationExecuteRequest): boolean {
  const { command } = request;
  if (command.command === "close_tab" || command.command === "resize") return false;
  if (command.command === "view_screencast") return command.args.action === "start";
  return true;
}

/**
 * Spec 47.1: a sleeping tab keeps its id. `list_tabs` still lists it, and any command that needs
 * the page wakes it first and runs once the page has loaded again.
 */
async function handleBrowserAutomationRequest(params: BrowserAutomationRequestParams) {
  const { request } = params;
  if (request.command.command === "list_tabs") {
    await runBrowserAutomationRequest({
      ...params,
      client: withSleepingTabsListed(params.client, request),
    });
    return;
  }
  const browserId = readArgBrowserId(request);
  if (!browserId) {
    await runBrowserAutomationRequest(params);
    return;
  }
  const release = holdBrowserTabAwake(browserId);
  try {
    if (commandNeedsAwakeTab(request) && !(await wakeBrowserTab(browserId))) {
      params.client.sendBrowserAutomationExecuteResponse({
        type: "browser.automation.execute.response",
        payload: browserAutomationFailure({
          requestId: request.requestId,
          code: "browser_timeout",
          message: `Browser tab ${browserId} was asleep and did not load again in time. Try the command again.`,
          retryable: true,
        }),
      });
      return;
    }
    await runBrowserAutomationRequest(params);
  } finally {
    release();
  }
}

function withSleepingTabsListed(
  client: BrowserAutomationClient,
  request: BrowserAutomationExecuteRequest,
): BrowserAutomationClient {
  return {
    on: client.on.bind(client),
    sendBrowserAutomationExecuteResponse: (response) => {
      const payload = response.payload;
      if (!payload.ok || payload.result.command !== "list_tabs") {
        client.sendBrowserAutomationExecuteResponse(response);
        return;
      }
      const listed = new Set(payload.result.tabs.map((tab) => tab.browserId));
      const sleeping = listSleepingBrowserTabs()
        .filter((tab) => !listed.has(tab.browserId))
        .filter((tab) => !request.workspaceId || tab.workspaceId === request.workspaceId)
        .map((tab) => ({
          browserId: tab.browserId,
          workspaceId: tab.workspaceId,
          url: tab.url,
          title: tab.title,
          isActive: false,
          isLoading: false,
        }));
      client.sendBrowserAutomationExecuteResponse({
        ...response,
        payload: {
          ...payload,
          result: { ...payload.result, tabs: [...payload.result.tabs, ...sleeping] },
        },
      });
    },
  };
}

async function runBrowserAutomationRequest(params: {
  client: BrowserAutomationHandlerOptions["client"];
  getHost: () => DesktopHostBridge | null;
  request: BrowserAutomationExecuteRequest;
  serverId?: string;
  ensureResidentBrowserWebview: typeof ensureResidentBrowserWebviewDefault;
  readHostBrowserRouting: typeof readHostBrowserRoutingDefault;
  prepareHostBrowserPartition: typeof prepareHostBrowserPartitionDefault;
  registrationWaitTimeoutMs?: number;
  registrationPollIntervalMs?: number;
  beforeOpenTab?: () => Promise<void>;
}): Promise<void> {
  const {
    client,
    getHost,
    request,
    serverId,
    ensureResidentBrowserWebview,
    readHostBrowserRouting,
    prepareHostBrowserPartition,
    registrationWaitTimeoutMs,
    registrationPollIntervalMs,
  } = params;
  const browserHost = getHost()?.browser;
  const executeAutomationCommand = browserHost?.executeAutomationCommand;

  if (request.command.command === "new_tab") {
    try {
      // A profile switched just before this tab (browser_profile_use) must reach main first.
      await params.beforeOpenTab?.().catch(() => undefined);
      client.sendBrowserAutomationExecuteResponse({
        type: "browser.automation.execute.response",
        payload: await openBrowserTabForRequest({
          request,
          serverId,
          browserHost,
          ensureResidentBrowserWebview,
          readHostBrowserRouting,
          prepareHostBrowserPartition,
          ...(registrationWaitTimeoutMs !== undefined ? { registrationWaitTimeoutMs } : {}),
          ...(registrationPollIntervalMs !== undefined ? { registrationPollIntervalMs } : {}),
        }),
      });
    } catch (error) {
      client.sendBrowserAutomationExecuteResponse({
        type: "browser.automation.execute.response",
        payload: normalizeThrownBridgeError(request.requestId, error),
      });
    }
    return;
  }

  if (request.command.command === "resize") {
    client.sendBrowserAutomationExecuteResponse({
      type: "browser.automation.execute.response",
      payload: resizeBrowserTabForRequest({ request, serverId }),
    });
    return;
  }

  if (request.command.command === "close_tab") {
    try {
      client.sendBrowserAutomationExecuteResponse({
        type: "browser.automation.execute.response",
        payload: await closeBrowserTabForRequest({
          request,
          serverId,
          browserHost,
        }),
      });
    } catch (error) {
      client.sendBrowserAutomationExecuteResponse({
        type: "browser.automation.execute.response",
        payload: normalizeThrownBridgeError(request.requestId, error),
      });
    }
    return;
  }

  client.sendBrowserAutomationExecuteResponse({
    type: "browser.automation.execute.response",
    payload: await forwardAutomationRequest({
      request,
      serverId,
      executeAutomationCommand,
      readHostBrowserRouting,
    }),
  });
}

/** Uploads read files only from a local host's workspace directory (Paseo #11893). */
function resolveWorkspaceUploadRoot(input: {
  serverId: string;
  workspaceId: string;
  readHostBrowserRouting: typeof readHostBrowserRoutingDefault;
}): string | null {
  if (input.readHostBrowserRouting(input.serverId).kind !== "local") {
    return null;
  }
  const directory = useSessionStore
    .getState()
    .sessions[input.serverId]?.workspaces.get(input.workspaceId)
    ?.workspaceDirectory?.trim();
  return directory || null;
}

async function forwardAutomationRequest(params: {
  request: BrowserAutomationExecuteRequest;
  serverId?: string;
  executeAutomationCommand: NonNullable<DesktopHostBridge["browser"]>["executeAutomationCommand"];
  readHostBrowserRouting: typeof readHostBrowserRoutingDefault;
}): Promise<BrowserAutomationResponsePayload> {
  const { request, serverId, executeAutomationCommand, readHostBrowserRouting } = params;
  const normalizedServerId = serverId?.trim();
  const normalizedWorkspaceId = request.workspaceId?.trim();
  if (!normalizedServerId || !normalizedWorkspaceId) {
    return browserAutomationFailure({
      requestId: request.requestId,
      code: "browser_denied",
      message: "Browser automation requires a server and workspace context.",
    });
  }
  if (!executeAutomationCommand) {
    return browserAutomationFailure({
      requestId: request.requestId,
      code: "browser_unsupported",
      message: "Browser automation is not available in this app runtime.",
    });
  }

  const uploadRoot = resolveWorkspaceUploadRoot({
    serverId: normalizedServerId,
    workspaceId: normalizedWorkspaceId,
    readHostBrowserRouting,
  });

  try {
    const payload = await executeAutomationCommand(request, {
      serverId: normalizedServerId,
      uploadRoot,
    });
    return normalizeBridgePayload(request.requestId, payload);
  } catch (error) {
    return normalizeThrownBridgeError(request.requestId, error);
  }
}

function resizeBrowserTabForRequest(params: {
  request: BrowserAutomationExecuteRequest;
  serverId?: string;
}): BrowserAutomationResponsePayload {
  const { request, serverId } = params;
  const command = request.command as Extract<
    BrowserAutomationExecuteRequest["command"],
    { command: "resize" }
  >;
  const browserId = command.args.browserId;
  const normalizedServerId = serverId?.trim();
  const normalizedWorkspaceId = request.workspaceId?.trim();
  if (!normalizedServerId || !normalizedWorkspaceId) {
    return browserAutomationFailure({
      requestId: request.requestId,
      code: "browser_denied",
      message: "Cannot resize a browser tab without a workspace context.",
    });
  }

  if (
    !findWorkspaceBrowserTab({
      serverId: normalizedServerId,
      workspaceId: normalizedWorkspaceId,
      browserId,
    }) ||
    !getBrowserRecord(browserId)
  ) {
    return browserAutomationFailure({
      requestId: request.requestId,
      code: "browser_tab_not_found",
      message: `No browser tab found for ID: ${browserId}`,
    });
  }

  const dimensions = resizeResidentBrowserWebview({
    browserId,
    width: command.args.width,
    height: command.args.height,
  });
  if (!dimensions) {
    return browserAutomationFailure({
      requestId: request.requestId,
      code: "browser_tab_not_found",
      message: `No browser tab found for ID: ${browserId}`,
    });
  }

  return {
    requestId: request.requestId,
    ok: true,
    result: {
      command: "resize",
      browserId,
      width: dimensions.width,
      height: dimensions.height,
    },
  };
}

async function closeBrowserTabForRequest(params: {
  request: BrowserAutomationExecuteRequest;
  serverId?: string;
  browserHost: DesktopHostBridge["browser"] | undefined;
}): Promise<BrowserAutomationResponsePayload> {
  const { request, serverId, browserHost } = params;
  const command = request.command as Extract<
    BrowserAutomationExecuteRequest["command"],
    { command: "close_tab" }
  >;
  const browserId = command.args.browserId;
  const workspaceId = request.workspaceId;
  const workspaceTab = serverId
    ? findWorkspaceBrowserTab({ serverId, workspaceId, browserId })
    : null;
  if (!workspaceTab && (!serverId || !workspaceId)) {
    return browserAutomationFailure({
      requestId: request.requestId,
      code: "browser_unsupported",
      message: "Cannot close a browser tab without a workspace context.",
    });
  }
  if (!workspaceTab || !getBrowserRecord(browserId)) {
    return browserAutomationFailure({
      requestId: request.requestId,
      code: "browser_tab_not_found",
      message: `No browser tab found for ID: ${browserId}`,
    });
  }

  useWorkspaceLayoutStore.getState().closeTab(workspaceTab.workspaceKey, workspaceTab.tabId);
  useBrowserStore.getState().removeBrowser(browserId);
  removeResidentBrowserWebview(browserId);
  await browserHost?.unregisterWorkspaceBrowser?.(browserId);

  return {
    requestId: request.requestId,
    ok: true,
    result: { command: "close_tab", browserId },
  };
}

function findWorkspaceBrowserTab(input: {
  serverId: string;
  workspaceId: string | undefined;
  browserId: string;
}): { workspaceKey: string; tabId: string } | null {
  if (!input.workspaceId) {
    return null;
  }
  const workspaceKey = buildWorkspaceTabPersistenceKey({
    serverId: input.serverId,
    workspaceId: input.workspaceId,
  });
  if (!workspaceKey) {
    return null;
  }
  const layout = useWorkspaceLayoutStore.getState().layoutByWorkspace[workspaceKey];
  const tab = layout
    ? collectAllTabs(layout.root).find((candidate) => {
        return (
          candidate.target.kind === "browser" && candidate.target.browserId === input.browserId
        );
      })
    : null;
  return tab ? { workspaceKey, tabId: tab.tabId } : null;
}

async function openBrowserTabForRequest(params: {
  request: BrowserAutomationExecuteRequest;
  serverId?: string;
  browserHost: DesktopHostBridge["browser"] | undefined;
  ensureResidentBrowserWebview: typeof ensureResidentBrowserWebviewDefault;
  readHostBrowserRouting: typeof readHostBrowserRoutingDefault;
  prepareHostBrowserPartition: typeof prepareHostBrowserPartitionDefault;
  registrationWaitTimeoutMs?: number;
  registrationPollIntervalMs?: number;
}): Promise<BrowserAutomationResponsePayload> {
  const {
    request,
    serverId,
    browserHost,
    ensureResidentBrowserWebview,
    readHostBrowserRouting,
    prepareHostBrowserPartition,
    registrationWaitTimeoutMs,
    registrationPollIntervalMs,
  } = params;
  const command = request.command as Extract<
    BrowserAutomationExecuteRequest["command"],
    { command: "new_tab" }
  >;
  const workspaceId = request.workspaceId;
  if (!serverId || !workspaceId) {
    return browserAutomationFailure({
      requestId: request.requestId,
      code: "browser_unsupported",
      message: "Cannot create a browser tab without a workspace context.",
    });
  }

  const hostRouting = readHostBrowserRouting(serverId);
  let targetPartition: string | undefined;
  let routingMode: "host" | "local" | undefined;
  if (hostRouting.kind === "remote") {
    const prepared = await prepareHostBrowserPartition(serverId);
    if (prepared.ok) {
      targetPartition = prepared.partition;
      routingMode = "host";
    } else if (!isLoadsLocallyReason(prepared.reason)) {
      return browserAutomationFailure({
        requestId: request.requestId,
        code: "browser_unsupported",
        message: prepared.message,
      });
    }
    // ADR-0065 §4: a host without the tunnel opens the tab on this computer's network; the
    // tab says so.
  }

  const url = command.args.url ?? "https://example.com";
  const { browserId, url: normalizedUrl } = createWorkspaceBrowser({
    initialUrl: url,
    ...(request.agentId ? { openedBy: { serverId, workspaceId, agentId: request.agentId } } : {}),
    ...(routingMode ? { routingMode } : {}),
  });
  const workspaceKey = buildWorkspaceTabPersistenceKey({ serverId, workspaceId });
  if (!workspaceKey) {
    return browserAutomationFailure({
      requestId: request.requestId,
      code: "browser_unsupported",
      message: "Cannot create a browser tab without a workspace context.",
    });
  }
  // Spec 04 §27b.3: the agent's tab is selected in the inspector pane right away, next to the
  // chat, so the user sees the page open in the app rather than looking for it. A closed
  // inspector opens when the window shows this workspace.
  useWorkspaceLayoutStore.getState().openTabInExplorerPaneFocused(workspaceKey, {
    target: { kind: "browser", browserId },
  });
  if (isShownWorkspace({ serverId, workspaceId })) {
    openWorkspaceInspector({ serverId, workspaceId });
  }

  if (browserHost?.executeAutomationCommand) {
    ensureResidentBrowserWebview({
      browserId,
      serverId,
      workspaceId,
      url: normalizedUrl,
      ...(targetPartition ? { partition: targetPartition } : {}),
    });
    const registered = await waitForBrowserRegistration({
      request,
      browserId,
      serverId,
      workspaceId,
      executeAutomationCommand: browserHost.executeAutomationCommand,
      ...(registrationWaitTimeoutMs !== undefined ? { timeoutMs: registrationWaitTimeoutMs } : {}),
      ...(registrationPollIntervalMs !== undefined
        ? { pollIntervalMs: registrationPollIntervalMs }
        : {}),
    });
    if (!registered) {
      return browserAutomationFailure({
        requestId: request.requestId,
        code: "browser_timeout",
        message: `Timed out waiting for browser tab ${browserId} to register with the browser automation host. Try browser_new_tab again.`,
        retryable: true,
      });
    }
  }

  return {
    requestId: request.requestId,
    ok: true,
    result: { command: "new_tab", browserId, workspaceId, url: normalizedUrl },
  };
}

async function waitForBrowserRegistration(params: {
  request: BrowserAutomationExecuteRequest;
  browserId: string;
  serverId: string;
  workspaceId: string;
  executeAutomationCommand: (
    request: BrowserAutomationExecuteRequest,
    context: DesktopAutomationExecutionContext,
  ) => Promise<BrowserAutomationResponsePayload>;
  timeoutMs?: number;
  pollIntervalMs?: number;
}): Promise<boolean> {
  // The first tab after app start can take several seconds to attach + become
  // dom-ready + register (cold browser-host init), so give registration a
  // generous ceiling — it resolves as soon as the tab appears, this is only the
  // worst-case wait before we tell the agent to retry.
  const deadline = Date.now() + (params.timeoutMs ?? 80_000);
  while (Date.now() < deadline) {
    const payload = await params.executeAutomationCommand(
      {
        type: "browser.automation.execute.request",
        requestId: `${params.request.requestId}:list_tabs`,
        agentId: params.request.agentId,
        cwd: params.request.cwd,
        workspaceId: params.workspaceId,
        command: { command: "list_tabs", args: {} },
      },
      {
        serverId: params.serverId,
        uploadRoot: null,
      },
    );
    if (payload.ok && payload.result.command === "list_tabs") {
      if (payload.result.tabs.some((tab) => tab.browserId === params.browserId)) {
        return true;
      }
    }
    await delay(params.pollIntervalMs ?? 100);
  }
  return false;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeBridgePayload(
  requestId: string,
  payload: BrowserAutomationResponsePayload,
): BrowserAutomationResponsePayload {
  return { ...payload, requestId } as BrowserAutomationResponsePayload;
}

function normalizeThrownBridgeError(
  requestId: string,
  error: unknown,
): BrowserAutomationFailurePayload {
  const typed = readTypedBrowserAutomationError(error);
  if (typed) {
    return browserAutomationFailure({ requestId, ...typed });
  }

  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("No handler registered")) {
    return browserAutomationFailure({
      requestId,
      code: "browser_unsupported",
      message: "Browser automation is not implemented by this app build yet.",
    });
  }

  return browserAutomationFailure({
    requestId,
    code: "browser_unknown_error",
    message: message || "Browser automation failed.",
  });
}

function readTypedBrowserAutomationError(
  value: unknown,
): { code: BrowserAutomationErrorCode; message: string; retryable?: boolean } | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (typeof record.code !== "string" || !record.code.startsWith("browser_")) {
    return null;
  }
  if (typeof record.message !== "string" || record.message.length === 0) {
    return null;
  }
  return {
    code: record.code as BrowserAutomationErrorCode,
    message: record.message,
    ...(typeof record.retryable === "boolean" ? { retryable: record.retryable } : {}),
  };
}

function browserAutomationFailure(params: {
  requestId: string;
  code: BrowserAutomationErrorCode;
  message: string;
  retryable?: boolean;
}): BrowserAutomationFailurePayload {
  return {
    requestId: params.requestId,
    ok: false,
    error: {
      code: params.code,
      message: params.message,
      retryable: params.retryable ?? false,
    },
  };
}

function isLoadsLocallyReason(reason: string): boolean {
  return reason === "daemon_update_required" || reason === "transport_unsupported";
}
