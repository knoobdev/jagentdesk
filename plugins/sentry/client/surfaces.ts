// Everything this plugin loads when one of its surfaces first opens (spec 47.1). One module, so
// the web export puts these surfaces and the code they share in one chunk of their own.
export { SentryCockpitPanel } from "./cockpit/panel";
export { SentryScreen } from "./cockpit/screen";
export { SentrySettingsSection } from "./settings-section";
