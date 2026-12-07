import { spawn } from "node:child_process";
import path from "node:path";
import { shell, ipcMain } from "electron";
import type { HandlerDetails, WindowOpenHandlerResponse } from "electron";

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
export function createExternalUrlOpener(owner: { open: (url: string) => Promise<void> }) {
  return {
    async open(url: unknown): Promise<void> {
      if (!isAllowedExternalUrl(url)) throw new Error("Only HTTP(S) URLs can open externally.");
      await owner.open(url);
    },

    /**
     * The main renderer's `window.open` / `Linking.openURL` (plugin links among them): HTTP(S)
     * goes to the system browser instead of a bare Electron popup.
     */
    handleWindowOpen(
      { url, postBody }: Pick<HandlerDetails, "url" | "postBody">,
      onError: (error: unknown) => void,
    ): WindowOpenHandlerResponse {
      if (!isAllowedExternalUrl(url) || postBody) {
        return { action: "allow" };
      }
      void owner.open(url).catch(onError);
      return { action: "deny" };
    },
  };
}

export const externalUrlOpener = createExternalUrlOpener({ open: openExternalUrl });

export function registerOpenerHandlers(): void {
  ipcMain.handle("jagentdesk:opener:openUrl", (_event, url: unknown) =>
    externalUrlOpener.open(url),
  );
  // Sentry "Sign in with browser" (spec 44.1): the daemon starts the OAuth flow and returns the
  // Sentry page to open; the system browser shows it.
  ipcMain.handle("jagentdesk:sentry:open-sign-in", (_event, url: unknown) =>
    externalUrlOpener.open(url),
  );
}
