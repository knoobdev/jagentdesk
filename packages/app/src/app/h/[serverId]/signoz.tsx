import { BuiltinScreen } from "@/plugins/builtin/surfaces";
import { useHostRouteServerId } from "@/navigation/host-route-context";

export default function HostSignozRoute() {
  const serverId = useHostRouteServerId();
  return serverId ? <BuiltinScreen segment="signoz" serverId={serverId} /> : null;
}

export { ErrorBoundary } from "expo-router";
