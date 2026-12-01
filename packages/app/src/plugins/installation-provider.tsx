import { createContext, useCallback, useContext, type ReactNode } from "react";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import { PluginRuntimeBoundary } from "./runtime-boundary";
import type { InstalledPlugin } from "./types";

const PluginInstallationServerIdContext = createContext<string | undefined>(undefined);

/** Host server ID for the enclosing plugin installation, or undefined outside a plugin surface. */
export function usePluginInstallationServerId(): string | undefined {
  return useContext(PluginInstallationServerIdContext);
}

/** Rebuilds the plugin installation's host server ID across React Native portals. */
export function usePluginInstallationServerIdBridge() {
  const serverId = usePluginInstallationServerId();
  return useCallback(
    (children: ReactNode) => (
      <PluginInstallationServerIdContext.Provider value={serverId}>
        {children}
      </PluginInstallationServerIdContext.Provider>
    ),
    [serverId],
  );
}

export function PluginInstallationProvider({
  plugin,
  children,
}: {
  plugin: InstalledPlugin;
  children: ReactNode;
}) {
  const client = useHostRuntimeClient(plugin.serverId);
  return client ? (
    <PluginInstallationServerIdContext.Provider value={plugin.serverId}>
      <PluginRuntimeBoundary plugin={plugin} client={client}>
        {children}
      </PluginRuntimeBoundary>
    </PluginInstallationServerIdContext.Provider>
  ) : null;
}
