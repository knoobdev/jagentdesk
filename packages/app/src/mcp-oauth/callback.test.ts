import { describe, expect, it, vi } from "vitest";
import {
  McpOAuthCallbackInbox,
  parseMcpOAuthCallbackParams,
  parseMcpOAuthCallbackUrl,
} from "./callback";

describe("parseMcpOAuthCallbackUrl", () => {
  it("reads code and state from the MCP sign-in redirect", () => {
    expect(parseMcpOAuthCallbackUrl("jagentdesk://mcp/oauth?code=abc&state=s1")).toEqual({
      kind: "code",
      code: "abc",
      state: "s1",
    });
  });

  it("decodes percent-encoded values and ignores a fragment", () => {
    expect(
      parseMcpOAuthCallbackUrl("jagentdesk://mcp/oauth?code=a%2Fb%3D&state=x%20y#frag"),
    ).toEqual({ kind: "code", code: "a/b=", state: "x y" });
  });

  it("reports a provider error with its state", () => {
    expect(
      parseMcpOAuthCallbackUrl(
        "jagentdesk://mcp/oauth?error=access_denied&error_description=User%20said%20no&state=s2",
      ),
    ).toEqual({ kind: "error", state: "s2", error: "access_denied", description: "User said no" });
  });

  it("rejects other links and incomplete redirects", () => {
    expect(parseMcpOAuthCallbackUrl("jagentdesk://pair#offer=1")).toBeNull();
    expect(parseMcpOAuthCallbackUrl("jagentdesk://mcp/oauthx?code=a&state=b")).toBeNull();
    expect(parseMcpOAuthCallbackUrl("https://mcp/oauth?code=a&state=b")).toBeNull();
    expect(parseMcpOAuthCallbackUrl("jagentdesk://mcp/oauth?code=a")).toBeNull();
    expect(parseMcpOAuthCallbackUrl("jagentdesk://mcp/oauth")).toBeNull();
  });
});

describe("parseMcpOAuthCallbackParams", () => {
  it("reads the native route's search params", () => {
    expect(parseMcpOAuthCallbackParams({ code: ["c1", "c2"], state: "s" })).toEqual({
      kind: "code",
      code: "c1",
      state: "s",
    });
    expect(parseMcpOAuthCallbackParams({ state: "s" })).toBeNull();
  });
});

describe("McpOAuthCallbackInbox", () => {
  it("queues callbacks until a handler is set and drops repeats", () => {
    const inbox = new McpOAuthCallbackInbox();
    const callback = { kind: "code" as const, code: "c", state: "s" };
    inbox.deliver(callback);
    inbox.deliver(callback);
    const handler = vi.fn();
    const off = inbox.setHandler(handler);
    expect(handler).toHaveBeenCalledTimes(1);
    inbox.deliver({ kind: "code", code: "c2", state: "s" });
    expect(handler).toHaveBeenCalledTimes(2);
    off();
    inbox.deliver({ kind: "code", code: "c3", state: "s" });
    expect(handler).toHaveBeenCalledTimes(2);
  });
});
