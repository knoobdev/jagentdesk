import { protectConsoleStreams } from "./diagnostics/console-streams.js";
protectConsoleStreams();

process.emitWarning = (() => {}) as typeof process.emitWarning;

import log from "electron-log/main";
log.transports.console.level = "info";
// The log preload goes only to the app's own session. By default electron-log adds it to every
// future session too, which put a `__electronLog` global into every agentic-browser page.
// electron-log's typings say `includeFutureSessions`, but its runtime reads `includeFutureSession`.
log.initialize({
  spyRendererConsole: true,
  getSessions: () => [session.defaultSession],
  ...({ includeFutureSession: false } as object),
});

import { inheritLoginShellEnvAsync } from "./login-shell-env.js";
import { resolvePathOverride } from "./startup-paths.js";

import path from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { pathToFileURL } from "node:url";
import { existsSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  Menu,
  ipcMain,
  nativeImage,
  net,
  protocol,
  screen,
  session,
  shell,
  webContents,
} from "electron";
import { registerDaemonManager } from "./daemon/daemon-manager.js";
import { createDesktopAttachmentManager } from "./features/attachments.js";
import { parsePassthroughCliArgsFromArgv, runPassthroughCli } from "./daemon/cli/passthrough.js";
import { closeAllTransportSessions } from "./daemon/local-transport.js";
import {
  registerWindowManager,
  getMainWindowChromeOptions,
  getWindowBackgroundColor,
  resolveSystemWindowTheme,
  resolveWindowBounds,
  setupWindowResizeEvents,
  setupWindowStatePersistence,
  setupDefaultContextMenu,
  buildStandardContextMenuItems,
} from "./window/window-manager.js";
import { setupDarwinCompositorWatchdog } from "./window/compositor-watchdog/index.js";
import { reloadWhenRendererExits } from "./window/renderer-recovery.js";
import { showWindowWhenReady } from "./window/show-when-ready.js";
import { registerDialogHandlers, showExternalProtocolPrompt } from "./features/dialogs.js";
import { createExternalProtocolPolicy } from "./features/external-protocol-policy.js";
import { registerArgoCdSsoHandlers } from "./features/argocd-sso.js";
import { registerSignozSignInHandlers } from "./features/signoz-sign-in.js";
import { registerNotificationHandlers } from "./features/notifications.js";
import {
  createExternalUrlOpener,
  openExternalUrl,
  registerOpenerHandlers,
} from "./features/opener.js";
import { registerEditorTargetHandlers } from "./features/editor-targets/ipc.js";
import { setupApplicationMenu } from "./features/menu.js";
import {
  BROWSER_DIALOG_EVENT,
  BROWSER_NEW_TAB_REQUEST_EVENT,
  buildBrowserPopupWebPreferences,
  decideBrowserWindowOpenRequest,
  getJAgentDeskBrowserIdForWebContents,
  getJAgentDeskBrowserWebContentsForHostWindow,
  getJAgentDeskBrowserWebviewRegistry,
  listRegisteredJAgentDeskBrowserIds,
  isJAgentDeskBrowserWebviewAttach,
  prepareJAgentDeskBrowserWebContents,
  prepareJAgentDeskBrowserTabSleep,
  watchJAgentDeskBrowserDownloads,
  finishJAgentDeskBrowserTabWake,
  PendingBrowserWindowOpenRequests,
  registerBrowserWebviewNavigationGuards,
  unregisterJAgentDeskBrowserFromHost,
  registerAttachedJAgentDeskBrowser,
  watchJAgentDeskBrowserHostTeardown,
  setWorkspaceActiveJAgentDeskBrowserId,
  listLiveJAgentDeskBrowserTabs,
  setJAgentDeskBrowserNotResponding,
  trackJAgentDeskBrowserLiveTab,
  unregisterJAgentDeskBrowserHost,
  resolveJAgentDeskBrowserFavicon,
  setJAgentDeskBrowserFaviconIdentity,
} from "./features/browser-webviews/index.js";
import {
  perTabBrowserProfileDirectoryExists,
  pruneEmptyPerTabBrowserProfiles,
} from "./features/browser-profile-cleanup.js";
import {
  clearJAgentDeskBrowserProfile,
  getLegacyJAgentDeskBrowserProfileSession,
  JAGENTDESK_BROWSER_PROFILE_PARTITION,
  getJAgentDeskBrowserProfileSession,
  getJAgentDeskBrowserProfileSessions,
  listDiskHostBrowserProxyPartitions,
  listJAgentDeskBrowserProfileGuests,
  readHostBrowserProxyPartitions,
  readLegacyJAgentDeskBrowserIds,
} from "./features/browser-profile.js";
import {
  applyProxiedWebContentsPolicy,
  createElectronBrowserProxyController,
  getHostBrowserProxyPartition,
} from "./features/browser-proxy/index.js";
import { parseOpenProjectPathFromArgv } from "./open-project-routing.js";
import { PendingOpenProjectStore } from "./pending-open-project-store.js";
import { getDesktopSettingsStore } from "./settings/desktop-settings-electron.js";
import { clampWindowStateToWorkAreas, createWindowStateStore } from "./settings/window-state.js";
import {
  isDesktopManagedDaemonRunningSync,
  stopDesktopDaemonViaCli,
  stopManagedDaemonWithoutCli,
} from "./daemon/daemon-manager.js";
import { describeLaunch, readParentCommand } from "./diagnostics/launch-cause.js";
import {
  startDesktopHandoffServer,
  type DesktopHandoffOutcome,
  type DesktopHandoffServer,
} from "./features/desktop-handoff-server.js";
import { startBundleWatch } from "./system/bundle-watch.js";
import type { DesktopHandoffRequest } from "@jagentdesk/server/desktop-handoff";
import {
  createQuitLifecycle,
  stopDesktopManagedDaemonOnQuitIfNeeded,
} from "./daemon/quit-lifecycle.js";
import { runDesktopStartup } from "./desktop-startup.js";
import { autoUpdateInstalledSkills } from "./integrations/skills/index.js";
import {
  isBrowserScreencastRunning,
  registerBrowserAutomationIpc,
} from "./features/browser-automation/lazy-ipc.js";
import type { IpGeo, IpGeoResolver } from "./features/browser-geo/index.js";
import {
  answerDialog,
  getPendingDialog,
  installGuestDialogHandler,
  onDialogsChanged,
  openGuestPrompt,
} from "./features/browser-automation/guest-dialogs.js";
import { loadHeldGuestUrlAfterIdentity } from "./features/browser-guest-initial-load.js";
import {
  applySessionIdentity,
  currentIdentityRequestHeaders,
  ELECTRON_USER_AGENT,
  installGuestPermissionPolicy,
  applyStealthToWebContents,
  installNavigationClientHints,
  getActiveFingerprintProfile,
  isIdentityProtected,
  reapplyStealthToGuests,
  setActiveFingerprintProfile,
  setProxiedSessionCheck,
  setStealthEnabled,
} from "./features/browser-stealth.js";
import {
  extractOrigin,
  installAppSessionPermissions,
  resolveAppTrustedOrigin,
} from "./features/session-permissions.js";
import {
  applyProfileProxyToSession,
  loadProfileExtensions,
  proxyLogin,
} from "./features/browser-network.js";
import {
  BrowserFingerprintProfileSchema,
  type BrowserFingerprintProfile,
} from "@jagentdesk/protocol/browser-automation/fingerprint-profile";
import {
  deleteConnectedLogin,
  listConnectedLogins,
  saveConnectedLoginForContents,
} from "./features/browser-vault.js";
import { BrowserKeyboard } from "./features/browser-keyboard/index.js";
import {
  buildInternalLinkRoute,
  parseInternalLink,
  type JAgentDeskInternalLinkTarget,
} from "@jagentdesk/protocol/internal-link";
import { InternalNavigationInbox, parseInternalLinkFromArgv } from "./agent-navigation.js";
import {
  deliverMcpOAuthDeepLink,
  findMcpOAuthDeepLinkInArgv,
  isMcpOAuthDeepLink,
} from "./mcp-oauth-link.js";
import { isRunningUnderARM64Translation } from "./system/arm64-translation.js";

const DEV_SERVER_URL = process.env.EXPO_DEV_URL ?? "http://localhost:8081";
const APP_SCHEME = "jagentdesk";
const RELEASES_URL = "https://github.com/knoobdev/jagentdesk/releases/latest";
const JAGENTDESK_DEBUG = process.env.JAGENTDESK_DEBUG === "1";
const DISABLE_SINGLE_INSTANCE_LOCK = process.env.JAGENTDESK_DISABLE_SINGLE_INSTANCE_LOCK === "1";
const APP_NAME = process.env.JAGENTDESK_TEST_APP_NAME?.trim() || "JAgentDesk";
const pendingBrowserWindowOpenRequests = new PendingBrowserWindowOpenRequests();
const internalNavigationInbox = new InternalNavigationInbox<JAgentDeskInternalLinkTarget>();
const desktopAttachments = createDesktopAttachmentManager();

