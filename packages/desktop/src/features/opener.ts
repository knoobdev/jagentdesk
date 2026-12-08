import { spawn } from "node:child_process";
import path from "node:path";
import { BrowserWindow, ipcMain, shell } from "electron";
import type { HandlerDetails, WindowOpenHandlerResponse } from "electron";
import type { JAgentDeskInternalLinkTarget } from "@jagentdesk/protocol/internal-link";
import { classifyLink } from "@jagentdesk/protocol/link-classification";
import type { ExternalProtocolPolicy } from "./external-protocol-policy.js";
import { extractOrigin } from "./session-permissions.js";

export interface ExternalUrlOwner {
  openExternal(url: string): Promise<void>;
  openInternal(
    target: JAgentDeskInternalLinkTarget,
    options?: { parentWindow?: BrowserWindow | null },
  ): Promise<void>;
  policy: Pick<ExternalProtocolPolicy, "authorize">;
  trustedOrigin: string | null;
}

function isAboutBlankPopup(url: string): boolean {
  return url === "" || url.trim().toLowerCase() === "about:blank";
}

function isSameTrustedOrigin(url: string, trustedOrigin: string | null): boolean {
  if (trustedOrigin === null) {
    return false;
  }
  return extractOrigin(url) === trustedOrigin;
}

export function createExternalUrlOpener(owner: ExternalUrlOwner) {
  async function open(
    candidate: unknown,
    options?: { parentWindow?: BrowserWindow | null },
  ): Promise<boolean> {
    const classified = classifyLink(candidate);

    if (classified.kind === "internal") {
      await owner.openInternal(classified.target, options);
      return true;
    }

    if (classified.kind === "web") {
      await owner.openExternal(classified.url);
      return true;
    }

    if (classified.kind === "external-protocol") {
      const allowed = await owner.policy.authorize(classified.url, options);
      if (!allowed) {
        return false;
      }
      await owner.openExternal(classified.url);
      return true;
    }

    return false;
  }

  return {
    open,

    handleWindowOpen(
      { url, postBody }: HandlerDetails,
      onError: (error: unknown) => void,
      options?: { parentWindow?: BrowserWindow | null },
    ): WindowOpenHandlerResponse {
      if (isAboutBlankPopup(url)) {
        return { action: "allow" };
      }

      const classified = classifyLink(url);
      if (classified.kind === "web" && postBody) {
        return { action: "allow" };
      }

      if (classified.kind === "block") {
        return { action: "deny" };
      }

      void open(url, options).catch(onError);
      return { action: "deny" };
    },

    handleWillNavigate(
      event: { preventDefault(): void },
      url: string,
      onError: (error: unknown) => void,
      options?: { parentWindow?: BrowserWindow | null },
    ): void {
      if (isSameTrustedOrigin(url, owner.trustedOrigin)) {
        return;
      }
      event.preventDefault();
      void open(url, options).catch(onError);
    },
  };
}

/**
 * Opens a URL in the system browser or the app that owns its scheme. `JAGENTDESK_TEST_URL_OPENER`
 * (an absolute path to an executable) receives the URL as its only argument instead, so tests
 * drive their own headless browser and never the user's.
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

export function registerOpenerHandlers(input: {
  opener: ReturnType<typeof createExternalUrlOpener>;
  policy: Pick<ExternalProtocolPolicy, "listAllowedProtocols" | "resetAllowedProtocols">;
}): void {
  const { opener, policy } = input;
  ipcMain.handle("jagentdesk:opener:openUrl", async (event, value: unknown) => {
    await opener.open(value, { parentWindow: BrowserWindow.fromWebContents(event.sender) });
  });
  ipcMain.handle("jagentdesk:opener:listAllowedProtocols", () => policy.listAllowedProtocols());
  ipcMain.handle("jagentdesk:opener:resetAllowedProtocols", () => policy.resetAllowedProtocols());
  // Sentry "Sign in with browser" (spec 44.1): the daemon starts the OAuth flow and returns the
  // Sentry page to open; the system browser shows it. Only web pages, never another scheme.
  ipcMain.handle("jagentdesk:sentry:open-sign-in", async (_event, value: unknown) => {
    if (classifyLink(value).kind !== "web") {
      throw new Error("Only HTTP(S) URLs can open externally.");
    }
    await opener.open(value);
  });
}
