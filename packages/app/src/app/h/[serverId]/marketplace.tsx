import { lazyComponent } from "@/utils/lazy-component";

// The marketplace loads when opened (spec 47.1).
const MarketplaceScreen = lazyComponent(() =>
  import("@/marketplace/marketplace-screen").then((module) => module.MarketplaceScreen),
);

export default function HostMarketplaceRoute() {
  return <MarketplaceScreen />;
}

export { ErrorBoundary } from "expo-router";
