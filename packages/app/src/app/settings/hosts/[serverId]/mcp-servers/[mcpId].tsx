import { useLocalSearchParams } from "expo-router";
import { useMemo } from "react";
import { HostRouteBootstrapBoundary } from "@/components/host-route-bootstrap-boundary";
import SettingsScreen from "@/screens/settings-screen-lazy";
import { normalizeProjectSettingsRouteId } from "@/utils/host-routes";

// One installed MCP server's page (spec 46.6). The route carries the server, so the page never
// asks for it again.
export default function SettingsHostMcpServerDetailRoute() {
  const params = useLocalSearchParams<{
    serverId?: string | string[];
    mcpId?: string | string[];
  }>();
  const serverId = normalizeProjectSettingsRouteId(params.serverId);
  const itemId = normalizeProjectSettingsRouteId(params.mcpId);
  const view = useMemo(
    () => ({ kind: "host" as const, serverId, section: "mcp-servers" as const, itemId }),
    [itemId, serverId],
  );
  return (
    <HostRouteBootstrapBoundary>
      <SettingsScreen view={view} />
    </HostRouteBootstrapBoundary>
  );
}
