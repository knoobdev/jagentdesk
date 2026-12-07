import {
  getDesktopHost,
  type DesktopAttachedBrowserRegistration,
  type DesktopBrowserBridge,
} from "@/desktop/host";
import { WEB_SURFACE_PLANE } from "@/lib/overlay-root";

// Ported from Paseo v0.18.0 resident-webviews.ts (eb95a6eea, dc19b45f2): Electron replaces a
// webview's guest WebContents when the element is reparented, which reloads the page. Each webview
// therefore lives on one permanent surface under the resident host; a pane presents it by moving
// the surface over its own bounds, and parking shrinks the surface to 1 × 1 px.
const RESIDENT_BROWSER_HOST_ID = "jagentdesk-browser-resident-webviews";
const BROWSER_ID_ATTRIBUTE = "data-jagentdesk-browser-id";
const BROWSER_SURFACE_ATTRIBUTE = "data-jagentdesk-browser-surface";
const BROWSER_WORKSPACE_ATTRIBUTE = "data-jagentdesk-browser-workspace-id";
const BROWSER_SERVER_ATTRIBUTE = "data-jagentdesk-browser-server-id";
const RESIDENT_VIEWPORT_WIDTH = 1280;
const RESIDENT_VIEWPORT_HEIGHT = 800;

const residentWebviewsByBrowserId = new Map<string, HTMLElement>();
const residentSurfacesByBrowserId = new Map<string, HTMLElement>();
let pointerSuspensions = 0;
const residentWebviewSizesByBrowserId = new Map<string, { width: number; height: number }>();
const browserWebviewListeners = new Set<() => void>();
// Spec 47.1: tabs whose webview was destroyed to give the renderer process back (tab-sleep.ts).
// A pane releasing its old element must not re-attach it, which would start a new guest.
const sleepingBrowserIds = new Set<string>();

/** Called when a browser webview is created or removed by this module or the pane. */
export function subscribeBrowserWebviews(listener: () => void): () => void {
  browserWebviewListeners.add(listener);
  return () => {
    browserWebviewListeners.delete(listener);
  };
}

function notifyBrowserWebviewsChanged(): void {
  for (const listener of browserWebviewListeners) {
    listener();
  }
}

export interface BrowserWebviewElementInfo {
  browserId: string;
  /** Null until the guest attaches. */
  webContentsId: number | null;
}

/** Every browser webview element in this window, parked or in a pane. */
export function listBrowserWebviewElements(): BrowserWebviewElementInfo[] {
  const ownerDocument = readDocument();
  if (!ownerDocument) {
    return [];
  }
  const elements: BrowserWebviewElementInfo[] = [];
  for (const element of ownerDocument.querySelectorAll(`webview[${BROWSER_ID_ATTRIBUTE}]`)) {
    const browserId = element.getAttribute(BROWSER_ID_ATTRIBUTE);
    if (!browserId) {
      continue;
    }
    let webContentsId: number | null = null;
    try {
      webContentsId = (element as BrowserWebviewElement).getWebContentsId();
    } catch {
      webContentsId = null;
    }
    elements.push({ browserId, webContentsId });
  }
  return elements;
}

/** Removes a browser webview element wherever it is hosted, destroying its guest. */
export function removeBrowserWebviewElement(input: {
  browserId: string | null;
  webContentsId: number | null;
}): void {
  const ownerDocument = readDocument();
  if (!ownerDocument) {
    return;
  }
  for (const element of ownerDocument.querySelectorAll(`webview[${BROWSER_ID_ATTRIBUTE}]`)) {
    let webContentsId: number | null = null;
    try {
      webContentsId = (element as BrowserWebviewElement).getWebContentsId();
    } catch {
      webContentsId = null;
    }
    const matchesBrowser =
      input.browserId !== null && element.getAttribute(BROWSER_ID_ATTRIBUTE) === input.browserId;
    const matchesGuest = input.webContentsId !== null && webContentsId === input.webContentsId;
    if (matchesBrowser || matchesGuest) {
      element.remove();
    }
  }
  if (input.browserId) {
    sleepingBrowserIds.delete(input.browserId);
    residentWebviewsByBrowserId.delete(input.browserId);
    residentWebviewSizesByBrowserId.delete(input.browserId);
    residentSurfacesByBrowserId.get(input.browserId)?.remove();
    residentSurfacesByBrowserId.delete(input.browserId);
  }
  notifyBrowserWebviewsChanged();
}

