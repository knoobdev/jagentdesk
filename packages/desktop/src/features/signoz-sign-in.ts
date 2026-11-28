import { randomUUID } from "node:crypto";
import { BrowserWindow, ipcMain, session } from "electron";

// "Sign in with browser" for SigNoz (spec 43.1, ADR-0069 §2). The SigNoz login page (password,
// Google, OIDC or SAML SSO, whatever the instance offers) runs in its own window on a fresh
// in-memory partition, never the agent browser's. The SigNoz web app keeps its session in
// localStorage (`AUTH_TOKEN` / `REFRESH_AUTH_TOKEN`, frontend/src/constants/localStorage.ts);
// once both are set on the SigNoz origin the pair goes back to the renderer, which hands it to
// the daemon (`signoz.auth.browser_complete.request`). The window closes and the partition's
// storage is cleared, so nothing of the session stays in Electron.

export const SIGNOZ_SIGN_IN_CHANNEL = "jagentdesk:signoz:browser-sign-in";
export const SIGNOZ_SIGN_IN_TIMEOUT_MS = 10 * 60_000;
const POLL_MS = 400;

export type SignozSignInResult =
  | { ok: true; accessToken: string; refreshToken: string }
  | {
      ok: false;
      errorCode: "cancelled" | "timeout" | "load_failed" | "invalid_input" | "busy";
      message: string;
    };

/** Runs inside the page; reads the pair only on the SigNoz origin. */
export function tokenProbeScript(expectedOrigin: string): string {
  return `(() => {
    try {
      if (location.origin !== ${JSON.stringify(expectedOrigin)}) return null;
      const accessToken = localStorage.getItem("AUTH_TOKEN");
      const refreshToken = localStorage.getItem("REFRESH_AUTH_TOKEN");
      return accessToken && refreshToken ? { accessToken, refreshToken } : null;
    } catch (error) {
      return null;
    }
  })()`;
}

export function parseSignInUrl(raw: unknown): { loginUrl: string; origin: string } | null {
  if (typeof raw !== "string") return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const base = `${url.origin}${url.pathname.replace(/\/+$/u, "")}`;
  return { loginUrl: `${base}/login`, origin: url.origin };
}

let active: Promise<SignozSignInResult> | null = null;

export function runSignozBrowserSignIn(input: {
  url: unknown;
  timeoutMs?: number;
  parent?: BrowserWindow | null;
}): Promise<SignozSignInResult> {
  const target = parseSignInUrl(input.url);
  if (!target) {
    return Promise.resolve({ ok: false, errorCode: "invalid_input", message: "Not a SigNoz URL" });
  }
  if (active) {
    return Promise.resolve({
      ok: false,
      errorCode: "busy",
      message: "A SigNoz sign-in window is already open",
    });
  }
  const partition = `signoz-sign-in-${randomUUID()}`;
  const signInSession = session.fromPartition(partition, { cache: false });
  signInSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  const window = new BrowserWindow({
    width: 1000,
    height: 760,
    title: "Sign in to SigNoz",
    parent: input.parent ?? undefined,
    autoHideMenuBar: true,
    // Visible unless a headless test asks otherwise.
    show: process.env.JAGENTDESK_SIGNOZ_SIGN_IN_HIDDEN !== "1",
    webPreferences: {
      partition,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
    },
  });
  // SSO providers that open a popup stay on the same throwaway partition.
  window.webContents.setWindowOpenHandler(() => ({
    action: "allow",
    overrideBrowserWindowOptions: {
      width: 600,
      height: 700,
      webPreferences: { partition, contextIsolation: true, nodeIntegration: false, sandbox: true },
    },
  }));
  const run = new Promise<SignozSignInResult>((resolve) => {
    let settled = false;
    let poll: NodeJS.Timeout | null = null;
    const timeout = setTimeout(
      () =>
        finish({
          ok: false,
          errorCode: "timeout",
          message: "Sign-in took too long. Try again.",
        }),
      input.timeoutMs ?? SIGNOZ_SIGN_IN_TIMEOUT_MS,
    );
    function finish(result: SignozSignInResult): void {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (poll) clearInterval(poll);
      resolve(result);
      if (!window.isDestroyed()) window.destroy();
      void signInSession
        .clearStorageData()
        .then(() => signInSession.clearCache())
        .catch(() => undefined);
    }
    window.on("closed", () =>
      finish({ ok: false, errorCode: "cancelled", message: "The sign-in window was closed" }),
    );
    window.webContents.on("did-fail-load", (_event, code, description, url, isMainFrame) => {
      // -3 is an aborted navigation (redirects during SSO).
      if (!isMainFrame || code === -3) return;
      if (url.startsWith(target.origin)) {
        finish({
          ok: false,
          errorCode: "load_failed",
          message: `Can't open ${url}: ${description}`,
        });
      }
    });
    const probe = async () => {
      if (settled || window.isDestroyed()) return;
      try {
        const found = (await window.webContents.executeJavaScript(
          tokenProbeScript(target.origin),
          true,
        )) as { accessToken?: unknown; refreshToken?: unknown } | null;
        if (
          found &&
          typeof found.accessToken === "string" &&
          typeof found.refreshToken === "string"
        ) {
          finish({ ok: true, accessToken: found.accessToken, refreshToken: found.refreshToken });
        }
      } catch {
        // Navigation in progress; try again on the next tick.
      }
    };
    poll = setInterval(() => void probe(), POLL_MS);
    void window.loadURL(target.loginUrl).catch(() => undefined);
  });
  active = run.finally(() => {
    active = null;
  });
  return active;
}

export function registerSignozSignInHandlers(): void {
  ipcMain.handle(SIGNOZ_SIGN_IN_CHANNEL, (event, raw: unknown) => {
    const input = (raw ?? {}) as { url?: unknown; timeoutMs?: unknown };
    return runSignozBrowserSignIn({
      url: input.url,
      timeoutMs: typeof input.timeoutMs === "number" ? input.timeoutMs : undefined,
      parent: BrowserWindow.fromWebContents(event.sender),
    });
  });
}
