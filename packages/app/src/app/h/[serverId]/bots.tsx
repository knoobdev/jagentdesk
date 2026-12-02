import { lazyComponent } from "@/utils/lazy-component";

// Bots load when opened (spec 47.1).
const BotsScreen = lazyComponent(() => import("@/bots/page").then((module) => module.BotsScreen));
export default function HostBotsRoute() {
  return <BotsScreen />;
}
export { ErrorBoundary } from "expo-router";
