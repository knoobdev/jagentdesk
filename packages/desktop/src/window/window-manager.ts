import {
  app,
  BrowserWindow,
  Menu,
  type MenuItemConstructorOptions,
  type WebContents,
  clipboard,
  ipcMain,
  nativeTheme,
} from "electron";
import { classifyLink } from "@jagentdesk/protocol/link-classification";

import type { WindowState, WindowStateStore } from "../settings/window-state.js";

const WINDOW_STATE_SAVE_DEBOUNCE_MS = 400;
const MAC_TRAFFIC_LIGHT_POSITION = { x: 16, y: 14 } as const;
const MAX_TRAFFIC_LIGHT_OFFSET_Y = 10;

export function readBadgeCount(input: unknown): number {
  if (typeof input !== "number" || !Number.isSafeInteger(input) || input < 0) {
    return 0;
  }

  return input;
}

export type WindowTheme = "light" | "dark";
export interface WindowControlsOverlayUpdate {
  height?: number;
  backgroundColor?: string;
  foregroundColor?: string;
  trafficLightOffsetY?: number;
}

export interface WindowControlsOverlayState {
  height: number;
  backgroundColor?: string;
  foregroundColor?: string;
}

export function readWindowTheme(input: unknown): WindowTheme | null {
  if (input === "light" || input === "dark") {
    return input;
  }

  return null;
}

export function resolveSystemWindowTheme(): WindowTheme {
  return nativeTheme.shouldUseDarkColors ? "dark" : "light";
}

export function getWindowBackgroundColor(theme: WindowTheme): string {
  // The ClickUp themes paint #111111 (ClickUp Dark) / #ffffff (ClickUp), so the first frame matches.
  return theme === "dark" ? "#111111" : "#ffffff";
}

export function createWindowControlsOverlayState(theme: WindowTheme): WindowControlsOverlayState {
  const overlay = getTitleBarOverlayOptions(theme);
  return {
    height: overlay.height ?? 29,
    backgroundColor: overlay.color,
    foregroundColor: overlay.symbolColor,
  };
}

export function getTitleBarOverlayOptions(theme: WindowTheme): Electron.TitleBarOverlayOptions {
  if (theme === "dark") {
    return { color: "#111111", symbolColor: "#e4e4e7", height: 29 };
  }

  return { color: "#ffffff", symbolColor: "#09090b", height: 29 };
}

export function getMainWindowChromeOptions(input: {
  platform: NodeJS.Platform;
  theme: WindowTheme;
}): Pick<
  Electron.BrowserWindowConstructorOptions,
  "titleBarStyle" | "trafficLightPosition" | "frame" | "titleBarOverlay" | "autoHideMenuBar"
> {
  if (input.platform === "darwin") {
    return {
      titleBarStyle: "hidden",
      titleBarOverlay: true,
      trafficLightPosition: MAC_TRAFFIC_LIGHT_POSITION,
    };
  }

  return {
    titleBarStyle: "hidden",
    frame: false,
    titleBarOverlay: getTitleBarOverlayOptions(input.theme),
    autoHideMenuBar: true,
  };
}

export const DEFAULT_WINDOW_WIDTH = 1200;
export const DEFAULT_WINDOW_HEIGHT = 800;

/**
 * Window size/position options for the BrowserWindow constructor, derived from
 * a restored state when available. Falls back to the default size, and only
 * sets x/y when a full position was persisted (a partial state lets the OS
 * place the window).
 */
export function resolveWindowBounds(
  state: WindowState | null,
): Pick<Electron.BrowserWindowConstructorOptions, "width" | "height" | "x" | "y"> {
  const width = state?.width ?? DEFAULT_WINDOW_WIDTH;
  const height = state?.height ?? DEFAULT_WINDOW_HEIGHT;
  if (state?.x !== undefined && state?.y !== undefined) {
    return { width, height, x: state.x, y: state.y };
  }
  return { width, height };
}

function readFiniteOverlayHeight(input: unknown): number | null {
  if (typeof input !== "number" || !Number.isFinite(input)) {
    return null;
  }

  const rounded = Math.round(input);
  return rounded >= 1 ? rounded : null;
}

function readOverlayColor(input: unknown): string | null {
  if (typeof input !== "string") {
    return null;
  }

  return input;
}

function readTrafficLightOffsetY(input: unknown): number | null {
  if (typeof input !== "number" || !Number.isFinite(input)) {
    return null;
  }

  return Math.abs(input) <= MAX_TRAFFIC_LIGHT_OFFSET_Y ? input : null;
}

export function readWindowControlsOverlayUpdate(
  input: unknown,
): WindowControlsOverlayUpdate | null {
  if (!input || typeof input !== "object") {
    return null;
  }

  const candidate = input as Record<string, unknown>;
  const height = readFiniteOverlayHeight(candidate.height);
  const backgroundColor = readOverlayColor(candidate.backgroundColor);
  const foregroundColor = readOverlayColor(candidate.foregroundColor);
  const trafficLightOffsetY = readTrafficLightOffsetY(candidate.trafficLightOffsetY);

  if (
    height === null &&
    backgroundColor === null &&
    foregroundColor === null &&
    trafficLightOffsetY === null
  ) {
    return null;
  }

  return {
    ...(height !== null ? { height } : {}),
    ...(backgroundColor !== null ? { backgroundColor } : {}),
    ...(foregroundColor !== null ? { foregroundColor } : {}),
    ...(trafficLightOffsetY !== null ? { trafficLightOffsetY } : {}),
  };
}

