import { useEffect } from "react";
import { listenToDesktopEvent } from "@/desktop/electron/events";
import { getDesktopHost } from "@/desktop/host";
import { deliverMcpOAuthCallbackUrl } from "@/mcp-oauth/callback";

interface McpOAuthEventPayload {
  url?: unknown;
}

/**
 * Electron's protocol handler hands `jagentdesk://mcp/oauth?…` here (spec 46.4: Connect from a
 * desktop that is not on the daemon's machine). The MCP Manager built-in forwards it.
 */
export function McpOAuthDesktopListener() {
  useEffect(() => {
    if (typeof getDesktopHost()?.events?.on !== "function") return undefined;
    let disposed = false;
    let unlisten: (() => void) | null = null;
    void listenToDesktopEvent<McpOAuthEventPayload>("mcp-oauth", (payload) => {
      if (typeof payload?.url === "string") deliverMcpOAuthCallbackUrl(payload.url);
    })
      .then((dispose) => {
        if (disposed) dispose();
        else unlisten = dispose;
        return undefined;
      })
      .catch(() => undefined);
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
  return null;
}
