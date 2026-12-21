import type { Rectangle } from "electron";
import { nativeImage } from "electron";
import { BrowserAutomationExecuteRequestSchema } from "@jagentdesk/protocol/browser-automation/rpc-schemas";
import type { BrowserAutomationConsoleLogEntry } from "@jagentdesk/protocol/browser-automation/rpc-schemas";
import type {
  AutomationExecutionContext,
  BrowserRegistry,
  TabContents,
  TabImage,
} from "./service.js";
import type { IsolatedKeyboardInputEvent } from "./trusted-input.js";
import { CdpSessionQueue } from "./cdp-session-queue.js";
import {
  GuestGoneError,
  isGuestGone,
  watchGuestTeardown,
  whenGuestSettled,
} from "../guest-teardown.js";
import {
  answerDialog,
  drainDialogEvents,
  getPendingDialog,
  waitForDialog,
} from "./guest-dialogs.js";
import { executeAutomationCommand } from "./service.js";
import {
  guardHostPointerFocus,
  type FocusGuardHostWebContents,
  type PointerFocusGuardResult,
} from "./focus-guard.js";
import { BrowserSnapshotEngine } from "./snapshot-engine.js";
import { TabScreencasts, type ScreencastGuest, type ScreencastWindow } from "./screencast.js";
import {
  listRegisteredJAgentDeskBrowserIdsForWorkspace,
  getJAgentDeskBrowserWebContentsForHostWindow,
  getWorkspaceActiveJAgentDeskBrowserIdForHostWindow,
  getJAgentDeskBrowserScope,
  type BrowserWorkspaceScope,
} from "../browser-webviews/index.js";

const MAX_CONSOLE_MESSAGES_PER_TAB = 200;
const consoleMessagesByContentsId = new Map<number, BrowserAutomationConsoleLogEntry[]>();
const cdpQueuesByContentsId = new Map<number, CdpSessionQueue>();
const observedContentsIds = new Set<number>();

interface SnapshotHostWebContents {
  readonly id: number;
  once(event: "destroyed", listener: () => void): void;
}

export class HostSnapshotEngineRegistry {
  private readonly entries = new Map<
    number,
    { hostContents: SnapshotHostWebContents; snapshotEngine: BrowserSnapshotEngine }
  >();

  public get(hostContents: SnapshotHostWebContents): BrowserSnapshotEngine {
    const existing = this.entries.get(hostContents.id);
    if (existing) {
      return existing.snapshotEngine;
    }
    const snapshotEngine = new BrowserSnapshotEngine();
    const entry = { hostContents, snapshotEngine };
    this.entries.set(hostContents.id, entry);
    hostContents.once("destroyed", () => {
      if (this.entries.get(hostContents.id) === entry) {
        this.entries.delete(hostContents.id);
      }
    });
    return snapshotEngine;
  }
}

const hostSnapshotEngines = new HostSnapshotEngineRegistry();

interface WebContentsDebugger {
  isAttached(): boolean;
  attach(protocolVersion?: string): void;
  detach(): void;
  sendCommand(command: string, params?: Record<string, unknown>): Promise<unknown>;
  on(event: "detach", listener: (event: unknown, reason: string) => void): unknown;
}

const screencasts = new TabScreencasts({
  send: (guest, command, params) => {
    const send = adaptWebContents(
      guest as unknown as BrowserAutomationWebContents,
    ).sendDebugCommand;
    if (!send) throw new Error("This tab does not take CDP commands.");
    return send(command, params);
  },
});
const screencastWindows = new Set<number>();

/** A phone or the web app is watching this tab (spec 04 §27f); it must not sleep. */
export function isBrowserScreencastRunning(browserId: string): boolean {
  return screencasts.isRunning(browserId);
}

