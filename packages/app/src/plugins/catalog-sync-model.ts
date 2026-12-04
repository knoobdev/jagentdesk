import { CancelledError } from "@tanstack/react-query";
import type { AudioEngine } from "@/audio";
import type { DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import type { PluginExecutionApprovals } from "./execution-approval/store";
import { fetchProvidersSnapshot } from "@/data/providers-snapshot";
import type { PluginRegistry } from "./registry";
import { pluginSettingsKey, pluginSettingsPrefix } from "./settings/query";
interface CatalogSyncInput {
  serverId: string;
  client: DaemonClient;
  audio: Pick<AudioEngine, "play"> | null;
  connected: boolean;
  /** `null` while `server_info` has not yet arrived for this host. */
  supported: boolean | null;
  supportsProviderSnapshots?: boolean;
  registry: Pick<
    PluginRegistry,
    "installCatalog" | "getSnapshot" | "removeHost" | "setCatalogStatus"
  > &
    Partial<Pick<PluginRegistry, "isCompatible" | "pruneDisallowed">>;
  /** Per-host client execution approval (ADR-0087); absent in unit tests of other mechanics. */
  approvals?: Pick<
    PluginExecutionApprovals,
    "load" | "reconcileHostPlugins" | "clearHostPending" | "subscribe"
  >;
  /** Plugins that ship with JAgentDesk run without asking. */
  isBundledPlugin?: (pluginId: string) => boolean;
  onCatalogChanged?: () => void;
}

type CatalogPlugin = Awaited<ReturnType<DaemonClient["getPluginCatalog"]>>[number];
export function syncPluginCatalog({
  serverId,
  client,
  audio,
  connected,
  supported,
  supportsProviderSnapshots = false,
  registry,
  approvals,
  isBundledPlugin,
  onCatalogChanged,
}: CatalogSyncInput): () => void {
  if (supported === null) {
    // Plugin support is unknown until `server_info` arrives; keep status "loading" so cold-launch
    // plugin notification taps wait instead of falling back prematurely.
    return () => {};
  }
  let cancelled = false;
  let refreshQueue = Promise.resolve();
  if (!supported || !audio) {
    approvals?.clearHostPending(serverId);
    registry.removeHost(serverId);
    registry.setCatalogStatus(serverId, "ready");
    return () => {};
  }
  // A dropped socket reconnects on the same client, so installations keep rendering offline;
  // a plugin blocked meanwhile still stops at once.
  if (!connected) {
    approvals?.clearHostPending(serverId);
    return (
      approvals?.subscribe(() => {
        registry.pruneDisallowed?.(serverId);
      }) ?? (() => {})
    );
  }
  registry.setCatalogStatus(serverId, "loading");
  let latestCatalog: CatalogPlugin[] | null = null;
  let applying = false;
  const applyCatalog = (replacePluginId?: string) => {
    if (cancelled || !latestCatalog || applying) return;
    applying = true;
    try {
      if (approvals) {
        const promptableIds = latestCatalog
          .filter(
            (entry) =>
              Boolean(entry.clientBundle) &&
              !isBundledPlugin?.(entry.id) &&
              (registry.isCompatible?.(entry) ?? true),
          )
          .map((entry) => entry.id);
        approvals.reconcileHostPlugins(serverId, promptableIds);
      }
      registry.installCatalog(serverId, latestCatalog, { replacePluginId, client, audio });
    } finally {
      applying = false;
    }
  };
  // Paseo #4664: load the host's provider snapshot (and with it plugin provider icons) before the
  // catalog installs, so a plugin's ProviderIcon renders the right icon on first paint.
  const abortController = new AbortController();
  const prepareProviderIcons = async () => {
    if (!supportsProviderSnapshots) return;
    try {
      await fetchProvidersSnapshot({ client, serverId, cwd: null, signal: abortController.signal });
    } catch (error) {
      if (!cancelled && !(error instanceof CancelledError)) {
        console.warn(`[Plugins] Failed to load provider icons for ${serverId}`, error);
      }
    }
  };
  const refresh = (replacePluginId?: string) => {
    refreshQueue = refreshQueue.then(async () => {
      if (cancelled) return undefined;
      registry.setCatalogStatus(serverId, "loading");
      await prepareProviderIcons();
      if (cancelled) return undefined;
      return Promise.all([client.getPluginCatalog(), approvals?.load()])
        .then(([catalog]) => {
          if (!cancelled) {
            latestCatalog = catalog;
            applyCatalog(replacePluginId);
            registry.setCatalogStatus(serverId, "ready");
          }
          return undefined;
        })
        .catch((error) => {
          if (!cancelled) {
            registry.setCatalogStatus(serverId, "error");
            console.warn(`[Plugins] Failed to load catalog for ${serverId}`, error);
          }
          return undefined;
        });
    });
    return refreshQueue;
  };
  // The fork's daemon pushes status events to every session (no explicit event
  // subscriptions), so load the catalog now and react to the two plugin statuses.
  void refresh().then(() => {
    if (cancelled) return undefined;
    for (const plugin of registry.getSnapshot()) {
      if (plugin.serverId === serverId)
        void plugin.queryClient.invalidateQueries({
          queryKey: pluginSettingsPrefix,
          refetchType: "all",
        });
    }
    return undefined;
  });
  const unsubscribe = client.on("status", (message) => {
    if (message.payload.status === "plugin_settings_changed") {
      const { pluginId, settingsId } = message.payload;
      if (typeof settingsId === "string") {
        const plugin = registry
          .getSnapshot()
          .find((item) => item.serverId === serverId && item.id === pluginId);
        void plugin?.queryClient.invalidateQueries({ queryKey: pluginSettingsKey(settingsId) });
      }
    }
    if (message.payload.status === "plugin_catalog_changed") {
      onCatalogChanged?.();
      const pluginId = message.payload.pluginId;
      if (typeof pluginId === "string") void refresh(pluginId);
    }
  });
  const unsubscribeApprovals = approvals?.subscribe(() => {
    if (cancelled) return;
    if (latestCatalog) {
      applyCatalog();
      return;
    }
    registry.pruneDisallowed?.(serverId);
  });
  return () => {
    cancelled = true;
    unsubscribe();
    unsubscribeApprovals?.();
    approvals?.clearHostPending(serverId);
    abortController.abort();
  };
}
