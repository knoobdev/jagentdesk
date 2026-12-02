import { HostRouteBootstrapBoundary } from "@/components/host-route-bootstrap-boundary";
import { lazyComponent } from "@/utils/lazy-component";

// Schedules load when opened (spec 47.1).
const SchedulesScreen = lazyComponent(() =>
  import("@/screens/schedules-screen").then((module) => module.SchedulesScreen),
);

export default function SchedulesRoute() {
  return (
    <HostRouteBootstrapBoundary>
      <SchedulesScreen />
    </HostRouteBootstrapBoundary>
  );
}
