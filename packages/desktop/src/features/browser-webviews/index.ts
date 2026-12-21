import { webContents as allWebContents, type WebContents } from "electron";
import { JAGENTDESK_BROWSER_PROFILE_PARTITION } from "../browser-profile.js";
import { isHostBrowserProxyPartition } from "../browser-proxy/partition.js";
import {
  BROWSER_DIALOG_EVENT,
  BROWSER_NEW_TAB_REQUEST_EVENT,
  buildBrowserPopupWebPreferences,
  decideBrowserWindowOpenRequest,
  isAllowedBrowserWebviewUrl,
  PendingBrowserWindowOpenRequests,
} from "./window-open.js";
import { JAgentDeskBrowserWebviewRegistry, type BrowserWorkspaceScope } from "./registry.js";
import { BROWSER_LIVE_TABS_EVENT, LiveBrowserTabs, type LiveBrowserTab } from "./live-tabs.js";
import type { BrowserTabSleepPreparation } from "./tab-sleep.js";
import { GuestFaviconFetcher } from "./favicons.js";
import { BrowserTabSleepState, GuestDownloadTracker } from "./tab-sleep.js";

export type { LiveBrowserTab, LiveBrowserTabStatus } from "./live-tabs.js";
export type { BrowserTabSleepPreparation } from "./tab-sleep.js";
export type { BrowserWorkspaceScope };

export {
  BROWSER_LIVE_TABS_EVENT,
  BROWSER_DIALOG_EVENT,
  BROWSER_NEW_TAB_REQUEST_EVENT,
  buildBrowserPopupWebPreferences,
  decideBrowserWindowOpenRequest,
  PendingBrowserWindowOpenRequests,
};

const browserRegistry = new JAgentDeskBrowserWebviewRegistry();
const browserTabSleep = new BrowserTabSleepState();
const guestDownloads = new GuestDownloadTracker();
const LIVE_TABS_PUBLISH_DELAY_MS = 50;
const liveBrowserTabs = new LiveBrowserTabs({
  registry: browserRegistry,
  publish: (hostWebContentsId, tabs) => {
    const host = allWebContents.fromId(hostWebContentsId);
    if (host && !host.isDestroyed()) {
      host.send(BROWSER_LIVE_TABS_EVENT, tabs);
    }
  },
  schedule: (flush) => {
    setTimeout(flush, LIVE_TABS_PUBLISH_DELAY_MS);
  },
});

let faviconIdentityHeaders: (url: string) => Record<string, string> = () => ({});
const faviconFetcher = new GuestFaviconFetcher({
  identityHeaders: (url) => faviconIdentityHeaders(url),
});
/** The favicon each guest reported last; main fetches only that one. */
const reportedFavicons = new Map<number, string | null>();

/** main.ts passes the agentic-browser identity (browser-stealth.ts) for favicon requests. */
export function setJAgentDeskBrowserFaviconIdentity(
  identityHeaders: (url: string) => Record<string, string>,
): void {
  faviconIdentityHeaders = identityHeaders;
}

/**
 * The guest's current favicon as a `data:` URL, fetched through the guest's session with its
 * identity (favicons.ts). `url` must be the favicon the guest reported last.
 */
export function resolveJAgentDeskBrowserFavicon(
  contents: WebContents,
  url: string,
): Promise<string | null> {
  if (contents.isDestroyed() || reportedFavicons.get(contents.id) !== url) {
    return Promise.resolve(null);
  }
  return faviconFetcher.resolve(contents.session, url);
}

interface BrowserWebContentsIdentity {
  readonly id: number;
  isDestroyed(): boolean;
}

interface RegisteredBrowserWebContents extends BrowserWebContentsIdentity {
  readonly hostWebContents: BrowserWebContentsIdentity | null;
  readonly session: object;
  setBackgroundThrottling(allowed: boolean): void;
  once(event: "destroyed", listener: () => void): void;
}

interface AttachedBrowserRegistration extends BrowserWorkspaceScope {
  browserId: string;
  webContentsId: number;
}