/** Spec 04 §27f: start or stop the live view of a tab in this window. */
async function runViewScreencast(input: {
  requestId: string;
  browserId: string;
  action: "start" | "stop";
  hostContents: FocusGuardHostWebContents & ScreencastWindow;
}) {
  const { requestId, browserId, action, hostContents } = input;
  if (action === "stop") {
    await screencasts.stop(browserId);
    return {
      requestId,
      ok: true as const,
      result: { command: "view_screencast" as const, browserId, active: false },
    };
  }
  const guest = getJAgentDeskBrowserWebContentsForHostWindow(browserId, hostContents.id);
  if (!guest || isGuestGone(guest)) {
    return {
      requestId,
      ok: false as const,
      error: {
        code: "browser_tab_not_found" as const,
        message: `No browser tab found for ID: ${browserId}`,
        retryable: false,
      },
    };
  }
  if (!screencastWindows.has(hostContents.id)) {
    screencastWindows.add(hostContents.id);
    const windowId = hostContents.id;
    hostContents.once("destroyed", () => {
      screencastWindows.delete(windowId);
      screencasts.stopForWindow(windowId);
    });
  }
  await screencasts.start({
    browserId,
    guest: guest as unknown as ScreencastGuest,
    window: hostContents,
  });
  return {
    requestId,
    ok: true as const,
    result: { command: "view_screencast" as const, browserId, active: true },
  };
}

interface ConsoleMessageEmitter {
  on(
    event: "console-message",
    listener: (
      event: unknown,
      level: unknown,
      message: unknown,
      line: unknown,
      sourceId: unknown,
    ) => void,
  ): void;
  // Loose `string` so a real Electron WebContents (whose typings have no `will-destroy`
  // overload) still satisfies this interface for guest-teardown.ts.
  once(event: string, listener: () => void): unknown;
}

interface BrowserAutomationWebContents extends ConsoleMessageEmitter {
  readonly id: number;
  readonly debugger: WebContentsDebugger;
  getURL(): string;
  getTitle(): string;
  canGoBack(): boolean;
  canGoForward(): boolean;
  isLoading(): boolean;
  isDestroyed(): boolean;
  executeJavaScript(code: string): Promise<unknown>;
  loadURL(url: string): Promise<void>;
  goBack(): void;
  goForward(): void;
  reload(): void;
  capturePage(rect?: Rectangle, options?: { stayHidden?: boolean }): Promise<TabImage>;
  invalidate(): void;
  sendInputEvent(event: IsolatedKeyboardInputEvent): void;
  insertText(text: string): Promise<void>;
}

/**
 * Automation commands await CDP and page calls, and a tab can be torn down while they do.
 * Their continuations may then run inside the teardown, where calling into the guest
 * crashes the main process (guest-teardown.ts): every call into the guest checks
 * {@link isGuestGone} first, and the asynchronous ones start on a later macrotask.
 */
export function adaptWebContents(
  contents: BrowserAutomationWebContents,
  options?: { guardPointerFocus?: () => Promise<PointerFocusGuardResult> },
): TabContents {
  const contentsId = contents.id;
  watchGuestTeardown(contents);
  observeConsoleMessages(contents, contentsId);
  const cdpQueue = getCdpQueue(contentsId);
  const alive = <T>(task: () => T): T => {
    if (isGuestGone(contents)) {
      throw new GuestGoneError();
    }
    return task();
  };
  const gone = () => isGuestGone(contents);
  return {
    id: contentsId,
    getURL: () => (gone() ? "" : contents.getURL()),
    getTitle: () => (gone() ? "" : contents.getTitle()),
    canGoBack: () => !gone() && contents.canGoBack(),
    canGoForward: () => !gone() && contents.canGoForward(),
    isLoading: () => !gone() && contents.isLoading(),
    isDestroyed: gone,
    executeJavaScript: (code: string) =>
      whenGuestSettled(contents, () => contents.executeJavaScript(code)),
    loadURL: (url: string) => whenGuestSettled(contents, () => contents.loadURL(url)),
    goBack: () => alive(() => contents.goBack()),
    goForward: () => alive(() => contents.goForward()),
    reload: () => alive(() => contents.reload()),
    capturePage: (captureOptions) =>
      whenGuestSettled(contents, () => contents.capturePage(undefined, captureOptions)),
    decodePng: (png) => nativeImage.createFromBuffer(Buffer.from(png)),
    invalidate: () => alive(() => contents.invalidate()),
    sendInputEvent: (event) => alive(() => contents.sendInputEvent(event)),
    insertText: (text) => whenGuestSettled(contents, () => contents.insertText(text)),
    ...(options?.guardPointerFocus ? { guardPointerFocus: options.guardPointerFocus } : {}),
    getConsoleMessages: () => consoleMessagesByContentsId.get(contentsId) ?? [],
    captureDialogs: (task) => captureDialogs(contentsId, task),
    getPendingDialog: () => getPendingDialog(contentsId),
    answerDialog: (answer) => answerDialog(contentsId, { ...answer, by: "agent" }),
    drainDialogEvents: () => drainDialogEvents(contentsId),
    sendDebugCommand: (command: string, params?: Record<string, unknown>) =>
      // A queued command starts when the one before it settles, which may be the rejection
      // of a tab being torn down: check before attaching or sending.
      cdpQueue.run(async () => {
        if (!alive(() => contents.debugger.isAttached())) {
          contents.debugger.attach("1.3");
          // Treat an automated tab as focused so a backgrounded/hidden tab is not
          // throttled — timers, requestAnimationFrame, and layout keep running while
          // the agent drives it, instead of stalling because the tab isn't on screen.
          // Best-effort: ignored on Chromium builds that don't support it.
          try {
            await contents.debugger.sendCommand("Emulation.setFocusEmulationEnabled", {
              enabled: true,
            });
          } catch {
            // Unsupported CDP method — the tab still works, just without focus emulation.
          }
        }
        return alive(() => contents.debugger.sendCommand(command, params ?? {}));
      }),
  };
}

