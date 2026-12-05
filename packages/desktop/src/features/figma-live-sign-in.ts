import { randomUUID } from "node:crypto";
import { BrowserWindow, ipcMain, session } from "electron";

// "Sign in to Figma" (spec 48.2b, ADR-0089): the only way to add a Figma account to FigCraft;
// it needs no account on the host beforehand. The figma.com login runs in its own window on a
// fresh in-memory partition, never the agent browser's. Once signed in, the user opens any file
// there (the title says so once the login page is left); the page's multiplayer WebSocket
// request gives the sync address, and the partition's figma.com cookies are the session. Both go
// back to the renderer only to be handed straight to the daemon
// (`figcraft.figma.live.sign_in.request`, inbound only, kept in its secret store). The window
// closes and the partition is cleared, so nothing of the session stays in Electron. Nothing here
// logs the cookies.

export const FIGMA_LIVE_SIGN_IN_CHANNEL = "jagentdesk:figcraft:figma-live-sign-in";
export const FIGMA_LIVE_SIGN_IN_TIMEOUT_MS = 15 * 60_000;
const FIGMA_LOGIN_URL = "https://www.figma.com/login";
const MULTIPLAYER_PATTERN = "wss://www.figma.com/api/multiplayer/*";
export const FIGMA_SIGN_IN_TITLE = "Sign in to Figma";
export const FIGMA_SIGN_IN_OPEN_FILE_TITLE = "Sign in to Figma — open any file to finish";

/** Past the login pages: the user is signed in and has to open a file to finish. */
export function isPastFigmaLogin(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      /(^|\.)figma\.com$/.test(parsed.hostname) &&
      !/^\/(login|signup|sign_in|reset_password|auth|sso)\b/.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

export type FigmaLiveSignInResult =
  | {
      ok: true;
      cookies: { name: string; value: string }[];
      multiplayerUrl: string;
      userAgent: string;
    }
  | { ok: false; errorCode: "cancelled" | "timeout" | "busy" | "no_session"; message: string };

/** The page's multiplayer socket for a file: `wss://www.figma.com/api/multiplayer/<key>?…`. */
export function isMultiplayerUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === "wss:" &&
      parsed.hostname === "www.figma.com" &&
      /^\/api\/multiplayer\/[A-Za-z0-9]+$/.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

/** figma.com cookies as name/value pairs (the daemon builds the Cookie header). */
export function figmaCookies(
  cookies: readonly { name: string; value: string; domain?: string }[],
): { name: string; value: string }[] {
  return cookies
    .filter((cookie) => /(^|\.)figma\.com$/.test((cookie.domain ?? "").replace(/^\./, "")))
    .map((cookie) => ({ name: cookie.name, value: cookie.value }));
}

let active: Promise<FigmaLiveSignInResult> | null = null;

export function runFigmaLiveSignIn(input: {
  timeoutMs?: number;
  parent?: BrowserWindow | null;
}): Promise<FigmaLiveSignInResult> {
  if (active)
    return Promise.resolve({
      ok: false,
      errorCode: "busy",
      message: "A Figma sign-in window is already open",
    });
  const partition = `figma-live-sign-in-${randomUUID()}`;
  const signInSession = session.fromPartition(partition, { cache: false });
  signInSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  const window = new BrowserWindow({
    width: 1200,
    height: 820,
    title: FIGMA_SIGN_IN_TITLE,
    parent: input.parent ?? undefined,
    autoHideMenuBar: true,
    show: process.env.JAGENTDESK_FIGMA_SIGN_IN_HIDDEN !== "1",
    webPreferences: {
      partition,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({
    action: "allow",
    overrideBrowserWindowOptions: {
      width: 600,
      height: 700,
      webPreferences: { partition, contextIsolation: true, nodeIntegration: false, sandbox: true },
    },
  }));
  const run = new Promise<FigmaLiveSignInResult>((resolve) => {
    let settled = false;
    const timeout = setTimeout(
      () =>
        finish({ ok: false, errorCode: "timeout", message: "Sign-in took too long. Try again." }),
      input.timeoutMs ?? FIGMA_LIVE_SIGN_IN_TIMEOUT_MS,
    );
    function finish(result: FigmaLiveSignInResult): void {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      signInSession.webRequest.onBeforeSendHeaders(null);
      resolve(result);
      if (!window.isDestroyed()) window.destroy();
      void signInSession
        .clearStorageData()
        .then(() => signInSession.clearCache())
        .catch(() => undefined);
    }
    // The window title is ours, not figma.com's page title.
    window.on("page-title-updated", (event) => event.preventDefault());
    const retitle = (url: string) => {
      if (!window.isDestroyed())
        window.setTitle(
          isPastFigmaLogin(url) ? FIGMA_SIGN_IN_OPEN_FILE_TITLE : FIGMA_SIGN_IN_TITLE,
        );
    };
    window.webContents.on("did-navigate", (_event, url) => retitle(url));
    window.webContents.on("did-navigate-in-page", (_event, url, isMainFrame) => {
      if (isMainFrame) retitle(url);
    });
    window.on("closed", () =>
      finish({ ok: false, errorCode: "cancelled", message: "The sign-in window was closed" }),
    );
    signInSession.webRequest.onBeforeSendHeaders(
      { urls: [MULTIPLAYER_PATTERN] },
      (details, callback) => {
        callback({ requestHeaders: details.requestHeaders });
        if (settled || !isMultiplayerUrl(details.url)) return;
        const userAgent =
          details.requestHeaders["User-Agent"] ?? details.requestHeaders["user-agent"] ?? "";
        void signInSession.cookies
          .get({})
          .then((all) => {
            const cookies = figmaCookies(all);
            if (cookies.length === 0) {
              finish({
                ok: false,
                errorCode: "no_session",
                message: "Figma did not keep a session. Sign in again.",
              });
              return cookies;
            }
            finish({ ok: true, cookies, multiplayerUrl: details.url, userAgent });
            return cookies;
          })
          .catch(() =>
            finish({
              ok: false,
              errorCode: "no_session",
              message: "Could not read the Figma session.",
            }),
          );
      },
    );
    void window.loadURL(FIGMA_LOGIN_URL).catch(() => undefined);
  });
  active = run.finally(() => {
    active = null;
  });
  return active;
}

export function registerFigmaLiveSignInHandlers(): void {
  ipcMain.handle(FIGMA_LIVE_SIGN_IN_CHANNEL, (event, raw: unknown) => {
    const input = (raw ?? {}) as { timeoutMs?: unknown };
    return runFigmaLiveSignIn({
      timeoutMs: typeof input.timeoutMs === "number" ? input.timeoutMs : undefined,
      parent: BrowserWindow.fromWebContents(event.sender),
    });
  });
}
