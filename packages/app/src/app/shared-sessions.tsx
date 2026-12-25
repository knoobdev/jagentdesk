import { useIsFocused } from "expo-router/react-navigation";
import { HostRouteBootstrapBoundary } from "@/components/host-route-bootstrap-boundary";
import { BuiltinScreen } from "@/plugins/builtin/surfaces";
import { useShownHostId } from "@/hooks/use-current-host";

// The screen lists every host's shares; the current host's plugin state gates it.
export default function SharedSessionsRoute() {
  const serverId = useShownHostId("");
  const focused = useIsFocused();
  return (
    <HostRouteBootstrapBoundary>
      <BuiltinScreen segment="shared-sessions" serverId={serverId} focused={focused} />
    </HostRouteBootstrapBoundary>
  );
}
