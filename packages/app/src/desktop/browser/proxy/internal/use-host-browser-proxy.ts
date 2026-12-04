import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { getIsElectron } from "@/constants/platform";
import { getDesktopHost } from "@/desktop/host";
import { resolveBrowserRoutingMode, type BrowserRoutingMode } from "@/desktop/browser/store";
import { useHostRuntimeSnapshot, useHosts } from "@/runtime/host-runtime";
import { useSessionStore } from "@/stores/session-store";
import { normalizeHostLabel } from "@/types/host-connection";
import {
  ensureHostBrowserProxy,
  getCachedBrowserProxyStatus,
  installBrowserProxyRendererBridge,
  subscribeBrowserProxyStatus,
} from "./bridge";
import {
  classifyHostBrowserRouting,
  routedOriginServerId,
  type BrowserRoutingHost,
} from "./classify";
import { resolveBrowserProxyPaneState, type BrowserProxyPaneState } from "./pane-state";

export type { BrowserProxyPaneState };

export function useHostBrowserProxy(input: {
  serverId: string;
  routingMode?: BrowserRoutingMode;
}): BrowserProxyPaneState {
  const { serverId, routingMode } = input;
  const hosts = useHosts();
  const host = useMemo(
    () => hosts.find((entry) => entry.serverId === serverId) ?? null,
    [hosts, serverId],
  );
  const hostLabel = normalizeHostLabel(host?.label, serverId);
  const runtimeSnapshot = useHostRuntimeSnapshot(serverId);
  const features = useRoutingFeatures(serverId);
  // Paseo #11561: a routed host's tunnel runs through its origin daemon.
  const originHost = useOriginRoutingHost(
    routedOriginServerId(runtimeSnapshot?.activeConnection ?? null),
    hosts,
  );

  const proxyStatusSnapshot = useSyncExternalStore(
    useCallback((onChange) => subscribeBrowserProxyStatus(serverId, onChange), [serverId]),
    () => getCachedBrowserProxyStatus(serverId),
    () => getCachedBrowserProxyStatus(serverId),
  );

  const [retryCounter, setRetryCounter] = useState(0);
  const [ensureError, setEnsureError] = useState<string | null>(null);

  const routing = useMemo(() => {
    return classifyHostBrowserRouting({
      serverId,
      connections: host?.connections ?? [],
      activeConnection: runtimeSnapshot?.activeConnection ?? null,
      activeConnectionId: runtimeSnapshot?.activeConnectionId ?? null,
      connectionStatus: runtimeSnapshot?.connectionStatus ?? "offline",
      features,
      origin: originHost,
    });
  }, [
    features,
    host?.connections,
    originHost,
    runtimeSnapshot?.activeConnection,
    runtimeSnapshot?.activeConnectionId,
    runtimeSnapshot?.connectionStatus,
    serverId,
  ]);

  const effectiveRoutingMode = resolveBrowserRoutingMode(
    { routingMode },
    routing.kind === "remote",
  );
  const supportedTarget =
    routing.kind === "remote" && routing.support === "supported" ? routing.target : null;
  const targetKey = supportedTarget ? JSON.stringify(supportedTarget) : null;

  const handleRetry = useCallback(() => {
    setEnsureError(null);
    setRetryCounter((count) => count + 1);
  }, []);

  useEffect(() => {
    if (!getIsElectron() || effectiveRoutingMode !== "host" || !supportedTarget) {
      setEnsureError(null);
      return;
    }

    let cancelled = false;
    installBrowserProxyRendererBridge();
    setEnsureError(null);

    void ensureHostBrowserProxy({
      serverId,
      target: supportedTarget,
      forceReconnect: retryCounter > 0,
    })
      .then((snapshot) => {
        if (cancelled) return undefined;
        if (!snapshot) {
          setEnsureError("Browser proxy bridge is unavailable.");
        } else if (snapshot.status === "error") {
          setEnsureError(snapshot.error ?? "Unable to connect browser proxy.");
        }
        return undefined;
      })
      .catch((error) => {
        if (cancelled) return;
        setEnsureError(error instanceof Error ? error.message : String(error));
      });

    return () => {
      cancelled = true;
    };
    // targetKey serializes supportedTarget deterministically.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveRoutingMode, retryCounter, serverId, targetKey]);

  const localPartition =
    getDesktopHost()?.browser?.profilePartition ?? "persist:jagentdesk-browser";
  return resolveBrowserProxyPaneState({
    routing,
    effectiveRoutingMode,
    localPartition,
    hostLabel,
    proxyStatusSnapshot,
    ensureError,
    onRetry: handleRetry,
  });
}

/** The two server_info features browser routing reads, stable while they do not change. */
function useRoutingFeatures(serverId: string): BrowserRoutingHost["features"] {
  const networkTunnel = useSessionStore((state) => {
    const serverInfo = state.sessions[serverId]?.serverInfo ?? null;
    return serverInfo !== null ? serverInfo.features?.networkTunnel === true : null;
  });
  const routedNetworkTunnel = useSessionStore(
    (state) => state.sessions[serverId]?.serverInfo?.features?.routedNetworkTunnel === true,
  );
  return useMemo(
    () => (networkTunnel === null ? null : { networkTunnel, routedNetworkTunnel }),
    [networkTunnel, routedNetworkTunnel],
  );
}

/** The origin a routed host's tunnel runs through, as browser routing reads it. */
function useOriginRoutingHost(
  originServerId: string | null,
  hosts: ReturnType<typeof useHosts>,
): BrowserRoutingHost | null {
  const origin = hosts.find((entry) => entry.serverId === originServerId) ?? null;
  const snapshot = useHostRuntimeSnapshot(originServerId ?? "");
  const features = useRoutingFeatures(originServerId ?? "");
  const connections = origin?.connections;
  const activeConnection = snapshot?.activeConnection ?? null;
  const activeConnectionId = snapshot?.activeConnectionId ?? null;
  const connectionStatus = snapshot?.connectionStatus ?? "offline";
  return useMemo(
    () =>
      originServerId
        ? {
            serverId: originServerId,
            connections: connections ?? [],
            activeConnection,
            activeConnectionId,
            connectionStatus,
            features,
          }
        : null,
    [activeConnection, activeConnectionId, connectionStatus, connections, features, originServerId],
  );
}
