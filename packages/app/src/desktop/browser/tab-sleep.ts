import { useSyncExternalStore } from "react";
import { getDesktopHost, type DesktopBrowserBridge } from "@/desktop/host";
import {
  ensureResidentBrowserWebview,
  getBrowserWebviewServerId,
  getBrowserWebviewWorkspaceId,
  getResidentBrowserWebview,
  getResidentBrowserWebviewPartition,
  isBrowserWebviewAsleep,
  isResidentBrowserWebviewPresented,
  listResidentBrowserWebviewIds,
  sleepResidentBrowserWebview,
  subscribeBrowserWebviews,
} from "@/desktop/browser/resident-webviews";
import { getBrowserRecord, useBrowserStore } from "@/desktop/browser/store";

// Spec 47.1 "sleep when unused" (B9): an agentic tab that no pane shows and no agent drives for
// 5 minutes gives its renderer process back. The tab keeps its id, workspace tab, URL, title,
// favicon and partition (cookies live in the partition); main keeps its scroll position. Opening
// the tab, or any browser tool on it, wakes it: the tool waits for the reload.

export const BROWSER_TAB_SLEEP_AFTER_MS = 5 * 60_000;
const SWEEP_INTERVAL_MS = 30_000;
const WAKE_REGISTRATION_TIMEOUT_MS = 30_000;
const WAKE_LOAD_TIMEOUT_MS = 20_000;
const WAKE_POLL_INTERVAL_MS = 100;

export interface SleepingBrowserTab {
  browserId: string;
  serverId: string;
  workspaceId: string;
  partition: string | null;
  url: string;
  title: string;
  sleptAt: number;
}

interface WakeableWebview extends HTMLElement {
  isLoading?: () => boolean;
}

export interface BrowserTabSleepDeps {
  now: () => number;
  getBrowser: () => DesktopBrowserBridge | undefined;
  /** True while a phone or the web app watches the tab's live view. */
  isWatched: (browserId: string) => boolean;
  /** True once main lists the tab's new guest. */
  isRegistered: (tab: {
    browserId: string;
    serverId: string;
    workspaceId: string;
  }) => Promise<boolean>;
  delay: (ms: number) => Promise<void>;
}

const defaultDeps: BrowserTabSleepDeps = {
  now: () => Date.now(),
  getBrowser: () => getDesktopHost()?.browser,
  isWatched: () => false,
  isRegistered: async ({ browserId, serverId, workspaceId }) => {
    const execute = getDesktopHost()?.browser?.executeAutomationCommand;
    if (!execute) return true;
    // Main lists only the tabs of one (server, workspace) (Paseo #11893).
    const payload = await execute(
      {
        type: "browser.automation.execute.request",
        requestId: `tab-wake:${browserId}:${Date.now()}`,
        workspaceId,
        command: { command: "list_tabs", args: {} },
      },
      { serverId, uploadRoot: null },
    );
    return (
      payload.ok &&
      payload.result.command === "list_tabs" &&
      payload.result.tabs.some((tab) => tab.browserId === browserId)
    );
  },
  delay: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

let deps: BrowserTabSleepDeps = defaultDeps;
const sleepingTabs = new Map<string, SleepingBrowserTab>();
const lastUsedAtByBrowserId = new Map<string, number>();
const inFlightByBrowserId = new Map<string, number>();
const sleepsInProgress = new Set<string>();
const wakesInProgress = new Map<string, Promise<boolean>>();
const listeners = new Set<() => void>();
let sweepTimer: ReturnType<typeof setInterval> | null = null;
let unsubscribeWebviews: (() => void) | null = null;

function notify(): void {
  for (const listener of listeners) listener();
}

function sleepAfterMs(): number {
  return deps.getBrowser()?.tabSleepAfterMs ?? BROWSER_TAB_SLEEP_AFTER_MS;
}

/** Overrides clocks, timers and the main-process checks; tests only. */
export function setBrowserTabSleepDepsForTests(overrides: Partial<BrowserTabSleepDeps>): void {
  deps = { ...defaultDeps, ...overrides };
}

export function resetBrowserTabSleepForTests(): void {
  deps = defaultDeps;
  sleepingTabs.clear();
  lastUsedAtByBrowserId.clear();
  inFlightByBrowserId.clear();
  sleepsInProgress.clear();
  wakesInProgress.clear();
  if (sweepTimer) clearInterval(sweepTimer);
  sweepTimer = null;
  unsubscribeWebviews?.();
  unsubscribeWebviews = null;
}

export function setBrowserTabWatchCheck(isWatched: (browserId: string) => boolean): void {
  deps = { ...deps, isWatched };
}

/** An agent or the user just used the tab: the 5 minutes start again. */
export function noteBrowserTabUsed(browserId: string): void {
  lastUsedAtByBrowserId.set(browserId, deps.now());
}

/** Holds the tab awake while an agent command on it runs. Returns the release. */
export function holdBrowserTabAwake(browserId: string): () => void {
  inFlightByBrowserId.set(browserId, (inFlightByBrowserId.get(browserId) ?? 0) + 1);
  noteBrowserTabUsed(browserId);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const remaining = (inFlightByBrowserId.get(browserId) ?? 1) - 1;
    if (remaining > 0) inFlightByBrowserId.set(browserId, remaining);
    else inFlightByBrowserId.delete(browserId);
    noteBrowserTabUsed(browserId);
  };
}

