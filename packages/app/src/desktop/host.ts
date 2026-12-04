import { Platform } from "react-native";
import { getElectronHost } from "@/desktop/electron/host";
import type { BrowserKeyboardPolicy } from "@/desktop/browser/shortcuts";
import type { SessionInboundMessage, SessionOutboundMessage } from "@jagentdesk/protocol/messages";
import type { BrowserFingerprintProfile } from "@jagentdesk/protocol/browser-automation/fingerprint-profile";
import type { BrowserAutomationPendingDialog } from "@jagentdesk/protocol/browser-automation/rpc-schemas";

type BrowserAutomationExecuteRequest = Extract<
  SessionOutboundMessage,
  { type: "browser.automation.execute.request" }
>;
type BrowserAutomationExecuteResponse = Extract<
  SessionInboundMessage,
  { type: "browser.automation.execute.response" }
>;

export type DesktopNotificationPermission = "granted" | "denied" | "default";

export interface DesktopDialogAskOptions {
  title?: string;
  okLabel?: string;
  cancelLabel?: string;
  kind?: "info" | "warning" | "error";
}

export interface DesktopDialogOpenOptions {
  title?: string;
  defaultPath?: string;
  directory?: boolean;
  createDirectory?: boolean;
  multiple?: boolean;
  filters?: Array<{
    name: string;
    extensions: string[];
  }>;
}

export interface DesktopDialogAskWithCheckboxOptions extends DesktopDialogAskOptions {
  checkboxLabel: string;
  checkboxChecked?: boolean;
}

export interface DesktopDialogAskWithCheckboxResult {
  confirmed: boolean;
  dontAskAgain: boolean;
}

export interface DesktopDialogBridge {
  ask?: (message: string, options?: DesktopDialogAskOptions) => Promise<boolean>;
  askWithCheckbox?: (
    message: string,
    options: DesktopDialogAskWithCheckboxOptions,
  ) => Promise<DesktopDialogAskWithCheckboxResult>;
  open?: (options?: DesktopDialogOpenOptions) => Promise<string | string[] | null>;
}

export interface DesktopNotificationBridge {
  isSupported?: () => Promise<boolean>;
  sendNotification?: (
    payload: string | { title: string; body?: string; data?: Record<string, unknown> },
  ) => Promise<boolean>;
}

export interface DesktopOpenerBridge {
  openUrl?: (url: string) => Promise<void>;
}

export interface DesktopEditorTargetDescriptor {
  id: string;
  label: string;
  kind: "editor" | "file-manager";
  icon: { kind: "image"; dataUrl: string } | { kind: "symbol"; name: "folder" | "terminal" };
}

export interface DesktopEditorOpenTargetInput {
  editorId: string;
  workspacePath: string;
  filePath?: string;
  line?: number;
  column?: number;
}

export interface DesktopEditorBridge {
  listTargets?: (input?: { workspacePath?: string }) => Promise<DesktopEditorTargetDescriptor[]>;
  openTarget?: (input: DesktopEditorOpenTargetInput) => Promise<void>;
}

export interface DesktopWebUtilsBridge {
  getPathForFile?: (file: File) => string;
}

export interface DesktopMenuBridge {
  showContextMenu?: (input?: { kind?: "terminal"; hasSelection?: boolean }) => Promise<void>;
  setCapturingShortcut?: (capturing: boolean) => Promise<void>;
}

export interface DesktopWindowControlsOverlayUpdate {
  height?: number;
  backgroundColor?: string;
  foregroundColor?: string;
  trafficLightOffsetY?: number;
}

export interface DesktopWindowBridge {
  label?: string;
  toggleMaximize?: () => Promise<void>;
  setFullscreen?: (fullscreen: boolean) => Promise<void>;
  isFullscreen?: () => Promise<boolean>;
  updateWindowControls?: (update: DesktopWindowControlsOverlayUpdate) => Promise<void>;
  onResized?: <TEvent = unknown>(
    handler: (event: TEvent) => void,
  ) => Promise<() => void> | (() => void);
  setBadgeCount?: (count?: number) => Promise<void>;
  onDragDropEvent?: <TEvent = unknown>(
    handler: (event: TEvent) => void,
  ) => Promise<() => void> | (() => void);
}

export interface DesktopWindowModuleBridge {
  openNew?: (options?: { pendingOpenProjectPath?: string | null }) => Promise<void>;
  getCurrentWindow?: () => DesktopWindowBridge;
}

export interface DesktopEventsBridge {
  on?: (event: string, handler: (payload: unknown) => void) => Promise<() => void> | (() => void);
}

export interface DesktopAgentNavigationBridge {
  ready?: () => Promise<{ serverId: string; agentId: string } | null>;
}

export type DesktopBrowserShortcutEvent =
  | { browserId?: string; action: "focus-url" }
  | { browserId: string; action: "new-tab" };

export interface DesktopBrowserNewTabRequestEvent {
  sourceBrowserId: string;
  url: string;
}

export interface DesktopBrowserDialogEvent {
  browserId: string;
  pendingDialog: BrowserAutomationPendingDialog | null;
}

