import { SasPairing } from "./pairing/sas.js";
import type { TunnelManager } from "./tunnels/index.js";
import type { HostDial } from "@jagentdesk/client/node";
import {
  ConnectedHosts,
  DaemonLinkEndpoint,
  VirtualHostSocket,
  type RemoteAgentCallsPort,
} from "./connected-hosts/index.js";
import { createToolHosts } from "./agent/host-operations/index.js";
import {
  buildConnectedClientsSnapshot,
  createConnectedClientsNotifier,
  type ConnectedClientIdentity,
  type ConnectedClientRecord,
} from "./connected-clients.js";
import type {
  DaemonClientsSnapshot,
  HelloClientInfo,
  WSClientType,
} from "@jagentdesk/protocol/daemon-clients";
import { OWNER_PERMISSIONS, type DaemonPermission } from "./authorization/index.js";
import type { BotsService } from "./bots/service.js";
import { WorkspaceSetupObservation } from "./workspace-setup-observation.js";
import { builtinPluginWireState } from "@jagentdesk/protocol/builtin-plugins";
import { CreationService } from "./creation/index.js";
import {
  FrameTransport,
  FrameTransportProtocolError,
  type FrameCodec,
} from "@jagentdesk/protocol/frame-transport";
import { createNodeDeflateRawCodec } from "@jagentdesk/protocol/node-frame-codec";
import { type WorkspaceRuntimeStore } from "./workspace-runtime-store/index.js";
import {
  createWorkspaceBaseBranchService,
  type WorkspaceBaseBranchService,
} from "./session/workspace-base-branch/service.js";
import { WebSocket, WebSocketServer } from "ws";
import { type IncomingMessage, type Server as HTTPServer } from "http";
import { join } from "path";
import { getCachedHostMachineKind } from "./host-machine-kind.js";
import { getHostName } from "./host-name.js";
import { randomUUID } from "node:crypto";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { type AgentManager, type AgentMetricsSnapshot } from "./agent/agent-manager.js";
import { type AgentStorage } from "./agent/agent-storage.js";
import { type DownloadTokenStore } from "./file-download/token-store.js";
import { type TerminalManager } from "../terminal/terminal-manager.js";
import pino from "pino";
import { type ProjectRegistry, type WorkspaceRegistry } from "./workspace-registry.js";
import { type ProjectUpdate } from "./workspace-reconciliation-service.js";
import { type FileBackedChatService } from "./chat/chat-service.js";
import { type LoopService } from "./loop-service.js";
import { type HostCapabilityService } from "./host-capabilities/service.js";
import { type HostToolInstaller } from "./host-tools/installer.js";
import { type HostCapabilities } from "@jagentdesk/protocol/host-capabilities";
import { type ClusterRegistry } from "./cluster/cluster-registry.js";
import { type DatabaseRegistry } from "./database/database-registry.js";
import { SshService } from "./ssh/ssh-service.js";
import { type CustomProviderService } from "./custom-providers/types.js";
import { type ScheduleService } from "./schedule/service.js";
import { type CreationSnapshot } from "@jagentdesk/protocol/messages";
import { type CheckoutDiffManager, type CheckoutDiffMetrics } from "./checkout-diff-manager.js";
import { type DaemonConfigStore, type MutableDaemonConfig } from "./daemon-config-store.js";
import {
  type ServerInfoStatusPayload,
  type SessionInboundMessage,
  type ScriptStatusUpdateMessage,
  type SessionOutboundMessage,
  type WorkspaceSetupSnapshot,
  type WSHelloMessage,
  type WSTunnelHelloMessage,
  type WSInboundMessage,
  WSInboundMessageSchema,
  type ServerCapabilityState,
  type ServerCapabilities,
  type WSOutboundMessage,
  wrapSessionMessage,
} from "./messages.js";
import { NetworkTunnelService } from "./network-tunnel/index.js";
import {
  asUint8Array,
  decodeBinaryFrame,
  HOST_ROUTE_OPCODE,
  PluginFrameOpcode,
} from "@jagentdesk/protocol/binary-frames/index";
import { type TerminalActivity } from "@jagentdesk/protocol/terminal-activity";
import { MAX_WEBSOCKET_MESSAGE_BYTES } from "@jagentdesk/protocol/websocket-message-limit";
import {
  safeParseSkippingUnknownVariants,
  type WirePath,
} from "@jagentdesk/protocol/validation/unknown-variants";
import { type HostnamesConfig, isHostnameAllowed } from "./hostnames.js";
import {
  Session,
  type SessionLifecycleIntent,
  type SessionOptions,
  type SessionRuntimeMetrics,
} from "./session.js";
import { type HubRelationshipManagement } from "./hub/relationship-controller.js";
import { type PairingCodeDetails, type PairingCodeManager } from "./pairing/pairing-code.js";
import { WorkspaceArchiveOperations } from "./workspace-archive-operations.js";
import { type HubExecutionAgents } from "./hub/daemon-executions.js";
import { type AgentProvider } from "./agent/agent-sdk-types.js";
import { ProviderSnapshotManager } from "./agent/provider-snapshot-manager.js";
import {
  type WorkspaceGitRuntimeSnapshot,
  type WorkspaceGitService,
  type WorkspaceGitServiceMetrics,
} from "./workspace-git-service.js";
import { type GitCommandRuntimeMetricsSnapshot } from "../utils/git-command-runtime-metrics.js";
import { snapshotGitCommandRuntimeMetrics } from "../utils/run-git-command.js";
import { type WorkspaceAutoName } from "./workspace-auto-name.js";
import { deriveProjectSlug } from "./workspace-git-metadata.js";
import {
  createPushNotifications,
  type PushNotifications,
  type PushNotificationSender,
} from "./push/index.js";
import { NotificationFeed, type NotificationFeedChange } from "./notification-feed/feed.js";
import { BrowserTabViewers } from "./browser-tools/tab-viewers.js";
import { HostStatsSampler } from "./host-stats/sampler.js";
import { createPlatformHostStatsSource } from "./host-stats/readers.js";
import { type ScriptHealthState } from "./script-health-monitor.js";
import { type ServiceProxySubsystem } from "./service-proxy.js";
import { type WorkspaceScriptRuntimeStore } from "./workspace-script-runtime-store.js";
import { type SpeechReadinessSnapshot, type SpeechService } from "./speech/speech-runtime.js";
import { type VoiceCallerContext, type VoiceSpeakHandler } from "./voice-types.js";
import {
  computeNotificationPlan,
  isPushEligibleAttentionReason,
  type ClientPresenceState,
  type NotificationPlan,
} from "./agent-attention-policy.js";
import {
  type AgentAttentionNotificationPayload,
  type AgentAttentionReason,
  type FailoverAttentionEvent,
  buildAgentAttentionNotificationPayload,
  buildFailoverAttentionNotificationPayload,
  findLatestPermissionRequest,
  legacyAttentionNotificationPayload,
  legacyAttentionReason,
} from "@jagentdesk/protocol/agent-attention-notification";
import { createGitHubService } from "../services/github-service.js";
import { type ForgeService } from "../services/forge-service.js";
import { extractWsBearerProtocol, extractWsBearerToken, type DaemonAuthConfig } from "./auth.js";
import { DaemonPasswordStore } from "./auth/daemon-password-store.js";
import {
  WebSocketRuntimeMetricsWindow,
  type WebSocketRuntimeCounters,
  type WebSocketRuntimeDiagnosticSnapshot,
} from "./websocket/runtime-metrics.js";
import { ProviderUsageService } from "../services/quota-fetcher/service.js";
import { getProcessMemoryDiagnostics, getProcessUptimeSeconds } from "./process-diagnostics.js";
import {
  CLIENT_SHUTDOWN_RPC_REASON,
  normalizeClientRestartRpcReason,
} from "./lifecycle-reasons.js";
import { CLIENT_CAPS } from "@jagentdesk/protocol/client-capabilities";
import {
  type BrowserAutomationExecuteResponse,
  type BrowserScreenshotRequest,
  type BrowserScreenshotResponse,
  type BrowserListRequest,
  type BrowserListResponse,
} from "@jagentdesk/protocol/browser-automation/rpc-schemas";
import {
  BrowserAutomationHostCapabilitySchema,
  type BrowserAutomationHostCapability,
} from "@jagentdesk/protocol/browser-automation/capabilities";
import { type BrowserToolsBroker } from "./browser-tools/broker.js";
import { type DaemonRuntimeConfig } from "./session/daemon/daemon-session.js";
import { type NonceChallengeManager } from "./pairing/nonce-challenge.js";
import { type PairedDeviceStore } from "./pairing/paired-devices.js";
import { verifySignedHello } from "./pairing/signed-hello.js";
import {
  APPLICATION_SOCKET_LEASE_CHECK_INTERVAL_MS,
  ApplicationSocketLease,
  MAX_PHYSICAL_SOCKET_BUFFERED_BYTES,
  outboundFrameByteLength,
  physicalSocketHasCapacity,
  sendBoundedPhysicalFrameAndWait,
  sendBoundedPhysicalFrame,
} from "./websocket/physical-socket.js";
import { stat } from "node:fs/promises";
import { MessageReceipts } from "./message-receipts/index.js";
import {
  createMemoryAgentMessageQueueStore,
  type AgentMessageQueueStore,
} from "./agent/agent-messages/index.js";
import { startsWithCommand, withMemoryBlock } from "./agent/memory-port.js";
import type { AgentPromptInput } from "./agent/agent-sdk-types.js";
import { createAgentQueueBackend, type AgentQueueBackend } from "./session/agent-queue-source.js";
import { configureDurableAgentMessages, getAgentMessageDelivery } from "./agent/agent-prompt.js";

type PluginRuntimePort = NonNullable<SessionOptions["pluginRuntime"]>;

const WS_CLOSE_DAEMON_AUTH_FAILED = 4401;
const WS_CLOSE_TRY_AGAIN_LATER = 1013;

/**
 * How a Direct WebSocket (the daemon's own /ws listener) passed the daemon password gate at
 * upgrade. Relay, Tailscale, plugin, hub and routed-host sockets never pass that gate (pairing
 * and host links authenticate them), so they carry no value and a password change leaves them.
 */
type DirectSocketAuth = "password" | "unprotected";
// Give clients intermediate messages that count as progress during large transfers.
const DIRECT_WEBSOCKET_FRAME_BYTES = 512 * 1024;

export interface ExternalSocketMetadata {
  transport: "tailnet" | "relay";
  tailnetNodeId?: string;
  externalSessionKey?: string;
  /** Routing id of the relay data socket (spec 35.2); relay transports only. */
  relayConnectionId?: string;
  /** Negotiated endpoint security for relay-carried sockets. */
  securityMode?: "legacy" | "protected";
  /**
   * The socket reached the loopback tailnet ingress straight from this machine (no bridge
   * token): the host's own desktop dialing its Tailscale route, not a tailnet peer.
   */
  localDial?: boolean;
}

/**
 * Dependencies for the tailnet pairing gate: the paired-device store, the
 * single-use nonce challenge manager, and the daemon's own public key (the
 * value clients prove knowledge of when registering a new device).
 */
export interface PairingServerDependencies {
  devices: PairedDeviceStore;
  challenges: NonceChallengeManager;
  daemonPublicKeyB64: string;
  pairingCodeManager?: PairingCodeManager;
  /**
   * When true, direct/loopback connections must also present a challenge-bound
   * signed hello from a paired device — the same gate applied to tailnet
   * (ADR-0010). Left off by default so a daemon that has not yet bootstrapped a
   * local trusted device (desktop owner key) is not locked out of local
   * control. Flipping this on requires every local client (CLI included) to be
   * a paired device.
   */
  requireSignedHelloForDirect?: boolean;
}

interface SocketDetachDetails {
  code?: number;
  reason?: unknown;
  error?: Error;
}

interface PendingConnection {
  connectionLogger: pino.Logger;
  helloTimeout: ReturnType<typeof setTimeout> | null;
  identity: WebSocketConnectionIdentity;
  /** Set for sockets that arrived on the Direct /ws listener; see `DirectSocketAuth`. */
  directAuth?: DirectSocketAuth;
  /** Challenge nonce issued to this socket when it attached over the tailnet. */
  challengeNonce?: string;
  pairingRequestId?: string;
  /** Created only after the mobile client has sent its pairing identity hint. */
  pairingCode?: PairingCodeDetails;
  /**
   * Session-share guest (ADR-0019): set when this socket arrived via the scoped ShareServer /ws
   * with a validated guest token. Its hello skips signed-hello/device pairing and yields a session
   * limited to `scopes` and confined to `agentId`.
   */
  guestGrant?: {
    agentId: string;
    scopes: readonly string[];
    workspaceCwd: string | null;
    onGuestActivity?: (text: string) => void;
  };
}

type PendingPairingRequestPayload = Extract<
  SessionOutboundMessage,
  { type: "pairing.device.requested" }
>["payload"];

interface WebSocketConnectionIdentity {
  connectionId: string;
  transport: "direct" | "tailnet" | "relay";
  peer: "loopback" | "local_ipc" | "external";
  /**
   * The socket is on this machine (local IPC, loopback, or a direct dial of the loopback
   * tailnet ingress). Decides who may sign the host in or out of Tailscale (spec 15.12).
   */
  localChannel: boolean;
  browserOrigin: boolean;
  host?: string;
  origin?: string;
  userAgent?: string;
  remoteAddress?: string;
  clientId?: string;
  sessionId?: string;
  appVersion?: string;
  deviceId?: string;
  tailnetNodeId?: string;
  relayConnectionId?: string;
  securityMode?: "legacy" | "protected";
}

interface WebSocketServerConfig {
  allowedOrigins: Set<string>;
  hostnames?: HostnamesConfig;
  daemonStatusRpc?: boolean;
}

type WebSocketRuntimeMetrics = SessionRuntimeMetrics & CheckoutDiffMetrics;

interface GitRuntimeMetrics {
  commands: GitCommandRuntimeMetricsSnapshot;
  workspaceService: WorkspaceGitServiceMetrics;
}

type WebSocketRuntimeDiagnosticPayload = WebSocketRuntimeDiagnosticSnapshot<
  WebSocketRuntimeMetrics,
  AgentMetricsSnapshot,
  GitRuntimeMetrics
>;

type WebSocketRuntimeMetricsLogPayload = Omit<WebSocketRuntimeDiagnosticPayload, "collectedAt">;

type TerminalAttentionReason = "finished" | "needs_input";

function resolveTerminalAttentionReason(input: {
  attentionReason?: TerminalActivity["attentionReason"];
  previousState: "working" | "idle" | "attention" | null;
  state: "working" | "idle" | "attention" | null;
}): TerminalAttentionReason | null {
  if (input.attentionReason === "finished") return "finished";
  if (input.attentionReason === "needs_input") return "needs_input";
  if (input.state === "attention") return "needs_input";
  if (input.previousState === "working" && input.state === "idle") return "finished";
  return null;
}

function terminalAttentionTitle(reason: TerminalAttentionReason): string {
  return reason === "needs_input" ? "Terminal needs input" : "Terminal finished";
}

function createFallbackWorkspaceGitSnapshot(cwd: string): WorkspaceGitRuntimeSnapshot {
  return {
    cwd,
    git: {
      isGit: false,
      repoRoot: null,
      mainRepoRoot: null,
      currentBranch: null,
      remoteUrl: null,
      isJAgentDeskOwnedWorktree: false,
      isDirty: null,
      baseRef: null,
      aheadBehind: null,
      upstreamRef: null,
      aheadOfOrigin: null,
      behindOfOrigin: null,
      upstreamState: "none",
      hasRemote: false,
      pullRemote: null,
      pushRemote: null,
      firstPushRemote: null,
      diffStat: null,
    },
    forge: {
      featuresEnabled: false,
      authState: "no_remote",
      pullRequest: null,
      error: null,
    },
  };
}

function createFallbackWorkspaceGitService(): WorkspaceGitService {
  return {
    registerWorkspace: () => ({
      unsubscribe: () => {},
    }),
    onSnapshotUpdated: () => ({
      unsubscribe: () => {},
    }),
    getCheckout: async (cwd: string) => ({
      cwd,
      isGit: false,
      currentBranch: null,
      remoteUrl: null,
      worktreeRoot: null,
      isJAgentDeskOwnedWorktree: false,
      mainRepoRoot: null,
    }),
    getSnapshot: async (cwd: string) => createFallbackWorkspaceGitSnapshot(cwd),
    resolveForge: async () => null,
    getCheckoutDiff: async () => ({ diff: "" }),
    validateBranchRef: async () => ({ kind: "not-found" }),
    hasLocalBranch: async () => false,
    suggestBranchesForCwd: async () => [],
    listStashes: async () => [],
    listWorktrees: async () => [],
    invalidateWorktrees: () => {},
    getProjectSlug: async (cwd: string) => {
      const snapshot = createFallbackWorkspaceGitSnapshot(cwd);
      return deriveProjectSlug(cwd, snapshot.git.isGit ? snapshot.git.remoteUrl : null);
    },
    resolveRepoRoot: async (cwd: string) => cwd,
    resolveDefaultBranch: async () => "main",
    resolveRepoRemoteUrl: async () => null,
    refresh: async () => {},
    requestWorkingTreeWatch: async () => ({
      repoRoot: null,
      unsubscribe: () => {},
    }),
    scheduleRefreshForCwd: () => {},
    onWorkspaceStateMayHaveChanged: () => {},
    invalidateForge: () => {},
    getMetrics: () => ({
      workspaceTargetCount: 0,
      workspaceListenerCount: 0,
      repositoryTargetCount: 0,
      repositoryWorkspaceLinkCount: 0,
      workingTreeWatchTargetCount: 0,
      workingTreeWatchListenerCount: 0,
      workspaceObservationSetupInFlightCount: 0,
      workingTreeWatchSetupInFlightCount: 0,
      workspaceRefreshInFlightCount: 0,
      workspaceRefreshQueuedCount: 0,
      workspaceRefreshAdmissionActiveCount: 0,
      workspaceRefreshAdmissionPendingCount: 0,
      workspaceObservationSetupAdmissionActiveCount: 0,
      workspaceObservationSetupAdmissionPendingCount: 0,
      fetchInFlightCount: 0,
      snapshotUpdatedListenerCount: 0,
      watcherErrorCallbackCount: 0,
      fileObserver: {
        activeObservationCount: 0,
        nativeHandleCount: 0,
        nativeTrackedFileCount: 0,
        pendingEventCount: 0,
        pendingReconciliationWorkCount: 0,
        pendingClassificationCount: 0,
        reconciliationInFlightCount: 0,
        reconciliationCount: 0,
        scopedReconciliationCount: 0,
        fullReconciliationCount: 0,
        reconciliationFailureCount: 0,
        observerFailureCount: 0,
        directoryLimitFailureCount: 0,
        nativeEventCount: 0,
        nativeChangeEventCount: 0,
        nativeRenameEventCount: 0,
        nativePathlessEventCount: 0,
        nativeClassificationCount: 0,
        nativeShallowScanCount: 0,
        lastReconciliationDurationMs: 0,
        maxReconciliationDurationMs: 0,
      },
    }),
    dispose: async () => {},
  };
}

function createNoopProjectRegistry(): ProjectRegistry {
  return {
    initialize: async () => {},
    existsOnDisk: async () => true,
    list: async () => [],
    get: async () => null,
    getOrCreateActiveByRoot: async (input) => ({
      projectId: "prj_noop",
      rootPath: input.rootPath,
      kind: input.kind,
      displayName: input.displayName,
      projectKey: input.projectKey ?? null,
      customName: null,
      customIconRevision: null,
      createdAt: input.timestamp,
      updatedAt: input.timestamp,
      archivedAt: null,
    }),
    upsert: async () => {},
    update: async () => null,
    archive: async () => {},
    remove: async () => {},
  };
}

function createNoopWorkspaceRegistry(): WorkspaceRegistry {
  return {
    initialize: async () => {},
    existsOnDisk: async () => true,
    list: async () => [],
    get: async () => null,
    update: async () => null,
    upsert: async () => {},
    archive: async () => false,
    remove: async () => {},
  };
}

function toServerCapabilityState(params: {
  state: SpeechReadinessSnapshot["dictation"];
  reason: string;
}): ServerCapabilityState {
  const { state, reason } = params;
  return {
    enabled: state.enabled,
    reason,
  };
}

function resolveCapabilityReason(params: {
  state: SpeechReadinessSnapshot["dictation"];
  readiness: SpeechReadinessSnapshot;
}): string {
  const { state, readiness } = params;
  if (state.available) {
    return "";
  }

  if (readiness.voiceFeature.reasonCode === "model_download_in_progress") {
    const baseMessage = readiness.voiceFeature.message.trim();
    if (baseMessage.includes("Try again in a few minutes")) {
      return baseMessage;
    }
    return `${baseMessage} Try again in a few minutes.`;
  }

  return state.message;
}

function buildServerCapabilities(params: {
  readiness: SpeechReadinessSnapshot | null;
  host?: HostCapabilities | null;
}): ServerCapabilities | undefined {
  const readiness = params.readiness;
  const host = params.host && Object.keys(params.host).length > 0 ? { host: params.host } : {};
  if (!readiness) {
    return Object.keys(host).length > 0 ? host : undefined;
  }
  return {
    ...host,
    voice: {
      dictation: toServerCapabilityState({
        state: readiness.dictation,
        reason: resolveCapabilityReason({
          state: readiness.dictation,
          readiness,
        }),
      }),
      voice: toServerCapabilityState({
        state: readiness.realtimeVoice,
        reason: resolveCapabilityReason({
          state: readiness.realtimeVoice,
          readiness,
        }),
      }),
    },
  };
}

function areServerCapabilitiesEqual(
  current: ServerCapabilities | undefined,
  next: ServerCapabilities | undefined,
): boolean {
  return JSON.stringify(current ?? null) === JSON.stringify(next ?? null);
}

function bufferFromWsData(data: Buffer | ArrayBuffer | Buffer[] | string): Buffer {
  if (typeof data === "string") return Buffer.from(data, "utf8");
  if (Array.isArray(data)) {
    return Buffer.concat(
      data.map((item) => (Buffer.isBuffer(item) ? item : Buffer.from(item as ArrayBuffer))),
    );
  }
  if (Buffer.isBuffer(data)) return data;
  return Buffer.from(data);
}

function getBrowserHostCapability(
  capabilities: Record<string, unknown> | null,
): BrowserAutomationHostCapability | null {
  const parsed = BrowserAutomationHostCapabilitySchema.safeParse(
    capabilities?.[CLIENT_CAPS.browserHost],
  );
  return parsed.success ? parsed.data : null;
}

export interface WebSocketLike {
  maxFrameBytes?: number;
  readyState: number;
  bufferedAmount?: number;
  send: (
    data: string | Uint8Array | ArrayBuffer,
    callback?: (error?: Error) => void,
  ) => void | Promise<void>;
  close: (code?: number, reason?: string) => void;
  terminate?: () => void;
  on: (event: "message" | "close" | "error", listener: (...args: unknown[]) => void) => void;
  once: (event: "close" | "error", listener: (...args: unknown[]) => void) => void;
}

interface TrustedSessionConnection {
  principalId?: string;
  kind: "trusted";
  session: Session;
  clientId: string;
  clientType: WSClientType;
  clientInfo: HelloClientInfo | null;
  connectedAt: string;
  appVersion: string | null;
  clientCapabilities: Record<string, unknown> | null;
  connectionLogger: pino.Logger;
  sockets: Set<WebSocketLike>;
  externalDisconnectCleanupTimeout: ReturnType<typeof setTimeout> | null;
  /** The Direct password gate this session's latest socket passed; null off the Direct listener. */
  directAuth: DirectSocketAuth | null;
}

interface HubConnection {
  kind: "hub";
  session: Session;
  daemonId: string;
  connectedAt: string;
  connectionLogger: pino.Logger;
  socket: WebSocketLike;
}

type SessionConnection = TrustedSessionConnection | HubConnection;

type TrustedLifecycleKey =
  | "clientId"
  | "appVersion"
  | "clientCapabilities"
  | "sockets"
  | "externalDisconnectCleanupTimeout";

type HubLifecycleOverlap = Extract<keyof HubConnection, TrustedLifecycleKey>;

const HUB_HAS_NO_TRUSTED_LIFECYCLE_STATE: HubLifecycleOverlap extends never ? true : never = true;

void HUB_HAS_NO_TRUSTED_LIFECYCLE_STATE;

interface BrowserToolsRegistration {
  capabilitySignature: string;
  unregister: () => void;
}

interface SocketSessionOptions {
  sourceId?: string;
  permissions?: readonly DaemonPermission[];
  clientId: string;
  appVersion: string | null;
  clientCapabilities: Record<string, unknown> | null;
  scopes: readonly string[];
  guestAgentId?: string | null;
  guestWorkspaceCwd?: string | null;
  onGuestActivity?: (text: string) => void;
  connectionLogger: pino.Logger;
  onMessage: (message: SessionOutboundMessage) => void;
  onMessageToSource?: (source: object, message: SessionOutboundMessage) => void | Promise<void>;
  onBinaryMessage?: (frame: Uint8Array) => void;
  onBinaryMessageToSource?: (source: object, frame: Uint8Array) => Promise<void>;
  getTransportBufferedAmount?: (source?: object) => number | null;
  onLifecycleIntent?: (intent: SessionLifecycleIntent) => void;
  hubExecutionAgents?: HubExecutionAgents;
  hubRelationships?: HubRelationshipManagement;
  getPasswordStatus?: SessionOptions["getPasswordStatus"];
  setDaemonPassword?: SessionOptions["setDaemonPassword"];
  /**
   * Whether the socket a request arrived on is on this machine. Asked per request, not fixed
   * per session: one session can hold a relay socket and a loopback socket at once (spec 15.12).
   */
  isLocalSource?: (source: object | undefined) => boolean;
}

