import { useLocalSearchParams } from "expo-router";
import { useMemo } from "react";
import { HostRouteBootstrapBoundary } from "@/components/host-route-bootstrap-boundary";
import SettingsScreen from "@/screens/settings-screen-lazy";
import { normalizeProjectSettingsRouteId } from "@/utils/host-routes";

// Settings → host → MCP servers (spec 46.6): the MCP Manager built-in renders the page.
export default function SettingsHostMcpServersRoute() {
  const params = useLocalSearchParams<{ serverId?: string | string[] }>();
  const serverId = normalizeProjectSettingsRouteId(params.serverId);
  const view = useMemo(
    () => ({ kind: "host" as const, serverId, section: "mcp-servers" as const }),
    [serverId],
  );
  return (
    <HostRouteBootstrapBoundary>
      <SettingsScreen view={view} />
    </HostRouteBootstrapBoundary>
  );
}