export interface DesktopAttachedBrowserRegistration {
  browserId: string;
  workspaceId: string;
  webContentsId: number;
}

/** A daemon Electron main dials directly and sends `tunnel_hello` to. */
export type DesktopBrowserProxyDaemonTarget =
  | {
      type: "directTcp";
      endpoint: string;
      useTls?: boolean;
    }
  | {
      type: "relay";
      serverId: string;
      relayEndpoint: string;
      useTls?: boolean;
      daemonPublicKeyB64: string;
      minimumSecurityMode?: "protected";
    };

/**
 * The daemon a routed host is reached through (Paseo #11561). Electron main opens a client session
 * to it with the origin's own credentials, so only origins main can authenticate to qualify: the
 * local daemon's socket or pipe, and a direct TCP daemon (with its password, if any).
 */
export type DesktopBrowserProxyOriginTarget =
  | { type: "directTcp"; endpoint: string; useTls?: boolean; password?: string }
  | { type: "directSocket"; path: string }
  | { type: "directPipe"; path: string };

export type DesktopBrowserProxyTarget =
  | DesktopBrowserProxyDaemonTarget
  | {
      type: "routed";
      serverId: string;
      originServerId: string;
      origin: DesktopBrowserProxyOriginTarget;
    };

export type DesktopBrowserProxyStatus = "idle" | "connecting" | "ready" | "reconnecting" | "error";

export interface DesktopBrowserProxyStatusSnapshot {
  serverId: string;
  partition: string;
  status: DesktopBrowserProxyStatus;
  error: string | null;
  socksPort: number | null;
}

export interface DesktopBrowserProxyTicketRequestEvent {
  requestId: string;
  serverId: string;
}

/** One live browser webview of this window, as main sees it (spec 04 §27d.1). */
export interface DesktopLiveBrowserTab {
  webContentsId: number;
  browserId: string | null;
  workspaceId: string | null;
  url: string;
  title: string;
  /** A `data:` URL main fetched with the tab's identity, never a site URL. */
  faviconUrl: string | null;
  status: "ready" | "loading" | "notResponding" | "crashed";
}

export type DesktopBrowserTabSleepPreparation =
  | { ok: true; url: string; title: string }
  | { ok: false; reason: string };

export interface DesktopBrowserBridge {
  setShortcutPolicy?: (input: BrowserKeyboardPolicy) => Promise<void>;
  readonly profilePartition?: string;
  registerAttachedBrowser?: (input: DesktopAttachedBrowserRegistration) => Promise<void>;
  unregisterWorkspaceBrowser?: (browserId: string) => Promise<void>;
  listLiveTabs?: () => Promise<DesktopLiveBrowserTab[]>;
  /** The tab's pending JavaScript dialog (ADR-0025); answered by the user or the agent. */
  getDialog?: (browserId: string) => Promise<BrowserAutomationPendingDialog | null>;
  /** Spec 47.1: how long a parked tab stays awake unused; unset means the default 5 minutes. */
  readonly tabSleepAfterMs?: number;
  /**
   * Asks main whether a parked tab may give its renderer back (no pending dialog, download,
   * live view, audio or DevTools) and remembers its scroll position.
   */
  prepareSleep?: (browserId: string) => Promise<DesktopBrowserTabSleepPreparation>;
  /** Scrolls the guest that woke a sleeping tab back to where the tab was. */
  finishWake?: (browserId: string) => Promise<boolean>;
  answerDialog?: (
    browserId: string,
    answer: { action: "accept" | "dismiss"; text?: string },
  ) => Promise<unknown>;
  setWorkspaceActiveBrowser?: (input: {
    workspaceId: string;
    browserId: string | null;
  }) => Promise<void>;
  focus?: (browserId: string) => Promise<boolean>;
  /**
   * The tab's reported favicon as a `data:` URL, fetched by main through the tab's session with
   * its identity; null when it is not the tab's current favicon or not an image.
   */
  resolveFavicon?: (browserId: string, url: string) => Promise<string | null>;
  openDevTools?: (browserId: string) => Promise<unknown>;
  clearProfile?: (legacyBrowserIds: string[], hostServerIds?: string[]) => Promise<void>;
  ensureHostProxy?: (input: {
    serverId: string;
    target: DesktopBrowserProxyTarget;
    forceReconnect?: boolean;
  }) => Promise<DesktopBrowserProxyStatusSnapshot>;
  updateHostProxyTarget?: (input: {
    serverId: string;
    target: DesktopBrowserProxyTarget;
  }) => Promise<void>;
  getHostProxyStatus?: (serverId: string) => Promise<DesktopBrowserProxyStatusSnapshot | null>;
  releaseHostProxy?: (serverId: string) => Promise<void>;
  deliverProxyTicket?: (input: {
    requestId: string;
    ticket?: string;
    error?: string;
  }) => Promise<void>;
  executeAutomationCommand?: (
    request: BrowserAutomationExecuteRequest,
  ) => Promise<BrowserAutomationExecuteResponse["payload"]>;
  acknowledgeFocusGuard?: (input: { token: string; composing: boolean }) => void;
  /** Capture a PNG screenshot of the guest viewport cropped to `rect`. */
  captureElement?: (
    browserId: string,
    rect: { x: number; y: number; width: number; height: number },
  ) => Promise<string | null>;
  /** Copy element text and/or an image to the system clipboard from main. */
  copyElement?: (payload: { text?: string; imageDataUrl?: string }) => Promise<boolean>;
  /**
   * Enable/disable anti-detection ("stealth") for new browser guests. When on,
   * main injects webdriver/fingerprint patches and drives human-like input.
   */
  setStealthEnabled?: (enabled: boolean) => Promise<void>;
  /**
   * Set (or clear with `null`) the active fingerprint profile applied to new
   * browser guests — the coherent anti-detect identity + proxy + extensions. The
   * renderer resolves it from the daemon config and pushes it to main.
   */
  setFingerprintProfile?: (
    profile: BrowserFingerprintProfile | null,
  ) => Promise<{ ok: boolean; extensions?: string[] }>;
  /** List saved per-domain login sessions (Connected logins vault). */
  listConnectedLogins?: () => Promise<DesktopConnectedLogin[]>;
  /** Capture + encrypt the current cookies for the active tab's domain. */
  saveConnectedLogin?: (browserId: string) => Promise<DesktopConnectedLogin | null>;
  /** Forget a saved login: delete its encrypted entry and clear its cookies. */
  deleteConnectedLogin?: (domain: string) => Promise<void>;
}

