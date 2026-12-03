import { PackagePlus } from "lucide-react-native";
import {
  lazyBuiltin,
  type BuiltinClientHost,
} from "../../../packages/app/src/plugins/builtin/host-api";

const SideloadScreen = lazyBuiltin(() => import("./surfaces").then((m) => m.SideloadScreen));
const SideloadAppleAccountSetup = lazyBuiltin(() =>
  import("./surfaces").then((m) => m.SideloadAppleAccountSetup),
);

// Sideload built-in client (spec 26, ADR-0085): its own Tools item, and the Apple ID sign-in
// Devices' touch setup shows through the `appleAccountSetup` slot.
export function register(app: BuiltinClientHost) {
  const destination = {
    id: "sideload",
    title: "Sideload",
    icon: PackagePlus,
    group: "Tools" as const,
    route: (serverId: string) => `/h/${encodeURIComponent(serverId)}/sideload`,
    routeSegment: "sideload",
    hostCapabilities: ["iosSideload", "androidDevices", "androidPhysical"] as const,
  };
  app.sidebarDestination(destination);
  app.mobileDrawerEntry(destination);
  app.screen("sideload", SideloadScreen);
  app.appleAccountSetup(SideloadAppleAccountSetup);
}
