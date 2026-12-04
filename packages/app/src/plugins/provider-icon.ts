import { createElement, type ReactElement } from "react";
import { type PluginProviderIconProps } from "@jagentdesk/plugin/client/react-native";
import { useProviderIcon } from "@/components/provider-icons";
import { usePluginInstallationServerId } from "./installation-provider";

/**
 * The kit `ProviderIcon` (Paseo #4664). Resolves built-in, catalog, or host-scoped plugin provider
 * icons; the host defaults to the plugin installation's host. Kept out of `icons.ts` so that
 * module's graph stays free of the provider-icon store and React Native.
 */
export function ProviderIcon({
  provider,
  hostId,
  size = 24,
  color = "currentColor",
}: PluginProviderIconProps): ReactElement {
  const installationServerId = usePluginInstallationServerId();
  const icon = useProviderIcon(provider, hostId ?? installationServerId);
  return createElement(icon, { size, color });
}
