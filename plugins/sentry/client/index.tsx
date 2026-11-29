import { Bug } from "lucide-react-native";
import type { BuiltinClientHost } from "../../../packages/app/src/plugins/builtin/host-api";

// Sentry built-in client (spec 44). This package owns the connection settings and the cockpit
// (spec 44.3) on top of the `sentry.*` RPCs documented in docs/sentry.md. The cockpit registers
// `app.leftPanel("sentry", …)` and `app.screen("sentry", …)` from ./cockpit.
export function register(app: BuiltinClientHost) {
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
}
