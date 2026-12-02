import { useHostRouteServerId } from "@/navigation/host-route-context";
import { lazyComponent } from "@/utils/lazy-component";

// The notification feed loads when opened (spec 47.1).
const NotificationFeedScreen = lazyComponent(() =>
  import("@/notification-feed/page").then((module) => module.NotificationFeedScreen),
);

export default function HostNotificationsRoute() {
  const serverId = useHostRouteServerId();
  return serverId ? <NotificationFeedScreen serverId={serverId} /> : null;
}

export { ErrorBoundary } from "expo-router";
