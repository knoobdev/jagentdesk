// `jagentdesk://mcp/oauth?code&state` (spec 46.4): the MCP sign-in redirect for a desktop that is not
// on the daemon's machine. The main process hands the whole URL to one window; the renderer's MCP
// Manager forwards code and state to the daemon, which holds the PKCE verifier.

const MCP_OAUTH_PREFIX = "jagentdesk://mcp/oauth";

export function isMcpOAuthDeepLink(input: string): boolean {
  const lower = input.trim().toLowerCase();
  if (!lower.startsWith(MCP_OAUTH_PREFIX)) return false;
  const next = lower.charAt(MCP_OAUTH_PREFIX.length);
  return next === "" || next === "?" || next === "/" || next === "#";
}

export function findMcpOAuthDeepLinkInArgv(argv: readonly string[]): string | null {
  return argv.find((arg) => isMcpOAuthDeepLink(arg)) ?? null;
}

const RESEND_DELAYS_MS = [0, 2_000, 6_000] as const;

interface WebContentsLike {
  isLoading(): boolean;
  once(event: "did-finish-load", listener: () => void): unknown;
  send(channel: string, payload: unknown): void;
}

interface WindowLike {
  isDestroyed(): boolean;
  isVisible(): boolean;
  isMinimized(): boolean;
  restore(): void;
  show(): void;
  focus(): void;
  webContents: WebContentsLike;
}

/** Sends the link to the focused window, else a visible one, else the first; false without one. */
export function deliverMcpOAuthDeepLink(
  url: string,
  focused: WindowLike | null,
  windows: readonly WindowLike[],
): boolean {
  const target =
    [focused, ...windows.filter((window) => window.isVisible()), ...windows].find(
      (window): window is WindowLike => window !== null && !window.isDestroyed(),
    ) ?? null;
  if (!target) return false;
  if (target.isMinimized()) target.restore();
  target.show();
  target.focus();
  // A window that is still starting may not listen yet, so the link goes again a little later; the
  // renderer drops repeats of the same redirect.
  const send = () => {
    for (const delay of RESEND_DELAYS_MS) {
      setTimeout(() => {
        if (!target.isDestroyed()) target.webContents.send("jagentdesk:event:mcp-oauth", { url });
      }, delay);
    }
  };
  if (target.webContents.isLoading()) target.webContents.once("did-finish-load", send);
  else send();
  return true;
}