function getCdpQueue(contentsId: number): CdpSessionQueue {
  const existing = cdpQueuesByContentsId.get(contentsId);
  if (existing) {
    return existing;
  }
  const queue = new CdpSessionQueue();
  cdpQueuesByContentsId.set(contentsId, queue);
  return queue;
}

function observeConsoleMessages(contents: BrowserAutomationWebContents, contentsId: number): void {
  if (observedContentsIds.has(contentsId)) {
    return;
  }
  observedContentsIds.add(contentsId);
  contents.on("console-message", (_event, level, message, line, sourceId) => {
    const entry = normalizeConsoleMessage({ level, message, line, sourceId });
    const messages = consoleMessagesByContentsId.get(contentsId) ?? [];
    messages.push(entry);
    consoleMessagesByContentsId.set(contentsId, messages.slice(-MAX_CONSOLE_MESSAGES_PER_TAB));
  });
  contents.once("destroyed", () => {
    observedContentsIds.delete(contentsId);
    consoleMessagesByContentsId.delete(contentsId);
    cdpQueuesByContentsId.delete(contentsId);
  });
}

/**
 * Run a command and report dialogs (ADR-0025). A dialog the command opens blocks the page, and
 * with it the CDP call that triggered it, so the command returns as soon as the dialog opens;
 * the blocked call finishes in the background once the dialog is answered.
 */
async function captureDialogs<T>(contentsId: number, task: () => Promise<T>) {
  const opened = waitForDialog(contentsId);
  const running = task();
  try {
    const outcome = await Promise.race([
      running.then((result) => ({ kind: "result" as const, result })),
      opened.promise.then((pendingDialog) => ({ kind: "dialog" as const, pendingDialog })),
    ]);
    if (outcome.kind === "dialog") {
      running.catch(() => undefined);
      return { dialogs: drainDialogEvents(contentsId), pendingDialog: outcome.pendingDialog };
    }
    return { result: outcome.result, dialogs: drainDialogEvents(contentsId) };
  } finally {
    opened.cancel();
  }
}

function normalizeConsoleMessage(input: {
  level: unknown;
  message: unknown;
  line: unknown;
  sourceId: unknown;
}): BrowserAutomationConsoleLogEntry {
  return {
    level: typeof input.level === "string" ? input.level : String(input.level ?? "log"),
    message: typeof input.message === "string" ? input.message : String(input.message ?? ""),
    ...(typeof input.sourceId === "string" && input.sourceId.length > 0
      ? { source: input.sourceId }
      : {}),
    ...(typeof input.line === "number" ? { line: input.line } : {}),
    timestamp: Date.now(),
  };
}

function createRegistry(hostContents: FocusGuardHostWebContents): BrowserRegistry {
  const hostWebContentsId = hostContents.id;
  return {
    listRegisteredBrowserIdsForWorkspace: listRegisteredJAgentDeskBrowserIdsForWorkspace,
    getTabContents(browserId: string): TabContents | null {
      const contents = getJAgentDeskBrowserWebContentsForHostWindow(browserId, hostWebContentsId);
      if (!contents) {
        return null;
      }
      return adaptWebContents(contents, {
        guardPointerFocus: () =>
          guardHostPointerFocus({
            hostContents,
            browserId,
          }),
      });
    },
    getBrowserScope: getJAgentDeskBrowserScope,
    getWorkspaceActiveBrowserId(scope: BrowserWorkspaceScope): string | null {
      return getWorkspaceActiveJAgentDeskBrowserIdForHostWindow(scope, hostWebContentsId);
    },
  };
}

