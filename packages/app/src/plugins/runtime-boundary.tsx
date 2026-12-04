import { pluginComposersSource } from "./composer-items/source";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  PluginComposersProvider,
  PluginClientStateProvider,
  PluginTranslationProvider,
  type PluginClientStateSource,
  JAgentDeskApiProvider,
  PluginRpcProvider,
  PluginWorkspaceLayoutProvider,
} from "@jagentdesk/plugin/client/host";
import { useMemo, type ReactNode } from "react";
import { createPluginClientStateSource } from "./client-state/source";
import type { InstalledPlugin } from "./types";
import { pluginWorkspaceLayoutSource } from "./workspace-layout";
import { usePluginSurfaceRuntime } from "./surface-runtime";
import type { DaemonClient } from "@jagentdesk/client/internal/daemon-client";

export function PluginRuntimeBoundary({
  plugin,
  client,
  stateSource,
  children,
}: {
  plugin: InstalledPlugin;
  client: DaemonClient;
  stateSource?: PluginClientStateSource;
  children: ReactNode;
}) {
  const source = useMemo(
    () => stateSource ?? createPluginClientStateSource(plugin.serverId),
    [plugin.serverId, stateSource],
  );
  const runtime = usePluginSurfaceRuntime(client, plugin);
  if (!runtime) return null;
  const content = plugin.translations ? (
    <PluginTranslationProvider runtime={plugin.translations}>{children}</PluginTranslationProvider>
  ) : (
    children
  );
  return (
    <QueryClientProvider client={plugin.queryClient}>
      <JAgentDeskApiProvider jagentdesk={runtime.jagentdesk}>
        <PluginRpcProvider invoke={runtime.invoke} subscribe={runtime.subscribe}>
          <PluginComposersProvider source={pluginComposersSource(plugin)}>
            {/* Where `useWorkspaceLayout` gets its handles (Paseo #11328). */}
            <PluginWorkspaceLayoutProvider source={pluginWorkspaceLayoutSource(plugin)}>
              <PluginClientStateProvider source={source}>{content}</PluginClientStateProvider>
            </PluginWorkspaceLayoutProvider>
          </PluginComposersProvider>
        </PluginRpcProvider>
      </JAgentDeskApiProvider>
    </QueryClientProvider>
  );
}
