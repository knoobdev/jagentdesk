import { Radar } from "lucide-react-native";
import {
  lazyBuiltin,
  type BuiltinClientHost,
} from "../../../packages/app/src/plugins/builtin/host-api";

const ProxyScreen = lazyBuiltin(() => import("./proxy-screen").then((m) => m.ProxyScreen));

export function register(app: BuiltinClientHost) {
  const destination = {
    id: "workbench",
    title: "Workbench",
    shortTitle: "WB",
    icon: Radar,
    group: "Tools" as const,
    route: (serverId: string) => `/h/${encodeURIComponent(serverId)}/proxy`,
    routeSegment: "proxy",
  };
  app.sidebarDestination(destination);
  app.mobileDrawerEntry(destination);
  app.screen("proxy", ProxyScreen);
}