async function refuseRosettaBuild(): Promise<boolean> {
  if (process.platform !== "darwin" || !isRunningUnderARM64Translation()) {
    return false;
  }

  const result = await dialog.showMessageBox({
    type: "error",
    title: "Wrong JAgentDesk build",
    message: "This Intel build cannot run efficiently on Apple Silicon.",
    detail:
      "Download the macOS Apple Silicon build of JAgentDesk. Running the Intel build under Rosetta can make startup and every interaction extremely slow.",
    buttons: ["Open Apple Silicon release", "Quit"],
    defaultId: 0,
    cancelId: 1,
  });
  if (result.response === 0) {
    void shell.openExternal(RELEASES_URL);
  }
  app.exit(1);
  return true;
}

// A second-instance launch can arrive before the packaged protocol handler,
// IPC handlers, and first window exist. Wait for full bootstrap, not just
// app.whenReady(), before delivering navigation to the renderer.
let resolveBootstrapComplete: () => void;
const bootstrapComplete = new Promise<void>((resolve) => {
  resolveBootstrapComplete = resolve;
});
let bootstrapIsComplete = false;

app.setName(APP_NAME);

/** A path override the user asked for is unusable: log and quit before any window or profile. */
function exitOnBadPathOverride(message: string): never {
  log.error(`[startup] ${message}; quitting instead of using the default profile`);
  console.error(`[startup] ${message}; quitting instead of using the default profile`);
  process.exit(1);
}

// The desktop app must never discover or attach to a daemon owned by another
// installation (notably JAgentDesk). Keep the managed daemon's config, PID lock,
// Tailscale state, and status file in an app-owned home. The renderer settings
// continue to live in Electron's userData directory; this home is only for the
// daemon runtime and is intentionally isolated from legacy installs.
{
  // A relative home would mean something else to the daemon child; make it absolute here.
  const home = resolvePathOverride("JAGENTDESK_HOME", process.env.JAGENTDESK_HOME);
  if (home.kind === "invalid") exitOnBadPathOverride(home.message);
  process.env.JAGENTDESK_HOME =
    home.kind === "ok" ? home.dir : path.join(app.getPath("appData"), "JAgentDesk", "daemon");
}
// Keep the managed JAgentDesk daemon off JAgentDesk's legacy default port. This is
// also the port exposed by the embedded tsnet bridge, so every desktop status
// probe and every mobile tailnet connection refers to the same endpoint.
if (!process.env.JAGENTDESK_LISTEN) {
  process.env.JAGENTDESK_LISTEN = "127.0.0.1:6768";
}
// Packaged desktop builds keep the Go/tsnet bridge in Electron's resources
// directory. Point the daemon at that real filesystem path; an executable
// inside app.asar cannot be spawned on macOS (ENOTDIR).
const packagedTsnetBridge = path.join(process.resourcesPath, "bin", "tailnet-bridge");
if (!process.env.JAGENTDESK_TSNET_BRIDGE_BIN && existsSync(packagedTsnetBridge)) {
  process.env.JAGENTDESK_TSNET_BRIDGE_BIN = packagedTsnetBridge;
}

// go-ios for iPhones and iPads (spec 27.1), bundled per OS by scripts/fetch-go-ios.mjs; Linux ships
// one binary per architecture.
const packagedGoIos = path.join(
  process.resourcesPath,
  "bin",
  "go-ios",
  process.platform === "win32" ? "ios.exe" : goIosUnixName(),
);
if (!process.env.JAGENTDESK_GO_IOS_BIN && existsSync(packagedGoIos)) {
  process.env.JAGENTDESK_GO_IOS_BIN = packagedGoIos;
}

function goIosUnixName(): string {
  if (process.platform !== "linux") return "ios";
  return process.arch === "arm64" ? "ios-arm64" : "ios-amd64";
}

interface AttachedBrowserInput {
  browserId: string;
  serverId: string;
  workspaceId: string;
  webContentsId: number;
}

function readAttachedBrowserInput(input: unknown): AttachedBrowserInput | null {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return null;
  }
  const record = input as Record<string, unknown>;
  if (typeof record.browserId !== "string" || record.browserId.trim().length === 0) {
    return null;
  }
  if (typeof record.serverId !== "string" || record.serverId.trim().length === 0) {
    return null;
  }
  if (typeof record.workspaceId !== "string" || record.workspaceId.trim().length === 0) {
    return null;
  }
  if (
    typeof record.webContentsId !== "number" ||
    !Number.isInteger(record.webContentsId) ||
    record.webContentsId <= 0
  ) {
    return null;
  }
  return {
    browserId: record.browserId.trim(),
    serverId: record.serverId.trim(),
    workspaceId: record.workspaceId.trim(),
    webContentsId: record.webContentsId,
  };
}

function readActiveBrowserInput(
  input: unknown,
): { serverId: string; workspaceId: string; browserId: string | null } | null {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return null;
  }
  const record = input as Record<string, unknown>;
  if (typeof record.serverId !== "string" || record.serverId.trim().length === 0) {
    return null;
  }
  if (typeof record.workspaceId !== "string" || record.workspaceId.trim().length === 0) {
    return null;
  }
  const browserId = typeof record.browserId === "string" ? record.browserId.trim() : null;
  return {
    serverId: record.serverId.trim(),
    workspaceId: record.workspaceId.trim(),
    browserId: browserId || null,
  };
}

const browserKeyboard = new BrowserKeyboard(getJAgentDeskBrowserWebviewRegistry());
browserKeyboard.registerIpc();

// ADR-0065: tabs of a workspace on another host use that host's partition. Each one carries the
// same identity hooks as the shared profile; its loopback goes through the host's daemon and every
// other destination through the active profile's proxy (or direct).
const agenticHostSessions = new Set<Electron.Session>();
const browserProxy = createElectronBrowserProxyController({
  prepareSession: prepareHostBrowserSession,
  getUpstreamProxy: () => getActiveFingerprintProfile()?.proxy ?? null,
});
setProxiedSessionCheck((candidate) => browserProxy.manager.isProxiedSession(candidate));

/** UA, Accept-Language, Client Hints and the permission policy of the agentic browser. */
function installAgenticBrowserSessionHooks(browserSession: Electron.Session): void {
  applySessionIdentity(browserSession);
  installNavigationClientHints(browserSession);
  installGuestPermissionPolicy(browserSession);
}

async function prepareHostBrowserSession(hostSession: Electron.Session): Promise<void> {
  if (agenticHostSessions.has(hostSession)) {
    applySessionIdentity(hostSession);
    return;
  }
  installAgenticBrowserSessionHooks(hostSession);
  agenticHostSessions.add(hostSession);
  await loadProfileExtensions(hostSession, getActiveFingerprintProfile());
}

/** The shared profile plus every host partition prepared so far. */
function listAgenticBrowserSessions(): Electron.Session[] {
  return [session.fromPartition(JAGENTDESK_BROWSER_PROFILE_PARTITION), ...agenticHostSessions];
}

async function reapplyStealthToAllGuests(): Promise<void> {
  const allContents = webContents.getAllWebContents();
  await Promise.all(
    listAgenticBrowserSessions().map((browserSession) =>
      reapplyStealthToGuests(browserSession, allContents),
    ),
  );
}

function showBrowserWebviewContextMenu(
  win: BrowserWindow,
  contents: Electron.WebContents,
  params: Electron.ContextMenuParams,
): void {
  const menu = Menu.buildFromTemplate([
    ...buildStandardContextMenuItems(contents, params, {
      httpOnlyLinks: true,
      onOpenLink: (url) => {
        void externalUrlOpener.open(url, { parentWindow: win }).catch((error) => {
          log.warn("[browser-webview] failed to open context menu link", error);
        });
      },
    }),
    ...(app.isPackaged
      ? []
      : [
          { type: "separator" as const },
          {
            label: "Inspect Element",
            click: () => {
              log.info("[browser-devtools] inspect-element.request", {
                webContentsId: contents.id,
                browserId: getJAgentDeskBrowserIdForWebContents(contents),
                x: params.x,
                y: params.y,
                isDevToolsOpened: contents.isDevToolsOpened(),
              });
              contents.openDevTools({ mode: "detach" });
              contents.inspectElement(params.x, params.y);
              log.info("[browser-devtools] inspect-element.done", {
                webContentsId: contents.id,
                isDevToolsOpened: contents.isDevToolsOpened(),
              });
            },
          },
        ]),
  ]);
  menu.popup({ window: win });
}

function getBrowserPopupWindowOptions(
  mainWindow: BrowserWindow,
  openerSession: Electron.Session,
): Electron.BrowserWindowConstructorOptions {
  return {
    parent: mainWindow,
    show: true,
    autoHideMenuBar: true,
    // A popup stays in its opener's partition: same identity, same host routing (ADR-0065).
    webPreferences: buildBrowserPopupWebPreferences(openerSession),
  };
}

