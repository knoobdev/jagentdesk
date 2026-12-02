import { lazyComponent } from "@/utils/lazy-component";

// Settings and its sections load when first opened (spec 47.1). Routes import this module.
const SettingsScreen = lazyComponent(() =>
  import("./settings-screen").then((module) => module.default),
);
export default SettingsScreen;
