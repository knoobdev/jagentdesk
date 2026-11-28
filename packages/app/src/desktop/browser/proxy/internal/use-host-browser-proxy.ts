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
import { classifyHostBrowserRouting } from "./classify";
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
  const supportsNetworkTunnel = useSessionStore((state) => {
    const serverInfo = state.sessions[serverId]?.serverInfo ?? null;
    return serverInfo !== null ? serverInfo.features?.networkTunnel === true : null;
  });

  const proxyStatusSnapshot = useSyncExternalStore(
    useCallback((onChange) => subscribeBrowserProxyStatus(serverId, onChange), [serverId]),
    () => getCachedBrowserProxyStatus(serverId),
    () => getCachedBrowserProxyStatus(serverId),
  );

  const [retryCounter, setRetryCounter] = useState(0);
  const [ensureError, setEnsureError] = useState<string | null>(null);

  const routing = useMemo(
    () =>
      classifyHostBrowserRouting({
        serverId,
        connections: host?.connections ?? [],
        activeConnection: runtimeSnapshot?.activeConnection ?? null,
        activeConnectionId: runtimeSnapshot?.activeConnectionId ?? null,
        connectionStatus: runtimeSnapshot?.connectionStatus ?? "offline",
        supportsNetworkTunnel,
      }),
    [
      host?.connections,
      runtimeSnapshot?.activeConnection,
      runtimeSnapshot?.activeConnectionId,
      runtimeSnapshot?.connectionStatus,
      serverId,
      supportsNetworkTunnel,
    ],
  );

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