interface BrowserWebviewElement extends HTMLElement {
  src: string;
  getWebContentsId(): number;
}

interface BrowserWebviewIdentity {
  browserId: string;
  serverId: string;
  workspaceId: string;
}

export interface BrowserWebviewProfileHost {
  profilePartition: string;
  registerAttachedBrowser(input: DesktopAttachedBrowserRegistration): Promise<void>;
}

function isAttachedBrowserBridge(
  browser: DesktopBrowserBridge | undefined,
): browser is BrowserWebviewProfileHost {
  return (
    browser !== undefined &&
    typeof browser.profilePartition === "string" &&
    browser.profilePartition.startsWith("persist:") &&
    typeof browser.registerAttachedBrowser === "function"
  );
}

function getBrowserBridge(override?: BrowserWebviewProfileHost): BrowserWebviewProfileHost {
  if (override) {
    return override;
  }
  const browser = getDesktopHost()?.browser;
  if (!isAttachedBrowserBridge(browser)) {
    throw new Error("Electron browser profile bridge is unavailable");
  }
  return browser;
}

function registerBrowserWhenAttached(
  webview: BrowserWebviewElement,
  identity: BrowserWebviewIdentity,
  browser: BrowserWebviewProfileHost,
): void {
  // Reparenting a webview can replace its guest WebContents without replacing
  // this DOM element, so every attachment needs a fresh main-process registration.
  const register = (): boolean => {
    let webContentsId: number;
    try {
      // Under heavy host load the guest can fire "did-attach" before it is
      // dom-ready; getWebContentsId() then throws "The WebView must be attached
      // to the DOM…". Treat that as "not ready yet" and retry on dom-ready,
      // instead of letting it throw uncaught and abort registration (which makes
      // browser_new_tab time out).
      webContentsId = webview.getWebContentsId();
    } catch {
      return false;
    }
    void browser
      .registerAttachedBrowser({
        browserId: identity.browserId,
        serverId: identity.serverId,
        workspaceId: identity.workspaceId,
        webContentsId,
      })
      .catch((error) => {
        console.error("[browser-webview] attached registration failed", error);
      });
    return true;
  };
  webview.addEventListener("did-attach", () => {
    if (register()) {
      return;
    }
    const onDomReady = () => {
      webview.removeEventListener("dom-ready", onDomReady);
      register();
    };
    webview.addEventListener("dom-ready", onDomReady);
  });
}

function trimNonEmpty(value: string | null | undefined): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readDocument(): Document | null {
  return typeof document === "undefined" ? null : document;
}

/** A responsive viewport fills the pane; a fixed one is a device size from the pane's menu. */
export type BrowserViewport =
  | { mode: "responsive" }
  | { mode: "fixed"; width: number; height: number };

function applyResidentHostParkingStyle(host: HTMLElement): void {
  // The host is permanent. Individual browser surfaces switch between their
  // pane bounds and the proven paintable 1x1 parking geometry
  // (docs/browser-capture-harness.md).
  host.removeAttribute("aria-hidden");
  host.style.position = "fixed";
  host.style.left = "0";
  host.style.top = "0";
  host.style.width = "100vw";
  host.style.height = "100vh";
  host.style.overflow = "visible";
  host.style.opacity = "1";
  host.style.pointerEvents = "none";
  host.style.display = "block";
  host.style.zIndex = String(WEB_SURFACE_PLANE.browser);
  host.style.clipPath = "";
  host.style.visibility = "visible";
  host.style.transform = "";
}

function applyParkedBrowserSurfaceStyle(surface: HTMLElement): void {
  surface.setAttribute("aria-hidden", "true");
  surface.setAttribute("inert", "");
  surface.setAttribute("tabindex", "-1");
  surface.style.position = "fixed";
  surface.style.left = "0";
  surface.style.top = "0";
  surface.style.width = "1px";
  surface.style.height = "1px";
  surface.style.overflow = "hidden";
  surface.style.opacity = "1";
  surface.style.pointerEvents = "none";
  surface.style.display = "block";
  surface.style.visibility = "visible";
  surface.style.transform = "";
}

