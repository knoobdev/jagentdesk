import type { DesktopBrowserProxyStatus, DesktopBrowserProxyStatusSnapshot } from "@/desktop/host";
import type { BrowserRoutingMode } from "@/desktop/browser/store";
import type { HostBrowserRouting } from "./classify";

type CachedProxyStatus = DesktopBrowserProxyStatusSnapshot | null;

export type BrowserProxyPaneState =
  | {
      kind: "ready";
      partition: string;
      isRemoteHost: boolean;
      /** False when the host cannot carry the tab's loopback (ADR-0065 §4): it loads locally. */
      hostRoutingAvailable: boolean;
      effectiveRoutingMode: BrowserRoutingMode;
      hostLabel: string;
      proxyStatus: DesktopBrowserProxyStatus | null;
    }
  | {
      kind: "connecting";
      isRemoteHost: true;
      effectiveRoutingMode: "host";
      hostLabel: string;
      isReconnecting: boolean;
    }
  | {
      kind: "host_offline";
      isRemoteHost: true;
      effectiveRoutingMode: "host";
      hostLabel: string;
    }
  | {
      kind: "proxy_error";
      isRemoteHost: true;
      effectiveRoutingMode: "host";
      hostLabel: string;
      message: string;
      retry: () => void;
    };

function hasPreparedHostPartition(
  snapshot: CachedProxyStatus,
): snapshot is NonNullable<CachedProxyStatus> & {
  partition: string;
  socksPort: number;
} {
  return Boolean(snapshot?.partition && snapshot.socksPort !== null);
}

function resolveRemoteUnavailablePaneState(
  support: Exclude<Extract<HostBrowserRouting, { kind: "remote" }>["support"], "supported">,
  hostLabel: string,
  proxyStatusSnapshot: CachedProxyStatus,
  localPartition: string,
): BrowserProxyPaneState {
  // ADR-0065 §4: a host that cannot carry the tunnel (older daemon, tailnet connection, or a
  // routed host whose origin Electron main cannot reach) keeps today's behaviour: the tab loads
  // from this computer and says so.
  if (support === "daemon_update_required" || support === "transport_unsupported") {
    return {
      kind: "ready",
      partition: localPartition,
      isRemoteHost: true,
      hostRoutingAvailable: false,
      effectiveRoutingMode: "local",
      hostLabel,
      proxyStatus: null,
    };
  }
  // Once Electron main has verified and bound this host's fixed SOCKS5 partition,
  // keep the webview mounted across transient host disconnects/reconnects so SPA
  // state, forms, scroll, and DevTools survive. Requests still fail closed at the
  // local SOCKS5 listener while the tunnel is down.
  const isTransientDisconnect = support === "host_connecting" || support === "host_offline";
  if (isTransientDisconnect && hasPreparedHostPartition(proxyStatusSnapshot)) {
    return {
      kind: "ready",
      partition: proxyStatusSnapshot.partition,
      isRemoteHost: true,
      hostRoutingAvailable: true,
      effectiveRoutingMode: "host",
      hostLabel,
      proxyStatus: "reconnecting",
    };
  }
  if (support === "host_connecting") {
    return {
      kind: "connecting",
      isRemoteHost: true,
      effectiveRoutingMode: "host",
      hostLabel,
      isReconnecting: false,
    };
  }
  return {
    kind: "host_offline",
    isRemoteHost: true,
    effectiveRoutingMode: "host",
    hostLabel,
  };
}

function resolvePreparedHostPaneStatus(
  status: DesktopBrowserProxyStatus,
): DesktopBrowserProxyStatus {
  if (status === "ready" || status === "error") {
    return status;
  }
  return "reconnecting";
}

export function resolveBrowserProxyPaneState(input: {
  routing: HostBrowserRouting;
  effectiveRoutingMode: BrowserRoutingMode;
  localPartition: string;
  hostLabel: string;
  proxyStatusSnapshot: CachedProxyStatus;
  ensureError: string | null;
  onRetry: () => void;
}): BrowserProxyPaneState {
  const {
    routing,
    effectiveRoutingMode,
    localPartition,
    hostLabel,
    proxyStatusSnapshot,
    ensureError,
    onRetry,
  } = input;

  if (routing.kind === "local" || effectiveRoutingMode === "local") {
    return {
      kind: "ready",
      partition: localPartition,
      isRemoteHost: routing.kind === "remote",
      hostRoutingAvailable: routing.kind === "remote" && routing.support === "supported",
      effectiveRoutingMode: "local",
      hostLabel,
      proxyStatus: null,
    };
  }

  if (routing.support !== "supported") {
    return resolveRemoteUnavailablePaneState(
      routing.support,
      hostLabel,
      proxyStatusSnapshot,
      localPartition,
    );
  }

  // Once the fixed-port SOCKS5 session partition is verified (socksPort !== null),
  // keep the webview mounted even if a background poll (e.g. HMR) left the cached
  // tunnel status in "error" or "reconnecting" while the host reconnects.
  if (hasPreparedHostPartition(proxyStatusSnapshot)) {
    return {
      kind: "ready",
      partition: proxyStatusSnapshot.partition,
      isRemoteHost: true,
      hostRoutingAvailable: true,
      effectiveRoutingMode: "host",
      hostLabel,
      proxyStatus: resolvePreparedHostPaneStatus(proxyStatusSnapshot.status),
    };
  }

  const errorMessage =
    ensureError ?? (proxyStatusSnapshot?.status === "error" ? proxyStatusSnapshot.error : null);
  if (errorMessage) {
    return {
      kind: "proxy_error",
      isRemoteHost: true,
      effectiveRoutingMode: "host",
      hostLabel,
      message: errorMessage,
      retry: onRetry,
    };
  }

  return {
    kind: "connecting",
    isRemoteHost: true,
    effectiveRoutingMode: "host",
    hostLabel,
    isReconnecting: false,
  };
}