function installBrowserWindowOpenHandler(input: {
  contents: Electron.WebContents;
  sourceContents: Electron.WebContents;
  mainWindow: BrowserWindow;
}): void {
  const { contents, sourceContents, mainWindow } = input;

  contents.setWindowOpenHandler(({ url, disposition, frameName, features, postBody }) => {
    const decision = decideBrowserWindowOpenRequest({
      url,
      disposition,
      frameName,
      features,
      hasPostBody: postBody !== undefined && postBody !== null,
    });

    if (decision.kind === "deny") {
      return { action: "deny" };
    }
    if (decision.kind === "popup") {
      return {
        action: "allow",
        overrideBrowserWindowOptions: getBrowserPopupWindowOptions(mainWindow, contents.session),
      };
    }

    const sourceBrowserId = getJAgentDeskBrowserIdForWebContents(sourceContents);
    if (sourceBrowserId) {
      mainWindow.webContents.send(BROWSER_NEW_TAB_REQUEST_EVENT, {
        sourceBrowserId,
        url: decision.url,
      });
    } else {
      pendingBrowserWindowOpenRequests.add(sourceContents.id, decision.url);
    }
    return { action: "deny" };
  });

  contents.on("did-create-window", (popupWindow) => {
    const popupContents = popupWindow.webContents;
    applyProxiedWebContentsPolicy(popupContents, browserProxy.manager);
    registerBrowserWebviewNavigationGuards(popupContents);
    // Popups share the opener's agentic-browser session, so they get the same identity.
    void applyStealthToWebContents(popupContents);
    popupContents.on("context-menu", (_event, params) => {
      showBrowserWebviewContextMenu(popupWindow, popupContents, params);
    });
    installBrowserWindowOpenHandler({
      contents: popupContents,
      sourceContents,
      mainWindow,
    });
  });
}

