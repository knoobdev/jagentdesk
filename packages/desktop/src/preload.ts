import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { BrowserKeyboardPolicy } from "./features/browser-keyboard/index.js";
import type { JAgentDeskInternalLinkTarget } from "@jagentdesk/protocol/internal-link";
import type {
  BrowserProxyStatusSnapshot,
  BrowserProxyTarget,
} from "./features/browser-proxy/index.js";

// This preload runs in Electron's sandbox and is tsc-compiled (not bundled), so it MUST
// NOT emit any runtime module load other than "electron" — a require() of a local or
// third-party module throws and aborts the preload before exposeInMainWorld runs, leaving
// window.jagentdeskDesktop undefined (the 0.1.108 regression, #2103). Keep this literal in sync
// with JAGENTDESK_BROWSER_PROFILE_PARTITION in features/browser-profile.ts; preload-sandbox.test.ts
// guards both the no-local-import rule and this drift. Type-only imports are fine (erased at emit).
const JAGENTDESK_BROWSER_PROFILE_PARTITION = "persist:jagentdesk-browser";

type EventHandler = (payload: unknown) => void;

function readArgValue(prefix: string): string | undefined {
  return process.argv.find((argument) => argument.startsWith(prefix))?.slice(prefix.length);
}

function readPositiveIntegerEnv(name: string): number | undefined {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

interface AttachedBrowserRegistration {
  browserId: string;
  serverId: string;
  workspaceId: string;
  webContentsId: number;
}

contextBridge.exposeInMainWorld("jagentdeskDesktop", {
  platform: process.platform,
  browserHostLabel: readArgValue("--jagentdesk-browser-host-label="),
  browserHostInstanceId: readArgValue("--jagentdesk-browser-host-instance-id="),
  deviceName: readArgValue("--jagentdesk-device-name="),
  osVersion: readArgValue("--jagentdesk-os-version="),
  invoke: (command: string, args?: Record<string, unknown>) =>
    ipcRenderer.invoke("jagentdesk:invoke", command, args),
  getPendingOpenProject: () =>
    ipcRenderer.invoke("jagentdesk:get-pending-open-project") as Promise<string | null>,
  agentNavigation: {
    ready: () =>
      ipcRenderer.invoke(
        "jagentdesk:agent-navigation:ready",
      ) as Promise<JAgentDeskInternalLinkTarget | null>,
  },
  events: {
    on: (event: string, handler: EventHandler): Promise<() => void> => {
      const listener = (_ipcEvent: Electron.IpcRendererEvent, payload: unknown) => {
        handler(payload);
      };
      ipcRenderer.on(`jagentdesk:event:${event}`, listener);
      return Promise.resolve(() => {
        ipcRenderer.removeListener(`jagentdesk:event:${event}`, listener);
      });
    },
  },
  window: {
    openNew: (options?: { pendingOpenProjectPath?: string | null }) =>
      ipcRenderer.invoke("jagentdesk:window:openNew", options),
    getCurrentWindow: () => ({
      toggleMaximize: () => ipcRenderer.invoke("jagentdesk:window:toggleMaximize"),
      setFullscreen: (fullscreen: boolean) =>
        ipcRenderer.invoke("jagentdesk:window:setFullscreen", fullscreen),
      isFullscreen: () => ipcRenderer.invoke("jagentdesk:window:isFullscreen"),
      updateWindowControls: (update: {
        height?: number;
        backgroundColor?: string;
        foregroundColor?: string;
        trafficLightOffsetY?: number;
      }) => ipcRenderer.invoke("jagentdesk:window:updateWindowControls", update),
      onResized: (handler: EventHandler): (() => void) => {
        const listener = (_ipcEvent: Electron.IpcRendererEvent, payload: unknown) => {
          handler(payload);
        };
        ipcRenderer.on("jagentdesk:window:resized", listener);
        return () => {
          ipcRenderer.removeListener("jagentdesk:window:resized", listener);
        };
      },
      setBadgeCount: (count?: number) =>
        ipcRenderer.invoke("jagentdesk:window:setBadgeCount", count),
    }),
  },
  // Argo CD SSO (spec 30.2.1): loopback 127.0.0.1:8085 + system browser.
  argocd: {
    ssoLoopback: (input: { authUrl: string; state: string; timeoutMs: number }) =>
      ipcRenderer.invoke("jagentdesk:argocd:sso-loopback", input),
  },
  // SigNoz "Sign in with browser" (spec 43.1): a throwaway-partition window on the login page.
  signoz: {
    browserSignIn: (input: { url: string; timeoutMs?: number }) =>
      ipcRenderer.invoke("jagentdesk:signoz:browser-sign-in", input),
  },
  // Sentry "Sign in with browser" (spec 44.1): opens the Sentry approval page in the system browser.
  sentry: {
    openSignIn: (url: string) => ipcRenderer.invoke("jagentdesk:sentry:open-sign-in", url),
  },
  dialog: {
    ask: (message: string, options?: Record<string, unknown>) =>
      ipcRenderer.invoke("jagentdesk:dialog:ask", message, options),
    askWithCheckbox: (message: string, options: Record<string, unknown>) =>
      ipcRenderer.invoke("jagentdesk:dialog:askWithCheckbox", message, options),
    open: (options?: Record<string, unknown>) =>
      ipcRenderer.invoke("jagentdesk:dialog:open", options),
  },
  notification: {
    isSupported: () => ipcRenderer.invoke("jagentdesk:notification:isSupported"),
    sendNotification: (payload: { title: string; body?: string; data?: Record<string, unknown> }) =>
      ipcRenderer.invoke("jagentdesk:notification:send", payload),
  },
  opener: {
    openUrl: (url: string) => ipcRenderer.invoke("jagentdesk:opener:openUrl", url),
    listAllowedProtocols: () =>
      ipcRenderer.invoke("jagentdesk:opener:listAllowedProtocols") as Promise<string[]>,
    resetAllowedProtocols: () =>
      ipcRenderer.invoke("jagentdesk:opener:resetAllowedProtocols") as Promise<void>,
  },
  editor: {
    listTargets: (input?: { workspacePath?: string }) =>
      ipcRenderer.invoke("jagentdesk:editor:listTargets", input),
    openTarget: (input: {
      editorId: string;
      workspacePath: string;
      filePath?: string;
      line?: number;
      column?: number;
    }) => ipcRenderer.invoke("jagentdesk:editor:openTarget", input),
  },
  webUtils: {
    getPathForFile: (file: File) => webUtils.getPathForFile(file),
  },
  menu: {
    showContextMenu: (input?: Record<string, unknown>) =>
      ipcRenderer.invoke("jagentdesk:menu:showContextMenu", input),
    setCapturingShortcut: (capturing: boolean) =>
      ipcRenderer.invoke("jagentdesk:menu:set-capturing-shortcut", capturing),
  },
  browser: {
    setShortcutPolicy: (input: BrowserKeyboardPolicy) =>
      ipcRenderer.invoke("jagentdesk:browser:set-shortcut-policy", input),
    profilePartition: JAGENTDESK_BROWSER_PROFILE_PARTITION,
    registerAttachedBrowser: (input: AttachedBrowserRegistration) =>
      ipcRenderer.invoke("jagentdesk:browser:register-attached", input),
    unregisterWorkspaceBrowser: (browserId: string) =>
      ipcRenderer.invoke("jagentdesk:browser:unregister-workspace-browser", browserId),
    listLiveTabs: () => ipcRenderer.invoke("jagentdesk:browser:list-live-tabs"),
    setWorkspaceActiveBrowser: (input: {
      serverId: string;
      workspaceId: string;
      browserId: string | null;
    }) => ipcRenderer.invoke("jagentdesk:browser:set-workspace-active-browser", input),
    focus: (browserId: string) => ipcRenderer.invoke("jagentdesk:browser:focus", browserId),
    resolveFavicon: (browserId: string, url: string) =>
      ipcRenderer.invoke("jagentdesk:browser:resolve-favicon", browserId, url),
    openDevTools: (browserId: string) =>
      ipcRenderer.invoke("jagentdesk:browser:open-devtools", browserId),
    clearProfile: (legacyBrowserIds: string[], hostServerIds?: string[]) =>
      ipcRenderer.invoke("jagentdesk:browser:clear-profile", legacyBrowserIds, hostServerIds),
    ensureHostProxy: (input: {
      serverId: string;
      target: BrowserProxyTarget;
      forceReconnect?: boolean;
    }) =>
      ipcRenderer.invoke(
        "jagentdesk:browser-proxy:ensure-host",
        input,
      ) as Promise<BrowserProxyStatusSnapshot>,
    updateHostProxyTarget: (input: { serverId: string; target: BrowserProxyTarget }) =>
      ipcRenderer.invoke("jagentdesk:browser-proxy:update-target", input),
    getHostProxyStatus: (serverId: string) =>
      ipcRenderer.invoke(
        "jagentdesk:browser-proxy:get-status",
        serverId,
      ) as Promise<BrowserProxyStatusSnapshot | null>,
    releaseHostProxy: (serverId: string) =>
      ipcRenderer.invoke("jagentdesk:browser-proxy:release-host", serverId),
    deliverProxyTicket: (input: { requestId: string; ticket?: string; error?: string }) =>
      ipcRenderer.invoke("jagentdesk:browser-proxy:deliver-ticket", input),
    executeAutomationCommand: (
      request: Record<string, unknown>,
      context: { serverId: string; uploadRoot: string | null },
    ) => ipcRenderer.invoke("jagentdesk:browser:execute-automation-command", request, context),
    acknowledgeFocusGuard: (input: { token: string; composing: boolean }) =>
      ipcRenderer.send("jagentdesk:browser:focus-guard-ready", input),
    captureElement: (
      browserId: string,
      rect: { x: number; y: number; width: number; height: number },
    ) => ipcRenderer.invoke("jagentdesk:browser:capture-element", browserId, rect),
    copyElement: (payload: { text?: string; imageDataUrl?: string }) =>
      ipcRenderer.invoke("jagentdesk:browser:copy-element", payload),
    setStealthEnabled: (enabled: boolean) =>
      ipcRenderer.invoke("jagentdesk:browser:set-stealth", enabled),
    setFingerprintProfile: (profile: unknown) =>
      ipcRenderer.invoke("jagentdesk:browser:set-fingerprint-profile", profile),
    listConnectedLogins: () => ipcRenderer.invoke("jagentdesk:browser:list-connected-logins"),
    saveConnectedLogin: (browserId: string) =>
      ipcRenderer.invoke("jagentdesk:browser:save-connected-login", browserId),
    deleteConnectedLogin: (domain: string) =>
      ipcRenderer.invoke("jagentdesk:browser:delete-connected-login", domain),
    getDialog: (browserId: string) =>
      ipcRenderer.invoke("jagentdesk:browser:get-dialog", browserId),
    // Spec 47.1: a parked tab sleeps after this long unused. The env value lets tests and the
    // perf bench shorten it.
    tabSleepAfterMs: readPositiveIntegerEnv("JAGENTDESK_BROWSER_TAB_SLEEP_MS"),
    prepareSleep: (browserId: string) =>
      ipcRenderer.invoke("jagentdesk:browser:prepare-sleep", browserId),
    finishWake: (browserId: string) =>
      ipcRenderer.invoke("jagentdesk:browser:finish-wake", browserId),
    answerDialog: (browserId: string, answer: { action: "accept" | "dismiss"; text?: string }) =>
      ipcRenderer.invoke("jagentdesk:browser:answer-dialog", browserId, answer),
  },
});
