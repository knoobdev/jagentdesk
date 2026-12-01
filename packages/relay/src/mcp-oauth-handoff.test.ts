import { describe, expect, it } from "vitest";
import { MCP_OAUTH_DEEP_LINK, mcpOAuthHandoff } from "./mcp-oauth-handoff.js";

const base = "https://relay.test/mcp/oauth/callback";

describe("mcpOAuthHandoff", () => {
  it("ignores other paths", () => {
    expect(mcpOAuthHandoff(new Request("https://relay.test/health"))).toBeNull();
  });

  it("redirects code and state to the app deep link, nothing else", async () => {
    const response = mcpOAuthHandoff(
      new Request(`${base}?code=abc123&state=s-1&unrelated=x&iss=https%3A%2F%2Fauth.test`),
    )!;
    expect(response.status).toBe(302);
    const location = new URL(response.headers.get("Location")!);
    expect(`${location.protocol}//${location.host}${location.pathname}`).toBe(MCP_OAUTH_DEEP_LINK);
    expect(location.searchParams.get("code")).toBe("abc123");
    expect(location.searchParams.get("state")).toBe("s-1");
    expect(location.searchParams.get("iss")).toBe("https://auth.test");
    expect(location.searchParams.has("unrelated")).toBe(false);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(await response.text()).toContain("Open JAgentDesk");
  });

  it("forwards provider errors", () => {
    const response = mcpOAuthHandoff(
      new Request(`${base}?error=access_denied&error_description=No&state=s-2`),
    )!;
    const location = new URL(response.headers.get("Location")!);
    expect(location.searchParams.get("error")).toBe("access_denied");
    expect(location.searchParams.get("error_description")).toBe("No");
  });

  it("rejects a missing state, other methods and oversized values", () => {
    expect(mcpOAuthHandoff(new Request(`${base}?code=a`))!.status).toBe(400);
    expect(mcpOAuthHandoff(new Request(`${base}?state=s`, { method: "POST" }))!.status).toBe(405);
    expect(mcpOAuthHandoff(new Request(`${base}?state=s&code=${"x".repeat(5000)}`))!.status).toBe(
      400,
    );
  });

  it("escapes the link in the fallback page", async () => {
    const response = mcpOAuthHandoff(new Request(`${base}?state=%22%3E%3Cscript%3E&code=c`))!;
    const body = await response.text();
    expect(body).not.toContain("<script>");
  });
});
