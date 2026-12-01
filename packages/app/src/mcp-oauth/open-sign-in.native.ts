import * as WebBrowser from "expo-web-browser";
import { deliverMcpOAuthCallbackUrl, MCP_OAUTH_CALLBACK_PREFIX } from "./callback";

export interface McpSignInWindow {
  open(url: string): Promise<void>;
  abandon(): void;
}

/**
 * Phone: an auth session (ASWebAuthenticationSession on iOS, a Custom Tab on Android) that ends
 * on `jagentdesk://mcp/oauth`, so the redirect returns here without leaving the app (spec 46.4).
 * A redirect the OS delivers instead reaches the `/mcp/oauth` route; both feed one inbox.
 */
export function beginMcpSignIn(): McpSignInWindow {
  return {
    async open(url) {
      const result = await WebBrowser.openAuthSessionAsync(url, MCP_OAUTH_CALLBACK_PREFIX);
      if (result.type === "success") deliverMcpOAuthCallbackUrl(result.url);
    },
    abandon: () => undefined,
  };
}