// In dev mode, detect git worktrees and isolate each instance so multiple
// Electron windows can run side-by-side (separate userData = separate lock).
let devWorktreeName: string | null = null;
const forcedUserData = resolvePathOverride(
  "JAGENTDESK_ELECTRON_USER_DATA_DIR",
  process.env.JAGENTDESK_ELECTRON_USER_DATA_DIR,
);
if (forcedUserData.kind === "invalid") exitOnBadPathOverride(forcedUserData.message);
if (forcedUserData.kind === "ok") {
  try {
    app.setPath("userData", forcedUserData.dir);
  } catch (error) {
    // Never continue on the default profile when an isolated one was asked for.
    exitOnBadPathOverride(
      `JAGENTDESK_ELECTRON_USER_DATA_DIR ${forcedUserData.dir}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  log.info("[dev-user-data] forced userData dir:", forcedUserData.dir);
} else if (!app.isPackaged) {
  try {
    const topLevel = execFileSync("git", ["rev-parse", "--show-toplevel"], {
      encoding: "utf-8",
      timeout: 3000,
      windowsHide: true,
    }).trim();
    devWorktreeName = path.basename(topLevel);
    // Main checkout (e.g. "jagentdesk") gets default userData — only worktrees diverge.
    const commonDir = path.resolve(
      topLevel,
      execFileSync("git", ["rev-parse", "--git-common-dir"], {
        cwd: topLevel,
        encoding: "utf-8",
        timeout: 3000,
        windowsHide: true,
      }).trim(),
    );
    const isWorktree = path.resolve(topLevel, ".git") !== commonDir;
    if (isWorktree) {
      app.setPath("userData", path.join(app.getPath("appData"), `JAgentDesk-${devWorktreeName}`));
      log.info("[worktree] isolated userData for worktree:", devWorktreeName);
    } else {
      devWorktreeName = null;
    }
  } catch {
    devWorktreeName = null;
  }
}

// AppImage runtimes mount the app from /tmp under the user's UID, so the SUID
// chrome-sandbox helper we ship in .deb/.rpm cannot work there. Disable the
// sandbox only in that case; .deb/.rpm keep the sandbox on, matching VS Code.
if (process.platform === "linux" && process.env.APPIMAGE) {
  app.commandLine.appendSwitch("no-sandbox");
}

// Allow users to pass Chromium flags via JAGENTDESK_ELECTRON_FLAGS for debugging
// rendering issues (e.g. "--disable-gpu --ozone-platform=x11").
// Must run before app.whenReady().
const electronFlags = process.env.JAGENTDESK_ELECTRON_FLAGS?.trim();
if (electronFlags) {
  for (const token of electronFlags.split(/\s+/)) {
    const [key, ...rest] = token.replace(/^--/, "").split("=");
    app.commandLine.appendSwitch(key, rest.join("=") || undefined);
  }
  log.info("[electron-flags]", electronFlags);
}

const APP_TRUSTED_ORIGIN = resolveAppTrustedOrigin({
  isPackaged: app.isPackaged,
  appScheme: APP_SCHEME,
  devServerUrl: DEV_SERVER_URL,
});
const externalProtocolPolicy = createExternalProtocolPolicy({
  userDataPath: app.getPath("userData"),
  prompt: showExternalProtocolPrompt,
  onStorageError: (error) => {
    log.warn("[external-protocol] failed to read or persist allowed protocols", error);
  },
});
const externalUrlOpener = createExternalUrlOpener({
  openExternal: openExternalUrl,
  openInternal: async (target, options) => {
    focusExistingWindowOnNavigation(target, options?.parentWindow ?? null);
  },
  policy: externalProtocolPolicy,
  trustedOrigin: APP_TRUSTED_ORIGIN,
});

let pendingOpenProjectPath = parseOpenProjectPathFromArgv({
  argv: process.argv,
  isDefaultApp: process.defaultApp,
});
let pendingInternalNavigation = parseInternalLinkFromArgv(process.argv);
const launchMcpOAuthLink = findMcpOAuthDeepLinkInArgv(process.argv);

// ADR-0075 §5: who opened the app. Logged on every start, debug or not.
log.info(
  "[launch]",
  describeLaunch({
    argv: process.argv,
    cwd: process.cwd(),
    ppid: process.ppid,
    openProjectPath: pendingOpenProjectPath,
    // An MCP sign-in redirect carries an authorization code: name it, never log it.
    agentLink: launchMcpOAuthLink
      ? "jagentdesk://mcp/oauth (redacted)"
      : (process.argv.find((arg) => arg.startsWith("jagentdesk:")) ?? null),
    parentCommand: readParentCommand(process.ppid),
  }),
);

// Each window pulls its own pending open-project path on mount, keyed by
// webContents id, so deep-linked windows (second-instance launches, the
// in-app "Open in new window" action) land on the right project without
// racing a global.
const pendingOpenProjectStore = new PendingOpenProjectStore();

if (JAGENTDESK_DEBUG) {
  log.info(
    "[open-project] argv:",
    process.argv.map((arg) =>
      isMcpOAuthDeepLink(arg) ? "jagentdesk://mcp/oauth (redacted)" : arg,
    ),
  );
  log.info("[open-project] isDefaultApp:", process.defaultApp);
  log.info("[open-project] pendingOpenProjectPath:", pendingOpenProjectPath);
}

// The renderer pulls the pending path on mount via IPC — this avoids
// a race where the push event arrives before React registers its listener.
ipcMain.handle("jagentdesk:get-pending-open-project", (event) => {
  const webContentsId = event.sender.id;
  const result = pendingOpenProjectStore.take(webContentsId);
  log.info("[open-project] renderer requested pending path:", {
    webContentsId,
    pendingPath: result,
  });
  return result;
});

ipcMain.handle("jagentdesk:agent-navigation:ready", (event) => {
  return internalNavigationInbox.windowReady(event.sender.id);
});

// The renderer measures the element in page CSS pixels, while capturePage
// takes device-independent pixels, so the guest's zoom factor scales the region.
function normalizeBrowserCaptureRect(
  rect: unknown,
  zoomFactor: number,
): { x: number; y: number; width: number; height: number } | null {
  if (!rect || typeof rect !== "object") {
    return null;
  }
  const candidate = rect as Record<string, unknown>;
  const x = candidate.x;
  const y = candidate.y;
  const width = candidate.width;
  const height = candidate.height;
  if (
    typeof x !== "number" ||
    typeof y !== "number" ||
    typeof width !== "number" ||
    typeof height !== "number" ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null;
  }
  return {
    x: Math.max(0, Math.round(x * zoomFactor)),
    y: Math.max(0, Math.round(y * zoomFactor)),
    width: Math.round(width * zoomFactor),
    height: Math.round(height * zoomFactor),
  };
}

// Settles once empty per-tab profile directories are pruned; the IPC handlers that may open a
// per-tab partition wait for it so a directory is never deleted while Chromium opens it.
let perTabBrowserProfileCleanup: Promise<void> = Promise.resolve();

async function prunePerTabBrowserProfiles(): Promise<void> {
  try {
    const result = await pruneEmptyPerTabBrowserProfiles({
      userDataPath: app.getPath("userData"),
      logKept: (name, data) => {
        log.info("[browser-profile] kept per-tab profile with site data", { name, data });
      },
      logFailure: (name, error) => {
        log.warn("[browser-profile] failed to remove empty per-tab profile", { name, error });
      },
    });
    if (result.removed.length > 0) {
      log.info("[browser-profile] removed empty per-tab profiles", {
        count: result.removed.length,
      });
    }
  } catch (error) {
    log.warn("[browser-profile] per-tab profile cleanup failed", { error });
  }
}

function startPerTabBrowserProfileCleanup(): void {
  perTabBrowserProfileCleanup = prunePerTabBrowserProfiles();
}

ipcMain.handle("jagentdesk:browser:register-attached", (event, rawInput: unknown) => {
  const input = readAttachedBrowserInput(rawInput);
  if (!input) {
    throw new Error("Invalid attached browser registration");
  }
  const registered = registerAttachedJAgentDeskBrowser({
    ...input,
    sender: event.sender,
    profileSession: getJAgentDeskBrowserProfileSession(session),
    isAllowedSession: (candidate) => browserProxy.manager.isProxiedSession(candidate),
    hostSessionForServer: (serverId) =>
      session.fromPartition(getHostBrowserProxyPartition(serverId)),
    findWebContents: (webContentsId) => webContents.fromId(webContentsId) ?? null,
  });
  if (!registered) {
    throw new Error("Attached browser registration was rejected");
  }
  const guest = webContents.fromId(input.webContentsId);
  if (!guest) {
    throw new Error("Attached browser guest disappeared after registration");
  }
  browserKeyboard.attach({ contents: guest, hostContents: event.sender });
  log.info("[browser-webview] registered", {
    browserId: input.browserId,
    webContentsId: input.webContentsId,
    registeredBrowserIds: listRegisteredJAgentDeskBrowserIds(),
  });
  for (const url of pendingBrowserWindowOpenRequests.take(input.webContentsId)) {
    event.sender.send(BROWSER_NEW_TAB_REQUEST_EVENT, {
      sourceBrowserId: input.browserId,
      url,
    });
  }
});

ipcMain.handle(
  "jagentdesk:browser:unregister-workspace-browser",
  async (event, browserId: unknown) => {
    if (typeof browserId === "string" && browserId.trim().length > 0) {
      const normalizedBrowserId = browserId.trim();
      const hasOtherHost = getJAgentDeskBrowserWebviewRegistry().hasBrowserInOtherHostWindow(
        event.sender.id,
        normalizedBrowserId,
      );
      unregisterJAgentDeskBrowserFromHost(event.sender.id, normalizedBrowserId);
      // COMPAT(browserProfile): added in v0.1.108; remove after 2027-01-15.
      // Only a per-tab profile that already exists is cleared: fromPartition creates the
      // directory, and closing a tab must not leave an empty one behind (spec 04 §27d.4).
      await perTabBrowserProfileCleanup;
      const legacyProfile =
        hasOtherHost ||
        !perTabBrowserProfileDirectoryExists(app.getPath("userData"), normalizedBrowserId)
          ? null
          : getLegacyJAgentDeskBrowserProfileSession(session, normalizedBrowserId);
      if (legacyProfile) {
        try {
          await clearJAgentDeskBrowserProfile({
            profileSessions: [legacyProfile],
            listGuests: () => [],
            logReloadError: () => {},
          });
        } catch (error) {
          log.warn("[browser-profile] failed to clear legacy tab profile", {
            browserId: normalizedBrowserId,
            error,
          });
        }
      }
    }
  },
);

ipcMain.handle("jagentdesk:browser:set-workspace-active-browser", (event, rawInput: unknown) => {
  const input = readActiveBrowserInput(rawInput);
  if (input) {
    setWorkspaceActiveJAgentDeskBrowserId({ ...input, hostWebContentsId: event.sender.id });
  }
});

ipcMain.handle("jagentdesk:browser:focus", (event, browserId: unknown): boolean => {
  if (typeof browserId !== "string" || browserId.trim().length === 0) {
    return false;
  }
  const contents = getJAgentDeskBrowserWebContentsForHostWindow(browserId, event.sender.id);
  if (!contents) {
    return false;
  }
  contents.focus();
  return true;
});

// The tab strip and the browser tabs list show a tab's favicon only as the data: URL main fetched
// through the tab's session with its identity (browser-webviews/favicons.ts), never by URL.
ipcMain.handle(
  "jagentdesk:browser:resolve-favicon",
  async (event, browserId: unknown, url: unknown): Promise<string | null> => {
    if (typeof browserId !== "string" || typeof url !== "string") return null;
    const contents = getJAgentDeskBrowserWebContentsForHostWindow(browserId, event.sender.id);
    return contents ? resolveJAgentDeskBrowserFavicon(contents, url) : null;
  },
);

ipcMain.handle("jagentdesk:browser:open-devtools", (event, browserId: unknown) => {
  if (typeof browserId !== "string" || browserId.trim().length === 0) {
    const result = {
      ok: false,
      reason: "invalid-browser-id",
      browserId,
      registeredBrowserIds: listRegisteredJAgentDeskBrowserIds(),
    };
    log.warn("[browser-devtools] open-devtools.invalid", result);
    return result;
  }
  const contents = getJAgentDeskBrowserWebContentsForHostWindow(browserId, event.sender.id);
  if (!contents) {
    const result = {
      ok: false,
      reason: "browser-webcontents-not-found",
      browserId,
      registeredBrowserIds: listRegisteredJAgentDeskBrowserIds(),
    };
    log.warn("[browser-devtools] open-devtools.not-found", result);
    return result;
  }
  log.info("[browser-devtools] open-devtools.request", {
    browserId,
    webContentsId: contents.id,
    isDestroyed: contents.isDestroyed(),
    isDevToolsOpened: contents.isDevToolsOpened(),
    registeredBrowserIds: listRegisteredJAgentDeskBrowserIds(),
  });
  contents.openDevTools({ mode: "detach" });
  const result = {
    ok: true,
    reason: "opened",
    browserId,
    webContentsId: contents.id,
    isDevToolsOpened: contents.isDevToolsOpened(),
  };
  log.info("[browser-devtools] open-devtools.done", result);
  return result;
});

const IP_GEO_WAIT_MS = 4_000;
// The geo database reader and the timezone table load with the first profile that is located
// from its exit IP, not at launch (spec 47.1).
let ipGeo: Promise<{
  resolver: IpGeoResolver;
  applyIpGeo: typeof import("./features/browser-geo/index.js").applyIpGeo;
}> | null = null;

function loadIpGeo() {
  ipGeo ??= import("./features/browser-geo/index.js").then(({ IpGeoResolver, applyIpGeo }) => ({
    resolver: new IpGeoResolver({
      dataDir: path.join(app.getPath("userData"), "geoip"),
      download: (url, init) => net.fetch(url, init),
    }),
    applyIpGeo,
  }));
  return ipGeo;
}

/**
 * Timezone, locale and languages from the exit IP, unless the profile was set by
 * hand. The first lookup may have to download the database: then the profile is applied with
 * its own values and located once the lookup finishes.
 */
async function locateProfile(
  browserSession: Electron.Session,
  profile: BrowserFingerprintProfile,
): Promise<BrowserFingerprintProfile> {
  if (profile.geoFromIp === false) return profile;
  const { resolver, applyIpGeo } = await loadIpGeo();
  const lookup = resolver.resolve((url, init) => browserSession.fetch(url, init));
  const geo = await Promise.race([
    lookup,
    new Promise<undefined>((resolve) => setTimeout(resolve, IP_GEO_WAIT_MS)),
  ]);
  if (geo === undefined) {
    void lookup.then((late) => applyLateIpGeo(profile, late));
    return profile;
  }
  if (!geo) return profile;
  log.info("[browser-geo] profile located", { profileId: profile.id, ...geo });
  return applyIpGeo(profile, geo);
}

/** A lookup that finished after the profile was applied with its own values. */
async function applyLateIpGeo(
  profile: BrowserFingerprintProfile,
  late: IpGeo | null,
): Promise<void> {
  if (!late || getActiveFingerprintProfile()?.id !== profile.id) return;
  const { applyIpGeo } = await loadIpGeo();
  setActiveFingerprintProfile(applyIpGeo(profile, late));
  for (const agenticSession of listAgenticBrowserSessions()) {
    applySessionIdentity(agenticSession);
  }
  await reapplyStealthToAllGuests();
  log.info("[browser-geo] profile located", { profileId: profile.id, ...late });
}

// Agentic-tab JavaScript dialogs (ADR-0025): the tab's dialog bar reads and answers them.
ipcMain.handle("jagentdesk:browser:get-dialog", (event, browserId: unknown) => {
  if (typeof browserId !== "string") return null;
  const contents = getJAgentDeskBrowserWebContentsForHostWindow(browserId, event.sender.id);
  return contents ? getPendingDialog(contents.id) : null;
});

ipcMain.handle(
  "jagentdesk:browser:answer-dialog",
  (event, browserId: unknown, answer: { action?: unknown; text?: unknown } | null) => {
    if (typeof browserId !== "string") return null;
    const contents = getJAgentDeskBrowserWebContentsForHostWindow(browserId, event.sender.id);
    if (!contents) return null;
    return answerDialog(contents.id, {
      action: answer?.action === "accept" ? "accept" : "dismiss",
      ...(typeof answer?.text === "string" ? { text: answer.text } : {}),
      by: "user",
    });
  },
);

// prompt() from an agentic tab's main frame (features/browser-keyboard/guest-preload.ts). The
// page stays blocked on this sync message until the dialog is answered.
const GUEST_PROMPT_CHANNEL = "jagentdesk:browser-guest-prompt";
ipcMain.on(GUEST_PROMPT_CHANNEL, (event, message: unknown, defaultValue: unknown) => {
  const opened = openGuestPrompt(
    event.sender,
    {
      message: typeof message === "string" ? message : "",
      defaultValue: typeof defaultValue === "string" ? defaultValue : "",
    },
    (ok, text) => {
      event.returnValue = ok ? text : null;
    },
  );
  if (!opened) event.returnValue = null;
});

onDialogsChanged(({ contentsId, pendingDialog }) => {
  const contents = webContents.fromId(contentsId);
  const browserId = contents ? getJAgentDeskBrowserIdForWebContents(contents) : null;
  const host = contents?.hostWebContents;
  if (!browserId || !host || host.isDestroyed()) return;
  host.send(BROWSER_DIALOG_EVENT, { browserId, pendingDialog });
});

// Spec 47.1: a parked tab nobody used for 5 minutes sleeps; the window asks first, then destroys
// its webview, and scrolls the woken guest back (browser-webviews/tab-sleep.ts).
ipcMain.handle("jagentdesk:browser:prepare-sleep", (event, browserId: unknown) => {
  if (typeof browserId !== "string" || browserId.trim().length === 0) {
    return { ok: false, reason: "not-found" };
  }
  return prepareJAgentDeskBrowserTabSleep({
    browserId,
    hostWebContentsId: event.sender.id,
    pendingDialog: (contentsId) => getPendingDialog(contentsId) !== null,
    screencast: isBrowserScreencastRunning,
  });
});

ipcMain.handle("jagentdesk:browser:finish-wake", (event, browserId: unknown) => {
  if (typeof browserId !== "string" || browserId.trim().length === 0) return false;
  return finishJAgentDeskBrowserTabWake(browserId, event.sender.id);
});

ipcMain.handle("jagentdesk:browser:list-live-tabs", (event) =>
  listLiveJAgentDeskBrowserTabs(event.sender.id),
);

// "Clear browser data" clears the shared profile and every host partition (ADR-0065 §3): the
// ones prepared this run, the ones of the hosts the app knows, and the ones left on disk.
ipcMain.handle(
  "jagentdesk:browser:clear-profile",
  async (_event, rawLegacyBrowserIds: unknown, rawHostServerIds?: unknown) => {
    await perTabBrowserProfileCleanup;
    const userDataPath = app.getPath("userData");
    const hostPartitions = [
      ...browserProxy.manager.listKnownPartitions(),
      ...readHostBrowserProxyPartitions(rawHostServerIds),
      ...listDiskHostBrowserProxyPartitions(userDataPath),
    ];
    const profileSessions = getJAgentDeskBrowserProfileSessions(
      session,
      readLegacyJAgentDeskBrowserIds(rawLegacyBrowserIds).filter((browserId) =>
        perTabBrowserProfileDirectoryExists(userDataPath, browserId),
      ),
      hostPartitions,
    );
    await clearJAgentDeskBrowserProfile({
      profileSessions,
      listGuests: () =>
        listJAgentDeskBrowserProfileGuests({
          profileSessions,
          webContents: webContents.getAllWebContents(),
        }),
      logReloadError: (webContentsId, error) => {
        log.warn("[browser-profile] failed to reload guest", { webContentsId, error });
      },
    });
  },
);

ipcMain.handle(
  "jagentdesk:browser:capture-element",
  async (event, browserId: unknown, rect: unknown) => {
    if (typeof browserId !== "string" || browserId.trim().length === 0) {
      return null;
    }
    const contents = getJAgentDeskBrowserWebContentsForHostWindow(browserId, event.sender.id);
    if (!contents || contents.isDestroyed()) {
      return null;
    }
    const captureRect = normalizeBrowserCaptureRect(rect, contents.getZoomFactor());
    if (!captureRect) {
      return null;
    }
    try {
      // The rect is already scaled to the guest's device-independent pixels.
      const image = await contents.capturePage(captureRect);
      if (image.isEmpty()) {
        return null;
      }
      return image.toDataURL();
    } catch (error) {
      log.warn("[browser-capture] capture-element.failed", {
        browserId,
        error: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
  },
);

ipcMain.handle("jagentdesk:browser:copy-element", (_event, payload: unknown): boolean => {
  if (!payload || typeof payload !== "object") {
    return false;
  }
  const { text, imageDataUrl } = payload as { text?: unknown; imageDataUrl?: unknown };
  const copyText = typeof text === "string" && text.length > 0 ? text : null;

  // Resolve the image first so we can write the clipboard exactly once and
  // avoid flashing an intermediate text-only state.
  let image: Electron.NativeImage | null = null;
  if (typeof imageDataUrl === "string" && imageDataUrl.startsWith("data:image")) {
    try {
      const candidate = nativeImage.createFromDataURL(imageDataUrl);
      if (!candidate.isEmpty()) {
        image = candidate;
      }
    } catch (error) {
      log.warn("[browser-capture] copy-element.image-failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  // Writing from the main process avoids the renderer's navigator.clipboard
  // NotAllowedError, which fires when focus is inside the guest <webview>.
  if (copyText && image) {
    clipboard.write({ text: copyText, image });
    return true;
  }
  if (image) {
    clipboard.writeImage(image);
    return true;
  }
  if (copyText) {
    clipboard.writeText(copyText);
    return true;
  }
  return false;
});

ipcMain.handle("jagentdesk:browser:set-stealth", async (_event, enabled: unknown) => {
  const on = enabled === true;
  setStealthEnabled(on);
  log.info("[browser-stealth] toggled", { enabled: on });
  await reapplyStealthToAllGuests();
  return on;
});

// Set (or clear) the active fingerprint profile. The renderer resolves the active
// profile from the daemon config and pushes it here; we hold it for the per-guest
// stealth injection (browser-stealth) and apply its session-level parts (proxy +
// extensions) to the shared agentic-browser session now. `null` clears it.
ipcMain.handle(
  "jagentdesk:browser:set-fingerprint-profile",
  async (_event, raw: unknown): Promise<{ ok: boolean; extensions?: string[] }> => {
    if (raw == null) {
      setActiveFingerprintProfile(null);
      const browserSession = session.fromPartition(JAGENTDESK_BROWSER_PROFILE_PARTITION);
      await applyProfileProxyToSession(browserSession, null);
      await closeHostSessionConnections();
      for (const agenticSession of listAgenticBrowserSessions()) {
        applySessionIdentity(agenticSession);
      }
      await reapplyStealthToAllGuests();
      log.info("[browser-stealth] active profile cleared");
      return { ok: true };
    }
    const parsed = BrowserFingerprintProfileSchema.safeParse(raw);
    if (!parsed.success) {
      log.warn("[browser-stealth] invalid fingerprint profile", {
        error: parsed.error.message,
      });
      return { ok: false };
    }
    const browserSession = session.fromPartition(JAGENTDESK_BROWSER_PROFILE_PARTITION);
    // The proxy first: the exit IP that locates the profile is the proxy's.
    await applyProfileProxyToSession(browserSession, parsed.data);
    const profile = await locateProfile(browserSession, parsed.data);
    setActiveFingerprintProfile(profile);
    // Host partitions read the profile's proxy per connection; drop the pooled ones so the next
    // request already leaves through the new proxy (ADR-0065 §2).
    await closeHostSessionConnections();
    // Session UA + Accept-Language first (covers every request), then each open guest's
    // engine overrides and init scripts, so the change also reaches tabs already open.
    const agenticSessions = listAgenticBrowserSessions();
    for (const agenticSession of agenticSessions) {
      applySessionIdentity(agenticSession);
    }
    await reapplyStealthToAllGuests();
    let extensions: string[] = [];
    for (const agenticSession of agenticSessions) {
      const loaded = await loadProfileExtensions(agenticSession, profile);
      if (agenticSession === browserSession) extensions = loaded;
    }
    // Content scripts only inject on a navigation AFTER the extension is loaded, so
    // an already-open guest won't get them until it reloads. Reload the open browser
    // guests on these partitions so a just-loaded extension takes effect immediately.
    if (extensions.length > 0) {
      for (const contents of webContents.getAllWebContents()) {
        if (
          !contents.isDestroyed() &&
          contents.getType() === "webview" &&
          agenticSessions.includes(contents.session)
        ) {
          try {
            contents.reload();
          } catch (error) {
            log.warn("[browser-stealth] guest reload after extension load failed", {
              webContentsId: contents.id,
              error: error instanceof Error ? error.message : String(error),
            });
          }
        }
      }
    }
    log.info("[browser-stealth] active profile set", {
      profileId: profile.id,
      extensions: extensions.length,
    });
    return { ok: true, extensions };
  },
);

async function closeHostSessionConnections(): Promise<void> {
  await Promise.all(
    [...agenticHostSessions].map((hostSession) =>
      hostSession.closeAllConnections().catch((error: unknown) => {
        log.warn("[browser-proxy] closeAllConnections failed", { error: String(error) });
      }),
    ),
  );
}

// Authenticated proxies: answer the proxy's auth challenge with the active
// profile's credentials. Only fires for proxy (not server) auth.
app.on("login", (event, _webContents, _request, authInfo, callback) => {
  if (!authInfo.isProxy) {
    return;
  }
  const creds = proxyLogin(getActiveFingerprintProfile());
  if (creds) {
    event.preventDefault();
    callback(creds.username, creds.password);
  }
});

ipcMain.handle("jagentdesk:browser:list-connected-logins", async () => {
  return listConnectedLogins();
});

ipcMain.handle("jagentdesk:browser:save-connected-login", async (event, browserId: unknown) => {
  if (typeof browserId !== "string" || browserId.trim().length === 0) {
    return null;
  }
  const contents = getJAgentDeskBrowserWebContentsForHostWindow(browserId, event.sender.id);
  if (!contents || contents.isDestroyed()) {
    return null;
  }
  try {
    return await saveConnectedLoginForContents(contents);
  } catch (error) {
    log.warn("[browser-vault] save-connected-login.failed", { browserId, error: String(error) });
    return null;
  }
});

ipcMain.handle("jagentdesk:browser:delete-connected-login", async (_event, domain: unknown) => {
  if (typeof domain !== "string" || domain.trim().length === 0) {
    return;
  }
  try {
    await deleteConnectedLogin(domain);
  } catch (error) {
    log.warn("[browser-vault] delete-connected-login.failed", { domain, error: String(error) });
  }
});

protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true },
  },
]);

// ---------------------------------------------------------------------------
// Window creation
// ---------------------------------------------------------------------------

function getPreloadPath(): string {
  return path.join(__dirname, "preload.js");
}

function getBrowserKeyboardPreloadPath(): string {
  return path.join(__dirname, "features", "browser-keyboard", "guest-preload.js");
}

function getAppDistDir(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, "app-dist");
  }

  return path.resolve(__dirname, "../../app/dist");
}

function getWindowIconCandidates(): string[] {
  if (app.isPackaged) {
    if (process.platform === "win32") {
      return [
        path.join(process.resourcesPath, "icon.ico"),
        path.join(process.resourcesPath, "icon.png"),
      ];
    }
    return [path.join(process.resourcesPath, "icon.png")];
  }
  if (process.platform === "win32") {
    return [
      path.resolve(__dirname, "../assets/icon.ico"),
      path.resolve(__dirname, "../assets/icon.png"),
    ];
  }
  return [path.resolve(__dirname, "../assets/icon.png")];
}

function getWindowIconPath(): string | null {
  const candidates = getWindowIconCandidates();
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

function applyAppIcon(): void {
  // Packaged apps keep the bundle icon (and its macOS system appearance). Setting the dock icon
  // decodes the 1024 px PNG into ~32 MB of CoreGraphics images that the main process keeps for
  // its lifetime (spec 47.1). Dev runs still need it: their bundle is Electron's.
  if (app.isPackaged || process.platform !== "darwin") {
    return;
  }

  const iconPath = getWindowIconPath();
  if (!iconPath) {
    return;
  }

  const icon = nativeImage.createFromPath(iconPath);
  if (icon.isEmpty()) {
    return;
  }

  app.dock?.setIcon(icon);
}

// Work areas with the primary display first, so window-state clamping treats
// it as the fallback. getAllDisplays() order is not guaranteed to lead with it.
function getWorkAreasPrimaryFirst(): Electron.Rectangle[] {
  const primary = screen.getPrimaryDisplay();
  const others = screen.getAllDisplays().filter((display) => display.id !== primary.id);
  return [primary, ...others].map((display) => display.workArea);
}

const browserHostComputerName =
  hostname()
    .replace(/\.local$/i, "")
    .trim()
    .slice(0, 120) || "Desktop";
const browserHostSessionCode = randomBytes(3).toString("hex").toUpperCase();

/** The OS version a host's Connected clients list shows for this desktop (Paseo #11902). */
function resolveDesktopOsVersion(): string | undefined {
  if (process.platform === "linux") {
    try {
      const content = readFileSync("/etc/os-release", "utf8");
      const match = content.match(/^PRETTY_NAME=(?:"([^"\n]+)"|'([^'\n]+)'|([^\n]+))$/m);
      const prettyName = (match?.[1] ?? match?.[2] ?? match?.[3] ?? "").trim();
      if (prettyName) {
        return prettyName.slice(0, 48);
      }
    } catch {
      // Fall through to Electron's process.getSystemVersion() when /etc/os-release is unavailable.
    }
  }
  const systemVersion =
    typeof process.getSystemVersion === "function" ? process.getSystemVersion().trim() : "";
  return systemVersion ? systemVersion.slice(0, 48) : undefined;
}

const desktopOsVersion = resolveDesktopOsVersion();
let browserHostWindowNumber = 0;

async function createWindow(
  options: {
    initialRoute?: string | null;
    pendingOpenProjectPath?: string | null;
    restoreWindowState?: boolean;
  } = {},
): Promise<BrowserWindow> {
  const iconPath = getWindowIconPath();
  const systemTheme = resolveSystemWindowTheme();

  // Only the first window of a session restores and persists saved geometry.
  // Additional windows (⌘N, second-instance, "Open in new window") open at the
  // default size and let the OS cascade them, so they neither stack on top of
  // the restored window nor fight over the single window-state store.
  const restoreWindowState = options.restoreWindowState ?? false;
  const windowStateStore = restoreWindowState
    ? createWindowStateStore({ userDataPath: app.getPath("userData") })
    : null;
  const savedWindowState = windowStateStore ? await windowStateStore.load() : null;
  const restoredWindowState = savedWindowState
    ? clampWindowStateToWorkAreas(savedWindowState, getWorkAreasPrimaryFirst())
    : null;

  const title = devWorktreeName ? `${APP_NAME} (${devWorktreeName})` : APP_NAME;
  const browserHostLabel = `${browserHostComputerName} · Window ${++browserHostWindowNumber} (${browserHostSessionCode})`;
  const mainWindow = new BrowserWindow({
    title,
    ...resolveWindowBounds(restoredWindowState),
    show: false,
    backgroundColor: getWindowBackgroundColor(systemTheme),
    ...(iconPath ? { icon: iconPath } : {}),
    ...getMainWindowChromeOptions({
      platform: process.platform,
      theme: systemTheme,
    }),
    webPreferences: {
      preload: getPreloadPath(),
      additionalArguments: [
        `--jagentdesk-browser-host-label=${browserHostLabel}`,
        `--jagentdesk-browser-host-instance-id=${randomUUID()}`,
        `--jagentdesk-device-name=${browserHostComputerName}`,
        ...(desktopOsVersion ? [`--jagentdesk-os-version=${desktopOsVersion}`] : []),
      ],
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
    },
  });
  // The process default User-Agent follows the agentic-browser identity (browser-stealth.ts);
  // the app window keeps Electron's own.
  mainWindow.webContents.setUserAgent(ELECTRON_USER_AGENT);

  let windowShown = false;
  const showWindow = () => {
    if (windowShown || mainWindow.isDestroyed()) return;
    windowShown = true;
    mainWindow.show();
  };
  const windowShowFallback = setTimeout(showWindow, 5_000);

  const webContentsId = mainWindow.webContents.id;
  desktopAttachments.registerWindow(webContentsId);
  pendingOpenProjectStore.set(webContentsId, options.pendingOpenProjectPath);
  mainWindow.webContents.on("did-start-navigation", (_event, url, isSameDocument, isMainFrame) => {
    if (
      isMainFrame &&
      !isSameDocument &&
      APP_TRUSTED_ORIGIN !== null &&
      extractOrigin(url) === APP_TRUSTED_ORIGIN
    ) {
      internalNavigationInbox.windowLoading(webContentsId);
      desktopAttachments.windowLoading(webContentsId);
    }
  });
  mainWindow.webContents.once("destroyed", () => {
    desktopAttachments.unregisterWindow(webContentsId);
  });
  watchJAgentDeskBrowserHostTeardown(mainWindow.webContents);
  mainWindow.on("closed", () => {
    clearTimeout(windowShowFallback);
    pendingOpenProjectStore.delete(webContentsId);
    internalNavigationInbox.removeWindow(webContentsId);
    desktopAttachments.unregisterWindow(webContentsId);
    unregisterJAgentDeskBrowserHost(webContentsId);
    browserKeyboard.detachHost(webContentsId);
  });

  if (devWorktreeName) {
    app.dock?.setBadge(devWorktreeName);
  }

  if (restoredWindowState?.isMaximized) {
    mainWindow.maximize();
  }

  setupDarwinCompositorWatchdog(mainWindow);
  reloadWhenRendererExits(mainWindow);
  setupWindowResizeEvents(mainWindow);
  if (windowStateStore) {
    setupWindowStatePersistence(mainWindow, windowStateStore);
  }
  setupDefaultContextMenu(mainWindow, {
    onOpenLink: (url) => {
      void externalUrlOpener.open(url, { parentWindow: mainWindow }).catch((error) => {
        log.warn("[window] failed to open context menu link", error);
      });
    },
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    externalUrlOpener.handleWillNavigate(
      event,
      url,
      (error) => {
        log.warn("[window] failed to open navigation link", error);
      },
      { parentWindow: mainWindow },
    );
  });
  mainWindow.webContents.on("will-frame-navigate", (event) => {
    if (event.isMainFrame) {
      return;
    }
    try {
      const frameProtocol = new URL(event.url).protocol.toLowerCase();
      if (frameProtocol === `${APP_SCHEME}:` || frameProtocol === "file:") {
        event.preventDefault();
      }
    } catch {
      event.preventDefault();
    }
  });
  mainWindow.webContents.setWindowOpenHandler((details) =>
    externalUrlOpener.handleWindowOpen(
      details,
      (error) => {
        log.warn("[window] failed to open external link", error);
      },
      { parentWindow: mainWindow },
    ),
  );
  mainWindow.webContents.on("will-attach-webview", (event, webPreferences, params) => {
    if (
      !isJAgentDeskBrowserWebviewAttach({
        src: params.src,
        partition: params.partition,
        isAllowedHostPartition: (partition) =>
          browserProxy.manager.isAllowedHostPartition(partition),
      })
    ) {
      event.preventDefault();
      return;
    }
    webPreferences.nodeIntegration = false;
    // The sandboxed keyboard preload must run in every frame so focused iframes keep
    // the same page-first shortcut boundary. Node integration remains disabled.
    webPreferences.nodeIntegrationInSubFrames = true;
    webPreferences.nodeIntegrationInWorker = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    webPreferences.webSecurity = true;
    webPreferences.webviewTag = false;
    webPreferences.allowRunningInsecureContent = false;
    delete webPreferences.preload;
    delete params.preload;
    delete (webPreferences as { preloadURL?: string }).preloadURL;
    delete (params as { preloadURL?: string }).preloadURL;
    webPreferences.preload = getBrowserKeyboardPreloadPath();
    holdInitialGuestLoad(params);
  });
  mainWindow.webContents.on("did-attach-webview", (_event, contents) => {
    applyProxiedWebContentsPolicy(contents, browserProxy.manager);
    prepareJAgentDeskBrowserWebContents(contents);
    trackJAgentDeskBrowserLiveTab(contents);
    watchJAgentDeskBrowserDownloads(contents);
    // alert/confirm/prompt wait for the agent or the tab's dialog bar, not a native box.
    installGuestDialogHandler(contents);
    // Anti-detection: the guest's identity (UA, Client Hints, timezone, locale, init
    // scripts) is in place before its first request, then the held URL loads.
    const initialUrl = takeInitialGuestLoad(contents);
    loadHeldGuestUrlAfterIdentity({
      contents,
      initialUrl,
      identity: applyStealthToWebContents(contents, { firstLoadHeld: initialUrl !== null }),
      identityProtected: isIdentityProtected,
      reapplyIdentity: () =>
        applyStealthToWebContents(contents, {
          firstLoadHeld: true,
          afterHeldLoadInterrupted: true,
        }),
      setNotResponding: (notResponding) =>
        setJAgentDeskBrowserNotResponding(contents.id, notResponding),
    });
    contents.once("destroyed", () => {
      pendingBrowserWindowOpenRequests.delete(contents.id);
    });
    installBrowserWindowOpenHandler({
      contents,
      sourceContents: contents,
      mainWindow,
    });
    contents.on("context-menu", (_contextMenuEvent, params) => {
      showBrowserWebviewContextMenu(mainWindow, contents, params);
    });
    registerBrowserWebviewNavigationGuards(contents);
  });

  // showOnLoad stays true on every platform: the reveal is shared with the
  // timeout fallback through the caller's onShow guard.
  showWindowWhenReady(mainWindow, { showOnLoad: true, onShow: showWindow });

  if (!app.isPackaged) {
    const { loadReactDevTools } = await import("./features/react-devtools.js");
    await loadReactDevTools();
    const initialUrl = options.initialRoute
      ? new URL(options.initialRoute, `${DEV_SERVER_URL}/`).toString()
      : DEV_SERVER_URL;
    await mainWindow.loadURL(initialUrl);
    return mainWindow;
  }

  await mainWindow.loadURL(`${APP_SCHEME}://app${options.initialRoute ?? "/"}`);
  return mainWindow;
}

// ---------------------------------------------------------------------------
// App lifecycle
// ---------------------------------------------------------------------------

let internalNavigationWindowCreation: Promise<BrowserWindow> | null = null;

function focusExistingWindowOnNavigation(
  target: JAgentDeskInternalLinkTarget,
  preferredWindow: BrowserWindow | null = null,
): void {
  const windows = BrowserWindow.getAllWindows();
  const mainWindow =
    (preferredWindow && !preferredWindow.isDestroyed() ? preferredWindow : null) ??
    BrowserWindow.getFocusedWindow() ??
    windows.find((window) => window.isVisible()) ??
    windows[0];
  if (!mainWindow || mainWindow.isDestroyed()) {
    if (!internalNavigationWindowCreation) {
      const creation = createWindow({
        initialRoute: buildInternalLinkRoute(target),
        restoreWindowState: true,
      });
      internalNavigationWindowCreation = creation;
      void creation
        .catch((error) => log.error("[window] failed to create window for internal link", error))
        .finally(() => {
          if (internalNavigationWindowCreation === creation) {
            internalNavigationWindowCreation = null;
          }
        });
      return;
    }

    void internalNavigationWindowCreation
      .then(() => focusExistingWindowOnNavigation(target))
      .catch((error) => log.error("[window] failed to deliver queued internal link", error));
    return;
  }

  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.show();
  mainWindow.focus();

  const deliverable = internalNavigationInbox.deliverOrQueue(mainWindow.webContents.id, target);
  if (deliverable) {
    mainWindow.webContents.send("jagentdesk:event:open-agent", deliverable);
  }
}

function receiveInternalDeepLink(input: string): void {
  const target = parseInternalLink(input);
  if (!target) {
    return;
  }

  if (bootstrapIsComplete) {
    focusExistingWindowOnNavigation(target);
    return;
  }

  pendingInternalNavigation = target;
  void bootstrapComplete.then(() => {
    if (pendingInternalNavigation !== target) {
      return undefined;
    }
    pendingInternalNavigation = null;
    focusExistingWindowOnNavigation(target);
    return undefined;
  });
}

if (launchMcpOAuthLink) receiveMcpOAuthDeepLink(launchMcpOAuthLink);

function receiveMcpOAuthDeepLink(url: string): void {
  // Never log the URL: it carries the authorization code.
  log.info("[launch] mcp sign-in redirect");
  void bootstrapComplete.then(() => {
    if (
      !deliverMcpOAuthDeepLink(url, BrowserWindow.getFocusedWindow(), BrowserWindow.getAllWindows())
    )
      log.warn("[launch] mcp sign-in redirect arrived without a window");
    return undefined;
  });
}

app.on("open-url", (event, url) => {
  event.preventDefault();
  if (isMcpOAuthDeepLink(url)) {
    receiveMcpOAuthDeepLink(url);
    return;
  }
  log.info("[launch] open-url", { url });
  receiveInternalDeepLink(url);
});

function setupSingleInstanceLock(): boolean {
  if (DISABLE_SINGLE_INSTANCE_LOCK) {
    log.info("[single-instance] disabled by JAGENTDESK_DISABLE_SINGLE_INSTANCE_LOCK");
    return true;
  }

  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
    return false;
  }

  app.on("second-instance", (_event, commandLine) => {
    const mcpOAuthLink = findMcpOAuthDeepLinkInArgv(commandLine);
    if (mcpOAuthLink) {
      receiveMcpOAuthDeepLink(mcpOAuthLink);
      return;
    }
    const internalTarget = parseInternalLinkFromArgv(commandLine);
    if (internalTarget) {
      void bootstrapComplete.then(() => focusExistingWindowOnNavigation(internalTarget));
      return;
    }

    log.info("[open-project] second-instance commandLine:", commandLine);
    const openProjectPath = parseOpenProjectPathFromArgv({
      argv: commandLine,
      isDefaultApp: false,
    });
    log.info("[open-project] second-instance openProjectPath:", openProjectPath);
    // Relaunching the app (CLI `jagentdesk [path]`, double-click, etc.) opens a new
    // window rather than focusing the existing one. Wait for bootstrap (not just
    // app.whenReady) so the protocol + IPC handlers exist before the window loads.
    void bootstrapComplete
      .then(() => createWindow({ pendingOpenProjectPath: openProjectPath }))
      .catch((error) => {
        log.error("[window] failed to create window from second-instance", error);
      });
  });

  return true;
}

async function runCliPassthroughIfRequested(): Promise<boolean> {
  const cliArgs = parsePassthroughCliArgsFromArgv(process.argv);
  if (!cliArgs) {
    return false;
  }

  try {
    const exitCode = await runPassthroughCli(cliArgs);
    app.exit(exitCode);
  } catch (error) {
    const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
    process.stderr.write(`${message}\n`);
    app.exit(1);
  }

  return true;
}

// Electron loads a <webview>'s `src` (guest-view-manager) just before it emits
// did-attach-webview, which is too late for the agent's first request to carry the
// fingerprint profile. will-attach-webview removes `src` and keeps it here by the view's
// instance id; did-attach-webview loads it once the identity is applied. Electron sets
// that instance id on the guest as `viewInstanceId`.
const heldGuestLoads = new Map<string, string>();

function holdInitialGuestLoad(params: Record<string, string>): void {
  const src = params.src;
  const instanceId = params.instanceId;
  if (!src || src === "about:blank" || instanceId === undefined || instanceId === null) {
    return;
  }
  heldGuestLoads.set(String(instanceId), src);
  delete params.src;
}

function takeInitialGuestLoad(contents: Electron.WebContents): string | null {
  const instanceId = (contents as { viewInstanceId?: unknown }).viewInstanceId;
  if (instanceId === undefined || instanceId === null) {
    return null;
  }
  const key = String(instanceId);
  const src = heldGuestLoads.get(key) ?? null;
  heldGuestLoads.delete(key);
  return src;
}

async function bootstrap(): Promise<void> {
  if (!setupSingleInstanceLock()) {
    return;
  }

  await app.whenReady();
  // The app's own window may use microphone audio, notifications, clipboard and fullscreen from
  // its top-level frame only. Agentic browser sessions keep their own guest policy
  // (installGuestPermissionPolicy, ADR-0026).
  installAppSessionPermissions(session.defaultSession, {
    trustedOrigin: APP_TRUSTED_ORIGIN,
    externalProtocolPolicy,
    resolveParentWindow: (contents) => BrowserWindow.fromWebContents(contents),
  });
  startPerTabBrowserProfileCleanup();
  // A plain Chrome UA for the agentic browser until a fingerprint profile arrives, and the
  // Client Hints Electron leaves off navigation requests.
  installAgenticBrowserSessionHooks(session.fromPartition(JAGENTDESK_BROWSER_PROFILE_PARTITION));
  setJAgentDeskBrowserFaviconIdentity(currentIdentityRequestHeaders);

  if (await refuseRosettaBuild()) {
    return;
  }

  const appDistDir = getAppDistDir();
  protocol.handle(APP_SCHEME, async (request) => {
    const { hostname: requestHost, pathname, search, hash } = new URL(request.url);
    // Only the bundle origin (`jagentdesk://app/...`) serves files; other jagentdesk:// URLs are
    // in-app links, routed by the opener, never fetched.
    if (requestHost.toLowerCase() !== "app") {
      return new Response("Not found", { status: 404 });
    }
    const decodedPath = decodeURIComponent(pathname);

    // Chromium can occasionally request the exported entrypoint directly.
    // Canonicalize it back to the route URL so Expo Router sees `/`, not `/index.html`.
    if (decodedPath.endsWith("/index.html")) {
      const normalizedPath = decodedPath.slice(0, -"/index.html".length) || "/";
      return Response.redirect(`${APP_SCHEME}://app${normalizedPath}${search}${hash}`, 307);
    }

    const filePath = path.join(appDistDir, decodedPath);
    const relativePath = path.relative(appDistDir, filePath);

    if (relativePath.startsWith("..") || path.isAbsolute(relativePath)) {
      return new Response("Not found", { status: 404 });
    }

    // SPA fallback: serve index.html for routes without a file extension. The
    // entrypoint HTML references content-hashed JS, so it MUST NOT be cached —
    // otherwise a cached index.html keeps pointing at a previous build's bundle
    // and new releases render stale until the user wipes the cache. Static
    // hashed assets stay cacheable (their name changes when content changes).
    if (!relativePath || !path.extname(relativePath)) {
      const res = await net.fetch(pathToFileURL(path.join(appDistDir, "index.html")).toString());
      const headers = new Headers(res.headers);
      headers.set("Cache-Control", "no-store, must-revalidate");
      return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
    }

    return net.fetch(pathToFileURL(filePath).toString());
  });

  applyAppIcon();
  setupApplicationMenu({
    onQuitAndStopDaemon: () => {
      quitLifecycle.setQuitMode("quit-and-stop");
      app.quit();
    },
    onNewWindow: () => {
      void createWindow().catch((error) => {
        log.error("[window] failed to create window from menu", error);
      });
    },
  });
  registerDaemonManager({ attachments: desktopAttachments });
  registerWindowManager();
  registerDialogHandlers();
  registerArgoCdSsoHandlers();
  registerSignozSignInHandlers();
  registerNotificationHandlers();
  registerOpenerHandlers({ opener: externalUrlOpener, policy: externalProtocolPolicy });
  registerEditorTargetHandlers();
  registerBrowserAutomationIpc();
  browserProxy.registerIpc();

  // In-app "Open in new window": opens a window that lands on the given project
  // via the same open-project flow as a CLI launch (no move, no ownership).
  ipcMain.handle("jagentdesk:window:openNew", async (_event, options?: unknown) => {
    const pendingPath =
      options && typeof options === "object" && "pendingOpenProjectPath" in options
        ? (options as { pendingOpenProjectPath?: unknown }).pendingOpenProjectPath
        : null;
    await createWindow({
      pendingOpenProjectPath: typeof pendingPath === "string" ? pendingPath : null,
    });
  });

  // The first window of the session restores and persists saved geometry.
  const initialInternalNavigation = pendingInternalNavigation;
  pendingInternalNavigation = null;
  await createWindow({
    initialRoute: initialInternalNavigation
      ? buildInternalLinkRoute(initialInternalNavigation)
      : null,
    pendingOpenProjectPath,
    restoreWindowState: true,
  });
  pendingOpenProjectPath = null;

  // Protocol + IPC handlers and the first window now exist: release any
  // second-instance launches that arrived during cold start.
  bootstrapIsComplete = true;
  resolveBootstrapComplete();

  if (pendingInternalNavigation) {
    const target = pendingInternalNavigation;
    pendingInternalNavigation = null;
    focusExistingWindowOnNavigation(target);
  }

  startDesktopHandoff();
  startOwnBundleWatch();

  app.on("activate", async () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      await createWindow({ restoreWindowState: true });
    }
  });
}

