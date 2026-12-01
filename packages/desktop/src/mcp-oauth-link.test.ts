import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  deliverMcpOAuthDeepLink,
  findMcpOAuthDeepLinkInArgv,
  isMcpOAuthDeepLink,
} from "./mcp-oauth-link";

function fakeWindow(options: { visible?: boolean; loading?: boolean; destroyed?: boolean } = {}) {
  const sent: unknown[] = [];
  let onLoad: (() => void) | null = null;
  const window = {
    isDestroyed: () => options.destroyed ?? false,
    isVisible: () => options.visible ?? true,
    isMinimized: () => false,
    restore: vi.fn(),
    show: vi.fn(),
    focus: vi.fn(),
    webContents: {
      isLoading: () => options.loading ?? false,
      once: (_event: "did-finish-load", listener: () => void) => {
        onLoad = listener;
      },
      send: (channel: string, payload: unknown) => sent.push({ channel, payload }),
    },
  };
  return { window, sent, finishLoad: () => onLoad?.() };
}

describe("mcp oauth deep link", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("recognizes only the MCP sign-in redirect", () => {
    expect(isMcpOAuthDeepLink("jagentdesk://mcp/oauth?code=a&state=b")).toBe(true);
    expect(isMcpOAuthDeepLink("JAGENTDESK://mcp/oauth?code=a")).toBe(true);
    expect(isMcpOAuthDeepLink("jagentdesk://mcp/oauthx")).toBe(false);
    expect(isMcpOAuthDeepLink("jagentdesk://agent/abc")).toBe(false);
    expect(
      findMcpOAuthDeepLinkInArgv(["/app", "--flag", "jagentdesk://mcp/oauth?code=a&state=b"]),
    ).toBe("jagentdesk://mcp/oauth?code=a&state=b");
    expect(findMcpOAuthDeepLinkInArgv(["/app"])).toBeNull();
  });

  it("sends to the focused window and resends for a renderer still starting", () => {
    const focused = fakeWindow();
    const other = fakeWindow();
    const url = "jagentdesk://mcp/oauth?code=a&state=b";
    expect(deliverMcpOAuthDeepLink(url, focused.window, [other.window, focused.window])).toBe(true);
    vi.runAllTimers();
    expect(focused.sent).toHaveLength(3);
    expect(focused.sent[0]).toEqual({ channel: "jagentdesk:event:mcp-oauth", payload: { url } });
    expect(other.sent).toHaveLength(0);
  });

  it("waits for a loading window and skips destroyed ones", () => {
    const gone = fakeWindow({ destroyed: true });
    const loading = fakeWindow({ loading: true });
    expect(
      deliverMcpOAuthDeepLink("jagentdesk://mcp/oauth?code=a&state=b", gone.window, [
        loading.window,
      ]),
    ).toBe(true);
    vi.runAllTimers();
    expect(loading.sent).toHaveLength(0);
    loading.finishLoad();
    vi.runAllTimers();
    expect(loading.sent).toHaveLength(3);
    expect(deliverMcpOAuthDeepLink("jagentdesk://mcp/oauth?code=a&state=b", null, [])).toBe(false);
  });
});
