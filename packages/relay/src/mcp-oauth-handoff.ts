// MCP sign-in hand-off page (spec 46.4, ADR-0078 §6). Some OAuth servers only register https
// redirect URIs; the daemon then registers `https://<relay>/mcp/oauth/callback`, and this route
// sends the browser on to the app's deep link with the same `code` and `state`. It keeps nothing
// and logs nothing: the code is useless without the PKCE code_verifier, which only the daemon has.

export const MCP_OAUTH_HANDOFF_PATH = "/mcp/oauth/callback";
export const MCP_OAUTH_DEEP_LINK = "jagentdesk://mcp/oauth";

const FORWARDED = ["code", "state", "error", "error_description", "iss"] as const;
const MAX_VALUE_LENGTH = 4096;

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/gu, (char) => `&#${char.charCodeAt(0)};`);
}

/** The hand-off response for `/mcp/oauth/callback`, or null for any other path. */
export function mcpOAuthHandoff(request: Request): Response | null {
  const url = new URL(request.url);
  if (url.pathname !== MCP_OAUTH_HANDOFF_PATH) return null;
  const headers = {
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  };
  if (request.method !== "GET" && request.method !== "HEAD")
    return new Response("Method not allowed", { status: 405, headers });
  const state = url.searchParams.get("state");
  if (!state) return new Response("Missing state", { status: 400, headers });
  const target = new URL(MCP_OAUTH_DEEP_LINK);
  for (const key of FORWARDED) {
    const value = url.searchParams.get(key);
    if (value === null) continue;
    if (value.length > MAX_VALUE_LENGTH)
      return new Response("Bad request", { status: 400, headers });
    target.searchParams.set(key, value);
  }
  const href = escapeHtml(target.toString());
  const body = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>JAgentDesk</title><meta http-equiv="refresh" content="0;url=${href}"></head><body style="font-family:system-ui,sans-serif;text-align:center;padding-top:20vh"><p>Returning to JAgentDesk…</p><p><a href="${href}">Open JAgentDesk</a></p></body></html>`;
  return new Response(body, {
    status: 302,
    headers: {
      ...headers,
      Location: target.toString(),
      "Content-Type": "text/html; charset=utf-8",
    },
  });
}