interface RegisterAttachedBrowserInput extends AttachedBrowserRegistration {
  sender: BrowserWebContentsIdentity;
  profileSession: object;
  /** A host partition whose identity and proxy are in place (ADR-0065). */
  isAllowedSession?: (session: object) => boolean;
  /** The partition session of `serverId`'s tabs; a host tab must use its own host's (Paseo #11893). */
  hostSessionForServer?: (serverId: string) => object | null;
  findWebContents(webContentsId: number): RegisteredBrowserWebContents | null;
}

/**
 * Only agentic-browser webviews may attach: the shared profile, or a host partition that main
 * has already equipped with the identity and the host's proxy (ADR-0065 §1).
 */
export function isJAgentDeskBrowserWebviewAttach(input: {
  src?: string;
  partition?: string;
  isAllowedHostPartition?: (partition: string) => boolean;
}): boolean {
  if (!isAllowedBrowserWebviewUrl(input.src)) {
    return false;
  }
  if (input.partition === JAGENTDESK_BROWSER_PROFILE_PARTITION) {
    return true;
  }
  return (
    isHostBrowserProxyPartition(input.partition) &&
    (input.isAllowedHostPartition?.(input.partition) ?? false)
  );
}

export function listRegisteredJAgentDeskBrowserIds(): string[] {
  return browserRegistry.listBrowserIds();
}

export function getJAgentDeskBrowserWebviewRegistry(): JAgentDeskBrowserWebviewRegistry {
  return browserRegistry;
}

export function prepareJAgentDeskBrowserWebContents(contents: RegisteredBrowserWebContents): void {
  const webContentsId = contents.id;
  contents.setBackgroundThrottling(false);
  contents.once("destroyed", () => {
    browserRegistry.unregisterWebContents(webContentsId);
  });
}

/**
 * Lists a guest in the host window's "browser tabs open" list for as long as it lives
 * (spec 04 §27d.1). Reads only cached event payloads afterwards, so a crashed or hung guest is
 * never asked for anything.
 */
export function trackJAgentDeskBrowserLiveTab(contents: WebContents): void {
  const host = contents.hostWebContents;
  if (!host || contents.isDestroyed()) {
    return;
  }
  const webContentsId = contents.id;
  liveBrowserTabs.attach({
    webContentsId,
    hostWebContentsId: host.id,
    url: contents.getURL(),
    title: contents.getTitle(),
  });
  contents.on("did-start-loading", () => {
    liveBrowserTabs.update(webContentsId, { loading: true, crashed: false });
  });
  contents.on("did-stop-loading", () => {
    liveBrowserTabs.update(webContentsId, { loading: false });
  });
  contents.on("did-navigate", (_event, url) => {
    reportedFavicons.set(webContentsId, null);
    liveBrowserTabs.update(webContentsId, { url, faviconUrl: null });
  });
  contents.on("did-navigate-in-page", (_event, url, isMainFrame) => {
    if (isMainFrame) liveBrowserTabs.update(webContentsId, { url });
  });
  contents.on("page-title-updated", (_event, title) => {
    liveBrowserTabs.update(webContentsId, { title });
  });
  contents.on("page-favicon-updated", (_event, favicons) => {
    const reported = favicons[0] ?? null;
    reportedFavicons.set(webContentsId, reported);
    if (!reported) {
      liveBrowserTabs.update(webContentsId, { faviconUrl: null });
      return;
    }
    void resolveJAgentDeskBrowserFavicon(contents, reported).then((faviconUrl) => {
      if (reportedFavicons.get(webContentsId) === reported) {
        liveBrowserTabs.update(webContentsId, { faviconUrl });
      }
      return undefined;
    });
  });
  contents.on("unresponsive", () => {
    liveBrowserTabs.update(webContentsId, { unresponsive: true });
  });
  contents.on("responsive", () => {
    liveBrowserTabs.update(webContentsId, { unresponsive: false });
  });
  contents.on("render-process-gone", () => {
    liveBrowserTabs.update(webContentsId, { crashed: true, loading: false });
  });
  contents.once("destroyed", () => {
    reportedFavicons.delete(webContentsId);
    liveBrowserTabs.detach(webContentsId);
  });
}

