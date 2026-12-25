import { pluginExecutionApprovals } from "@/plugins/execution-approval";
import { resolveAppClientInfo } from "@/devices/client-info";
import { createHostPluginClientBundleStore } from "@/plugins/client-bundles";
import { createHostLogger } from "./host-logger";
import { createAppFrameCodecs } from "./frame-codecs";
import {
  nativeWebSocketFactory,
  defaultWebSocketFactory,
} from "@jagentdesk/client/internal/daemon-client-transport";
import { HostConfirmations, type HostConfirmationRequest } from "./host-confirmation";
import { createHostChannelTransport } from "@jagentdesk/client/internal/hosts";
import type { OwnedSubscription } from "@jagentdesk/client";
import type { HostDirectory } from "@jagentdesk/protocol/hosts";
import { useSyncExternalStore, useMemo } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import equal from "fast-deep-equal/es6";
import {
  DaemonClient,
  type DaemonClientConfig,
  type ConnectionState,
  type FetchAgentsOptions,
} from "@jagentdesk/client/internal/daemon-client";
import {
  connectionFromListen,
  connectionsFromOffer,
  relayConnectionFromOffer,
  disambiguateHostLabels,
  hostHasLocalConnection,
  readHostRegistry,
  writeHostRegistry,
  forgetUnreadableHost,
  type UnreadableHostEntries,
  upsertHostConnectionInProfiles,
  isHostConnectionRemoved,
  registryHasConnection,
  type HostConnection,
  type HostProfile,
} from "@/types/host-connection";
import {
  parseTimingOutHosts,
  removeTimingOutHost,
  serializeTimingOutHosts,
  upsertTimingOutHost,
  TIMING_OUT_HOSTS_STORAGE_KEY,
  type TimingOutHostEntry,
  type TimingOutHostKind,
} from "@/runtime/timing-out-hosts";
import {
  addHostBackup,
  HOST_BACKUP_STORAGE_KEY,
  parseHostBackups,
  restoreHostProfile,
  serializeHostBackups,
  takeHostBackup,
} from "@/runtime/host-backups";
import {
  defaultHostAppearance,
  type HostBadgeDisplay,
  type HostColor,
  type HostIcon,
} from "@/hosts/appearance";
import {
  buildDaemonWebSocketUrl,
  buildRelayWebSocketUrl,
  decodeOfferFragmentPayload,
  normalizeHostPort,
} from "@/utils/daemon-endpoints";
import { getRelayDeviceSigning, prepareRelayDeviceSigning } from "@/utils/relay-device-signing";
import {
  isDesktopSignedLocalHost,
  loadDesktopSignedLocalHosts,
} from "@/runtime/desktop-signed-local-hosts";
import { directTcpClientConfig } from "@/runtime/direct-tcp-client-config";
import { resolveAppVersion } from "@/utils/app-version";
import { ConnectionOfferSchema, type ConnectionOffer } from "@jagentdesk/protocol/connection-offer";
import { shouldUseDesktopDaemon } from "@/desktop/daemon/desktop-daemon";
import { isWeb, isNative } from "@/constants/platform";
import { getIsAppVisible } from "@/utils/app-visibility";
import { connectToDaemon } from "@/utils/test-daemon-connection";
import { getOrCreateClientId } from "@/utils/client-id";
import {
  getTailnetMode,
  getTailscaleLoginAdapter,
  subscribeTailnetMode,
  type TailnetMode,
} from "@/tailscale";
import { type ConnectionCandidate, type ConnectionProbeState } from "@/utils/connection-selection";
import {
  buildLocalDaemonTransportUrl,
  createDesktopLocalDaemonTransportFactory,
} from "@/desktop/daemon/desktop-daemon-transport";
import { getDesktopHost } from "@/desktop/host";
import { CLIENT_CAPS } from "@jagentdesk/protocol/client-capabilities";
import { useSessionStore, toDaemonServerInfo } from "@/stores/session-store";
import { useWorkspaceSetupStore } from "@/stores/workspace-setup-store";
import { invalidateCheckoutGitQueriesForServer } from "@/git/query-keys";
import { queryClient } from "@/data/query-client";
import {
  invalidateServerDataQueriesAfterReconnect,
  mountServerDataPushRouter,
} from "@/data/push-router";
import {
  getDesktopBrowserHostRegistration,
  mountBrowserAutomationDaemonClientHandler,
} from "@/desktop/browser/automation/handler";
import { mountFingerprintProfileSync } from "@/desktop/browser/fingerprint-profile-sync";
import { schedulesQueryBaseKey } from "@/schedules/aggregated-schedules";
import { DirectorySync, type RefreshAgentDirectoryResult } from "@/runtime/directory-sync";
import { applyRoutedHostDirectory } from "@/runtime/host-discovery";
import { ReplicaCache } from "@/runtime/replica-cache";
import { revokePushNotifications } from "@/push-notifications";
import { DEFAULT_JAGENTDESK_DAEMON_PORT } from "@jagentdesk/protocol/defaults";
import type { ReplicaRowStore } from "@/runtime/replica-cache/row-store";
import { createReplicaRowStore } from "@/runtime/replica-cache/row-store-factory";
import {
  createTimelineReplica,
  createViewedTimelineOwner,
  type TimelineReplica,
  type ViewedTimelineOwner,
  type ViewedTimelineOwnerPorts,
} from "@/timeline/viewed-timeline-sync";

export type HostRuntimeConnectionStatus = "idle" | "connecting" | "online" | "offline" | "error";
export type HostRegistryStatus = "loading" | "ready";

export type ActiveConnection =
  | { type: "routed"; endpoint: string; display: string }
  | { type: "directTcp"; endpoint: string; display: string }
  | { type: "directSocket"; endpoint: string; display: "socket" }
  | { type: "directPipe"; endpoint: string; display: "pipe" }
  | { type: "tailnet"; endpoint: string; display: string }
  | { type: "relay"; endpoint: string; display: string };

export type HostRuntimeAgentDirectoryStatus =
  | "idle"
  | "initial_loading"
  | "revalidating"
  | "ready"
  | "error_before_first_success"
  | "error_after_ready";

export interface HostRuntimeSnapshot {
  serverId: string;
  activeConnectionId: string | null;
  activeConnection: ActiveConnection | null;
  connectionStatus: HostRuntimeConnectionStatus;
  client: DaemonClient | null;
  lastError: string | null;
  lastOnlineAt: string | null;
  agentDirectoryStatus: HostRuntimeAgentDirectoryStatus;
  agentDirectoryError: string | null;
  hasEverLoadedAgentDirectory: boolean;
  probeByConnectionId: Map<string, ConnectionProbeState>;
  clientGeneration: number;
  connectionEpoch: number;
  pendingPairingRequests: PendingPairingRequest[];
  /** The one active pairing request for this host, if any. */
  pendingPairingRequest: PendingPairingRequest | null;
  /**
   * True once a LOCAL (non-tailnet) connection has failed `MAX_LOCAL_RETRIES`
   * times in a row without reaching online. Auto-retry stops and the UI offers
   * to remove and recreate the host. Always false for tailnet connections,
   * which keep their login-based reconnect behavior (no retry cap).
   */
  localRetriesExhausted: boolean;
}

type HostRuntimeSnapshotPatch = Partial<Omit<HostRuntimeSnapshot, "serverId" | "clientGeneration">>;

function setSnapshotPatchField<Key extends keyof HostRuntimeSnapshotPatch>(
  patch: HostRuntimeSnapshotPatch,
  key: Key,
  value: HostRuntimeSnapshot[Key],
): void {
  patch[key] = value;
}

export function isHostRuntimeConnected(snapshot: HostRuntimeSnapshot | null): boolean {
  return snapshot?.connectionStatus === "online";
}

export function isHostRuntimeDirectoryLoading(snapshot: HostRuntimeSnapshot | null): boolean {
  if (!snapshot) {
    return true;
  }
  if (
    snapshot.agentDirectoryStatus === "initial_loading" ||
    snapshot.agentDirectoryStatus === "revalidating"
  ) {
    return true;
  }
  return (
    !snapshot.hasEverLoadedAgentDirectory &&
    (snapshot.connectionStatus === "connecting" || snapshot.connectionStatus === "online")
  );
}

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function hashForLog(value: string): string {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) | 0;
  }
  return `h_${Math.abs(hash).toString(16)}`;
}

export interface HostRuntimeControllerDeps {
  createClient: (input: {
    host: HostProfile;
    connection: HostConnection;
    clientId: string;
    runtimeGeneration: number;
  }) => DaemonClient;
  connectToDaemon: (input: {
    host: HostProfile;
    connection: HostConnection;
    timeoutMs?: number;
  }) => Promise<{
    client: DaemonClient;
    serverId: string;
    hostname: string | null;
  }>;
  getClientId: () => Promise<string>;
  readInitialConnectionHint?: () => InitialDaemonConnectionHint | null;
  mountClientHandlers?: (input: {
    client: DaemonClient;
    host: HostProfile;
    connection: HostConnection;
  }) => () => void;
}

export interface PendingPairingRequest {
  requestId: string;
  pairingCode: string;
  expiresAtMs: number;
  status: "pending" | "completed";
  deviceName?: string;
  devicePublicKeyB64?: string;
  deviceId?: string;
  connectionId?: string;
  remoteAddress?: string;
  completedAtMs?: number;
}

export interface HostRuntimeStorage {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
}

export interface HostRuntimeStartOptions {
  autoProbe?: boolean;
  initialConnection?: {
    connectionId: string;
    existingClient: DaemonClient;
  };
}

const PROBE_TICK_MS = 2_000;
const PROBE_STEADY_MS = 10_000;
const PROBE_INACTIVE_WHILE_ONLINE_INITIAL_MS = 120_000;
const PROBE_INACTIVE_WHILE_ONLINE_MAX_MS = 30 * 60_000;
const CONFIGURED_OVERRIDE_BOOTSTRAP_RETRY_MS = 1_000;
// A local host that fails to connect this many times in a row stops auto-retrying
// and asks the user to remove and recreate it (REQ 4). Tailnet hosts are exempt.
const MAX_LOCAL_RETRIES = 3;

function toActiveConnection(connection: HostConnection): ActiveConnection {
  if (connection.type === "routed")
    return {
      type: "routed",
      endpoint: connection.originServerId,
      display: `via ${connection.originServerId}`,
    };
  if (connection.type === "directSocket") {
    return {
      type: "directSocket",
      endpoint: connection.path,
      display: "socket",
    };
  }
  if (connection.type === "directPipe") {
    return {
      type: "directPipe",
      endpoint: connection.path,
      display: "pipe",
    };
  }
  if (connection.type === "directTcp") {
    return {
      type: "directTcp",
      endpoint: connection.endpoint,
      display: connection.endpoint,
    };
  }
  return connection.type === "relay"
    ? { type: "relay", endpoint: connection.endpoint, display: "relay" }
    : { type: "tailnet", endpoint: connection.tailnetAddress, display: connection.tailnetAddress };
}

type HostRuntimeConnectionMachineState =
  | { tag: "booting" }
  | {
      tag: "connecting";
      activeConnectionId: string;
      activeConnection: ActiveConnection;
    }
  | {
      tag: "online";
      activeConnectionId: string;
      activeConnection: ActiveConnection;
      lastOnlineAt: string;
    }
  | {
      tag: "offline";
      activeConnectionId: string | null;
      activeConnection: ActiveConnection | null;
    }
  | {
      tag: "error";
      activeConnectionId: string | null;
      activeConnection: ActiveConnection | null;
      message: string;
    };

type HostRuntimeConnectionMachineEvent =
  | { type: "select_connection"; connectionId: string; connection: ActiveConnection }
  | { type: "client_state"; state: ConnectionState; lastError: string | null }
  | { type: "connect_failed"; message: string }
  | { type: "no_connections" }
  | { type: "stopped" };

function extractPreviousConnectionRef(state: HostRuntimeConnectionMachineState): {
  id: string | null;
  connection: ActiveConnection | null;
} {
  if (
    state.tag === "connecting" ||
    state.tag === "online" ||
    state.tag === "offline" ||
    state.tag === "error"
  ) {
    return { id: state.activeConnectionId, connection: state.activeConnection };
  }
  return { id: null, connection: null };
}

function buildConnectionStateFromStatus(
  previousActiveConnectionId: string,
  previousActiveConnection: ActiveConnection,
  event: Extract<HostRuntimeConnectionMachineEvent, { type: "client_state" }>,
): HostRuntimeConnectionMachineState | null {
  const status = event.state.status;
  if (status === "connected") {
    return {
      tag: "online",
      activeConnectionId: previousActiveConnectionId,
      activeConnection: previousActiveConnection,
      lastOnlineAt: new Date().toISOString(),
    };
  }
  if (status === "connecting" || status === "idle") {
    return {
      tag: "connecting",
      activeConnectionId: previousActiveConnectionId,
      activeConnection: previousActiveConnection,
    };
  }
  if (status === "disposed") {
    return {
      tag: "offline",
      activeConnectionId: previousActiveConnectionId,
      activeConnection: previousActiveConnection,
    };
  }
  return null;
}

function resolveConnectionStateResult(
  previousActiveConnectionId: string,
  previousActiveConnection: ActiveConnection,
  event: Extract<HostRuntimeConnectionMachineEvent, { type: "client_state" }>,
): HostRuntimeConnectionMachineState {
  const statusResult = buildConnectionStateFromStatus(
    previousActiveConnectionId,
    previousActiveConnection,
    event,
  );
  if (statusResult) return statusResult;

  const disconnectedReason =
    event.state.status === "disconnected" ? (event.state.reason ?? null) : null;
  const reason = disconnectedReason ?? event.lastError ?? null;
  if (!reason || reason === "client_closed") {
    return {
      tag: "offline",
      activeConnectionId: previousActiveConnectionId,
      activeConnection: previousActiveConnection,
    };
  }
  return {
    tag: "error",
    activeConnectionId: previousActiveConnectionId,
    activeConnection: previousActiveConnection,
    message: reason,
  };
}

function nextConnectionMachineState(input: {
  state: HostRuntimeConnectionMachineState;
  event: HostRuntimeConnectionMachineEvent;
}): HostRuntimeConnectionMachineState {
  const { state, event } = input;

  if (event.type === "select_connection") {
    return {
      tag: "connecting",
      activeConnectionId: event.connectionId,
      activeConnection: event.connection,
    };
  }

  if (event.type === "connect_failed") {
    const failed = extractPreviousConnectionRef(state);
    return {
      tag: "error",
      activeConnectionId: failed.id,
      activeConnection: failed.connection,
      message: event.message,
    };
  }

  if (event.type === "no_connections" || event.type === "stopped") {
    return {
      tag: "offline",
      activeConnectionId: null,
      activeConnection: null,
    };
  }

  const previous = extractPreviousConnectionRef(state);
  if (!previous.id || !previous.connection) {
    return state.tag === "booting"
      ? state
      : {
          tag: "offline",
          activeConnectionId: null,
          activeConnection: null,
        };
  }

  return resolveConnectionStateResult(previous.id, previous.connection, event);
}

function toSnapshotConnectionPatch(
  state: HostRuntimeConnectionMachineState,
  connectionEpoch: number,
): Pick<
  HostRuntimeSnapshot,
  | "activeConnectionId"
  | "activeConnection"
  | "connectionStatus"
  | "lastError"
  | "lastOnlineAt"
  | "connectionEpoch"