void runDesktopStartup({
  hasPendingGuiLaunchRequest: Boolean(pendingOpenProjectPath || pendingInternalNavigation),
  runCliPassthroughIfRequested,
  inheritLoginShellEnv: inheritLoginShellEnvAsync,
  bootstrapGui: bootstrap,
  autoUpdateInstalledSkills: () => {
    void autoUpdateInstalledSkills().catch((error) => {
      log.error("[skills] auto-update failed", error);
    });
  },
}).catch((error) => {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`${message}\n`);
  process.exit(1);
});

// ADR-0075 §2: `jagentdesk open` reaches this running app here instead of launching a copy.
let desktopHandoff: DesktopHandoffServer | null = null;

async function handleDesktopHandoff(
  request: DesktopHandoffRequest,
): Promise<DesktopHandoffOutcome> {
  log.info("[launch] hand-off", request);
  if (request.kind === "agent") {
    const target = parseInternalLinkFromArgv([request.link]);
    if (!target) return { ok: false, message: `Not a JAgentDesk agent link: ${request.link}` };
    focusExistingWindowOnNavigation(target);
    return { ok: true };
  }
  const projectPath = parseOpenProjectPathFromArgv({
    argv: ["JAgentDesk", request.path],
    isDefaultApp: false,
  });
  if (!projectPath) return { ok: false, message: `Not a folder: ${request.path}` };
  await createWindow({ pendingOpenProjectPath: projectPath });
  return { ok: true };
}