interface ClosePhysicalSocketParams {
  ws: WebSocketLike;
  logMessage: string;
  logFields?: Record<string, unknown>;
}

const SLOW_REQUEST_THRESHOLD_MS = 500;

const EXTERNAL_SESSION_DISCONNECT_GRACE_MS = 90_000;

const HELLO_TIMEOUT_MS = 15_000;
// Leave time for the rest of daemon cleanup before the worker's shutdown deadline.
const SHUTDOWN_SOCKET_CLOSE_GRACE_MS = 1_000;

// A new tailnet device intentionally pauses before hello while its owner
// reads the code from the desktop and enters it on mobile. Keep that socket
// alive for the complete pairing-code lifetime instead of returning the
// misleading "Hello timeout" error after 15 seconds.
const TAILNET_PAIRING_HELLO_TIMEOUT_MS = 5 * 60 * 1000;

const WS_CLOSE_HELLO_TIMEOUT = 4001;

const WS_CLOSE_INVALID_HELLO = 4002;

const WS_CLOSE_INCOMPATIBLE_PROTOCOL = 4003;

const WS_CLOSE_PAIRING_CANCELLED = 4408;

const PAIRING_ALREADY_IN_PROGRESS_REASON = "Another device pairing is already in progress";

const WS_CLOSE_SERVER_SHUTDOWN = 1001;

const WS_PROTOCOL_VERSION = 1;

const WS_RUNTIME_METRICS_FLUSH_MS = 30_000;

export class MissingDaemonVersionError extends Error {
  constructor() {
    super("VoiceAssistantWebSocketServer requires a non-empty daemonVersion.");
    this.name = "MissingDaemonVersionError";
  }
}

interface RequiredWebSocketServices {
  chatService: FileBackedChatService;
  loopService: LoopService;
  scheduleService: ScheduleService;
  checkoutDiffManager: CheckoutDiffManager;
}

function requireWebSocketServices(params: {
  chatService?: FileBackedChatService;
  loopService?: LoopService;
  scheduleService?: ScheduleService;
  checkoutDiffManager?: CheckoutDiffManager;
}): RequiredWebSocketServices {
  const { chatService, loopService, scheduleService, checkoutDiffManager } = params;
  if (!chatService) {
    throw new Error("VoiceAssistantWebSocketServer requires a chat service.");
  }
  if (!loopService) {
    throw new Error("VoiceAssistantWebSocketServer requires a loop service.");
  }
  if (!scheduleService) {
    throw new Error("VoiceAssistantWebSocketServer requires a schedule service.");
  }
  if (!checkoutDiffManager) {
    throw new Error("VoiceAssistantWebSocketServer requires a checkout diff manager.");
  }
  return { chatService, loopService, scheduleService, checkoutDiffManager };
}

/**
 * WebSocket server that only accepts sockets + parses/forwards messages to the session layer.
 */
// Tests construct the server without a daemon SSH service: fall back to an in-memory one.
function sshServiceOrInMemory(service: SshService | null | undefined): SshService {
  return service ?? new SshService();
}

export class VoiceAssistantWebSocketServer {
  private readonly hostLinks = new Map<WebSocketLike, DaemonLinkEndpoint>();
  // ADR-0065: browser tabs of a workspace on this host reach its loopback through this tunnel.
  private readonly networkTunnel = new NetworkTunnelService();
  private readonly passwordStore: DaemonPasswordStore;
  private readonly handedOffTunnelSockets = new WeakSet<WebSocketLike>();
  private readonly connectedHosts: ConnectedHosts;
  private readonly sasPairing: SasPairing | null;
  private hostDial?: HostDial;
  setHostDial(dial: HostDial): void {
    this.hostDial = dial;
  }

  private readonly virtualAdmissions = new WeakMap<
    object,
    { principalId: string; permissions: readonly DaemonPermission[] }
  >();
  toolHosts() {
    return createToolHosts(this.connectedHosts);
  }
  /** Registration or link status changes of the hosts this daemon saved. */
  observeHosts(listener: () => void): () => void {
    return this.connectedHosts.observe(listener);
  }
  private remoteAgentCalls: RemoteAgentCallsPort | null = null;
  setRemoteAgentCalls(calls: RemoteAgentCallsPort | null): void {
    this.remoteAgentCalls = calls;
  }

  private readonly logger: pino.Logger;

  private readonly wss: WebSocketServer;

  private readonly pendingConnections: Map<WebSocketLike, PendingConnection> = new Map();

  private readonly sessions: Map<WebSocketLike, SessionConnection> = new Map();

  private readonly socketIdentities: Map<WebSocketLike, WebSocketConnectionIdentity> = new Map();

  private readonly externalSessionsByKey: Map<string, TrustedSessionConnection> = new Map();
  private readonly connectedClientsNotifier = createConnectedClientsNotifier();

  private readonly serverId: string;

  private readonly daemonVersion: string;

  private readonly daemonRuntimeConfig: DaemonRuntimeConfig | undefined;

  private readonly agentManager: AgentManager;

  private readonly agentStorage: AgentStorage;

  public readonly messageReceipts: MessageReceipts;
  /** Synced agent queues. Callers evict an agent's partition when it is archived or deleted. */
  readonly agentQueue: AgentQueueBackend;

  private readonly projectRegistry: ProjectRegistry;

  private readonly workspaceRegistry: WorkspaceRegistry;

  private readonly chatService: FileBackedChatService;

  private readonly loopService: LoopService;

  private hostCapabilities: HostCapabilityService | null = null;

  private hostToolInstaller: HostToolInstaller | null = null;

  private unsubscribeHostCapabilities: (() => void) | null = null;

  private readonly clusterRegistry: ClusterRegistry;

  private readonly databaseRegistry: DatabaseRegistry;

  private readonly sshService: SshService;

  private readonly workspaceBaseBranch: WorkspaceBaseBranchService;

  private readonly scheduleService: ScheduleService;

  private botsService: BotsService | null = null;

  // Remote execution (spec 33 / ADR-0044), injected post-construction like Jira.

  private customProvidersService: CustomProviderService | null = null;

  private readonly checkoutDiffManager: CheckoutDiffManager;

  private readonly github: ForgeService;

  private readonly workspaceGitService: WorkspaceGitService;

  private readonly workspaceAutoName: WorkspaceAutoName;

  private readonly downloadTokenStore: DownloadTokenStore;

  private readonly creationService: CreationService;

  private readonly jagentdeskHome: string;

  private readonly worktreesRoot: string | undefined;

  private readonly daemonConfigStore: DaemonConfigStore;

  private readonly pushNotifications: PushNotifications;
  private readonly tunnelManager: TunnelManager | null;

  private readonly pushNotificationSender: PushNotificationSender;

  /** The host's notification list (ADR-0063), fed by attention, bots and plugins. */
  private readonly notificationFeed: NotificationFeed;
  private readonly hostStats: HostStatsSampler;

  // Per agent, the unread finish (by its attention timestamp) that a notification was delivered for.
  private readonly notifiedUnreadFinishAt = new Map<string, number>();

  private readonly mcpBaseUrl: string | null;

  private speech!: SpeechService | null;

  private terminalManager!: TerminalManager | null;

  private serviceProxy!: ServiceProxySubsystem | null;

  private scriptRuntimeStore!: WorkspaceScriptRuntimeStore | null;

  private getDaemonTcpPort!: (() => number | null) | null;

  private getDaemonTcpHost!: (() => string | null) | null;

  private serviceProxyPublicBaseUrl!: string | null;

  private resolveScriptHealth!: ((hostname: string) => ScriptHealthState | null) | null;

  private dictation!: {
    finalTimeoutMs?: number;
  } | null;

  private readonly voiceSpeakHandlers = new Map<string, VoiceSpeakHandler>();

  private readonly voiceCallerContexts = new Map<string, VoiceCallerContext>();

  private readonly workspaceSetupSnapshots = new Map<string, WorkspaceSetupSnapshot>();
  private readonly workspaceSetupObservation = new WorkspaceSetupObservation(
    this.workspaceSetupSnapshots,
  );

  private readonly providerSnapshotManager: ProviderSnapshotManager;

  private onLifecycleIntent!: ((intent: SessionLifecycleIntent) => void) | null;

  private onBranchChanged!:
    | ((workspaceId: string, oldBranch: string | null, newBranch: string | null) => void)
    | null;

  private serverCapabilities: ServerCapabilities | undefined;

  private readonly runtimeMetrics = new WebSocketRuntimeMetricsWindow();

  private lastRuntimeMetricsSnapshot: WebSocketRuntimeDiagnosticPayload | null = null;

  private runtimeMetricsInterval: ReturnType<typeof setInterval> | null = null;

  private applicationSocketLeaseInterval: ReturnType<typeof setInterval> | null = null;

  private readonly applicationSocketLease = new ApplicationSocketLease<WebSocketLike>();

  private eventLoopDelayMonitor: ReturnType<typeof monitorEventLoopDelay> | null = null;

  private unsubscribeSpeechReadiness: (() => void) | null = null;

  private unsubscribeDaemonConfigChange: (() => void) | null = null;

  private readonly providerUsageService: ProviderUsageService;

  private unsubscribeTerminalActivity: (() => void) | null = null;

  private readonly browserToolsBroker: BrowserToolsBroker | null;
  /** Phone view of desktop browser tabs (spec 04 §27f); null without a browser broker. */
  private readonly browserTabViewers: BrowserTabViewers | null = null;

  private readonly hubRelationships: HubRelationshipManagement | null;

  private readonly pairing: PairingServerDependencies | null;

  // Sockets attached in-process via attachPluginSocket. The `plugin:<id>` clientId
  // is reserved: only a socket present in this map may claim it during hello, and
  // such a socket may claim ONLY its own `plugin:<id>`. A network socket can never
  // claim any `plugin:`/`hub:` clientId. Plugin sockets also skip the signed-hello
  // requirement (they are trusted in-process) and the external reconnect grace.
  private readonly pluginSocketIds = new Map<WebSocketLike, string>();

  private readonly pluginSocketCleanup = new Map<WebSocketLike, () => void>();

  private readonly pluginRuntime: PluginRuntimePort | null;

  private async validateCompletedCreation(snapshot: CreationSnapshot): Promise<void> {
    if (snapshot.workspace && snapshot.kind === "workspace") {
      const workspace = await this.workspaceRegistry.get(snapshot.workspace.id);
      if (!workspace) throw new Error("Previously created workspace no longer exists");
      const directory = await stat(workspace.cwd).catch(() => null);
      if (!directory?.isDirectory())
        throw Object.assign(new Error(`Directory not found: ${workspace.cwd}`), {
          code: "directory_not_found",
        });
    }
    if (
      snapshot.agentId &&
      !this.agentManager.getAgent(snapshot.agentId) &&
      !(await this.agentStorage.get(snapshot.agentId))
    ) {
      throw new Error("Previously created agent no longer exists");
    }
  }

  /**
   * Pairing requests are retained until their code expires or registration
   * completes. The request can arrive while the desktop renderer is still
   * reconnecting, so a one-shot broadcast is not sufficient to drive the
   * desktop approval popup.
   */
  /**
   * There is deliberately one active pairing request per daemon. A mobile
   * retry can open a new tailnet socket while the owner is reading the code;
   * that retry must reuse the existing request and code instead of creating a
   * second desktop card with a different code.
   */
  private readonly pendingPairingRequests = new Map<string, PendingPairingRequestPayload>();

  private readonly pendingPairingRequestTimers = new Map<string, ReturnType<typeof setTimeout>>();

  private readonly browserToolsRegistrations = new Map<string, BrowserToolsRegistration>();

  private acceptingConnections = true;

  private readonly advertiseDaemonStatusRpc: boolean;

  // oxlint-disable-next-line complexity
  constructor(
    server: HTTPServer,
    logger: pino.Logger,
    serverId: string,
    agentManager: AgentManager,
    agentStorage: AgentStorage,
    downloadTokenStore: DownloadTokenStore,
    jagentdeskHome: string,
    daemonConfigStore: DaemonConfigStore,
    mcpBaseUrl: string | null,
    wsConfig: WebSocketServerConfig,
    workspaceAutoName: WorkspaceAutoName,
    private readonly workspaceRuntimeStore: WorkspaceRuntimeStore,
    auth?: DaemonAuthConfig,
    speech?: SpeechService | null,
    terminalManager?: TerminalManager | null,
    dictation?: {
      finalTimeoutMs?: number;
    },
    daemonVersion?: string,
    onLifecycleIntent?: (intent: SessionLifecycleIntent) => void,
    projectRegistry?: ProjectRegistry,
    workspaceRegistry?: WorkspaceRegistry,
    chatService?: FileBackedChatService,
    loopService?: LoopService,
    clusterRegistry?: ClusterRegistry,
    scheduleService?: ScheduleService,
    checkoutDiffManager?: CheckoutDiffManager,
    serviceProxy?: ServiceProxySubsystem | null,
    scriptRuntimeStore?: WorkspaceScriptRuntimeStore | null,
    onBranchChanged?: (
      workspaceId: string,
      oldBranch: string | null,
      newBranch: string | null,
    ) => void,
    getDaemonTcpPort?: () => number | null,
    getDaemonTcpHost?: () => string | null,
    resolveScriptHealth?: (hostname: string) => ScriptHealthState | null,
    workspaceGitService?: WorkspaceGitService,
    github?: ForgeService,
    pushNotificationSender?: PushNotificationSender,
    providerSnapshotManager?: ProviderSnapshotManager,
    daemonRuntimeConfig?: DaemonRuntimeConfig,
    serviceProxyPublicBaseUrl?: string | null,
    browserToolsBroker?: BrowserToolsBroker | null,
    hubRelationships?: HubRelationshipManagement | null,
    pairing?: PairingServerDependencies | null,
    pluginRuntime?: PluginRuntimePort | null,
    databaseRegistry?: DatabaseRegistry,
    sshService?: SshService | null,
    private readonly workspaceArchiveOperations: WorkspaceArchiveOperations = new WorkspaceArchiveOperations(),
    pushNotifications?: PushNotifications,
    tunnelManager?: TunnelManager | null,
    agentMessageQueueStore?: AgentMessageQueueStore,
  ) {
    this.logger = logger.child({ module: "websocket-server" });
    this.tunnelManager = tunnelManager ?? null;
    this.advertiseDaemonStatusRpc = wsConfig.daemonStatusRpc !== false;
    this.serverId = serverId;
    if (typeof daemonVersion !== "string" || daemonVersion.trim().length === 0) {
      throw new MissingDaemonVersionError();
    }
    this.daemonVersion = daemonVersion.trim();
    this.daemonRuntimeConfig = daemonRuntimeConfig;
    this.browserToolsBroker = browserToolsBroker ?? null;
    if (this.browserToolsBroker) {
      this.browserTabViewers = new BrowserTabViewers({
        broker: this.browserToolsBroker,
        logger: this.logger,
      });
      this.browserToolsBroker.onAgentTabsChanged((agentIds) =>
        this.broadcastBrowserTabsChanged(agentIds),
      );
    }
    this.hubRelationships = hubRelationships ?? null;
    this.pairing = pairing ?? null;
    this.sasPairing = pairing
      ? new SasPairing(
          pairing.devices,
          (message) => {
            for (const session of this.listTrustedSessions()) {
              if (session.getPermissions().includes("access.manage")) session.publish(message);
            }
          },
          this.logger.child({ module: "pairing-sas" }),
        )
      : null;
    this.pluginRuntime = pluginRuntime ?? null;
    this.agentManager = agentManager;
    this.agentStorage = agentStorage;
    this.messageReceipts = new MessageReceipts(join(jagentdeskHome, "agent-requests"));
    // The host owns every agent's message queue and saves it before acknowledging a message
    // (Paseo #11424), so a restart keeps what the app, bots, ORC and agents queued.
    configureDurableAgentMessages(agentManager, {
      store: agentMessageQueueStore ?? createMemoryAgentMessageQueueStore(),
      jagentdeskHome,
      recipientStatus: async (agentId) => {
        const record = await agentStorage.get(agentId);
        if (!record) return "deleted";
        return record.archivedAt ? "archived" : "active";
      },
      // Saved history is read without opening the provider, so it also reads when the provider
      // cannot be opened.
      readHistory: async (agentId) =>
        ((await agentManager.readAgentTimelineRows(agentId)) ?? []).map((row) => row.item),
      onDelivered: async ({ recipientId, id, fingerprint }) => {
        if (fingerprint)
          await this.messageReceipts.complete({
            agentId: recipientId,
            messageId: id,
            fingerprint,
          });
      },
      prepareUserPrompt: (message, prompt) => this.withQueuedMessageMemory(message, prompt),
      skillInvocation: () => this.pluginRuntime?.builtinDaemon?.port("skillInvocation") ?? null,
    });
    this.agentQueue = createAgentQueueBackend({
      agentMessages: this.agentMessages,
      onError: (err, { agentId }) =>
        this.logger.error({ err, agentId }, "Failed to emit agent queue update"),
    });
    this.creationService = new CreationService(
      join(jagentdeskHome, "creations"),
      this.logger.child({ module: "creation" }),
      (snapshot) => this.validateCompletedCreation(snapshot),
      join(jagentdeskHome, "agent-requests"),
    );
    this.projectRegistry = projectRegistry ?? createNoopProjectRegistry();
    this.workspaceRegistry = workspaceRegistry ?? createNoopWorkspaceRegistry();
    const requiredServices = requireWebSocketServices({
      chatService,
      loopService,
      scheduleService,
      checkoutDiffManager,
    });
    this.chatService = requiredServices.chatService;
    this.loopService = requiredServices.loopService;
    this.clusterRegistry =
      clusterRegistry ?? new (require("./cluster/cluster-registry.js").ClusterRegistry)();
    this.databaseRegistry =
      databaseRegistry ?? new (require("./database/database-registry.js").DatabaseRegistry)();
    this.sshService = sshServiceOrInMemory(sshService);
    this.scheduleService = requiredServices.scheduleService;
    this.checkoutDiffManager = requiredServices.checkoutDiffManager;
    this.github = github ?? createGitHubService();
    this.workspaceGitService = workspaceGitService ?? createFallbackWorkspaceGitService();
    this.worktreesRoot = daemonRuntimeConfig?.worktreesRoot;
    this.workspaceBaseBranch = createWorkspaceBaseBranchService({
      jagentdeskHome,
      worktreesRoot: this.worktreesRoot,
      workspaceRegistry: this.workspaceRegistry,
      workspaceGitService: this.workspaceGitService,
    });
    this.workspaceAutoName = workspaceAutoName;
    this.downloadTokenStore = downloadTokenStore;
    this.jagentdeskHome = jagentdeskHome;
    this.connectedHosts = new ConnectedHosts(
      jagentdeskHome,
      { serverId, label: getHostName() },
      (target) => {
        if (!this.hostDial) throw new Error("tailnet_unavailable");
        return this.hostDial(target);
      },
      this.logger,
    );
    this.daemonConfigStore = daemonConfigStore;
    this.passwordStore =
      auth?.passwordStore ??
      new DaemonPasswordStore({
        initialHash: auth?.password,
        managedByEnv: auth?.managedByEnv === true,
        persistHash: (hash) => daemonConfigStore.persistAuthPasswordHash(hash),
      });
    this.mcpBaseUrl = mcpBaseUrl;
    this.assignOptionalServices({
      speech,
      terminalManager,
      dictation,
      onLifecycleIntent,
      serviceProxy,
      scriptRuntimeStore,
      onBranchChanged,
      getDaemonTcpPort,
      getDaemonTcpHost,
      serviceProxyPublicBaseUrl,
      resolveScriptHealth,
    });
    if (!providerSnapshotManager) {
      throw new Error("providerSnapshotManager is required");
    }
    this.providerSnapshotManager = providerSnapshotManager;
    this.serverCapabilities = buildServerCapabilities({
      readiness: this.speech?.getReadiness() ?? null,
    });
    this.unsubscribeSpeechReadiness =
      this.speech?.onReadinessChange((snapshot) => {
        this.publishSpeechReadiness(snapshot);
      }) ?? null;
    this.unsubscribeDaemonConfigChange = this.daemonConfigStore.onChange((config, details) => {
      const nextAgentManagerState = this.providerSnapshotManager.applyMutableProviderConfig(
        config.providers,
        { removeProviders: details.removedProviders },
      );
      this.agentManager.updateProviderRegistry(nextAgentManagerState);
      this.broadcastDaemonConfigChanged(config);
      this.broadcastCapabilitiesUpdate();
    });
    // Raw broadcasts bypass guest scopes; feature/config pushes go through Session.emit.
    const unsubscribeBuiltin = this.pluginRuntime?.builtin?.subscribe(() => {
      for (const session of this.listTrustedSessions()) {
        session.emitServerMessage({
          type: "plugins.builtin.changed",
          payload: builtinPluginWireState(this.pluginRuntime!.builtin!.list()),
        });
      }
      this.broadcastCapabilitiesUpdate();
    });
    const unsubscribeConfig = this.unsubscribeDaemonConfigChange;
    this.unsubscribeDaemonConfigChange = () => {
      unsubscribeBuiltin?.();
      unsubscribeConfig?.();
    };

    this.pushNotifications =
      pushNotifications ??
      createPushNotifications({
        logger: this.logger.child({ module: "push" }),
        filePath: join(jagentdeskHome, "push-tokens.json"),
        ...(daemonRuntimeConfig?.expoPushUrl !== undefined
          ? { endpoint: daemonRuntimeConfig.expoPushUrl }
          : {}),
      });
    this.pushNotificationSender = pushNotificationSender ?? this.pushNotifications;
    this.notificationFeed = new NotificationFeed({
      logger: this.logger,
      filePath: join(jagentdeskHome, "notification-feed.json"),
    });
    this.notificationFeed.onChange((change) => this.broadcastNotificationFeedChange(change));
    this.hostStats = new HostStatsSampler({
      source: createPlatformHostStatsSource({ diskPath: jagentdeskHome }),
      logger: this.logger.child({ module: "host-stats" }),
    });

    this.agentManager.setAgentAttentionCallback((params) => {
      void this.broadcastAgentAttention(params).catch((err) => {
        this.logger.warn({ err, agentId: params.agentId }, "Failed to broadcast agent attention");
      });
    });
    this.agentManager.setFailoverAttentionCallback((params) => {
      try {
        this.broadcastFailoverAttention(params);
      } catch (err) {
        this.logger.warn(
          { err, agentId: params.agentId },
          "Failed to broadcast failover attention",
        );
      }
    });

    this.providerUsageService = new ProviderUsageService({
      logger: this.logger,
    });

    this.wss = this.createWebSocketServer(server, wsConfig, auth);
    this.startRuntimeMetricsInterval();
    this.startApplicationSocketLeaseInterval();

    this.logger.info("WebSocket server initialized on /ws");
  }

  private assignOptionalServices(params: {
    speech: SpeechService | null | undefined;
    terminalManager: TerminalManager | null | undefined;
    dictation: { finalTimeoutMs?: number } | undefined;
    onLifecycleIntent: ((intent: SessionLifecycleIntent) => void) | undefined;
    serviceProxy: ServiceProxySubsystem | null | undefined;
    scriptRuntimeStore: WorkspaceScriptRuntimeStore | null | undefined;
    onBranchChanged:
      | ((workspaceId: string, oldBranch: string | null, newBranch: string | null) => void)
      | undefined;
    getDaemonTcpPort: (() => number | null) | undefined;
    getDaemonTcpHost: (() => string | null) | undefined;
    serviceProxyPublicBaseUrl: string | null | undefined;
    resolveScriptHealth: ((hostname: string) => ScriptHealthState | null) | undefined;
  }): void {
    this.speech = params.speech ?? null;
    this.terminalManager = params.terminalManager ?? null;
    if (this.terminalManager) {
      this.unsubscribeTerminalActivity = this.terminalManager.subscribeTerminalActivity((event) => {
        const reason = resolveTerminalAttentionReason({
          attentionReason: event.activity?.attentionReason,
          previousState: event.previous?.state ?? null,
          state: event.activity?.state ?? null,
        });
        if (!reason) {
          return;
        }
        void this.broadcastTerminalAttention({
          terminalId: event.terminalId,
          cwd: event.cwd,
          ...(event.workspaceId ? { workspaceId: event.workspaceId } : {}),
          terminalName: event.name,
          reason,
        }).catch((err) => {
          this.logger.warn(
            { err, terminalId: event.terminalId },
            "Failed to broadcast terminal attention",
          );
        });
      });
    }
    this.dictation = params.dictation ?? null;
    this.onLifecycleIntent = params.onLifecycleIntent ?? null;
    this.serviceProxy = params.serviceProxy ?? null;
    this.scriptRuntimeStore = params.scriptRuntimeStore ?? null;
    this.onBranchChanged = params.onBranchChanged ?? null;
    this.getDaemonTcpPort = params.getDaemonTcpPort ?? null;
    this.getDaemonTcpHost = params.getDaemonTcpHost ?? null;
    this.serviceProxyPublicBaseUrl = params.serviceProxyPublicBaseUrl ?? null;
    this.resolveScriptHealth = params.resolveScriptHealth ?? null;
  }

