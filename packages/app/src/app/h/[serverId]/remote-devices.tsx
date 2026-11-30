import { BuiltinScreen } from "@/plugins/builtin/surfaces";
import { useHostRouteServerId } from "@/navigation/host-route-context";

export default function HostRemoteDevicesRoute() {
  const serverId = useHostRouteServerId();
  return serverId ? <BuiltinScreen segment="remote-devices" serverId={serverId} /> : null;
}

export { ErrorBoundary } from "expo-router";
