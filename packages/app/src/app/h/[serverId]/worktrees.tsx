import { BuiltinScreen } from "@/plugins/builtin/surfaces";
import { useHostRouteServerId } from "@/navigation/host-route-context";

export default function HostWorktreesRoute() {
  const serverId = useHostRouteServerId();
  return serverId ? <BuiltinScreen segment="worktrees" serverId={serverId} /> : null;
}

export { ErrorBoundary } from "expo-router";