function getBrowserSurface(browserId: string, ownerDocument: Document): HTMLElement {
  const existing = residentSurfacesByBrowserId.get(browserId);
  if (existing?.isConnected) {
    return existing;
  }
  const surface = ownerDocument.createElement("div");
  surface.setAttribute(BROWSER_SURFACE_ATTRIBUTE, browserId);
  applyParkedBrowserSurfaceStyle(surface);
  getResidentBrowserHost(ownerDocument).appendChild(surface);
  residentSurfacesByBrowserId.set(browserId, surface);
  return surface;
}

function getResidentBrowserHost(ownerDocument: Document): HTMLElement {
  const existing = ownerDocument.getElementById(RESIDENT_BROWSER_HOST_ID);
  if (existing) {
    applyResidentHostParkingStyle(existing);
    return existing;
  }

  const host = ownerDocument.createElement("div");
  host.id = RESIDENT_BROWSER_HOST_ID;
  applyResidentHostParkingStyle(host);
  ownerDocument.body.appendChild(host);
  return host;
}

function findBrowserWebview(browserId: string, ownerDocument: Document): HTMLElement | null {
  for (const element of ownerDocument.querySelectorAll(`[${BROWSER_ID_ATTRIBUTE}]`)) {
    if (!(element instanceof HTMLElement)) {
      continue;
    }
    if (element.getAttribute(BROWSER_ID_ATTRIBUTE) === browserId) {
      return element;
    }
  }
  return null;
}

function dimensionsForBrowser(browserId: string | null): { width: number; height: number } {
  if (!browserId) {
    return { width: RESIDENT_VIEWPORT_WIDTH, height: RESIDENT_VIEWPORT_HEIGHT };
  }
  return (
    residentWebviewSizesByBrowserId.get(browserId) ?? {
      width: RESIDENT_VIEWPORT_WIDTH,
      height: RESIDENT_VIEWPORT_HEIGHT,
    }
  );
}

function applyResidentWebviewStyle(webview: HTMLElement, browserId: string | null): void {
  const dimensions = dimensionsForBrowser(browserId);
  webview.style.display = "inline-flex";
  webview.style.flex = "0 0 auto";
  webview.style.width = `${dimensions.width}px`;
  webview.style.height = `${dimensions.height}px`;
  webview.style.border = "0";
  webview.style.background = "transparent";
  webview.style.position = "absolute";
  webview.style.left = "0";
  webview.style.top = "0";
  webview.style.marginTop = "0";
  webview.style.zIndex = "0";
}

function clearResidentWebviewParkingStyle(webview: HTMLElement): void {
  webview.style.position = "";
  webview.style.left = "";
  webview.style.top = "";
  webview.style.marginTop = "";
  webview.style.zIndex = "";
}

export function rememberBrowserWebviewSize(input: {
  browserId: string;
  width: number;
  height: number;
}): { width: number; height: number } | null {
  const browserId = trimNonEmpty(input.browserId);
  if (!browserId || input.width <= 0 || input.height <= 0) {
    return null;
  }
  const dimensions = {
    width: Math.max(1, Math.round(input.width)),
    height: Math.max(1, Math.round(input.height)),
  };
  residentWebviewSizesByBrowserId.set(browserId, dimensions);
  return dimensions;
}

function applyBrowserWebviewDimensions(
  webview: HTMLElement,
  dimensions: { width: number; height: number },
): void {
  webview.style.display = "flex";
  webview.style.border = "0";
  // The guest canvas is transparent: a page without its own background would show the app's dark
  // theme behind black text. Paint Chrome's default white canvas instead.
  webview.style.background = "#ffffff";
  webview.style.flex = "0 0 auto";
  webview.style.width = `${Math.max(1, Math.round(dimensions.width))}px`;
  webview.style.height = `${Math.max(1, Math.round(dimensions.height))}px`;
}

export function applyInactiveBrowserWebviewViewport(
  browserId: string,
  webview: HTMLElement,
  viewport: BrowserViewport,
): void {
  if (viewport.mode === "fixed") {
    rememberBrowserWebviewSize({ browserId, width: viewport.width, height: viewport.height });
  }
  applyResidentWebviewStyle(webview, trimNonEmpty(browserId));
}

/**
 * Shows the webview over `anchor` (the pane's page area), clipped to `clip`, by moving its
 * surface. The webview element itself never changes parent.
 */