/**
 * Marks a guest "Not responding" in the browser tabs list, or clears it. Integration point for
 * a CDP command that never answers (spec 04 §27d.3: identity apply timing out after 10 s).
 */
export function setJAgentDeskBrowserNotResponding(
  webContentsId: number,
  notResponding: boolean,
): void {
  liveBrowserTabs.update(webContentsId, { notResponding });
}

export function listLiveJAgentDeskBrowserTabs(hostWebContentsId: number): LiveBrowserTab[] {
  return liveBrowserTabs.listForHost(hostWebContentsId);
}

export function registerAttachedJAgentDeskBrowser(input: RegisterAttachedBrowserInput): boolean {
  const serverId = input.serverId.trim();
  const workspaceId = input.workspaceId.trim();
  const browserId = input.browserId.trim();
  if (!serverId || !workspaceId || !browserId) {
    return false;
  }
  const guest = input.findWebContents(input.webContentsId);
  const sessionAllowed =
    guest !== null &&
    (guest.session === input.profileSession ||
      ((input.isAllowedSession?.(guest.session) ?? false) &&
        (input.hostSessionForServer?.(serverId) ?? null) === guest.session));
  if (!guest || guest.isDestroyed() || guest.hostWebContents !== input.sender || !sessionAllowed) {
    return false;
  }

  browserRegistry.registerWebContents({
    webContentsId: input.webContentsId,
    browserId,
    hostWebContentsId: input.sender.id,
  });
  browserRegistry.registerWorkspace({
    browserId,
    serverId,
    workspaceId,
  });
  return true;
}

export function getJAgentDeskBrowserIdForWebContents(
  contents: BrowserWebContentsIdentity | null,
): string | null {
  if (!contents || contents.isDestroyed()) {
    return null;
  }
  return browserRegistry.getBrowserIdForWebContents(contents.id);
}

export function unregisterJAgentDeskBrowser(browserId: string): void {
  browserTabSleep.forget(browserId);
  browserRegistry.unregisterBrowser(browserId);
}

/** Spec 47.1: a tab with an unfinished download stays awake. */
export function watchJAgentDeskBrowserDownloads(contents: WebContents): void {
  guestDownloads.watch(contents.session);
}

/**
 * Spec 47.1: checks a parked tab may give its renderer back and remembers its scroll position.
 * The window destroys the webview only after `ok: true`.
 */
export function prepareJAgentDeskBrowserTabSleep(input: {
  browserId: string;
  hostWebContentsId: number;
  pendingDialog: (webContentsId: number) => boolean;
  screencast: (browserId: string) => boolean;
}): Promise<BrowserTabSleepPreparation> {
  const guest = getJAgentDeskBrowserWebContentsForHostWindow(
    input.browserId,
    input.hostWebContentsId,
  );
  return browserTabSleep.prepare(input.browserId, guest, {
    pendingDialog: guest ? input.pendingDialog(guest.id) : false,
    downloading: guest ? guestDownloads.isDownloading(guest.id) : false,
    screencast: input.screencast(input.browserId),
  });
}

/** Scrolls the guest that woke a sleeping tab back to where the tab was. */
export function finishJAgentDeskBrowserTabWake(
  browserId: string,
  hostWebContentsId: number,
): Promise<boolean> {
  return browserTabSleep.restore(
    browserId,
    getJAgentDeskBrowserWebContentsForHostWindow(browserId, hostWebContentsId),
  );
}

export function unregisterJAgentDeskBrowserFromHost(
  hostWebContentsId: number,
  browserId: string,
): void {
  browserTabSleep.forget(browserId);
  browserRegistry.unregisterBrowserFromHost(hostWebContentsId, browserId);
}

export function unregisterJAgentDeskBrowserHost(hostWebContentsId: number): void {
  browserRegistry.unregisterHostWebContents(hostWebContentsId);
}

/**
 * Detach the debugger of every browser guest registered to a host window (electron/electron#53376):
 * a host dying without removing its webview elements (renderer crashed, window closed) tears the
 * guests down through the embedder's frame tree, where an attached debugger client would dangle.
 * Safe to call repeatedly; never throws.
 */