export function resolveRuntimeTitleBarOverlayOptions(
  state: WindowControlsOverlayState,
): Electron.TitleBarOverlayOptions {
  return {
    color: state.backgroundColor?.trim() === "" ? undefined : state.backgroundColor,
    symbolColor: state.foregroundColor?.trim() === "" ? undefined : state.foregroundColor,
    height: Math.max(0, state.height - 1),
  };
}

export function applyWindowControlsOverlayUpdate(input: {
  win: Pick<BrowserWindow, "setTitleBarOverlay">;
  current: WindowControlsOverlayState;
  update: WindowControlsOverlayUpdate;
}): WindowControlsOverlayState {
  const next: WindowControlsOverlayState = {
    height: input.update.height ?? input.current.height,
    backgroundColor: input.update.backgroundColor ?? input.current.backgroundColor,
    foregroundColor: input.update.foregroundColor ?? input.current.foregroundColor,
  };

  input.win.setTitleBarOverlay(resolveRuntimeTitleBarOverlayOptions(next));
  return next;
}

export function applyMacWindowControlsUpdate(input: {
  win: Pick<BrowserWindow, "setWindowButtonPosition">;
  update: WindowControlsOverlayUpdate;
}): void {
  if (input.update.trafficLightOffsetY === undefined) {
    return;
  }

  input.win.setWindowButtonPosition({
    x: MAC_TRAFFIC_LIGHT_POSITION.x,
    y: MAC_TRAFFIC_LIGHT_POSITION.y + input.update.trafficLightOffsetY,
  });
}

export function registerWindowManager(): void {
  const overlayStateByWindow = new WeakMap<BrowserWindow, WindowControlsOverlayState>();

  ipcMain.handle("jagentdesk:window:toggleMaximize", (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return;
    if (win.isMaximized()) {
      win.unmaximize();
    } else {
      win.maximize();
    }
  });

  ipcMain.handle("jagentdesk:window:isFullscreen", (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    return win?.isFullScreen() ?? false;
  });

  ipcMain.handle("jagentdesk:window:setFullscreen", (event, fullscreen: unknown) => {
    if (typeof fullscreen !== "boolean") return;
    BrowserWindow.fromWebContents(event.sender)?.setFullScreen(fullscreen);
  });

  ipcMain.handle("jagentdesk:window:setBadgeCount", (_event, count?: unknown) => {
    if (process.platform === "darwin" || process.platform === "linux") {
      const badgeCount = readBadgeCount(count);
      try {
        app.setBadgeCount(badgeCount);
      } catch (error) {
        console.warn("[window-manager] Failed to update badge count", {
          count,
          badgeCount,
          error,
        });
      }
    }
  });

  ipcMain.handle("jagentdesk:window:updateWindowControls", (event, update?: unknown) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) {
      return;
    }

    const nextUpdate = readWindowControlsOverlayUpdate(update);
    if (!nextUpdate) {
      return;
    }

    if (nextUpdate.backgroundColor) {
      win.setBackgroundColor(nextUpdate.backgroundColor);
    }

    if (process.platform === "darwin") {
      applyMacWindowControlsUpdate({ win, update: nextUpdate });
      return;
    }

    const current =
      overlayStateByWindow.get(win) ?? createWindowControlsOverlayState(resolveSystemWindowTheme());
    const nextState = applyWindowControlsOverlayUpdate({
      win,
      current,
      update: nextUpdate,
    });
    overlayStateByWindow.set(win, nextState);
  });
}

export function setupWindowResizeEvents(win: BrowserWindow): void {
  // A resize/fullscreen event can fire while the window is tearing down; sending
  // to a destroyed webContents throws. Guard so multi-window close doesn't surface
  // "Object has been destroyed" exceptions.
  const notifyResized = () => {
    if (win.isDestroyed() || win.webContents.isDestroyed()) {
      return;
    }
    win.webContents.send("jagentdesk:window:resized", {});
  };

  win.on("resize", notifyResized);
  win.on("enter-full-screen", notifyResized);
  win.on("leave-full-screen", notifyResized);
}

/**
 * Persist the window's size/position/maximized state so it can be restored on
 * the next launch. Debounces disk writes on resize/move, writes immediately on
 * maximize/unmaximize, and flushes synchronously on close so the final state
 * survives quit/reboot. The latest geometry is captured into memory on every
 * event so a queued async write can never overwrite the close-time snapshot.
 */