export function presentBrowserWebview(
  browserId: string,
  webview: HTMLElement,
  anchor: HTMLElement,
  clip: HTMLElement,
  viewport: BrowserViewport,
): void {
  const normalizedBrowserId = trimNonEmpty(browserId);
  if (!normalizedBrowserId) {
    return;
  }
  const ownerDocument = readDocument();
  if (!ownerDocument) {
    return;
  }
  const surface = getBrowserSurface(normalizedBrowserId, ownerDocument);
  if (webview.parentElement !== surface) {
    surface.appendChild(webview);
  }
  const anchorBounds = anchor.getBoundingClientRect();
  const clipBounds = clip.getBoundingClientRect();
  const left = Math.max(anchorBounds.left, clipBounds.left);
  const top = Math.max(anchorBounds.top, clipBounds.top);
  const right = Math.min(
    anchorBounds.left + anchorBounds.width,
    clipBounds.left + clipBounds.width,
  );
  const bottom = Math.min(
    anchorBounds.top + anchorBounds.height,
    clipBounds.top + clipBounds.height,
  );
  const surfaceLeft = Math.ceil(left);
  const surfaceTop = Math.ceil(top);
  const surfaceRight = Math.floor(right);
  const surfaceBottom = Math.floor(bottom);
  const hasVisibleArea = surfaceRight > surfaceLeft && surfaceBottom > surfaceTop;
  surface.setAttribute("aria-hidden", "false");
  surface.removeAttribute("inert");
  surface.removeAttribute("tabindex");
  surface.style.position = "fixed";
  surface.style.left = `${surfaceLeft}px`;
  surface.style.top = `${surfaceTop}px`;
  surface.style.width = `${Math.max(0, surfaceRight - surfaceLeft)}px`;
  surface.style.height = `${Math.max(0, surfaceBottom - surfaceTop)}px`;
  surface.style.overflow = "hidden";
  surface.style.opacity = "1";
  surface.style.pointerEvents = hasVisibleArea && pointerSuspensions === 0 ? "auto" : "none";
  surface.style.display = "flex";
  surface.style.visibility = "visible";
  clearResidentWebviewParkingStyle(webview);
  applyBrowserWebviewDimensions(
    webview,
    viewport.mode === "responsive"
      ? { width: anchorBounds.width, height: anchorBounds.height }
      : viewport,
  );
  webview.style.position = "absolute";
  webview.style.left = `${Math.round(anchorBounds.left - surfaceLeft)}px`;
  webview.style.top = `${Math.round(anchorBounds.top - surfaceTop)}px`;
}

/**
 * Lets a drag over the app (a pane or inspector resize) keep the pointer while it crosses a page.
 * Electron routes input over a guest to the guest by hit-testing its surface, so pointer capture in
 * the app document does not hold it. Returns the function that ends the suspension.
 */
export function suspendBrowserSurfacePointerEvents(): () => void {
  pointerSuspensions += 1;
  for (const surface of residentSurfacesByBrowserId.values()) {
    surface.style.pointerEvents = "none";
  }
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    pointerSuspensions -= 1;
    if (pointerSuspensions > 0) return;
    for (const surface of residentSurfacesByBrowserId.values()) {
      // Presented surfaces have a size; parked ones stay 1 × 1 and never take the pointer.
      if (surface.getAttribute("aria-hidden") === "false") surface.style.pointerEvents = "auto";
    }
  };
}

export function prepareBrowserWebview(
  webview: HTMLElement,
  input: {
    browserId: string;
    serverId: string;
    workspaceId: string;
    initialUrl?: string | null;
    partition?: string;
    profileHost?: BrowserWebviewProfileHost;
  },
): void {
  const browser = getBrowserBridge(input.profileHost);
  const targetPartition = input.partition ?? browser.profilePartition;
  // A new guest for this tab means it is awake again.
  sleepingBrowserIds.delete(input.browserId);
  webview.setAttribute(BROWSER_ID_ATTRIBUTE, input.browserId);
  webview.setAttribute(BROWSER_SERVER_ATTRIBUTE, input.serverId);
  webview.setAttribute(BROWSER_WORKSPACE_ATTRIBUTE, input.workspaceId);
  webview.setAttribute("partition", targetPartition);
  webview.setAttribute("allowpopups", "true");
  webview.setAttribute("spellcheck", "false");
  webview.setAttribute("autosize", "on");
  // Keep the guest running full-speed even when its tab is off screen: an agent
  // routinely drives a tab that isn't the visible one, and Chromium's background
  // throttling would otherwise stall its timers/rAF. Pairs with the CDP focus
  // emulation enabled when the automation debugger attaches.
  webview.setAttribute("webpreferences", "backgroundThrottling=false");
  if (input.initialUrl) {
    // Use the `src` ATTRIBUTE, not the `.src` property. The property setter
    // navigates the guest and requires the <webview> to already be attached +
    // dom-ready; on a freshly-created, still-detached element it intermittently
    // throws "The WebView must be attached to the DOM…", which aborts this
    // function before registerBrowserWhenAttached wires up — so the tab never
    // registers and browser_new_tab times out. The attribute is safe pre-attach
    // and navigates once the guest attaches.
    webview.setAttribute("src", input.initialUrl);
  }
  registerBrowserWhenAttached(webview as BrowserWebviewElement, input, browser);
  notifyBrowserWebviewsChanged();
}

