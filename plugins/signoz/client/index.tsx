import { Activity } from "lucide-react-native";
import {
  lazyBuiltin,
  type BuiltinClientHost,
} from "../../../packages/app/src/plugins/builtin/host-api";

const SignozCockpitPanel = lazyBuiltin(() =>
  import("./surfaces").then((m) => m.SignozCockpitPanel),
);
const SignozScreen = lazyBuiltin(() => import("./surfaces").then((m) => m.SignozScreen));
const SignozSettingsSection = lazyBuiltin(() =>
  import("./surfaces").then((m) => m.SignozSettingsSection),
);

// SigNoz built-in client (spec 43). This package owns the connection settings and the cockpit
// (spec 43.3) on top of the `signoz.*` RPCs documented in docs/signoz.md.
export function register(app: BuiltinClientHost) {
  app.settingsSection("signoz", SignozSettingsSection);
  const destination = {
    id: "signoz",
    title: "SigNoz",
    icon: Activity,
    group: "Tools" as const,
    route: (serverId: string) => `/h/${encodeURIComponent(serverId)}/signoz`,
    routeSegment: "signoz",
  };
  app.sidebarDestination(destination);
  app.mobileDrawerEntry(destination);
  // Its own left column: connection, sections, time range (spec 43.3, 38 §4.3).
  app.leftPanel("signoz", SignozCockpitPanel);
  app.screen("signoz", SignozScreen);
}