export function detachJAgentDeskBrowserDebuggersForHost(hostWebContentsId: number): void {
  for (const registration of browserRegistry.listRegistrations()) {
    if (registration.hostWebContentsId !== hostWebContentsId) {
      continue;
    }
    const contents = allWebContents.fromId(registration.webContentsId);
    if (!contents || contents.isDestroyed() || !contents.debugger.isAttached()) {
      continue;
    }
    try {
      contents.debugger.detach();
    } catch {
      // The host is going away regardless; teardown must never crash the main process.
    }
  }
}

/**
 * Detach every guest debugger when a host window's webContents is destroyed. Electron's internal
 * `will-destroy` (not in the typings) fires at the start of the host's own Destroy(), before its
 * frame tree tears the browser guests down (electron/electron#53376): an attached guest debugger
 * client must be gone by then, or the teardown can dereference freed memory.
 */
export function watchJAgentDeskBrowserHostTeardown(hostWebContents: {
  id: number;
  once(event: string, listener: () => void): unknown;
}): void {
  hostWebContents.once("will-destroy", () => {
    detachJAgentDeskBrowserDebuggersForHost(hostWebContents.id);
  });
}

export function getJAgentDeskBrowserScope(browserId: string): BrowserWorkspaceScope | null {
  return browserRegistry.getScope(browserId);
}

export function listRegisteredJAgentDeskBrowserIdsForWorkspace(
  scope: BrowserWorkspaceScope,
): string[] {
  return browserRegistry.listBrowserIdsForWorkspace(scope);
}

export function setWorkspaceActiveJAgentDeskBrowserId(input: {
  hostWebContentsId: number;
  serverId: string;
  workspaceId: string;
  browserId: string | null;
}): void {
  browserRegistry.setWorkspaceActiveBrowser(input);
}

export function getWorkspaceActiveJAgentDeskBrowserId(scope: BrowserWorkspaceScope): string | null {
  return browserRegistry.getMostRecentActiveBrowserIdForWorkspace(scope);
}

export function getWorkspaceActiveJAgentDeskBrowserIdForHostWindow(
  scope: BrowserWorkspaceScope,
  hostWebContentsId: number,
): string | null {
  return browserRegistry.getActiveBrowserIdForWorkspaceInHostWindow(hostWebContentsId, scope);
}

export function getJAgentDeskBrowserWebContentsForHostWindow(
  browserId: string,
  hostWebContentsId: number,
): WebContents | null {
  const contentsId = browserRegistry.getWebContentsIdForBrowserInHostWindow(
    hostWebContentsId,
    browserId,
  );
  if (contentsId === null) {
    return null;
  }
  const contents = allWebContents.fromId(contentsId);
  if (contents && !contents.isDestroyed()) {
    return contents;
  }
  browserRegistry.unregisterWebContents(contentsId);
  return null;
}

export function getActiveJAgentDeskBrowserWebContentsForHostWindow(
  hostWebContentsId: number,
): WebContents | null {
  const browserId = browserRegistry.getActiveBrowserIdForHostWindow(hostWebContentsId);
  if (!browserId) {
    return null;
  }
  const contentsId = browserRegistry.getWebContentsIdForBrowserInHostWindow(
    hostWebContentsId,
    browserId,
  );
  if (contentsId === null) {
    return null;
  }
  const contents = allWebContents.fromId(contentsId);
  if (contents && !contents.isDestroyed()) {
    return contents;
  }
  browserRegistry.unregisterWebContents(contentsId);
  return null;
}

function preventUnsafeBrowserWebviewNavigation(
  event: { preventDefault: () => void },
  url: string | undefined,
): void {
  if (!isAllowedBrowserWebviewUrl(url)) {
    event.preventDefault();
  }
}

export function registerBrowserWebviewNavigationGuards(contents: WebContents): void {
  contents.on("will-navigate", (event) => {
    preventUnsafeBrowserWebviewNavigation(event, event.url);
  });
  contents.on("will-frame-navigate", (event) => {
    preventUnsafeBrowserWebviewNavigation(event, event.url);
  });
  contents.on("will-redirect", (event) => {
    preventUnsafeBrowserWebviewNavigation(event, event.url);
  });
}