> {
  if (state.tag === "booting") {
    return {
      activeConnectionId: null,
      activeConnection: null,
      connectionStatus: "connecting",
      lastError: null,
      lastOnlineAt: null,
      connectionEpoch,
    };
  }
  if (state.tag === "connecting") {
    return {
      activeConnectionId: state.activeConnectionId,
      activeConnection: state.activeConnection,
      connectionStatus: "connecting",
      lastError: null,
      lastOnlineAt: null,
      connectionEpoch,
    };
  }
  if (state.tag === "online") {
    return {
      activeConnectionId: state.activeConnectionId,
      activeConnection: state.activeConnection,
      connectionStatus: "online",
      lastError: null,
      lastOnlineAt: state.lastOnlineAt,
      connectionEpoch,
    };
  }
  if (state.tag === "offline") {
    return {
      activeConnectionId: state.activeConnectionId,
      activeConnection: state.activeConnection,
      connectionStatus: "offline",
      lastError: null,
      lastOnlineAt: null,
      connectionEpoch,
    };
  }
  return {
    activeConnectionId: state.activeConnectionId,
    activeConnection: state.activeConnection,
    connectionStatus: "error",
    lastError: state.message,
    lastOnlineAt: null,
    connectionEpoch,
  };
}

const LOOPBACK_ENDPOINT_PATTERN = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\]):\d+$/i;

/** A route that stays on this machine: a socket, a pipe, or TCP to a loopback address. */
export function isLocalRoute(connection: HostConnection): boolean {
  if (connection.type === "directSocket" || connection.type === "directPipe") return true;
  return connection.type === "directTcp" && LOOPBACK_ENDPOINT_PATTERN.test(connection.endpoint);
}

