// Everything this plugin loads when one of its surfaces first opens (spec 47.1). One module, so
// the web export puts these surfaces and the code they share in one chunk of their own.
export { SignozCockpitPanel } from "./cockpit/panel";
export { SignozScreen } from "./cockpit/screen";
export { SignozSettingsSection } from "./settings-section";