export function isBrowserTabSleeping(browserId: string): boolean {
  return sleepingTabs.has(browserId);
}

export function listSleepingBrowserTabs(): SleepingBrowserTab[] {
  return Array.from(sleepingTabs.values());
}

export function subscribeBrowserTabSleep(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useBrowserTabSleeping(browserId: string): boolean {
  return useSyncExternalStore(
    subscribeBrowserTabSleep,
    () => sleepingTabs.has(browserId),
    () => false,
  );
}

function isHeldAwake(browserId: string): boolean {
  return (
    isResidentBrowserWebviewPresented(browserId) ||
    (inFlightByBrowserId.get(browserId) ?? 0) > 0 ||
    wakesInProgress.has(browserId) ||
    deps.isWatched(browserId)
  );
}

/** Puts one parked tab to sleep when main agrees. Returns whether it sleeps now. */
export async function sleepBrowserTab(browserId: string): Promise<boolean> {
  if (sleepingTabs.has(browserId) || sleepsInProgress.has(browserId) || isHeldAwake(browserId)) {
    return false;
  }
  const browser = deps.getBrowser();
  const webview = getResidentBrowserWebview(browserId);
  const workspaceId = webview ? getBrowserWebviewWorkspaceId(webview) : null;
  const serverId = webview ? getBrowserWebviewServerId(webview) : null;
  if (!browser?.prepareSleep || !webview || !workspaceId || !serverId) {
    return false;
  }
  sleepsInProgress.add(browserId);
  try {
    const prepared = await browser.prepareSleep(browserId).catch(() => null);
    // The tab may have been shown, driven, closed or replaced while main checked.
    if (
      !prepared?.ok ||
      isHeldAwake(browserId) ||
      getResidentBrowserWebview(browserId) !== webview
    ) {
      return false;
    }
    return putToSleep({
      browserId,
      webview,
      serverId,
      workspaceId,
      url: prepared.url,
      title: prepared.title,
    });
  } finally {
    sleepsInProgress.delete(browserId);
  }
}

function putToSleep(input: {
  browserId: string;
  webview: HTMLElement;
  serverId: string;
  workspaceId: string;
  url: string;
  title: string;
}): boolean {
  const { browserId, webview } = input;
  const record = getBrowserRecord(browserId);
  const url = input.url || record?.url || webview.getAttribute("src") || "";
  if (!url) {
    return false;
  }
  sleepingTabs.set(browserId, {
    browserId,
    serverId: input.serverId,
    workspaceId: input.workspaceId,
    partition: getResidentBrowserWebviewPartition(webview),
    url,
    title: input.title || record?.title || "",
    sleptAt: deps.now(),
  });
  // The pane only follows a tab's URL while it is mounted: keep the record current.
  if (record) {
    useBrowserStore.getState().updateBrowser(browserId, {
      url,
      ...(input.title ? { title: input.title } : {}),
      isLoading: false,
    });
  }
  sleepResidentBrowserWebview(browserId);
  notify();
  return true;
}

/** Sleeps every parked tab unused for longer than the limit. */
export async function sweepBrowserTabs(): Promise<string[]> {
  const now = deps.now();
  const limit = sleepAfterMs();
  const slept: string[] = [];
  const residentIds = listResidentBrowserWebviewIds();
  for (const browserId of residentIds) {
    if (isHeldAwake(browserId)) {
      lastUsedAtByBrowserId.set(browserId, now);
      continue;
    }
    const lastUsedAt = lastUsedAtByBrowserId.get(browserId);
    if (lastUsedAt === undefined) {
      lastUsedAtByBrowserId.set(browserId, now);
      continue;
    }
    if (now - lastUsedAt < limit) continue;
    if (await sleepBrowserTab(browserId)) slept.push(browserId);
  }
  const resident = new Set(residentIds);
  for (const browserId of lastUsedAtByBrowserId.keys()) {
    if (!resident.has(browserId) && !sleepingTabs.has(browserId)) {
      lastUsedAtByBrowserId.delete(browserId);
    }
  }
  return slept;
}

function webviewIsLoading(webview: WakeableWebview): boolean {
  try {
    return webview.isLoading?.() ?? false;
  } catch {
    // Not attached yet.
    return true;
  }
}

function waitForStopLoading(webview: WakeableWebview, timeoutMs: number): Promise<void> {
  if (!webviewIsLoading(webview)) return Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onStop: (() => void) | undefined;
  const stopped = new Promise<void>((resolve) => {
    onStop = () => resolve();
    webview.addEventListener("did-stop-loading", onStop);
  });
  const timedOut = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
  });
  return Promise.race([stopped, timedOut]).finally(() => {
    clearTimeout(timer);
    if (onStop) webview.removeEventListener("did-stop-loading", onStop);
  });
}

