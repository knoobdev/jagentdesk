import { Bug } from "lucide-react-native";
import {
  lazyBuiltin,
  type BuiltinClientHost,
} from "../../../packages/app/src/plugins/builtin/host-api";

const SentryCockpitPanel = lazyBuiltin(() =>
  import("./surfaces").then((m) => m.SentryCockpitPanel),
);
const SentryScreen = lazyBuiltin(() => import("./surfaces").then((m) => m.SentryScreen));
const SentrySettingsSection = lazyBuiltin(() =>
  import("./surfaces").then((m) => m.SentrySettingsSection),
);

// Sentry built-in client (spec 44). This package owns the connection settings and the cockpit
// (spec 44.3) on top of the `sentry.*` RPCs documented in docs/sentry.md.
export function register(app: BuiltinClientHost) {
  app.settingsSection("sentry", SentrySettingsSection);
  const destination = {
    id: "sentry",
    title: "Sentry",
    icon: Bug,
    group: "Tools" as const,
    route: (serverId: string) => `/h/${encodeURIComponent(serverId)}/sentry`,
    routeSegment: "sentry",
  };
  app.sidebarDestination(destination);
  app.mobileDrawerEntry(destination);
  // Its own left column: connection and the seven sections (spec 44.3, 38 §4.3).
  app.leftPanel("sentry", SentryCockpitPanel);
  app.screen("sentry", SentryScreen);
}