export interface DesktopConnectedLogin {
  domain: string;
  cookieCount: number;
  savedAt: number;
}

export interface DesktopInvokeBridge {
  invoke?: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
}

export type DesktopArgoCdSsoResult =
  | { ok: true; code: string; state: string }
  | {
      ok: false;
      errorCode: "sso_port_in_use" | "sso_timeout" | "sso_idp_error" | "sso_state_mismatch";
      message: string;
      error?: string;
      errorDescription?: string;
    };

/** Argo CD SSO loopback (spec 30.2.1): Electron only. */
export interface DesktopArgoCdBridge {
  ssoLoopback: (input: {
    authUrl: string;
    state: string;
    timeoutMs: number;
  }) => Promise<DesktopArgoCdSsoResult>;
}

export type DesktopSignozSignInResult =
  | { ok: true; accessToken: string; refreshToken: string }
  | {
      ok: false;
      errorCode: "cancelled" | "timeout" | "load_failed" | "invalid_input" | "busy";
      message: string;
    };

/** SigNoz "Sign in with browser" (spec 43.1): Electron only. */
export interface DesktopSignozBridge {
  browserSignIn: (input: { url: string; timeoutMs?: number }) => Promise<DesktopSignozSignInResult>;
}

export type DesktopFigmaLiveSignInResult =
  | {
      ok: true;
      cookies: { name: string; value: string }[];
      multiplayerUrl: string;
      userAgent: string;
    }
  | { ok: false; errorCode: "cancelled" | "timeout" | "busy" | "no_session"; message: string };

/** FigCraft Live sync "Sign in to Figma" (spec 48.2b): Electron only, isolated partition. */
export interface DesktopFigmaLiveBridge {
  signIn: (input?: { timeoutMs?: number }) => Promise<DesktopFigmaLiveSignInResult>;
}

/** Sentry "Sign in with browser" (spec 44.1): Electron only; opens the system browser. */
export interface DesktopSentryBridge {
  openSignIn: (url: string) => Promise<void>;
}

export interface DesktopHostBridge {
  platform?: string;
  argocd?: DesktopArgoCdBridge;
  signoz?: DesktopSignozBridge;
  figmaLive?: DesktopFigmaLiveBridge;
  sentry?: DesktopSentryBridge;
  browserHostLabel?: string;
  browserHostInstanceId?: string;
  invoke?: DesktopInvokeBridge["invoke"];
  getPendingOpenProject?: () => Promise<string | null>;
  agentNavigation?: DesktopAgentNavigationBridge;
  events?: DesktopEventsBridge;
  window?: DesktopWindowModuleBridge;
  dialog?: DesktopDialogBridge;
  notification?: DesktopNotificationBridge;
  opener?: DesktopOpenerBridge;
  editor?: DesktopEditorBridge;
  webUtils?: DesktopWebUtilsBridge;
  menu?: DesktopMenuBridge;
  browser?: DesktopBrowserBridge;
}

declare global {
  interface Window {
    jagentdeskDesktop?: DesktopHostBridge;
  }
}

export function getDesktopHost(): DesktopHostBridge | null {
  if (Platform.OS !== "web") {
    return null;
  }
  return getElectronHost();
}

export function isElectronRuntime(): boolean {
  return getDesktopHost() !== null;
}

export function isElectronRuntimeMac(): boolean {
  if (!isElectronRuntime()) {
    return false;
  }
  if (typeof navigator === "undefined") {
    return false;
  }
  const hostPlatform = getDesktopHost()?.platform?.toLowerCase();
  if (hostPlatform === "darwin" || hostPlatform === "mac" || hostPlatform === "macos") {
    return true;
  }
  const ua = navigator.userAgent;
  return ua.includes("Mac OS") || ua.includes("Macintosh");
}