export function setupWindowStatePersistence(win: BrowserWindow, store: WindowStateStore): void {
  let latestState: WindowState | null = null;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let flushed = false;

  function clearTimer(): void {
    if (saveTimer !== null) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
  }

  function captureState(): void {
    // Skip transient geometry: maximized/fullscreen bounds aren't the size we
    // want to restore to, and a minimized window reports misleading bounds.
    if (win.isMinimized() || win.isFullScreen()) {
      return;
    }
    const bounds = win.getNormalBounds();
    latestState = {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      isMaximized: win.isMaximized(),
    };
  }

  function persist(): void {
    if (latestState) {
      void store.save(latestState).catch((error) => {
        console.warn("[window-manager] Failed to persist window state", error);
      });
    }
  }

  function scheduleSave(): void {
    captureState();
    clearTimer();
    saveTimer = setTimeout(() => {
      saveTimer = null;
      persist();
    }, WINDOW_STATE_SAVE_DEBOUNCE_MS);
  }

  function saveNow(): void {
    captureState();
    clearTimer();
    persist();
  }

  // Final synchronous flush. Runs on window close AND on app quit: the app's
  // before-quit handler calls app.exit(0), which bypasses the window close
  // event (see daemon/quit-lifecycle.ts), so close alone would miss Cmd+Q.
  function flushFinal(): void {
    if (flushed) {
      return;
    }
    flushed = true;
    clearTimer();
    captureState();
    if (latestState) {
      try {
        store.saveSync(latestState);
      } catch (error) {
        console.warn("[window-manager] Failed to persist window state on exit", error);
      }
    }
  }

  win.on("resize", scheduleSave);
  win.on("move", scheduleSave);
  win.on("maximize", saveNow);
  win.on("unmaximize", saveNow);
  win.on("close", flushFinal);
  app.on("before-quit", flushFinal);

  win.on("closed", () => {
    clearTimer();
    app.removeListener("before-quit", flushFinal);
  });
}

export interface StandardContextMenuOptions {
  onOpenLink?: (url: string) => void;
  /** Restrict context-menu link actions to HTTP(S) only (used for untrusted browser webviews). */
  httpOnlyLinks?: boolean;
}

function getContextMenuOpenLinkLabel(kind: "web" | "external-protocol" | "internal"): string {
  if (kind === "internal") {
    return "Open Link in JAgentDesk";
  }
  if (kind === "external-protocol") {
    return "Open Link in External App";
  }
  return "Open Link in Browser";
}

export function buildStandardContextMenuItems(
  contents: WebContents,
  params: Electron.ContextMenuParams,
  options: StandardContextMenuOptions = {},
): MenuItemConstructorOptions[] {
  const items: MenuItemConstructorOptions[] = [];

  if (params.misspelledWord) {
    if (params.dictionarySuggestions.length > 0) {
      for (const suggestion of params.dictionarySuggestions) {
        items.push({
          label: suggestion,
          click: () => contents.replaceMisspelling(suggestion),
        });
      }
    } else {
      items.push({ label: "No suggestions", enabled: false });
    }
    items.push({ type: "separator" });
    items.push({
      label: "Add to Dictionary",
      click: () => contents.session.addWordToSpellCheckerDictionary(params.misspelledWord),
    });
    items.push({ type: "separator" });
  }

  if (params.linkURL) {
    const classified = classifyLink(params.linkURL);
    const allowedLink =
      classified.kind === "web" ||
      (!options.httpOnlyLinks &&
        (classified.kind === "external-protocol" || classified.kind === "internal"));
    if (allowedLink) {
      const openLabel = getContextMenuOpenLinkLabel(classified.kind);
      if (options.onOpenLink) {
        const targetUrl = classified.url;
        const onOpenLink = options.onOpenLink;
        items.push({
          label: openLabel,
          click: () => {
            onOpenLink(targetUrl);
          },
        });
      }
      items.push({
        label: "Copy Link Address",
        click: () => clipboard.writeText(classified.url),
      });
      items.push({ type: "separator" });
    }
  }

  if (params.hasImageContents && params.srcURL) {
    items.push({
      label: "Copy Image",
      click: () => contents.copyImageAt(params.x, params.y),
    });
    items.push({
      label: "Save Image As…",
      click: () => contents.downloadURL(params.srcURL),
    });
    items.push({ type: "separator" });
  }

  if (params.isEditable) {
    items.push({ role: "cut", enabled: params.editFlags.canCut });
    items.push({ role: "copy", enabled: params.editFlags.canCopy });
    items.push({ role: "paste", enabled: params.editFlags.canPaste });
    items.push({ type: "separator" });
    items.push({ role: "selectAll" });
  } else {
    items.push({ role: "copy", enabled: params.selectionText.length > 0 });
    items.push({ role: "paste" });
    items.push({ type: "separator" });
    items.push({ role: "selectAll" });
  }

  return items;
}

export function setupDefaultContextMenu(
  win: BrowserWindow,
  options: StandardContextMenuOptions = {},
): void {
  win.webContents.on("context-menu", (_event, params) => {
    const menu = Menu.buildFromTemplate(
      buildStandardContextMenuItems(win.webContents, params, options),
    );
    menu.popup({ window: win });
  });
}