function parseAutomationExecutionContext(rawContext: unknown): AutomationExecutionContext | null {
  if (typeof rawContext !== "object" || rawContext === null || Array.isArray(rawContext)) {
    return null;
  }
  const record = rawContext as Record<string, unknown>;
  if (typeof record.serverId !== "string" || record.serverId.trim().length === 0) {
    return null;
  }
  if (
    record.uploadRoot !== null &&
    (typeof record.uploadRoot !== "string" || record.uploadRoot.trim().length === 0)
  ) {
    return null;
  }
  return {
    serverId: record.serverId.trim(),
    uploadRoot: typeof record.uploadRoot === "string" ? record.uploadRoot.trim() : null,
  };
}

/**
 * The `jagentdesk:browser:execute-automation-command` handler. Main registers it through
 * `lazy-ipc.ts`, which loads this module on the first command (spec 47.1).
 */
export async function handleBrowserAutomationCommand(
  event: unknown,
  rawRequest: unknown,
  rawContext: unknown,
) {
  const hostContents = (event as { sender?: FocusGuardHostWebContents }).sender;
  const hostWebContentsId = hostContents?.id;
  if (!hostContents || typeof hostWebContentsId !== "number") {
    return {
      requestId: readRequestId(rawRequest),
      ok: false as const,
      error: {
        code: "browser_unsupported" as const,
        message: "Browser automation requires a host window.",
      },
    };
  }
  // Paseo #11893: every command names the server and workspace it acts for; tabs of another
  // (server, workspace) are invisible to it.
  const parsedContext = parseAutomationExecutionContext(rawContext);
  if (!parsedContext) {
    return {
      requestId: readRequestId(rawRequest),
      ok: false as const,
      error: {
        code: "browser_unsupported" as const,
        message: "Invalid automation execution context.",
        retryable: false,
      },
    };
  }
  const registry = createRegistry(hostContents);
  const parsed = BrowserAutomationExecuteRequestSchema.safeParse(rawRequest);
  if (!parsed.success) {
    return {
      requestId: readRequestId(rawRequest),
      ok: false as const,
      error: {
        code: "browser_unsupported" as const,
        message: `Invalid automation request: ${parsed.error.message}`,
        retryable: false,
      },
    };
  }
  const command = parsed.data.command;
  if (command.command === "view_screencast" && command.args.action === "start") {
    const workspaceId = parsed.data.workspaceId?.trim();
    const tabScope = getJAgentDeskBrowserScope(command.args.browserId);
    if (
      !workspaceId ||
      !tabScope ||
      tabScope.serverId !== parsedContext.serverId ||
      tabScope.workspaceId !== workspaceId
    ) {
      return {
        requestId: parsed.data.requestId,
        ok: false as const,
        error: {
          code: "browser_tab_not_found" as const,
          message: `No browser tab found for ID: ${command.args.browserId}`,
          retryable: false,
        },
      };
    }
  }
  if (command.command === "view_screencast") {
    try {
      return await runViewScreencast({
        requestId: parsed.data.requestId,
        browserId: command.args.browserId,
        action: command.args.action,
        hostContents: hostContents as FocusGuardHostWebContents & ScreencastWindow,
      });
    } catch (error) {
      return {
        requestId: parsed.data.requestId,
        ok: false as const,
        error: {
          code: "browser_unknown_error" as const,
          message: error instanceof Error ? error.message : String(error),
          retryable: false,
        },
      };
    }
  }
  return executeAutomationCommand(parsed.data, registry, parsedContext, {
    snapshotEngine: hostSnapshotEngines.get(hostContents),
  });
}

function readRequestId(rawRequest: unknown): string {
  if (typeof rawRequest !== "object" || rawRequest === null || Array.isArray(rawRequest)) {
    return "unknown";
  }
  const requestId = (rawRequest as Record<string, unknown>).requestId;
  return typeof requestId === "string" && requestId.length > 0 ? requestId : "unknown";
}