export function buildConnectionCandidates(
  host: HostProfile,
  tailnetMode: TailnetMode | null = isWeb ? "off" : null,
  options: { preferLocal?: boolean } = {},
): ConnectionCandidate[] {
  // A phone that has not paired yet (`null`) dials relay only; it must not
  // touch localhost or a tailnet it never joined.
  const connections = host.connections.filter(
    (connection) => tailnetMode !== null || connection.type === "relay",
  );
  const rankWithin = (connection: HostConnection): number => {
    if (connection.id === host.preferredConnectionId) return 0;
    if (connection.id === host.lastConnectionId) return 1;
    if (connection.type === "directSocket" || connection.type === "directPipe") return 2;
    if (connection.type === "directTcp") return 3;
    if (connection.type === "tailnet")
      return /^(?:\d{1,3}\.){3}\d{1,3}:|^\[/.test(connection.tailnetAddress) ? 5 : 4;
    return 6;
  };
  // The desktop's bundled daemon (ADR-0056 §2) is dialed on this machine first, whatever route a
  // pairing link or an earlier session left as preferred; relay and tailnet stay as fallbacks.
  const rank = (connection: HostConnection): number =>
    options.preferLocal && !isLocalRoute(connection)
      ? 10 + rankWithin(connection)
      : rankWithin(connection);
  return connections
    .sort((a, b) => rank(a) - rank(b))
    .map((connection) => ({
      connectionId: connection.id,
      connection,
    }));
}

/**
 * Pure state transition for the local-retry budget (REQ 4). Given the previous
 * and next connection-machine tags plus the running count, decide the new count
 * and whether retries are now exhausted. Tailnet connections never accrue a
 * count. Reaching "online" resets. A failure (error/offline reached from
 * connecting/online) increments; hitting `maxRetries` flags exhaustion.
 */
export function nextLocalRetryState(input: {
  connectionType: HostConnection["type"];
  previousTag: HostRuntimeConnectionMachineState["tag"];
  nextTag: HostRuntimeConnectionMachineState["tag"];
  currentCount: number;
  exhausted: boolean;
  maxRetries: number;
}): { count: number; exhausted: boolean } {
  const { connectionType, previousTag, nextTag, currentCount, exhausted, maxRetries } = input;
  if (connectionType === "tailnet" || connectionType === "relay") {
    return { count: currentCount, exhausted };
  }
  if (nextTag === "online") {
    return { count: 0, exhausted: false };
  }
  const enteredFailure =
    (nextTag === "error" || nextTag === "offline") &&
    (previousTag === "connecting" || previousTag === "online");
  if (!enteredFailure || exhausted) {
    return { count: currentCount, exhausted };
  }
  const count = currentCount + 1;
  return { count, exhausted: count >= maxRetries };
}

function findConnectionById(host: HostProfile, connectionId: string | null): HostConnection | null {
  if (!connectionId) {
    return null;
  }
  return host.connections.find((connection) => connection.id === connectionId) ?? null;
}

function createDefaultDeps(
  resolveOrigin: (serverId: string) => DaemonClient | null = () => null,
): HostRuntimeControllerDeps {
  const browserHostRegistration = getDesktopBrowserHostRegistration();
  const browserAutomationCapabilities = browserHostRegistration
    ? {
        [CLIENT_CAPS.browserHost]: browserHostRegistration,
      }
    : undefined;
  // Spec 30.2.2: only a desktop that can open the 8085 loopback takes delegated Argo CD SSO.
  const argocdSsoCapabilities =
    typeof getDesktopHost()?.argocd?.ssoLoopback === "function"
      ? { [CLIENT_CAPS.argocdSsoLoopback]: true }
      : undefined;
  const appCapabilities = {
    [CLIENT_CAPS.selectiveAgentTimeline]: true,
    [CLIENT_CAPS.selectiveSubagentTimeline]: true,
    // The app renders the Spec mode Phase review bar (spec 28.6).
    [CLIENT_CAPS.specMode]: true,
    ...browserAutomationCapabilities,
    ...argocdSsoCapabilities,
  };

  return {
    createClient: ({ host, connection, clientId, runtimeGeneration }) => {
      const localTransportFactory = createDesktopLocalDaemonTransportFactory();
      const base = {
        createPluginClientBundleStore: createHostPluginClientBundleStore,
        suppressSendErrors: true,
        webSocketFactory: isNative ? nativeWebSocketFactory : defaultWebSocketFactory,
        clientId,
        clientType: "mobile" as const,
        clientInfo: resolveAppClientInfo(),
        appVersion: resolveAppVersion() ?? undefined,
        runtimeGeneration,
        capabilities: appCapabilities,
        frameCodecs: createAppFrameCodecs(),
        logger: createHostLogger(() => host.serverId),
      };
      if (connection.type === "routed") {
        const origin = resolveOrigin(connection.originServerId);
        if (!origin) throw new Error(`Origin host ${connection.originServerId} is unavailable`);
        return new DaemonClient({
          ...base,
          url: "ws://routed-host/ws",
          transportFactory: createHostChannelTransport(origin, host.serverId, clientId, null),
        });
      }
      if (connection.type === "directSocket" || connection.type === "directPipe") {
        return new DaemonClient({
          ...base,
          ...(localTransportFactory ? { transportFactory: localTransportFactory } : {}),
          url: buildLocalDaemonTransportUrl({
            transportType: connection.type === "directSocket" ? "socket" : "pipe",
            transportPath: connection.path,
          }),
        });
      }
      if (connection.type === "directTcp") {
        return new DaemonClient({
          ...base,
          ...directTcpClientConfig({ serverId: host.serverId, connection }),
        });
      }
      if (connection.type === "relay") {
        return new DaemonClient({
          ...base,
          url: buildRelayWebSocketUrl({
            role: "client",
            endpoint: connection.endpoint,
            useTls: connection.useTls ?? true,
            serverId: host.serverId,
          }),
          e2ee: { enabled: true, daemonPublicKeyB64: connection.daemonPublicKeyB64 },
          expectChallenge: true,
          deviceSigning: getRelayDeviceSigning() ?? undefined,
        });
      }
      const tailscaleAdapter = getTailscaleLoginAdapter();
      const signing = getRelayDeviceSigning();
      const proxyAddress = tailscaleAdapter.getProxyAddress?.(connection.tailnetAddress) ?? null;
      return new DaemonClient({
        ...base,
        // The Tailscale proxy listens on loopback but carries the bytes across the tailnet, so
        // list the codecs explicitly: a loopback URL alone would turn compression off (Paseo #12134).
        ...(proxyAddress
          ? {
              capabilities: {
                ...appCapabilities,
                frame_codecs: base.frameCodecs.map((codec) => codec.id),
              },
            }
          : {}),
        url: `${buildDaemonWebSocketUrl(proxyAddress ?? connection.tailnetAddress, {
          useTls: connection.useTls ?? false,
        })}?paired=1`,
        expectChallenge: true,
        // Runtime reconnects use the already-held device key only. They must
        // not create a fresh pending Pair a device request; that is reserved
        // for the explicit mobile pairing flow that supplies a code provider.
        ...(signing ? { deviceSigning: signing } : {}),
      } as DaemonClientConfig);
    },
    connectToDaemon: async ({ host, connection, timeoutMs }) => {
      if (connection.type === "routed") {
        const origin = resolveOrigin(connection.originServerId);
        if (!origin?.isConnected)
          throw new Error(`Origin host ${connection.originServerId} is unavailable`);
        const client = new DaemonClient({
          url: "ws://routed-host/ws",
          clientId: crypto.randomUUID(),
          transportFactory: createHostChannelTransport(
            origin,
            host.serverId,
            crypto.randomUUID(),
            null,
          ),
          reconnect: { enabled: false },
          appVersion: resolveAppVersion() ?? undefined,
          frameCodecs: createAppFrameCodecs(),
        });
        try {
          await client.connect();
          return { client, serverId: host.serverId, hostname: null };
        } catch (error) {
          await client.close();
          throw error;
        }
      }
      return connectToDaemon(connection, {
        ...(host.serverId ? { serverId: host.serverId } : {}),
        ...(timeoutMs !== undefined ? { timeoutMs } : {}),
        capabilities: appCapabilities,
      });
    },
    getClientId: async () => {
      await prepareRelayDeviceSigning().catch(() => undefined);
      return getOrCreateClientId();
    },
    mountClientHandlers: ({ client, host }) => {
      const unmountServerData = mountServerDataPushRouter({
        client,
        queryClient,
        serverId: host.serverId,
      });
      const unmountPairingRequest = client.on("pairing.device.requested", (message) => {
        getHostRuntimeStore().setPendingPairingRequest(host.serverId, {
          ...message.payload,
          status: "pending",
        });
      });
      const unmountPairingCompleted = client.on("pairing.device.completed", (message) => {
        getHostRuntimeStore().completePendingPairingRequest(host.serverId, message.payload);
      });
      const unmountPairingCancelled = client.on("pairing.device.cancelled", (message) => {
        getHostRuntimeStore().cancelPendingPairingRequest(host.serverId, message.payload.requestId);
      });
      const unmountBrowserAutomation = browserAutomationCapabilities
        ? mountBrowserAutomationDaemonClientHandler(client, { serverId: host.serverId })
        : null;
      // Keep main's active fingerprint profile synced with the daemon config so it
      // applies before any agent-driven tab opens (desktop browser host only).
      const unmountFingerprintSync = browserAutomationCapabilities
        ? mountFingerprintProfileSync(client)
        : null;
      return () => {
        unmountPairingCompleted();
        unmountPairingCancelled();
        unmountPairingRequest();
        unmountBrowserAutomation?.();
        unmountFingerprintSync?.();
        unmountServerData();
      };
    },
  };
}

export class HostRuntimeController {
  private host: HostProfile;
  private deps: HostRuntimeControllerDeps;
  private onReconcileServerId: ((oldId: string, newId: string) => void) | null;
  private connectionMachineState: HostRuntimeConnectionMachineState;
  private connectionEpoch = 0;
  private snapshot: HostRuntimeSnapshot;
  private listeners = new Set<() => void>();
  private activeClient: DaemonClient | null = null;
  private unsubscribeClientStatus: (() => void) | null = null;
  private unsubscribeClientHandlers: (() => void) | null = null;
  private probeIntervalHandle: ReturnType<typeof setInterval> | null = null;
  private started = false;
  private connectionFirstSeenAt = new Map<string, number>();
  private connectionLastProbedAt = new Map<string, number>();
  private inactiveOnlineProbeBackoffStep = 0;
  private clientIdPromise: Promise<string> | null = null;
  private clientIdHash: string | null = null;
  private switchRequestVersion = 0;
  private probeRequestVersion = 0;
  private probeCycleInFlight: Promise<void> | null = null;
  private tailnetMode: TailnetMode | null;
  // REQ 4: count consecutive failed connect attempts on a LOCAL connection.
  // Reset to 0 whenever the host reaches online, its active connection changes,
  // or the tailnet mode changes.
  private localRetryCount = 0;
  // Session-share GUEST connections are remote (over a Cloudflare tunnel), not a local daemon, so
  // they must keep retrying on transient drops (idle/network change) instead of hitting the
  // local-daemon retry cap. Set via probeAndUpsertDirectConnection({ keepRetrying: true }).
  private keepRetryingDirect = false;

  // Exempt this host from the local-daemon retry cap (guest tunnel connections keep retrying).
  setKeepRetryingDirect(value: boolean): void {
    this.keepRetryingDirect = value;
  }

  constructor(input: {
    host: HostProfile;
    deps?: HostRuntimeControllerDeps;
    onReconcileServerId?: (oldId: string, newId: string) => void;
    tailnetMode?: TailnetMode | null;
  }) {
    this.host = input.host;
    this.deps = input.deps ?? createDefaultDeps();
    this.onReconcileServerId = input.onReconcileServerId ?? null;
    // ADR-0010: no localhost default on native (see buildConnectionCandidates).
    this.tailnetMode = input.tailnetMode ?? (isWeb ? "off" : null);
    this.connectionMachineState = {
      tag: "booting",
    };
    this.snapshot = {
      serverId: this.host.serverId,
      ...toSnapshotConnectionPatch(this.connectionMachineState, this.connectionEpoch),
      client: null,
      agentDirectoryStatus: "idle",
      agentDirectoryError: null,
      hasEverLoadedAgentDirectory: false,
      probeByConnectionId: new Map(),
      clientGeneration: 0,
      pendingPairingRequest: null,
      pendingPairingRequests: [],
      localRetriesExhausted: false,
    };
  }

  getSnapshot(): HostRuntimeSnapshot {
    return this.snapshot;
  }

  getClient(): DaemonClient | null {
    return this.snapshot.client;
  }

  setPendingPairingRequest(request: PendingPairingRequest): void {
    this.updateSnapshot({
      pendingPairingRequests: [request],
      pendingPairingRequest: request,
    });
  }

  clearPendingPairingRequest(): void {
    this.updateSnapshot({ pendingPairingRequests: [], pendingPairingRequest: null });
  }

  completePendingPairingRequest(completion: {
    requestId: string;
    deviceId: string;
    deviceName?: string;
    connectionId?: string;
    remoteAddress?: string;
  }): void {
    const current = this.snapshot.pendingPairingRequests.find(
      (request) => request.requestId === completion.requestId,
    );
    if (!current || current.requestId !== completion.requestId) {
      return;
    }
    const completed = {
      ...current,
      ...completion,
      status: "completed" as const,
      completedAtMs: Date.now(),
    };
    this.updateSnapshot({
      pendingPairingRequests: this.snapshot.pendingPairingRequests.map((request) =>
        request.requestId === completion.requestId ? completed : request,
      ),
      pendingPairingRequest: completed,
    });
  }

  cancelPendingPairingRequest(requestId: string): void {
    const requests = this.snapshot.pendingPairingRequests.filter(
      (request) => request.requestId !== requestId,
    );
    this.updateSnapshot({
      pendingPairingRequests: requests,
      pendingPairingRequest: requests.at(-1) ?? null,
    });
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async start(options?: HostRuntimeStartOptions): Promise<void> {
    if (this.started) {
      return;
    }
    this.started = true;
    this.trackConnectionFirstSeen();
    if (options?.initialConnection) {
      await this.switchToConnection({
        connectionId: options.initialConnection.connectionId,
        existingClient: options.initialConnection.existingClient,
      });
      if (!this.started) {
        return;
      }
    }
    await this.runProbeCycleNow();
    // stop() can run while startup is pending; a stopped controller never probes again.
    if (!this.started) {
      return;
    }
    if (options?.autoProbe !== false) {
      this.probeIntervalHandle = setInterval(() => {
        // Spec 47.1: a hidden window does not sample the routes of a host that is online; a host
        // that is not online keeps reconnecting. Showing the window runs a cycle right away
        // (TailscaleHealthMonitor's AppState listener).
        if (this.snapshot.connectionStatus === "online" && !getIsAppVisible()) return;
        void this.runProbeCycleNow();
      }, PROBE_TICK_MS);
    }
  }

  async stop(): Promise<void> {
    this.switchRequestVersion += 1;
    this.probeRequestVersion += 1;
    this.started = false;
    if (this.probeIntervalHandle) {
      clearInterval(this.probeIntervalHandle);
      this.probeIntervalHandle = null;
    }
    if (this.unsubscribeClientStatus) {
      this.unsubscribeClientStatus();
      this.unsubscribeClientStatus = null;
    }
    if (this.unsubscribeClientHandlers) {
      this.unsubscribeClientHandlers();
      this.unsubscribeClientHandlers = null;
    }
    if (this.activeClient) {
      const prev = this.activeClient;
      this.activeClient = null;
      await prev.close().catch(() => undefined);
    }
    this.applyConnectionEvent({ type: "stopped" });
    this.updateSnapshot({
      ...toSnapshotConnectionPatch(this.connectionMachineState, this.connectionEpoch),
      client: null,
    });
  }

  async updateHost(host: HostProfile): Promise<void> {
    if (!equal(this.host.connections, host.connections)) this.resetInactiveOnlineProbeBackoff();
    const activeConnectionId = this.snapshot.activeConnectionId;
    const previousActiveConnection = findConnectionById(this.host, activeConnectionId);
    const preferredChanged = host.preferredConnectionId !== this.host.preferredConnectionId;
    this.host = host;
    this.trackConnectionFirstSeen();
    const nextActiveConnection = findConnectionById(this.host, activeConnectionId);
    if (preferredChanged && host.preferredConnectionId) {
      this.probeRequestVersion += 1;
      await this.switchToConnection({ connectionId: host.preferredConnectionId });
    }
    if (
      activeConnectionId &&
      previousActiveConnection &&
      nextActiveConnection &&
      !equal(previousActiveConnection, nextActiveConnection)
    ) {
      this.connectionLastProbedAt.delete(activeConnectionId);
      await this.switchToConnection({ connectionId: activeConnectionId });
    }
    await this.runProbeCycleNow();
  }

  setTailnetMode(value: TailnetMode | null): void {
    if (this.tailnetMode === value) {
      return;
    }
    this.tailnetMode = value;
    // A mode change is a fresh start for the local-retry budget.
    this.resetLocalRetries();
    // Invalidate an in-flight local probe and immediately re-evaluate the
    // candidate set. A mode change must never leave an already-created
    // controller pinned to localhost until the next periodic probe.
    this.probeRequestVersion += 1;
    void this.runProbeCycleNow();
  }

  /**
   * Clear the local-retry budget and resume auto-retrying. Called when the user
   * explicitly retries a local host that had exhausted its attempts, and on
   * tailnet-mode changes.
   */
  resetLocalRetries(): void {
    this.localRetryCount = 0;
    if (this.snapshot.localRetriesExhausted) {
      this.activeClient?.setReconnectEnabled(true);
      this.updateSnapshot({ localRetriesExhausted: false });
      if (this.started && !this.probeIntervalHandle) {
        this.probeIntervalHandle = setInterval(() => {
          void this.runProbeCycleNow();
        }, PROBE_TICK_MS);
      }
    }
  }

  /**
   * REQ 4: track consecutive local connection failures. A connect attempt that
   * ends in error/offline (from connecting or online) counts as one failed
   * retry; reaching online resets the budget. After `MAX_LOCAL_RETRIES` failures
   * auto-retry stops (probe interval cleared, client reconnect disabled) and the
   * snapshot flags `localRetriesExhausted` so the UI can offer remove+recreate.
   * Tailnet connections are exempt.
   */
  private evaluateLocalRetry(
    connection: HostConnection,
    previousTag: HostRuntimeConnectionMachineState["tag"],
    nextTag: HostRuntimeConnectionMachineState["tag"],
  ): void {
    const result = nextLocalRetryState({
      // Guest tunnel connections keep retrying (treated like tailnet) — no local-daemon retry cap.
      connectionType: this.keepRetryingDirect ? "tailnet" : connection.type,
      previousTag,
      nextTag,
      currentCount: this.localRetryCount,
      exhausted: this.snapshot.localRetriesExhausted,
      maxRetries: MAX_LOCAL_RETRIES,
    });
    this.localRetryCount = result.count;
    if (result.exhausted === this.snapshot.localRetriesExhausted) {
      return;
    }
    if (result.exhausted) {
      // Budget exhausted: stop auto-retrying so the host stops thrashing and the
      // user is asked to remove and recreate it.
      if (this.probeIntervalHandle) {
        clearInterval(this.probeIntervalHandle);
        this.probeIntervalHandle = null;
      }
      this.activeClient?.setReconnectEnabled(false);
    }
    this.updateSnapshot({ localRetriesExhausted: result.exhausted });
  }

  ensureConnected(): void {
    this.resetInactiveOnlineProbeBackoff();
    this.activeClient?.ensureConnected();
  }

  async reconnectVia(originServerId: string): Promise<void> {
    const routes = this.host.connections.filter(
      (connection) => connection.type === "routed" && connection.originServerId === originServerId,
    );
    if (!routes.length || !this.started || isHostRuntimeConnected(this.snapshot)) return;
    if (routes.some((route) => route.id === this.snapshot.activeConnectionId))
      this.ensureConnected();
    await this.probeCycleInFlight;
    if (!this.started || this.snapshot.connectionStatus === "online") return;
    for (const route of routes) this.connectionLastProbedAt.delete(route.id);
    await this.runProbeCycleNow();
  }

  revalidateConnection(): void {
    void this.activeClient?.revalidateConnection();
  }

  markAgentDirectorySyncLoading(): void {
    const status = this.snapshot.hasEverLoadedAgentDirectory ? "revalidating" : "initial_loading";
    this.updateSnapshot({
      agentDirectoryStatus: status,
      agentDirectoryError: null,
    });
  }

  markAgentDirectorySyncReady(): void {
    this.updateSnapshot({
      agentDirectoryStatus: "ready",
      agentDirectoryError: null,
      hasEverLoadedAgentDirectory: true,
    });
  }

  markAgentDirectorySyncError(error: string): void {
    const hasEverLoadedAgentDirectory = this.snapshot.hasEverLoadedAgentDirectory;
    this.updateSnapshot({
      agentDirectoryStatus: hasEverLoadedAgentDirectory
        ? "error_after_ready"
        : "error_before_first_success",
      agentDirectoryError: error,
      hasEverLoadedAgentDirectory,
    });
  }

  markAgentDirectorySyncIdle(): void {
    this.updateSnapshot({
      agentDirectoryStatus: this.snapshot.hasEverLoadedAgentDirectory ? "ready" : "idle",
      agentDirectoryError: null,
    });
  }

  markStartupError(message: string): void {
    this.applyConnectionEvent({ type: "connect_failed", message });
    this.updateSnapshot({
      ...toSnapshotConnectionPatch(this.connectionMachineState, this.connectionEpoch),
    });
  }

  async activateConnection(input: {
    connectionId: string;
    existingClient?: DaemonClient;
  }): Promise<void> {
    await this.switchToConnection(input);
  }

  /**
   * Measures the active connection's round-trip time when the host is online and no sample has
   * landed yet (for example right after connecting, before the first heartbeat interval fires).
   */
  async refreshActiveLatency(): Promise<void> {
    const activeConnectionId = this.snapshot.activeConnectionId;
    const activeClient = this.snapshot.client;
    if (
      this.snapshot.connectionStatus !== "online" ||
      !activeConnectionId ||
      !activeClient ||
      activeClient.getConnectionState().status !== "connected"
    ) {
      return;
    }
    const existing = this.snapshot.probeByConnectionId.get(activeConnectionId);
    if (existing?.status === "available") {
      return;
    }
    const existingRtt = activeClient.getLastLivenessRttMs();
    if (existingRtt !== null) {
      this.recordActiveLatencySample(activeConnectionId, existingRtt);
      return;
    }
    try {
      const rttMs = await activeClient.measureLatency({ timeoutMs: 3_000 });
      if (
        this.snapshot.activeConnectionId !== activeConnectionId ||
        this.snapshot.client !== activeClient ||
        this.snapshot.connectionStatus !== "online"
      ) {
        return;
      }
      this.recordActiveLatencySample(activeConnectionId, rttMs);
    } catch {
      // A latency probe never drives teardown; the heartbeat owns liveness.
    }
  }

  private setConnectionProbe(connectionId: string, probe: ConnectionProbeState): void {
    const probeByConnectionId = new Map(this.snapshot.probeByConnectionId);
    probeByConnectionId.set(connectionId, probe);
    this.updateSnapshot({ probeByConnectionId });
  }

  private recordActiveLatencySample(connectionId: string, rttMs: number): void {
    this.setConnectionProbe(connectionId, { status: "available", latencyMs: rttMs });
  }

  async runProbeCycleNow(): Promise<void> {
    if (this.probeCycleInFlight) {
      return this.probeCycleInFlight;
    }

    const cycle = this.runProbeCycle().finally(() => {
      if (this.probeCycleInFlight === cycle) {
        this.probeCycleInFlight = null;
      }
    });
    this.probeCycleInFlight = cycle;
    return cycle;
  }

  private async runProbeCycle(): Promise<void> {
    const requestVersion = ++this.probeRequestVersion;
    const preferLocal = this.prefersLocalRoute();
    const candidates = buildConnectionCandidates(this.host, this.tailnetMode, { preferLocal });
    const activeId = this.snapshot.activeConnectionId;
    const activeAllowed = candidates.some((candidate) => candidate.connectionId === activeId);
    if (!activeAllowed && activeId) {
      this.switchRequestVersion += 1;
      await this.disposePreviousActiveClient();
      this.applyConnectionEvent({ type: "no_connections" });
      this.updateSnapshot({
        ...toSnapshotConnectionPatch(this.connectionMachineState, this.connectionEpoch),
        client: null,
      });
    }
    if (!candidates.length) {
      this.applyConnectionEvent({ type: "no_connections" });
      this.updateSnapshot({
        ...toSnapshotConnectionPatch(this.connectionMachineState, this.connectionEpoch),
        probeByConnectionId: new Map(),
      });
      return;
    }
    const online = activeAllowed && this.snapshot.connectionStatus === "online";
    const upgradingToLocal = online && preferLocal && this.isOnNonLocalRoute(activeId);
    const probes = new Map(this.snapshot.probeByConnectionId);
    let sampledInactive = false;
    // A disconnected active socket gets one reconnect round. If that fails,
    // proceed through the other routes immediately; never wait for max backoff.
    const ordered =
      activeAllowed && !online
        ? [
            ...candidates.filter((c) => c.connectionId === activeId),
            ...candidates.filter((c) => c.connectionId !== activeId),
          ]
        : candidates;
    for (const { connectionId, connection } of ordered) {
      if (!this.isCurrentProbeRequest(requestVersion)) return;
      const now = performance.now();
      const upgrade = upgradingToLocal && isLocalRoute(connection);
      if (online && !this.isProbeDue(connectionId, now, connectionId === activeId || upgrade))
        continue;
      if (online && connectionId !== activeId && !upgrade) sampledInactive = true;
      this.connectionLastProbedAt.set(connectionId, now);
      probes.set(connectionId, { status: "pending", latencyMs: null });
      this.setConnectionProbe(connectionId, { status: "pending", latencyMs: null });
      if (
        await this.probeConnection({
          connection,
          online,
          upgrade,
          activeId,
          requestVersion,
          probes,
        })
      )
        return;
    }
    if (sampledInactive) this.backOffInactiveProbes(requestVersion, activeId);
  }

  // Ordered routing keeps a healthy socket selected. Back off diagnostic probes
  // only while that same socket stayed online throughout this cycle.
  private backOffInactiveProbes(requestVersion: number, activeId: string | null): void {
    if (
      this.isCurrentProbeRequest(requestVersion) &&
      this.snapshot.connectionStatus === "online" &&
      this.snapshot.activeConnectionId === activeId
    ) {
      this.advanceInactiveOnlineProbeBackoff();
    }
  }

  /** The desktop's bundled daemon, which this app always reaches on this machine first. */
  private prefersLocalRoute(): boolean {
    return isDesktopSignedLocalHost(this.host.serverId);
  }

  /**
   * Online over relay or the tailnet to the bundled daemon: the local route is sampled at the
   * steady pace and takes over as soon as it answers.
   */
  private isOnNonLocalRoute(activeId: string | null): boolean {
    const active = findConnectionById(this.host, activeId);
    return active !== null && !isLocalRoute(active);
  }

  /** While online, the active route (`steady`) is sampled every 10 s, others on a backoff. */
  private isProbeDue(connectionId: string, now: number, steady: boolean): boolean {
    const lastProbed = this.connectionLastProbedAt.get(connectionId);
    if (lastProbed === undefined) return true;
    return now - lastProbed >= (steady ? PROBE_STEADY_MS : this.inactiveOnlineProbeIntervalMs());
  }

  private inactiveOnlineProbeIntervalMs(): number {
    return Math.min(
      PROBE_INACTIVE_WHILE_ONLINE_INITIAL_MS * 2 ** this.inactiveOnlineProbeBackoffStep,
      PROBE_INACTIVE_WHILE_ONLINE_MAX_MS,
    );
  }
  private advanceInactiveOnlineProbeBackoff(): void {
    if (this.inactiveOnlineProbeIntervalMs() < PROBE_INACTIVE_WHILE_ONLINE_MAX_MS)
      this.inactiveOnlineProbeBackoffStep += 1;
  }
  private resetInactiveOnlineProbeBackoff(): void {
    this.inactiveOnlineProbeBackoffStep = 0;
  }

  /**
   * A probe that answered either takes over (offline, or an upgrade to a local route) or only
   * samples latency. Returns whether the probed client became the active one.
   */
  private async useProbedClient(input: {
    client: DaemonClient;
    connectionId: string;
    takeOver: boolean;
    requestVersion: number;
    probes: Map<string, ConnectionProbeState>;
  }): Promise<boolean> {
    const { client, connectionId, probes } = input;
    if (!input.takeOver) {
      probes.set(connectionId, {
        status: "available",
        latencyMs: await client.measureLatency({ timeoutMs: 5_000 }),
      });
      return false;
    }
    await this.switchToConnection({
      connectionId,
      existingClient: client,
      expectedProbeVersion: input.requestVersion,
    });
    if (this.activeClient !== client) return false;
    await this.recordConnectedLatency(client, connectionId, probes);
    return true;
  }

  /** An offline probe that failed selects that route and records why it could not connect. */
  private markProbeConnectFailed(connection: HostConnection, error: unknown): void {
    this.applyConnectionEvent({
      type: "select_connection",
      connectionId: connection.id,
      connection: toActiveConnection(connection),
    });
    this.applyConnectionEvent({ type: "connect_failed", message: toErrorMessage(error) });
    this.updateSnapshot({
      ...toSnapshotConnectionPatch(this.connectionMachineState, this.connectionEpoch),
    });
  }

  private async probeConnection(input: {
    connection: HostConnection;
    online: boolean;
    /** Online on another route, but this one should take over once it answers. */
    upgrade?: boolean;
    activeId: string | null;
    requestVersion: number;
    probes: Map<string, ConnectionProbeState>;
  }): Promise<boolean> {
    const { connection, online, upgrade = false, activeId, requestVersion, probes } = input;
    const connectionId = connection.id;
    let client: DaemonClient | null = null;
    let retained = false;
    try {
      if (online && connectionId === activeId && this.snapshot.client) {
        const rtt = this.snapshot.client.getLastLivenessRttMs();
        if (rtt !== null) probes.set(connectionId, { status: "available", latencyMs: rtt });
        return false;
      }
      const result = await this.deps.connectToDaemon({
        host: this.host,
        connection,
        timeoutMs: 15_000,
      });
      client = result.client;
      this.reconcileProbedServerId(result.serverId);
      if (!this.isCurrentProbeRequest(requestVersion)) return false;
      if (!online && this.reconcileActiveProbeWithClient(activeId, probes)) {
        retained = this.activeClient === client;
        return true;
      }
      probes.set(connectionId, { status: "available", latencyMs: 0 });
      retained = await this.useProbedClient({
        client,
        connectionId,
        takeOver: !online || upgrade,
        requestVersion,
        probes,
      });
      if (retained) return true;
    } catch (error) {
      if (!this.isCurrentProbeRequest(requestVersion)) return false;
      if (!online && this.reconcileActiveProbeWithClient(activeId, probes)) return true;
      probes.set(connectionId, { status: "unavailable", latencyMs: null });
      if (!online) this.markProbeConnectFailed(connection, error);
    } finally {
      if (client && !retained) await client.close().catch(() => undefined);
      // Merge only this connection's result into the live map so a slow probe cannot overwrite
      // a fresher sample on another connection (e.g. from refreshActiveLatency).
      const probe = probes.get(connectionId);
      if (probe && this.isCurrentProbeRequest(requestVersion))
        this.setConnectionProbe(connectionId, probe);
    }
    return false;
  }

  // A reconnect can finish while a candidate handshake is in flight. Decide from
  // the selected client's current state before replacing it with that candidate.
  private reconcileActiveProbeWithClient(
    connectionId: string | null,
    probes: Map<string, ConnectionProbeState>,
  ): boolean {
    if (!connectionId || this.snapshot.activeConnectionId !== connectionId) return false;
    const client = this.snapshot.client;
    if (!client || client.getConnectionState().status !== "connected") return false;
    const rttMs = client.getLastLivenessRttMs();
    probes.set(
      connectionId,
      rttMs === null
        ? { status: "pending", latencyMs: null }
        : { status: "available", latencyMs: rttMs },
    );
    this.updateSnapshot({ probeByConnectionId: new Map(probes) });
    return true;
  }

  private async recordConnectedLatency(
    client: DaemonClient,
    connectionId: string,
    probes: Map<string, ConnectionProbeState>,
  ): Promise<void> {
    try {
      probes.set(connectionId, {
        status: "available",
        latencyMs: await client.measureLatency({ timeoutMs: 5_000 }),
      });
    } catch {
      // A live socket with an unresolved first heartbeat stays available to
      // the session. The normal liveness owner decides when it is disconnected.
      probes.set(connectionId, { status: "pending", latencyMs: null });
    }
  }

  private reconcileProbedServerId(serverId: string): void {
    if (serverId === this.host.serverId) return;
    if (isPlaceholderServerId(this.host.serverId) && this.onReconcileServerId) {
      this.onReconcileServerId(this.host.serverId, serverId);
      return;
    }
    throw new Error(`Connection resolved to ${serverId}, expected ${this.host.serverId}.`);
  }

  private updateSnapshot(patch: HostRuntimeSnapshotPatch): void {
    const preservedPatch: HostRuntimeSnapshotPatch = { ...patch };
    let hasChanged = this.host.serverId !== this.snapshot.serverId;
    for (const key of Object.keys(patch) as (keyof HostRuntimeSnapshotPatch)[]) {
      const incomingValue = patch[key];
      if (equal(this.snapshot[key], incomingValue)) {
        setSnapshotPatchField(preservedPatch, key, this.snapshot[key]);
        continue;
      }
      hasChanged = true;
    }
    if (!hasChanged) {
      return;
    }
    this.snapshot = {
      ...this.snapshot,
      ...preservedPatch,
      serverId: this.host.serverId,
    };
    for (const listener of this.listeners) {
      listener();
    }
  }

  private applyConnectionEvent(event: HostRuntimeConnectionMachineEvent): void {
    const previousState = this.connectionMachineState;
    const nextState = nextConnectionMachineState({
      state: previousState,
      event,
    });
    if (previousState.tag !== "online" && nextState.tag === "online") {
      this.connectionEpoch += 1;
    }
    if (previousState.tag !== nextState.tag) this.resetInactiveOnlineProbeBackoff();
    this.connectionMachineState = nextState;
    this.logConnectionTransition({
      from: previousState.tag,
      to: nextState.tag,
      event,
    });
  }

  private logConnectionTransition(_input: {
    from: HostRuntimeConnectionMachineState["tag"];
    to: HostRuntimeConnectionMachineState["tag"];
    event: HostRuntimeConnectionMachineEvent;
  }): void {
    // Intentionally empty - logging removed.
  }

  private trackConnectionFirstSeen(): void {
    const now = performance.now();
    const currentIds = new Set(this.host.connections.map((c) => c.id));
    for (const id of this.connectionFirstSeenAt.keys()) {
      if (!currentIds.has(id)) {
        this.connectionFirstSeenAt.delete(id);
        this.connectionLastProbedAt.delete(id);
      }
    }
    for (const connection of this.host.connections) {
      if (!this.connectionFirstSeenAt.has(connection.id)) {
        this.connectionFirstSeenAt.set(connection.id, now);
      }
    }
  }

  private isCurrentSwitchRequest(version: number): boolean {
    return version === this.switchRequestVersion;
  }

  private isCurrentProbeRequest(version: number): boolean {
    return version === this.probeRequestVersion;
  }

  private canProceedForProbe(expectedProbeVersion: number | undefined): boolean {
    if (expectedProbeVersion === undefined) {
      return true;
    }
    return this.isCurrentProbeRequest(expectedProbeVersion);
  }

  private async abortSwitchWithClient(client: DaemonClient | undefined): Promise<void> {
    if (client) {
      await client.close().catch(() => undefined);
    }
  }

  private isSwitchStillValid(requestVersion: number, expectedProbeVersion?: number): boolean {
    return (
      this.isCurrentSwitchRequest(requestVersion) && this.canProceedForProbe(expectedProbeVersion)
    );
  }

  private async resolveClientIdForSwitch(args: {
    existingClient: DaemonClient | undefined;
    requestVersion: number;
  }): Promise<string | null> {
    try {
      return await this.resolveClientId();
    } catch (error) {
      await this.abortSwitchWithClient(args.existingClient);
      if (!this.isCurrentSwitchRequest(args.requestVersion)) {
        return null;
      }
      const message = toErrorMessage(error);
      this.applyConnectionEvent({
        type: "connect_failed",
        message: `Failed to resolve client id: ${message}`,
      });
      this.updateSnapshot({
        ...toSnapshotConnectionPatch(this.connectionMachineState, this.connectionEpoch),
      });
      return null;
    }
  }

  private async disposePreviousActiveClient(): Promise<void> {
    if (this.unsubscribeClientStatus) {
      this.unsubscribeClientStatus();
      this.unsubscribeClientStatus = null;
    }
    if (this.unsubscribeClientHandlers) {
      this.unsubscribeClientHandlers();
      this.unsubscribeClientHandlers = null;
    }
    if (this.activeClient) {
      const previousClient = this.activeClient;
      this.activeClient = null;
      await previousClient.close().catch(() => undefined);
    }
  }

  private buildAgentDirectoryStatusPatch(): Partial<HostRuntimeSnapshotPatch> {
    if (this.snapshot.hasEverLoadedAgentDirectory) return {};
    const tag = this.connectionMachineState.tag;
    if (tag === "connecting" || tag === "online") {
      return { agentDirectoryStatus: "initial_loading", agentDirectoryError: null };
    }
    if (tag === "error") {
      return {
        agentDirectoryStatus: "error_before_first_success",
        agentDirectoryError: this.connectionMachineState.message,
      };
    }
    return { agentDirectoryStatus: "idle", agentDirectoryError: null };
  }

  private async switchToConnection(input: {
    connectionId: string;
    expectedProbeVersion?: number;
    existingClient?: DaemonClient;
  }): Promise<void> {
    const { connectionId, expectedProbeVersion, existingClient } = input;
    if (!this.canProceedForProbe(expectedProbeVersion)) {
      await this.abortSwitchWithClient(existingClient);
      return;
    }
    const connection = findConnectionById(this.host, connectionId);
    if (!connection) {
      await this.abortSwitchWithClient(existingClient);
      return;
    }
    const requestVersion = ++this.switchRequestVersion;

    const clientId = await this.resolveClientIdForSwitch({ existingClient, requestVersion });
    if (clientId === null) return;

    if (!this.isSwitchStillValid(requestVersion, expectedProbeVersion)) {
      await this.abortSwitchWithClient(existingClient);
      return;
    }

    await this.disposePreviousActiveClient();

    if (!this.isSwitchStillValid(requestVersion, expectedProbeVersion)) {
      await this.abortSwitchWithClient(existingClient);
      return;
    }

    const nextGeneration = this.snapshot.clientGeneration + 1;
    if (existingClient) {
      existingClient.setReconnectEnabled(true);
    }
    const client =
      existingClient ??
      this.deps.createClient({
        host: this.host,
        connection,
        clientId,
        runtimeGeneration: nextGeneration,
      });

    if (!this.isSwitchStillValid(requestVersion, expectedProbeVersion)) {
      await client.close().catch(() => undefined);
      return;
    }

    this.activeClient = client;
    this.unsubscribeClientHandlers =
      this.deps.mountClientHandlers?.({ client, host: this.host, connection }) ?? null;
    this.applyConnectionEvent({
      type: "select_connection",
      connectionId: connection.id,
      connection: toActiveConnection(connection),
    });
    this.snapshot = {
      ...this.snapshot,
      serverId: this.host.serverId,
      ...toSnapshotConnectionPatch(this.connectionMachineState, this.connectionEpoch),
      client,
      clientGeneration: nextGeneration,
    };
    for (const listener of this.listeners) {
      listener();
    }

    this.unsubscribeClientStatus = client.subscribeConnectionStatus((state) => {
      if (!this.isCurrentSwitchRequest(requestVersion) || this.activeClient !== client) {
        return;
      }
      const previousTag = this.connectionMachineState.tag;
      this.applyConnectionEvent({
        type: "client_state",
        state,
        lastError: client.lastError,
      });
      this.evaluateLocalRetry(connection, previousTag, this.connectionMachineState.tag);
      const patch: HostRuntimeSnapshotPatch = {
        ...toSnapshotConnectionPatch(this.connectionMachineState, this.connectionEpoch),
        ...this.buildAgentDirectoryStatusPatch(),
      };
      this.updateSnapshot(patch);
      if (state.status === "disconnected" && previousTag === "online") {
        this.connectionLastProbedAt.clear();
        void this.runProbeCycleNow();
      }
    });

    try {
      if (!existingClient) {
        await client.connect();
      }
    } catch (error) {
      if (!this.isCurrentSwitchRequest(requestVersion) || this.activeClient !== client) {
        return;
      }
      const message = toErrorMessage(error);
      const previousTag = this.connectionMachineState.tag;
      this.applyConnectionEvent({
        type: "connect_failed",
        message,
      });
      this.evaluateLocalRetry(connection, previousTag, this.connectionMachineState.tag);
      this.updateSnapshot({
        ...toSnapshotConnectionPatch(this.connectionMachineState, this.connectionEpoch),
      });
    }
  }

  adoptReconciledServerId(newServerId: string): void {
    this.host = { ...this.host, serverId: newServerId };
    this.snapshot = { ...this.snapshot, serverId: newServerId };
    for (const listener of this.listeners) {
      listener();
    }
  }

  private resolveClientId(): Promise<string> {
    if (!this.clientIdPromise) {
      this.clientIdPromise = this.deps.getClientId().then((value) => {
        this.clientIdHash = hashForLog(value);
        return value;
      });
    }
    return this.clientIdPromise;
  }
}

const REGISTRY_STORAGE_KEY = "@jagentdesk:daemon-registry";
const LEGACY_REGISTRY_STORAGE_KEY = "@jagentdesk:daemon-registry";
const LOCALHOST_FALLBACK_ENDPOINT = `localhost:${DEFAULT_JAGENTDESK_DAEMON_PORT}`;
const DEFAULT_LOCALHOST_BOOTSTRAP_TIMEOUT_MS = 2500;
const E2E_STORAGE_KEY = "@jagentdesk:e2e";
const INITIAL_DAEMON_CONNECTION_HINT_GLOBAL_KEY = "__JAGENTDESK_INITIAL_DAEMON_CONNECTION__";

export interface InitialDaemonConnectionHint {
  listen: string;
  useTls?: boolean;
}

function isInitialConnectionHintRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function readInitialDaemonConnectionHint(input?: {
  isWebRuntime?: boolean;
}): InitialDaemonConnectionHint | null {
  const isWebRuntime = input?.isWebRuntime ?? isWeb;
  if (!isWebRuntime || typeof globalThis === "undefined") {
    return null;
  }
  const value = (globalThis as Record<string, unknown>)[INITIAL_DAEMON_CONNECTION_HINT_GLOBAL_KEY];
  if (!isInitialConnectionHintRecord(value)) {
    return null;
  }
  const listen = typeof value.listen === "string" ? value.listen.trim() : "";
  if (!listen) {
    return null;
  }
  return {
    listen,
    useTls: value.useTls === true,
  };
}

function readConfiguredLocalDaemonOverride(): string | null {
  const value = process.env.EXPO_PUBLIC_LOCAL_DAEMON?.trim();
  return value && value.length > 0 ? value : null;
}

export function hasConfiguredLocalDaemonOverride(): boolean {
  return readConfiguredLocalDaemonOverride() !== null;
}

function isPlaceholderServerId(serverId: string): boolean {
  return serverId.startsWith("local:");
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function rekeyMap<V>(map: Map<string, V>, oldKey: string, newKey: string): void {
  const value = map.get(oldKey);
  if (value === undefined) {
    return;
  }
  map.delete(oldKey);
  map.set(newKey, value);
}

interface AgentDirectoryRefreshInput {
  serverId: string;
  filter?: FetchAgentsOptions["filter"];
  subscribe?: FetchAgentsOptions["subscribe"];
  page?: FetchAgentsOptions["page"];
}

export class HostRuntimeStore {
  private controllers = new Map<string, HostRuntimeController>();
  private hostObservations = new Map<
    string,
    { client: DaemonClient; observation: OwnedSubscription<HostDirectory>; unsubscribe: () => void }
  >();
  private fleetDirectoryDemand = new Map<string, () => void>();
  private serverListeners = new Map<string, Set<() => void>>();
  private agentStoppedRunningListeners = new Map<string, Set<(agentId: string) => void>>();
  private globalListeners = new Set<() => void>();
  private hostListListeners = new Set<() => void>();
  private version = 0;
  private hostListVersion = 0;
  private hostRegistryLoaded = false;
  private hosts: HostProfile[] = [];
  private unreadableHosts: UnreadableHostEntries = { hosts: [], connectionsByServerId: new Map() };
  // Memoized display view of `hosts` with duplicate labels disambiguated. Keyed
  // on the raw `hosts` reference so `getHosts()` returns a stable array (required
  // by useSyncExternalStore) and only recomputes when the host list changes.
  private hostsDisplaySource: HostProfile[] | null = null;
  private hostsDisplay: HostProfile[] = [];
  // The tailnet mode the memoized display list was computed for. REQ 2 hides
  // tailnet-only hosts while the tailnet is off, so the memo must recompute
  // when the mode changes even if the raw `hosts` reference did not.
  private hostsDisplayMode: TailnetMode | null = null;
  private hostAppearanceMutationTail: Promise<void> = Promise.resolve();
  private hostRegistryStatus: HostRegistryStatus = "loading";
  private deps: HostRuntimeControllerDeps;
  private lastConnectionStatusByServer = new Map<string, HostRuntimeConnectionStatus>();
  private connectionStatusStartedAtByServer = new Map<string, number>();
  private directorySyncByServer = new Map<string, DirectorySync>();
  private timelineReplicaByServer = new Map<string, TimelineReplica>();
  private configuredOverrideBootstrapInFlight: Promise<void> | null = null;
  private bootPromise: Promise<void> | null = null;
  private registryLoad: Promise<void> | null = null;
  private readonly hostConfirmations = new HostConfirmations();
  private tailnetMode: TailnetMode | null = null;
  private tailnetModeUnsubscribe: (() => void) | null = null;
  private storage: HostRuntimeStorage;
  private replicaCache: ReplicaCache;
  // REQ 3: the persisted set of hosts that were failing to connect, so the app
  // can re-notify on the next launch. Kept in memory and mirrored to storage.
  private timingOutHosts: TimingOutHostEntry[] = [];
  private lastTimingOutKindByServer = new Map<string, TimingOutHostKind | null>();
  // Removed host profiles, kept so a later re-login to the same daemon restores
  // the host's saved label/appearance/connections (see host-backups.ts).
  private hostBackups: HostProfile[] = [];
  // Listeners notified when a host transitions online, so the app layer can run
  // reverse migration if that host previously had data migrated away from it.
  private sourceHostReconnectListeners = new Set<(serverId: string) => void>();
  private readonly revokePushNotifications: typeof revokePushNotifications;

  constructor(input?: {
    deps?: HostRuntimeControllerDeps;
    storage?: HostRuntimeStorage;
    replicaRowStore?: ReplicaRowStore;
    revokePushNotifications?: typeof revokePushNotifications;
  }) {
    this.deps = input?.deps ?? createDefaultDeps((serverId) => this.getClient(serverId));
    this.storage = input?.storage ?? AsyncStorage;
    this.replicaCache = new ReplicaCache(input?.replicaRowStore ?? createReplicaRowStore());
    this.revokePushNotifications = input?.revokePushNotifications ?? revokePushNotifications;
  }

  // --- Host registry ---

  getHosts(): HostProfile[] {
    if (this.hostsDisplaySource !== this.hosts || this.hostsDisplayMode !== this.tailnetMode) {
      // REQ 2: with the tailnet off, a host reachable ONLY over the tailnet
      // cannot be connected to, so hide it. Tailnet mode and the unpaired
      // `null` state keep every host visible.
      const visible =
        this.tailnetMode === "off"
          ? this.hosts.filter((host) => hostHasLocalConnection(host))
          : this.hosts;
      this.hostsDisplay = disambiguateHostLabels(visible);
      this.hostsDisplaySource = this.hosts;
      this.hostsDisplayMode = this.tailnetMode;
    }
    return this.hostsDisplay;
  }

  // --- Timing-out hosts persistence (REQ 3) ---

  /** The hosts that were failing to connect as of the last persisted update. */
  getPersistedTimingOutHosts(): TimingOutHostEntry[] {
    return this.timingOutHosts;
  }

  private async loadTimingOutHosts(): Promise<void> {
    try {
      const raw = await this.storage.getItem(TIMING_OUT_HOSTS_STORAGE_KEY);
      this.timingOutHosts = parseTimingOutHosts(raw);
      for (const entry of this.timingOutHosts) {
        this.lastTimingOutKindByServer.set(entry.serverId, entry.kind);
      }
    } catch {
      this.timingOutHosts = [];
    }
  }

  private persistTimingOutHosts(): void {
    void this.storage
      .setItem(TIMING_OUT_HOSTS_STORAGE_KEY, serializeTimingOutHosts(this.timingOutHosts))
      .catch((error) => console.error("[HostRuntime] Failed to persist timing-out hosts", error));
  }

  // --- Host profile backup / restore across re-login ---

  private async loadHostBackups(): Promise<void> {
    try {
      this.hostBackups = parseHostBackups(await this.storage.getItem(HOST_BACKUP_STORAGE_KEY));
    } catch {
      this.hostBackups = [];
    }
  }

  private persistHostBackups(): void {
    void this.storage
      .setItem(HOST_BACKUP_STORAGE_KEY, serializeHostBackups(this.hostBackups))
      .catch((error) => console.error("[HostRuntime] Failed to persist host backups", error));
  }

  /** Remember a removed host so re-login to the same daemon restores its profile. */
  private backupRemovedHost(removed: HostProfile): void {
    this.hostBackups = addHostBackup(this.hostBackups, removed);
    this.persistHostBackups();
  }

  /** If a fresh host matches a backup, restore its saved label/appearance/connections. */
  private applyHostBackup(profiles: HostProfile[], serverId: string): HostProfile[] {
    const { backup, remaining } = takeHostBackup(this.hostBackups, serverId);
    if (!backup) return profiles;
    this.hostBackups = remaining;
    this.persistHostBackups();
    return profiles.map((profile) =>
      profile.serverId === serverId ? restoreHostProfile(profile, backup) : profile,
    );
  }

  /**
   * REQ 3: update the persisted timing-out set as a host enters or leaves the
   * failing state. A tailnet host counts as timing out when its connection is in
   * "error"; a local host counts when it has exhausted its retries.
   */
  private trackTimingOutHost(serverId: string, snapshot: HostRuntimeSnapshot): void {
    const host = this.hosts.find((entry) => entry.serverId === serverId);
    if (!host) {
      return;
    }
    const isTailnet = !hostHasLocalConnection(host);
    let kind: TimingOutHostKind | null = null;
    if (isTailnet) {
      kind = snapshot.connectionStatus === "error" ? "tailnet" : null;
    } else {
      kind = snapshot.localRetriesExhausted ? "local" : null;
    }

    if (this.lastTimingOutKindByServer.get(serverId) === kind) {
      return;
    }
    this.lastTimingOutKindByServer.set(serverId, kind);

    const next = kind
      ? upsertTimingOutHost(this.timingOutHosts, {
          serverId,
          label: host.label,
          kind,
          updatedAt: Date.now(),
        })
      : removeTimingOutHost(this.timingOutHosts, serverId);
    if (next === this.timingOutHosts) {
      return;
    }
    this.timingOutHosts = next;
    this.persistTimingOutHosts();
  }

  getHostRegistryStatus(): HostRegistryStatus {
    return this.hostRegistryStatus;
  }

  subscribeHostList(listener: () => void): () => void {
    this.hostListListeners.add(listener);
    return () => {
      this.hostListListeners.delete(listener);
    };
  }

  getHostListVersion(): number {
    return this.hostListVersion;
  }

  isHostRegistryLoaded(): boolean {
    return this.hostRegistryLoaded;
  }

  boot(): Promise<void> {
    if (!this.bootPromise) {
      this.bootPromise = this.runBoot();
    }
    return this.bootPromise;
  }

  private async runBoot(): Promise<void> {
    this.tailnetMode = await getTailnetMode();
    this.tailnetModeUnsubscribe?.();
    this.tailnetModeUnsubscribe = subscribeTailnetMode(() => {
      void getTailnetMode().then((nextMode) => {
        if (nextMode !== this.tailnetMode) {
          this.tailnetMode = nextMode;
          for (const controller of this.controllers.values()) {
            controller.setTailnetMode(nextMode);
          }
          this.emitHostList();
        }
        return undefined;
      });
    });
    const override = readConfiguredLocalDaemonOverride();
    if (shouldUseDesktopDaemon()) {
      // The Local connection to the bundled daemon signs its hello (ADR-0010):
      // load which daemons are ours and the desktop device key before the
      // first controller dials.
      await loadDesktopSignedLocalHosts();
      await prepareRelayDeviceSigning().catch(() => undefined);
    }
    await this.loadTimingOutHosts();
    await this.loadHostBackups();
    await this.loadRegistry();

    let isE2E: string | null = null;
    try {
      isE2E = await this.storage.getItem(E2E_STORAGE_KEY);
    } catch {
      return;
    }
    if (isE2E) {
      return;
    }

    // Only a device with the tailnet off may run the legacy localhost
    // bootstrap. An unpaired phone (`null`) must not touch localhost, and the
    // desktop registers its bundled daemon through the daemon start service.
    if (shouldUseDesktopDaemon() || this.tailnetMode !== "off") {
      return;
    }

    const initialHint = this.deps.readInitialConnectionHint
      ? this.deps.readInitialConnectionHint()
      : readInitialDaemonConnectionHint();
    if (initialHint) {
      const bootstrapped = await this.bootstrapInitialConnectionHint(initialHint);
      if (bootstrapped) {
        return;
      }
    }

    if (override) {
      this.bootstrapConfiguredOverride(override);
    } else {
      await this.bootstrapDefaultLocalhost();
    }
  }

  private loadRegistry(): Promise<void> {
    this.registryLoad ??= this.loadFromStorage().then(() => this.markHostRegistryLoaded());
    return this.registryLoad;
  }

  async confirmConnectionOffer(offer: ConnectionOffer, signal?: AbortSignal): Promise<boolean> {
    await this.loadRegistry();
    return this.hostConfirmations.confirmLink(offer, this.hosts, signal);
  }

  getPendingHostConfirmation(): HostConfirmationRequest | null {
    return this.hostConfirmations.getPending();
  }
  subscribeHostConfirmation(listener: () => void): () => void {
    return this.hostConfirmations.subscribe(listener);
  }
  answerHostConfirmation(id: number, approved: boolean): void {
    this.hostConfirmations.answer(id, approved);
  }

  private async loadFromStorage(): Promise<void> {
    let shouldPersistHosts = false;
    let profiles: HostProfile[] = [];
    try {
      const canonicalStored = await this.storage.getItem(REGISTRY_STORAGE_KEY);
      const legacyStored = canonicalStored
        ? null
        : await this.storage.getItem(LEGACY_REGISTRY_STORAGE_KEY);
      const stored = canonicalStored ?? legacyStored;
      if (!canonicalStored && legacyStored) {
        shouldPersistHosts = true;
      }
      if (stored) {
        const parsed = JSON.parse(stored) as unknown;
        if (Array.isArray(parsed)) {
          const registry = readHostRegistry(parsed);
          this.unreadableHosts = registry.unreadable;
          const normalizedProfiles = registry.hosts;
          profiles = normalizedProfiles.filter((entry) => !isPlaceholderServerId(entry.serverId));
          if (profiles.length !== normalizedProfiles.length) {
            shouldPersistHosts = true;
          }
        }
      }
      this.hosts = profiles;
      this.replicaCache.setHosts(profiles.map((profile) => profile.serverId));
      this.syncHosts(profiles);
    } catch (error) {
      console.error("[HostRuntime] Failed to load host registry from storage", error);
    } finally {
      this.hostRegistryStatus = "ready";
      this.emitHostList();
      if (shouldPersistHosts) {
        void this.persistHosts().catch((error) =>
          console.error("[HostRuntime] Failed to persist host registry", error),
        );
      }
    }
  }

  private markHostRegistryLoaded(): void {
    if (this.hostRegistryLoaded) {
      return;
    }
    this.hostRegistryLoaded = true;
    this.emitHostList();
  }

  private async bootstrapDefaultLocalhost(): Promise<void> {
    const connection = connectionFromListen(LOCALHOST_FALLBACK_ENDPOINT);
    if (!connection || registryHasConnection(this.hosts, connection)) {
      return;
    }

    try {
      await this.probeAndUpsertConnection({
        connection,
        timeoutMs: DEFAULT_LOCALHOST_BOOTSTRAP_TIMEOUT_MS,
      });
    } catch (error) {
      console.warn("[HostRuntime] bootstrap probe failed", {
        endpoint: LOCALHOST_FALLBACK_ENDPOINT,
        error,
      });
    }
  }

  private bootstrapConfiguredOverride(endpoint: string): void {
    const connection = connectionFromListen(endpoint);
    if (!connection) {
      return;
    }
    if (registryHasConnection(this.hosts, connection)) {
      return;
    }
    if (this.configuredOverrideBootstrapInFlight) {
      return;
    }

    const bootstrap = this.runConfiguredOverrideBootstrap(endpoint, connection).finally(() => {
      if (this.configuredOverrideBootstrapInFlight === bootstrap) {
        this.configuredOverrideBootstrapInFlight = null;
      }
    });
    this.configuredOverrideBootstrapInFlight = bootstrap;
  }

  private async runConfiguredOverrideBootstrap(
    endpoint: string,
    connection: HostConnection,
  ): Promise<void> {
    let attempt = 0;
    while (!registryHasConnection(this.hosts, connection)) {
      attempt += 1;
      try {
        await this.probeAndUpsertConnection({
          connection,
          timeoutMs: DEFAULT_LOCALHOST_BOOTSTRAP_TIMEOUT_MS,
        });
        return;
      } catch (error) {
        if (attempt === 1 || attempt % 10 === 0) {
          console.warn("[HostRuntime] configured bootstrap probe failed", {
            endpoint,
            attempt,
            error,
          });
        }
        await delay(CONFIGURED_OVERRIDE_BOOTSTRAP_RETRY_MS);
      }
    }
  }

  private async bootstrapInitialConnectionHint(
    hint: InitialDaemonConnectionHint,
  ): Promise<boolean> {
    const connection = connectionFromListen(hint.listen);
    if (!connection) {
      return false;
    }
    const connectionWithHint: HostConnection =
      connection.type === "directTcp"
        ? { ...connection, useTls: hint.useTls ?? connection.useTls ?? false }
        : connection;
    if (registryHasConnection(this.hosts, connectionWithHint)) {
      return true;
    }

    try {
      await this.probeAndUpsertConnection({
        connection: connectionWithHint,
        timeoutMs: DEFAULT_LOCALHOST_BOOTSTRAP_TIMEOUT_MS,
      });
      return true;
    } catch (error) {
      console.warn("[HostRuntime] initial connection hint probe failed", {
        listen: hint.listen,
        useTls: hint.useTls,
        error,
      });
      return false;
    }
  }

  reconcileServerId(oldServerId: string, newServerId: string): void {
    if (oldServerId === newServerId) {
      return;
    }
    const controller = this.controllers.get(oldServerId);
    if (!controller) {
      return;
    }
    if (this.controllers.has(newServerId)) {
      return;
    }

    rekeyMap(this.controllers, oldServerId, newServerId);
    rekeyMap(this.lastConnectionStatusByServer, oldServerId, newServerId);
    rekeyMap(this.agentStoppedRunningListeners, oldServerId, newServerId);
    rekeyMap(this.connectionStatusStartedAtByServer, oldServerId, newServerId);
    this.replicaCache.reconcileServerId(oldServerId, newServerId);
    this.directorySyncByServer.get(oldServerId)?.dispose();
    this.directorySyncByServer.delete(oldServerId);
    this.timelineReplicaByServer.delete(oldServerId);
    const directory = new DirectorySync(
      newServerId,
      {
        onAgentStoppedRunning: (agentId) => this.onAgentStoppedRunning(newServerId, agentId),
        markAgentLoading: () => controller.markAgentDirectorySyncLoading(),
        markAgentReady: () => controller.markAgentDirectorySyncReady(),
        markAgentError: (error) => controller.markAgentDirectorySyncError(error),
      },
      this.replicaCache,
    );
    this.directorySyncByServer.set(newServerId, directory);
    this.timelineReplicaByServer.set(
      newServerId,
      createTimelineReplica({
        serverId: newServerId,
        storage: this.replicaCache,
        prepareAgent: (agentId) => directory.prepareAgentRoute(agentId),
      }),
    );
    controller.adoptReconciledServerId(newServerId);
    const snapshot = controller.getSnapshot();
    this.clearHostReplica(oldServerId);
    this.syncSessionReplica(newServerId, snapshot);
    directory.connectionChanged({
      client: snapshot.client,
      status: snapshot.connectionStatus === "online" ? "online" : "offline",
      source: {
        clientGeneration: snapshot.clientGeneration,
        connectionEpoch: snapshot.connectionEpoch,
      },
    });

    const listeners = this.serverListeners.get(oldServerId);
    if (listeners) {
      this.serverListeners.delete(oldServerId);
      const merged = this.serverListeners.get(newServerId) ?? new Set<() => void>();
      for (const listener of listeners) {
        merged.add(listener);
      }
      this.serverListeners.set(newServerId, merged);
    }

    this.hosts = this.hosts.map((host) =>
      host.serverId === oldServerId
        ? { ...host, serverId: newServerId, updatedAt: new Date().toISOString() }
        : host,
    );
    this.emitHostList();
    this.emit(newServerId);
    void this.persistHosts().catch((error) =>
      console.error("[HostRuntime] Failed to persist host registry", error),
    );
  }

  async upsertDirectConnection(input: {
    serverId: string;
    endpoint: string;
    useTls?: boolean;
    password?: string;
    label?: string;
    existingClient?: DaemonClient;
  }): Promise<HostProfile> {
    const endpoint = normalizeHostPort(input.endpoint);
    const password = input.password?.trim();
    return this.upsertHostConnection({
      serverId: input.serverId,
      label: input.label,
      connection: {
        id: `direct:${endpoint}`,
        type: "directTcp",
        endpoint,
        useTls: input.useTls ?? false,
        ...(password ? { password } : {}),
      },
      existingClient: input.existingClient,
    });
  }

  async probeAndUpsertConnection(input: {
    connection: HostConnection;
    label?: string;
    timeoutMs?: number;
  }): Promise<{ profile: HostProfile; serverId: string; hostname: string | null }> {
    const probeHost: HostProfile = {
      serverId: "",
      label: input.label ?? input.connection.id,
      appearance: defaultHostAppearance(),
      lifecycle: {},
      connections: [input.connection],
      preferredConnectionId: input.connection.id,
      createdAt: new Date(0).toISOString(),
      updatedAt: new Date(0).toISOString(),
    };
    const { client, serverId, hostname } = await this.deps.connectToDaemon({
      host: probeHost,
      connection: input.connection,
      ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
    });
    const profile = await this.upsertHostConnection({
      serverId,
      label: input.label ?? hostname ?? undefined,
      connection: input.connection,
      existingClient: client,
    });
    return { profile, serverId, hostname };
  }

  async probeAndUpsertDirectConnection(input: {
    endpoint: string;
    useTls?: boolean;
    password?: string;
    label?: string;
    keepRetrying?: boolean;
  }): Promise<{ profile: HostProfile; serverId: string; hostname: string | null }> {
    const endpoint = normalizeHostPort(input.endpoint);
    const password = input.password?.trim();
    const result = await this.probeAndUpsertConnection({
      label: input.label,
      connection: {
        id: `direct:${endpoint}`,
        type: "directTcp",
        endpoint,
        useTls: input.useTls ?? false,
        ...(password ? { password } : {}),
      },
    });
    // Guest tunnel connections must keep retrying on transient drops (idle/network) instead of
    // hitting the local-daemon retry cap. Exempt this host's controller from that cap.
    if (input.keepRetrying) this.controllers.get(result.serverId)?.setKeepRetryingDirect(true);
    return result;
  }

  async upsertTailnetConnection(input: {
    serverId: string;
    tailnetAddress: string;
    useTls?: boolean;
    daemonPublicKeyB64: string;
    pairingCode?: string;
    label?: string;
    /**
     * Added by the app on its own (the desktop's daemon reported its tailnet route), not by the
     * user. A connection the user removed stays removed (spec 15.12).
     */
    automatic?: boolean;
  }): Promise<HostProfile> {
    const tailnetAddress = normalizeHostPort(input.tailnetAddress);
    const useTls = input.useTls ?? false;
    const daemonPublicKeyB64 = input.daemonPublicKeyB64.trim();
    if (!daemonPublicKeyB64) {
      throw new Error("daemonPublicKeyB64 is required");
    }
    const explicitUseTls = input.useTls !== undefined;
    const connectionId = useTls ? `tailnet:wss:${tailnetAddress}` : `tailnet:${tailnetAddress}`;
    const existingHost = this.hosts.find((host) => host.serverId === input.serverId);
    if (input.automatic && existingHost && isHostConnectionRemoved(existingHost, connectionId)) {
      return existingHost;
    }
    return this.upsertHostConnection({
      serverId: input.serverId,
      label: input.label,
      connection: {
        id: connectionId,
        type: "tailnet",
        tailnetAddress,
        ...(explicitUseTls ? { useTls } : {}),
        daemonPublicKeyB64,
        ...(input.pairingCode ? { pairingCode: input.pairingCode } : {}),
      },
    });
  }

  async upsertConnectionFromOffer(
    offer: ConnectionOffer,
    label?: string,
    _pairingCode?: string,
  ): Promise<HostProfile> {
    const connections = connectionsFromOffer(offer);
    let next = this.hosts;
    for (const connection of connections) {
      next = upsertHostConnectionInProfiles({
        profiles: next,
        serverId: offer.serverId,
        label,
        connection,
      });
    }
    this.setHostsAndSync(next);
    await this.persistHosts();
    return next.find((host) => host.serverId === offer.serverId)!;
  }

  async upsertConnectionFromOfferUrl(
    offerUrlOrFragment: string,
    label?: string,
    pairingCode?: string,
  ): Promise<HostProfile | null> {
    const marker = "#offer=";
    const idx = offerUrlOrFragment.indexOf(marker);
    if (idx === -1) {
      throw new Error("Missing #offer= fragment");
    }
    const encoded = offerUrlOrFragment.slice(idx + marker.length).trim();
    if (!encoded) {
      throw new Error("Offer payload is empty");
    }
    const payload = decodeOfferFragmentPayload(encoded);
    const offer = ConnectionOfferSchema.parse(payload);
    if (!(await this.confirmConnectionOffer(offer))) return null;
    return this.upsertConnectionFromOffer(offer, label, pairingCode);
  }

  async upsertConnectionFromListen(input: {
    listenAddress: string;
    serverId: string;
    hostname: string | null;
  }): Promise<HostProfile> {
    const normalizedListenAddress = input.listenAddress.trim();
    const serverId = input.serverId.trim();
    const connection = connectionFromListen(normalizedListenAddress);
    if (!connection) {
      throw new Error(`Unsupported listen address: ${input.listenAddress}`);
    }
    if (!serverId) {
      throw new Error("Desktop daemon did not return a server id.");
    }
    return this.upsertHostConnection({
      serverId,
      label: input.hostname ?? undefined,
      connection,
    });
  }

  private async updateHost(
    serverId: string,
    apply: (host: HostProfile) => HostProfile,
  ): Promise<void> {
    const updatedAt = new Date().toISOString();
    const next = this.hosts.map((host) =>
      host.serverId === serverId ? { ...apply(host), updatedAt } : host,
    );
    this.setHostsAndSync(next);
    await this.persistHosts();
  }

  async renameHost(serverId: string, label: string): Promise<void> {
    await this.updateHost(serverId, (host) => ({ ...host, label }));
  }

  /**
   * Stores a daemon password change (Paseo #11892) on this host's Direct TCP routes, which then
   * reconnect with it. Relay, Tailscale and local socket/pipe routes never carry the password.
   * `null` or an empty password removes it.
   */
  async setHostDirectPassword(serverId: string, password: string | null): Promise<void> {
    await this.updateHost(serverId, (host) => ({
      ...host,
      connections: host.connections.map((connection) => {
        if (connection.type !== "directTcp") return connection;
        const { password: _previous, ...rest } = connection;
        return password ? { ...rest, password } : rest;
      }),
    }));
  }

  async setHostColor(serverId: string, color: HostColor): Promise<void> {
    await this.updateHostAppearance(serverId, (host) => ({
      ...host,
      appearance: { ...host.appearance, color },
    }));
  }

  async setHostIcon(serverId: string, icon: HostIcon | null): Promise<void> {
    await this.updateHostAppearance(serverId, (host) => {
      const { icon: _previousIcon, ...rest } = host.appearance;
      return {
        ...host,
        appearance: icon ? { ...rest, icon } : rest,
      };
    });
  }

  async setHostBadgeDisplay(serverId: string, badgeDisplay: HostBadgeDisplay): Promise<void> {
    await this.updateHostAppearance(serverId, (host) => ({
      ...host,
      appearance: { ...host.appearance, badgeDisplay },
    }));
  }

  refreshActiveLatencies(serverIds?: readonly string[]): void {
    const targets = serverIds ?? this.hosts.map((host) => host.serverId);
    for (const serverId of targets) {
      const controller = this.controllers.get(serverId);
      if (controller) {
        void controller.refreshActiveLatency();
      }
    }
  }

  private updateHostAppearance(
    serverId: string,
    apply: (host: HostProfile) => HostProfile,
  ): Promise<void> {
    const update = this.hostAppearanceMutationTail.then(() =>
      this.applyHostAppearance(serverId, apply),
    );
    this.hostAppearanceMutationTail = update.catch(() => undefined);
    return update;
  }

  private async applyHostAppearance(
    serverId: string,
    apply: (host: HostProfile) => HostProfile,
  ): Promise<void> {
    const updatedAt = new Date().toISOString();
    const next = this.hosts.map((host) =>
      host.serverId === serverId ? { ...apply(host), updatedAt } : host,
    );
    await this.persistHosts(next);
    this.setHostsAndSync(next);
  }

  async removeHost(serverId: string): Promise<void> {
    await this.revokePushNotifications({ client: this.getClient(serverId), serverId });
    // A removed host loses the plugin approvals this device gave it (ADR-0087).
    pluginExecutionApprovals.clearHost(serverId);
    this.unreadableHosts = forgetUnreadableHost(this.unreadableHosts, serverId);
    const removed = this.hosts.find((daemon) => daemon.serverId === serverId);
    if (removed) {
      this.backupRemovedHost(removed);
    }
    const remaining = this.hosts.filter((daemon) => daemon.serverId !== serverId);
    this.setHostsAndSync(remaining);
    await this.persistHosts();
  }

  /**
   * The host's "Enable Tailscale" switch was turned back on: its Tailscale connections may be
   * added automatically again (spec 15.12).
   */
  async allowRemovedTailnetConnections(serverId: string): Promise<void> {
    const host = this.hosts.find((candidate) => candidate.serverId === serverId);
    const removed = host?.removedConnectionIds ?? [];
    const kept = removed.filter((id) => !id.startsWith("tailnet:"));
    if (!host || kept.length === removed.length) return;
    const next = this.hosts.map((entry) => {
      if (entry.serverId !== serverId) return entry;
      const { removedConnectionIds: _removed, ...rest } = entry;
      return kept.length > 0 ? { ...rest, removedConnectionIds: kept } : rest;
    });
    this.setHostsAndSync(next);
    await this.persistHosts();
  }

  async removeConnection(serverId: string, connectionId: string): Promise<void> {
    const host = this.hosts.find((candidate) => candidate.serverId === serverId);
    if (host?.connections.length === 1 && host.connections[0]?.id === connectionId) {
      await this.removeHost(serverId);
      return;
    }
    const removedTailnet = host?.connections.some(
      (conn) => conn.id === connectionId && conn.type === "tailnet",
    );
    const now = new Date().toISOString();
    const next = this.hosts
      .map((daemon) => {
        if (daemon.serverId !== serverId) return daemon;
        const remaining = daemon.connections.filter((conn) => conn.id !== connectionId);
        if (remaining.length === 0) {
          // Removing the host's last connection drops the host — back it up so a
          // re-login to the same daemon restores its profile.
          this.backupRemovedHost(daemon);
          return null;
        }
        const preferred =
          daemon.preferredConnectionId === connectionId
            ? (remaining[0]?.id ?? null)
            : daemon.preferredConnectionId;
        // A Tailscale route the desktop re-adds on its own would come back on the next launch;
        // remember the removal so it sticks (spec 15.12).
        const removedConnectionIds =
          removedTailnet && !daemon.removedConnectionIds?.includes(connectionId)
            ? [...(daemon.removedConnectionIds ?? []), connectionId]
            : daemon.removedConnectionIds;
        return {
          ...daemon,
          connections: remaining,
          preferredConnectionId: preferred,
          ...(removedConnectionIds ? { removedConnectionIds } : {}),
          updatedAt: now,
        } satisfies HostProfile;
      })
      .filter((entry): entry is HostProfile => entry !== null);
    this.setHostsAndSync(next);
    await this.persistHosts();
  }

  private async upsertHostConnection(input: {
    serverId: string;
    label?: string;
    connection: HostConnection;
    existingClient?: DaemonClient;
  }): Promise<HostProfile> {
    const now = new Date().toISOString();
    const upserted = upsertHostConnectionInProfiles({
      profiles: this.hosts,
      serverId: input.serverId,
      label: input.label,
      connection: input.connection,
      now,
    });
    // Restore a backed-up profile for this daemon (label/appearance/connections)
    // when the user re-logs in after removing it.
    const next = this.applyHostBackup(upserted, input.serverId);
    this.setHostsAndSync(next, {
      initialConnectionByServerId: input.existingClient
        ? new Map([
            [
              input.serverId,
              {
                connectionId: input.connection.id,
                existingClient: input.existingClient,
              },
            ],
          ])
        : undefined,
    });
    void this.persistHosts().catch((error) =>
      console.error("[HostRuntime] Failed to persist host registry", error),
    );
    return next.find((daemon) => daemon.serverId === input.serverId) as HostProfile;
  }

  private setHostsAndSync(
    hosts: HostProfile[],
    options?: {
      initialConnectionByServerId?: Map<
        string,
        { connectionId: string; existingClient: DaemonClient }
      >;
    },
  ): void {
    this.hosts = hosts;
    this.syncHosts(hosts, options);
    this.emitHostList();
  }

  private async persistHosts(hosts = this.hosts): Promise<void> {
    await this.storage.setItem(
      REGISTRY_STORAGE_KEY,
      JSON.stringify(writeHostRegistry(hosts, this.unreadableHosts)),
    );
  }

  private emitHostList(): void {
    this.hostListVersion += 1;
    for (const listener of this.hostListListeners) {
      listener();
    }
  }

  syncHosts(
    hosts: HostProfile[],
    options?: {
      initialConnectionByServerId?: Map<
        string,
        { connectionId: string; existingClient: DaemonClient }
      >;
    },
  ): void {
    this.replicaCache.setHosts(hosts.map((host) => host.serverId));
    const nextIds = new Set(hosts.map((host) => host.serverId));
    for (const [serverId, controller] of this.controllers) {
      if (nextIds.has(serverId)) {
        continue;
      }
      this.hostObservations.get(serverId)?.unsubscribe();
      void this.hostObservations.get(serverId)?.observation.release();
      this.hostObservations.delete(serverId);
      this.fleetDirectoryDemand.get(serverId)?.();
      this.fleetDirectoryDemand.delete(serverId);
      this.controllers.delete(serverId);
      this.lastConnectionStatusByServer.delete(serverId);
      this.lastTimingOutKindByServer.delete(serverId);
      const prunedTimingOut = removeTimingOutHost(this.timingOutHosts, serverId);
      if (prunedTimingOut !== this.timingOutHosts) {
        this.timingOutHosts = prunedTimingOut;
        this.persistTimingOutHosts();
      }
      this.directorySyncByServer.get(serverId)?.dispose();
      this.directorySyncByServer.delete(serverId);
      this.timelineReplicaByServer.delete(serverId);
      this.clearHostReplica(serverId);
      void controller.stop();
      this.emit(serverId);
    }

    for (const host of hosts) {
      const initialConnection = options?.initialConnectionByServerId?.get(host.serverId);
      const existing = this.controllers.get(host.serverId);
      if (existing) {
        void existing.updateHost(host);
        if (initialConnection) {
          void existing.activateConnection(initialConnection).catch(() => {
            void initialConnection.existingClient.close().catch(() => undefined);
          });
        }
        continue;
      }
      const controller = new HostRuntimeController({
        host,
        deps: this.deps,
        tailnetMode: this.tailnetMode,
        onReconcileServerId: (oldId, newId) => this.reconcileServerId(oldId, newId),
      });
      this.controllers.set(host.serverId, controller);
      useSessionStore.getState().initializeSession(host.serverId, null);
      const directory = new DirectorySync(
        host.serverId,
        {
          onAgentStoppedRunning: (agentId) => this.onAgentStoppedRunning(host.serverId, agentId),
          markAgentLoading: () => controller.markAgentDirectorySyncLoading(),
          markAgentReady: () => controller.markAgentDirectorySyncReady(),
          markAgentError: (error) => controller.markAgentDirectorySyncError(error),
        },
        this.replicaCache,
      );
      this.directorySyncByServer.set(host.serverId, directory);
      this.timelineReplicaByServer.set(
        host.serverId,
        createTimelineReplica({
          serverId: host.serverId,
          storage: this.replicaCache,
          prepareAgent: (agentId) => directory.prepareAgentRoute(agentId),
        }),
      );
      // The last known projects, workspaces and agents come from the local cache, before and
      // without a connection, so an offline host still lists them (Paseo host-runtime.ts, #11348).
      void directory.restoreCachedDirectory().catch(() => undefined);
      controller.subscribe(() => {
        const snapshot = controller.getSnapshot();
        this.syncSessionReplica(snapshot.serverId, snapshot);
        this.trackTimingOutHost(snapshot.serverId, snapshot);
        this.syncHostDiscovery(snapshot.serverId);
        this.syncDirectoryConnection(snapshot.serverId);
        this.emit(snapshot.serverId);
      });
      void controller
        .start(
          initialConnection
            ? {
                initialConnection,
              }
            : {},
        )
        .catch((error) => {
          const message = error instanceof Error ? error.message : String(error);
          controller.markStartupError(message);
        });
      this.emit(host.serverId);
    }
  }

  private syncHostDiscovery(serverId: string): void {
    const client = this.getClient(serverId);
    const previous = this.hostObservations.get(serverId);
    if (previous?.client === client) return;
    previous?.unsubscribe();
    void previous?.observation.release();
    this.hostObservations.delete(serverId);
    const host = this.hosts.find((candidate) => candidate.serverId === serverId);
    if (
      !client?.isConnected ||
      !client.getLastServerInfoMessage()?.features?.connectedHosts ||
      host?.connections.some((connection) => connection.type === "routed")
    )
      return;
    for (const candidate of this.hosts) {
      if (candidate.connections.some((c) => c.type === "routed" && c.originServerId === serverId))
        this.getClient(candidate.serverId)?.ensureConnected();
    }
    const observation = client.observeHosts();
    // Only directories A delivered reach here (the list snapshot and `hosts.changed`); an offline A
    // or a failed request delivers none, so nothing is withdrawn on their account.
    const apply = (directory: HostDirectory) => {
      if (this.hostObservations.get(serverId)?.client !== client) return;
      const profiles = applyRoutedHostDirectory({
        profiles: this.hosts,
        originServerId: serverId,
        directory,
      });
      if (profiles === this.hosts) return;
      // A host that lost its last route leaves the list; the host layout then sends a user who was
      // looking at it to the same place as any other host that is no longer configured.
      this.setHostsAndSync(profiles);
      void this.persistHosts();
    };
    const unsubscribe = observation.subscribe({
      snapshot: apply,
      update: (message) => {
        if (message.type === "hosts.changed") apply(message.payload.directory);
      },
    });
    this.hostObservations.set(serverId, { client, observation, unsubscribe });
    void observation.ready.then(apply).catch(() => undefined);
  }

  private syncSessionReplica(serverId: string, snapshot: HostRuntimeSnapshot): void {
    if (!snapshot.client) {
      return;
    }
    const sessionStore = useSessionStore.getState();
    sessionStore.initializeSession(serverId, snapshot.client, snapshot.clientGeneration);
    sessionStore.updateSessionClient(serverId, snapshot.client, snapshot.clientGeneration);
    // A reconnect keeps the same client, so the daemon's handshake (a restart or upgrade can
    // change its version and features) only reaches the store here. The client clears it while
    // disconnected; keep the last known value until the next handshake.
    const serverInfo = snapshot.client.getLastServerInfoMessage();
    if (serverInfo) {
      sessionStore.updateSessionServerInfo(serverId, toDaemonServerInfo(serverInfo));
    }
  }

  private clearHostReplica(serverId: string): void {
    useSessionStore.getState().clearSession(serverId);
    useWorkspaceSetupStore.getState().clearServer(serverId);
  }

  private rememberAuthenticatedConnection(serverId: string, snapshot: HostRuntimeSnapshot): void {
    const info = snapshot.client?.getLastServerInfoMessage();
    if (info?.serverId !== serverId) return;
    let next = this.hosts;
    if (info.relay) {
      const connection = relayConnectionFromOffer({
        v: 3,
        serverId,
        daemonPublicKeyB64: info.relay.daemonPublicKeyB64,
        relay: info.relay,
      });
      next = upsertHostConnectionInProfiles({ profiles: next, serverId, connection });
    }
    const host = next.find((entry) => entry.serverId === serverId);
    if (!host) return;
    // Pairing only knows the host's ID. Until someone names the host, it takes the machine's name.
    const label = (host.label === serverId && info.hostname?.trim()) || host.label;
    if (
      host.lastConnectionId === snapshot.activeConnectionId &&
      host.label === label &&
      next === this.hosts
    )
      return;
    next = next.map((entry) =>
      entry.serverId === serverId
        ? { ...entry, label, lastConnectionId: snapshot.activeConnectionId }
        : entry,
    );
    this.setHostsAndSync(next);
    void this.persistHosts().catch((error) =>
      console.error("[HostRuntime] Failed to persist connection", error),
    );
  }

  async setPreferredConnection(serverId: string, connectionId: string): Promise<void> {
    const host = this.hosts.find((entry) => entry.serverId === serverId);
    if (!host?.connections.some((connection) => connection.id === connectionId))
      throw new Error("Connection not found");
    this.setHostsAndSync(
      this.hosts.map((entry) =>
        entry.serverId === serverId ? { ...entry, preferredConnectionId: connectionId } : entry,
      ),
    );
    await this.persistHosts();
  }

  private syncDirectoryConnection(serverId: string): void {
    const controller = this.controllers.get(serverId);
    if (!controller) {
      this.lastConnectionStatusByServer.delete(serverId);
      this.connectionStatusStartedAtByServer.delete(serverId);
      return;
    }
    const snapshot = controller.getSnapshot();
    const directory = this.directorySyncByServer.get(serverId);
    directory?.connectionChanged({
      client: snapshot.client,
      status: snapshot.connectionStatus === "online" ? "online" : "offline",
      source: {
        clientGeneration: snapshot.clientGeneration,
        connectionEpoch: snapshot.connectionEpoch,
      },
    });
    const previousStatus = this.lastConnectionStatusByServer.get(serverId);
    this.lastConnectionStatusByServer.set(serverId, snapshot.connectionStatus);
    const didTransitionOnline =
      snapshot.connectionStatus === "online" && previousStatus !== "online";
    if (didTransitionOnline) {
      this.rememberAuthenticatedConnection(serverId, snapshot);
      useSessionStore.getState().bumpHistorySyncGeneration(serverId);
      for (const child of this.controllers.values()) void child.reconnectVia(serverId);
      // Checkout git data is push-driven; pushes emitted while disconnected are gone for
      // good (the daemon dedupes by snapshot fingerprint). Mark the caches stale so active
      // queries refetch now and evicted ones on their next mount.
      void invalidateCheckoutGitQueriesForServer(queryClient, serverId);
      invalidateServerDataQueriesAfterReconnect({ queryClient, serverId });
      void queryClient.invalidateQueries({ queryKey: schedulesQueryBaseKey });
      // A reconnecting host may be the source of a previous migration; let the app
      // layer offer to reverse it now that the source is reachable again.
      this.notifySourceHostReconnected(serverId);
    }
  }

  getSnapshot(serverId: string): HostRuntimeSnapshot | null {
    return this.controllers.get(serverId)?.getSnapshot() ?? null;
  }

  getVersion(): number {
    return this.version;
  }

  getClient(serverId: string): DaemonClient | null {
    return this.controllers.get(serverId)?.getClient() ?? null;
  }

  /** Human label for a host, or null when the host is not registered. */
  getHostLabel(serverId: string): string | null {
    return this.hosts.find((host) => host.serverId === serverId)?.label ?? null;
  }

  /**
   * Subscribe to be notified when a host comes (back) online. The app layer wires
   * this to reverse migration: if the reconnecting host previously had data
   * migrated away from it, export those agents from the current host and import
   * them back (with a user confirm). See host-migration-service.
   */
  subscribeSourceHostReconnect(listener: (serverId: string) => void): () => void {
    this.sourceHostReconnectListeners.add(listener);
    return () => {
      this.sourceHostReconnectListeners.delete(listener);
    };
  }

  /** Re-key the offline replica cache after a migration (see host-migration-service). */
  remapReplicaCacheAgentIds(serverId: string, idMap: Record<string, string>): Promise<void> {
    return this.replicaCache.remapAgentIds(serverId, idMap);
  }

  private notifySourceHostReconnected(serverId: string): void {
    for (const listener of this.sourceHostReconnectListeners) {
      try {
        listener(serverId);
      } catch (error) {
        console.error("[HostRuntime] source-host reconnect listener failed", {
          serverId,
          error: toErrorMessage(error),
        });
      }
    }
  }

  setPendingPairingRequest(serverId: string, request: PendingPairingRequest): void {
    this.controllers.get(serverId)?.setPendingPairingRequest(request);
  }

  clearPendingPairingRequest(serverId: string): void {
    this.controllers.get(serverId)?.clearPendingPairingRequest();
  }

  completePendingPairingRequest(
    serverId: string,
    completion: Parameters<HostRuntimeController["completePendingPairingRequest"]>[0],
  ): void {
    this.controllers.get(serverId)?.completePendingPairingRequest(completion);
  }

  cancelPendingPairingRequest(serverId: string, requestId: string): void {
    this.controllers.get(serverId)?.cancelPendingPairingRequest(requestId);
  }

  subscribe(serverId: string, listener: () => void): () => void {
    const existing = this.serverListeners.get(serverId) ?? new Set<() => void>();
    existing.add(listener);
    this.serverListeners.set(serverId, existing);
    return () => {
      const set = this.serverListeners.get(serverId);
      if (!set) {
        return;
      }
      set.delete(listener);
      if (set.size === 0) {
        this.serverListeners.delete(serverId);
      }
    };
  }

  subscribeAgentStoppedRunning(serverId: string, listener: (agentId: string) => void): () => void {
    const listeners = this.agentStoppedRunningListeners.get(serverId) ?? new Set();
    listeners.add(listener);
    this.agentStoppedRunningListeners.set(serverId, listeners);
    return () => {
      const current = this.agentStoppedRunningListeners.get(serverId);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) this.agentStoppedRunningListeners.delete(serverId);
    };
  }

  subscribeAll(listener: () => void): () => void {
    this.globalListeners.add(listener);
    return () => {
      this.globalListeners.delete(listener);
    };
  }

  getEarliestOnlineHostServerId(): string | null {
    let earliestServerId: string | null = null;
    let earliestOnlineAt: string | null = null;
    for (const host of this.hosts) {
      const snapshot = this.getSnapshot(host.serverId);
      if (!isHostRuntimeConnected(snapshot) || !snapshot?.lastOnlineAt) continue;
      if (!earliestOnlineAt || snapshot.lastOnlineAt < earliestOnlineAt) {
        earliestOnlineAt = snapshot.lastOnlineAt;
        earliestServerId = host.serverId;
      }
    }
    return earliestServerId;
  }

  ensureConnectedAll(): void {
    for (const controller of this.controllers.values()) {
      controller.ensureConnected();
    }
  }

  revalidateConnectedAll(): void {
    for (const controller of this.controllers.values()) {
      controller.revalidateConnection();
    }
  }

  /**
   * Recreate a host's client for the given connection (spec 05.7.4): used
   * after the native Tailscale revive reports a loopback address different
   * from the one the client was built with, because a DaemonClient keeps the
   * URL it was constructed with. Reuses activateConnection — the same path
   * the probe cycle uses to build clients.
   */
  async rebuildTailnetClient(serverId: string, connectionId: string): Promise<void> {
    await this.controllers.get(serverId)?.activateConnection({ connectionId });
  }

  /**
   * Clear a local host's exhausted-retry state and resume auto-retrying (REQ 4).
   * Used when the user explicitly retries a local host that gave up.
   */
  resetLocalRetries(serverId: string): void {
    this.controllers.get(serverId)?.resetLocalRetries();
  }

  runProbeCycleNow(serverId?: string): Promise<void> {
    if (serverId) {
      return this.controllers.get(serverId)?.runProbeCycleNow() ?? Promise.resolve();
    }
    return Promise.all(
      Array.from(this.controllers.values(), (controller) => controller.runProbeCycleNow()),
    ).then(() => undefined);
  }

  async refreshAgentDirectory(
    input: AgentDirectoryRefreshInput,
  ): Promise<RefreshAgentDirectoryResult> {
    const directory = this.directorySyncByServer.get(input.serverId);
    if (!directory) throw new Error(`Unknown host runtime for serverId ${input.serverId}`);
    return directory.refreshAgents(input);
  }

  async refreshWorkspaceDirectory(input: { serverId: string; subscribe?: boolean }): Promise<void> {
    const directory = this.directorySyncByServer.get(input.serverId);
    if (!directory) throw new Error(`Unknown host runtime for serverId ${input.serverId}`);
    await directory.refreshWorkspaces({ subscribe: input.subscribe });
  }

  async refreshAllAgentDirectories(input?: { serverIds?: string[] }): Promise<void> {
    await Promise.all(
      (input?.serverIds ?? this.hosts.map((host) => host.serverId)).map((serverId) =>
        this.refreshAgentDirectory({ serverId }),
      ),
    );
  }

  async refreshDirectories(serverId: string): Promise<void> {
    const directory = this.directorySyncByServer.get(serverId);
    if (!directory) throw new Error(`Unknown host runtime for serverId ${serverId}`);
    await directory.refreshDemand();
  }

  acquireDirectoryDemand(serverId: string): () => void {
    const directory = this.directorySyncByServer.get(serverId);
    if (!directory) return () => undefined;
    const source = {};
    directory.setDemand(source, true);
    return () => directory.setDemand(source, false);
  }

  async prepareAgentRoute(serverId: string, agentId: string): Promise<void> {
    const directory = this.directorySyncByServer.get(serverId);
    if (!directory) throw new Error(`Unknown host runtime for serverId ${serverId}`);
    await directory.prepareAgentRoute(agentId);
  }

  async prepareWorkspaceRoute(serverId: string, workspaceId: string): Promise<void> {
    const directory = this.directorySyncByServer.get(serverId);
    if (!directory) throw new Error(`Unknown host runtime for serverId ${serverId}`);
    await directory.prepareWorkspaceRoute(workspaceId);
  }

  async prepareAgentTimeline(serverId: string, agentId: string): Promise<void> {
    const replica = this.timelineReplicaByServer.get(serverId);
    if (!replica) throw new Error(`Unknown host runtime for serverId ${serverId}`);
    await replica.prepare(agentId);
  }

  fetchAgentTimeline(
    serverId: string,
    agentId: string,
    request: Parameters<DaemonClient["fetchAgentTimeline"]>[1],
  ): Promise<Awaited<ReturnType<DaemonClient["fetchAgentTimeline"]>>> {
    const directory = this.directorySyncByServer.get(serverId);
    if (!directory) throw new Error(`Unknown host runtime for serverId ${serverId}`);
    return directory.fetchTimeline(agentId, request);
  }

  createViewedTimelineOwner(
    serverId: string,
    ports: ViewedTimelineOwnerPorts,
  ): ViewedTimelineOwner {
    const directory = this.directorySyncByServer.get(serverId);
    if (!directory) throw new Error(`Unknown host runtime for serverId ${serverId}`);
    const replica = this.timelineReplicaByServer.get(serverId);
    if (!replica) throw new Error(`Unknown host runtime for serverId ${serverId}`);
    return createViewedTimelineOwner({
      serverId,
      replica,
      replaceDemandedAgentIds: (agentIds) => directory.setAgentRouteDemand(agentIds),
      ports: {
        ...ports,
        setSubscription: async (agentIds, cursors) => {
          const keepAgents = directory.captureSubscribedAgents(agentIds);
          const answer = await ports.setSubscription(agentIds, cursors);
          if (answer?.agents) keepAgents(answer.agents);
          return answer;
        },
      },
    });
  }

  markAgentDirectorySyncLoading(serverId: string): void {
    this.controllers.get(serverId)?.markAgentDirectorySyncLoading();
  }

  markAgentDirectorySyncReady(serverId: string): void {
    this.controllers.get(serverId)?.markAgentDirectorySyncReady();
  }

  markAgentDirectorySyncError(serverId: string, error: string): void {
    this.controllers.get(serverId)?.markAgentDirectorySyncError(error);
  }

  markAgentDirectorySyncIdle(serverId: string): void {
    this.controllers.get(serverId)?.markAgentDirectorySyncIdle();
  }

  private emit(serverId: string): void {
    this.version += 1;
    const listeners = this.serverListeners.get(serverId);
    if (!listeners) {
      for (const listener of this.globalListeners) {
        listener();
      }
      return;
    }
    for (const listener of listeners) {
      listener();
    }
    for (const listener of this.globalListeners) {
      listener();
    }
  }

  private onAgentStoppedRunning(serverId: string, agentId: string): void {
    for (const listener of this.agentStoppedRunningListeners.get(serverId) ?? []) {
      listener(agentId);
    }
  }
}

let singletonHostRuntimeStore: HostRuntimeStore | null = null;
const HOST_RUNTIME_STORE_GLOBAL_KEY = "__jagentdeskHostRuntimeStore";

type HostRuntimeGlobal = typeof globalThis & {
  [HOST_RUNTIME_STORE_GLOBAL_KEY]?: HostRuntimeStore;
};

export function getHostRuntimeStore(): HostRuntimeStore {
  if (singletonHostRuntimeStore) {
    return singletonHostRuntimeStore;
  }

  const runtimeGlobal = globalThis as HostRuntimeGlobal;
  if (runtimeGlobal[HOST_RUNTIME_STORE_GLOBAL_KEY]) {
    singletonHostRuntimeStore = runtimeGlobal[HOST_RUNTIME_STORE_GLOBAL_KEY] ?? null;
    if (singletonHostRuntimeStore) {
      return singletonHostRuntimeStore;
    }
  }

  singletonHostRuntimeStore = new HostRuntimeStore();
  runtimeGlobal[HOST_RUNTIME_STORE_GLOBAL_KEY] = singletonHostRuntimeStore;
  return singletonHostRuntimeStore;
}

export function useHostRuntimeSnapshot(serverId: string): HostRuntimeSnapshot | null {
  const store = getHostRuntimeStore();
  return useSyncExternalStore(
    (onStoreChange) => store.subscribe(serverId, onStoreChange),
    () => store.getSnapshot(serverId),
    () => store.getSnapshot(serverId),
  );
}

export function useHostRuntimeClient(serverId: string): DaemonClient | null {
  const store = getHostRuntimeStore();
  return useSyncExternalStore(
    (onStoreChange) => store.subscribe(serverId, onStoreChange),
    () => store.getSnapshot(serverId)?.client ?? null,
    () => store.getSnapshot(serverId)?.client ?? null,
  );
}

export function useHostRuntimeIsConnected(serverId: string): boolean {
  const store = getHostRuntimeStore();
  return useSyncExternalStore(
    (onStoreChange) => store.subscribe(serverId, onStoreChange),
    () => isHostRuntimeConnected(store.getSnapshot(serverId)),
    () => isHostRuntimeConnected(store.getSnapshot(serverId)),
  );
}

/** Whether this app reaches the host through another one (ADR-0095); such a session goes no further. */
export function useHostRuntimeIsRouted(serverId: string): boolean {
  const store = getHostRuntimeStore();
  const read = () => store.getSnapshot(serverId)?.activeConnection?.type === "routed";
  return useSyncExternalStore(
    (onStoreChange) => store.subscribe(serverId, onStoreChange),
    read,
    read,
  );
}

export function useHostRuntimeConnectionStatus(serverId: string): HostRuntimeConnectionStatus {
  const store = getHostRuntimeStore();
  return useSyncExternalStore(
    (onStoreChange) => store.subscribe(serverId, onStoreChange),
    () => store.getSnapshot(serverId)?.connectionStatus ?? "connecting",
    () => store.getSnapshot(serverId)?.connectionStatus ?? "connecting",
  );
}

export function useHostRuntimeConnectionStatuses(
  serverIds: readonly string[],
): ReadonlyMap<string, HostRuntimeConnectionStatus> {
  const store = getHostRuntimeStore();
  // The snapshot is the statuses themselves, joined into a string so React compares by
  // value. A version counter read only for reactivity is dropped by the React Compiler.
  const readStatuses = () =>
    serverIds
      .map((serverId) => store.getSnapshot(serverId)?.connectionStatus ?? "connecting")
      .join("\n");
  const statuses = useSyncExternalStore(
    (onStoreChange) => store.subscribeAll(onStoreChange),
    readStatuses,
    readStatuses,
  );

  return useMemo(() => {
    const values = statuses.split("\n") as HostRuntimeConnectionStatus[];
    return new Map(serverIds.map((serverId, index) => [serverId, values[index]]));
  }, [serverIds, statuses]);
}

export function useHostRuntimeLastError(serverId: string): string | null {
  const store = getHostRuntimeStore();
  return useSyncExternalStore(
    (onStoreChange) => store.subscribe(serverId, onStoreChange),
    () => store.getSnapshot(serverId)?.lastError ?? null,
    () => store.getSnapshot(serverId)?.lastError ?? null,
  );
}

export function useHostRuntimeAgentDirectoryStatus(
  serverId: string,
): HostRuntimeAgentDirectoryStatus {
  const store = getHostRuntimeStore();
  return useSyncExternalStore(
    (onStoreChange) => store.subscribe(serverId, onStoreChange),
    () => store.getSnapshot(serverId)?.agentDirectoryStatus ?? "idle",
    () => store.getSnapshot(serverId)?.agentDirectoryStatus ?? "idle",
  );
}

export function useHostRuntimeIsDirectoryLoading(serverId: string): boolean {
  const store = getHostRuntimeStore();
  return useSyncExternalStore(
    (onStoreChange) => store.subscribe(serverId, onStoreChange),
    () => isHostRuntimeDirectoryLoading(store.getSnapshot(serverId)),
    () => isHostRuntimeDirectoryLoading(store.getSnapshot(serverId)),
  );
}

export function useHosts(): HostProfile[] {
  const store = getHostRuntimeStore();
  return useSyncExternalStore(
    (onStoreChange) => store.subscribeHostList(onStoreChange),
    () => store.getHosts(),
    () => store.getHosts(),
  );
}

export function useHostRegistryStatus(): HostRegistryStatus {
  const store = getHostRuntimeStore();
  return useSyncExternalStore(
    (onStoreChange) => store.subscribeHostList(onStoreChange),
    () => store.getHostRegistryStatus(),
    () => store.getHostRegistryStatus(),
  );
}

export function useHostRegistryLoaded(): boolean {
  const store = getHostRuntimeStore();
  return useSyncExternalStore(
    (onStoreChange) => store.subscribeHostList(onStoreChange),
    () => store.isHostRegistryLoaded(),
    () => store.isHostRegistryLoaded(),
  );
}

export function useHostConfirmation() {
  const store = getHostRuntimeStore();
  const pending = useSyncExternalStore(
    (listener) => store.subscribeHostConfirmation(listener),
    () => store.getPendingHostConfirmation(),
    () => store.getPendingHostConfirmation(),
  );
  return useMemo(
    () => ({
      pending,
      answer: (approved: boolean) => {
        if (pending) store.answerHostConfirmation(pending.id, approved);
      },
    }),
    [pending, store],
  );
}

export interface HostMutations {
  upsertDirectConnection: (input: {
    serverId: string;
    endpoint: string;
    useTls?: boolean;
    password?: string;
    label?: string;
  }) => Promise<HostProfile>;
  probeAndUpsertDirectConnection: (input: {
    endpoint: string;
    useTls?: boolean;
    password?: string;
    label?: string;
    keepRetrying?: boolean;
  }) => Promise<{ profile: HostProfile; serverId: string; hostname: string | null }>;
  upsertTailnetConnection: (input: {
    serverId: string;
    tailnetAddress: string;
    useTls?: boolean;
    daemonPublicKeyB64: string;
    pairingCode?: string;
    label?: string;
  }) => Promise<HostProfile>;
  allowRemovedTailnetConnections: (serverId: string) => Promise<void>;
  upsertConnectionFromOffer: (
    offer: ConnectionOffer,
    label?: string,
    pairingCode?: string,
  ) => Promise<HostProfile>;
  upsertConnectionFromOfferUrl: (
    offerUrlOrFragment: string,
    label?: string,
    pairingCode?: string,
  ) => Promise<HostProfile | null>;
  renameHost: (serverId: string, label: string) => Promise<void>;
  setHostDirectPassword: (serverId: string, password: string | null) => Promise<void>;
  setHostColor: (serverId: string, color: HostColor) => Promise<void>;
  setHostIcon: (serverId: string, icon: HostIcon | null) => Promise<void>;
  setHostBadgeDisplay: (serverId: string, badgeDisplay: HostBadgeDisplay) => Promise<void>;
  removeHost: (serverId: string) => Promise<void>;
  setPreferredConnection: (serverId: string, connectionId: string) => Promise<void>;
  removeConnection: (serverId: string, connectionId: string) => Promise<void>;
}

export function useHostMutations(): HostMutations {
  const store = getHostRuntimeStore();
  return useMemo(
    () => ({
      upsertDirectConnection: (input) => store.upsertDirectConnection(input),
      probeAndUpsertDirectConnection: (input) => store.probeAndUpsertDirectConnection(input),
      upsertTailnetConnection: (input) => store.upsertTailnetConnection(input),
      allowRemovedTailnetConnections: (serverId) => store.allowRemovedTailnetConnections(serverId),
      upsertConnectionFromOffer: (offer, label, code) =>
        store.upsertConnectionFromOffer(offer, label, code),
      upsertConnectionFromOfferUrl: (url, label, code) =>
        store.upsertConnectionFromOfferUrl(url, label, code),
      renameHost: (serverId, label) => store.renameHost(serverId, label),
      setHostDirectPassword: (serverId, password) =>
        store.setHostDirectPassword(serverId, password),
      setHostColor: (serverId, color) => store.setHostColor(serverId, color),
      setHostIcon: (serverId, icon) => store.setHostIcon(serverId, icon),
      setHostBadgeDisplay: (serverId, badgeDisplay) =>
        store.setHostBadgeDisplay(serverId, badgeDisplay),
      removeHost: (serverId) => store.removeHost(serverId),
      setPreferredConnection: (serverId, connectionId) =>
        store.setPreferredConnection(serverId, connectionId),
      removeConnection: (serverId, connectionId) => store.removeConnection(serverId, connectionId),
    }),
    [store],
  );
}
