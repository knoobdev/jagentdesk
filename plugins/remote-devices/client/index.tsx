import { MonitorSmartphone } from "lucide-react-native";
import type { BuiltinClientHost } from "../../../packages/app/src/plugins/builtin/host-api";
import { devicesRoute, DEVICES_SEGMENT } from "./nav";
import { DevicesPanel } from "./panel";
import { RemoteDevicesScreen } from "./screen";

// Remote devices built-in client (spec 45.1, 45.2) on the `remote_devices.*` RPCs (docs/remote-devices.md).
export function register(app: BuiltinClientHost) {
  const destination = {
    id: "remote-devices",
    title: "Devices",
    icon: MonitorSmartphone,
    group: "Tools" as const,
    route: devicesRoute,
    routeSegment: DEVICES_SEGMENT,
  };
  app.sidebarDestination(destination);
  app.mobileDrawerEntry(destination);
  // Its own left column: + Add device, search, filters, the grouped device list (spec 38 §4.3).
  app.leftPanel(DEVICES_SEGMENT, DevicesPanel);
  app.screen(DEVICES_SEGMENT, RemoteDevicesScreen);
}
