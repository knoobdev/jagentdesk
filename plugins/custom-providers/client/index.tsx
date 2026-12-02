import {
  lazyBuiltin,
  type BuiltinClientHost,
} from "../../../packages/app/src/plugins/builtin/host-api";

const CustomProvidersSection = lazyBuiltin(() =>
  import("./custom-providers-section").then((m) => m.CustomProvidersSection),
);

/** Spec 34: the custom API providers card on the host's Settings → Providers page. */
export function register(app: BuiltinClientHost) {
  app.providerSettingsSection("custom-providers", CustomProvidersSection);
}