  private createWebSocketServer(
    server: HTTPServer,
    wsConfig: WebSocketServerConfig,
    _auth: DaemonAuthConfig | undefined,
  ): WebSocketServer {
    const { allowedOrigins, hostnames } = wsConfig;
    const wss = new WebSocketServer({
      maxPayload: MAX_WEBSOCKET_MESSAGE_BYTES,
      server,
      path: "/ws",
      handleProtocols: (protocols) =>
        selectWebSocketProtocol(protocols, this.passwordStore.getPasswordHash()),
      verifyClient: ({ req }, callback) => {
        this.verifyWsUpgrade(req, allowedOrigins, hostnames, callback);
      },
    });
    wss.on("connection", (ws, request) => {
      const socket = Object.assign(ws, { maxFrameBytes: DIRECT_WEBSOCKET_FRAME_BYTES });
      void this.attachAuthenticatedSocket(socket, request);
    });
    return wss;
  }

  private startRuntimeMetricsInterval(): void {
    this.eventLoopDelayMonitor = monitorEventLoopDelay({ resolution: 10 });
    this.eventLoopDelayMonitor.enable();
    const runtimeMetricsInterval = setInterval(() => {
      this.flushRuntimeMetrics();
    }, WS_RUNTIME_METRICS_FLUSH_MS);
    this.runtimeMetricsInterval = runtimeMetricsInterval;
    (runtimeMetricsInterval as unknown as { unref?: () => void }).unref?.();
  }

  private startApplicationSocketLeaseInterval(): void {
    const interval = setInterval(() => {
      for (const ws of this.applicationSocketLease.listExpired()) {
        this.closePhysicalSocket({
          ws,
          logMessage: "Closing physical WebSocket with expired application lease",
        });
      }
    }, APPLICATION_SOCKET_LEASE_CHECK_INTERVAL_MS);
    this.applicationSocketLeaseInterval = interval;
    (interval as unknown as { unref?: () => void }).unref?.();
  }

  // Main-loop stall visibility: terminal frames and agent traffic share one event
  // loop, so delay percentiles here are the ground truth for "the daemon is busy".
  private snapshotEventLoopDelay(): { p50Ms: number; p99Ms: number; maxMs: number } | null {
    const monitor = this.eventLoopDelayMonitor;
    if (!monitor) {
      return null;
    }
    const toMs = (nanoseconds: number): number => Math.round(nanoseconds / 1e5) / 10;
    const snapshot = {
      p50Ms: toMs(monitor.percentile(50)),
      p99Ms: toMs(monitor.percentile(99)),
      maxMs: toMs(monitor.max),
    };
    monitor.reset();
    return snapshot;
  }

  private verifyWsUpgrade(
    req: IncomingMessage,
    allowedOrigins: Set<string>,
    hostnames: HostnamesConfig | undefined,
    callback: (res: boolean, code?: number, message?: string) => void,
  ): void {
    if (!this.acceptingConnections) {
      callback(false, 503, "Server shutting down");
      return;
    }

    const requestMetadata = extractSocketRequestMetadata(req);
    const origin = requestMetadata.origin;
    const requestHost = requestMetadata.host ?? null;
    if (requestHost && !isHostnameAllowed(requestHost, hostnames)) {
      this.incrementRuntimeCounter("hostRejected");
      this.logger.warn(
        { ...requestMetadata, host: requestHost },
        "Rejected connection from disallowed host",
      );
      callback(false, 403, "Host not allowed");
      return;
    }
    if (!origin || isDaemonOriginAllowed(origin, requestHost, allowedOrigins)) {
      callback(true);
    } else {
      this.incrementRuntimeCounter("originRejected");
      this.logger.warn({ ...requestMetadata, origin }, "Rejected connection from origin");
      callback(false, 403, "Origin not allowed");
    }
  }

  private async attachAuthenticatedSocket(ws: WebSocket, request: IncomingMessage): Promise<void> {
    const password = this.passwordStore.getPasswordHash();
    if (!password) {
      await this.attachSocket(ws, request, undefined, false, "unprotected");
      return;
    }
    // Password verification is asynchronous (bcrypt through the attempt limiter). Buffer frames
    // until the socket has a pending hello handler so an eager client cannot lose its hello.
    ws.pause();
    try {
      const requestMetadata = extractSocketRequestMetadata(request);
      const protocol = extractWsBearerProtocol(request.headers["sec-websocket-protocol"]);
      const token = extractWsBearerToken(protocol);
      if (token === null) {
        this.logger.warn(
          { ...requestMetadata, hasToken: false },
          "Rejected WebSocket connection with invalid daemon password",
        );
        ws.close(WS_CLOSE_DAEMON_AUTH_FAILED, "Password required");
        return;
      }
      const versionBefore = this.passwordStore.getVersion();
      const verification = await this.passwordStore.verify(token);
      if (!verification.ok) {
        if (verification.throttled) {
          this.logger.warn(
            { ...requestMetadata, hasToken: true },
            "Throttled WebSocket connection due to password verification load",
          );
          ws.close(WS_CLOSE_TRY_AGAIN_LATER, "Too many password attempts");
          return;
        }
        this.logger.warn(
          { ...requestMetadata, hasToken: true },
          "Rejected WebSocket connection with invalid daemon password",
        );
        ws.close(WS_CLOSE_DAEMON_AUTH_FAILED, "Incorrect password");
        return;
      }
      if (
        this.passwordStore.getVersion() !== versionBefore &&
        this.passwordStore.getPasswordHash()
      ) {
        this.logger.warn(
          { ...requestMetadata, hasToken: true },
          "Rejected WebSocket connection after daemon password rotated during authentication",
        );
        ws.close(WS_CLOSE_DAEMON_AUTH_FAILED, "Incorrect password");
        return;
      }
      await this.attachSocket(ws, request, undefined, false, "password");
    } finally {
      ws.resume();
    }
  }

  public broadcast(message: WSOutboundMessage): void {
    if (message.type === "session" && message.message.type === "workspace_setup_progress") {
      const { workspaceId, ...snapshot } = message.message.payload;
      this.workspaceSetupObservation.publish(workspaceId, snapshot);
    }
    const trustedSockets = [...this.sessions]
      .filter(([, connection]) => connection.kind === "trusted")
      .map(([ws]) => ws);
    this.sendMessageToSockets(trustedSockets, message);
  }

  private rememberPendingPairingRequest(payload: PendingPairingRequestPayload): void {
    for (const requestId of this.pendingPairingRequests.keys()) {
      if (requestId !== payload.requestId) {
        this.forgetPendingPairingRequest(requestId);
      }
    }
    this.forgetPendingPairingRequest(payload.requestId);
    this.pendingPairingRequests.set(payload.requestId, payload);
    const timeout = setTimeout(
      () => {
        this.forgetPendingPairingRequest(payload.requestId);
      },
      Math.max(0, payload.expiresAtMs - Date.now()),
    );
    (timeout as unknown as { unref?: () => void }).unref?.();
    this.pendingPairingRequestTimers.set(payload.requestId, timeout);
  }

  private updatePendingPairingRequest(
    requestId: string,
    patch: Partial<
      Pick<
        PendingPairingRequestPayload,
        "deviceName" | "devicePublicKeyB64" | "connectionId" | "remoteAddress"
      >
    >,
  ): void {
    const current = this.pendingPairingRequests.get(requestId);
    if (!current) {
      return;
    }
    const updated = { ...current, ...patch };
    this.rememberPendingPairingRequest(updated);
    this.broadcast(
      wrapSessionMessage({
        type: "pairing.device.requested",
        payload: updated,
      }),
    );
  }

  private getActivePendingPairingRequest(): PendingPairingRequestPayload | null {
    const now = Date.now();
    const request = this.pendingPairingRequests.values().next().value as
      | PendingPairingRequestPayload
      | undefined;
    if (!request) {
      return null;
    }
    if (request.expiresAtMs <= now) {
      this.forgetPendingPairingRequest(request.requestId);
      return null;
    }
    return request;
  }

  private replacePendingPairingSocket(requestId: string, currentWs: WebSocketLike): void {
    for (const [ws, pending] of this.pendingConnections) {
      if (ws === currentWs || pending.pairingRequestId !== requestId) {
        continue;
      }
      this.clearPendingConnection(ws);
      try {
        ws.close(WS_CLOSE_PAIRING_CANCELLED, "Pairing connection replaced by a retry");
      } catch {
        // The previous retry may already have closed its socket.
      }
    }
  }

  private rejectDuplicatePairingConnection(
    ws: WebSocketLike,
    pendingConnection: PendingConnection,
  ): void {
    const requestId = pendingConnection.pairingRequestId;
    if (!requestId) {
      this.clearPendingConnection(ws);
      return;
    }
    const cancellationMessage = wrapSessionMessage({
      type: "pairing.device.cancelled",
      payload: {
        requestId,
        reason: PAIRING_ALREADY_IN_PROGRESS_REASON,
      },
    });
    this.sendToClient(ws, cancellationMessage);
    this.clearPendingConnection(ws);
    const closeTimer = setTimeout(() => {
      try {
        ws.close(WS_CLOSE_PAIRING_CANCELLED, PAIRING_ALREADY_IN_PROGRESS_REASON);
      } catch {
        // The socket may have closed after receiving the cancellation.
      }
    }, 10);
    (closeTimer as unknown as { unref?: () => void }).unref?.();
  }

  private forgetPendingPairingRequest(requestId: string): void {
    this.pendingPairingRequests.delete(requestId);
    const timeout = this.pendingPairingRequestTimers.get(requestId);
    if (timeout) {
      clearTimeout(timeout);
      this.pendingPairingRequestTimers.delete(requestId);
    }
  }

  /**
   * Declines a pending tailnet device from a trusted desktop session. The
   * request is removed before the waiting socket is closed, so a late code
   * submission cannot register the device after the desktop declined it.
   */
  private async cancelPendingPairingRequest(input: { requestId: string; reason: string }): Promise<{
    ok: boolean;
    error?: string;
  }> {
    const pendingRequest = this.pendingPairingRequests.get(input.requestId);
    const pendingEntry = [...this.pendingConnections.entries()].find(
      ([, pending]) => pending.pairingRequestId === input.requestId,
    );
    if (!pendingRequest || !pendingEntry) {
      return { ok: false, error: "Pairing request is no longer pending" };
    }

    const [ws] = pendingEntry;
    const reason = input.reason || "Pairing request declined by desktop";
    this.forgetPendingPairingRequest(input.requestId);
    const cancellationMessage = wrapSessionMessage({
      type: "pairing.device.cancelled",
      payload: { requestId: input.requestId, reason },
    });
    try {
      const payload = JSON.stringify(cancellationMessage);
      const sent = await sendBoundedPhysicalFrameAndWait({
        socket: ws,
        frame: payload,
        onHighWater: () => this.closeAtOutboundHighWater(ws),
      });
      if (sent) {
        this.runtimeMetrics.recordOutboundMessage(cancellationMessage, ws.bufferedAmount);
        // Let the WebSocket implementation flush the control event to the
        // mobile peer before the close frame follows it.
        await new Promise<void>((resolve) => setTimeout(resolve, 10));
      }
    } catch (error) {
      this.logger.debug(
        { err: error, requestId: input.requestId },
        "Could not notify mobile about declined pairing request",
      );
    }
    this.broadcast(cancellationMessage);
    this.clearPendingConnection(ws);
    try {
      ws.close(WS_CLOSE_PAIRING_CANCELLED, "Pairing request declined");
    } catch {
      // The socket may have closed between the lookup and the decline.
    }
    return { ok: true };
  }

  private replayPendingPairingRequests(
    ws: WebSocketLike,
    transport: WebSocketConnectionIdentity["transport"],
  ): void {
    // The desktop approval UI is a local trusted client. Do not replay the
    // desktop-only notification to the tailnet/relay client that triggered it.
    if (transport === "tailnet" || transport === "relay") {
      return;
    }

    const now = Date.now();
    for (const request of this.pendingPairingRequests.values()) {
      if (request.expiresAtMs <= now) {
        this.forgetPendingPairingRequest(request.requestId);
        continue;
      }
      this.sendToClient(
        ws,
        wrapSessionMessage({ type: "pairing.device.requested", payload: request }),
      );
    }
  }

  /**
   * Spec 05.5 / 35: device revocation must take effect on every path. Closes all
   * sockets currently carrying this device's identity — tailnet, relay, and
   * direct alike — so a revoked device loses its live sessions, not just future
   * handshakes. Returns how many sockets were closed.
   */
  public closeConnectionsForDevice(deviceId: string): number {
    this.networkTunnel.revokePrincipal(deviceId);
    const targets = new Set<WebSocketLike>();
    for (const [ws, identity] of this.socketIdentities) {
      if (identity.deviceId === deviceId) {
        targets.add(ws);
      }
    }
    let closed = 0;
    for (const ws of targets) {
      closed += 1;
      // Drop admission immediately, including buffered requests arriving while
      // the peer or network stalls the WebSocket close handshake.
      void this.detachSocket(ws, { code: WS_CLOSE_DAEMON_AUTH_FAILED, reason: "Device revoked" });
      const forceClose = setTimeout(() => ws.terminate?.(), 5_000);
      forceClose.unref();
      ws.once("close", () => clearTimeout(forceClose));
      try {
        ws.close(WS_CLOSE_DAEMON_AUTH_FAILED, "Device revoked");
      } catch {
        ws.terminate?.();
      }
    }
    if (closed > 0) {
      this.incrementRuntimeCounter("pairingDeviceRevoked");
    }
    return closed;
  }

  /** ADR-0087 "Connected clients": every live or retained session, newest-first after the caller. */
  private listConnectedClientsForSession(
    callerSession: Session | null,
    options?: { includeInternal?: boolean },
  ): DaemonClientsSnapshot {
    const connections = new Set<SessionConnection>([
      ...this.sessions.values(),
      ...this.externalSessionsByKey.values(),
    ]);
    const records: ConnectedClientRecord[] = [];
    for (const connection of connections) {
      if (connection.kind === "hub") {
        records.push({
          sessionId: connection.session.getSessionId(),
          principalId: `hub:${connection.daemonId}`,
          clientType: "hub",
          clientInfo: null,
          appVersion: null,
          permissions: connection.session.getPermissions(),
          connectedAt: connection.connectedAt,
          socketCount: 1,
          isCurrentSession: connection.session === callerSession,
          isEphemeralPlugin: false,
          pluginId: null,
          viaSessionId: null,
          servesHostLink: false,
          identity: { transport: "hub", peer: "external" },
        });
        continue;
      }
      let identity: ConnectedClientIdentity | null = null;
      let servesHostLink = false;
      for (const socket of connection.sockets) {
        if (this.hostLinks.has(socket)) servesHostLink = true;
        const socketIdentity = this.socketIdentities.get(socket);
        if (socketIdentity)
          identity = {
            transport: socketIdentity.transport,
            peer: socketIdentity.peer,
            ...(socketIdentity.userAgent ? { userAgent: socketIdentity.userAgent } : {}),
            ...(socketIdentity.remoteAddress
              ? { remoteAddress: socketIdentity.remoteAddress }
              : {}),
          };
      }
      const pluginId = connection.clientId.startsWith("plugin:")
        ? connection.clientId.slice("plugin:".length)
        : null;
      records.push({
        sessionId: connection.session.getSessionId(),
        clientId: connection.clientId,
        principalId: connection.principalId ?? "local",
        clientType: connection.clientType,
        clientInfo: connection.clientInfo,
        appVersion: connection.appVersion,
        permissions: connection.session.getPermissions(),
        connectedAt: connection.connectedAt,
        socketCount: connection.sockets.size,
        isCurrentSession: connection.session === callerSession,
        isEphemeralPlugin: pluginId !== null,
        pluginId,
        viaSessionId: null,
        servesHostLink,
        identity,
      });
    }
    return buildConnectedClientsSnapshot(records, {
      includeInternal: options?.includeInternal === true,
    });
  }

  /** Paired devices with at least one open socket right now (spec 15.11.1 "Connected"). */
  public listConnectedDeviceIds(): Set<string> {
    const ids = new Set<string>();
    for (const identity of this.socketIdentities.values())
      if (identity.deviceId) ids.add(identity.deviceId);
    return ids;
  }

  public listTrustedSessions(): Session[] {
    return Array.from(
      new Set(
        [...this.sessions.values(), ...this.externalSessionsByKey.values()]
          .filter(
            (connection): connection is TrustedSessionConnection => connection.kind === "trusted",
          )
          .map((connection) => connection.session),
      ),
    );
  }

  public async publishWorkspaceUpdates(workspaceIds: Iterable<string>): Promise<void> {
    const ids = Array.from(workspaceIds);
    await Promise.all(
      this.listTrustedSessions().map(async (session) => {
        try {
          await session.emitWorkspaceUpdatesForExternalWorkspaceIds(ids);
        } catch (error) {
          this.logger.warn({ err: error }, "Failed to publish workspace updates");
        }
      }),
    );
  }

  public publishProjectUpdate(update: ProjectUpdate): void {
    for (const session of this.listTrustedSessions()) session.emitProjectUpdate(update);
  }

  public publishScriptStatusUpdate(message: ScriptStatusUpdateMessage): void {
    for (const session of this.listTrustedSessions()) {
      session.emitServerMessage(message);
    }
  }

  public publishSpeechReadiness(readiness: SpeechReadinessSnapshot | null): void {
    this.updateServerCapabilities(
      buildServerCapabilities({ readiness, host: this.hostCapabilities?.snapshot() ?? null }),
    );
  }

  /** Spec 24.2: report what this host can run; re-broadcast server_info when it changes. */
  public setHostCapabilities(
    service: HostCapabilityService | null,
    installer: HostToolInstaller | null = null,
  ): void {
    this.unsubscribeHostCapabilities?.();
    this.hostCapabilities = service;
    if (service)
      void this.pluginRuntime?.builtin
        ?.setCapabilities(service.snapshot())
        .catch((err) =>
          this.logger.error({ err }, "Failed to reconcile built-in host capabilities"),
        );
    this.hostToolInstaller = installer;
    this.unsubscribeHostCapabilities =
      service?.onChange((host) => {
        void this.pluginRuntime?.builtin
          ?.setCapabilities(host)
          .catch((err) =>
            this.logger.error({ err }, "Failed to reconcile built-in host capabilities"),
          );
        this.updateServerCapabilities(
          buildServerCapabilities({ readiness: this.speech?.getReadiness() ?? null, host }),
        );
      }) ?? null;
  }

  public updateServerCapabilities(capabilities: ServerCapabilities | null | undefined): void {
    const next = capabilities ?? undefined;
    if (areServerCapabilitiesEqual(this.serverCapabilities, next)) {
      return;
    }
    this.serverCapabilities = next;
    this.broadcastCapabilitiesUpdate();
  }

  public async attachExternalSocket(
    ws: WebSocketLike,
    metadata?: ExternalSocketMetadata,
  ): Promise<void> {
    if (metadata?.transport === "tailnet") {
      this.incrementRuntimeCounter("tailnetExternalSocketAttached");
    } else if (metadata?.transport === "relay") {
      this.incrementRuntimeCounter("relayExternalSocketAttached");
    }
    await this.attachSocket(ws, undefined, metadata);
  }

  public async attachHubSocket(
    ws: WebSocketLike,
    options: {
      daemonId: string;
      scopes: readonly string[];
      agents: HubExecutionAgents;
    },
  ): Promise<void> {
    if (!this.acceptingConnections) {
      ws.close(WS_CLOSE_SERVER_SHUTDOWN, "Server shutting down");
      return;
    }

    const connectionLogger = this.logger.child({
      connectionKind: "hub",
      daemonId: options.daemonId,
    });
    const session = this.createSocketSession({
      clientId: `hub:${options.daemonId}`,
      appVersion: null,
      clientCapabilities: null,
      scopes: options.scopes,
      connectionLogger,
      onMessage: (message) => this.sendToClient(ws, wrapSessionMessage(message)),
      hubExecutionAgents: options.agents,
    });
    const connection: HubConnection = {
      kind: "hub",
      session,
      daemonId: options.daemonId,
      connectedAt: new Date().toISOString(),
      connectionLogger,
      socket: ws,
    };
    this.sessions.set(ws, connection);
    this.bindSocketHandlers(ws);
    connectionLogger.info("Hub session attached");
  }

  /**
   * Attach an in-process plugin session socket. The socket completes the normal
   * hello handshake (so the plugin's DaemonClient receives server_info), but its
   * `plugin:<pluginId>` clientId is reserved to this method — see the hello guard.
   * Resolves `closed` once the socket is fully detached and its session cleaned up.
   */
  public async attachPluginSocket(
    pluginId: string,
    ws: WebSocketLike,
  ): Promise<{ closed: Promise<void> }> {
    if (!this.acceptingConnections) {
      throw new Error(`Cannot attach plugin session while shutting down: ${pluginId}`);
    }
    let resolve: () => void = () => undefined;
    const closed = new Promise<void>((finish) => {
      resolve = finish;
    });
    this.pluginSocketIds.set(ws, pluginId);
    this.pluginSocketCleanup.set(ws, resolve);
    try {
      await this.attachSocket(ws, undefined, undefined, true);
    } catch (error) {
      this.pluginSocketIds.delete(ws);
      this.finishPluginSocketCleanup(ws);
      throw error;
    }
    return { closed };
  }

  private finishPluginSocketCleanup(ws: WebSocketLike): void {
    const resolve = this.pluginSocketCleanup.get(ws);
    if (!resolve) return;
    this.pluginSocketCleanup.delete(ws);
    resolve();
  }

  public prepareForShutdown(): void {
    this.acceptingConnections = false;
  }

  /** A queued message from a person gets its memories when it is delivered (spec 41 §3.1). */
  private async withQueuedMessageMemory(
    message: { recipientId: string; id: string; text: string; skillIds?: readonly string[] },
    prompt: AgentPromptInput,
  ): Promise<AgentPromptInput> {
    const memory = this.pluginRuntime?.builtinDaemon?.enabledPort("memory");
    if (!memory || !message.text.trim()) return prompt;
    try {
      const injection = await memory.prepareUserTurn({
        agentId: message.recipientId,
        text: message.text,
      });
      if (!injection) return prompt;
      await injection.commit({ messageId: message.id });
      return withMemoryBlock(prompt, injection, {
        commandFirst: Boolean(message.skillIds?.length) || startsWithCommand(message.text),
      });
    } catch (error) {
      this.logger.warn(
        { err: error, agentId: message.recipientId },
        "Memory lookup failed; sending the queued message without it",
      );
      return prompt;
    }
  }

  /** The daemon's one message queue: the app, bots, ORC, agents and finish notices share it. */
  get agentMessages() {
    return getAgentMessageDelivery({
      agentManager: this.agentManager,
      agentStorage: this.agentStorage,
      logger: this.logger,
    });
  }

  public async close(): Promise<void> {
    this.prepareForShutdown();
    this.connectedClientsNotifier.close();
    this.networkTunnel.close();
    this.sasPairing?.cancel("daemon_stopped");
    this.agentQueue.close();
    await this.connectedHosts.close();
    this.unsubscribeSpeechReadiness?.();
    this.unsubscribeSpeechReadiness = null;
    this.unsubscribeDaemonConfigChange?.();
    this.unsubscribeDaemonConfigChange = null;
    this.unsubscribeTerminalActivity?.();
    this.unsubscribeTerminalActivity = null;
    if (this.runtimeMetricsInterval) {
      clearInterval(this.runtimeMetricsInterval);
      this.runtimeMetricsInterval = null;
    }
    if (this.applicationSocketLeaseInterval) {
      clearInterval(this.applicationSocketLeaseInterval);
      this.applicationSocketLeaseInterval = null;
    }
    this.applicationSocketLease.clear();
    this.flushRuntimeMetrics({ final: true });
    this.eventLoopDelayMonitor?.disable();
    this.eventLoopDelayMonitor = null;

    const uniqueConnections = new Set<SessionConnection>([
      ...this.sessions.values(),
      ...this.externalSessionsByKey.values(),
    ]);

    const pendingSockets = new Set<WebSocketLike>(this.pendingConnections.keys());
    for (const pending of this.pendingConnections.values()) {
      if (pending.helloTimeout) {
        clearTimeout(pending.helloTimeout);
        pending.helloTimeout = null;
      }
    }

    const cleanupPromises: Promise<void>[] = [];
    for (const connection of uniqueConnections) {
      if (connection.kind === "trusted" && connection.externalDisconnectCleanupTimeout) {
        clearTimeout(connection.externalDisconnectCleanupTimeout);
        connection.externalDisconnectCleanupTimeout = null;
      }

      cleanupPromises.push(Promise.resolve(connection.session.cleanup()));
      const sockets = connection.kind === "trusted" ? connection.sockets : [connection.socket];
      for (const ws of sockets) {
        cleanupPromises.push(this.closeSocketForShutdown(ws));
      }
    }

    for (const ws of pendingSockets) {
      cleanupPromises.push(this.closeSocketForShutdown(ws));
    }

    await Promise.all(cleanupPromises);
    this.providerSnapshotManager.destroy();
    this.checkoutDiffManager.dispose();
    this.workspaceGitService.dispose();
    this.pendingConnections.clear();
    for (const requestId of this.pendingPairingRequests.keys()) {
      this.forgetPendingPairingRequest(requestId);
    }
    this.sessions.clear();
    this.socketIdentities.clear();
    this.externalSessionsByKey.clear();
    for (const clientId of this.browserToolsRegistrations.keys()) {
      this.unregisterBrowserToolsClient(clientId);
    }
    this.wss.close();
  }

