import { spawn } from "node:child_process";
import path from "node:path";
import { shell, ipcMain } from "electron";

const ALLOWED_EXTERNAL_URL_PROTOCOLS = new Set(["http:", "https:"]);

export function isAllowedExternalUrl(value: unknown): value is string {
  if (typeof value !== "string") {
    return false;
  }

  try {
    const url = new URL(value);
    return ALLOWED_EXTERNAL_URL_PROTOCOLS.has(url.protocol);
  } catch {
    return false;
  }
}

/**
 * Opens a URL in the system browser. `JAGENTDESK_TEST_URL_OPENER` (an absolute path to an
 * executable) receives the URL as its only argument instead, so tests drive their own headless
 * browser and never the user's.
 */
export async function openExternalUrl(url: string): Promise<void> {
  const opener = process.env.JAGENTDESK_TEST_URL_OPENER;
  if (opener) {
    if (!path.isAbsolute(opener)) throw new Error("JAGENTDESK_TEST_URL_OPENER must be absolute");
    await new Promise<void>((resolve, reject) => {
      const child = spawn(opener, [url], { stdio: "ignore", detached: true });
      child.once("error", reject);
      child.once("spawn", () => {
        child.unref();
        resolve();
      });
    });
    return;
  }
  await shell.openExternal(url);
}

/** Validates a URL before handing it to `open` (the system browser or the test opener). */
export function createExternalUrlOpener(owner: {
  open: (url: string) => Promise<void>;
}): (url: unknown) => Promise<void> {
  return async (url) => {
    if (!isAllowedExternalUrl(url)) throw new Error("Only HTTP(S) URLs can open externally.");
    await owner.open(url);
  };
}

export function registerOpenerHandlers(): void {
  const open = createExternalUrlOpener({ open: openExternalUrl });
  ipcMain.handle("jagentdesk:opener:openUrl", (_event, url: unknown) => open(url));
  // Sentry "Sign in with browser" (spec 44.1): the daemon starts the OAuth flow and returns the
  // Sentry page to open; the system browser shows it.
  ipcMain.handle("jagentdesk:sentry:open-sign-in", (_event, url: unknown) => open(url));
}