function startDesktopHandoff(): void {
  const home = process.env.JAGENTDESK_HOME;
  if (!home) return;
  void startDesktopHandoffServer({ home, onRequest: handleDesktopHandoff })
    .then((server) => {
      desktopHandoff = server;
      log.info("[launch] hand-off listening", { url: server.url });
      return undefined;
    })
    .catch((error: unknown) => {
      log.warn("[launch] hand-off server failed to start", error);
    });
}

// ADR-0075 §4: a packaged app whose own bundle is removed or replaced stops its daemon and quits.
// JAGENTDESK_DEV_BUNDLE_WATCH_EXE points an unpackaged run at a stand-in executable for testing.
function startOwnBundleWatch(): void {
  const exePath = app.isPackaged
    ? process.execPath
    : (process.env.JAGENTDESK_DEV_BUNDLE_WATCH_EXE ?? null);
  if (!exePath) return;
  startBundleWatch({
    exePath,
    onChange: (reason) => {
      log.warn("[bundle-watch] app bundle changed while running; stopping daemon and quitting", {
        exePath,
        reason,
      });
      quitLifecycle.setQuitMode("bundle-replaced");
      app.quit();
    },
  });
}

function showDaemonShutdownDialog(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send("jagentdesk:event:quitting", {});
  }
}

const quitLifecycle = createQuitLifecycle({
  app,
  closeTransportSessions: () => {
    desktopHandoff?.close();
    desktopHandoff = null;
    closeAllTransportSessions();
    void browserProxy.dispose().catch((error: unknown) => {
      log.warn("[browser-proxy] failed to dispose browser proxies on quit", error);
    });
  },
  stopDesktopManagedDaemonIfNeeded: (mode) =>
    stopDesktopManagedDaemonOnQuitIfNeeded(
      {
        settingsStore: getDesktopSettingsStore(),
        isDesktopManagedDaemonRunning: isDesktopManagedDaemonRunningSync,
        // The bundled CLI may be the replacement build; signal the daemon directly.
        stopDaemon: () =>
          mode === "bundle-replaced"
            ? stopManagedDaemonWithoutCli("bundle_replaced")
            : stopDesktopDaemonViaCli(mode === "quit-and-stop" ? "quit_and_stop" : "quit"),
        showShutdownFeedback: showDaemonShutdownDialog,
      },
      mode,
    ),
  onStopError: (error) => {
    log.error("[desktop daemon] failed to stop managed daemon on quit", error);
  },
});

app.on("before-quit", quitLifecycle.handleBeforeQuit);

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