async function waitForRegistration(tab: SleepingBrowserTab): Promise<boolean> {
  const deadline = deps.now() + WAKE_REGISTRATION_TIMEOUT_MS;
  const scope = { browserId: tab.browserId, serverId: tab.serverId, workspaceId: tab.workspaceId };
  while (deps.now() < deadline) {
    if (await deps.isRegistered(scope).catch(() => false)) return true;
    await deps.delay(WAKE_POLL_INTERVAL_MS);
  }
  return false;
}

/**
 * Gives a sleeping tab a new webview at its URL, waits until main has registered it and the page
 * stopped loading, then restores the scroll position. Resolves true when the tab is usable; a
 * tab that is not asleep resolves true at once.
 */
export function wakeBrowserTab(browserId: string): Promise<boolean> {
  const running = wakesInProgress.get(browserId);
  if (running) return running;
  const sleeping = sleepingTabs.get(browserId);
  if (!sleeping) return Promise.resolve(true);
  const wake = (async () => {
    sleepingTabs.delete(browserId);
    noteBrowserTabUsed(browserId);
    const webview = ensureResidentBrowserWebview({
      browserId,
      serverId: sleeping.serverId,
      workspaceId: sleeping.workspaceId,
      url: sleeping.url,
      ...(sleeping.partition ? { partition: sleeping.partition } : {}),
    }) as WakeableWebview | null;
    notify();
    if (!webview) return false;
    const registered = await waitForRegistration(sleeping);
    if (!registered) return false;
    await waitForStopLoading(webview, WAKE_LOAD_TIMEOUT_MS);
    await deps
      .getBrowser()
      ?.finishWake?.(browserId)
      .catch(() => false);
    noteBrowserTabUsed(browserId);
    return true;
  })().finally(() => {
    wakesInProgress.delete(browserId);
    notify();
  });
  wakesInProgress.set(browserId, wake);
  return wake;
}

function pruneClosedTabs(): void {
  let changed = false;
  for (const browserId of sleepingTabs.keys()) {
    // Closing a tab removes its webview state, which also clears the asleep mark.
    if (!isBrowserWebviewAsleep(browserId) || !getBrowserRecord(browserId)) {
      sleepingTabs.delete(browserId);
      lastUsedAtByBrowserId.delete(browserId);
      changed = true;
    }
  }
  if (changed) notify();
}

/** Starts the sweep while this window has browser webviews. Idempotent. */
export function installBrowserTabSleep(): void {
  if (unsubscribeWebviews) return;
  const update = () => {
    pruneClosedTabs();
    const needsSweep = listResidentBrowserWebviewIds().length > 0;
    if (needsSweep && !sweepTimer) {
      sweepTimer = setInterval(() => void sweepBrowserTabs(), SWEEP_INTERVAL_MS);
    } else if (!needsSweep && sweepTimer) {
      clearInterval(sweepTimer);
      sweepTimer = null;
    }
  };
  // A pane or the handler registers its webview as resident right after preparing it, in the
  // same task: look once that has happened.
  unsubscribeWebviews = subscribeBrowserWebviews(() => queueMicrotask(update));
  update();
}