  private async closeSocketForShutdown(ws: WebSocketLike): Promise<void> {
    if (ws.readyState === 3) return; // WebSocket.CLOSED

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        timer = setTimeout(() => {
          try {
            ws.terminate?.();
            resolve();
          } catch (error) {
            reject(error);
          }
        }, SHUTDOWN_SOCKET_CLOSE_GRACE_MS);
        ws.once("close", () => resolve());
        ws.close();
      });
    } finally {
      clearTimeout(timer);
    }
  }

  private sendToClient(ws: WebSocketLike, message: WSOutboundMessage): void {
    this.sendMessageToSockets([ws], message);
  }

  private async sendMessageToClientAndWait(
    ws: WebSocketLike,
    message: WSOutboundMessage,
  ): Promise<void> {
    if (!this.ensureOutboundCapacity(ws, 0)) throw new Error("Source message delivery unavailable");
    const frame = JSON.stringify(message);
    // Through the chunked transport, so a large awaited reply reaches a direct client in
    // frames it can count as progress.
    try {
      await this.sendSocketFrame(ws, frame, outboundFrameByteLength(frame), true);
    } catch (err) {
      if (ws.readyState !== 1)
        throw new Error("Source message delivery unavailable", { cause: err });
      this.logger.warn({ err }, "ws_send_failed");
      throw err;
    }
    this.runtimeMetrics.recordOutboundMessage(message, ws.bufferedAmount);
  }

  private sendMessageToSockets(sockets: Iterable<WebSocketLike>, message: WSOutboundMessage): void {
    const writableSockets = [...sockets].filter((ws) => this.ensureOutboundCapacity(ws, 0));
    if (writableSockets.length === 0) {
      return;
    }

    let payload: string;
    try {
      payload = JSON.stringify(message);
    } catch (err) {
      this.logger.warn({ err }, "ws_serialize_failed");
      return;
    }

    const payloadBytes = outboundFrameByteLength(payload);
    for (const ws of writableSockets) {
      this.sendFrameToClient(ws, payload, payloadBytes, () => {
        this.runtimeMetrics.recordOutboundMessage(message, ws.bufferedAmount);
      });
    }
  }

  private sendBinaryToClient(ws: WebSocketLike, frame: Uint8Array): void {
    this.sendFrameToClient(ws, frame, outboundFrameByteLength(frame), () => {
      this.runtimeMetrics.recordOutboundBinaryFrame(ws.bufferedAmount);
    });
  }

  private sendHelloResponse(ws: WebSocketLike, hello: WSHelloMessage): void {
    // server_info goes out before chunking or a codec applies, as a plain text frame. The client
    // learns our support from it, so it cannot decode an encoded server_info, and the relay E2EE
    // downgrade check reads it as text. frame-compression.e2e.test.ts guards this.
    this.sendToClient(ws, this.createServerInfoMessage());
    const transport = this.frameSocket(ws);
    transport.enabled = hello.capabilities?.[CLIENT_CAPS.binaryChunkingV1] === true;
    // COMPAT(frameCodecs): added in v0.12.14 (Paseo v0.20.0); older clients omit frame_codecs and stay uncompressed.
    const clientCodecs = hello.capabilities?.[CLIENT_CAPS.frameCodecs];
    transport.codec = Array.isArray(clientCodecs)
      ? this.frameCodecs.find((codec) => clientCodecs.includes(codec.id))
      : undefined;
  }

  private readonly frameCodecs: readonly FrameCodec[] = [createNodeDeflateRawCodec()];
  private readonly frameSockets = new WeakMap<WebSocketLike, FrameTransport>();

  private frameSocket(ws: WebSocketLike): FrameTransport {
    let transport = this.frameSockets.get(ws);
    if (!transport) {
      transport = new FrameTransport({
        supportsConcurrentWrites: true,
        frameBytes: ws.maxFrameBytes ?? 32 * 1024 * 1024,
        onFailure: (err) =>
          this.closePhysicalSocket({
            ws,
            logMessage: "Closing physical WebSocket after outbound framing failure",
            logFields: { err },
          }),
        onProtocolError: () => {
          ws.close(1002, "Invalid frame transport");
        },
        send: (frame, waitForDrain) => {
          const params = {
            socket: ws,
            frame,
            onHighWater: () => this.closeAtOutboundHighWater(ws),
          };
          if (waitForDrain)
            return sendBoundedPhysicalFrameAndWait(params).then((sent) => {
              if (!sent) throw new Error("Source is closed");
              return undefined;
            });
          if (!sendBoundedPhysicalFrame(params)) throw new Error("Source is closed");
        },
        deliver: (frame) =>
          this.handleRawMessage(ws, typeof frame === "string" ? frame : Buffer.from(frame)),
      });
      this.frameSockets.set(ws, transport);
    }
    return transport;
  }

  private socketBufferedAmount(ws: WebSocketLike): number | null {
    const queued = this.frameSockets.get(ws)?.queuedByteLength ?? 0;
    if (typeof ws.bufferedAmount === "number") return ws.bufferedAmount + queued;
    return queued > 0 ? queued : null;
  }

  private sendSocketFrame(
    ws: WebSocketLike,
    frame: string | Uint8Array,
    bytes: number,
    waitForDrain = false,
  ): Promise<void> {
    const transport = this.frameSocket(ws);
    const admittedBytes = transport.isWriting
      ? bytes
      : Math.min(bytes, ws.maxFrameBytes ?? 32 * 1024 * 1024);
    if (!this.ensureOutboundCapacity(ws, admittedBytes))
      return Promise.reject(new Error("Source is closed"));
    return transport.send(frame, { waitForDrain, byteLength: bytes });
  }

  private async sendBinaryToClientAndWait(ws: WebSocketLike, frame: Uint8Array): Promise<void> {
    try {
      await this.sendSocketFrame(ws, frame, frame.byteLength, true);
      this.runtimeMetrics.recordOutboundBinaryFrame(ws.bufferedAmount);
    } catch (err) {
      this.logger.warn({ err }, "ws_send_failed");
      throw err;
    }
  }

  private sendFrameToClient(
    ws: WebSocketLike,
    frame: string | Uint8Array,
    frameBytes: number,
    recordSent: () => void,
  ): void {
    try {
      void this.sendSocketFrame(ws, frame, frameBytes).then(recordSent, (err) => {
        this.logger.warn({ err }, "ws_send_failed");
      });
    } catch (err) {
      this.logger.warn({ err }, "ws_send_failed");
    }
  }

  private ensureOutboundCapacity(ws: WebSocketLike, frameBytes: number): boolean {
    if (ws.readyState !== 1) return false;
    if (
      physicalSocketHasCapacity(
        { bufferedAmount: this.socketBufferedAmount(ws) ?? undefined },
        frameBytes,
      )
    )
      return true;

    this.closeAtOutboundHighWater(ws);
    return false;
  }

  private closeAtOutboundHighWater(ws: WebSocketLike): void {
    this.closePhysicalSocket({
      ws,
      logMessage: "Closing physical WebSocket at outbound high-water mark",
      logFields: {
        bufferedAmount: ws.bufferedAmount,
        maxBufferedBytes: MAX_PHYSICAL_SOCKET_BUFFERED_BYTES,
      },
    });
  }

  private closePhysicalSocket(params: ClosePhysicalSocketParams): void {
    const { ws, logMessage, logFields } = params;
    this.sasPairing?.disconnected(ws);
    this.hostLinks.get(ws)?.close();
    this.hostLinks.delete(ws);
    this.applicationSocketLease.release(ws);
    if (ws.readyState !== 1) {
      return;
    }
    const identity = this.socketIdentities.get(ws);
    this.logger.warn(
      {
        ...(identity ? toConnectionLogFields(identity) : {}),
        ...logFields,
      },
      logMessage,
    );
    try {
      // A close frame queues behind application data, so it cannot enforce a
      // hard memory cutoff. Production transports expose terminate().
      if (ws.terminate) {
        ws.terminate();
      } else {
        ws.close();
      }
    } catch (err) {
      this.logger.warn(
        { err, ...(identity ? toConnectionLogFields(identity) : {}) },
        "ws_close_failed",
      );
    }
  }

  private sendToConnection(connection: SessionConnection, message: WSOutboundMessage): void {
    const sockets = connection.kind === "trusted" ? connection.sockets : [connection.socket];
    this.sendMessageToSockets(sockets, message);
  }

  private sendBinaryToConnection(connection: SessionConnection, frame: Uint8Array): void {
    if (connection.kind !== "trusted") {
      return;
    }
    for (const ws of connection.sockets) {
      this.sendBinaryToClient(ws, frame);
    }
  }

  private async attachSocket(
    ws: WebSocketLike,
    request?: unknown,
    metadata?: ExternalSocketMetadata,
    isPluginSocket = false,
    directAuth?: DirectSocketAuth,
  ): Promise<void> {
    if (!this.acceptingConnections) {
      try {
        ws.close(WS_CLOSE_SERVER_SHUTDOWN, "Server shutting down");
      } catch {
        // ignore close errors
      }
      return;
    }

    const requestMetadata = extractSocketRequestMetadata(request);
    const identity = createWebSocketConnectionIdentity(requestMetadata, metadata);
    this.socketIdentities.set(ws, identity);
    const connectionLogger = this.logger.child(toConnectionLogFields(identity));

    // In-process plugin sockets are trusted: they never require a signed hello
    // even when local device pairing is enforced for direct connections.
    const explicitlyPaired =
      typeof request === "object" &&
      request !== null &&
      "url" in request &&
      typeof request.url === "string" &&
      new URL(request.url, "http://localhost").searchParams.get("paired") === "1";
    const signedHelloRequired =
      !(ws instanceof VirtualHostSocket) &&
      !isPluginSocket &&
      (explicitlyPaired || this.requiresSignedHello(identity));

    const pending: PendingConnection = {
      connectionLogger,
      helloTimeout: null,
      identity,
      ...(directAuth ? { directAuth } : {}),
    };
    const helloTimeoutMs = signedHelloRequired
      ? TAILNET_PAIRING_HELLO_TIMEOUT_MS
      : HELLO_TIMEOUT_MS;
    const timeout = setTimeout(() => {
      if (this.pendingConnections.get(ws) !== pending) {
        return;
      }
      pending.helloTimeout = null;
      this.pendingConnections.delete(ws);
      pending.connectionLogger.warn(
        { ...toConnectionLogFields(identity), timeoutMs: helloTimeoutMs },
        "Closing connection due to missing hello",
      );
      try {
        ws.close(WS_CLOSE_HELLO_TIMEOUT, "Hello timeout");
      } catch {
        // ignore close errors
      }
    }, helloTimeoutMs);
    pending.helloTimeout = timeout;
    (timeout as unknown as { unref?: () => void }).unref?.();

    this.pendingConnections.set(ws, pending);
    this.incrementRuntimeCounter("connectedAwaitingHello");
    this.bindSocketHandlers(ws);

    // An external-path connection can never be served unauthenticated: reject
    // it up front when pairing is not configured, regardless of the direct-gate
    // flag. Relay is treated exactly like the tailnet here (spec 35.3): the E2EE
    // channel proves the daemon's key, the device signature proves the client.
    if ((identity.transport === "tailnet" || identity.transport === "relay") && !this.pairing) {
      this.clearPendingConnection(ws);
      pending.connectionLogger.warn(
        { ...toConnectionLogFields(identity) },
        `Rejected ${identity.transport} connection: pairing is not configured on the daemon`,
      );
      try {
        ws.close(WS_CLOSE_DAEMON_AUTH_FAILED, `${identity.transport} connections require pairing`);
      } catch {
        // ignore close errors
      }
      return;
    }

    if (signedHelloRequired) {
      // `requiresSignedHello` only returns true when `this.pairing` is wired.
      const pairing = this.pairing as PairingServerDependencies;
      const challengeNonce = pairing.challenges.issue();
      pending.challengeNonce = challengeNonce;
      pending.pairingRequestId = randomUUID();
      this.sendToClient(ws, { type: "challenge", nonce: challengeNonce });
      pending.connectionLogger.info(
        { ...toConnectionLogFields(identity), transport: identity.transport },
        "Issued pairing challenge; awaiting device identity and signed hello",
      );
    }

    pending.connectionLogger.info(
      {
        ...toConnectionLogFields(identity),
        totalPendingConnections: this.pendingConnections.size,
      },
      "Client connected; awaiting hello",
    );
  }

  private createSessionConnection(params: {
    ws: WebSocketLike;
    clientId: string;
    clientType?: WSClientType;
    clientInfo?: HelloClientInfo | null;
    appVersion: string | null;
    clientCapabilities: Record<string, unknown> | null;
    connectionLogger: pino.Logger;
    scopes?: readonly string[];
    permissions?: readonly DaemonPermission[];
    sourceId?: string;
    guestAgentId?: string | null;
    guestWorkspaceCwd?: string | null;
    onGuestActivity?: (text: string) => void;
  }): TrustedSessionConnection {
    const { ws, clientId, appVersion, clientCapabilities, connectionLogger } = params;
    let connection: TrustedSessionConnection | null = null;

    const session = this.createSocketSession({
      clientId,
      appVersion,
      clientCapabilities,
      scopes: params.scopes ?? ["*"],
      permissions: params.permissions,
      sourceId: params.sourceId,
      guestAgentId: params.guestAgentId ?? null,
      guestWorkspaceCwd: params.guestWorkspaceCwd ?? null,
      onGuestActivity: params.onGuestActivity,
      isLocalSource: (source) => this.isLocalSource(source),
      connectionLogger,
      onMessage: (msg) => {
        if (!connection) {
          return;
        }
        this.sendToConnection(connection, wrapSessionMessage(msg));
      },
      onMessageToSource: async (source, msg) => {
        if (!connection || !connection.sockets.has(source as WebSocketLike)) {
          return;
        }
        await this.sendMessageToClientAndWait(source as WebSocketLike, wrapSessionMessage(msg));
      },
      onBinaryMessage: (frame) => {
        if (!connection) {
          return;
        }
        this.sendBinaryToConnection(connection, frame);
      },
      onBinaryMessageToSource: async (source, frame) => {
        if (!connection || !connection.sockets.has(source as WebSocketLike)) {
          throw new Error("File transfer source socket is no longer attached");
        }
        await this.sendBinaryToClientAndWait(source as WebSocketLike, frame);
      },
      getTransportBufferedAmount: (source) => {
        if (!connection) {
          return null;
        }
        if (source)
          return connection.sockets.has(source as WebSocketLike)
            ? this.socketBufferedAmount(source as WebSocketLike)
            : null;
        // Tailnet-attached sockets are a WebSocketLike that doesn't expose
        // bufferedAmount. Return null when no socket gives a signal so the
        // terminal fallback can't mistake "no signal" for "client keeping up";
        // a direct ws reports its real buffered bytes (0 when drained).
        let maxBuffered: number | null = null;
        for (const socket of connection.sockets) {
          const buffered = this.socketBufferedAmount(socket);
          if (buffered !== null) maxBuffered = Math.max(maxBuffered ?? 0, buffered);
        }
        return maxBuffered;
      },
      onLifecycleIntent: (intent) => {
        this.onLifecycleIntent?.(intent);
      },
      hubRelationships: this.hubRelationships ?? undefined,
    });

    connection = {
      kind: "trusted",
      session,
      clientId,
      clientType: params.clientType ?? "mobile",
      clientInfo: params.clientInfo ?? null,
      connectedAt: new Date().toISOString(),
      appVersion,
      clientCapabilities,
      connectionLogger,
      sockets: new Set([ws]),
      externalDisconnectCleanupTimeout: null,
      directAuth: null,
    };
    session.updateClientCapabilities(clientCapabilities, ws);
    this.connectedClientsNotifier.notify();
    return connection;
  }

  /**
   * Attach a session-share GUEST socket (spec §21 / ADR-0019). Unlike the main /ws flow this skips
   * device pairing / hello (the guest already paired with a 6-digit code and holds a guest token,
   * validated by the caller). It creates a session limited to `scopes` and confined to exactly
   * `agentId` (Session's guest guard). The socket comes from the scoped ShareServer, never the main
   * daemon port — so no full-scope path is ever exposed to the tunnel.
   */
  public attachGuestSocket(
    ws: WebSocketLike,
    params: {
      agentId: string;
      scopes: readonly string[];
      workspaceCwd: string | null;
      onGuestActivity?: (text: string) => void;
    },
  ): void {
    if (!this.acceptingConnections) {
      try {
        ws.close(WS_CLOSE_SERVER_SHUTDOWN, "Server shutting down");
      } catch {
        // ignore
      }
      return;
    }
    const identity: WebSocketConnectionIdentity = {
      ...createWebSocketConnectionIdentity(extractSocketRequestMetadata(undefined), undefined),
      // A share guest arrives through a public tunnel, never from this machine.
      localChannel: false,
    };
    this.socketIdentities.set(ws, identity);
    const connectionLogger = this.logger.child({ guest: true, agentId: params.agentId });
    const pending: PendingConnection = {
      connectionLogger,
      helloTimeout: null,
      identity,
      guestGrant: {
        agentId: params.agentId,
        scopes: params.scopes,
        workspaceCwd: params.workspaceCwd,
        onGuestActivity: params.onGuestActivity,
      },
    };
    const timeout = setTimeout(() => {
      if (this.pendingConnections.get(ws) !== pending) return;
      pending.helloTimeout = null;
      this.pendingConnections.delete(ws);
      try {
        ws.close(WS_CLOSE_HELLO_TIMEOUT, "Hello timeout");
      } catch {
        // ignore
      }
    }, HELLO_TIMEOUT_MS);
    pending.helloTimeout = timeout;
    (timeout as unknown as { unref?: () => void }).unref?.();
    this.pendingConnections.set(ws, pending);
    this.incrementRuntimeCounter("connectedAwaitingHello");
    this.bindSocketHandlers(ws);
    connectionLogger.info("Guest socket attached; awaiting hello");
  }

  /**
   * Re-scope every live guest session confined to `agentId` when the host toggles that share's
   * capabilities (ADR-0019). The guest's daemon session was scoped at connect time, so without this a
   * capability granted mid-session would be denied until the guest reloads.
   */
  public updateGuestScopesForAgent(agentId: string, scopes: readonly string[]): number {
    let updated = 0;
    for (const connection of this.sessions.values()) {
      if (connection.session.updateGuestScopesIfForAgent(agentId, scopes)) updated++;
    }
    return updated;
  }

  /** A bot event the owner hears about (spec 37); recorded whether or not it is pushed. */
  public recordBotNotification(notice: {
    kind: "bot_needs_you" | "bot_task_complete" | "bot_could_not_finish";
    title: string;
    body: string;
    botId: string;
    itemId?: string;
    agentId?: string;
  }): void {
    this.notificationFeed.append({
      kind: notice.kind,
      title: notice.title,
      body: notice.body,
      target: {
        type: "bot",
        botId: notice.botId,
        ...(notice.itemId ? { itemId: notice.itemId } : {}),
        ...(notice.agentId ? { agentId: notice.agentId } : {}),
      },
    });
  }

  public async sendBotPush(payload: import("./push/index.js").PushPayload): Promise<void> {
    await this.pushNotificationSender.send({
      ...payload,
      data: { ...payload.data, serverId: this.serverId },
    });
  }

  public setBotsService(service: BotsService | null): void {
    this.botsService = service;
  }

  /** Custom API providers (spec 34): injected post-construction, like Jira. */
  public setCustomProvidersService(service: CustomProviderService | null): void {
    this.customProvidersService = service;
  }

  private createSocketSession(options: SocketSessionOptions): Session {
    let created: Session | null = null;
    created = new Session({
      creationService: this.creationService,
      connectedHosts: this.connectedHosts,
      remoteAgentCalls: () => this.remoteAgentCalls,
      sourceId: options.sourceId,
      permissions: options.permissions,
      clientId: options.clientId,
      appVersion: options.appVersion,
      clientCapabilities: options.clientCapabilities,
      scopes: options.scopes,
      guestAgentId: options.guestAgentId ?? null,
      guestWorkspaceCwd: options.guestWorkspaceCwd ?? null,
      onGuestActivity: options.onGuestActivity,
      onMessage: options.onMessage,
      onMessageToSource: options.onMessageToSource,
      onBinaryMessage: options.onBinaryMessage,
      onBinaryMessageToSource: options.onBinaryMessageToSource,
      getTransportBufferedAmount: options.getTransportBufferedAmount,
      onLifecycleIntent: options.onLifecycleIntent,
      logger: options.connectionLogger.child({ module: "session" }),
      publishWorkspaceArchiveUpdates: (workspaceIds) => this.publishWorkspaceUpdates(workspaceIds),
      onWorkspaceRecovered: async (workspace) => {
        await Promise.all(
          this.listTrustedSessions().map((activeSession) =>
            activeSession.refreshRecoveredWorkspaceForExternalMutation(workspace),
          ),
        );
      },
      publishScriptStatusUpdate: (message) => this.publishScriptStatusUpdate(message),
      downloadTokenStore: this.downloadTokenStore,
      createNetworkTunnelTicket: (permissions) =>
        this.networkTunnel.createTicket({
          principalId: options.sourceId ?? "local",
          permissions,
          sessionId: created?.getSessionId(),
        }),
      pushNotifications: this.pushNotifications,
      tunnelManager: this.tunnelManager,
      notificationFeed: this.notificationFeed,
      browserTabViewers: this.browserTabViewers,
      hostStats: this.hostStats,
      jagentdeskHome: this.jagentdeskHome,
      worktreesRoot: this.worktreesRoot,
      agentManager: this.agentManager,
      agentStorage: this.agentStorage,
      messageReceipts: this.messageReceipts,
      agentMessages: this.agentMessages,
      agentQueue: this.agentQueue,
      projectRegistry: this.projectRegistry,
      workspaceRegistry: this.workspaceRegistry,
      chatService: this.chatService,
      loopService: this.loopService,
      hostCapabilities: this.hostCapabilities,
      hostToolInstaller: this.hostToolInstaller,
      clusterRegistry: this.clusterRegistry,
      databaseRegistry: this.databaseRegistry,
      sshService: this.sshService,
      botsService: this.botsService,
      customProvidersService: this.customProvidersService,
      workspaceBaseBranch: this.workspaceBaseBranch,
      scheduleService: this.scheduleService,
      checkoutDiffManager: this.checkoutDiffManager,
      github: this.github,
      workspaceGitService: this.workspaceGitService,
      workspaceRuntimeStore: this.workspaceRuntimeStore,
      workspaceAutoName: this.workspaceAutoName,
      daemonConfigStore: this.daemonConfigStore,
      mcpBaseUrl: this.mcpBaseUrl,
      stt: () => this.speech?.resolveStt() ?? null,
      sttLanguage: this.speech?.resolveSttLanguage() ?? "en",
      tts: () => this.speech?.resolveTts() ?? null,
      speechModels: this.speech,
      terminalManager: this.terminalManager,
      providerSnapshotManager: this.providerSnapshotManager,
      providerUsageService: this.providerUsageService,
      hubExecutionAgents: options.hubExecutionAgents,
      hubRelationships: options.hubRelationships,
      pairedDevices: this.pairing?.devices,
      daemonPublicKeyB64: this.pairing?.daemonPublicKeyB64,
      pairingCodeManager: this.pairing?.pairingCodeManager,
      cancelPendingPairingRequest: ({ requestId, reason }) =>
        this.cancelPendingPairingRequest({ requestId, reason }),
      closeConnectionsForDevice: (deviceId) => this.closeConnectionsForDevice(deviceId),
      listConnectedDeviceIds: () => this.listConnectedDeviceIds(),
      listConnectedClients: (listOptions) =>
        this.listConnectedClientsForSession(created, listOptions),
      observeConnectedClients: (listener) => this.connectedClientsNotifier.observe(listener),
      isLocalSource: options.isLocalSource,
      getPasswordStatus: () => this.passwordStore.getStatus(),
      setDaemonPassword: (input) => {
        if (!created) {
          throw new Error("Session is not initialized");
        }
        return this.handleSessionSetDaemonPassword(created.getSessionId(), input);
      },
      serviceProxy: this.serviceProxy ?? undefined,
      scriptRuntimeStore: this.scriptRuntimeStore ?? undefined,
      workspaceSetupSnapshots: this.workspaceSetupSnapshots,
      workspaceSetupObservation: this.workspaceSetupObservation,
      workspaceArchiveOperations: this.workspaceArchiveOperations,
      onBranchChanged: this.onBranchChanged ?? undefined,
      getDaemonTcpPort: this.getDaemonTcpPort ?? undefined,
      getDaemonTcpHost: this.getDaemonTcpHost ?? undefined,
      serviceProxyPublicBaseUrl: this.serviceProxyPublicBaseUrl,
      resolveScriptHealth: this.resolveScriptHealth ?? undefined,
      voice: {
        turnDetection: () => this.speech?.resolveTurnDetection() ?? null,
      },
      voiceBridge: {
        registerVoiceSpeakHandler: (agentId, handler) => {
          this.voiceSpeakHandlers.set(agentId, handler);
        },
        unregisterVoiceSpeakHandler: (agentId) => {
          this.voiceSpeakHandlers.delete(agentId);
        },
        registerVoiceCallerContext: (agentId, context) => {
          this.voiceCallerContexts.set(agentId, context);
        },
        unregisterVoiceCallerContext: (agentId) => {
          this.voiceCallerContexts.delete(agentId);
        },
      },
      dictation:
        this.dictation || this.speech
          ? {
              finalTimeoutMs: this.dictation?.finalTimeoutMs,
              stt: () => this.speech?.resolveDictationStt() ?? null,
              sttLanguage: this.speech?.resolveDictationSttLanguage() ?? "en",
              getSpeechReadiness: () => this.speech!.getReadiness(),
            }
          : undefined,
      serverId: this.serverId,
      daemonVersion: this.daemonVersion,
      daemonRuntimeConfig: this.daemonRuntimeConfig,
      getWebSocketRuntimeMetrics: () => this.lastRuntimeMetricsSnapshot,
      pluginRuntime: this.pluginRuntime ?? undefined,
    });
    return created;
  }

  /**
   * ADR-0065: a socket that opens with `tunnel_hello` carries a single-use ticket minted by an
   * authenticated session with `workspace.write`; the ticket is its authentication. From here on
   * the socket belongs to the tunnel session and this server ignores its frames.
   */
  private handleTunnelHello(params: {
    ws: WebSocketLike;
    message: WSTunnelHelloMessage;
    pending: PendingConnection;
  }): void {
    const { ws, message, pending } = params;
    // A routed channel also carries the physical host link's authority ceiling (Paseo #11561).
    const admittedCeiling = this.virtualAdmissions.get(ws)?.permissions ?? null;
    this.clearPendingConnection(ws);
    this.socketIdentities.delete(ws);
    this.applicationSocketLease.release(ws);

    const redeemed = this.networkTunnel.redeemTicket(message.ticket);
    if (!redeemed) {
      pending.connectionLogger.warn("Rejected tunnel_hello with invalid or expired ticket");
      this.rejectTunnelHello(
        ws,
        "invalid_ticket",
        "Tunnel ticket is invalid, expired, or already used",
      );
      return;
    }

    if (
      !redeemed.permissions.includes("workspace.write") ||
      (admittedCeiling && !admittedCeiling.includes("workspace.write"))
    ) {
      pending.connectionLogger.warn(
        { principalId: redeemed.principalId },
        "Rejected tunnel_hello lacking workspace.write permission",
      );
      this.rejectTunnelHello(
        ws,
        "unauthorized",
        "Principal is not authorized to open network tunnels",
      );
      return;
    }

    // Mark handed off synchronously before attaching TunnelSession so subsequent
    // binary frames (including pipelined frames on EncryptedRelaySocket) bypass
    // WebSocketServer and FrameTransport completely.
    this.handedOffTunnelSockets.add(ws);
    this.frameSockets.delete(ws);
    this.networkTunnel.attachTunnelSocket(ws, {
      principalId: redeemed.principalId,
      sessionId: redeemed.sessionId,
      logger: pending.connectionLogger,
    });
  }

  private rejectTunnelHello(ws: WebSocketLike, code: string, message: string): void {
    const closeSocket = () => {
      try {
        ws.close(WS_CLOSE_DAEMON_AUTH_FAILED, message);
      } catch {
        // ignore close errors
      }
    };
    try {
      const payload = JSON.stringify({ type: "tunnel_error", code, message });
      const sendResult = ws.send(payload);
      if (sendResult && typeof sendResult.then === "function") {
        void sendResult.catch(() => undefined).finally(closeSocket);
        return;
      }
    } catch {
      // fall through to close
    }
    closeSocket();
  }

  private clearPendingConnection(ws: WebSocketLike): PendingConnection | null {
    const pending = this.pendingConnections.get(ws);
    if (!pending) {
      return null;
    }
    if (pending.helloTimeout) {
      clearTimeout(pending.helloTimeout);
      pending.helloTimeout = null;
    }
    this.pendingConnections.delete(ws);
    return pending;
  }

  /**
   * Fail-closed tailnet gate: a tailnet hello must carry a valid signed
   * challenge response from a paired device. Returns true when the hello may
   * proceed, false when the socket was closed for authorization failure.
   */
  /**
   * Whether this connection must complete a challenge-bound signed hello from a
   * paired device before any RPC is processed. Always required for tailnet;
   * also required for direct/loopback when the daemon is configured to enforce
   * device pairing locally (ADR-0010). Requires `this.pairing` to be wired.
   */
  private requiresSignedHello(identity: WebSocketConnectionIdentity): boolean {
    if (!this.pairing) {
      return false;
    }
    if (identity.transport === "tailnet" || identity.transport === "relay") {
      return true;
    }
    return this.pairing.requireSignedHelloForDirect === true;
  }

  private verifyTailnetSignedHello(params: {
    ws: WebSocketLike;
    message: WSHelloMessage;
    pending: PendingConnection;
  }): boolean {
    const { ws, message, pending } = params;
    // Bind the response to the nonce issued on this exact socket. The global
    // nonce store is intentionally shared for single-use/replay protection,
    // but it must not let a valid signature for another socket's challenge
    // authorize this connection.
    if (!pending.challengeNonce || message.nonce !== pending.challengeNonce) {
      this.pairing?.challenges.consume(pending.challengeNonce ?? "");
      this.incrementRuntimeCounter("tailnetSignedHelloRejected");
      this.clearPendingConnection(ws);
      pending.connectionLogger.warn(
        {
          ...toConnectionLogFields(pending.identity),
          reason: "challenge nonce mismatch",
        },
        "Rejected tailnet hello: challenge nonce is not bound to this socket",
      );
      try {
        ws.close(WS_CLOSE_DAEMON_AUTH_FAILED, "Authorization failed");
      } catch {
        // ignore close errors
      }
      return false;
    }
    const verification = this.pairing
      ? verifySignedHello({
          nonce: message.nonce,
          signature: message.signature,
          devicePublicKeyB64: message.devicePublicKeyB64,
          transport: pending.identity.transport,
          challenges: this.pairing.challenges,
          devices: this.pairing.devices,
          tailnetNodeId:
            pending.identity.transport === "tailnet"
              ? (pending.identity.tailnetNodeId ?? "")
              : undefined,
        })
      : { ok: false as const, reason: "pairing is not configured" };
    if (!verification.ok) {
      this.incrementRuntimeCounter("tailnetSignedHelloRejected");
      this.clearPendingConnection(ws);
      pending.connectionLogger.warn(
        {
          ...toConnectionLogFields(pending.identity),
          reason: verification.reason,
        },
        "Rejected tailnet hello: signed challenge verification failed",
      );
      try {
        ws.close(WS_CLOSE_DAEMON_AUTH_FAILED, "Authorization failed");
      } catch {
        // ignore close errors
      }
      return false;
    }
    this.incrementRuntimeCounter("tailnetSignedHelloAccepted");
    pending.identity.clientId = message.clientId;
    if (message.devicePublicKeyB64) {
      const device = this.pairing?.devices.getByPublicKey(message.devicePublicKeyB64);
      if (device) {
        pending.identity.deviceId = device.deviceId;
        this.pairing?.devices.markSeen(device.deviceId, Date.now());
      }
    }
    pending.connectionLogger.info(
      { ...toConnectionLogFields(pending.identity) },
      "Tailnet signed hello verified",
    );
    return true;
  }

  private verifyHelloTransport(params: {
    ws: WebSocketLike;
    message: WSHelloMessage;
    pending: PendingConnection;
  }): boolean {
    const { ws, message, pending } = params;
    // Session-share guests (ADR-0019) authenticate by their guest token (already validated by the
    // scoped ShareServer before this socket was attached), not by a signed/device hello.
    if (
      !(ws instanceof VirtualHostSocket) &&
      !pending.guestGrant &&
      !this.pluginSocketIds.has(ws) &&
      (this.requiresSignedHello(pending.identity) || !!pending.challengeNonce) &&
      !this.verifyTailnetSignedHello(params)
    ) {
      return false;
    }

    if (message.protocolVersion !== WS_PROTOCOL_VERSION) {
      this.clearPendingConnection(ws);
      pending.connectionLogger.warn(
        {
          receivedProtocolVersion: message.protocolVersion,
          expectedProtocolVersion: WS_PROTOCOL_VERSION,
        },
        "Rejected hello due to protocol version mismatch",
      );
      try {
        ws.close(WS_CLOSE_INCOMPATIBLE_PROTOCOL, "Incompatible protocol version");
      } catch {
        // ignore close errors
      }
      return false;
    }

    if (message.routed && !(ws instanceof VirtualHostSocket)) {
      ws.close(1008, "Routed hello requires a host channel");
      return false;
    }
    return true;
  }

  private resolveHostAdmission(
    ws: WebSocketLike,
    message: WSHelloMessage,
    pending: PendingConnection,
  ) {
    const admission = this.virtualAdmissions.get(ws);
    const granted = admission?.permissions ?? OWNER_PERMISSIONS;
    const permissions = message.sessionPermissions
      ? granted.filter((p) => message.sessionPermissions!.includes(p))
      : granted;
    const principalId = admission?.principalId ?? pending.identity.deviceId ?? "local";
    return { permissions, principalId };
  }

  private handleHello(params: {
    ws: WebSocketLike;
    message: WSHelloMessage;
    pending: PendingConnection;
  }): void {
    const { ws, message, pending } = params;

    if (!this.verifyHelloTransport(params)) return;
    const { permissions, principalId } = this.resolveHostAdmission(ws, message, pending);
    const clientId = message.clientId.trim();
    if (clientId.length === 0) {
      this.clearPendingConnection(ws);
      pending.connectionLogger.warn("Rejected hello with empty clientId");
      try {
        ws.close(WS_CLOSE_INVALID_HELLO, "Invalid hello");
      } catch {
        // ignore close errors
      }
      return;
    }

    // Reserved-clientId guard. `plugin:<id>` and `hub:<id>` name in-process,
    // trusted sessions. Only a socket registered via attachPluginSocket may claim
    // a `plugin:` clientId, and only its own `plugin:<pluginId>`. Any network
    // socket claiming a reserved prefix is rejected — this is the auth invariant
    // that keeps a tailnet node from impersonating a daemon-internal session.
    if (this.rejectsReservedClientId(ws, pending, clientId)) {
      return;
    }

    this.clearPendingConnection(ws);
    pending.identity.clientId = clientId;
    if (message.appVersion) {
      pending.identity.appVersion = message.appVersion;
    }
    const existing = this.externalSessionsByKey.get(`${principalId}:${clientId}`);
    if (existing) {
      this.resumeExistingExternalSession({ ws, message, pending, existing });
      return;
    }

    const connectionLogger = pending.connectionLogger.child({ clientId });
    this.incrementRuntimeCounter("helloNew");
    const connection = this.createSessionConnection({
      ws,
      clientId,
      clientType: message.clientType,
      clientInfo: message.clientInfo ?? null,
      appVersion: message.appVersion ?? null,
      clientCapabilities: message.capabilities ?? null,
      connectionLogger,
      scopes: pending.guestGrant?.scopes,
      permissions,
      sourceId: principalId,
      guestAgentId: pending.guestGrant?.agentId ?? null,
      guestWorkspaceCwd: pending.guestGrant?.workspaceCwd ?? null,
      onGuestActivity: pending.guestGrant?.onGuestActivity,
    });
    connection.principalId = principalId;
    connection.directAuth = pending.directAuth ?? null;
    connection.session.setRouted(ws instanceof VirtualHostSocket);
    this.sessions.set(ws, connection);
    this.externalSessionsByKey.set(`${principalId}:${clientId}`, connection);
    pending.identity.sessionId = connection.session.getSessionId();
    this.syncBrowserToolsClientRegistration(connection);
    this.sendHelloResponse(ws, message);
    this.replayPendingPairingRequests(ws, pending.identity.transport);
    connection.connectionLogger.info(
      {
        ...toConnectionLogFields(pending.identity),
        resumed: false,
        totalSessions: this.sessions.size,
      },
      "Client connected via hello",
    );
  }

  /**
   * Reserved-clientId guard. `plugin:<id>` and `hub:<id>` name in-process, trusted
   * sessions. Only a socket registered via attachPluginSocket may claim a `plugin:`
   * clientId, and only its own `plugin:<pluginId>`. Any network socket claiming a
   * reserved prefix is rejected — the auth invariant that keeps a tailnet node from
   * impersonating a daemon-internal session. Returns true when the socket was closed.
   */
  private rejectsReservedClientId(
    ws: WebSocketLike,
    pending: PendingConnection,
    clientId: string,
  ): boolean {
    const reservedPluginId = this.pluginSocketIds.get(ws);
    const expectedPluginClientId = reservedPluginId ? `plugin:${reservedPluginId}` : null;
    const claimsReservedPrefix = clientId.startsWith("plugin:") || clientId.startsWith("hub:");
    const violates =
      (expectedPluginClientId !== null && clientId !== expectedPluginClientId) ||
      (expectedPluginClientId === null && claimsReservedPrefix);
    if (!violates) {
      return false;
    }
    this.clearPendingConnection(ws);
    pending.connectionLogger.warn({ clientId }, "Rejected reserved clientId");
    try {
      ws.close(WS_CLOSE_INVALID_HELLO, "Invalid plugin clientId");
    } catch {
      // ignore close errors
    }
    return true;
  }

  /**
   * True when `source` is a socket on this machine. A routed socket (another host's session) and
   * an in-process plugin socket never are, whatever their transport looks like.
   */
  private isLocalSource(source: object | undefined): boolean {
    if (!source) return false;
    const ws = source as WebSocketLike;
    if (ws instanceof VirtualHostSocket || this.pluginSocketIds.has(ws)) return false;
    return this.socketIdentities.get(ws)?.localChannel === true;
  }

  private resumeExistingExternalSession(params: {
    ws: WebSocketLike;
    message: WSHelloMessage;
    pending: PendingConnection;
    existing: TrustedSessionConnection;
  }): void {
    const { ws, message, pending, existing } = params;
    this.incrementRuntimeCounter("helloResumed");
    if (existing.externalDisconnectCleanupTimeout) {
      clearTimeout(existing.externalDisconnectCleanupTimeout);
      existing.externalDisconnectCleanupTimeout = null;
    }
    const admission = this.virtualAdmissions.get(ws);
    const granted = admission?.permissions ?? OWNER_PERMISSIONS;
    existing.session.setPermissions(
      message.sessionPermissions
        ? granted.filter((p) => message.sessionPermissions!.includes(p))
        : granted,
    );
    const newAppVersion = message.appVersion ?? null;
    if (newAppVersion && newAppVersion !== existing.appVersion) {
      existing.appVersion = newAppVersion;
      existing.session.updateAppVersion(newAppVersion);
    }
    const newClientCapabilities = message.capabilities ?? null;
    // COMPAT(selectiveAgentTimeline): added in v0.1.106. Every capable resumed
    // hello resets membership before server_info so stale retained-session
    // state cannot leak. Remove after 2027-01-12.
    existing.session.updateClientCapabilities(newClientCapabilities, ws);
    if (
      JSON.stringify(existing.clientCapabilities ?? null) !==
      JSON.stringify(newClientCapabilities ?? null)
    ) {
      existing.clientCapabilities = newClientCapabilities;
      this.syncBrowserToolsClientRegistration(existing);
    }
    existing.sockets.add(ws);
    this.sessions.set(ws, existing);
    existing.clientType = message.clientType;
    if (message.clientInfo) existing.clientInfo = message.clientInfo;
    existing.directAuth = pending.directAuth ?? null;
    this.connectedClientsNotifier.notify();
    pending.identity.sessionId = existing.session.getSessionId();
    this.syncBrowserToolsClientRegistration(existing);
    this.sendHelloResponse(ws, message);
    this.replayPendingPairingRequests(ws, pending.identity.transport);
    pending.connectionLogger.info(
      {
        ...toConnectionLogFields(pending.identity),
        resumed: true,
        totalSessions: this.sessions.size,
      },
      "Client connected via hello",
    );
  }

  private buildServerInfoStatusPayload(): ServerInfoStatusPayload {
    const machineKind = getCachedHostMachineKind();
    return {
      status: "server_info",
      serverId: this.serverId,
      hostname: getHostName(),
      version: this.daemonVersion,
      ...(machineKind ? { machineKind } : {}),
      // COMPAT(desktopManaged): added in v0.1.X, remove optional parsing after 2027-01-16.
      desktopManaged: this.daemonRuntimeConfig?.desktopManaged === true,
      passwordConfigured: this.passwordStore.getStatus().configured,
      passwordManagedByEnv: this.passwordStore.getStatus().managedByEnv,
      ...(this.serverCapabilities ? { capabilities: this.serverCapabilities } : {}),
      // Spec 07.8.6 / 15.12: this host's embedded Tailscale node.
      ...(() => {
        const tailscale = this.daemonRuntimeConfig?.getTailscaleControl?.() ?? null;
        return tailscale ? { tailscale: tailscale.getStatus() } : {};
      })(),
      // Spec 35.4: hosts paired before relay existed learn the second path from
      // here. `daemonPublicKeyB64` is the Noise static key the app pins.
      ...(() => {
        const relay = this.daemonRuntimeConfig?.getRelayConfig?.() ?? null;
        const daemonPublicKeyB64 = this.pairing?.daemonPublicKeyB64;
        return relay?.enabled && relay.endpoint && daemonPublicKeyB64
          ? {
              relay: {
                endpoint: relay.endpoint,
                useTls: relay.useTls,
                daemonPublicKeyB64,
              },
            }
          : {};
      })(),
      features: {
        connectedHosts: true,
        hostMultiplexing: true,
        // COMPAT(remoteAgentCalls): added in v0.15.0, remove gate after 2027-06-24.
        remoteAgentCalls: true,
        // COMPAT(remoteApprovals): added in v0.16.0, remove gate after 2027-06-25 (ADR-0096).
        remoteApprovals: true,
        providerOptionControls: true,
        entityMetadata: true,
        agentProfiles: true,
        agentConfigApply: true,
        // COMPAT(networkTunnel): added in v0.12.4, remove gate after 2027-05-26.
        networkTunnel: true,
        // COMPAT(routedNetworkTunnel): added in v0.12.11, remove gate after 2027-06-01.
        routedNetworkTunnel: true,
        // COMPAT(providerShownModels): added in v0.12.8, remove gate after 2027-06-01.
        providerShownModels: true,
        // COMPAT(uploadedImageAttachments): added in v0.12.8, remove gate after 2027-06-01.
        uploadedImageAttachments: true,
        // COMPAT(tunnelProviders): added in v0.12.8, remove gate after 2027-06-01.
        ...(this.tunnelManager ? { tunnelProviders: true } : {}),
        // COMPAT(workspaceScriptTunnels): added in v0.12.11, remove gate after 2027-06-04.
        ...(this.tunnelManager ? { workspaceScriptTunnels: true } : {}),
        creationLifecycle: true,
        workspaceSetupObservation: true,
        providerInstallation: true,
        binaryChunkingV1: true,
        ...(this.frameCodecs.length > 0
          ? { frameCodecs: this.frameCodecs.map((codec) => codec.id) }
          : {}),
        workspaceBaseBranch: true,
        // COMPAT(checkoutWorktreeList): added after v0.16.2, remove gate after 2027-11-19.
        checkoutWorktreeList: true,
        // COMPAT(worktreeRefActions): added after v0.16.2, remove gate after 2027-11-19.
        worktreeRefActions: true,
        backgroundAgents: true,
        // COMPAT(providersSnapshot): keep optional until all clients rely on snapshot flow.
        providersSnapshot: true,
        usageSources: true,
        usageSetting: true,
        // COMPAT(checkoutForgeSetAutoMerge): added in v0.1.106, remove old
        // checkoutGithubSetAutoMerge fallback after 2026-12-28.
        checkoutForgeSetAutoMerge: true,
        // COMPAT(checkoutGithubSetAutoMerge): added in v0.1.75, remove gate after 2026-11-13.
        checkoutGithubSetAutoMerge: true,
        githubCheckDetails: true,
        // COMPAT(forgeCheckDetails): added in v0.1.106, remove githubCheckDetails fallback after 2026-12-28.
        forgeCheckDetails: true,
        // COMPAT(forgeSearch): added in v0.1.106, remove github_search fallback after 2026-12-28.
        forgeSearch: true,
        // COMPAT(daemonStatusRpc): added in v0.1.76, remove gate after 2026-11-18.
        ...(this.advertiseDaemonStatusRpc ? { daemonStatusRpc: true } : {}),
        // COMPAT(pushTokenRevocation): added in v0.12.2, remove gate after 2027-05-27.
        pushTokenRevocation: true,
        // COMPAT(pushNotificationPreferences): added in v0.12.2, remove gate after 2027-06-01.
        pushNotificationPreferences: true,
        speechSettings: true,
        // ADR-0051: released v0.9.x apps require this flag to request ANSI restore; retain forever.
        "terminal-restore-modes": true,
        // COMPAT(terminalInputModeReplay): added in v0.2.6, remove gate after 2027-02-02.
        "terminal-input-mode-replay": true,
        // COMPAT(terminalSizeOwnership): added in v0.2.6, remove gate after 2027-02-02.
        "terminal-size-ownership": true,
        // COMPAT(terminalPaletteOwnership): added in v0.12.8, remove gate after 2027-06-01.
        "terminal-palette-ownership": true,
        // COMPAT(terminalGraphemeWidths): added in v0.9.59, remove gate after 2027-05-01.
        "terminal-grapheme-widths": true,
        // COMPAT(rewind): added in v0.1.X, drop the gate when floor >= v0.1.X.
        rewind: true,
        // COMPAT(agentTimelinePromptIndex): added in v0.2.X, drop the gate when floor >= v0.2.X.
        agentTimelinePromptIndex: true,
        // COMPAT(agentHistorySearch): added in v0.3.0, remove gate after 2027-02-07.
        agentHistorySearch: true,
        // COMPAT(checkoutRefresh): added in v0.1.86, remove gate after 2026-11-29.
        checkoutRefresh: true,
        // COMPAT(workspaceMultiplicity): added in v0.1.97, drop the gate when floor >= v0.1.97
        workspaceMultiplicity: true,
        // COMPAT(projectRemove): added in v0.1.97, drop the gate when floor >= v0.1.97.
        projectRemove: true,
        // COMPAT(projectAdd): added in v0.1.97, drop the gate when floor >= v0.1.97.
        projectAdd: true,
        // COMPAT(projectList): added in v0.2.4, drop the gate when floor >= v0.2.4.
        projectList: true,
        // COMPAT(projectSuggestions): added in v0.14.1, remove gate after 2027-05-01.
        projectSuggestions: true,
        // COMPAT(worktreeRestore): keep through 2027-01-11 for clients older than v0.1.105.
        worktreeRestore: true,
        // COMPAT(workspaceRecovery): added in v0.1.105, remove after 2027-01-11 once daemon floor >= v0.1.105.
        workspaceRecovery: true,
        // COMPAT(archivedAgentsFilter): added in v0.14.1, remove gate after 2027-06-08.
        archivedAgentsFilter: true,
        // COMPAT(workspaceArchiveUndo): added in v0.15.3, remove gate after 2027-05-06.
        workspaceArchiveUndo: true,
        // COMPAT(workspaceFileEditing): added in v0.2.0, remove after 2027-01-18 once daemon floor >= v0.2.0.
        workspaceFileEditing: true,
        fileByteWrites: true,
        // COMPAT(providerUsageList): added in v0.1.98, drop the gate when daemon floor >= v0.1.98.
        providerUsageList: true,
        // COMPAT(agentDetach): added in v0.1.98, remove gate after 2026-12-19 once daemon floor >= v0.1.98.
        agentDetach: true,
        // COMPAT(agentThinkingUpdate): added in v0.2.4, remove gate after 2027-01-28.
        agentThinkingUpdate: true,
        // COMPAT(daemonDiagnostics): added in v0.1.100, remove gate after 2026-12-25 once daemon floor >= v0.1.100.
        daemonDiagnostics: true,
        // COMPAT(daemonSelfUpdate): added in v0.1.93, remove gate after 2026-12-13.
        daemonSelfUpdate: this.daemonRuntimeConfig?.desktopManaged !== true,
        // COMPAT(terminalsSurviveRestart): added in v0.12.0, remove gate after 2027-04-21.
        terminalsSurviveRestart: true,
        resumeOnStartupSetting: true,
        // COMPAT(idleRuntimeCleanupSetting): added in v0.9.59, remove gate after 2027-05-24.
        idleRuntimeCleanupSetting: true,
        // COMPAT(agentDetachedStopAll): added in v0.12.7, remove gate after 2027-06-01.
        agentDetachedStopAll: true,
        // COMPAT(metadataGenerationInstructions): added in v0.12.3, remove gate after 2027-06-01.
        metadataGenerationInstructions: true,
        // COMPAT(crossProviderContinuity): added in v0.10.2, remove gate after 2027-05-26.
        crossProviderContinuity: true,
        // COMPAT(durableContext): added in v0.10.2, remove gate after 2027-05-26.
        durableContext: true,
        // COMPAT(agentForkContext): added in v0.1.102, remove gate after 2026-12-28.
        agentForkContext: true,
        // COMPAT(agentForkContextCursor): added in v0.1.108, remove gate after 2027-01-14.
        agentForkContextCursor: true,
        // Fast fork (spec 41 §6).
        agentNativeFork: true,
        // COMPAT(providerSubagents): added in v0.1.107, remove gate after 2027-01-12.
        providerSubagents: true,
        // COMPAT(agentBackgroundWork): added after v0.11.0-beta.5, remove gate after 2027-04-06.
        agentBackgroundWork: true,
        // COMPAT(agentBackgroundWorkStop): added after v0.15.0, remove after 2027-05-03.
        agentBackgroundWorkStop: true,
        // COMPAT(backgroundWorkOutput): added in v0.12.0, remove gate after 2027-05-27.
        backgroundWorkOutput: true,
        // COMPAT(backgroundWorkSources): added in v0.12.3, remove gate after 2027-05-28.
        backgroundWorkSources: true,
        // COMPAT(backgroundWorkActivity): added in v0.12.4, remove gate after 2027-05-29.
        backgroundWorkActivity: true,
        // COMPAT(agentProgress): added in v0.12.6, remove gate after 2027-06-01.
        agentProgress: true,
        // COMPAT(agentDetached): added in v0.12.6, remove gate after 2027-06-01.
        agentDetached: true,
        // COMPAT(projectedSubagentTimeline): added after v0.8.0, remove gates after 2027-03-14; retain advertisement.
        projectedSubagentTimeline: true,
        // COMPAT(selectiveSubagentTimeline): added in v0.16.0, remove after 2027-06-25.
        selectiveSubagentTimeline: true,
        wholeTurnTimeline: true,
        // COMPAT(providerSubagentNesting): added in v0.7, remove gate after 2027-03-04.
        providerSubagentNesting: true,
        // COMPAT(workspacePinning): added in v0.1.107, remove gate after 2027-01-12.
        workspacePinning: true,
        // COMPAT(hubRelationship): added in v0.1.X, drop the gate when floor >= v0.1.X.
        hubRelationship: true,
        // COMPAT(projectGithubClone): added in v0.1.108, remove gate after 2027-01-15.
        projectGithubClone: true,
        // COMPAT(workspaceGithubRepositorySearch): added in v0.1.108, remove gate after 2027-01-15.
        workspaceGithubRepositorySearch: true,
        // COMPAT(projectCreateDirectory): added in v0.1.108, remove gate after 2027-01-15.
        projectCreateDirectory: true,
        // COMPAT(commitsList): added in v0.1.110, remove gate after 2027-01-16.
        commitsList: true,
        // COMPAT(commitBaseClassification): added in v0.2.0, remove gate after 2027-01-23.
        commitBaseClassification: true,
        // COMPAT(providerRemoval): added in v0.1.105, drop the gate when floor >= v0.1.105.
        providerRemoval: true,
        // COMPAT(importSessionWorkspaceTarget): added in v0.1.110, remove gate after 2027-01-16.
        importSessionWorkspaceTarget: true,
        // COMPAT(importSessionSearch): added in v0.7.3, remove gate after 2027-03-02.
        importSessionSearch: true,
        // COMPAT(forgeProviders): added in v0.1.106, drop the gate when daemon floor >= v0.1.106.
        forgeProviders: true,
        // COMPAT(selectiveAgentTimeline): added in v0.1.106, remove after 2027-01-12.
        selectiveAgentTimeline: true,
        // COMPAT(timelineFreshnessCheck): added in v0.9.59, remove after 2027-05-25.
        timelineFreshnessCheck: true,
        // COMPAT(canonicalSubmittedPrompts): added in v0.2.6, remove gate after 2027-01-30.
        canonicalSubmittedPrompts: true,
        workspaceSortTimes: true,
        agentMessageProvenance: true,
        agentMessageBatching: true,
        // COMPAT(agentActiveTurnBehaviors): added in v0.9.59, remove gate after 2027-05-24.
        agentActiveTurnBehaviors: true,
        // COMPAT(nonAgentMessageQueue): added in v0.18.2, remove gate after 2027-06-01.
        nonAgentMessageQueue: true,
        // COMPAT(agentMessageQueue): added in v0.12.11, remove gate after 2027-06-01.
        agentMessageQueue: true,
        // COMPAT(stableProjectIdentity): added in v0.1.109, remove gate after 2027-01-15.
        stableProjectIdentity: true,
        // COMPAT(workspaceScriptManagement): added in v0.1.105, remove gate after 2027-01-10.
        workspaceScriptManagement: true,
        // COMPAT(projectCustomIcon): added in v0.2.0, remove after 2027-01-20.
        projectCustomIcon: true,
        // Forge Hub (spec 19 / ADR-0015). Milestone A: connections + repos + PR read.
        // Milestone B (GitHub): code (branch/commit/compare), review, merge, CI.
        forgeHub: true,
        forgeHubCode: true,
        forgeHubReview: true,
        forgeHubPipelines: true,
        // Milestone C: auto-merge, artifacts, releases/tags, and issues.
        forgeHubReleases: true,
        forgeHubIssues: true,
        // CLI detect + guided auto-install (spec §19.3.5 / §19.3.6 / ADR-0016).
        forgeHubCliInstall: true,
        // App-driven device-flow sign-in (gh/glab OAuth device flow in a pty).
        forgeHubLogin: true,
        // SSH servers (spec 25 / milestone S1): daemon-side SSH client, storage,
        // connect engine, and SSH terminal sessions.
        // COMPAT(sshServers): added after v0.8.0, remove gate after 2027-03-01; retain advertisement.
        sshServers: true,
        // The Sideload built-in's state masks these.
        sideload: true,
        sideloadHostBrowse: true,
        ...this.builtinFeatureFlags(),
        // Argo CD (spec 30 / ADR-0034); the built-in plugin state below gates it per host.
        argocd: true,
        // Jira (spec 29 / ADR-0034): the built-in plugin owns the service; its state masks this.
        jira: true,
        // SigNoz (spec 43 / ADR-0069): the built-in plugin state masks this (default off).
        signoz: true,
        // Sentry (spec 44 / ADR-0070): the built-in plugin state masks this (default off).
        sentry: true,
        // MCP Manager (spec 46 / ADR-0078): the built-in plugin state masks this (default on).
        mcpManager: true,
        // Remote devices (spec 45 / ADR-0072): the built-in plugin state masks this (default on).
        remoteDevices: true,
        // Adaptive live view up to 20 fps (ADR-0074 §2).
        remoteDevicesLive15: true,
        // H.264 live view, cursor, clipboard (ADR-0076); masked with the plugin.
        remoteDevicesVideo: true,
        // Sims smooth screen + direct typing (ADR-0080); masked with the devices plugin.
        simsSmoothScreen: true,
        // Device co-control (ADR-0074 §1): Pause agent / Resume agent; masked with the plugin.
        remoteDevicesCoControl: true,
        // Advertise the plugin management surface only when a PluginService is
        // wired; without it the plugin.* RPCs return empty/disabled results.
        ...(this.pluginRuntime
          ? {
              plugins: true,
              pluginManagement: true,
              pluginLogs: true,
              pluginSourceInstallation: true,
              pluginSourceUpdates: true,
              pluginThemes: true,
              pluginSettings: true,
              pluginSubscriptions: true,
              // COMPAT(pluginNotifications): added in v0.12.2, remove gate after 2027-06-01.
              pluginNotifications: true,
              explicitEventSubscriptions: true,
            }
          : {}),
        // COMPAT(usageReportUpdates): added in v0.12.8 (Paseo v0.18.2), remove gate after 2027-05-27.
        usageReportUpdates: true,
        // Relay second path (spec 35 / ADR-0048): with it the pairing offer
        // carries `relay` and server_info carries the descriptor above.
        relay: this.daemonRuntimeConfig?.getRelayConfig?.()?.enabled === true,
        ...(this.pluginRuntime?.builtin
          ? { builtinPlugins: true, ...this.pluginRuntime.builtin.featureFlags() }
          : {}),
        checkoutDiffAll: true,
        // COMPAT(notificationFeed): added in v0.12.3, remove gate after 2027-06-01.
        notificationFeed: true,
        // COMPAT(browserTabsView): added in v0.12.6, remove gate after 2027-06-01.
        ...(this.browserTabViewers ? { browserTabsView: true } : {}),
        // COMPAT(hostStats): added in v0.12.4, remove gate after 2027-06-01.
        hostStats: true,
        workspaceRequestReceipts: true,
        backgroundWorkspaces: true,
        // COMPAT(connectedClients): added in v0.12.11, remove gate after 2027-06-04.
        connectedClients: true,
        // COMPAT(daemonPasswordManagement): added in v0.12.14 (Paseo v0.20.0), remove gate after 2027-06-15.
        daemonPasswordManagement: true,
        // COMPAT(pluginToolGroups): added in v0.12.11, remove gate after 2027-06-04.
        pluginToolGroups: true,
        // COMPAT(tailscaleHost): added in v0.12.14, remove gate after 2027-06-06.
        ...(this.daemonRuntimeConfig?.getTailscaleControl
          ? {
              tailscaleHost: true,
              // COMPAT(tailscaleSwitch): added in v0.12.14, remove gate after 2027-06-07.
              tailscaleSwitch: true,
            }
          : {}),
      },
    };
  }

  private createServerInfoMessage(): WSOutboundMessage {
    return {
      type: "session",
      message: {
        type: "status",
        payload: this.buildServerInfoStatusPayload(),
      },
    };
  }

  /** Sideload notices (26.6) reach a phone that is not connected. */
  public sendSideloadPush(notice: { title: string; body: string }): void {
    void this.pushNotificationSender
      .send({ title: notice.title, body: notice.body, data: { serverId: this.serverId } })
      .catch((err) => {
        this.logger.warn({ err }, "Failed to send sideload push notification");
      });
  }

  /** Capabilities of migrated built-ins; plugin state then filters them like the others. */
  private builtinFeatureFlags(): Record<string, true> {
    const daemon = this.pluginRuntime?.builtinDaemon;
    return {
      // Autonomous run (spec §20 / ADR-0017). Gates the whole autorun.* surface; autorunApproval
      // gates the per-action-approval mode toggle (§20.7.3).
      ...(daemon?.port("autorun") ? { autorun: true, autorunApproval: true } : {}),
      // Spec mode (spec 28 / ADR-0030): agent.spec_mode.* surface.
      ...(daemon?.port("specMode") ? { specMode: true } : {}),
      // Session sharing (spec §21 / ADR-0018); plugin state turns it off by default.
      ...(daemon ? { sessionSharing: true } : {}),
    };
  }

  /** Push notification on behalf of a built-in feature (docs/builtin-plugins.md). */
  public sendBuiltinPush(notice: {
    title: string;
    body: string;
    data?: Record<string, string>;
  }): void {
    void this.pushNotificationSender
      .send({
        title: notice.title,
        body: notice.body,
        data: { serverId: this.serverId, ...notice.data },
      })
      .catch((err) => {
        this.logger.warn({ err, title: notice.title }, "Failed to send built-in push notification");
      });
  }

  private broadcastCapabilitiesUpdate(): void {
    this.broadcast(this.createServerInfoMessage());
  }

  /** Re-sends `server_info` to every client, e.g. when the Tailscale state changes (07.8.7). */
  public broadcastServerInfo(): void {
    this.broadcast(this.createServerInfoMessage());
  }

  private async handleSessionSetDaemonPassword(
    callerSessionId: string,
    input: { password: string | null; currentPassword?: string },
  ): Promise<{ passwordConfigured: boolean; disconnectedSessionCount: number }> {
    // JAgentDesk has no local credential: any caller changing or removing an existing password
    // proves the current one.
    const result = await this.passwordStore.setPassword({
      password: input.password,
      currentPassword: input.currentPassword,
      isLocalCredential: false,
    });
    if (!result.changed) {
      return { passwordConfigured: result.passwordConfigured, disconnectedSessionCount: 0 };
    }
    if (result.passwordConfigured) {
      const disconnectedSessionCount = await this.evictSessionsAfterPasswordChange({
        exceptSessionId: callerSessionId,
        closeReason: result.previousConfigured ? "Incorrect password" : "Password required",
      });
      return { passwordConfigured: true, disconnectedSessionCount };
    }
    this.broadcastServerInfo();
    return { passwordConfigured: false, disconnectedSessionCount: 0 };
  }

  /**
   * Drops every Direct session (live, retained for reconnect, or mid-handshake) except the
   * caller's, so a new or rotated password takes effect at once. Paired relay/Tailscale sessions,
   * plugin and hub sessions, and routed host links did not pass the password gate and stay.
   */
  public async evictSessionsAfterPasswordChange(options: {
    exceptSessionId?: string;
    closeReason: "Password required" | "Incorrect password";
  }): Promise<number> {
    for (const [ws, pending] of Array.from(this.pendingConnections.entries())) {
      if (!pending.directAuth) continue;
      this.clearPendingConnection(ws);
      this.socketIdentities.delete(ws);
      this.applicationSocketLease.release(ws);
      try {
        ws.close(WS_CLOSE_DAEMON_AUTH_FAILED, options.closeReason);
      } catch {
        // ignore close errors on already-closing sockets
      }
    }

    const connections = new Set<TrustedSessionConnection>();
    for (const connection of this.sessions.values()) {
      if (connection.kind === "trusted") connections.add(connection);
    }
    for (const connection of this.externalSessionsByKey.values()) connections.add(connection);
    const evicted = [...connections].filter(
      (connection) =>
        connection.directAuth !== null &&
        connection.session.getSessionId() !== options.exceptSessionId,
    );
    for (const connection of evicted) {
      for (const socket of Array.from(connection.sockets)) {
        this.hostLinks.get(socket)?.close("permission_denied");
        this.hostLinks.delete(socket);
        this.sessions.delete(socket);
        this.socketIdentities.delete(socket);
        this.applicationSocketLease.release(socket);
        try {
          socket.close(WS_CLOSE_DAEMON_AUTH_FAILED, options.closeReason);
        } catch {
          // ignore close errors
        }
      }
      this.networkTunnel.revokeSession(connection.session.getSessionId());
      await this.cleanupConnection(connection, "Session evicted after daemon password change");
    }

    this.broadcastServerInfo();
    this.connectedClientsNotifier.notify();
    return evicted.length;
  }

  private broadcastDaemonConfigChanged(config: MutableDaemonConfig): void {
    for (const session of this.listTrustedSessions()) {
      session.emitServerMessage({
        type: "status",
        payload: { status: "daemon_config_changed", config },
      });
    }
  }

  private bindSocketHandlers(ws: WebSocketLike): void {
    ws.on("message", (...args: unknown[]) => {
      if (this.handedOffTunnelSockets.has(ws)) return;
      const data = args[0] as Buffer | ArrayBuffer | Buffer[] | string;
      try {
        this.frameSocket(ws).receive(typeof data === "string" ? data : bufferFromWsData(data));
      } catch (error) {
        if (!(error instanceof FrameTransportProtocolError)) throw error;
        ws.close(1002, "Invalid frame transport");
      }
    });

    ws.on("close", async (...args: unknown[]) => {
      if (this.handedOffTunnelSockets.has(ws)) return;
      const code = args[0];
      const reason = args[1];
      await this.releaseSocket(ws, {
        code: typeof code === "number" ? code : undefined,
        reason,
      });
    });

    ws.on("error", async (...args: unknown[]) => {
      if (this.handedOffTunnelSockets.has(ws)) return;
      const error = args[0];
      const err = error instanceof Error ? error : new Error(String(error));
      const active = this.sessions.get(ws);
      const pending = this.pendingConnections.get(ws);
      const log = active?.connectionLogger ?? pending?.connectionLogger ?? this.logger;
      log.error({ err }, "Client error");
      await this.releaseSocket(ws, { error: err });
    });
  }

  /**
   * Socket teardown after error or close. Frames the peer sent before the socket failed still
   * apply, as they do uncompressed, so the session stays attached until they are delivered.
   * Responses to them stop at the closed socket.
   */
  private async releaseSocket(ws: WebSocketLike, details: SocketDetachDetails): Promise<void> {
    const transport = this.frameSockets.get(ws);
    await transport?.flushInbound();
    transport?.close();
    await this.detachSocket(ws, details);
  }

  public resolveVoiceSpeakHandler(callerAgentId: string): VoiceSpeakHandler | null {
    return this.voiceSpeakHandlers.get(callerAgentId) ?? null;
  }

  public resolveVoiceCallerContext(callerAgentId: string): VoiceCallerContext | null {
    return this.voiceCallerContexts.get(callerAgentId) ?? null;
  }

  private async detachSocket(ws: WebSocketLike, details: SocketDetachDetails): Promise<void> {
    this.sasPairing?.disconnected(ws, { code: details.code });
    this.hostLinks.get(ws)?.close();
    this.hostLinks.delete(ws);
    this.applicationSocketLease.release(ws);
    const identity = this.socketIdentities.get(ws);
    const identityFields = identity ? toConnectionLogFields(identity) : {};
    if (identity?.deviceId) this.pairing?.devices.markSeen(identity.deviceId, Date.now());
    const pending = this.clearPendingConnection(ws);
    if (pending) {
      this.incrementRuntimeCounter("pendingDisconnected");
      pending.connectionLogger.info(
        {
          ...identityFields,
          code: details.code,
          reason: stringifyCloseReason(details.reason),
        },
        "Pending client disconnected",
      );
      this.socketIdentities.delete(ws);
      this.pluginSocketIds.delete(ws);
      this.finishPluginSocketCleanup(ws);
      return;
    }

    const connection = this.sessions.get(ws);
    if (!connection) {
      if (identity) {
        this.logger.info(
          {
            ...identityFields,
            code: details.code,
            reason: stringifyCloseReason(details.reason),
          },
          "Client socket closed without active session",
        );
        this.socketIdentities.delete(ws);
      }
      this.pluginSocketIds.delete(ws);
      this.finishPluginSocketCleanup(ws);
      return;
    }

    this.sessions.delete(ws);
    if (connection.kind === "hub") {
      this.socketIdentities.delete(ws);
      connection.connectionLogger.info(
        { code: details.code, reason: stringifyCloseReason(details.reason) },
        "Hub session disconnected",
      );
      connection.session.cleanup();
      return;
    }
    connection.sockets.delete(ws);
    connection.session.clearAgentTimelineSubscription(ws);
    this.socketIdentities.delete(ws);
    this.connectedClientsNotifier.notify();

    if (connection.sockets.size === 0) {
      this.unregisterBrowserToolsClient(connection.clientId);
      // A client that went away stops its live views now, not after the reconnect grace: the
      // desktop would otherwise stream frames to nobody (spec 04 §27f).
      connection.session.releaseBrowserTabViews();
      // Plugin sessions are ephemeral in-process sockets: never hold them in the
      // external reconnect-grace window. Clean up immediately and resolve `closed`
      // so the PluginRuntime can complete its stop/reload sequence deterministically.
      if (this.pluginSocketIds.has(ws)) {
        this.pluginSocketIds.delete(ws);
        await this.cleanupConnection(connection, "Plugin session disconnected");
        this.finishPluginSocketCleanup(ws);
        return;
      }
      if (connection.session.isRouted()) {
        await this.cleanupConnection(connection, "Routed session disconnected");
        return;
      }
      this.incrementRuntimeCounter("sessionDisconnectedWaitingReconnect");
      if (connection.externalDisconnectCleanupTimeout) {
        clearTimeout(connection.externalDisconnectCleanupTimeout);
      }
      const timeout = setTimeout(() => {
        if (connection.externalDisconnectCleanupTimeout !== timeout) {
          return;
        }
        connection.externalDisconnectCleanupTimeout = null;
        void this.cleanupConnection(connection, "Client disconnected (grace timeout)");
      }, EXTERNAL_SESSION_DISCONNECT_GRACE_MS);
      connection.externalDisconnectCleanupTimeout = timeout;

      connection.connectionLogger.info(
        {
          ...identityFields,
          code: details.code,
          reason: stringifyCloseReason(details.reason),
          reconnectGraceMs: EXTERNAL_SESSION_DISCONNECT_GRACE_MS,
        },
        "Client disconnected; waiting for reconnect",
      );
      return;
    }

    if (connection.sockets.size > 0) {
      this.incrementRuntimeCounter("sessionSocketDisconnectedAttached");
      connection.connectionLogger.info(
        {
          ...identityFields,
          remainingSockets: connection.sockets.size,
          code: details.code,
          reason: stringifyCloseReason(details.reason),
        },
        "Client socket disconnected; session remains attached",
      );
      return;
    }

    await this.cleanupConnection(connection, "Client disconnected");
  }

  private async cleanupConnection(
    connection: TrustedSessionConnection,
    logMessage: string,
  ): Promise<void> {
    this.incrementRuntimeCounter("sessionCleanup");
    if (connection.externalDisconnectCleanupTimeout) {
      clearTimeout(connection.externalDisconnectCleanupTimeout);
      connection.externalDisconnectCleanupTimeout = null;
    }

    for (const socket of connection.sockets) {
      this.sessions.delete(socket);
      this.socketIdentities.delete(socket);
    }
    connection.sockets.clear();
    const key = `${connection.principalId ?? "local"}:${connection.clientId}`;
    if (this.externalSessionsByKey.get(key) === connection) {
      this.externalSessionsByKey.delete(key);
    }
    this.connectedClientsNotifier.notify();
    this.unregisterBrowserToolsClient(connection.clientId);

    connection.connectionLogger.trace(
      { clientId: connection.clientId, totalSessions: this.sessions.size },
      logMessage,
    );
    await connection.session.cleanup();
  }

  private syncBrowserToolsClientRegistration(connection: TrustedSessionConnection): void {
    if (!this.browserToolsBroker) {
      return;
    }
    const browserHostCapability = getBrowserHostCapability(connection.clientCapabilities);
    if (!browserHostCapability) {
      this.unregisterBrowserToolsClient(connection.clientId);
      return;
    }
    const capabilitySignature = JSON.stringify(browserHostCapability);
    const existing = this.browserToolsRegistrations.get(connection.clientId);
    if (existing?.capabilitySignature === capabilitySignature) {
      return;
    }
    if (existing) {
      this.browserToolsRegistrations.delete(connection.clientId);
      existing.unregister();
    }

    const unregister = this.browserToolsBroker.registerClient({
      id: connection.clientId,
      hostKind: browserHostCapability.hostKind,
      label: browserHostCapability.label,
      instanceId: browserHostCapability.instanceId,
      supportedCommands: browserHostCapability.supportedCommands,
      sendBrowserAutomationRequest: (request) => {
        this.sendToConnection(connection, wrapSessionMessage(request));
      },
    });
    this.browserToolsRegistrations.set(connection.clientId, {
      capabilitySignature,
      unregister,
    });
  }

  private unregisterBrowserToolsClient(clientId: string): void {
    const registration = this.browserToolsRegistrations.get(clientId);
    if (!registration) {
      return;
    }
    this.browserToolsRegistrations.delete(clientId);
    registration.unregister();
  }

  private handleInvalidInboundMessage(args: {
    ws: WebSocketLike;
    parsed: unknown;
    parsedMessage: { success: false; error: { message: string } } & Record<string, unknown>;
    pendingConnection: PendingConnection | undefined;
    activeConnection: SessionConnection | undefined;
    log: pino.Logger;
  }): void {
    const { ws, parsed, parsedMessage, pendingConnection, activeConnection, log } = args;
    this.incrementRuntimeCounter("validationFailed");
    if (pendingConnection) {
      pendingConnection.connectionLogger.warn(
        { error: parsedMessage.error.message },
        "Rejected pending message before hello",
      );
      this.clearPendingConnection(ws);
      try {
        ws.close(WS_CLOSE_INVALID_HELLO, "Invalid hello");
      } catch {
        // ignore close errors
      }
      return;
    }

    const requestInfo = extractRequestInfoFromUnknownWsInbound(parsed);
    const isUnknownSchema =
      requestInfo?.requestId != null &&
      typeof parsed === "object" &&
      parsed != null &&
      "type" in parsed &&
      (parsed as { type?: unknown }).type === "session";

    log.warn(
      {
        clientId: activeConnection?.kind === "trusted" ? activeConnection.clientId : undefined,
        requestId: requestInfo?.requestId,
        requestType: requestInfo?.requestType,
        error: parsedMessage.error.message,
      },
      "WS inbound message validation failed",
    );

    if (requestInfo) {
      this.sendToClient(
        ws,
        wrapSessionMessage({
          type: "rpc_error",
          payload: {
            requestId: requestInfo.requestId,
            requestType: requestInfo.requestType,
            error: isUnknownSchema
              ? `Unknown request, try upgrading the daemon (currently v${this.daemonVersion})`
              : "Invalid message",
            code: isUnknownSchema ? "unknown_schema" : "invalid_message",
          },
        }),
      );
      return;
    }

    const errorMessage = `Invalid message: ${parsedMessage.error.message}`;
    this.sendToClient(
      ws,
      wrapSessionMessage({
        type: "status",
        payload: {
          status: "error",
          message: errorMessage,
        },
      }),
    );
  }

  private maybeHandleBinaryFrame(params: {
    ws: WebSocketLike;
    buffer: Buffer;
    activeConnection: SessionConnection | undefined;
    log: pino.Logger;
  }): boolean {
    const { ws, buffer, activeConnection, log } = params;
    const asBytes = asUint8Array(buffer);
    if (!asBytes) {
      return false;
    }
    const decodedFrame = decodeBinaryFrame(asBytes);
    if (asBytes[0] === HOST_ROUTE_OPCODE && !decodedFrame) {
      ws.close(1008, "Invalid host route");
      return true;
    }
    if (decodedFrame?.kind === "host_route" && this.hostLinks.get(ws)?.binary(decodedFrame.frame))
      return true;
    if (!decodedFrame) {
      return false;
    }
    if (!activeConnection) {
      this.incrementRuntimeCounter("binaryBeforeHelloRejected");
      log.warn("Rejected binary frame before hello");
      this.clearPendingConnection(ws);
      try {
        ws.close(WS_CLOSE_INVALID_HELLO, "Session message before hello");
      } catch {
        // ignore close errors
      }
      return true;
    }
    if (activeConnection.kind === "hub") {
      log.warn("Rejected binary frame on Hub session");
      ws.close(WS_CLOSE_INVALID_HELLO, "Binary frames are not supported on Hub sessions");
      return true;
    }
    let handling: Promise<void>;
    if (decodedFrame.kind === "plugin") {
      // The binary form of plugin.rpc.invoke.request goes through the same dispatcher as the
      // JSON form, so it authorizes, replies and is timed (ws_slow_request) the same way.
      const { frame } = decodedFrame;
      if (frame.opcode !== PluginFrameOpcode.Input) return true;
      handling = this.dispatchSessionMessage(ws, activeConnection, {
        type: "session",
        message: {
          type: "plugin.rpc.invoke.request",
          requestId: frame.requestId,
          pluginId: frame.pluginId,
          method: frame.method,
          input: frame.payload,
        },
      });
    } else {
      handling = activeConnection.session.handleBinaryFrame(decodedFrame, ws);
    }
    void Promise.resolve(handling).catch((error: unknown) => {
      this.handleRawMessageError({
        ws,
        data: buffer,
        error,
        log: activeConnection.connectionLogger,
      });
    });
    return true;
  }

  private handlePendingConnectionMessage(params: {
    ws: WebSocketLike;
    message: WSInboundMessage;
    pendingConnection: PendingConnection;
  }): void {
    const { ws, message, pendingConnection } = params;
    if (message.type === "hello") {
      this.handleHello({
        ws,
        message,
        pending: pendingConnection,
      });
      return;
    }

    if (message.type === "tunnel_hello" && !pendingConnection.guestGrant) {
      this.handleTunnelHello({ ws, message, pending: pendingConnection });
      return;
    }

    if (message.type === "session" && message.message.type === "pairing.device.register.request") {
      this.handlePairingRegisterPreHello({
        ws,
        request: message.message,
        pendingConnection,
      });
      return;
    }

    if (message.type === "session" && message.message.type === "pairing.device.identify.request") {
      this.handlePairingIdentifyPreHello({
        ws,
        request: message.message,
        pendingConnection,
      });
      return;
    }

    pendingConnection.connectionLogger.warn(
      {
        messageType: message.type,
      },
      "Rejected pending message before hello",
    );
    this.incrementRuntimeCounter("pendingMessageRejectedBeforeHello");
    this.clearPendingConnection(ws);
    try {
      ws.close(WS_CLOSE_INVALID_HELLO, "Session message before hello");
    } catch {
      // ignore close errors
    }
  }

  /**
   * Stores a human-readable device hint on the desktop-only request event.
   * The hint is not trusted for authorization; the code and signed hello are
   * still mandatory and remain the only access-control decisions.
   */
  private handlePairingIdentifyPreHello(params: {
    ws: WebSocketLike;
    request: Extract<SessionInboundMessage, { type: "pairing.device.identify.request" }>;
    pendingConnection: PendingConnection;
  }): void {
    const { ws, request, pendingConnection } = params;
    if (!pendingConnection.pairingRequestId) {
      return;
    }
    if (!this.pairing?.pairingCodeManager) {
      return;
    }

    if (pendingConnection.pairingCode) {
      this.updatePendingPairingRequest(pendingConnection.pairingRequestId, {
        deviceName: request.deviceName,
        ...(request.devicePublicKeyB64 ? { devicePublicKeyB64: request.devicePublicKeyB64 } : {}),
      });
      return;
    }

    const activeRequest = this.getActivePendingPairingRequest();
    if (activeRequest) {
      const sameDevice =
        !activeRequest.devicePublicKeyB64 ||
        !request.devicePublicKeyB64 ||
        activeRequest.devicePublicKeyB64 === request.devicePublicKeyB64;
      if (!sameDevice) {
        this.rejectDuplicatePairingConnection(ws, pendingConnection);
        return;
      }

      this.replacePendingPairingSocket(activeRequest.requestId, ws);
      pendingConnection.pairingRequestId = activeRequest.requestId;
      pendingConnection.pairingCode = {
        code: activeRequest.pairingCode,
        expiresAtMs: activeRequest.expiresAtMs,
      };
      this.updatePendingPairingRequest(activeRequest.requestId, {
        deviceName: request.deviceName,
        ...(request.devicePublicKeyB64 ? { devicePublicKeyB64: request.devicePublicKeyB64 } : {}),
        connectionId: pendingConnection.identity.connectionId,
        ...(pendingConnection.identity.remoteAddress
          ? { remoteAddress: pendingConnection.identity.remoteAddress }
          : {}),
      });
      return;
    }

    pendingConnection.pairingCode = this.pairing.pairingCodeManager.issueWithExpiry();
    const pairingRequestPayload: PendingPairingRequestPayload = {
      requestId: pendingConnection.pairingRequestId,
      pairingCode: pendingConnection.pairingCode.code,
      expiresAtMs: pendingConnection.pairingCode.expiresAtMs,
      connectionId: pendingConnection.identity.connectionId,
      ...(request.deviceName ? { deviceName: request.deviceName } : {}),
      ...(request.devicePublicKeyB64 ? { devicePublicKeyB64: request.devicePublicKeyB64 } : {}),
      ...(pendingConnection.identity.remoteAddress
        ? { remoteAddress: pendingConnection.identity.remoteAddress }
        : {}),
      // COMPAT(pairingRequestTransport): added in v0.9.59, remove after 2027-05-23
      // once the client floor accepts "relay" in the legacy transport field.
      ...(pendingConnection.identity.transport === "relay"
        ? { relayConnectionId: pendingConnection.identity.relayConnectionId }
        : { transport: "tailnet" as const }),
    };
    this.rememberPendingPairingRequest(pairingRequestPayload);
    this.broadcast(
      wrapSessionMessage({
        type: "pairing.device.requested",
        payload: pairingRequestPayload,
      }),
    );
  }

  /**
   * Legacy clients may repeat registration for an already paired key before
   * signed hello. Only SasPairing can enroll a new key. The old daemon-key and
   * code checks remain until those clients leave the compatibility window.
   */
  private handlePairingRegisterPreHello(params: {
    ws: WebSocketLike;
    request: Extract<SessionInboundMessage, { type: "pairing.device.register.request" }>;
    pendingConnection: PendingConnection;
  }): void {
    const { ws, request, pendingConnection } = params;
    const respond = (payload: {
      requestId: string;
      ok: boolean;
      deviceId?: string;
      tailnetNodeId?: string;
      error?: string;
    }): void => {
      this.sendToClient(
        ws,
        wrapSessionMessage({
          type: "pairing.device.register.response",
          payload,
        }),
      );
    };

    if (!this.pairing) {
      respond({
        requestId: request.requestId,
        ok: false,
        error: "Pairing is not configured on the daemon",
      });
      return;
    }

    if (request.daemonPublicKeyB64 !== this.pairing.daemonPublicKeyB64) {
      pendingConnection.connectionLogger.warn(
        {
          ...toConnectionLogFields(pendingConnection.identity),
          requestId: request.requestId,
        },
        "Rejected pairing register: daemon public key mismatch",
      );
      respond({
        requestId: request.requestId,
        ok: false,
        error: "daemon public key mismatch",
      });
      return;
    }

    if (this.pairing.pairingCodeManager) {
      const expectedCode = pendingConnection.pairingCode;
      const hasValidPairingCode = Boolean(
        expectedCode &&
        request.pairingCode &&
        this.pairing.pairingCodeManager.verifyForRequest(request.pairingCode, expectedCode),
      );
      if (!hasValidPairingCode) {
        pendingConnection.connectionLogger.warn(
          {
            ...toConnectionLogFields(pendingConnection.identity),
            requestId: request.requestId,
            hasPairingCode: Boolean(request.pairingCode),
            pairingCodeLength: request.pairingCode?.length ?? 0,
            expectedPairingCodeLength: expectedCode?.code.length ?? 0,
          },
          "Rejected pairing register: invalid or expired six-digit code",
        );
        respond({
          requestId: request.requestId,
          ok: false,
          error: "Invalid or expired 6-digit pairing code",
        });
        return;
      }
    }

    const device = this.pairing.devices.getByPublicKey(request.devicePublicKeyB64);
    if (!device) {
      respond({
        requestId: request.requestId,
        ok: false,
        error: "New devices require SAS pairing. Generate a new pairing link on the host.",
      });
      return;
    }

    try {
      // COMPAT(legacyDeviceRegister): added in v0.9.59, remove after 2027-05-25.
      // Existing clients can repeat registration; only SAS can create a device now.
      pendingConnection.connectionLogger.info(
        {
          ...toConnectionLogFields(pendingConnection.identity),
          deviceId: device.deviceId,
          requestId: request.requestId,
        },
        "Reused paired device registration",
      );
      respond({ requestId: request.requestId, ok: true, deviceId: device.deviceId });
      if (pendingConnection.pairingRequestId) {
        this.forgetPendingPairingRequest(pendingConnection.pairingRequestId);
        this.broadcast(
          wrapSessionMessage({
            type: "pairing.device.completed",
            payload: {
              requestId: pendingConnection.pairingRequestId,
              deviceId: device.deviceId,
              ...(request.deviceName ? { deviceName: request.deviceName } : {}),
              connectionId: pendingConnection.identity.connectionId,
              ...(pendingConnection.identity.remoteAddress
                ? { remoteAddress: pendingConnection.identity.remoteAddress }
                : {}),
            },
          }),
        );
      }
    } catch (error) {
      pendingConnection.connectionLogger.warn(
        {
          err: error,
          requestId: request.requestId,
        },
        "Failed to register paired device",
      );
      respond({
        requestId: request.requestId,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private handleRawMessage(
    ws: WebSocketLike,
    data: Buffer | ArrayBuffer | Buffer[] | string,
  ): void {
    if (!this.acceptingConnections) {
      return;
    }

    this.applicationSocketLease.renew(ws);

    const activeConnection = this.sessions.get(ws);
    const pendingConnection = this.pendingConnections.get(ws);
    const log =
      activeConnection?.connectionLogger ?? pendingConnection?.connectionLogger ?? this.logger;

    try {
      const buffer = bufferFromWsData(data);
      const binaryHandled = this.maybeHandleBinaryFrame({
        ws,
        buffer,
        activeConnection,
        log,
      });
      if (binaryHandled) {
        return;
      }

      const parsed = JSON.parse(buffer.toString());
      if (
        pendingConnection &&
        this.sasPairing?.handle(
          ws,
          parsed,
          pendingConnection.identity.tailnetNodeId,
          pendingConnection.identity.transport,
          pendingConnection.connectionLogger,
        )
      )
        return;
      const parsedMessage = safeParseSkippingUnknownVariants(WSInboundMessageSchema, parsed);
      if (!parsedMessage.success) {
        this.handleInvalidInboundMessage({
          ws,
          parsed,
          parsedMessage,
          pendingConnection,
          activeConnection,
          log,
        });
        return;
      }

      const message = parsedMessage.data;
      this.recordInboundMessageType(message.type);
      logSkippedInboundElements(log, message, parsedMessage.skipped);

      if (message.type === "ping") {
        // A plugin socket is IPC to a child this daemon already supervises, not
        // an abandonable application socket.
        if (!this.pluginSocketIds.has(ws)) {
          this.applicationSocketLease.claim(ws);
        }
        this.sendToClient(ws, { type: "pong" });
        return;
      }

      if (message.type === "recording_state") {
        return;
      }

      if (pendingConnection) {
        this.handlePendingConnectionMessage({
          ws,
          message,
          pendingConnection,
        });
        return;
      }

      if (!activeConnection) {
        this.incrementRuntimeCounter("missingConnectionForMessage");
        this.logger.error("No connection found for websocket");
        return;
      }

      if (isHandshakeMessage(message)) {
        this.incrementRuntimeCounter("unexpectedHelloOnActiveConnection");
        activeConnection.connectionLogger.warn(
          { messageType: message.type },
          "Received unexpected handshake on active connection",
        );
        try {
          ws.close(WS_CLOSE_INVALID_HELLO, "Unexpected hello");
        } catch {
          // ignore close errors
        }
        return;
      }

      if (message.type === "session") {
        void this.dispatchSessionMessage(ws, activeConnection, message).catch((error: unknown) => {
          this.handleRawMessageError({ ws, data, error, log: activeConnection.connectionLogger });
        });
      }
    } catch (error) {
      this.handleRawMessageError({ ws, data, error, log });
    }
  }

  private hostLink(ws: WebSocketLike, connection: SessionConnection): DaemonLinkEndpoint {
    let link = this.hostLinks.get(ws);
    if (!link) {
      link = new DaemonLinkEndpoint({
        identity: JSON.stringify([
          connection.kind === "trusted" ? connection.principalId : connection.daemonId,
          connection.session.getSessionId(),
        ]),
        permissions: () => connection.session.getPermissions(),
        routed: () => connection.session.isRouted(),
        bufferedAmount: () => ws.bufferedAmount ?? null,
        delivery: connection.session.delivery,
        admit: (socket, permissions) =>
          Promise.resolve().then(() => {
            this.virtualAdmissions.set(socket, {
              principalId:
                connection.kind === "trusted"
                  ? (connection.principalId ?? "local")
                  : connection.daemonId,
              permissions,
            });
            return this.attachSocket(socket);
          }),
      });
      this.hostLinks.set(ws, link);
    }
    return link;
  }

  private beginSasPairingOffer(purpose?: string) {
    const address = this.daemonRuntimeConfig?.getTailnetAddress?.();
    const localPort = this.getDaemonTcpPort?.();
    const endpoint = address;
    const relay = this.daemonRuntimeConfig?.getRelayConfig?.();
    return this.sasPairing!.begin(
      {
        serverId: this.serverId,
        host: endpoint?.host ?? "",
        ip: endpoint?.host ?? (localPort && !relay?.enabled ? "127.0.0.1" : ""),
        port: endpoint ? endpoint.port : (localPort ?? 8765),
        daemonPublicKeyB64: this.pairing!.daemonPublicKeyB64,
        ...(relay?.enabled ? { relay: { endpoint: relay.endpoint, useTls: relay.useTls } } : {}),
      },
      purpose,
    );
  }
  private async dispatchHostControl(
    ws: WebSocketLike,
    activeConnection: SessionConnection,
    message: Extract<WSInboundMessage, { type: "session" }>,
  ): Promise<boolean> {
    const request = message.message;
    if (
      request.type === "pairing.sas.begin.request" ||
      request.type === "pairing.sas.confirm.request"
    ) {
      try {
        if (
          !activeConnection.session.getPermissions().includes("access.manage") ||
          activeConnection.session.isRouted()
        )
          throw new Error("Pairing requires local access.manage authority");
        if (!this.sasPairing) throw new Error("Pairing unavailable");
        if (request.type === "pairing.sas.begin.request") {
          const result = this.beginSasPairingOffer(request.purpose);
          this.sendToClient(
            ws,
            wrapSessionMessage({
              type: "pairing.sas.begin.response",
              payload: { requestId: request.requestId, ...result },
            }),
          );
        } else {
          this.sasPairing.confirm(request.pk, request.accepted);
          this.sendToClient(
            ws,
            wrapSessionMessage({
              type: "pairing.sas.confirm.response",
              payload: { requestId: request.requestId },
            }),
          );
        }
      } catch (error) {
        this.sendToClient(
          ws,
          wrapSessionMessage({
            type: "rpc_error",
            payload: {
              requestId: request.requestId,
              error: error instanceof Error ? error.message : "Pairing failed",
              code: "pairing_failed",
            },
          }),
        );
      }
      return true;
    }
    const link = this.hostLink(ws, activeConnection);
    if (link.handles(message.message)) {
      await activeConnection.session.delivery.request(ws, message.message, () =>
        link.dispatch(message.message),
      );
      return true;
    }
    return false;
  }

  private async dispatchSessionMessage(
    ws: WebSocketLike,
    activeConnection: SessionConnection,
    message: Extract<WSInboundMessage, { type: "session" }>,
  ): Promise<void> {
    if (await this.dispatchHostControl(ws, activeConnection, message)) return;
    this.recordInboundSessionRequestType(message.message.type);
    const controlRpc = getControlRpcLogInfo(message.message);
    if (controlRpc) {
      const identity = this.socketIdentities.get(ws);
      let connectionFields: Record<string, unknown>;
      if (identity) {
        connectionFields = toConnectionLogFields(identity);
      } else if (activeConnection.kind === "trusted") {
        connectionFields = { clientId: activeConnection.clientId };
      } else {
        connectionFields = { daemonId: activeConnection.daemonId };
      }
      activeConnection.connectionLogger.warn(
        {
          ...connectionFields,
          ...controlRpc,
        },
        "ws_control_rpc_received",
      );
    }
    if (
      activeConnection.kind === "trusted" &&
      message.message.type === "browser.automation.execute.response"
    ) {
      this.browserToolsBroker?.receiveResponse(
        message.message as BrowserAutomationExecuteResponse,
        [activeConnection.clientId],
      );
      return;
    }
    if (
      activeConnection.kind === "trusted" &&
      message.message.type === "browser.screenshot.request"
    ) {
      await this.handleBrowserScreenshotRequest(ws, message.message as BrowserScreenshotRequest);
      return;
    }
    if (activeConnection.kind === "trusted" && message.message.type === "browser.list.request") {
      await this.handleBrowserListRequest(ws, message.message as BrowserListRequest);
      return;
    }

    const startMs = performance.now();
    await activeConnection.session.handleMessage(message.message, ws);
    const durationMs = performance.now() - startMs;
    this.recordRequestLatency(message.message.type, durationMs);

    if (durationMs >= SLOW_REQUEST_THRESHOLD_MS && activeConnection.kind === "trusted") {
      activeConnection.connectionLogger.warn(
        {
          requestType: message.message.type,
          ...getPluginRpcLogFields(message.message),
          durationMs: Math.round(durationMs),
          inflightRequests: activeConnection.session.getRuntimeMetrics().inflightRequests,
        },
        "ws_slow_request",
      );
    }
  }

  // Browser screencast (view-only): a viewer client polls the current frame of a browser tab.
  // Fulfilled through the browser-tools broker's screenshot command against the desktop
  // browserHost; the PNG is relayed straight back to the requesting client.
  private async handleBrowserScreenshotRequest(
    ws: WebSocketLike,
    request: BrowserScreenshotRequest,
  ): Promise<void> {
    const { requestId, browserId, workspaceId } = request;
    const respond = (payload: BrowserScreenshotResponse["payload"]): void =>
      this.sendToClient(ws, wrapSessionMessage({ type: "browser.screenshot.response", payload }));
    const broker = this.browserToolsBroker;
    if (!broker) {
      respond({
        requestId,
        ok: false,
        error: { code: "browser_unsupported", message: "No browser host is connected." },
      });
      return;
    }
    try {
      const result = await broker.execute({
        command: { command: "screenshot", args: { browserId, fullPage: false } },
        workspaceId,
        requestId: `screencast:${requestId}`,
      });
      if (result.ok && result.result.command === "screenshot") {
        respond({
          requestId,
          ok: true,
          mimeType: "image/png",
          dataBase64: result.result.dataBase64,
          width: result.result.width,
          height: result.result.height,
        });
        return;
      }
      const error = result.ok
        ? { code: "browser_unknown_error", message: "Unexpected screenshot result." }
        : { code: result.error.code, message: result.error.message };
      respond({ requestId, ok: false, error });
    } catch (error) {
      respond({
        requestId,
        ok: false,
        error: {
          code: "browser_unknown_error",
          message: error instanceof Error ? error.message : String(error),
        },
      });
    }
  }

  // Browser screencast discovery: list the host's live browser tabs so a viewer client can pick
  // a desktop-hosted browser to screencast.
  private async handleBrowserListRequest(
    ws: WebSocketLike,
    request: BrowserListRequest,
  ): Promise<void> {
    const { requestId, workspaceId } = request;
    const respond = (payload: BrowserListResponse["payload"]): void =>
      this.sendToClient(ws, wrapSessionMessage({ type: "browser.list.response", payload }));
    const broker = this.browserToolsBroker;
    if (!broker) {
      respond({
        requestId,
        ok: false,
        error: { code: "browser_unsupported", message: "No browser host is connected." },
      });
      return;
    }
    try {
      const result = await broker.execute({
        command: { command: "list_tabs", args: {} },
        workspaceId,
        requestId: `browserlist:${requestId}`,
      });
      if (result.ok && result.result.command === "list_tabs") {
        respond({ requestId, ok: true, tabs: result.result.tabs });
        return;
      }
      const error = result.ok
        ? { code: "browser_unknown_error", message: "Unexpected list result." }
        : { code: result.error.code, message: result.error.message };
      respond({ requestId, ok: false, error });
    } catch (error) {
      respond({
        requestId,
        ok: false,
        error: {
          code: "browser_unknown_error",
          message: error instanceof Error ? error.message : String(error),
        },
      });
    }
  }

  private handleRawMessageError(params: {
    ws: WebSocketLike;
    data: Buffer | ArrayBuffer | Buffer[] | string;
    error: unknown;
    log: pino.Logger;
  }): void {
    const { ws, data, error, log } = params;
    const err = error instanceof Error ? error : new Error(String(error));
    const { rawPayload, parsedPayload } = this.decodeRawMessagePayloadForError(data);

    const trimmedRawPayload =
      typeof rawPayload === "string" && rawPayload.length > 2000
        ? `${rawPayload.slice(0, 2000)}... (truncated)`
        : rawPayload;

    log.error(
      {
        err,
        rawPayload: trimmedRawPayload,
        parsedPayload,
      },
      "Failed to parse/handle message",
    );

    if (this.pendingConnections.has(ws)) {
      this.clearPendingConnection(ws);
      try {
        ws.close(WS_CLOSE_INVALID_HELLO, "Invalid hello");
      } catch {
        // ignore close errors
      }
      return;
    }

    const requestInfo = extractRequestInfoFromUnknownWsInbound(parsedPayload);
    if (requestInfo) {
      this.sendToClient(
        ws,
        wrapSessionMessage({
          type: "rpc_error",
          payload: {
            requestId: requestInfo.requestId,
            requestType: requestInfo.requestType,
            error: "Invalid message",
            code: "invalid_message",
          },
        }),
      );
      return;
    }

    this.sendToClient(
      ws,
      wrapSessionMessage({
        type: "status",
        payload: {
          status: "error",
          message: `Invalid message: ${err.message}`,
        },
      }),
    );
  }

  private decodeRawMessagePayloadForError(data: Buffer | ArrayBuffer | Buffer[] | string): {
    rawPayload: string | null;
    parsedPayload: unknown;
  } {
    let rawPayload: string | null = null;
    let parsedPayload: unknown = null;
    try {
      const buffer = bufferFromWsData(data);
      rawPayload = buffer.toString();
      parsedPayload = JSON.parse(rawPayload);
    } catch (payloadError) {
      rawPayload = rawPayload ?? "<unreadable>";
      parsedPayload = parsedPayload ?? rawPayload;
      const payloadErr =
        payloadError instanceof Error ? payloadError : new Error(String(payloadError));
      this.logger.error({ err: payloadErr }, "Failed to decode raw payload");
    }
    return { rawPayload, parsedPayload };
  }

  private incrementRuntimeCounter(counter: keyof WebSocketRuntimeCounters): void {
    this.runtimeMetrics.incrementCounter(counter);
  }

  private recordInboundMessageType(type: string): void {
    this.runtimeMetrics.recordInboundMessage(type);
  }

  private recordInboundSessionRequestType(type: string): void {
    this.runtimeMetrics.recordInboundSessionRequest(type);
  }

  private recordRequestLatency(type: string, durationMs: number): void {
    this.runtimeMetrics.recordRequestLatency(type, durationMs);
  }

  private collectSessionRuntimeMetrics(): WebSocketRuntimeMetrics {
    const uniqueConnections = new Set<TrustedSessionConnection>(
      this.externalSessionsByKey.values(),
    );
    let terminalDirectorySubscriptionCount = 0;
    let terminalSubscriptionCount = 0;
    let workspaceGitWatchedDirectoryCount = 0;
    let workspaceGitWorkspaceRecordCount = 0;
    let workspaceGitSubscriptionCount = 0;
    let inflightRequests = 0;
    let peakInflightRequests = 0;

    for (const connection of uniqueConnections) {
      const sessionMetrics = connection.session.getRuntimeMetrics();
      terminalDirectorySubscriptionCount += sessionMetrics.terminalDirectorySubscriptionCount;
      terminalSubscriptionCount += sessionMetrics.terminalSubscriptionCount;
      workspaceGitWatchedDirectoryCount += sessionMetrics.workspaceGitWatchedDirectoryCount;
      workspaceGitWorkspaceRecordCount += sessionMetrics.workspaceGitWorkspaceRecordCount;
      workspaceGitSubscriptionCount += sessionMetrics.workspaceGitSubscriptionCount;
      inflightRequests += sessionMetrics.inflightRequests;
      peakInflightRequests = Math.max(peakInflightRequests, sessionMetrics.peakInflightRequests);
      connection.session.resetPeakInflight();
    }

    return {
      ...this.checkoutDiffManager.getMetrics(),
      terminalDirectorySubscriptionCount,
      terminalSubscriptionCount,
      workspaceGitWatchedDirectoryCount,
      workspaceGitWorkspaceRecordCount,
      workspaceGitSubscriptionCount,
      inflightRequests,
      peakInflightRequests,
    };
  }

  private flushRuntimeMetrics(options?: { final?: boolean }): void {
    const runtimeMetrics = this.runtimeMetrics.snapshotAndReset();
    const activeConnections = new Set<SessionConnection>(this.sessions.values()).size;
    const activeSockets = this.sessions.size;
    const pendingConnections = this.pendingConnections.size;
    const reconnectGraceSessions = [...this.externalSessionsByKey.values()].filter(
      (connection) =>
        connection.sockets.size === 0 && connection.externalDisconnectCleanupTimeout !== null,
    ).length;
    const sessionMetrics = this.collectSessionRuntimeMetrics();
    const agentSnapshot = this.agentManager.getMetricsSnapshot();
    const gitCommandMetrics = snapshotGitCommandRuntimeMetrics();
    const loggedMetrics = {
      windowMs: runtimeMetrics.windowMs,
      final: Boolean(options?.final),
      sessions: {
        activeConnections,
        externalSessionKeys: this.externalSessionsByKey.size,
        reconnectGraceSessions,
      },
      sockets: {
        activeSockets,
        pendingConnections,
      },
      counters: runtimeMetrics.counters,
      inboundMessageTypesTop: runtimeMetrics.inboundMessageTypesTop,
      inboundSessionRequestTypesTop: runtimeMetrics.inboundSessionRequestTypesTop,
      outboundMessageTypesTop: runtimeMetrics.outboundMessageTypesTop,
      outboundSessionMessageTypesTop: runtimeMetrics.outboundSessionMessageTypesTop,
      outboundAgentStreamTypesTop: runtimeMetrics.outboundAgentStreamTypesTop,
      outboundAgentStreamAgentsTop: runtimeMetrics.outboundAgentStreamAgentsTop,
      outboundBinaryFrameTypesTop: runtimeMetrics.outboundBinaryFrameTypesTop,
      bufferedAmount: runtimeMetrics.bufferedAmount,
      eventLoopDelay: this.snapshotEventLoopDelay(),
      uptimeSeconds: getProcessUptimeSeconds(),
      memory: getProcessMemoryDiagnostics(),
      runtime: sessionMetrics,
      latency: runtimeMetrics.latency,
      agents: agentSnapshot,
      git: {
        commands: gitCommandMetrics,
        workspaceService: this.workspaceGitService.getMetrics(),
      },
    } satisfies WebSocketRuntimeMetricsLogPayload;

    this.lastRuntimeMetricsSnapshot = {
      collectedAt: new Date().toISOString(),
      ...loggedMetrics,
    };
    this.logger.info(loggedMetrics, "ws_runtime_metrics");
  }

  private getClientActivityState(session: Session): ClientPresenceState {
    const activity = session.getClientActivity();
    if (!activity) {
      return {
        appVisible: false,
        focusedAgentId: null,
        focusedTerminalId: null,
        lastActivityAtMs: null,
      };
    }

    return {
      appVisible: activity.appVisible,
      focusedAgentId: activity.focusedAgentId,
      focusedTerminalId: activity.focusedTerminalId,
      lastActivityAtMs: activity.lastActivityAt.getTime(),
    };
  }

  private async broadcastAgentAttention(params: {
    agentId: string;
    provider: AgentProvider;
    reason: "finished" | "error" | "permission";
    attentionTimestamp: Date | null;
  }): Promise<void> {
    const agent = this.agentManager.getAgent(params.agentId);
    if (!agent?.workspaceId) {
      return;
    }
    const notification = buildAgentAttentionNotificationPayload({
      reason: params.reason,
      serverId: this.serverId,
      workspaceId: agent.workspaceId,
      agentId: params.agentId,
      permissionRequest: findLatestPermissionRequest(agent.pendingPermissions),
    });
    this.deliverAgentAttention({ ...params, notification, workspaceId: agent.workspaceId });
  }

  /** Spec 40 §4 / spec 49 §5: a usage limit switch, stop, or rollover — pushed like a finish. */
  private broadcastFailoverAttention(params: {
    agentId: string;
    agentTitle: string | null;
    event: FailoverAttentionEvent;
  }): void {
    const agent = this.agentManager.getAgent(params.agentId);
    if (!agent?.workspaceId) {
      return;
    }
    this.deliverAgentAttention({
      agentId: params.agentId,
      provider: agent.provider,
      reason: "failover",
      attentionTimestamp: null,
      notification: buildFailoverAttentionNotificationPayload({
        event: params.event,
        agentTitle: params.agentTitle,
        serverId: this.serverId,
        workspaceId: agent.workspaceId,
        agentId: params.agentId,
      }),
      workspaceId: agent.workspaceId,
    });
  }

  private deliverAgentAttention(params: {
    agentId: string;
    provider: AgentProvider;
    reason: AgentAttentionReason;
    attentionTimestamp: Date | null;
    notification: AgentAttentionNotificationPayload;
    workspaceId: string;
  }): void {
    const { notification } = params;
    const clientEntries: Array<{
      ws: WebSocketLike;
      state: ClientPresenceState;
    }> = [];

    for (const [ws, connection] of this.sessions) {
      if (connection.kind !== "trusted") {
        continue;
      }
      const event = connection.session.supportsForSource(CLIENT_CAPS.selectiveAgentTimeline, ws)
        ? "agent_attention_required"
        : "agent_stream";
      if (!connection.session.wantsEvent(event, ws)) continue;
      clientEntries.push({
        ws,
        state: this.getClientActivityState(connection.session),
      });
    }

    const allStates = clientEntries.map((e) => e.state);
    const nowMs = Date.now();
    // COMPAT(attentionFailover): apps without the capability get the same text as "error".
    const legacyNotification = legacyAttentionNotificationPayload(notification);
    this.recordAgentAttention({
      agentId: params.agentId,
      workspaceId: params.workspaceId,
      reason: params.reason,
      title: notification.title,
      body: notification.body,
    });

    const plan = this.planOncePerUnreadFinish(
      params,
      computeNotificationPlan({
        allStates,
        focusTarget: { kind: "agent", id: params.agentId },
        pushEligible: isPushEligibleAttentionReason(params.reason),
        nowMs,
      }),
    );

    if (plan.shouldPush) {
      // A failover is its own event: only the master push toggle filters it, and tokens of
      // apps without the capability get the legacy "error" payload.
      const pushKind: "finished" | "error" | "permission" | undefined =
        params.reason === "failover" ? undefined : params.reason;
      void this.pushNotificationSender
        .send(
          notification,
          pushKind !== undefined ? { kind: "agent", reason: pushKind } : undefined,
          pushKind === undefined
            ? {
                fallback: {
                  capability: CLIENT_CAPS.attentionFailover,
                  payload: legacyNotification,
                },
              }
            : undefined,
        )
        .catch((err) => {
          this.logger.warn({ err, agentId: params.agentId }, "Failed to send push notification");
        });
    }

    for (const [clientIndex, { ws }] of clientEntries.entries()) {
      const shouldNotify = clientIndex === plan.inAppRecipientIndex;
      const timestamp = new Date().toISOString();
      const connection = this.sessions.get(ws);
      const understandsReason =
        connection?.session.supportsForSource(CLIENT_CAPS.attentionFailover, ws) === true;
      const reason = understandsReason ? params.reason : legacyAttentionReason(params.reason);
      const clientNotification = understandsReason ? notification : legacyNotification;
      const attentionPayload = {
        agentId: params.agentId,
        reason,
        timestamp,
        shouldNotify,
        notification: clientNotification,
      };
      const message = wrapSessionMessage(
        connection?.session.supportsForSource(CLIENT_CAPS.selectiveAgentTimeline, ws)
          ? {
              type: "agent_attention_required",
              payload: attentionPayload,
            }
          : {
              type: "agent_stream",
              payload: {
                agentId: params.agentId,
                event: {
                  type: "attention_required",
                  provider: params.provider,
                  reason,
                  timestamp,
                  shouldNotify,
                  notification: clientNotification,
                },
                timestamp,
              },
            },
      );

      this.sendToClient(ws, message);
    }
  }

  // Like the push below, one unread row per agent and reason: an agent that finishes again while
  // its earlier finish is still unread does not add a second row.
  private recordAgentAttention(params: {
    agentId: string;
    workspaceId: string;
    reason: AgentAttentionReason;
    title: string;
    body: string;
  }): void {
    // Stopping the daemon ends running turns (running → idle); that is not something the agent did.
    if (!this.acceptingConnections) return;
    const kind = `agent_${params.reason}` as const;
    if (this.notificationFeed.hasUnread({ kind, agentId: params.agentId })) return;
    this.notificationFeed.append({
      kind,
      title: params.title,
      body: params.body,
      target: { type: "agent", agentId: params.agentId, workspaceId: params.workspaceId },
    });
  }

  // Spec 04 §27f: clients re-list an agent's browser tabs when it opens or closes one, or when the
  // desktop holding them connects or leaves.
  private broadcastBrowserTabsChanged(agentIds: string[]): void {
    const message = wrapSessionMessage({ type: "browser.tabs.changed", payload: { agentIds } });
    for (const [ws, connection] of this.sessions) {
      if (connection.kind !== "trusted" || this.pluginSocketIds.has(ws)) continue;
      if (!connection.session.getPermissions().includes("workspace.read")) continue;
      if (!connection.session.wantsEvent("browser.tabs.changed", ws)) continue;
      this.sendToClient(ws, message);
    }
  }

  private broadcastNotificationFeedChange(change: NotificationFeedChange): void {
    const state = this.notificationFeed.state();
    const message = wrapSessionMessage({
      type: "notifications.feed.changed",
      payload: { ...change, unreadCount: state.unreadCount, unreadPlugins: state.unreadPlugins },
    });
    for (const [ws, connection] of this.sessions) {
      if (connection.kind !== "trusted" || this.pluginSocketIds.has(ws)) continue;
      if (!connection.session.getPermissions().includes("daemon.read")) continue;
      if (!connection.session.wantsEvent("notifications.feed.changed", ws)) continue;
      this.sendToClient(ws, message);
    }
  }

  // An agent can finish many times while its first finish is unread, for example when it
  // reacts to each event of a background task. The user hears about an unread finish once.
  // A finish that was not delivered, because the user had the agent on screen, does not count.
  private planOncePerUnreadFinish(
    params: { agentId: string; reason: string; attentionTimestamp: Date | null },
    plan: NotificationPlan,
  ): NotificationPlan {
    if (params.reason !== "finished" || params.attentionTimestamp === null) {
      return plan;
    }
    const unreadFinishAt = params.attentionTimestamp.getTime();
    if (this.notifiedUnreadFinishAt.get(params.agentId) === unreadFinishAt) {
      return { inAppRecipientIndex: null, shouldPush: false };
    }
    if (plan.shouldPush || plan.inAppRecipientIndex !== null) {
      this.notifiedUnreadFinishAt.set(params.agentId, unreadFinishAt);
    }
    return plan;
  }

  private async broadcastTerminalAttention(params: {
    terminalId: string;
    cwd: string;
    workspaceId?: string;
    terminalName: string;
    reason: TerminalAttentionReason;
  }): Promise<void> {
    const clientEntries: Array<{
      ws: WebSocketLike;
      state: ClientPresenceState;
    }> = [];

    for (const [ws, connection] of this.sessions) {
      if (connection.kind !== "trusted") {
        continue;
      }
      if (!connection.session.wantsEvent("terminal_attention_required", ws)) continue;
      clientEntries.push({
        ws,
        state: this.getClientActivityState(connection.session),
      });
    }

    const allStates = clientEntries.map((e) => e.state);
    const nowMs = Date.now();
    const workspaceId = params.workspaceId;

    const plan = computeNotificationPlan({
      allStates,
      focusTarget: { kind: "terminal", id: params.terminalId },
      pushEligible: true,
      nowMs,
    });

    const title = terminalAttentionTitle(params.reason);
    const body = params.terminalName;

    if (plan.shouldPush) {
      void this.pushNotificationSender
        .send(
          {
            title,
            body,
            data: {
              serverId: this.serverId,
              terminalId: params.terminalId,
              cwd: params.cwd,
              ...(workspaceId ? { workspaceId } : {}),
            },
          },
          { kind: "terminal", reason: params.reason },
        )
        .catch((err) => {
          this.logger.warn(
            { err, terminalId: params.terminalId },
            "Failed to send push notification",
          );
        });
    }

    for (const [clientIndex, { ws }] of clientEntries.entries()) {
      const shouldNotify = clientIndex === plan.inAppRecipientIndex;
      const message = wrapSessionMessage({
        type: "terminal_attention_required",
        payload: {
          serverId: this.serverId,
          terminalId: params.terminalId,
          cwd: params.cwd,
          ...(workspaceId ? { workspaceId } : {}),
          reason: params.reason,
          title,
          body,
          shouldNotify,
        },
      });
      this.sendToClient(ws, message);
    }
  }

  public sendPluginNotification(params: {
    pluginId: string;
    notificationId: string;
    title: string;
    body: string;
    open?: import("@jagentdesk/protocol/messages").PluginNotificationOpenTarget;
    data?: Record<string, import("@jagentdesk/protocol/agent-types").JsonValue>;
  }): void {
    const clientEntries: Array<{
      ws: WebSocketLike;
      state: ClientPresenceState;
    }> = [];

    for (const [ws, connection] of this.sessions) {
      if (connection.kind !== "trusted" || this.pluginSocketIds.has(ws)) {
        continue;
      }
      if (!connection.session.wantsEvent("plugin.notification", ws)) continue;
      clientEntries.push({
        ws,
        state: this.getClientActivityState(connection.session),
      });
    }

    this.notificationFeed.append({
      kind: "plugin",
      title: params.title,
      body: params.body,
      target: {
        type: "plugin",
        pluginId: params.pluginId,
        notificationId: params.notificationId,
        ...(params.open ? { open: params.open } : {}),
        ...(params.open?.type === "agent" ? { agentId: params.open.agentId } : {}),
      },
    });

    const plan = computeNotificationPlan({
      allStates: clientEntries.map((entry) => entry.state),
      focusTarget:
        params.open?.type === "agent" ? { kind: "agent", id: params.open.agentId } : null,
      pushEligible: true,
      nowMs: Date.now(),
    });

    if (plan.shouldPush) {
      void this.pushNotificationSender
        .send(
          {
            title: params.title,
            body: params.body,
            data: {
              kind: "plugin",
              serverId: this.serverId,
              pluginId: params.pluginId,
              notificationId: params.notificationId,
              ...(params.open ? { open: params.open } : {}),
              ...(params.data ? { data: params.data } : {}),
            },
          },
          { kind: "plugin", pluginId: params.pluginId },
        )
        .catch((err) => {
          this.logger.warn(
            { err, pluginId: params.pluginId, notificationId: params.notificationId },
            "Failed to send plugin push notification",
          );
        });
    }

    for (const [clientIndex, { ws }] of clientEntries.entries()) {
      this.sendToClient(
        ws,
        wrapSessionMessage({
          type: "plugin.notification",
          payload: {
            serverId: this.serverId,
            pluginId: params.pluginId,
            notificationId: params.notificationId,
            title: params.title,
            body: params.body,
            ...(params.open ? { open: params.open } : {}),
            ...(params.data ? { data: params.data } : {}),
            shouldNotify: clientIndex === plan.inAppRecipientIndex,
          },
        }),
      );
    }
  }
}

interface SocketRequestMetadata {
  host?: string;
  origin?: string;
  userAgent?: string;
  remoteAddress?: string;
}

function createWebSocketConnectionIdentity(
  requestMetadata: SocketRequestMetadata,
  metadata: ExternalSocketMetadata | undefined,
): WebSocketConnectionIdentity {
  const peer = resolveConnectionPeer(requestMetadata, metadata);
  return {
    connectionId: `conn_${randomUUID().replaceAll("-", "")}`,
    transport: metadata?.transport ?? "direct",
    peer,
    localChannel:
      peer === "local_ipc" ||
      peer === "loopback" ||
      (metadata?.transport === "tailnet" && metadata.localDial === true),
    browserOrigin: requestMetadata.origin !== undefined,
    ...(requestMetadata.host ? { host: requestMetadata.host } : {}),
    ...(requestMetadata.origin ? { origin: requestMetadata.origin } : {}),
    ...(requestMetadata.userAgent ? { userAgent: requestMetadata.userAgent } : {}),
    ...(requestMetadata.remoteAddress ? { remoteAddress: requestMetadata.remoteAddress } : {}),
    ...(metadata?.relayConnectionId ? { relayConnectionId: metadata.relayConnectionId } : {}),
    ...(metadata?.tailnetNodeId ? { tailnetNodeId: metadata.tailnetNodeId } : {}),
    ...(metadata?.securityMode ? { securityMode: metadata.securityMode } : {}),
  };
}

function toConnectionLogFields(identity: WebSocketConnectionIdentity): Record<string, string> {
  return {
    connectionId: identity.connectionId,
    transport: identity.transport,
    peer: identity.peer,
    ...(identity.host ? { host: identity.host } : {}),
    ...(identity.origin ? { origin: identity.origin } : {}),
    ...(identity.userAgent ? { userAgent: identity.userAgent } : {}),
    ...(identity.remoteAddress ? { remoteAddress: identity.remoteAddress } : {}),
    ...(identity.clientId ? { clientId: identity.clientId } : {}),
    ...(identity.sessionId ? { sessionId: identity.sessionId } : {}),
    ...(identity.appVersion ? { appVersion: identity.appVersion } : {}),
    ...(identity.deviceId ? { deviceId: identity.deviceId } : {}),
    ...(identity.relayConnectionId ? { relayConnectionId: identity.relayConnectionId } : {}),
    ...(identity.securityMode ? { securityMode: identity.securityMode } : {}),
  };
}

function resolveConnectionPeer(
  requestMetadata: SocketRequestMetadata,
  metadata: ExternalSocketMetadata | undefined,
): WebSocketConnectionIdentity["peer"] {
  if (metadata?.transport === "tailnet" || metadata?.transport === "relay") return "external";
  if (!requestMetadata.remoteAddress) return "local_ipc";
  return isLoopbackAddress(requestMetadata.remoteAddress) ? "loopback" : "external";
}

function isLoopbackAddress(address: string): boolean {
  const normalized = address.toLowerCase();
  if (normalized === "::1" || normalized === "0:0:0:0:0:0:0:1") return true;
  const ipv4 = normalized.startsWith("::ffff:") ? normalized.slice("::ffff:".length) : normalized;
  return ipv4.startsWith("127.");
}

function extractSocketRequestMetadata(request: unknown): SocketRequestMetadata {
  if (!request || typeof request !== "object") {
    return {};
  }

  const record = request as {
    headers?: {
      host?: unknown;
      origin?: unknown;
      "user-agent"?: unknown;
    };
    url?: unknown;
    socket?: {
      remoteAddress?: unknown;
    };
  };

  const host = typeof record.headers?.host === "string" ? record.headers.host : undefined;
  const origin = typeof record.headers?.origin === "string" ? record.headers.origin : undefined;
  const userAgent =
    typeof record.headers?.["user-agent"] === "string" ? record.headers["user-agent"] : undefined;
  const remoteAddress =
    typeof record.socket?.remoteAddress === "string" ? record.socket.remoteAddress : undefined;

  return {
    ...(host ? { host } : {}),
    ...(origin ? { origin } : {}),
    ...(userAgent ? { userAgent } : {}),
    ...(remoteAddress ? { remoteAddress } : {}),
  };
}

interface HostAuthority {
  hostname: string;
  port: string | null;
}

function stripIpv6Brackets(hostname: string): string {
  return hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;
}

function parseHostAuthority(host: string): HostAuthority | null {
  const trimmed = host.trim();
  if (!trimmed) {
    return null;
  }

  if (trimmed.startsWith("[")) {
    const end = trimmed.indexOf("]");
    if (end === -1) {
      return null;
    }
    const hostname = stripIpv6Brackets(trimmed.slice(0, end + 1)).toLowerCase();
    const rest = trimmed.slice(end + 1);
    if (!rest) {
      return { hostname, port: null };
    }
    if (!rest.startsWith(":")) {
      return null;
    }
    const port = rest.slice(1);
    return port ? { hostname, port } : null;
  }

  const firstColon = trimmed.indexOf(":");
  if (firstColon === -1) {
    return { hostname: trimmed.toLowerCase(), port: null };
  }
  if (trimmed.indexOf(":", firstColon + 1) !== -1) {
    return { hostname: trimmed.toLowerCase(), port: null };
  }
  const hostname = trimmed.slice(0, firstColon).toLowerCase();
  const port = trimmed.slice(firstColon + 1);
  return hostname && port ? { hostname, port } : null;
}

function defaultPortForOriginProtocol(protocol: string): string | null {
  if (protocol === "http:") {
    return "80";
  }
  if (protocol === "https:") {
    return "443";
  }
  return null;
}

const CANONICAL_LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "0:0:0:0:0:0:0:1"]);

// Only canonical loopback hosts are interchangeable; *.localhost subdomains and
// sibling 127.x.y.z addresses remain distinct origins.
function isLoopbackAlias(hostname: string): boolean {
  const normalized = stripIpv6Brackets(hostname).toLowerCase();
  return CANONICAL_LOOPBACK_HOSTS.has(normalized);
}

/**
 * Whether a page at `origin` may talk to the daemon reached at `requestHost`. The WebSocket
 * upgrade and the HTTP CORS check both use it, so a page that can connect can also fetch.
 */
export function isDaemonOriginAllowed(
  origin: string,
  requestHost: string | null,
  allowedOrigins: Set<string>,
): boolean {
  return (
    allowedOrigins.has("*") ||
    allowedOrigins.has(origin) ||
    isWebSocketSameOrigin(origin, requestHost)
  );
}

export function isWebSocketSameOrigin(
  origin: string | undefined,
  requestHost: string | null,
): boolean {
  if (!origin || !requestHost) {
    return false;
  }

  if (origin === `http://${requestHost}` || origin === `https://${requestHost}`) {
    return true;
  }

  let originUrl: URL;
  try {
    originUrl = new URL(origin);
  } catch {
    return false;
  }
  const originPort = originUrl.port || defaultPortForOriginProtocol(originUrl.protocol);
  if (!originPort) {
    return false;
  }

  const requestAuthority = parseHostAuthority(requestHost);
  if (!requestAuthority) {
    return false;
  }
  const requestPort = requestAuthority.port || defaultPortForOriginProtocol(originUrl.protocol);
  if (originPort !== requestPort) {
    return false;
  }

  return isLoopbackAlias(originUrl.hostname) && isLoopbackAlias(requestAuthority.hostname);
}

function selectWebSocketProtocol(
  protocols: Set<string>,
  password: string | undefined,
): string | false {
  if (!password) {
    return protocols.values().next().value ?? false;
  }

  for (const protocol of protocols) {
    const token = extractWsBearerToken(protocol);
    if (token !== null) {
      return protocol;
    }
  }

  return false;
}

function stringifyCloseReason(reason: unknown): string | null {
  if (typeof reason === "string") {
    return reason.length > 0 ? reason : null;
  }
  if (Buffer.isBuffer(reason)) {
    const text = reason.toString();
    return text.length > 0 ? text : null;
  }
  if (reason == null) {
    return null;
  }
  const text = String(reason);
  return text.length > 0 ? text : null;
}

/** Every plugin RPC shares one request type; name the plugin and method so a slow one can be found. */
function getPluginRpcLogFields(
  message: Extract<WSInboundMessage, { type: "session" }>["message"],
): { pluginId: string; method: string } | null {
  if (
    message.type === "plugin.rpc.invoke.request" ||
    message.type === "plugin.rpc.subscribe.request"
  ) {
    return { pluginId: message.pluginId, method: message.method };
  }
  return null;
}

function getControlRpcLogInfo(
  message: Extract<WSInboundMessage, { type: "session" }>["message"],
): { requestType: string; requestId: string; reason?: string } | null {
  if (message.type === "shutdown_server_request") {
    return {
      requestType: message.type,
      requestId: message.requestId,
      reason: CLIENT_SHUTDOWN_RPC_REASON,
    };
  }
  if (message.type === "restart_server_request") {
    const reason = normalizeClientRestartRpcReason(message.reason);
    return {
      requestType: message.type,
      requestId: message.requestId,
      reason,
    };
  }
  if (message.type === "daemon.update.request") {
    return {
      requestType: message.type,
      requestId: message.requestId,
      reason: "daemon_update",
    };
  }
  return null;
}

function extractRequestInfoFromUnknownWsInbound(
  payload: unknown,
): { requestId: string; requestType?: string } | null {
  if (!payload || typeof payload !== "object") {
    return null;
  }

  const record = payload as {
    type?: unknown;
    requestId?: unknown;
    message?: unknown;
  };

  // Session-wrapped messages
  if (record.type === "session" && record.message && typeof record.message === "object") {
    const msg = record.message as { requestId?: unknown; type?: unknown };
    if (typeof msg.requestId === "string") {
      return {
        requestId: msg.requestId,
        ...(typeof msg.type === "string" ? { requestType: msg.type } : {}),
      };
    }
  }

  // Non-session messages (future-proof)
  if (typeof record.requestId === "string") {
    return {
      requestId: record.requestId,
      ...(typeof record.type === "string" ? { requestType: record.type } : {}),
    };
  }

  return null;
}

function logSkippedInboundElements(
  log: pino.Logger,
  message: WSInboundMessage,
  skipped: readonly WirePath[],
): void {
  if (skipped.length === 0) return;
  log.warn(
    {
      messageType: message.type === "session" ? message.message.type : message.type,
      skipped: skipped.map((path) => path.join(".")),
    },
    "Skipped inbound message elements this daemon does not recognize",
  );
}

function isHandshakeMessage(message: WSInboundMessage): boolean {
  return message.type === "hello" || message.type === "tunnel_hello";
}