export function getResidentBrowserWebviewPartition(webview: HTMLElement): string | null {
  return trimNonEmpty(webview.getAttribute("partition"));
}

export function ensureResidentBrowserWebview(input: {
  browserId: string;
  serverId: string;
  workspaceId: string;
  url: string;
  partition?: string;
  profileHost?: BrowserWebviewProfileHost;
}): HTMLElement | null {
  const browserId = trimNonEmpty(input.browserId);
  if (!browserId) {
    return null;
  }
  const ownerDocument = readDocument();
  if (!ownerDocument) {
    return null;
  }

  const browser = getBrowserBridge(input.profileHost);
  const desiredPartition = input.partition ?? browser.profilePartition;

  // A guest cannot change partition once attached: a tab that must load from another host (or
  // back from it) gets a new webview (ADR-0065).
  const resident = residentWebviewsByBrowserId.get(browserId) ?? null;
  if (resident?.isConnected) {
    if (getResidentBrowserWebviewPartition(resident) === desiredPartition) {
      releaseResidentBrowserWebview(browserId, resident);
      return resident;
    }
    removeBrowserWebviewElement({ browserId, webContentsId: null });
  }

  const existing = findBrowserWebview(browserId, ownerDocument);
  if (existing) {
    if (getResidentBrowserWebviewPartition(existing) === desiredPartition) {
      if (existing.closest(`#${RESIDENT_BROWSER_HOST_ID}`)) {
        releaseResidentBrowserWebview(browserId, existing);
      }
      return existing;
    }
    removeBrowserWebviewElement({ browserId, webContentsId: null });
  }

  const webview = ownerDocument.createElement("webview") as BrowserWebviewElement;
  prepareBrowserWebview(webview, {
    browserId,
    serverId: input.serverId,
    workspaceId: input.workspaceId,
    initialUrl: input.url,
    partition: desiredPartition,
    profileHost: browser,
  });
  releaseResidentBrowserWebview(browserId, webview);
  return webview;
}

export function getResidentBrowserWebview(browserId: string): HTMLElement | null {
  const normalizedBrowserId = trimNonEmpty(browserId);
  if (!normalizedBrowserId) {
    return null;
  }
  const resident = residentWebviewsByBrowserId.get(normalizedBrowserId) ?? null;
  if (resident?.isConnected) {
    return resident;
  }
  const ownerDocument = readDocument();
  return ownerDocument ? findBrowserWebview(normalizedBrowserId, ownerDocument) : null;
}

export function takeResidentBrowserWebview(browserId: string): HTMLElement | null {
  const normalizedBrowserId = trimNonEmpty(browserId);
  if (!normalizedBrowserId) {
    return null;
  }

  const webview = residentWebviewsByBrowserId.get(normalizedBrowserId) ?? null;
  if (!webview) {
    return null;
  }

  // The webview stays resident on its surface; the pane presents it there.
  return webview;
}

export function releaseResidentBrowserWebview(browserId: string, webview: HTMLElement): void {
  const normalizedBrowserId = trimNonEmpty(browserId);
  if (!normalizedBrowserId) {
    webview.remove();
    return;
  }
  if (sleepingBrowserIds.has(normalizedBrowserId)) {
    return;
  }
  const ownerDocument = readDocument();
  if (!ownerDocument) {
    return;
  }

  residentWebviewsByBrowserId.set(normalizedBrowserId, webview);
  applyResidentWebviewStyle(webview, normalizedBrowserId);
  const surface = getBrowserSurface(normalizedBrowserId, ownerDocument);
  applyParkedBrowserSurfaceStyle(surface);
  if (webview.parentElement !== surface) {
    surface.appendChild(webview);
  }
}

