import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect } from "react";
import { View } from "react-native";
import { mcpOAuthCallbackInbox, parseMcpOAuthCallbackParams } from "@/mcp-oauth/callback";
import { navigateToLastWorkspace } from "@/stores/navigation-active-workspace-store";
import { buildOpenProjectRoute } from "@/utils/host-routes";

// The phone opens `jagentdesk://mcp/oauth?code&state` here when the browser hands the MCP sign-in
// back through the OS rather than the auth session (spec 46.4). Forward it and leave at once:
// the Connect card in the chat shows the result.
export default function McpOAuthCallbackRoute() {
  const router = useRouter();
  const params = useLocalSearchParams<Record<string, string | string[]>>();
  useEffect(() => {
    const callback = parseMcpOAuthCallbackParams(params);
    if (callback) mcpOAuthCallbackInbox.deliver(callback);
    if (router.canGoBack()) router.back();
    else if (!navigateToLastWorkspace()) router.replace(buildOpenProjectRoute());
  }, [params, router]);
  return <View style={FILL} />;
}

const FILL = { flex: 1 } as const;
