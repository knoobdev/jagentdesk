// The MCP sign-in redirect `jagentdesk://mcp/oauth?code&state` (ADR-0078 §6, spec 46.4). It reaches
// the app from three places — the native route, Electron's protocol handler, and the phone's auth
// session result — and the MCP Manager built-in forwards `code` + `state` to the daemon that
// started the flow. The app never exchanges the code: the PKCE verifier stays on the daemon.

export const MCP_OAUTH_CALLBACK_PREFIX = "jagentdesk://mcp/oauth";

export type McpOAuthCallback =
  | { kind: "code"; code: string; state: string }
  | { kind: "error"; state: string | null; error: string; description: string | null };

function readParams(params: URLSearchParams): McpOAuthCallback | null {
  const state = params.get("state")?.trim() || null;
  const error = params.get("error")?.trim();
  if (error) {
    return {
      kind: "error",
      state,
      error,
      description: params.get("error_description")?.trim() || null,
    };
  }
  const code = params.get("code")?.trim();
  if (!code || !state) return null;
  return { kind: "code", code, state };
}

/** Parses the full redirect URL; anything that is not the MCP sign-in redirect is null. */
export function parseMcpOAuthCallbackUrl(input: string): McpOAuthCallback | null {
  const trimmed = input.trim();
  if (!trimmed.toLowerCase().startsWith(MCP_OAUTH_CALLBACK_PREFIX)) return null;
  const rest = trimmed.slice(MCP_OAUTH_CALLBACK_PREFIX.length);
  if (rest !== "" && !rest.startsWith("?") && !rest.startsWith("/") && !rest.startsWith("#"))
    return null;
  const queryStart = rest.indexOf("?");
  if (queryStart < 0) return null;
  const hashStart = rest.indexOf("#", queryStart);
  const query = rest.slice(queryStart + 1, hashStart < 0 ? undefined : hashStart);
  return readParams(new URLSearchParams(query));
}

/** Parses the native route's search params (`/mcp/oauth?code&state`). */
export function parseMcpOAuthCallbackParams(
  params: Record<string, string | string[] | undefined>,
): McpOAuthCallback | null {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (typeof first === "string") search.set(key, first);
  }
  return readParams(search);
}

type Handler = (callback: McpOAuthCallback) => void;

/**
 * Holds callbacks until the built-in's handler is set, and drops a repeat of the same redirect
 * (a cold start delivers the URL as the initial URL and again as an event).
 */
export class McpOAuthCallbackInbox {
  private handler: Handler | null = null;
  private readonly queue: McpOAuthCallback[] = [];
  private readonly seen = new Set<string>();

  deliver(callback: McpOAuthCallback): void {
    const key = JSON.stringify(callback);
    if (this.seen.has(key)) return;
    this.seen.add(key);
    if (this.handler) this.handler(callback);
    else this.queue.push(callback);
  }

  setHandler(handler: Handler): () => void {
    this.handler = handler;
    for (const callback of this.queue.splice(0)) handler(callback);
    return () => {
      if (this.handler === handler) this.handler = null;
    };
  }
}

export const mcpOAuthCallbackInbox = new McpOAuthCallbackInbox();

export function deliverMcpOAuthCallbackUrl(url: string): boolean {
  const callback = parseMcpOAuthCallbackUrl(url);
  if (!callback) return false;
  mcpOAuthCallbackInbox.deliver(callback);
  return true;
}

export function onMcpOAuthCallback(handler: Handler): () => void {
  return mcpOAuthCallbackInbox.setHandler(handler);
}
