import type { BuiltinClientHost } from "../../../packages/app/src/plugins/builtin/host-api";
import { SignozSettingsSection } from "./settings-section";

// SigNoz built-in client (spec 43). This package owns the connection settings; the cockpit
// (spec 43.3) registers its destination and screens here on top of the `signoz.*` RPCs
// documented in docs/signoz.md.
export function register(app: BuiltinClientHost) {
  app.settingsSection("signoz", SignozSettingsSection);
}
