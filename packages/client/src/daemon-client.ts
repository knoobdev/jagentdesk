import {
  type AgentActiveTurnBehavior,
  type ProviderInstallationInspectResponseMessage,
  type ProviderInstallationCheckUpdatesResponseMessage,
  SessionEventSubscriptionSchema,
  type SessionEventSubscription,
  AgentCreateFailedStatusPayloadSchema,
  AgentCreatedStatusPayloadSchema,
  AgentRefreshedStatusPayloadSchema,
  AgentResumedStatusPayloadSchema,
  CheckoutRenameBranchResponseSchema,
  parseServerInfoStatusPayload,
  RenameTerminalResponseSchema,
  RestartRequestedStatusPayloadSchema,
  ShutdownRequestedStatusPayloadSchema,
  DaemonUpdateResponseSchema,
  SessionInboundMessageSchema,
  type ServerInfoStatusPayload,
  type AgentStreamEventPayload,
  type AgentSnapshotPayload,
  type ProjectPlacementPayload,
  type AgentPermissionResolvedMessage,
  type CreateAgentRequestMessage,
  type CreateJAgentDeskWorktreeRequest,
  type FileDownloadTokenResponse,
  type NetworkTunnelCreateTicketPayload,
  type FileUploadResponse,
  type FileExplorerResponse,
  type FileVersion,
  type FileWriteResult,
  type FetchAgentTimelineResponseMessage,
  type AgentForkContextResponseMessage,
  type GitSetupOptions,
  type CheckoutStatusResponse,
  type CheckoutCommit,
  type CheckoutWorktree,
  type ParsedDiffFile,
  type CheckoutCommitResponse,
  type CheckoutMergeResponse,
  type CheckoutMergeFromBaseResponse,
  type CheckoutPullResponse,
  type CheckoutPushResponse,
  type CheckoutRefreshResponse,
  type CheckoutPrCreateResponse,
  type CheckoutPrMergeResponse,
  type CheckoutPrMergeMethod,
  type CheckoutForgeSetAutoMergeResponse,
  type CheckoutGithubSetAutoMergeResponse,
  type CheckoutForgeGetCheckDetailsResponse,
  type CheckoutGithubGetCheckDetailsResponse,
  type CheckoutPrStatusResponse,
  type PullRequestTimelineResponse,
  type CheckoutSwitchBranchResponse,
  type StashSaveResponse,
  type StashPopResponse,
  type StashListResponse,
  type ValidateBranchResponse,
  type BranchSuggestionsResponse,
  type ForgeSearchResponse,
  type ForgeSearchRequest,
  type ForgeConnectionListResponse,
  type ForgeConnectionAddResponse,
  type ForgeConnectionRemoveResponse,
  type ForgeRepoListResponse,
  type ForgeRepoListRequest,
  type ForgeChangeRequestListResponse,
  type ForgeChangeRequestListRequest,
  type ForgeChangeRequestFilesResponse,
  type ForgeRepoRef,
  type ForgeBranchListResponse,
  type ForgeCommitListResponse,
  type ForgeCommitCompareResponse,
  type ForgeTreeListResponse,
  type ForgeFileGetResponse,
  type ForgeChangeRequestReviewResponse,
  type ForgeChangeRequestMergeResponse,
  type ForgePipelineListResponse,
  type ForgePipelineGetResponse,
  type ForgeJobLogResponse,
  type ForgePipelineRerunResponse,
  type ForgePipelineCancelResponse,
  type ForgeJobPlayResponse,
  type ForgeSetAutoMergeResponse,
  type ForgeArtifactListResponse,
  type ForgeArtifactDownloadResponse,
  type ForgeReleaseListResponse,
  type ForgeTagListResponse,
  type ForgeIssueListResponse,
  type ForgeIssueListRequest,
  type ForgeIssueCreateResponse,
  type ForgeIssueCommentResponse,
  type ForgeIssueCloseResponse,
  type ForgeIssueGetResponse,
  type ForgeMemberListResponse,
  type ForgeMemberAddResponse,
  type ForgeMemberRemoveResponse,
  type ForgeMemberRole,
  type ForgeChangeRequestCreateResponse,
  type ForgeChangeRequestCloseResponse,
  type ForgeReleaseCreateResponse,
  type ForgeReleaseGetResponse,
  type ForgeCliStatusResponse,
  type ForgeCliInstallResponse,
  type ForgeCliInstallProgress,
  type ForgeConnectionLoginResponse,
  type ForgeConnectionLoginProgress,
  type ForgeConnectionLoginCancelResponse,
  type ForgeReviewAction,
  type ForgeMergeMethod,
  type GitHubSearchResponse,
  type GitHubSearchRequest,
  type DirectorySuggestionsResponse,
  type JAgentDeskWorktreeListResponse,
  type JAgentDeskWorktreeArchiveResponse,
  type ProjectIconSource,
  type ProjectIconResponse,
  type ProjectIconGetResponse,
  type ProjectAddResponse,
  type ProjectCreateDirectoryResponse,
  type OpenProjectResponseMessage,
  type WorkspaceGithubSearchRepositoriesResponse,
  type ProjectGithubCloneProtocol,
  type ProjectGithubCloneResponse,
  type ArchiveWorkspaceResponseMessage,
  type WorkspaceSetupStatusResponseMessage,
  type ListCommandsResponse,
  type ListProviderFeaturesResponseMessage,
  type ListProviderModelsResponseMessage,
  type ListProviderModesResponseMessage,
  type ListAvailableProvidersResponse,
  type GetProvidersSnapshotResponseMessage,
  type RefreshProvidersSnapshotResponseMessage,
  type ProviderDiagnosticResponseMessage,
  type ProviderUsageListResponseMessage,
  type AgentLedgerGetPayload,
  type AgentContinuityGetPayload,
  type AgentFailoverConfig,
  type AgentAutoRolloverConfig,
  type CrossProviderChildrenConfig,
  type DaemonGetStatusResponse,
  type DaemonGetPairingOfferResponse,
  type PairingDeviceListResponse,
  type PairingDeviceRegisterResponse,
  type PairingDeviceCancelResponse,
  type PairingDeviceRevokeResponse,
  type DiagnosticsResponse,
  type AgentRewindResponseMessage,
  type ListTerminalsResponse,
  type CreateTerminalResponse,
  type SubscribeTerminalResponse,
  type SubscribeTerminalRequest,
  type CloseItemsResponse,
  type KillTerminalResponse,
  type CaptureTerminalResponse,
  type TerminalInput,
  type SessionInboundMessage,
  type SessionOutboundMessage,
  type SendAgentMessageRequest,
  type JAgentDeskConfigRaw,
  type JAgentDeskConfigRevision,
  type WorkspaceCreateRequest,
  type WorkspaceRecoveryState,
  type PluginListItem,
  type PluginLogEntry,
  type PluginUpdateSelection,
  type PluginUpdateProposal,
  type PluginUpdatePreview,
  type PluginUpdateResult,
  type AutorunState,
  type SessionShare,
  type SessionShareCapabilities,
  type MutableDaemonConfig,
  type MutableDaemonConfigPatch,
  type PluginRequirements,
  type CreationSnapshot,
  type ProviderControlsListResponseMessage,
  type AgentConfigApply,
  type TerminalDefaultColors,
  type WSOutboundMessage,
} from "@jagentdesk/protocol/messages";

import type {
  UsageReportEntry,
  UsageListReportsResponseMessage,
} from "@jagentdesk/protocol/messages";
import type { TailscaleHostStatus } from "@jagentdesk/protocol/host-tsnet";
type UsageListReportsPayload = UsageListReportsResponseMessage["payload"];
type HostTsnetStatusPayload = TailscaleHostStatus;
export function supportsUsageReports(features: { usageSources?: boolean } | undefined): boolean {
  return features?.usageSources === true;
}
import type {
  BotsRequestType,
  BotsRequestParams,
  BotsResponseFor,
  BotsResponseTypeFor,
  BotsPush,
} from "@jagentdesk/protocol/bots/rpc-schemas";

import {
  mergeBuiltinPluginWireState,
  type BuiltinPluginId,
  type BuiltinPluginListItem,
} from "@jagentdesk/protocol/builtin-plugins";
import {
  FrameTransport,
  FrameTransportProtocolError,
  selectFrameCodec,
  type FrameCodec,
} from "@jagentdesk/protocol/frame-transport";
import { OwnedSubscriptions, type OwnedSubscription } from "./connection/owned.js";
import {
  HOST_ROUTE_OPCODE,
  encodeHostRouteFrame,
  decodeHostRouteFrame,
  type HostRouteFrame,
} from "@jagentdesk/protocol/binary-frames/index";
import type {
  HostAdd,
  HostUpdate,
  HostDirectory,
  RemoteAgentCall,
} from "@jagentdesk/protocol/hosts";
import type { RemoteApprovalsState } from "@jagentdesk/protocol/remote-approvals";
import type { NotificationPreferences } from "@jagentdesk/protocol/notification-preferences";
import type {
  BrowserScreencastEndedMessage,
  BrowserScreencastFrameMessage,
  BrowserTabsListPayload,
} from "@jagentdesk/protocol/browser-automation/agent-tabs";
import type { BrowserViewInput } from "@jagentdesk/protocol/browser-automation/rpc-schemas";
import type {
  NotificationFeedListPayload,
  NotificationFeedMarkReadPayload,
} from "@jagentdesk/protocol/notification-feed";
import type { HostStatsSample } from "@jagentdesk/protocol/host-stats";
import type { AgentProgress } from "@jagentdesk/protocol/agent-progress";
import type { AgentDetached } from "@jagentdesk/protocol/agent-detached";
import type {
  WorktreesCleanupIdlePayload,
  WorktreesListPayload,
  WorktreesPrunePayload,
  WorktreesRemovePayload,
  WorktreesSizeRefreshPayload,
} from "@jagentdesk/protocol/worktrees";

import { messageTooLargeError } from "./daemon-client-transport-utils.js";
import { MAX_WEBSOCKET_MESSAGE_BYTES } from "@jagentdesk/protocol/websocket-message-limit";
import {
  type HostCapabilities,
  type ToolInstallPlan,
} from "@jagentdesk/protocol/host-capabilities";
import {
  type SpecModeError,
  type SpecModeOptionalPhase,
  type SpecModeState,
} from "@jagentdesk/protocol/spec-mode";
import { type z } from "zod";
import { isRelayClientWebSocketUrl } from "@jagentdesk/protocol/daemon-endpoints";
import { type LocalSpeechModel } from "@jagentdesk/protocol/speech/rpc-schemas";
import { CLIENT_CAPS, type ClientCapability } from "@jagentdesk/protocol/client-capabilities";
import {
  type DatabaseEngine,
  type DbConnectionConfig,
} from "@jagentdesk/protocol/database/rpc-schemas";
import {
  type DockerAction,
  type DockerActionPayload,
  type DockerCpDirection,
  type DockerCpPayload,
  type DockerExecPayload,
  type DockerFsListPayload,
  type DockerFsOp,
  type DockerFsOpPayload,
  type DockerFsReadPayload,
  type DockerFsWritePayload,
  type DockerImageAction,
  type DockerImageActionPayload,
  type DockerInspectPayload,
  type DockerListPayload,
  type DockerLogChunkPayload,
  type DockerLogsPayload,
  type DockerSnapshotPayload,
  type DockerStatsPayload,
  type DockerVolumeAction,
  type DockerVolumeActionPayload,
} from "@jagentdesk/protocol/docker/rpc-schemas";
import {
  type SimAction,
  type SimActionPayload,
  type SimButton,
  type SimButtonPayload,
  type SimCatalogPayload,
  type SimCreatePayload,
  type SimDescribeUiPayload,
  type SimInputTextPayload,
  type SimInstallAppPayload,
  type SimInstallBatchPayload,
  type SimLaunchAppPayload,
  type SimListPayload,
  type SimLogChunkPayload,
  type SimOpenUrlPayload,
  type SimScreenshotPayload,
  type SimSlimPayload,
  type SimSnapshotPayload,
  type SimSwipePayload,
  type SimTapPayload,
  type SimTerminateAppPayload,
  type SimUnslimPayload,
  type SimCoords,
  type SimPhysicalEnablePayload,
  type SimPhysicalDisablePayload,
  type SimPhysicalPreparePayload,
  type SimPhysicalPrepareProgressPayload,
  type SimScreenSubscribePayload,
} from "@jagentdesk/protocol/simulator/rpc-schemas";
import {
  type SshAuthPrompt,
  type SshConnectionStateEvent,
  type SshGroup,
  type SshHostkeyPrompt,
  type SshIdentity,
  type SshKeyType,
  type SshPromptResolved,
  type SshServer,
  type SshSessionActivity,
  type SshTerminalSize,
} from "@jagentdesk/protocol/ssh/rpc-schemas";
import { type RemoteExecJobUpdated } from "@jagentdesk/protocol/remote-exec/rpc-schemas";
import {
  type SideloadAuthPrompt,
  type SideloadInstallProgress,
  type SideloadNotice,
} from "@jagentdesk/protocol/sideload/rpc-schemas";
import {
  type ProxyCaExportPayload,
  type ProxyCaptureMode,
  type ProxyCaptureStartPayload,
  type ProxyCaptureStopPayload,
  type ProxyHeader,
  type ProxyHistoryQueryPayload,
  type ProxyIntruderRunPayload,
  type ProxyInterceptHeldPushPayload,
  type ProxyFridaInstallPayload,
  type ProxyFridaStatusPayload,
  type ProxyInterceptSetPayload,
  type ProxyWsMessagePushPayload,
  type ProxyRepeaterSendPayload,
  type ProxyScopeGetPayload,
  type ProxyScopeRule,
  type ProxyTransactionAnnotatePayload,
  type ProxySessionPushPayload,
  type ProxySessionsListPayload,
  type ProxyTransactionGetPayload,
  type ProxyTransactionPushPayload,
} from "@jagentdesk/protocol/proxy/rpc-schemas";
import {
  type AgentAttentionNotificationPayload,
  type AgentAttentionReason,
} from "@jagentdesk/protocol/agent-attention-notification";
import {
  type JiraPush,
  type JiraRequestParams,
  type JiraRequestType,
  type JiraResponseFor,
  type JiraResponseTypeFor,
} from "@jagentdesk/protocol/jira/rpc-schemas";
import { validateWSOutboundMessage } from "@jagentdesk/protocol/validation/ws-outbound";
import type { WirePath } from "@jagentdesk/protocol/validation/unknown-variants";
import {
  type AgentPermissionRequest,
  type AgentPermissionResponse,
  type AgentPersistenceHandle,
  type AgentProviderNotice,
  type AgentProvider,
  type AgentSessionConfig,
  type JsonValue,
  type AgentOptionControl,
} from "@jagentdesk/protocol/agent-types";
import {
  type OrchestrationConfig,
  type OrchestrationConfigPatch,
  type OrchestrationTaskBrief,
  type OrchestrationRouteCategory,
} from "@jagentdesk/protocol/orchestration";
import { type Skill, type SkillMutation } from "@jagentdesk/protocol/skills";
import {
  type SkillCatalogItem,
  type SkillCatalogItemRef,
  type SkillEntry,
  type SkillFile,
  type SkillPluginInstallResult,
  type SkillScope,
  type SkillSourceRef,
  type SkillSourceSpec,
  type SkillSourceStatus,
  type SkillWrittenPaths,
} from "@jagentdesk/protocol/native-skills";
import type {
  MemoryGraduationPreview,
  MemoryListRequest,
  MemoryProject,
  MemoryRecordWire,
  MemorySaveRequest,
  MemorySettingsSetRequest,
  MemorySettingsWire,
  MemoryUseWire,
} from "@jagentdesk/protocol/memory";
import { type LifetimeUsage, type UsageDayRollup } from "@jagentdesk/protocol/usage-history";
import { terminalSubscriptionKey } from "@jagentdesk/protocol/terminal-subscription-key";
import {
  asUint8Array,
  decodeFileTransferFrame,
  encodeFileTransferFrame,
  decodeTerminalStreamFrame,
  decodeScreenFrame,
  decodeScreenVideoFrame,
  type ScreenFrame,
  type ScreenVideoFrame,
  ScreenFrameOpcode,
  ScreenVideoOpcode,
  FileTransferOpcode,
  TerminalStreamOpcode,
  type FileTransferFrame,
  assertPluginWireValue,
  decodePluginFrame,
  encodePluginInputFrame,
  isPluginFrameOpcode,
  PluginFrameOpcode,
} from "@jagentdesk/protocol/binary-frames/index";
import {
  createRelayE2eeTransportFactory,
  createRelayUpgradeTransportFactory,
  createWebSocketTransportFactory,
  decodeMessageData,
  defaultWebSocketFactory,
  describeTransportClose,
  describeTransportError,
  type DaemonTransport,
  type DaemonTransportFactory,
  type WebSocketFactory,
} from "./daemon-client-transport.js";
import { connectionDiagnostics } from "./connection-diagnostics.js";
import { DaemonClientRuntimeMetrics } from "./daemon-client-runtime-metrics.js";
import {
  normalizeListProviderModelsPayload,
  normalizeProviderSnapshotUpdateMessage,
  normalizeProvidersSnapshotPayload,
} from "./compat/normalize-provider-models.js";
import { TerminalStreamRouter, type TerminalStreamEvent } from "./terminal-stream-router.js";
import {
  type BrowserAutomationExecuteRequest,
  type BrowserAutomationExecuteResponse,
  type BrowserScreenshotResponse,
  type BrowserListResponse,
} from "@jagentdesk/protocol/browser-automation/rpc-schemas";
import {
  type HostDataBundle,
  type HostDataImportResult,
} from "@jagentdesk/protocol/migration/host-data-bundle";
import {
  type SaveApiProvider,
  type TestApiProvider,
} from "@jagentdesk/protocol/custom-providers/rpc-schemas";
import { CreationClient } from "./creation/index.js";
import type { ActiveTurnBehavior, QueuedAgentMessagePayload } from "@jagentdesk/protocol/messages";
import { AgentQueueCollection } from "@jagentdesk/protocol/sync/resources";
import {
  type CollectionState,
  SyncedStoreRegistry,
  type SyncBackoff,
  type SyncPersistence,
  type SyncRequestOptions,
  type SyncResponse,
  SyncRpcError,
  type SyncStore,
} from "./sync/index.js";
import {
  LegacyProviderOptions,
  usesLegacyProviderOptions,
} from "./compat/legacy-provider-options.js";

type ProviderInstallationInspectPayload = ProviderInstallationInspectResponseMessage["payload"];

type ProviderInstallationCheckUpdatesPayload =
  ProviderInstallationCheckUpdatesResponseMessage["payload"];

type ProviderInstallationUpdatePayload = Extract<
  SessionOutboundMessage,
  { type: "provider.installation.update.response" }
>["payload"];

export interface Logger {
  debug(obj: object, msg?: string): void;
  info(obj: object, msg?: string): void;
  warn(obj: object, msg?: string): void;
  error(obj: object, msg?: string): void;
}

const consoleLogger: Logger = {
  debug: () => {},
  info: (obj, msg) => console.log(msg, obj),
  warn: (obj, msg) => console.warn(msg, obj),
  error: (obj, msg) => console.error(msg, obj),
};

/**
 * How far a connection attempt got before it connected or failed: the socket is
 * still opening (for relay: the encrypted channel is being set up), it opened,
 * the host's challenge arrived, the device key is signing it, or the hello was
 * sent and the host has not answered yet.
 */
export type DaemonConnectStage = "connecting" | "opened" | "challenged" | "signing" | "hello_sent";

const perfNow: () => number =
  typeof performance !== "undefined" && typeof performance.now === "function"
    ? () => performance.now()
    : () => Date.now();

const PROJECT_GITHUB_CLONE_TIMEOUT_MS = 5 * 60 * 1000;

interface ImportAgentInputBase {
  cwd?: string;
  workspaceId?: string;
  /** Import into a fresh workspace for `cwd` instead of the workspace already open there. */
  newWorkspace?: boolean;
  labels?: Record<string, string>;
}

export type ImportAgentInput =
  | (ImportAgentInputBase & {
      providerId: string;
      providerHandleId: string;
    })
  | (ImportAgentInputBase & {
      provider: AgentProvider;
      sessionId: string;
    });

function normalizePassword(value: string | undefined): string | null {
  if (typeof value !== "string") {
    return null;
  }
  return value.length > 0 ? value : null;
}

function extractCorrelatedResponseIdentity(input: unknown): CorrelatedResponseIdentity | null {
  if (!input || typeof input !== "object") {
    return null;
  }

  const envelope = input as { type?: unknown; message?: unknown };
  if (envelope.type !== "session" || !envelope.message || typeof envelope.message !== "object") {
    return null;
  }

  const message = envelope.message as { type?: unknown; payload?: unknown };
  if (
    typeof message.type !== "string" ||
    !(
      message.type === "rpc_error" ||
      message.type.endsWith("_response") ||
      message.type.endsWith(".response") ||
      message.type.endsWith("/response")
    )
  ) {
    return null;
  }
  if (!message.payload || typeof message.payload !== "object") {
    return null;
  }

  const payload = message.payload as { requestId?: unknown };
  if (typeof payload.requestId !== "string") {
    return null;
  }

  return {
    requestId: payload.requestId,
    responseType: message.type,
  };
}

export type {
  DaemonTransport,
  DaemonTransportFactory,
  WebSocketFactory,
  WebSocketLike,
} from "./daemon-client-transport.js";

export type { TerminalStreamEvent };

export type ConnectionState =
  | { status: "idle" }
  | { status: "connecting"; attempt: number }
  | { status: "connected" }
  | { status: "disconnected"; reason?: string; nextRetryAt?: string; failureCode?: string }
  | { status: "disposed" };

export type DaemonEvent =
  | {
      type: "agent_update";
      agentId: string;
      payload: Extract<SessionOutboundMessage, { type: "agent_update" }>["payload"];
    }
  | {
      type: "workspace_update";
      workspaceId: string;
      payload: Extract<SessionOutboundMessage, { type: "workspace_update" }>["payload"];
    }
  | {
      type: "project.update";
      payload: Extract<SessionOutboundMessage, { type: "project.update" }>["payload"];
    }
  | {
      type: "workspace_setup_progress";
      workspaceId: string;
      payload: Extract<SessionOutboundMessage, { type: "workspace_setup_progress" }>["payload"];
    }
  | {
      type: "agent_stream";
      agentId: string;
      event: AgentStreamEventPayload;
      timestamp: string;
      seq?: number;
      epoch?: string;
    }
  | { type: "status"; payload: { status: string } & Record<string, unknown> }
  | { type: "agent_deleted"; agentId: string }
  | {
      type: "agent_permission_request";
      agentId: string;
      request: AgentPermissionRequest;
    }
  | {
      type: "agent_permission_resolved";
      agentId: string;
      requestId: string;
      resolution: AgentPermissionResponse;
    }
  | {
      type: "providers_snapshot_update";
      payload: Extract<SessionOutboundMessage, { type: "providers_snapshot_update" }>["payload"];
    }
  | { type: "error"; message: string };

export type DaemonEventHandler = (event: DaemonEvent) => void;

export type BrowserAutomationExecuteRequestMessage = BrowserAutomationExecuteRequest;

export type BrowserAutomationExecuteResponseMessage = BrowserAutomationExecuteResponse;

/** Endpoint security negotiated on a relay connection. */
export type RelaySecurityMode = "legacy" | "protected";

export interface PluginClientBundle {
  id: string;
  clientBundleHash: string;
  clientBundle: string;
}

/** Host-scoped storage. load must return only bundles whose contents have been verified. */
export interface PluginClientBundleStore {
  load(): Promise<PluginClientBundle[]>;
  replace(bundles: PluginClientBundle[]): Promise<void>;
}

export interface DaemonClientConfig {
  createPluginClientBundleStore?: (serverId: string) => PluginClientBundleStore;
  /** Deliver compact bodies/hash references to a caller-owned snapshot cache.
   * The default keeps public SDK snapshot entries expanded. */
  providerSnapshots?: "wire";
  sessionPermissions?: import("@jagentdesk/protocol/messages").DaemonPermission[];
  url: string;
  clientId: string;
  clientType?: "mobile" | "browser" | "cli" | "mcp";
  /** Name and platform this client shows in the host's Connected clients list (ADR-0087). */
  clientInfo?: import("@jagentdesk/protocol/daemon-clients").HelloClientInfo;
  appVersion?: string;
  runtimeGeneration?: number | null;
  password?: string;
  authHeader?: string;
  suppressSendErrors?: boolean;
  transportFactory?: DaemonTransportFactory;
  webSocketFactory?: WebSocketFactory;
  logger?: Logger;
  connectTimeoutMs?: number;
  /**
   * Relay E2EE (spec 35 / ADR-0048): wrap the relay WebSocket in the Noise
   * secure channel pinned to the daemon's key. Only valid for relay URLs —
   * direct/tailnet transports never route through the Worker.
   */
  e2ee?: {
    enabled?: boolean;
    daemonPublicKeyB64?: string;
    /** Refuse connections whose negotiated endpoint security is below this mode. */
    minimumMode?: RelaySecurityMode;
    /** Called with the negotiated mode after each authenticated relay handshake. */
    onSecurityMode?: (mode: RelaySecurityMode) => void;
  };
  reconnect?: {
    enabled?: boolean;
    baseDelayMs?: number;
    maxDelayMs?: number;
  };
  runtimeMetricsIntervalMs?: number;
  runtimeMetricsWindowMs?: number;
  capabilities?: Partial<Record<ClientCapability, unknown>>;
  /** Host-supplied stateless per-frame codecs (e.g. Node zlib, Web CompressionStream, native libz). */
  frameCodecs?: readonly FrameCodec[];
  /**
   * Ping the daemon every 10 s and reconnect after missed replies (default true). Turn it off
   * only where the transport reports its own loss (a plugin's IPC channel, an in-process
   * channel): there a ping cannot find a dead link the channel would not, and it costs both
   * processes a wakeup per client every 10 s.
   */
  livenessHeartbeat?: boolean;
  /** Keeps synced resource state between subscriptions. Defaults to 64 entries in memory. */
  syncPersistence?: SyncPersistence;
  /** Retry delays after a synced resource fails. Defaults to 1 s doubling up to 30 s. */
  syncBackoff?: Partial<SyncBackoff>;
  /**
   * Tailnet transport only: when true the client waits for the daemon's
   * `challenge` message before sending `hello` instead of sending it on open.
   * When the daemon never issues a challenge (direct/local transports or old
   * daemons), a plain unsigned hello is sent after a short fallback delay.
   */
  expectChallenge?: boolean;
  /**
   * Override the wait before the challenge fallback fires (ms). Direct/loopback
   * clients use a short value because a pairing-enforcing daemon issues the
   * challenge synchronously on connect.
   */
  challengeWaitFallbackMs?: number;
  /**
   * Direct/loopback only: when the challenge wait times out, send a plain hello
   * instead of closing the connection. Lets a local client work against both a
   * pairing-enforcing daemon (challenge answered) and a legacy/gate-off daemon
   * (no challenge). Never set this for tailnet — it would be an auth bypass.
   */
  unsignedHelloFallbackOnChallengeTimeout?: boolean;
  /** Tailnet and relay transports: keys used to answer the daemon's nonce challenge. */
  deviceSigning?: DeviceSigningConfig;
  /** Tailnet and relay transports: register the device pre-hello on first challenge. */
  pairingRegistration?: PairingRegistrationConfig;
}

export interface DeviceSigningConfig {
  /** base64 (standard) of the raw 32-byte Ed25519 public key of the paired device. */
  devicePublicKeyB64: string;
  /** Returns base64 (standard) of the raw 64-byte Ed25519 signature over the UTF-8 bytes of `nonce`. */
  signNonce(nonce: string): string | Promise<string>;
}

export interface PairingRegistrationConfig {
  /** The daemon's public key read from the pairing offer; must match the daemon's own key. */
  daemonPublicKeyB64: string;
  /** Optional human-readable device name registered on the daemon. */
  deviceName?: string;
  /** Human-entered six-digit code displayed by the daemon during pairing. */
  pairingCode?: string;
  /** Resolves when the user enters the code shown by the daemon. */
  pairingCodeProvider?: () => Promise<string>;
}

export interface AgentMessageReceipt {
  deliveryStatus?: "queued";
  activeTurnBehavior?: AgentActiveTurnBehavior;
  guidance?: string;
  messageId?: string;
}

export interface SendMessageOptions {
  messageId?: string;
  images?: Array<{ data: string; mimeType: string }>;
  attachments?: SendAgentMessageRequest["attachments"];
  /** How to treat this message when the agent is mid-turn (see ADR-0013). */
  activeTurnBehavior?: SendAgentMessageRequest["activeTurnBehavior"];
  /** Native skills to invoke on this turn (spec 22.7); the daemon adds the invocation. */
  skillIds?: string[];
  /** Sender agent of an agent-originated prompt (ADR-0029). */
  sourceAgentId?: string;
  sourceAgentServerId?: string;
  sourceAgentTitle?: string;
  sessionMode?: string;
}

export interface AgentAttentionRequiredNotification {
  agentId: string;
  reason: AgentAttentionReason;
  timestamp: string;
  shouldNotify: boolean;
  notification?: AgentAttentionNotificationPayload;
}

type AgentConfigOverrides = Partial<Omit<AgentSessionConfig, "provider" | "cwd">>;

export interface CreateAgentRequestOptions extends AgentConfigOverrides {
  idempotencyKey?: string;
  agentId?: string;

  onEvent?: (snapshot: CreationSnapshot) => void;

  config?: AgentSessionConfig;

  provider?: AgentProvider;

  cwd?: string;

  env?: CreateAgentRequestMessage["env"];

  workspaceId?: string;

  callerAgentId?: string;

  initialPrompt?: string;

  clientMessageId?: string;

  outputSchema?: Record<string, unknown>;

  images?: CreateAgentRequestMessage["images"];

  attachments?: CreateAgentRequestMessage["attachments"];

  git?: GitSetupOptions;

  worktree?: CreateAgentRequestMessage["worktree"];

  autoArchive?: CreateAgentRequestMessage["autoArchive"];

  background?: CreateAgentRequestMessage["background"];

  // COMPAT(createAgentWorktree): low-level old callers may still send the
  // create-agent worktree field. Added in v0.2.0; remove after 2027-01-17.
  worktreeName?: string;

  requestId?: string;

  labels?: Record<string, string>;

  /** Plugin-owned data stored on the agent. Needs a host with `entityMetadata`. */
  metadata?: CreateAgentRequestMessage["metadata"];
}

export interface CreateWorkspaceRequestOptions {
  source: WorkspaceCreateRequest["source"];
  title?: string;
  /** Plugin-owned data stored on the workspace. Needs a host with `entityMetadata`. */
  metadata?: WorkspaceCreateRequest["metadata"];
  /** Workspace discovery visibility; contents retain normal durability. */
  background?: boolean;
  callerAgentId?: string;
  idempotencyKey?: string;
  workspaceId?: string;
  agent?: Omit<
    CreateAgentRequestOptions,
    "workspaceId" | "onEvent" | "worktree" | "git" | "worktreeName" | "idempotencyKey" | "requestId"
  >;
  onEvent?: (snapshot: CreationSnapshot) => void;
  firstAgentContext?: WorkspaceCreateRequest["firstAgentContext"];
  requestId?: string;
}

export interface CreateJAgentDeskWorktreeInput extends Pick<
  CreateJAgentDeskWorktreeRequest,
  | "cwd"
  | "projectId"
  | "worktreeSlug"
  | "firstAgentContext"
  | "refName"
  | "action"
  | "checkoutSource"
  | "githubPrNumber"
> {}

type CheckoutStatusPayload = CheckoutStatusResponse["payload"];

type SubscribeCheckoutDiffPayload = Extract<
  SessionOutboundMessage,
  { type: "subscribe_checkout_diff_response" }
>["payload"];

type CheckoutDiffPayload = Omit<SubscribeCheckoutDiffPayload, "subscriptionId">;

type CheckoutCommitPayload = CheckoutCommitResponse["payload"];

type CheckoutMergePayload = CheckoutMergeResponse["payload"];

type CheckoutMergeFromBasePayload = CheckoutMergeFromBaseResponse["payload"];

type CheckoutPullPayload = CheckoutPullResponse["payload"];

type CheckoutPushPayload = CheckoutPushResponse["payload"];

type CheckoutRefreshPayload = CheckoutRefreshResponse["payload"];

type CheckoutPrCreatePayload = CheckoutPrCreateResponse["payload"];

type CheckoutPrMergePayload = CheckoutPrMergeResponse["payload"];

type CheckoutForgeSetAutoMergePayload = CheckoutForgeSetAutoMergeResponse["payload"];

type CheckoutGithubSetAutoMergePayload = CheckoutGithubSetAutoMergeResponse["payload"];

type CheckoutForgeGetCheckDetailsPayload = CheckoutForgeGetCheckDetailsResponse["payload"];

type CheckoutGithubGetCheckDetailsPayload = CheckoutGithubGetCheckDetailsResponse["payload"];

type CheckoutPrStatusPayload = CheckoutPrStatusResponse["payload"];

type PullRequestTimelinePayload = PullRequestTimelineResponse["payload"];

type CheckoutSwitchBranchPayload = CheckoutSwitchBranchResponse["payload"];

export type RenameBranchResult = z.infer<typeof CheckoutRenameBranchResponseSchema>["payload"];

type StashSavePayload = StashSaveResponse["payload"];

type StashPopPayload = StashPopResponse["payload"];

type StashListPayload = StashListResponse["payload"];

type ValidateBranchPayload = ValidateBranchResponse["payload"];

type BranchSuggestionsPayload = BranchSuggestionsResponse["payload"];

type ForgeSearchPayload = ForgeSearchResponse["payload"];

// Forge Hub (spec 19) — Milestone A payload aliases
type ForgeConnectionListPayload = ForgeConnectionListResponse["payload"];

type ForgeConnectionAddPayload = ForgeConnectionAddResponse["payload"];

type ForgeConnectionRemovePayload = ForgeConnectionRemoveResponse["payload"];

type ForgeRepoListPayload = ForgeRepoListResponse["payload"];

type ForgeChangeRequestListPayload = ForgeChangeRequestListResponse["payload"];

type ForgeChangeRequestFilesPayload = ForgeChangeRequestFilesResponse["payload"];

// Milestone B payload aliases
type ForgeBranchListPayload = ForgeBranchListResponse["payload"];

type ForgeCommitListPayload = ForgeCommitListResponse["payload"];

type ForgeCommitComparePayload = ForgeCommitCompareResponse["payload"];

type ForgeTreeListPayload = ForgeTreeListResponse["payload"];

type ForgeFileGetPayload = ForgeFileGetResponse["payload"];

type ForgeChangeRequestReviewPayload = ForgeChangeRequestReviewResponse["payload"];

type ForgeChangeRequestMergePayload = ForgeChangeRequestMergeResponse["payload"];

type ForgePipelineListPayload = ForgePipelineListResponse["payload"];

type ForgePipelineGetPayload = ForgePipelineGetResponse["payload"];

type ForgeJobLogPayload = ForgeJobLogResponse["payload"];

type ForgePipelineRerunPayload = ForgePipelineRerunResponse["payload"];

type ForgePipelineCancelPayload = ForgePipelineCancelResponse["payload"];

type ForgeJobPlayPayload = ForgeJobPlayResponse["payload"];

// Milestone C payload aliases
type ForgeSetAutoMergePayload = ForgeSetAutoMergeResponse["payload"];

type ForgeArtifactListPayload = ForgeArtifactListResponse["payload"];

type ForgeArtifactDownloadPayload = ForgeArtifactDownloadResponse["payload"];

type ForgeReleaseListPayload = ForgeReleaseListResponse["payload"];

type ForgeTagListPayload = ForgeTagListResponse["payload"];

type ForgeIssueListPayload = ForgeIssueListResponse["payload"];

type ForgeIssueCreatePayload = ForgeIssueCreateResponse["payload"];

type ForgeIssueCommentPayload = ForgeIssueCommentResponse["payload"];

type ForgeIssueClosePayload = ForgeIssueCloseResponse["payload"];

type ForgeIssueGetPayload = ForgeIssueGetResponse["payload"];

type ForgeMemberListPayload = ForgeMemberListResponse["payload"];

type ForgeMemberAddPayload = ForgeMemberAddResponse["payload"];

type ForgeMemberRemovePayload = ForgeMemberRemoveResponse["payload"];

// Forge Hub (spec 19) — Milestone D payload aliases
type ForgeChangeRequestCreatePayload = ForgeChangeRequestCreateResponse["payload"];

type ForgeChangeRequestClosePayload = ForgeChangeRequestCloseResponse["payload"];

type ForgeReleaseCreatePayload = ForgeReleaseCreateResponse["payload"];

type ForgeReleaseGetPayload = ForgeReleaseGetResponse["payload"];

type ForgeCliStatusPayload = ForgeCliStatusResponse["payload"];

type ForgeCliInstallPayload = ForgeCliInstallResponse["payload"];

type ForgeConnectionLoginResult = ForgeConnectionLoginResponse["payload"];

type ForgeConnectionLoginCancelResult = ForgeConnectionLoginCancelResponse["payload"];

type GitHubSearchPayload = GitHubSearchResponse["payload"];

type DirectorySuggestionsPayload = DirectorySuggestionsResponse["payload"];

type JAgentDeskWorktreeListPayload = JAgentDeskWorktreeListResponse["payload"];

type JAgentDeskWorktreeArchivePayload = JAgentDeskWorktreeArchiveResponse["payload"];

type CreateJAgentDeskWorktreePayload = Extract<
  SessionOutboundMessage,
  { type: "create_jagentdesk_worktree_response" }
>["payload"];

type WorkspaceCreatePayload = Extract<
  SessionOutboundMessage,
  { type: "workspace.create.response" }
>["payload"];

type FileExplorerPayload = FileExplorerResponse["payload"];

export type FileExplorerDirectoryPayload = NonNullable<FileExplorerPayload["directory"]>;

// Sideload (spec 26). Payloads mirror packages/protocol/src/sideload/rpc-schemas.ts.
type SideloadRequestType = Extract<
  SessionInboundMessage["type"],
  `sideload.${string}.request` | `android.${string}.request`
>;

type SideloadRequestBody<T extends SideloadRequestType> = Omit<
  Extract<SessionInboundMessage, { type: T }>,
  "type" | "requestId"
>;

type SideloadResponseType<T extends string> = T extends `${infer Prefix}.request`
  ? `${Prefix}.response`
  : never;

export type SideloadResponsePayload<T extends SideloadRequestType> =
  Extract<SessionOutboundMessage, { type: SideloadResponseType<T> }> extends { payload: infer P }
    ? P
    : never;

export type {
  SideloadAccountSummary,
  SideloadApp,
  SideloadAppId,
  SideloadAuthPrompt,
  SideloadCert,
  SideloadDevice,
  SideloadHostBrowseKind,
  SideloadHostEntry,
  SideloadInstallProgress,
  SideloadIpaInfo,
  SideloadNotice,
  SideloadOptions,
} from "@jagentdesk/protocol/sideload/rpc-schemas";

// SSH servers (spec 25 / story S-20). Payload types mirror the protocol's correlated
// responses (packages/protocol/src/ssh/rpc-schemas.ts); DTOs are re-exported so app
// screens never import the protocol ssh module directly for types.
export type SshServersListPayload = Extract<
  SessionOutboundMessage,
  { type: "ssh.servers.list.response" }
>["payload"];

export type SshServersGetPayload = Extract<
  SessionOutboundMessage,
  { type: "ssh.servers.get.response" }
>["payload"];

export type SshServersSavePayload = Extract<
  SessionOutboundMessage,
  { type: "ssh.servers.save.response" }
>["payload"];

export type SshServersDeletePayload = Extract<
  SessionOutboundMessage,
  { type: "ssh.servers.delete.response" }
>["payload"];

export type SshGroupsListPayload = Extract<
  SessionOutboundMessage,
  { type: "ssh.groups.list.response" }
>["payload"];

export type SshGroupsGetPayload = Extract<
  SessionOutboundMessage,
  { type: "ssh.groups.get.response" }
>["payload"];

export type SshGroupsSavePayload = Extract<
  SessionOutboundMessage,
  { type: "ssh.groups.save.response" }
>["payload"];

export type SshGroupsDeletePayload = Extract<
  SessionOutboundMessage,
  { type: "ssh.groups.delete.response" }
>["payload"];

export type SshIdentitiesListPayload = Extract<
  SessionOutboundMessage,
  { type: "ssh.identities.list.response" }
>["payload"];

export type SshIdentitiesGetPayload = Extract<
  SessionOutboundMessage,
  { type: "ssh.identities.get.response" }
>["payload"];

export type SshIdentitiesSavePayload = Extract<
  SessionOutboundMessage,
  { type: "ssh.identities.save.response" }
>["payload"];

export type SshIdentitiesDeletePayload = Extract<
  SessionOutboundMessage,
  { type: "ssh.identities.delete.response" }
>["payload"];

export type SshKeysListPayload = Extract<
  SessionOutboundMessage,
  { type: "ssh.keys.list.response" }
>["payload"];

export type SshKeysGeneratePayload = Extract<
  SessionOutboundMessage,
  { type: "ssh.keys.generate.response" }
>["payload"];

export type SshKeysImportPayload = Extract<
  SessionOutboundMessage,
  { type: "ssh.keys.import.response" }
>["payload"];

export type SshKeysDeletePayload = Extract<
  SessionOutboundMessage,
  { type: "ssh.keys.delete.response" }
>["payload"];

export type SshKeysExportPublicPayload = Extract<
  SessionOutboundMessage,
  { type: "ssh.keys.export_public.response" }
>["payload"];

export type SshKnownhostsListPayload = Extract<
  SessionOutboundMessage,
  { type: "ssh.knownhosts.list.response" }
>["payload"];

export type SshKnownhostsDeletePayload = Extract<
  SessionOutboundMessage,
  { type: "ssh.knownhosts.delete.response" }
>["payload"];

export type SshKnownhostsReplacePayload = Extract<
  SessionOutboundMessage,
  { type: "ssh.knownhosts.replace.response" }
>["payload"];

export type SshHostkeyRespondPayload = Extract<
  SessionOutboundMessage,
  { type: "ssh.hostkey.respond.response" }
>["payload"];

export type SshAuthRespondPayload = Extract<
  SessionOutboundMessage,
  { type: "ssh.auth.respond.response" }
>["payload"];

export type SshSessionCreatePayload = Extract<
  SessionOutboundMessage,
  { type: "ssh.session.create.response" }
>["payload"];

export type SshSessionReconnectPayload = Extract<
  SessionOutboundMessage,
  { type: "ssh.session.reconnect.response" }
>["payload"];

export type SshSessionBroadcastPayload = Extract<
  SessionOutboundMessage,
  { type: "ssh.session.broadcast.response" }
>["payload"];

export type SshSessionTypePasswordPayload = Extract<
  SessionOutboundMessage,
  { type: "ssh.session.type_password.response" }
>["payload"];

export type {
  SshAuthMethod,
  SshAuthPrompt,
  SshAuthPromptItem,
  SshConnectionStateEvent,
  SshGroup,
  SshHostkeyPrompt,
  SshIdentity,
  SshKey,
  SshKeyType,
  SshKnownHost,
  SshPromptResolved,
  SshProtocol,
  SshProxy,
  SshServer,
  SshServerInfo,
  SshServerState,
  SshSessionActivity,
  SshSessionInfo,
  SshTerminalSize,
} from "@jagentdesk/protocol/ssh/rpc-schemas";

// Remote execution (spec 33 / ADR-0044). Payload types mirror the protocol's correlated
// responses (packages/protocol/src/remote-exec/rpc-schemas.ts); DTOs are re-exported so app
// screens never import the protocol remote-exec module directly for types.
export type RemoteExecListTargetsPayload = Extract<
  SessionOutboundMessage,
  { type: "remote_exec.list_targets.response" }
>["payload"];

export type RemoteExecCheckTargetPayload = Extract<
  SessionOutboundMessage,
  { type: "remote_exec.check_target.response" }
>["payload"];

export type RemoteExecListJobsPayload = Extract<
  SessionOutboundMessage,
  { type: "remote_exec.list_jobs.response" }
>["payload"];

export type RemoteExecGetJobPayload = Extract<
  SessionOutboundMessage,
  { type: "remote_exec.get_job.response" }
>["payload"];

export type RemoteExecReadJobOutputPayload = Extract<
  SessionOutboundMessage,
  { type: "remote_exec.read_job_output.response" }
>["payload"];

export type RemoteExecStopJobPayload = Extract<
  SessionOutboundMessage,
  { type: "remote_exec.stop_job.response" }
>["payload"];

export type {
  RemoteCheckResult,
  RemoteJob,
  RemoteJobStatus,
  RemoteOutputChunk,
  RemoteSyncSummary,
  RemoteTarget,
} from "@jagentdesk/protocol/remote-exec/rpc-schemas";

// Custom API providers (spec 34 / ADR-0047). Payload types mirror the protocol's correlated
// responses (packages/protocol/src/custom-providers/rpc-schemas.ts); DTOs are re-exported so app
// screens never import the protocol custom-providers module directly for types.
export type CustomProvidersListPayload = Extract<
  SessionOutboundMessage,
  { type: "providers.custom.list.response" }
>["payload"];

export type CustomProvidersSavePayload = Extract<
  SessionOutboundMessage,
  { type: "providers.custom.save.response" }
>["payload"];

export type CustomProvidersDeletePayload = Extract<
  SessionOutboundMessage,
  { type: "providers.custom.delete.response" }
>["payload"];

export type CustomProvidersTestPayload = Extract<
  SessionOutboundMessage,
  { type: "providers.custom.test.response" }
>["payload"];

export type {
  ApiProtocol,
  ApiProviderModel,
  ApiProviderRecord,
  ApiProviderThinkingOption,
  ApiRoute,
  EnvProviderSummary,
  ProviderTestResult,
  SaveApiProvider,
  TestApiProvider,
} from "@jagentdesk/protocol/custom-providers/rpc-schemas";

type LegacyFileExplorerFilePayload = NonNullable<FileExplorerPayload["file"]>;

export interface FileReadResult {
  bytes: Uint8Array;
  mime: string;
  size: number;
  path: string;
  kind: LegacyFileExplorerFilePayload["kind"];
  modifiedAt: string;
  revision?: string;
}

export interface FileUploadInput {
  fileName: string;
  mimeType: string;
  bytes: Uint8Array | ArrayBuffer;
  modifiedAt?: string;
  requestId?: string;
  chunkSize?: number;
}

export type FileUploadResult = FileUploadResponse["payload"];

type FileDownloadTokenPayload = FileDownloadTokenResponse["payload"];

type ListProviderFeaturesPayload = ListProviderFeaturesResponseMessage["payload"];

export type ListProviderControlsPayload = ProviderControlsListResponseMessage["payload"];

type ListProviderModelsPayload = ListProviderModelsResponseMessage["payload"];

type ListProviderModesPayload = ListProviderModesResponseMessage["payload"];

type ListAvailableProvidersPayload = ListAvailableProvidersResponse["payload"];

type GetProvidersSnapshotPayload = GetProvidersSnapshotResponseMessage["payload"];

type RefreshProvidersSnapshotPayload = RefreshProvidersSnapshotResponseMessage["payload"];

type ProviderDiagnosticPayload = ProviderDiagnosticResponseMessage["payload"];

type ProviderUsageListPayload = ProviderUsageListResponseMessage["payload"];

type DaemonStatusPayload = DaemonGetStatusResponse["payload"];

type DaemonPairingOfferPayload = DaemonGetPairingOfferResponse["payload"];

type DiagnosticsPayload = DiagnosticsResponse["payload"];

type ReadProjectConfigPayload = Extract<
  SessionOutboundMessage,
  { type: "read_project_config_response" }
>["payload"];

type WriteProjectConfigPayload = Extract<
  SessionOutboundMessage,
  { type: "write_project_config_response" }
>["payload"];

type ListCommandsPayload = ListCommandsResponse["payload"];

type ListCommandsDraftConfig = Pick<
  AgentSessionConfig,
  "provider" | "cwd" | "modeId" | "model" | "thinkingOptionId" | "featureValues" | "providerOptions"
>;

export interface WriteProjectConfigInput {
  repoRoot: string;
  config: JAgentDeskConfigRaw;
  expectedRevision: JAgentDeskConfigRevision | null;
  requestId?: string;
}

interface ListCommandsOptions {
  agentId: string;
  requestId?: string;
  draftConfig?: ListCommandsDraftConfig;
}

type LegacyListCommandsOptions = Omit<ListCommandsOptions, "agentId">;

type SetVoiceModePayload = Extract<
  SessionOutboundMessage,
  { type: "set_voice_mode_response" }
>["payload"];

type DictationFinishAcceptedPayload = Extract<
  SessionOutboundMessage,
  { type: "dictation_stream_finish_accepted" }
>["payload"];

type AgentPermissionResolvedPayload = AgentPermissionResolvedMessage["payload"];

type ListTerminalsPayload = ListTerminalsResponse["payload"];

type CreateTerminalPayload = CreateTerminalResponse["payload"];

export type RenameTerminalResult = z.infer<typeof RenameTerminalResponseSchema>["payload"];

type SubscribeTerminalPayload = SubscribeTerminalResponse["payload"];

type CloseItemsPayload = CloseItemsResponse["payload"];

type KillTerminalPayload = KillTerminalResponse["payload"];

type CaptureTerminalPayload = CaptureTerminalResponse["payload"];

type ChatCreatePayload = Extract<
  SessionOutboundMessage,
  { type: "chat/create/response" }
>["payload"];

type ChatListPayload = Extract<SessionOutboundMessage, { type: "chat/list/response" }>["payload"];

type ChatInspectPayload = Extract<
  SessionOutboundMessage,
  { type: "chat/inspect/response" }
>["payload"];

type ChatDeletePayload = Extract<
  SessionOutboundMessage,
  { type: "chat/delete/response" }
>["payload"];

type ChatPostPayload = Extract<SessionOutboundMessage, { type: "chat/post/response" }>["payload"];

type ChatReadPayload = Extract<SessionOutboundMessage, { type: "chat/read/response" }>["payload"];

type ChatWaitPayload = Extract<SessionOutboundMessage, { type: "chat/wait/response" }>["payload"];

type LoopRunPayload = Extract<SessionOutboundMessage, { type: "loop/run/response" }>["payload"];

type LoopListPayload = Extract<SessionOutboundMessage, { type: "loop/list/response" }>["payload"];

type LoopInspectPayload = Extract<
  SessionOutboundMessage,
  { type: "loop/inspect/response" }
>["payload"];

type LoopLogsPayload = Extract<SessionOutboundMessage, { type: "loop/logs/response" }>["payload"];

type LoopStopPayload = Extract<SessionOutboundMessage, { type: "loop/stop/response" }>["payload"];

type ClusterContextsPayload = Extract<
  SessionOutboundMessage,
  { type: "cluster/contexts/response" }
>["payload"];

type ClusterImportPayload = Extract<
  SessionOutboundMessage,
  { type: "cluster/import/response" }
>["payload"];

type ClusterListPayload = Extract<
  SessionOutboundMessage,
  { type: "cluster/list/response" }
>["payload"];

type ClusterConnectPayload = Extract<
  SessionOutboundMessage,
  { type: "cluster/connect/response" }
>["payload"];

type ClusterDisconnectPayload = Extract<
  SessionOutboundMessage,
  { type: "cluster/disconnect/response" }
>["payload"];

type ClusterResourcesPayload = Extract<
  SessionOutboundMessage,
  { type: "cluster/resources/response" }
>["payload"];

type ClusterGetPayload = Extract<
  SessionOutboundMessage,
  { type: "cluster/get/response" }
>["payload"];

type ClusterLogsPayload = Extract<
  SessionOutboundMessage,
  { type: "cluster/logs/response" }
>["payload"];

type ClusterWritePayload = Extract<
  SessionOutboundMessage,
  { type: "cluster/write/response" }
>["payload"];

type ClusterKindsPayload = Extract<
  SessionOutboundMessage,
  { type: "cluster/kinds/response" }
>["payload"];

type ClusterResourceListPayload = Extract<
  SessionOutboundMessage,
  { type: "cluster/resource/list/response" }
>["payload"];

type ClusterRevealSecretPayload = Extract<
  SessionOutboundMessage,
  { type: "cluster/reveal-secret/response" }
>["payload"];

type ClusterNodeOpPayload = Extract<
  SessionOutboundMessage,
  { type: "cluster/node-op/response" }
>["payload"];

type ClusterCronjobOpPayload = Extract<
  SessionOutboundMessage,
  { type: "cluster/cronjob-op/response" }
>["payload"];

type ClusterMetricsPayload = Extract<
  SessionOutboundMessage,
  { type: "cluster/metrics/response" }
>["payload"];

type DatabaseListPayload = Extract<
  SessionOutboundMessage,
  { type: "database/list/response" }
>["payload"];

type DatabaseAddPayload = Extract<
  SessionOutboundMessage,
  { type: "database/add/response" }
>["payload"];

type DatabaseConnectPayload = Extract<
  SessionOutboundMessage,
  { type: "database/connect/response" }
>["payload"];

type DatabaseDisconnectPayload = Extract<
  SessionOutboundMessage,
  { type: "database/disconnect/response" }
>["payload"];

type DatabaseRemovePayload = Extract<
  SessionOutboundMessage,
  { type: "database/remove/response" }
>["payload"];

type DatabaseDatabasesPayload = Extract<
  SessionOutboundMessage,
  { type: "database/databases/response" }
>["payload"];

type DatabaseOpenDatabasePayload = Extract<
  SessionOutboundMessage,
  { type: "database/open-database/response" }
>["payload"];

type DatabaseSchemasPayload = Extract<
  SessionOutboundMessage,
  { type: "database/schemas/response" }
>["payload"];

type DatabaseObjectsPayload = Extract<
  SessionOutboundMessage,
  { type: "database/objects/response" }
>["payload"];

type DatabaseColumnsPayload = Extract<
  SessionOutboundMessage,
  { type: "database/columns/response" }
>["payload"];

type DatabaseQueryPayload = Extract<
  SessionOutboundMessage,
  { type: "database/query/response" }
>["payload"];

type DatabaseExecPayload = Extract<
  SessionOutboundMessage,
  { type: "database/exec/response" }
>["payload"];

type DatabaseForeignKeysPayload = Extract<
  SessionOutboundMessage,
  { type: "database/foreign-keys/response" }
>["payload"];

type DatabaseIndexesPayload = Extract<
  SessionOutboundMessage,
  { type: "database/indexes/response" }
>["payload"];

type DatabaseRoutinesPayload = Extract<
  SessionOutboundMessage,
  { type: "database/routines/response" }
>["payload"];

type DatabaseExplainPayload = Extract<
  SessionOutboundMessage,
  { type: "database/explain/response" }
>["payload"];

type DatabaseBeginPayload = Extract<
  SessionOutboundMessage,
  { type: "database/begin/response" }
>["payload"];

type DatabaseCommitPayload = Extract<
  SessionOutboundMessage,
  { type: "database/commit/response" }
>["payload"];

type DatabaseRollbackPayload = Extract<
  SessionOutboundMessage,
  { type: "database/rollback/response" }
>["payload"];

type ClusterHelmListPayload = Extract<
  SessionOutboundMessage,
  { type: "cluster/helm/list/response" }
>["payload"];

type ClusterHelmHistoryPayload = Extract<
  SessionOutboundMessage,
  { type: "cluster/helm/history/response" }
>["payload"];

type ClusterHelmValuesPayload = Extract<
  SessionOutboundMessage,
  { type: "cluster/helm/values/response" }
>["payload"];

type ClusterHelmRollbackPayload = Extract<
  SessionOutboundMessage,
  { type: "cluster/helm/rollback/response" }
>["payload"];

type ClusterHelmUninstallPayload = Extract<
  SessionOutboundMessage,
  { type: "cluster/helm/uninstall/response" }
>["payload"];

type ScheduleCreatePayload = Extract<
  SessionOutboundMessage,
  { type: "schedule/create/response" }
>["payload"];

type ScheduleListPayload = Extract<
  SessionOutboundMessage,
  { type: "schedule/list/response" }
>["payload"];

type ScheduleInspectPayload = Extract<
  SessionOutboundMessage,
  { type: "schedule/inspect/response" }
>["payload"];

type ScheduleLogsPayload = Extract<
  SessionOutboundMessage,
  { type: "schedule/logs/response" }
>["payload"];

type SchedulePausePayload = Extract<
  SessionOutboundMessage,
  { type: "schedule/pause/response" }
>["payload"];

type ScheduleResumePayload = Extract<
  SessionOutboundMessage,
  { type: "schedule/resume/response" }
>["payload"];

type ScheduleDeletePayload = Extract<
  SessionOutboundMessage,
  { type: "schedule/delete/response" }
>["payload"];

type ScheduleRunOncePayload = Extract<
  SessionOutboundMessage,
  { type: "schedule/run-once/response" }
>["payload"];

type ScheduleUpdatePayload = Extract<
  SessionOutboundMessage,
  { type: "schedule/update/response" }
>["payload"];

export type FetchAgentTimelinePayload = FetchAgentTimelineResponseMessage["payload"];

export type AgentForkPayload = Extract<
  SessionOutboundMessage,
  { type: "agent.fork.response" }
>["payload"];
export type AgentForkContextPayload = AgentForkContextResponseMessage["payload"];

export type FetchAgentTimelineDirection = FetchAgentTimelinePayload["direction"];

export type FetchAgentTimelineProjection = FetchAgentTimelinePayload["projection"];

export type FetchAgentTimelineCursor = NonNullable<FetchAgentTimelinePayload["startCursor"]>;

export interface FetchAgentOptions {
  agentId: string;
  requestId?: string;
  timeout?: number;
}

type LegacyFetchAgentOptions = Omit<FetchAgentOptions, "agentId">;

export interface FetchAgentTimelineOptions {
  /** Prefer whole-turn pages when supported; older hosts retain item-based paging. */
  wholeTurns?: boolean;
  direction?: FetchAgentTimelineDirection;
  cursor?: FetchAgentTimelineCursor;
  limit?: number;
  projection?: FetchAgentTimelineProjection;
  mergeWindow?: boolean;
  requestId?: string;
  timeout?: number;
}

export type AgentTimelinePromptIndexPayload = Extract<
  SessionOutboundMessage,
  { type: "agent.timeline.list_prompts.response" }
>["payload"];

export interface AgentTimelineSearchOptions {
  agentId: string;
  query: string;
  cursor?: number;
}

export type AgentTimelineSearchPayload = Extract<
  SessionOutboundMessage,
  { type: "agent.timeline.search.response" }
>["payload"];

export type ProviderSubagentListPayload = Extract<
  SessionOutboundMessage,
  { type: "agent.provider_subagents.list.response" }
>["payload"];

export type ProviderSubagentTimelinePayload = Extract<
  SessionOutboundMessage,
  { type: "agent.provider_subagents.timeline.get.response" }
>["payload"];

export interface FetchProviderSubagentTimelineOptions {
  direction?: ProviderSubagentTimelinePayload["direction"];
  cursor?: FetchAgentTimelineCursor;
  limit?: number;
  requestId?: string;
  timeout?: number;
}

// COMPAT(daemon-client-object-options): added in v0.1.102; remove after
// 2026-12-29 once SDK callers have migrated to object parameters.
function normalizeFetchAgentOptions(
  input: FetchAgentOptions | string,
  legacyOptions?: LegacyFetchAgentOptions | string,
): FetchAgentOptions {
  if (typeof input !== "string") {
    return input;
  }
  if (typeof legacyOptions === "string") {
    return { agentId: input, requestId: legacyOptions };
  }
  return { agentId: input, ...legacyOptions };
}

function normalizeListCommandsOptions(
  input: ListCommandsOptions | string,
  legacyOptions?: LegacyListCommandsOptions | string,
): ListCommandsOptions {
  if (typeof input !== "string") {
    return input;
  }
  if (typeof legacyOptions === "string") {
    return { agentId: input, requestId: legacyOptions };
  }
  return { agentId: input, ...legacyOptions };
}

export interface AgentForkContextOptions {
  boundaryCursor?: FetchAgentTimelineCursor;
  boundaryMessageId?: string;
  requestId?: string;
}

type AgentRefreshedStatusPayload = z.infer<typeof AgentRefreshedStatusPayloadSchema>;

type RestartRequestedStatusPayload = z.infer<typeof RestartRequestedStatusPayloadSchema>;

type ShutdownRequestedStatusPayload = z.infer<typeof ShutdownRequestedStatusPayloadSchema>;

export interface ShutdownServerOptions {
  requestId?: string;
  timeout?: number;
  // Leave terminals running for the next daemon. Only daemons advertising
  // `features.terminalsSurviveRestart` honor it; check before sending.
  keepTerminals?: boolean;
}

export interface DaemonStatusOptions {
  requestId?: string;
  timeout?: number;
}

export interface DaemonPairingOfferOptions {
  requestId?: string;
  timeout?: number;
  forceRefresh?: boolean;
}

type DaemonUpdateResponse = z.infer<typeof DaemonUpdateResponseSchema>;

type FetchAgentsPayload = Extract<
  SessionOutboundMessage,
  { type: "fetch_agents_response" }
>["payload"];

type FetchAgentsRequest = Extract<SessionInboundMessage, { type: "fetch_agents_request" }>;

export type FetchAgentsOptions = Omit<FetchAgentsRequest, "type" | "requestId"> & {
  requestId?: string;
  timeout?: number;
};

export type FetchAgentsEntry = FetchAgentsPayload["entries"][number];

export type FetchAgentsPageInfo = FetchAgentsPayload["pageInfo"];

type FetchAgentHistoryPayload = Extract<
  SessionOutboundMessage,
  { type: "fetch_agent_history_response" }
>["payload"];

type FetchAgentHistoryRequest = Extract<
  SessionInboundMessage,
  { type: "fetch_agent_history_request" }
>;

export type FetchAgentHistoryOptions = Omit<FetchAgentHistoryRequest, "type" | "requestId"> & {
  requestId?: string;
};

export type FetchAgentHistoryEntry = FetchAgentHistoryPayload["entries"][number];

export type FetchAgentHistoryPageInfo = FetchAgentHistoryPayload["pageInfo"];

type FetchRecentProviderSessionsPayload = Extract<
  SessionOutboundMessage,
  { type: "fetch_recent_provider_sessions_response" }
>["payload"];

type FetchRecentProviderSessionsRequest = Extract<
  SessionInboundMessage,
  { type: "fetch_recent_provider_sessions_request" }
>;

export type FetchRecentProviderSessionsOptions = Omit<
  FetchRecentProviderSessionsRequest,
  "type" | "requestId"
> & {
  requestId?: string;
};

export type FetchRecentProviderSessionEntry = FetchRecentProviderSessionsPayload["entries"][number];

type FetchWorkspacesPayload = Extract<
  SessionOutboundMessage,
  { type: "fetch_workspaces_response" }
>["payload"];

type FetchWorkspacesRequest = Extract<SessionInboundMessage, { type: "fetch_workspaces_request" }>;

export type FetchWorkspacesOptions = Omit<FetchWorkspacesRequest, "type" | "requestId"> & {
  requestId?: string;
};

export type FetchWorkspacesEntry = FetchWorkspacesPayload["entries"][number];

export type FetchWorkspacesPageInfo = FetchWorkspacesPayload["pageInfo"];

export type ProjectSuggestionsPayload = Extract<
  SessionOutboundMessage,
  { type: "project.suggestions.response" }
>["payload"];

export type ProjectSuggestionsOptions = Omit<
  Extract<SessionInboundMessage, { type: "project.suggestions.request" }>,
  "type" | "requestId"
> & { requestId?: string };

export type ProjectListPayload = Extract<
  SessionOutboundMessage,
  { type: "project.list.response" }
>["payload"];

type ProjectListRequest = Extract<SessionInboundMessage, { type: "project.list.request" }>;

export type ProjectListOptions = Omit<ProjectListRequest, "type" | "requestId"> & {
  requestId?: string;
};

export interface CreateChatRoomOptions {
  name: string;
  purpose?: string | null;
  requestId?: string;
}

export interface InspectChatRoomOptions {
  room: string;
  requestId?: string;
}

export interface DeleteChatRoomOptions {
  room: string;
  requestId?: string;
}

export interface PostChatMessageOptions {
  room: string;
  body: string;
  authorAgentId?: string;
  replyToMessageId?: string | null;
  requestId?: string;
}

export interface ReadChatMessagesOptions {
  room: string;
  limit?: number;
  since?: string;
  authorAgentId?: string;
  requestId?: string;
  timeout?: number;
}

export interface WaitForChatMessagesOptions {
  room: string;
  afterMessageId?: string | null;
  timeoutMs?: number;
  requestId?: string;
}

export interface RunLoopOptions {
  prompt: string;
  cwd: string;
  provider?: string;
  model?: string;
  modeId?: string;
  verifierProvider?: string;
  verifierModel?: string;
  verifierModeId?: string;
  verifyPrompt?: string | null;
  verifyChecks?: string[];
  name?: string | null;
  sleepMs?: number;
  maxIterations?: number;
  maxTimeMs?: number;
  requestId?: string;
}

export interface InspectLoopOptions {
  id: string;
  requestId?: string;
}

export interface LoopLogsOptions {
  id: string;
  afterSeq?: number;
  requestId?: string;
}

export interface StopLoopOptions {
  id: string;
  requestId?: string;
}

export interface CreateScheduleOptions {
  prompt: string;
  name?: string | null;
  cadence: {
    type: "cron";
    expression: string;
    timezone?: string;
  };
  target:
    | {
        type: "self";
        agentId: string;
      }
    | {
        type: "agent";
        agentId: string;
      }
    | {
        type: "new-agent";
        config: {
          provider: AgentProvider;
          cwd: string;
          modeId?: string;
          model?: string;
          thinkingOptionId?: string;
          archiveOnFinish?: boolean;
          isolation?: "local" | "worktree";
          title?: string | null;
          approvalPolicy?: string;
          sandboxMode?: string;
          networkAccess?: boolean;
          webSearch?: boolean;
          extra?: AgentSessionConfig["extra"];
          systemPrompt?: string;
          mcpServers?: AgentSessionConfig["mcpServers"];
        };
      };
  maxRuns?: number;
  expiresAt?: string;
  runOnCreate?: boolean;
  requestId?: string;
}

export interface InspectScheduleOptions {
  id: string;
  requestId?: string;
}

export interface UpdateScheduleNewAgentConfig {
  provider?: string;
  model?: string | null;
  modeId?: string | null;
  thinkingOptionId?: string | null;
  archiveOnFinish?: boolean;
  isolation?: "local" | "worktree";
  cwd?: string;
}

export interface UpdateScheduleOptions {
  id: string;
  name?: string | null;
  prompt?: string;
  cadence?: {
    type: "cron";
    expression: string;
    timezone?: string;
  };
  newAgentConfig?: UpdateScheduleNewAgentConfig;
  maxRuns?: number | null;
  expiresAt?: string | null;
  requestId?: string;
}

export interface RenameBranchInput {
  cwd: string;
  branch: string;
  requestId?: string;
}

export interface RenameTerminalInput {
  terminalId: string;
  title: string;
  requestId?: string;
}

type OpenProjectPayload = OpenProjectResponseMessage["payload"];

type ProjectAddPayload = ProjectAddResponse["payload"];

export type ProjectCreateDirectoryPayload = ProjectCreateDirectoryResponse["payload"];

export type WorkspaceGithubSearchRepositoriesPayload =
  WorkspaceGithubSearchRepositoriesResponse["payload"];

type ProjectGithubClonePayload = ProjectGithubCloneResponse["payload"];

type ArchiveWorkspacePayload = ArchiveWorkspaceResponseMessage["payload"];

type WorkspaceSetupStatusPayload = WorkspaceSetupStatusResponseMessage["payload"];

export interface FetchAgentResult {
  agent: AgentSnapshotPayload;
  project: ProjectPlacementPayload | null;
}

export interface WaitForFinishResult {
  status: "idle" | "error" | "permission" | "timeout";
  final: AgentSnapshotPayload | null;
  error: string | null;
  lastMessage: string | null;
}

interface Waiter<T> {
  predicate: (msg: SessionOutboundMessage) => T | null;
  resolve(value: T): void;
  reject(error: Error): void;
  timeoutHandle: ReturnType<typeof setTimeout> | null;
  requestId?: string;
  submitted: boolean;
}

interface WaitHandle<T> {
  promise: Promise<T>;
  cancel: (error: Error) => void;
}

interface WaitOptions {
  skipQueue?: boolean;
  requestId?: string;
  requestType?: SessionInboundMessage["type"];
}

interface CorrelatedResponseIdentity {
  requestId: string;
  responseType?: string;
}

interface PendingBinaryFileRead {
  cwd: string;
  path: string;
  maxBytes?: number;
}

interface BinaryFileTransferState extends PendingBinaryFileRead {
  mime: string;
  size: number;
  encoding: Extract<
    FileTransferFrame,
    { opcode: typeof FileTransferOpcode.FileBegin }
  >["metadata"]["encoding"];
  modifiedAt: string;
  revision?: string;
  chunks: Uint8Array[];
}

type RpcWaitResult<T> = { kind: "ok"; value: T } | { kind: "error"; error: DaemonRpcError };

type GetDaemonConfigResponse = Extract<
  SessionOutboundMessage,
  { type: "get_daemon_config_response" }
>;

type SetDaemonConfigResponse = Extract<
  SessionOutboundMessage,
  { type: "set_daemon_config_response" }
>;

type CorrelatedResponseMessage =
  | Extract<SessionOutboundMessage, { payload: { requestId: string } }>
  | GetDaemonConfigResponse
  | SetDaemonConfigResponse;

type CorrelatedResponseType = CorrelatedResponseMessage["type"];

type SshModuleParams<T extends SessionInboundMessage["type"]> = Omit<
  Extract<SessionInboundMessage, { type: T }>,
  "type" | "requestId"
>;

type CorrelatedResponsePayload<TType extends CorrelatedResponseType> = Extract<
  CorrelatedResponseMessage,
  { type: TType }
>["payload"];

export type AgentBackgroundWorkListPayload =
  CorrelatedResponsePayload<"agent.background_work.list.response">;

export type AgentBackgroundWorkItem = AgentBackgroundWorkListPayload["items"][number];
export type AgentQueueItem = QueuedAgentMessagePayload;
export interface AgentQueueListResult {
  held: boolean;
  items: AgentQueueItem[];
}
export type AgentQueueStore = SyncStore<CollectionState<AgentQueueItem, { held: boolean }>>;
export type AgentQueueWithdrawPayload = CorrelatedResponsePayload<"agent.queue.withdraw.response">;
export type AgentQueueWithdrawResult =
  | { withdrawn: true; item: AgentQueueItem }
  | { withdrawn: false; reason: "not_found" | "already_dispatching" };
export type AgentQueuePromotePayload = CorrelatedResponsePayload<"agent.queue.promote.response">;
export type AgentQueuePromoteResult =
  | { promoted: true }
  | { promoted: false; reason: "not_found" | "already_dispatching" };
export type AgentBackgroundWorkDetail = NonNullable<
  CorrelatedResponsePayload<"agent.background_work.get_detail.response">["detail"]
>;
export type AgentBackgroundWorkSource = NonNullable<AgentBackgroundWorkDetail["sources"]>[number];
export type AgentBackgroundWorkActivity = Extract<
  SessionOutboundMessage,
  { type: "agent.background_work.activity" }
>["payload"]["activity"];
export type AgentBackgroundWorkActivityProcess =
  AgentBackgroundWorkActivity["tree"]["processes"][number];
export type AgentBackgroundWorkActivityMilestone =
  AgentBackgroundWorkActivity["milestones"][number];
export type AgentBackgroundWorkOutputPayload = Extract<
  SessionOutboundMessage,
  { type: "agent.background_work.output" }
>["payload"];

// Argo CD (spec 30.5): one typed entry point for every `argocd.*.request`; the response type is
// the request type with `.response`, its payload carries `error` + `errorCode`.
export type ArgoCdRequestType = Extract<SessionInboundMessage["type"], `argocd.${string}.request`>;

export type ArgoCdRequestParams<T extends ArgoCdRequestType> = Omit<
  Extract<SessionInboundMessage, { type: T }>,
  "type" | "requestId"
>;

type ArgoCdResponseTypeOf<T extends ArgoCdRequestType> = T extends `${infer Prefix}.request`
  ? Extract<CorrelatedResponseType, `${Prefix}.response`>
  : never;

export type ArgoCdResponsePayload<T extends ArgoCdRequestType> = CorrelatedResponsePayload<
  ArgoCdResponseTypeOf<T>
>;

// Remote devices (spec 45 / ADR-0072): one typed entry point for every `remote_devices.*.request`.
export type RemoteDevicesRequestType = Extract<
  SessionInboundMessage["type"],
  `remote_devices.${string}.request`
>;

export type RemoteDevicesRequestParams<T extends RemoteDevicesRequestType> = Omit<
  Extract<SessionInboundMessage, { type: T }>,
  "type" | "requestId"
>;

type RemoteDevicesResponseTypeOf<T extends RemoteDevicesRequestType> =
  T extends `${infer Prefix}.request`
    ? Extract<CorrelatedResponseType, `${Prefix}.response`>
    : never;

export type RemoteDevicesResponsePayload<T extends RemoteDevicesRequestType> =
  CorrelatedResponsePayload<RemoteDevicesResponseTypeOf<T>>;

// SigNoz (spec 43 / ADR-0069): one typed entry point for every `signoz.*.request`, like Argo CD.
export type SignozRequestType = Extract<SessionInboundMessage["type"], `signoz.${string}.request`>;

export type SignozRequestParams<T extends SignozRequestType> = Omit<
  Extract<SessionInboundMessage, { type: T }>,
  "type" | "requestId"
>;

type SignozResponseTypeOf<T extends SignozRequestType> = T extends `${infer Prefix}.request`
  ? Extract<CorrelatedResponseType, `${Prefix}.response`>
  : never;

export type SignozResponsePayload<T extends SignozRequestType> = CorrelatedResponsePayload<
  SignozResponseTypeOf<T>
>;

// Sentry (spec 44 / ADR-0070): one typed entry point for every `sentry.*.request`, like SigNoz.
export type SentryRequestType = Extract<SessionInboundMessage["type"], `sentry.${string}.request`>;

export type SentryRequestParams<T extends SentryRequestType> = Omit<
  Extract<SessionInboundMessage, { type: T }>,
  "type" | "requestId"
>;

type SentryResponseTypeOf<T extends SentryRequestType> = T extends `${infer Prefix}.request`
  ? Extract<CorrelatedResponseType, `${Prefix}.response`>
  : never;

export type SentryResponsePayload<T extends SentryRequestType> = CorrelatedResponsePayload<
  SentryResponseTypeOf<T>
>;

// MCP Manager (spec 46 / ADR-0078): one typed entry point for every `mcp_manager.*.request`.
export type McpManagerRequestType = Extract<
  SessionInboundMessage["type"],
  `mcp_manager.${string}.request`
>;

export type McpManagerRequestParams<T extends McpManagerRequestType> = Omit<
  Extract<SessionInboundMessage, { type: T }>,
  "type" | "requestId"
>;

type McpManagerResponseTypeOf<T extends McpManagerRequestType> = T extends `${infer Prefix}.request`
  ? Extract<CorrelatedResponseType, `${Prefix}.response`>
  : never;

export type McpManagerResponsePayload<T extends McpManagerRequestType> = CorrelatedResponsePayload<
  McpManagerResponseTypeOf<T>
>;

/**
 * The request could not complete because the daemon connection was lost, not
 * established, or timed out. Callers may retry once the connection recovers.
 */
export class DaemonConnectionError extends Error {
  readonly serverId?: string;
  readonly outcome?: "unknown";
  constructor(
    message: string,
    readonly code: "DAEMON_CONNECTION_LOST" | "DAEMON_REQUEST_TIMEOUT" = "DAEMON_CONNECTION_LOST",
    context?: { serverId?: string; outcome?: "unknown"; cause?: Error },
  ) {
    super(message, context?.cause ? { cause: context.cause } : undefined);
    this.serverId = context?.serverId;
    this.outcome = context?.outcome;
    this.name = "DaemonConnectionError";
  }
}

export class DaemonRpcError extends Error {
  readonly requestId: string;
  readonly requestType?: string;
  readonly code?: string;
  readonly serverId?: string;
  readonly userMessage: string;

  constructor(params: {
    requestId: string;
    error: string;
    requestType?: string;
    code?: string;
    serverId?: string;
  }) {
    const parts = [params.error];
    if (params.requestType) parts.push(`requestType=${params.requestType}`);
    if (params.code) parts.push(`code=${params.code}`);
    super(parts.join(" "));
    this.name = "DaemonRpcError";
    this.requestId = params.requestId;
    this.requestType = params.requestType;
    this.code = params.code;
    this.serverId = params.serverId;
    this.userMessage = params.error;
  }
}

class DaemonProtocolError extends Error {
  readonly requestId: string;
  readonly responseType?: string;
  readonly code = "invalid_response";

  constructor(identity: CorrelatedResponseIdentity) {
    const responseLabel = identity.responseType ?? "unknown response";
    super(`Response validation failed for ${responseLabel}`);
    this.name = "DaemonProtocolError";
    this.requestId = identity.requestId;
    this.responseType = identity.responseType;
  }
}

class PingTimeoutError extends Error {
  constructor(readonly timeoutMs: number) {
    super(`Ping timed out (${timeoutMs}ms)`);
    this.name = "PingTimeoutError";
  }
}

function toTimeoutError(error: unknown, label: string, timeoutMs: number): Error {
  if (error instanceof PingTimeoutError) {
    return new Error(`${label} timed out (${timeoutMs}ms)`);
  }
  return error instanceof Error ? error : new Error(String(error));
}

const DEFAULT_RECONNECT_BASE_DELAY_MS = 1500;

const DEFAULT_RECONNECT_MAX_DELAY_MS = 30000;

const DEFAULT_SESSION_RPC_TIMEOUT_MS = 60_000;
// Allow the daemon's 120-second run-start wait to finish and return its result.
const SEND_AGENT_MESSAGE_TIMEOUT_MS = 150_000;
const PUSH_TOKEN_REVOCATION_TIMEOUT_MS = 2_000;
// The daemon allows 90s per provider; retain its result through the delivery margin.
const RECENT_PROVIDER_SESSIONS_TIMEOUT_MS = 100_000;

// Migration bundles carry serialized records + provider history blobs and can be
// large; allow more headroom than a normal RPC.
const HOST_DATA_MIGRATION_TIMEOUT_MS = 300_000;

const DEFAULT_CONNECT_TIMEOUT_MS = 15_000;

const DEFAULT_LIVENESS_TIMEOUT_MS = 5000;

export const CHALLENGE_WAIT_FALLBACK_MS = 10_000;
/** Messages per connection attempt whose type is logged before the client is connected. */
const MAX_PRE_CONNECT_MESSAGE_DIAGNOSTICS = 20;
let diagnosticClientCounter = 0;

function describeCloseEventForDiagnostics(event: unknown): Record<string, unknown> {
  if (!event || typeof event !== "object") return { detail: describeTransportClose(event) };
  const record = event as { code?: unknown; reason?: unknown };
  return {
    code: typeof record.code === "number" ? record.code : null,
    reason: typeof record.reason === "string" ? record.reason : describeTransportClose(event),
  };
}

const LIVENESS_HEARTBEAT_INTERVAL_MS = 10_000;

const LIVENESS_HEARTBEAT_TIMEOUT_MS = 15_000;

const FOREGROUND_LIVENESS_TIMEOUT_MS = 5_000;

const SUSPENDED_WINDOW_SLACK_MS = 2_000;

const LIVENESS_FAILURE_RECONNECT_THRESHOLD = 2;

/** Default timeout for waiting for connection before sending queued messages */
const DEFAULT_SEND_QUEUE_TIMEOUT_MS = DEFAULT_SESSION_RPC_TIMEOUT_MS;

const DEFAULT_DICTATION_FINISH_ACCEPT_TIMEOUT_MS = DEFAULT_SESSION_RPC_TIMEOUT_MS;

const DEFAULT_DICTATION_FINISH_FALLBACK_TIMEOUT_MS = 5 * 60 * 1000;

const DEFAULT_DICTATION_FINISH_TIMEOUT_GRACE_MS = 5000;

function isWaiterTimeoutError(error: unknown): boolean {
  return error instanceof DaemonConnectionError && error.code === "DAEMON_REQUEST_TIMEOUT";
}

function normalizeClientId(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function decodeBase64ToBytes(base64: string): Uint8Array {
  const binary = globalThis.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function legacyExplorerFileToBytes(file: LegacyFileExplorerFilePayload): FileReadResult {
  let bytes: Uint8Array;
  if (file.encoding === "base64" && file.content) {
    bytes = decodeBase64ToBytes(file.content);
  } else if (file.encoding === "utf-8" && file.content) {
    bytes = new TextEncoder().encode(file.content);
  } else {
    bytes = new Uint8Array();
  }

  return {
    bytes,
    mime: file.mimeType ?? "application/octet-stream",
    size: file.size,
    path: file.path,
    kind: file.kind,
    modifiedAt: file.modifiedAt,
    revision: file.revision,
  };
}

function binaryFileKind(mime: string, encoding: string): FileReadResult["kind"] {
  if (mime.startsWith("image/")) {
    return "image";
  }
  if (encoding === "utf-8" || mime.startsWith("text/") || mime === "application/json") {
    return "text";
  }
  return "binary";
}

function concatByteChunks(chunks: Uint8Array[], size: number): Uint8Array {
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

function hashForLog(value: string): string {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) | 0;
  }
  return `h_${Math.abs(hash).toString(16)}`;
}

function toReasonCode(reason: string | null | undefined): string | null {
  if (!reason) {
    return null;
  }
  const normalized = reason.toLowerCase();
  if (normalized.includes("timed out")) {
    return "connect_timeout";
  }
  if (normalized.includes("disposed")) {
    return "disposed";
  }
  if (normalized.includes("client closed")) {
    return "client_closed";
  }
  if (normalized.includes("transport")) {
    return "transport_error";
  }
  if (normalized.includes("failed to connect")) {
    return "connect_failed";
  }
  return "unknown";
}

interface PendingSend {
  send: () => void | Promise<void>;
  resolve: () => void;
  reject: (error: Error) => void;
  timeoutHandle: ReturnType<typeof setTimeout>;
}

interface PingProbe {
  promise: Promise<number>;
  resolve: (value: number) => void;
  reject: (error: Error) => void;
  timeoutHandle: ReturnType<typeof setTimeout>;
  startedAt: number;
  // Wall clock, which keeps running while the OS has JS suspended; perfNow may not.
  startedAtWallMs: number;
  receivedActivity: boolean;
  role: PingProbeRole;
}

// A latency measurement waits for the next pong, not for a particular probe: the liveness
// cycle may replace the probe the measurement joined, and a pong that answers an expired window
// still proves the socket. It settles on a pong, a connection failure, or its own deadline.
interface PongWaiter {
  startedAt: number;
  resolve: (rttMs: number) => void;
  reject: (error: Error) => void;
}

// Who started the probe. A "latency" probe never drives teardown, even when a heartbeat
// tick shares (dedupes onto) it. A "heartbeat" probe runs the regular cadence. A
// "foreground" probe belongs to the verification cycle that revalidateConnection()
// runs after the app resumes: short window, immediate second check, reconnect at once.
type PingProbeRole = "latency" | "heartbeat" | "foreground";

/** SSH server whose forwarded Docker socket a cockpit request targets (spec 25.10). */
function dockerTarget(options: { serverId?: string }): { serverId?: string } {
  return options.serverId ? { serverId: options.serverId } : {};
}

export interface SpecModeResult {
  state: SpecModeState | null;
  error: SpecModeError | null;
}

export interface SpecModeSetupPreviewResult {
  files: string[];
  missingTools: string[];
  error: SpecModeError | null;
}

function assertTransportFrameFits(frame: string | Uint8Array | ArrayBuffer): void {
  if (typeof frame !== "string") {
    if (frame.byteLength > MAX_WEBSOCKET_MESSAGE_BYTES)
      throw messageTooLargeError(frame.byteLength, MAX_WEBSOCKET_MESSAGE_BYTES);
    return;
  }
  // UTF-8 needs at most three bytes per UTF-16 unit, so only a string near the limit is measured.
  if (frame.length * 3 <= MAX_WEBSOCKET_MESSAGE_BYTES) return;
  const size = new TextEncoder().encode(frame).byteLength;
  if (size > MAX_WEBSOCKET_MESSAGE_BYTES)
    throw messageTooLargeError(size, MAX_WEBSOCKET_MESSAGE_BYTES);
}

export class TerminalKeepUnsupportedError extends Error {
  readonly code = "TERMINALS_KEEP_UNSUPPORTED";
  // Own fields reach the CLI's JSON error output, which desktop reads.
  readonly version: string | null;

  constructor(target: string, version: string | null) {
    super(
      `The daemon at ${target}${version ? ` (v${version})` : ""} closes terminals when it stops. Update it first, or run \`jagentdesk daemon stop\` to stop it and close them.`,
    );
    this.name = "TerminalKeepUnsupportedError";
    this.version = version;
  }
}

/**
 * Gate for an explicit "keep terminals" stop. Older daemons drop `keepTerminals` and close the
 * terminals anyway, so read the capability on the connection that will carry the shutdown and
 * refuse before sending it.
 */
// COMPAT(terminalsSurviveRestart): added in v0.12.0, remove gate after 2027-04-21.
export function requireTerminalKeepCapability(
  client: Pick<DaemonClient, "getLastServerInfoMessage">,
  target: string,
): void {
  const serverInfo = client.getLastServerInfoMessage();
  if (serverInfo?.features?.terminalsSurviveRestart !== true) {
    throw new TerminalKeepUnsupportedError(target, serverInfo?.version ?? null);
  }
}

export interface PluginCatalogEntry {
  id: string;
  clientBundle: string;
  clientBundleHash?: string;
  requirements?: PluginRequirements;
}

export class DaemonClient {
  private pluginClientBundles = new Map<
    string,
    { clientBundleHash: string; clientBundle: string }
  >();

  private pluginClientBundleStore: PluginClientBundleStore | undefined;

  private pluginClientBundlesLoaded: Promise<void> | undefined;

  private pluginClientBundlesWrite: PluginClientBundle[] | undefined;

  private pluginClientBundlesWriting = false;

  private readonly eventObservations = new Set<{
    events: Set<SessionEventSubscription>;
    subscription: OwnedSubscription<unknown>;
  }>();

  private deliverObservedEvents(message: SessionOutboundMessage): void {
    const event = message.type === "status" ? `status.${message.payload.status}` : message.type;
    for (const observation of this.eventObservations) {
      const subscriptionId = observation.subscription.subscriptionId;
      if (!subscriptionId || !observation.events.has(event as SessionEventSubscription)) continue;
      this.owned.receiveForSubscription(subscriptionId, message);
    }
  }

  private readonly automaticEvents = new Map<string, OwnedSubscription<unknown>>();

  private syncEventDemand(type: string): void {
    if (
      this.config.capabilities?.[CLIENT_CAPS.explicitEventSubscriptions] === false ||
      this.lastServerInfoMessage?.features?.explicitEventSubscriptions !== true
    )
      return;
    if (this.automaticEvents.has(type)) return;
    const events =
      type === "status"
        ? SessionEventSubscriptionSchema.options.filter((event) => event.startsWith("status."))
        : SessionEventSubscriptionSchema.options.filter((event) => event === type);
    if (events.length) {
      const subscription = this.observeEvents(events);
      subscription.subscribe({ snapshot: () => undefined, update: () => undefined });
      this.automaticEvents.set(type, subscription);
    }
  }

  private readonly owned = new OwnedSubscriptions({
    release: async (subscriptionId) => {
      const requestId = this.createRequestId();
      await this.sendCorrelatedSessionRequest({
        requestId,
        message: { type: "subscription.release.request", requestId, subscriptionId },
        responseType: "subscription.release.response",
      });
    },
    failed: (error) => this.logger.error({ err: error }, "Plugin subscription failed"),
  });

  private readonly syncStores: SyncedStoreRegistry;
  /**
   * A synced resource partition. Collections fold themselves; streams take a reducer. The store is
   * inert until subscribed and shares one host subscription with every store of the same key.
   */
  readonly sync: SyncedStoreRegistry["store"];
  /** The current state of a synced resource partition, without keeping a subscription. */
  readonly readSync: SyncedStoreRegistry["read"];

  private transport: DaemonTransport | null = null;

  private frameTransport: FrameTransport | null = null;

  private transportCleanup: Array<() => void> = [];

  private rawMessageListeners: Set<(message: SessionOutboundMessage) => void> = new Set();

  private messageHandlers: Map<
    SessionOutboundMessage["type"],
    Set<(message: SessionOutboundMessage) => void>
  > = new Map();

  private eventListeners: Set<DaemonEventHandler> = new Set();

  private waiters: Set<Waiter<unknown>> = new Set();

  private checkoutStatusInFlight: Map<string, Promise<CheckoutStatusPayload>> = new Map();

  private connectionListeners: Set<(status: ConnectionState) => void> = new Set();

  private reconnectTimeout: ReturnType<typeof setTimeout> | null = null;

  private connectTimeout: ReturnType<typeof setTimeout> | null = null;

  private pendingGenericTransportErrorTimeout: ReturnType<typeof setTimeout> | null = null;

  private challengeWaitTimeout: ReturnType<typeof setTimeout> | null = null;

  private registeredThisConnection = false;
  private connectStageValue: DaemonConnectStage = "connecting";
  /** Names this client in the connection diagnostics log, e.g. `relay#3`. */
  private readonly diagnosticSource: string;
  /** Host messages received since the current transport opened. */
  private messagesSinceOpen = 0;
  /** Why the latest host message of this attempt was dropped, if one was. */
  private lastInboundProblem: string | null = null;

  private reconnectAttempt = 0;

  private shouldReconnect = true;

  private connectPromise: Promise<void> | null = null;

  private connectResolve: (() => void) | null = null;

  private connectReject: ((error: Error) => void) | null = null;

  private lastErrorValue: string | null = null;
  private destinationServerId: string | undefined;
  private connectionFailure: Error | undefined;
  private connectionState: ConnectionState = { status: "idle" };

  private checkoutDiffSubscriptions = new Map<
    string,
    {
      cwd: string;
      compare: {
        mode: "uncommitted" | "base" | "all";
        baseRef?: string;
        ignoreWhitespace?: boolean;
      };
    }
  >();

  private terminalDirectorySubscriptions = new Map<string, { cwd: string; workspaceId?: string }>();

  private fileSubscriptions = new Map<
    string,
    { cwd: string; path: string; onUpdate: (version: FileVersion) => void }
  >();

  /** Local `host.stats` listeners; they share one daemon subscription (ADR-0066). */
  /** Each listener with the interval it asked for; null is the daemon's default. */
  private hostStatsListeners = new Map<(sample: HostStatsSample) => void, number | null>();
  /** The interval the open subscription asked the daemon for. */
  private hostStatsIntervalMs: number | null = null;
  private hostStatsSubscriptionId: string | null = null;

  private logSubscriptions = new Map<
    string,
    {
      id: string;
      namespace: string;
      pod: string;
      container?: string;
      onChunk: (chunk: string) => void;
    }
  >();

  private execCallbacks = new Map<string, (data: string) => void>();

  private pfCallbacks = new Map<string, (data: string) => void>();

  private readonly terminalStreams = new TerminalStreamRouter();

  // Spec 27.5: live device screens arrive as binary frames keyed by subscriptionId.
  private readonly screenFrameHandlers = new Map<string, (frame: ScreenFrame) => void>();
  private readonly screenVideoHandlers = new Map<string, (frame: ScreenVideoFrame) => void>();

  private pendingBinaryFileReads = new Map<string, PendingBinaryFileRead>();

  private activeBinaryFileTransfers = new Map<string, BinaryFileTransferState>();

  private completedBinaryFileReads = new Map<string, FileReadResult>();

  private logger: Logger;

  private pendingSendQueue: PendingSend[] = [];

  private readonly logConnectionPath: "direct" | "relay";

  /**
   * Lowest relay endpoint security this client accepts on its next attempt.
   * Starts at the configured floor; once a connection negotiates `protected`
   * the floor ratchets up, so an attacker cannot downgrade later attempts.
   */
  private relaySecurityFloorValue: RelaySecurityMode | undefined;

  private readonly logServerId: string | null;

  private readonly logClientIdHash: string;

  private readonly logGeneration: number | null;

  private lastServerInfoMessage: ServerInfoStatusPayload | null = null;

  private runtimeMetricsInterval: ReturnType<typeof setInterval> | null = null;

  private runtimeMetrics: DaemonClientRuntimeMetrics | null = null;

  private pingProbe: PingProbe | null = null;

  private readonly pongWaiters = new Set<PongWaiter>();

  private livenessHeartbeatTimer: ReturnType<typeof setTimeout> | null = null;

  private lastLivenessRttMs: number | null = null;

  private consecutiveLivenessFailures = 0;

  constructor(private config: DaemonClientConfig) {
    this.syncStores = new SyncedStoreRegistry({
      host: {
        // Synced resources are generic over their message names; their wire schemas validate them.
        request: (message, responseType, options) =>
          this.sendCorrelatedSessionRequest({
            requestId: options?.requestId,
            timeout: options?.timeout,
            message: message as unknown as SessionInboundMessage,
            responseType: responseType as CorrelatedResponseType,
          }) as unknown as Promise<SyncResponse>,
        observe: (request) => this.observeSync(request),
      },
      persistence: config.syncPersistence,
      backoff: config.syncBackoff,
    });
    this.sync = this.syncStores.store.bind(this.syncStores);
    this.readSync = this.syncStores.read.bind(this.syncStores);
    this.logger = config.logger ?? consoleLogger;
    this.logConnectionPath = isRelayClientWebSocketUrl(this.config.url) ? "relay" : "direct";
    diagnosticClientCounter += 1;
    this.diagnosticSource = `${this.logConnectionPath}#${diagnosticClientCounter}`;
    this.relaySecurityFloorValue = config.e2ee?.minimumMode;
    let parsedUrlForLog: URL | null = null;
    try {
      parsedUrlForLog = new URL(this.config.url);
    } catch {
      parsedUrlForLog = null;
    }
    const parsedServerIdForLog = normalizeClientId(parsedUrlForLog?.searchParams.get("serverId"));
    this.logServerId = parsedServerIdForLog ?? parsedUrlForLog?.host ?? null;
    const resolvedClientId = normalizeClientId(this.config.clientId);
    if (!resolvedClientId) {
      throw new Error("Daemon client requires a non-empty clientId");
    }
    this.config.clientId = resolvedClientId;
    this.logClientIdHash = hashForLog(resolvedClientId);
    this.logGeneration =
      typeof this.config.runtimeGeneration === "number" &&
      Number.isFinite(this.config.runtimeGeneration)
        ? this.config.runtimeGeneration
        : null;
    const runtimeMetricsIntervalMs =
      typeof config.runtimeMetricsIntervalMs === "number" && config.runtimeMetricsIntervalMs > 0
        ? config.runtimeMetricsIntervalMs
        : 0;
    if (runtimeMetricsIntervalMs > 0) {
      const runtimeMetricsWindowMs =
        typeof config.runtimeMetricsWindowMs === "number" && config.runtimeMetricsWindowMs > 0
          ? Math.max(config.runtimeMetricsWindowMs, runtimeMetricsIntervalMs)
          : undefined;
      this.runtimeMetrics = new DaemonClientRuntimeMetrics(
        this.logger,
        {
          connectionPath: this.logConnectionPath,
          serverId: this.logServerId,
          getConnectionStatus: () => this.connectionState.status,
        },
        runtimeMetricsWindowMs ? { windowMs: runtimeMetricsWindowMs } : undefined,
      );
      this.runtimeMetricsInterval = setInterval(() => {
        this.runtimeMetrics?.flush();
      }, runtimeMetricsIntervalMs);
    }
  }

  // ============================================================================
  // Connection
  // ============================================================================

  async connect(): Promise<void> {
    if (this.connectionState.status === "disposed") {
      throw new Error("Daemon client is disposed");
    }
    if (this.connectionState.status === "connected") {
      return;
    }
    if (this.connectPromise) {
      return this.connectPromise;
    }

    this.shouldReconnect = true;
    this.connectPromise = new Promise((resolve, reject) => {
      this.connectResolve = resolve;
      this.connectReject = reject;
      this.attemptConnect();
    });

    return this.connectPromise;
  }

  private createTransportFactoryForAttempt(): DaemonTransportFactory {
    const baseTransportFactory =
      this.config.transportFactory ??
      createWebSocketTransportFactory(this.config.webSocketFactory ?? defaultWebSocketFactory);
    const isRelayTransport = isRelayClientWebSocketUrl(this.config.url);
    // Spec 35: relay carries routing only. Credentials must never reach the
    // Worker socket; on a relay URL they travel inside the encrypted hello.
    if (isRelayTransport && this.config.e2ee?.enabled !== true) {
      this.setReconnectEnabled(false);
      throw new Error("Relay connections require E2EE");
    }
    // Endpoint security is selected by configuration, never inferred from the URL.
    let transportFactory = isRelayTransport
      ? createRelayUpgradeTransportFactory(baseTransportFactory)
      : baseTransportFactory;
    if (this.config.e2ee?.enabled === true) {
      const daemonPublicKeyB64 = this.config.e2ee.daemonPublicKeyB64;
      if (!daemonPublicKeyB64) {
        throw new Error("daemonPublicKeyB64 is required for relay E2EE");
      }
      transportFactory = createRelayE2eeTransportFactory({
        baseFactory: transportFactory,
        daemonPublicKeyB64,
        logger: this.logger,
        onDiagnostic: (event, fields) => this.diagnostic(event, fields),
        ...(this.relaySecurityFloorValue ? { minimumMode: this.relaySecurityFloorValue } : {}),
        onSecurityMode: (mode) => {
          if (mode === "protected") this.relaySecurityFloorValue = "protected";
          this.config.e2ee?.onSecurityMode?.(mode);
        },
      });
    }
    return transportFactory;
  }

  private attemptConnect(): void {
    if (this.connectionState.status === "disposed") {
      this.rejectConnect(new Error("Daemon client is disposed"));
      return;
    }
    if (!this.shouldReconnect) {
      this.rejectConnect(new Error("Daemon client is closed"));
      return;
    }

    if (this.connectionState.status === "connecting") {
      return;
    }

    const headers: Record<string, string> = {};
    const password = normalizePassword(this.config.password);
    if (password) {
      headers.Authorization = `Bearer ${password}`;
    } else if (this.config.authHeader) {
      headers.Authorization = this.config.authHeader;
    }
    const protocols = password ? [`jagentdesk.bearer.${password}`] : undefined;

    try {
      // Reconnect can overlap with browser close/error delivery ordering.
      // Always dispose previous transport before constructing the next one.
      this.disposeTransport();
      const transportFactory = this.createTransportFactoryForAttempt();
      const transportUrl = this.resolveTransportUrlForAttempt();
      const transport = transportFactory({
        url: transportUrl,
        headers,
        ...(protocols ? { protocols } : {}),
      });
      this.transport = transport;
      this.frameTransport = new FrameTransport({
        get supportsDrain() {
          return transport.supportsDrain;
        },
        supportsConcurrentWrites: true,
        get frameBytes() {
          return transport.maxFrameBytes ?? 32 * 1024 * 1024;
        },
        send: (frame) => transport.send(frame),
        onFailure: () => transport.close(4003, "Transport send failed"),
        onProtocolError: (error) => {
          this.noteInboundProblem(`The host sent an invalid frame: ${error.message}`);
          transport.close(4003, "Invalid frame transport");
        },
        deliver: (frame) => this.handleTransportMessage(frame),
        onActivity: () => this.recordTransportActivity(),
      });
      this.lastServerInfoMessage = null;
      this.owned.disconnected();
      this.syncStores.disconnected();
      this.registeredThisConnection = false;
      this.connectStageValue = "connecting";
      this.messagesSinceOpen = 0;
      this.lastInboundProblem = null;
      this.diagnostic("connect_attempt", {
        attempt: this.reconnectAttempt,
        serverId: this.logServerId,
        e2ee: this.config.e2ee?.enabled === true,
        expectChallenge: this.config.expectChallenge === true,
      });

      this.updateConnectionState(
        {
          status: "connecting",
          attempt: this.reconnectAttempt,
        },
        { event: "CONNECT_REQUEST" },
      );
      this.resetConnectTimeout();
      const timeoutMs = Math.max(1, this.config.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS);
      this.connectTimeout = setTimeout(() => {
        if (this.connectionState.status !== "connecting") {
          return;
        }
        this.lastErrorValue = "Connection timed out";
        this.diagnostic("connect_timeout", {
          timeoutMs,
          stage: this.connectStageValue,
          messagesSinceOpen: this.messagesSinceOpen,
        });
        this.disposeTransport(1001, "Connection timed out");
        this.scheduleReconnect({
          reason: "Connection timed out",
          event: "CONNECT_TIMEOUT",
          reasonCode: "connect_timeout",
        });
      }, timeoutMs);

      this.transportCleanup = [
        transport.onOpen(() => {
          if (this.pendingGenericTransportErrorTimeout) {
            clearTimeout(this.pendingGenericTransportErrorTimeout);
            this.pendingGenericTransportErrorTimeout = null;
          }
          this.lastErrorValue = null;
          this.connectStageValue = "opened";
          this.diagnostic("transport_open");
          if (this.config.expectChallenge) {
            this.startChallengeWaitFallback();
          } else {
            this.sendHelloMessage();
          }
        }),
        transport.onClose((event) => {
          this.diagnostic("transport_close", {
            ...describeCloseEventForDiagnostics(event),
            stage: this.connectStageValue,
          });
          this.resetConnectTimeout();
          if (this.pendingGenericTransportErrorTimeout) {
            clearTimeout(this.pendingGenericTransportErrorTimeout);
            this.pendingGenericTransportErrorTimeout = null;
          }
          const reason = describeTransportClose(event);
          if (reason) {
            this.lastErrorValue = reason;
          }
          let failure = event instanceof Error ? event : undefined;
          if (event && typeof event === "object" && "code" in event && event.code === 4401)
            failure = Object.assign(new Error("Paired device rejected or revoked"), {
              code: "authentication_failed",
            });
          // A transport error may already have scheduled this socket's retry before its close.
          if (this.reconnectTimeout && !failure) return;
          this.scheduleReconnect({
            reason,
            failure,
            event: "TRANSPORT_CLOSE",
            reasonCode: "transport_closed",
          });
        }),
        transport.onError((event) => {
          this.resetConnectTimeout();
          const reason = describeTransportError(event);
          this.diagnostic("transport_error", { message: reason, stage: this.connectStageValue });
          const isGeneric = reason === "Transport error";
          // Browser WebSocket.onerror often provides no useful details and is followed
          // by a close event (often with code 1006). Prefer surfacing the close details
          // instead of immediately disconnecting with a generic "Transport error".
          if (isGeneric) {
            this.lastErrorValue ??= reason;
            if (!this.pendingGenericTransportErrorTimeout) {
              this.pendingGenericTransportErrorTimeout = setTimeout(() => {
                this.pendingGenericTransportErrorTimeout = null;
                if (
                  this.connectionState.status === "connected" ||
                  this.connectionState.status === "connecting"
                ) {
                  this.lastErrorValue = reason;
                  this.scheduleReconnect({
                    reason,
                    failure: event instanceof Error ? event : undefined,
                    event: "TRANSPORT_ERROR",
                    reasonCode: "transport_error",
                  });
                }
              }, 250);
            }
            return;
          }

          if (this.pendingGenericTransportErrorTimeout) {
            clearTimeout(this.pendingGenericTransportErrorTimeout);
            this.pendingGenericTransportErrorTimeout = null;
          }
          this.lastErrorValue = reason;
          this.scheduleReconnect({
            reason,
            failure: event instanceof Error ? event : undefined,
            event: "TRANSPORT_ERROR",
            reasonCode: "transport_error",
          });
        }),
        transport.onMessage((data) => {
          if (this.transport !== transport) {
            this.diagnostic("message_from_replaced_transport");
            return;
          }
          this.messagesSinceOpen += 1;
          const bytes = asUint8Array(data);
          try {
            if (typeof data === "string" || bytes) {
              return this.frameTransport!.receive(typeof data === "string" ? data : bytes!);
            }
            this.handleTransportMessage(data);
          } catch (error) {
            if (!(error instanceof FrameTransportProtocolError)) {
              // Transports swallow listener errors; keep the reason for the caller.
              this.lastErrorValue = `Failed to handle a message from the host: ${
                error instanceof Error ? error.message : String(error)
              }`;
              this.noteInboundProblem(this.lastErrorValue);
              this.logger.warn({ err: error }, "transport_message_handler_failed");
              throw error;
            }
            this.noteInboundProblem(
              `The host sent an invalid frame: ${error instanceof Error ? error.message : String(error)}`,
            );
            transport.close(4003, "Invalid frame transport");
          }
        }),
      ];
    } catch (error) {
      this.resetConnectTimeout();
      const message = error instanceof Error ? error.message : "Failed to connect";
      this.lastErrorValue = message;
      this.scheduleReconnect({
        reason: message,
        event: "CONNECT_FAILED",
        reasonCode: "connect_failed",
      });
      this.rejectConnect(error instanceof Error ? error : new Error(message));
    }
  }

  private resolveConnect(): void {
    if (this.connectResolve) {
      this.connectResolve();
    }
    this.connectPromise = null;
    this.connectResolve = null;
    this.connectReject = null;
  }

  private rejectConnect(error: Error): void {
    if (this.connectReject) {
      this.connectReject(error);
    }
    this.connectPromise = null;
    this.connectResolve = null;
    this.connectReject = null;
  }

  async close(): Promise<void> {
    await Promise.all(
      [...this.eventObservations].map(({ subscription }) => subscription.release()),
    );
    await this.owned.close();
    this.eventObservations.clear();
    this.automaticEvents.clear();
    if (this.connectionState.status === "disposed") {
      return;
    }
    const pendingConnectReject = this.connectReject;
    this.shouldReconnect = false;
    this.connectPromise = null;
    this.connectResolve = null;
    this.connectReject = null;
    pendingConnectReject?.(new Error("Daemon client closed"));
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    this.resetConnectTimeout();
    this.disposeTransport(1000, "Client closed");
    this.clearWaiters(new Error("Daemon client closed"));
    this.syncStores.clear();
    await this.owned.close();
    this.creations.close();
    this.rejectPendingSendQueue(new Error("Daemon client closed"));
    this.rejectPingProbe(new Error("Daemon client closed"));
    this.rejectPongWaiters(new Error("Daemon client closed"));
    this.terminalStreams.clearSlots();
    this.fileSubscriptions.clear();
    this.hostStatsListeners.clear();
    this.hostStatsSubscriptionId = null;
    this.hostStatsIntervalMs = null;
    this.logSubscriptions.clear();
    this.lastServerInfoMessage = null;
    this.owned.disconnected();
    if (this.runtimeMetricsInterval) {
      clearInterval(this.runtimeMetricsInterval);
      this.runtimeMetricsInterval = null;
      this.runtimeMetrics?.flush({ final: true });
      this.runtimeMetrics = null;
    }
    this.updateConnectionState(
      { status: "disposed" },
      { event: "DISPOSE", reason: "Client closed", reasonCode: "disposed" },
    );
  }

  ensureConnected(): void {
    if (this.connectionState.status === "disposed") {
      return;
    }
    if (!this.shouldReconnect) {
      this.shouldReconnect = true;
    }
    if (
      this.connectionState.status === "connected" ||
      this.connectionState.status === "connecting"
    ) {
      return;
    }
    void this.connect().catch((error: unknown) =>
      this.logger.debug({ err: error }, "Connection attempt ended"),
    );
  }

  /**
   * Force a liveness check, typically when the app returns to the foreground.
   * iOS/Android suspension freezes the heartbeat timers and can kill the tailnet
   * path while the local loopback WebSocket stays OPEN — leaving a "connected"
   * zombie that {@link ensureConnected} would early-return for. Ping with a short
   * timeout and, if it fails, tear the transport down and reconnect immediately
   * instead of waiting up to ~50s for the heartbeat to notice.
   */
  async revalidateConnection(): Promise<void> {
    if (this.connectionState.status === "disposed") {
      return;
    }
    this.shouldReconnect = true;
    if (this.connectionState.status !== "connected") {
      // Not a plain ensureConnected(): OS suspension freezes the reconnect/connect
      // timers and can leave a stale connect promise or a half-open "connecting"
      // socket, so connect() would early-return the dead promise and the UI stays
      // stuck "reconnecting" until the frozen backoff timer eventually fires. Force
      // a fresh reconnect now.
      this.forceReconnect();
      return;
    }
    this.verifyConnectionOnForeground();
  }

  private recordTransportActivity(): void {
    this.consecutiveLivenessFailures = 0;
    if (this.pingProbe) this.pingProbe.receivedActivity = true;
  }

  /**
   * Force an immediate, fresh reconnect. On mobile, OS suspension (screen off)
   * freezes the reconnect/connect timers and can leave a stale connect promise or a
   * half-open "connecting" socket behind; a plain connect()/ensureConnected() then
   * early-returns that dead state and the UI is stuck "reconnecting" until the
   * frozen backoff timer finally fires (or forever, until the app is killed). This
   * tears the stale state down and reconnects right away.
   */
  forceReconnect(): void {
    if (this.connectionState.status === "disposed" || this.connectionState.status === "connected") {
      return;
    }
    this.shouldReconnect = true;
    this.reconnectAttempt = 0;
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    // Drop any half-open socket + its frozen connect timeout. cleanupTransport
    // detaches the socket handlers, so this close() won't re-enter scheduleReconnect.
    this.disposeTransport(1001, "Force reconnect on resume");
    // Reject + clear the stale connect promise so the next connect() starts fresh
    // instead of returning the dead promise from before suspension.
    const staleReject = this.connectReject;
    this.connectPromise = null;
    this.connectResolve = null;
    this.connectReject = null;
    staleReject?.(new Error("Reconnecting"));
    // Move off "connecting" so attemptConnect() doesn't early-return as a no-op.
    if (this.connectionState.status === "connecting") {
      this.updateConnectionState(
        { status: "disconnected", reason: "Reconnecting" },
        { event: "FORCE_RECONNECT", reasonCode: "FORCE_RECONNECT" },
      );
    }
    void this.connect();
  }

  requireConnectedHosts(): void {
    if (!this.isConnected)
      throw Object.assign(new Error("The managing daemon is offline"), {
        code: "host_offline",
        serverId: this.destinationServerId,
      });
    if (this.lastServerInfoMessage?.features?.connectedHosts !== true)
      throw Object.assign(new Error("Update the managing daemon to use connected hosts"), {
        code: "unsupported_capability",
      });
  }
  /** `purpose: "host-link"` limits the attempt to another daemon (ADR-0095 §7). */
  async beginSasPairing(options?: { purpose?: string }) {
    return this.sendCorrelatedSessionRequest({
      message: {
        type: "pairing.sas.begin.request",
        ...(options?.purpose ? { purpose: options.purpose } : {}),
      },
      responseType: "pairing.sas.begin.response",
    });
  }
  async confirmSasPairing(pk: string, accepted: boolean) {
    return this.sendCorrelatedSessionRequest({
      message: { type: "pairing.sas.confirm.request", pk, accepted },
      responseType: "pairing.sas.confirm.response",
    });
  }
  async beginHostPairing(input: HostAdd, registrationId?: string, replaceIdentity?: boolean) {
    this.requireConnectedHosts();
    return this.sendCorrelatedSessionRequest({
      message: { type: "hosts.pair.begin.request", input, registrationId, replaceIdentity },
      responseType: "hosts.pair.begin.response",
      timeout: 120000,
    });
  }
  async confirmHostPairing(transactionId: string, accepted: boolean) {
    this.requireConnectedHosts();
    return (
      await this.sendCorrelatedSessionRequest({
        message: { type: "hosts.pair.confirm.request", transactionId, accepted },
        responseType: "hosts.pair.confirm.response",
        timeout: 120000,
      })
    ).host;
  }
  async listHosts(): Promise<HostDirectory> {
    this.requireConnectedHosts();
    return (
      await this.sendCorrelatedSessionRequest({
        message: { type: "hosts.list.request" },
        responseType: "hosts.list.response",
      })
    ).directory;
  }
  /** ADR-0087 "Connected clients": the sessions connected to this host. */
  async listConnectedClients(options?: {
    includeInternal?: boolean;
  }): Promise<import("@jagentdesk/protocol/daemon-clients").DaemonClientsSnapshot> {
    const result = await this.sendCorrelatedSessionRequest({
      message: {
        type: "daemon.clients.list.request",
        ...(options?.includeInternal ? { includeInternal: true } : {}),
      },
      responseType: "daemon.clients.list.response",
    });
    return { sessions: result.sessions };
  }

  /**
   * Sets, changes (`password`) or removes (`null`) the daemon password live. Changing or removing
   * an existing password needs `currentPassword`. The daemon closes every other Direct session.
   */
  async setDaemonPassword(input: {
    password: string | null;
    currentPassword?: string;
  }): Promise<{ passwordConfigured: boolean; disconnectedSessionCount: number }> {
    this.requireDaemonPasswordManagementSupport();
    const result = await this.sendCorrelatedSessionRequest({
      message: {
        type: "daemon.auth.password.set.request",
        password: input.password,
        ...(input.currentPassword !== undefined ? { currentPassword: input.currentPassword } : {}),
      },
      responseType: "daemon.auth.password.set.response",
    });
    return {
      passwordConfigured: result.passwordConfigured,
      disconnectedSessionCount: result.disconnectedSessionCount,
    };
  }

  observeConnectedClients(options?: {
    includeInternal?: boolean;
  }): OwnedSubscription<import("@jagentdesk/protocol/daemon-clients").DaemonClientsSnapshot> {
    return this.owned.observe(async (accept) => {
      const result = await this.sendCorrelatedSessionRequest({
        message: {
          type: "daemon.clients.list.request",
          observe: true,
          ...(options?.includeInternal ? { includeInternal: true } : {}),
        },
        responseType: "daemon.clients.list.response",
      });
      if (!result.subscriptionId) throw new Error("Host omitted subscription identity");
      const snapshot = { sessions: result.sessions, subscriptionId: result.subscriptionId };
      accept(snapshot);
      return snapshot;
    });
  }

  observeHosts(): OwnedSubscription<HostDirectory> {
    this.requireConnectedHosts();
    return this.owned.observe(async (accept) => {
      const result = await this.sendCorrelatedSessionRequest({
        message: { type: "hosts.list.request", observe: true },
        responseType: "hosts.list.response",
      });
      if (!result.subscriptionId) throw new Error("Host omitted subscription identity");
      const snapshot = { ...result.directory, subscriptionId: result.subscriptionId };
      accept(snapshot);
      return snapshot;
    });
  }
  /**
   * Agents on other hosts that `callerAgentId` called (spec 39.4). Check
   * `features.remoteAgentCalls` first: older daemons do not answer this request.
   */
  observeRemoteAgentCalls(callerAgentId: string): OwnedSubscription<{ calls: RemoteAgentCall[] }> {
    this.requireRemoteAgentCalls();
    return this.owned.observe(async (accept) => {
      const result = await this.sendCorrelatedSessionRequest({
        message: { type: "hosts.calls.list.request", callerAgentId, observe: true },
        responseType: "hosts.calls.list.response",
      });
      if (!result.subscriptionId) throw new Error("Host omitted subscription identity");
      const snapshot = { calls: result.calls, subscriptionId: result.subscriptionId };
      accept(snapshot);
      return snapshot;
    });
  }
  /**
   * The host's standing approvals for remote machines (spec 07.5.12, ADR-0096). Needs
   * `features.remoteApprovals` and `daemon.manage`.
   */
  observeRemoteApprovals(): OwnedSubscription<RemoteApprovalsState> {
    this.requireRemoteApprovals();
    return this.owned.observe(async (accept) => {
      const result = await this.sendCorrelatedSessionRequest({
        message: { type: "remote.approvals.list.request", observe: true },
        responseType: "remote.approvals.list.response",
      });
      if (!result.subscriptionId) throw new Error("Host omitted subscription identity");
      const snapshot = {
        bypass: result.bypass,
        rules: result.rules,
        subscriptionId: result.subscriptionId,
      };
      accept(snapshot);
      return snapshot;
    });
  }
  async setRemoteApprovalsBypass(bypass: boolean): Promise<boolean> {
    this.requireRemoteApprovals();
    const result = await this.sendCorrelatedSessionRequest({
      message: { type: "remote.approvals.set_bypass.request", bypass },
      responseType: "remote.approvals.set_bypass.response",
    });
    return result.bypass;
  }
  async removeRemoteApproval(ruleId: string): Promise<void> {
    this.requireRemoteApprovals();
    await this.sendCorrelatedSessionRequest({
      message: { type: "remote.approvals.remove.request", ruleId },
      responseType: "remote.approvals.remove.response",
    });
  }
  private requireRemoteApprovals(): void {
    if (this.lastServerInfoMessage?.features?.remoteApprovals !== true)
      throw Object.assign(new Error("Update the host to manage remote machine approvals"), {
        code: "unsupported_capability",
      });
  }
  async listRemoteAgentCalls(callerAgentId: string): Promise<RemoteAgentCall[]> {
    this.requireRemoteAgentCalls();
    const result = await this.sendCorrelatedSessionRequest({
      message: { type: "hosts.calls.list.request", callerAgentId },
      responseType: "hosts.calls.list.response",
    });
    return result.calls;
  }
  private requireRemoteAgentCalls(): void {
    this.requireConnectedHosts();
    if (this.lastServerInfoMessage?.features?.remoteAgentCalls !== true)
      throw Object.assign(new Error("Update the managing daemon to see remote agent calls"), {
        code: "unsupported_capability",
      });
  }
  async addHost(input: HostAdd) {
    this.requireConnectedHosts();
    return (
      await this.sendCorrelatedSessionRequest({
        message: { type: "hosts.add.request", input },
        responseType: "hosts.add.response",
      })
    ).host;
  }
  async updateHost(registrationId: string, patch: HostUpdate) {
    this.requireConnectedHosts();
    return (
      await this.sendCorrelatedSessionRequest({
        message: { type: "hosts.update.request", registrationId, patch },
        responseType: "hosts.update.response",
      })
    ).host;
  }
  async removeHost(registrationId: string): Promise<void> {
    this.requireConnectedHosts();
    await this.sendCorrelatedSessionRequest({
      message: { type: "hosts.remove.request", registrationId },
      responseType: "hosts.remove.response",
    });
  }
  async openHostRoute(serverId: string, scopeId: string): Promise<string> {
    this.requireConnectedHosts();
    try {
      return (
        await this.sendCorrelatedSessionRequest({
          message: { type: "hosts.route.open.request", serverId, scopeId },
          responseType: "hosts.route.open.response",
        })
      ).routeId;
    } catch (error) {
      throw Object.assign(error instanceof Error ? error : new Error("Host route failed"), {
        serverId,
      });
    }
  }
  openHostLink(channelId: string): Promise<string>;
  openHostLink(
    channelId: string,
    options: { flowControl: true },
  ): Promise<{ routeId: string; flowControl: boolean }>;
  async openHostLink(
    channelId: string,
    options?: { flowControl: true },
  ): Promise<string | { routeId: string; flowControl: boolean }> {
    this.requireConnectedHosts();
    if (this.lastServerInfoMessage?.features?.hostMultiplexing !== true)
      throw Object.assign(new Error("Update the destination daemon"), {
        code: "unsupported_capability",
      });
    const response = await this.sendCorrelatedSessionRequest({
      message: {
        type: "hosts.link.open.request",
        channelId,
        ...(options?.flowControl ? { flowControl: true } : {}),
      },
      responseType: "hosts.link.open.response",
    });
    return options?.flowControl
      ? { routeId: response.routeId, flowControl: response.flowControl === true }
      : response.routeId;
  }
  acknowledgeHostLink(routeId: string, sequence: number): Promise<void> {
    return this.sendSessionMessageStrict({ type: "hosts.link.ack.request", routeId, sequence });
  }
  private hostQueuedBytes = 0;
  reserveHostQueue(bytes: number): () => void {
    if (this.hostQueuedBytes + bytes > 32 * 1024 * 1024)
      throw Object.assign(new Error("Host link queue limit reached"), { code: "resource_limit" });
    this.hostQueuedBytes += bytes;
    let released = false;
    return () => {
      if (!released) {
        released = true;
        this.hostQueuedBytes -= bytes;
      }
    };
  }
  sendHostFrame(routeId: string, data: string | Uint8Array): Promise<void> {
    if (typeof data === "string") {
      return this.sendSessionMessageStrict({
        type: "hosts.route.frame.request",
        routeId,
        data,
        binary: false,
      });
    } else {
      if (!this.isConnected || !this.transport) throw this.unavailableError();
      return this.sendTransportFrame(encodeHostRouteFrame(routeId, data));
    }
  }
  private readonly hostFrameListeners = new Set<(frame: HostRouteFrame) => void>();
  subscribeHostFrames(handler: (frame: HostRouteFrame) => void): () => void {
    this.hostFrameListeners.add(handler);
    return () => this.hostFrameListeners.delete(handler);
  }
  cancelHostRoute(scopeId: string): void {
    if (this.isConnected && this.transport)
      this.sendSessionMessageStrict({ type: "hosts.route.close.request", scopeId });
  }
  closeHostRoute(routeId: string): void {
    if (this.isConnected && this.transport)
      this.sendSessionMessageStrict({ type: "hosts.route.close.request", routeId });
  }

  getConnectionState(): ConnectionState {
    return this.connectionState;
  }

  subscribeConnectionStatus(listener: (status: ConnectionState) => void): () => void {
    this.connectionListeners.add(listener);
    listener(this.connectionState);
    return () => {
      this.connectionListeners.delete(listener);
    };
  }

  get isConnected(): boolean {
    return this.connectionState.status === "connected";
  }

  get isConnecting(): boolean {
    return this.connectionState.status === "connecting";
  }

  /** How far the current connection attempt got; see {@link DaemonConnectStage}. */
  get connectStage(): DaemonConnectStage {
    return this.connectStageValue;
  }

  get lastError(): string | null {
    return this.lastErrorValue;
  }

  getLastLivenessRttMs(): number | null {
    return this.lastLivenessRttMs;
  }

  // ============================================================================
  // Message Subscription
  // ============================================================================

  /** Drain capability inherited by transports routed through this connection. */
  get supportsDrain(): boolean {
    return this.transport?.supportsDrain !== false;
  }

  subscribe(handler: DaemonEventHandler): () => void {
    this.eventListeners.add(handler);
    return () => this.eventListeners.delete(handler);
  }

  subscribeRawMessages(handler: (message: SessionOutboundMessage) => void): () => void {
    this.rawMessageListeners.add(handler);
    return () => {
      this.rawMessageListeners.delete(handler);
    };
  }

  onAgentAttentionRequired(
    handler: (notification: AgentAttentionRequiredNotification) => void,
  ): () => void {
    const unsubscribeLegacy = this.on("agent_stream", (message) => {
      if (message.payload.event.type !== "attention_required") {
        return;
      }
      const event = message.payload.event;
      handler({
        agentId: message.payload.agentId,
        reason: event.reason,
        timestamp: event.timestamp,
        shouldNotify: event.shouldNotify,
        ...(event.notification ? { notification: event.notification } : {}),
      });
    });
    const unsubscribeDedicated = this.on("agent_attention_required", (message) => {
      handler(message.payload);
    });
    return () => {
      unsubscribeLegacy();
      unsubscribeDedicated();
    };
  }

  // ============================================================================
  // Core Send Helpers
  // ============================================================================

  private sendSessionPayload(payload: SessionInboundMessage): Promise<void> {
    const sending = this.sendTransportFrame(JSON.stringify({ type: "session", message: payload }));
    if ("requestId" in payload && typeof payload.requestId === "string") {
      for (const waiter of this.waiters)
        if (waiter.requestId === payload.requestId) waiter.submitted = true;
    }
    return sending;
  }

  /**
   * Send a session message. For fire-and-forget messages (heartbeats, etc.),
   * failures are suppressed if `suppressSendErrors` is configured.
   * For RPC methods that wait for responses, use `sendSessionMessageOrThrow` instead.
   */
  private sendSessionMessage(message: SessionInboundMessage): void {
    if (!this.transport || this.connectionState.status !== "connected") {
      if (this.config.suppressSendErrors) {
        return;
      }
      throw new Error(`Transport not connected (status: ${this.connectionState.status})`);
    }
    const payload = SessionInboundMessageSchema.parse(
      this.legacyProviderOptions()?.prepare(message) ?? message,
    );
    try {
      void this.sendSessionPayload(payload).catch((error) => {
        if (!this.config.suppressSendErrors)
          this.logger.debug({ err: error }, "Session send failed");
      });
    } catch (error) {
      if (this.config.suppressSendErrors) {
        return;
      }
      throw error instanceof Error ? error : new Error(String(error));
    }
  }

  private sendTransportFrame(frame: string | Uint8Array | ArrayBuffer): Promise<void> {
    if (!this.transport) throw new DaemonConnectionError("Transport not connected");
    assertTransportFrameFits(frame);
    const completion = this.frameTransport!.send(
      typeof frame === "string" ? frame : asUint8Array(frame)!,
    );
    // Fire-and-forget control messages still report asynchronous write failures.
    void completion.catch((error) => this.logger.warn({ err: error }, "transport_send_failed"));
    return completion;
  }

  private sendBinaryFrame(frame: Uint8Array): Promise<void> {
    if (!this.transport || this.connectionState.status !== "connected") {
      if (this.config.suppressSendErrors) {
        return Promise.resolve();
      }
      throw new Error(`Transport not connected (status: ${this.connectionState.status})`);
    }
    try {
      return this.sendTransportFrame(frame);
    } catch (error) {
      if (this.config.suppressSendErrors) {
        return Promise.resolve();
      }
      throw error instanceof Error ? error : new Error(String(error));
    }
  }

  /**
   * Send a session message for RPC methods that create waiters.
   * If the connection is still being established ("connecting"), the message
   * is queued and will be sent once connected (or rejected after timeout).
   * This prevents waiters from hanging forever when called during connection.
   */
  private sendSessionMessageOrThrow(message: SessionInboundMessage): Promise<void> {
    return this.sendWhenConnected(() => {
      const payload = SessionInboundMessageSchema.parse(
        this.legacyProviderOptions()?.prepare(message) ?? message,
      );
      return this.sendSessionPayload(payload);
    });
  }

  private whenConnected(): Promise<void> {
    return this.sendWhenConnected(() => undefined);
  }

  private sendWhenConnected(send: () => void | Promise<void>): Promise<void> {
    const status = this.connectionState.status;

    // If connected, send immediately
    if (this.transport && status === "connected") {
      return Promise.resolve(send());
    }

    // If connecting, queue the message to be sent once connected
    if (status === "connecting") {
      return new Promise((resolve, reject) => {
        const timeoutHandle = setTimeout(() => {
          // Remove from queue
          const idx = this.pendingSendQueue.findIndex((p) => p.resolve === resolve);
          if (idx !== -1) {
            this.pendingSendQueue.splice(idx, 1);
          }
          reject(
            new DaemonConnectionError(
              "Timed out waiting for connection to send message",
              "DAEMON_REQUEST_TIMEOUT",
            ),
          );
        }, DEFAULT_SEND_QUEUE_TIMEOUT_MS);

        this.pendingSendQueue.push({ send, resolve, reject, timeoutHandle });
      });
    }

    // Not connected and not connecting - fail immediately
    return Promise.reject(this.unavailableError());
  }

  /**
   * Flush pending send queue - called when connection is established.
   */
  private flushPendingSendQueue(): void {
    const queue = this.pendingSendQueue;
    this.pendingSendQueue = [];

    for (const pending of queue) {
      clearTimeout(pending.timeoutHandle);
      try {
        if (this.transport && this.connectionState.status === "connected") {
          void Promise.resolve(pending.send()).then(pending.resolve, pending.reject);
        } else {
          pending.reject(new DaemonConnectionError("Connection lost before message could be sent"));
        }
      } catch (error) {
        pending.reject(error instanceof Error ? error : new Error(String(error)));
      }
    }
  }

  /**
   * Reject all pending sends - called when connection fails or is closed.
   */
  private rejectPendingSendQueue(error: Error): void {
    const queue = this.pendingSendQueue;
    this.pendingSendQueue = [];

    for (const pending of queue) {
      clearTimeout(pending.timeoutHandle);
      pending.reject(error);
    }
  }

  private async sendRequest<T>(params: {
    requestId: string;
    message: SessionInboundMessage;
    timeout?: number;
    select: (msg: SessionOutboundMessage) => T | null;
    options?: { skipQueue?: boolean };
    /** Sends the request in another form, such as a binary frame; defaults to `message`. */
    transmit?: () => Promise<void>;
  }): Promise<T> {
    const timeout = params.timeout ?? DEFAULT_SESSION_RPC_TIMEOUT_MS;
    const { promise, cancel } = this.waitForWithCancel<RpcWaitResult<T>>(
      (msg) => {
        if (msg.type === "rpc_error" && msg.payload.requestId === params.requestId) {
          return {
            kind: "error",
            error: new DaemonRpcError({
              requestId: msg.payload.requestId,
              serverId: this.destinationServerId,
              error: msg.payload.error,
              requestType: msg.payload.requestType,
              code: msg.payload.code,
            }),
          };
        }
        const value = params.select(msg);
        if (value === null) {
          return null;
        }
        return { kind: "ok", value };
      },
      timeout,
      { ...params.options, requestId: params.requestId, requestType: params.message.type },
    );

    void promise.catch(() => undefined);
    try {
      const sent = params.transmit
        ? params.transmit()
        : this.sendSessionMessageOrThrow(params.message);
      const result = await Promise.race([promise, sent.then(() => promise)]);
      if (result.kind === "error") throw result.error;
      return result.value;
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      cancel(err);
      void promise.catch(() => undefined);
      throw err;
    }
  }

  private async sendCorrelatedRequest<
    TResponseType extends CorrelatedResponseType,
    TResult = CorrelatedResponsePayload<TResponseType>,
  >(params: {
    requestId: string;
    message: SessionInboundMessage;
    timeout?: number;
    responseType: TResponseType;
    options?: { skipQueue?: boolean };
    selectPayload?: (payload: CorrelatedResponsePayload<TResponseType>) => TResult | null;
    transmit?: () => Promise<void>;
  }): Promise<TResult> {
    return this.sendRequest({
      requestId: params.requestId,
      message: params.message,
      timeout: params.timeout,
      options: params.options,
      ...(params.transmit ? { transmit: params.transmit } : {}),
      select: (msg) => {
        const correlated = msg as CorrelatedResponseMessage;
        if (correlated.type !== params.responseType) {
          return null;
        }
        const payload = correlated.payload as unknown as CorrelatedResponsePayload<TResponseType>;
        if (payload.requestId !== params.requestId) {
          return null;
        }
        if (!params.selectPayload) {
          return payload as TResult;
        }
        return params.selectPayload(payload);
      },
    });
  }

  private sendCorrelatedSessionRequest<
    TResponseType extends CorrelatedResponseType,
    TResult = CorrelatedResponsePayload<TResponseType>,
  >(params: {
    requestId?: string;
    message: { type: SessionInboundMessage["type"] } & Record<string, unknown>;
    responseType: TResponseType;
    timeout?: number;
    selectPayload?: (payload: CorrelatedResponsePayload<TResponseType>) => TResult | null;
  }): Promise<TResult> {
    const resolvedRequestId = this.createRequestId(params.requestId);
    const message = SessionInboundMessageSchema.parse({
      ...params.message,
      requestId: resolvedRequestId,
    });
    return this.sendCorrelatedRequest({
      requestId: resolvedRequestId,
      message,
      responseType: params.responseType,
      timeout: params.timeout,
      options: { skipQueue: true },
      ...(params.selectPayload ? { selectPayload: params.selectPayload } : {}),
    });
  }

  private sendNamespacedCorrelatedSessionRequest<
    TResponseType extends CorrelatedResponseType,
    TResult = CorrelatedResponsePayload<TResponseType>,
  >(params: {
    requestId?: string;
    message: { type: Extract<SessionInboundMessage["type"], `${string}.request`> } & Record<
      string,
      unknown
    >;
    timeout?: number;
    selectPayload?: (payload: CorrelatedResponsePayload<TResponseType>) => TResult | null;
  }): Promise<TResult> {
    const responseType = params.message.type.replace(/\.request$/, ".response") as TResponseType;
    return this.sendCorrelatedSessionRequest({
      ...params,
      responseType,
    });
  }

  private unavailableError(): DaemonConnectionError {
    return new DaemonConnectionError("Transport not connected", "DAEMON_CONNECTION_LOST", {
      serverId: this.destinationServerId,
      cause: this.connectionFailure,
    });
  }

  private sendSessionMessageStrict(message: SessionInboundMessage): Promise<void> {
    if (!this.transport || this.connectionState.status !== "connected") {
      throw this.unavailableError();
    }
    const payload = SessionInboundMessageSchema.parse(
      this.legacyProviderOptions()?.prepare(message) ?? message,
    );
    try {
      return this.sendSessionPayload(payload);
    } catch (error) {
      throw error instanceof Error ? error : new Error(String(error));
    }
  }

  async clearAgentAttention(agentId: string | string[]): Promise<void> {
    const requestId = this.createRequestId();
    const message = SessionInboundMessageSchema.parse({
      type: "clear_agent_attention",
      agentId,
      requestId,
    });
    await this.sendRequest({
      requestId,
      message,
      options: { skipQueue: true },
      select: (msg) => {
        if (msg.type !== "clear_agent_attention_response") {
          return null;
        }
        if (msg.payload.requestId !== requestId) {
          return null;
        }
        return msg.payload;
      },
    });
  }

  async clearWorkspaceAttention(workspaceId: string | string[]): Promise<void> {
    const requestId = this.createRequestId();
    const message = SessionInboundMessageSchema.parse({
      type: "workspace.clear_attention.request",
      workspaceId,
      requestId,
    });
    const response = await this.sendRequest({
      requestId,
      message,
      options: { skipQueue: true },
      select: (msg) => {
        if (msg.type !== "workspace.clear_attention.response") {
          return null;
        }
        if (msg.payload.requestId !== requestId) {
          return null;
        }
        return msg.payload;
      },
    });
    if (!response.success) {
      throw new Error(response.error ?? "Failed to clear workspace attention");
    }
  }

  sendHeartbeat(params: {
    deviceType: "web" | "mobile";
    focusedAgentId: string | null;
    focusedTerminalId?: string | null;
    lastActivityAt: string;
    appVisible: boolean;
    appVisibilityChangedAt?: string;
  }): void {
    this.sendSessionMessage({
      type: "client_heartbeat",
      deviceType: params.deviceType,
      focusedAgentId: params.focusedAgentId,
      focusedTerminalId: params.focusedTerminalId ?? null,
      lastActivityAt: params.lastActivityAt,
      appVisible: params.appVisible,
      appVisibilityChangedAt: params.appVisibilityChangedAt,
    });
  }

  registerPushToken(token: string, preferences?: NotificationPreferences): void {
    this.sendSessionMessage({
      type: "register_push_token",
      token,
      ...(preferences !== undefined ? { preferences } : {}),
    });
  }

  async unregisterPushToken(token: string): Promise<void> {
    const requestId = this.createRequestId();
    await this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "push.unregister.request", token, requestId },
      responseType: "push.unregister.response",
      timeout: PUSH_TOKEN_REVOCATION_TIMEOUT_MS,
    });
  }

  async ping(params?: { requestId?: string; timeoutMs?: number }): Promise<{
    requestId: string;
    clientSentAt: number;
    serverReceivedAt: number;
    serverSentAt: number;
    rttMs: number;
  }> {
    const requestId =
      params?.requestId ?? `ping-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const clientSentAt = Date.now();

    const payload = await this.sendRequest({
      requestId,
      message: { type: "ping", requestId, clientSentAt },
      timeout: params?.timeoutMs ?? 5000,
      select: (msg) => {
        if (msg.type !== "pong") return null;
        if (msg.payload.requestId !== requestId) return null;
        if (typeof msg.payload.serverReceivedAt !== "number") return null;
        if (typeof msg.payload.serverSentAt !== "number") return null;
        return msg.payload;
      },
    });

    return {
      requestId,
      clientSentAt,
      serverReceivedAt: payload.serverReceivedAt,
      serverSentAt: payload.serverSentAt,
      rttMs: Date.now() - clientSentAt,
    };
  }

  measureLatency(params?: { timeoutMs?: number }): Promise<number> {
    const timeoutMs = Math.max(1, params?.timeoutMs ?? DEFAULT_LIVENESS_TIMEOUT_MS);
    if (this.connectionState.status !== "connected" || !this.transport) {
      return Promise.reject(
        new Error(`Transport not connected (status: ${this.connectionState.status})`),
      );
    }
    const waiter: PongWaiter = { startedAt: perfNow(), resolve: () => {}, reject: () => {} };
    const pong = new Promise<number>((resolve, reject) => {
      waiter.resolve = resolve;
      waiter.reject = reject;
    });
    let deadline: ReturnType<typeof setTimeout>;
    const timeout = new Promise<never>((_resolve, reject) => {
      deadline = setTimeout(() => reject(new PingTimeoutError(timeoutMs)), timeoutMs);
    });
    this.pongWaiters.add(waiter);
    // The probe only puts a ping on the wire; its own outcome is the heartbeat's concern. A
    // measurement that joins an in-flight ping reports that ping's round trip, so the clock
    // starts at the send, not at the join.
    const probe = this.ensurePingProbe({ timeoutMs, role: "latency" });
    void probe.promise.catch(() => {});
    waiter.startedAt = probe.startedAt;
    return Promise.race([pong, timeout])
      .catch((error) => {
        throw toTimeoutError(error, "Latency measurement", timeoutMs);
      })
      .finally(() => {
        clearTimeout(deadline);
        this.pongWaiters.delete(waiter);
      });
  }

  // One ping is outstanding at a time; a caller that finds one shares it.
  private ensurePingProbe(params: { timeoutMs: number; role: PingProbeRole }): PingProbe {
    if (this.pingProbe) {
      return this.pingProbe;
    }

    const startedAt = perfNow();
    const timeoutMs = params.timeoutMs;
    let resolveProbe: ((value: number) => void) | null = null;
    let rejectProbe: ((error: Error) => void) | null = null;
    const promise = new Promise<number>((resolve, reject) => {
      resolveProbe = resolve;
      rejectProbe = reject;
    });
    const expire = () => {
      if (this.pingProbe !== probe) return;
      this.pingProbe = null;
      const error = new PingTimeoutError(timeoutMs);
      probe.reject(error);
      if (
        probe.role === "foreground" &&
        Date.now() - probe.startedAtWallMs > timeoutMs + SUSPENDED_WINDOW_SLACK_MS
      ) {
        // The app was suspended again inside this window. Discard it, any frame it saw and
        // the misses before it; the heartbeat tick that owns this probe starts the cycle over.
        probe.receivedActivity = false;
        this.consecutiveLivenessFailures = 0;
        return;
      }
      // Keep the deadline fixed so subsequent pings renew the daemon socket lease
      // during a long download. Progress proves life even when its pong is queued.
      if (probe.role !== "latency" && !probe.receivedActivity) {
        this.recordLivenessFailure(toTimeoutError(error, "Liveness check", timeoutMs), probe.role);
      }
    };
    const probe: PingProbe = {
      promise,
      resolve: (value) => resolveProbe?.(value),
      reject: (error) => rejectProbe?.(error),
      timeoutHandle: setTimeout(expire, timeoutMs),
      receivedActivity: false,
      startedAt,
      startedAtWallMs: Date.now(),
      role: params.role,
    };
    this.pingProbe = probe;

    const rejectSend = (error: unknown) => {
      if (this.pingProbe !== probe) return;
      const sendError = error instanceof Error ? error : new Error(String(error));
      this.rejectPingProbe(sendError);
      this.rejectPongWaiters(sendError);
      if (probe.role !== "latency") this.recordLivenessFailure(sendError, probe.role);
    };
    try {
      void this.sendTransportFrame(JSON.stringify({ type: "ping" })).catch(rejectSend);
    } catch (error) {
      rejectSend(error);
    }

    return probe;
  }

  private startLivenessHeartbeat(): void {
    this.stopLivenessHeartbeat();
    this.lastLivenessRttMs = null;
    this.scheduleNextLivenessHeartbeat();
  }

  private stopLivenessHeartbeat(): void {
    if (!this.livenessHeartbeatTimer) {
      return;
    }
    clearTimeout(this.livenessHeartbeatTimer);
    this.livenessHeartbeatTimer = null;
  }

  private scheduleNextLivenessHeartbeat(): void {
    if (
      this.config.livenessHeartbeat === false ||
      this.connectionState.status !== "connected" ||
      this.livenessHeartbeatTimer
    ) {
      return;
    }
    this.livenessHeartbeatTimer = setTimeout(() => {
      this.livenessHeartbeatTimer = null;
      this.tickLivenessHeartbeat();
    }, LIVENESS_HEARTBEAT_INTERVAL_MS);
  }

  /**
   * The app came back to the foreground. Start a fresh verification cycle: two
   * FOREGROUND_LIVENESS_TIMEOUT_MS windows back to back, then teardown and an immediate
   * reconnect. Misses recorded before the app was suspended do not count, and a heartbeat
   * probe that straddled the suspension measured the suspension, not the socket, so it is
   * dropped without a miss. Latency measurements wait for the next pong, so replacing the
   * probe they joined does not fail them.
   */
  private verifyConnectionOnForeground(): void {
    // A cycle already running keeps its deadline and its window count.
    if (this.pingProbe?.role === "foreground") return;
    if (this.pingProbe?.role === "heartbeat") {
      this.rejectPingProbe(new Error("Heartbeat superseded by foreground check"));
    }
    // A shared latency probe keeps its deadline, but only frames that arrive from now on count
    // for this check; a latency probe never reads this flag for itself.
    if (this.pingProbe) this.pingProbe.receivedActivity = false;
    this.consecutiveLivenessFailures = 0;
    this.tickLivenessHeartbeat("foreground");
  }

  private tickLivenessHeartbeat(check: "heartbeat" | "foreground" = "heartbeat"): void {
    this.stopLivenessHeartbeat();
    const transport = this.transport;
    if (this.connectionState.status !== "connected" || !transport) return;
    const probe = this.ensurePingProbe({
      timeoutMs:
        check === "foreground" ? FOREGROUND_LIVENESS_TIMEOUT_MS : LIVENESS_HEARTBEAT_TIMEOUT_MS,
      role: check,
    });
    void probe.promise
      .then(
        (rttMs) => {
          this.lastLivenessRttMs = rttMs;
          return true;
        },
        () => probe.receivedActivity,
      )
      .then((alive) => {
        // A replaced transport, or a probe that superseded this one, owns the next step.
        if (this.transport !== transport || this.pingProbe) return;
        if (!alive && check === "foreground") {
          // Zero inbound frames in a foreground window: check again now. The second silent
          // window reaches the threshold inside recordLivenessFailure.
          this.tickLivenessHeartbeat("foreground");
          return;
        }
        this.scheduleNextLivenessHeartbeat();
        return;
      });
  }

  // ============================================================================
  // Agent RPCs (requestId-correlated)
  // ============================================================================

  async fetchAgents(options?: FetchAgentsOptions): Promise<FetchAgentsPayload> {
    const resolvedRequestId = this.createRequestId(options?.requestId);
    const message = SessionInboundMessageSchema.parse({
      type: "fetch_agents_request",
      requestId: resolvedRequestId,
      includeBackground: options?.includeBackground,
      ...(options?.scope ? { scope: options.scope } : {}),
      ...(options?.filter ? { filter: options.filter } : {}),
      ...(options?.sort ? { sort: options.sort } : {}),
      ...(options?.page ? { page: options.page } : {}),
      ...(options?.subscribe ? { subscribe: options.subscribe } : {}),
    });
    return this.sendRequest({
      requestId: resolvedRequestId,
      message,
      timeout: options?.timeout,
      options: { skipQueue: true },
      select: (msg) => {
        if (msg.type !== "fetch_agents_response") {
          return null;
        }
        if (msg.payload.requestId !== resolvedRequestId) {
          return null;
        }
        return msg.payload;
      },
    });
  }

  async fetchAgentHistory(options?: FetchAgentHistoryOptions): Promise<FetchAgentHistoryPayload> {
    const resolvedRequestId = this.createRequestId(options?.requestId);
    const message = SessionInboundMessageSchema.parse({
      type: "fetch_agent_history_request",
      requestId: resolvedRequestId,
      includeBackground: options?.includeBackground,
      ...(options?.filter ? { filter: options.filter } : {}),
      ...(options?.search ? { search: options.search } : {}),
      ...(options?.sort ? { sort: options.sort } : {}),
      ...(options?.page ? { page: options.page } : {}),
    });
    return this.sendRequest({
      requestId: resolvedRequestId,
      message,
      options: { skipQueue: true },
      select: (msg) => {
        if (msg.type !== "fetch_agent_history_response") {
          return null;
        }
        if (msg.payload.requestId !== resolvedRequestId) {
          return null;
        }
        return msg.payload;
      },
    });
  }

  async fetchRecentProviderSessions(
    options?: FetchRecentProviderSessionsOptions,
  ): Promise<FetchRecentProviderSessionsPayload> {
    const resolvedRequestId = this.createRequestId(options?.requestId);
    const message = SessionInboundMessageSchema.parse({
      type: "fetch_recent_provider_sessions_request",
      requestId: resolvedRequestId,
      ...(options?.cwd ? { cwd: options.cwd } : {}),
      ...(options?.providers ? { providers: options.providers } : {}),
      ...(options?.since ? { since: options.since } : {}),
      ...(options?.limit ? { limit: options.limit } : {}),
      ...(options?.query !== undefined ? { query: options.query } : {}),
    });
    return this.sendRequest({
      requestId: resolvedRequestId,
      message,
      timeout: RECENT_PROVIDER_SESSIONS_TIMEOUT_MS,
      options: { skipQueue: true },
      select: (msg) => {
        if (msg.type !== "fetch_recent_provider_sessions_response") {
          return null;
        }
        if (msg.payload.requestId !== resolvedRequestId) {
          return null;
        }
        return msg.payload;
      },
    });
  }

  /** Page through the host's workspaces (background ones included when supported) for one id. */
  async findWorkspace(
    workspaceId: string,
    options?: { requestId?: string },
  ): Promise<FetchWorkspacesEntry | null> {
    // The id doubles as a query, so the host builds descriptors only for matching workspaces.
    const filter =
      this.lastServerInfoMessage?.features?.backgroundWorkspaces === true
        ? { query: workspaceId, includeBackground: true }
        : { query: workspaceId };
    let cursor: string | undefined;
    let requestId = options?.requestId;
    do {
      const result = await this.fetchWorkspaces({
        requestId,
        filter,
        page: { limit: 200, ...(cursor ? { cursor } : {}) },
      });
      const match = result.entries.find((entry) => entry.id === workspaceId);
      if (match) return match;
      cursor = result.pageInfo.nextCursor ?? undefined;
      requestId = undefined;
    } while (cursor);
    return null;
  }

  async fetchWorkspaces(options?: FetchWorkspacesOptions): Promise<FetchWorkspacesPayload> {
    if (options?.includeBackground || options?.filter?.includeBackground)
      this.assertBackgroundWorkspacesSupported();
    const resolvedRequestId = this.createRequestId(options?.requestId);
    const message = SessionInboundMessageSchema.parse({
      type: "fetch_workspaces_request",
      requestId: resolvedRequestId,
      ...(options?.includeBackground !== undefined
        ? { includeBackground: options.includeBackground }
        : {}),
      ...(options?.filter ? { filter: options.filter } : {}),
      ...(options?.sort ? { sort: options.sort } : {}),
      ...(options?.page ? { page: options.page } : {}),
      ...(options?.subscribe ? { subscribe: options.subscribe } : {}),
    });
    return this.sendRequest({
      requestId: resolvedRequestId,
      message,
      options: { skipQueue: true },
      select: (msg) => {
        if (msg.type !== "fetch_workspaces_response") {
          return null;
        }
        if (msg.payload.requestId !== resolvedRequestId) {
          return null;
        }
        return msg.payload;
      },
    });
  }

  async listProjects(options?: string | ProjectListOptions): Promise<ProjectListPayload> {
    const requestId = typeof options === "string" ? options : options?.requestId;
    const resolvedRequestId = this.createRequestId(requestId);
    const message = SessionInboundMessageSchema.parse({
      type: "project.list.request",
      requestId: resolvedRequestId,
      ...(typeof options === "object" && options.sync ? { sync: options.sync } : {}),
    });
    return this.sendRequest({
      requestId: resolvedRequestId,
      message,
      options: { skipQueue: true },
      select: (msg) => {
        if (msg.type !== "project.list.response") return null;
        if (msg.payload.requestId !== resolvedRequestId) return null;
        return msg.payload;
      },
    });
  }

  /** Repositories the user ran agent sessions in recently, grouped by main checkout. */
  listProjectSuggestions(options?: ProjectSuggestionsOptions): Promise<ProjectSuggestionsPayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"project.suggestions.response">({
      requestId: options?.requestId,
      // Provider session discovery can take 90 seconds before the daemon resolves project roots.
      timeout: 120_000,
      message: {
        type: "project.suggestions.request",
        ...(options?.providers ? { providers: options.providers } : {}),
        ...(options?.since ? { since: options.since } : {}),
        ...(options?.limit ? { limit: options.limit } : {}),
      },
    });
  }

  async openProject(cwd: string, requestId?: string): Promise<OpenProjectPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "open_project_request",
        cwd,
      },
      responseType: "open_project_response",
      // Opening a path whose checkout is currently archiving waits on the daemon checkout gate;
      // wait for the terminal response or transport disconnect instead of timing out while queued.
      timeout: 0,
    });
  }

  async addProject(cwd: string, requestId?: string): Promise<ProjectAddPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "project.add.request",
        cwd,
      },
      responseType: "project.add.response",
    });
  }

  async createProjectDirectory(
    input: { parentPath: string; name: string },
    requestId?: string,
  ): Promise<ProjectCreateDirectoryPayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"project.create_directory.response">({
      requestId,
      message: {
        type: "project.create_directory.request",
        parentPath: input.parentPath,
        name: input.name,
      },
    });
  }

  async searchGithubRepositories(
    input: { query: string; limit?: number },
    requestId?: string,
  ): Promise<WorkspaceGithubSearchRepositoriesPayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"workspace.github.search_repositories.response">(
      {
        requestId,
        message: {
          type: "workspace.github.search_repositories.request",
          query: input.query,
          limit: input.limit,
        },
      },
    );
  }

  async cloneGithubProject(
    input: { repo: string; targetDirectory: string; cloneProtocol?: ProjectGithubCloneProtocol },
    requestId?: string,
  ): Promise<ProjectGithubClonePayload> {
    const message = {
      type: "project.github.clone.request",
      repo: input.repo,
      targetDirectory: input.targetDirectory,
      ...(input.cloneProtocol ? { cloneProtocol: input.cloneProtocol } : {}),
    } as const;
    return this.sendNamespacedCorrelatedSessionRequest<"project.github.clone.response">({
      requestId,
      message,
      timeout: PROJECT_GITHUB_CLONE_TIMEOUT_MS,
    });
  }

  async startWorkspaceScript(
    workspaceId: string,
    scriptName: string,
    requestId?: string,
  ): Promise<
    Extract<SessionOutboundMessage, { type: "start_workspace_script_response" }>["payload"]
  > {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "start_workspace_script_request",
        workspaceId,
        scriptName,
      },
      responseType: "start_workspace_script_response",
    });
  }

  async listWorkspaceScripts(
    workspaceId: string,
    requestId?: string,
  ): Promise<
    Extract<SessionOutboundMessage, { type: "workspace.script.list.response" }>["payload"]
  > {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "workspace.script.list.request", workspaceId },
      responseType: "workspace.script.list.response",
    });
  }

  async startWorkspaceScriptWithStatus(
    workspaceId: string,
    scriptName: string,
    requestId?: string,
  ): Promise<
    Extract<SessionOutboundMessage, { type: "workspace.script.start.response" }>["payload"]
  > {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "workspace.script.start.request", workspaceId, scriptName },
      responseType: "workspace.script.start.response",
    });
  }

  async stopWorkspaceScript(
    workspaceId: string,
    scriptName: string,
    requestId?: string,
  ): Promise<
    Extract<SessionOutboundMessage, { type: "workspace.script.stop.response" }>["payload"]
  > {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "workspace.script.stop.request", workspaceId, scriptName },
      responseType: "workspace.script.stop.response",
    });
  }

  /** Tunnel providers the host's plugins registered (ADR-0079); empty until one is turned on. */
  async listTunnelProviders(): Promise<
    import("@jagentdesk/protocol/tunnels").TunnelProviderInfo[]
  > {
    const result = await this.sendCorrelatedSessionRequest({
      message: { type: "tunnel.providers.list.request" },
      responseType: "tunnel.providers.list.response",
    });
    return result.providers;
  }

  /** Paseo #11490: share a running service through a tunnel provider (`workspaceScriptTunnels`). */
  async openWorkspaceScriptTunnel(
    workspaceId: string,
    scriptName: string,
    providerId: string,
  ): Promise<
    Extract<SessionOutboundMessage, { type: "workspace.script.tunnel.open.response" }>["payload"]
  > {
    return this.sendCorrelatedSessionRequest({
      message: {
        type: "workspace.script.tunnel.open.request",
        workspaceId,
        scriptName,
        providerId,
      },
      responseType: "workspace.script.tunnel.open.response",
      // Opening waits for the provider to report a public URL.
      timeout: 0,
    });
  }

  async closeWorkspaceScriptTunnel(
    workspaceId: string,
    scriptName: string,
  ): Promise<
    Extract<SessionOutboundMessage, { type: "workspace.script.tunnel.close.response" }>["payload"]
  > {
    return this.sendCorrelatedSessionRequest({
      message: { type: "workspace.script.tunnel.close.request", workspaceId, scriptName },
      responseType: "workspace.script.tunnel.close.response",
    });
  }

  async archiveWorkspace(
    workspaceId: string,
    requestId?: string,
    options?: { force?: boolean },
  ): Promise<ArchiveWorkspacePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "archive_workspace_request",
        workspaceId,
        ...(options?.force === true ? { force: true } : {}),
      },
      responseType: "archive_workspace_response",
      // Archive may wait for a queued checkout operation and then run teardown/manager removal,
      // each bounded on the daemon; wait for the terminal response or transport disconnect.
      timeout: 0,
    });
  }

  async fetchWorkspaceSetupStatus(
    workspaceId: string,
    requestId?: string,
  ): Promise<WorkspaceSetupStatusPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "workspace_setup_status_request",
        workspaceId,
      },
      responseType: "workspace_setup_status_response",
    });
  }

  // ============================================================================
  // Agent Lifecycle
  // ============================================================================

  private readonly creations = new CreationClient({
    supports: (feature) => {
      return this.lastServerInfoMessage?.features?.[feature] === true;
    },
    requestId: () => this.createRequestId(),
    request: (kind, input) =>
      kind === "workspace"
        ? this.sendCorrelatedSessionRequest({
            requestId: input.requestId as string | undefined,
            message: { ...input, type: "workspace.create.request" },
            responseType: "workspace.create.response",
            timeout: 0,
          })
        : this.sendCorrelatedSessionRequest({
            requestId: input.requestId as string | undefined,
            message: { ...input, type: "agent.create.request" },
            responseType: "agent.create.response",
            timeout: 0,
          }),
    observe: (kind, idempotencyKey, next, error) => {
      const observation = this.owned.observe<
        CorrelatedResponsePayload<"creation.subscribe.response">
      >(async (accept) =>
        this.sendCorrelatedSessionRequest({
          message: { type: "creation.subscribe.request", kind, idempotencyKey },
          responseType: "creation.subscribe.response",
          selectPayload: (payload) => {
            accept(payload);
            return payload;
          },
        }),
      );
      observation.subscribe({
        snapshot: (result) => next(result.snapshot),
        update: (message) => {
          if (message.type === "workspace.create.update" || message.type === "agent.create.update")
            next(message.payload);
        },
        error,
      });
      return () => {
        void observation.release().catch(error);
      };
    },
    legacyAgent: (input) => this.createLegacyAgent(input),
    legacyWorkspace: (input) => this.createLegacyWorkspace(input, input.requestId),
  });

  // Entity metadata is gated once at the transport boundary.
  private requireEntityMetadata(): void {
    if (this.lastServerInfoMessage?.features?.entityMetadata !== true) {
      throw new Error("Update the host to use metadata.");
    }
  }

  private resubscribeCheckoutDiffSubscriptions(): void {
    if (this.checkoutDiffSubscriptions.size === 0) {
      return;
    }
    for (const [subscriptionId, subscription] of this.checkoutDiffSubscriptions) {
      const message = SessionInboundMessageSchema.parse({
        type: "subscribe_checkout_diff_request",
        subscriptionId,
        cwd: subscription.cwd,
        compare: subscription.compare,
        requestId: this.createRequestId(),
      });
      this.sendSessionMessage(message);
    }
  }

  private resubscribeTerminalDirectorySubscriptions(): void {
    if (this.terminalDirectorySubscriptions.size === 0) {
      return;
    }
    for (const subscription of this.terminalDirectorySubscriptions.values()) {
      this.sendSessionMessage({
        type: "subscribe_terminals_request",
        cwd: subscription.cwd,
        ...(subscription.workspaceId !== undefined
          ? { workspaceId: subscription.workspaceId }
          : {}),
      });
    }
  }

  private resubscribeFileSubscriptions(): void {
    for (const [subscriptionId, subscription] of this.fileSubscriptions) {
      void this.sendCorrelatedSessionRequest({
        message: {
          type: "fs.file.subscribe.request",
          cwd: subscription.cwd,
          path: subscription.path,
          subscriptionId,
        },
        responseType: "fs.file.subscribe.response",
      })
        .then((payload) => subscription.onUpdate(payload.initial))
        .catch(() => undefined);
    }
  }

  private resubscribeLogSubscriptions(): void {
    for (const [subscriptionId, subscription] of this.logSubscriptions) {
      void this.sendCorrelatedSessionRequest({
        message: {
          type: "cluster/logs/subscribe",
          id: subscription.id,
          subscriptionId,
          namespace: subscription.namespace,
          pod: subscription.pod,
          ...(subscription.container ? { container: subscription.container } : {}),
        },
        responseType: "cluster/logs/subscribe/response",
      }).catch(() => undefined);
    }
  }

  async createAgent(options: CreateAgentRequestOptions): Promise<AgentSnapshotPayload> {
    if (options.git !== undefined || options.worktreeName !== undefined) {
      throw new Error(
        "Legacy git/worktreeName agent placement was removed. Use createWorkspace({ source, agent, idempotencyKey }) or create a workspace first and pass workspaceId.",
      );
    }
    if (options.background !== undefined) this.requireBackgroundCreation(options);
    if (options.metadata !== undefined) this.requireEntityMetadata();
    const config = resolveAgentConfig(options);
    const result = await this.creations.createAgent({
      ...options,
      config: this.carriesLegacyOptions(config)
        ? await this.routeLegacyCreateConfig(config)
        : config,
    });
    if (result.error || !result.agent) throw new Error(result.error ?? "Agent creation failed");
    return result.agent;
  }

  private async createLegacyAgent(
    options: CreateAgentRequestOptions,
  ): Promise<AgentSnapshotPayload> {
    const requestId = this.createRequestId(options.requestId);
    const config = resolveAgentConfig(options);

    const message = SessionInboundMessageSchema.parse({
      type: "create_agent_request",
      requestId,
      config,
      ...(options.env ? { env: options.env } : {}),
      ...(options.workspaceId !== undefined ? { workspaceId: options.workspaceId } : {}),
      ...(options.callerAgentId !== undefined ? { callerAgentId: options.callerAgentId } : {}),
      ...(options.initialPrompt ? { initialPrompt: options.initialPrompt } : {}),
      idempotencyKey: options.idempotencyKey,
      ...(options.clientMessageId ? { clientMessageId: options.clientMessageId } : {}),
      ...(options.outputSchema ? { outputSchema: options.outputSchema } : {}),
      ...(options.images && options.images.length > 0 ? { images: options.images } : {}),
      ...(options.attachments && options.attachments.length > 0
        ? { attachments: options.attachments }
        : {}),
      ...(options.git ? { git: options.git } : {}),
      ...(options.worktree ? { worktree: options.worktree } : {}),
      ...(options.autoArchive !== undefined ? { autoArchive: options.autoArchive } : {}),
      ...(options.background !== undefined ? { background: options.background } : {}),
      ...(options.worktreeName ? { worktreeName: options.worktreeName } : {}),
      ...(options.labels && Object.keys(options.labels).length > 0
        ? { labels: options.labels }
        : {}),
    });

    const status = await this.sendRequest({
      requestId,
      message,
      options: { skipQueue: true },
      select: (msg) => {
        if (msg.type !== "status") {
          return null;
        }
        const created = AgentCreatedStatusPayloadSchema.safeParse(msg.payload);
        if (created.success && created.data.requestId === requestId) {
          return created.data;
        }
        const failed = AgentCreateFailedStatusPayloadSchema.safeParse(msg.payload);
        if (failed.success && failed.data.requestId === requestId) {
          return failed.data;
        }
        return null;
      },
    });
    if (status.status === "agent_create_failed") {
      throw new Error(status.error);
    }

    return status.agent;
  }

  /**
   * A legacy daemon reads control options as `featureValues`, and which options are controls
   * depends on the config (Claude's differ by model), so a create that carries options first lists
   * the controls for its own config. Callers never prime anything.
   */
  private carriesLegacyOptions(config: AgentSessionConfig): boolean {
    return (
      this.legacyProviderOptions() !== null && Object.keys(config.providerOptions ?? {}).length > 0
    );
  }

  private async routeLegacyCreateConfig(config: AgentSessionConfig): Promise<AgentSessionConfig> {
    const payload = await this.listProviderFeatures({
      provider: config.provider,
      cwd: config.cwd || "~",
      ...(config.modeId ? { modeId: config.modeId } : {}),
      ...(config.model ? { model: config.model } : {}),
      ...(config.thinkingOptionId ? { thinkingOptionId: config.thinkingOptionId } : {}),
      featureValues: config.providerOptions,
    });
    if (payload.error) throw new Error(payload.error);
    return this.legacyOptions.routeCreateConfig(
      config,
      new Set((payload.features ?? []).map((feature) => feature.id)),
    );
  }

  async deleteAgent(agentId: string): Promise<void> {
    const requestId = this.createRequestId();
    const message = SessionInboundMessageSchema.parse({
      type: "delete_agent_request",
      agentId,
      requestId,
    });
    await this.sendRequest({
      requestId,
      message,
      options: { skipQueue: true },
      select: (msg) => {
        if (msg.type !== "agent_deleted") {
          return null;
        }
        if (msg.payload.requestId !== requestId) {
          return null;
        }
        return msg.payload;
      },
    });
  }

  async archiveAgent(agentId: string): Promise<{ archivedAt: string }> {
    const requestId = this.createRequestId();
    const message = SessionInboundMessageSchema.parse({
      type: "archive_agent_request",
      agentId,
      requestId,
    });
    const result = await this.sendRequest({
      requestId,
      message,
      options: { skipQueue: true },
      select: (msg) => {
        if (msg.type !== "agent_archived") {
          return null;
        }
        if (msg.payload.requestId !== requestId) {
          return null;
        }
        return msg.payload;
      },
    });
    return { archivedAt: result.archivedAt };
  }

  async detachAgent(agentId: string): Promise<void> {
    const payload = await this.sendNamespacedCorrelatedSessionRequest<"agent.detach.response">({
      message: {
        type: "agent.detach.request",
        agentId,
      },
    });
    if (!payload.accepted) {
      throw new Error(payload.error ?? "detachAgent rejected");
    }
  }

  async updateAgent(
    agentId: string,
    updates: { name?: string; labels?: Record<string, string> },
  ): Promise<void> {
    const requestId = this.createRequestId();
    const message = SessionInboundMessageSchema.parse({
      type: "update_agent_request",
      agentId,
      ...(updates.name !== undefined ? { name: updates.name } : {}),
      ...(updates.labels && Object.keys(updates.labels).length > 0
        ? { labels: updates.labels }
        : {}),
      requestId,
    });
    const payload = await this.sendRequest({
      requestId,
      message,
      options: { skipQueue: true },
      select: (msg) => {
        if (msg.type !== "update_agent_response") {
          return null;
        }
        if (msg.payload.requestId !== requestId) {
          return null;
        }
        return msg.payload;
      },
    });
    if (!payload.accepted) {
      throw new Error(payload.error ?? "updateAgent rejected");
    }
  }

  async renameProject(
    projectId: string,
    customName: string | null,
    requestId?: string,
  ): Promise<{ customName: string | null }> {
    const payload = await this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "project.rename.request",
        projectId,
        customName,
      },
      responseType: "project.rename.response",
    });
    if (!payload.accepted) {
      throw new Error(payload.error ?? "renameProject rejected");
    }
    return { customName: payload.customName };
  }

  async setProjectIcon(
    projectId: string,
    source: ProjectIconSource,
    requestId?: string,
  ): Promise<void> {
    const payload = await this.sendNamespacedCorrelatedSessionRequest<"project.icon.set.response">({
      requestId,
      message: { type: "project.icon.set.request", projectId, source },
    });
    if (!payload.accepted) throw new Error(payload.error ?? "setProjectIcon rejected");
  }

  async removeProject(
    projectId: string,
    requestId?: string,
  ): Promise<{ removedWorkspaceIds: string[] }> {
    const payload = await this.sendNamespacedCorrelatedSessionRequest<"project.remove.response">({
      requestId,
      message: {
        type: "project.remove.request",
        projectId,
      },
    });
    if (!payload.accepted) {
      throw new Error(payload.error ?? "removeProject rejected");
    }
    return { removedWorkspaceIds: payload.removedWorkspaceIds };
  }

  /** Top-level keys replace; `null` removes the key. Resolves to the agent's metadata afterwards. */
  async setAgentMetadata(
    agentId: string,
    patch: Record<string, JsonValue>,
    requestId?: string,
  ): Promise<Record<string, JsonValue>> {
    this.requireEntityMetadata();
    const payload =
      await this.sendNamespacedCorrelatedSessionRequest<"agent.metadata.update.response">({
        requestId,
        message: { type: "agent.metadata.update.request", agentId, patch },
      });
    if (!payload.accepted || !payload.metadata) {
      throw new Error(payload.error ?? "setAgentMetadata rejected");
    }
    return payload.metadata;
  }

  /** Top-level keys replace; `null` removes the key. Resolves to the workspace's metadata afterwards. */
  async setWorkspaceMetadata(
    workspaceId: string,
    patch: Record<string, JsonValue>,
    requestId?: string,
  ): Promise<Record<string, JsonValue>> {
    this.requireEntityMetadata();
    const payload =
      await this.sendNamespacedCorrelatedSessionRequest<"workspace.metadata.update.response">({
        requestId,
        message: { type: "workspace.metadata.update.request", workspaceId, patch },
      });
    if (!payload.accepted || !payload.metadata) {
      throw new Error(payload.error ?? "setWorkspaceMetadata rejected");
    }
    return payload.metadata;
  }

  async setWorkspaceTitle(
    workspaceId: string,
    title: string | null,
    requestId?: string,
  ): Promise<{ title: string | null }> {
    const payload = await this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "workspace.title.set.request",
        workspaceId,
        title,
      },
      responseType: "workspace.title.set.response",
    });
    if (!payload.accepted) {
      throw new Error(payload.error ?? "setWorkspaceTitle rejected");
    }
    return { title: payload.title };
  }

  async setWorkspacePinned(
    workspaceId: string,
    pinned: boolean,
    requestId?: string,
  ): Promise<{ pinnedAt: string | null }> {
    const payload = await this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "workspace.pin.set.request",
        workspaceId,
        pinned,
      },
      responseType: "workspace.pin.set.response",
    });
    if (!payload.accepted) {
      throw new Error(payload.error ?? "setWorkspacePinned rejected");
    }
    return { pinnedAt: payload.pinnedAt };
  }

  async setWorkspaceBaseBranch(options: {
    workspaceId: string;
    baseRef: string;
    requestId?: string;
  }): Promise<{ baseRef: string | null }> {
    const { requestId, workspaceId, baseRef } = options;
    const payload =
      await this.sendNamespacedCorrelatedSessionRequest<"workspace.base_branch.set.response">({
        requestId,
        message: { type: "workspace.base_branch.set.request", workspaceId, baseRef },
      });
    if (!payload.accepted)
      throw new Error(payload.error ?? "Changing the workspace base branch failed");
    return { baseRef: payload.baseRef };
  }

  async inspectWorkspaceRecovery(
    workspaceId: string,
    requestId?: string,
  ): Promise<WorkspaceRecoveryState> {
    const payload =
      await this.sendNamespacedCorrelatedSessionRequest<"workspace.recovery.inspect.response">({
        requestId,
        message: {
          type: "workspace.recovery.inspect.request",
          workspaceId,
        },
      });
    return payload.state;
  }

  async restoreWorkspace(workspaceId: string, requestId?: string): Promise<void> {
    const payload =
      await this.sendNamespacedCorrelatedSessionRequest<"workspace.recovery.restore.response">({
        requestId,
        message: {
          type: "workspace.recovery.restore.request",
          workspaceId,
        },
        // Restore may wait behind an active archive/removal before running a bounded restore stage;
        // wait for the terminal response or transport disconnect instead of timing out mid-workflow.
        timeout: 0,
      });
    if (!payload.accepted) {
      throw new Error(payload.error ?? "Workspace recovery was rejected by the host");
    }
  }

  /** Rejects when the host could not put the workspace back; an old host has no such RPC. */
  async undoWorkspaceArchive(workspaceId: string, requestId?: string): Promise<void> {
    const payload =
      await this.sendNamespacedCorrelatedSessionRequest<"workspace.archive.undo.response">({
        requestId,
        message: {
          type: "workspace.archive.undo.request",
          workspaceId,
        },
        // Undo may wait for an in-flight archive to settle and then recreate the worktree;
        // wait for the terminal response or transport disconnect.
        timeout: 0,
      });
    if (!payload.accepted) {
      throw new Error(payload.error ?? "The host could not undo the workspace archive");
    }
  }

  async resumeAgent(
    handle: AgentPersistenceHandle,
    overrides?: Partial<AgentSessionConfig>,
  ): Promise<AgentSnapshotPayload> {
    const requestId = this.createRequestId();
    const message = SessionInboundMessageSchema.parse({
      type: "resume_agent_request",
      requestId,
      handle,
      ...(overrides ? { overrides } : {}),
    });

    const status = await this.sendRequest({
      requestId,
      message,
      options: { skipQueue: true },
      select: (msg) => {
        if (msg.type !== "status") {
          return null;
        }
        const resumed = AgentResumedStatusPayloadSchema.safeParse(msg.payload);
        if (resumed.success && resumed.data.requestId === requestId) {
          return resumed.data;
        }
        return null;
      },
    });

    return status.agent;
  }

  async importAgent(input: ImportAgentInput): Promise<AgentSnapshotPayload> {
    const requestId = this.createRequestId();
    const message = SessionInboundMessageSchema.parse({
      type: "import_agent_request",
      requestId,
      ...("providerId" in input
        ? { providerId: input.providerId, providerHandleId: input.providerHandleId }
        : { provider: input.provider, sessionId: input.sessionId }),
      ...(input.cwd ? { cwd: input.cwd } : {}),
      ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
      ...(input.newWorkspace ? { newWorkspace: true } : {}),
      ...(input.labels && Object.keys(input.labels).length > 0 ? { labels: input.labels } : {}),
    });

    const status = await this.sendRequest({
      requestId,
      message,
      options: { skipQueue: true },
      select: (msg) => {
        if (msg.type !== "status") {
          return null;
        }
        const resumed = AgentResumedStatusPayloadSchema.safeParse(msg.payload);
        if (resumed.success && resumed.data.requestId === requestId) {
          return resumed.data;
        }

        const failed = AgentCreateFailedStatusPayloadSchema.safeParse(msg.payload);
        if (failed.success && failed.data.requestId === requestId) {
          return failed.data;
        }

        return null;
      },
    });

    if (status.status === "agent_create_failed") {
      throw new Error(status.error);
    }

    return status.agent;
  }

  async refreshAgent(agentId: string, requestId?: string): Promise<AgentRefreshedStatusPayload> {
    const resolvedRequestId = this.createRequestId(requestId);
    const message = SessionInboundMessageSchema.parse({
      type: "refresh_agent_request",
      agentId,
      requestId: resolvedRequestId,
    });
    return this.sendRequest({
      requestId: resolvedRequestId,
      message,
      options: { skipQueue: true },
      select: (msg) => {
        if (msg.type !== "status") {
          return null;
        }
        const refreshed = AgentRefreshedStatusPayloadSchema.safeParse(msg.payload);
        if (refreshed.success && refreshed.data.requestId === resolvedRequestId) {
          return refreshed.data;
        }
        return null;
      },
    });
  }

  async fetchAgentTimeline(
    agentId: string,
    options: FetchAgentTimelineOptions = {},
  ): Promise<FetchAgentTimelinePayload> {
    // COMPAT(wholeTurnTimeline): added in v0.9.59 (#8010); remove after 2027-05-25 once the daemon floor supports whole-turn pages.
    // Reading history predates this capability and must keep working on older hosts.
    const supportsWholeTurns = this.lastServerInfoMessage?.features?.wholeTurnTimeline === true;
    const resolvedRequestId = this.createRequestId(options.requestId);
    const message = SessionInboundMessageSchema.parse({
      type: "fetch_agent_timeline_request",
      ...(supportsWholeTurns && options.wholeTurns !== undefined
        ? { wholeTurns: options.wholeTurns }
        : {}),
      agentId,
      requestId: resolvedRequestId,
      ...(options.direction ? { direction: options.direction } : {}),
      ...(options.cursor ? { cursor: options.cursor } : {}),
      ...(typeof options.limit === "number" ? { limit: options.limit } : {}),
      ...(options.projection ? { projection: options.projection } : {}),
      ...(options.mergeWindow === true ? { mergeWindow: true } : {}),
    });

    const payload = await this.sendRequest({
      requestId: resolvedRequestId,
      message,
      timeout: options.timeout,
      options: { skipQueue: true },
      select: (msg) => {
        if (msg.type !== "fetch_agent_timeline_response") {
          return null;
        }
        if (msg.payload.requestId !== resolvedRequestId) {
          return null;
        }
        return msg.payload;
      },
    });

    if (payload.error) {
      throw new Error(payload.error);
    }

    return payload;
  }

  async listAgentTimelinePrompts(
    agentId: string,
    options: { requestId?: string; timeout?: number } = {},
  ): Promise<AgentTimelinePromptIndexPayload> {
    const requestId = this.createRequestId(options.requestId);
    const message = SessionInboundMessageSchema.parse({
      type: "agent.timeline.list_prompts.request",
      agentId,
      requestId,
    });
    const payload = await this.sendRequest({
      requestId,
      message,
      timeout: options.timeout,
      options: { skipQueue: true },
      select: (response) =>
        response.type === "agent.timeline.list_prompts.response" &&
        response.payload.requestId === requestId
          ? response.payload
          : null,
    });
    if (payload.error) {
      throw new Error(payload.error);
    }
    return payload;
  }

  async searchAgentTimeline({
    agentId,
    query,
    cursor,
    requestId: requestIdOption,
    timeout,
  }: AgentTimelineSearchOptions & {
    requestId?: string;
    timeout?: number;
  }): Promise<AgentTimelineSearchPayload> {
    const requestId = this.createRequestId(requestIdOption);
    const message = SessionInboundMessageSchema.parse({
      type: "agent.timeline.search.request",
      agentId,
      query,
      requestId,
      ...(cursor !== undefined ? { cursor } : {}),
    });
    const payload = await this.sendRequest({
      requestId,
      message,
      timeout,
      options: { skipQueue: true },
      select: (response) =>
        response.type === "agent.timeline.search.response" &&
        response.payload.requestId === requestId
          ? response.payload
          : null,
    });
    if (payload.error) {
      throw new Error(payload.error);
    }
    return payload;
  }

  async listProviderSubagents(
    parentAgentId: string,
    options: { requestId?: string; timeout?: number } = {},
  ): Promise<ProviderSubagentListPayload> {
    const requestId = this.createRequestId(options.requestId);
    const message = SessionInboundMessageSchema.parse({
      type: "agent.provider_subagents.list.request",
      parentAgentId,
      requestId,
    });
    const payload = await this.sendRequest({
      requestId,
      message,
      timeout: options.timeout,
      options: { skipQueue: true },
      select: (response) =>
        response.type === "agent.provider_subagents.list.response" &&
        response.payload.requestId === requestId
          ? response.payload
          : null,
    });
    if (payload.error) {
      throw new Error(payload.error);
    }
    return payload;
  }

  async listAgentBackgroundWork(
    agentId: string,
    options: { requestId?: string; timeout?: number } = {},
  ): Promise<AgentBackgroundWorkItem[]> {
    this.assertAgentBackgroundWorkSupported();
    const payload =
      await this.sendNamespacedCorrelatedSessionRequest<"agent.background_work.list.response">({
        requestId: options.requestId,
        timeout: options.timeout,
        message: { type: "agent.background_work.list.request", agentId },
      });
    if (payload.error) throw new Error(payload.error);
    return payload.items;
  }

  async stopAgentBackgroundWork(
    agentId: string,
    item: AgentBackgroundWorkItem,
    options: { requestId?: string; timeout?: number } = {},
  ): Promise<void> {
    // COMPAT(agentBackgroundWorkStop): added after v0.15.0, remove after 2027-05-03.
    if (this.lastServerInfoMessage?.features?.agentBackgroundWorkStop !== true)
      throw new Error("Update the host to stop background work.");
    if (!item.canStop || !item.stopToken) throw new Error("Background work cannot be stopped.");
    const payload =
      await this.sendNamespacedCorrelatedSessionRequest<"agent.background_work.stop.response">({
        requestId: options.requestId,
        timeout: options.timeout ?? 30000,
        message: {
          type: "agent.background_work.stop.request",
          agentId,
          itemId: item.id,
          stopToken: item.stopToken,
        },
      });
    if (payload.error) throw new Error(payload.error);
  }

  observeAgentBackgroundWork(
    options: { signal?: AbortSignal } = {},
  ): OwnedSubscription<CorrelatedResponsePayload<"session.events.set_subscription.response">> {
    this.assertAgentBackgroundWorkSupported();
    return this.observeEvents(["agent.background_work.update"], options);
  }

  /** ADR-0062: one background item's detail, live or recently ended. */
  async getAgentBackgroundWorkDetail(
    agentId: string,
    itemId: string,
    options: { requestId?: string; timeout?: number } = {},
  ): Promise<AgentBackgroundWorkDetail> {
    this.assertBackgroundWorkOutputSupported();
    const payload =
      await this.sendNamespacedCorrelatedSessionRequest<"agent.background_work.get_detail.response">(
        {
          requestId: options.requestId,
          timeout: options.timeout,
          message: { type: "agent.background_work.get_detail.request", agentId, itemId },
        },
      );
    if (payload.error || !payload.detail)
      throw new Error(payload.error ?? "Background work not found");
    return payload.detail;
  }

  /**
   * ADR-0062: follows one background item's output. The first push carries the tail with
   * `reset: true`. The subscription does not survive a reconnect; subscribe again.
   */
  async subscribeAgentBackgroundWorkOutput(input: {
    agentId: string;
    itemId: string;
    /** ADR-0064: one of the detail's `sources`; the provider's output when absent. */
    sourceId?: string;
    onOutput: (output: AgentBackgroundWorkOutputPayload) => void;
    timeout?: number;
  }): Promise<() => void> {
    this.assertBackgroundWorkOutputSupported();
    // COMPAT(backgroundWorkSources): added in v0.12.3, remove gate after 2027-05-28.
    if (
      input.sourceId !== undefined &&
      this.lastServerInfoMessage?.features?.backgroundWorkSources !== true
    ) {
      throw new Error("Update the host to see a background task's output files.");
    }
    const subscriptionId = this.createRequestId();
    const release = this.on("agent.background_work.output", (message) => {
      if (message.payload.subscriptionId === subscriptionId) input.onOutput(message.payload);
    });
    try {
      const payload =
        await this.sendNamespacedCorrelatedSessionRequest<"agent.background_work.output.subscribe.response">(
          {
            timeout: input.timeout,
            message: {
              type: "agent.background_work.output.subscribe.request",
              agentId: input.agentId,
              itemId: input.itemId,
              subscriptionId,
              ...(input.sourceId !== undefined ? { sourceId: input.sourceId } : {}),
            },
          },
        );
      if (payload.error) throw new Error(payload.error);
    } catch (error) {
      release();
      throw error;
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      release();
      if (this.connectionState.status !== "connected") return;
      void this.sendNamespacedCorrelatedSessionRequest<"agent.background_work.output.unsubscribe.response">(
        {
          message: { type: "agent.background_work.output.unsubscribe.request", subscriptionId },
        },
      ).catch(() => undefined);
    };
  }

  /** ADR-0073: the agent's progress board and what the daemon infers, sampled once. */
  async getAgentProgress(agentId: string, options?: { timeout?: number }): Promise<AgentProgress> {
    // COMPAT(agentProgress): added in v0.12.6, remove gate after 2027-06-01.
    if (this.lastServerInfoMessage?.features?.agentProgress !== true) {
      throw new Error("Update the host to see the agent's progress.");
    }
    const payload =
      await this.sendNamespacedCorrelatedSessionRequest<"agent.progress.get.response">({
        timeout: options?.timeout,
        message: { type: "agent.progress.get.request", agentId },
      });
    if (payload.error || !payload.progress) throw new Error(payload.error ?? "No progress");
    return payload.progress;
  }

  /**
   * ADR-0073: follows the agent's progress. The daemon samples coders every 15 s only while a
   * subscription is open and pushes the whole progress when anything changed. The first value
   * comes with the response. The subscription does not survive a reconnect; subscribe again.
   */
  async subscribeAgentProgress(input: {
    agentId: string;
    onProgress: (progress: AgentProgress) => void;
    timeout?: number;
  }): Promise<() => void> {
    // COMPAT(agentProgress): added in v0.12.6, remove gate after 2027-06-01.
    if (this.lastServerInfoMessage?.features?.agentProgress !== true) {
      throw new Error("Update the host to see the agent's progress.");
    }
    const subscriptionId = this.createRequestId();
    const release = this.on("agent.progress.changed", (message) => {
      if (message.payload.subscriptionId === subscriptionId)
        input.onProgress(message.payload.progress);
    });
    try {
      const payload =
        await this.sendNamespacedCorrelatedSessionRequest<"agent.progress.subscribe.response">({
          timeout: input.timeout,
          message: {
            type: "agent.progress.subscribe.request",
            agentId: input.agentId,
            subscriptionId,
          },
        });
      if (payload.error || !payload.progress) throw new Error(payload.error ?? "No progress");
      input.onProgress(payload.progress);
    } catch (error) {
      release();
      throw error;
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      release();
      if (this.connectionState.status !== "connected") return;
      void this.sendNamespacedCorrelatedSessionRequest<"agent.progress.unsubscribe.response">({
        message: { type: "agent.progress.unsubscribe.request", subscriptionId },
      }).catch(() => undefined);
    };
  }

  /**
   * ADR-0073 §7: follows the processes the agent left running detached (found by its
   * JAGENTDESK_AGENT_ID). The daemon samples them every 15 s only while a subscription is open and
   * pushes the whole list when a group changed. The first value comes with the response. The
   * subscription does not survive a reconnect; subscribe again.
   */
  async subscribeAgentDetached(input: {
    agentId: string;
    onDetached: (detached: AgentDetached) => void;
    timeout?: number;
  }): Promise<() => void> {
    // COMPAT(agentDetached): added in v0.12.6, remove gate after 2027-06-01.
    if (this.lastServerInfoMessage?.features?.agentDetached !== true) {
      throw new Error("Update the host to see detached processes.");
    }
    const subscriptionId = this.createRequestId();
    const release = this.on("agent.detached.changed", (message) => {
      if (message.payload.subscriptionId === subscriptionId)
        input.onDetached(message.payload.detached);
    });
    try {
      const payload =
        await this.sendNamespacedCorrelatedSessionRequest<"agent.detached.subscribe.response">({
          timeout: input.timeout,
          message: {
            type: "agent.detached.subscribe.request",
            agentId: input.agentId,
            subscriptionId,
          },
        });
      if (payload.error || !payload.detached) throw new Error(payload.error ?? "No processes");
      input.onDetached(payload.detached);
    } catch (error) {
      release();
      throw error;
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      release();
      if (this.connectionState.status !== "connected") return;
      void this.sendNamespacedCorrelatedSessionRequest<"agent.detached.unsubscribe.response">({
        message: { type: "agent.detached.unsubscribe.request", subscriptionId },
      }).catch(() => undefined);
    };
  }

  /** ADR-0073 §7: SIGTERM to one detached group. Resolves with the number of processes signalled. */
  async stopAgentDetachedGroup(input: {
    agentId: string;
    groupId: string;
    timeout?: number;
  }): Promise<number> {
    const payload =
      await this.sendNamespacedCorrelatedSessionRequest<"agent.detached.stop.response">({
        timeout: input.timeout,
        message: {
          type: "agent.detached.stop.request",
          agentId: input.agentId,
          groupId: input.groupId,
        },
      });
    if (payload.error) throw new Error(payload.error);
    return payload.signalled;
  }

  /** ADR-0075 §3: SIGTERM to every detached group of the agent. Resolves with the processes signalled. */
  async stopAgentDetachedAll(input: { agentId: string; timeout?: number }): Promise<number> {
    const payload =
      await this.sendNamespacedCorrelatedSessionRequest<"agent.detached.stop_all.response">({
        timeout: input.timeout,
        message: { type: "agent.detached.stop_all.request", agentId: input.agentId },
      });
    if (payload.error) throw new Error(payload.error);
    return payload.signalled;
  }

  /**
   * ADR-0068: follows one background item's process tree and milestones. Every push is a whole
   * snapshot. The subscription does not survive a reconnect; subscribe again.
   */
  async subscribeAgentBackgroundWorkActivity(input: {
    agentId: string;
    itemId: string;
    onActivity: (activity: AgentBackgroundWorkActivity) => void;
    timeout?: number;
  }): Promise<() => void> {
    // COMPAT(backgroundWorkActivity): added in v0.12.4, remove gate after 2027-05-29.
    if (this.lastServerInfoMessage?.features?.backgroundWorkActivity !== true) {
      throw new Error("Update the host to see a background task's activity.");
    }
    const subscriptionId = this.createRequestId();
    const release = this.on("agent.background_work.activity", (message) => {
      if (message.payload.subscriptionId === subscriptionId)
        input.onActivity(message.payload.activity);
    });
    try {
      const payload =
        await this.sendNamespacedCorrelatedSessionRequest<"agent.background_work.activity.subscribe.response">(
          {
            timeout: input.timeout,
            message: {
              type: "agent.background_work.activity.subscribe.request",
              agentId: input.agentId,
              itemId: input.itemId,
              subscriptionId,
            },
          },
        );
      if (payload.error) throw new Error(payload.error);
    } catch (error) {
      release();
      throw error;
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      release();
      if (this.connectionState.status !== "connected") return;
      void this.sendNamespacedCorrelatedSessionRequest<"agent.background_work.activity.unsubscribe.response">(
        {
          message: { type: "agent.background_work.activity.unsubscribe.request", subscriptionId },
        },
      ).catch(() => undefined);
    };
  }

  private assertBackgroundWorkOutputSupported(): void {
    // COMPAT(backgroundWorkOutput): added in v0.12.0, remove gate after 2027-05-27.
    if (this.lastServerInfoMessage?.features?.backgroundWorkOutput !== true) {
      throw new Error("Update the host to see a background task's output.");
    }
  }

  private assertAgentBackgroundWorkSupported(): void {
    // COMPAT(agentBackgroundWork): added after v0.11.0-beta.5, remove gate after 2027-04-06.
    if (this.lastServerInfoMessage?.features?.agentBackgroundWork !== true) {
      throw new Error("Update the host to see an agent's background work.");
    }
  }

  async listAgentQueue(
    agentId: string,
    options: SyncRequestOptions = {},
  ): Promise<AgentQueueListResult> {
    this.assertAgentMessageQueueSupported();
    const { items, meta } = await this.readSync(AgentQueueCollection, { agentId }, options);
    return { held: meta.held, items: [...items] };
  }

  /** The agent's queue, kept current while subscribed. */
  agentQueue(agentId: string): AgentQueueStore {
    this.assertAgentMessageQueueSupported();
    return this.sync(AgentQueueCollection, { agentId });
  }

  // A failed subscription request that is not a host answer means the connection is unusable.
  private observeSync<T extends { subscriptionId: string }>(
    request: (accept: (value: T) => void) => Promise<T>,
  ): OwnedSubscription<T> {
    let resetSource = false;
    return this.owned.observe(
      async (accept) => {
        resetSource = false;
        try {
          return await request(accept);
        } catch (error) {
          resetSource =
            !(error instanceof DaemonRpcError) &&
            !(error instanceof SyncRpcError) &&
            this.isConnected;
          throw error;
        }
      },
      undefined,
      () => {
        if (resetSource) {
          this.disposeTransport(1001, "Subscription request failed");
          this.scheduleReconnect({ reason: "Subscription request failed" });
        }
      },
    );
  }

  async withdrawAgentQueueItem(
    agentId: string,
    messageId: string,
    options: { requestId?: string; timeout?: number } = {},
  ): Promise<AgentQueueWithdrawResult> {
    this.assertAgentMessageQueueSupported();
    const payload =
      await this.sendNamespacedCorrelatedSessionRequest<"agent.queue.withdraw.response">({
        requestId: options.requestId,
        timeout: options.timeout,
        message: { type: "agent.queue.withdraw.request", agentId, messageId },
      });
    if (payload.error) throw new Error(payload.error);
    if (payload.withdrawn) {
      if (!payload.item) throw new Error("Missing withdrawn queue item.");
      return { withdrawn: true, item: payload.item };
    }
    if (!payload.reason) throw new Error("Missing queue withdraw failure reason.");
    return { withdrawn: false, reason: payload.reason };
  }

  async promoteAgentQueueItem(
    agentId: string,
    messageId: string,
    activeTurnBehavior: ActiveTurnBehavior,
    options: { requestId?: string; timeout?: number } = {},
  ): Promise<AgentQueuePromoteResult> {
    this.assertAgentMessageQueueSupported();
    const payload =
      await this.sendNamespacedCorrelatedSessionRequest<"agent.queue.promote.response">({
        requestId: options.requestId,
        timeout: options.timeout,
        message: {
          type: "agent.queue.promote.request",
          agentId,
          messageId,
          activeTurnBehavior,
        },
      });
    if (payload.error) throw new Error(payload.error);
    if (payload.promoted) return { promoted: true };
    if (!payload.reason) throw new Error("Missing queue promote failure reason.");
    return { promoted: false, reason: payload.reason };
  }

  private assertAgentMessageQueueSupported(): void {
    // COMPAT(agentMessageQueue): added in v0.12.11, remove gate after 2027-06-01.
    if (this.lastServerInfoMessage?.features?.agentMessageQueue !== true) {
      throw new Error("Update the host to view or manage an agent's message queue.");
    }
  }

  async fetchProviderSubagentTimeline(
    parentAgentId: string,
    subagentId: string,
    options: FetchProviderSubagentTimelineOptions = {},
  ): Promise<ProviderSubagentTimelinePayload> {
    // COMPAT(projectedSubagentTimeline): added after v0.8.0, remove after 2027-03-14.
    if (this.lastServerInfoMessage?.features?.projectedSubagentTimeline !== true) {
      throw new Error("Update the host to view subagent conversations.");
    }
    const requestId = this.createRequestId(options.requestId);
    const message = SessionInboundMessageSchema.parse({
      type: "agent.provider_subagents.timeline.get.request",
      parentAgentId,
      subagentId,
      requestId,
      ...(options.direction ? { direction: options.direction } : {}),
      ...(options.cursor ? { cursor: options.cursor } : {}),
      ...(typeof options.limit === "number" ? { limit: options.limit } : {}),
    });
    const payload = await this.sendRequest({
      requestId,
      message,
      timeout: options.timeout,
      options: { skipQueue: true },
      select: (response) =>
        response.type === "agent.provider_subagents.timeline.get.response" &&
        response.payload.requestId === requestId
          ? response.payload
          : null,
    });
    if (payload.error) {
      throw new Error(payload.error);
    }
    return payload;
  }

  async setAgentTimelineSubscription(
    agentIds: string[],
    cursors?: Record<string, { epoch: string; seq: number }>,
  ): Promise<CorrelatedResponsePayload<"agent.timeline.set_subscription.response"> | void> {
    // COMPAT(selectiveAgentTimeline): added in v0.1.106. Old daemons keep their
    // legacy global stream and do not understand this RPC. Remove after
    // 2027-01-12 once the supported daemon floor is >= v0.1.106.
    if (!this.lastServerInfoMessage?.features?.selectiveAgentTimeline) {
      return;
    }

    const requestId = this.createRequestId();
    const normalizedAgentIds = [...new Set(agentIds)].sort();
    const message = SessionInboundMessageSchema.parse({
      type: "agent.timeline.set_subscription.request",
      agentIds: normalizedAgentIds,
      ...(cursors && this.lastServerInfoMessage.features?.timelineFreshnessCheck === true
        ? { cursors }
        : {}),
      requestId,
    });

    return this.sendRequest({
      requestId,
      message,
      options: { skipQueue: true },
      select: (response) => {
        if (response.type !== "agent.timeline.set_subscription.response") {
          return null;
        }
        return response.payload.requestId === requestId ? response.payload : null;
      },
    });
  }

  /**
   * Names the subagents whose transcript this client shows; the daemon sends live rows of only
   * those. Resolves false on a daemon that sends the rows of every subagent.
   */
  async setProviderSubagentTimelineSubscription(
    subagents: ReadonlyArray<{ parentAgentId: string; subagentId: string }>,
  ): Promise<boolean> {
    // COMPAT(selectiveSubagentTimeline): added in v0.16.0, remove gate after 2027-06-25.
    if (this.lastServerInfoMessage?.features?.selectiveSubagentTimeline !== true) return false;
    const requestId = this.createRequestId();
    await this.sendRequest({
      requestId,
      message: SessionInboundMessageSchema.parse({
        type: "agent.provider_subagents.timeline.set_subscription.request",
        subagents,
        requestId,
      }),
      options: { skipQueue: true },
      select: (response) =>
        response.type === "agent.provider_subagents.timeline.set_subscription.response" &&
        response.payload.requestId === requestId
          ? response.payload
          : null,
    });
    return true;
  }

  async buildAgentForkContext(
    agentId: string,
    options: AgentForkContextOptions = {},
  ): Promise<AgentForkContextPayload> {
    const resolvedRequestId = this.createRequestId(options.requestId);
    const message = SessionInboundMessageSchema.parse({
      type: "agent.fork_context.request",
      agentId,
      requestId: resolvedRequestId,
      ...(options.boundaryCursor ? { boundaryCursor: options.boundaryCursor } : {}),
      ...(options.boundaryMessageId ? { boundaryMessageId: options.boundaryMessageId } : {}),
    });

    const payload = await this.sendRequest({
      requestId: resolvedRequestId,
      message,
      timeout: 15000,
      options: { skipQueue: true },
      select: (msg) => {
        if (msg.type !== "agent.fork_context.response") {
          return null;
        }
        if (msg.payload.requestId !== resolvedRequestId) {
          return null;
        }
        return msg.payload;
      },
    });

    if (payload.error) {
      throw new Error(payload.error);
    }

    return payload;
  }

  /**
   * Fast fork (spec 41 §6): the daemon forks the provider conversation natively and answers with
   * the new agent. `code: "native_fork_unavailable"` means seed a new agent instead.
   */
  async forkAgent(
    agentId: string,
    options: AgentForkContextOptions & { forkAgentId?: string; title?: string } = {},
  ): Promise<AgentForkPayload> {
    const resolvedRequestId = this.createRequestId(options.requestId);
    const message = SessionInboundMessageSchema.parse({
      type: "agent.fork.request",
      agentId,
      requestId: resolvedRequestId,
      ...(options.boundaryCursor ? { boundaryCursor: options.boundaryCursor } : {}),
      ...(options.boundaryMessageId ? { boundaryMessageId: options.boundaryMessageId } : {}),
      ...(options.forkAgentId ? { forkAgentId: options.forkAgentId } : {}),
      ...(options.title ? { title: options.title } : {}),
    });
    return this.sendRequest({
      requestId: resolvedRequestId,
      message,
      timeout: 120_000,
      options: { skipQueue: true },
      select: (msg) => {
        if (msg.type !== "agent.fork.response") return null;
        if (msg.payload.requestId !== resolvedRequestId) return null;
        return msg.payload;
      },
    });
  }

  // ============================================================================
  // Agent Interaction
  // ============================================================================

  async sendAgentMessage(
    agentId: string,
    text: string,
    options: SendMessageOptions = {},
  ): Promise<AgentMessageReceipt> {
    const activeTurnBehavior = this.activeTurnBehaviorForHost(options);
    const requestId = this.createRequestId();
    const messageId = options.messageId ?? crypto.randomUUID();
    const message = SessionInboundMessageSchema.parse({
      type: "send_agent_message_request",
      requestId,
      agentId,
      text,
      messageId,
      images: options.images,
      attachments: options.attachments,
      activeTurnBehavior,
      ...(options?.skillIds?.length ? { skillIds: options.skillIds } : {}),
      // The mode a message runs in decides where the host's queue splits turns (Paseo #11722).
      ...(options?.sessionMode ? { sessionMode: options.sessionMode } : {}),
      // A host without provenance support would treat the field as unknown; only
      // send it when the host says it understands sender identity.
      ...(options?.sourceAgentId &&
      this.lastServerInfoMessage?.features?.agentMessageProvenance === true
        ? {
            sourceAgentId: options.sourceAgentId,
            sourceAgentServerId: options.sourceAgentServerId,
            sourceAgentTitle: options.sourceAgentTitle,
          }
        : {}),
    });
    const payload = await this.sendRequest({
      requestId,
      message,
      timeout: SEND_AGENT_MESSAGE_TIMEOUT_MS,
      options: { skipQueue: true },
      select: (msg) => {
        if (msg.type !== "send_agent_message_response") {
          return null;
        }
        if (msg.payload.requestId !== requestId) {
          return null;
        }
        return msg.payload;
      },
    });
    if (!payload.accepted) {
      throw new Error(payload.error ?? "sendAgentMessage rejected");
    }
    return {
      ...(payload.deliveryStatus ? { deliveryStatus: payload.deliveryStatus } : {}),
      ...(payload.activeTurnBehavior ? { activeTurnBehavior: payload.activeTurnBehavior } : {}),
      ...(payload.guidance ? { guidance: payload.guidance } : {}),
      ...(payload.messageId ? { messageId: payload.messageId } : {}),
    };
  }

  private activeTurnBehaviorForHost(
    options: SendMessageOptions,
  ): AgentActiveTurnBehavior | undefined {
    const requested = options.activeTurnBehavior;
    if (!options.sourceAgentId) {
      // COMPAT(nonAgentMessageQueue): added in v0.18.2, remove after 2027-06-01 once daemon
      // floor >= v0.18.2. Older hosts reject activeTurnBehavior "queue" without sourceAgentId.
      if (
        requested === "queue" &&
        this.lastServerInfoMessage?.features?.nonAgentMessageQueue !== true
      ) {
        throw new Error(
          "Update the JAgentDesk host to queue a message behind a running turn without an agent sender.",
        );
      }
      return requested;
    }
    if (this.lastServerInfoMessage?.features?.agentActiveTurnBehaviors === true) return requested;
    // COMPAT(agentActiveTurnBehaviors): added in v0.9.59, remove after 2027-05-24 once daemon floor >= v0.9.59.
    if (requested === "steer")
      throw new Error(
        "Update the JAgentDesk host to steer a running turn from an agent. Leave the behavior out to queue the message, or use interrupt.",
      );
    return requested === "interrupt" ? "interrupt" : undefined;
  }

  async sendMessage(
    agentId: string,
    text: string,
    options?: SendMessageOptions,
  ): Promise<AgentMessageReceipt> {
    return this.sendAgentMessage(agentId, text, options);
  }

  async rewindAgent(
    agentId: string,
    messageId: string,
    mode: "conversation" | "files" | "both",
  ): Promise<AgentRewindResponseMessage["payload"]> {
    const requestId = this.createRequestId();
    const message = SessionInboundMessageSchema.parse({
      type: "agent.rewind.request",
      requestId,
      agentId,
      messageId,
      mode,
    });
    const payload = await this.sendRequest({
      requestId,
      message,
      options: { skipQueue: true },
      select: (msg) => {
        if (msg.type !== "agent.rewind.response") {
          return null;
        }
        if (msg.payload.requestId !== requestId) {
          return null;
        }
        return msg.payload;
      },
    });
    if (!payload.ok) {
      throw new Error(payload.error ?? "Agent rewind failed");
    }
    return payload;
  }

  async cancelAgent(agentId: string): Promise<void> {
    const requestId = this.createRequestId();
    const message = SessionInboundMessageSchema.parse({
      type: "cancel_agent_request",
      agentId,
      requestId,
    });
    const payload = await this.sendRequest({
      requestId,
      message,
      options: { skipQueue: true },
      select: (msg) => {
        if (msg.type !== "cancel_agent_response") {
          return null;
        }
        if (msg.payload.requestId !== requestId) {
          return null;
        }
        return msg.payload;
      },
    });
    if (payload.error) {
      const error = new Error(payload.error);
      if (payload.code) {
        (error as Error & { code?: string }).code = payload.code;
      }
      throw error;
    }
  }

  /** Spec 50 §5: the user's Force stop after a graceful Stop was refused. */
  async forceStopAgent(agentId: string): Promise<"stopped" | "not_running"> {
    const requestId = this.createRequestId();
    const message = SessionInboundMessageSchema.parse({
      type: "force_stop_agent_request",
      agentId,
      requestId,
    });
    const payload = await this.sendRequest({
      requestId,
      message,
      options: { skipQueue: true },
      select: (msg) => {
        if (msg.type !== "force_stop_agent_response") {
          return null;
        }
        if (msg.payload.requestId !== requestId) {
          return null;
        }
        return msg.payload;
      },
    });
    if (payload.error) {
      throw new Error(payload.error);
    }
    return payload.status;
  }

  async setAgentMode(agentId: string, modeId: string): Promise<AgentProviderNotice | null> {
    const requestId = this.createRequestId();
    const message = SessionInboundMessageSchema.parse({
      type: "set_agent_mode_request",
      agentId,
      modeId,
      requestId,
    });
    const payload = await this.sendRequest({
      requestId,
      message,
      options: { skipQueue: true },
      select: (msg) => {
        if (msg.type !== "set_agent_mode_response") {
          return null;
        }
        if (msg.payload.requestId !== requestId) {
          return null;
        }
        return msg.payload;
      },
    });
    if (!payload.accepted) {
      throw new Error(payload.error ?? "setAgentMode rejected");
    }
    return payload.notice ?? null;
  }

  async setAgentModel(agentId: string, modelId: string | null): Promise<void> {
    const requestId = this.createRequestId();
    const message = SessionInboundMessageSchema.parse({
      type: "set_agent_model_request",
      agentId,
      modelId,
      requestId,
    });
    const payload = await this.sendRequest({
      requestId,
      message,
      options: { skipQueue: true },
      select: (msg) => {
        if (msg.type !== "set_agent_model_response") {
          return null;
        }
        if (msg.payload.requestId !== requestId) {
          return null;
        }
        return msg.payload;
      },
    });
    if (!payload.accepted) {
      throw new Error(payload.error ?? "setAgentModel rejected");
    }
  }

  /**
   * Switch a live agent to a different provider mid-conversation. The daemon
   * starts a fresh session on `provider` (selecting `modelId`, or the provider
   * default when null) and carries the prior conversation forward as context on
   * the next turn, so the agent keeps its history.
   */
  async switchAgentProvider(
    agentId: string,
    provider: AgentProvider,
    modelId: string | null,
    options?: { whenBusy?: "wait" | "interrupt" },
  ): Promise<void> {
    const requestId = this.createRequestId();
    const message = SessionInboundMessageSchema.parse({
      type: "switch_agent_provider_request",
      agentId,
      provider,
      modelId,
      ...(options?.whenBusy ? { whenBusy: options.whenBusy } : {}),
      requestId,
    });
    const payload = await this.sendRequest({
      requestId,
      message,
      options: { skipQueue: true },
      select: (msg) => {
        if (msg.type !== "switch_agent_provider_response") {
          return null;
        }
        if (msg.payload.requestId !== requestId) {
          return null;
        }
        return msg.payload;
      },
    });
    if (!payload.accepted) {
      throw new Error(payload.error ?? "switchAgentProvider rejected");
    }
  }

  async setAgentFeature(agentId: string, featureId: string, value: unknown): Promise<void> {
    const requestId = this.createRequestId();
    const message = SessionInboundMessageSchema.parse({
      type: "set_agent_feature_request",
      agentId,
      featureId,
      value,
      requestId,
    });
    const payload = await this.sendRequest({
      requestId,
      message,
      options: { skipQueue: true },
      select: (msg) => {
        if (msg.type !== "set_agent_feature_response") {
          return null;
        }
        if (msg.payload.requestId !== requestId) {
          return null;
        }
        return msg.payload;
      },
    });
    if (!payload.accepted) {
      throw new Error(payload.error ?? "setAgentFeature rejected");
    }
  }

  /**
   * Changes the agent's own provider options: top-level keys replace, `null` removes the key.
   * A daemon without `providerOptionControls` takes each key as a feature write.
   */
  async setAgentOptions(
    agentId: string,
    patch: Record<string, unknown>,
  ): Promise<AgentProviderNotice | null> {
    const legacy = this.legacyProviderOptions();
    if (legacy) {
      // COMPAT(providerOptionControls): added in v0.15.0, remove after 2027-05-01.
      const pending = this.legacyResetControls(agentId, patch);
      const controls = pending ? await pending : [];
      for (const [featureId, value] of legacy.featureWrites(patch, controls)) {
        await this.setAgentFeature(agentId, featureId, value);
      }
      return null;
    }
    return this.applyAgentConfig(agentId, { options: patch });
  }

  /**
   * COMPAT(providerOptionControls): added in v0.15.0, remove after 2027-05-01.
   * A reset (`null`) on a daemon without `providerOptionControls` is written as the value its
   * control resets to, which takes the agent's controls. Without a reset nothing is fetched, so
   * the write is not delayed.
   */
  private legacyResetControls(
    agentId: string,
    patch: Record<string, unknown>,
  ): Promise<AgentOptionControl[]> | null {
    if (!Object.values(patch).includes(null)) return null;
    return this.fetchAgent(agentId).then((result) => result?.agent.controls ?? []);
  }

  async setAgentThinkingOption(
    agentId: string,
    thinkingOptionId: string | null,
  ): Promise<AgentProviderNotice | null> {
    const requestId = this.createRequestId();
    const message = SessionInboundMessageSchema.parse({
      type: "set_agent_thinking_request",
      agentId,
      thinkingOptionId,
      requestId,
    });
    const payload = await this.sendRequest({
      requestId,
      message,
      options: { skipQueue: true },
      select: (msg) => {
        if (msg.type !== "set_agent_thinking_response") {
          return null;
        }
        if (msg.payload.requestId !== requestId) {
          return null;
        }
        return msg.payload;
      },
    });
    if (!payload.accepted) {
      throw new Error(payload.error ?? "setAgentThinkingOption rejected");
    }
    return payload.notice ?? null;
  }

  /**
   * Applies a whole agent-config bundle in one request. Use this instead of
   * chaining the single-field setters when the values belong together so client
   * interruption and other mutations cannot interleave between steps. A
   * provider rejection can still leave earlier steps applied.
   * Gated on `server_info.features.agentConfigApply`.
   */
  async applyAgentConfig(
    agentId: string,
    config: AgentConfigApply,
  ): Promise<AgentProviderNotice | null> {
    let wireConfig = config;
    const legacy = this.legacyProviderOptions();
    if (legacy && config.options) {
      // COMPAT(providerOptionControls): added in v0.15.0, remove after 2027-05-01.
      const pending = this.legacyResetControls(agentId, config.options);
      wireConfig = legacy.featureValuesConfig(config, pending ? await pending : []);
    }
    const requestId = this.createRequestId();
    const message = SessionInboundMessageSchema.parse({
      type: "agent.config.apply.request",
      agentId,
      config: wireConfig,
      requestId,
    });
    const payload = await this.sendRequest({
      requestId,
      message,
      options: { skipQueue: true },
      select: (msg) => {
        if (msg.type !== "agent.config.apply.response") {
          return null;
        }
        if (msg.payload.requestId !== requestId) {
          return null;
        }
        return msg.payload;
      },
    });
    if (!payload.accepted) {
      throw new Error(payload.error ?? "applyAgentConfig rejected");
    }
    return payload.notice ?? null;
  }

  async restartServer(
    reason?: string,
    requestId?: string,
    options?: { timeout?: number; killTerminals?: boolean },
  ): Promise<RestartRequestedStatusPayload> {
    const resolvedRequestId = this.createRequestId(requestId);
    const message = SessionInboundMessageSchema.parse({
      type: "restart_server_request",
      ...(reason && reason.trim().length > 0 ? { reason } : {}),
      requestId: resolvedRequestId,
      ...(options?.killTerminals ? { killTerminals: true } : {}),
    });
    return this.sendRequest({
      requestId: resolvedRequestId,
      message,
      options: { skipQueue: true },
      select: (msg) => {
        if (msg.type !== "status") {
          return null;
        }
        const restarted = RestartRequestedStatusPayloadSchema.safeParse(msg.payload);
        if (!restarted.success) {
          return null;
        }
        if (restarted.data.requestId !== resolvedRequestId) {
          return null;
        }
        return restarted.data;
      },
    });
  }

  async shutdownServer(options?: ShutdownServerOptions): Promise<ShutdownRequestedStatusPayload> {
    const resolvedRequestId = this.createRequestId(options?.requestId);
    const message = SessionInboundMessageSchema.parse({
      type: "shutdown_server_request",
      requestId: resolvedRequestId,
      ...(options?.keepTerminals ? { keepTerminals: true } : {}),
    });
    return this.sendRequest({
      requestId: resolvedRequestId,
      message,
      timeout: options?.timeout,
      options: { skipQueue: true },
      select: (msg) => {
        if (msg.type !== "status") {
          return null;
        }
        const shutdown = ShutdownRequestedStatusPayloadSchema.safeParse(msg.payload);
        if (!shutdown.success) {
          return null;
        }
        if (shutdown.data.requestId !== resolvedRequestId) {
          return null;
        }
        return shutdown.data;
      },
    });
  }

  async updateDaemon(requestId?: string): Promise<DaemonUpdateResponse["payload"]> {
    const resolvedRequestId = this.createRequestId(requestId);
    const message = SessionInboundMessageSchema.parse({
      type: "daemon.update.request",
      requestId: resolvedRequestId,
    });
    return this.sendRequest({
      requestId: resolvedRequestId,
      message,
      timeout: 300_000, // 5 minutes — npm update can be slow on remote machines
      options: { skipQueue: true },
      select: (msg) => {
        const parsed = DaemonUpdateResponseSchema.safeParse(msg);
        if (!parsed.success) {
          return null;
        }
        if (parsed.data.payload.requestId !== resolvedRequestId) {
          return null;
        }
        return parsed.data.payload;
      },
    });
  }

  // ============================================================================
  // Audio / Voice
  // ============================================================================

  async setVoiceMode(enabled: boolean, agentId?: string): Promise<SetVoiceModePayload> {
    const requestId = this.createRequestId();
    const message = SessionInboundMessageSchema.parse({
      type: "set_voice_mode",
      enabled,
      ...(agentId ? { agentId } : {}),
      requestId,
    });
    const response = await this.sendRequest({
      requestId,
      message,
      select: (msg) => {
        if (msg.type !== "set_voice_mode_response") {
          return null;
        }
        if (msg.payload.requestId !== requestId) {
          return null;
        }
        return msg.payload;
      },
    });
    if (!response.accepted) {
      const codeSuffix =
        typeof response.reasonCode === "string" && response.reasonCode.trim().length > 0
          ? ` (${response.reasonCode})`
          : "";
      throw new Error((response.error ?? "Failed to set voice mode") + codeSuffix);
    }
    return response;
  }

  async sendVoiceAudioChunk(audio: string, format: string, isLast = false): Promise<void> {
    return this.sendSessionMessageStrict({ type: "voice_audio_chunk", audio, format, isLast });
  }

  async startDictationStream(dictationId: string, format: string): Promise<void> {
    const ack = this.waitForWithCancel(
      (msg) => {
        if (msg.type !== "dictation_stream_ack") {
          return null;
        }
        if (msg.payload.dictationId !== dictationId) {
          return null;
        }
        if (msg.payload.ackSeq !== -1) {
          return null;
        }
        return msg.payload;
      },
      30000,
      { skipQueue: true },
    );
    const ackPromise = ack.promise.then(() => undefined);

    const streamError = this.waitForWithCancel(
      (msg) => {
        if (msg.type !== "dictation_stream_error") {
          return null;
        }
        if (msg.payload.dictationId !== dictationId) {
          return null;
        }
        return msg.payload;
      },
      30000,
      { skipQueue: true },
    );
    const errorPromise = streamError.promise.then((payload) => {
      throw new Error(payload.error);
    });

    const cleanupError = new Error("Cancelled dictation start waiter");
    try {
      const sent = this.sendSessionMessageStrict({
        type: "dictation_stream_start",
        dictationId,
        format,
      });
      const response = Promise.race([ackPromise, errorPromise]);
      await Promise.race([response, sent.then(() => response)]);
    } finally {
      ack.cancel(cleanupError);
      streamError.cancel(cleanupError);
      void ackPromise.catch(() => undefined);
      void errorPromise.catch(() => undefined);
    }
  }

  sendDictationStreamChunk(dictationId: string, seq: number, audio: string, format: string): void {
    this.sendSessionMessageStrict({
      type: "dictation_stream_chunk",
      dictationId,
      seq,
      audio,
      format,
    });
  }

  async finishDictationStream(
    dictationId: string,
    finalSeq: number,
  ): Promise<{ dictationId: string; text: string }> {
    const final = this.waitForWithCancel(
      (msg) => {
        if (msg.type !== "dictation_stream_final") {
          return null;
        }
        if (msg.payload.dictationId !== dictationId) {
          return null;
        }
        return msg.payload;
      },
      0,
      { skipQueue: true },
    );

    const streamError = this.waitForWithCancel(
      (msg) => {
        if (msg.type !== "dictation_stream_error") {
          return null;
        }
        if (msg.payload.dictationId !== dictationId) {
          return null;
        }
        return msg.payload;
      },
      0,
      { skipQueue: true },
    );

    const finishAccepted = this.waitForWithCancel<DictationFinishAcceptedPayload>(
      (msg) => {
        if (msg.type !== "dictation_stream_finish_accepted") {
          return null;
        }
        if (msg.payload.dictationId !== dictationId) {
          return null;
        }
        return msg.payload;
      },
      DEFAULT_DICTATION_FINISH_ACCEPT_TIMEOUT_MS,
      { skipQueue: true },
    );

    const finalPromise = final.promise;
    const errorPromise = streamError.promise.then((payload) => {
      throw new Error(payload.error);
    });
    const finishAcceptedPromise = finishAccepted.promise;

    const finalOutcomePromise = finalPromise.then((payload) => ({
      kind: "final" as const,
      payload,
    }));
    const errorOutcomePromise = errorPromise.then(
      () => ({
        kind: "error" as const,
        error: new Error("Unexpected dictation stream error state"),
      }),
      (error) => ({
        kind: "error" as const,
        error: error instanceof Error ? error : new Error(String(error)),
      }),
    );
    const finishAcceptedOutcomePromise = finishAcceptedPromise.then(
      (payload) => ({ kind: "accepted" as const, payload }),
      (error) => {
        if (isWaiterTimeoutError(error)) {
          return { kind: "accepted_timeout" as const };
        }
        return {
          kind: "accepted_error" as const,
          error: error instanceof Error ? error : new Error(String(error)),
        };
      },
    );

    const waitForFinalResult = async (
      timeoutMs: number,
    ): Promise<{ dictationId: string; text: string }> => {
      if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
        const outcome = await Promise.race([finalOutcomePromise, errorOutcomePromise]);
        if (outcome.kind === "error") {
          throw outcome.error;
        }
        return outcome.payload;
      }

      let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
      const timeoutPromise = new Promise<{ kind: "timeout" }>((resolve) => {
        timeoutHandle = setTimeout(() => resolve({ kind: "timeout" }), timeoutMs);
      });

      const outcome = await Promise.race([
        finalOutcomePromise,
        errorOutcomePromise,
        timeoutPromise,
      ]);

      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
      }

      if (outcome.kind === "timeout") {
        throw new Error(`Timeout waiting for dictation finalization (${timeoutMs}ms)`);
      }
      if (outcome.kind === "error") {
        throw outcome.error;
      }
      return outcome.payload;
    };

    const cleanupError = new Error("Cancelled dictation finish waiter");
    try {
      const sent = this.sendSessionMessageStrict({
        type: "dictation_stream_finish",
        dictationId,
        finalSeq,
      });
      const response = Promise.race([
        finalOutcomePromise,
        errorOutcomePromise,
        finishAcceptedOutcomePromise,
      ]);
      const firstOutcome = await Promise.race([response, sent.then(() => response)]);

      if (firstOutcome.kind === "final") {
        return firstOutcome.payload;
      }
      if (firstOutcome.kind === "error") {
        throw firstOutcome.error;
      }

      if (firstOutcome.kind === "accepted") {
        return await waitForFinalResult(
          firstOutcome.payload.timeoutMs + DEFAULT_DICTATION_FINISH_TIMEOUT_GRACE_MS,
        );
      }

      return await waitForFinalResult(DEFAULT_DICTATION_FINISH_FALLBACK_TIMEOUT_MS);
    } finally {
      final.cancel(cleanupError);
      streamError.cancel(cleanupError);
      finishAccepted.cancel(cleanupError);
      void finalPromise.catch(() => undefined);
      void errorPromise.catch(() => undefined);
      void finishAcceptedPromise.catch(() => undefined);
    }
  }

  cancelDictationStream(dictationId: string): void {
    this.sendSessionMessageStrict({ type: "dictation_stream_cancel", dictationId });
  }

  async abortRequest(): Promise<void> {
    this.sendSessionMessage({ type: "abort_request" });
  }

  async audioPlayed(id: string): Promise<void> {
    this.sendSessionMessage({ type: "audio_played", id });
  }

  // ============================================================================
  // Git Operations
  // ============================================================================

  async getCheckoutStatus(
    cwd: string,
    options?: { requestId?: string },
  ): Promise<CheckoutStatusPayload> {
    const requestId = options?.requestId;

    if (!requestId) {
      const existing = this.checkoutStatusInFlight.get(cwd);
      if (existing) {
        return existing;
      }
    }

    const resolvedRequestId = this.createRequestId(requestId);
    const message = SessionInboundMessageSchema.parse({
      type: "checkout_status_request",
      cwd,
      requestId: resolvedRequestId,
    });

    const responsePromise = this.sendRequest({
      requestId: resolvedRequestId,
      message,
      options: { skipQueue: true },
      select: (msg) => {
        if (msg.type !== "checkout_status_response") {
          return null;
        }
        if (msg.payload.requestId !== resolvedRequestId) {
          return null;
        }
        return msg.payload;
      },
    });

    if (!requestId) {
      this.checkoutStatusInFlight.set(cwd, responsePromise);
      void responsePromise
        .finally(() => {
          if (this.checkoutStatusInFlight.get(cwd) === responsePromise) {
            this.checkoutStatusInFlight.delete(cwd);
          }
        })
        .catch(() => undefined);
    }

    return responsePromise;
  }

  private normalizeCheckoutDiffCompare(compare: {
    mode: "uncommitted" | "base" | "all";
    baseRef?: string;
    ignoreWhitespace?: boolean;
  }): { mode: "uncommitted" | "base" | "all"; baseRef?: string; ignoreWhitespace?: boolean } {
    if (compare.mode === "uncommitted") {
      return compare.ignoreWhitespace === true
        ? { mode: "uncommitted", ignoreWhitespace: true }
        : { mode: "uncommitted" };
    }
    const trimmedBaseRef = compare.baseRef?.trim();
    if (!trimmedBaseRef) {
      return compare.ignoreWhitespace === true
        ? { mode: compare.mode, ignoreWhitespace: true }
        : { mode: compare.mode };
    }
    return compare.ignoreWhitespace === true
      ? { mode: compare.mode, baseRef: trimmedBaseRef, ignoreWhitespace: true }
      : { mode: compare.mode, baseRef: trimmedBaseRef };
  }

  async getCheckoutDiff(
    cwd: string,
    compare: { mode: "uncommitted" | "base" | "all"; baseRef?: string; ignoreWhitespace?: boolean },
    requestId?: string,
  ): Promise<CheckoutDiffPayload> {
    const oneShotSubscriptionId = `oneshot-checkout-diff:${crypto.randomUUID()}`;
    try {
      const payload = await this.subscribeCheckoutDiff(cwd, compare, {
        subscriptionId: oneShotSubscriptionId,
        requestId,
      });
      return {
        cwd: payload.cwd,
        files: payload.files,
        error: payload.error,
        diffTooLarge: payload.diffTooLarge,
        requestId: payload.requestId,
      };
    } finally {
      try {
        this.unsubscribeCheckoutDiff(oneShotSubscriptionId);
      } catch {
        // Ignore disconnect races during one-shot cleanup.
      }
    }
  }

  async subscribeCheckoutDiff(
    cwd: string,
    compare: { mode: "uncommitted" | "base" | "all"; baseRef?: string; ignoreWhitespace?: boolean },
    options?: { subscriptionId?: string; requestId?: string },
  ): Promise<SubscribeCheckoutDiffPayload> {
    const subscriptionId = options?.subscriptionId ?? crypto.randomUUID();
    const normalizedCompare = this.normalizeCheckoutDiffCompare(compare);
    const previousSubscription = this.checkoutDiffSubscriptions.get(subscriptionId) ?? null;
    this.checkoutDiffSubscriptions.set(subscriptionId, {
      cwd,
      compare: normalizedCompare,
    });

    const resolvedRequestId = this.createRequestId(options?.requestId);
    const message = SessionInboundMessageSchema.parse({
      type: "subscribe_checkout_diff_request",
      subscriptionId,
      cwd,
      compare: normalizedCompare,
      requestId: resolvedRequestId,
    });

    try {
      return await this.sendCorrelatedRequest({
        requestId: resolvedRequestId,
        message,
        responseType: "subscribe_checkout_diff_response",
        options: { skipQueue: true },
        selectPayload: (payload) => {
          if (payload.subscriptionId !== subscriptionId) {
            return null;
          }
          return payload;
        },
      });
    } catch (error) {
      if (previousSubscription) {
        this.checkoutDiffSubscriptions.set(subscriptionId, previousSubscription);
      } else {
        this.checkoutDiffSubscriptions.delete(subscriptionId);
      }
      throw error;
    }
  }

  unsubscribeCheckoutDiff(subscriptionId: string): void {
    this.checkoutDiffSubscriptions.delete(subscriptionId);
    this.sendSessionMessage({
      type: "unsubscribe_checkout_diff_request",
      subscriptionId,
    });
  }

  async checkoutDiscardChanges(
    cwd: string,
    input: { paths: string[] },
  ): Promise<CorrelatedResponsePayload<"checkout.discard_changes.response">> {
    return this.sendNamespacedCorrelatedSessionRequest<"checkout.discard_changes.response">({
      message: { type: "checkout.discard_changes.request", cwd, paths: input.paths },
    });
  }

  async checkoutCommit(
    cwd: string,
    input: { message?: string; addAll?: boolean },
    requestId?: string,
  ): Promise<CheckoutCommitPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "checkout_commit_request",
        cwd,
        message: input.message,
        addAll: input.addAll,
      },
      responseType: "checkout_commit_response",
    });
  }

  async checkoutMerge(
    cwd: string,
    input: { baseRef?: string; strategy?: "merge" | "squash"; requireCleanTarget?: boolean },
    requestId?: string,
  ): Promise<CheckoutMergePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "checkout_merge_request",
        cwd,
        baseRef: input.baseRef,
        strategy: input.strategy,
        requireCleanTarget: input.requireCleanTarget,
      },
      responseType: "checkout_merge_response",
    });
  }

  async checkoutMergeFromBase(
    cwd: string,
    input: { baseRef?: string; requireCleanTarget?: boolean },
    requestId?: string,
  ): Promise<CheckoutMergeFromBasePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "checkout_merge_from_base_request",
        cwd,
        baseRef: input.baseRef,
        requireCleanTarget: input.requireCleanTarget,
      },
      responseType: "checkout_merge_from_base_response",
    });
  }

  async checkoutPull(cwd: string, requestId?: string): Promise<CheckoutPullPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "checkout_pull_request",
        cwd,
      },
      responseType: "checkout_pull_response",
    });
  }

  async checkoutPush(cwd: string, requestId?: string): Promise<CheckoutPushPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "checkout_push_request",
        cwd,
      },
      responseType: "checkout_push_response",
    });
  }

  async checkoutRefresh(cwd: string, requestId?: string): Promise<CheckoutRefreshPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "checkout.refresh.request",
        cwd,
      },
      responseType: "checkout.refresh.response",
    });
  }

  async listCheckoutCommits(
    cwd: string,
    requestId?: string,
  ): Promise<{ baseRef: string | null; commits: CheckoutCommit[] }> {
    const payload =
      await this.sendNamespacedCorrelatedSessionRequest<"checkout.commits.list.response">({
        requestId,
        message: {
          type: "checkout.commits.list.request",
          cwd,
        },
        timeout: 60000,
      });
    if (payload.error) {
      throw new Error(payload.error.message);
    }
    return { baseRef: payload.baseRef, commits: payload.commits };
  }

  /** Every git worktree of the repository `cwd` is in, whoever created it. */
  async listCheckoutWorktrees(cwd: string, requestId?: string): Promise<CheckoutWorktree[]> {
    const payload =
      await this.sendNamespacedCorrelatedSessionRequest<"checkout.worktrees.list.response">({
        requestId,
        message: {
          type: "checkout.worktrees.list.request",
          cwd,
        },
        timeout: 60000,
      });
    if (payload.error) {
      throw new Error(payload.error.message);
    }
    return payload.worktrees;
  }

  async getCommitFileDiff(
    cwd: string,
    sha: string,
    path: string,
    requestId?: string,
  ): Promise<{ file: ParsedDiffFile | null }> {
    const payload =
      await this.sendNamespacedCorrelatedSessionRequest<"checkout.commits.file_diff.response">({
        requestId,
        message: {
          type: "checkout.commits.file_diff.request",
          cwd,
          sha,
          path,
        },
        timeout: 60000,
      });
    if (payload.error) {
      throw new Error(payload.error.message);
    }
    return { file: payload.file };
  }

  async checkoutPrCreate(
    cwd: string,
    input: { title?: string; body?: string; baseRef?: string },
    requestId?: string,
  ): Promise<CheckoutPrCreatePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "checkout_pr_create_request",
        cwd,
        title: input.title,
        body: input.body,
        baseRef: input.baseRef,
      },
      responseType: "checkout_pr_create_response",
    });
  }

  async checkoutPrMerge(
    cwd: string,
    input: { method: CheckoutPrMergeMethod },
    requestId?: string,
  ): Promise<CheckoutPrMergePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "checkout_pr_merge_request",
        cwd,
        mergeMethod: input.method,
      },
      responseType: "checkout_pr_merge_response",
    });
  }

  async checkoutForgeSetAutoMerge(
    cwd: string,
    input: { enabled: true; method: CheckoutPrMergeMethod } | { enabled: false },
    requestId?: string,
  ): Promise<CheckoutForgeSetAutoMergePayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"checkout.forge.set_auto_merge.response">({
      requestId,
      message: {
        type: "checkout.forge.set_auto_merge.request",
        cwd,
        enabled: input.enabled,
        ...(input.enabled ? { mergeMethod: input.method } : {}),
      },
      timeout: 60000,
    });
  }

  async checkoutGithubSetAutoMerge(
    cwd: string,
    input: { enabled: true; method: CheckoutPrMergeMethod } | { enabled: false },
    requestId?: string,
  ): Promise<CheckoutGithubSetAutoMergePayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"checkout.github.set_auto_merge.response">({
      requestId,
      message: {
        type: "checkout.github.set_auto_merge.request",
        cwd,
        enabled: input.enabled,
        ...(input.enabled ? { mergeMethod: input.method } : {}),
      },
    });
  }

  async checkoutForgeGetCheckDetails(
    input: {
      cwd: string;
      repoOwner?: string;
      repoName?: string;
      checkRunId?: number;
      workflowRunId?: number;
      changeRequestNumber?: number;
    },
    requestId?: string,
  ): Promise<CheckoutForgeGetCheckDetailsPayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"checkout.forge.get_check_details.response">(
      {
        requestId,
        message: {
          type: "checkout.forge.get_check_details.request",
          cwd: input.cwd,
          repoOwner: input.repoOwner,
          repoName: input.repoName,
          checkRunId: input.checkRunId,
          workflowRunId: input.workflowRunId,
          changeRequestNumber: input.changeRequestNumber,
        },
        timeout: 60000,
      },
    );
  }

  async checkoutGithubGetCheckDetails(
    input: {
      cwd: string;
      repoOwner?: string;
      repoName?: string;
      checkRunId?: number;
      workflowRunId?: number;
    },
    requestId?: string,
  ): Promise<CheckoutGithubGetCheckDetailsPayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"checkout.github.get_check_details.response">(
      {
        requestId,
        message: {
          type: "checkout.github.get_check_details.request",
          cwd: input.cwd,
          repoOwner: input.repoOwner,
          repoName: input.repoName,
          checkRunId: input.checkRunId,
          workflowRunId: input.workflowRunId,
        },
      },
    );
  }

  async checkoutPrStatus(cwd: string, requestId?: string): Promise<CheckoutPrStatusPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "checkout_pr_status_request",
        cwd,
      },
      responseType: "checkout_pr_status_response",
    });
  }

  async pullRequestTimeline(
    input: { cwd: string; prNumber: number; repoOwner: string; repoName: string },
    requestId?: string,
  ): Promise<PullRequestTimelinePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "pull_request_timeline_request",
        cwd: input.cwd,
        prNumber: input.prNumber,
        repoOwner: input.repoOwner,
        repoName: input.repoName,
      },
      responseType: "pull_request_timeline_response",
    });
  }

  async checkoutSwitchBranch(
    cwd: string,
    branch: string,
    requestId?: string,
  ): Promise<CheckoutSwitchBranchPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "checkout_switch_branch_request",
        cwd,
        branch,
      },
      responseType: "checkout_switch_branch_response",
    });
  }

  async renameBranch(input: RenameBranchInput): Promise<RenameBranchResult> {
    return this.sendCorrelatedSessionRequest({
      requestId: input.requestId,
      message: {
        type: "checkout.rename_branch.request",
        cwd: input.cwd,
        branch: input.branch,
      },
      responseType: "checkout.rename_branch.response",
    });
  }

  async stashSave(
    cwd: string,
    options?: { branch?: string },
    requestId?: string,
  ): Promise<StashSavePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "stash_save_request",
        cwd,
        branch: options?.branch,
      },
      responseType: "stash_save_response",
    });
  }

  async stashPop(cwd: string, stashIndex: number, requestId?: string): Promise<StashPopPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "stash_pop_request",
        cwd,
        stashIndex,
      },
      responseType: "stash_pop_response",
    });
  }

  async stashList(
    cwd: string,
    options?: { jagentdeskOnly?: boolean },
    requestId?: string,
  ): Promise<StashListPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "stash_list_request",
        cwd,
        jagentdeskOnly: options?.jagentdeskOnly,
      },
      responseType: "stash_list_response",
    });
  }

  async getJAgentDeskWorktreeList(
    input: { cwd?: string; repoRoot?: string },
    requestId?: string,
  ): Promise<JAgentDeskWorktreeListPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "jagentdesk_worktree_list_request",
        cwd: input.cwd,
        repoRoot: input.repoRoot,
      },
      responseType: "jagentdesk_worktree_list_response",
    });
  }

  async archiveJAgentDeskWorktree(
    input: {
      worktreePath?: string;
      repoRoot?: string;
      branchName?: string;
      workspaceId?: string;
      scope?: "workspace" | "worktree";
      force?: boolean;
    },
    requestId?: string,
  ): Promise<JAgentDeskWorktreeArchivePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "jagentdesk_worktree_archive_request",
        worktreePath: input.worktreePath,
        repoRoot: input.repoRoot,
        branchName: input.branchName,
        ...(input.workspaceId !== undefined ? { workspaceId: input.workspaceId } : {}),
        ...(input.scope !== undefined ? { scope: input.scope } : {}),
        ...(input.force ? { force: true } : {}),
      },
      responseType: "jagentdesk_worktree_archive_response",
      // Archive may wait for a queued checkout operation and then run teardown/manager removal,
      // each bounded on the daemon; wait for the terminal response or transport disconnect.
      timeout: 0,
    });
  }

  async createJAgentDeskWorktree(
    input: CreateJAgentDeskWorktreeInput,
    requestId?: string,
  ): Promise<CreateJAgentDeskWorktreePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "create_jagentdesk_worktree_request",
        cwd: input.cwd,
        ...(input.projectId !== undefined ? { projectId: input.projectId } : {}),
        worktreeSlug: input.worktreeSlug,
        ...(input.firstAgentContext !== undefined
          ? { firstAgentContext: input.firstAgentContext }
          : {}),
        ...(input.refName !== undefined ? { refName: input.refName } : {}),
        ...(input.action !== undefined ? { action: input.action } : {}),
        ...(input.checkoutSource !== undefined ? { checkoutSource: input.checkoutSource } : {}),
        ...(input.githubPrNumber !== undefined ? { githubPrNumber: input.githubPrNumber } : {}),
      },
      responseType: "create_jagentdesk_worktree_response",
      // Every daemon stage (before hooks, shared 120s manager budget, Git, after hooks) enforces
      // its own deadline, and transport heartbeats/close reject if the host drops, so wait for the
      // terminal worktree response instead of aborting prematurely mid-workflow.
      timeout: 0,
    });
  }

  /** Whether the connected host can include background workspaces and agents in listings. */
  supportsBackgroundWorkspaces(): boolean {
    // COMPAT(backgroundWorkspaces): added in v0.9.59, remove after 2027-05-23 once host floor supports it.
    return this.lastServerInfoMessage?.features?.backgroundWorkspaces === true;
  }

  private assertBackgroundWorkspacesSupported(): void {
    // COMPAT(backgroundWorkspaces): added in v0.9.59, remove after 2027-05-23 once host floor supports it.
    if (this.lastServerInfoMessage?.features?.backgroundWorkspaces !== true) {
      throw new Error("Update the host to use background workspaces");
    }
  }

  async createWorkspace(
    input: CreateWorkspaceRequestOptions,
    requestId?: string,
  ): Promise<WorkspaceCreatePayload> {
    const resolvedRequestId = this.createRequestId(requestId ?? input.requestId);
    if (input.background !== undefined || input.callerAgentId) this.requireBackgroundWorkspaces();
    if (input.agent?.background !== undefined)
      throw new Error("Configure background on the workspace, not its initial agent.");
    if (input.metadata !== undefined || input.agent?.metadata !== undefined)
      this.requireEntityMetadata();
    let agentConfig = input.agent ? resolveAgentConfig(input.agent) : undefined;
    if (agentConfig && this.carriesLegacyOptions(agentConfig)) {
      agentConfig = await this.routeLegacyCreateConfig(agentConfig);
    }
    const result = await this.creations.createWorkspace({
      ...input,
      requestId: resolvedRequestId,
      ...(input.agent && agentConfig ? { agent: { ...input.agent, config: agentConfig } } : {}),
    });
    return {
      ...result,
      workspace: result.workspace ?? null,
      agent: result.agent ?? undefined,
      setupTerminalId: result.setupTerminalId ?? null,
      requestId: result.requestId ?? resolvedRequestId,
    };
  }

  private async createLegacyWorkspace(
    input: CreateWorkspaceRequestOptions,
    requestId?: string,
  ): Promise<WorkspaceCreatePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "workspace.create.request",
        source: input.source,
        // COMPAT(workspaceRequestReceipts): added in v0.8.0; remove after 2027-03-15 once the daemon floor supports workspace receipts.
        ...(this.lastServerInfoMessage?.features?.workspaceRequestReceipts &&
        input.idempotencyKey !== undefined
          ? { idempotencyKey: input.idempotencyKey }
          : {}),
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.background !== undefined ? { background: input.background } : {}),
        ...(input.callerAgentId ? { callerAgentId: input.callerAgentId } : {}),
        ...(input.firstAgentContext !== undefined
          ? { firstAgentContext: input.firstAgentContext }
          : {}),
      },
      responseType: "workspace.create.response",
    });
  }

  async validateBranch(
    options: { cwd: string; branchName: string },
    requestId?: string,
  ): Promise<ValidateBranchPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "validate_branch_request",
        cwd: options.cwd,
        branchName: options.branchName,
      },
      responseType: "validate_branch_response",
    });
  }

  async getBranchSuggestions(
    options: { cwd: string; query?: string; limit?: number; refMode?: "exact" },
    requestId?: string,
  ): Promise<BranchSuggestionsPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "branch_suggestions_request",
        cwd: options.cwd,
        query: options.query,
        limit: options.limit,
        refMode: options.refMode,
      },
      responseType: "branch_suggestions_response",
    });
  }

  async searchForge(
    options: { cwd: string; query: string; limit?: number; kinds?: ForgeSearchRequest["kinds"] },
    requestId?: string,
  ): Promise<ForgeSearchPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "forge.search.request",
        cwd: options.cwd,
        query: options.query,
        limit: options.limit,
        kinds: options.kinds,
      },
      responseType: "forge.search.response",
      timeout: 15000,
    });
  }

  async searchGitHub(
    options: { cwd: string; query: string; limit?: number; kinds?: GitHubSearchRequest["kinds"] },
    requestId?: string,
  ): Promise<GitHubSearchPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "github_search_request",
        cwd: options.cwd,
        query: options.query,
        limit: options.limit,
        kinds: options.kinds,
      },
      responseType: "github_search_response",
    });
  }

  // ===== Forge Hub (spec 19 / ADR-0015) — Milestone A =====
  async forgeListConnections(requestId?: string): Promise<ForgeConnectionListPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "forge.connection.list.request" },
      responseType: "forge.connection.list.response",
      timeout: 15000,
    });
  }

  async forgeAddConnection(
    options: { forge: string; host?: string; method: "cli" | "token"; token?: string },
    requestId?: string,
  ): Promise<ForgeConnectionAddPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "forge.connection.add.request",
        forge: options.forge,
        host: options.host,
        method: options.method,
        token: options.token,
      },
      responseType: "forge.connection.add.response",
      timeout: 30000,
    });
  }

  async forgeRemoveConnection(
    connectionId: string,
    requestId?: string,
  ): Promise<ForgeConnectionRemovePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "forge.connection.remove.request", connectionId },
      responseType: "forge.connection.remove.response",
      timeout: 15000,
    });
  }

  async forgeListRepos(
    options: { connectionId?: string; query?: string; limit?: ForgeRepoListRequest["limit"] } = {},
    requestId?: string,
  ): Promise<ForgeRepoListPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "forge.repo.list.request",
        connectionId: options.connectionId,
        query: options.query,
        limit: options.limit,
      },
      responseType: "forge.repo.list.response",
      timeout: 20000,
    });
  }

  async forgeListChangeRequests(
    options: {
      repo: ForgeRepoRef;
      state?: ForgeChangeRequestListRequest["state"];
      limit?: ForgeChangeRequestListRequest["limit"];
    },
    requestId?: string,
  ): Promise<ForgeChangeRequestListPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "forge.change_request.list.request",
        repo: options.repo,
        state: options.state,
        limit: options.limit,
      },
      responseType: "forge.change_request.list.response",
      timeout: 20000,
    });
  }

  async forgeGetChangeRequestFiles(
    options: { repo: ForgeRepoRef; number: number },
    requestId?: string,
  ): Promise<ForgeChangeRequestFilesPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "forge.change_request.files.request",
        repo: options.repo,
        number: options.number,
      },
      responseType: "forge.change_request.files.response",
      timeout: 20000,
    });
  }

  // ===== Forge Hub Milestone B (code · review · merge · CI) =====
  async forgeListBranches(
    options: { repo: ForgeRepoRef; limit?: number },
    requestId?: string,
  ): Promise<ForgeBranchListPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "forge.branch.list.request", repo: options.repo, limit: options.limit },
      responseType: "forge.branch.list.response",
      timeout: 20000,
    });
  }

  async forgeListCommits(
    options: { repo: ForgeRepoRef; ref?: string; limit?: number },
    requestId?: string,
  ): Promise<ForgeCommitListPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "forge.commit.list.request",
        repo: options.repo,
        ref: options.ref,
        limit: options.limit,
      },
      responseType: "forge.commit.list.response",
      timeout: 20000,
    });
  }

  async forgeCompareCommits(
    options: { repo: ForgeRepoRef; base: string; head: string },
    requestId?: string,
  ): Promise<ForgeCommitComparePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "forge.commit.compare.request",
        repo: options.repo,
        base: options.base,
        head: options.head,
      },
      responseType: "forge.commit.compare.response",
      timeout: 20000,
    });
  }

  async forgeListTree(
    options: { repo: ForgeRepoRef; ref: string; path: string },
    requestId?: string,
  ): Promise<ForgeTreeListPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "forge.tree.list.request",
        repo: options.repo,
        ref: options.ref,
        path: options.path,
      },
      responseType: "forge.tree.list.response",
      timeout: 20000,
    });
  }

  async forgeGetFile(
    options: { repo: ForgeRepoRef; ref: string; path: string },
    requestId?: string,
  ): Promise<ForgeFileGetPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "forge.file.get.request",
        repo: options.repo,
        ref: options.ref,
        path: options.path,
      },
      responseType: "forge.file.get.response",
      timeout: 20000,
    });
  }

  async forgeReviewChangeRequest(
    options: { repo: ForgeRepoRef; number: number; action: ForgeReviewAction; body?: string },
    requestId?: string,
  ): Promise<ForgeChangeRequestReviewPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "forge.change_request.review.request",
        repo: options.repo,
        number: options.number,
        action: options.action,
        body: options.body,
      },
      responseType: "forge.change_request.review.response",
      timeout: 30000,
    });
  }

  async forgeMergeChangeRequest(
    options: { repo: ForgeRepoRef; number: number; method: ForgeMergeMethod },
    requestId?: string,
  ): Promise<ForgeChangeRequestMergePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "forge.change_request.merge.request",
        repo: options.repo,
        number: options.number,
        method: options.method,
      },
      responseType: "forge.change_request.merge.response",
      timeout: 30000,
    });
  }

  async forgeListPipelines(
    options: { repo: ForgeRepoRef; ref?: string; limit?: number },
    requestId?: string,
  ): Promise<ForgePipelineListPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "forge.pipeline.list.request",
        repo: options.repo,
        ref: options.ref,
        limit: options.limit,
      },
      responseType: "forge.pipeline.list.response",
      timeout: 20000,
    });
  }

  async forgeGetPipeline(
    options: { repo: ForgeRepoRef; runId: string },
    requestId?: string,
  ): Promise<ForgePipelineGetPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "forge.pipeline.get.request", repo: options.repo, runId: options.runId },
      responseType: "forge.pipeline.get.response",
      timeout: 20000,
    });
  }

  async forgeGetJobLog(
    options: { repo: ForgeRepoRef; jobId: string },
    requestId?: string,
  ): Promise<ForgeJobLogPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "forge.job.log.request", repo: options.repo, jobId: options.jobId },
      responseType: "forge.job.log.response",
      timeout: 30000,
    });
  }

  async forgeRerunPipeline(
    options: { repo: ForgeRepoRef; runId: string; onlyFailed?: boolean },
    requestId?: string,
  ): Promise<ForgePipelineRerunPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "forge.pipeline.rerun.request",
        repo: options.repo,
        runId: options.runId,
        onlyFailed: options.onlyFailed,
      },
      responseType: "forge.pipeline.rerun.response",
      timeout: 30000,
    });
  }

  async forgeCancelPipeline(
    options: { repo: ForgeRepoRef; runId: string },
    requestId?: string,
  ): Promise<ForgePipelineCancelPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "forge.pipeline.cancel.request", repo: options.repo, runId: options.runId },
      responseType: "forge.pipeline.cancel.response",
      timeout: 30000,
    });
  }

  async forgePlayJob(
    options: { repo: ForgeRepoRef; jobId: string },
    requestId?: string,
  ): Promise<ForgeJobPlayPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "forge.job.play.request", repo: options.repo, jobId: options.jobId },
      responseType: "forge.job.play.response",
      timeout: 30000,
    });
  }

  // ===== Forge Hub Milestone C (auto-merge · artifacts · releases · issues) =====
  async forgeSetAutoMerge(
    options: { repo: ForgeRepoRef; number: number; enabled: boolean; method: ForgeMergeMethod },
    requestId?: string,
  ): Promise<ForgeSetAutoMergePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "forge.change_request.set_auto_merge.request",
        repo: options.repo,
        number: options.number,
        enabled: options.enabled,
        method: options.method,
      },
      responseType: "forge.change_request.set_auto_merge.response",
      timeout: 30000,
    });
  }

  async forgeCliStatus(
    options: { forge: string; host?: string },
    requestId?: string,
  ): Promise<ForgeCliStatusPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "forge.cli.status.request", forge: options.forge, host: options.host },
      responseType: "forge.cli.status.response",
      timeout: 15000,
    });
  }

  async forgeCliInstall(
    options: { forge: string; host?: string; onProgress?: (p: ForgeCliInstallProgress) => void },
    requestId?: string,
  ): Promise<ForgeCliInstallPayload> {
    // Resolve the id up front so the subscription filter matches the id we send.
    const resolvedRequestId = this.createRequestId(requestId);
    // Subscribe BEFORE sending: install streams unsolicited progress events that
    // are NOT the correlated response. The typed on(type) overload hands us a
    // fully-typed ForgeCliInstallProgress, mirroring the agent_stream consumer.
    const unsubscribe = this.on("forge.cli.install.progress", (message) => {
      if (message.requestId !== resolvedRequestId) {
        return;
      }
      options.onProgress?.(message);
    });
    try {
      return await this.sendCorrelatedSessionRequest({
        requestId: resolvedRequestId,
        message: { type: "forge.cli.install.request", forge: options.forge, host: options.host },
        responseType: "forge.cli.install.response",
        timeout: 300000,
      });
    } finally {
      unsubscribe();
    }
  }

  async forgeConnectionLogin(
    options: {
      forge: string;
      host?: string;
      onProgress?: (p: ForgeConnectionLoginProgress) => void;
      signal?: AbortSignal;
    },
    requestId?: string,
  ): Promise<ForgeConnectionLoginResult> {
    // Resolve the id up front so the subscription filter matches the id we send.
    const resolvedRequestId = this.createRequestId(requestId);
    // Subscribe BEFORE sending: login streams unsolicited progress events (device
    // code, verification uri, pty lines) that are NOT the correlated response.
    const unsubscribe = this.on("forge.connection.login.progress", (message) => {
      if (message.requestId !== resolvedRequestId) {
        return;
      }
      options.onProgress?.(message);
    });
    // Wire aborts to the cancel RPC (fire-and-forget); torn down in finally.
    const onAbort = () => {
      void this.forgeConnectionLoginCancel(resolvedRequestId);
    };
    if (options.signal) {
      options.signal.addEventListener("abort", onAbort);
    }
    try {
      return await this.sendCorrelatedSessionRequest({
        requestId: resolvedRequestId,
        message: {
          type: "forge.connection.login.request",
          forge: options.forge,
          host: options.host,
        },
        responseType: "forge.connection.login.response",
        timeout: 300000,
      });
    } finally {
      unsubscribe();
      if (options.signal) {
        options.signal.removeEventListener("abort", onAbort);
      }
    }
  }

  async forgeConnectionLoginCancel(
    targetRequestId: string,
    requestId?: string,
  ): Promise<ForgeConnectionLoginCancelResult> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "forge.connection.login.cancel.request", targetRequestId },
      responseType: "forge.connection.login.cancel.response",
      timeout: 10000,
    });
  }

  async forgeListArtifacts(
    options: { repo: ForgeRepoRef; runId: string },
    requestId?: string,
  ): Promise<ForgeArtifactListPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "forge.artifact.list.request", repo: options.repo, runId: options.runId },
      responseType: "forge.artifact.list.response",
      timeout: 20000,
    });
  }

  async forgeDownloadArtifact(
    options: { repo: ForgeRepoRef; artifactId: string },
    requestId?: string,
  ): Promise<ForgeArtifactDownloadPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "forge.artifact.download.request",
        repo: options.repo,
        artifactId: options.artifactId,
      },
      responseType: "forge.artifact.download.response",
      timeout: 30000,
    });
  }

  async forgeListReleases(
    options: { repo: ForgeRepoRef; limit?: number },
    requestId?: string,
  ): Promise<ForgeReleaseListPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "forge.release.list.request", repo: options.repo, limit: options.limit },
      responseType: "forge.release.list.response",
      timeout: 20000,
    });
  }

  async forgeListTags(
    options: { repo: ForgeRepoRef; limit?: number },
    requestId?: string,
  ): Promise<ForgeTagListPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "forge.tag.list.request", repo: options.repo, limit: options.limit },
      responseType: "forge.tag.list.response",
      timeout: 20000,
    });
  }

  async forgeListIssues(
    options: { repo: ForgeRepoRef; state?: ForgeIssueListRequest["state"]; limit?: number },
    requestId?: string,
  ): Promise<ForgeIssueListPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "forge.issue.list.request",
        repo: options.repo,
        state: options.state,
        limit: options.limit,
      },
      responseType: "forge.issue.list.response",
      timeout: 20000,
    });
  }

  async forgeCreateIssue(
    options: { repo: ForgeRepoRef; title: string; body?: string },
    requestId?: string,
  ): Promise<ForgeIssueCreatePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "forge.issue.create.request",
        repo: options.repo,
        title: options.title,
        body: options.body,
      },
      responseType: "forge.issue.create.response",
      timeout: 30000,
    });
  }

  async forgeCommentIssue(
    options: { repo: ForgeRepoRef; number: number; body: string },
    requestId?: string,
  ): Promise<ForgeIssueCommentPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "forge.issue.comment.request",
        repo: options.repo,
        number: options.number,
        body: options.body,
      },
      responseType: "forge.issue.comment.response",
      timeout: 30000,
    });
  }

  async forgeCloseIssue(
    options: { repo: ForgeRepoRef; number: number },
    requestId?: string,
  ): Promise<ForgeIssueClosePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "forge.issue.close.request", repo: options.repo, number: options.number },
      responseType: "forge.issue.close.response",
      timeout: 30000,
    });
  }

  async forgeGetIssue(
    options: { repo: ForgeRepoRef; number: number },
    requestId?: string,
  ): Promise<ForgeIssueGetPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "forge.issue.get.request", repo: options.repo, number: options.number },
      responseType: "forge.issue.get.response",
      timeout: 20000,
    });
  }

  async forgeListMembers(
    options: { repo: ForgeRepoRef },
    requestId?: string,
  ): Promise<ForgeMemberListPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "forge.member.list.request", repo: options.repo },
      responseType: "forge.member.list.response",
      timeout: 20000,
    });
  }

  async forgeAddMember(
    options: { repo: ForgeRepoRef; username: string; role: ForgeMemberRole },
    requestId?: string,
  ): Promise<ForgeMemberAddPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "forge.member.add.request",
        repo: options.repo,
        username: options.username,
        role: options.role,
      },
      responseType: "forge.member.add.response",
      timeout: 30000,
    });
  }

  async listLocalSpeechModels(requestId?: string): Promise<LocalSpeechModel[]> {
    const payload = await this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "speech.local_models.list.request" },
      responseType: "speech.local_models.list.response",
    });
    if (payload.error) throw new Error(payload.error);
    return payload.models;
  }

  async downloadLocalSpeechModel(modelId: string, requestId?: string): Promise<void> {
    const payload = await this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "speech.local_models.download.request", modelId },
      responseType: "speech.local_models.download.response",
    });
    if (payload.error) throw new Error(payload.error);
  }

  async deleteLocalSpeechModel(modelId: string, requestId?: string): Promise<void> {
    const payload = await this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "speech.local_models.delete.request", modelId },
      responseType: "speech.local_models.delete.response",
    });
    if (payload.error) throw new Error(payload.error);
  }

  async forgeRemoveMember(
    options: { repo: ForgeRepoRef; memberId: string },
    requestId?: string,
  ): Promise<ForgeMemberRemovePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "forge.member.remove.request",
        repo: options.repo,
        memberId: options.memberId,
      },
      responseType: "forge.member.remove.response",
      timeout: 30000,
    });
  }

  async forgeCreateChangeRequest(
    options: {
      repo: ForgeRepoRef;
      base: string;
      head: string;
      title: string;
      body?: string;
      draft?: boolean;
    },
    requestId?: string,
  ): Promise<ForgeChangeRequestCreatePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "forge.change_request.create.request",
        repo: options.repo,
        base: options.base,
        head: options.head,
        title: options.title,
        body: options.body,
        draft: options.draft,
      },
      responseType: "forge.change_request.create.response",
      timeout: 30000,
    });
  }

  async forgeCloseChangeRequest(
    options: { repo: ForgeRepoRef; number: number },
    requestId?: string,
  ): Promise<ForgeChangeRequestClosePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "forge.change_request.close.request",
        repo: options.repo,
        number: options.number,
      },
      responseType: "forge.change_request.close.response",
      timeout: 30000,
    });
  }

  async forgeCreateRelease(
    options: {
      repo: ForgeRepoRef;
      tagName: string;
      name?: string;
      body?: string;
      draft?: boolean;
      prerelease?: boolean;
      target?: string;
    },
    requestId?: string,
  ): Promise<ForgeReleaseCreatePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "forge.release.create.request",
        repo: options.repo,
        tagName: options.tagName,
        name: options.name,
        body: options.body,
        draft: options.draft,
        prerelease: options.prerelease,
        target: options.target,
      },
      responseType: "forge.release.create.response",
      timeout: 30000,
    });
  }

  async forgeGetRelease(
    options: { repo: ForgeRepoRef; tagName: string },
    requestId?: string,
  ): Promise<ForgeReleaseGetPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "forge.release.get.request",
        repo: options.repo,
        tagName: options.tagName,
      },
      responseType: "forge.release.get.response",
      timeout: 20000,
    });
  }

  async getDirectorySuggestions(
    options: {
      query: string;
      limit?: number;
      cwd?: string;
      includeFiles?: boolean;
      includeDirectories?: boolean;
      matchMode?: "fuzzy" | "suffix";
    },
    requestId?: string,
  ): Promise<DirectorySuggestionsPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "directory_suggestions_request",
        query: options.query,
        cwd: options.cwd,
        includeFiles: options.includeFiles,
        includeDirectories: options.includeDirectories,
        matchMode: options.matchMode,
        limit: options.limit,
      },
      responseType: "directory_suggestions_response",
      // Home-tree scans on large home dirs can take several seconds; don't cut
      // the suggestion request off early (it would surface as an empty list).
    });
  }

  // ============================================================================
  // File Explorer
  // ============================================================================

  private async requestFileExplorer(
    cwd: string,
    path: string,
    mode: "list" | "file",
    requestId?: string,
    acceptBinary = false,
    maxBytes?: number,
    timeout?: number,
  ): Promise<FileExplorerPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "file_explorer_request",
        cwd,
        path,
        mode,
        ...(acceptBinary ? { acceptBinary: true } : {}),
        ...(maxBytes ? { maxBytes } : {}),
      },
      responseType: "file_explorer_response",
      timeout,
    });
  }

  async listDirectory(
    cwd: string,
    path: string,
    requestId?: string,
  ): Promise<FileExplorerDirectoryPayload> {
    const payload = await this.requestFileExplorer(cwd, path, "list", requestId);
    if (payload.error) {
      throw new Error(payload.error);
    }
    if (!payload.directory) {
      throw new Error("Directory listing unavailable.");
    }
    return payload.directory;
  }

  /**
   * `timeout` bounds the whole transfer, not each frame. `0` disables the timer (as
   * `workspace.create` does) for files that legitimately take longer than the default over a
   * slow link; a dead connection still rejects on disconnect.
   */
  async readFile(
    cwd: string,
    path: string,
    requestId?: string,
    maxBytes?: number,
    timeout?: number,
  ): Promise<FileReadResult> {
    const resolvedRequestId = this.createRequestId(requestId);
    this.pendingBinaryFileReads.set(resolvedRequestId, { cwd, path, maxBytes });
    try {
      const payload = await this.requestFileExplorer(
        cwd,
        path,
        "file",
        resolvedRequestId,
        true,
        maxBytes,
        timeout,
      );
      if (payload.error) {
        throw new Error(payload.error);
      }
      const binaryResult = this.completedBinaryFileReads.get(resolvedRequestId);
      if (binaryResult) {
        this.completedBinaryFileReads.delete(resolvedRequestId);
        return binaryResult;
      }
      if (!payload.file) {
        throw new Error("File unavailable.");
      }
      const result = legacyExplorerFileToBytes(payload.file);
      if (maxBytes && result.size > maxBytes) throw new Error("File is too large to display");
      return result;
    } finally {
      this.pendingBinaryFileReads.delete(resolvedRequestId);
      this.activeBinaryFileTransfers.delete(resolvedRequestId);
    }
  }

  async subscribeFile(
    input: { cwd: string; path: string },
    onUpdate: (version: FileVersion) => void,
  ): Promise<{ initial: FileVersion; unsubscribe: () => void }> {
    const subscriptionId = this.createRequestId();
    this.fileSubscriptions.set(subscriptionId, { ...input, onUpdate });
    try {
      const payload = await this.sendCorrelatedSessionRequest({
        message: {
          type: "fs.file.subscribe.request",
          cwd: input.cwd,
          path: input.path,
          subscriptionId,
        },
        responseType: "fs.file.subscribe.response",
      });
      return {
        initial: payload.initial,
        unsubscribe: () => {
          if (!this.fileSubscriptions.delete(subscriptionId)) return;
          void this.sendCorrelatedSessionRequest({
            message: { type: "fs.file.unsubscribe.request", subscriptionId },
            responseType: "fs.file.unsubscribe.response",
          }).catch(() => undefined);
        },
      };
    } catch (error) {
      this.fileSubscriptions.delete(subscriptionId);
      throw error;
    }
  }

  async writeFile(input: {
    cwd: string;
    path: string;
    content: string;
    /** `base64` requires `server_info.features.fileByteWrites`. */
    contentEncoding?: "utf-8" | "base64";
    expectedModifiedAt: string;
    expectedRevision?: string;
  }): Promise<FileWriteResult> {
    const payload = await this.sendCorrelatedSessionRequest({
      message: { type: "fs.file.write.request", ...input },
      responseType: "fs.file.write.response",
    });
    return payload.result;
  }

  private assertUploadTransportConnected(uploadTransport: DaemonTransport | null): void {
    if (this.transport !== uploadTransport || this.connectionState.status !== "connected") {
      throw new DaemonConnectionError("Connection changed during file upload");
    }
  }

  private async streamUploadFileChunks(params: {
    bytes: Uint8Array;
    chunkSize: number;
    requestId: string;
    uploadTransport: DaemonTransport | null;
    isSettled: () => boolean;
    responsePromise: Promise<FileUploadResult>;
    sendFrame: (frame: Uint8Array) => Promise<unknown>;
  }): Promise<boolean> {
    const { bytes, chunkSize, requestId, uploadTransport, isSettled, responsePromise, sendFrame } =
      params;
    const unpaced = uploadTransport?.supportsDrain === false;
    // On transports without bufferedAmount backpressure (React Native / Android OkHttp),
    // confirm a 1 MiB window has drained via a correlated session ping/pong before queuing
    // more chunks so OkHttp's 16 MiB outbound queue never overflows and closes with code 1001.
    const unpacedFlushWindowBytes = 1024 * 1024;
    let unpacedBytesSinceFlush = 0;

    for (let offset = 0; offset < bytes.byteLength; offset += chunkSize) {
      // Native WebSocket.send encodes binary synchronously. Let rendering and
      // incoming messages run between bounded pieces on every platform.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      if (isSettled()) return true;
      this.assertUploadTransportConnected(uploadTransport);
      const chunkEnd = Math.min(offset + chunkSize, bytes.byteLength);
      const chunk = bytes.subarray(offset, chunkEnd);
      await sendFrame(
        encodeFileTransferFrame({
          opcode: FileTransferOpcode.FileChunk,
          requestId,
          payload: chunk,
        }),
      );
      if (!unpaced) continue;
      unpacedBytesSinceFlush += chunk.byteLength;
      if (unpacedBytesSinceFlush < unpacedFlushWindowBytes || chunkEnd >= bytes.byteLength) {
        continue;
      }
      unpacedBytesSinceFlush = 0;
      if (isSettled()) return true;
      this.assertUploadTransportConnected(uploadTransport);
      const flushPing = this.ping({ timeoutMs: 0 });
      void flushPing.catch(() => undefined);
      await Promise.race([flushPing, responsePromise]);
      if (isSettled()) return true;
    }

    return false;
  }

  async uploadFile(input: FileUploadInput): Promise<FileUploadResult> {
    const bytes = asUint8Array(input.bytes);
    if (!bytes) {
      throw new Error("File bytes are required.");
    }
    // The file frames bypass the send queue, so start only on an open connection.
    await this.whenConnected();
    const uploadTransport = this.transport;
    const resolvedRequestId = this.createRequestId(input.requestId);
    const modifiedAt = input.modifiedAt ?? new Date().toISOString();
    // Do not start the 60s RPC deadline while chunks are still streaming; slow uplinks can
    // legitimately take longer than 60s to finish sending all chunks. The response deadline
    // starts once FileEnd is sent.
    const responsePromise = this.sendCorrelatedRequest({
      requestId: resolvedRequestId,
      message: {
        type: "file.upload.request",
        fileName: input.fileName,
        mimeType: input.mimeType,
        size: bytes.byteLength,
        modifiedAt,
        requestId: resolvedRequestId,
      },
      responseType: "file.upload.response",
      timeout: 0,
      options: { skipQueue: true },
    });

    let settled = false;
    void responsePromise.then(
      () => {
        settled = true;
        return undefined;
      },
      () => {
        settled = true;
        return undefined;
      },
    );
    const sendFrame = (frame: Uint8Array) =>
      Promise.race([this.sendBinaryFrame(frame), responsePromise]);
    try {
      await sendFrame(
        encodeFileTransferFrame({
          opcode: FileTransferOpcode.FileBegin,
          requestId: resolvedRequestId,
          metadata: {
            mime: input.mimeType,
            size: bytes.byteLength,
            encoding: "binary",
            modifiedAt,
            fileName: input.fileName,
          },
        }),
      );

      if (settled) return await responsePromise;
      const settledDuringChunks = await this.streamUploadFileChunks({
        bytes,
        chunkSize: input.chunkSize ?? 128 * 1024,
        requestId: resolvedRequestId,
        uploadTransport,
        isSettled: () => settled,
        responsePromise,
        sendFrame,
      });
      if (settledDuringChunks) return await responsePromise;

      await sendFrame(
        encodeFileTransferFrame({
          opcode: FileTransferOpcode.FileEnd,
          requestId: resolvedRequestId,
        }),
      );
    } catch (error) {
      this.rejectWaitersForRequestId(
        resolvedRequestId,
        error instanceof Error ? error : new Error(String(error)),
      );
      throw error;
    }

    if (settled) return await responsePromise;
    let responseDeadline: ReturnType<typeof setTimeout> | null = null;
    try {
      const timeoutError = new DaemonConnectionError(
        `No response to file.upload.request after ${DEFAULT_SESSION_RPC_TIMEOUT_MS}ms`,
        "DAEMON_REQUEST_TIMEOUT",
      );
      responseDeadline = setTimeout(() => {
        this.rejectWaitersForRequestId(resolvedRequestId, timeoutError);
      }, DEFAULT_SESSION_RPC_TIMEOUT_MS);
      return await responsePromise;
    } finally {
      if (responseDeadline !== null) clearTimeout(responseDeadline);
    }
  }

  async requestDownloadToken(
    cwd: string,
    path: string,
    requestId?: string,
  ): Promise<FileDownloadTokenPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "file_download_token_request",
        cwd,
        path,
      },
      responseType: "file_download_token_response",
    });
  }

  /**
   * Requests a short-lived single-use ticket for opening a dedicated binary
   * network tunnel WebSocket against this daemon (ADR-0065).
   * Gated on `server_info.features.networkTunnel`.
   */
  async createNetworkTunnelTicket(requestId?: string): Promise<NetworkTunnelCreateTicketPayload> {
    if (!this.isConnected) {
      throw this.unavailableError();
    }
    // COMPAT(networkTunnel): added in v0.12.4, remove gate after 2027-05-26.
    if (this.getLastServerInfoMessage()?.features?.networkTunnel !== true) {
      throw Object.assign(new Error("Update the daemon to use the network tunnel"), {
        code: "unsupported_capability",
      });
    }
    return this.sendNamespacedCorrelatedSessionRequest<"network.tunnel.create_ticket.response">({
      requestId,
      message: { type: "network.tunnel.create_ticket.request" },
    });
  }

  async requestProjectIcon(
    cwd: string,
    requestId?: string,
  ): Promise<ProjectIconResponse["payload"]> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "project_icon_request",
        cwd,
      },
      responseType: "project_icon_response",
    });
  }

  async getProjectIcon(
    projectId: string,
    requestId?: string,
  ): Promise<ProjectIconGetResponse["payload"]> {
    return this.sendNamespacedCorrelatedSessionRequest<"project.icon.get.response">({
      requestId,
      message: { type: "project.icon.get.request", projectId },
    });
  }

  // ============================================================================
  // Provider Models / Commands
  // ============================================================================

  async listProviderModels(
    provider: AgentProvider,
    options?: { cwd?: string; requestId?: string },
  ): Promise<ListProviderModelsPayload> {
    const payload = await this.sendCorrelatedSessionRequest({
      requestId: options?.requestId,
      message: {
        type: "list_provider_models_request",
        provider,
        cwd: options?.cwd,
      },
      responseType: "list_provider_models_response",
      // Provider SDK cold starts (especially model discovery) can exceed 60s.
      timeout: 90000,
    });
    return normalizeListProviderModelsPayload(payload);
  }

  async listProviderModes(
    provider: AgentProvider,
    options?: { cwd?: string; requestId?: string },
  ): Promise<ListProviderModesPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options?.requestId,
      message: {
        type: "list_provider_modes_request",
        provider,
        cwd: options?.cwd,
      },
      responseType: "list_provider_modes_response",
      timeout: 90000,
    });
  }

  /**
   * The controls a draft agent would show and the options it would run with: `config.json`
   * defaults merged with the draft's own `providerOptions`, resolved by the daemon.
   */
  async listProviderControls(
    draftConfig: ListCommandsDraftConfig,
    options?: { requestId?: string },
  ): Promise<ListProviderControlsPayload> {
    const legacy = this.legacyProviderOptions();
    if (legacy) {
      const { providerOptions, ...rest } = draftConfig;
      const payload = await this.listProviderFeatures(
        {
          ...rest,
          // A legacy daemon reads the options it exposes as features, whatever the others are.
          ...(providerOptions ? { featureValues: providerOptions } : {}),
        },
        options,
      );
      return legacy.controlsResponse(payload);
    }
    return this.sendCorrelatedSessionRequest({
      requestId: options?.requestId,
      message: { type: "provider.controls.list.request", draftConfig },
      responseType: "provider.controls.list.response",
      timeout: 90000,
    });
  }

  async listProviderFeatures(
    draftConfig: ListCommandsDraftConfig,
    options?: { requestId?: string },
  ): Promise<ListProviderFeaturesPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options?.requestId,
      message: {
        type: "list_provider_features_request",
        draftConfig,
      },
      responseType: "list_provider_features_response",
      timeout: 90000,
    });
  }

  async listAvailableProviders(options?: {
    requestId?: string;
  }): Promise<ListAvailableProvidersPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options?.requestId,
      message: {
        type: "list_available_providers_request",
      },
      responseType: "list_available_providers_response",
    });
  }

  async getProvidersSnapshot(options?: {
    cwd?: string;
    requestId?: string;
  }): Promise<GetProvidersSnapshotPayload> {
    const payload = await this.sendCorrelatedSessionRequest({
      requestId: options?.requestId,
      message: {
        type: "get_providers_snapshot_request",
        cwd: options?.cwd,
      },
      responseType: "get_providers_snapshot_response",
    });
    return normalizeProvidersSnapshotPayload(payload);
  }

  async getDaemonConfig(
    requestId?: string,
  ): Promise<{ requestId: string; config: MutableDaemonConfig }> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "get_daemon_config_request",
      },
      responseType: "get_daemon_config_response",
    });
  }

  async appendAgentTimelineItem(
    agentId: string,
    item: Omit<import("@jagentdesk/protocol/agent-types").PluginTimelineItem, "pluginId">,
  ): Promise<{ seq: number; epoch: string }> {
    const requestId = this.createRequestId();
    const payload = await this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "agent.timeline.append.request", requestId, agentId, item },
      responseType: "agent.timeline.append.response",
    });
    return { seq: payload.seq, epoch: payload.epoch };
  }

  async getPluginCatalog(): Promise<PluginCatalogEntry[]> {
    if (this.config.createPluginClientBundleStore && !this.pluginClientBundleStore) {
      const serverInfo = this.getLastServerInfoMessage();
      if (!serverInfo) throw new Error("Plugin catalog requires a connected host");
      this.pluginClientBundleStore = this.config.createPluginClientBundleStore(serverInfo.serverId);
    }
    const store = this.pluginClientBundleStore;
    if (store) {
      this.pluginClientBundlesLoaded ??= store.load().then(
        (bundles) => {
          for (const { id, ...bundle } of bundles) this.pluginClientBundles.set(id, bundle);
          return undefined;
        },
        (error) => this.logger.warn({ err: error }, "Failed to load plugin client bundles"),
      );
      await this.pluginClientBundlesLoaded;
    }
    const requestId = this.createRequestId();
    const cached = this.pluginClientBundles;
    const cachedClientBundles = [...cached].map(([id, { clientBundleHash }]) => ({
      id,
      clientBundleHash,
    }));
    const payload = await this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "plugin.catalog.get.request",
        requestId,
        ...(cachedClientBundles.length > 0 ? { cachedClientBundles } : {}),
      },
      responseType: "plugin.catalog.get.response",
    });
    const retained = new Map<string, { clientBundleHash: string; clientBundle: string }>();
    const plugins = payload.plugins.map(
      ({ clientBundle: received, ...plugin }): PluginCatalogEntry => {
        let sent: string | undefined = received;
        const previous = cached.get(plugin.id);
        // COMPAT(pluginCatalogBundleRequired): added in v0.9.59, remove after 2027-04-27.
        // Keep the required wire string for old clients; a known hash marks the omitted code.
        if (sent === "" && previous?.clientBundleHash === plugin.clientBundleHash) sent = undefined;
        const clientBundle =
          sent ??
          (previous?.clientBundleHash === plugin.clientBundleHash
            ? previous?.clientBundle
            : undefined);
        if (clientBundle === undefined) {
          throw new Error(`Plugin catalog left out the client bundle for ${plugin.id}`);
        }
        // COMPAT(pluginCatalogBundleHash): introduced by PR #6732 (unreleased); remove after
        // 2027-04-27 once the daemon floor includes bundle hashes. Older bundles are not retained.
        if (plugin.clientBundleHash !== undefined) {
          retained.set(plugin.id, { clientBundleHash: plugin.clientBundleHash, clientBundle });
        }
        return Object.assign(plugin, { clientBundle });
      },
    );
    this.pluginClientBundles = retained;
    if (store) {
      this.pluginClientBundlesWrite = [...retained].map(([id, bundle]) =>
        Object.assign({ id }, bundle),
      );
      void this.persistPluginClientBundles(store);
    }
    return plugins;
  }

  private async persistPluginClientBundles(store: PluginClientBundleStore): Promise<void> {
    if (this.pluginClientBundlesWriting) return;
    this.pluginClientBundlesWriting = true;
    try {
      while (this.pluginClientBundlesWrite) {
        const bundles = this.pluginClientBundlesWrite;
        this.pluginClientBundlesWrite = undefined;
        try {
          await store.replace(bundles);
        } catch (error) {
          this.logger.warn({ err: error }, "Failed to persist plugin client bundles");
        }
      }
    } finally {
      this.pluginClientBundlesWriting = false;
    }
  }

  async getBuiltinPluginState(): Promise<{
    plugins: BuiltinPluginListItem[];
    canManage?: boolean;
  }> {
    const requestId = this.createRequestId();
    const payload = await this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "plugins.builtin.list.request", requestId },
      responseType: "plugins.builtin.list.response",
    });
    return { ...payload, plugins: mergeBuiltinPluginWireState(payload) };
  }

  async listBuiltinPlugins(): Promise<BuiltinPluginListItem[]> {
    const requestId = this.createRequestId();
    const payload = await this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "plugins.builtin.list.request", requestId },
      responseType: "plugins.builtin.list.response",
    });
    return mergeBuiltinPluginWireState(payload);
  }

  async setBuiltinPlugin(
    id: BuiltinPluginId,
    enabled: boolean,
    cascade = false,
  ): Promise<BuiltinPluginListItem[]> {
    const requestId = this.createRequestId();
    const payload = await this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "plugins.builtin.set.request", requestId, id, enabled, cascade },
      responseType: "plugins.builtin.set.response",
    });
    return mergeBuiltinPluginWireState(payload);
  }

  async listPlugins(): Promise<PluginListItem[]> {
    const requestId = this.createRequestId();
    const payload = await this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "plugin.list.request", requestId },
      responseType: "plugin.list.response",
    });
    return payload.plugins;
  }

  /**
   * A `Uint8Array` input or output crosses the wire as a binary frame. Any other value is JSON and
   * must not contain a `Uint8Array`.
   */
  async invokePluginRpc(pluginId: string, method: string, input: unknown): Promise<unknown> {
    assertPluginWireValue(input, "input");
    const requestId = this.createRequestId();
    if (!(input instanceof Uint8Array)) {
      const payload = await this.sendCorrelatedSessionRequest({
        requestId,
        message: {
          type: "plugin.rpc.invoke.request",
          requestId,
          pluginId,
          method,
          input,
        },
        responseType: "plugin.rpc.invoke.response",
      });
      return payload.output;
    }
    this.requirePluginSubscriptions();
    const frame = encodePluginInputFrame({ requestId, pluginId, method, payload: input });
    const payload = await this.sendCorrelatedRequest({
      requestId,
      message: { type: "plugin.rpc.invoke.request", requestId, pluginId, method, input: null },
      responseType: "plugin.rpc.invoke.response",
      options: { skipQueue: true },
      transmit: async () => this.sendBinaryFrame(frame),
    });
    return payload.output;
  }

  /** One subscription to a plugin subscription handler; events arrive as updates and binary. */
  observeWorkspaceSetup(
    workspaceId: string,
    options?: { signal?: AbortSignal },
  ): OwnedSubscription<CorrelatedResponsePayload<"workspace.setup.subscribe.response">> {
    return this.owned.observe(async (accept) => {
      if (this.lastServerInfoMessage?.features?.workspaceSetupObservation !== true)
        throw new Error("Update the host to observe workspace setup");
      const requestId = this.createRequestId();
      return this.sendCorrelatedSessionRequest({
        requestId,
        message: { type: "workspace.setup.subscribe.request", requestId, workspaceId },
        responseType: "workspace.setup.subscribe.response",
        selectPayload: (payload) => {
          accept(payload);
          return payload;
        },
      });
    }, options?.signal);
  }

  observePluginRpc(
    pluginId: string,
    method: string,
    input: unknown,
    options?: { signal?: AbortSignal },
  ): OwnedSubscription<CorrelatedResponsePayload<"plugin.rpc.subscribe.response">> {
    assertPluginWireValue(input, "input");
    return this.owned.observe(async (accept) => {
      this.requirePluginSubscriptions();
      const requestId = this.createRequestId();
      const result = await this.sendCorrelatedSessionRequest({
        requestId,
        message: { type: "plugin.rpc.subscribe.request", requestId, pluginId, method, input },
        responseType: "plugin.rpc.subscribe.response",
        selectPayload: (payload) => {
          accept(payload);
          return payload;
        },
      });
      return result;
    }, options?.signal);
  }

  observeEvents(
    events: SessionEventSubscription[],
    options?: { signal?: AbortSignal; notifications?: boolean },
  ): OwnedSubscription<CorrelatedResponsePayload<"session.events.set_subscription.response">> {
    const subscription = this.owned.observe<
      CorrelatedResponsePayload<"session.events.set_subscription.response">
    >(async (accept) => {
      if (this.lastServerInfoMessage?.features?.explicitEventSubscriptions !== true)
        throw new Error("Update the host to observe session events");
      const requestId = this.createRequestId();
      return this.sendCorrelatedSessionRequest({
        requestId,
        message: {
          type: "session.events.set_subscription.request",
          requestId,
          events,
          notifications: options?.notifications,
        },
        responseType: "session.events.set_subscription.response",
        selectPayload: (payload) => {
          accept(payload);
          return payload;
        },
      });
    }, options?.signal);
    const observation = { events: new Set(events), subscription };
    if (options?.signal?.aborted) return subscription;
    this.eventObservations.add(observation);
    const forget = () => this.eventObservations.delete(observation);
    options?.signal?.addEventListener("abort", forget, { once: true });
    const release = subscription.release;
    subscription.release = () => {
      this.eventObservations.delete(observation);
      options?.signal?.removeEventListener("abort", forget);
      return release();
    };
    return subscription;
  }

  private requirePluginSubscriptions(): void {
    if (this.lastServerInfoMessage?.features?.pluginSubscriptions !== true)
      throw new Error("Update the host to use plugin subscriptions and binary plugin RPC");
  }

  async getPluginLogs(pluginId: string): Promise<PluginLogEntry[]> {
    const requestId = this.createRequestId();
    const payload = await this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "plugin.logs.get.request", requestId, pluginId },
      responseType: "plugin.logs.get.response",
    });
    return payload.entries;
  }

  async installDirectoryPlugin(path: string, id?: string): Promise<PluginListItem> {
    const requestId = this.createRequestId();
    const payload = await this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "plugin.directory.install.request", requestId, path, ...(id ? { id } : {}) },
      responseType: "plugin.directory.install.response",
    });
    return payload.plugin;
  }

  async installSourcePlugin(
    source: string,
    options: { id?: string; ref?: string; pluginPath?: string } = {},
  ): Promise<PluginListItem> {
    const requestId = this.createRequestId();
    const payload = await this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "plugin.source.install.request",
        requestId,
        source,
        ...(options.id ? { id: options.id } : {}),
        ...(options.ref ? { ref: options.ref } : {}),
        ...(options.pluginPath ? { pluginPath: options.pluginPath } : {}),
      },
      responseType: "plugin.source.install.response",
      // Git clones, npm installs and plugin builds run on the host before the reply.
      timeout: 5 * 60 * 1000,
    });
    return payload.plugin;
  }

  private requirePluginUpdates(): void {
    // COMPAT(pluginSourceUpdates): added in v0.8.0; remove after 2027-03-16 once daemon floor supports reviewed updates.
    if (this.getLastServerInfoMessage()?.features?.pluginSourceUpdates !== true)
      throw new Error("Update the host to review plugin updates.");
  }

  async previewPluginUpdates(
    input: { pluginId?: string; target?: PluginUpdateSelection } = {},
  ): Promise<PluginUpdatePreview[]> {
    this.requirePluginUpdates();
    const requestId = this.createRequestId();
    const payload = await this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "plugin.source.update.preview.request", requestId, ...input },
      responseType: "plugin.source.update.preview.response",
      timeout: 300_000,
    });
    return payload.plugins;
  }

  async applyPluginUpdates(proposals: PluginUpdateProposal[]): Promise<PluginUpdateResult[]> {
    this.requirePluginUpdates();
    const requestId = this.createRequestId();
    const payload = await this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "plugin.source.update.apply.request", requestId, proposals },
      responseType: "plugin.source.update.apply.response",
      timeout: 300_000,
    });
    return payload.plugins;
  }

  async inspectDirectoryPlugin(path: string): Promise<{ id: string }> {
    const requestId = this.createRequestId();
    const payload = await this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "plugin.directory.inspect.request", requestId, path },
      responseType: "plugin.directory.inspect.response",
    });
    return { id: payload.id };
  }

  async reloadPlugin(pluginId: string): Promise<PluginListItem> {
    return this.managePlugin("reload", pluginId);
  }

  async enablePlugin(pluginId: string): Promise<PluginListItem> {
    return this.managePlugin("enable", pluginId);
  }

  async disablePlugin(pluginId: string): Promise<PluginListItem> {
    return this.managePlugin("disable", pluginId);
  }

  async removePlugin(pluginId: string): Promise<void> {
    const requestId = this.createRequestId();
    await this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "plugin.remove.request", requestId, pluginId },
      responseType: "plugin.remove.response",
    });
  }

  private async managePlugin(
    action: "reload" | "enable" | "disable",
    pluginId: string,
  ): Promise<PluginListItem> {
    const requestId = this.createRequestId();
    const payload = await this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: `plugin.${action}.request`, requestId, pluginId },
      responseType: `plugin.${action}.response`,
      // Reload tears the plugin down and starts it again before the daemon answers, and it queues
      // behind other plugin lifecycle work. Wait for that answer instead of failing the reload at
      // the request deadline while the daemon keeps loading it.
      ...(action === "reload" ? { timeout: 0 } : {}),
    });
    return payload.plugin;
  }

  async getDaemonStatus(options?: DaemonStatusOptions): Promise<DaemonStatusPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options?.requestId,
      message: {
        type: "daemon.get_status.request",
      },
      responseType: "daemon.get_status.response",
      timeout: options?.timeout,
    });
  }

  async connectHub(hubUrl: string, token: string, requestId?: string) {
    this.requireHubRelationshipSupport();
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "hub.management.daemon.connect.request", hubUrl, token },
      responseType: "hub.management.daemon.connect.response",
    });
  }

  async getHubStatus(requestId?: string) {
    this.requireHubRelationshipSupport();
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "hub.management.daemon.get_status.request" },
      responseType: "hub.management.daemon.get_status.response",
    });
  }

  async disconnectHub(force = false, requestId?: string) {
    this.requireHubRelationshipSupport();
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "hub.management.daemon.disconnect.request", force },
      responseType: "hub.management.daemon.disconnect.response",
    });
  }

  async getDaemonPairingOffer(
    options?: DaemonPairingOfferOptions,
  ): Promise<DaemonPairingOfferPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options?.requestId,
      message: {
        type: "daemon.get_pairing_offer.request",
        ...(options?.forceRefresh ? { forceRefresh: true } : {}),
      },
      responseType: "daemon.get_pairing_offer.response",
      timeout: options?.timeout,
    });
  }

  /** Settings → Host → Tailscale (spec 07.8.7). Needs `server_info.features.tailscaleHost`. */
  async getTailscaleHostStatus(requestId?: string) {
    return this.sendNamespacedCorrelatedSessionRequest<
      "host.tsnet.get_status.response",
      HostTsnetStatusPayload
    >({
      requestId,
      message: { type: "host.tsnet.get_status.request" },
      selectPayload: (payload) => payload.tailscale,
    });
  }

  /** Starts the host's Tailscale node. Local channel only: other channels reject with
   * `local_channel_required`; a running node rejects with `tsnet_already_running`. */
  async loginTailscaleHost(requestId?: string) {
    return this.sendNamespacedCorrelatedSessionRequest<
      "host.tsnet.login.response",
      HostTsnetStatusPayload
    >({
      requestId,
      message: { type: "host.tsnet.login.request" },
      selectPayload: (payload) => payload.tailscale,
    });
  }

  /** Signs the host out of Tailscale (15.12.3). Local channel only. Paired devices stay. */
  async logoutTailscaleHost(requestId?: string) {
    return this.sendNamespacedCorrelatedSessionRequest<
      "host.tsnet.logout.response",
      HostTsnetStatusPayload
    >({
      requestId,
      message: { type: "host.tsnet.logout.request" },
      selectPayload: (payload) => payload.tailscale,
      timeout: 30_000,
    });
  }

  /**
   * The host page's "Enable Tailscale" switch (spec 15.12). `false` stops the node and keeps its
   * login across restarts; `true` starts it. Local channel only. Needs `features.tailscaleSwitch`.
   */
  async setTailscaleHostEnabled(enabled: boolean, requestId?: string) {
    return this.sendNamespacedCorrelatedSessionRequest<
      "host.tsnet.set_enabled.response",
      HostTsnetStatusPayload
    >({
      requestId,
      message: { type: "host.tsnet.set_enabled.request", enabled },
      selectPayload: (payload) => payload.tailscale,
      timeout: 30_000,
    });
  }

  async pairingDeviceRegister(input: {
    daemonPublicKeyB64: string;
    devicePublicKeyB64: string;
    deviceName?: string;
    requestId?: string;
  }): Promise<PairingDeviceRegisterResponse["payload"]> {
    return this.sendNamespacedCorrelatedSessionRequest<"pairing.device.register.response">({
      requestId: input.requestId,
      message: {
        type: "pairing.device.register.request",
        daemonPublicKeyB64: input.daemonPublicKeyB64,
        devicePublicKeyB64: input.devicePublicKeyB64,
        ...(input.deviceName ? { deviceName: input.deviceName } : {}),
      },
    });
  }

  async pairingDeviceCancel(input: {
    targetRequestId: string;
    reason?: string;
    requestId?: string;
  }): Promise<PairingDeviceCancelResponse["payload"]> {
    return this.sendNamespacedCorrelatedSessionRequest<"pairing.device.cancel.response">({
      requestId: input.requestId,
      message: {
        type: "pairing.device.cancel.request",
        targetRequestId: input.targetRequestId,
        ...(input.reason ? { reason: input.reason } : {}),
      },
    });
  }

  async pairingDeviceRevoke(
    deviceId: string,
    requestId?: string,
  ): Promise<PairingDeviceRevokeResponse["payload"]> {
    return this.sendNamespacedCorrelatedSessionRequest<"pairing.device.revoke.response">({
      requestId,
      message: {
        type: "pairing.device.revoke.request",
        deviceId,
      },
    });
  }

  /** The public key this client signs its hello with, to find itself in the paired devices. */
  getDevicePublicKeyB64(): string | null {
    return this.config.deviceSigning?.devicePublicKeyB64 ?? null;
  }

  async pairingDeviceList(requestId?: string): Promise<PairingDeviceListResponse["payload"]> {
    return this.sendNamespacedCorrelatedSessionRequest<"pairing.device.list.response">({
      requestId,
      message: {
        type: "pairing.device.list.request",
      },
    });
  }

  async collectDiagnostics(requestId?: string): Promise<DiagnosticsPayload> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId,
      message: {
        type: "diagnostics.request",
      },
    });
  }

  async patchDaemonConfig(
    config: MutableDaemonConfigPatch,
    requestId?: string,
  ): Promise<{ requestId: string; config: MutableDaemonConfig }> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "set_daemon_config_request",
        config,
      },
      responseType: "set_daemon_config_response",
    });
  }

  async getOrchestrationConfig(requestId?: string): Promise<{
    requestId: string;
    config: OrchestrationConfig;
  }> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId,
      message: { type: "orchestration.config.get.request" },
    });
  }

  // Skills are daemon-owned + synced: every device reads the same list/XP.
  async getSkills(requestId?: string): Promise<{ requestId: string; skills: Skill[] }> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId,
      message: { type: "skills.get.request" },
    });
  }

  async mutateSkills(
    mutation: SkillMutation,
    requestId?: string,
  ): Promise<{ requestId: string; skills: Skill[] }> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId,
      message: { type: "skills.mutate.request", mutation },
    });
  }

  // ── Memory built-in (spec 41). Errors reject with DaemonRpcError; codes: "secret",
  // "too_long", "empty", "not_found", "no_project", "disabled", "plugin_disabled".
  async listMemories(
    options: Omit<MemoryListRequest, "type" | "requestId">,
    requestId?: string,
  ): Promise<{
    requestId: string;
    memories: MemoryRecordWire[];
    projects: MemoryProject[];
    projectId: string | null;
  }> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId,
      message: { type: "memory.list.request", ...options },
    });
  }

  async saveMemory(
    input: Omit<MemorySaveRequest, "type" | "requestId">,
    requestId?: string,
  ): Promise<{ requestId: string; memory: MemoryRecordWire; deduplicated: boolean }> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId,
      message: { type: "memory.save.request", ...input },
    });
  }

  async deleteMemory(
    id: string,
    requestId?: string,
  ): Promise<{ requestId: string; id: string; deleted: boolean }> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId,
      message: { type: "memory.delete.request", id },
    });
  }

  async getAgentMemories(
    agentId: string,
    requestId?: string,
  ): Promise<{
    requestId: string;
    agentId: string;
    created: MemoryRecordWire[];
    used: MemoryUseWire[];
  }> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId,
      message: { type: "memory.agent.request", agentId },
    });
  }

  async getMemorySettings(
    requestId?: string,
  ): Promise<{ requestId: string; settings: MemorySettingsWire }> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId,
      message: { type: "memory.settings.get.request" },
    });
  }

  async setMemorySettings(
    patch: Omit<MemorySettingsSetRequest, "type" | "requestId">,
    requestId?: string,
  ): Promise<{ requestId: string; settings: MemorySettingsWire }> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId,
      message: { type: "memory.settings.set.request", ...patch },
    });
  }

  /** 👍/👎 on a memory or lesson (spec 42 §4). */
  async rateMemory(
    input: { id: string; helpful: boolean; agentId?: string },
    requestId?: string,
  ): Promise<{ requestId: string; memory: MemoryRecordWire }> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId,
      message: { type: "memory.rate.request", ...input },
    });
  }

  /** "Validate now": one lesson by id, or every lesson of a project. */
  async validateMemories(
    input: { id?: string; projectId?: string },
    requestId?: string,
  ): Promise<{ requestId: string; memories: MemoryRecordWire[] }> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId,
      message: { type: "memory.validate.request", ...input },
    });
  }

  /** The AGENTS.md / CLAUDE.md diff "Make this a project rule" would write (spec 42 §5). */
  async previewMemoryGraduation(id: string, requestId?: string): Promise<MemoryGraduationPreview> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId,
      message: { type: "memory.graduation.preview.request", id },
    });
  }

  async applyMemoryGraduation(
    input: { id: string; baseHash: string },
    requestId?: string,
  ): Promise<{ requestId: string; memory: MemoryRecordWire; path: string }> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId,
      message: { type: "memory.graduation.apply.request", ...input },
    });
  }

  // ── Native SKILL.md skills (spec 22.4). Errors reject with DaemonRpcError whose
  // `code` is one of NATIVE_SKILLS_ERROR_CODES (e.g. "skill_name_conflict",
  // "confirmation_required", "skill_not_owned").
  async listNativeSkills(
    options: { cwd?: string } = {},
    requestId?: string,
  ): Promise<{ requestId: string; skills: SkillEntry[]; written: SkillWrittenPaths }> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId,
      message: { type: "skills.catalog.list.request", ...options },
    });
  }

  async getNativeSkill(
    skillId: string,
    options: { cwd?: string } = {},
    requestId?: string,
  ): Promise<{ requestId: string; skill: SkillEntry; files: SkillFile[]; body: string }> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId,
      message: { type: "skills.catalog.get.request", skillId, ...options },
    });
  }

  async browseSkillSource(
    source: SkillSourceRef,
    options: { query?: string; refresh?: boolean } = {},
    requestId?: string,
  ): Promise<{ requestId: string; items: SkillCatalogItem[] }> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId,
      message: { type: "skills.sources.browse.request", source, ...options },
      timeout: 120_000,
    });
  }

  /**
   * Browse the configured sources (`skills.sources.list`): one source when
   * `sourceId` is given, else every enabled source merged and de-duplicated.
   * Items carry `sourceId` / `sourceLabel`; install them with
   * `{ source: { kind: "configured", sourceId }, itemId }`.
   */
  /** A directory source (ADR-0023) is searched: pass `query` and `page`; `hasMore` pages on. */
  async browseSkillSources(
    options: { sourceId?: string; query?: string; page?: number; refresh?: boolean } = {},
    requestId?: string,
  ): Promise<{ requestId: string; items: SkillCatalogItem[]; hasMore?: boolean }> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId,
      message: { type: "skills.sources.browse.request", ...options },
      timeout: 120_000,
    });
  }

  /** Probe the host again (spec 24.2); the result also arrives via server_info. */
  async refreshHostCapabilities(
    requestId?: string,
  ): Promise<{ requestId: string; capabilities: HostCapabilities }> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId,
      message: { type: "host.capabilities.refresh.request" },
      timeout: 60_000,
    });
  }

  /** What installing `tool` would do on the host (spec 24.3); nothing is installed. */
  async planHostTool(
    tool: string,
    requestId?: string,
  ): Promise<{
    requestId: string;
    plan: ToolInstallPlan | null;
    error: { code: string; message: string } | null;
  }> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId,
      message: { type: "host.tools.plan.request", tool },
      timeout: 60_000,
    });
  }

  /** Carry out a plan from planHostTool, streaming the installer's output lines. */
  async installHostTool(
    planId: string,
    options: { onProgress?: (line: string) => void } = {},
  ): Promise<{
    requestId: string;
    ok: boolean;
    version: string | null;
    path: string | null;
    error: { code: string; message: string } | null;
  }> {
    const requestId = this.createRequestId();
    const unsubscribe = options.onProgress
      ? this.on("host.tools.install.progress", (message) => {
          if (message.payload.requestId === requestId) options.onProgress?.(message.payload.line);
        })
      : null;
    try {
      return await this.sendNamespacedCorrelatedSessionRequest({
        requestId,
        message: { type: "host.tools.install.request", planId },
        timeout: 15 * 60_000,
      });
    } finally {
      unsubscribe?.();
    }
  }

  async listSkillSources(
    requestId?: string,
  ): Promise<{ requestId: string; sources: SkillSourceStatus[] }> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId,
      message: { type: "skills.sources.list.request" },
    });
  }

  /** Validates by listing the source once; rejects with `invalid_request` / `source_fetch_failed`. */
  async addSkillSource(
    input: { source: string | SkillSourceSpec; label?: string },
    requestId?: string,
  ): Promise<{ requestId: string; source: SkillSourceStatus }> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId,
      message: { type: "skills.sources.add.request", ...input },
      timeout: 120_000,
    });
  }

  async removeSkillSource(
    sourceId: string,
    requestId?: string,
  ): Promise<{ requestId: string; sourceId: string }> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId,
      message: { type: "skills.sources.remove.request", sourceId },
    });
  }

  /** Store (string) or clear (null) a directory source's API key; it never comes back. */
  async setSkillSourceApiKey(
    input: { sourceId: string; apiKey: string | null },
    requestId?: string,
  ): Promise<{ requestId: string; source: SkillSourceStatus }> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId,
      message: { type: "skills.sources.set_api_key.request", ...input },
    });
  }

  async setSkillSourceEnabled(
    input: { sourceId: string; enabled: boolean },
    requestId?: string,
  ): Promise<{ requestId: string; source: SkillSourceStatus }> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId,
      message: { type: "skills.sources.set_enabled.request", ...input },
    });
  }

  async installSkill(
    input: { item: SkillCatalogItemRef; scope: SkillScope; cwd?: string; rename?: string },
    requestId?: string,
  ): Promise<{
    requestId: string;
    skill: SkillEntry | null;
    plugin: SkillPluginInstallResult | null;
  }> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId,
      message: { type: "skills.install.request", ...input },
      timeout: 360_000,
    });
  }

  async uninstallSkill(
    input: { skillId: string; cwd?: string; confirm?: boolean },
    requestId?: string,
  ): Promise<{ requestId: string; removed: string[]; backupPath: string | null }> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId,
      message: { type: "skills.uninstall.request", ...input },
    });
  }

  async setSkillEnabled(
    input: { skillId: string; enabled: boolean; cwd?: string; confirm?: boolean },
    requestId?: string,
  ): Promise<{ requestId: string; skill: SkillEntry }> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId,
      message: { type: "skills.set_enabled.request", ...input },
    });
  }

  async authorSkill(
    input: {
      skillId?: string;
      name: string;
      description: string;
      body: string;
      scope: SkillScope;
      cwd?: string;
    },
    requestId?: string,
  ): Promise<{ requestId: string; skill: SkillEntry }> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId,
      message: { type: "skills.author.request", ...input },
    });
  }

  async learnSkill(
    input: { skillId: string; lesson: string; approved: boolean; agentId?: string; cwd?: string },
    requestId?: string,
  ): Promise<{ requestId: string; skill: SkillEntry }> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId,
      message: { type: "skills.learn.request", ...input },
    });
  }

  async forkSkill(
    input: { skillId: string; name?: string; cwd?: string },
    requestId?: string,
  ): Promise<{ requestId: string; skill: SkillEntry }> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId,
      message: { type: "skills.fork.request", ...input },
    });
  }

  // Daemon-recorded usage time-series for the day/month/year dashboard, plus the
  // persistent lifetime total (survives agent deletion).
  async getUsageHistory(
    requestId?: string,
  ): Promise<{ requestId: string; days: UsageDayRollup[]; lifetime: LifetimeUsage }> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId,
      message: { type: "usage.history.get.request" },
    });
  }

  // Destructive: zero the daemon's persisted usage/cost history + lifetime
  // baseline. Resolves with the post-reset (empty) state; the daemon also
  // broadcasts status:usage_changed so every other viewer drops to zero.
  async resetUsageHistory(
    requestId?: string,
  ): Promise<{ requestId: string; days: UsageDayRollup[]; lifetime: LifetimeUsage }> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId,
      message: { type: "usage.history.reset.request" },
    });
  }

  // Browser screencast (view-only): fetch the current frame of a browser tab. Polled by the
  // mobile BrowserPane to render a live view of the desktop-hosted browser.
  async requestBrowserScreenshot(input: {
    browserId: string;
    workspaceId: string;
    requestId?: string;
  }): Promise<BrowserScreenshotResponse["payload"]> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId: input.requestId,
      message: {
        type: "browser.screenshot.request",
        browserId: input.browserId,
        workspaceId: input.workspaceId,
      },
    });
  }

  // List the host's live browser tabs so a viewer client can pick one to screencast.
  async requestBrowserList(input: {
    workspaceId: string;
    requestId?: string;
  }): Promise<BrowserListResponse["payload"]> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId: input.requestId,
      message: {
        type: "browser.list.request",
        workspaceId: input.workspaceId,
      },
    });
  }

  async patchOrchestrationConfig(
    config: OrchestrationConfigPatch,
    requestId?: string,
  ): Promise<{ requestId: string; config: OrchestrationConfig }> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId,
      message: { type: "orchestration.config.update.request", config },
    });
  }

  async prepareOrchestrationTask(input: {
    rawRequest: string;
    workspaceId?: string;
    cwd?: string;
    routeCategory?: OrchestrationRouteCategory;
    requestId?: string;
  }): Promise<{ requestId: string; brief: OrchestrationTaskBrief }> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId: input.requestId,
      message: {
        type: "orchestration.task.prepare.request",
        rawRequest: input.rawRequest,
        ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
        ...(input.cwd ? { cwd: input.cwd } : {}),
        ...(input.routeCategory ? { routeCategory: input.routeCategory } : {}),
      },
    });
  }

  sendBrowserAutomationExecuteResponse(response: BrowserAutomationExecuteResponse): void {
    this.sendSessionMessageStrict(response);
  }

  async readProjectConfig(repoRoot: string, requestId?: string): Promise<ReadProjectConfigPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "read_project_config_request",
        repoRoot,
      },
      responseType: "read_project_config_response",
    });
  }

  async writeProjectConfig(input: WriteProjectConfigInput): Promise<WriteProjectConfigPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: input.requestId,
      message: {
        type: "write_project_config_request",
        repoRoot: input.repoRoot,
        config: input.config,
        expectedRevision: input.expectedRevision,
      },
      responseType: "write_project_config_response",
    });
  }

  async refreshProvidersSnapshot(options?: {
    cwd?: string;
    providers?: AgentProvider[];
    requestId?: string;
  }): Promise<RefreshProvidersSnapshotPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options?.requestId,
      message: {
        type: "refresh_providers_snapshot_request",
        cwd: options?.cwd,
        providers: options?.providers,
      },
      responseType: "refresh_providers_snapshot_response",
      timeout: 120000,
    });
  }

  async getProviderDiagnostic(
    provider: AgentProvider,
    options?: { requestId?: string },
  ): Promise<ProviderDiagnosticPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options?.requestId,
      message: {
        type: "provider_diagnostic_request",
        provider,
      },
      responseType: "provider_diagnostic_response",
      timeout: 180000,
    });
  }

  /** Install and update links plus installed state. Requires `features.providerInstallation`. */
  async inspectProviderInstallation(
    provider: AgentProvider,
    options?: { refresh?: boolean; requestId?: string },
  ): Promise<ProviderInstallationInspectPayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"provider.installation.inspect.response">({
      requestId: options?.requestId,
      message: {
        type: "provider.installation.inspect.request",
        provider,
        ...(options?.refresh ? { refresh: true } : {}),
      },
      timeout: 60_000,
    });
  }

  /** Whether the provider reports a newer version. Requires `features.providerInstallation`. */
  async checkProviderUpdates(
    provider: AgentProvider,
    options?: { refresh?: boolean; requestId?: string },
  ): Promise<ProviderInstallationCheckUpdatesPayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"provider.installation.check_updates.response">(
      {
        requestId: options?.requestId,
        message: {
          type: "provider.installation.check_updates.request",
          provider,
          ...(options?.refresh ? { refresh: true } : {}),
        },
        timeout: 60_000,
      },
    );
  }

  /** Starts the provider's update, or joins the running one. Follow it with `observeProviderUpdates`. */
  async updateProvider(
    provider: AgentProvider,
    options?: { requestId?: string },
  ): Promise<ProviderInstallationUpdatePayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"provider.installation.update.response">({
      requestId: options?.requestId,
      message: { type: "provider.installation.update.request", provider },
      timeout: 60_000,
    });
  }

  /**
   * The provider's latest update, then `provider.installation.update.progress` as updates start,
   * report output and settle, and `provider.installation.update.cleared` when a refresh drops a
   * failed update. Survives reconnects: each new snapshot replaces the previous one.
   */
  observeProviderUpdates(
    provider: AgentProvider,
    options?: { signal?: AbortSignal },
  ): OwnedSubscription<
    CorrelatedResponsePayload<"provider.installation.update.subscribe.response">
  > {
    return this.owned.observe(async (accept) => {
      const requestId = this.createRequestId();
      return this.sendCorrelatedSessionRequest({
        requestId,
        message: { type: "provider.installation.update.subscribe.request", provider, requestId },
        responseType: "provider.installation.update.subscribe.response",
        selectPayload: (payload) => {
          accept(payload);
          return payload;
        },
      });
    }, options?.signal);
  }

  async listUsageReports(
    options?: {
      agentId?: string;
      requestId?: string;
      forceRefresh?: boolean;
      reportIds?: string[];
    },
    onReport?: (report: UsageReportEntry) => void,
  ): Promise<UsageListReportsPayload> {
    const features = this.getLastServerInfoMessage()?.features;
    if (!supportsUsageReports(features)) {
      throw new Error("Update the host to see usage.");
    }
    if (options?.agentId !== undefined && options.reportIds !== undefined)
      throw new Error("agentId and reportIds cannot be combined");
    const requestId = this.createRequestId(options?.requestId);
    let active = true;
    const unsubscribe = this.subscribeRawMessages((message) => {
      if (
        !active ||
        !("payload" in message) ||
        !("requestId" in message.payload) ||
        message.payload.requestId !== requestId
      )
        return;
      if (message.type === "usage.list_reports.response" || message.type === "rpc_error") {
        active = false;
        return;
      }
      if (message.type !== "usage.list_reports.update") return;
      onReport?.(message.payload.report);
    });
    try {
      const response = await this.sendRequest({
        requestId,
        message: {
          type: "usage.list_reports.request",
          stream: true,
          acceptsNotFetched: true,
          requestId,
          forceRefresh: options?.forceRefresh,
          reportIds: options?.reportIds,
          agentId: options?.agentId,
        },
        select: (message) =>
          message.type === "usage.list_reports.response" && message.payload.requestId === requestId
            ? message.payload
            : null,
      });
      if (response.error != null) throw new Error(response.error);
      return { requestId, reports: response.reports };
    } finally {
      active = false;
      unsubscribe();
    }
  }

  /** Host failover/child-provider settings and this agent's overrides (spec 40 §4–§5). */
  async getAgentContinuity(
    agentId: string,
    options?: { requestId?: string },
  ): Promise<AgentContinuityGetPayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"agent.continuity.get.response">({
      requestId: options?.requestId,
      message: { type: "agent.continuity.get.request", agentId },
    });
  }

  /** `null` clears an override back to the host setting; an omitted key is left alone. */
  async setAgentContinuity(
    agentId: string,
    patch: {
      failover?: AgentFailoverConfig | null;
      autoRollover?: AgentAutoRolloverConfig | null;
      crossProviderChildren?: CrossProviderChildrenConfig | null;
    },
  ): Promise<void> {
    const payload =
      await this.sendNamespacedCorrelatedSessionRequest<"agent.continuity.set.response">({
        message: { type: "agent.continuity.set.request", agentId, ...patch },
      });
    if (payload.error) throw new Error(payload.error);
  }

  /** "Continue with …" after a usage limit: switch and resend the failed turn's message. */
  async continueAgentWithProvider(
    agentId: string,
    target: { provider: string; model: string | null },
  ): Promise<void> {
    const payload =
      await this.sendNamespacedCorrelatedSessionRequest<"agent.failover.continue.response">({
        message: { type: "agent.failover.continue.request", agentId, ...target },
      });
    if (!payload.accepted) throw new Error(payload.error ?? "Continue with provider failed");
  }

  /**
   * Spec 42 §6: fresh native session on the same provider and model, with the ledger handoff.
   * With `reopenSessionId` (spec 49 A49.12) it resumes a session from rolledOverSessions.
   */
  async rolloverAgent(
    agentId: string,
    options?: { reopenSessionId?: string },
  ): Promise<{ sessionId: string | null; handoffId: string | null }> {
    const payload = await this.sendNamespacedCorrelatedSessionRequest<"agent.rollover.response">({
      message: {
        type: "agent.rollover.request",
        agentId,
        ...(options?.reopenSessionId ? { reopenSessionId: options.reopenSessionId } : {}),
      },
    });
    if (payload.error) throw new Error(payload.error);
    return { sessionId: payload.sessionId, handoffId: payload.handoffId };
  }

  /** Spec 42 §7: one visible turn asking the agent to save pending lessons. */
  async captureAgentLessons(agentId: string): Promise<void> {
    const payload =
      await this.sendNamespacedCorrelatedSessionRequest<"agent.lessons.capture.response">({
        message: { type: "agent.lessons.capture.request", agentId },
      });
    if (!payload.accepted) throw new Error(payload.error ?? "Capture lessons failed");
  }

  /** A page of the host's notification feed, newest first (ADR-0063). */
  async listNotificationFeed(options?: {
    before?: string;
    limit?: number;
    requestId?: string;
  }): Promise<NotificationFeedListPayload> {
    this.requireNotificationFeed();
    return this.sendNamespacedCorrelatedSessionRequest<"notifications.feed.list.response">({
      requestId: options?.requestId,
      message: {
        type: "notifications.feed.list.request",
        ...(options?.before ? { before: options.before } : {}),
        ...(options?.limit ? { limit: options.limit } : {}),
      },
    });
  }

  /** Marks feed rows read for every device of the host: some ids, or all of them. */
  async markNotificationFeedRead(
    selection: { ids: string[] } | { all: true },
    options?: { requestId?: string },
  ): Promise<NotificationFeedMarkReadPayload> {
    this.requireNotificationFeed();
    return this.sendNamespacedCorrelatedSessionRequest<"notifications.feed.mark_read.response">({
      requestId: options?.requestId,
      message: { type: "notifications.feed.mark_read.request", ...selection },
    });
  }

  /**
   * Follows the host machine's CPU, memory, disk and network (ADR-0066). The daemon samples only
   * while some client is subscribed, so call the returned stop as soon as the stats leave the
   * screen. Every listener on this client shares one daemon subscription.
   */
  subscribeHostStats(
    listener: (sample: HostStatsSample) => void,
    options?: { intervalMs?: number | null },
  ): () => void {
    if (this.lastServerInfoMessage?.features?.hostStats !== true)
      throw new Error("Update the host to see its machine stats");
    this.hostStatsListeners.set(listener, options?.intervalMs ?? null);
    if (this.hostStatsSubscriptionId === null) {
      this.hostStatsSubscriptionId = this.createRequestId();
      this.hostStatsIntervalMs = this.wantedHostStatsIntervalMs();
      this.sendHostStatsSubscribe(this.hostStatsSubscriptionId);
    } else {
      this.updateHostStatsInterval();
    }
    let subscribed = true;
    return () => {
      if (!subscribed) return;
      subscribed = false;
      this.hostStatsListeners.delete(listener);
      const subscriptionId = this.hostStatsSubscriptionId;
      if (subscriptionId === null) return;
      if (this.hostStatsListeners.size > 0) {
        this.updateHostStatsInterval();
        return;
      }
      this.hostStatsSubscriptionId = null;
      this.hostStatsIntervalMs = null;
      void this.sendNamespacedCorrelatedSessionRequest<"host.stats.unsubscribe.response">({
        message: { type: "host.stats.unsubscribe.request", subscriptionId },
      }).catch(() => undefined);
    };
  }

  /**
   * How often `listener` wants a reading; null is the daemon's default. The subscription asks
   * the daemon for the shortest interval among its listeners. Older daemons push at their default.
   */
  setHostStatsInterval(
    listener: (sample: HostStatsSample) => void,
    intervalMs: number | null,
  ): void {
    if (!this.hostStatsListeners.has(listener)) return;
    this.hostStatsListeners.set(listener, intervalMs);
    this.updateHostStatsInterval();
  }

  private wantedHostStatsIntervalMs(): number | null {
    let shortest: number | null = null;
    for (const intervalMs of this.hostStatsListeners.values()) {
      // A listener on the default wants the fastest pace there is.
      if (intervalMs === null) return null;
      shortest = shortest === null ? intervalMs : Math.min(shortest, intervalMs);
    }
    return shortest;
  }

  private updateHostStatsInterval(): void {
    const wanted = this.wantedHostStatsIntervalMs();
    if (this.hostStatsSubscriptionId === null || wanted === this.hostStatsIntervalMs) return;
    this.hostStatsIntervalMs = wanted;
    // The daemon changes the interval of a subscription it holds under the same id.
    this.sendHostStatsSubscribe(this.hostStatsSubscriptionId);
  }

  private sendHostStatsSubscribe(subscriptionId: string): void {
    const intervalMs = this.hostStatsIntervalMs;
    void this.sendNamespacedCorrelatedSessionRequest<"host.stats.subscribe.response">({
      message: {
        type: "host.stats.subscribe.request",
        subscriptionId,
        ...(intervalMs !== null ? { intervalMs } : {}),
      },
    })
      .then((payload) => {
        if (payload.sample && payload.subscriptionId === this.hostStatsSubscriptionId)
          this.deliverHostStats(payload.sample);
        return;
      })
      .catch(() => undefined);
  }

  private resubscribeHostStats(): void {
    // The daemon replaces a subscription it still holds under the same id.
    if (this.hostStatsSubscriptionId !== null)
      this.sendHostStatsSubscribe(this.hostStatsSubscriptionId);
  }

  private deliverHostStats(sample: HostStatsSample): void {
    for (const listener of this.hostStatsListeners.keys()) {
      try {
        listener(sample);
      } catch {
        // A listener's failure must not stop the others.
      }
    }
  }

  // ── Worktrees built-in (ADR-0067). Off → requests reject with `plugin_disabled`.

  /** Worktrees of the host's projects; `agentId` keeps what that agent and its children created. */
  async listWorktrees(options?: {
    projectId?: string;
    agentId?: string;
    requestId?: string;
  }): Promise<WorktreesListPayload> {
    this.requireWorktreeManagement();
    return this.sendNamespacedCorrelatedSessionRequest<"worktrees.list.response">({
      requestId: options?.requestId,
      message: {
        type: "worktrees.list.request",
        ...(options?.projectId ? { projectId: options.projectId } : {}),
        ...(options?.agentId ? { agentId: options.agentId } : {}),
      },
    });
  }

  /** Measures sizes again in the background; new sizes arrive as `worktrees.changed`. */
  async refreshWorktreeSizes(options?: {
    paths?: string[];
    requestId?: string;
  }): Promise<WorktreesSizeRefreshPayload> {
    this.requireWorktreeManagement();
    return this.sendNamespacedCorrelatedSessionRequest<"worktrees.size.refresh.response">({
      requestId: options?.requestId,
      message: {
        type: "worktrees.size.refresh.request",
        ...(options?.paths ? { paths: options.paths } : {}),
      },
    });
  }

  async removeWorktree(input: {
    path: string;
    force?: boolean;
    deleteBranch?: boolean;
    requestId?: string;
  }): Promise<WorktreesRemovePayload> {
    this.requireWorktreeManagement();
    const { requestId, ...request } = input;
    return this.sendNamespacedCorrelatedSessionRequest<"worktrees.remove.response">({
      requestId,
      message: { type: "worktrees.remove.request", ...request },
      // Archiving the workspace runs its teardown commands first.
      timeout: 180_000,
    });
  }

  async cleanupIdleWorktrees(options?: {
    projectId?: string;
    /** Only this repository of a non-git project folder. */
    repoRoot?: string;
    requestId?: string;
  }): Promise<WorktreesCleanupIdlePayload> {
    this.requireWorktreeManagement();
    return this.sendNamespacedCorrelatedSessionRequest<"worktrees.cleanup_idle.response">({
      requestId: options?.requestId,
      message: {
        type: "worktrees.cleanup_idle.request",
        ...(options?.projectId ? { projectId: options.projectId } : {}),
        ...(options?.repoRoot ? { repoRoot: options.repoRoot } : {}),
      },
      timeout: 600_000,
    });
  }

  async pruneWorktrees(input: {
    repoRoot: string;
    requestId?: string;
  }): Promise<WorktreesPrunePayload> {
    this.requireWorktreeManagement();
    return this.sendNamespacedCorrelatedSessionRequest<"worktrees.prune.response">({
      requestId: input.requestId,
      message: { type: "worktrees.prune.request", repoRoot: input.repoRoot },
    });
  }

  private requireWorktreeManagement(): void {
    if (this.lastServerInfoMessage?.features?.worktreeManagement !== true)
      throw new Error("Update the host or turn on Worktrees to manage its worktrees");
  }

  /** The browser tabs an agent opened in a desktop app (spec 04 §27f). */
  async listAgentBrowserTabs(
    agentId: string,
    options?: { requestId?: string },
  ): Promise<BrowserTabsListPayload> {
    this.requireBrowserTabsView();
    return this.sendNamespacedCorrelatedSessionRequest<"browser.tabs.list.response">({
      requestId: options?.requestId,
      message: { type: "browser.tabs.list.request", agentId },
    });
  }

  /** Starts receiving `browser.tab.frame` for a tab; `error` says why the tab cannot be shown. */
  async subscribeBrowserTabFrames(
    input: { agentId: string; browserId: string },
    options?: { requestId?: string },
  ): Promise<{ device: string | null; error: string | null }> {
    this.requireBrowserTabsView();
    const payload =
      await this.sendNamespacedCorrelatedSessionRequest<"browser.tab.frames.subscribe.response">({
        requestId: options?.requestId,
        message: { type: "browser.tab.frames.subscribe.request", ...input },
      });
    return { device: payload.device, error: payload.error };
  }

  async unsubscribeBrowserTabFrames(
    browserId: string,
    options?: { requestId?: string },
  ): Promise<void> {
    this.requireBrowserTabsView();
    await this.sendNamespacedCorrelatedSessionRequest<"browser.tab.frames.unsubscribe.response">({
      requestId: options?.requestId,
      message: { type: "browser.tab.frames.unsubscribe.request", browserId },
    });
  }

  /** Sends a tap, scroll, text or navigation to a tab being watched. Resolves to an error or null. */
  async sendBrowserTabInput(
    input: { agentId: string; browserId: string; input: BrowserViewInput },
    options?: { requestId?: string },
  ): Promise<string | null> {
    this.requireBrowserTabsView();
    const payload = await this.sendNamespacedCorrelatedSessionRequest<"browser.tab.input.response">(
      {
        requestId: options?.requestId,
        message: { type: "browser.tab.input.request", ...input },
      },
    );
    return payload.error;
  }

  /** Desktop browser host: a screencast frame of a tab the daemon asked to stream. */
  sendBrowserScreencastFrame(frame: Omit<BrowserScreencastFrameMessage, "type">): boolean {
    // A frame lost to a dropped connection is replaced by the next one.
    try {
      void this.sendSessionMessageStrict({ type: "browser.screencast.frame", ...frame }).catch(
        () => undefined,
      );
      return true;
    } catch {
      return false;
    }
  }

  /** Desktop browser host: a screencast stopped because its tab went away. */
  sendBrowserScreencastEnded(input: Omit<BrowserScreencastEndedMessage, "type">): void {
    try {
      void this.sendSessionMessageStrict({ type: "browser.screencast.ended", ...input }).catch(
        () => undefined,
      );
    } catch {
      // Disconnected: the daemon ends the stream when the desktop's connection goes.
    }
  }

  private requireBrowserTabsView(): void {
    if (this.lastServerInfoMessage?.features?.browserTabsView !== true)
      throw new Error("Update the host to see this agent's browser tabs");
  }

  private requireNotificationFeed(): void {
    if (this.lastServerInfoMessage?.features?.notificationFeed !== true)
      throw new Error("Update the host to see its notification list");
  }

  /** The session ledger of an agent (spec 40 §2), with its handoffs and provider sessions. */
  async getAgentLedger(
    agentId: string,
    options?: { requestId?: string },
  ): Promise<AgentLedgerGetPayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"agent.ledger.get.response">({
      requestId: options?.requestId,
      message: {
        type: "agent.ledger.get.request",
        agentId,
      },
    });
  }

  async listProviderUsage(options?: { requestId?: string }): Promise<ProviderUsageListPayload> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId: options?.requestId,
      message: {
        type: "provider.usage.list.request",
      },
    });
  }

  // ============================================================================
  // Permissions
  // ============================================================================

  async respondToPermission(
    agentId: string,
    requestId: string,
    response: AgentPermissionResponse,
  ): Promise<void> {
    this.sendSessionMessage({
      type: "agent_permission_response",
      agentId,
      requestId,
      response,
    });
  }

  async respondToPermissionAndWait(
    agentId: string,
    requestId: string,
    response: AgentPermissionResponse,
    timeout = 15000,
  ): Promise<AgentPermissionResolvedPayload> {
    const message = SessionInboundMessageSchema.parse({
      type: "agent_permission_response",
      agentId,
      requestId,
      response,
    });
    return this.sendRequest({
      requestId,
      message,
      timeout,
      options: { skipQueue: true },
      select: (msg) => {
        if (msg.type !== "agent_permission_resolved") {
          return null;
        }
        if (msg.payload.requestId !== requestId) {
          return null;
        }
        if (msg.payload.agentId !== agentId) {
          return null;
        }
        return msg.payload;
      },
    });
  }

  // ============================================================================
  // Waiting / Streaming Helpers
  // ============================================================================

  async waitForAgentUpsert(
    agentId: string,
    predicate: (snapshot: AgentSnapshotPayload) => boolean,
    timeout = 60000,
  ): Promise<AgentSnapshotPayload> {
    const deadline = Date.now() + timeout;
    const remainingTimeoutMs = () => Math.max(1, deadline - Date.now());
    const timeoutError = () => new Error(`Timed out waiting for agent ${agentId}`);
    const fetchAgentWithinDeadline = () =>
      this.fetchAgent({ agentId, timeout: remainingTimeoutMs() }).catch(() => null);

    const initialResult = await fetchAgentWithinDeadline();
    if (initialResult && predicate(initialResult.agent)) {
      return initialResult.agent;
    }
    if (Date.now() >= deadline) {
      throw timeoutError();
    }

    return await new Promise<AgentSnapshotPayload>((resolve, reject) => {
      let settled = false;
      let pollInFlight = false;
      let pollTimer: ReturnType<typeof setInterval> | null = null;
      let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
      let unsubscribe: (() => void) | null = null;

      const finish = (
        result: { kind: "ok"; snapshot: AgentSnapshotPayload } | { kind: "error"; error: Error },
      ) => {
        if (settled) {
          return;
        }
        settled = true;
        if (timeoutTimer) {
          clearTimeout(timeoutTimer);
          timeoutTimer = null;
        }
        if (pollTimer) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
        if (unsubscribe) {
          unsubscribe();
          unsubscribe = null;
        }
        if (result.kind === "ok") {
          resolve(result.snapshot);
          return;
        }
        reject(result.error);
      };

      const maybeResolve = (snapshot: AgentSnapshotPayload | null) => {
        if (!snapshot) {
          return false;
        }
        if (!predicate(snapshot)) {
          return false;
        }
        finish({ kind: "ok", snapshot });
        return true;
      };

      const poll = async () => {
        if (settled || pollInFlight) {
          return;
        }
        pollInFlight = true;
        try {
          const result = await fetchAgentWithinDeadline();
          maybeResolve(result?.agent ?? null);
        } finally {
          pollInFlight = false;
        }
      };

      unsubscribe = this.on("agent_update", (message) => {
        if (settled) {
          return;
        }
        if (message.payload.kind !== "upsert") {
          return;
        }
        const snapshot = message.payload.agent;
        if (snapshot.id !== agentId) {
          return;
        }
        maybeResolve(snapshot);
      });

      const remaining = Math.max(1, deadline - Date.now());
      timeoutTimer = setTimeout(() => {
        finish({
          kind: "error",
          error: timeoutError(),
        });
      }, remaining);

      pollTimer = setInterval(() => {
        void poll();
      }, 250);
      void poll();
    });
  }

  async waitForFinish(agentId: string, timeout = 60000): Promise<WaitForFinishResult> {
    const requestId = this.createRequestId();
    const hasTimeout = Number.isFinite(timeout) && timeout > 0;
    const message = SessionInboundMessageSchema.parse({
      type: "wait_for_finish_request",
      requestId,
      agentId,
      ...(hasTimeout ? { timeoutMs: timeout } : {}),
    });
    const payload = await this.sendCorrelatedRequest({
      requestId,
      message,
      responseType: "wait_for_finish_response",
      timeout: hasTimeout ? timeout + 5000 : 0,
      options: { skipQueue: true },
    });
    return {
      status: payload.status,
      final: payload.final,
      error: payload.error,
      lastMessage: payload.lastMessage,
    };
  }

  // ============================================================================
  // Terminals
  // ============================================================================

  subscribeTerminals(input: { cwd: string; workspaceId?: string }): void {
    this.terminalDirectorySubscriptions.set(terminalSubscriptionKey(input.cwd, input.workspaceId), {
      cwd: input.cwd,
      workspaceId: input.workspaceId,
    });
    if (!this.transport || this.connectionState.status !== "connected") {
      return;
    }
    this.sendSessionMessage({
      type: "subscribe_terminals_request",
      cwd: input.cwd,
      ...(input.workspaceId !== undefined ? { workspaceId: input.workspaceId } : {}),
    });
  }

  unsubscribeTerminals(input: { cwd: string; workspaceId?: string }): void {
    this.terminalDirectorySubscriptions.delete(
      terminalSubscriptionKey(input.cwd, input.workspaceId),
    );
    if (!this.transport || this.connectionState.status !== "connected") {
      return;
    }
    this.sendSessionMessage({
      type: "unsubscribe_terminals_request",
      cwd: input.cwd,
      ...(input.workspaceId !== undefined ? { workspaceId: input.workspaceId } : {}),
    });
  }

  async listTerminals(
    cwd?: string,
    requestId?: string,
    options?: { workspaceId?: string },
  ): Promise<ListTerminalsPayload> {
    const resolvedRequestId = this.createRequestId(requestId);
    const message = SessionInboundMessageSchema.parse({
      type: "list_terminals_request",
      ...(cwd === undefined ? {} : { cwd }),
      ...(options?.workspaceId !== undefined ? { workspaceId: options.workspaceId } : {}),
      requestId: resolvedRequestId,
    });
    return this.sendCorrelatedRequest({
      requestId: resolvedRequestId,
      message,
      responseType: "list_terminals_response",
      options: { skipQueue: true },
    });
  }

  async createTerminal(
    cwd: string,
    name?: string,
    requestId?: string,
    options?: {
      agentId?: string;
      command?: string;
      args?: string[];
      workspaceId?: string;
      size?: { rows: number; cols: number };
      defaultColors?: TerminalDefaultColors;
    },
  ): Promise<CreateTerminalPayload> {
    const resolvedRequestId = this.createRequestId(requestId);
    const message = SessionInboundMessageSchema.parse({
      type: "create_terminal_request",
      cwd,
      name,
      agentId: options?.agentId,
      command: options?.command,
      args: options?.args,
      ...(options?.workspaceId !== undefined ? { workspaceId: options.workspaceId } : {}),
      ...(options?.size !== undefined ? { size: options.size } : {}),
      ...(options?.defaultColors !== undefined ? { defaultColors: options.defaultColors } : {}),
      requestId: resolvedRequestId,
    });
    return this.sendCorrelatedRequest({
      requestId: resolvedRequestId,
      message,
      responseType: "create_terminal_response",
      options: { skipQueue: true },
    });
  }

  async renameTerminal(input: RenameTerminalInput): Promise<RenameTerminalResult> {
    return this.sendCorrelatedSessionRequest({
      requestId: input.requestId,
      message: {
        type: "terminal.rename.request",
        terminalId: input.terminalId,
        title: input.title,
      },
      responseType: "terminal.rename.response",
    });
  }

  async subscribeTerminal(
    terminalId: string,
    optionsOrRequestId?:
      | { restore?: SubscribeTerminalRequest["restore"]; requestId?: string }
      | string,
  ): Promise<SubscribeTerminalPayload> {
    const restore = (typeof optionsOrRequestId === "object"
      ? optionsOrRequestId.restore
      : undefined) ?? { mode: "full-snapshot" as const };
    const requestId =
      typeof optionsOrRequestId === "object" ? optionsOrRequestId.requestId : optionsOrRequestId;
    const resolvedRequestId = this.createRequestId(requestId);
    const message = SessionInboundMessageSchema.parse({
      type: "subscribe_terminal_request",
      terminalId,
      requestId: resolvedRequestId,
      ...(restore ? { restore } : {}),
    });
    return this.sendCorrelatedRequest({
      requestId: resolvedRequestId,
      message,
      responseType: "subscribe_terminal_response",
      options: { skipQueue: true },
      selectPayload: (payload) => {
        // Register during ACK delivery: the same network read can contain replay frames.
        if (payload.error === null) this.terminalStreams.setSlot(terminalId, payload.slot);
        return payload;
      },
    });
  }

  unsubscribeTerminal(terminalId: string): void {
    this.terminalStreams.removeTerminal(terminalId);
    this.sendSessionMessage({
      type: "unsubscribe_terminal_request",
      terminalId,
    });
  }

  sendTerminalInput(terminalId: string, message: TerminalInput["message"]): void {
    const frame = this.terminalStreams.encodeInput(terminalId, message);
    if (frame) {
      this.sendBinaryFrame(frame);
      return;
    }
    this.sendSessionMessage({
      type: "terminal_input",
      terminalId,
      message,
    });
  }

  async killTerminal(terminalId: string, requestId?: string): Promise<KillTerminalPayload> {
    const resolvedRequestId = this.createRequestId(requestId);
    const message = SessionInboundMessageSchema.parse({
      type: "kill_terminal_request",
      terminalId,
      requestId: resolvedRequestId,
    });
    return this.sendCorrelatedRequest({
      requestId: resolvedRequestId,
      message,
      responseType: "kill_terminal_response",
      options: { skipQueue: true },
    });
  }

  async closeItems(
    input: { agentIds?: string[]; terminalIds?: string[] },
    requestId?: string,
  ): Promise<CloseItemsPayload> {
    const resolvedRequestId = this.createRequestId(requestId);
    const message = SessionInboundMessageSchema.parse({
      type: "close_items_request",
      agentIds: input.agentIds ?? [],
      terminalIds: input.terminalIds ?? [],
      requestId: resolvedRequestId,
    });
    return this.sendCorrelatedRequest({
      requestId: resolvedRequestId,
      message,
      responseType: "close_items_response",
      options: { skipQueue: true },
    });
  }

  async captureTerminal(
    terminalId: string,
    options?: { start?: number; end?: number; stripAnsi?: boolean },
    requestId?: string,
  ): Promise<CaptureTerminalPayload> {
    const resolvedRequestId = this.createRequestId(requestId);
    const message = SessionInboundMessageSchema.parse({
      type: "capture_terminal_request",
      terminalId,
      ...(options?.start === undefined ? {} : { start: options.start }),
      ...(options?.end === undefined ? {} : { end: options.end }),
      ...(options?.stripAnsi === undefined ? {} : { stripAnsi: options.stripAnsi }),
      requestId: resolvedRequestId,
    });
    return this.sendCorrelatedRequest({
      requestId: resolvedRequestId,
      message,
      responseType: "capture_terminal_response",
      options: { skipQueue: true },
    });
  }

  async createChatRoom(options: CreateChatRoomOptions): Promise<ChatCreatePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "chat/create",
        name: options.name,
        ...(options.purpose ? { purpose: options.purpose } : {}),
      },
      responseType: "chat/create/response",
    });
  }

  async listChatRooms(requestId?: string): Promise<ChatListPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "chat/list",
      },
      responseType: "chat/list/response",
    });
  }

  async inspectChatRoom(options: InspectChatRoomOptions): Promise<ChatInspectPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "chat/inspect",
        room: options.room,
      },
      responseType: "chat/inspect/response",
    });
  }

  async deleteChatRoom(options: DeleteChatRoomOptions): Promise<ChatDeletePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "chat/delete",
        room: options.room,
      },
      responseType: "chat/delete/response",
    });
  }

  async postChatMessage(options: PostChatMessageOptions): Promise<ChatPostPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "chat/post",
        room: options.room,
        body: options.body,
        ...(options.authorAgentId ? { authorAgentId: options.authorAgentId } : {}),
        ...(options.replyToMessageId ? { replyToMessageId: options.replyToMessageId } : {}),
      },
      responseType: "chat/post/response",
    });
  }

  async readChatMessages(options: ReadChatMessagesOptions): Promise<ChatReadPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "chat/read",
        room: options.room,
        ...(typeof options.limit === "number" ? { limit: options.limit } : {}),
        ...(options.since ? { since: options.since } : {}),
        ...(options.authorAgentId ? { authorAgentId: options.authorAgentId } : {}),
      },
      responseType: "chat/read/response",
      timeout: options.timeout,
    });
  }

  async waitForChatMessages(options: WaitForChatMessagesOptions): Promise<ChatWaitPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "chat/wait",
        room: options.room,
        ...(options.afterMessageId ? { afterMessageId: options.afterMessageId } : {}),
        ...(typeof options.timeoutMs === "number" ? { timeoutMs: options.timeoutMs } : {}),
      },
      responseType: "chat/wait/response",
      timeout: (options.timeoutMs ?? 0) + 10000,
    });
  }

  async scheduleCreate(options: CreateScheduleOptions): Promise<ScheduleCreatePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "schedule/create",
        prompt: options.prompt,
        cadence: options.cadence,
        target: options.target,
        ...(options.name ? { name: options.name } : {}),
        ...(typeof options.maxRuns === "number" ? { maxRuns: options.maxRuns } : {}),
        ...(options.expiresAt ? { expiresAt: options.expiresAt } : {}),
        ...(typeof options.runOnCreate === "boolean" ? { runOnCreate: options.runOnCreate } : {}),
      },
      responseType: "schedule/create/response",
    });
  }

  async scheduleList(requestId?: string): Promise<ScheduleListPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "schedule/list",
      },
      responseType: "schedule/list/response",
    });
  }

  async scheduleInspect(options: InspectScheduleOptions): Promise<ScheduleInspectPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "schedule/inspect",
        scheduleId: options.id,
      },
      responseType: "schedule/inspect/response",
    });
  }

  async scheduleLogs(options: InspectScheduleOptions): Promise<ScheduleLogsPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "schedule/logs",
        scheduleId: options.id,
      },
      responseType: "schedule/logs/response",
    });
  }

  async schedulePause(options: InspectScheduleOptions): Promise<SchedulePausePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "schedule/pause",
        scheduleId: options.id,
      },
      responseType: "schedule/pause/response",
    });
  }

  async scheduleResume(options: InspectScheduleOptions): Promise<ScheduleResumePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "schedule/resume",
        scheduleId: options.id,
      },
      responseType: "schedule/resume/response",
    });
  }

  async scheduleDelete(options: InspectScheduleOptions): Promise<ScheduleDeletePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "schedule/delete",
        scheduleId: options.id,
      },
      responseType: "schedule/delete/response",
    });
  }

  async scheduleRunOnce(options: InspectScheduleOptions): Promise<ScheduleRunOncePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "schedule/run-once",
        scheduleId: options.id,
      },
      responseType: "schedule/run-once/response",
    });
  }

  async scheduleUpdate(options: UpdateScheduleOptions): Promise<ScheduleUpdatePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "schedule/update",
        scheduleId: options.id,
        ...(options.name !== undefined ? { name: options.name } : {}),
        ...(options.prompt !== undefined ? { prompt: options.prompt } : {}),
        ...(options.cadence !== undefined ? { cadence: options.cadence } : {}),
        ...(options.newAgentConfig !== undefined ? { newAgentConfig: options.newAgentConfig } : {}),
        ...(options.maxRuns !== undefined ? { maxRuns: options.maxRuns } : {}),
        ...(options.expiresAt !== undefined ? { expiresAt: options.expiresAt } : {}),
      },
      responseType: "schedule/update/response",
    });
  }

  async loopRun(options: RunLoopOptions): Promise<LoopRunPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "loop/run",
        prompt: options.prompt,
        cwd: options.cwd,
        ...(options.provider ? { provider: options.provider } : {}),
        ...(options.model ? { model: options.model } : {}),
        ...(options.modeId ? { modeId: options.modeId } : {}),
        ...(options.verifierProvider ? { verifierProvider: options.verifierProvider } : {}),
        ...(options.verifierModel ? { verifierModel: options.verifierModel } : {}),
        ...(options.verifierModeId ? { verifierModeId: options.verifierModeId } : {}),
        ...(options.verifyPrompt ? { verifyPrompt: options.verifyPrompt } : {}),
        ...(options.verifyChecks && options.verifyChecks.length > 0
          ? { verifyChecks: options.verifyChecks }
          : {}),
        ...(options.name ? { name: options.name } : {}),
        ...(typeof options.sleepMs === "number" ? { sleepMs: options.sleepMs } : {}),
        ...(typeof options.maxIterations === "number"
          ? { maxIterations: options.maxIterations }
          : {}),
        ...(typeof options.maxTimeMs === "number" ? { maxTimeMs: options.maxTimeMs } : {}),
      },
      responseType: "loop/run/response",
    });
  }

  async loopList(requestId?: string): Promise<LoopListPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: {
        type: "loop/list",
      },
      responseType: "loop/list/response",
    });
  }

  async loopInspect(options: string | InspectLoopOptions): Promise<LoopInspectPayload> {
    const normalized = typeof options === "string" ? { id: options } : options;
    return this.sendCorrelatedSessionRequest({
      requestId: normalized.requestId,
      message: {
        type: "loop/inspect",
        id: normalized.id,
      },
      responseType: "loop/inspect/response",
    });
  }

  async loopLogs(options: string | LoopLogsOptions, afterSeq?: number): Promise<LoopLogsPayload> {
    const normalized = typeof options === "string" ? { id: options, afterSeq } : options;
    return this.sendCorrelatedSessionRequest({
      requestId: normalized.requestId,
      message: {
        type: "loop/logs",
        id: normalized.id,
        ...(typeof normalized.afterSeq === "number" ? { afterSeq: normalized.afterSeq } : {}),
      },
      responseType: "loop/logs/response",
    });
  }

  async loopStop(options: string | StopLoopOptions): Promise<LoopStopPayload> {
    const normalized = typeof options === "string" ? { id: options } : options;
    return this.sendCorrelatedSessionRequest({
      requestId: normalized.requestId,
      message: {
        type: "loop/stop",
        id: normalized.id,
      },
      responseType: "loop/stop/response",
    });
  }

  // ── Cluster RPC methods ───────────────────────────────────────────────

  /**
   * Export this daemon's agents (whole daemon, or a subset) into a portable
   * bundle for host-to-host migration. Throws on daemon-side failure.
   */
  async exportHostData(options?: { agentIds?: string[] }): Promise<HostDataBundle> {
    const requestId = this.createRequestId();
    const message = SessionInboundMessageSchema.parse({
      type: "export_host_data_request",
      requestId,
      ...(options?.agentIds ? { agentIds: options.agentIds } : {}),
    });
    const payload = await this.sendRequest({
      requestId,
      message,
      options: { skipQueue: true },
      timeout: HOST_DATA_MIGRATION_TIMEOUT_MS,
      select: (msg) => {
        if (msg.type !== "export_host_data_response" || msg.payload.requestId !== requestId) {
          return null;
        }
        return msg.payload;
      },
    });
    if (payload.error || !payload.bundle) {
      throw new Error(payload.error ?? "Host data export returned no bundle");
    }
    return payload.bundle;
  }

  /**
   * Import a previously-exported bundle into this (target) daemon. Returns the
   * id map + provenance the client needs to re-key its per-host state.
   */
  async importHostData(bundle: HostDataBundle): Promise<HostDataImportResult> {
    const requestId = this.createRequestId();
    const message = SessionInboundMessageSchema.parse({
      type: "import_host_data_request",
      requestId,
      bundle,
    });
    const payload = await this.sendRequest({
      requestId,
      message,
      options: { skipQueue: true },
      timeout: HOST_DATA_MIGRATION_TIMEOUT_MS,
      select: (msg) => {
        if (msg.type !== "import_host_data_response" || msg.payload.requestId !== requestId) {
          return null;
        }
        return msg.payload;
      },
    });
    if (payload.error || !payload.result) {
      throw new Error(payload.error ?? "Host data import returned no result");
    }
    return payload.result;
  }

  async clusterContexts(requestId?: string): Promise<ClusterContextsPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "cluster/contexts" },
      responseType: "cluster/contexts/response",
    });
  }

  async clusterImport(options: {
    requestId?: string;
    contextName?: string;
    kubeconfigYaml?: string;
    displayName?: string;
  }): Promise<ClusterImportPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "cluster/import",
        ...(options.contextName ? { contextName: options.contextName } : {}),
        ...(options.kubeconfigYaml ? { kubeconfigYaml: options.kubeconfigYaml } : {}),
        ...(options.displayName ? { displayName: options.displayName } : {}),
      },
      responseType: "cluster/import/response",
    });
  }

  async clusterList(requestId?: string): Promise<ClusterListPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "cluster/list" },
      responseType: "cluster/list/response",
    });
  }

  async clusterConnect(options: {
    requestId?: string;
    id: string;
  }): Promise<ClusterConnectPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "cluster/connect", id: options.id },
      responseType: "cluster/connect/response",
    });
  }

  async clusterDisconnect(options: {
    requestId?: string;
    id: string;
  }): Promise<ClusterDisconnectPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "cluster/disconnect", id: options.id },
      responseType: "cluster/disconnect/response",
    });
  }

  async databaseList(requestId?: string): Promise<DatabaseListPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "database/list" },
      responseType: "database/list/response",
    });
  }

  async dockerList(
    options: { serverId?: string; requestId?: string } = {},
  ): Promise<DockerListPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "docker/list", ...dockerTarget(options) },
      responseType: "docker/list/response",
    });
  }

  async dockerLogs(options: {
    serverId?: string;
    requestId?: string;
    container: string;
    tail?: number;
  }): Promise<DockerLogsPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "docker/logs",
        ...dockerTarget(options),
        container: options.container,
        ...(options.tail !== undefined ? { tail: options.tail } : {}),
      },
      responseType: "docker/logs/response",
    });
  }

  async dockerInspect(options: {
    serverId?: string;
    requestId?: string;
    container: string;
  }): Promise<DockerInspectPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "docker/inspect", ...dockerTarget(options), container: options.container },
      responseType: "docker/inspect/response",
    });
  }

  async dockerAction(options: {
    serverId?: string;
    requestId?: string;
    container: string;
    action: DockerAction;
  }): Promise<DockerActionPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "docker/action",
        ...dockerTarget(options),
        container: options.container,
        action: options.action,
      },
      responseType: "docker/action/response",
    });
  }

  async dockerExec(options: {
    serverId?: string;
    requestId?: string;
    container: string;
    command: string;
  }): Promise<DockerExecPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "docker/exec",
        ...dockerTarget(options),
        container: options.container,
        command: options.command,
      },
      responseType: "docker/exec/response",
    });
  }

  async dockerImageAction(options: {
    serverId?: string;
    requestId?: string;
    image: string;
    action: DockerImageAction;
  }): Promise<DockerImageActionPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "docker/image/action",
        ...dockerTarget(options),
        image: options.image,
        action: options.action,
      },
      responseType: "docker/image/action/response",
    });
  }

  async dockerVolumeAction(options: {
    serverId?: string;
    requestId?: string;
    name: string;
    action: DockerVolumeAction;
  }): Promise<DockerVolumeActionPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "docker/volume/action",
        ...dockerTarget(options),
        name: options.name,
        action: options.action,
      },
      responseType: "docker/volume/action/response",
    });
  }

  async dockerFsList(options: {
    serverId?: string;
    requestId?: string;
    container: string;
    path: string;
  }): Promise<DockerFsListPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "docker/fs/list",
        ...dockerTarget(options),
        container: options.container,
        path: options.path,
      },
      responseType: "docker/fs/list/response",
    });
  }

  async dockerCp(options: {
    serverId?: string;
    requestId?: string;
    container: string;
    direction: DockerCpDirection;
    containerPath: string;
    hostPath: string;
  }): Promise<DockerCpPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "docker/cp",
        ...dockerTarget(options),
        container: options.container,
        direction: options.direction,
        containerPath: options.containerPath,
        hostPath: options.hostPath,
      },
      responseType: "docker/cp/response",
    });
  }

  async dockerFsRead(options: {
    serverId?: string;
    requestId?: string;
    container: string;
    path: string;
  }): Promise<DockerFsReadPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "docker/fs/read",
        ...dockerTarget(options),
        container: options.container,
        path: options.path,
      },
      responseType: "docker/fs/read/response",
    });
  }

  async dockerFsWrite(options: {
    serverId?: string;
    requestId?: string;
    container: string;
    path: string;
    content: string;
  }): Promise<DockerFsWritePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "docker/fs/write",
        ...dockerTarget(options),
        container: options.container,
        path: options.path,
        content: options.content,
      },
      responseType: "docker/fs/write/response",
    });
  }

  async dockerFsOp(options: {
    serverId?: string;
    requestId?: string;
    container: string;
    op: DockerFsOp;
    path: string;
    newPath?: string;
  }): Promise<DockerFsOpPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "docker/fs/op",
        ...dockerTarget(options),
        container: options.container,
        op: options.op,
        path: options.path,
        newPath: options.newPath ?? "",
      },
      responseType: "docker/fs/op/response",
    });
  }

  // ── realtime streams (no polling): subscribe, then listen for pushed snapshots/chunks ──
  async dockerSubscribe(options: {
    subscriptionId: string;
    requestId?: string;
    serverId?: string;
  }): Promise<void> {
    await this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "docker/subscribe",
        ...dockerTarget(options),
        subscriptionId: options.subscriptionId,
      },
      responseType: "docker/subscribe/response",
    });
  }

  dockerUnsubscribe(options: { subscriptionId: string }): void {
    this.sendSessionMessage({
      type: "docker/unsubscribe",
      requestId: this.createRequestId(),
      subscriptionId: options.subscriptionId,
    });
  }

  onDockerSnapshot(
    subscriptionId: string,
    handler: (snapshot: DockerSnapshotPayload) => void,
  ): () => void {
    return this.on("docker/snapshot", (message) => {
      if (message.payload.subscriptionId === subscriptionId) handler(message.payload);
    });
  }

  async dockerLogsSubscribe(options: {
    serverId?: string;
    subscriptionId: string;
    container: string;
    tail?: number;
    requestId?: string;
  }): Promise<void> {
    await this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "docker/logs/subscribe",
        ...dockerTarget(options),
        subscriptionId: options.subscriptionId,
        container: options.container,
        ...(options.tail !== undefined ? { tail: options.tail } : {}),
      },
      responseType: "docker/logs/subscribe/response",
    });
  }

  dockerLogsUnsubscribe(options: { subscriptionId: string }): void {
    this.sendSessionMessage({
      type: "docker/logs/unsubscribe",
      requestId: this.createRequestId(),
      subscriptionId: options.subscriptionId,
    });
  }

  onDockerLogChunk(
    subscriptionId: string,
    handler: (chunk: DockerLogChunkPayload) => void,
  ): () => void {
    return this.on("docker/log-chunk", (message) => {
      if (message.payload.subscriptionId === subscriptionId) handler(message.payload);
    });
  }

  async dockerStatsSubscribe(options: {
    serverId?: string;
    subscriptionId: string;
    container: string;
    requestId?: string;
  }): Promise<void> {
    await this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "docker/stats/subscribe",
        ...dockerTarget(options),
        subscriptionId: options.subscriptionId,
        container: options.container,
      },
      responseType: "docker/stats/subscribe/response",
    });
  }

  dockerStatsUnsubscribe(options: { subscriptionId: string }): void {
    this.sendSessionMessage({
      type: "docker/stats/unsubscribe",
      requestId: this.createRequestId(),
      subscriptionId: options.subscriptionId,
    });
  }

  onDockerStats(subscriptionId: string, handler: (stats: DockerStatsPayload) => void): () => void {
    return this.on("docker/stats-data", (message) => {
      if (message.payload.subscriptionId === subscriptionId) handler(message.payload);
    });
  }

  // ── SSH servers (spec 25 / story S-20, milestone S1) ──
  // Requests/responses follow docs/rpc-namespacing.md; secrets never come back on any
  // response. `password`/`passphrase` on save/import/generate: undefined keeps the
  // stored secret, "" deletes it, non-empty replaces it. The daemon assigns ids for
  // new records — create/duplicate sends an empty `id` on the DTO.

  async sshServersList(requestId?: string): Promise<SshServersListPayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.servers.list.response">({
      requestId,
      message: { type: "ssh.servers.list.request" },
    });
  }

  async sshServersGet(options: { id: string; requestId?: string }): Promise<SshServersGetPayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.servers.get.response">({
      requestId: options.requestId,
      message: { type: "ssh.servers.get.request", id: options.id },
    });
  }

  async sshServersSave(options: {
    server: SshServer;
    password?: string;
    proxyPassword?: string;
    requestId?: string;
  }): Promise<SshServersSavePayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.servers.save.response">({
      requestId: options.requestId,
      message: {
        type: "ssh.servers.save.request",
        server: options.server,
        ...(options.password !== undefined ? { password: options.password } : {}),
        ...(options.proxyPassword !== undefined ? { proxyPassword: options.proxyPassword } : {}),
      },
    });
  }

  async sshServersDelete(options: {
    id: string;
    requestId?: string;
  }): Promise<SshServersDeletePayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.servers.delete.response">({
      requestId: options.requestId,
      message: { type: "ssh.servers.delete.request", id: options.id },
    });
  }

  async sshGroupsList(requestId?: string): Promise<SshGroupsListPayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.groups.list.response">({
      requestId,
      message: { type: "ssh.groups.list.request" },
    });
  }

  async sshGroupsGet(options: { id: string; requestId?: string }): Promise<SshGroupsGetPayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.groups.get.response">({
      requestId: options.requestId,
      message: { type: "ssh.groups.get.request", id: options.id },
    });
  }

  async sshGroupsSave(options: {
    group: SshGroup;
    proxyPassword?: string;
    requestId?: string;
  }): Promise<SshGroupsSavePayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.groups.save.response">({
      requestId: options.requestId,
      message: {
        type: "ssh.groups.save.request",
        group: options.group,
        ...(options.proxyPassword !== undefined ? { proxyPassword: options.proxyPassword } : {}),
      },
    });
  }

  async sshGroupsDelete(options: {
    id: string;
    requestId?: string;
  }): Promise<SshGroupsDeletePayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.groups.delete.response">({
      requestId: options.requestId,
      message: { type: "ssh.groups.delete.request", id: options.id },
    });
  }

  async sshIdentitiesList(requestId?: string): Promise<SshIdentitiesListPayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.identities.list.response">({
      requestId,
      message: { type: "ssh.identities.list.request" },
    });
  }

  async sshIdentitiesGet(options: {
    id: string;
    requestId?: string;
  }): Promise<SshIdentitiesGetPayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.identities.get.response">({
      requestId: options.requestId,
      message: { type: "ssh.identities.get.request", id: options.id },
    });
  }

  async sshIdentitiesSave(options: {
    identity: SshIdentity;
    password?: string;
    requestId?: string;
  }): Promise<SshIdentitiesSavePayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.identities.save.response">({
      requestId: options.requestId,
      message: {
        type: "ssh.identities.save.request",
        identity: options.identity,
        ...(options.password !== undefined ? { password: options.password } : {}),
      },
    });
  }

  async sshIdentitiesDelete(options: {
    id: string;
    requestId?: string;
  }): Promise<SshIdentitiesDeletePayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.identities.delete.response">({
      requestId: options.requestId,
      message: { type: "ssh.identities.delete.request", id: options.id },
    });
  }

  async sshKeysList(requestId?: string): Promise<SshKeysListPayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.keys.list.response">({
      requestId,
      message: { type: "ssh.keys.list.request" },
    });
  }

  async sshKeysGenerate(options: {
    label: string;
    type: SshKeyType;
    passphrase?: string;
    requestId?: string;
  }): Promise<SshKeysGeneratePayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.keys.generate.response">({
      requestId: options.requestId,
      message: {
        type: "ssh.keys.generate.request",
        label: options.label,
        keyType: options.type,
        ...(options.passphrase !== undefined ? { passphrase: options.passphrase } : {}),
      },
    });
  }

  async sshKeysImport(options: {
    label: string;
    privateKey: string;
    passphrase?: string;
    certificate?: string;
    requestId?: string;
  }): Promise<SshKeysImportPayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.keys.import.response">({
      requestId: options.requestId,
      message: {
        type: "ssh.keys.import.request",
        label: options.label,
        privateKey: options.privateKey,
        ...(options.passphrase !== undefined ? { passphrase: options.passphrase } : {}),
        ...(options.certificate !== undefined ? { certificate: options.certificate } : {}),
      },
    });
  }

  async sshKeysDelete(options: { id: string; requestId?: string }): Promise<SshKeysDeletePayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.keys.delete.response">({
      requestId: options.requestId,
      message: { type: "ssh.keys.delete.request", id: options.id },
    });
  }

  async sshKeysExportPublic(options: {
    id: string;
    format?: "openssh" | "pem";
    requestId?: string;
  }): Promise<SshKeysExportPublicPayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.keys.export_public.response">({
      requestId: options.requestId,
      message: {
        type: "ssh.keys.export_public.request",
        id: options.id,
        ...(options.format !== undefined ? { format: options.format } : {}),
      },
    });
  }

  async sshKnownhostsList(requestId?: string): Promise<SshKnownhostsListPayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.knownhosts.list.response">({
      requestId,
      message: { type: "ssh.knownhosts.list.request" },
    });
  }

  async sshKnownhostsDelete(options: {
    host: string;
    port: number;
    keyType?: string;
    requestId?: string;
  }): Promise<SshKnownhostsDeletePayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.knownhosts.delete.response">({
      requestId: options.requestId,
      message: {
        type: "ssh.knownhosts.delete.request",
        host: options.host,
        port: options.port,
        ...(options.keyType !== undefined ? { keyType: options.keyType } : {}),
      },
    });
  }

  async sshKnownhostsReplace(options: {
    host: string;
    port: number;
    keyType: string;
    publicKey: string;
    requestId?: string;
  }): Promise<SshKnownhostsReplacePayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.knownhosts.replace.response">({
      requestId: options.requestId,
      message: {
        type: "ssh.knownhosts.replace.request",
        host: options.host,
        port: options.port,
        keyType: options.keyType,
        publicKey: options.publicKey,
      },
    });
  }

  async sshHostkeyRespond(options: {
    promptId: string;
    decision: "accept" | "reject";
    requestId?: string;
  }): Promise<SshHostkeyRespondPayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.hostkey.respond.response">({
      requestId: options.requestId,
      message: {
        type: "ssh.hostkey.respond.request",
        promptId: options.promptId,
        decision: options.decision,
      },
    });
  }

  async sshAuthRespond(options: {
    promptId: string;
    /** null cancels the prompt. */
    answers: string[] | null;
    requestId?: string;
  }): Promise<SshAuthRespondPayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.auth.respond.response">({
      requestId: options.requestId,
      message: {
        type: "ssh.auth.respond.request",
        promptId: options.promptId,
        answers: options.answers,
      },
    });
  }

  async sshSessionCreate(options: {
    serverId: string;
    size: SshTerminalSize;
    requestId?: string;
  }): Promise<SshSessionCreatePayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.session.create.response">({
      requestId: options.requestId,
      message: {
        type: "ssh.session.create.request",
        serverId: options.serverId,
        size: options.size,
      },
    });
  }

  /** Manual retry of an errored/disconnected SSH tab, same terminal (screen kept). */
  async sshSessionReconnect(options: {
    terminalId: string;
    requestId?: string;
  }): Promise<SshSessionReconnectPayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.session.reconnect.response">({
      requestId: options.requestId,
      message: { type: "ssh.session.reconnect.request", terminalId: options.terminalId },
    });
  }

  // ── SSH modules S6–S8 (logs, import, install key, environment, Docker on the server) ──

  async sshLogsList(
    params: SshModuleParams<"ssh.logs.list.request"> = {},
  ): Promise<CorrelatedResponsePayload<"ssh.logs.list.response">> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.logs.list.response">({
      message: { type: "ssh.logs.list.request", ...params },
    });
  }

  async sshLogsSetEnabled(
    params: SshModuleParams<"ssh.logs.set_enabled.request">,
  ): Promise<CorrelatedResponsePayload<"ssh.logs.set_enabled.response">> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.logs.set_enabled.response">({
      message: { type: "ssh.logs.set_enabled.request", ...params },
    });
  }

  async sshLogsRead(
    params: SshModuleParams<"ssh.logs.read.request">,
  ): Promise<CorrelatedResponsePayload<"ssh.logs.read.response">> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.logs.read.response">({
      message: { type: "ssh.logs.read.request", ...params },
    });
  }

  async sshLogsSearch(
    params: SshModuleParams<"ssh.logs.search.request">,
  ): Promise<CorrelatedResponsePayload<"ssh.logs.search.response">> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.logs.search.response">({
      message: { type: "ssh.logs.search.request", ...params },
    });
  }

  async sshLogsBookmark(
    params: SshModuleParams<"ssh.logs.bookmark.request">,
  ): Promise<CorrelatedResponsePayload<"ssh.logs.bookmark.response">> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.logs.bookmark.response">({
      message: { type: "ssh.logs.bookmark.request", ...params },
    });
  }

  async sshLogsUpdateBookmark(
    params: SshModuleParams<"ssh.logs.update_bookmark.request">,
  ): Promise<CorrelatedResponsePayload<"ssh.logs.update_bookmark.response">> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.logs.update_bookmark.response">({
      message: { type: "ssh.logs.update_bookmark.request", ...params },
    });
  }

  async sshImportPreview(
    params: SshModuleParams<"ssh.import.preview.request">,
  ): Promise<CorrelatedResponsePayload<"ssh.import.preview.response">> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.import.preview.response">({
      message: { type: "ssh.import.preview.request", ...params },
    });
  }

  async sshImportApply(
    params: SshModuleParams<"ssh.import.apply.request">,
  ): Promise<CorrelatedResponsePayload<"ssh.import.apply.response">> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.import.apply.response">({
      message: { type: "ssh.import.apply.request", ...params },
    });
  }

  async sshKeysInstallToServer(
    params: SshModuleParams<"ssh.keys.install_to_server.request">,
  ): Promise<CorrelatedResponsePayload<"ssh.keys.install_to_server.response">> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.keys.install_to_server.response">({
      message: { type: "ssh.keys.install_to_server.request", ...params },
    });
  }

  async sshEnvironmentDetect(
    params: SshModuleParams<"ssh.environment.detect.request">,
  ): Promise<CorrelatedResponsePayload<"ssh.environment.detect.response">> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.environment.detect.response">({
      message: { type: "ssh.environment.detect.request", ...params },
    });
  }

  async sshDockerAttach(
    params: SshModuleParams<"ssh.docker.attach.request">,
  ): Promise<CorrelatedResponsePayload<"ssh.docker.attach.response">> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.docker.attach.response">({
      message: { type: "ssh.docker.attach.request", ...params },
    });
  }

  async sshRemoteDbPrepare(
    params: SshModuleParams<"ssh.remote_db.prepare.request">,
  ): Promise<CorrelatedResponsePayload<"ssh.remote_db.prepare.response">> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.remote_db.prepare.response">({
      message: { type: "ssh.remote_db.prepare.request", ...params },
    });
  }

  async sshRemoteK8sImport(
    params: SshModuleParams<"ssh.remote_k8s.import.request">,
  ): Promise<CorrelatedResponsePayload<"ssh.remote_k8s.import.response">> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.remote_k8s.import.response">({
      message: { type: "ssh.remote_k8s.import.request", ...params },
    });
  }

  async sshDockerDetach(
    params: SshModuleParams<"ssh.docker.detach.request">,
  ): Promise<CorrelatedResponsePayload<"ssh.docker.detach.response">> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.docker.detach.response">({
      message: { type: "ssh.docker.detach.request", ...params },
    });
  }

  /**
   * SSH milestone modules (SFTP, forwarding, …; app `SshModuleTransport`): send one of
   * their `ssh.*.request` messages and resolve with the whole matching `….response`
   * message, which the module validates with its own schema.
   */
  // ── Argo CD (spec 30 / ADR-0034) ──
  // Tokens, passwords and the PKCE verifier never come back; failures arrive as
  // `{ error, errorCode }` on the response payload, not as a thrown error.
  async argocd<T extends ArgoCdRequestType>(
    type: T,
    params: ArgoCdRequestParams<T>,
    options?: { timeout?: number },
  ): Promise<ArgoCdResponsePayload<T>> {
    return this.sendNamespacedCorrelatedSessionRequest<
      ArgoCdResponseTypeOf<T>,
      ArgoCdResponsePayload<T>
    >({
      message: { ...params, type },
      timeout: options?.timeout,
    });
  }

  // ── SigNoz (spec 43 / ADR-0069) ──
  // Gated on `server_info.features.signoz`. Tokens and API keys never come back; failures arrive
  // as `{ error, errorCode }` on the response payload. A turned-off plugin rejects with
  // `plugin_disabled`.
  async signoz<T extends SignozRequestType>(
    type: T,
    params: SignozRequestParams<T>,
    options?: { timeout?: number },
  ): Promise<SignozResponsePayload<T>> {
    if (this.lastServerInfoMessage?.features?.signoz !== true)
      throw new Error("Update the host or turn on SigNoz to use SigNoz");
    return this.sendNamespacedCorrelatedSessionRequest<
      SignozResponseTypeOf<T>,
      SignozResponsePayload<T>
    >({
      message: { ...params, type },
      timeout: options?.timeout,
    });
  }

  // ── Remote devices (spec 45 / ADR-0072) ──
  // Gated on `server_info.features.remoteDevices`. Failures arrive as `error` on the payload.
  // Pushes (`remote_devices.device.changed`, `.pairing.changed`, `.transfer.changed`,
  // `.activity.appended`, `.live.frame`, `.shell.output`) come through subscribeRawMessages.
  async remoteDevices<T extends RemoteDevicesRequestType>(
    type: T,
    params: RemoteDevicesRequestParams<T>,
    options?: { timeout?: number },
  ): Promise<RemoteDevicesResponsePayload<T>> {
    if (this.lastServerInfoMessage?.features?.remoteDevices !== true)
      throw new Error("Update the host or turn on Remote devices to use devices");
    return this.sendNamespacedCorrelatedSessionRequest<
      RemoteDevicesResponseTypeOf<T>,
      RemoteDevicesResponsePayload<T>
    >({
      message: { ...params, type },
      timeout: options?.timeout,
    });
  }

  // ── Sentry (spec 44 / ADR-0070) ──
  // Gated on `server_info.features.sentry`. Tokens and client secrets never come back; failures
  // arrive as `{ error, errorCode }` on the response payload. A turned-off plugin rejects with
  // `plugin_disabled`.
  async sentry<T extends SentryRequestType>(
    type: T,
    params: SentryRequestParams<T>,
    options?: { timeout?: number },
  ): Promise<SentryResponsePayload<T>> {
    if (this.lastServerInfoMessage?.features?.sentry !== true)
      throw new Error("Update the host or turn on Sentry to use Sentry");
    return this.sendNamespacedCorrelatedSessionRequest<
      SentryResponseTypeOf<T>,
      SentryResponsePayload<T>
    >({
      message: { ...params, type },
      timeout: options?.timeout,
    });
  }

  // ── MCP Manager (spec 46 / ADR-0078) ──
  // Gated on `server_info.features.mcpManager`. Secrets never come back; failures arrive as
  // `{ error, errorCode }` on the response payload. A turned-off plugin rejects with
  // `plugin_disabled`.
  async mcpManager<T extends McpManagerRequestType>(
    type: T,
    params: McpManagerRequestParams<T>,
    options?: { timeout?: number },
  ): Promise<McpManagerResponsePayload<T>> {
    if (this.lastServerInfoMessage?.features?.mcpManager !== true)
      throw new Error("Update the host or turn on MCP servers to use MCP servers");
    return this.sendNamespacedCorrelatedSessionRequest<
      McpManagerResponseTypeOf<T>,
      McpManagerResponsePayload<T>
    >({
      message: { ...params, type },
      timeout: options?.timeout,
    });
  }

  async sshModuleRequest(
    message: { type: `ssh.${string}.request` } & Record<string, unknown>,
  ): Promise<{ type: string; payload: unknown }> {
    const responseType = message.type.replace(/\.request$/, ".response");
    const payload = await this.sendCorrelatedSessionRequest<CorrelatedResponseType, unknown>({
      message: message as { type: SessionInboundMessage["type"] } & Record<string, unknown>,
      responseType: responseType as CorrelatedResponseType,
    });
    return { type: responseType, payload };
  }

  /**
   * SSH S5/S6 modules (`SshRpcIo`): send one of their `ssh.*` messages as-is; replies
   * arrive through subscribeRawMessages and the module correlates them by requestId.
   */
  sendSshModuleMessage(message: { type: `ssh.${string}` } & Record<string, unknown>): void {
    this.sendSessionMessage(SessionInboundMessageSchema.parse(message));
  }

  async botsRequest<T extends BotsRequestType>(
    type: T,
    params: BotsRequestParams<T>,
    options: { timeoutMs?: number } = {},
  ): Promise<BotsResponseFor<T>["payload"]> {
    const responseType = type.replace(/\.request$/, ".response") as BotsResponseTypeFor<T>;
    return this.sendCorrelatedSessionRequest<BotsResponseTypeFor<T>, BotsResponseFor<T>["payload"]>(
      { message: { type, ...params }, responseType, timeout: options.timeoutMs },
    );
  }

  onBotsPush<T extends BotsPush["type"]>(
    type: T,
    handler: (message: Extract<BotsPush, { type: T }>) => void,
  ): () => void {
    return this.subscribeRawMessages((message) => {
      if (message.type === type) handler(message as Extract<BotsPush, { type: T }>);
    });
  }

  // ── Jira (spec 29) ──
  // One typed entry point for the jira.* RPCs: `jiraRequest("jira.issue.get.request", {...})`
  // resolves with the response payload; a Jira-side failure is `payload.error` ({ code, message,
  // fieldErrors? }), not a throw. Timeouts and disconnects throw like every other RPC.

  async jiraRequest<T extends JiraRequestType>(
    type: T,
    params: JiraRequestParams<T>,
    options: { timeoutMs?: number } = {},
  ): Promise<JiraResponseFor<T>["payload"]> {
    const responseType = type.replace(/\.request$/, ".response") as JiraResponseTypeFor<T>;
    return this.sendCorrelatedSessionRequest<JiraResponseTypeFor<T>, JiraResponseFor<T>["payload"]>(
      {
        message: { type, ...params },
        responseType,
        timeout: options.timeoutMs,
      },
    );
  }

  /** jira.board.changed / jira.issue.changed / jira.oauth.delegation / jira.oauth.progress. */
  onJiraPush<T extends JiraPush["type"]>(
    type: T,
    handler: (message: Extract<JiraPush, { type: T }>) => void,
  ): () => void {
    return this.subscribeRawMessages((message) => {
      if (message.type === type) handler(message as Extract<JiraPush, { type: T }>);
    });
  }

  /** Raw pushes for SSH modules (`ssh.transfer.progress`, `ssh.forward.state`, …). */
  onSshModulePush(type: string, handler: (message: unknown) => void): () => void {
    // Raw session messages: `on(handler)` only sees mapped daemon events, not module pushes.
    return this.subscribeRawMessages((message) => {
      if (message.type === type) handler(message);
    });
  }

  /** Broadcast input across these terminals (spec 25.4), or stop it for them. */
  async sshSessionBroadcast(options: {
    terminalIds: string[];
    enabled: boolean;
    requestId?: string;
  }): Promise<SshSessionBroadcastPayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.session.broadcast.response">({
      requestId: options.requestId,
      message: {
        type: "ssh.session.broadcast.request",
        terminalIds: options.terminalIds,
        enabled: options.enabled,
      },
    });
  }

  /** Mobile Password key (25.4): the daemon types the saved password into the tab. */
  async sshSessionTypePassword(options: {
    terminalId: string;
    requestId?: string;
  }): Promise<SshSessionTypePasswordPayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"ssh.session.type_password.response">({
      requestId: options.requestId,
      message: { type: "ssh.session.type_password.request", terminalId: options.terminalId },
    });
  }

  /** Output arrived on an SSH/Telnet tab (≤1/s per tab): the unseen-output dot. */
  onSshSessionActivity(handler: (event: SshSessionActivity) => void): () => void {
    return this.on("ssh.session.activity", (message) => {
      handler(message);
    });
  }

  /** A prompt was answered elsewhere, expired, or was abandoned: drop its bar. */
  onSshPromptResolved(handler: (event: SshPromptResolved) => void): () => void {
    return this.on("ssh.prompt.resolved", (message) => {
      handler(message);
    });
  }

  /** First-unknown-host-key prompt (spec 25.3 step 3). Filter by serverId at the call site. */
  onSshHostkeyPrompt(handler: (prompt: SshHostkeyPrompt) => void): () => void {
    return this.on("ssh.hostkey.prompt", (message) => {
      handler(message);
    });
  }

  /** Password / keyboard-interactive / passphrase prompt (spec 25.3 step 4). */
  onSshAuthPrompt(handler: (prompt: SshAuthPrompt) => void): () => void {
    return this.on("ssh.auth.prompt", (message) => {
      handler(message);
    });
  }

  /** Live connect state for a saved server. Filter by serverId/terminalId at the call site. */
  onSshConnectionState(handler: (event: SshConnectionStateEvent) => void): () => void {
    return this.on("ssh.connection.state", (message) => {
      handler(message);
    });
  }

  // ── Remote execution (spec 33 / ADR-0044) ──
  // Jobs run on an SSH target (direct or via tailnet) synced from a local git workspace.
  // Progress arrives unsolicited via remote_exec.job_updated (onRemoteExecJobUpdated).

  async remoteExecListTargets(requestId?: string): Promise<RemoteExecListTargetsPayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"remote_exec.list_targets.response">({
      requestId,
      message: { type: "remote_exec.list_targets.request" },
    });
  }

  async remoteExecCheckTarget(options: {
    serverId: string;
    requestId?: string;
  }): Promise<RemoteExecCheckTargetPayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"remote_exec.check_target.response">({
      requestId: options.requestId,
      message: { type: "remote_exec.check_target.request", serverId: options.serverId },
    });
  }

  async remoteExecListJobs(
    options: { workspacePath?: string; limit?: number; requestId?: string } = {},
  ): Promise<RemoteExecListJobsPayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"remote_exec.list_jobs.response">({
      requestId: options.requestId,
      message: {
        type: "remote_exec.list_jobs.request",
        ...(options.workspacePath !== undefined ? { workspacePath: options.workspacePath } : {}),
        ...(options.limit !== undefined ? { limit: options.limit } : {}),
      },
    });
  }

  async remoteExecGetJob(options: {
    jobId: string;
    requestId?: string;
  }): Promise<RemoteExecGetJobPayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"remote_exec.get_job.response">({
      requestId: options.requestId,
      message: { type: "remote_exec.get_job.request", jobId: options.jobId },
    });
  }

  async remoteExecReadJobOutput(options: {
    jobId: string;
    offset: number;
    limit?: number;
    requestId?: string;
  }): Promise<RemoteExecReadJobOutputPayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"remote_exec.read_job_output.response">({
      requestId: options.requestId,
      message: {
        type: "remote_exec.read_job_output.request",
        jobId: options.jobId,
        offset: options.offset,
        ...(options.limit !== undefined ? { limit: options.limit } : {}),
      },
    });
  }

  async remoteExecStopJob(options: {
    jobId: string;
    requestId?: string;
  }): Promise<RemoteExecStopJobPayload> {
    return this.sendNamespacedCorrelatedSessionRequest<"remote_exec.stop_job.response">({
      requestId: options.requestId,
      message: { type: "remote_exec.stop_job.request", jobId: options.jobId },
    });
  }

  /** A job changed status, or its output grew (≤1/s per job): refresh the job view. */
  onRemoteExecJobUpdated(handler: (event: RemoteExecJobUpdated) => void): () => void {
    return this.on("remote_exec.job_updated", (message) => {
      handler(message);
    });
  }

  // ── Custom API providers (spec 34 / ADR-0047) ──
  // Daemon-managed OpenAI/Anthropic-compatible endpoints. API keys never come back: records
  // carry hasApiKey only, and the error string follows the "<code>: <message>" convention.

  async customProvidersList(requestId?: string): Promise<CustomProvidersListPayload> {
    const payload =
      await this.sendNamespacedCorrelatedSessionRequest<"providers.custom.list.response">({
        requestId,
        message: { type: "providers.custom.list.request" },
      });
    if (payload.error) throw new Error(payload.error);
    return payload;
  }

  async customProvidersSave(options: {
    mode: "create" | "update";
    provider: SaveApiProvider;
    /** undefined = keep the stored key; "" = delete the key; otherwise replace it. */
    apiKey?: string;
    requestId?: string;
  }): Promise<CustomProvidersSavePayload> {
    const payload =
      await this.sendNamespacedCorrelatedSessionRequest<"providers.custom.save.response">({
        requestId: options.requestId,
        message: {
          type: "providers.custom.save.request",
          mode: options.mode,
          provider: options.provider,
          ...(options.apiKey !== undefined ? { apiKey: options.apiKey } : {}),
        },
      });
    if (payload.error) throw new Error(payload.error);
    return payload;
  }

  async customProvidersDelete(options: {
    id: string;
    requestId?: string;
  }): Promise<CustomProvidersDeletePayload> {
    const payload =
      await this.sendNamespacedCorrelatedSessionRequest<"providers.custom.delete.response">({
        requestId: options.requestId,
        message: { type: "providers.custom.delete.request", id: options.id },
      });
    if (payload.error) throw new Error(payload.error);
    return payload;
  }

  async customProvidersTest(
    options: TestApiProvider & { requestId?: string },
  ): Promise<CustomProvidersTestPayload> {
    const payload =
      await this.sendNamespacedCorrelatedSessionRequest<"providers.custom.test.response">({
        requestId: options.requestId,
        message: {
          type: "providers.custom.test.request",
          protocol: options.protocol,
          baseUrl: options.baseUrl,
          ...(options.via !== undefined ? { via: options.via } : {}),
          ...(options.sshServerId !== undefined ? { sshServerId: options.sshServerId } : {}),
          ...(options.apiKey !== undefined ? { apiKey: options.apiKey } : {}),
          ...(options.id !== undefined ? { id: options.id } : {}),
        },
      });
    if (payload.error) throw new Error(payload.error);
    return payload;
  }

  // ── Sideload (spec 26) ──
  // One correlated call per RPC; adding an Apple ID waits on 2FA, installs report progress
  // through sideload.install.progress pushes.

  sideloadCall<T extends SideloadRequestType>(
    type: T,
    body: SideloadRequestBody<T>,
    options?: { timeout?: number; requestId?: string },
  ): Promise<SideloadResponsePayload<T>> {
    return this.sendNamespacedCorrelatedSessionRequest({
      requestId: options?.requestId,
      timeout: options?.timeout,
      message: { type, ...body } as { type: T } & Record<string, unknown>,
    }) as Promise<SideloadResponsePayload<T>>;
  }

  onSideloadAuthPrompt(handler: (prompt: SideloadAuthPrompt) => void): () => void {
    return this.on("sideload.auth.prompt", (message) => handler(message));
  }

  onSideloadAuthResolved(handler: (promptId: string) => void): () => void {
    return this.on("sideload.auth.resolved", (message) => handler(message.promptId));
  }

  onSideloadInstallProgress(handler: (progress: SideloadInstallProgress) => void): () => void {
    return this.on("sideload.install.progress", (message) => handler(message));
  }

  onSideloadNotice(handler: (notice: SideloadNotice) => void): () => void {
    return this.on("sideload.notice", (message) => handler(message));
  }

  // ── SimFleet: iOS Simulator control ──
  async proxyCaptureStart(options: {
    mode: ProxyCaptureMode;
    label?: string;
    udid?: string;
    bundleId?: string;
    listenerPort?: number;
    requestId?: string;
  }): Promise<ProxyCaptureStartPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "proxy/capture/start",
        mode: options.mode,
        label: options.label,
        udid: options.udid,
        bundleId: options.bundleId,
        listenerPort: options.listenerPort,
      },
      responseType: "proxy/capture/start/response",
    });
  }

  async proxyCaptureStop(options: {
    sessionId: string;
    requestId?: string;
  }): Promise<ProxyCaptureStopPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "proxy/capture/stop", sessionId: options.sessionId },
      responseType: "proxy/capture/stop/response",
    });
  }

  proxySessionRemove(options: { sessionId: string; requestId?: string }): void {
    this.sendSessionMessage({
      type: "proxy/session/remove",
      requestId: options.requestId ?? this.createRequestId(),
      sessionId: options.sessionId,
    });
  }

  async proxySessionsList(requestId?: string): Promise<ProxySessionsListPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "proxy/sessions/list" },
      responseType: "proxy/sessions/list/response",
    });
  }

  async proxyHistoryQuery(options: {
    sessionId: string | null;
    host?: string;
    method?: string;
    status?: number;
    contains?: string;
    inScopeOnly?: boolean;
    limit?: number;
    requestId?: string;
  }): Promise<ProxyHistoryQueryPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "proxy/history/query",
        sessionId: options.sessionId,
        host: options.host,
        method: options.method,
        status: options.status,
        contains: options.contains,
        inScopeOnly: options.inScopeOnly,
        limit: options.limit,
      },
      responseType: "proxy/history/query/response",
    });
  }

  async proxyTransactionGet(options: {
    id: string;
    requestId?: string;
  }): Promise<ProxyTransactionGetPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "proxy/transaction/get", id: options.id },
      responseType: "proxy/transaction/get/response",
    });
  }

  proxyHistoryClear(options: { sessionId: string | null; requestId?: string }): void {
    this.sendSessionMessage({
      type: "proxy/history/clear",
      requestId: options.requestId ?? this.createRequestId(),
      sessionId: options.sessionId,
    });
  }

  proxyTransactionDelete(options: { id: string; requestId?: string }): void {
    this.sendSessionMessage({
      type: "proxy/transaction/delete",
      requestId: options.requestId ?? this.createRequestId(),
      id: options.id,
    });
  }

  async proxyTransactionAnnotate(options: {
    id: string;
    comment?: string;
    highlight?: string | null;
    requestId?: string;
  }): Promise<ProxyTransactionAnnotatePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "proxy/transaction/annotate",
        id: options.id,
        comment: options.comment,
        highlight: options.highlight,
      },
      responseType: "proxy/transaction/annotate/response",
    });
  }

  async proxyCaExport(requestId?: string): Promise<ProxyCaExportPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "proxy/ca/export" },
      responseType: "proxy/ca/export/response",
    });
  }

  async proxyRepeaterSend(options: {
    secure: boolean;
    host: string;
    port: number;
    method: string;
    path: string;
    headers: ProxyHeader[];
    bodyB64: string;
    requestId?: string;
  }): Promise<ProxyRepeaterSendPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "proxy/repeater/send",
        secure: options.secure,
        host: options.host,
        port: options.port,
        method: options.method,
        path: options.path,
        headers: options.headers,
        bodyB64: options.bodyB64,
      },
      responseType: "proxy/repeater/send/response",
    });
  }

  async proxyIntruderRun(options: {
    secure: boolean;
    host: string;
    port: number;
    template: string;
    payloads: string[];
    requestId?: string;
  }): Promise<ProxyIntruderRunPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "proxy/intruder/run",
        secure: options.secure,
        host: options.host,
        port: options.port,
        template: options.template,
        payloads: options.payloads,
      },
      responseType: "proxy/intruder/run/response",
    });
  }

  async proxyInterceptSet(options: {
    enabled: boolean;
    requestId?: string;
  }): Promise<ProxyInterceptSetPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "proxy/intercept/set", enabled: options.enabled },
      responseType: "proxy/intercept/set/response",
    });
  }

  proxyInterceptDecide(options: {
    heldId: string;
    action: "forward" | "drop";
    method?: string;
    path?: string;
    headers?: ProxyHeader[];
    bodyB64?: string;
  }): void {
    this.sendSessionMessage({
      type: "proxy/intercept/decide",
      requestId: this.createRequestId(),
      heldId: options.heldId,
      action: options.action,
      method: options.method,
      path: options.path,
      headers: options.headers,
      bodyB64: options.bodyB64,
    });
  }

  onProxyWsMessage(
    subscriptionId: string,
    handler: (payload: ProxyWsMessagePushPayload) => void,
  ): () => void {
    return this.on("proxy/ws-message", (message) => {
      if (message.payload.subscriptionId === subscriptionId) handler(message.payload);
    });
  }

  onProxyInterceptHeld(
    subscriptionId: string,
    handler: (payload: ProxyInterceptHeldPushPayload) => void,
  ): () => void {
    return this.on("proxy/intercept/held", (message) => {
      if (message.payload.subscriptionId === subscriptionId) handler(message.payload);
    });
  }

  async proxyFridaStatus(requestId?: string): Promise<ProxyFridaStatusPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "proxy/frida/status" },
      responseType: "proxy/frida/status/response",
    });
  }

  async proxyFridaInstall(requestId?: string): Promise<ProxyFridaInstallPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "proxy/frida/install" },
      responseType: "proxy/frida/install/response",
    });
  }

  async proxyScopeGet(requestId?: string): Promise<ProxyScopeGetPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "proxy/scope/get" },
      responseType: "proxy/scope/get/response",
    });
  }

  async proxyScopeSet(options: {
    rules: ProxyScopeRule[];
    requestId?: string;
  }): Promise<ProxyScopeGetPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "proxy/scope/set", rules: options.rules },
      responseType: "proxy/scope/set/response",
    });
  }

  async proxySubscribe(options: { subscriptionId: string; requestId?: string }): Promise<void> {
    await this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "proxy/subscribe", subscriptionId: options.subscriptionId },
      responseType: "proxy/subscribe/response",
    });
  }

  proxyUnsubscribe(options: { subscriptionId: string }): void {
    this.sendSessionMessage({
      type: "proxy/unsubscribe",
      requestId: this.createRequestId(),
      subscriptionId: options.subscriptionId,
    });
  }

  onProxyTransaction(
    subscriptionId: string,
    handler: (payload: ProxyTransactionPushPayload) => void,
  ): () => void {
    return this.on("proxy/transaction", (message) => {
      if (message.payload.subscriptionId === subscriptionId) handler(message.payload);
    });
  }

  onProxySession(
    subscriptionId: string,
    handler: (payload: ProxySessionPushPayload) => void,
  ): () => void {
    return this.on("proxy/session", (message) => {
      if (message.payload.subscriptionId === subscriptionId) handler(message.payload);
    });
  }

  async simulatorList(requestId?: string): Promise<SimListPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "simulator/list" },
      responseType: "simulator/list/response",
    });
  }

  async simulatorAction(options: {
    requestId?: string;
    udid: string;
    action: SimAction;
  }): Promise<SimActionPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "simulator/action", udid: options.udid, action: options.action },
      responseType: "simulator/action/response",
    });
  }

  async simulatorCatalog(requestId?: string): Promise<SimCatalogPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId,
      message: { type: "simulator/catalog" },
      responseType: "simulator/catalog/response",
    });
  }

  async simulatorCreate(options: {
    requestId?: string;
    name: string;
    deviceTypeId: string;
    runtimeId: string;
    boot?: boolean;
  }): Promise<SimCreatePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "simulator/create",
        name: options.name,
        deviceTypeId: options.deviceTypeId,
        runtimeId: options.runtimeId,
        boot: options.boot,
      },
      responseType: "simulator/create/response",
      timeout: 240_000, // create + a first cold boot can exceed the default
    });
  }

  async simulatorTap(options: {
    requestId?: string;
    udid: string;
    x: number;
    y: number;
    coords?: SimCoords;
  }): Promise<SimTapPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "simulator/tap",
        udid: options.udid,
        x: options.x,
        y: options.y,
        ...(options.coords ? { coords: options.coords } : {}),
      },
      responseType: "simulator/tap/response",
    });
  }

  async simulatorSwipe(options: {
    requestId?: string;
    udid: string;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    durationMs?: number;
    coords?: SimCoords;
  }): Promise<SimSwipePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "simulator/swipe",
        udid: options.udid,
        x1: options.x1,
        y1: options.y1,
        x2: options.x2,
        y2: options.y2,
        ...(options.durationMs !== undefined ? { durationMs: options.durationMs } : {}),
        ...(options.coords ? { coords: options.coords } : {}),
      },
      responseType: "simulator/swipe/response",
    });
  }

  async simulatorInputText(options: {
    requestId?: string;
    udid: string;
    text: string;
  }): Promise<SimInputTextPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "simulator/input-text", udid: options.udid, text: options.text },
      responseType: "simulator/input-text/response",
    });
  }

  async simulatorButton(options: {
    requestId?: string;
    udid: string;
    button: SimButton;
  }): Promise<SimButtonPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "simulator/button", udid: options.udid, button: options.button },
      responseType: "simulator/button/response",
    });
  }

  async simulatorDescribeUi(options: {
    requestId?: string;
    udid: string;
  }): Promise<SimDescribeUiPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "simulator/describe-ui", udid: options.udid },
      responseType: "simulator/describe-ui/response",
    });
  }

  async simulatorScreenshot(options: {
    requestId?: string;
    udid: string;
    format?: "png" | "jpeg";
    maxDim?: number;
  }): Promise<SimScreenshotPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "simulator/screenshot",
        udid: options.udid,
        format: options.format,
        maxDim: options.maxDim,
      },
      responseType: "simulator/screenshot/response",
    });
  }

  async simulatorInstallBatch(options: {
    udids: string[];
    filePath: string;
    requestId?: string;
  }): Promise<SimInstallBatchPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "simulator/install-batch",
        udids: options.udids,
        filePath: options.filePath,
      },
      responseType: "simulator/install-batch/response",
    });
  }

  async simulatorInstallApp(options: {
    requestId?: string;
    udid: string;
    appPath: string;
  }): Promise<SimInstallAppPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "simulator/install-app", udid: options.udid, appPath: options.appPath },
      responseType: "simulator/install-app/response",
    });
  }

  async simulatorLaunchApp(options: {
    requestId?: string;
    udid: string;
    bundleId: string;
    terminateExisting?: boolean;
  }): Promise<SimLaunchAppPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "simulator/launch-app",
        udid: options.udid,
        bundleId: options.bundleId,
        ...(options.terminateExisting !== undefined
          ? { terminateExisting: options.terminateExisting }
          : {}),
      },
      responseType: "simulator/launch-app/response",
    });
  }

  async simulatorTerminateApp(options: {
    requestId?: string;
    udid: string;
    bundleId: string;
  }): Promise<SimTerminateAppPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "simulator/terminate-app", udid: options.udid, bundleId: options.bundleId },
      responseType: "simulator/terminate-app/response",
    });
  }

  async simulatorOpenUrl(options: {
    requestId?: string;
    udid: string;
    url: string;
  }): Promise<SimOpenUrlPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "simulator/open-url", udid: options.udid, url: options.url },
      responseType: "simulator/open-url/response",
    });
  }

  async simulatorSlim(options: {
    requestId?: string;
    udid: string;
    reboot?: boolean;
  }): Promise<SimSlimPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "simulator/slim",
        udid: options.udid,
        ...(options.reboot !== undefined ? { reboot: options.reboot } : {}),
      },
      responseType: "simulator/slim/response",
    });
  }

  async simulatorUnslim(options: { requestId?: string; udid: string }): Promise<SimUnslimPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "simulator/unslim", udid: options.udid },
      responseType: "simulator/unslim/response",
    });
  }

  async simulatorSubscribe(options: { subscriptionId: string; requestId?: string }): Promise<void> {
    await this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "simulator/subscribe", subscriptionId: options.subscriptionId },
      responseType: "simulator/subscribe/response",
    });
  }

  simulatorUnsubscribe(options: { subscriptionId: string }): void {
    this.sendSessionMessage({
      type: "simulator/unsubscribe",
      requestId: this.createRequestId(),
      subscriptionId: options.subscriptionId,
    });
  }

  onSimulatorSnapshot(
    subscriptionId: string,
    handler: (snapshot: SimSnapshotPayload) => void,
  ): () => void {
    return this.on("simulator/snapshot", (message) => {
      if (message.payload.subscriptionId === subscriptionId) handler(message.payload);
    });
  }

  async simulatorLogsSubscribe(options: {
    subscriptionId: string;
    udid: string;
    requestId?: string;
  }): Promise<void> {
    await this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "simulator/logs/subscribe",
        subscriptionId: options.subscriptionId,
        udid: options.udid,
      },
      responseType: "simulator/logs/subscribe/response",
    });
  }

  simulatorLogsUnsubscribe(options: { subscriptionId: string }): void {
    this.sendSessionMessage({
      type: "simulator/logs/unsubscribe",
      requestId: this.createRequestId(),
      subscriptionId: options.subscriptionId,
    });
  }

  onSimulatorLogChunk(
    subscriptionId: string,
    handler: (chunk: SimLogChunkPayload) => void,
  ): () => void {
    return this.on("simulator/log-chunk", (message) => {
      if (message.payload.subscriptionId === subscriptionId) handler(message.payload);
    });
  }

  async simulatorPhysicalEnable(options: {
    udid: string;
    requestId?: string;
  }): Promise<SimPhysicalEnablePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "simulator/physical/enable", udid: options.udid },
      responseType: "simulator/physical/enable/response",
    });
  }

  async simulatorPhysicalDisable(options: {
    udid: string;
    requestId?: string;
  }): Promise<SimPhysicalDisablePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "simulator/physical/disable", udid: options.udid },
      responseType: "simulator/physical/disable/response",
    });
  }

  // iOS touch setup (Enable touch): signing + installing WebDriverAgent takes minutes on a first run.
  async simulatorPhysicalPrepare(options: {
    udid: string;
    accountId?: string;
    requestId?: string;
  }): Promise<SimPhysicalPreparePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "simulator/physical/prepare",
        udid: options.udid,
        ...(options.accountId ? { accountId: options.accountId } : {}),
      },
      responseType: "simulator/physical/prepare/response",
      timeout: 15 * 60_000,
    });
  }

  onSimulatorPrepareProgress(
    requestId: string,
    handler: (progress: SimPhysicalPrepareProgressPayload) => void,
  ): () => void {
    return this.on("simulator/physical/prepare/progress", (message) => {
      if (message.payload.requestId === requestId) handler(message.payload);
    });
  }

  // Register the frame handler before subscribing: the first frame can beat the response.
  onSimulatorScreenFrame(
    subscriptionId: string,
    handler: (frame: ScreenFrame) => void,
  ): () => void {
    this.screenFrameHandlers.set(subscriptionId, handler);
    return () => {
      if (this.screenFrameHandlers.get(subscriptionId) === handler) {
        this.screenFrameHandlers.delete(subscriptionId);
      }
    };
  }

  // ADR-0080: H.264 access units of a subscription that listed "h264" in `codecs`.
  onSimulatorScreenVideo(
    subscriptionId: string,
    handler: (frame: ScreenVideoFrame) => void,
  ): () => void {
    this.screenVideoHandlers.set(subscriptionId, handler);
    return () => {
      if (this.screenVideoHandlers.get(subscriptionId) === handler) {
        this.screenVideoHandlers.delete(subscriptionId);
      }
    };
  }

  async simulatorScreenSubscribe(options: {
    subscriptionId: string;
    udid: string;
    maxFps?: number;
    codecs?: string[];
    requestId?: string;
  }): Promise<SimScreenSubscribePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "simulator/screen/subscribe",
        subscriptionId: options.subscriptionId,
        udid: options.udid,
        ...(options.maxFps ? { maxFps: options.maxFps } : {}),
        ...(options.codecs ? { codecs: options.codecs } : {}),
      },
      responseType: "simulator/screen/subscribe/response",
      timeout: 60_000,
    });
  }

  // ADR-0080: the H.264 viewer needs an IDR (gated on server_info.features.simsSmoothScreen,
  // which every daemon that sends video frames has).
  async simulatorScreenRequestKeyframe(options: {
    subscriptionId: string;
    reason?: string;
    requestId?: string;
  }): Promise<{ requestId: string; error: string | null; subscriptionId: string }> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "simulator.screen.request_keyframe.request",
        subscriptionId: options.subscriptionId,
        ...(options.reason ? { reason: options.reason } : {}),
      },
      responseType: "simulator.screen.request_keyframe.response",
    });
  }

  // ADR-0080: a named key typed into the live view (gated on features.simsSmoothScreen).
  async simulatorPressKey(options: {
    udid: string;
    key: string;
    requestId?: string;
  }): Promise<{ requestId: string; error: string | null; udid: string }> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "simulator.input.press_key.request", udid: options.udid, key: options.key },
      responseType: "simulator.input.press_key.response",
    });
  }

  simulatorScreenUnsubscribe(options: { subscriptionId: string }): void {
    this.screenFrameHandlers.delete(options.subscriptionId);
    this.screenVideoHandlers.delete(options.subscriptionId);
    this.sendSessionMessage({
      type: "simulator/screen/unsubscribe",
      requestId: this.createRequestId(),
      subscriptionId: options.subscriptionId,
    });
  }

  async databaseAdd(options: {
    requestId?: string;
    engine: DatabaseEngine;
    displayName?: string;
    config: DbConnectionConfig;
  }): Promise<DatabaseAddPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "database/add",
        engine: options.engine,
        ...(options.displayName ? { displayName: options.displayName } : {}),
        config: options.config,
      },
      responseType: "database/add/response",
    });
  }

  async databaseConnect(options: {
    requestId?: string;
    id: string;
  }): Promise<DatabaseConnectPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "database/connect", id: options.id },
      responseType: "database/connect/response",
    });
  }

  async databaseDisconnect(options: {
    requestId?: string;
    id: string;
  }): Promise<DatabaseDisconnectPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "database/disconnect", id: options.id },
      responseType: "database/disconnect/response",
    });
  }

  async databaseRemove(options: {
    requestId?: string;
    id: string;
  }): Promise<DatabaseRemovePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "database/remove", id: options.id },
      responseType: "database/remove/response",
    });
  }

  async databaseDatabases(options: {
    requestId?: string;
    id: string;
  }): Promise<DatabaseDatabasesPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "database/databases", id: options.id },
      responseType: "database/databases/response",
    });
  }

  async databaseOpenDatabase(options: {
    requestId?: string;
    id: string;
    database: string;
  }): Promise<DatabaseOpenDatabasePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "database/open-database", id: options.id, database: options.database },
      responseType: "database/open-database/response",
    });
  }

  async databaseSchemas(options: {
    requestId?: string;
    id: string;
  }): Promise<DatabaseSchemasPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "database/schemas", id: options.id },
      responseType: "database/schemas/response",
    });
  }

  async databaseObjects(options: {
    requestId?: string;
    id: string;
    schema: string;
  }): Promise<DatabaseObjectsPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "database/objects", id: options.id, schema: options.schema },
      responseType: "database/objects/response",
    });
  }

  async databaseColumns(options: {
    requestId?: string;
    id: string;
    schema: string;
    table: string;
  }): Promise<DatabaseColumnsPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "database/columns",
        id: options.id,
        schema: options.schema,
        table: options.table,
      },
      responseType: "database/columns/response",
    });
  }

  async databaseQuery(options: {
    requestId?: string;
    id: string;
    sql: string;
    limit?: number;
    offset?: number;
    params?: Array<string | number | boolean | null>;
  }): Promise<DatabaseQueryPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "database/query",
        id: options.id,
        sql: options.sql,
        ...(options.limit === undefined ? {} : { limit: options.limit }),
        ...(options.offset === undefined ? {} : { offset: options.offset }),
        ...(options.params ? { params: options.params } : {}),
      },
      responseType: "database/query/response",
    });
  }

  async databaseExec(options: {
    requestId?: string;
    id: string;
    sql: string;
    params?: Array<string | number | boolean | null>;
  }): Promise<DatabaseExecPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "database/exec",
        id: options.id,
        sql: options.sql,
        ...(options.params ? { params: options.params } : {}),
      },
      responseType: "database/exec/response",
    });
  }

  async databaseForeignKeys(options: {
    requestId?: string;
    id: string;
    schema: string;
  }): Promise<DatabaseForeignKeysPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "database/foreign-keys", id: options.id, schema: options.schema },
      responseType: "database/foreign-keys/response",
    });
  }

  async databaseIndexes(options: {
    requestId?: string;
    id: string;
    schema: string;
    table: string;
  }): Promise<DatabaseIndexesPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "database/indexes",
        id: options.id,
        schema: options.schema,
        table: options.table,
      },
      responseType: "database/indexes/response",
    });
  }

  async databaseRoutines(options: {
    requestId?: string;
    id: string;
    schema: string;
  }): Promise<DatabaseRoutinesPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "database/routines", id: options.id, schema: options.schema },
      responseType: "database/routines/response",
    });
  }

  async databaseExplain(options: {
    requestId?: string;
    id: string;
    sql: string;
  }): Promise<DatabaseExplainPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "database/explain", id: options.id, sql: options.sql },
      responseType: "database/explain/response",
    });
  }

  async databaseBegin(options: { requestId?: string; id: string }): Promise<DatabaseBeginPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "database/begin", id: options.id },
      responseType: "database/begin/response",
    });
  }

  async databaseCommit(options: {
    requestId?: string;
    id: string;
  }): Promise<DatabaseCommitPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "database/commit", id: options.id },
      responseType: "database/commit/response",
    });
  }

  async databaseRollback(options: {
    requestId?: string;
    id: string;
  }): Promise<DatabaseRollbackPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "database/rollback", id: options.id },
      responseType: "database/rollback/response",
    });
  }

  async clusterResources(options: {
    requestId?: string;
    id: string;
    kind: "pods" | "deployments" | "nodes" | "events";
    namespace?: string;
  }): Promise<ClusterResourcesPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "cluster/resources",
        id: options.id,
        kind: options.kind,
        ...(options.namespace ? { namespace: options.namespace } : {}),
      },
      responseType: "cluster/resources/response",
    });
  }

  async clusterGet(options: {
    requestId?: string;
    id: string;
    kind: string;
    namespace?: string;
    name: string;
  }): Promise<ClusterGetPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "cluster/get",
        id: options.id,
        kind: options.kind,
        ...(options.namespace ? { namespace: options.namespace } : {}),
        name: options.name,
      },
      responseType: "cluster/get/response",
    });
  }

  async clusterLogs(options: {
    requestId?: string;
    id: string;
    namespace: string;
    pod: string;
    container?: string;
    timestamps?: boolean;
    tailLines?: number;
  }): Promise<ClusterLogsPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "cluster/logs",
        id: options.id,
        namespace: options.namespace,
        pod: options.pod,
        ...(options.container ? { container: options.container } : {}),
        ...(options.timestamps ? { timestamps: true } : {}),
        ...(options.tailLines ? { tailLines: options.tailLines } : {}),
      },
      responseType: "cluster/logs/response",
    });
  }

  async clusterLogsSubscribe(
    options: {
      id: string;
      namespace: string;
      pod: string;
      container?: string;
      timestamps?: boolean;
    },
    onChunk: (chunk: string) => void,
  ): Promise<{ subscriptionId: string; unsubscribe: () => Promise<void> }> {
    const subscriptionId = crypto.randomUUID();
    this.logSubscriptions.set(subscriptionId, { ...options, onChunk });
    try {
      const payload = await this.sendCorrelatedSessionRequest({
        message: {
          type: "cluster/logs/subscribe",
          id: options.id,
          subscriptionId,
          namespace: options.namespace,
          pod: options.pod,
          ...(options.container ? { container: options.container } : {}),
          ...(options.timestamps ? { timestamps: true } : {}),
        },
        responseType: "cluster/logs/subscribe/response",
      });
      return {
        subscriptionId: payload.subscriptionId,
        unsubscribe: async () => {
          if (!this.logSubscriptions.delete(subscriptionId)) return;
          await this.sendCorrelatedSessionRequest({
            message: { type: "cluster/logs/unsubscribe", subscriptionId },
            responseType: "cluster/logs/unsubscribe/response",
          }).catch(() => undefined);
        },
      };
    } catch (error) {
      this.logSubscriptions.delete(subscriptionId);
      throw error;
    }
  }

  async clusterExecStart(
    options: {
      id: string;
      namespace: string;
      pod: string;
      container?: string;
      command?: string[];
    },
    onData: (data: string) => void,
  ): Promise<{
    execId: string;
    write: (data: string) => void;
    close: () => Promise<void>;
  }> {
    const execId = crypto.randomUUID();
    this.execCallbacks.set(execId, onData);
    try {
      await this.sendCorrelatedSessionRequest({
        message: {
          type: "cluster/exec/start",
          id: options.id,
          execId,
          namespace: options.namespace,
          pod: options.pod,
          ...(options.container ? { container: options.container } : {}),
          ...(options.command ? { command: options.command } : {}),
        } as unknown as SessionInboundMessage,
        responseType: "cluster/exec/start/response" as unknown as "cluster/exec/start/response",
      });
      return {
        execId,
        write: (data: string) => {
          this.sendSessionMessage({
            type: "cluster/exec/stdin",
            execId,
            data,
          } as unknown as SessionInboundMessage);
        },
        close: async () => {
          this.execCallbacks.delete(execId);
          await this.sendCorrelatedSessionRequest({
            message: { type: "cluster/exec/close", execId } as unknown as SessionInboundMessage,
            responseType: "cluster/exec/close/response" as unknown as "cluster/exec/close/response",
          }).catch(() => undefined);
        },
      };
    } catch (error) {
      this.execCallbacks.delete(execId);
      throw error;
    }
  }

  async clusterPortForwardStart(
    options: {
      id: string;
      namespace: string;
      pod?: string;
      service?: string;
      podPort: number;
    },
    onData: (data: string) => void,
  ): Promise<{
    pfId: string;
    write: (data: string) => void;
    close: () => Promise<void>;
  }> {
    const pfId = crypto.randomUUID();
    this.pfCallbacks.set(pfId, onData);
    try {
      await this.sendCorrelatedSessionRequest({
        message: {
          type: "cluster/pf/start",
          id: options.id,
          pfId,
          namespace: options.namespace,
          ...(options.pod ? { pod: options.pod } : {}),
          ...(options.service ? { service: options.service } : {}),
          podPort: options.podPort,
        } as unknown as SessionInboundMessage,
        // oxlint-disable-next-line @typescript-eslint/no-explicit-any
        responseType: "cluster/pf/start/response" as any,
      });
      return {
        pfId,
        write: (data: string) => {
          this.sendSessionMessage({
            type: "cluster/pf/stdin",
            pfId,
            data,
          } as unknown as SessionInboundMessage);
        },
        close: async () => {
          this.pfCallbacks.delete(pfId);
          await this.sendCorrelatedSessionRequest({
            message: { type: "cluster/pf/close", pfId } as unknown as SessionInboundMessage,
            // oxlint-disable-next-line @typescript-eslint/no-explicit-any
            responseType: "cluster/pf/close/response" as any,
          }).catch(() => undefined);
        },
      };
    } catch (error) {
      this.pfCallbacks.delete(pfId);
      throw error;
    }
  }

  async clusterWrite(options: {
    requestId?: string;
    id: string;
    kind: string;
    namespace?: string;
    name: string;
    action: "scale" | "delete" | "restart" | "apply" | "rollback";
    replicas?: number;
    manifestYaml?: string;
    dryRun: boolean;
  }): Promise<ClusterWritePayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "cluster/write",
        id: options.id,
        kind: options.kind,
        ...(options.namespace ? { namespace: options.namespace } : {}),
        name: options.name,
        action: options.action,
        ...(typeof options.replicas === "number" ? { replicas: options.replicas } : {}),
        ...(options.manifestYaml ? { manifestYaml: options.manifestYaml } : {}),
        dryRun: options.dryRun,
      },
      responseType: "cluster/write/response",
    });
  }

  async clusterKinds(options: { requestId?: string; id: string }): Promise<ClusterKindsPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: { type: "cluster/kinds", id: options.id },
      responseType: "cluster/kinds/response",
    });
  }

  async clusterResourceList(options: {
    requestId?: string;
    id: string;
    kind: string;
    namespace?: string;
  }): Promise<ClusterResourceListPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "cluster/resource/list",
        id: options.id,
        kind: options.kind,
        ...(options.namespace ? { namespace: options.namespace } : {}),
      },
      responseType: "cluster/resource/list/response",
    });
  }

  async clusterRevealSecret(options: {
    requestId?: string;
    id: string;
    namespace: string;
    name: string;
  }): Promise<ClusterRevealSecretPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "cluster/reveal-secret",
        id: options.id,
        namespace: options.namespace,
        name: options.name,
      },
      responseType: "cluster/reveal-secret/response",
    });
  }

  async clusterNodeOp(options: {
    requestId?: string;
    id: string;
    name: string;
    op: "cordon" | "uncordon";
  }): Promise<ClusterNodeOpPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "cluster/node-op",
        id: options.id,
        name: options.name,
        op: options.op,
      },
      responseType: "cluster/node-op/response",
    });
  }

  async clusterCronjobOp(options: {
    requestId?: string;
    id: string;
    namespace: string;
    name: string;
    op: "trigger" | "suspend" | "resume";
  }): Promise<ClusterCronjobOpPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "cluster/cronjob-op",
        id: options.id,
        namespace: options.namespace,
        name: options.name,
        op: options.op,
      },
      responseType: "cluster/cronjob-op/response",
    });
  }

  async clusterMetrics(options: {
    requestId?: string;
    id: string;
    scope: "nodes" | "pods";
    namespace?: string;
  }): Promise<ClusterMetricsPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "cluster/metrics",
        id: options.id,
        scope: options.scope,
        ...(options.namespace ? { namespace: options.namespace } : {}),
      },
      responseType: "cluster/metrics/response",
    });
  }

  async clusterHelmList(options: {
    requestId?: string;
    id: string;
  }): Promise<ClusterHelmListPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "cluster/helm/list",
        id: options.id,
      },
      responseType: "cluster/helm/list/response",
    });
  }

  async clusterHelmHistory(options: {
    requestId?: string;
    id: string;
    namespace: string;
    name: string;
  }): Promise<ClusterHelmHistoryPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "cluster/helm/history",
        id: options.id,
        namespace: options.namespace,
        name: options.name,
      },
      responseType: "cluster/helm/history/response",
    });
  }

  async clusterHelmValues(options: {
    requestId?: string;
    id: string;
    namespace: string;
    name: string;
  }): Promise<ClusterHelmValuesPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "cluster/helm/values",
        id: options.id,
        namespace: options.namespace,
        name: options.name,
      },
      responseType: "cluster/helm/values/response",
    });
  }

  async clusterHelmRollback(options: {
    requestId?: string;
    id: string;
    namespace: string;
    name: string;
    revision: number;
  }): Promise<ClusterHelmRollbackPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "cluster/helm/rollback",
        id: options.id,
        namespace: options.namespace,
        name: options.name,
        revision: options.revision,
      },
      responseType: "cluster/helm/rollback/response",
    });
  }

  async clusterHelmUninstall(options: {
    requestId?: string;
    id: string;
    namespace: string;
    name: string;
  }): Promise<ClusterHelmUninstallPayload> {
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "cluster/helm/uninstall",
        id: options.id,
        namespace: options.namespace,
        name: options.name,
      },
      responseType: "cluster/helm/uninstall/response",
    });
  }

  onTerminalStreamEvent(handler: (event: TerminalStreamEvent) => void): () => void {
    return this.terminalStreams.onEvent(handler);
  }

  async waitForTerminalStreamEvent(
    predicate: (event: TerminalStreamEvent) => boolean,
    timeout = 5000,
  ): Promise<TerminalStreamEvent> {
    return new Promise<TerminalStreamEvent>((resolve, reject) => {
      const timeoutHandle = setTimeout(() => {
        unsubscribe();
        reject(new Error(`Timeout waiting for terminal stream event (${timeout}ms)`));
      }, timeout);

      const unsubscribe = this.onTerminalStreamEvent((event) => {
        if (!predicate(event)) {
          return;
        }
        clearTimeout(timeoutHandle);
        unsubscribe();
        resolve(event);
      });
    });
  }

  // ============================================================================
  // Autonomous mode (autorun) — spec §20 / ADR-0017. A switch on an EXISTING agent's
  // chat, keyed by agentId. Gated by features.autorun.
  // ============================================================================

  async autorunStart(agentId: string, requestId?: string): Promise<AutorunState> {
    const resolved = this.createRequestId(requestId);
    const message = SessionInboundMessageSchema.parse({
      type: "autorun.start.request",
      agentId,
      requestId: resolved,
    });
    return this.autorunStateRequest(resolved, message, "autorun.start.response");
  }

  async autorunStop(agentId: string, requestId?: string): Promise<AutorunState> {
    const resolved = this.createRequestId(requestId);
    const message = SessionInboundMessageSchema.parse({
      type: "autorun.stop.request",
      agentId,
      requestId: resolved,
    });
    return this.autorunStateRequest(resolved, message, "autorun.stop.response");
  }

  // Returns null when the agent has never had autonomous mode turned on.
  async autorunGet(agentId: string, requestId?: string): Promise<AutorunState | null> {
    const resolved = this.createRequestId(requestId);
    const message = SessionInboundMessageSchema.parse({
      type: "autorun.get.request",
      agentId,
      requestId: resolved,
    });
    const payload = await this.sendRequest({
      requestId: resolved,
      message,
      options: { skipQueue: true },
      select: (msg) =>
        msg.type === "autorun.get.response" && msg.payload.requestId === resolved
          ? msg.payload
          : null,
    });
    if (payload.error) throw new Error(payload.error);
    return payload.state;
  }

  async autorunList(requestId?: string): Promise<AutorunState[]> {
    const resolved = this.createRequestId(requestId);
    const message = SessionInboundMessageSchema.parse({
      type: "autorun.list.request",
      requestId: resolved,
    });
    return this.sendRequest({
      requestId: resolved,
      message,
      options: { skipQueue: true },
      select: (msg) =>
        msg.type === "autorun.list.response" && msg.payload.requestId === resolved
          ? msg.payload.states
          : null,
    });
  }

  subscribeAutorunStream(handler: (state: AutorunState) => void): () => void {
    return this.on("autorun.stream", (message) => handler(message.payload.state));
  }

  private async autorunStateRequest(
    requestId: string,
    message: SessionInboundMessage,
    responseType: "autorun.start.response" | "autorun.stop.response",
  ): Promise<AutorunState> {
    const payload = await this.sendRequest({
      requestId,
      message,
      options: { skipQueue: true },
      select: (msg) =>
        msg.type === responseType && msg.payload.requestId === requestId ? msg.payload : null,
    });
    if (payload.error) throw new Error(payload.error);
    if (!payload.state) throw new Error("Autorun response missing state");
    return payload.state;
  }

  // ============================================================================
  // Spec mode (spec 28 / ADR-0030). Gated by features.specMode. Refusals the user can act
  // on (missing tools, setup needed, autorun on, nothing to review) come back as `error`.
  // ============================================================================

  async specModeGet(agentId: string): Promise<SpecModeResult> {
    const requestId = this.createRequestId();
    return this.sendRequest({
      requestId,
      message: SessionInboundMessageSchema.parse({
        type: "agent.spec_mode.get.request",
        agentId,
        requestId,
      }),
      options: { skipQueue: true },
      select: (msg) =>
        msg.type === "agent.spec_mode.get.response" && msg.payload.requestId === requestId
          ? { state: msg.payload.state, error: msg.payload.error }
          : null,
    });
  }

  async specModeSetupPreview(agentId: string): Promise<SpecModeSetupPreviewResult> {
    const requestId = this.createRequestId();
    return this.sendRequest({
      requestId,
      message: SessionInboundMessageSchema.parse({
        type: "agent.spec_mode.setup.preview.request",
        agentId,
        requestId,
      }),
      options: { skipQueue: true },
      select: (msg) =>
        msg.type === "agent.spec_mode.setup.preview.response" && msg.payload.requestId === requestId
          ? {
              files: msg.payload.files,
              missingTools: msg.payload.missingTools,
              error: msg.payload.error,
            }
          : null,
    });
  }

  async specModeSet(params: {
    agentId: string;
    enabled: boolean;
    optionalPhases?: SpecModeOptionalPhase[];
    confirmSetup?: boolean;
  }): Promise<SpecModeResult> {
    const requestId = this.createRequestId();
    return this.sendRequest({
      requestId,
      message: SessionInboundMessageSchema.parse({
        type: "agent.spec_mode.set.request",
        ...params,
        requestId,
      }),
      options: { skipQueue: true },
      select: (msg) =>
        msg.type === "agent.spec_mode.set.response" && msg.payload.requestId === requestId
          ? { state: msg.payload.state, error: msg.payload.error }
          : null,
    });
  }

  async specModeReview(params: {
    agentId: string;
    decision: "approve" | "revise";
    note?: string;
  }): Promise<SpecModeResult> {
    const requestId = this.createRequestId();
    return this.sendRequest({
      requestId,
      message: SessionInboundMessageSchema.parse({
        type: "agent.spec_mode.review.request",
        ...params,
        requestId,
      }),
      options: { skipQueue: true },
      select: (msg) =>
        msg.type === "agent.spec_mode.review.response" && msg.payload.requestId === requestId
          ? { state: msg.payload.state, error: msg.payload.error }
          : null,
    });
  }

  subscribeSpecModeState(handler: (state: SpecModeState) => void): () => void {
    return this.on("agent.spec_mode.state", (message) => handler(message.payload.state));
  }

  // ============================================================================
  // Session sharing (spec §21 / ADR-0018). Host-side. Gated by features.sessionSharing.
  // ============================================================================

  async sessionShareCreate(
    agentId: string,
    opts?: {
      shareFullHistory?: boolean;
      shareDraftPreview?: boolean;
      requireHostApproval?: boolean;
      capabilities?: Partial<SessionShareCapabilities>;
      requestId?: string;
    },
  ): Promise<SessionShare> {
    const requestId = this.createRequestId(opts?.requestId);
    const message = SessionInboundMessageSchema.parse({
      type: "session.share.create.request",
      agentId,
      ...(opts?.shareFullHistory !== undefined ? { shareFullHistory: opts.shareFullHistory } : {}),
      ...(opts?.shareDraftPreview !== undefined
        ? { shareDraftPreview: opts.shareDraftPreview }
        : {}),
      ...(opts?.requireHostApproval !== undefined
        ? { requireHostApproval: opts.requireHostApproval }
        : {}),
      ...(opts?.capabilities !== undefined ? { capabilities: opts.capabilities } : {}),
      requestId,
    });
    return this.sessionShareRequest(requestId, message, "session.share.create.response");
  }

  async sessionShareStop(shareId: string, requestId?: string): Promise<SessionShare> {
    const resolved = this.createRequestId(requestId);
    const message = SessionInboundMessageSchema.parse({
      type: "session.share.stop.request",
      shareId,
      requestId: resolved,
    });
    return this.sessionShareRequest(resolved, message, "session.share.stop.response");
  }

  async sessionShareRespond(
    shareId: string,
    joinRequestId: string,
    accept: boolean,
    requestId?: string,
  ): Promise<SessionShare> {
    const resolved = this.createRequestId(requestId);
    const message = SessionInboundMessageSchema.parse({
      type: "session.share.respond.request",
      shareId,
      joinRequestId,
      accept,
      requestId: resolved,
    });
    return this.sessionShareRequest(resolved, message, "session.share.respond.response");
  }

  async sessionShareSetOptions(
    shareId: string,
    opts: { allowGuestModelMode?: boolean; capabilities?: Partial<SessionShareCapabilities> },
    requestId?: string,
  ): Promise<SessionShare> {
    const resolved = this.createRequestId(requestId);
    const message = SessionInboundMessageSchema.parse({
      type: "session.share.set_options.request",
      shareId,
      ...(opts.allowGuestModelMode !== undefined
        ? { allowGuestModelMode: opts.allowGuestModelMode }
        : {}),
      ...(opts.capabilities !== undefined ? { capabilities: opts.capabilities } : {}),
      requestId: resolved,
    });
    return this.sessionShareRequest(resolved, message, "session.share.set_options.response");
  }

  async sessionShareKick(
    shareId: string,
    memberId: string,
    requestId?: string,
  ): Promise<SessionShare> {
    const resolved = this.createRequestId(requestId);
    const message = SessionInboundMessageSchema.parse({
      type: "session.share.kick.request",
      shareId,
      memberId,
      requestId: resolved,
    });
    return this.sessionShareRequest(resolved, message, "session.share.kick.response");
  }

  async sessionShareList(requestId?: string): Promise<SessionShare[]> {
    const resolved = this.createRequestId(requestId);
    const message = SessionInboundMessageSchema.parse({
      type: "session.share.list.request",
      requestId: resolved,
    });
    return this.sendRequest({
      requestId: resolved,
      message,
      options: { skipQueue: true },
      select: (msg) =>
        msg.type === "session.share.list.response" && msg.payload.requestId === resolved
          ? msg.payload.shares
          : null,
    });
  }

  subscribeSessionShareStream(handler: (share: SessionShare) => void): () => void {
    return this.on("session.share.stream", (message) => handler(message.payload.share));
  }

  private async sessionShareRequest(
    requestId: string,
    message: SessionInboundMessage,
    responseType:
      | "session.share.create.response"
      | "session.share.stop.response"
      | "session.share.respond.response"
      | "session.share.set_options.response"
      | "session.share.kick.response",
  ): Promise<SessionShare> {
    const payload = await this.sendRequest({
      requestId,
      message,
      options: { skipQueue: true },
      select: (msg) =>
        msg.type === responseType && msg.payload.requestId === requestId ? msg.payload : null,
    });
    if (payload.error) throw new Error(payload.error);
    if (!payload.share) throw new Error("Session share response missing share");
    return payload.share;
  }

  // ============================================================================
  // Internals
  // ============================================================================

  private createRequestId(requestId?: string): string {
    return requestId ?? crypto.randomUUID();
  }

  private readonly legacyOptions = new LegacyProviderOptions();

  /** The translation for a daemon without `providerOptionControls`; null for a current one. */
  private legacyProviderOptions(): LegacyProviderOptions | null {
    const info = this.lastServerInfoMessage;
    return info && usesLegacyProviderOptions(info) ? this.legacyOptions : null;
  }

  getLastServerInfoMessage(): ServerInfoStatusPayload | null {
    return this.lastServerInfoMessage;
  }

  private requireDaemonPasswordManagementSupport(): void {
    // COMPAT(daemonPasswordManagement): added in v0.12.14 (Paseo v0.20.0), remove gate after 2027-06-15.
    if (this.lastServerInfoMessage?.features?.daemonPasswordManagement !== true) {
      throw new Error("Update the host to manage the daemon password.");
    }
  }

  private requireHubRelationshipSupport(): void {
    // COMPAT(hubRelationship): added in v0.1.X, drop the gate when floor >= v0.1.X.
    if (this.lastServerInfoMessage?.features?.hubRelationship !== true) {
      throw new Error("Update the host to use Hub relationship management.");
    }
  }

  /**
   * The WebSocket URL this client was built with. The host runtime compares
   * it against the address the native Tailscale revive returns so it can
   * rebuild the client when the loopback port changed (spec 05.7.4).
   */
  get url(): string {
    return this.config.url;
  }

  private resolveTransportUrlForAttempt(): string {
    return this.config.url;
  }

  private sendHelloMessage(extra?: {
    nonce?: string;
    signature?: string;
    devicePublicKeyB64?: string;
  }): void {
    if (!this.transport) {
      this.scheduleReconnect({
        reason: "Transport unavailable before hello",
        event: "HELLO_TRANSPORT_MISSING",
        reasonCode: "transport_error",
      });
      return;
    }

    try {
      const capabilities: Record<string, unknown> = {
        [CLIENT_CAPS.binaryChunkingV1]: true,
        [CLIENT_CAPS.backgroundAgents]: true,
        [CLIENT_CAPS.customModeIcons]: true,
        [CLIENT_CAPS.reasoningMergeEnum]: true,
        [CLIENT_CAPS.pluginTimelineItems]: true,
        [CLIENT_CAPS.pluginBinaryPayloads]: true,
        [CLIENT_CAPS.explicitEventSubscriptions]: true,
        [CLIENT_CAPS.timelineNotifications]: true,
        [CLIENT_CAPS.agentActiveTurnBehaviors]: true,
        [CLIENT_CAPS.terminalChunkedReplay]: true,
        [CLIENT_CAPS.providerSubagents]: true,
        [CLIENT_CAPS.projectedSubagentTimeline]: true,
        [CLIENT_CAPS.projectUpdates]: true,
        [CLIENT_CAPS.binaryScreenFrames]: true,
        [CLIENT_CAPS.attentionFailover]: true,
        ...this.config.capabilities,
      };
      const advertised = this.advertisedFrameCodecs();
      if (this.config.capabilities?.[CLIENT_CAPS.frameCodecs] === false) {
        delete capabilities[CLIENT_CAPS.frameCodecs];
      } else if (
        Array.isArray(this.config.capabilities?.[CLIENT_CAPS.frameCodecs]) ||
        advertised.length > 0
      ) {
        capabilities[CLIENT_CAPS.frameCodecs] = Array.from(
          new Set(advertised.map((codec) => codec.id)),
        );
      }
      this.sendTransportFrame(
        JSON.stringify({
          type: "hello",
          clientId: this.config.clientId,
          clientType: this.config.clientType ?? "cli",
          ...(this.config.clientInfo ? { clientInfo: this.config.clientInfo } : {}),
          protocolVersion: 1,
          ...(this.config.sessionPermissions
            ? { sessionPermissions: this.config.sessionPermissions }
            : {}),
          capabilities,
          ...(this.config.appVersion ? { appVersion: this.config.appVersion } : {}),
          ...(extra?.nonce ? { nonce: extra.nonce } : {}),
          ...(extra?.signature ? { signature: extra.signature } : {}),
          ...(extra?.devicePublicKeyB64 ? { devicePublicKeyB64: extra.devicePublicKeyB64 } : {}),
        }),
      );
      this.connectStageValue = "hello_sent";
      this.diagnostic("hello_sent", { signed: Boolean(extra?.signature) });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to send hello message";
      this.lastErrorValue = message;
      this.scheduleReconnect({
        reason: message,
        event: "HELLO_SEND_FAILED",
        reasonCode: "transport_error",
      });
    }
  }

  private diagnostic(event: string, fields?: Record<string, unknown>): void {
    connectionDiagnostics.record(this.diagnosticSource, event, fields);
  }

  /** Keeps the reason a host message was dropped, so a later timeout can name it. */
  private noteInboundProblem(problem: string): void {
    this.lastInboundProblem = problem;
    this.diagnostic("message_dropped", { reason: problem, stage: this.connectStageValue });
  }

  private recordPreConnectMessage(parsedJson: unknown): void {
    if (this.connectionState.status === "connected") return;
    if (this.messagesSinceOpen > MAX_PRE_CONNECT_MESSAGE_DIAGNOSTICS) return;
    const record =
      parsedJson && typeof parsedJson === "object" ? (parsedJson as Record<string, unknown>) : null;
    const type = typeof record?.type === "string" ? record.type : typeof parsedJson;
    const inner =
      record?.message && typeof record.message === "object"
        ? (record.message as Record<string, unknown>).type
        : undefined;
    this.diagnostic("message", {
      type,
      ...(typeof inner === "string" ? { messageType: inner } : {}),
    });
  }

  /**
   * The challenge timeout is often the last thing that happens, not the cause.
   * Say what arrived after the connection opened and why it was not a challenge.
   */
  private describeChallengeTimeout(): string {
    const transport = this.logConnectionPath === "relay" ? "Relay" : "Tailnet";
    const base = `${transport} challenge timed out; refusing unsigned hello.`;
    if (this.lastInboundProblem) return `${base} ${this.lastInboundProblem}.`;
    if (this.messagesSinceOpen === 0) {
      return `${base} No message from the host arrived after the connection opened.`;
    }
    const count = this.messagesSinceOpen;
    return `${base} ${count} message${count === 1 ? "" : "s"} from the host arrived after the connection opened; none was a challenge.`;
  }

  private startChallengeWaitFallback(): void {
    if (this.challengeWaitTimeout) {
      clearTimeout(this.challengeWaitTimeout);
    }
    const fallbackMs = this.config.challengeWaitFallbackMs ?? CHALLENGE_WAIT_FALLBACK_MS;
    this.challengeWaitTimeout = setTimeout(() => {
      this.challengeWaitTimeout = null;
      // A direct/loopback client cannot know up front whether the daemon
      // enforces local device pairing. When it does, the challenge arrives
      // synchronously on connect and is handled before this fires. When it does
      // not (gate off / old daemon), fall back to a plain hello so the ordinary
      // local connection keeps working. This fallback is opt-in and must never
      // be enabled for tailnet, where an unsigned hello would be an auth bypass.
      if (this.config.unsignedHelloFallbackOnChallengeTimeout) {
        this.sendHelloMessage();
        return;
      }
      // Tailnet transport is always paired and signed. An unsigned fallback
      // would turn a challenge timeout into an authorization bypass, so close
      // this attempt and let the normal reconnect/health loop report failure.
      const reason = this.describeChallengeTimeout();
      this.diagnostic("challenge_timeout", {
        waitedMs: fallbackMs,
        messagesSinceOpen: this.messagesSinceOpen,
        lastProblem: this.lastInboundProblem,
      });
      this.lastErrorValue = reason;
      this.disposeTransport(1008, "Tailnet challenge required");
      this.scheduleReconnect({
        reason,
        event: "CHALLENGE_TIMEOUT",
        reasonCode: "tailnet_challenge_timeout",
      });
    }, fallbackMs);
  }

  private handleChallenge(nonce: string): void {
    this.connectStageValue = "challenged";
    this.diagnostic("challenge_received");
    if (this.challengeWaitTimeout) {
      clearTimeout(this.challengeWaitTimeout);
      this.challengeWaitTimeout = null;
    }
    if (!this.config.expectChallenge) {
      this.logger.debug({}, "Ignoring challenge: expectChallenge is not configured");
      return;
    }
    if (!this.config.deviceSigning) {
      const reason = "Tailnet challenge received but device signing is not configured";
      this.lastErrorValue = reason;
      this.logger.warn({}, reason);
      this.disposeTransport(1008, "Tailnet device signing required");
      this.scheduleReconnect({
        reason,
        event: "HELLO_SIGNING_MISSING",
        reasonCode: "tailnet_device_signing_missing",
      });
      return;
    }
    if (this.config.pairingRegistration && !this.registeredThisConnection) {
      this.registeredThisConnection = true;
      this.sendPairingDeviceIdentityPreHello();
      void this.registerDevicePreHello()
        .then(() => this.sendSignedHello(nonce))
        .catch((error) =>
          this.scheduleReconnect({
            reason: error instanceof Error ? error.message : String(error),
            event: "HELLO_SEND_FAILED",
            reasonCode: "transport_error",
          }),
        );
      return;
    }
    void this.sendSignedHello(nonce);
  }

  /**
   * Tell the daemon which device is waiting for the human's pairing code.
   * This is deliberately a best-effort, unauthenticated hint: the daemon
   * still requires the six-digit code, device registration, and signed hello
   * before it grants any access.
   */
  private sendPairingDeviceIdentityPreHello(): void {
    const registration = this.config.pairingRegistration;
    const signing = this.config.deviceSigning;
    if (!registration || !signing || !this.transport) {
      return;
    }

    const message = SessionInboundMessageSchema.parse({
      type: "pairing.device.identify.request",
      requestId: this.createRequestId(),
      ...(registration.deviceName ? { deviceName: registration.deviceName } : {}),
      devicePublicKeyB64: signing.devicePublicKeyB64,
    });
    try {
      // This is intentionally sent before hello so the desktop can show the
      // device identity while the mobile screen is waiting for the code.
      this.sendTransportFrame(JSON.stringify({ type: "session", message }));
    } catch (error) {
      this.logger.debug(
        { error: error instanceof Error ? error.message : String(error) },
        "Could not send pairing device identity hint",
      );
    }
  }

  private registerDevicePreHello(): Promise<void> {
    const registration = this.config.pairingRegistration!;
    if (!registration.pairingCodeProvider) {
      return this.registerDevicePreHelloWithCode(registration.pairingCode);
    }
    return registration
      .pairingCodeProvider()
      .then((resolvedPairingCode) => this.registerDevicePreHelloWithCode(resolvedPairingCode));
  }

  private registerDevicePreHelloWithCode(pairingCode?: string): Promise<void> {
    const requestId = this.createRequestId();
    const message = SessionInboundMessageSchema.parse({
      type: "pairing.device.register.request",
      requestId,
      daemonPublicKeyB64: this.config.pairingRegistration!.daemonPublicKeyB64,
      devicePublicKeyB64: this.config.deviceSigning!.devicePublicKeyB64,
      ...(pairingCode ? { pairingCode } : {}),
      ...(this.config.pairingRegistration?.deviceName
        ? { deviceName: this.config.pairingRegistration.deviceName }
        : {}),
    });

    const { promise, cancel } = this.waitForWithCancel<{
      ok: boolean;
      deviceId?: string;
      error?: string;
      cancelled?: boolean;
    }>((msg) => {
      if (msg.type === "pairing.device.cancelled") {
        return {
          ok: false,
          cancelled: true,
          error: msg.payload.reason ?? "Pairing request declined by desktop",
        };
      }
      if (msg.type !== "pairing.device.register.response") {
        return null;
      }
      if (msg.payload.requestId !== requestId) {
        return null;
      }
      return msg.payload;
    }, 10_000);

    if (!this.transport) {
      cancel(new Error("Transport unavailable during pairing register"));
      void promise.catch(() => undefined);
      throw new Error("Transport unavailable during pairing register");
    }

    try {
      // This send is pre-hello, so it bypasses sendSessionMessageOrThrow and
      // sendSessionMessage, which gate on connection state.
      this.sendTransportFrame(JSON.stringify({ type: "session", message }));
    } catch (error) {
      const sendError = error instanceof Error ? error : new Error(String(error));
      cancel(sendError);
      void promise.catch(() => undefined);
      throw sendError;
    }

    // Registration is idempotent on the daemon, so a successful response is
    // required before sending the signed hello. If the code is wrong or the
    // desktop declined the request, surface that exact failure instead of
    // continuing to a misleading generic "device is not paired" error.
    return promise.then((result) => {
      if (result.cancelled) {
        throw new Error(result.error ?? "Pairing request declined by desktop");
      }
      if (!result.ok) {
        throw new Error(result.error ?? "Pairing registration was rejected");
      }
      return undefined;
    });
  }

  private sendSignedHello(nonce: string): void {
    const { devicePublicKeyB64, signNonce } = this.config.deviceSigning!;
    this.connectStageValue = "signing";
    this.diagnostic("signing");
    try {
      const signed = signNonce(nonce);
      if (typeof signed === "string") {
        if (!signed) throw new Error("This device's key returned an empty signature");
        // Preserve the synchronous path used by native key stores and the
        // existing client handshake tests. Electron's IPC-backed signer
        // takes the Promise branch below.
        this.sendHelloMessage({ nonce, signature: signed, devicePublicKeyB64 });
        return;
      }
      void signed
        .then((signature) => {
          if (!signature) throw new Error("This device's key returned an empty signature");
          return this.sendHelloMessage({ nonce, signature, devicePublicKeyB64 });
        })
        .catch((error) => {
          this.scheduleReconnect({
            reason: error instanceof Error ? error.message : "Failed to sign challenge nonce",
            event: "HELLO_SEND_FAILED",
            reasonCode: "transport_error",
          });
        });
    } catch (error) {
      this.scheduleReconnect({
        reason: error instanceof Error ? error.message : "Failed to sign challenge nonce",
        event: "HELLO_SEND_FAILED",
        reasonCode: "transport_error",
      });
    }
  }

  private disposeTransport(code = 1001, reason = "Reconnecting"): void {
    this.frameTransport?.close();
    this.frameTransport = null;
    this.stopLivenessHeartbeat();
    this.cleanupTransport();
    if (this.transport) {
      try {
        this.transport.close(code, reason);
      } catch {
        // no-op
      }
      this.transport = null;
    }
  }

  private cleanupTransport(): void {
    this.resetConnectTimeout();
    if (this.pendingGenericTransportErrorTimeout) {
      clearTimeout(this.pendingGenericTransportErrorTimeout);
      this.pendingGenericTransportErrorTimeout = null;
    }
    if (this.challengeWaitTimeout) {
      clearTimeout(this.challengeWaitTimeout);
      this.challengeWaitTimeout = null;
    }
    for (const cleanup of this.transportCleanup) {
      try {
        cleanup();
      } catch {
        // no-op
      }
    }
    this.transportCleanup = [];
  }

  private resetConnectTimeout(): void {
    if (!this.connectTimeout) {
      return;
    }
    clearTimeout(this.connectTimeout);
    this.connectTimeout = null;
  }

  private handleTransportMessage(data: unknown): void {
    const rawData =
      data && typeof data === "object" && "data" in data ? (data as { data: unknown }).data : data;

    if (
      typeof Blob !== "undefined" &&
      rawData instanceof Blob &&
      typeof rawData.arrayBuffer === "function"
    ) {
      void rawData
        .arrayBuffer()
        .then((buffer) => {
          this.handleTransportMessage(buffer);
          return;
        })
        .catch((error: unknown) => {
          // Allow reconnect logic to recover, but never lose the message silently.
          this.noteInboundProblem(
            `Could not read a Blob message from the host: ${error instanceof Error ? error.message : String(error)}`,
          );
        });
      return;
    }

    const rawBytes = asUint8Array(rawData);
    if (rawBytes && this.tryHandleBinaryFrame(rawBytes)) {
      return;
    }
    const payload = decodeMessageData(rawData);
    if (!payload) {
      return;
    }
    this.handleJsonPayload(payload, rawBytes?.byteLength);
  }

  private logSkippedElements(message: WSOutboundMessage, skipped: readonly WirePath[]): void {
    if (skipped.length === 0) return;
    this.logger.warn(
      {
        msgType: message.type === "session" ? message.message.type : message.type,
        skipped: skipped.map((path) => path.join(".")),
      },
      "Skipped message elements this client does not recognize",
    );
  }

  private handleJsonPayload(payload: string, rawBytesLength: number | undefined): void {
    const bytes = rawBytesLength ?? payload.length;
    const startMs = perfNow();
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(payload);
    } catch {
      this.noteInboundProblem(`A ${bytes}-byte message from the host was not valid JSON`);
      return;
    }
    this.recordPreConnectMessage(parsedJson);

    const parsed = validateWSOutboundMessage(parsedJson);
    if (!parsed.success) {
      const responseIdentity = extractCorrelatedResponseIdentity(parsedJson);
      const envelopeType =
        parsedJson != null &&
        typeof parsedJson === "object" &&
        "type" in parsedJson &&
        typeof parsedJson.type === "string"
          ? parsedJson.type
          : "unknown";
      const msgType = responseIdentity?.responseType ?? envelopeType;
      this.logger.warn({ msgType, error: parsed.error.message }, "Message validation failed");
      this.noteInboundProblem(
        `A "${msgType}" message from the host failed validation: ${parsed.error.message}`,
      );
      if (responseIdentity) {
        this.rejectWaitersForRequestId(
          responseIdentity.requestId,
          new DaemonProtocolError(responseIdentity),
        );
      }
      return;
    }

    this.consecutiveLivenessFailures = 0;
    this.logSkippedElements(parsed.data, parsed.skipped);

    if (parsed.data.type === "pong") {
      this.resolvePingProbe();
      this.resolvePongWaiters();
      this.runtimeMetrics?.recordMessage("pong", bytes, perfNow() - startMs);
      return;
    }

    // The daemon issues a `challenge` on tailnet attach before it accepts the
    // `hello`. The client answers with a signed hello (registering the device
    // pre-hello on first contact); direct/local transports never receive one.
    if (parsed.data.type === "challenge") {
      this.runtimeMetrics?.recordMessage("challenge", bytes, perfNow() - startMs);
      this.handleChallenge(parsed.data.nonce);
      return;
    }

    this.handleSessionMessage(parsed.data.message);
    const msgType = parsed.data.message.type;
    this.runtimeMetrics?.recordMessage(msgType, bytes, perfNow() - startMs);
    if (parsed.data.message.type === "agent_stream") {
      this.runtimeMetrics?.recordAgentStream(parsed.data.message.payload);
    }
  }

  private handlePluginFrame(rawBytes: Uint8Array): void {
    const frame = decodePluginFrame(rawBytes);
    this.consecutiveLivenessFailures = 0;
    this.runtimeMetrics?.recordBinaryFrame("other", rawBytes.byteLength, 0);
    if (frame?.opcode === PluginFrameOpcode.Event) {
      this.owned.receiveBinary(frame.subscriptionId, frame.payload);
      return;
    }
    if (frame?.opcode === PluginFrameOpcode.Output) {
      // The binary form of plugin.rpc.invoke.response.
      this.resolveWaiters({
        type: "plugin.rpc.invoke.response",
        payload: { requestId: frame.requestId, output: frame.payload },
      });
    }
  }

  // Live device screens (spec 27.5): JPEG frames (0x20) and H.264 video (0x21, ADR-0080).
  private tryHandleScreenFrame(rawBytes: Uint8Array): boolean {
    if (rawBytes[0] === ScreenVideoOpcode) {
      const videoFrame = decodeScreenVideoFrame(rawBytes);
      if (!videoFrame) return false;
      this.consecutiveLivenessFailures = 0;
      this.screenVideoHandlers.get(videoFrame.subscriptionId)?.(videoFrame);
    } else {
      const screenFrame = decodeScreenFrame(rawBytes);
      if (!screenFrame) return false;
      this.consecutiveLivenessFailures = 0;
      this.screenFrameHandlers.get(screenFrame.subscriptionId)?.(screenFrame);
    }
    this.runtimeMetrics?.recordBinaryFrame("other", rawBytes.byteLength, 0);
    return true;
  }

  private tryHandleBinaryFrame(rawBytes: Uint8Array): boolean {
    if (rawBytes[0] === ScreenFrameOpcode || rawBytes[0] === ScreenVideoOpcode) {
      return this.tryHandleScreenFrame(rawBytes);
    }
    if (isPluginFrameOpcode(rawBytes[0])) {
      this.handlePluginFrame(rawBytes);
      return true;
    }
    const hostFrame = decodeHostRouteFrame(rawBytes);
    if (rawBytes[0] === HOST_ROUTE_OPCODE && !hostFrame) {
      this.disposeTransport(1008, "Invalid host routing frame");
      this.scheduleReconnect({ reason: "Invalid host routing frame", event: "INVALID_HOST_FRAME" });
      return true;
    }
    if (hostFrame) {
      for (const handler of this.hostFrameListeners) handler(hostFrame);
      return true;
    }
    const fileFrame = decodeFileTransferFrame(rawBytes);
    if (fileFrame) {
      this.consecutiveLivenessFailures = 0;
      this.handleFileTransferFrame(fileFrame);
      this.runtimeMetrics?.recordBinaryFrame("other", rawBytes.byteLength, 0);
      return true;
    }

    const frame = decodeTerminalStreamFrame(rawBytes);
    if (!frame) {
      return false;
    }
    this.consecutiveLivenessFailures = 0;
    const binaryStartMs = perfNow();
    this.terminalStreams.handleFrame(frame);
    let frameKind: "output" | "snapshot" | "other" = "other";
    if (frame.opcode === TerminalStreamOpcode.Output) {
      frameKind = "output";
    } else if (frame.opcode === TerminalStreamOpcode.Snapshot) {
      frameKind = "snapshot";
    } else if (frame.opcode === TerminalStreamOpcode.Restore) {
      frameKind = "output";
    }
    this.runtimeMetrics?.recordBinaryFrame(
      frameKind,
      rawBytes.byteLength,
      perfNow() - binaryStartMs,
    );
    return true;
  }

  private handleFileTransferFrame(frame: FileTransferFrame): void {
    if (frame.opcode === FileTransferOpcode.FileBegin) {
      const pending = this.pendingBinaryFileReads.get(frame.requestId);
      if (!pending) {
        return;
      }
      if (pending.maxBytes && frame.metadata.size > pending.maxBytes) {
        this.rejectWaitersForRequestId(frame.requestId, new Error("File is too large to display"));
        return;
      }
      this.activeBinaryFileTransfers.set(frame.requestId, {
        ...pending,
        mime: frame.metadata.mime,
        size: frame.metadata.size,
        encoding: frame.metadata.encoding,
        modifiedAt: frame.metadata.modifiedAt,
        revision: frame.metadata.revision,
        chunks: [],
      });
      return;
    }

    const transfer = this.activeBinaryFileTransfers.get(frame.requestId);
    if (!transfer) {
      return;
    }

    if (frame.opcode === FileTransferOpcode.FileChunk) {
      const received = transfer.chunks.reduce((total, chunk) => total + chunk.byteLength, 0);
      if (
        (transfer.maxBytes && received + frame.payload.byteLength > transfer.maxBytes) ||
        received + frame.payload.byteLength > transfer.size
      ) {
        this.activeBinaryFileTransfers.delete(frame.requestId);
        this.rejectWaitersForRequestId(
          frame.requestId,
          new Error("File transfer exceeds its byte limit"),
        );
        return;
      }
      transfer.chunks.push(frame.payload);
      return;
    }

    const received = transfer.chunks.reduce((total, chunk) => total + chunk.byteLength, 0);
    if (received !== transfer.size) {
      this.activeBinaryFileTransfers.delete(frame.requestId);
      this.rejectWaitersForRequestId(
        frame.requestId,
        new Error(
          `File transfer incomplete: expected ${transfer.size} bytes, received ${received}.`,
        ),
      );
      return;
    }

    const bytes = concatByteChunks(transfer.chunks, transfer.size);
    this.activeBinaryFileTransfers.delete(frame.requestId);
    this.completedBinaryFileReads.set(frame.requestId, {
      bytes,
      mime: transfer.mime,
      size: transfer.size,
      path: transfer.path,
      kind: binaryFileKind(transfer.mime, transfer.encoding),
      modifiedAt: transfer.modifiedAt,
      revision: transfer.revision,
    });
    this.handleSessionMessage({
      type: "file_explorer_response",
      payload: {
        cwd: transfer.cwd,
        path: transfer.path,
        mode: "file",
        directory: null,
        file: null,
        error: null,
        requestId: frame.requestId,
      },
    });
  }

  private updateConnectionState(
    next: ConnectionState,
    metadata?: { event: string; reason?: string; reasonCode?: string },
  ): void {
    const previous = this.connectionState;
    this.connectionState = next;
    const reasonFromNext =
      next.status === "disconnected" && typeof next.reason === "string" ? next.reason : null;
    const reason = metadata?.reason ?? reasonFromNext;
    const reasonCode = metadata?.reasonCode ?? toReasonCode(reason);
    if (previous.status !== next.status) {
      this.diagnostic("state", {
        from: previous.status,
        to: next.status,
        event: metadata?.event ?? "STATE_UPDATE",
        reason,
      });
    }
    this.logger.debug(
      {
        serverId: this.logServerId,
        clientIdHash: this.logClientIdHash,
        from: previous.status,
        to: next.status,
        event: metadata?.event ?? "STATE_UPDATE",
        connectionPath: this.logConnectionPath,
        generation: this.logGeneration,
        reasonCode,
        reason,
      },
      "DaemonClientTransition",
    );
    for (const listener of this.connectionListeners) {
      try {
        listener(next);
      } catch {
        // no-op
      }
    }
  }

  setReconnectEnabled(enabled: boolean): void {
    this.config = { ...this.config, reconnect: { ...this.config.reconnect, enabled } };
  }

  private scheduleReconnect(input?: {
    failure?: Error;
    reason?: string;
    event?: string;
    reasonCode?: string;
    // Attempt now instead of after the backoff delay. Failures of that attempt back off as usual.
    immediate?: boolean;
  }): void {
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    const wasDisposed = this.connectionState.status === "disposed";
    const reason = input?.reason;

    if (typeof reason === "string" && reason.trim().length > 0) {
      this.lastErrorValue = reason.trim();
    }

    // Clear all pending waiters and queued sends since the connection was lost
    // and responses from the previous connection will never arrive.
    const connectionError = new DaemonConnectionError(
      reason ?? "Connection lost",
      "DAEMON_CONNECTION_LOST",
      {
        serverId: this.destinationServerId,
        cause: input?.failure,
      },
    );
    this.connectionFailure = input?.failure;
    this.clearWaiters(connectionError, true);
    this.rejectPendingSendQueue(connectionError);
    this.rejectPingProbe(connectionError);
    this.rejectPongWaiters(connectionError);
    this.terminalStreams.clearSlots();
    this.lastServerInfoMessage = null;
    this.owned.disconnected();
    this.syncStores.disconnected();

    if (wasDisposed) {
      this.rejectConnect(new Error(reason ?? "Daemon client is disposed"));
      return;
    }
    this.emitDisconnectedStateForReconnect(reason, input);
    if (!this.shouldReconnect || this.config.reconnect?.enabled === false) {
      this.rejectConnect(new Error(reason ?? "Transport disconnected before connect"));
      return;
    }

    if (input?.immediate) {
      void this.attemptConnect();
      return;
    }
    this.armReconnectTimer();
  }

  private emitDisconnectedStateForReconnect(
    reason: string | undefined,
    input: { reason?: string; event?: string; reasonCode?: string; failure?: Error } | undefined,
  ): void {
    this.updateConnectionState(
      {
        status: "disconnected",
        ...(input?.failure && "code" in input.failure && typeof input.failure.code === "string"
          ? { failureCode: input.failure.code }
          : {}),
        ...(this.shouldReconnect && this.config.reconnect?.enabled !== false
          ? {
              nextRetryAt: new Date(
                Date.now() +
                  Math.min(
                    (this.config.reconnect?.baseDelayMs ?? DEFAULT_RECONNECT_BASE_DELAY_MS) *
                      2 ** this.reconnectAttempt,
                    this.config.reconnect?.maxDelayMs ?? DEFAULT_RECONNECT_MAX_DELAY_MS,
                  ),
              ).toISOString(),
            }
          : {}),
        ...(reason ? { reason } : {}),
      },
      {
        event: input?.event ?? "TRANSPORT_CLOSE",
        ...(reason ? { reason } : {}),
        ...(input?.reasonCode ? { reasonCode: input.reasonCode } : {}),
      },
    );
  }

  private armReconnectTimer(): void {
    const attempt = this.reconnectAttempt;
    const baseDelay = this.config.reconnect?.baseDelayMs ?? DEFAULT_RECONNECT_BASE_DELAY_MS;
    const maxDelay = this.config.reconnect?.maxDelayMs ?? DEFAULT_RECONNECT_MAX_DELAY_MS;
    const delay = Math.min(baseDelay * 2 ** attempt, maxDelay);
    this.reconnectAttempt = attempt + 1;
    this.reconnectTimeout = setTimeout(() => {
      this.reconnectTimeout = null;
      if (!this.shouldReconnect) {
        return;
      }
      this.attemptConnect();
    }, delay);
  }

  private resolvePingProbe(): void {
    const probe = this.pingProbe;
    if (!probe) {
      return;
    }
    this.pingProbe = null;
    clearTimeout(probe.timeoutHandle);
    probe.resolve(perfNow() - probe.startedAt);
  }

  private rejectPingProbe(error: Error): void {
    const probe = this.pingProbe;
    if (!probe) {
      return;
    }
    this.pingProbe = null;
    clearTimeout(probe.timeoutHandle);
    probe.reject(error);
  }

  private resolvePongWaiters(): void {
    const now = perfNow();
    for (const waiter of this.pongWaiters) waiter.resolve(now - waiter.startedAt);
    this.pongWaiters.clear();
  }

  private rejectPongWaiters(error: Error): void {
    for (const waiter of this.pongWaiters) waiter.reject(error);
    this.pongWaiters.clear();
  }

  private recordLivenessFailure(error: Error, role: PingProbeRole): void {
    this.consecutiveLivenessFailures += 1;
    if (this.consecutiveLivenessFailures < LIVENESS_FAILURE_RECONNECT_THRESHOLD) {
      return;
    }
    this.consecutiveLivenessFailures = 0;
    this.lastErrorValue = error.message;
    this.disposeTransport(1001, "Liveness check timed out");
    this.scheduleReconnect({
      reason: error.message,
      event: "LIVENESS_TIMEOUT",
      reasonCode: "liveness_timeout",
      // The foreground cycle already waited two windows; the user is looking at the app.
      immediate: role === "foreground",
    });
  }

  private handleClusterPushMessage(msg: SessionOutboundMessage): boolean {
    const consumerMessage = normalizeProviderSnapshotUpdateMessage(msg);
    this.owned.receive(consumerMessage);
    this.deliverObservedEvents(consumerMessage);

    if (consumerMessage.type === "cluster/logs/chunk") {
      this.logSubscriptions.get(consumerMessage.subscriptionId)?.onChunk(consumerMessage.chunk);
      return true;
    }

    if ((consumerMessage as unknown as Record<string, unknown>).type === "cluster/exec/data") {
      const execMsg = consumerMessage as unknown as { execId: string; data: string };
      const cb = this.execCallbacks.get(execMsg.execId);
      if (cb) {
        cb(execMsg.data);
      }
      return true;
    }

    if ((consumerMessage as unknown as Record<string, unknown>).type === "cluster/pf/data") {
      const pfMsg = consumerMessage as unknown as { pfId: string; data: string };
      const cb = this.pfCallbacks.get(pfMsg.pfId);
      if (cb) {
        cb(pfMsg.data);
      }
      return true;
    }

    return false;
  }

  /** Codecs this client may use on any connection, including hosts routed through it. */
  getFrameCodecs(): readonly FrameCodec[] {
    const installed = this.config.frameCodecs;
    if (!installed?.length) return [];
    const override = this.config.capabilities?.[CLIENT_CAPS.frameCodecs];
    if (override === false) return [];
    if (Array.isArray(override)) {
      const allowed = new Set(override.filter((id): id is string => typeof id === "string"));
      return installed.filter((codec) => allowed.has(codec.id));
    }
    return installed;
  }

  /** Compression costs CPU and saves no bandwidth when bytes never leave this machine. */
  private advertisedFrameCodecs(): readonly FrameCodec[] {
    const explicit = Array.isArray(this.config.capabilities?.[CLIENT_CAPS.frameCodecs]);
    if (this.transport?.local === true && !explicit) return [];
    return this.getFrameCodecs();
  }

  private applyServerFrameNegotiation(serverInfo: ServerInfoStatusPayload): void {
    if (!this.frameTransport) return;
    this.frameTransport.enabled =
      serverInfo.features?.binaryChunkingV1 === true &&
      this.config.capabilities?.[CLIENT_CAPS.binaryChunkingV1] !== false;
    // COMPAT(frameCodecs): added in v0.12.14 (Paseo v0.20.0); older daemons omit features.frameCodecs and stay uncompressed.
    this.frameTransport.codec = selectFrameCodec(
      serverInfo.features?.frameCodecs,
      this.advertisedFrameCodecs(),
    );
  }

  private receiveCreationProgress(message: SessionOutboundMessage): void {
    if (message.type === "workspace.create.update" || message.type === "agent.create.update") {
      if (!message.payload.subscriptionId) this.creations.receive(message.payload);
    }
  }

  private handleSessionMessage(msg: SessionOutboundMessage): void {
    // An `if` instead of `?.normalize(msg) ?? msg`: the `??` union of the whole outbound message
    // union is past what TypeScript represents (TS2590).
    const legacy = this.legacyProviderOptions();
    if (legacy) msg = legacy.normalize(msg);
    const consumerMessage = normalizeProviderSnapshotUpdateMessage(msg);
    this.receiveCreationProgress(consumerMessage);

    if (consumerMessage.type === "status") {
      const serverInfo = parseServerInfoStatusPayload(consumerMessage.payload);
      if (serverInfo) {
        this.applyServerFrameNegotiation(serverInfo);
        this.lastServerInfoMessage = serverInfo;
        this.destinationServerId = serverInfo.serverId;
        this.connectionFailure = undefined;
        if (this.connectionState.status === "connecting") {
          this.resetConnectTimeout();
          this.reconnectAttempt = 0;
          this.updateConnectionState({ status: "connected" }, { event: "HELLO_SERVER_INFO" });
          this.owned.restore();
          this.syncStores.connected();
          this.creations.reconnect();
          for (const type of this.messageHandlers.keys()) this.syncEventDemand(type);
          this.startLivenessHeartbeat();
          this.resubscribeCheckoutDiffSubscriptions();
          this.resubscribeTerminalDirectorySubscriptions();
          this.resubscribeFileSubscriptions();
          this.resubscribeHostStats();
          this.resubscribeLogSubscriptions();
          this.flushPendingSendQueue();
          this.resolveConnect();
        }
      }
    }

    if (consumerMessage.type === "terminal_stream_exit") {
      this.terminalStreams.removeTerminal(consumerMessage.payload.terminalId);
    }

    if (consumerMessage.type === "fs.file.update") {
      this.fileSubscriptions
        .get(consumerMessage.payload.subscriptionId)
        ?.onUpdate(consumerMessage.payload.version);
    }

    if (
      consumerMessage.type === "host.stats" &&
      consumerMessage.payload.subscriptionId === this.hostStatsSubscriptionId
    ) {
      this.deliverHostStats(consumerMessage.payload.sample);
    }

    this.handleClusterPushMessage(msg);

    if (this.rawMessageListeners.size > 0) {
      for (const handler of this.rawMessageListeners) {
        try {
          handler(consumerMessage);
        } catch {
          // no-op
        }
      }
    }

    const handlers = this.messageHandlers.get(consumerMessage.type);
    if (handlers) {
      for (const handler of handlers) {
        try {
          handler(consumerMessage);
        } catch {
          // no-op
        }
      }
    }

    const event = this.toEvent(consumerMessage);
    if (event) {
      for (const handler of this.eventListeners) {
        handler(event);
      }
    }

    this.resolveWaiters(consumerMessage);
  }

  private resolveWaiters(msg: SessionOutboundMessage): void {
    for (const waiter of Array.from(this.waiters)) {
      const result = waiter.predicate(msg);
      if (result !== null) {
        this.waiters.delete(waiter);
        if (waiter.timeoutHandle) {
          clearTimeout(waiter.timeoutHandle);
        }
        waiter.resolve(result);
      }
    }
  }

  private rejectWaitersForRequestId(requestId: string, error: Error): void {
    for (const waiter of Array.from(this.waiters)) {
      if (waiter.requestId !== requestId) {
        continue;
      }
      this.waiters.delete(waiter);
      if (waiter.timeoutHandle) {
        clearTimeout(waiter.timeoutHandle);
      }
      waiter.reject(error);
    }
  }

  private clearWaiters(error: Error, connectionLost = false): void {
    for (const waiter of Array.from(this.waiters)) {
      if (waiter.timeoutHandle) {
        clearTimeout(waiter.timeoutHandle);
      }
      waiter.reject(
        connectionLost && waiter.submitted && error instanceof DaemonConnectionError
          ? new DaemonConnectionError(error.message, error.code, {
              serverId: error.serverId,
              outcome: "unknown",
              cause: error.cause instanceof Error ? error.cause : undefined,
            })
          : error,
      );
    }
    this.waiters.clear();
  }

  private toEvent(msg: SessionOutboundMessage): DaemonEvent | null {
    switch (msg.type) {
      case "agent_update":
        return {
          type: "agent_update",
          agentId: msg.payload.kind === "upsert" ? msg.payload.agent.id : msg.payload.agentId,
          payload: msg.payload,
        };
      case "workspace_update":
        return {
          type: "workspace_update",
          workspaceId: msg.payload.kind === "upsert" ? msg.payload.workspace.id : msg.payload.id,
          payload: msg.payload,
        };
      case "project.update":
        return { type: "project.update", payload: msg.payload };
      case "workspace_setup_progress":
        return {
          type: "workspace_setup_progress",
          workspaceId: msg.payload.workspaceId,
          payload: msg.payload,
        };
      case "agent_stream":
        return {
          type: "agent_stream",
          agentId: msg.payload.agentId,
          event: msg.payload.event,
          timestamp: msg.payload.timestamp,
          ...(typeof msg.payload.seq === "number" ? { seq: msg.payload.seq } : {}),
          ...(typeof msg.payload.epoch === "string" ? { epoch: msg.payload.epoch } : {}),
        };
      case "status":
        return { type: "status", payload: msg.payload };
      case "agent_deleted":
        return { type: "agent_deleted", agentId: msg.payload.agentId };
      case "agent_permission_request":
        return {
          type: "agent_permission_request",
          agentId: msg.payload.agentId,
          request: msg.payload.request,
        };
      case "agent_permission_resolved":
        return {
          type: "agent_permission_resolved",
          agentId: msg.payload.agentId,
          requestId: msg.payload.requestId,
          resolution: msg.payload.resolution,
        };
      case "providers_snapshot_update":
        return {
          type: "providers_snapshot_update",
          payload: msg.payload,
        };
      default:
        return null;
    }
  }

  private waitForWithCancel<T>(
    predicate: (msg: SessionOutboundMessage) => T | null,
    timeout = 30000,
    options?: WaitOptions,
  ): WaitHandle<T> {
    // Capture stack trace at call site, not inside setTimeout
    const timeoutError = new DaemonConnectionError(
      options?.requestType
        ? `No response to ${options.requestType} after ${timeout}ms`
        : `Timeout waiting for message (${timeout}ms)`,
      "DAEMON_REQUEST_TIMEOUT",
    );

    let waiter: Waiter<T> | null = null;
    let settled = false;
    let rejectFn: ((error: Error) => void) | null = null;

    const promise = new Promise<T>((resolve, reject) => {
      const wrappedResolve = (value: T) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      const wrappedReject = (error: Error) => {
        if (settled) return;
        settled = true;
        reject(error);
      };
      rejectFn = wrappedReject;

      const timeoutHandle =
        timeout > 0
          ? setTimeout(() => {
              if (waiter) {
                this.waiters.delete(waiter);
              }
              wrappedReject(timeoutError);
            }, timeout)
          : null;

      waiter = {
        predicate,
        resolve: wrappedResolve,
        reject: wrappedReject,
        timeoutHandle,
        requestId: options?.requestId,
        submitted: false,
      };
      this.waiters.add(waiter);
    });

    const cancel = (error: Error) => {
      if (settled) {
        return;
      }

      if (waiter) {
        this.waiters.delete(waiter);
        if (waiter.timeoutHandle) {
          clearTimeout(waiter.timeoutHandle);
        }
      }

      if (rejectFn) {
        rejectFn(error);
        return;
      }

      // Extremely unlikely: cancel called before the Promise executor ran.
      queueMicrotask(() => {
        if (!settled && rejectFn) {
          rejectFn(error);
        }
      });
    };

    return { promise, cancel };
  }

  // Background on a request that creates its workspace predates background agents: older hosts
  // apply it to the new workspace. Placing a background agent in an existing workspace, or
  // under a caller, needs a host that knows background agents.
  private requireBackgroundCreation(options: CreateAgentRequestOptions): void {
    if (options.workspaceId === undefined && options.callerAgentId === undefined) {
      this.requireBackgroundWorkspaces();
    } else if (this.lastServerInfoMessage?.features?.backgroundAgents !== true) {
      throw new Error("Update the host to use background agents.");
    }
  }

  // Background workspaces are gated once at the transport boundary.
  private requireBackgroundWorkspaces(): void {
    if (this.lastServerInfoMessage?.features?.backgroundWorkspaces !== true) {
      throw new Error("Update the host to use background workspaces.");
    }
  }

  on<TType extends SessionOutboundMessage["type"]>(
    type: TType,
    handler: (message: Extract<SessionOutboundMessage, { type: TType }>) => void,
  ): () => void;

  on(handler: DaemonEventHandler): () => void;

  on(
    arg1: SessionOutboundMessage["type"] | DaemonEventHandler,
    arg2?: (message: SessionOutboundMessage) => void,
  ): () => void {
    if (typeof arg1 === "function") {
      return this.subscribe(arg1);
    }

    const type = arg1;
    const handler = arg2!;

    if (!this.messageHandlers.has(type)) {
      this.messageHandlers.set(type, new Set());
    }
    this.messageHandlers.get(type)!.add(handler);
    this.syncEventDemand(type);

    const release = () => {
      const handlers = this.messageHandlers.get(type);
      if (!handlers) {
        return;
      }
      handlers.delete(handler);
      if (handlers.size === 0) {
        this.messageHandlers.delete(type);
        const observation = this.automaticEvents.get(type);
        this.automaticEvents.delete(type);
        void observation
          ?.release()
          .catch((error) => this.logger.warn({ err: error }, "Event subscription release failed"));
      }
    };
    return Object.assign(release, {
      ready: this.automaticEvents.get(type)?.ready ?? Promise.resolve(),
    });
  }

  async fetchAgent(options: FetchAgentOptions): Promise<FetchAgentResult | null>;

  async fetchAgent(agentId: string, requestId?: string): Promise<FetchAgentResult | null>;

  async fetchAgent(
    agentId: string,
    options?: LegacyFetchAgentOptions,
  ): Promise<FetchAgentResult | null>;

  async fetchAgent(
    input: FetchAgentOptions | string,
    legacyOptions?: LegacyFetchAgentOptions | string,
  ): Promise<FetchAgentResult | null> {
    const options = normalizeFetchAgentOptions(input, legacyOptions);
    const resolvedRequestId = this.createRequestId(options.requestId);
    const message = SessionInboundMessageSchema.parse({
      type: "fetch_agent_request",
      requestId: resolvedRequestId,
      agentId: options.agentId,
    });
    const payload = await this.sendRequest({
      requestId: resolvedRequestId,
      message,
      timeout: options.timeout,
      options: { skipQueue: true },
      select: (msg) => {
        if (msg.type !== "fetch_agent_response") {
          return null;
        }
        if (msg.payload.requestId !== resolvedRequestId) {
          return null;
        }
        return msg.payload;
      },
    });
    if (payload.error) {
      throw new Error(payload.error);
    }
    if (!payload.agent) {
      return null;
    }
    return { agent: payload.agent, project: payload.project ?? null };
  }

  async listCommands(options: ListCommandsOptions): Promise<ListCommandsPayload>;

  async listCommands(agentId: string, requestId?: string): Promise<ListCommandsPayload>;

  async listCommands(
    agentId: string,
    options?: LegacyListCommandsOptions,
  ): Promise<ListCommandsPayload>;

  async listCommands(
    input: ListCommandsOptions | string,
    legacyOptions?: LegacyListCommandsOptions | string,
  ): Promise<ListCommandsPayload> {
    const options = normalizeListCommandsOptions(input, legacyOptions);
    return this.sendCorrelatedSessionRequest({
      requestId: options.requestId,
      message: {
        type: "list_commands_request",
        agentId: options.agentId,
        ...(options.draftConfig ? { draftConfig: options.draftConfig } : {}),
      },
      responseType: "list_commands_response",
    });
  }
}

function resolveAgentConfig(options: CreateAgentRequestOptions): AgentSessionConfig {
  const {
    config,
    provider,
    cwd,
    agentId: _agentId,
    onEvent: _onEvent,
    idempotencyKey: _idempotencyKey,
    clientMessageId: _clientMessageId,
    callerAgentId: _callerAgentId,
    outputSchema: _outputSchema,
    attachments: _attachments,
    worktree: _worktree,
    autoArchive: _autoArchive,
    env: _env,
    workspaceId: _workspaceId,
    initialPrompt: _initialPrompt,
    images: _images,
    git: _git,
    worktreeName: _worktreeName,
    requestId: _requestId,
    labels: _labels,
    metadata: _metadata,
    ...overrides
  } = options;

  const baseConfig: Partial<AgentSessionConfig> = {
    ...(provider ? { provider } : {}),
    ...(cwd ? { cwd } : {}),
    ...overrides,
  };

  const merged = config ? { ...baseConfig, ...config } : baseConfig;

  if (!merged.provider || !merged.cwd) {
    throw new Error("createAgent requires provider and cwd");
  }

  return {
    ...merged,
    provider: merged.provider,
    cwd: merged.cwd,
  };
}

export type { OwnedSubscription } from "./connection/owned.js";