export function resizeResidentBrowserWebview(input: {
  browserId: string;
  width: number;
  height: number;
}): { width: number; height: number } | null {
  const normalizedBrowserId = trimNonEmpty(input.browserId);
  if (!normalizedBrowserId) {
    return null;
  }
  const width = Math.max(1, Math.round(input.width));
  const height = Math.max(1, Math.round(input.height));
  residentWebviewSizesByBrowserId.set(normalizedBrowserId, { width, height });

  const ownerDocument = readDocument();
  const webview = ownerDocument ? findBrowserWebview(normalizedBrowserId, ownerDocument) : null;
  if (webview) {
    webview.style.width = `${width}px`;
    webview.style.height = `${height}px`;
  }

  return { width, height };
}

export function removeResidentBrowserWebview(browserId: string): void {
  const normalizedBrowserId = trimNonEmpty(browserId);
  if (!normalizedBrowserId) {
    return;
  }

  const resident = residentWebviewsByBrowserId.get(normalizedBrowserId) ?? null;
  const surface = residentSurfacesByBrowserId.get(normalizedBrowserId) ?? null;
  sleepingBrowserIds.delete(normalizedBrowserId);
  residentWebviewsByBrowserId.delete(normalizedBrowserId);
  residentSurfacesByBrowserId.delete(normalizedBrowserId);
  residentWebviewSizesByBrowserId.delete(normalizedBrowserId);
  resident?.remove();
  surface?.remove();
  notifyBrowserWebviewsChanged();
}

/**
 * Destroys a parked tab's webview to give its renderer process back (spec 47.1), keeping its
 * size. The tab stays asleep until a new webview is prepared for it.
 */
export function sleepResidentBrowserWebview(browserId: string): boolean {
  const normalizedBrowserId = trimNonEmpty(browserId);
  if (!normalizedBrowserId) {
    return false;
  }
  const ownerDocument = readDocument();
  const webview =
    residentWebviewsByBrowserId.get(normalizedBrowserId) ??
    (ownerDocument ? findBrowserWebview(normalizedBrowserId, ownerDocument) : null);
  if (!webview) {
    return false;
  }
  sleepingBrowserIds.add(normalizedBrowserId);
  residentWebviewsByBrowserId.delete(normalizedBrowserId);
  webview.remove();
  residentSurfacesByBrowserId.get(normalizedBrowserId)?.remove();
  residentSurfacesByBrowserId.delete(normalizedBrowserId);
  notifyBrowserWebviewsChanged();
  return true;
}

export function isBrowserWebviewAsleep(browserId: string): boolean {
  return sleepingBrowserIds.has(browserId);
}

/** True while a pane shows the tab's surface; parked surfaces are 1 × 1 and aria-hidden. */
export function isResidentBrowserWebviewPresented(browserId: string): boolean {
  return residentSurfacesByBrowserId.get(browserId)?.getAttribute("aria-hidden") === "false";
}

/** Browser ids with a live webview element in this window. */
export function listResidentBrowserWebviewIds(): string[] {
  return Array.from(residentWebviewsByBrowserId, ([browserId, webview]) =>
    webview.isConnected ? browserId : null,
  ).filter((browserId): browserId is string => browserId !== null);
}

export function getBrowserWebviewServerId(webview: HTMLElement): string | null {
  return trimNonEmpty(webview.getAttribute(BROWSER_SERVER_ATTRIBUTE));
}

export function getBrowserWebviewWorkspaceId(webview: HTMLElement): string | null {
  return trimNonEmpty(webview.getAttribute(BROWSER_WORKSPACE_ATTRIBUTE));
}

export function clearResidentBrowserWebviewsForTests(): void {
  sleepingBrowserIds.clear();
  for (const webview of residentWebviewsByBrowserId.values()) {
    webview.remove();
  }
  residentWebviewsByBrowserId.clear();
  residentSurfacesByBrowserId.clear();
  residentWebviewSizesByBrowserId.clear();
  readDocument()?.getElementById(RESIDENT_BROWSER_HOST_ID)?.remove();
}
