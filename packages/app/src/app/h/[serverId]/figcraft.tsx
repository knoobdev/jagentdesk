import { BuiltinScreen } from "@/plugins/builtin/surfaces";
import { useHostRouteServerId } from "@/navigation/host-route-context";

export default function HostFigcraftRoute() {
  const serverId = useHostRouteServerId();
  return serverId ? <BuiltinScreen segment="figcraft" serverId={serverId} /> : null;
}

export { ErrorBoundary } from "expo-router";
