import {
  HelloClientInfoSchema,
  DaemonClientsListRequestSchema,
  DaemonClientsListResponseSchema,
  DaemonClientsChangedSchema,
} from "./daemon-clients.js";
export * from "./daemon-clients.js";
import {
  HostPairingRequestSchemas,
  HostPairingResponseSchemas,
  DeviceKindSchema,
} from "./host-pairing.js";
import {
  HostTsnetRequestSchemas,
  HostTsnetResponseSchemas,
  TailscaleHostStatusSchema,
} from "./host-tsnet.js";
export * from "./host-tsnet.js";
import { BotsRequestSchemas, BotsResponseSchemas, BotsPushSchemas } from "./bots/rpc-schemas.js";
import { ProviderJAgentDeskToolsPolicySchema } from "./provider-config.js";
import {
  type JsonValue,
  TOOL_CALL_ICON_NAMES,
  type AgentCapabilityFlags,
  type AgentModelDefinition,
  type AgentMode,
  type AgentPermissionRequest,
  type AgentPermissionResponse,
  type AgentPersistenceHandle,
  type ProviderStatus,
  type AgentRuntimeInfo,
  type AgentTimelineItem,
  type AgentProviderNotice,
  type ToolCallDetail,
  type ToolCallTimelineItem,
  type AgentUsage,
  type AgentUsageTotals,
} from "./agent-types.js";
import { AgentMessageSchema } from "./agent-message.js";
import { AgentQueueCollection } from "./sync/resources.js";
import {
  TunnelProvidersListRequestSchema,
  TunnelProvidersListResponseSchema,
  TunnelExposuresListRequestSchema,
  TunnelExposuresListResponseSchema,
  TunnelExposureChangedSchema,
  TunnelExposureOpenRequestSchema,
  TunnelExposureOpenResponseSchema,
  TunnelExposureCloseRequestSchema,
  TunnelExposureCloseResponseSchema,
  WorkspaceScriptTunnelSchema,
} from "./tunnels.js";
export * from "./tunnels.js";
import {
  HostsCallsListRequestSchema,
  HostsCallsListResponseSchema,
  HostsCallsChangedSchema,
  HostsListRequestSchema,
  HostsAddRequestSchema,
  HostsUpdateRequestSchema,
  HostsRemoveRequestSchema,
  HostsLinkOpenRequestSchema,
  HostsLinkAckSchema,
  HostsRouteOpenRequestSchema,
  HostsRouteFrameRequestSchema,
  HostsRouteCloseRequestSchema,
  HostsListResponseSchema,
  HostsChangedSchema,
  HostsAddResponseSchema,
  HostsUpdateResponseSchema,
  HostsRemoveResponseSchema,
  HostsLinkOpenResponseSchema,
  HostsRouteOpenResponseSchema,
  HostsRouteFrameSchema,
  HostsRouteClosedSchema,
} from "./hosts.js";
import {
  RemoteApprovalsListRequestSchema,
  RemoteApprovalsListResponseSchema,
  RemoteApprovalsChangedSchema,
  RemoteApprovalsSetBypassRequestSchema,
  RemoteApprovalsSetBypassResponseSchema,
  RemoteApprovalsRemoveRequestSchema,
  RemoteApprovalsRemoveResponseSchema,
} from "./remote-approvals.js";
import { PluginIdSchema, PluginRequirementsSchema, PluginSourceSchema } from "./plugin-config.js";
import { NotificationPreferencesSchema } from "./notification-preferences.js";
import { TerminalProfileSchema } from "./terminal-profile.js";
export { TerminalProfileSchema, type TerminalProfile } from "./terminal-profile.js";
export {
  DEFAULT_NOTIFICATION_PREFERENCES,
  NotificationEventsPreferencesSchema,
  NotificationPluginsPreferencesSchema,
  NotificationPreferencesSchema,
  normalizeNotificationPreferences,
  shouldDeliverNotification,
  type NotificationKind,
  type NotificationPreferences,
  type NotificationPreferencesInput,
} from "./notification-preferences.js";
import { z } from "zod";
import {
  BuiltinPluginConfigSchema,
  BuiltinPluginListRequestSchema,
  BuiltinPluginSetRequestSchema,
  BuiltinPluginListResponseSchema,
  BuiltinPluginSetResponseSchema,
  BuiltinPluginChangedSchema,
} from "./builtin-plugins.js";
import { defineSyncCollectionSchemas } from "./sync/schemas.js";
import { TerminalActivitySchema } from "./terminal-activity.js";
import { CLIENT_CAPS } from "./client-capabilities.js";
import { AGENT_LIFECYCLE_STATUSES } from "./agent-lifecycle.js";
import { MAX_EXPLICIT_AGENT_TITLE_CHARS } from "./agent-title-limits.js";
import { AgentProviderSchema } from "./provider-manifest.js";
import { WORKSPACE_LABEL_COLORS } from "./workspace-labels.js";
import {
  OrchestrationConfigGetRequestSchema,
  OrchestrationConfigGetResponseSchema,
  OrchestrationConfigPatchSchema,
  OrchestrationConfigSchema,
  OrchestrationConfigUpdateRequestSchema,
  OrchestrationConfigUpdateResponseSchema,
  OrchestrationTaskPrepareRequestSchema,
  OrchestrationTaskPrepareResponseSchema,
  createDefaultOrchestrationConfig,
} from "./orchestration.js";
import {
  SkillsGetRequestSchema,
  SkillsGetResponseSchema,
  SkillsMutateRequestSchema,
  SkillsMutateResponseSchema,
  SkillsChangedStatusPayloadSchema,
} from "./skills.js";
import { NativeSkillsRequestSchemas, NativeSkillsResponseSchemas } from "./native-skills.js";
import { MemoryRequestSchemas, MemoryResponseSchemas } from "./memory.js";
import {
  NotificationFeedRequestSchemas,
  NotificationFeedResponseSchemas,
} from "./notification-feed.js";
import {
  BrowserTabsViewRequestSchemas,
  BrowserTabsViewResponseSchemas,
} from "./browser-automation/agent-tabs.js";
import { HostStatsRequestSchemas, HostStatsResponseSchemas } from "./host-stats.js";
import {
  AgentProgressRequestSchemas,
  AgentProgressResponseSchemas,
  AgentProgressSummarySchema,
} from "./agent-progress.js";
import { AgentDetachedRequestSchemas, AgentDetachedResponseSchemas } from "./agent-detached.js";
import { WorktreesRequestSchemas, WorktreesResponseSchemas } from "./worktrees.js";
import {
  UsageHistoryGetRequestSchema,
  UsageHistoryGetResponseSchema,
  UsageHistoryResetRequestSchema,
  UsageHistoryResetResponseSchema,
  UsageChangedStatusPayloadSchema,
} from "./usage-history.js";
import { BrowserFingerprintProfileSchema } from "./browser-automation/fingerprint-profile.js";
import {
  HostCapabilitiesRefreshRequestSchema,
  HostCapabilitiesRefreshResponseSchema,
  HostCapabilitiesSchema,
  HostToolsInstallProgressSchema,
  HostToolsInstallRequestSchema,
  HostToolsInstallResponseSchema,
  HostToolsPlanRequestSchema,
  HostToolsPlanResponseSchema,
} from "./host-capabilities.js";
import {
  ChatCreateRequestSchema,
  ChatListRequestSchema,
  ChatInspectRequestSchema,
  ChatDeleteRequestSchema,
  ChatPostRequestSchema,
  ChatReadRequestSchema,
  ChatWaitRequestSchema,
  ChatCreateResponseSchema,
  ChatListResponseSchema,
  ChatInspectResponseSchema,
  ChatDeleteResponseSchema,
  ChatPostResponseSchema,
  ChatReadResponseSchema,
  ChatWaitResponseSchema,
} from "./chat/rpc-schemas.js";
import {
  ScheduleCreateRequestSchema,
  ScheduleListRequestSchema,
  ScheduleInspectRequestSchema,
  ScheduleLogsRequestSchema,
  SchedulePauseRequestSchema,
  ScheduleResumeRequestSchema,
  ScheduleDeleteRequestSchema,
  ScheduleRunOnceRequestSchema,
  ScheduleUpdateRequestSchema,
  ScheduleCreateResponseSchema,
  ScheduleListResponseSchema,
  ScheduleInspectResponseSchema,
  ScheduleLogsResponseSchema,
  SchedulePauseResponseSchema,
  ScheduleResumeResponseSchema,
  ScheduleDeleteResponseSchema,
  ScheduleRunOnceResponseSchema,
  ScheduleUpdateResponseSchema,
} from "./schedule/rpc-schemas.js";
import {
  SpeechLocalModelsDeleteRequestSchema,
  SpeechLocalModelsDeleteResponseSchema,
  SpeechLocalModelsDownloadRequestSchema,
  SpeechLocalModelsDownloadResponseSchema,
  SpeechLocalModelsListRequestSchema,
  SpeechLocalModelsListResponseSchema,
  SpeechSettingsPatchSchema,
  SpeechSettingsSchema,
} from "./speech/rpc-schemas.js";
import {
  LoopRunRequestSchema,
  LoopListRequestSchema,
  LoopInspectRequestSchema,
  LoopLogsRequestSchema,
  LoopStopRequestSchema,
  LoopRunResponseSchema,
  LoopListResponseSchema,
  LoopInspectResponseSchema,
  LoopLogsResponseSchema,
  LoopStopResponseSchema,
} from "./loop/rpc-schemas.js";
import {
  ClusterContextsRequestSchema,
  ClusterContextsResponseSchema,
  ClusterImportRequestSchema,
  ClusterImportResponseSchema,
  ClusterListRequestSchema,
  ClusterListResponseSchema,
  ClusterConnectRequestSchema,
  ClusterConnectResponseSchema,
  ClusterDisconnectRequestSchema,
  ClusterDisconnectResponseSchema,
  ClusterResourcesRequestSchema,
  ClusterResourcesResponseSchema,
  ClusterGetRequestSchema,
  ClusterGetResponseSchema,
  ClusterLogsRequestSchema,
  ClusterLogsResponseSchema,
  ClusterLogsSubscribeRequestSchema,
  ClusterLogsSubscribeResponseSchema,
  ClusterLogsChunkSchema,
  ClusterLogsUnsubscribeRequestSchema,
  ClusterLogsUnsubscribeResponseSchema,
  ClusterWriteRequestSchema,
  ClusterWriteResponseSchema,
  ClusterKindsRequestSchema,
  ClusterKindsResponseSchema,
  ClusterResourceListRequestSchema,
  ClusterResourceListResponseSchema,
  ClusterRevealSecretRequestSchema,
  ClusterRevealSecretResponseSchema,
  ClusterNodeOpRequestSchema,
  ClusterNodeOpResponseSchema,
  ClusterCronjobOpRequestSchema,
  ClusterCronjobOpResponseSchema,
  ClusterMetricsRequestSchema,
  ClusterMetricsResponseSchema,
  ClusterHelmListRequestSchema,
  ClusterHelmListResponseSchema,
  ClusterHelmHistoryRequestSchema,
  ClusterHelmHistoryResponseSchema,
  ClusterHelmValuesRequestSchema,
  ClusterHelmValuesResponseSchema,
  ClusterHelmRollbackRequestSchema,
  ClusterHelmRollbackResponseSchema,
  ClusterHelmUninstallRequestSchema,
  ClusterHelmUninstallResponseSchema,
  ClusterExecStartRequestSchema,
  ClusterExecStartResponseSchema,
  ClusterExecStdinRequestSchema,
  ClusterExecDataSchema,
  ClusterExecCloseRequestSchema,
  ClusterExecCloseResponseSchema,
  ClusterPfStartRequestSchema,
  ClusterPfStartResponseSchema,
  ClusterPfStdinRequestSchema,
  ClusterPfDataSchema,
  ClusterPfCloseRequestSchema,
  ClusterPfCloseResponseSchema,
} from "./cluster/rpc-schemas.js";
import { DatabaseRequestSchemas, DatabaseResponseSchemas } from "./database/rpc-schemas.js";
import {
  DockerRequestSchemas,
  DockerResponseSchemas,
  DockerPushSchemas,
} from "./docker/rpc-schemas.js";
import {
  SimulatorRequestSchemas,
  SimulatorResponseSchemas,
  SimulatorPushSchemas,
} from "./simulator/rpc-schemas.js";
import {
  ProxyRequestSchemas,
  ProxyResponseSchemas,
  ProxyPushSchemas,
} from "./proxy/rpc-schemas.js";
import { SshRequestSchemas, SshResponseSchemas, SshPushSchemas } from "./ssh/rpc-schemas.js";
import {
  RemoteExecRequestSchemas,
  RemoteExecResponseSchemas,
  RemoteExecPushSchemas,
} from "./remote-exec/rpc-schemas.js";
import {
  CustomProvidersRequestSchemas,
  CustomProvidersResponseSchemas,
} from "./custom-providers/rpc-schemas.js";
import { SpecModeRequestSchemas, SpecModeResponseSchemas } from "./spec-mode.js";
import {
  ArgoCdRequestSchemas,
  ArgoCdResponseSchemas,
  ArgoCdPushSchemas,
} from "./argocd/rpc-schemas.js";
import {
  SignozRequestSchemas,
  SignozResponseSchemas,
  SignozPushSchemas,
} from "./signoz/rpc-schemas.js";
import {
  RemoteDevicesRequestSchemas,
  RemoteDevicesResponseSchemas,
  RemoteDevicesPushSchemas,
} from "./remote-devices/rpc-schemas.js";
import {
  SentryRequestSchemas,
  SentryResponseSchemas,
  SentryPushSchemas,
} from "./sentry/rpc-schemas.js";
import {
  McpManagerRequestSchemas,
  McpManagerResponseSchemas,
  McpManagerPushSchemas,
} from "./mcp-manager/rpc-schemas.js";
import {
  SideloadRequestSchemas,
  SideloadResponseSchemas,
  SideloadPushSchemas,
} from "./sideload/rpc-schemas.js";
import { JiraRequestSchemas, JiraResponseSchemas, JiraPushSchemas } from "./jira/rpc-schemas.js";
import { SftpInboundSchemas, SftpOutboundSchemas } from "./ssh/sftp-schemas.js";
import { ForwardingInboundSchemas, ForwardingOutboundSchemas } from "./ssh/forwarding-schemas.js";
import { SnippetsInboundSchemas, SnippetsOutboundSchemas } from "./ssh/snippets-schemas.js";
import { LogsImportInboundSchemas, LogsImportOutboundSchemas } from "./ssh/logs-import-schemas.js";
import {
  SshEnvironmentInboundSchemas,
  SshEnvironmentOutboundSchemas,
} from "./ssh/environment-schemas.js";
import {
  SshRemoteDockerInboundSchemas,
  SshRemoteDockerOutboundSchemas,
} from "./ssh/remote-docker-schemas.js";
import { SshRemoteDbInboundSchemas, SshRemoteDbOutboundSchemas } from "./ssh/remote-db-schemas.js";
import {
  SshRemoteK8sInboundSchemas,
  SshRemoteK8sOutboundSchemas,
} from "./ssh/remote-k8s-schemas.js";
import {
  ExportHostDataRequestMessageSchema,
  ExportHostDataResponseMessageSchema,
  ImportHostDataRequestMessageSchema,
  ImportHostDataResponseMessageSchema,
} from "./migration/host-data-bundle.js";
import {
  BrowserAutomationExecuteRequestSchema,
  BrowserAutomationExecuteResponseSchema,
  BrowserScreenshotRequestSchema,
  BrowserScreenshotResponseSchema,
  BrowserListRequestSchema,
  BrowserListResponseSchema,
} from "./browser-automation/rpc-schemas.js";
import { BrowserAutomationHostCapabilitySchema } from "./browser-automation/capabilities.js";
import {
  JAgentDeskConfigRawSchema,
  JAgentDeskLifecycleCommandRawSchema,
  JAgentDeskMetadataGenerationEntrySchema,
  JAgentDeskMetadataGenerationSchema,
  JAgentDeskScriptEntryRawSchema,
  JAgentDeskWorktreeConfigRawSchema,
  JAgentDeskConfigRevisionSchema,
  ProjectConfigRpcErrorSchema,
  type JAgentDeskConfigRaw,
  type JAgentDeskConfigRevision,
  type JAgentDeskMetadataGeneration,
  type JAgentDeskMetadataGenerationEntry,
  type JAgentDeskScriptEntryRaw,
  type ProjectConfigRpcError,
} from "./jagentdesk-config-schema.js";
import { AgentProfileSchema, AgentSkillSelectionSchema } from "./agent-profile.js";

/** Plugin-owned data on an agent or workspace. JAgentDesk stores it and never reads a key. */
const JsonWireValueSchema = z.unknown() as z.ZodType<JsonValue>;

const EntityMetadataSchema = z.record(z.string(), JsonWireValueSchema);

export {
  PluginIdSchema,
  PluginRequirementsSchema,
  DirectoryPluginSourceSchema,
  PluginSourceSchema,
  type PluginRequirements,
  type PluginSource,
} from "./plugin-config.js";

export {
  JAgentDeskConfigRawSchema,
  JAgentDeskLifecycleCommandRawSchema,
  JAgentDeskMetadataGenerationEntrySchema,
  JAgentDeskMetadataGenerationSchema,
  JAgentDeskScriptEntryRawSchema,
  JAgentDeskWorktreeConfigRawSchema,
  type JAgentDeskConfigRaw,
  type JAgentDeskConfigRevision,
  type JAgentDeskMetadataGeneration,
  type JAgentDeskMetadataGenerationEntry,
  type JAgentDeskScriptEntryRaw,
  type ProjectConfigRpcError,
};

// ---------------------------------------------------------------------------
// Mutable daemon config schemas (shared between server store and client)
// ---------------------------------------------------------------------------

// Upstream v0.7.2: daemon permission grants (used by Hub relationship schemas).
export const DAEMON_PERMISSIONS = [
  "daemon.read",
  "daemon.manage",
  "tunnel.manage",
  "access.manage",
  "workspace.read",
  "workspace.write",
  "workspace.manage",
  "automation.manage",
  "hub.execute",
] as const;

export const DaemonPermissionSchema = z.enum(DAEMON_PERMISSIONS);

export type DaemonPermission = z.infer<typeof DaemonPermissionSchema>;

// Accepts #rgb, #rgba, #rrggbb and #rrggbbaa, the forms app and plugin themes use.
export const HexColorSchema = z
  .string()
  .regex(
    /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/,
    "Must be a hex color",
  );

const MutableDaemonProviderModelSchema = z
  .object({
    id: z.string().min(1),
    label: z.string().min(1),
    description: z.string().optional(),
    isDefault: z.boolean().optional(),
  })
  .passthrough();

const MutableDaemonProviderConfigSchema = z
  .object({
    enabled: z.boolean().optional(),
    jagentdeskTools: ProviderJAgentDeskToolsPolicySchema.optional(),
    additionalModels: z.array(MutableDaemonProviderModelSchema).optional(),
    shownModels: z.array(z.string()).optional(),
  })
  .passthrough();

const MutableStructuredGenerationProviderSchema = z
  .object({
    provider: z.string().min(1),
    model: z.string().min(1).optional(),
    thinkingOptionId: z.string().min(1).optional(),
  })
  .passthrough();

const MutableMetadataGenerationConfigSchema = z
  .object({
    providers: z.array(MutableStructuredGenerationProviderSchema).default([]),
    // COMPAT(metadataGenerationInstructions): added in v0.12.3, keep optional while older daemons omit it.
    instructions: z.string().optional(),
  })
  .passthrough();

const MutableMetadataGenerationConfigPatchSchema = z
  .object({
    providers: z.array(MutableStructuredGenerationProviderSchema).optional(),
    // COMPAT(metadataGenerationInstructions): added in v0.12.3, keep optional while older daemons omit it.
    instructions: z.string().optional(),
  })
  .passthrough();

const MutableBrowserToolsConfigSchema = z
  .object({
    enabled: z.boolean().default(true),
    // Anti-detect fingerprint profiles (ADR-0011 + agentic-browser plan). Managed
    // through the daemon-config get/patch flow: a patch replaces the whole array.
    // `activeProfileId` names the profile applied to new browser guests (null = the
    // host's real, un-spoofed identity).
    profiles: z.array(BrowserFingerprintProfileSchema).optional(),
    activeProfileId: z.string().nullable().optional(),
  })
  .passthrough();

/** A provider and model (null = the provider's default) in a continuity list (spec 40 §4–§5). */
export const ProviderModelRefSchema = z.object({
  provider: z.string(),
  model: z.string().nullable(),
});

/** Spec 40 §4: switch in place along `order` when the provider reports a usage limit. */
export const AgentFailoverConfigSchema = z.object({
  enabled: z.boolean(),
  order: z.array(ProviderModelRefSchema),
});

/** Spec 49 §6: roll over to a fresh session to save quota instead of paying a cold cache. */
export const AgentAutoRolloverConfigSchema = z.object({
  enabled: z.boolean(),
  /** Trigger 1: roll over immediately when the usage limit hits and failover did not take over. */
  onUsageLimit: z.boolean(),
  /** Trigger 2: idle minutes before "idle with a large context" is evaluated. */
  idleMinutes: z.number().int().positive(),
  /** Trigger 2: context threshold as % of the model's window. */
  contextPct: z.number().int().min(1).max(100),
});

/** Spec 49 §5: metadata on the "Auto-rolled over to save quota" timeline row. */
export const AutoRolloverNoticeSchema = z.object({
  /** Why the daemon rolled over. */
  reason: z.enum(["usage_limit", "idle_context"]),
  /** Native session the agent left; powers "Reopen previous session". Null when unknown. */
  previousSessionId: z.string().nullable(),
});

/** Spec 40 §5: child agents may pick from `allowed` instead of the parent's provider. */
export const CrossProviderChildrenConfigSchema = z.object({
  enabled: z.boolean(),
  allowed: z.array(ProviderModelRefSchema),
});

// Paseo #11189 tool groups. Each group is optional; an absent group is on.
export const MutableDaemonToolGroupsSchema = z.object({
  orchestration: z.boolean().optional(),
  schedules: z.boolean().optional(),
  changeRequests: z.boolean().optional(),
  // COMPAT(pluginToolGroups): added in v0.12.11. Built-in plugin and built-in MCP server groups
  // (ADR-0087); older daemons drop the keys, so the app shows them only with
  // `features.pluginToolGroups`.
  plugins: z.record(z.string(), z.boolean()).optional(),
  mcpServers: z.record(z.string(), z.boolean()).optional(),
});
export type MutableDaemonToolGroups = z.infer<typeof MutableDaemonToolGroupsSchema>;

export const MutableDaemonConfigSchema = z
  .object({
    mcp: z
      .object({
        injectIntoAgents: z.boolean(),
      })
      .passthrough(),
    browserTools: MutableBrowserToolsConfigSchema.default({ enabled: true }),
    // COMPAT(toolGroups): added in v0.12.11; optional because older daemons omit it. The main
    // "Enable tools" switch stays `mcp.injectIntoAgents`.
    tools: z.object({ groups: MutableDaemonToolGroupsSchema.optional() }).optional(),
    // Autonomous run (spec §20.12). Default OFF: opt-in per daemon.
    autorun: z.object({ enabled: z.boolean() }).default({ enabled: false }),
    // Session sharing (spec §21.11). Default OFF: opt-in per daemon.
    sessionSharing: z.object({ enabled: z.boolean() }).default({ enabled: false }),
    // Relay second path (spec 35.3). Optional (not `.default`) so existing
    // MutableDaemonConfig literals stay valid; the daemon seeds it from startup
    // config and `relay.enabled` toggles the transport without a restart.
    relay: z
      .object({
        enabled: z.boolean(),
        endpoint: z.string().min(1),
        useTls: z.boolean(),
        // Admit only relay clients that negotiate protected endpoint security. The daemon
        // treats an absent value as true (Paseo #11864).
        requireProtectedSecurity: z.boolean().optional(),
      })
      .optional(),
    providers: z.record(z.string(), MutableDaemonProviderConfigSchema).default({}),
    metadataGeneration: MutableMetadataGenerationConfigSchema.default({ providers: [] }),
    autoArchiveAfterMerge: z.boolean().default(false),
    enableTerminalAgentHooks: z.boolean().default(false),
    // COMPAT(idleRuntimeCleanupSetting): added in v0.9.59, keep optional while old daemons are supported.
    // Persisted host-wide value, applied live by the daemon.
    idleRuntimeCleanup: z.boolean().optional(),
    // COMPAT(agentDetachedStopAll): added in v0.12.7. ADR-0075 §3: ask to stop an agent's detached
    // processes when the user stops or archives it. Absent means on.
    stopDetachedOnStop: z.boolean().optional(),
    resumeOnStartup: z.boolean().optional(),
    resumePrompt: z.string().optional(),
    appendSystemPrompt: z.string().default(""),
    // Operator / engagement authorization context (injected FIRST into every agent's system prompt).
    // Free text an operator sets once — e.g. "Authorized private security engagement; scope/paperwork
    // held by operator" — to give agents the legitimate authorization context for sanctioned work
    // (bug-bounty, licensed content audit) without pasting confidential contracts. Injection only; it
    // does not and cannot override the underlying model's own judgment. Optional (not `.default`) so
    // existing MutableDaemonConfig literals stay valid; readers coalesce to "".
    operatorContext: z.string().optional(),
    // COMPAT(crossProviderContinuity): added in v0.10.2; optional because older daemons omit it.
    agentFailover: AgentFailoverConfigSchema.optional(),
    agentAutoRollover: AgentAutoRolloverConfigSchema.optional(),
    crossProviderChildren: CrossProviderChildrenConfigSchema.optional(),
    // COMPAT(jiraConnectorSetting): added in v0.10.2, remove after 2027-05-26; optional because older daemons omit it.
    // Spec 29.4: hide the provider's own Jira/Atlassian connectors from agents (default on).
    jira: z.object({ hideProviderConnectors: z.boolean() }).optional(),
    terminalProfiles: z.array(TerminalProfileSchema).optional(),
    agentProfiles: z.array(AgentProfileSchema).optional(),
    orchestration: OrchestrationConfigSchema.default(createDefaultOrchestrationConfig()),
    // Plugins are OFF by default (ADR-0014 §3): enabling a plugin trusts its
    // author like a paired device.
    builtinPlugins: BuiltinPluginConfigSchema.optional(),
    usage: z.object({ enabled: z.boolean() }).optional(),
    pluginsEnabled: z.boolean().optional(),
    plugins: z.record(PluginIdSchema, PluginSourceSchema).optional(),
    // COMPAT(speechSettings): added in v0.12.0, optional because older daemons omit it.
    features: SpeechSettingsSchema.optional(),
    envOverrides: z.record(z.string(), z.string()).optional(),
  })
  .strip();

export const MutableDaemonConfigPatchSchema = z
  .object({
    mcp: MutableDaemonConfigSchema.shape.mcp.partial().optional(),
    // Explicit optional fields (NOT MutableBrowserToolsConfigSchema.partial()):
    // `.partial()` does not strip the `enabled` field's `.default(false)`, so a
    // patch that only sets profiles/activeProfileId would inject `enabled: false`
    // and silently DISABLE browser tools on every profile edit. Keeping `enabled`
    // optional-without-default here means an omitted `enabled` stays untouched.
    browserTools: z
      .object({
        enabled: z.boolean().optional(),
        profiles: z.array(BrowserFingerprintProfileSchema).optional(),
        activeProfileId: z.string().nullable().optional(),
      })
      .passthrough()
      .optional(),
    providers: z
      .record(z.string(), MutableDaemonProviderConfigSchema.partial().passthrough())
      .optional(),
    removeProviders: z.array(z.string().min(1)).optional(),
    tools: z.object({ groups: MutableDaemonToolGroupsSchema.optional() }).optional(),
    metadataGeneration: MutableMetadataGenerationConfigPatchSchema.optional(),
    autorun: z.object({ enabled: z.boolean().optional() }).passthrough().optional(),
    sessionSharing: z.object({ enabled: z.boolean().optional() }).passthrough().optional(),
    // Explicit optional fields (NOT relaySchema.partial()): an omitted field must stay
    // untouched so a `{ relay: { enabled } }` patch never rewrites endpoint/useTls.
    relay: z
      .object({
        enabled: z.boolean().optional(),
        endpoint: z.string().min(1).optional(),
        useTls: z.boolean().optional(),
        requireProtectedSecurity: z.boolean().optional(),
      })
      .passthrough()
      .optional(),
    autoArchiveAfterMerge: z.boolean().optional(),
    enableTerminalAgentHooks: z.boolean().optional(),
    idleRuntimeCleanup: z.boolean().optional(),
    stopDetachedOnStop: z.boolean().optional(),
    resumeOnStartup: z.boolean().optional(),
    resumePrompt: z.string().optional(),
    appendSystemPrompt: z.string().optional(),
    operatorContext: z.string().optional(),
    agentFailover: AgentFailoverConfigSchema.optional(),
    agentAutoRollover: AgentAutoRolloverConfigSchema.optional(),
    crossProviderChildren: CrossProviderChildrenConfigSchema.optional(),
    jira: z.object({ hideProviderConnectors: z.boolean().optional() }).optional(),
    terminalProfiles: z.array(TerminalProfileSchema).optional(),
    agentProfiles: z.array(AgentProfileSchema).optional(),
    orchestration: OrchestrationConfigPatchSchema.optional(),
    builtinPlugins: BuiltinPluginConfigSchema.optional(),
    usage: z.object({ enabled: z.boolean() }).optional(),
    pluginsEnabled: z.boolean().optional(),
    plugins: z.record(PluginIdSchema, PluginSourceSchema).optional(),
    // Delete plugin entries by id (the `plugins` record is deep-merged, so a
    // key can't be removed by omission — mirror removeProviders). See ADR-0014.
    removePlugins: z.array(PluginIdSchema).optional(),
    features: SpeechSettingsPatchSchema.optional(),
  })
  .partial()
  .strip();

export type MutableDaemonConfig = z.infer<typeof MutableDaemonConfigSchema>;

export type MutableDaemonConfigPatch = z.infer<typeof MutableDaemonConfigPatchSchema>;
import type { AgentMetric } from "./agent-types.js";

export const AgentStatusSchema = z.enum(AGENT_LIFECYCLE_STATUSES);

const AgentModeSchema: z.ZodType<AgentMode> = z.object({
  id: z.string(),
  label: z.string(),
  description: z.string().optional(),
  icon: z.string().optional(),
  colorTier: z.string().optional(),
  isUnattended: z.boolean().optional(),
});

const ProviderStatusSchema: z.ZodType<ProviderStatus> = z.enum([
  "ready",
  "loading",
  "error",
  "unavailable",
]);

const AgentSelectOptionSchema = z.object({
  id: z.string(),
  label: z.string(),
  description: z.string().optional(),
  isDefault: z.boolean().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const AgentProviderNoticeSchema: z.ZodType<AgentProviderNotice> = z.discriminatedUnion("type", [
  z.object({ type: z.literal("info"), message: z.string() }),
  z.object({ type: z.literal("warning"), message: z.string() }),
  z.object({ type: z.literal("error"), message: z.string() }),
]);

export const AgentFeatureToggleSchema = z.object({
  type: z.literal("toggle"),
  id: z.string(),
  label: z.string(),
  description: z.string().optional(),
  tooltip: z.string().optional(),
  icon: z.string().optional(),
  value: z.boolean(),
});

export const AgentFeatureSelectSchema = z.object({
  type: z.literal("select"),
  id: z.string(),
  label: z.string(),
  description: z.string().optional(),
  tooltip: z.string().optional(),
  icon: z.string().optional(),
  desktopTrigger: z.enum(["icon", "label"]).optional(),
  value: z.string().nullable(),
  options: z.array(AgentSelectOptionSchema),
});

export const AgentFeatureSchema = z.discriminatedUnion("type", [
  AgentFeatureToggleSchema,
  AgentFeatureSelectSchema,
]);

export const AgentOptionChoiceSchema = z.object({
  value: z.string(),
  label: z.string(),
  description: z.string().optional(),
});

export const AgentOptionToggleControlSchema = z.object({
  type: z.literal("toggle"),
  key: z.string(),
  label: z.string(),
  description: z.string().optional(),
  tooltip: z.string().optional(),
  icon: z.string().optional(),
  defaultValue: z.boolean().optional(),
});

export const AgentOptionSelectControlSchema = z.object({
  type: z.literal("select"),
  key: z.string(),
  label: z.string(),
  description: z.string().optional(),
  tooltip: z.string().optional(),
  icon: z.string().optional(),
  desktopTrigger: z.enum(["icon", "label"]).optional(),
  defaultValue: z.string().optional(),
  choices: z.array(AgentOptionChoiceSchema),
});

export const AgentOptionControlSchema = z.discriminatedUnion("type", [
  AgentOptionToggleControlSchema,
  AgentOptionSelectControlSchema,
]);

const AgentModelDefinitionSchema: z.ZodType<AgentModelDefinition> = z.object({
  aliases: z.array(z.string()).optional(),
  isSelectable: z.boolean().optional(),
  provider: AgentProviderSchema,
  id: z.string(),
  label: z.string(),
  description: z.string().optional(),
  isDefault: z.boolean().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  contextWindowMaxTokens: z.number().optional(),
  thinkingOptions: z.array(AgentSelectOptionSchema).optional(),
  defaultThinkingOptionId: z.string().optional(),
  legacy: z.boolean().optional(),
});

export const ProviderSnapshotEntrySchema = z.object({
  provider: AgentProviderSchema,
  status: ProviderStatusSchema,
  enabled: z.boolean().optional().default(true),
  source: z.enum(["builtin", "custom"]).optional(),
  error: z.string().optional(),
  models: z.array(AgentModelDefinitionSchema).optional(),
  modes: z.array(AgentModeSchema).optional(),
  fetchedAt: z.string().optional(),
  label: z.string().optional(),
  description: z.string().optional(),
  iconSvg: z.string().optional(),
  docsUrl: z.string().optional(),
  defaultModeId: z.string().nullable().optional(),
  launchWrap: z.boolean().optional(),
  shownModels: z.array(z.string()).optional(),
});

const AgentCapabilityFlagsSchema: z.ZodType<AgentCapabilityFlags> = z
  .object({
    supportsStreaming: z.boolean(),
    supportsSessionPersistence: z.boolean(),
    supportsSessionListing: z.boolean().optional(),
    supportsDynamicModes: z.boolean(),
    supportsMcpServers: z.boolean(),
    supportsReasoningStream: z.boolean(),
    supportsToolInvocations: z.boolean(),
    // COMPAT(rewind): added in v0.1.X, drop when floor >= v0.1.X.
    supportsRewindConversation: z.boolean().optional().default(false),
    // COMPAT(rewind): added in v0.1.X, drop when floor >= v0.1.X.
    supportsRewindFiles: z.boolean().optional().default(false),
    // COMPAT(rewind): added in v0.1.X, drop when floor >= v0.1.X.
    supportsRewindBoth: z.boolean().optional().default(false),
  })
  .catchall(z.boolean());

const AgentUsageSchema: z.ZodType<AgentUsage> = z.object({
  inputTokens: z.number().optional(),
  cachedInputTokens: z.number().optional(),
  outputTokens: z.number().optional(),
  totalCostUsd: z.number().optional(),
  contextWindowMaxTokens: z.number().optional(),
  contextWindowUsedTokens: z.number().optional(),
});

const AgentUsageTotalsSchema: z.ZodType<AgentUsageTotals> = z.object({
  inputTokens: z.number(),
  cachedInputTokens: z.number(),
  outputTokens: z.number(),
  totalCostUsd: z.number(),
  turns: z.number(),
});

export const AgentMetricSchema: z.ZodType<AgentMetric> = z.object({
  label: z.string(),
  value: z.string(),
  tone: z.enum(["default", "ok", "warning", "danger"]).optional(),
});

const McpStdioServerConfigSchema = z.object({
  type: z.literal("stdio"),
  command: z.string(),
  args: z.array(z.string()).optional(),
  env: z.record(z.string(), z.string()).optional(),
  alwaysLoad: z.boolean().optional(),
});

const McpHttpServerConfigSchema = z.object({
  type: z.literal("http"),
  url: z.string(),
  headers: z.record(z.string(), z.string()).optional(),
  alwaysLoad: z.boolean().optional(),
});

const McpSseServerConfigSchema = z.object({
  type: z.literal("sse"),
  url: z.string(),
  headers: z.record(z.string(), z.string()).optional(),
  alwaysLoad: z.boolean().optional(),
});

const McpServerConfigSchema = z.discriminatedUnion("type", [
  McpStdioServerConfigSchema,
  McpHttpServerConfigSchema,
  McpSseServerConfigSchema,
]);

const ProviderOptionsSchema = z.record(z.string(), z.unknown());

export type ProviderOptions = z.infer<typeof ProviderOptionsSchema>;

const McpToolRefSchema = z.object({
  kind: z.literal("mcp"),
  server: z.string().trim().min(1),
  tool: z.string().trim().min(1),
});

const ToolPolicySchema = z.object({
  preapproved: z.array(McpToolRefSchema),
});

export type ToolPolicy = z.infer<typeof ToolPolicySchema>;

const AgentSessionConfigSchema = z.object({
  provider: AgentProviderSchema,
  cwd: z.string(),
  modeId: z.string().optional(),
  model: z.string().optional(),
  thinkingOptionId: z.string().optional(),
  featureValues: z.record(z.string(), z.unknown()).optional(),
  title: z.string().trim().min(1).max(MAX_EXPLICIT_AGENT_TITLE_CHARS).optional().nullable(),
  approvalPolicy: z.string().optional(),
  sandboxMode: z.string().optional(),
  networkAccess: z.boolean().optional(),
  webSearch: z.boolean().optional(),
  extra: z
    .object({
      codex: z.record(z.string(), z.unknown()).optional(),
      claude: z.record(z.string(), z.unknown()).optional(),
    })
    .partial()
    .optional(),
  // Upstream v0.7.2: provider-specific create-time options and MCP tool policy.
  providerOptions: ProviderOptionsSchema.optional(),
  toolPolicy: ToolPolicySchema.optional(),
  systemPrompt: z.string().optional(),
  mcpServers: z.record(z.string(), McpServerConfigSchema).optional(),
});

const AgentPermissionUpdateSchema = z.record(z.string(), z.unknown());

const AgentPermissionActionSchema = z.object({
  id: z.string(),
  label: z.string(),
  behavior: z.enum(["allow", "deny"]),
  variant: z.enum(["primary", "secondary", "danger"]).optional(),
  intent: z.enum(["implement", "implement_resume", "dismiss"]).optional(),
});

export const AgentPermissionResponseSchema: z.ZodType<AgentPermissionResponse> =
  z.discriminatedUnion("behavior", [
    z.object({
      behavior: z.literal("allow"),
      selectedActionId: z.string().optional(),
      updatedInput: z.record(z.string(), z.unknown()).optional(),
      updatedPermissions: z.array(AgentPermissionUpdateSchema).optional(),
    }),
    z.object({
      behavior: z.literal("deny"),
      selectedActionId: z.string().optional(),
      message: z.string().optional(),
      interrupt: z.boolean().optional(),
    }),
  ]);

export const AgentPermissionRequestPayloadSchema: z.ZodType<AgentPermissionRequest, unknown> =
  z.object({
    id: z.string(),
    provider: AgentProviderSchema,
    name: z.string(),
    kind: z.enum(["tool", "plan", "question", "mode", "other"]),
    title: z.string().optional(),
    description: z.string().optional(),
    input: z.record(z.string(), z.unknown()).optional(),
    detail: z.lazy(() => ToolCallDetailPayloadSchema).optional(),
    suggestions: z.array(AgentPermissionUpdateSchema).optional(),
    actions: z.array(AgentPermissionActionSchema).optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  });

const UnknownValueSchema = z.union([
  z.null(),
  z.boolean(),
  z.number(),
  z.string(),
  z.array(z.unknown()),
  z.object({}).passthrough(),
]);

const NonNullUnknownSchema = z.union([
  z.boolean(),
  z.number(),
  z.string(),
  z.array(z.unknown()),
  z.object({}).passthrough(),
]);

const WorktreeSetupCommandSnapshotSchema = z.object({
  index: z.number().int().positive(),
  command: z.string(),
  cwd: z.string(),
  log: z.string().optional().default(""),
  status: z.enum(["running", "completed", "failed"]),
  exitCode: z.number().nullable(),
  durationMs: z.number().nonnegative().optional(),
});

const WorktreeSetupDetailPayloadSchema = z.object({
  type: z.literal("worktree_setup"),
  worktreePath: z.string(),
  branchName: z.string(),
  log: z.string(),
  commands: z.array(WorktreeSetupCommandSnapshotSchema),
  truncated: z.boolean().optional(),
});

const ToolCallDetailPayloadSchema: z.ZodType<ToolCallDetail, unknown> = z.discriminatedUnion(
  "type",
  [
    WorktreeSetupDetailPayloadSchema,
    z.object({
      type: z.literal("shell"),
      command: z.string(),
      cwd: z.string().optional(),
      output: z.string().optional(),
      exitCode: z.number().nullable().optional(),
    }),
    z.object({
      type: z.literal("read"),
      filePath: z.string(),
      content: z.string().optional(),
      offset: z.number().optional(),
      limit: z.number().optional(),
    }),
    z.object({
      type: z.literal("edit"),
      filePath: z.string(),
      oldString: z.string().optional(),
      newString: z.string().optional(),
      unifiedDiff: z.string().optional(),
    }),
    z.object({
      type: z.literal("write"),
      filePath: z.string(),
      content: z.string().optional(),
    }),
    z.object({
      type: z.literal("search"),
      query: z.string(),
      toolName: z.enum(["search", "grep", "glob", "web_search"]).optional(),
      content: z.string().optional(),
      filePaths: z.array(z.string()).optional(),
      webResults: z
        .array(
          z.object({
            title: z.string(),
            url: z.string(),
          }),
        )
        .optional(),
      annotations: z.array(z.string()).optional(),
      numFiles: z.number().optional(),
      numMatches: z.number().optional(),
      durationMs: z.number().optional(),
      durationSeconds: z.number().optional(),
      truncated: z.boolean().optional(),
      mode: z.enum(["content", "files_with_matches", "count"]).optional(),
    }),
    z.object({
      type: z.literal("fetch"),
      url: z.string(),
      prompt: z.string().optional(),
      result: z.string().optional(),
      code: z.number().optional(),
      codeText: z.string().optional(),
      bytes: z.number().optional(),
      durationMs: z.number().optional(),
    }),
    z.object({
      type: z.literal("sub_agent"),
      subAgentType: z.string().optional(),
      description: z.string().optional(),
      childSessionId: z.string().optional(),
      // COMPAT(subagent-log): added in v0.14.1, remove after 2027-04-30. A sub-agent card is a
      // launch marker; apps before v0.14.1 required `log`, so daemons still send it empty.
      log: z.string().optional(),
      // Compat cruft for clients <= 0.1.65-beta.3 that required this field. Producers still
      // emit `[]`; nothing reads it. Drop the field (and the `[]` emissions) once those
      // clients are no longer in the field.
      actions: z
        .array(
          z.object({
            index: z.number().int().positive(),
            toolName: z.string(),
            summary: z.string().optional(),
          }),
        )
        .optional(),
    }),
    z.object({
      type: z.literal("plain_text"),
      label: z.string().optional(),
      text: z.string().optional(),
      icon: z.enum(TOOL_CALL_ICON_NAMES).optional(),
    }),
    z.object({
      type: z.literal("plan"),
      text: z.string(),
    }),
    z.object({
      type: z.literal("unknown"),
      input: UnknownValueSchema,
      output: UnknownValueSchema,
    }),
  ],
);

const ToolCallBasePayloadSchema = z.object({
  agentMessage: AgentMessageSchema.optional(),
  type: z.literal("tool_call"),
  callId: z.string(),
  name: z.string(),
  detail: ToolCallDetailPayloadSchema,
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const ToolCallRunningPayloadSchema = ToolCallBasePayloadSchema.extend({
  status: z.literal("running"),
  error: z.null(),
});

const ToolCallCompletedPayloadSchema = ToolCallBasePayloadSchema.extend({
  status: z.literal("completed"),
  error: z.null(),
});

const ToolCallFailedPayloadSchema = ToolCallBasePayloadSchema.extend({
  status: z.literal("failed"),
  error: NonNullUnknownSchema,
});

const ToolCallCanceledPayloadSchema = ToolCallBasePayloadSchema.extend({
  status: z.literal("canceled"),
  error: z.null(),
});

const ToolCallTimelineItemPayloadSchema: z.ZodType<ToolCallTimelineItem, unknown> =
  z.discriminatedUnion("status", [
    ToolCallRunningPayloadSchema,
    ToolCallCompletedPayloadSchema,
    ToolCallFailedPayloadSchema,
    ToolCallCanceledPayloadSchema,
  ]);

export const UploadedImageSchema = z.object({
  id: z.string(),
  fileName: z.string(),
  mimeType: z.string(),
  size: z.number().int().nonnegative(),
  path: z.string(),
});

// zod-aot 0.20.4 miscompiles this as a nested discriminated union by omitting
// the inner tool_call branch from the generated outer dispatch.
export const AgentTimelineItemPayloadSchema: z.ZodType<AgentTimelineItem, unknown> = z.union([
  z.object({
    type: z.literal("user_message"),
    text: z.string(),
    messageId: z.string().optional(),
    clientMessageId: z.string().optional(),
    images: z.array(UploadedImageSchema).optional(),
  }),
  z.object({
    type: z.literal("assistant_message"),
    text: z.string(),
    messageId: z.string().optional(),
  }),
  z.object({
    type: z.literal("reasoning"),
    text: z.string(),
  }),
  z.object({
    type: z.literal("plugin"),
    id: z.string(),
    pluginId: z.string(),
    kind: z.string(),
    version: z.number().int().positive(),
    // The transport already parsed JSON. zod-aot miscompiles recursive z.json object values.
    data: z.unknown() as z.ZodType<JsonValue>,
  }),
  z.object({
    type: z.literal("notification"),
    level: z.enum(["info", "warning", "error"]),
    message: z.string(),
    providerSwitch: z
      .object({
        fromProvider: z.string(),
        toProvider: z.string(),
        model: z.string().nullable(),
        reason: z.string(),
        mode: z.string(),
        handoffId: z.string().nullable(),
      })
      .optional(),
    usageLimit: z
      .object({
        provider: z.string(),
        failover: z.string(),
        suggestion: z.object({ provider: z.string(), model: z.string().nullable() }).nullable(),
      })
      .optional(),
    autoRollover: AutoRolloverNoticeSchema.optional(),
    contextCompaction: z
      .object({
        id: z.string(),
        provider: z.string(),
        trigger: z.string().nullable(),
        preTokens: z.number().nullable(),
        postTokens: z.number().nullable(),
        inferred: z.boolean(),
      })
      .optional(),
    regrounding: z
      .object({
        id: z.string(),
        compactionId: z.string().nullable(),
        estimatedTokens: z.number(),
      })
      .optional(),
  }),
  ToolCallTimelineItemPayloadSchema,
  z.object({
    type: z.literal("todo"),
    items: z.array(
      z.object({
        text: z.string(),
        completed: z.boolean(),
        // Added after v0.9.47 (spec 31.5, ADR-0031). Optional: older daemons and providers
        // without these facts (generic ACP) omit them; old clients strip them.
        id: z.string().optional(),
        status: z.enum(["pending", "in_progress", "completed"]).optional(),
        activeForm: z.string().optional(),
      }),
    ),
  }),
  z.object({
    type: z.literal("error"),
    message: z.string(),
  }),
  z.object({
    type: z.literal("compaction"),
    status: z.enum(["loading", "completed"]),
    trigger: z.enum(["auto", "manual"]).optional(),
    preTokens: z.number().optional(),
  }),
]);

// Reasons of an attention event. "failover" (spec 40 §4, spec 49 §5) goes only to clients that
// advertise CLIENT_CAPS.attentionFailover; the daemon sends "error" to the rest. The agent
// snapshot's attentionReason keeps the closed three-value enum.
export const AgentAttentionReasonSchema = z.enum(["finished", "error", "permission", "failover"]);

export const AgentStreamEventPayloadSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("thread_started"),
    sessionId: z.string(),
    provider: AgentProviderSchema,
  }),
  z.object({
    type: z.literal("turn_started"),
    provider: AgentProviderSchema,
    turnId: z.string().optional(),
  }),
  z.object({
    type: z.literal("turn_completed"),
    provider: AgentProviderSchema,
    turnId: z.string().optional(),
    usage: AgentUsageSchema.optional(),
    metrics: z.array(AgentMetricSchema).optional(),
  }),
  z.object({
    type: z.literal("turn_failed"),
    provider: AgentProviderSchema,
    turnId: z.string().optional(),
    error: z.string(),
    code: z.string().optional(),
    diagnostic: z.string().optional(),
  }),
  z.object({
    type: z.literal("turn_canceled"),
    provider: AgentProviderSchema,
    turnId: z.string().optional(),
    reason: z.string(),
  }),
  z.object({
    type: z.literal("timeline"),
    provider: AgentProviderSchema,
    item: AgentTimelineItemPayloadSchema,
    // Added after v0.9.47 (spec 31.5, ADR-0031). Optional: providers that do not identify
    // turns omit it; old clients strip it.
    turnId: z.string().optional(),
  }),
  z.object({
    type: z.literal("permission_requested"),
    provider: AgentProviderSchema,
    request: AgentPermissionRequestPayloadSchema,
  }),
  z.object({
    type: z.literal("permission_resolved"),
    provider: AgentProviderSchema,
    requestId: z.string(),
    resolution: AgentPermissionResponseSchema,
    expired: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("attention_required"),
    provider: AgentProviderSchema,
    reason: AgentAttentionReasonSchema,
    timestamp: z.string(),
    shouldNotify: z.boolean(),
    notification: z
      .object({
        title: z.string(),
        body: z.string(),
        data: z.object({
          serverId: z.string(),
          workspaceId: z.string().optional(),
          agentId: z.string(),
          reason: AgentAttentionReasonSchema,
        }),
      })
      .optional(),
  }),
]);

const AgentPersistenceHandleSchema: z.ZodType<AgentPersistenceHandle | null> = z
  .object({
    provider: AgentProviderSchema,
    sessionId: z.string(),
    nativeHandle: z.string().optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  })
  .nullable();

const AgentRuntimeInfoSchema: z.ZodType<AgentRuntimeInfo> = z.object({
  provider: AgentProviderSchema,
  sessionId: z.string().nullable(),
  model: z.string().nullable().optional(),
  thinkingOptionId: z.string().nullable().optional(),
  modeId: z.string().nullable().optional(),
  extra: z.record(z.string(), z.unknown()).optional(),
});

const AgentActiveTurnPayloadSchema = z.object({
  turnId: z.string(),
  startedAt: z.string().nullable(),
});

export const AgentBackgroundWorkSummarySchema = z.object({
  count: z.number().int().nonnegative(),
  /** Defaults to the total count when omitted. */
  runningCount: z.number().int().nonnegative().optional(),
});

export type AgentBackgroundWorkSummary = z.infer<typeof AgentBackgroundWorkSummarySchema>;

export const AgentSnapshotPayloadSchema = z.object({
  internal: z.boolean().optional(),
  id: z.string(),
  provider: AgentProviderSchema,
  cwd: z.string(),
  workspaceId: z.string().optional(),
  model: z.string().nullable(),
  // COMPAT(featureValues): added in v0.15.0, remove after 2027-05-01. Built from controls + options.
  features: z.array(AgentFeatureSchema).optional(),
  /** Effective provider options: `config.json` defaults deep-merged with the agent's own. */
  options: ProviderOptionsSchema.optional(),
  controls: z.array(AgentOptionControlSchema).optional(),
  thinkingOptionId: z.string().nullable().optional(),
  effectiveThinkingOptionId: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  lastUserMessageAt: z.string().nullable(),
  status: AgentStatusSchema,
  backgroundWork: AgentBackgroundWorkSummarySchema.optional(),
  // ADR-0073: the progress board's done/total for the tracker pill. Absent from older daemons.
  progress: AgentProgressSummarySchema.optional(),
  activeTurn: AgentActiveTurnPayloadSchema.nullable().optional(),
  capabilities: AgentCapabilityFlagsSchema,
  currentModeId: z.string().nullable(),
  availableModes: z.array(AgentModeSchema),
  pendingPermissions: z.array(AgentPermissionRequestPayloadSchema),
  persistence: AgentPersistenceHandleSchema.nullable(),
  runtimeInfo: AgentRuntimeInfoSchema.optional(),
  lastUsage: AgentUsageSchema.optional(),
  usageTotals: AgentUsageTotalsSchema.optional(),
  usageScopeKey: z.string().optional(),
  sessionMetrics: z.array(AgentMetricSchema).optional(),
  lastError: z.string().optional(),
  title: z.string().nullable(),
  labels: z.record(z.string(), z.string()).default({}),
  metadata: EntityMetadataSchema.optional(),
  requiresAttention: z.boolean().optional(),
  attentionReason: z.enum(["finished", "error", "permission"]).nullable().optional(),
  attentionTimestamp: z.string().nullable().optional(),
  archivedAt: z.string().nullable().optional(),
  providerUnavailable: z.boolean().optional(),
  background: z.boolean().optional(),
});

export type AgentSnapshotPayload = z.infer<typeof AgentSnapshotPayloadSchema>;

export const AgentListItemPayloadSchema = z.object({
  id: z.string(),
  shortId: z.string(),
  title: z.string().nullable(),
  provider: AgentProviderSchema,
  model: z.string().nullable(),
  thinkingOptionId: z.string().nullable().optional(),
  effectiveThinkingOptionId: z.string().nullable().optional(),
  status: AgentStatusSchema,
  backgroundWork: AgentBackgroundWorkSummarySchema.optional(),
  // ADR-0073: the progress board's done/total for the tracker pill. Absent from older daemons.
  progress: AgentProgressSummarySchema.optional(),
  cwd: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  lastUserMessageAt: z.string().nullable(),
  archivedAt: z.string().nullable().optional(),
  requiresAttention: z.boolean().optional(),
  attentionReason: z.enum(["finished", "error", "permission"]).nullable().optional(),
  attentionTimestamp: z.string().nullable().optional(),
  labels: z.record(z.string(), z.string()).default({}),
  providerUnavailable: z.boolean().optional(),
});

export type AgentListItemPayload = z.infer<typeof AgentListItemPayloadSchema>;

export type AgentStreamEventPayload = z.infer<typeof AgentStreamEventPayloadSchema>;

export const RecentProviderSessionDescriptorPayloadSchema = z.object({
  providerId: z.string(),
  providerLabel: z.string(),
  providerHandleId: z.string(),
  cwd: z.string(),
  title: z.string().nullable(),
  firstPromptPreview: z.string().nullable(),
  lastPromptPreview: z.string().nullable(),
  lastActivityAt: z.string(),
});

export type RecentProviderSessionDescriptorPayload = z.infer<
  typeof RecentProviderSessionDescriptorPayloadSchema
>;

// ============================================================================
// Session Inbound Messages (Session receives these)
// ============================================================================

export const VoiceAudioChunkMessageSchema = z.object({
  type: z.literal("voice_audio_chunk"),
  audio: z.string(), // base64 encoded
  format: z.string(),
  isLast: z.boolean(),
});

export const AbortRequestMessageSchema = z.object({
  type: z.literal("abort_request"),
});

export const AudioPlayedMessageSchema = z.object({
  type: z.literal("audio_played"),
  id: z.string(),
});

const AgentDirectoryFilterSchema = z.object({
  includeBackground: z.boolean().optional(),
  labels: z.record(z.string(), z.string()).optional(),
  projectKeys: z.array(z.string()).optional(),
  statuses: z.array(AgentStatusSchema).optional(),
  includeArchived: z.boolean().optional(),
  requiresAttention: z.boolean().optional(),
  thinkingOptionId: z.string().nullable().optional(),
  // COMPAT(archivedAgentsFilter): added in v0.14.1, remove gate after 2027-06-08.
  // Only agents of this workspace. Without it a history request spans every workspace.
  workspaceId: z.string().optional(),
  // COMPAT(archivedAgentsFilter): added in v0.14.1, remove gate after 2027-06-08.
  // Only agents with an `archivedAt`, so a host without the field would answer with its
  // active agents too — clients gate the archived-agents list on the matching feature flag.
  archivedOnly: z.boolean().optional(),
  // COMPAT(archivedAgentsFilter): added in v0.14.1, remove gate after 2027-06-08.
  // Drops agents whose labels address a parent: subagents archive with their parent.
  excludeSubagents: z.boolean().optional(),
});

export const DeleteAgentRequestMessageSchema = z.object({
  type: z.literal("delete_agent_request"),
  agentId: z.string(),
  requestId: z.string(),
});

export const ArchiveAgentRequestMessageSchema = z.object({
  type: z.literal("archive_agent_request"),
  agentId: z.string(),
  requestId: z.string(),
});

export const CloseItemsRequestMessageSchema = z.object({
  type: z.literal("close_items_request"),
  agentIds: z.array(z.string()).default([]),
  terminalIds: z.array(z.string()).default([]),
  requestId: z.string(),
});

export const UpdateAgentRequestMessageSchema = z.object({
  type: z.literal("update_agent_request"),
  agentId: z.string(),
  name: z.string().optional(),
  labels: z.record(z.string(), z.string()).optional(),
  requestId: z.string(),
});

// The daemon accepts only image bytes chosen or acquired by the client. It must
// never fetch a user-provided URL on the host's network.
export const ProjectIconSourceSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("automatic") }),
  z.object({ type: z.literal("upload"), data: z.string() }),
]);

export const ProjectRenameRequestSchema = z.object({
  type: z.literal("project.rename.request"),
  projectId: z.string(),
  // Null or empty string clears the override and reverts to the derived name.
  customName: z.string().nullable(),
  requestId: z.string(),
});

export const ProjectIconSetRequestSchema = z.object({
  type: z.literal("project.icon.set.request"),
  projectId: z.string(),
  source: ProjectIconSourceSchema,
  requestId: z.string(),
});

export const ProjectRemoveRequestSchema = z.object({
  type: z.literal("project.remove.request"),
  projectId: z.string(),
  requestId: z.string(),
});

export const WorkspaceTitleSetRequestSchema = z.object({
  type: z.literal("workspace.title.set.request"),
  workspaceId: z.string(),
  // Null or empty string clears the title and reverts to the derived name.
  title: z.string().nullable(),
  requestId: z.string(),
});

export const AgentMetadataUpdateRequestSchema = z.object({
  type: z.literal("agent.metadata.update.request"),
  agentId: z.string(),
  // Top-level keys replace; null removes the key.
  patch: EntityMetadataSchema,
  requestId: z.string(),
});

export const WorkspaceMetadataUpdateRequestSchema = z.object({
  type: z.literal("workspace.metadata.update.request"),
  workspaceId: z.string(),
  // Top-level keys replace; null removes the key.
  patch: EntityMetadataSchema,
  requestId: z.string(),
});

export const WorkspacePinSetRequestSchema = z.object({
  type: z.literal("workspace.pin.set.request"),
  workspaceId: z.string(),
  pinned: z.boolean(),
  requestId: z.string(),
});

export const WorkspaceBaseBranchSetRequestSchema = z.object({
  type: z.literal("workspace.base_branch.set.request"),
  workspaceId: z.string(),
  baseRef: z.string(),
  requestId: z.string(),
});

export const WorkspaceRecoveryInspectRequestSchema = z.object({
  type: z.literal("workspace.recovery.inspect.request"),
  workspaceId: z.string(),
  requestId: z.string(),
});

export const WorkspaceRecoveryRestoreRequestSchema = z.object({
  type: z.literal("workspace.recovery.restore.request"),
  workspaceId: z.string(),
  requestId: z.string(),
});

// Undoes the latest archive of a workspace: cancels it if it is still running, otherwise
// restores the workspace, then unarchives the agents that archive took down.
export const WorkspaceArchiveUndoRequestSchema = z.object({
  type: z.literal("workspace.archive.undo.request"),
  workspaceId: z.string(),
  requestId: z.string(),
});

export const SetVoiceModeMessageSchema = z.object({
  type: z.literal("set_voice_mode"),
  enabled: z.boolean(),
  agentId: z.string().optional(),
  requestId: z.string().optional(),
});

export const GitHubPrAttachmentSchema = z.object({
  type: z.literal("github_pr"),
  mimeType: z.literal("application/github-pr"),
  number: z.number().int().positive(),
  title: z.string(),
  url: z.string(),
  body: z.string().nullable().optional(),
  baseRefName: z.string().nullable().optional(),
  headRefName: z.string().nullable().optional(),
});

export const ForgeChangeRequestAttachmentSchema = z.object({
  type: z.literal("forge_change_request"),
  mimeType: z.literal("application/jagentdesk-forge-change-request"),
  forge: z.string().optional().default("github"),
  number: z.number().int().positive(),
  title: z.string(),
  url: z.string(),
  body: z.string().nullable().optional(),
  projectPath: z.string().optional(),
  baseRefName: z.string().nullable().optional(),
  headRefName: z.string().nullable().optional(),
});

export const GitHubIssueAttachmentSchema = z.object({
  type: z.literal("github_issue"),
  mimeType: z.literal("application/github-issue"),
  number: z.number().int().positive(),
  title: z.string(),
  url: z.string(),
  body: z.string().nullable().optional(),
});

export const ForgeIssueAttachmentSchema = z.object({
  type: z.literal("forge_issue"),
  mimeType: z.literal("application/jagentdesk-forge-issue"),
  forge: z.string().optional().default("github"),
  number: z.number().int().positive(),
  title: z.string(),
  url: z.string(),
  body: z.string().nullable().optional(),
  projectPath: z.string().optional(),
});

// A Jira issue attached to a prompt (spec 29.4). `body` is the issue rendered as Markdown by the
// daemon (description, acceptance criteria, text attachments), so the agent never sees raw ADF.
export const JiraIssueAttachmentSchema = z.object({
  type: z.literal("jira_issue"),
  mimeType: z.literal("application/jagentdesk-jira-issue"),
  connectionId: z.string(),
  key: z.string(),
  summary: z.string(),
  url: z.string(),
  body: z.string().nullable().optional(),
});

// Where a plugin-sourced text attachment came from (e.g. an issue in a tracker), so the UI can
// show and link the original resource.
export const ExternalResourceAttachmentMetadataSchema = z.object({
  provider: z.string(),
  providerLabel: z.string(),
  resourceType: z.string(),
  id: z.string(),
  identifier: z.string(),
  title: z.string(),
  url: z.string(),
});

export const TextAttachmentSchema = z
  .object({
    type: z.literal("text"),
    mimeType: z.literal("text/plain"),
    contextKind: z.string().optional(),
    title: z.string().nullable().optional(),
    text: z.string(),
    externalResource: ExternalResourceAttachmentMetadataSchema.optional(),
  })
  .transform(({ contextKind, ...attachment }) => ({
    ...attachment,
    ...(contextKind === "chat_history" ? { contextKind } : {}),
  }));

export const ReviewAttachmentContextLineSchema = z.object({
  oldLineNumber: z.number().int().positive().nullable(),
  newLineNumber: z.number().int().positive().nullable(),
  type: z.enum(["add", "remove", "context"]),
  content: z.string(),
});

export const ReviewAttachmentCommentSchema = z.object({
  filePath: z.string(),
  side: z.enum(["old", "new"]),
  lineNumber: z.number().int().positive(),
  body: z.string(),
  context: z.object({
    hunkHeader: z.string(),
    targetLine: ReviewAttachmentContextLineSchema,
    lines: z.array(ReviewAttachmentContextLineSchema),
  }),
});

export const ReviewAttachmentSchema = z.object({
  type: z.literal("review"),
  mimeType: z.literal("application/jagentdesk-review"),
  cwd: z.string(),
  mode: z.enum(["uncommitted", "base", "all"]),
  baseRef: z.string().nullable().optional(),
  comments: z.array(ReviewAttachmentCommentSchema),
});

export const UploadedFileAttachmentSchema = z.object({
  type: z.literal("uploaded_file"),
  id: z.string(),
  fileName: z.string(),
  mimeType: z.string(),
  size: z.number().int().nonnegative(),
  path: z.string(),
  role: z.literal("image").optional(),
});

export const AgentAttachmentSchema = z.discriminatedUnion("type", [
  ForgeChangeRequestAttachmentSchema,
  ForgeIssueAttachmentSchema,
  JiraIssueAttachmentSchema,
  GitHubPrAttachmentSchema,
  GitHubIssueAttachmentSchema,
  TextAttachmentSchema,
  ReviewAttachmentSchema,
  UploadedFileAttachmentSchema,
]);

function normalizeAgentAttachments(input: unknown): AgentAttachment[] {
  if (!Array.isArray(input)) {
    return [];
  }
  const normalized: AgentAttachment[] = [];
  for (const item of input) {
    const parsed = AgentAttachmentSchema.safeParse(item);
    if (parsed.success) {
      normalized.push(parsed.data);
    }
  }
  return normalized;
}

const AgentAttachmentsSchema = z.unknown().transform(normalizeAgentAttachments).optional();

export const ChangeRequestCheckoutSourceSchema = z.object({
  kind: z.literal("change_request"),
  forge: z.string().optional(),
  number: z.number().int().positive(),
  projectPath: z.string().optional(),
});

const ImageAttachmentSchema = z.object({
  data: z.string(), // base64 encoded image
  mimeType: z.string(), // e.g., "image/jpeg", "image/png"
});

/**
 * How to treat a message sent while the agent is mid-turn.
 * - "interrupt": cancel the running turn and start a new one with this message.
 * - "steer": inject this message into the *running* turn without cancelling it,
 *   falling back to "interrupt" when the provider/turn can't be steered.
 * Absent ⇒ server treats as "interrupt" (backward compatible). See ADR-0013.
 */
export const ActiveTurnBehaviorSchema = z.enum(["interrupt", "steer"]);

export type ActiveTurnBehavior = z.infer<typeof ActiveTurnBehaviorSchema>;

/** Any sender may also queue: wait until the recipient's running turn ends. */
export const AgentActiveTurnBehaviorSchema = z.enum(["interrupt", "steer", "queue"]);

export type AgentActiveTurnBehavior = z.infer<typeof AgentActiveTurnBehaviorSchema>;

/** The provider a queued message moves its agent to, with the settings chosen for it. */
export const QueuedProviderSwitchSchema = z.object({
  provider: AgentProviderSchema,
  model: z.string().nullable().optional(),
  modeId: z.string().nullable().optional(),
  thinkingOptionId: z.string().nullable().optional(),
  providerOptions: z.record(z.string(), z.unknown()).optional(),
});
export type QueuedProviderSwitch = z.infer<typeof QueuedProviderSwitchSchema>;

export const SendAgentMessageSchema = z.object({
  type: z.literal("send_agent_message"),
  agentId: z.string(),
  text: z.string(),
  messageId: z.string().optional(), // Client-provided ID for deduplication
  images: z.array(ImageAttachmentSchema).optional(),
  attachments: AgentAttachmentsSchema,
  activeTurnBehavior: ActiveTurnBehaviorSchema.optional(),
  /** Native skills attached to this turn (spec 22.7): the daemon prefixes the provider invocation. */
  skillIds: z.array(z.string()).optional(),
});

// ============================================================================
// Agent RPCs (requestId-correlated)
// ============================================================================

export const FetchAgentsRequestMessageSchema = z.object({
  includeBackground: z.boolean().optional(),
  type: z.literal("fetch_agents_request"),
  requestId: z.string(),
  scope: z.enum(["active"]).optional(),
  filter: AgentDirectoryFilterSchema.optional(),
  sort: z
    .array(
      z.object({
        key: z.enum(["status_priority", "created_at", "updated_at", "title", "archived_at"]),
        direction: z.enum(["asc", "desc"]),
      }),
    )
    .optional(),
  page: z
    .object({
      limit: z.number().int().positive().max(200),
      cursor: z.string().min(1).optional(),
    })
    .optional(),
  subscribe: z
    .object({
      subscriptionId: z.string().optional(),
    })
    .optional(),
});

const WorkspaceStateBucketSchema = z.enum([
  "needs_input",
  "failed",
  "running",
  "attention",
  "done",
]);

export const FetchWorkspacesRequestMessageSchema = z.object({
  includeBackground: z.boolean().optional(),
  type: z.literal("fetch_workspaces_request"),
  requestId: z.string(),
  filter: z
    .object({
      query: z.string().optional(),
      includeBackground: z.boolean().optional(),
      projectId: z.string().optional(),
      // Unused: accepted so older clients still parse, but the server does not filter on it.
      idPrefix: z.string().optional(),
    })
    .optional(),
  sort: z
    .array(
      z.object({
        key: z.enum(["status_priority", "activity_at", "name", "project_id"]),
        direction: z.enum(["asc", "desc"]),
      }),
    )
    .optional(),
  page: z
    .object({
      limit: z.number().int().positive().max(200),
      cursor: z.string().min(1).optional(),
    })
    .optional(),
  subscribe: z
    .object({
      subscriptionId: z.string().optional(),
    })
    .optional(),
});

// COMPAT(directorySync): added upstream in v0.3.x.
const DirectorySyncRequestSchema = z.object({
  generation: z.string().optional(),
  afterSeq: z.number().int().nonnegative().optional(),
});

export const ProjectListRequestMessageSchema = z.object({
  type: z.literal("project.list.request"),
  requestId: z.string(),
  // COMPAT(directorySync): added in v0.3.x, remove optional after 2027-02-12.
  sync: DirectorySyncRequestSchema.optional(),
});

export const ProjectSuggestionsRequestSchema = z.object({
  type: z.literal("project.suggestions.request"),
  requestId: z.string(),
  providers: z.array(z.string()).optional(),
  // ISO timestamp. Sessions older than this are ignored. Defaults to 30 days ago.
  since: z.string().optional(),
  limit: z.number().int().positive().max(100).optional(),
});

export const FetchAgentHistoryRequestMessageSchema = z.object({
  includeBackground: z.boolean().optional(),
  type: z.literal("fetch_agent_history_request"),
  requestId: z.string(),
  filter: AgentDirectoryFilterSchema.optional(),
  // A ranked free-text query over agent title, workspace name, branch, and
  // project name. Present only on history: agent subscriptions filter on
  // structure, not on relevance. Ranking replaces `sort` when it is set.
  search: z.string().optional(),
  sort: z
    .array(
      z.object({
        key: z.enum(["status_priority", "created_at", "updated_at", "title", "archived_at"]),
        direction: z.enum(["asc", "desc"]),
      }),
    )
    .optional(),
  page: z
    .object({
      limit: z.number().int().positive().max(200),
      cursor: z.string().min(1).optional(),
    })
    .optional(),
});

export const FetchRecentProviderSessionsRequestMessageSchema = z.object({
  type: z.literal("fetch_recent_provider_sessions_request"),
  requestId: z.string(),
  cwd: z.string().optional(),
  providers: z.array(z.string()).optional(),
  since: z.string().optional(),
  limit: z.number().int().positive().max(200).optional(),
  query: z.string().optional(),
});

export const FetchAgentRequestMessageSchema = z.object({
  type: z.literal("fetch_agent_request"),
  requestId: z.string(),
  /** Accepts full ID, unique prefix, or exact full title (server resolves). */
  agentId: z.string(),
});

export const SendAgentMessageRequestSchema = z.object({
  type: z.literal("send_agent_message_request"),
  requestId: z.string(),
  /** Accepts full ID, unique prefix, or exact full title (server resolves). */
  agentId: z.string(),
  text: z.string(),
  /** Opaque sender identity for agent-originated prompts (ADR-0029). */
  sourceAgentId: z.string().min(1).optional(),
  sourceAgentServerId: z.string().min(1).optional(),
  /** Title of a sender on another host; the recipient's daemon cannot look it up. */
  sourceAgentTitle: z.string().min(1).optional(),
  sessionMode: z.string().optional(),
  messageId: z.string().optional(), // Client-provided ID for deduplication
  images: z.array(ImageAttachmentSchema).optional(),
  attachments: AgentAttachmentsSchema,
  activeTurnBehavior: AgentActiveTurnBehaviorSchema.optional(),
  /** Native skills attached to this turn (spec 22.7): the daemon prefixes the provider invocation. */
  skillIds: z.array(z.string()).optional(),
});

export const WaitForFinishRequestSchema = z.object({
  type: z.literal("wait_for_finish_request"),
  requestId: z.string(),
  /** Accepts full ID, unique prefix, or exact full title (server resolves). */
  agentId: z.string(),
  timeoutMs: z.number().int().positive().optional(),
});

export const DaemonGetStatusRequestSchema = z.object({
  type: z.literal("daemon.get_status.request"),
  requestId: z.string(),
});

export const DaemonGetPairingOfferRequestSchema = z.object({
  type: z.literal("daemon.get_pairing_offer.request"),
  requestId: z.string(),
  forceRefresh: z.boolean().optional(),
});

export const PairingDeviceRegisterRequestSchema = z.object({
  type: z.literal("pairing.device.register.request"),
  requestId: z.string(),
  daemonPublicKeyB64: z.string().min(1),
  devicePublicKeyB64: z.string().min(1),
  deviceName: z.string().optional(),
  pairingCode: z
    .string()
    .regex(/^\d{6}$/)
    .optional(),
});

/**
 * Unauthenticated metadata sent while a new tailnet device is waiting for
 * the human to enter the desktop's six-digit code. This message is
 * informational only; it never registers or authorizes the device.
 */
export const PairingDeviceIdentifyRequestSchema = z.object({
  type: z.literal("pairing.device.identify.request"),
  requestId: z.string(),
  deviceName: z.string().min(1).max(200).optional(),
  devicePublicKeyB64: z.string().min(1).optional(),
});

/** A trusted desktop declines one unauthenticated tailnet pairing request. */
export const PairingDeviceCancelRequestSchema = z.object({
  type: z.literal("pairing.device.cancel.request"),
  requestId: z.string(),
  targetRequestId: z.string().min(1),
  reason: z.string().trim().min(1).max(200).optional(),
});

export const PairingDeviceRequestedMessageSchema = z.object({
  type: z.literal("pairing.device.requested"),
  payload: z.object({
    requestId: z.string().min(1),
    pairingCode: z.string().regex(/^\d{6}$/),
    expiresAtMs: z.number().int().positive(),
    /** Connection metadata is informational only; it never grants access. */
    deviceName: z.string().min(1).optional(),
    devicePublicKeyB64: z.string().min(1).optional(),
    connectionId: z.string().min(1).optional(),
    remoteAddress: z.string().min(1).optional(),
    transport: z.literal("tailnet").optional(),
    relayConnectionId: z.string().min(1).optional(),
  }),
});

export const PairingDeviceCompletedMessageSchema = z.object({
  type: z.literal("pairing.device.completed"),
  payload: z.object({
    requestId: z.string().min(1),
    deviceId: z.string().min(1),
    deviceName: z.string().min(1).optional(),
    connectionId: z.string().min(1).optional(),
    remoteAddress: z.string().min(1).optional(),
  }),
});

/** Sent to trusted desktops and the waiting mobile socket when a request is declined. */
export const PairingDeviceCancelledMessageSchema = z.object({
  type: z.literal("pairing.device.cancelled"),
  payload: z.object({
    requestId: z.string().min(1),
    reason: z.string().min(1).optional(),
  }),
});

export const PairingDeviceRevokeRequestSchema = z.object({
  type: z.literal("pairing.device.revoke.request"),
  requestId: z.string(),
  deviceId: z.string().min(1),
});

export const PairingDeviceListRequestSchema = z.object({
  type: z.literal("pairing.device.list.request"),
  requestId: z.string(),
});

export const HubManagementDaemonConnectRequestSchema = z.object({
  type: z.literal("hub.management.daemon.connect.request"),
  requestId: z.string(),
  hubUrl: z.string(),
  token: z.string(),
  // Added in upstream v0.7.2: permissions the daemon grants the Hub on connect.
  permissions: z.array(DaemonPermissionSchema).default([]),
});

export const HubManagementDaemonGetStatusRequestSchema = z.object({
  type: z.literal("hub.management.daemon.get_status.request"),
  requestId: z.string(),
});

export const HubManagementDaemonDisconnectRequestSchema = z.object({
  type: z.literal("hub.management.daemon.disconnect.request"),
  requestId: z.string(),
  force: z.boolean().optional(),
});

export const DiagnosticsRequestSchema = z.object({
  type: z.literal("diagnostics.request"),
  requestId: z.string(),
});

export const PluginCatalogGetRequestSchema = z.object({
  cachedClientBundles: z
    .array(z.object({ id: PluginIdSchema, clientBundleHash: z.string().regex(/^[a-f0-9]{64}$/) }))
    .optional(),
  type: z.literal("plugin.catalog.get.request"),
  requestId: z.string(),
});

export const PluginListRequestSchema = z.object({
  type: z.literal("plugin.list.request"),
  requestId: z.string(),
});

export const PluginLogsGetRequestSchema = z.object({
  type: z.literal("plugin.logs.get.request"),
  requestId: z.string(),
  pluginId: PluginIdSchema,
});

export const PluginDirectoryInstallRequestSchema = z.object({
  type: z.literal("plugin.directory.install.request"),
  requestId: z.string(),
  path: z.string().min(1),
  id: PluginIdSchema.optional(),
});

export const PluginDirectoryInspectRequestSchema = z.object({
  type: z.literal("plugin.directory.inspect.request"),
  requestId: z.string(),
  path: z.string().min(1),
});

export const PluginSourceInstallRequestSchema = z.object({
  type: z.literal("plugin.source.install.request"),
  requestId: z.string(),
  source: z.string().min(1),
  id: PluginIdSchema.optional(),
  ref: z.string().min(1).optional(),
  // COMPAT(plugin-source-path): accepted for v0.7 clients; remove after 2027-09-01.
  pluginPath: z.string().min(1).optional(),
});

export const PluginSourceIdentitySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("directory"), path: z.string() }),
  z.object({ kind: z.literal("git"), remote: z.string(), pluginPath: z.string() }),
  z.object({ kind: z.literal("npm"), packageName: z.string(), pluginPath: z.string() }),
]);

export const PluginInstallationSchema = z.object({
  identity: PluginSourceIdentitySchema,
  currentRevision: z.string().optional(),
});

export type PluginInstallation = z.infer<typeof PluginInstallationSchema>;

export const PluginUpdateTargetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("git"), commit: z.string().regex(/^[0-9a-f]{40,64}$/) }),
  z.object({
    kind: z.literal("npm"),
    version: z.string().min(1),
    resolved: z.string().url(),
    integrity: z.string().min(1),
  }),
]);

export type PluginUpdateTarget = z.infer<typeof PluginUpdateTargetSchema>;

export const PluginUpdateProposalSchema = z.object({
  id: PluginIdSchema,
  expected: z.object({
    identity: PluginSourceIdentitySchema,
    installationRoot: z.string(),
    revision: z.string(),
  }),
  target: PluginUpdateTargetSchema,
});

export type PluginUpdateProposal = z.infer<typeof PluginUpdateProposalSchema>;

export const PluginUpdateSelectionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("git"), ref: z.string().min(1) }),
  z.object({ kind: z.literal("npm"), version: z.string().min(1) }),
]);

export type PluginUpdateSelection = z.infer<typeof PluginUpdateSelectionSchema>;

export const PluginUpdatePreviewRequestSchema = z.object({
  type: z.literal("plugin.source.update.preview.request"),
  requestId: z.string(),
  pluginId: PluginIdSchema.optional(),
  target: PluginUpdateSelectionSchema.optional(),
});

export const PluginUpdateApplyRequestSchema = z.object({
  type: z.literal("plugin.source.update.apply.request"),
  requestId: z.string(),
  proposals: z.array(PluginUpdateProposalSchema).min(1),
});

export const PluginSourceStatusRequestSchema = z.object({
  type: z.literal("plugin.source.status.request"),
  requestId: z.string(),
  pluginId: PluginIdSchema.optional(),
});

export const PluginSourceUpdateRequestSchema = z.object({
  type: z.literal("plugin.source.update.request"),
  requestId: z.string(),
  pluginId: PluginIdSchema.optional(),
});

function pluginIdRequest<const Type extends string>(type: Type) {
  return z.object({ type: z.literal(type), requestId: z.string(), pluginId: PluginIdSchema });
}

export const PluginReloadRequestSchema = pluginIdRequest("plugin.reload.request");

export const PluginEnableRequestSchema = pluginIdRequest("plugin.enable.request");

export const PluginDisableRequestSchema = pluginIdRequest("plugin.disable.request");

export const PluginRemoveRequestSchema = pluginIdRequest("plugin.remove.request");

export const PluginRpcSubscribeRequestSchema = z.object({
  type: z.literal("plugin.rpc.subscribe.request"),
  requestId: z.string(),
  pluginId: PluginIdSchema,
  method: z.string().min(1),
  input: z.unknown(),
});

export const AgentTimelineAppendRequestSchema = z.object({
  type: z.literal("agent.timeline.append.request"),
  requestId: z.string(),
  agentId: z.string(),
  item: z.object({
    type: z.literal("plugin"),
    id: z.string(),
    kind: z.string(),
    version: z.number().int().positive(),
    data: z.json(),
  }),
});

export const PluginRpcInvokeRequestSchema = z.object({
  type: z.literal("plugin.rpc.invoke.request"),
  requestId: z.string(),
  pluginId: PluginIdSchema,
  method: z.string().min(1),
  input: z.unknown().optional(),
});

export const GetDaemonConfigRequestMessageSchema = z.object({
  type: z.literal("get_daemon_config_request"),
  requestId: z.string(),
});

export const SetDaemonConfigRequestMessageSchema = z.object({
  type: z.literal("set_daemon_config_request"),
  requestId: z.string(),
  config: MutableDaemonConfigPatchSchema,
});

export { OrchestrationConfigSchema, OrchestrationConfigPatchSchema } from "./orchestration.js";

export const ReadProjectConfigRequestMessageSchema = z.object({
  type: z.literal("read_project_config_request"),
  requestId: z.string(),
  repoRoot: z.string(),
});

export const WriteProjectConfigRequestMessageSchema = z.object({
  type: z.literal("write_project_config_request"),
  requestId: z.string(),
  repoRoot: z.string(),
  config: JAgentDeskConfigRawSchema,
  expectedRevision: JAgentDeskConfigRevisionSchema.nullable(),
});

// ============================================================================
// Dictation Streaming (lossless, resumable)
// ============================================================================

export const DictationStreamStartMessageSchema = z.object({
  type: z.literal("dictation_stream_start"),
  dictationId: z.string(),
  format: z.string(), // e.g. "audio/pcm;rate=16000;bits=16"
});

export const DictationStreamChunkMessageSchema = z.object({
  type: z.literal("dictation_stream_chunk"),
  dictationId: z.string(),
  seq: z.number().int().nonnegative(),
  audio: z.string(), // base64 encoded chunk
  format: z.string(), // e.g. "audio/pcm;rate=16000;bits=16"
});

export const DictationStreamFinishMessageSchema = z.object({
  type: z.literal("dictation_stream_finish"),
  dictationId: z.string(),
  finalSeq: z.number().int().nonnegative(),
});

export const DictationStreamCancelMessageSchema = z.object({
  type: z.literal("dictation_stream_cancel"),
  dictationId: z.string(),
});

const GitSetupOptionsSchema = z.object({
  baseBranch: z.string().optional(),
  createNewBranch: z.boolean().optional(),
  newBranchName: z.string().optional(),
  createWorktree: z.boolean().optional(),
  worktreeSlug: z.string().optional(),
  refName: z.string().min(1).optional(),
  action: z.enum(["branch-off", "checkout"]).optional(),
  checkoutSource: ChangeRequestCheckoutSourceSchema.optional(),
  // COMPAT(githubPrNumber): added in v0.1.106, remove after 2026-12-28 once
  // clients send checkoutSource.
  githubPrNumber: z.number().int().positive().optional(),
});

export type GitSetupOptions = z.infer<typeof GitSetupOptionsSchema>;

export const CreateAgentWorktreeTargetSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("branch-off"),
    newBranch: z.string().min(1),
    base: z.string().min(1).optional(),
  }),
  z.object({
    mode: z.literal("checkout-branch"),
    branch: z.string().min(1),
  }),
  z.object({
    mode: z.literal("checkout-pr"),
    prNumber: z.number().int().positive(),
  }),
]);

export type CreateAgentWorktreeTarget = z.infer<typeof CreateAgentWorktreeTargetSchema>;

export const CreateAgentRequestMessageSchema = z.object({
  internal: z.boolean().optional(),
  idempotencyKey: z.string().min(1).max(512).optional(),
  type: z.literal("create_agent_request"),
  config: AgentSessionConfigSchema,
  env: z.record(z.string(), z.string()).optional(),
  workspaceId: z.string().optional(),
  // Optional caller context lets managed CLI invocations use the same daemon-owned
  // workspace and parentage policy as agent-scoped MCP creation.
  callerAgentId: z.string().optional(),
  worktreeName: z.string().optional(),
  initialPrompt: z.string().optional(),
  clientMessageId: z.string().optional(),
  outputSchema: z.record(z.string(), z.unknown()).optional(),
  images: z.array(ImageAttachmentSchema).optional(),
  attachments: AgentAttachmentsSchema,
  git: GitSetupOptionsSchema.optional(),
  worktree: CreateAgentWorktreeTargetSchema.optional(),
  autoArchive: z.boolean().optional(),
  background: z.boolean().optional(),
  labels: z.record(z.string(), z.string()).default({}),
  metadata: EntityMetadataSchema.optional(),
  requestId: z.string(),
});

/** Resource IDs are optional on creation; supplied IDs retain their identity on replay. */
export const AgentCreateRequestSchema = CreateAgentRequestMessageSchema.extend({
  type: z.literal("agent.create.request"),
  agentId: z.uuid().optional(),
  attachments: z.array(AgentAttachmentSchema).optional(),
  subscribe: z.boolean().optional(),
});

export const WorkspaceInitialAgentSchema = AgentCreateRequestSchema.omit({
  type: true,
  requestId: true,
  idempotencyKey: true,
  subscribe: true,
  workspaceId: true,
  worktree: true,
  worktreeName: true,
  git: true,
});

export const CreationSubscribeRequestSchema = z.object({
  type: z.literal("creation.subscribe.request"),
  requestId: z.string(),
  kind: z.enum(["workspace", "agent"]),
  idempotencyKey: z.string().min(1).max(512),
  subscribe: z.boolean().optional(),
});

export const ListProviderModelsRequestMessageSchema = z.object({
  type: z.literal("list_provider_models_request"),
  provider: AgentProviderSchema,
  cwd: z.string().optional(),
  requestId: z.string(),
});

export const ListProviderModesRequestMessageSchema = z.object({
  type: z.literal("list_provider_modes_request"),
  provider: AgentProviderSchema,
  cwd: z.string().optional(),
  requestId: z.string(),
});

export const ListAvailableProvidersRequestMessageSchema = z.object({
  type: z.literal("list_available_providers_request"),
  requestId: z.string(),
});

export const GetProvidersSnapshotRequestMessageSchema = z.object({
  type: z.literal("get_providers_snapshot_request"),
  cwd: z.string().optional(),
  requestId: z.string(),
});

export const RefreshProvidersSnapshotRequestMessageSchema = z.object({
  type: z.literal("refresh_providers_snapshot_request"),
  cwd: z.string().optional(),
  providers: z.array(AgentProviderSchema).optional(),
  requestId: z.string(),
});

export const ProviderDiagnosticRequestMessageSchema = z.object({
  type: z.literal("provider_diagnostic_request"),
  provider: AgentProviderSchema,
  requestId: z.string(),
});

export const ProviderInstallationInspectRequestMessageSchema = z.object({
  type: z.literal("provider.installation.inspect.request"),
  provider: AgentProviderSchema,
  /** Skip the daemon's short result cache and ask the provider again. */
  refresh: z.boolean().optional(),
  requestId: z.string(),
});

export const ProviderInstallationCheckUpdatesRequestMessageSchema = z.object({
  type: z.literal("provider.installation.check_updates.request"),
  provider: AgentProviderSchema,
  /** Skip the daemon's update-check cache and ask the provider again. */
  refresh: z.boolean().optional(),
  requestId: z.string(),
});

export const ProviderInstallationUpdateRequestMessageSchema = z.object({
  type: z.literal("provider.installation.update.request"),
  provider: AgentProviderSchema,
  requestId: z.string(),
});

export const ProviderInstallationUpdateSubscribeRequestMessageSchema = z.object({
  type: z.literal("provider.installation.update.subscribe.request"),
  provider: AgentProviderSchema,
  requestId: z.string(),
});

export const AgentLedgerGetRequestMessageSchema = z.object({
  type: z.literal("agent.ledger.get.request"),
  agentId: z.string(),
  requestId: z.string(),
});

export const AgentContinuityGetRequestMessageSchema = z.object({
  type: z.literal("agent.continuity.get.request"),
  agentId: z.string(),
  requestId: z.string(),
});

/** `null` clears the agent's override (back to the host setting); omitted leaves it alone. */
export const AgentContinuitySetRequestMessageSchema = z.object({
  type: z.literal("agent.continuity.set.request"),
  agentId: z.string(),
  failover: AgentFailoverConfigSchema.nullable().optional(),
  autoRollover: AgentAutoRolloverConfigSchema.nullable().optional(),
  crossProviderChildren: CrossProviderChildrenConfigSchema.nullable().optional(),
  requestId: z.string(),
});

/** Spec 42 §6: new native session on the same provider and model, with the ledger handoff.
 * `reopenSessionId` (spec 49 A49.12) instead resumes a session from rolledOverSessions. */
export const AgentRolloverRequestMessageSchema = z.object({
  type: z.literal("agent.rollover.request"),
  agentId: z.string(),
  reopenSessionId: z.string().optional(),
  requestId: z.string(),
});

/** Spec 42 §7: one visible turn asking the agent to save pending lessons. */
export const AgentLessonsCaptureRequestMessageSchema = z.object({
  type: z.literal("agent.lessons.capture.request"),
  agentId: z.string(),
  requestId: z.string(),
});

/** "Continue with …" on a usage-limit card: switch and resend the failed turn's message. */
export const AgentFailoverContinueRequestMessageSchema = z.object({
  type: z.literal("agent.failover.continue.request"),
  agentId: z.string(),
  provider: z.string(),
  model: z.string().nullable(),
  requestId: z.string(),
});

export const ProviderUsageListRequestMessageSchema = z.object({
  type: z.literal("provider.usage.list.request"),
  requestId: z.string(),
});

export const UsageListReportsRequestMessageSchema = z.object({
  type: z.literal("usage.list_reports.request"),
  stream: z.boolean().optional(),
  // COMPAT(usageNotFetched): added in v0.12.11, remove after 2027-06-04. Clients that parse a
  // `not_fetched` report set this; older clients never see manual sources nobody refreshed.
  acceptsNotFetched: z.boolean().optional(),
  agentId: z.string().optional(),
  requestId: z.string(),
  reportIds: z.array(z.string()).optional(),
  forceRefresh: z.boolean().optional(),
});

export const ResumeAgentRequestMessageSchema = z.object({
  type: z.literal("resume_agent_request"),
  handle: AgentPersistenceHandleSchema,
  overrides: AgentSessionConfigSchema.partial().optional(),
  requestId: z.string(),
});

export const ImportAgentRequestMessageSchema = z.object({
  type: z.literal("import_agent_request"),
  provider: AgentProviderSchema.optional(),
  providerId: z.string().optional(),
  sessionId: z.string().optional(),
  providerHandleId: z.string().optional(),
  cwd: z.string().optional(),
  workspaceId: z.string().optional(),
  // Import into a fresh workspace for `cwd` instead of the workspace already open there.
  // Daemons that predate this field ignore it and reuse that workspace.
  newWorkspace: z.boolean().optional(),
  labels: z.record(z.string(), z.string()).optional(),
  requestId: z.string(),
});

export const RefreshAgentRequestMessageSchema = z.object({
  type: z.literal("refresh_agent_request"),
  agentId: z.string(),
  requestId: z.string(),
});

export const CancelAgentRequestMessageSchema = z.object({
  type: z.literal("cancel_agent_request"),
  agentId: z.string(),
  requestId: z.string().optional(),
});

/** Spec 50 §5: the user's Force stop after a graceful Stop was refused. */
export const ForceStopAgentRequestMessageSchema = z.object({
  type: z.literal("force_stop_agent_request"),
  agentId: z.string(),
  requestId: z.string(),
});

/** Spec 50 §5: the user's Force stop after a graceful Stop was refused. */
export const ForceStopAgentResponseMessageSchema = z.object({
  type: z.literal("force_stop_agent_response"),
  payload: z.object({
    requestId: z.string(),
    agentId: z.string(),
    /** `stopped`: the process was killed and the agent closed. `not_running`: nothing to stop. */
    status: z.enum(["stopped", "not_running"]),
    error: z.string().nullable().optional(),
  }),
});

export const RestartServerRequestMessageSchema = z.object({
  type: z.literal("restart_server_request"),
  reason: z.string().optional(),
  requestId: z.string(),
  // Restart keeps terminals unless this is true. Daemons that predate
  // `features.terminalsSurviveRestart` ignore it and close terminals anyway.
  killTerminals: z.boolean().optional(),
});

export const ShutdownServerRequestMessageSchema = z.object({
  type: z.literal("shutdown_server_request"),
  requestId: z.string(),
  // Shutdown closes terminals unless this is true. Gate on
  // `features.terminalsSurviveRestart`: older daemons drop the field.
  keepTerminals: z.boolean().optional(),
});

export const DaemonUpdateRequestMessageSchema = z.object({
  type: z.literal("daemon.update.request"),
  requestId: z.string(),
});

export const AgentTimelineCursorSchema = z.object({
  epoch: z.string(),
  seq: z.number().int().nonnegative(),
});

export const FetchAgentTimelineRequestMessageSchema = z.object({
  // Keep available turns whole for tail/before pages; after catch-up stays incremental.
  wholeTurns: z.boolean().optional(),
  type: z.literal("fetch_agent_timeline_request"),
  agentId: z.string(),
  requestId: z.string(),
  direction: z.enum(["tail", "before", "after"]).optional(),
  cursor: AgentTimelineCursorSchema.optional(),
  // 0 means "all matching rows for this query window".
  limit: z.number().int().nonnegative().optional(),
  // Default should be projected for app timeline loading.
  projection: z.enum(["projected", "canonical"]).optional(),
  // Allow the client to merge this bounded page outside its contiguous loaded range.
  mergeWindow: z.boolean().optional(),
});

// Chat Find (0.9.0): search an agent's whole timeline server-side for a query; returns match
// locations (seq + role) the client scrolls to and verifies. Paginated via cursor.
export const AgentTimelineSearchRequestMessageSchema = z.object({
  type: z.literal("agent.timeline.search.request"),
  agentId: z.string(),
  requestId: z.string(),
  query: z.string(),
  cursor: z.number().int().nonnegative().optional(),
});

export const AgentTimelineListPromptsRequestMessageSchema = z.object({
  type: z.literal("agent.timeline.list_prompts.request"),
  agentId: z.string(),
  requestId: z.string(),
});

export const ProviderSubagentListRequestMessageSchema = z.object({
  type: z.literal("agent.provider_subagents.list.request"),
  parentAgentId: z.string(),
  requestId: z.string(),
});

export const AgentBackgroundWorkListRequestMessageSchema = z.object({
  type: z.literal("agent.background_work.list.request"),
  agentId: z.string(),
  requestId: z.string(),
});

export const AgentBackgroundWorkStopRequestMessageSchema = z.object({
  type: z.literal("agent.background_work.stop.request"),
  agentId: z.string(),
  itemId: z.string(),
  stopToken: z.string(),
  requestId: z.string(),
});

export const QueuedMessageSenderSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("user") }),
  z.object({
    kind: z.literal("agent_message"),
    agentId: z.string(),
    serverId: z.string().optional(),
    title: z.string().optional(),
  }),
  z.object({
    kind: z.literal("agent_notification"),
    agentId: z.string(),
    serverId: z.string().optional(),
    title: z.string().optional(),
    event: z.enum(["finished", "errored", "permission-required", "closed"]),
  }),
  z.object({
    kind: z.literal("change_request_update"),
    url: z.string(),
  }),
  // JAgentDesk: a bot connector or MCP sender (Slack, Telegram…), labelled by its title.
  z.object({
    kind: z.literal("external_message"),
    senderId: z.string(),
    title: z.string(),
  }),
]);

export type QueuedMessageSender = z.infer<typeof QueuedMessageSenderSchema>;

export const QueuedAgentMessagePayloadSchema = z.object({
  id: z.string(),
  seq: z.number().int().positive(),
  enqueuedAt: z.string(),
  text: z.string(),
  attachments: z.array(AgentAttachmentSchema).optional(),
  sender: QueuedMessageSenderSchema,
  held: z.boolean(),
  state: z.enum(["queued", "dispatching"]),
  // The message moves the agent to this provider before it runs.
  providerSwitch: QueuedProviderSwitchSchema.optional(),
});

export type QueuedAgentMessagePayload = z.infer<typeof QueuedAgentMessagePayloadSchema>;

export { AgentQueueCollection };

const AgentQueueSyncSchemas = defineSyncCollectionSchemas({
  resource: AgentQueueCollection,
  args: z.object({ agentId: z.string() }),
  item: QueuedAgentMessagePayloadSchema,
  meta: z.object({ held: z.boolean() }),
});

export const AgentQueueSyncRequestMessageSchema = AgentQueueSyncSchemas.request;
export const AgentQueueSyncResponseMessageSchema = AgentQueueSyncSchemas.response;
export const AgentQueueUpdateMessageSchema = AgentQueueSyncSchemas.update;

export const AgentQueueWithdrawRequestMessageSchema = z.object({
  type: z.literal("agent.queue.withdraw.request"),
  agentId: z.string(),
  messageId: z.string(),
  requestId: z.string(),
});

export const AgentQueuePromoteRequestMessageSchema = z.object({
  type: z.literal("agent.queue.promote.request"),
  agentId: z.string(),
  messageId: z.string(),
  activeTurnBehavior: ActiveTurnBehaviorSchema,
  requestId: z.string(),
});

// ADR-0062: one item's detail. The daemon answers only for that agent's own work.
export const AgentBackgroundWorkDetailRequestMessageSchema = z.object({
  type: z.literal("agent.background_work.get_detail.request"),
  agentId: z.string(),
  itemId: z.string(),
  requestId: z.string(),
});

// ADR-0062: stream one item's output. There is no path parameter: the daemon reads only the
// source the provider attached to that item.
export const AgentBackgroundWorkOutputSubscribeRequestMessageSchema = z.object({
  type: z.literal("agent.background_work.output.subscribe.request"),
  agentId: z.string(),
  itemId: z.string(),
  subscriptionId: z.string(),
  // ADR-0064: which of the detail's `sources` to follow. Absent means the provider's own
  // output, as before. The daemon re-derives every source from the item's own command.
  sourceId: z.string().optional(),
  requestId: z.string(),
});

export const AgentBackgroundWorkOutputUnsubscribeRequestMessageSchema = z.object({
  type: z.literal("agent.background_work.output.unsubscribe.request"),
  subscriptionId: z.string(),
  requestId: z.string(),
});

// ADR-0068: follow one item's process tree and progress milestones. Like output, the daemon
// reads only that agent's own item, and only while the subscription is open.
export const AgentBackgroundWorkActivitySubscribeRequestMessageSchema = z.object({
  type: z.literal("agent.background_work.activity.subscribe.request"),
  agentId: z.string(),
  itemId: z.string(),
  subscriptionId: z.string(),
  requestId: z.string(),
});

export const AgentBackgroundWorkActivityUnsubscribeRequestMessageSchema = z.object({
  type: z.literal("agent.background_work.activity.unsubscribe.request"),
  subscriptionId: z.string(),
  requestId: z.string(),
});

export const ProviderSubagentTimelineRequestMessageSchema = z.object({
  type: z.literal("agent.provider_subagents.timeline.get.request"),
  parentAgentId: z.string(),
  subagentId: z.string(),
  requestId: z.string(),
  direction: z.enum(["tail", "before", "after"]).optional(),
  cursor: AgentTimelineCursorSchema.optional(),
  limit: z.number().int().nonnegative().optional(),
});

// "current" means the daemon has this agent loaded, the epoch matches, and the cursor is at the head.
// Anything else is "behind", including an agent the daemon has not loaded.
export const TimelineFreshnessSchema = z.enum(["current", "behind"]);

export const SetAgentTimelineSubscriptionRequestMessageSchema = z.object({
  type: z.literal("agent.timeline.set_subscription.request"),
  agentIds: z.array(z.string()),
  requestId: z.string(),
  // COMPAT(timelineFreshnessCheck): added in v0.9.59, remove after 2027-05-25.
  cursors: z.record(z.string(), AgentTimelineCursorSchema).optional(),
});

const ViewedSubagentSchema = z.object({ parentAgentId: z.string(), subagentId: z.string() });

/** Replaces the set of subagents whose transcript this client shows (spec 07.9, ADR-0097). */
export const SetProviderSubagentTimelineSubscriptionRequestMessageSchema = z.object({
  type: z.literal("agent.provider_subagents.timeline.set_subscription.request"),
  subagents: z.array(ViewedSubagentSchema),
  requestId: z.string(),
});

export const AgentForkContextRequestMessageSchema = z.object({
  type: z.literal("agent.fork_context.request"),
  agentId: z.string(),
  boundaryCursor: AgentTimelineCursorSchema.optional(),
  boundaryMessageId: z.string().optional(),
  requestId: z.string(),
});

// Fast fork (spec 41 §6): the provider forks its own conversation; the new agent's first timeline
// row references the parent. Gated on `server_info.features.agentNativeFork`.
export const AgentForkRequestMessageSchema = z.object({
  type: z.literal("agent.fork.request"),
  requestId: z.string(),
  agentId: z.string(),
  boundaryCursor: AgentTimelineCursorSchema.optional(),
  boundaryMessageId: z.string().optional(),
  /** The fork's id; a Retry resends the same one. */
  forkAgentId: z.string().optional(),
  title: z.string().optional(),
});

export const SetAgentModeRequestMessageSchema = z.object({
  type: z.literal("set_agent_mode_request"),
  agentId: z.string(),
  modeId: z.string(),
  requestId: z.string(),
});

const AgentActionResponsePayloadSchema = z.object({
  requestId: z.string(),
  agentId: z.string(),
  accepted: z.boolean(),
  error: z.string().nullable(),
  notice: AgentProviderNoticeSchema.nullable().optional(),
});

export const SetAgentModeResponseMessageSchema = z.object({
  type: z.literal("set_agent_mode_response"),
  payload: AgentActionResponsePayloadSchema,
});

export const SetAgentModelRequestMessageSchema = z.object({
  type: z.literal("set_agent_model_request"),
  agentId: z.string(),
  modelId: z.string().nullable(),
  requestId: z.string(),
});

export const SetAgentModelResponseMessageSchema = z.object({
  type: z.literal("set_agent_model_response"),
  payload: AgentActionResponsePayloadSchema,
});

// Switch a live agent to a DIFFERENT provider (not just a model within the same
// provider) mid-conversation. The daemon spins up a fresh session on the new
// provider and seeds the prior conversation as context on the next turn, so the
// agent keeps its history. modelId is the model to select on the new provider
// (null/omitted = the provider's default).
export const SwitchAgentProviderRequestMessageSchema = z.object({
  type: z.literal("switch_agent_provider_request"),
  agentId: z.string(),
  provider: AgentProviderSchema,
  modelId: z.string().nullable().optional(),
  /** A running turn is waited for unless this is "interrupt". */
  whenBusy: z.enum(["wait", "interrupt"]).optional(),
  requestId: z.string(),
});

export const SwitchAgentProviderResponseMessageSchema = z.object({
  type: z.literal("switch_agent_provider_response"),
  payload: AgentActionResponsePayloadSchema,
});

export const SetAgentThinkingRequestMessageSchema = z.object({
  type: z.literal("set_agent_thinking_request"),
  agentId: z.string(),
  thinkingOptionId: z.string().nullable(),
  requestId: z.string(),
});

export const SetAgentThinkingResponseMessageSchema = z.object({
  type: z.literal("set_agent_thinking_response"),
  payload: AgentActionResponsePayloadSchema,
});

export const SetAgentFeatureRequestMessageSchema = z.object({
  type: z.literal("set_agent_feature_request"),
  agentId: z.string(),
  featureId: z.string(),
  value: z.unknown(),
  requestId: z.string(),
});

export const SetAgentFeatureResponseMessageSchema = z.object({
  type: z.literal("set_agent_feature_response"),
  payload: AgentActionResponsePayloadSchema,
});

export const AgentDetachRequestMessageSchema = z.object({
  type: z.literal("agent.detach.request"),
  agentId: z.string(),
  requestId: z.string(),
});

export const AgentDetachResponseMessageSchema = z.object({
  type: z.literal("agent.detach.response"),
  payload: AgentActionResponsePayloadSchema,
});

export const AgentRewindModeSchema = z.enum(["conversation", "files", "both"]);

export const AgentRewindRequestMessageSchema = z.object({
  type: z.literal("agent.rewind.request"),
  agentId: z.string(),
  messageId: z.string(),
  mode: AgentRewindModeSchema,
  requestId: z.string(),
});

export const AgentRewindResponseMessageSchema = z.object({
  type: z.literal("agent.rewind.response"),
  payload: z.object({
    requestId: z.string(),
    agentId: z.string(),
    ok: z.boolean(),
    error: z.string().nullable(),
  }),
});

export const UpdateAgentResponseMessageSchema = z.object({
  type: z.literal("update_agent_response"),
  payload: AgentActionResponsePayloadSchema,
});

export const ProjectRenameResponsePayloadSchema = z.object({
  requestId: z.string(),
  projectId: z.string(),
  accepted: z.boolean(),
  customName: z.string().nullable(),
  error: z.string().nullable(),
});

export const ProjectRenameResponseSchema = z.object({
  type: z.literal("project.rename.response"),
  payload: ProjectRenameResponsePayloadSchema,
});

export const ProjectIconSetResponseSchema = z.object({
  type: z.literal("project.icon.set.response"),
  payload: z.object({
    requestId: z.string(),
    projectId: z.string(),
    accepted: z.boolean(),
    error: z.string().nullable(),
  }),
});

export const ProjectRemoveResponsePayloadSchema = z.object({
  requestId: z.string(),
  projectId: z.string(),
  accepted: z.boolean(),
  removedWorkspaceIds: z.array(z.string()).default([]),
  error: z.string().nullable(),
});

export const ProjectRemoveResponseSchema = z.object({
  type: z.literal("project.remove.response"),
  payload: ProjectRemoveResponsePayloadSchema,
});

export const WorkspaceTitleSetResponsePayloadSchema = z.object({
  requestId: z.string(),
  workspaceId: z.string(),
  accepted: z.boolean(),
  title: z.string().nullable(),
  error: z.string().nullable(),
});

export const WorkspaceTitleSetResponseSchema = z.object({
  type: z.literal("workspace.title.set.response"),
  payload: WorkspaceTitleSetResponsePayloadSchema,
});

export const AgentMetadataUpdateResponseSchema = z.object({
  type: z.literal("agent.metadata.update.response"),
  payload: z.object({
    requestId: z.string(),
    agentId: z.string(),
    accepted: z.boolean(),
    metadata: EntityMetadataSchema.nullable(),
    error: z.string().nullable(),
  }),
});

export const WorkspaceMetadataUpdateResponseSchema = z.object({
  type: z.literal("workspace.metadata.update.response"),
  payload: z.object({
    requestId: z.string(),
    workspaceId: z.string(),
    accepted: z.boolean(),
    metadata: EntityMetadataSchema.nullable(),
    error: z.string().nullable(),
  }),
});

export const WorkspacePinSetResponsePayloadSchema = z.object({
  requestId: z.string(),
  workspaceId: z.string(),
  accepted: z.boolean(),
  pinnedAt: z.string().nullable(),
  error: z.string().nullable(),
});

export const WorkspacePinSetResponseSchema = z.object({
  type: z.literal("workspace.pin.set.response"),
  payload: WorkspacePinSetResponsePayloadSchema,
});

export const WorkspaceBaseBranchSetResponseSchema = z.object({
  type: z.literal("workspace.base_branch.set.response"),
  payload: z.object({
    requestId: z.string(),
    workspaceId: z.string(),
    accepted: z.boolean(),
    baseRef: z.string().nullable(),
    error: z.string().nullable(),
  }),
});

export const WorkspaceRecoveryStateSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("recoverable"),
    workspaceId: z.string(),
    workspaceName: z.string(),
    action: z.string(),
    branch: z.string().nullable(),
  }),
  z.object({
    kind: z.literal("unavailable"),
    workspaceId: z.string(),
    reason: z.string(),
    message: z.string(),
  }),
]);

export const WorkspaceRecoveryInspectResponseSchema = z.object({
  type: z.literal("workspace.recovery.inspect.response"),
  payload: z.object({
    requestId: z.string(),
    state: WorkspaceRecoveryStateSchema,
  }),
});

export const WorkspaceRecoveryRestoreResponseSchema = z.object({
  type: z.literal("workspace.recovery.restore.response"),
  payload: z.object({
    requestId: z.string(),
    workspaceId: z.string(),
    accepted: z.boolean(),
    error: z.string().nullable(),
  }),
});

export const WorkspaceArchiveUndoResponseSchema = z.object({
  type: z.literal("workspace.archive.undo.response"),
  payload: z.object({
    requestId: z.string(),
    workspaceId: z.string(),
    accepted: z.boolean(),
    error: z.string().nullable(),
  }),
});

export const SetVoiceModeResponseMessageSchema = z.object({
  type: z.literal("set_voice_mode_response"),
  payload: z.object({
    requestId: z.string(),
    enabled: z.boolean(),
    agentId: z.string().nullable(),
    accepted: z.boolean(),
    error: z.string().nullable(),
    reasonCode: z.string().optional(),
    retryable: z.boolean().optional(),
    missingModelIds: z.array(z.string()).optional(),
  }),
});

export const AgentPermissionResponseMessageSchema = z.object({
  type: z.literal("agent_permission_response"),
  agentId: z.string(),
  requestId: z.string(),
  response: AgentPermissionResponseSchema,
});

const CheckoutErrorCodeSchema = z.enum([
  "NOT_GIT_REPO",
  "NOT_ALLOWED",
  "MERGE_CONFLICT",
  "UNKNOWN",
]);

const CheckoutErrorSchema = z.object({
  code: CheckoutErrorCodeSchema,
  message: z.string(),
});

const CheckoutDiffCompareSchema = z.object({
  mode: z.enum(["uncommitted", "base", "all"]),
  baseRef: z.string().optional(),
  ignoreWhitespace: z.boolean().optional(),
});

export const CheckoutStatusRequestSchema = z.object({
  type: z.literal("checkout_status_request"),
  cwd: z.string(),
  requestId: z.string(),
});

export const SubscribeCheckoutDiffRequestSchema = z.object({
  type: z.literal("subscribe_checkout_diff_request"),
  subscriptionId: z.string(),
  cwd: z.string(),
  compare: CheckoutDiffCompareSchema,
  requestId: z.string(),
});

export const UnsubscribeCheckoutDiffRequestSchema = z.object({
  type: z.literal("unsubscribe_checkout_diff_request"),
  subscriptionId: z.string(),
});

export const CheckoutCommitRequestSchema = z.object({
  type: z.literal("checkout_commit_request"),
  cwd: z.string(),
  message: z.string().optional(),
  addAll: z.boolean().optional(),
  requestId: z.string(),
});

export const CheckoutMergeRequestSchema = z.object({
  type: z.literal("checkout_merge_request"),
  cwd: z.string(),
  baseRef: z.string().optional(),
  strategy: z.enum(["merge", "squash"]).optional(),
  requireCleanTarget: z.boolean().optional(),
  requestId: z.string(),
});

export const CheckoutMergeFromBaseRequestSchema = z.object({
  type: z.literal("checkout_merge_from_base_request"),
  cwd: z.string(),
  baseRef: z.string().optional(),
  requireCleanTarget: z.boolean().optional(),
  requestId: z.string(),
});

export const CheckoutPullRequestSchema = z.object({
  type: z.literal("checkout_pull_request"),
  cwd: z.string(),
  requestId: z.string(),
});

export const CheckoutPushRequestSchema = z.object({
  type: z.literal("checkout_push_request"),
  cwd: z.string(),
  requestId: z.string(),
});

export const CheckoutRefreshRequestSchema = z.object({
  type: z.literal("checkout.refresh.request"),
  cwd: z.string(),
  requestId: z.string(),
});

export const CheckoutPrCreateRequestSchema = z.object({
  type: z.literal("checkout_pr_create_request"),
  cwd: z.string(),
  title: z.string().optional(),
  body: z.string().optional(),
  baseRef: z.string().optional(),
  requestId: z.string(),
});

export const CheckoutPrMergeRequestSchema = z.object({
  type: z.literal("checkout_pr_merge_request"),
  cwd: z.string(),
  mergeMethod: z.enum(["merge", "squash", "rebase"]),
  requestId: z.string(),
});

export const CheckoutForgeSetAutoMergeRequestSchema = z.object({
  type: z.literal("checkout.forge.set_auto_merge.request"),
  cwd: z.string(),
  enabled: z.boolean(),
  mergeMethod: z.enum(["merge", "squash", "rebase"]).optional(),
  requestId: z.string(),
});

// COMPAT(githubAutoMergeRpc): added in v0.1.106, remove after 2026-12-28 once
// all supported clients use checkout.forge.set_auto_merge.*.
export const CheckoutGithubSetAutoMergeRequestSchema = z.object({
  type: z.literal("checkout.github.set_auto_merge.request"),
  cwd: z.string(),
  enabled: z.boolean(),
  mergeMethod: z.enum(["merge", "squash", "rebase"]).optional(),
  requestId: z.string(),
});

const CheckoutCommitFileSchema = z.object({
  path: z.string(),
  additions: z.number(),
  deletions: z.number(),
  status: z.enum(["added", "modified", "deleted", "renamed"]).optional(),
});

const CheckoutCommitSchema = z.object({
  sha: z.string(),
  shortSha: z.string(),
  subject: z.string(),
  authorName: z.string(),
  authorDate: z.string(), // ISO 8601
  isOnRemote: z.boolean(), // false = local-only (unpushed)
  // COMPAT(commitBaseClassification): added in v0.2.0, remove optional after 2027-01-23.
  isOnBase: z.boolean().optional(),
  files: z.array(CheckoutCommitFileSchema),
});

export const CheckoutCommitsListRequestSchema = z.object({
  type: z.literal("checkout.commits.list.request"),
  cwd: z.string(),
  requestId: z.string(),
});

export const CheckoutWorktreesListRequestSchema = z.object({
  type: z.literal("checkout.worktrees.list.request"),
  cwd: z.string(),
  requestId: z.string(),
});

export const CheckoutCommitFileDiffRequestSchema = z.object({
  type: z.literal("checkout.commits.file_diff.request"),
  cwd: z.string(),
  sha: z.string(),
  path: z.string(),
  requestId: z.string(),
});

const GitHubRepoSegmentSchema = z.string().regex(/^[A-Za-z0-9._-]+$/);

const CheckoutCheckDetailsRequestPayloadSchema = z.object({
  cwd: z.string(),
  // GitHub addresses check runs by owner/name. GitLab resolves the project from
  // cwd and omits these GitHub-only single-segment fields.
  repoOwner: GitHubRepoSegmentSchema.optional(),
  repoName: GitHubRepoSegmentSchema.optional(),
  // Permanently optional: a check addressed only by workflowRunId (Gitea
  // Actions runs carry no check-run id) is fetchable. Callers send at least one
  // of checkRunId/workflowRunId; the gated forge RPC only reaches daemons that
  // understand this.
  checkRunId: z.number().int().positive().optional(),
  workflowRunId: z.number().int().positive().optional(),
  // Permanent forge-routing field, optional because only some forges need it:
  // GitLab routes check details to the MR's head pipeline; Gitea-family adapters
  // resolve the PR head SHA by number, including after merge/close. GitHub
  // ignores it.
  changeRequestNumber: z.number().int().positive().optional(),
  requestId: z.string(),
});

export const CheckoutForgeGetCheckDetailsRequestSchema =
  CheckoutCheckDetailsRequestPayloadSchema.extend({
    type: z.literal("checkout.forge.get_check_details.request"),
  });

// COMPAT(githubCheckDetailsRpc): added in v0.1.106, remove after 2026-12-28 once
// all supported clients use checkout.forge.get_check_details.*.
export const CheckoutGithubGetCheckDetailsRequestSchema =
  CheckoutCheckDetailsRequestPayloadSchema.extend({
    type: z.literal("checkout.github.get_check_details.request"),
  });

export const CheckoutPrStatusRequestSchema = z.object({
  type: z.literal("checkout_pr_status_request"),
  cwd: z.string(),
  requestId: z.string(),
});

export const PullRequestTimelineRequestSchema = z.object({
  type: z.literal("pull_request_timeline_request"),
  cwd: z.string(),
  prNumber: z.number(),
  repoOwner: z.string(),
  repoName: z.string(),
  requestId: z.string(),
});

export const ValidateBranchRequestSchema = z.object({
  type: z.literal("validate_branch_request"),
  cwd: z.string(),
  branchName: z.string(),
  requestId: z.string(),
});

export const CheckoutSwitchBranchRequestSchema = z.object({
  type: z.literal("checkout_switch_branch_request"),
  cwd: z.string(),
  branch: z.string(),
  requestId: z.string(),
});

export const CheckoutRenameBranchRequestSchema = z.object({
  type: z.literal("checkout.rename_branch.request"),
  cwd: z.string(),
  branch: z.string(),
  requestId: z.string(),
});

export const StashSaveRequestSchema = z.object({
  type: z.literal("stash_save_request"),
  cwd: z.string(),
  /** Branch name to tag the stash with for later identification. */
  branch: z.string().optional(),
  requestId: z.string(),
});

export const StashPopRequestSchema = z.object({
  type: z.literal("stash_pop_request"),
  cwd: z.string(),
  /** Zero-based index from stash_list_response. */
  stashIndex: z.number().int().min(0),
  requestId: z.string(),
});

export const StashListRequestSchema = z.object({
  type: z.literal("stash_list_request"),
  cwd: z.string(),
  /** If true, only return jagentdesk-created stashes. Default true. */
  jagentdeskOnly: z.boolean().optional(),
  requestId: z.string(),
});

export const BranchSuggestionsRequestSchema = z.object({
  type: z.literal("branch_suggestions_request"),
  cwd: z.string(),
  query: z.string().optional(),
  limit: z.number().int().min(1).max(200).optional(),
  refMode: z.literal("exact").optional(),
  requestId: z.string(),
});

export const GitHubSearchItemSchema = z.object({
  kind: z.enum(["issue", "pr"]),
  forge: z.string().optional(),
  number: z.number(),
  title: z.string(),
  url: z.string(),
  state: z.string(),
  body: z.string().nullable(),
  labels: z.array(z.string()),
  projectPath: z.string().optional(),
  baseRefName: z.string().nullable().optional(),
  headRefName: z.string().nullable().optional(),
  updatedAt: z.string().optional(),
});

export const ForgeSearchItemSchema = GitHubSearchItemSchema.extend({
  kind: z.enum(["issue", "change_request"]),
});

// COMPAT(githubSearchKind): added in v0.1.106, remove with the legacy
// github_search_request RPC after 2026-12-28.
export const ForgeSearchKindSchema = z.enum([
  "issue",
  "change_request",
  "github-issue",
  "github-pr",
  "pr",
]);

export const GitHubSearchKindSchema = ForgeSearchKindSchema;

export const ForgeSearchRequestSchema = z.object({
  type: z.literal("forge.search.request"),
  cwd: z.string(),
  query: z.string(),
  limit: z.number().int().min(1).max(50).optional(),
  kinds: z.array(ForgeSearchKindSchema).optional(),
  requestId: z.string(),
});

// COMPAT(githubSearchRpc): added in v0.1.106, remove after 2026-12-28 once
// clients use forge.search.*.
export const GitHubSearchRequestSchema = z.object({
  type: z.literal("github_search_request"),
  cwd: z.string(),
  query: z.string(),
  limit: z.number().int().min(1).max(50).optional(),
  kinds: z.array(GitHubSearchKindSchema).optional(),
  requestId: z.string(),
});

// ===== Forge Hub (spec 19 / ADR-0015) — Milestone A schemas =====================
// Standalone remote-forge management (NOT workspace-attached): these RPCs address a
// repo by forge+owner+name, never a `cwd`. Neutral shapes over the ForgeService
// registry (github/gitlab/gitea + a future bitbucket REST adapter).

export const ForgeConnectionSchema = z.object({
  /** Stable connection id assigned by the daemon. */
  id: z.string(),
  /** Forge registry id: "github" | "gitlab" | "bitbucket" | "gitea" | ... */
  forge: z.string(),
  host: z.string(),
  /** Account login/workspace as the forge reports it; null before first probe. */
  account: z.string().nullable(),
  /** How the daemon authenticates: a CLI (gh/glab/tea) or a stored token. */
  method: z.enum(["cli", "token"]),
  /** Neutral auth state (mirrors ForgeAuthState) plus token-expiry surface (19.3.4). */
  authState: z.enum(["authenticated", "token_expiring", "unauthenticated", "cli_missing", "error"]),
  scopes: z.array(z.string()).optional(),
  /** Epoch ms when a stored token expires; null/absent for CLI or non-expiring. */
  tokenExpiresAt_ms: z.number().nullable().optional(),
});

export const ForgeRepoSchema = z.object({
  forge: z.string(),
  owner: z.string(),
  name: z.string(),
  /** Connection this repo was fetched through, matching `ForgeConnection.id`
   *  (`${forge}:${host}`). Lets the app map a repo to its account for
   *  per-account browsing. Optional/additive so older payloads still parse. */
  connectionId: z.string().optional(),
  /** Account label for the connection (gh/glab login, Bitbucket workspace/owner);
   *  null/undefined when not cheaply known. */
  account: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  defaultBranch: z.string().nullable().optional(),
  visibility: z.enum(["public", "private", "internal", "unknown"]).optional(),
  openChangeRequests: z.number().int().optional(),
  /** Checks status of the default branch tip, if cheaply known (19.6.6). */
  checksStatus: z.enum(["none", "pending", "success", "failure"]).optional(),
  updatedAt_ms: z.number().nullable().optional(),
  url: z.string(),
});

/** A repo coordinate used by every repo-scoped Forge Hub RPC. */
export const ForgeRepoRefSchema = z.object({
  forge: z.string(),
  owner: z.string(),
  name: z.string(),
});

export const ForgeChangeRequestSummarySchema = z.object({
  number: z.number().int(),
  title: z.string(),
  url: z.string(),
  state: z.enum(["open", "draft", "merged", "closed"]),
  authorLogin: z.string().nullable().optional(),
  headRef: z.string().optional(),
  baseRef: z.string().optional(),
  labels: z.array(z.string()).optional(),
  reviewDecision: z.enum(["approved", "changes_requested", "pending"]).nullable().optional(),
  checksStatus: z.enum(["none", "pending", "success", "failure"]).optional(),
  updatedAt_ms: z.number().nullable().optional(),
  // Merge/conflict status for open PRs (§19.6): "conflicting" = the branch has
  // conflicts and cannot merge cleanly; "unknown" while the forge is still
  // computing mergeability. Populated best-effort from the forge list API.
  mergeable: z.enum(["mergeable", "conflicting", "unknown"]).optional(),
  // Up-front counts so the detail tabs show numbers without a per-PR fetch.
  commitCount: z.number().int().nullable().optional(),
  changedFilesCount: z.number().int().nullable().optional(),
});

export const ForgeChangeRequestFileSchema = z.object({
  path: z.string(),
  /** Previous path when the file was renamed. */
  previousPath: z.string().nullable().optional(),
  status: z.enum(["added", "modified", "removed", "renamed"]),
  additions: z.number().int(),
  deletions: z.number().int(),
  /** Unified diff patch for this file; null when the forge omits it (binary/too large). */
  patch: z.string().nullable().optional(),
});

export const ForgeConnectionListRequestSchema = z.object({
  type: z.literal("forge.connection.list.request"),
  requestId: z.string(),
});

export const ForgeConnectionAddRequestSchema = z.object({
  type: z.literal("forge.connection.add.request"),
  forge: z.string(),
  host: z.string().optional(),
  method: z.enum(["cli", "token"]),
  /** Only for method "token"; stored encrypted in the daemon, never echoed back. */
  token: z.string().optional(),
  requestId: z.string(),
});

export const ForgeConnectionRemoveRequestSchema = z.object({
  type: z.literal("forge.connection.remove.request"),
  connectionId: z.string(),
  requestId: z.string(),
});

export const ForgeRepoListRequestSchema = z.object({
  type: z.literal("forge.repo.list.request"),
  /** Restrict to one connection; omit to aggregate across all connections. */
  connectionId: z.string().optional(),
  query: z.string().optional(),
  limit: z.number().int().min(1).max(100).optional(),
  requestId: z.string(),
});

export const ForgeChangeRequestListRequestSchema = z.object({
  type: z.literal("forge.change_request.list.request"),
  repo: ForgeRepoRefSchema,
  state: z.enum(["open", "draft", "merged", "closed", "all"]).optional(),
  limit: z.number().int().min(1).max(100).optional(),
  requestId: z.string(),
});

export const ForgeChangeRequestFilesRequestSchema = z.object({
  type: z.literal("forge.change_request.files.request"),
  repo: ForgeRepoRefSchema,
  number: z.number().int(),
  requestId: z.string(),
});

// ===== end Forge Hub Milestone A request schemas ================================

// ===== Forge Hub — Milestone B schemas (code · review · merge · CI) =============
// Item schemas exported for parsing; response arrays stay z.array(z.unknown()) to keep
// the SessionOutbound discriminated union within TS's instantiation budget (see A note).
export const ForgeBranchSchema = z.object({
  name: z.string(),
  isDefault: z.boolean().optional(),
  commitSha: z.string().nullable().optional(),
  protected: z.boolean().optional(),
});

export const ForgeCommitSchema = z.object({
  sha: z.string(),
  subject: z.string(),
  authorLogin: z.string().nullable().optional(),
  authorName: z.string().nullable().optional(),
  committedAt_ms: z.number().nullable().optional(),
  checksStatus: z.enum(["none", "pending", "success", "failure"]).optional(),
});

/** One entry in a repo tree listing (a directory or file at a ref). */
export const ForgeTreeEntrySchema = z.object({
  name: z.string(),
  path: z.string(),
  type: z.enum(["dir", "file"]),
  size: z.number().nullable().optional(),
});

export const ForgePipelineRunSchema = z.object({
  id: z.string(),
  name: z.string(),
  status: z.enum([
    "success",
    "failed",
    "running",
    "pending",
    "canceled",
    "skipped",
    "manual",
    "created",
    "unknown",
  ]),
  ref: z.string().nullable().optional(),
  sha: z.string().nullable().optional(),
  trigger: z.string().nullable().optional(),
  actor: z.string().nullable().optional(),
  durationSeconds: z.number().nullable().optional(),
  createdAt_ms: z.number().nullable().optional(),
  url: z.string(),
});

export const ForgePipelineJobSchema = z.object({
  id: z.string(),
  name: z.string(),
  stage: z.string(),
  status: ForgePipelineRunSchema.shape.status,
  durationSeconds: z.number().nullable().optional(),
  url: z.string().nullable().optional(),
});

export const ForgePipelineStageSchema = z.object({
  name: z.string(),
  status: ForgePipelineRunSchema.shape.status,
  jobs: z.array(ForgePipelineJobSchema),
});

export const ForgePipelineDetailSchema = z.object({
  id: z.string(),
  status: ForgePipelineRunSchema.shape.status,
  ref: z.string().nullable().optional(),
  sha: z.string().nullable().optional(),
  /** Login/username of who triggered the pipeline run. */
  actor: z.string().nullable().optional(),
  url: z.string().nullable().optional(),
  stages: z.array(ForgePipelineStageSchema),
});

export const ForgeReviewActionSchema = z.enum(["approve", "request_changes", "comment"]);

export const ForgeMergeMethodSchema = z.enum(["merge", "squash", "rebase"]);

export const ForgeBranchListRequestSchema = z.object({
  type: z.literal("forge.branch.list.request"),
  repo: ForgeRepoRefSchema,
  limit: z.number().int().min(1).max(200).optional(),
  requestId: z.string(),
});

export const ForgeCommitListRequestSchema = z.object({
  type: z.literal("forge.commit.list.request"),
  repo: ForgeRepoRefSchema,
  ref: z.string().optional(),
  limit: z.number().int().min(1).max(100).optional(),
  requestId: z.string(),
});

export const ForgeCommitCompareRequestSchema = z.object({
  type: z.literal("forge.commit.compare.request"),
  repo: ForgeRepoRefSchema,
  base: z.string(),
  head: z.string(),
  requestId: z.string(),
});

export const ForgeTreeListRequestSchema = z.object({
  type: z.literal("forge.tree.list.request"),
  repo: ForgeRepoRefSchema,
  ref: z.string(),
  /** Directory to list; "" = repo root. */
  path: z.string(),
  requestId: z.string(),
});

export const ForgeFileGetRequestSchema = z.object({
  type: z.literal("forge.file.get.request"),
  repo: ForgeRepoRefSchema,
  ref: z.string(),
  path: z.string(),
  requestId: z.string(),
});

export const ForgeChangeRequestReviewRequestSchema = z.object({
  type: z.literal("forge.change_request.review.request"),
  repo: ForgeRepoRefSchema,
  number: z.number().int(),
  action: ForgeReviewActionSchema,
  body: z.string().optional(),
  requestId: z.string(),
});

export const ForgeChangeRequestMergeRequestSchema = z.object({
  type: z.literal("forge.change_request.merge.request"),
  repo: ForgeRepoRefSchema,
  number: z.number().int(),
  method: ForgeMergeMethodSchema,
  requestId: z.string(),
});

export const ForgePipelineListRequestSchema = z.object({
  type: z.literal("forge.pipeline.list.request"),
  repo: ForgeRepoRefSchema,
  ref: z.string().optional(),
  limit: z.number().int().min(1).max(100).optional(),
  requestId: z.string(),
});

export const ForgePipelineGetRequestSchema = z.object({
  type: z.literal("forge.pipeline.get.request"),
  repo: ForgeRepoRefSchema,
  runId: z.string(),
  requestId: z.string(),
});

export const ForgeJobLogRequestSchema = z.object({
  type: z.literal("forge.job.log.request"),
  repo: ForgeRepoRefSchema,
  jobId: z.string(),
  requestId: z.string(),
});

export const ForgePipelineRerunRequestSchema = z.object({
  type: z.literal("forge.pipeline.rerun.request"),
  repo: ForgeRepoRefSchema,
  runId: z.string(),
  onlyFailed: z.boolean().optional(),
  requestId: z.string(),
});

export const ForgePipelineCancelRequestSchema = z.object({
  type: z.literal("forge.pipeline.cancel.request"),
  repo: ForgeRepoRefSchema,
  runId: z.string(),
  requestId: z.string(),
});

export const ForgeJobPlayRequestSchema = z.object({
  type: z.literal("forge.job.play.request"),
  repo: ForgeRepoRefSchema,
  jobId: z.string(),
  requestId: z.string(),
});

// ===== end Forge Hub Milestone B request schemas ================================

// ===== Forge Hub — Milestone C schemas (auto-merge · artifacts · releases · issues) =
export const ForgeArtifactSchema = z.object({
  id: z.string(),
  name: z.string(),
  sizeBytes: z.number().nullable().optional(),
  url: z.string().nullable().optional(),
  expiresAt_ms: z.number().nullable().optional(),
});

export const ForgeReleaseAssetSchema = z.object({
  name: z.string(),
  url: z.string(),
  sizeBytes: z.number().nullable().optional(),
});

export const ForgeReleaseSchema = z.object({
  id: z.string(),
  tagName: z.string(),
  name: z.string().nullable().optional(),
  /** Release notes / body; only populated by the release-detail RPC (forge.release.get). */
  body: z.string().nullable().optional(),
  isDraft: z.boolean().optional(),
  isPrerelease: z.boolean().optional(),
  publishedAt_ms: z.number().nullable().optional(),
  /** Login/username of who published the release. */
  authorLogin: z.string().nullable().optional(),
  url: z.string(),
  assets: z.array(ForgeReleaseAssetSchema).optional(),
});

export const ForgeTagSchema = z.object({
  name: z.string(),
  commitSha: z.string().nullable().optional(),
  url: z.string().nullable().optional(),
});

export const ForgeIssueSchema = z.object({
  number: z.number().int(),
  title: z.string(),
  url: z.string(),
  state: z.enum(["open", "closed"]),
  authorLogin: z.string().nullable().optional(),
  labels: z.array(z.string()).optional(),
  commentCount: z.number().int().optional(),
  updatedAt_ms: z.number().nullable().optional(),
});

// One comment on an issue; only populated by the issue-detail RPC (forge.issue.get).
export const ForgeIssueCommentSchema = z.object({
  author: z.string().nullable().optional(),
  body: z.string(),
  createdAt_ms: z.number().nullable().optional(),
});

// Full issue: the list summary fields PLUS body + comments, populated by forge.issue.get.
export const ForgeIssueDetailSchema = ForgeIssueSchema.extend({
  body: z.string().nullable().optional(),
  createdAt_ms: z.number().nullable().optional(),
  comments: z.array(ForgeIssueCommentSchema).optional(),
});

export const ForgeSetAutoMergeRequestSchema = z.object({
  type: z.literal("forge.change_request.set_auto_merge.request"),
  repo: ForgeRepoRefSchema,
  number: z.number().int(),
  enabled: z.boolean(),
  method: ForgeMergeMethodSchema,
  requestId: z.string(),
});

export const ForgeArtifactListRequestSchema = z.object({
  type: z.literal("forge.artifact.list.request"),
  repo: ForgeRepoRefSchema,
  runId: z.string(),
  requestId: z.string(),
});

export const ForgeArtifactDownloadRequestSchema = z.object({
  type: z.literal("forge.artifact.download.request"),
  repo: ForgeRepoRefSchema,
  artifactId: z.string(),
  requestId: z.string(),
});

export const ForgeReleaseListRequestSchema = z.object({
  type: z.literal("forge.release.list.request"),
  repo: ForgeRepoRefSchema,
  limit: z.number().int().min(1).max(100).optional(),
  requestId: z.string(),
});

export const ForgeTagListRequestSchema = z.object({
  type: z.literal("forge.tag.list.request"),
  repo: ForgeRepoRefSchema,
  limit: z.number().int().min(1).max(200).optional(),
  requestId: z.string(),
});

export const ForgeIssueListRequestSchema = z.object({
  type: z.literal("forge.issue.list.request"),
  repo: ForgeRepoRefSchema,
  state: z.enum(["open", "closed", "all"]).optional(),
  limit: z.number().int().min(1).max(100).optional(),
  requestId: z.string(),
});

export const ForgeIssueCreateRequestSchema = z.object({
  type: z.literal("forge.issue.create.request"),
  repo: ForgeRepoRefSchema,
  title: z.string(),
  body: z.string().optional(),
  requestId: z.string(),
});

export const ForgeIssueCommentRequestSchema = z.object({
  type: z.literal("forge.issue.comment.request"),
  repo: ForgeRepoRefSchema,
  number: z.number().int(),
  body: z.string(),
  requestId: z.string(),
});

export const ForgeIssueCloseRequestSchema = z.object({
  type: z.literal("forge.issue.close.request"),
  repo: ForgeRepoRefSchema,
  number: z.number().int(),
  requestId: z.string(),
});

export const ForgeIssueGetRequestSchema = z.object({
  type: z.literal("forge.issue.get.request"),
  repo: ForgeRepoRefSchema,
  number: z.number().int(),
  requestId: z.string(),
});

// A repository member/collaborator. `id` is the forge-native member id needed for
// remove (GitLab user id, GitHub login, Bitbucket account uuid); `login` is the
// display handle. `role` is a neutral access level shared across forges.
export const ForgeMemberRoleSchema = z.enum(["read", "triage", "write", "maintain", "admin"]);

export const ForgeMemberSchema = z.object({
  id: z.string(),
  login: z.string(),
  name: z.string().nullable().optional(),
  avatarUrl: z.string().nullable().optional(),
  role: ForgeMemberRoleSchema,
  roleLabel: z.string(),
  state: z.enum(["active", "invited"]).optional(),
  url: z.string().nullable().optional(),
});

export const ForgeMemberListRequestSchema = z.object({
  type: z.literal("forge.member.list.request"),
  repo: ForgeRepoRefSchema,
  requestId: z.string(),
});

export const ForgeMemberAddRequestSchema = z.object({
  type: z.literal("forge.member.add.request"),
  repo: ForgeRepoRefSchema,
  username: z.string(),
  role: ForgeMemberRoleSchema,
  requestId: z.string(),
});

export const ForgeMemberRemoveRequestSchema = z.object({
  type: z.literal("forge.member.remove.request"),
  repo: ForgeRepoRefSchema,
  // forge-native member id (login for github, user id for gitlab, uuid for bitbucket)
  memberId: z.string(),
  requestId: z.string(),
});

// ===== Autonomous run (autorun) — spec 20 / ADR-0017 ==========================
// Autonomous mode is a switch ON an EXISTING agent's chat: while on, the daemon re-invokes
// the SAME agent/session turn-after-turn (keeping its open browser tab + context) so it
// keeps working toward what the user asked in chat — until it reports done / nothing new,
// or the user turns it off. Keyed by agentId. There is NO objective/budget/config on the
// wire: the goal is the conversation; safety caps live inside the daemon. `doneItems` is
// the compact "already did this" record fed back each turn so it never repeats/spams.
export const AutorunStatusSchema = z.enum(["running", "stopped"]);

export const AutorunStopReasonSchema = z.enum([
  "done", // the agent reported the goal is fully complete
  "nothing-new", // no new work to do (e.g. no new replies / accounts) — soft stop
  "no-progress", // repeated turns with no forward movement — guard
  "error", // repeated failures
  "guard", // hit a hidden safety cap (max turns / cost / wall-clock)
  "user", // the user toggled it off
]);

export const AutorunStateSchema = z.object({
  agentId: z.string(),
  status: AutorunStatusSchema,
  iteration: z.number().int(),
  startedAt_ms: z.number().int().nullable().optional(),
  updatedAt_ms: z.number().int().nullable().optional(),
  // Last time the agent made real forward progress (did a new thing).
  lastActivityAt_ms: z.number().int().nullable().optional(),
  // Compact running record of concrete things already done (anti-repeat). Streamed so the
  // chat can show "what it's done so far"; NOT a user-editable form.
  doneItems: z.array(z.string()),
  // One-line summary of the most recent turn.
  lastNote: z.string().nullable().optional(),
  // Read-only accumulated model spend for display (no budget input from the user).
  spendUsd: z.number(),
  stopReason: AutorunStopReasonSchema.nullable().optional(),
  stopDetail: z.string().nullable().optional(),
});

// Turn autonomous mode ON for the agent the user is chatting with.
export const AutorunStartRequestSchema = z.object({
  type: z.literal("autorun.start.request"),
  agentId: z.string(),
  requestId: z.string(),
});

export const AutorunStopRequestSchema = z.object({
  type: z.literal("autorun.stop.request"),
  agentId: z.string(),
  requestId: z.string(),
});

export const AutorunGetRequestSchema = z.object({
  type: z.literal("autorun.get.request"),
  agentId: z.string(),
  requestId: z.string(),
});

export const AutorunListRequestSchema = z.object({
  type: z.literal("autorun.list.request"),
  requestId: z.string(),
});

// ===== Session sharing (spec 21 / ADR-0018) — HOST-side surface ==============
// Host shares ONE agent's chat out via a Cloudflare quick tunnel; guests join a scoped web
// app with a 6-digit code. These messages are host↔daemon over the main /ws. The guest↔
// scoped-server wire is a separate protocol (session-share/guest-protocol.ts).
export const SessionShareStatusSchema = z.enum(["active", "revoked", "expired"]);

export const SessionShareMemberSchema = z.object({
  memberId: z.string(),
  kind: z.enum(["host", "guest"]),
  label: z.string(),
  joinedAt_ms: z.number().int(),
  lastSeen_ms: z.number().int(),
  typing: z.boolean(),
  // Human-readable guest device, parsed from the browser User-Agent (e.g. "Chrome on macOS").
  device: z.string().optional(),
});

// A guest who opened the link and asked to join. The host must Accept/Reject first (spec
// §21.5); on accept the daemon mints a 6-digit `code` (shown ONLY to the host, who relays it
// to the guest). `pending` = awaiting host decision; `approved` = code issued, awaiting the
// guest to enter it. The code is minted by the DAEMON (single source) so dialogs on multiple
// host devices never conflict.
export const SessionShareRequestSchema = z.object({
  requestId: z.string(),
  label: z.string(),
  requestedAt_ms: z.number().int(),
  status: z.enum(["pending", "approved"]),
  code: z.string().nullable().optional(),
  // Guest device parsed from the User-Agent, so the host knows who is asking / entering the code.
  device: z.string().optional(),
  // Wrong-code attempts on this approved request, and lockout expiry — surfaced so the host sees a
  // guest fumbling or being brute-forced (spec §21.8).
  failedAttempts: z.number().int().optional(),
  lockedUntil_ms: z.number().int().nullable().optional(),
  // When the minted 6-digit code expires (Unix ms). The host + guest show a countdown; after this
  // the guest must request a fresh code. Null/absent for pending (not-yet-approved) requests.
  codeExpiresAt_ms: z.number().int().nullable().optional(),
});

// A message a guest sent into the shared session — so the host can see who (name + device) sent
// what, since the agent timeline itself carries no guest attribution (spec §21.6/§21.7).
export const SessionShareActivitySchema = z.object({
  memberId: z.string(),
  label: z.string(),
  device: z.string().optional(),
  text: z.string(),
  at_ms: z.number().int(),
});

// What a guest may do in a share (spec §21 / ADR-0019). `chat` is always on; the rest are granted
// by the host at connect time or live via set-options, and enforced at the daemon dispatch.
export const SessionShareCapabilitiesSchema = z.object({
  chat: z.boolean(),
  files: z.boolean(),
  terminal: z.boolean(),
  modelMode: z.boolean(),
  // Read-only chat: the guest can watch the conversation but not send (no composer). Default false.
  // When true, the guest scope excludes send/model/mode/cancel and the guest UI hides the composer.
  readOnly: z.boolean().default(false),
  // Artifacts (Canvas): the guest sees an Artifacts tab that renders the code/HTML/SVG/diagrams the
  // agent produced. Derived from the shared timeline the guest already receives (no extra scope).
  artifacts: z.boolean().default(false),
});

// Partial capabilities for create/set-options requests. Do NOT use SessionShareCapabilitiesSchema
// .partial() here: zod's `.partial()` keeps each field's `.default(false)`, so parsing a patch like
// `{ files: false }` would ALSO inject `readOnly: false` + `artifacts: false` and silently reset
// those siblings (the zod default trap). This explicit all-optional, no-default schema leaves omitted
// keys `undefined` so a live toggle only changes the one capability it names.
export const SessionShareCapabilitiesPatchSchema = z.object({
  chat: z.boolean().optional(),
  files: z.boolean().optional(),
  terminal: z.boolean().optional(),
  modelMode: z.boolean().optional(),
  readOnly: z.boolean().optional(),
  artifacts: z.boolean().optional(),
});

export const SessionShareSchema = z.object({
  shareId: z.string(),
  agentId: z.string(),
  status: SessionShareStatusSchema,
  // The public tunnel URL guests open; null until the tunnel is up.
  tunnelUrl: z.string().nullable().optional(),
  createdAt_ms: z.number().int(),
  expiresAt_ms: z.number().int(),
  // Options (spec 21.6/21.7); all default OFF for safety.
  shareFullHistory: z.boolean(),
  shareDraftPreview: z.boolean(),
  requireHostApproval: z.boolean(),
  // When ON, guests may change the agent's model/mode from the web surface (spec §21.6). Default
  // OFF: the guest surface shows no model/mode control and the daemon rejects guest set-mode/
  // set-model. The host grants this at connect time and can toggle it live via set-options.
  allowGuestModelMode: z.boolean(),
  // Capabilities the guest surface may use (ADR-0019). `modelMode` mirrors allowGuestModelMode.
  capabilities: SessionShareCapabilitiesSchema,
  // Guests awaiting host Accept/Reject, and approved ones with their code (host-only).
  pendingRequests: z.array(SessionShareRequestSchema),
  members: z.array(SessionShareMemberSchema),
  // Recent guest-sent messages (capped), so the host sees who sent what.
  recentActivity: z.array(SessionShareActivitySchema),
});

export const SessionShareCreateRequestSchema = z.object({
  type: z.literal("session.share.create.request"),
  agentId: z.string(),
  shareFullHistory: z.boolean().optional(),
  shareDraftPreview: z.boolean().optional(),
  requireHostApproval: z.boolean().optional(),
  allowGuestModelMode: z.boolean().optional(),
  capabilities: SessionShareCapabilitiesPatchSchema.optional(),
  requestId: z.string(),
});

// Host toggles share options live (spec §21.6) — currently the model/mode grant. Effective
// immediately for connected guests (the guest surface shows/hides its model/mode control).
export const SessionShareSetOptionsRequestSchema = z.object({
  type: z.literal("session.share.set_options.request"),
  shareId: z.string(),
  allowGuestModelMode: z.boolean().optional(),
  capabilities: SessionShareCapabilitiesPatchSchema.optional(),
  requestId: z.string(),
});

export const SessionShareStopRequestSchema = z.object({
  type: z.literal("session.share.stop.request"),
  shareId: z.string(),
  requestId: z.string(),
});

export const SessionShareListRequestSchema = z.object({
  type: z.literal("session.share.list.request"),
  requestId: z.string(),
});

export const SessionShareKickRequestSchema = z.object({
  type: z.literal("session.share.kick.request"),
  shareId: z.string(),
  memberId: z.string(),
  requestId: z.string(),
});

// Host Accept/Reject of a guest's join request (spec §21.5). `joinRequestId` identifies the
// pending request; `accept:true` mints + reveals the 6-digit code to the host.
export const SessionShareRespondRequestSchema = z.object({
  type: z.literal("session.share.respond.request"),
  shareId: z.string(),
  joinRequestId: z.string(),
  accept: z.boolean(),
  requestId: z.string(),
});

export const ForgeCliStatusRequestSchema = z.object({
  type: z.literal("forge.cli.status.request"),
  forge: z.string(),
  host: z.string().optional(),
  requestId: z.string(),
});

export const ForgeCliInstallRequestSchema = z.object({
  type: z.literal("forge.cli.install.request"),
  forge: z.string(),
  host: z.string().optional(),
  requestId: z.string(),
});

export const ForgeConnectionLoginRequestSchema = z.object({
  type: z.literal("forge.connection.login.request"),
  forge: z.string(),
  host: z.string().optional(),
  requestId: z.string(),
});

// The requestId here is a NEW id for the cancel call; targetRequestId names the
// login request whose pty should be aborted.
export const ForgeConnectionLoginCancelRequestSchema = z.object({
  type: z.literal("forge.connection.login.cancel.request"),
  targetRequestId: z.string(),
  requestId: z.string(),
});

// ===== end Forge Hub Milestone C request schemas ================================

// ===== Forge Hub — Milestone D schemas (create/close change request · create/get release) =
export const ForgeChangeRequestCreateRequestSchema = z.object({
  type: z.literal("forge.change_request.create.request"),
  repo: ForgeRepoRefSchema,
  base: z.string(),
  head: z.string(),
  title: z.string(),
  body: z.string().optional(),
  draft: z.boolean().optional(),
  requestId: z.string(),
});

export const ForgeChangeRequestCloseRequestSchema = z.object({
  type: z.literal("forge.change_request.close.request"),
  repo: ForgeRepoRefSchema,
  number: z.number().int(),
  requestId: z.string(),
});

export const ForgeReleaseCreateRequestSchema = z.object({
  type: z.literal("forge.release.create.request"),
  repo: ForgeRepoRefSchema,
  tagName: z.string(),
  name: z.string().optional(),
  body: z.string().optional(),
  draft: z.boolean().optional(),
  prerelease: z.boolean().optional(),
  /** Commitish/branch the tag is cut from; forge default (HEAD of default branch) when omitted. */
  target: z.string().optional(),
  requestId: z.string(),
});

export const ForgeReleaseGetRequestSchema = z.object({
  type: z.literal("forge.release.get.request"),
  repo: ForgeRepoRefSchema,
  tagName: z.string(),
  requestId: z.string(),
});

// ===== end Forge Hub Milestone D request schemas ================================

export const DirectorySuggestionsRequestSchema = z.object({
  type: z.literal("directory_suggestions_request"),
  query: z.string(),
  cwd: z.string().optional(),
  includeFiles: z.boolean().optional(),
  includeDirectories: z.boolean().optional(),
  matchMode: z.enum(["fuzzy", "suffix"]).optional(),
  limit: z.number().int().min(1).max(100).optional(),
  requestId: z.string(),
});

export const JAgentDeskWorktreeListRequestSchema = z.object({
  type: z.literal("jagentdesk_worktree_list_request"),
  cwd: z.string().optional(),
  repoRoot: z.string().optional(),
  requestId: z.string(),
});

export const JAgentDeskWorktreeArchiveRequestSchema = z.object({
  type: z.literal("jagentdesk_worktree_archive_request"),
  worktreePath: z.string().optional(),
  repoRoot: z.string().optional(),
  branchName: z.string().optional(),
  // COMPAT(worktreeArchiveWorkspaceId): added in v0.1.97, drop the optional gate when floor >= v0.1.97.
  // Explicit workspace record to archive. A directory can back multiple workspaces
  // (Model B), so resolving the target by cwd alone picks the wrong record. When
  // present the daemon archives this exact workspace; when absent it falls back to
  // resolving by worktreePath, preferring the worktree-kind record on a cwd tie.
  workspaceId: z.string().optional(),
  // COMPAT(worktreeArchiveScope): added in v0.1.97, drop the gate when floor >= v0.1.97.
  // Scope of the archive operation. "workspace" archives a single workspace record
  // (today's default UI behavior). "worktree" archives every active workspace whose
  // cwd resolves to the target directory, then removes the directory if it is
  // JAgentDesk-owned. Omitted/unknown values default to "workspace" for old-client safety.
  scope: z.enum(["workspace", "worktree"]).optional().default("workspace"),
  force: z.boolean().optional(),
  // COMPAT(worktreeDiskDeletion): added in v0.1.97, ignored as of v0.1.97
  // (disk removal derived from scope + last-reference + ownership); field
  // retained for wire parse-compat, drop when floor >= v0.1.97.
  deleteWorktreeFromDisk: z.boolean().optional().default(false),
  requestId: z.string(),
});

export const FirstAgentContextSchema = z.object({
  prompt: z.string().optional(),
  attachments: AgentAttachmentsSchema,
});

export const CreateJAgentDeskWorktreeRequestSchema = z.object({
  type: z.literal("create_jagentdesk_worktree_request"),
  cwd: z.string(),
  projectId: z.string().optional(),
  worktreeSlug: z.string().optional(),
  nameContext: z.string().optional(),
  attachments: AgentAttachmentsSchema.optional(),
  firstAgentContext: FirstAgentContextSchema.optional(),
  refName: z.string().min(1).optional(),
  action: z.enum(["branch-off", "checkout"]).optional(),
  checkoutSource: ChangeRequestCheckoutSourceSchema.optional(),
  // COMPAT(githubPrNumber): added in v0.1.106, remove after 2026-12-28 once
  // clients send checkoutSource: { kind: "change_request", forge, number }.
  githubPrNumber: z.number().int().positive().optional(),
  requestId: z.string(),
});

export const WorkspaceSetupSubscribeRequestSchema = z.object({
  type: z.literal("workspace.setup.subscribe.request"),
  workspaceId: z.string(),
  requestId: z.string(),
});

export const WorkspaceSetupStatusRequestSchema = z.object({
  type: z.literal("workspace_setup_status_request"),
  workspaceId: z.string(),
  requestId: z.string(),
});

// COMPAT(desktopEditorBridge): added in v0.1.88, remove after 2026-12-03 once old clients no longer call daemon editor RPCs.
export const LegacyListAvailableEditorsRequestSchema = z.object({
  type: z.literal("list_available_editors_request"),
  requestId: z.string(),
});

export const LegacyOpenInEditorRequestSchema = z.object({
  type: z.literal("open_in_editor_request"),
  path: z.string(),
  editorId: z.string().trim().min(1),
  mode: z.enum(["open", "reveal"]).optional(),
  cwd: z.string().optional(),
  requestId: z.string(),
});

export const OpenProjectRequestSchema = z.object({
  type: z.literal("open_project_request"),
  // Path used only for workspace lookup/creation. Use the returned workspace.id for all subsequent references.
  cwd: z.string(),
  requestId: z.string(),
});

// Smallest shorthand repo path is "a/b": owner, slash, repository.
const MIN_REPOSITORY_PATH_LENGTH = 3;

export const ProjectAddRequestSchema = z.object({
  type: z.literal("project.add.request"),
  cwd: z.string(),
  requestId: z.string(),
});

export const ProjectCreateDirectoryRequestSchema = z.object({
  type: z.literal("project.create_directory.request"),
  parentPath: z.string(),
  name: z.string(),
  requestId: z.string(),
});

export const GithubRepositorySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  nameWithOwner: z.string().min(MIN_REPOSITORY_PATH_LENGTH),
  description: z.string().nullable(),
  visibility: z.enum(["public", "private", "internal"]),
  updatedAt: z.string(),
  cloneUrl: z.string().min(MIN_REPOSITORY_PATH_LENGTH),
});

export const WorkspaceGithubSearchRepositoriesRequestSchema = z.object({
  type: z.literal("workspace.github.search_repositories.request"),
  query: z.string(),
  limit: z.number().int().min(1).max(50).optional(),
  requestId: z.string(),
});

export const ProjectGithubCloneProtocolSchema = z.enum(["https", "ssh"]);

export const ProjectGithubCloneRequestSchema = z.object({
  type: z.literal("project.github.clone.request"),
  repo: z.string().trim().min(MIN_REPOSITORY_PATH_LENGTH),
  cloneProtocol: ProjectGithubCloneProtocolSchema.optional(),
  targetDirectory: z.string().trim().min(1),
  requestId: z.string(),
});

export const ArchiveWorkspaceRequestSchema = z.object({
  type: z.literal("archive_workspace_request"),
  workspaceId: z.string(),
  force: z.boolean().optional(),
  requestId: z.string(),
});

// Create a new workspace record. Unlike open_project, this never deduplicates by
// directory: it always produces a fresh workspace. The source discriminates
// between an existing local directory and a newly created jagentdesk worktree.
export const WorkspaceCreateRequestSchema = z.object({
  background: z.boolean().optional(),
  callerAgentId: z.string().optional(),
  internal: z.boolean().optional(),
  idempotencyKey: z.string().min(1).max(512).optional(),
  type: z.literal("workspace.create.request"),
  workspaceId: z
    .string()
    .regex(/^wks_[a-f0-9]{16}$/)
    .optional(),
  agent: WorkspaceInitialAgentSchema.optional(),
  subscribe: z.boolean().optional(),
  requestId: z.string(),
  // Optional user-set title applied to the created workspace.
  title: z.string().optional(),
  metadata: EntityMetadataSchema.optional(),
  // Optional prompt context for workspace-level name/branch generation.
  firstAgentContext: FirstAgentContextSchema.optional(),
  source: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("directory"),
      // Path of the existing checkout/directory to back the workspace.
      path: z.string(),
      projectId: z.string().optional(),
    }),
    z.object({
      kind: z.literal("worktree"),
      // The project whose repo the worktree is cut from.
      cwd: z.string().optional(),
      projectId: z.string().optional(),
      action: z.enum(["branch-off", "checkout"]).optional(),
      // Target branch for checkout, or base ref for branch-off.
      refName: z.string().min(1).optional(),
      baseBranch: z.string().optional(),
      // New branch name for branch-off. The worktree path may use a different slug.
      branchName: z.string().min(1).optional(),
      checkoutSource: ChangeRequestCheckoutSourceSchema.optional(),
      // COMPAT(githubPrNumber): added in v0.1.106, remove after 2026-12-28 once
      // clients send checkoutSource.
      githubPrNumber: z.number().int().positive().optional(),
      worktreeSlug: z.string().optional(),
    }),
  ]),
});

export const WorkspaceClearAttentionRequestSchema = z.object({
  type: z.literal("workspace.clear_attention.request"),
  workspaceId: z.union([z.string(), z.array(z.string())]),
  requestId: z.string(),
});

// Highlighted diff token schema
// Note: style can be a compound class name (e.g., "heading meta") from the syntax highlighter
const HighlightTokenSchema = z.object({
  text: z.string(),
  style: z.string().nullable(),
});

const DiffLineSchema = z.object({
  type: z.enum(["add", "remove", "context", "header"]),
  content: z.string(),
  tokens: z.array(HighlightTokenSchema).optional(),
});

const DiffHunkSchema = z.object({
  oldStart: z.number(),
  oldCount: z.number(),
  newStart: z.number(),
  newCount: z.number(),
  lines: z.array(DiffLineSchema),
});

const ParsedDiffFileSchema = z.object({
  path: z.string(),
  isNew: z.boolean(),
  isDeleted: z.boolean(),
  additions: z.number(),
  deletions: z.number(),
  hunks: z.array(DiffHunkSchema),
  status: z.enum(["ok", "too_large", "binary"]).optional(),
});

const FileExplorerEntrySchema = z.object({
  name: z.string(),
  path: z.string(),
  kind: z.enum(["file", "directory"]),
  size: z.number(),
  modifiedAt: z.string(),
});

const FileExplorerFileSchema = z.object({
  path: z.string(),
  kind: z.enum(["text", "image", "binary"]),
  encoding: z.enum(["utf-8", "base64", "none"]),
  content: z.string().optional(),
  mimeType: z.string().optional(),
  size: z.number(),
  modifiedAt: z.string(),
  revision: z.string().optional(),
});

const FileExplorerDirectorySchema = z.object({
  path: z.string(),
  entries: z.array(FileExplorerEntrySchema),
});

export const FileExplorerRequestSchema = z.object({
  type: z.literal("file_explorer_request"),
  cwd: z.string(),
  path: z.string().optional(),
  mode: z.enum(["list", "file"]),
  requestId: z.string(),
  acceptBinary: z.boolean().optional(),
  maxBytes: z.number().int().positive().optional(),
});

export const FileVersionSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("ready"),
    cwd: z.string(),
    path: z.string(),
    size: z.number().int().nonnegative(),
    modifiedAt: z.string(),
    revision: z.string().optional(),
    // Classified from the extension and the first bytes, so a client can choose how to open the
    // file before reading it.
    kind: z.enum(["text", "image", "binary"]).optional(),
    mimeType: z.string().optional(),
  }),
  z.object({
    status: z.literal("missing"),
    cwd: z.string(),
    path: z.string(),
  }),
  z.object({
    status: z.literal("error"),
    cwd: z.string(),
    path: z.string(),
    error: z.string(),
  }),
]);

export const FileSubscribeRequestSchema = z.object({
  type: z.literal("fs.file.subscribe.request"),
  cwd: z.string(),
  path: z.string(),
  subscriptionId: z.string(),
  requestId: z.string(),
});

export const FileUnsubscribeRequestSchema = z.object({
  type: z.literal("fs.file.unsubscribe.request"),
  subscriptionId: z.string(),
  requestId: z.string(),
});

export const FileWriteRequestSchema = z.object({
  type: z.literal("fs.file.write.request"),
  cwd: z.string(),
  path: z.string(),
  content: z.string(),
  // COMPAT(fileByteWrites): added in v0.13.0. Daemons without the feature write `content` as text.
  contentEncoding: z.enum(["utf-8", "base64"]).optional(),
  expectedModifiedAt: z.string(),
  expectedRevision: z.string().optional(),
  requestId: z.string(),
});

export const ProjectIconRequestSchema = z.object({
  type: z.literal("project_icon_request"),
  cwd: z.string(),
  requestId: z.string(),
});

export const ProjectIconGetRequestSchema = z.object({
  type: z.literal("project.icon.get.request"),
  projectId: z.string(),
  requestId: z.string(),
});

export const NetworkTunnelCreateTicketRequestSchema = z.object({
  type: z.literal("network.tunnel.create_ticket.request"),
  requestId: z.string(),
});

export const FileDownloadTokenRequestSchema = z.object({
  type: z.literal("file_download_token_request"),
  cwd: z.string(),
  path: z.string(),
  requestId: z.string(),
});

export const FileUploadRequestSchema = z.object({
  type: z.literal("file.upload.request"),
  fileName: z.string().min(1),
  mimeType: z.string().min(1),
  size: z.number().int().nonnegative(),
  modifiedAt: z.string(),
  requestId: z.string(),
});

export const ClearAgentAttentionMessageSchema = z.object({
  type: z.literal("clear_agent_attention"),
  agentId: z.union([z.string(), z.array(z.string())]),
  requestId: z.string().optional(),
});

export const ClientHeartbeatMessageSchema = z.object({
  type: z.literal("client_heartbeat"),
  deviceType: z.enum(["web", "mobile"]),
  focusedAgentId: z.string().nullable(),
  // COMPAT(terminalFocusHeartbeat): added in v0.1.97, remove optional default after 2026-12-13 once old clients no longer send heartbeats without terminal focus.
  focusedTerminalId: z.string().nullable().optional().default(null),
  lastActivityAt: z.string(),
  appVisible: z.boolean(),
  appVisibilityChangedAt: z.string().optional(),
});

export const PingMessageSchema = z.object({
  type: z.literal("ping"),
  requestId: z.string(),
  clientSentAt: z.number().int().optional(),
});

const ListCommandsDraftConfigSchema = z.object({
  provider: AgentProviderSchema,
  cwd: z.string(),
  modeId: z.string().optional(),
  model: z.string().optional(),
  thinkingOptionId: z.string().optional(),
  // COMPAT(featureValues): added in v0.15.0, remove after 2027-05-01. Folded into providerOptions.
  featureValues: z.record(z.string(), z.unknown()).optional(),
  providerOptions: ProviderOptionsSchema.optional(),
});

export const ListProviderFeaturesRequestMessageSchema = z.object({
  type: z.literal("list_provider_features_request"),
  draftConfig: ListCommandsDraftConfigSchema,
  requestId: z.string(),
});

export const ProviderControlsListRequestMessageSchema = z.object({
  type: z.literal("provider.controls.list.request"),
  draftConfig: ListCommandsDraftConfigSchema,
  requestId: z.string(),
});

export const ListCommandsRequestSchema = z.object({
  type: z.literal("list_commands_request"),
  agentId: z.string(),
  draftConfig: ListCommandsDraftConfigSchema.optional(),
  requestId: z.string(),
});

export const RegisterPushTokenMessageSchema = z.object({
  type: z.literal("register_push_token"),
  token: z.string(),
  preferences: NotificationPreferencesSchema.optional(),
});

// ============================================================================
// Terminal Messages
// ============================================================================

export const ListTerminalsRequestSchema = z.object({
  type: z.literal("list_terminals_request"),
  cwd: z.string().optional(),
  workspaceId: z.string().optional(),
  requestId: z.string(),
});

export const SubscribeTerminalsRequestSchema = z.object({
  type: z.literal("subscribe_terminals_request"),
  cwd: z.string(),
  workspaceId: z.string().optional(),
});

export const UnsubscribeTerminalsRequestSchema = z.object({
  type: z.literal("unsubscribe_terminals_request"),
  cwd: z.string(),
  workspaceId: z.string().optional(),
});

export const TerminalDefaultColorsSchema = z.object({
  foreground: HexColorSchema,
  background: HexColorSchema,
  cursor: HexColorSchema.optional(),
});

export type TerminalDefaultColors = z.infer<typeof TerminalDefaultColorsSchema>;

export const CreateTerminalRequestSchema = z.object({
  type: z.literal("create_terminal_request"),
  cwd: z.string(),
  workspaceId: z.string().optional(),
  name: z.string().optional(),
  agentId: z.string().optional(),
  command: z.string().optional(),
  args: z.array(z.string()).optional(),
  // Initial active palette sent by the client when this terminal is created so
  // OSC 10/11/12 queries, DSR 996/997, and COLORFGBG match the active theme from
  // the first byte. Omitted by CLI/MCP/older clients, which retain dark defaults.
  defaultColors: TerminalDefaultColorsSchema.optional(),
  // Initial PTY size. Added in v0.1.107; the app no longer sends it (the estimate cache that fed
  // it was removed — the pane-focus resize claim sizes the PTY instead). Kept and honored
  // permanently: released v0.1.107 clients still send it, and programmatic callers may pass an
  // exact size. Daemons without it start at 80x24 and the first resize corrects that.
  size: z
    .object({
      rows: z.number().int().positive(),
      cols: z.number().int().positive(),
    })
    .optional(),
  requestId: z.string(),
});

export const RenameTerminalRequestSchema = z.object({
  type: z.literal("terminal.rename.request"),
  terminalId: z.string(),
  title: z.string(),
  requestId: z.string(),
});

export const StartWorkspaceScriptRequestSchema = z.object({
  type: z.literal("start_workspace_script_request"),
  workspaceId: z.string(),
  scriptName: z.string(),
  requestId: z.string(),
});

export const WorkspaceScriptListRequestSchema = z.object({
  type: z.literal("workspace.script.list.request"),
  workspaceId: z.string(),
  requestId: z.string(),
});

export const WorkspaceScriptStartRequestSchema = z.object({
  type: z.literal("workspace.script.start.request"),
  workspaceId: z.string(),
  scriptName: z.string(),
  requestId: z.string(),
});

export const WorkspaceScriptStopRequestSchema = z.object({
  type: z.literal("workspace.script.stop.request"),
  workspaceId: z.string(),
  scriptName: z.string(),
  requestId: z.string(),
});

// Paseo #11490: share a running workspace service through a tunnel provider. Tunnel provider
// built-ins are off by default (ADR-0079), so nothing is shared until the user turns one on.
export const WorkspaceScriptTunnelOpenRequestSchema = z.object({
  type: z.literal("workspace.script.tunnel.open.request"),
  workspaceId: z.string(),
  scriptName: z.string(),
  providerId: z.string().min(1).max(256),
  requestId: z.string(),
});

export const WorkspaceScriptTunnelCloseRequestSchema = z.object({
  type: z.literal("workspace.script.tunnel.close.request"),
  workspaceId: z.string(),
  scriptName: z.string(),
  requestId: z.string(),
});

export const SubscribeTerminalRequestSchema = z.object({
  type: z.literal("subscribe_terminal_request"),
  terminalId: z.string(),
  requestId: z.string(),
  restore: z
    .object({
      mode: z.enum(["live", "visible-snapshot", "full-snapshot"]),
      scrollbackLines: z.number().int().optional(),
      size: z
        .object({
          rows: z.number().int().positive(),
          cols: z.number().int().positive(),
        })
        .optional(),
    })
    .optional(),
});

export const UnsubscribeTerminalRequestSchema = z.object({
  type: z.literal("unsubscribe_terminal_request"),
  terminalId: z.string(),
});

const TerminalClientMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("input"), data: z.string() }),
  z.object({
    type: z.literal("resize"),
    rows: z.number(),
    cols: z.number(),
    intent: z.enum(["claim", "update"]).optional(),
  }),
  z.object({
    type: z.literal("mouse"),
    row: z.number(),
    col: z.number(),
    button: z.number(),
    action: z.enum(["down", "up", "move"]),
  }),
  z.object({
    type: z.literal("palette"),
    defaultColors: TerminalDefaultColorsSchema,
    intent: z.enum(["claim", "update"]).optional(),
  }),
]);

export const TerminalInputSchema = z.object({
  type: z.literal("terminal_input"),
  terminalId: z.string(),
  message: TerminalClientMessageSchema,
});

export const KillTerminalRequestSchema = z.object({
  type: z.literal("kill_terminal_request"),
  terminalId: z.string(),
  requestId: z.string(),
});

export const CaptureTerminalRequestSchema = z.object({
  type: z.literal("capture_terminal_request"),
  terminalId: z.string(),
  start: z.number().int().optional(),
  end: z.number().int().optional(),
  stripAnsi: z.boolean().default(true),
  requestId: z.string(),
});

export const HubExecutionAgentCreateRequestSchema = z.object({
  providerOptions: ProviderOptionsSchema.optional(),
  type: z.literal("hub.execution.agent.create.request"),
  requestId: z.string(),
  executionId: z.string(),
  provider: z.string(),
  cwd: z.string(),
  prompt: z.string(),
  workspaceId: z.string().optional(),
  model: z.string().optional(),
  modeId: z.string().optional(),
  thinkingOptionId: z.string().optional(),
  featureValues: z.record(z.string(), z.unknown()).optional(),
  env: z.record(z.string(), z.string()).optional(),
  mcpServers: z.record(z.string(), McpServerConfigSchema).optional(),
  worktree: CreateAgentWorktreeTargetSchema.optional(),
});

export type HubExecutionAgentCreateRequest = z.infer<typeof HubExecutionAgentCreateRequestSchema>;

export const HubExecutionControlActionSchema = z.enum(["interrupt", "archive"]);

export type HubExecutionControlAction = z.infer<typeof HubExecutionControlActionSchema>;

export const HubExecutionControlRequestSchema = z.object({
  type: z.literal("hub.execution.control.request"),
  requestId: z.string(),
  executionId: z.string(),
  action: HubExecutionControlActionSchema,
});

export type HubExecutionControlRequest = z.infer<typeof HubExecutionControlRequestSchema>;

// ===========================================================================
// Upstream v0.7.2 additions — shared data schemas + request messages.
// (Merged in during the 0.7.2 port; defined here so both request and response
// unions below can reference them.)
// ===========================================================================

/**
 * A named launch bundle: a provider plus the agent-config values a client would
 * otherwise set one control at a time. Field names mirror `AgentSessionConfig`
 * so applying a profile is a copy rather than a translation table.
 */
export { AgentProfileSchema, AgentSkillSelectionSchema } from "./agent-profile.js";
export type { AgentProfile, AgentSkillSelection } from "./agent-profile.js";

// Mirrors AgentModelDefinition minus `provider`/`thinkingOptions`, plus `thinkingSet`.
// Defined standalone (not via `.omit`) because the fork annotates
// AgentModelDefinitionSchema as `z.ZodType<...>`, which hides ZodObject methods.
export const CompactProviderSnapshotModelSchema = z.object({
  aliases: z.array(z.string()).optional(),
  isSelectable: z.boolean().optional(),
  id: z.string(),
  label: z.string(),
  description: z.string().optional(),
  isDefault: z.boolean().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  contextWindowMaxTokens: z.number().optional(),
  defaultThinkingOptionId: z.string().optional(),
  legacy: z.boolean().optional(),
  thinkingSet: z.number().int().nonnegative().optional(),
});

export const ProviderSnapshotThinkingSetSchema = z.object({
  options: z.array(AgentSelectOptionSchema),
  defaultOptionId: z.string().optional(),
});

export const CompactProviderSnapshotEntrySchema = ProviderSnapshotEntrySchema.omit({
  models: true,
}).extend({
  models: z.array(CompactProviderSnapshotModelSchema).optional(),
});

export const CompactProviderSnapshotSchema = z.object({
  entries: z.array(CompactProviderSnapshotEntrySchema),
  thinkingSets: z.array(ProviderSnapshotThinkingSetSchema),
});

export const WorkspaceLabelColorSchema = z.enum(WORKSPACE_LABEL_COLORS);

export const WorkspaceLabelDefinitionSchema = z.object({
  name: z.string(),
  color: WorkspaceLabelColorSchema,
});

const WorkspaceLabelSyncCursorSchema = z.object({
  generation: z.string(),
  afterSeq: z.number().int().nonnegative(),
});

const WorkspaceLabelSyncMetadataSchema = z.object({
  mode: z.enum(["snapshot", "changes"]),
  generation: z.string(),
  headSeq: z.number().int().nonnegative(),
  removals: z.array(z.object({ name: z.string(), seq: z.number().int().positive() })),
});

export const AgentSkillOperationSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("add"), name: z.string() }),
  z.object({ kind: z.literal("update"), name: z.string() }),
  z.object({ kind: z.literal("delete"), name: z.string() }),
]);

export type AgentSkillOperation = z.infer<typeof AgentSkillOperationSchema>;

export const AgentSkillsStatusSchema = z.object({
  state: z.enum(["not-installed", "up-to-date", "drift"]),
  ops: z.array(AgentSkillOperationSchema),
  available: z.array(z.string()),
  installed: z.array(z.string()),
  selection: AgentSkillSelectionSchema,
});

export type AgentSkillsStatus = z.infer<typeof AgentSkillsStatusSchema>;

export const AgentSkillsConfirmationSchema = z.object({ removals: z.array(z.string()) });

export type AgentSkillsConfirmation = z.infer<typeof AgentSkillsConfirmationSchema>;

export const AgentSkillsSaveResultSchema = AgentSkillsStatusSchema.extend({
  confirmationRequired: AgentSkillsConfirmationSchema.nullable(),
});

export type AgentSkillsSaveResult = z.infer<typeof AgentSkillsSaveResultSchema>;

/**
 * Every agent-config value a client can change in one shot. Each field is
 * optional and an omitted field is left alone; `null` on model and thinking
 * clears them, matching the single-field RPCs above.
 */
export const AgentConfigApplySchema = z.object({
  modelId: z.string().nullable().optional(),
  modeId: z.string().optional(),
  thinkingOptionId: z.string().nullable().optional(),
  // COMPAT(featureValues): added in v0.15.0, remove after 2027-05-01. Maps to an options patch.
  featureValues: z.record(z.string(), z.unknown()).optional(),
  /** Patch of the agent's own options: replaces top-level keys; `null` removes the key. */
  options: ProviderOptionsSchema.optional(),
});

export type AgentConfigApply = z.infer<typeof AgentConfigApplySchema>;

const HubExecutionAgentCreateErrorSchema = z.discriminatedUnion("code", [
  z.object({
    code: z.literal("provider_options_invalid"),
    provider: z.string(),
    issues: z.array(
      z.object({
        path: z.array(z.union([z.string(), z.number()])),
        message: z.string(),
      }),
    ),
    message: z.string(),
  }),
  z.object({
    code: z.literal("tool_policy_unsupported"),
    provider: z.string(),
    message: z.string(),
  }),
  z.object({
    code: z.literal("create_failed"),
    message: z.string(),
  }),
]);

export type HubExecutionAgentCreateError = z.infer<typeof HubExecutionAgentCreateErrorSchema>;

export const HubExecutionAgentValidationIssueSchema = z.object({
  path: z.array(z.union([z.string(), z.number()])),
  message: z.string(),
});

export type HubExecutionAgentValidationIssue = z.infer<
  typeof HubExecutionAgentValidationIssueSchema
>;

export const AgentSearchMatchFieldSchema = z.enum(["workspace", "title", "branch", "project"]);

export const AgentSearchMatchSchema = z.object({
  field: AgentSearchMatchFieldSchema,
  ranges: z.array(
    z.object({
      start: z.number().int().nonnegative(),
      length: z.number().int().positive(),
    }),
  ),
});

export type AgentSearchMatch = z.infer<typeof AgentSearchMatchSchema>;

// --- Request messages (join SessionInboundMessageSchema below) -------------

export const WorkspaceLabelListRequestSchema = z.object({
  type: z.literal("workspace.label.list.request"),
  requestId: z.string(),
  subscribe: z.object({ subscriptionId: z.string() }),
  sync: WorkspaceLabelSyncCursorSchema.optional(),
});

export const WorkspaceLabelAssignmentSetRequestSchema = z.object({
  type: z.literal("workspace.label.assignment.set.request"),
  requestId: z.string(),
  workspaceId: z.string(),
  label: WorkspaceLabelDefinitionSchema,
  assigned: z.boolean(),
});

export const WorkspaceLabelUpdateRequestSchema = z.object({
  type: z.literal("workspace.label.update.request"),
  requestId: z.string(),
  name: z.string(),
  newName: z.string().optional(),
  color: WorkspaceLabelColorSchema.optional(),
});

export const WorkspaceLabelDeleteRequestSchema = z.object({
  type: z.literal("workspace.label.delete.request"),
  requestId: z.string(),
  name: z.string(),
});

export const WorkspaceLabelDeleteInspectRequestSchema = z.object({
  type: z.literal("workspace.label.delete.inspect.request"),
  requestId: z.string(),
  name: z.string(),
});

export const DaemonConfigReloadRequestSchema = z.object({
  type: z.literal("daemon.config.reload.request"),
  requestId: z.string(),
});

export const DaemonAuthPasswordSetRequestSchema = z.object({
  type: z.literal("daemon.auth.password.set.request"),
  requestId: z.string(),
  password: z.string().nullable(),
  currentPassword: z.string().optional(),
});

export const HubManagementDaemonPermissionsUpdateRequestSchema = z.object({
  type: z.literal("hub.management.daemon.permissions.update.request"),
  requestId: z.string(),
  grant: z.array(DaemonPermissionSchema).default([]),
  revoke: z.array(DaemonPermissionSchema).default([]),
});

function agentSkillsRequest<const Type extends string>(type: Type) {
  return z.object({ type: z.literal(type), requestId: z.string() });
}

export const AgentSkillsGetStatusRequestSchema = agentSkillsRequest(
  "agent.skills.get_status.request",
);

export const AgentSkillsReconcileRequestSchema = agentSkillsRequest(
  "agent.skills.reconcile.request",
);

export const AgentSkillsUninstallRequestSchema = agentSkillsRequest(
  "agent.skills.uninstall.request",
);

export const AgentSkillsSaveSelectionRequestSchema = z.object({
  type: z.literal("agent.skills.save_selection.request"),
  requestId: z.string(),
  selection: AgentSkillSelectionSchema,
  confirmedRemovals: z.array(z.string()).optional(),
});

export const AgentSkillsImportLegacySelectionRequestSchema = z.object({
  type: z.literal("agent.skills.import_legacy_selection.request"),
  requestId: z.string(),
  selection: AgentSkillSelectionSchema,
});

export const CheckoutDiscardChangesRequestSchema = z.object({
  type: z.literal("checkout.discard_changes.request"),
  cwd: z.string(),
  paths: z.array(z.string()).min(1),
  requestId: z.string(),
});

export const FileEntryCreateRequestSchema = z.object({
  type: z.literal("fs.entry.create.request"),
  cwd: z.string(),
  parentPath: z.string(),
  name: z.string(),
  kind: z.enum(["file", "directory"]),
  requestId: z.string(),
});

export const FileEntryRenameRequestSchema = z.object({
  type: z.literal("fs.entry.rename.request"),
  cwd: z.string(),
  path: z.string(),
  name: z.string(),
  requestId: z.string(),
});

export const FileEntryDuplicateRequestSchema = z.object({
  type: z.literal("fs.entry.duplicate.request"),
  cwd: z.string(),
  path: z.string(),
  requestId: z.string(),
});

export const FileEntryDeleteRequestSchema = z.object({
  type: z.literal("fs.entry.delete.request"),
  cwd: z.string(),
  path: z.string(),
  requestId: z.string(),
});

export const PushUnregisterRequestSchema = z.object({
  type: z.literal("push.unregister.request"),
  token: z.string(),
  requestId: z.string(),
});

export const HubExecutionAgentValidateRequestSchema = z.object({
  type: z.literal("hub.execution.agent.validate.request"),
  requestId: z.string(),
  provider: z.string(),
  model: z.string().optional(),
  modeId: z.string().optional(),
  thinkingOptionId: z.string().optional(),
  providerOptions: ProviderOptionsSchema.optional(),
});

export type HubExecutionAgentValidateRequest = z.infer<
  typeof HubExecutionAgentValidateRequestSchema
>;

export const AgentConfigApplyRequestMessageSchema = z.object({
  type: z.literal("agent.config.apply.request"),
  agentId: z.string(),
  config: AgentConfigApplySchema,
  requestId: z.string(),
});

export const SessionEventSubscriptionSchema = z.enum([
  "agent_stream",
  "agent_update",
  "workspace_update",
  "project.update",
  "providers_snapshot_update",
  "agent_attention_required",
  "agent_permission_request",
  "agent_permission_resolved",
  "checkout_status_update",
  "script_status_update",
  "workspace_setup_progress",
  "agent.provider_subagents.update",
  "agent.background_work.update",
  "terminal_attention_required",
  "plugin.notification",
  // Only sent to clients that saw `server_info.features.notificationFeed` (ADR-0063).
  "notifications.feed.changed",
  // Only sent to clients that saw `server_info.features.worktreeManagement` (ADR-0067).
  "worktrees.changed",
  // Only sent to clients that saw `server_info.features.browserTabsView` (ADR-0071).
  "browser.tabs.changed",
  "status.server_info",
  "status.daemon_config_changed",
  "status.plugin_catalog_changed",
  "status.plugin_settings_changed",
  // COMPAT(usageReportUpdates): subscribe only when server_info.features.usageReportUpdates.
  "status.usage_report_changed",
  "activity_log",
  "hub.execution.agent.update",
  "hub.execution.agent.stream",
]);

export type SessionEventSubscription = z.infer<typeof SessionEventSubscriptionSchema>;

export const SessionEventsSetSubscriptionRequestSchema = z.object({
  type: z.literal("session.events.set_subscription.request"),
  requestId: z.string(),
  events: z.array(SessionEventSubscriptionSchema),
  notifications: z.boolean().optional(),
});

export const SessionEventsSetSubscriptionResponseSchema = z.object({
  type: z.literal("session.events.set_subscription.response"),
  payload: z.object({ requestId: z.string(), subscriptionId: z.string().optional() }),
});

export const SubscriptionReleaseRequestSchema = z.object({
  type: z.literal("subscription.release.request"),
  requestId: z.string(),
  subscriptionId: z.string(),
});

export const SubscriptionReleaseResponseSchema = z.object({
  type: z.literal("subscription.release.response"),
  payload: z.object({ requestId: z.string(), subscriptionId: z.string() }),
});

export const SessionInboundMessageSchema = z.discriminatedUnion("type", [
  DaemonClientsListRequestSchema,
  ...HostPairingRequestSchemas,
  ...HostTsnetRequestSchemas,
  TunnelProvidersListRequestSchema,
  TunnelExposuresListRequestSchema,
  TunnelExposureOpenRequestSchema,
  TunnelExposureCloseRequestSchema,
  HostsCallsListRequestSchema,
  RemoteApprovalsListRequestSchema,
  RemoteApprovalsSetBypassRequestSchema,
  RemoteApprovalsRemoveRequestSchema,
  HostsListRequestSchema,
  HostsAddRequestSchema,
  HostsUpdateRequestSchema,
  HostsRemoveRequestSchema,
  HostsLinkOpenRequestSchema,
  HostsLinkAckSchema,
  HostsRouteOpenRequestSchema,
  HostsRouteFrameRequestSchema,
  HostsRouteCloseRequestSchema,
  NetworkTunnelCreateTicketRequestSchema,

  SessionEventsSetSubscriptionRequestSchema,
  SubscriptionReleaseRequestSchema,
  ...SpecModeRequestSchemas,
  ...DatabaseRequestSchemas,
  ...ArgoCdRequestSchemas,
  ...SignozRequestSchemas,
  ...RemoteDevicesRequestSchemas,
  ...SentryRequestSchemas,
  ...McpManagerRequestSchemas,
  ...BotsRequestSchemas,
  ...JiraRequestSchemas,
  ...SshRequestSchemas,
  ...RemoteExecRequestSchemas,
  ...CustomProvidersRequestSchemas,
  ...SideloadRequestSchemas,
  ...SftpInboundSchemas,
  ...ForwardingInboundSchemas,
  ...SnippetsInboundSchemas,
  ...LogsImportInboundSchemas,
  ...SshEnvironmentInboundSchemas,
  ...SshRemoteDockerInboundSchemas,
  ...SshRemoteDbInboundSchemas,
  ...SshRemoteK8sInboundSchemas,
  ...DockerRequestSchemas,
  ...SimulatorRequestSchemas,
  ...ProxyRequestSchemas,
  HubExecutionAgentCreateRequestSchema,
  HubExecutionControlRequestSchema,
  BrowserAutomationExecuteResponseSchema,
  BrowserScreenshotRequestSchema,
  BrowserListRequestSchema,
  VoiceAudioChunkMessageSchema,
  AbortRequestMessageSchema,
  AudioPlayedMessageSchema,
  FetchAgentsRequestMessageSchema,
  FetchAgentHistoryRequestMessageSchema,
  FetchRecentProviderSessionsRequestMessageSchema,
  FetchWorkspacesRequestMessageSchema,
  ProjectListRequestMessageSchema,
  ProjectSuggestionsRequestSchema,
  FetchAgentRequestMessageSchema,
  DeleteAgentRequestMessageSchema,
  ArchiveAgentRequestMessageSchema,
  CloseItemsRequestMessageSchema,
  UpdateAgentRequestMessageSchema,
  ProjectRenameRequestSchema,
  ProjectIconSetRequestSchema,
  ProjectRemoveRequestSchema,
  WorkspaceTitleSetRequestSchema,
  AgentMetadataUpdateRequestSchema,
  WorkspaceMetadataUpdateRequestSchema,
  WorkspacePinSetRequestSchema,
  WorkspaceBaseBranchSetRequestSchema,
  WorkspaceRecoveryInspectRequestSchema,
  WorkspaceRecoveryRestoreRequestSchema,
  WorkspaceArchiveUndoRequestSchema,
  SetVoiceModeMessageSchema,
  SendAgentMessageRequestSchema,
  WaitForFinishRequestSchema,
  DaemonGetStatusRequestSchema,
  DaemonGetPairingOfferRequestSchema,
  PairingDeviceIdentifyRequestSchema,
  PairingDeviceCancelRequestSchema,
  PairingDeviceRegisterRequestSchema,
  PairingDeviceRevokeRequestSchema,
  PairingDeviceListRequestSchema,
  HubManagementDaemonConnectRequestSchema,
  HubManagementDaemonGetStatusRequestSchema,
  HubManagementDaemonDisconnectRequestSchema,
  DiagnosticsRequestSchema,
  PluginCatalogGetRequestSchema,
  BuiltinPluginListRequestSchema,
  BuiltinPluginSetRequestSchema,
  PluginListRequestSchema,
  PluginLogsGetRequestSchema,
  PluginDirectoryInstallRequestSchema,
  PluginDirectoryInspectRequestSchema,
  PluginReloadRequestSchema,
  PluginEnableRequestSchema,
  PluginDisableRequestSchema,
  PluginRemoveRequestSchema,
  PluginRpcSubscribeRequestSchema,
  AgentTimelineAppendRequestSchema,
  PluginRpcInvokeRequestSchema,
  GetDaemonConfigRequestMessageSchema,
  SetDaemonConfigRequestMessageSchema,
  ReadProjectConfigRequestMessageSchema,
  WriteProjectConfigRequestMessageSchema,
  OrchestrationConfigGetRequestSchema,
  OrchestrationConfigUpdateRequestSchema,
  OrchestrationTaskPrepareRequestSchema,
  SkillsGetRequestSchema,
  SkillsMutateRequestSchema,
  ...NativeSkillsRequestSchemas,
  ...MemoryRequestSchemas,
  ...NotificationFeedRequestSchemas,
  ...BrowserTabsViewRequestSchemas,
  ...HostStatsRequestSchemas,
  ...AgentProgressRequestSchemas,
  ...AgentDetachedRequestSchemas,
  ...WorktreesRequestSchemas,
  UsageHistoryGetRequestSchema,
  UsageHistoryResetRequestSchema,
  HostCapabilitiesRefreshRequestSchema,
  HostToolsPlanRequestSchema,
  HostToolsInstallRequestSchema,
  DictationStreamStartMessageSchema,
  DictationStreamChunkMessageSchema,
  DictationStreamFinishMessageSchema,
  DictationStreamCancelMessageSchema,
  CreateAgentRequestMessageSchema,
  ListProviderModelsRequestMessageSchema,
  ListProviderModesRequestMessageSchema,
  ListProviderFeaturesRequestMessageSchema,
  ProviderControlsListRequestMessageSchema,
  ListAvailableProvidersRequestMessageSchema,
  GetProvidersSnapshotRequestMessageSchema,
  RefreshProvidersSnapshotRequestMessageSchema,
  ProviderDiagnosticRequestMessageSchema,
  ProviderInstallationInspectRequestMessageSchema,
  ProviderInstallationCheckUpdatesRequestMessageSchema,
  ProviderInstallationUpdateRequestMessageSchema,
  ProviderInstallationUpdateSubscribeRequestMessageSchema,
  ProviderUsageListRequestMessageSchema,
  AgentLedgerGetRequestMessageSchema,
  AgentContinuityGetRequestMessageSchema,
  AgentContinuitySetRequestMessageSchema,
  AgentFailoverContinueRequestMessageSchema,
  AgentRolloverRequestMessageSchema,
  AgentLessonsCaptureRequestMessageSchema,
  UsageListReportsRequestMessageSchema,
  ResumeAgentRequestMessageSchema,
  ImportAgentRequestMessageSchema,
  RefreshAgentRequestMessageSchema,
  CancelAgentRequestMessageSchema,
  ForceStopAgentRequestMessageSchema,
  ShutdownServerRequestMessageSchema,
  RestartServerRequestMessageSchema,
  DaemonUpdateRequestMessageSchema,
  FetchAgentTimelineRequestMessageSchema,
  AgentTimelineSearchRequestMessageSchema,
  AgentTimelineListPromptsRequestMessageSchema,
  ProviderSubagentListRequestMessageSchema,
  AgentBackgroundWorkListRequestMessageSchema,
  AgentBackgroundWorkStopRequestMessageSchema,
  AgentQueueSyncRequestMessageSchema,
  AgentQueueWithdrawRequestMessageSchema,
  AgentQueuePromoteRequestMessageSchema,
  AgentBackgroundWorkDetailRequestMessageSchema,
  AgentBackgroundWorkOutputSubscribeRequestMessageSchema,
  AgentBackgroundWorkOutputUnsubscribeRequestMessageSchema,
  AgentBackgroundWorkActivitySubscribeRequestMessageSchema,
  AgentBackgroundWorkActivityUnsubscribeRequestMessageSchema,
  ProviderSubagentTimelineRequestMessageSchema,
  SetAgentTimelineSubscriptionRequestMessageSchema,
  SetProviderSubagentTimelineSubscriptionRequestMessageSchema,
  AgentForkContextRequestMessageSchema,
  AgentForkRequestMessageSchema,
  SetAgentModeRequestMessageSchema,
  SetAgentModelRequestMessageSchema,
  SwitchAgentProviderRequestMessageSchema,
  SetAgentThinkingRequestMessageSchema,
  SetAgentFeatureRequestMessageSchema,
  AgentDetachRequestMessageSchema,
  AgentRewindRequestMessageSchema,
  AgentPermissionResponseMessageSchema,
  CheckoutStatusRequestSchema,
  SubscribeCheckoutDiffRequestSchema,
  UnsubscribeCheckoutDiffRequestSchema,
  CheckoutCommitRequestSchema,
  CheckoutMergeRequestSchema,
  CheckoutMergeFromBaseRequestSchema,
  CheckoutPullRequestSchema,
  CheckoutPushRequestSchema,
  CheckoutRefreshRequestSchema,
  CheckoutPrCreateRequestSchema,
  CheckoutPrMergeRequestSchema,
  CheckoutForgeSetAutoMergeRequestSchema,
  CheckoutGithubSetAutoMergeRequestSchema,
  CheckoutCommitsListRequestSchema,
  CheckoutWorktreesListRequestSchema,
  CheckoutCommitFileDiffRequestSchema,
  CheckoutForgeGetCheckDetailsRequestSchema,
  CheckoutGithubGetCheckDetailsRequestSchema,
  CheckoutPrStatusRequestSchema,
  PullRequestTimelineRequestSchema,
  CheckoutSwitchBranchRequestSchema,
  CheckoutRenameBranchRequestSchema,
  StashSaveRequestSchema,
  StashPopRequestSchema,
  StashListRequestSchema,
  ValidateBranchRequestSchema,
  BranchSuggestionsRequestSchema,
  ForgeSearchRequestSchema,
  ForgeConnectionListRequestSchema,
  ForgeConnectionAddRequestSchema,
  ForgeConnectionRemoveRequestSchema,
  ForgeRepoListRequestSchema,
  ForgeChangeRequestListRequestSchema,
  ForgeChangeRequestFilesRequestSchema,
  ForgeBranchListRequestSchema,
  ForgeCommitListRequestSchema,
  ForgeCommitCompareRequestSchema,
  ForgeTreeListRequestSchema,
  ForgeFileGetRequestSchema,
  ForgeChangeRequestReviewRequestSchema,
  ForgeChangeRequestMergeRequestSchema,
  ForgePipelineListRequestSchema,
  ForgePipelineGetRequestSchema,
  ForgeJobLogRequestSchema,
  ForgePipelineRerunRequestSchema,
  ForgePipelineCancelRequestSchema,
  ForgeJobPlayRequestSchema,
  ForgeSetAutoMergeRequestSchema,
  ForgeArtifactListRequestSchema,
  ForgeArtifactDownloadRequestSchema,
  ForgeReleaseListRequestSchema,
  ForgeTagListRequestSchema,
  ForgeIssueListRequestSchema,
  ForgeIssueCreateRequestSchema,
  ForgeIssueCommentRequestSchema,
  ForgeIssueCloseRequestSchema,
  ForgeIssueGetRequestSchema,
  ForgeMemberListRequestSchema,
  ForgeMemberAddRequestSchema,
  ForgeMemberRemoveRequestSchema,
  AutorunStartRequestSchema,
  AutorunStopRequestSchema,
  AutorunGetRequestSchema,
  AutorunListRequestSchema,
  SessionShareCreateRequestSchema,
  SessionShareStopRequestSchema,
  SessionShareListRequestSchema,
  SessionShareKickRequestSchema,
  SessionShareRespondRequestSchema,
  SessionShareSetOptionsRequestSchema,
  ForgeChangeRequestCreateRequestSchema,
  ForgeChangeRequestCloseRequestSchema,
  ForgeReleaseCreateRequestSchema,
  ForgeReleaseGetRequestSchema,
  ForgeCliStatusRequestSchema,
  ForgeCliInstallRequestSchema,
  ForgeConnectionLoginRequestSchema,
  ForgeConnectionLoginCancelRequestSchema,
  GitHubSearchRequestSchema,
  DirectorySuggestionsRequestSchema,
  JAgentDeskWorktreeListRequestSchema,
  JAgentDeskWorktreeArchiveRequestSchema,
  CreateJAgentDeskWorktreeRequestSchema,
  WorkspaceSetupSubscribeRequestSchema,
  WorkspaceSetupStatusRequestSchema,
  LegacyListAvailableEditorsRequestSchema,
  LegacyOpenInEditorRequestSchema,
  OpenProjectRequestSchema,
  ProjectAddRequestSchema,
  ProjectCreateDirectoryRequestSchema,
  WorkspaceGithubSearchRepositoriesRequestSchema,
  ProjectGithubCloneRequestSchema,
  ArchiveWorkspaceRequestSchema,
  WorkspaceCreateRequestSchema,
  AgentCreateRequestSchema,
  CreationSubscribeRequestSchema,
  WorkspaceClearAttentionRequestSchema,
  FileExplorerRequestSchema,
  FileSubscribeRequestSchema,
  FileUnsubscribeRequestSchema,
  FileWriteRequestSchema,
  ProjectIconRequestSchema,
  ProjectIconGetRequestSchema,
  FileDownloadTokenRequestSchema,
  FileUploadRequestSchema,
  ClearAgentAttentionMessageSchema,
  ClientHeartbeatMessageSchema,
  PingMessageSchema,
  ListCommandsRequestSchema,
  RegisterPushTokenMessageSchema,
  ListTerminalsRequestSchema,
  SubscribeTerminalsRequestSchema,
  UnsubscribeTerminalsRequestSchema,
  CreateTerminalRequestSchema,
  RenameTerminalRequestSchema,
  StartWorkspaceScriptRequestSchema,
  WorkspaceScriptListRequestSchema,
  WorkspaceScriptStartRequestSchema,
  WorkspaceScriptStopRequestSchema,
  WorkspaceScriptTunnelOpenRequestSchema,
  WorkspaceScriptTunnelCloseRequestSchema,
  SubscribeTerminalRequestSchema,
  UnsubscribeTerminalRequestSchema,
  TerminalInputSchema,
  KillTerminalRequestSchema,
  CaptureTerminalRequestSchema,
  ChatCreateRequestSchema,
  ChatListRequestSchema,
  ChatInspectRequestSchema,
  ChatDeleteRequestSchema,
  ChatPostRequestSchema,
  ChatReadRequestSchema,
  ChatWaitRequestSchema,
  ScheduleCreateRequestSchema,
  ScheduleListRequestSchema,
  SpeechLocalModelsListRequestSchema,
  SpeechLocalModelsDownloadRequestSchema,
  SpeechLocalModelsDeleteRequestSchema,
  ScheduleInspectRequestSchema,
  ScheduleLogsRequestSchema,
  SchedulePauseRequestSchema,
  ScheduleResumeRequestSchema,
  ScheduleDeleteRequestSchema,
  ScheduleRunOnceRequestSchema,
  ScheduleUpdateRequestSchema,
  LoopRunRequestSchema,
  LoopListRequestSchema,
  LoopInspectRequestSchema,
  LoopLogsRequestSchema,
  LoopStopRequestSchema,
  ClusterContextsRequestSchema,
  ClusterImportRequestSchema,
  ClusterListRequestSchema,
  ClusterConnectRequestSchema,
  ClusterDisconnectRequestSchema,
  ClusterResourcesRequestSchema,
  ClusterGetRequestSchema,
  ClusterLogsRequestSchema,
  ClusterLogsSubscribeRequestSchema,
  ClusterLogsUnsubscribeRequestSchema,
  ClusterWriteRequestSchema,
  ClusterKindsRequestSchema,
  ClusterResourceListRequestSchema,
  ClusterRevealSecretRequestSchema,
  ClusterNodeOpRequestSchema,
  ClusterCronjobOpRequestSchema,
  ClusterMetricsRequestSchema,
  ClusterHelmListRequestSchema,
  ClusterHelmHistoryRequestSchema,
  ClusterHelmValuesRequestSchema,
  ClusterHelmRollbackRequestSchema,
  ClusterHelmUninstallRequestSchema,
  ClusterExecStartRequestSchema,
  ClusterExecStdinRequestSchema,
  ClusterExecCloseRequestSchema,
  ClusterPfStartRequestSchema,
  ClusterPfStdinRequestSchema,
  ClusterPfCloseRequestSchema,
  ExportHostDataRequestMessageSchema,
  ImportHostDataRequestMessageSchema,
  // Upstream v0.7.2 request additions
  AgentConfigApplyRequestMessageSchema,
  AgentSkillsGetStatusRequestSchema,
  AgentSkillsReconcileRequestSchema,
  AgentSkillsUninstallRequestSchema,
  AgentSkillsSaveSelectionRequestSchema,
  AgentSkillsImportLegacySelectionRequestSchema,
  CheckoutDiscardChangesRequestSchema,
  DaemonConfigReloadRequestSchema,
  DaemonAuthPasswordSetRequestSchema,
  FileEntryCreateRequestSchema,
  FileEntryRenameRequestSchema,
  FileEntryDuplicateRequestSchema,
  FileEntryDeleteRequestSchema,
  HubExecutionAgentValidateRequestSchema,
  HubManagementDaemonPermissionsUpdateRequestSchema,
  PluginSourceInstallRequestSchema,
  PluginSourceStatusRequestSchema,
  PluginSourceUpdateRequestSchema,
  PluginUpdatePreviewRequestSchema,
  PluginUpdateApplyRequestSchema,
  PushUnregisterRequestSchema,
  WorkspaceLabelListRequestSchema,
  WorkspaceLabelAssignmentSetRequestSchema,
  WorkspaceLabelUpdateRequestSchema,
  WorkspaceLabelDeleteRequestSchema,
  WorkspaceLabelDeleteInspectRequestSchema,
]);

export type SessionInboundMessage = z.infer<typeof SessionInboundMessageSchema>;

// ============================================================================
// Session Outbound Messages (Session emits these)
// ============================================================================

export const ActivityLogPayloadSchema = z.object({
  id: z.string(),
  timestamp: z.coerce.date(),
  type: z.enum(["transcript", "assistant", "tool_call", "tool_result", "error", "system"]),
  content: z.string(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const ActivityLogMessageSchema = z.object({
  type: z.literal("activity_log"),
  payload: ActivityLogPayloadSchema,
});

export const AssistantChunkMessageSchema = z.object({
  type: z.literal("assistant_chunk"),
  payload: z.object({
    chunk: z.string(),
  }),
});

export const AudioOutputMessageSchema = z.object({
  type: z.literal("audio_output"),
  payload: z.object({
    audio: z.string(), // base64 encoded
    format: z.string(),
    id: z.string(),
    isVoiceMode: z.boolean(), // Mode when audio was generated (for drift protection)
    groupId: z.string().optional(), // Logical utterance id
    chunkIndex: z.number().int().nonnegative().optional(),
    isLastChunk: z.boolean().optional(),
  }),
});

export const TranscriptionResultMessageSchema = z.object({
  type: z.literal("transcription_result"),
  payload: z.object({
    text: z.string(),
    language: z.string().optional(),
    duration: z.number().optional(),
    requestId: z.string(), // Echoed back from request for tracking
    avgLogprob: z.number().optional(),
    isLowConfidence: z.boolean().optional(),
    byteLength: z.number().optional(),
    format: z.string().optional(),
    debugRecordingPath: z.string().optional(),
  }),
});

export const VoiceInputStateMessageSchema = z.object({
  type: z.literal("voice_input_state"),
  payload: z.object({
    isSpeaking: z.boolean(),
  }),
});

export const DictationStreamAckMessageSchema = z.object({
  type: z.literal("dictation_stream_ack"),
  payload: z.object({
    dictationId: z.string(),
    ackSeq: z.number().int(),
  }),
});

export const DictationStreamFinishAcceptedMessageSchema = z.object({
  type: z.literal("dictation_stream_finish_accepted"),
  payload: z.object({
    dictationId: z.string(),
    timeoutMs: z.number().int().positive(),
  }),
});

export const DictationStreamPartialMessageSchema = z.object({
  type: z.literal("dictation_stream_partial"),
  payload: z.object({
    dictationId: z.string(),
    text: z.string(),
  }),
});

export const DictationStreamFinalMessageSchema = z.object({
  type: z.literal("dictation_stream_final"),
  payload: z.object({
    dictationId: z.string(),
    text: z.string(),
    debugRecordingPath: z.string().optional(),
  }),
});

export const DictationStreamErrorMessageSchema = z.object({
  type: z.literal("dictation_stream_error"),
  payload: z.object({
    dictationId: z.string(),
    error: z.string(),
    retryable: z.boolean(),
    reasonCode: z.string().optional(),
    missingModelIds: z.array(z.string()).optional(),
    debugRecordingPath: z.string().optional(),
  }),
});

export const ServerCapabilityStateSchema = z.object({
  enabled: z.boolean(),
  reason: z.string(),
});

export const ServerVoiceCapabilitiesSchema = z.object({
  dictation: ServerCapabilityStateSchema,
  voice: ServerCapabilityStateSchema,
});

export const ServerCapabilitiesSchema = z
  .object({
    voice: ServerVoiceCapabilitiesSchema.optional(),
    /** What this host can run (spec 24.2, ADR-0024). */
    host: HostCapabilitiesSchema.optional(),
  })
  .passthrough();

const ServerInfoHostnameSchema = z.unknown().transform((value): string | null => {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
});

const ServerInfoVersionSchema = z.unknown().transform((value): string | null => {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
});

const ServerCapabilitiesFromUnknownSchema = z
  .unknown()
  .optional()
  .transform((value): z.infer<typeof ServerCapabilitiesSchema> | undefined => {
    if (value === undefined) {
      return undefined;
    }
    const parsed = ServerCapabilitiesSchema.safeParse(value);
    if (!parsed.success) {
      return undefined;
    }
    return parsed.data;
  });

export const ServerInfoStatusPayloadSchema = z
  .object({
    status: z.literal("server_info"),
    serverId: z.string().trim().min(1),
    hostname: ServerInfoHostnameSchema.optional(),
    version: ServerInfoVersionSchema.optional(),
    // Best-effort machine kind detected by the daemon (e.g. "laptop", "mini", "cloud").
    // Loose string so unknown future kinds stay parseable across versions.
    machineKind: z.string().nullable().optional(),
    // Authenticated producer for host registration ownership, separate from admission authority.
    sourceId: z.string().optional(),
    // COMPAT(sessionPermissions): optional while clients support older daemons.
    permissions: z.array(DaemonPermissionSchema).optional(),
    // COMPAT(desktopManaged): added in v0.1.X, remove optional parsing after 2027-01-16.
    desktopManaged: z.boolean().optional(),
    passwordConfigured: z.boolean().optional(),
    passwordManagedByEnv: z.boolean().optional(),
    capabilities: ServerCapabilitiesFromUnknownSchema.optional(),
    // COMPAT(providersSnapshot): added in v0.1.48, remove gating when all clients use snapshot
    // Relay second path (spec 35 / ADR-0048): sent after auth so hosts paired
    // before relay existed can add a `relay` connection. Presence = enabled.
    relay: z
      .object({
        endpoint: z.string().min(1),
        useTls: z.boolean().optional(),
        daemonPublicKeyB64: z.string().min(1),
      })
      .optional(),
    // Spec 07.8.6 / 15.12: this host's embedded Tailscale node. Sent with `features.tailscaleHost`.
    tailscale: TailscaleHostStatusSchema.optional(),
    features: z
      .object({
        bots: z.boolean().optional(),
        // COMPAT(botsOptionalIdentity): added in v0.10.1; remove gate after 2027-05-26.
        botsOptionalIdentity: z.boolean().optional(),
        // Orca-layout bots (ADR-0060): every `bots.*` RPC added in v0.12.0 and the new Bot/Item fields.
        botsOrca: z.boolean().optional(),
        // GitHub/GitLab webhooks and Telegram for bots (spec 37.9–37.12).
        botsHooks: z.boolean().optional(),
        // Bot sharing by link (spec 37.13): `bots.share.*`.
        botsSharing: z.boolean().optional(),
        // The first-run screen reads the kickoff from Home Chat; `bots.kickoff.retry` (v0.12.2).
        botsKickoff: z.boolean().optional(),
        // Bot automations are core schedules carrying `bot` (spec 37.2.6), listed by `schedule/list`.
        botsSchedules: z.boolean().optional(),
        binaryChunkingV1: z.boolean().optional(),
        // COMPAT(frameCodecs): added in v0.12.14 (Paseo v0.20.0), keep optional while older daemons omit frame codecs.
        frameCodecs: z.array(z.string().min(1)).optional(),
        backgroundAgents: z.boolean().optional(),
        // COMPAT(agentRequestReceipts): added in v0.8.0; remove gate after 2027-03-05.
        agentRequestReceipts: z.boolean().optional(),
        // COMPAT(workspaceRequestReceipts): added in v0.8.0; remove gate after 2027-03-07.
        workspaceRequestReceipts: z.boolean().optional(),
        creationLifecycle: z.boolean().optional(),
        // COMPAT(hubAgentRpc): added in v0.8.0; remove gate after 2027-03-05.
        hubAgentRpc: z.boolean().optional(),
        providersSnapshot: z.boolean().optional(),
        providerInstallation: z.boolean().optional(),
        connectedHosts: z.boolean().optional(),
        hostMultiplexing: z.boolean().optional(),
        // COMPAT(remoteAgentCalls): added in v0.15.0, remove gate after 2027-06-24. Spec 39.4:
        // `hosts.calls.*`. Without it the app shows no "Remote calls" group.
        remoteAgentCalls: z.boolean().optional(),
        // COMPAT(remoteApprovals): added in v0.16.0, remove gate after 2027-06-25. ADR-0096:
        // `remote.approvals.*` and the four remote-machine card actions. Without it the app shows
        // no "Remote machines" group; the cards still show the daemon's own actions.
        remoteApprovals: z.boolean().optional(),
        usageSources: z.boolean().optional(),
        usageSetting: z.boolean().optional(),
        // COMPAT(providersSnapshotCwd): added in v0.3.2, remove gate after 2027-02-10.
        providersSnapshotCwd: z.boolean().optional(),
        // COMPAT(workspaceBaseBranch): added in v0.9.59; remove after 2027-05-23.
        workspaceBaseBranch: z.boolean().optional(),
        // COMPAT(checkoutWorktreeList): added after v0.16.2, remove gate after 2027-11-19.
        checkoutWorktreeList: z.boolean().optional(),
        // COMPAT(worktreeRefActions): added after v0.16.2, remove gate after 2027-11-19.
        // Hosts without it check out a change request even when asked to branch off it.
        worktreeRefActions: z.boolean().optional(),
        // COMPAT(checkoutForgeSetAutoMerge): added in v0.1.106, remove old
        // checkoutGithubSetAutoMerge fallback after 2026-12-28.
        checkoutForgeSetAutoMerge: z.boolean().optional(),
        checkoutGithubSetAutoMerge: z.boolean().optional(),
        // COMPAT(githubCheckDetails): added in v0.1.92, remove gate after 2026-12-08.
        githubCheckDetails: z.boolean().optional(),
        // COMPAT(forgeCheckDetails): added in v0.1.106, remove githubCheckDetails fallback after 2026-12-28.
        forgeCheckDetails: z.boolean().optional(),
        // COMPAT(forgeSearch): added in v0.1.106, remove github_search fallback after 2026-12-28.
        forgeSearch: z.boolean().optional(),
        // COMPAT(daemonStatusRpc): added in v0.1.76, remove gate after 2026-11-18.
        daemonStatusRpc: z.boolean().optional(),
        // COMPAT(pushTokenRevocation): added in v0.12.2, remove gate after 2027-05-27.
        pushTokenRevocation: z.boolean().optional(),
        // COMPAT(pushNotificationPreferences): added in v0.12.2, remove gate after 2027-06-01.
        pushNotificationPreferences: z.boolean().optional(),
        // COMPAT(notificationFeed): added in v0.12.3, remove gate after 2027-06-01.
        notificationFeed: z.boolean().optional(),
        // COMPAT(browserTabsView): added in v0.12.6, remove gate after 2027-06-01. Spec 04 §27f:
        // `browser.tabs.*` and `browser.tab.*` for every client.
        browserTabsView: z.boolean().optional(),
        // COMPAT(hostStats): added in v0.12.4, remove gate after 2027-06-01.
        hostStats: z.boolean().optional(),
        // COMPAT(agentProgress): added in v0.12.6, remove gate after 2027-06-01.
        // agent.progress.* and the agent payload's `progress` summary (ADR-0073).
        agentProgress: z.boolean().optional(),
        // COMPAT(agentDetached): added in v0.12.6, remove gate after 2027-06-01.
        // agent.detached.* and the agent payload's `detached` summary (ADR-0073 §6–7).
        agentDetached: z.boolean().optional(),
        // COMPAT(agentDetachedStopAll): added in v0.12.7, remove gate after 2027-06-01.
        // agent.detached.stop_all.* and the `stopDetachedOnStop` config field (ADR-0075 §3).
        agentDetachedStopAll: z.boolean().optional(),
        // COMPAT(worktreeManagement): added in v0.12.4, remove gate after 2027-06-01.
        worktreeManagement: z.boolean().optional(),
        // COMPAT(restartRecovery): added in v0.9.59, remove after 2027-05-24.
        resumeOnStartupSetting: z.boolean().optional(),
        speechSettings: z.boolean().optional(),
        // COMPAT(idleRuntimeCleanupSetting): added in v0.9.59, remove gate after 2027-05-24.
        idleRuntimeCleanupSetting: z.boolean().optional(),
        // COMPAT(metadataGenerationInstructions): added in v0.12.3, remove gate after 2027-06-01.
        metadataGenerationInstructions: z.boolean().optional(),
        // COMPAT(crossProviderContinuity): added in v0.10.2, remove gate after 2027-05-26.
        crossProviderContinuity: z.boolean().optional(),
        // COMPAT(durableContext): added in v0.10.2, remove gate after 2027-05-26.
        durableContext: z.boolean().optional(),
        // ADR-0051: released v0.9.x apps require this optional flag; retain forever.
        "terminal-restore-modes": z.boolean().optional(),
        // COMPAT(terminalInputModeReplay): added in v0.2.6, remove gate after 2027-02-02.
        "terminal-input-mode-replay": z.boolean().optional(),
        // COMPAT(terminalSizeOwnership): added in v0.2.6, remove gate after 2027-02-02.
        "terminal-size-ownership": z.boolean().optional(),
        // COMPAT(terminalPaletteOwnership): added in v0.12.8, remove gate after 2027-06-01.
        "terminal-palette-ownership": z.boolean().optional(),
        // COMPAT(terminalGraphemeWidths): added in v0.9.59, remove gate after 2027-05-01.
        "terminal-grapheme-widths": z.boolean().optional(),
        // COMPAT(rewind): added in v0.1.X, drop the gate when floor >= v0.1.X.
        rewind: z.boolean().optional(),
        // COMPAT(agentTimelinePromptIndex): added in v0.2.X, drop the gate when floor >= v0.2.X.
        agentTimelinePromptIndex: z.boolean().optional(),
        // COMPAT(agentHistorySearch): added in v0.3.0, remove gate after 2027-02-07.
        agentHistorySearch: z.boolean().optional(),
        // COMPAT(checkoutRefresh): added in v0.1.86, remove gate after 2026-11-29.
        checkoutRefresh: z.boolean().optional(),
        // COMPAT(workspaceMultiplicity): added in v0.1.97, drop the gate when floor >= v0.1.97
        workspaceMultiplicity: z.boolean().optional(),
        // COMPAT(projectRemove): added in v0.1.97, drop the gate when floor >= v0.1.97.
        projectRemove: z.boolean().optional(),
        // COMPAT(projectAdd): added in v0.1.97, drop the gate when floor >= v0.1.97.
        projectAdd: z.boolean().optional(),
        // COMPAT(worktreeRestore): added in v0.1.97, drop the gate when floor >= v0.1.97
        worktreeRestore: z.boolean().optional(),
        // COMPAT(workspaceRecovery): added in v0.1.105, remove after 2027-01-11 once daemon floor >= v0.1.105.
        workspaceRecovery: z.boolean().optional(),
        // COMPAT(archivedAgentsFilter): added in v0.14.1, remove gate after 2027-06-08.
        // The host filters agent history by workspace / archivedOnly / excludeSubagents, so
        // clients can list a workspace's archived agents without pulling active agents too.
        archivedAgentsFilter: z.boolean().optional(),
        // COMPAT(workspaceArchiveUndo): added in v0.15.3, remove gate after 2027-05-06.
        workspaceArchiveUndo: z.boolean().optional(),
        // COMPAT(workspaceFileEditing): added in v0.2.0, remove after 2027-01-18 once daemon floor >= v0.2.0.
        workspaceFileEditing: z.boolean().optional(),
        fileByteWrites: z.boolean().optional(),
        // COMPAT(providerUsageList): added in v0.1.98, drop the gate when daemon floor >= v0.1.98.
        providerUsageList: z.boolean().optional(),
        // COMPAT(agentDetach): added in v0.1.98, remove gate after 2026-12-19 once daemon floor >= v0.1.98.
        agentDetach: z.boolean().optional(),
        // COMPAT(agentThinkingUpdate): added in v0.2.4, remove gate after 2027-01-28.
        agentThinkingUpdate: z.boolean().optional(),
        // COMPAT(daemonDiagnostics): added in v0.1.100, remove gate after 2026-12-25 once daemon floor >= v0.1.100.
        daemonDiagnostics: z.boolean().optional(),
        // COMPAT(daemonSelfUpdate): added in v0.1.93, remove gate after 2026-12-13.
        daemonSelfUpdate: z.boolean().optional(),
        // COMPAT(terminalsSurviveRestart): added in v0.12.0, remove gate after 2027-04-21.
        terminalsSurviveRestart: z.boolean().optional(),
        // COMPAT(agentForkContext): added in v0.1.102, remove gate after 2026-12-28.
        agentForkContext: z.boolean().optional(),
        // COMPAT(agentForkContextCursor): added in v0.1.108, remove gate after 2027-01-14.
        agentForkContextCursor: z.boolean().optional(),
        // Fast fork (spec 41 §6): agent.fork.request.
        agentNativeFork: z.boolean().optional(),
        // COMPAT(providerSubagents): added in v0.1.107, remove gate after 2027-01-12.
        providerSubagents: z.boolean().optional(),
        // COMPAT(agentBackgroundWork): added after v0.11.0-beta.5, remove gate after 2027-04-06.
        agentBackgroundWork: z.boolean().optional(),
        // COMPAT(agentBackgroundWorkStop): added after v0.15.0, remove after 2027-05-03.
        agentBackgroundWorkStop: z.boolean().optional(),
        // COMPAT(backgroundWorkOutput): added in v0.12.0, remove gate after 2027-05-27.
        // agent.background_work.get_detail / .output.* (ADR-0062).
        backgroundWorkOutput: z.boolean().optional(),
        // COMPAT(backgroundWorkSources): added in v0.12.3, remove gate after 2027-05-28.
        // Detail `sources` and output.subscribe `sourceId` (ADR-0064).
        backgroundWorkSources: z.boolean().optional(),
        // COMPAT(backgroundWorkActivity): added in v0.12.4, remove gate after 2027-05-29.
        // agent.background_work.activity.* (ADR-0068).
        backgroundWorkActivity: z.boolean().optional(),
        // COMPAT(projectedSubagentTimeline): added after v0.8.0, remove gates after 2027-03-14; retain wire field.
        projectedSubagentTimeline: z.boolean().optional(),
        // COMPAT(selectiveSubagentTimeline): added in v0.16.0, remove after 2027-06-25.
        selectiveSubagentTimeline: z.boolean().optional(),
        wholeTurnTimeline: z.boolean().optional(),
        // COMPAT(providerSubagentNesting): added in v0.7, remove gate after 2027-03-04.
        providerSubagentNesting: z.boolean().optional(),
        // COMPAT(workspacePinning): added in v0.1.107, remove gate after 2027-01-12.
        workspacePinning: z.boolean().optional(),
        // COMPAT(hubRelationship): added in v0.1.X, drop the gate when floor >= v0.1.X.
        hubRelationship: z.boolean().optional(),
        // COMPAT(projectGithubClone): added in v0.1.108, remove gate after 2027-01-15.
        projectGithubClone: z.boolean().optional(),
        // COMPAT(workspaceGithubRepositorySearch): added in v0.1.108, remove gate after 2027-01-15.
        workspaceGithubRepositorySearch: z.boolean().optional(),
        // COMPAT(projectCreateDirectory): added in v0.1.108, remove gate after 2027-01-15.
        projectCreateDirectory: z.boolean().optional(),
        // COMPAT(projectList): added in v0.2.4, drop the gate when floor >= v0.2.4.
        projectList: z.boolean().optional(),
        // COMPAT(projectSuggestions): added in v0.14.1, remove gate after 2027-05-01.
        projectSuggestions: z.boolean().optional(),
        // COMPAT(commitsList): added in v0.1.110, remove gate after 2027-01-16.
        commitsList: z.boolean().optional(),
        // COMPAT(commitBaseClassification): added in v0.2.0, remove gate after 2027-01-23.
        commitBaseClassification: z.boolean().optional(),
        // COMPAT(providerRemoval): added in v0.1.105, drop the gate when floor >= v0.1.105.
        providerRemoval: z.boolean().optional(),
        // COMPAT(importSessionWorkspaceTarget): added in v0.1.110, remove gate after 2027-01-16.
        importSessionWorkspaceTarget: z.boolean().optional(),
        // COMPAT(importSessionSearch): added in v0.7.3, remove gate after 2027-03-02.
        importSessionSearch: z.boolean().optional(),
        // COMPAT(forgeProviders): added in v0.1.106, drop the gate when daemon floor >= v0.1.106.
        // Daemon advertises pluggable non-GitHub forge support (the forge registry);
        // the client gates non-GitHub setup UI on it.
        forgeProviders: z.boolean().optional(),
        // COMPAT(selectiveAgentTimeline): added in v0.1.106, remove after 2027-01-12.
        selectiveAgentTimeline: z.boolean().optional(),
        // COMPAT(timelineFreshnessCheck): added in v0.9.59, remove after 2027-05-25.
        timelineFreshnessCheck: z.boolean().optional(),
        explicitEventSubscriptions: z.boolean().optional(),
        ownedSubscriptions: z.boolean().optional(),
        providerOptionControls: z.boolean().optional(),
        agentProfiles: z.boolean().optional(),
        agentConfigApply: z.boolean().optional(),
        // COMPAT(networkTunnel): added in v0.12.4, remove gate after 2027-05-26.
        networkTunnel: z.boolean().optional(),
        // COMPAT(routedNetworkTunnel): added in v0.12.11, remove gate after 2027-06-01.
        // Daemons without it reject `tunnel_hello` on routed host channels.
        routedNetworkTunnel: z.boolean().optional(),
        // COMPAT(providerShownModels): added in v0.12.8, remove gate after 2027-06-01.
        providerShownModels: z.boolean().optional(),
        // COMPAT(uploadedImageAttachments): added in v0.12.8, remove gate after 2027-06-01.
        // Older hosts strip `role: "image"` from `uploaded_file` attachments and render them
        // as plain file-path text instead of vision blocks.
        uploadedImageAttachments: z.boolean().optional(),
        // Plugin tunnel providers (ADR-0079): tunnel.* RPCs for exposing a local HTTP service.
        // COMPAT(tunnelProviders): added in v0.12.8, remove gate after 2027-06-01.
        tunnelProviders: z.boolean().optional(),
        // COMPAT(workspaceScriptTunnels): added in v0.12.11, remove gate after 2027-06-04.
        workspaceScriptTunnels: z.boolean().optional(),
        entityMetadata: z.boolean().optional(),
        diffSubscription: z.boolean().optional(),
        workspaceSetupObservation: z.boolean().optional(),
        // COMPAT(canonicalSubmittedPrompts): added in v0.2.6, remove gate after 2027-01-30.
        canonicalSubmittedPrompts: z.boolean().optional(),
        workspaceSortTimes: z.boolean().optional(),
        agentMessageProvenance: z.boolean().optional(),
        agentMessageBatching: z.boolean().optional(),
        // COMPAT(agentActiveTurnBehaviors): added in v0.9.59, remove gate after 2027-05-24.
        agentActiveTurnBehaviors: z.boolean().optional(),
        // COMPAT(nonAgentMessageQueue): added in v0.18.2, remove gate after 2027-06-01.
        nonAgentMessageQueue: z.boolean().optional(),
        // COMPAT(agentMessageQueue): added in v0.12.11, remove gate after 2027-06-01.
        agentMessageQueue: z.boolean().optional(),
        // COMPAT(agentTurnIdentity): accept peers that observed pre-release v0.2.6 through 2027-01-31.
        agentTurnIdentity: z.boolean().optional(),
        // COMPAT(stableProjectIdentity): added in v0.1.109, remove gate after 2027-01-15.
        stableProjectIdentity: z.boolean().optional(),
        // COMPAT(workspaceScriptManagement): added in v0.1.105, remove gate after 2027-01-10.
        workspaceScriptManagement: z.boolean().optional(),
        // COMPAT(projectCustomIcon): added in v0.2.0, remove after 2027-01-20.
        projectCustomIcon: z.boolean().optional(),
        plugins: z.boolean().optional(),
        // COMPAT(pluginManagement): added in v0.4.0, remove gate after 2027-08-14.
        pluginManagement: z.boolean().optional(),
        // COMPAT(pluginLogs): added in v0.4.0, remove gate after 2027-08-16.
        pluginLogs: z.boolean().optional(),
        // COMPAT(pluginSourceInstallation): added in v0.8.0; remove gate after 2027-03-16 once daemon floor supports source identifiers.
        pluginSourceInstallation: z.boolean().optional(),
        // COMPAT(pluginSourceUpdates): added in v0.8.0; remove gate after 2027-03-16 once daemon floor supports reviewed updates.
        pluginSourceUpdates: z.boolean().optional(),
        // COMPAT(pluginThemes): added in v0.5.0, remove gate after 2027-08-20.
        pluginThemes: z.boolean().optional(),
        // Plugin settings screens + host-scoped plugin settings storage (split client/server API).
        pluginSettings: z.boolean().optional(),
        pluginSubscriptions: z.boolean().optional(),
        // COMPAT(pluginNotifications): added in v0.12.2, remove gate after 2027-06-01.
        pluginNotifications: z.boolean().optional(),
        // COMPAT(usageReportUpdates): added in v0.12.8 (Paseo v0.18.2), remove gate after 2027-05-27.
        // Older hosts reject the `status.usage_report_changed` subscription, so subscribe only here.
        usageReportUpdates: z.boolean().optional(),
        // Forge Hub (spec 19 / ADR-0015): standalone remote forge management surface.
        // Advertised per release milestone so old clients don't call the new RPCs blind.
        // NOTE: spec 07 describes capabilities as an array of strings, but the daemon
        // still uses this legacy-style `features` boolean object (see forgeProviders /
        // forgeSearch above); Forge Hub follows the working code pattern. Aligning the
        // wire to spec 07's capability array is a separate refactor (out of scope here).
        builtinPlugins: z.boolean().optional(),
        docker: z.boolean().optional(),
        clusters: z.boolean().optional(),
        databases: z.boolean().optional(),
        devices: z.boolean().optional(),
        workbench: z.boolean().optional(),
        skills: z.boolean().optional(),
        // Memory built-in (spec 41).
        memory: z.boolean().optional(),
        insights: z.boolean().optional(),
        browserTools: z.boolean().optional(),
        remoteTasks: z.boolean().optional(),
        customProviders: z.boolean().optional(),
        forgeHub: z.boolean().optional(), // Milestone A: framework + connections + repos + PR read
        forgeHubCode: z.boolean().optional(), // Milestone B: branches/commits/compare
        forgeHubReview: z.boolean().optional(), // Milestone B: approve/request-changes/comment + merge
        forgeHubPipelines: z.boolean().optional(), // Milestone B: CI runs/jobs/logs/rerun/cancel
        forgeHubReleases: z.boolean().optional(), // Milestone C: releases/tags/artifacts
        forgeHubIssues: z.boolean().optional(), // Milestone B/C: issues create/comment/close
        forgeHubCliInstall: z.boolean().optional(), // Milestone C: detect + auto-install forge CLI (§19.3.5, ADR-0016)
        forgeHubLogin: z.boolean().optional(), // Milestone C: app-driven device-flow sign-in (§19.3.7, ADR-0016 §7)
        autorun: z.boolean().optional(), // Autonomous run (spec §20 / ADR-0017); default OFF, opt-in per daemon
        autorunApproval: z.boolean().optional(), // Per-action approval mode for autorun (§20.7.3)
        sessionSharing: z.boolean().optional(), // Session sharing via Cloudflare tunnel (spec §21 / ADR-0018); default OFF
        // SSH servers (spec 25 / ADR-0027, story S-20 S1). The client gates the
        // Servers surface on it so an old daemon never receives ssh.* RPCs.
        sshServers: z.boolean().optional(),
        // Spec mode (spec 28 / ADR-0030): agent.spec_mode.* RPCs and push.
        specMode: z.boolean().optional(),
        // Argo CD (spec 30 / ADR-0034). The client gates the Argo CD surface on it.
        argocd: z.boolean().optional(),
        // SigNoz built-in (spec 43 / ADR-0069); follows the plugin switch. The app gates the
        // SigNoz settings and cockpit on it.
        // COMPAT(signoz): added in v0.12.4, remove gate after 2027-06-01.
        signoz: z.boolean().optional(),
        // Sentry built-in (spec 44 / ADR-0070); follows the plugin switch. The app gates the
        // Sentry settings and cockpit on it.
        // COMPAT(sentry): added in v0.12.5, remove gate after 2027-06-01.
        sentry: z.boolean().optional(),
        // MCP Manager built-in (spec 46 / ADR-0078); follows the plugin switch. The app gates the
        // MCP pill, the install/Connect cards and Settings → MCP servers on it.
        // COMPAT(mcpManager): added in v0.12.8, remove gate after 2027-06-01.
        mcpManager: z.boolean().optional(),
        // Remote devices built-in (spec 45 / ADR-0072); follows the plugin switch. The app gates
        // the Devices section and remote_devices.* RPCs on it.
        // COMPAT(remoteDevices): added in v0.12.6, remove gate after 2027-06-01.
        remoteDevices: z.boolean().optional(),
        // Adaptive live view (ADR-0074 §2): remote_devices.live.start takes maxFps up to 20 and
        // live frames carry `stats`/`capturedAtMs`. Older daemons refuse maxFps > 4.
        // COMPAT(remoteDevicesLive15): added in v0.12.7, remove gate after 2027-06-01.
        remoteDevicesLive15: z.boolean().optional(),
        // Remote devices co-control (ADR-0074 §1): Take control no longer blocks agents and
        // remote_devices.agent.pause/resume exist. The app shows Pause agent only with it.
        // COMPAT(remoteDevicesCoControl): added in v0.12.7, remove gate after 2027-06-01.
        remoteDevicesCoControl: z.boolean().optional(),
        // H.264 live view, cursor and clipboard (ADR-0076): remote_devices.live.start takes
        // `codecs`/maxFps ≤ 60, remote_devices.live.video/cursor pushes, live.keyframe/feedback and
        // clipboard.* RPCs. Older daemons stream JPEG only and refuse the new RPCs.
        // COMPAT(remoteDevicesVideo): added in v0.12.7, remove gate after 2027-06-01.
        remoteDevicesVideo: z.boolean().optional(),
        // Sims smooth screen and direct typing (ADR-0080): simulator/screen/subscribe takes
        // `codecs` and maxFps ≤ 30, H.264 video frames (opcode 0x21),
        // simulator.screen.request_keyframe and simulator.input.press_key. The app types named keys
        // into the live view only with it; older daemons send JPEG at ≤ 15 fps.
        // COMPAT(simsSmoothScreen): added in v0.12.8, remove gate after 2027-06-01.
        simsSmoothScreen: z.boolean().optional(),
        // Sideload (spec 26 / ADR-0032): the Sims "Sideload" tab and sideload.* / android.* RPCs.
        sideload: z.boolean().optional(),
        // Sideload "Browse host…" (26.9 / ADR-0032 §9): sideload.host.browse. The app shows the
        // button only with it; v0.9.48 daemons do not answer that RPC.
        sideloadHostBrowse: z.boolean().optional(),
        // Jira (spec 29 / ADR-0034): the client capability `jira`; gates the Jira surface,
        // the jira.* RPCs and the `jira_issue` attachment.
        jira: z.boolean().optional(),
        // Relay second path (spec 35 / ADR-0048): pairing offers carry `relay`,
        // server_info carries the relay descriptor, and the app shows the Relay badge.
        relay: z.boolean().optional(),
        checkoutDiffAll: z.boolean().optional(),
        backgroundWorkspaces: z.boolean().optional(),
        // COMPAT(connectedClients): added in v0.12.11, remove gate after 2027-06-04.
        connectedClients: z.boolean().optional(),
        // COMPAT(daemonPasswordManagement): added in v0.12.14 (Paseo v0.20.0), remove gate after 2027-06-15.
        daemonPasswordManagement: z.boolean().optional(),
        // COMPAT(pluginToolGroups): added in v0.12.11, remove gate after 2027-06-04.
        pluginToolGroups: z.boolean().optional(),
        // Settings → Host → Tailscale (spec 15.12): `server_info.tailscale` and host.tsnet.*.
        // COMPAT(tailscaleHost): added in v0.12.14, remove gate after 2027-06-06.
        tailscaleHost: z.boolean().optional(),
        // Spec 15.12 (2026-12-07): the "Enable Tailscale" switch, `host.tsnet.set_enabled` and
        // `server_info.tailscale.enabled`.
        // COMPAT(tailscaleSwitch): added in v0.12.14, remove gate after 2027-06-07.
        tailscaleSwitch: z.boolean().optional(),
      })
      .optional(),
  })
  .passthrough()
  .transform((payload) => ({
    ...payload,
    hostname: payload.hostname ?? null,
    version: payload.version ?? null,
  }));

export const StatusMessageSchema = z.object({
  type: z.literal("status"),
  payload: z
    .object({
      status: z.string(),
    })
    .passthrough(), // Allow additional fields
});

export const PongMessageSchema = z.object({
  type: z.literal("pong"),
  payload: z.object({
    requestId: z.string(),
    clientSentAt: z.number().int().optional(),
    serverReceivedAt: z.number().int(),
    serverSentAt: z.number().int(),
  }),
});

export const RpcErrorMessageSchema = z.object({
  type: z.literal("rpc_error"),
  payload: z.object({
    requestId: z.string(),
    requestType: z.string().optional(),
    error: z.string(),
    code: z.string().optional(),
  }),
});

const AgentStatusWithRequestSchema = z.object({
  agentId: z.string(),
  requestId: z.string(),
});

const AgentStatusWithTimelineSchema = AgentStatusWithRequestSchema.extend({
  timelineSize: z.number().optional(),
});

export const AgentCreatedStatusPayloadSchema = z
  .object({
    status: z.literal("agent_created"),
    agent: AgentSnapshotPayloadSchema,
  })
  .extend(AgentStatusWithRequestSchema.shape);

export const AgentCreateFailedStatusPayloadSchema = z.object({
  status: z.literal("agent_create_failed"),
  requestId: z.string(),
  error: z.string(),
  errorCode: z.string().optional(),
});

export const AgentResumedStatusPayloadSchema = z
  .object({
    status: z.literal("agent_resumed"),
    agent: AgentSnapshotPayloadSchema,
  })
  .extend(AgentStatusWithTimelineSchema.shape);

export const AgentRefreshedStatusPayloadSchema = z
  .object({
    status: z.literal("agent_refreshed"),
  })
  .extend(AgentStatusWithTimelineSchema.shape);

export const RestartRequestedStatusPayloadSchema = z.object({
  status: z.literal("restart_requested"),
  clientId: z.string(),
  reason: z.string().optional(),
  requestId: z.string(),
});

export const ShutdownRequestedStatusPayloadSchema = z.object({
  status: z.literal("shutdown_requested"),
  clientId: z.string(),
  requestId: z.string(),
});

export const DaemonConfigChangedStatusPayloadSchema = z
  .object({
    status: z.literal("daemon_config_changed"),
    config: MutableDaemonConfigSchema,
  })
  .passthrough();

export const PluginCatalogChangedStatusPayloadSchema = z.object({
  status: z.literal("plugin_catalog_changed"),
  pluginId: PluginIdSchema,
});

export const PluginSettingsChangedStatusPayloadSchema = z.object({
  status: z.literal("plugin_settings_changed"),
  pluginId: PluginIdSchema,
  settingsId: z.string(),
});

export const KnownStatusPayloadSchema = z.discriminatedUnion("status", [
  AgentCreatedStatusPayloadSchema,
  AgentCreateFailedStatusPayloadSchema,
  AgentResumedStatusPayloadSchema,
  AgentRefreshedStatusPayloadSchema,
  ShutdownRequestedStatusPayloadSchema,
  RestartRequestedStatusPayloadSchema,
  DaemonConfigChangedStatusPayloadSchema,
  PluginCatalogChangedStatusPayloadSchema,
  PluginSettingsChangedStatusPayloadSchema,
  SkillsChangedStatusPayloadSchema,
  UsageChangedStatusPayloadSchema,
]);

export type KnownStatusPayload = z.infer<typeof KnownStatusPayloadSchema>;

export const ArtifactMessageSchema = z.object({
  type: z.literal("artifact"),
  payload: z.object({
    type: z.enum(["markdown", "diff", "image", "code"]),
    id: z.string(),
    title: z.string(),
    content: z.string(),
    isBase64: z.boolean(),
  }),
});

export const ProjectCheckoutLiteNotGitPayloadSchema = z
  .object({
    cwd: z.string(),
    isGit: z.literal(false),
    currentBranch: z.null(),
    remoteUrl: z.null(),
    worktreeRoot: z.null().optional(),
    isJAgentDeskOwnedWorktree: z.literal(false),
    mainRepoRoot: z.null(),
  })
  .transform((value) => ({
    ...value,
    worktreeRoot: null,
  }));

export const ProjectCheckoutLiteGitNonJAgentDeskPayloadSchema = z
  .object({
    cwd: z.string(),
    isGit: z.literal(true),
    currentBranch: z.string().nullable(),
    remoteUrl: z.string().nullable(),
    worktreeRoot: z.string().optional(),
    isJAgentDeskOwnedWorktree: z.literal(false),
    mainRepoRoot: z.string().nullable().optional().default(null),
  })
  .transform((value) => ({
    ...value,
    worktreeRoot: value.worktreeRoot ?? value.cwd,
  }));

export const ProjectCheckoutLiteGitJAgentDeskPayloadSchema = z
  .object({
    cwd: z.string(),
    isGit: z.literal(true),
    currentBranch: z.string().nullable(),
    remoteUrl: z.string().nullable(),
    worktreeRoot: z.string().optional(),
    isJAgentDeskOwnedWorktree: z.literal(true),
    mainRepoRoot: z.string(),
  })
  .transform((value) => ({
    ...value,
    worktreeRoot: value.worktreeRoot ?? value.cwd,
  }));

export const ProjectCheckoutLitePayloadSchema = z.union([
  ProjectCheckoutLiteNotGitPayloadSchema,
  ProjectCheckoutLiteGitNonJAgentDeskPayloadSchema,
  ProjectCheckoutLiteGitJAgentDeskPayloadSchema,
]);

export const ProjectPlacementPayloadSchema = z.object({
  projectKey: z.string(),
  projectName: z.string(),
  workspaceName: z.string().nullable().optional(),
  checkout: ProjectCheckoutLitePayloadSchema,
});

export const WorkspaceScriptLifecycleSchema = z.enum(["running", "stopped"]);

export const WorkspaceScriptHealthSchema = z.enum(["healthy", "unhealthy"]);

export const WorkspaceScriptPayloadSchema = z.object({
  scriptName: z.string(),
  type: z.enum(["script", "service"]).optional().default("service"),
  hostname: z.string(),
  port: z.number().int().positive().nullable(),
  localProxyUrl: z.string().nullable().optional(),
  publicProxyUrl: z.string().nullable().optional(),
  proxyUrl: z.string().nullable().optional().default(null),
  lifecycle: WorkspaceScriptLifecycleSchema,
  health: WorkspaceScriptHealthSchema.nullable(),
  exitCode: z.number().nullable().optional().default(null),
  terminalId: z.string().nullable().optional().default(null),
  // COMPAT(workspaceScriptTunnels): added in v0.12.11; optional so older clients and daemons agree.
  tunnel: WorkspaceScriptTunnelSchema.nullable().optional(),
});

/**
 * Where a workspace's forge is on the web, resolved by the daemon so every
 * client builds the same links.
 */
export const ForgeWebSchema = z.object({
  /** Web host of the forge: the SSH config alias resolved, cloud SSH hosts mapped to their web host. */
  host: z.string(),
  /**
   * Repository path that owns issue and change-request numbers when it is not
   * the origin repository, such as a fork's parent. Absent: the origin repository.
   */
  referenceRepository: z.string().optional(),
});

export type ForgeWeb = z.infer<typeof ForgeWebSchema>;

const WorkspaceGitRuntimePayloadSchema = z
  .object({
    currentBranch: z.string().nullable().optional(),
    remoteUrl: z.string().nullable().optional(),
    isJAgentDeskOwnedWorktree: z.boolean().optional(),
    isDirty: z.boolean().nullable().optional(),
    aheadBehind: z
      .object({
        ahead: z.number(),
        behind: z.number(),
      })
      .nullable()
      .optional(),
    aheadOfOrigin: z.number().nullable().optional(),
    behindOfOrigin: z.number().nullable().optional(),
  })
  .optional()
  .nullable();

export const WorkspaceGitHubRuntimePayloadSchema = z
  .object({
    featuresEnabled: z.boolean().optional(),
    pullRequest: z
      .object({
        number: z.number().optional(),
        url: z.string(),
        title: z.string(),
        state: z.string(),
        baseRefName: z.string(),
        headRefName: z.string(),
        isMerged: z.boolean(),
        isDraft: z.boolean().optional(),
        mergeable: z.enum(["MERGEABLE", "CONFLICTING", "UNKNOWN"]).catch("UNKNOWN").optional(),
        checks: z
          .array(
            z.object({
              name: z.string(),
              status: z.enum(["success", "failure", "pending", "skipped", "cancelled"]),
              url: z.string().nullable(),
              workflow: z.string().optional(),
              duration: z.string().optional(),
              // Upstream v0.7.2: open so future forge-neutral refinements stay parse-compatible.
              traits: z.array(z.string()).optional(),
            }),
          )
          .optional(),
        checksStatus: z.enum(["none", "pending", "success", "failure"]).optional(),
        reviewDecision: z.enum(["approved", "changes_requested", "pending"]).nullable().optional(),
        repoOwner: z.string().optional(),
        repoName: z.string().optional(),
        github: z.unknown().optional(),
      })
      .nullable()
      .optional(),
    error: z
      .object({
        message: z.string(),
      })
      .nullable()
      .optional(),
    refreshedAt: z.string().nullable().optional(),
  })
  .optional()
  .nullable();

export const WorkspaceDescriptorPayloadSchema = z
  .object({
    // Informational creation ancestry; independent of placement and lifecycle.
    parentWorkspaceId: z.string().optional(),
    id: z.string(),
    background: z.boolean().optional(),
    projectId: z.string(),
    projectDisplayName: z.string(),
    // COMPAT(projectCustomName): added in v0.1.76, drop the optional gate when floor >= v0.1.76.
    // When the user has renamed a project, projectDisplayName carries the resolved
    // value (customName) and projectCustomName mirrors the raw override so the
    // settings UI can prefill its input and offer a "reset" action.
    projectCustomName: z.string().nullable().optional(),
    // Identifies the project's stored custom icon; null means automatic.
    // COMPAT(projectCustomIcon): added in v0.2.0, remove after 2027-01-20.
    projectCustomIconRevision: z.string().nullable().optional(),
    projectRootPath: z.string(),
    workspaceDirectory: z.string().optional(),
    // COMPAT(worktreeSlug): added in v0.2.6, remove optional after 2027-01-31.
    // Present only for JAgentDesk-owned worktrees; this is the basename of their root directory.
    worktreeSlug: z.string().optional(),
    projectKind: z.enum(["git", "non_git", "directory"]),
    // COMPAT(workspaces): keep legacy directory workspace kind parseable.
    workspaceKind: z.enum(["directory", "local_checkout", "checkout", "worktree"]),
    name: z.string(),
    // COMPAT(workspaceTitles): added in v0.1.97, drop the optional gate when floor >= v0.1.97.
    // When the user has titled a workspace, `name` carries the resolved value
    // (title) and `title` mirrors the raw override so the rename UI can prefill
    // its input and offer a "reset to branch name" action. Null means the name
    // is derived from the branch/directory.
    title: z.string().nullable().optional(),
    // COMPAT(workspacePinning): added in v0.1.107, remove optional after 2027-01-12.
    pinnedAt: z.string().nullable().optional(),
    // COMPAT(workspaceLabels): added in v0.5.0, remove optional after 2027-08-14.
    labels: z.array(z.string()).optional(),
    metadata: EntityMetadataSchema.optional(),
    // Retained for wire parsing of older daemon descriptors.
    internal: z.boolean().optional(),
    archivingAt: z.string().nullable().optional().default(null),
    status: WorkspaceStateBucketSchema,
    // Best-effort workspace status entry timestamp. Old daemons omit the
    // field; old clients treat missing and null equivalently. The transform
    // coerces a missing field to `null` so downstream code never has to
    // handle `undefined`.
    statusEnteredAt: z
      .string()
      .nullish()
      .transform((value) => value ?? null),
    activityAt: z.string().nullable(),
    createdAt: z.string().optional(),
    lastUserMessageAt: z.string().nullable().optional(),
    diffStat: z
      .object({
        additions: z.number(),
        deletions: z.number(),
      })
      .nullable()
      .optional(),
    scripts: z.array(WorkspaceScriptPayloadSchema).default([]),
    gitRuntime: WorkspaceGitRuntimePayloadSchema,
    githubRuntime: WorkspaceGitHubRuntimePayloadSchema,
    // COMPAT(forge): added in v0.1.106, remove after 2026-12-27. The forge resolved
    // for this workspace, so the sidebar/hover-card render the right brand mark.
    // Old daemons omit it; absent means the client falls back to GitHub.
    forge: z.string().optional(),
    // COMPAT(forgeWeb): added in v0.9.59; remove remote-derived links after 2027-05-23.
    forgeWeb: ForgeWebSchema.optional(),
    project: ProjectPlacementPayloadSchema.optional(),
  })
  .transform((workspace) => ({
    ...workspace,
    workspaceDirectory: workspace.workspaceDirectory ?? workspace.projectRootPath,
  }));

export const AgentUpdateMessageSchema = z.object({
  type: z.literal("agent_update"),
  payload: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("upsert"),
      agent: AgentSnapshotPayloadSchema,
      project: ProjectPlacementPayloadSchema.nullable().optional(),
    }),
    z.object({
      kind: z.literal("remove"),
      agentId: z.string(),
    }),
  ]),
});

export const AgentStreamMessageSchema = z.object({
  type: z.literal("agent_stream"),
  payload: z.object({
    agentId: z.string(),
    event: AgentStreamEventPayloadSchema,
    timestamp: z.string(),
    // Present for timeline events. Maps 1:1 to canonical in-memory timeline rows.
    seq: z.number().int().nonnegative().optional(),
    epoch: z.string().optional(),
  }),
});

export const AgentStatusMessageSchema = z.object({
  type: z.literal("agent_status"),
  payload: z.object({
    agentId: z.string(),
    status: z.string(),
    info: AgentSnapshotPayloadSchema,
  }),
});

export const AgentListMessageSchema = z.object({
  type: z.literal("agent_list"),
  payload: z.object({
    agents: z.array(AgentSnapshotPayloadSchema),
  }),
});

const AgentDirectoryResponseEntrySchema = z.object({
  agent: AgentSnapshotPayloadSchema,
  project: ProjectPlacementPayloadSchema,
  // Relevance of this entry to the request's `search`, lower being better.
  // Set only when the request carried a query; a client merging results from
  // several hosts needs it to interleave their separately ranked pages.
  searchScore: z.number().optional(),
  // Where the query matched, so the row can mark it. The ranker computes this
  // anyway; sending it keeps the client from re-deriving a second opinion that
  // could disagree with the ranking it is explaining.
  searchMatches: z.array(AgentSearchMatchSchema).optional(),
});

const AgentDirectoryPageInfoSchema = z.object({
  nextCursor: z.string().nullable(),
  prevCursor: z.string().nullable(),
  hasMore: z.boolean(),
});

export const FetchAgentsResponseMessageSchema = z.object({
  type: z.literal("fetch_agents_response"),
  payload: z.object({
    requestId: z.string(),
    subscriptionId: z.string().nullable().optional(),
    entries: z.array(AgentDirectoryResponseEntrySchema),
    pageInfo: AgentDirectoryPageInfoSchema,
  }),
});

export const FetchAgentHistoryResponseMessageSchema = z.object({
  type: z.literal("fetch_agent_history_response"),
  payload: z.object({
    requestId: z.string(),
    entries: z.array(AgentDirectoryResponseEntrySchema),
    pageInfo: AgentDirectoryPageInfoSchema,
    // More sessions matched the request's `search` than the page could hold.
    // Distinct from `pageInfo.hasMore`, which promises a fetchable next page —
    // a ranked result set has none, and the way on is a narrower query.
    searchTruncated: z.boolean().optional(),
  }),
});

export const FetchRecentProviderSessionsResponseMessageSchema = z.object({
  type: z.literal("fetch_recent_provider_sessions_response"),
  payload: z.object({
    requestId: z.string(),
    entries: z.array(RecentProviderSessionDescriptorPayloadSchema),
    filteredAlreadyImportedCount: z.number().int().nonnegative().optional(),
    providerErrors: z
      .array(
        z.object({
          provider: z.string(),
          message: z.string(),
        }),
      )
      .optional(),
  }),
});

// COMPAT(workspaceProjects): added in v0.1.97, drop the optional gate when floor >= v0.1.97.
// A project parent that has zero active workspaces. The sidebar renders the
// project row with a new-workspace child so projects persist after their last
// workspace is archived.
export const WorkspaceProjectDescriptorPayloadSchema = z.object({
  projectId: z.string(),
  // COMPAT(projectKey): added in v0.2.4 on 2026-07-28; remove optional after 2027-01-28.
  projectKey: z.string().optional(),
  projectDisplayName: z.string(),
  projectCustomName: z.string().nullable().optional(),
  // COMPAT(projectCustomIcon): added in v0.2.0, remove after 2027-01-20.
  projectCustomIconRevision: z.string().nullable().optional(),
  projectRootPath: z.string(),
  projectKind: z.enum(["git", "non_git", "directory"]),
});

export const FetchWorkspacesResponseMessageSchema = z.object({
  type: z.literal("fetch_workspaces_response"),
  payload: z.object({
    requestId: z.string(),
    subscriptionId: z.string().nullable().optional(),
    entries: z.array(WorkspaceDescriptorPayloadSchema),
    // COMPAT(workspaceProjects): added in v0.1.97, drop the optional gate when floor >= v0.1.97.
    // Project parents with no active workspaces. Old daemons omit it; old clients
    // ignore it. Only populated on the first page (no cursor).
    emptyProjects: z.array(WorkspaceProjectDescriptorPayloadSchema).optional().default([]),
    pageInfo: z.object({
      nextCursor: z.string().nullable(),
      prevCursor: z.string().nullable(),
      hasMore: z.boolean(),
    }),
  }),
});

export const WorkspaceUpdateMessageSchema = z.object({
  type: z.literal("workspace_update"),
  payload: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("upsert"),
      workspace: WorkspaceDescriptorPayloadSchema,
    }),
    z.object({
      kind: z.literal("remove"),
      id: z.string(),
      // COMPAT(workspaceProjects): added in v0.1.97, drop the optional gate when floor >= v0.1.97.
      // When archiving this workspace leaves its project with no active
      // workspaces, the daemon includes the project parent so the sidebar keeps
      // rendering it without waiting for a full re-hydration. Old daemons omit
      // it; old clients ignore it and surface the project on their next
      // workspace fetch instead.
      emptyProject: WorkspaceProjectDescriptorPayloadSchema.optional(),
      // Project removal is represented on the existing workspace update channel
      // so old clients can still parse the message and ignore the extra field.
      removedProjectId: z.string().optional(),
    }),
  ]),
});

export const ProjectUpdateMessageSchema = z.object({
  type: z.literal("project.update"),
  payload: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("upsert"), project: WorkspaceProjectDescriptorPayloadSchema }),
    z.object({ kind: z.literal("remove"), projectId: z.string() }),
  ]),
});

export const ProjectListResponseMessageSchema = z.object({
  type: z.literal("project.list.response"),
  payload: z.object({
    requestId: z.string(),
    projects: z.array(WorkspaceProjectDescriptorPayloadSchema),
  }),
});

export const ProjectSuggestionSchema = z.object({
  // The main repository root for git checkouts and their worktrees; the session cwd otherwise.
  rootPath: z.string(),
  displayName: z.string(),
  sessionCount: z.number().int().nonnegative(),
  providerIds: z.array(z.string()),
  lastActivityAt: z.string(),
});

export const ProjectSuggestionsResponseSchema = z.object({
  type: z.literal("project.suggestions.response"),
  payload: z.object({
    requestId: z.string(),
    suggestions: z.array(ProjectSuggestionSchema),
    providerErrors: z.array(z.object({ provider: z.string(), message: z.string() })),
  }),
});

export const ScriptStatusUpdateMessageSchema = z.object({
  type: z.literal("script_status_update"),
  payload: z.object({
    workspaceId: z.string(),
    scripts: z.array(WorkspaceScriptPayloadSchema),
  }),
});

export const WorkspaceSetupProgressMessageSchema = z.object({
  type: z.literal("workspace_setup_progress"),
  payload: z.object({
    workspaceId: z.string(),
    status: z.enum(["running", "completed", "failed"]),
    detail: WorktreeSetupDetailPayloadSchema,
    error: z.string().nullable(),
  }),
});

export const WorkspaceSetupSnapshotSchema = z.object({
  status: z.enum(["running", "completed", "failed"]),
  detail: WorktreeSetupDetailPayloadSchema,
  error: z.string().nullable(),
});

export const WorkspaceSetupSubscribeResponseSchema = z.object({
  type: z.literal("workspace.setup.subscribe.response"),
  payload: z.object({
    requestId: z.string(),
    subscriptionId: z.string().optional(),
    workspaceId: z.string(),
    snapshot: WorkspaceSetupSnapshotSchema.nullable(),
  }),
});

export const WorkspaceSetupStatusResponseMessageSchema = z.object({
  type: z.literal("workspace_setup_status_response"),
  payload: z.object({
    requestId: z.string(),
    workspaceId: z.string(),
    snapshot: WorkspaceSetupSnapshotSchema.nullable(),
  }),
});

export const OpenProjectResponseMessageSchema = z.object({
  type: z.literal("open_project_response"),
  payload: z.object({
    requestId: z.string(),
    workspace: WorkspaceDescriptorPayloadSchema.nullable(),
    error: z.string().nullable(),
    // Unknown codes from newer daemons degrade to null; clients fall back to `error`.
    errorCode: z.enum(["directory_not_found"]).nullish().catch(null),
  }),
});

export const ProjectAddResponseSchema = z.object({
  type: z.literal("project.add.response"),
  payload: z.object({
    requestId: z.string(),
    project: WorkspaceProjectDescriptorPayloadSchema.nullable(),
    error: z.string().nullable(),
    errorCode: z.enum(["directory_not_found"]).nullish().catch(null),
  }),
});

export const ProjectCreateDirectoryErrorCodeSchema = z.enum([
  "invalid_name",
  "parent_directory_not_found",
  "directory_exists",
  "permission_denied",
  "registration_failed",
  "filesystem_error",
]);

export const ProjectCreateDirectoryResponseSchema = z.object({
  type: z.literal("project.create_directory.response"),
  payload: z.object({
    requestId: z.string(),
    directoryPath: z.string().nullable(),
    project: WorkspaceProjectDescriptorPayloadSchema.nullable(),
    error: z.string().nullable(),
    // Error codes are open-ended on the wire so older clients can still parse
    // responses after a newer daemon learns another failure reason.
    errorCode: z.string().nullable(),
  }),
});

export const WorkspaceGithubSearchRepositoriesResponseSchema = z.object({
  type: z.literal("workspace.github.search_repositories.response"),
  payload: z.discriminatedUnion("status", [
    z.object({
      status: z.literal("success"),
      requestId: z.string(),
      repositories: z.array(GithubRepositorySchema),
      available: z.literal(true),
      error: z.null(),
    }),
    z.object({
      status: z.literal("unavailable"),
      requestId: z.string(),
      repositories: z.array(GithubRepositorySchema),
      reason: z.literal("gh_missing"),
      available: z.literal(false),
      error: z.string(),
    }),
    z.object({
      status: z.literal("unauthenticated"),
      requestId: z.string(),
      repositories: z.array(GithubRepositorySchema),
      available: z.literal(false),
      error: z.string(),
    }),
    z.object({
      status: z.literal("error"),
      requestId: z.string(),
      repositories: z.array(GithubRepositorySchema),
      available: z.literal(true),
      error: z.string(),
    }),
  ]),
});

export const ProjectGithubCloneResponseSchema = z.object({
  type: z.literal("project.github.clone.response"),
  payload: z.object({
    requestId: z.string(),
    repo: z.string().trim().min(MIN_REPOSITORY_PATH_LENGTH),
    checkoutPath: z.string().nullable(),
    project: WorkspaceProjectDescriptorPayloadSchema.nullable(),
    error: z.string().nullable(),
  }),
});

export const StartWorkspaceScriptResponseMessageSchema = z.object({
  type: z.literal("start_workspace_script_response"),
  payload: z.object({
    requestId: z.string(),
    workspaceId: z.string(),
    scriptName: z.string(),
    terminalId: z.string().nullable(),
    error: z.string().nullable(),
  }),
});

const WorkspaceScriptOperationPayloadSchema = z.object({
  requestId: z.string(),
  workspaceId: z.string(),
  scriptName: z.string().optional(),
  script: WorkspaceScriptPayloadSchema.nullable().optional(),
  scripts: z.array(WorkspaceScriptPayloadSchema).optional(),
  error: z.string().nullable(),
});

export const WorkspaceScriptListResponseMessageSchema = z.object({
  type: z.literal("workspace.script.list.response"),
  payload: WorkspaceScriptOperationPayloadSchema,
});

export const WorkspaceScriptStartResponseMessageSchema = z.object({
  type: z.literal("workspace.script.start.response"),
  payload: WorkspaceScriptOperationPayloadSchema,
});

export const WorkspaceScriptStopResponseMessageSchema = z.object({
  type: z.literal("workspace.script.stop.response"),
  payload: WorkspaceScriptOperationPayloadSchema,
});

export const WorkspaceScriptTunnelOpenResponseMessageSchema = z.object({
  type: z.literal("workspace.script.tunnel.open.response"),
  payload: WorkspaceScriptOperationPayloadSchema,
});

export const WorkspaceScriptTunnelCloseResponseMessageSchema = z.object({
  type: z.literal("workspace.script.tunnel.close.response"),
  payload: WorkspaceScriptOperationPayloadSchema,
});

// COMPAT(desktopEditorBridge): added in v0.1.88, remove after 2026-12-03 once old clients no longer parse daemon editor RPC responses.
export const LegacyListAvailableEditorsResponseMessageSchema = z.object({
  type: z.literal("list_available_editors_response"),
  payload: z.object({
    requestId: z.string(),
    editors: z.array(
      z.object({
        id: z.string().trim().min(1),
        label: z.string(),
      }),
    ),
    error: z.string().nullable(),
  }),
});

export const LegacyOpenInEditorResponseMessageSchema = z.object({
  type: z.literal("open_in_editor_response"),
  payload: z.object({
    requestId: z.string(),
    error: z.string().nullable(),
  }),
});

export const ArchiveWorkspaceResponseMessageSchema = z.object({
  type: z.literal("archive_workspace_response"),
  payload: z.object({
    requestId: z.string(),
    workspaceId: z.string(),
    archivedAt: z.string().nullable(),
    error: z.string().nullable(),
    removedDirectory: z.boolean().optional(),
    directoryLeftBehind: z.object({ path: z.string(), reason: z.string() }).optional(),
    // An undo stopped this archive before it finished; `error` carries the reason.
    canceled: z.boolean().optional(),
  }),
});

export const FetchAgentResponseMessageSchema = z.object({
  type: z.literal("fetch_agent_response"),
  payload: z.object({
    requestId: z.string(),
    agent: AgentSnapshotPayloadSchema.nullable(),
    project: ProjectPlacementPayloadSchema.nullable().optional(),
    error: z.string().nullable(),
  }),
});

const AgentTimelineSeqRangeSchema = z.object({
  startSeq: z.number().int().nonnegative(),
  endSeq: z.number().int().nonnegative(),
});

export const AgentTimelineEntryPayloadSchema = z.object({
  provider: AgentProviderSchema,
  item: AgentTimelineItemPayloadSchema,
  turnId: z.string().optional(),
  timestamp: z.string(),
  seqStart: z.number().int().nonnegative(),
  seqEnd: z.number().int().nonnegative(),
  sourceSeqRanges: z.array(AgentTimelineSeqRangeSchema),
  collapsed: z.array(z.enum(["assistant_merge", "reasoning_merge", "tool_lifecycle", "identity"])),
  /** Set on the row that carries the turn footer: the turn's last assistant message, else its last tool call. */
  turnMetrics: z.array(AgentMetricSchema).optional(),
});

export const FetchAgentTimelineResponseMessageSchema = z.object({
  type: z.literal("fetch_agent_timeline_response"),
  payload: z.object({
    requestId: z.string(),
    agentId: z.string(),
    agent: AgentSnapshotPayloadSchema.nullable(),
    direction: z.enum(["tail", "before", "after"]),
    projection: z.enum(["projected", "canonical"]),
    epoch: z.string(),
    reset: z.boolean(),
    staleCursor: z.boolean(),
    gap: z.boolean(),
    window: z.object({
      minSeq: z.number().int().nonnegative(),
      maxSeq: z.number().int().nonnegative(),
      nextSeq: z.number().int().nonnegative(),
    }),
    startCursor: AgentTimelineCursorSchema.nullable(),
    endCursor: AgentTimelineCursorSchema.nullable(),
    hasOlder: z.boolean(),
    hasNewer: z.boolean(),
    mergeWindow: z.boolean().optional(),
    entries: z.array(AgentTimelineEntryPayloadSchema),
    error: z.string().nullable(),
  }),
});

export const AgentTimelineListPromptsResponseMessageSchema = z.object({
  type: z.literal("agent.timeline.list_prompts.response"),
  payload: z.object({
    requestId: z.string(),
    agentId: z.string(),
    epoch: z.string(),
    prompts: z.array(
      z.object({
        seq: z.number().int().nonnegative(),
        timestamp: z.string(),
        preview: z.string(),
      }),
    ),
    error: z.string().nullable(),
  }),
});

export const ProviderSubagentDescriptorPayloadSchema = z.object({
  id: z.string(),
  parentAgentId: z.string(),
  // Optional for descriptors from older daemons; retain the optional wire field.
  parentSubagentId: z.string().nullable().optional(),
  provider: AgentProviderSchema,
  title: z.string().nullable(),
  description: z.string().nullable(),
  status: z.enum(["running", "completed", "failed", "canceled"]),
  createdAt: z.string(),
  updatedAt: z.string(),
  toolCallId: z.string().nullable(),
  cwd: z.string().nullable().optional(),
  // Compact provider-owned context for the shared track. Providers choose what belongs here and
  // format it for display; clients must not parse provider-specific facts out of this string.
  subtitle: z.string().nullable().optional(),
});

export type ProviderSubagentDescriptorPayload = z.infer<
  typeof ProviderSubagentDescriptorPayloadSchema
>;

export const ProviderSubagentListResponseMessageSchema = z.object({
  type: z.literal("agent.provider_subagents.list.response"),
  payload: z.object({
    requestId: z.string(),
    parentAgentId: z.string(),
    subagents: z.array(ProviderSubagentDescriptorPayloadSchema),
    error: z.string().nullable(),
  }),
});

export const AgentBackgroundWorkItemSchema = z.object({
  id: z.string(),
  // Open string: known kinds include "shell" and "monitor".
  // Clients treat unknown values as "other".
  kind: z.string(),
  description: z.string().nullable(),
  command: z.string().optional(),
  startedAt: z.string(),
  canStop: z.boolean().optional(),
  stopToken: z.string().optional(),
});

export type AgentBackgroundWorkItemPayload = z.infer<typeof AgentBackgroundWorkItemSchema>;

export const AgentBackgroundWorkListResponseMessageSchema = z.object({
  type: z.literal("agent.background_work.list.response"),
  payload: z.object({
    requestId: z.string(),
    agentId: z.string(),
    items: z.array(AgentBackgroundWorkItemSchema),
    error: z.string().nullable(),
  }),
});

export const AgentBackgroundWorkStopResponseMessageSchema = z.object({
  type: z.literal("agent.background_work.stop.response"),
  payload: z.object({
    requestId: z.string(),
    agentId: z.string(),
    itemId: z.string(),
    error: z.string().nullable(),
  }),
});

// Event push delivered through session.events.set_subscription; it has no .request/.response pair.
// Each update replaces the agent's whole list.
export const AgentBackgroundWorkUpdateMessageSchema = z.object({
  type: z.literal("agent.background_work.update"),
  payload: z.object({
    subscriptionId: z.string().optional(),
    agentId: z.string(),
    items: z.array(AgentBackgroundWorkItemSchema),
  }),
});

// ADR-0064: one place a background item's output can be read. Every source comes from the
// item's own command or provider; none comes from a client-sent path.
export const AgentBackgroundWorkSourceSchema = z.object({
  id: z.string(),
  // Open string: "provider", "redirect" (a file the command writes its output to) or "script"
  // (the file the command runs). Clients skip kinds they do not know.
  kind: z.string(),
  // File name for redirect and script sources.
  label: z.string(),
  path: z.string().optional(),
  // Provider: output is readable. Redirect: the file exists yet (false while waiting for it).
  available: z.boolean().optional(),
  size: z.number().int().nonnegative().optional(),
  modifiedAt: z.string().nullable().optional(),
  // Script sources: the first 64 KiB of the file.
  script: z
    .object({
      content: z.string(),
      truncated: z.boolean(),
      lineCount: z.number().int().nonnegative(),
    })
    .optional(),
  // Redirect sources: the agent's latest read of this file, from its own timeline.
  lastRead: z
    .object({
      at: z.string(),
      content: z.string(),
      truncated: z.boolean(),
    })
    .optional(),
});

export type AgentBackgroundWorkSourcePayload = z.infer<typeof AgentBackgroundWorkSourceSchema>;

export const AgentBackgroundWorkDetailSchema = z.object({
  id: z.string(),
  // Open string like the list item's kind.
  kind: z.string(),
  description: z.string().nullable(),
  command: z.string().optional(),
  startedAt: z.string(),
  // Open string: "running", "finished", "failed", "stopped". Clients treat unknown values as
  // ended work.
  status: z.string(),
  endedAt: z.string().nullable(),
  exitCode: z.number().int().nullable(),
  // The folder the work runs in, when the provider reports it.
  cwd: z.string().nullable(),
  provider: z.string(),
  // False when the provider exposes no output for this work.
  outputAvailable: z.boolean(),
  canStop: z.boolean().optional(),
  stopToken: z.string().optional(),
  // ADR-0064, gated on features.backgroundWorkSources: the provider source plus redirect files
  // and the script. Absent from older daemons.
  sources: z.array(AgentBackgroundWorkSourceSchema).optional(),
});

export type AgentBackgroundWorkDetailPayload = z.infer<typeof AgentBackgroundWorkDetailSchema>;

export const AgentBackgroundWorkDetailResponseMessageSchema = z.object({
  type: z.literal("agent.background_work.get_detail.response"),
  payload: z.object({
    requestId: z.string(),
    agentId: z.string(),
    itemId: z.string(),
    detail: AgentBackgroundWorkDetailSchema.nullable(),
    error: z.string().nullable(),
  }),
});

export const AgentBackgroundWorkOutputSubscribeResponseMessageSchema = z.object({
  type: z.literal("agent.background_work.output.subscribe.response"),
  payload: z.object({
    requestId: z.string(),
    subscriptionId: z.string(),
    agentId: z.string(),
    itemId: z.string(),
    error: z.string().nullable(),
  }),
});

export const AgentBackgroundWorkOutputUnsubscribeResponseMessageSchema = z.object({
  type: z.literal("agent.background_work.output.unsubscribe.response"),
  payload: z.object({
    requestId: z.string(),
    subscriptionId: z.string(),
    error: z.string().nullable(),
  }),
});

// Push for an output subscription; it has no .request/.response pair. The first push of a
// subscription carries the tail (up to 256 KiB) with `reset: true`.
export const AgentBackgroundWorkOutputMessageSchema = z.object({
  type: z.literal("agent.background_work.output"),
  payload: z.object({
    subscriptionId: z.string(),
    agentId: z.string(),
    itemId: z.string(),
    // ADR-0064: the source this push belongs to, when the subscription named one.
    sourceId: z.string().optional(),
    chunk: z.string(),
    // Byte offset of the chunk in the output. A chunk that starts past the previous
    // `nextOffset` means output was skipped to keep up.
    offset: z.number().int().nonnegative(),
    nextOffset: z.number().int().nonnegative().optional(),
    // Drop what was shown: the stream restarted from the output's tail.
    reset: z.boolean().optional(),
    // The source stopped being readable; no more pushes follow.
    error: z.string().optional(),
  }),
});

// ADR-0068: one process of a background item's tree. `command` is masked and at most 200
// characters; nothing about processes outside the item's tree is ever sent.
export const AgentBackgroundWorkActivityProcessSchema = z.object({
  pid: z.number().int(),
  // Null for the tree's root.
  parentPid: z.number().int().nullable(),
  // The tool it runs ("npm", "vitest"), else the program's base name.
  name: z.string(),
  // The program's base name ("node", "sh").
  executable: z.string(),
  command: z.string(),
  // Open string: "running" or "exited". Clients treat unknown values as exited.
  state: z.string(),
  // Running but without CPU for 30 s, it and everything under it.
  waiting: z.boolean().optional(),
  exitCode: z.number().int().nullable(),
  cpuPercent: z.number().nullable(),
  memoryBytes: z.number().nullable(),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
});

export type AgentBackgroundWorkActivityProcessPayload = z.infer<
  typeof AgentBackgroundWorkActivityProcessSchema
>;

// ADR-0068 §2: one milestone read from the output or the running commands. Open `kind`:
// "phase" (install/build/test/lint), "tests" (a test summary), "error" (the first error line),
// "end" (the task ended). Clients skip kinds they do not know.
export const AgentBackgroundWorkActivityMilestoneSchema = z.object({
  at: z.string(),
  kind: z.string(),
  phase: z.string().optional(),
  passed: z.number().int().optional(),
  failed: z.number().int().optional(),
  skipped: z.number().int().optional(),
  total: z.number().int().optional(),
  // "packages" when a summary counts packages (go test); tests otherwise.
  unit: z.string().optional(),
  // The error line, masked and at most 200 characters.
  text: z.string().optional(),
  status: z.string().optional(),
  exitCode: z.number().int().nullable().optional(),
});

export type AgentBackgroundWorkActivityMilestonePayload = z.infer<
  typeof AgentBackgroundWorkActivityMilestoneSchema
>;

// ADR-0068 §2: shown as a bar only when the output says N/M or a percentage.
export const AgentBackgroundWorkActivityProgressSchema = z.object({
  current: z.number().int().optional(),
  total: z.number().int().optional(),
  percent: z.number().optional(),
  // "tests", "steps", "files", "items"…
  unit: z.string().optional(),
});

export type AgentBackgroundWorkActivityProgressPayload = z.infer<
  typeof AgentBackgroundWorkActivityProgressSchema
>;

export const AgentBackgroundWorkActivitySchema = z.object({
  tree: z.object({
    // Open string: "available", "searching" (the root is not found yet), "unavailable".
    status: z.string(),
    // Why it is unavailable: "not-found", "unsupported".
    reason: z.string().optional(),
    processes: z.array(AgentBackgroundWorkActivityProcessSchema),
  }),
  milestones: z.array(AgentBackgroundWorkActivityMilestoneSchema),
  progress: AgentBackgroundWorkActivityProgressSchema.optional(),
});

export type AgentBackgroundWorkActivityPayload = z.infer<typeof AgentBackgroundWorkActivitySchema>;

export const AgentBackgroundWorkActivitySubscribeResponseMessageSchema = z.object({
  type: z.literal("agent.background_work.activity.subscribe.response"),
  payload: z.object({
    requestId: z.string(),
    subscriptionId: z.string(),
    agentId: z.string(),
    itemId: z.string(),
    error: z.string().nullable(),
  }),
});

export const AgentBackgroundWorkActivityUnsubscribeResponseMessageSchema = z.object({
  type: z.literal("agent.background_work.activity.unsubscribe.response"),
  payload: z.object({
    requestId: z.string(),
    subscriptionId: z.string(),
    error: z.string().nullable(),
  }),
});

// Push for an activity subscription, sent when the snapshot changes (at most every 2 s for
// the tree). Each push is a whole snapshot.
export const AgentBackgroundWorkActivityMessageSchema = z.object({
  type: z.literal("agent.background_work.activity"),
  payload: z.object({
    subscriptionId: z.string(),
    agentId: z.string(),
    itemId: z.string(),
    activity: AgentBackgroundWorkActivitySchema,
  }),
});

export const AgentQueueMissReasonSchema = z.enum(["not_found", "already_dispatching"]);
export type AgentQueueMissReason = z.infer<typeof AgentQueueMissReasonSchema>;

export const AgentQueueWithdrawResponseMessageSchema = z.object({
  type: z.literal("agent.queue.withdraw.response"),
  payload: z.object({
    requestId: z.string(),
    agentId: z.string(),
    messageId: z.string(),
    withdrawn: z.boolean(),
    item: QueuedAgentMessagePayloadSchema.nullable().optional(),
    reason: AgentQueueMissReasonSchema.nullable().optional(),
    error: z.string().nullable(),
  }),
});

export const AgentQueuePromoteResponseMessageSchema = z.object({
  type: z.literal("agent.queue.promote.response"),
  payload: z.object({
    requestId: z.string(),
    agentId: z.string(),
    messageId: z.string(),
    promoted: z.boolean(),
    reason: AgentQueueMissReasonSchema.nullable().optional(),
    error: z.string().nullable(),
  }),
});

export const ProviderSubagentTimelineResponseMessageSchema = z.object({
  type: z.literal("agent.provider_subagents.timeline.get.response"),
  payload: z.object({
    requestId: z.string(),
    parentAgentId: z.string(),
    subagentId: z.string(),
    provider: AgentProviderSchema.nullable(),
    direction: z.enum(["tail", "before", "after"]),
    epoch: z.string(),
    // COMPAT(projectedSubagentTimeline): added after v0.8.0, remove gates after 2027-03-14; retain wire fields.
    projection: z.literal("projected").optional(),
    startCursor: AgentTimelineCursorSchema.nullable().optional(),
    endCursor: AgentTimelineCursorSchema.nullable().optional(),
    reset: z.boolean(),
    staleCursor: z.boolean(),
    gap: z.boolean(),
    window: z.object({
      minSeq: z.number().int().nonnegative(),
      maxSeq: z.number().int().nonnegative(),
      nextSeq: z.number().int().nonnegative(),
    }),
    hasOlder: z.boolean(),
    hasNewer: z.boolean(),
    rows: z.array(
      z.object({
        item: AgentTimelineItemPayloadSchema,
        timestamp: z.string(),
        seq: z.number().int().nonnegative(),
        seqStart: z.number().int().nonnegative().optional(),
        seqEnd: z.number().int().nonnegative().optional(),
        sourceSeqRanges: z
          .array(
            z.object({
              startSeq: z.number().int().nonnegative(),
              endSeq: z.number().int().nonnegative(),
            }),
          )
          .optional(),
      }),
    ),
    error: z.string().nullable(),
  }),
});

export const ProviderSubagentUpdateMessageSchema = z.object({
  type: z.literal("agent.provider_subagents.update"),
  payload: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("upsert"),
      subagent: ProviderSubagentDescriptorPayloadSchema,
    }),
    z.object({
      kind: z.literal("timeline"),
      parentAgentId: z.string(),
      subagentId: z.string(),
      provider: AgentProviderSchema,
      item: AgentTimelineItemPayloadSchema,
      timestamp: z.string(),
      seq: z.number().int().nonnegative(),
      epoch: z.string(),
    }),
    z.object({
      kind: z.literal("remove"),
      parentAgentId: z.string(),
      subagentId: z.string(),
    }),
  ]),
});

export const SetAgentTimelineSubscriptionResponseMessageSchema = z.object({
  type: z.literal("agent.timeline.set_subscription.response"),
  payload: z.object({
    agentIds: z.array(z.string()),
    requestId: z.string(),
    // COMPAT(timelineFreshnessCheck): added in v0.9.59, remove after 2027-05-25.
    timelines: z.record(z.string(), TimelineFreshnessSchema).optional(),
    // The agent row for each chat answered "current", which gets no timeline fetch to carry it.
    // COMPAT(timelineFreshnessCheck): added in v0.9.59, remove after 2027-05-25.
    agents: z.record(z.string(), AgentSnapshotPayloadSchema).optional(),
  }),
});

export const SetProviderSubagentTimelineSubscriptionResponseMessageSchema = z.object({
  type: z.literal("agent.provider_subagents.timeline.set_subscription.response"),
  payload: z.object({ subagents: z.array(ViewedSubagentSchema), requestId: z.string() }),
});

export const AgentAttentionRequiredMessageSchema = z.object({
  type: z.literal("agent_attention_required"),
  payload: z.object({
    agentId: z.string(),
    reason: AgentAttentionReasonSchema,
    timestamp: z.string(),
    shouldNotify: z.boolean(),
    notification: z
      .object({
        title: z.string(),
        body: z.string(),
        data: z.object({
          serverId: z.string(),
          workspaceId: z.string().optional(),
          agentId: z.string(),
          reason: AgentAttentionReasonSchema,
        }),
      })
      .optional(),
  }),
});

export const AgentForkContextResponseMessageSchema = z.object({
  type: z.literal("agent.fork_context.response"),
  payload: z.object({
    requestId: z.string(),
    agentId: z.string(),
    attachment: TextAttachmentSchema.nullable(),
    itemCount: z.number().int().nonnegative(),
    boundaryMessageId: z.string().nullable(),
    boundaryCursor: AgentTimelineCursorSchema.nullable().optional(),
    error: z.string().nullable(),
  }),
});

export const AgentForkResponseMessageSchema = z.object({
  type: z.literal("agent.fork.response"),
  payload: z.object({
    requestId: z.string(),
    agentId: z.string(),
    agent: AgentSnapshotPayloadSchema.nullable(),
    error: z.string().nullable(),
    /** `native_fork_unavailable`: the provider has no native fork; seed a new agent instead. */
    code: z.string().nullable(),
  }),
});

export const CancelAgentResponseMessageSchema = z.object({
  type: z.literal("cancel_agent_response"),
  payload: z.object({
    requestId: z.string(),
    agentId: z.string(),
    agent: AgentSnapshotPayloadSchema.nullable(),
    error: z.string().nullable().optional(),
    /** `run_cancellation_refused`: the stop was refused; Force stop is the remaining way out. */
    code: z.string().nullable().optional(),
  }),
});

export const ClearAgentAttentionResponseMessageSchema = z.object({
  type: z.literal("clear_agent_attention_response"),
  payload: z.object({
    requestId: z.string(),
    agentId: z.string().or(z.array(z.string())),
    agents: z.array(AgentSnapshotPayloadSchema),
  }),
});

export const CreationSnapshotSchema = z.object({
  kind: z.enum(["workspace", "agent"]),
  idempotencyKey: z.string(),
  revision: z.number().int().nonnegative(),
  phase: z.enum([
    "accepted",
    "workspace_ready",
    "agent_ready",
    "prompt_started",
    "completed",
    "failed",
  ]),
  workspaceId: z.string().nullable(),
  agentId: z.string().nullable(),
  workspace: WorkspaceDescriptorPayloadSchema.optional(),
  agent: AgentSnapshotPayloadSchema.optional(),
  error: z.string().nullable(),
  setupSkippedReason: z.string().optional(),
  errorCode: z.string().optional(),
  failedStage: z.enum(["workspace", "agent", "prompt"]).optional(),
  outcomeUnknown: z.boolean().optional(),
});

export type CreationSnapshot = z.infer<typeof CreationSnapshotSchema>;

export type AgentCreateRequest = z.infer<typeof AgentCreateRequestSchema>;

export type WorkspaceInitialAgent = z.infer<typeof WorkspaceInitialAgentSchema>;

export const WorkspaceCreationUpdateSchema = z.object({
  type: z.literal("workspace.create.update"),
  payload: CreationSnapshotSchema.extend({ subscriptionId: z.string().optional() }),
});

export const AgentCreationUpdateSchema = WorkspaceCreationUpdateSchema.extend({
  type: z.literal("agent.create.update"),
});

export const CreationSubscribeResponseSchema = z.object({
  type: z.literal("creation.subscribe.response"),
  payload: z.object({
    requestId: z.string(),
    subscriptionId: z.string().optional(),
    snapshot: CreationSnapshotSchema.nullable(),
    error: z.string().nullable(),
  }),
});

export const AgentCreateResponseSchema = z.object({
  type: z.literal("agent.create.response"),
  payload: z.object({
    requestId: z.string(),
    agent: AgentSnapshotPayloadSchema.nullable(),
    error: z.string().nullable(),
    creation: CreationSnapshotSchema.optional(),
  }),
});

export const WorkspaceCreateResponseSchema = z.object({
  type: z.literal("workspace.create.response"),
  payload: z.object({
    setupSkippedReason: z.string().optional(),
    agent: AgentSnapshotPayloadSchema.optional(),
    creation: CreationSnapshotSchema.optional(),
    workspace: WorkspaceDescriptorPayloadSchema.nullable(),
    setupTerminalId: z.string().nullable(),
    error: z.string().nullable(),
    errorCode: z.string().optional(),
    requestId: z.string(),
  }),
});

export const WorkspaceClearAttentionResponseSchema = z.object({
  type: z.literal("workspace.clear_attention.response"),
  payload: z.object({
    requestId: z.string(),
    workspaceId: z.union([z.string(), z.array(z.string())]),
    clearedAgentIds: z.array(z.string()),
    results: z.array(
      z.object({
        workspaceId: z.string(),
        clearedAgentIds: z.array(z.string()),
        success: z.boolean(),
        error: z.string().nullable(),
      }),
    ),
    success: z.boolean(),
    error: z.string().nullable(),
  }),
});

export const SendAgentMessageResponseMessageSchema = z.object({
  type: z.literal("send_agent_message_response"),
  payload: z.object({
    requestId: z.string(),
    agentId: z.string(),
    accepted: z.boolean(),
    error: z.string().nullable(),
    /** Agent-sent messages are admitted to the recipient's 2 s delivery window (ADR-0029). */
    deliveryStatus: z.literal("queued").optional(),
    /** The behavior applied to a queued agent message. */
    activeTurnBehavior: AgentActiveTurnBehaviorSchema.optional(),
    /** What happens to a queued agent message, and how the sender can change it. */
    guidance: z.string().optional(),
    messageId: z.string().optional(),
  }),
});

export const WaitForFinishResponseMessageSchema = z.object({
  type: z.literal("wait_for_finish_response"),
  payload: z.object({
    requestId: z.string(),
    status: z.enum(["idle", "error", "permission", "timeout"]),
    final: AgentSnapshotPayloadSchema.nullable(),
    error: z.string().nullable(),
    lastMessage: z.string().nullable(),
  }),
});

export const GetDaemonConfigResponseMessageSchema = z.object({
  type: z.literal("get_daemon_config_response"),
  payload: z
    .object({
      requestId: z.string(),
      config: MutableDaemonConfigSchema,
    })
    .passthrough(),
});

export const DaemonGetStatusResponseSchema = z.object({
  type: z.literal("daemon.get_status.response"),
  payload: z
    .object({
      requestId: z.string(),
      serverId: z.string(),
      version: z.string().nullable().optional(),
      pid: z.number(),
      nodePath: z.string(),
      startedAt: z.string().nullable().optional(),
      listen: z.string().nullable(),
      tailnet: z
        .object({
          host: z.string(),
          port: z.number(),
          useTls: z.boolean().optional(),
        })
        .nullable()
        .optional(),
      providers: z.array(
        z.object({
          provider: z.string(),
          available: z.boolean(),
          error: z.string().nullable().optional(),
        }),
      ),
      // Processes a terminal cleanup on this host (a kill restart or stop) could not confirm
      // gone; empty when every cleanup finished. Daemons without terminalsSurviveRestart have
      // no such cleanup and omit it.
      terminalCleanupUnconfirmed: z
        .array(
          z.object({
            pid: z.number(),
            role: z.string(),
            reason: z.string(),
            detail: z.string(),
          }),
        )
        .optional(),
      // Set when this host's terminals are held by a terminal worker from a newer JAgentDesk, which
      // this daemon leaves running but cannot drive: why, and what the user can do.
      terminalsUnavailable: z.string().optional(),
      passwordConfigured: z.boolean().optional(),
      passwordManagedByEnv: z.boolean().optional(),
    })
    .passthrough(),
});

export const DaemonAuthPasswordSetResponseSchema = z.object({
  type: z.literal("daemon.auth.password.set.response"),
  payload: z.object({
    requestId: z.string(),
    passwordConfigured: z.boolean(),
    disconnectedSessionCount: z.number().int().nonnegative(),
  }),
});

export const HubRelationshipStatusSchema = z.object({
  state: z.enum([
    "not_connected",
    "connecting",
    "connected",
    "reconnecting",
    "disconnecting",
    "revoked",
  ]),
  daemonId: z.string().nullable(),
  hubOrigin: z.string().nullable(),
  // Renamed from `scopes` in upstream v0.7.2; carries daemon permission grants.
  permissions: z.array(DaemonPermissionSchema),
  connectedAt: z.string().nullable(),
  lastError: z.string().nullable(),
});

export const HubManagementDaemonConnectResponseSchema = z.object({
  type: z.literal("hub.management.daemon.connect.response"),
  payload: z.object({ requestId: z.string(), status: HubRelationshipStatusSchema }),
});

export const HubManagementDaemonGetStatusResponseSchema = z.object({
  type: z.literal("hub.management.daemon.get_status.response"),
  payload: z.object({ requestId: z.string(), status: HubRelationshipStatusSchema }),
});

export const HubManagementDaemonDisconnectResponseSchema = z.object({
  type: z.literal("hub.management.daemon.disconnect.response"),
  payload: z.object({
    requestId: z.string(),
    status: HubRelationshipStatusSchema,
    warning: z.string().optional(),
  }),
});

export const DaemonGetPairingOfferResponseSchema = z.object({
  type: z.literal("daemon.get_pairing_offer.response"),
  payload: z
    .object({
      requestId: z.string(),
      url: z.string(),
      qr: z.string().nullable().optional(),
      pairingCode: z
        .string()
        .regex(/^\d{6}$/)
        .optional(),
      pairingCodeExpiresAtMs: z.number().int().positive().optional(),
      tailnetEnabled: z.boolean().optional(),
      relayEnabled: z.boolean().optional(),
    })
    .passthrough(),
});

export const PairingDeviceRegisterResponseSchema = z.object({
  type: z.literal("pairing.device.register.response"),
  payload: z.object({
    requestId: z.string(),
    ok: z.boolean(),
    deviceId: z.string().optional(),
    error: z.string().optional(),
  }),
});

export const PairingDeviceCancelResponseSchema = z.object({
  type: z.literal("pairing.device.cancel.response"),
  payload: z.object({
    requestId: z.string(),
    targetRequestId: z.string().min(1),
    ok: z.boolean(),
    error: z.string().optional(),
  }),
});

export const PairingDeviceRevokeResponseSchema = z.object({
  type: z.literal("pairing.device.revoke.response"),
  payload: z.object({
    requestId: z.string(),
    ok: z.boolean(),
    error: z.string().optional(),
  }),
});

export const PairingDeviceListResponseSchema = z.object({
  type: z.literal("pairing.device.list.response"),
  payload: z.object({
    requestId: z.string(),
    devices: z.array(
      z.object({
        deviceId: z.string(),
        devicePublicKeyB64: z.string(),
        deviceName: z.string().optional(),
        pairedAtMs: z.number(),
        kind: DeviceKindSchema.optional(),
        /** Last socket open or close of this device; absent before the daemon recorded one. */
        lastSeenMs: z.number().optional(),
        /** True while the device has an open socket to the daemon. */
        connected: z.boolean().optional(),
      }),
    ),
  }),
});

export const DiagnosticsResponseSchema = z.object({
  type: z.literal("diagnostics.response"),
  payload: z
    .object({
      requestId: z.string(),
      diagnostic: z.string(),
    })
    .passthrough(),
});

export const PluginCatalogGetResponseSchema = z.object({
  type: z.literal("plugin.catalog.get.response"),
  payload: z.object({
    requestId: z.string(),
    plugins: z.array(
      z.object({
        id: PluginIdSchema,
        clientBundle: z.string(),
        clientBundleHash: z.string().optional(),
        requirements: PluginRequirementsSchema.optional(),
      }),
    ),
  }),
});

export const PluginStatusSchema = z.enum(["running", "disabled", "failed"]);

export type PluginStatus = z.infer<typeof PluginStatusSchema>;

export const PluginNpmInstallationSchema = z.object({
  packageName: z.string(),
  requestedSpec: z.string(),
  version: z.string(),
  integrity: z.string(),
});

export const PluginListItemSchema = z.object({
  id: PluginIdSchema,
  name: z.string().optional(),
  icon: z.string().optional(),
  media: z.array(z.string()).optional(),
  description: z.string().optional(),
  path: z.string(),
  enabled: z.boolean(),
  status: PluginStatusSchema,
  source: z.enum(["directory", "git"]).optional(),
  npm: PluginNpmInstallationSchema.optional(),
  installation: PluginInstallationSchema.optional(),
  remote: z.string().optional(),
  ref: z.string().optional(),
  commit: z.string().optional(),
  error: z.string().optional(),
});

export type PluginListItem = z.infer<typeof PluginListItemSchema>;

export const PluginLogEntrySchema = z.object({
  sequence: z.number().int().nonnegative(),
  timestamp: z.string().datetime(),
  stream: z.enum(["stdout", "stderr"]),
  message: z.string(),
});

export type PluginLogEntry = z.infer<typeof PluginLogEntrySchema>;

export const PluginListResponseSchema = z.object({
  type: z.literal("plugin.list.response"),
  payload: z.object({ requestId: z.string(), plugins: z.array(PluginListItemSchema) }),
});

export const PluginLogsGetResponseSchema = z.object({
  type: z.literal("plugin.logs.get.response"),
  payload: z.object({
    requestId: z.string(),
    pluginId: PluginIdSchema,
    entries: z.array(PluginLogEntrySchema),
  }),
});

export const PluginDirectoryInstallResponseSchema = z.object({
  type: z.literal("plugin.directory.install.response"),
  payload: z.object({ requestId: z.string(), plugin: PluginListItemSchema }),
});

export const PluginDirectoryInspectResponseSchema = z.object({
  type: z.literal("plugin.directory.inspect.response"),
  payload: z.object({ requestId: z.string(), id: PluginIdSchema }),
});

export const PluginSourceInstallResponseSchema = z.object({
  type: z.literal("plugin.source.install.response"),
  payload: z.object({ requestId: z.string(), plugin: PluginListItemSchema }),
});

export const PluginSourceStatusItemSchema = z.object({
  id: PluginIdSchema,
  source: z.enum(["directory", "git"]),
  npm: PluginNpmInstallationSchema.optional(),
  installation: PluginInstallationSchema.optional(),
  path: z.string(),
  remote: z.string().optional(),
  ref: z.string().optional(),
  currentCommit: z.string().optional(),
  latestCommit: z.string().optional(),
  commitsBehind: z.number().int().nonnegative().optional(),
  updateAvailable: z.boolean().optional(),
});

export type PluginSourceStatusItem = z.infer<typeof PluginSourceStatusItemSchema>;

export const PluginSourceStatusResponseSchema = z.object({
  type: z.literal("plugin.source.status.response"),
  payload: z.object({ requestId: z.string(), plugins: z.array(PluginSourceStatusItemSchema) }),
});

export const PluginSourceUpdateItemSchema = z.object({
  id: PluginIdSchema,
  previousCommit: z.string(),
  currentCommit: z.string(),
  commits: z.number().int().nonnegative(),
  updated: z.boolean(),
});

export type PluginSourceUpdateItem = z.infer<typeof PluginSourceUpdateItemSchema>;

export const PluginSourceUpdateResponseSchema = z.object({
  type: z.literal("plugin.source.update.response"),
  payload: z.object({ requestId: z.string(), plugins: z.array(PluginSourceUpdateItemSchema) }),
});

export const PluginUpdatePreviewSchema = z.object({
  id: PluginIdSchema,
  outcome: z.enum(["update", "current", "installed-newer", "local", "error"]),
  current: PluginInstallationSchema.optional(),
  target: PluginUpdateTargetSchema.optional(),
  links: z.array(z.string()),
  proposal: PluginUpdateProposalSchema.optional(),
  error: z.string().optional(),
});

export type PluginUpdatePreview = z.infer<typeof PluginUpdatePreviewSchema>;

export const PluginUpdateResultSchema = z.object({
  id: PluginIdSchema,
  outcome: z.enum(["updated", "error"]),
  plugin: PluginListItemSchema.optional(),
  error: z.string().optional(),
  warning: z.string().optional(),
});

export type PluginUpdateResult = z.infer<typeof PluginUpdateResultSchema>;

export const PluginUpdatePreviewResponseSchema = z.object({
  type: z.literal("plugin.source.update.preview.response"),
  payload: z.object({ requestId: z.string(), plugins: z.array(PluginUpdatePreviewSchema) }),
});

export const PluginUpdateApplyResponseSchema = z.object({
  type: z.literal("plugin.source.update.apply.response"),
  payload: z.object({ requestId: z.string(), plugins: z.array(PluginUpdateResultSchema) }),
});

function pluginActionResponse<const Type extends string>(type: Type) {
  return z.object({
    type: z.literal(type),
    payload: z.object({ requestId: z.string(), plugin: PluginListItemSchema }),
  });
}

export const PluginReloadResponseSchema = pluginActionResponse("plugin.reload.response");

export const PluginEnableResponseSchema = pluginActionResponse("plugin.enable.response");

export const PluginDisableResponseSchema = pluginActionResponse("plugin.disable.response");

export const PluginRemoveResponseSchema = z.object({
  type: z.literal("plugin.remove.response"),
  payload: z.object({ requestId: z.string() }),
});

export const PluginRpcSubscribeResponseSchema = z.object({
  type: z.literal("plugin.rpc.subscribe.response"),
  payload: z.object({ requestId: z.string(), subscriptionId: z.string() }),
});

/** A JSON subscription event. A `Uint8Array` event rides as binary opcode 0x20 instead. */
export const PluginRpcEventSchema = z.object({
  type: z.literal("plugin.rpc.event"),
  payload: z.object({ subscriptionId: z.string(), event: z.unknown() }),
});

export const PluginRpcClosedSchema = z.object({
  type: z.literal("plugin.rpc.closed"),
  payload: z.object({ subscriptionId: z.string(), error: z.string().optional() }),
});

export const AgentTimelineAppendResponseSchema = z.object({
  type: z.literal("agent.timeline.append.response"),
  payload: z.object({
    requestId: z.string(),
    seq: z.number().int().nonnegative(),
    epoch: z.string(),
  }),
});

export const PluginRpcInvokeResponseSchema = z.object({
  type: z.literal("plugin.rpc.invoke.response"),
  payload: z.object({
    requestId: z.string(),
    output: z.unknown().optional(),
  }),
});

export const SetDaemonConfigResponseMessageSchema = z.object({
  type: z.literal("set_daemon_config_response"),
  payload: z
    .object({
      requestId: z.string(),
      config: MutableDaemonConfigSchema,
    })
    .passthrough(),
});

export const ReadProjectConfigResponseMessageSchema = z.object({
  type: z.literal("read_project_config_response"),
  // zod-aot 0.2.0 miscompiles boolean discriminators as string options
  // (`"true"`/`"false"`), so keep this sequential until upstream fixes it.
  payload: z.union([
    z.object({
      requestId: z.string(),
      repoRoot: z.string(),
      ok: z.literal(true),
      config: JAgentDeskConfigRawSchema.nullable(),
      revision: JAgentDeskConfigRevisionSchema.nullable(),
    }),
    z.object({
      requestId: z.string(),
      repoRoot: z.string(),
      ok: z.literal(false),
      error: ProjectConfigRpcErrorSchema,
    }),
  ]),
});

export const WriteProjectConfigResponseMessageSchema = z.object({
  type: z.literal("write_project_config_response"),
  // zod-aot 0.2.0 miscompiles boolean discriminators as string options
  // (`"true"`/`"false"`), so keep this sequential until upstream fixes it.
  payload: z.union([
    z.object({
      requestId: z.string(),
      repoRoot: z.string(),
      ok: z.literal(true),
      config: JAgentDeskConfigRawSchema,
      revision: JAgentDeskConfigRevisionSchema,
    }),
    z.object({
      requestId: z.string(),
      repoRoot: z.string(),
      ok: z.literal(false),
      error: ProjectConfigRpcErrorSchema,
    }),
  ]),
});

export const AgentPermissionRequestMessageSchema = z.object({
  type: z.literal("agent_permission_request"),
  payload: z.object({
    agentId: z.string(),
    request: AgentPermissionRequestPayloadSchema,
  }),
});

export const AgentPermissionResolvedMessageSchema = z.object({
  type: z.literal("agent_permission_resolved"),
  payload: z.object({
    agentId: z.string(),
    requestId: z.string(),
    resolution: AgentPermissionResponseSchema,
    /** The provider no longer had the request; the card is gone without an answer. */
    expired: z.boolean().optional(),
  }),
});

export const AgentDeletedMessageSchema = z.object({
  type: z.literal("agent_deleted"),
  payload: z.object({
    agentId: z.string(),
    requestId: z.string(),
  }),
});

export const AgentArchivedMessageSchema = z.object({
  type: z.literal("agent_archived"),
  payload: z.object({
    agentId: z.string(),
    archivedAt: z.string(),
    requestId: z.string(),
  }),
});

const CloseItemsAgentResultSchema = z.object({
  agentId: z.string(),
  archivedAt: z.string(),
});

const CloseItemsTerminalResultSchema = z.object({
  terminalId: z.string(),
  success: z.boolean(),
});

export const CloseItemsResponseSchema = z.object({
  type: z.literal("close_items_response"),
  payload: z.object({
    agents: z.array(CloseItemsAgentResultSchema),
    terminals: z.array(CloseItemsTerminalResultSchema),
    requestId: z.string(),
  }),
});

const AheadBehindSchema = z.object({
  ahead: z.number(),
  behind: z.number(),
});

const CheckoutStatusCommonSchema = z.object({
  cwd: z.string(),
  error: CheckoutErrorSchema.nullable(),
  requestId: z.string(),
  baseRefExact: z.string().nullable().optional(),
  // How currentBranch relates to its upstream: "tracked" (aheadOfOrigin/behindOfOrigin are set),
  // "none" (never pushed; Push does a first push), "gone" (the upstream's remote-tracking ref no
  // longer exists, as after the remote branch is deleted), or "unknown" (the daemon cannot tell,
  // as when the clone keeps no remote-tracking ref for the upstream). Absent from daemons that
  // predate it, which report all but "tracked" as null ahead/behind counts.
  upstreamState: z.enum(["tracked", "none", "gone", "unknown"]).optional(),
  // The remote Pull fetches currentBranch from, as git names it: the remote of the branch's
  // configured upstream, which is not necessarily origin, or "." when the upstream is a local
  // branch. Null when the branch has no upstream. Absent from daemons that predate it, which
  // pull only in checkouts that have origin (hasRemote).
  pullRemote: z.string().nullable().optional(),
  // The remote Push sends currentBranch to, resolved as the daemon's push resolves it. It is not
  // necessarily origin. Null when Push has nowhere to send the branch, as when it has no upstream
  // and origin is missing, or git is set to push it to another remote (branch.<name>.pushRemote,
  // remote.pushDefault). Absent from daemons that predate it, which push only in checkouts that
  // have origin (hasRemote).
  pushRemote: z.string().nullable().optional(),
  // "origin" when Push sends currentBranch to origin, and null otherwise. Clients that predate
  // pushRemote read it to offer a first push; newer clients read pushRemote instead. Absent from
  // daemons that predate it.
  firstPushRemote: z.string().nullable().optional(),
  forgeWeb: ForgeWebSchema.optional(),
});

const CheckoutStatusNotGitSchema = CheckoutStatusCommonSchema.extend({
  isGit: z.literal(false),
  isJAgentDeskOwnedWorktree: z.literal(false),
  repoRoot: z.null(),
  currentBranch: z.null(),
  isDirty: z.null(),
  baseRef: z.null(),
  aheadBehind: z.null(),
  aheadOfOrigin: z.null(),
  behindOfOrigin: z.null(),
  hasRemote: z.boolean(),
  remoteUrl: z.null(),
});

const CheckoutStatusGitNonJAgentDeskSchema = CheckoutStatusCommonSchema.extend({
  isGit: z.literal(true),
  isJAgentDeskOwnedWorktree: z.literal(false),
  repoRoot: z.string(),
  mainRepoRoot: z.string().nullable().optional().default(null),
  currentBranch: z.string().nullable(),
  isDirty: z.boolean(),
  baseRef: z.string().nullable(),
  aheadBehind: AheadBehindSchema.nullable(),
  aheadOfOrigin: z.number().nullable(),
  behindOfOrigin: z.number().nullable(),
  hasRemote: z.boolean(),
  remoteUrl: z.string().nullable(),
});

const CheckoutStatusGitJAgentDeskSchema = CheckoutStatusCommonSchema.extend({
  isGit: z.literal(true),
  isJAgentDeskOwnedWorktree: z.literal(true),
  repoRoot: z.string(),
  mainRepoRoot: z.string(),
  currentBranch: z.string().nullable(),
  isDirty: z.boolean(),
  baseRef: z.string(),
  aheadBehind: AheadBehindSchema.nullable(),
  aheadOfOrigin: z.number().nullable(),
  behindOfOrigin: z.number().nullable(),
  hasRemote: z.boolean(),
  remoteUrl: z.string().nullable(),
});

export const CheckoutStatusResponseSchema = z.object({
  type: z.literal("checkout_status_response"),
  payload: z.union([
    CheckoutStatusNotGitSchema,
    CheckoutStatusGitNonJAgentDeskSchema,
    CheckoutStatusGitJAgentDeskSchema,
  ]),
});

const CheckoutPrGithubAutoMergeRequestSchema = z
  .object({
    enabledAt: z.string().nullable().optional().default(null),
    mergeMethod: z.string().nullable().optional().default(null),
    enabledBy: z.string().nullable().optional().default(null),
  })
  .nullable()
  .optional()
  .default(null);

const CheckoutPrGithubRepositoryPolicySchema = z
  .object({
    autoMergeAllowed: z.boolean().optional().default(false),
    mergeCommitAllowed: z.boolean().optional().default(false),
    squashMergeAllowed: z.boolean().optional().default(false),
    rebaseMergeAllowed: z.boolean().optional().default(false),
    viewerDefaultMergeMethod: z.string().nullable().optional().default(null),
  })
  .optional()
  .default({
    autoMergeAllowed: false,
    mergeCommitAllowed: false,
    squashMergeAllowed: false,
    rebaseMergeAllowed: false,
    viewerDefaultMergeMethod: null,
  });

const CheckoutPrGithubStatusObjectSchema = z.object({
  mergeStateStatus: z.string().nullable().optional().default(null),
  autoMergeRequest: CheckoutPrGithubAutoMergeRequestSchema,
  viewerCanEnableAutoMerge: z.boolean().optional().default(false),
  viewerCanDisableAutoMerge: z.boolean().optional().default(false),
  viewerCanMergeAsAdmin: z.boolean().optional().default(false),
  viewerCanUpdateBranch: z.boolean().optional().default(false),
  repository: CheckoutPrGithubRepositoryPolicySchema,
  isMergeQueueEnabled: z.boolean().optional().default(false),
  isInMergeQueue: z.boolean().optional().default(false),
});

const CheckoutPrGithubStatusSchema = CheckoutPrGithubStatusObjectSchema.optional();

// The open facts envelope for forge-specific PR facts. Permanent — non-GitHub
// forges deliver their native facts through it. The transitional piece is the
// `github` mirror above, which stays populated for clients predating this
// envelope; see COMPAT(forgeSpecific) in status-projection.ts for the shim.
//
// NOTE: `forgeSpecific.forge` is a FACTS-FAMILY tag, not the workspace brand id.
// The whole Gitea family (gitea, forgejo, codeberg) emits `forge: "gitea"` here
// because they share one facts shape, while the top-level `forge` above carries
// the specific brand. Validation of family-specific payloads happens at runtime
// in the consumer that knows that forge family.
const CheckoutPrForgeSpecificSchema = z.unknown().optional();

export const CheckoutPrStatusSchema = z.object({
  // COMPAT(forge): added in v0.1.106, remove the default after 2026-12-27 once daemon floor >= v0.1.106.
  forge: z.string().optional().default("github"),
  projectPath: z.string().optional(),
  number: z.number().optional(),
  url: z.string(),
  title: z.string(),
  state: z.string(),
  baseRefName: z.string(),
  headRefName: z.string(),
  isMerged: z.boolean(),
  isDraft: z.boolean().optional().default(false),
  mergeable: z
    .enum(["MERGEABLE", "CONFLICTING", "UNKNOWN"])
    .catch("UNKNOWN")
    .optional()
    .default("UNKNOWN"),
  checks: z
    .array(
      z.object({
        name: z.string(),
        status: z.string(),
        url: z.string().nullable(),
        workflow: z.string().optional(),
        duration: z.string().optional(),
        checkRunId: z.number().optional(),
        workflowRunId: z.number().optional(),
        // Upstream v0.7.2: open so future forge-neutral refinements stay parse-compatible.
        traits: z.array(z.string()).optional(),
      }),
    )
    .optional()
    .default([]),
  checksStatus: z.string().optional(),
  reviewDecision: z.string().nullable().optional(),
  repoOwner: z.string().optional(),
  repoName: z.string().optional(),
  github: CheckoutPrGithubStatusSchema,
  forgeSpecific: CheckoutPrForgeSpecificSchema,
});

// Why a forge's PR/MR features are (un)available, so the client can offer the
// precise next step instead of a generic dead-end. Kept open on the wire so
// feature consumers can ignore values introduced by newer daemons.
export type ForgeAuthState =
  | "authenticated"
  | "unauthenticated"
  | "cli_missing"
  | "no_remote"
  | "error";

export const ForgeAuthStateSchema = z.unknown().optional();

const CheckoutPrStatusPayloadSchema = z.object({
  cwd: z.string(),
  status: CheckoutPrStatusSchema.nullable(),
  githubFeaturesEnabled: z.boolean(),
  // COMPAT(forgeAuthState): added in v0.1.106, remove after 2026-12-27. Optional richer
  // signal that supersedes githubFeaturesEnabled. The legacy boolean stays for old clients
  // and may remain true for non-auth error payloads so old clients still show the error.
  // Drop the boolean once the daemon floor >= v0.1.106.
  authState: ForgeAuthStateSchema,
  // COMPAT(forge): added in v0.1.106, remove the default after 2026-12-27 once daemon floor >= v0.1.106.
  forge: z.string().optional().default("github"),
  error: CheckoutErrorSchema.nullable(),
  requestId: z.string(),
});

const CheckoutStatusUpdateMetadataSchema = z.object({
  prStatus: CheckoutPrStatusPayloadSchema.optional(),
});

export const CheckoutStatusUpdateSchema = z.object({
  type: z.literal("checkout_status_update"),
  payload: z
    .union([
      CheckoutStatusNotGitSchema,
      CheckoutStatusGitNonJAgentDeskSchema,
      CheckoutStatusGitJAgentDeskSchema,
    ])
    .and(CheckoutStatusUpdateMetadataSchema),
});

const CheckoutDiffSubscriptionPayloadSchema = z.object({
  subscriptionId: z.string(),
  cwd: z.string(),
  files: z.array(ParsedDiffFileSchema),
  error: CheckoutErrorSchema.nullable(),
  // COMPAT(diffTooLarge): added in v0.2.4, keep optional until the daemon floor is v0.2.4.
  diffTooLarge: z.boolean().optional(),
});

export const SubscribeCheckoutDiffResponseSchema = z.object({
  type: z.literal("subscribe_checkout_diff_response"),
  payload: CheckoutDiffSubscriptionPayloadSchema.extend({
    requestId: z.string(),
  }),
});

export const CheckoutDiffUpdateSchema = z.object({
  type: z.literal("checkout_diff_update"),
  payload: CheckoutDiffSubscriptionPayloadSchema,
});

export const CheckoutCommitResponseSchema = z.object({
  type: z.literal("checkout_commit_response"),
  payload: z.object({
    cwd: z.string(),
    success: z.boolean(),
    error: CheckoutErrorSchema.nullable(),
    requestId: z.string(),
  }),
});

export const CheckoutMergeResponseSchema = z.object({
  type: z.literal("checkout_merge_response"),
  payload: z.object({
    cwd: z.string(),
    success: z.boolean(),
    error: CheckoutErrorSchema.nullable(),
    requestId: z.string(),
  }),
});

export const CheckoutMergeFromBaseResponseSchema = z.object({
  type: z.literal("checkout_merge_from_base_response"),
  payload: z.object({
    cwd: z.string(),
    success: z.boolean(),
    error: CheckoutErrorSchema.nullable(),
    requestId: z.string(),
  }),
});

export const CheckoutPullResponseSchema = z.object({
  type: z.literal("checkout_pull_response"),
  payload: z.object({
    cwd: z.string(),
    success: z.boolean(),
    error: CheckoutErrorSchema.nullable(),
    requestId: z.string(),
  }),
});

export const CheckoutPushResponseSchema = z.object({
  type: z.literal("checkout_push_response"),
  payload: z.object({
    cwd: z.string(),
    success: z.boolean(),
    error: CheckoutErrorSchema.nullable(),
    requestId: z.string(),
  }),
});

export const CheckoutRefreshResponseSchema = z.object({
  type: z.literal("checkout.refresh.response"),
  payload: z.object({
    cwd: z.string(),
    success: z.boolean(),
    error: CheckoutErrorSchema.nullable(),
    requestId: z.string(),
  }),
});

export const CheckoutPrCreateResponseSchema = z.object({
  type: z.literal("checkout_pr_create_response"),
  payload: z.object({
    cwd: z.string(),
    url: z.string().nullable(),
    number: z.number().nullable(),
    error: CheckoutErrorSchema.nullable(),
    requestId: z.string(),
  }),
});

export const CheckoutPrMergeResponseSchema = z.object({
  type: z.literal("checkout_pr_merge_response"),
  payload: z.object({
    cwd: z.string(),
    success: z.boolean(),
    error: CheckoutErrorSchema.nullable(),
    requestId: z.string(),
  }),
});

export const CheckoutForgeSetAutoMergeResponseSchema = z.object({
  type: z.literal("checkout.forge.set_auto_merge.response"),
  payload: z.object({
    cwd: z.string(),
    enabled: z.boolean(),
    success: z.boolean(),
    error: CheckoutErrorSchema.nullable(),
    requestId: z.string(),
  }),
});

// COMPAT(githubAutoMergeRpc): added in v0.1.106, remove after 2026-12-28 once
// all supported clients use checkout.forge.set_auto_merge.*.
export const CheckoutGithubSetAutoMergeResponseSchema = z.object({
  type: z.literal("checkout.github.set_auto_merge.response"),
  payload: z.object({
    cwd: z.string(),
    enabled: z.boolean(),
    success: z.boolean(),
    error: CheckoutErrorSchema.nullable(),
    requestId: z.string(),
  }),
});

export const CheckoutCommitsListResponseSchema = z.object({
  type: z.literal("checkout.commits.list.response"),
  payload: z.object({
    cwd: z.string(),
    baseRef: z.string().nullable(),
    commits: z.array(CheckoutCommitSchema),
    error: CheckoutErrorSchema.nullable(),
    requestId: z.string(),
  }),
});

export const CheckoutWorktreeSchema = z.object({
  path: z.string(),
  // null when HEAD is detached
  branchName: z.string().nullable(),
  head: z.string().nullable(),
  createdAt: z.string(), // ISO 8601
  // true for the worktree the request's cwd is in
  containsCwd: z.boolean(),
});

export const CheckoutWorktreesListResponseSchema = z.object({
  type: z.literal("checkout.worktrees.list.response"),
  payload: z.object({
    cwd: z.string(),
    worktrees: z.array(CheckoutWorktreeSchema),
    error: CheckoutErrorSchema.nullable(),
    requestId: z.string(),
  }),
});

export const CheckoutCommitFileDiffResponseSchema = z.object({
  type: z.literal("checkout.commits.file_diff.response"),
  payload: z.object({
    cwd: z.string(),
    sha: z.string(),
    path: z.string(),
    // null when the file is absent from the commit or carries no textual diff
    // (e.g. binary-only changes).
    file: ParsedDiffFileSchema.nullable(),
    error: CheckoutErrorSchema.nullable(),
    requestId: z.string(),
  }),
});

const CheckoutGithubCheckAnnotationSchema = z.object({
  path: z.string().optional(),
  startLine: z.number().optional(),
  endLine: z.number().optional(),
  annotationLevel: z.string().optional(),
  message: z.string().optional(),
  title: z.string().optional(),
  rawDetails: z.string().optional(),
});

const CheckoutGithubCheckJobSchema = z.object({
  jobId: z.number(),
  name: z.string(),
  status: z.string().nullable().optional(),
  conclusion: z.string().nullable().optional(),
  url: z.string().nullable().optional(),
  logTail: z.string().optional(),
  logTruncated: z.boolean().optional(),
});

// Statuses stay open strings so future forge values cannot break parsing.
const CheckoutPipelineJobSchema = z.object({
  id: z.number(),
  name: z.string(),
  stage: z.string(),
  status: z.string(),
  // COMPAT(pipelineRawStatus): upstream v0.7.2 made this optional; peers
  // <= v0.2.0-rc.1 still validate it as required, so daemons keep emitting it.
  rawStatus: z.string().optional(),
  url: z.string().nullable().optional().default(null),
  allowFailure: z.boolean().optional().default(false),
  durationSeconds: z.number().nullable().optional().default(null),
});

const CheckoutPipelineStageSchema = z.object({
  name: z.string(),
  status: z.string(),
  jobs: z.array(CheckoutPipelineJobSchema).optional().default([]),
});

const CheckoutPipelineSchema = z.object({
  id: z.number(),
  status: z.string(),
  // COMPAT(pipelineRawStatus): see CheckoutPipelineJobSchema.rawStatus.
  rawStatus: z.string().optional(),
  url: z.string().nullable().optional().default(null),
  ref: z.string().nullable().optional().default(null),
  sha: z.string().nullable().optional().default(null),
  stages: z.array(CheckoutPipelineStageSchema).optional().default([]),
});

export const CheckoutGithubCheckDetailsSchema = z.object({
  checkRunId: z.number(),
  workflowRunId: z.number().nullable().optional(),
  name: z.string(),
  status: z.string().nullable().optional(),
  conclusion: z.string().nullable().optional(),
  url: z.string().nullable().optional(),
  detailsUrl: z.string().nullable().optional(),
  output: z
    .object({
      title: z.string().nullable().optional(),
      summary: z.string().nullable().optional(),
      text: z.string().nullable().optional(),
    })
    .nullable()
    .optional(),
  annotations: z.array(CheckoutGithubCheckAnnotationSchema).optional().default([]),
  failedJobs: z.array(CheckoutGithubCheckJobSchema).optional().default([]),
  truncated: z.boolean().optional().default(false),
  // No default: server CheckDetails keeps this optional and GitHub leaves it absent.
  pipeline: CheckoutPipelineSchema.nullable().optional(),
});

export const CheckoutCheckDetailsSchema = CheckoutGithubCheckDetailsSchema;

export const CheckoutForgeGetCheckDetailsResponseSchema = z.object({
  type: z.literal("checkout.forge.get_check_details.response"),
  payload: z.object({
    cwd: z.string(),
    success: z.boolean(),
    details: CheckoutCheckDetailsSchema.nullable().optional().default(null),
    error: CheckoutErrorSchema.nullable(),
    requestId: z.string(),
  }),
});

// COMPAT(githubCheckDetailsRpc): added in v0.1.106, remove after 2026-12-28 once
// all supported clients use checkout.forge.get_check_details.*.
export const CheckoutGithubGetCheckDetailsResponseSchema = z.object({
  type: z.literal("checkout.github.get_check_details.response"),
  payload: z.object({
    cwd: z.string(),
    success: z.boolean(),
    details: CheckoutCheckDetailsSchema.nullable().optional().default(null),
    error: CheckoutErrorSchema.nullable(),
    requestId: z.string(),
  }),
});

export const CheckoutPrStatusResponseSchema = z.object({
  type: z.literal("checkout_pr_status_response"),
  payload: CheckoutPrStatusPayloadSchema,
});

const PullRequestTimelineKnownErrorSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("not_found"),
    message: z.string().optional().default(""),
  }),
  z.object({
    kind: z.literal("forbidden"),
    message: z.string().optional().default(""),
  }),
  z.object({
    kind: z.literal("unknown"),
    message: z.string().optional().default(""),
  }),
]);

const PullRequestTimelineErrorSchema = z.preprocess((value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { kind: "unknown", message: "" };
  }
  const error = value as Record<string, unknown>;
  if (error.kind === "not_found" || error.kind === "forbidden" || error.kind === "unknown") {
    return error;
  }
  return { ...error, kind: "unknown" };
}, PullRequestTimelineKnownErrorSchema);

const PullRequestTimelineReviewItemSchema = z.object({
  id: z.string().optional().default(""),
  kind: z.literal("review"),
  author: z.string().optional().default("unknown"),
  authorUrl: z.string().nullable().optional(),
  avatarUrl: z.string().nullable().optional(),
  body: z.string().optional().default(""),
  createdAt: z.number().optional().default(0),
  url: z.string().optional().default(""),
  reviewState: z
    .enum(["approved", "changes_requested", "commented"])
    .optional()
    .default("commented"),
});

const PullRequestTimelineCommentItemSchema = z.object({
  id: z.string().optional().default(""),
  kind: z.literal("comment"),
  author: z.string().optional().default("unknown"),
  authorUrl: z.string().nullable().optional(),
  avatarUrl: z.string().nullable().optional(),
  body: z.string().optional().default(""),
  createdAt: z.number().optional().default(0),
  url: z.string().optional().default(""),
  // GitHub review id this inline comment belongs to; lets clients nest review
  // threads under their parent review. Absent on issue comments and on
  // timelines from daemons that predate the field.
  reviewId: z.string().optional(),
  // Forge-neutral discussion/thread id this comment belongs to, independent of a
  // file position. GitLab maps its discussion id here so general (non-file)
  // reply chains group into one thread; file-position threads also carry it.
  // Absent on standalone comments and on timelines from daemons that predate it.
  threadId: z.string().optional(),
  // Forge-neutral resolution state for a thread that has no file position, e.g. a
  // GitLab general (non-file) discussion that is resolvable. File-position threads
  // carry their resolution under `location.isResolved` instead. Absent on ordinary
  // comments, on forges that expose no thread resolution, and on older timelines.
  threadIsResolved: z.boolean().optional(),
  location: z
    .object({
      path: z.string(),
      line: z.number().optional(),
      startLine: z.number().optional(),
      threadId: z.string().optional(),
      isResolved: z.boolean().optional(),
      isOutdated: z.boolean().optional(),
    })
    .optional(),
});

export const PullRequestTimelineItemSchema = z.preprocess(
  (value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return value;
    }
    const item = value as Record<string, unknown>;
    if (item.kind === "review" || item.kind === "comment") {
      return item;
    }
    return { ...item, kind: "comment" };
  },
  z.discriminatedUnion("kind", [
    PullRequestTimelineReviewItemSchema,
    PullRequestTimelineCommentItemSchema,
  ]),
);

export const PullRequestTimelineResponseSchema = z.object({
  type: z.literal("pull_request_timeline_response"),
  payload: z
    .object({
      cwd: z.string().optional().default(""),
      prNumber: z.number().nullable().optional().default(null),
      items: z.array(PullRequestTimelineItemSchema).optional().default([]),
      truncated: z.boolean().optional().default(false),
      error: PullRequestTimelineErrorSchema.nullable().optional().default(null),
      requestId: z.string().optional().default(""),
      githubFeaturesEnabled: z.boolean().optional().default(true),
      // COMPAT(forgeAuthState): added in v0.1.106, remove after 2026-12-27. Optional richer
      // signal that supersedes githubFeaturesEnabled, mirroring CheckoutPrStatusPayloadSchema.
      // Drop the boolean once the daemon floor >= v0.1.106.
      authState: ForgeAuthStateSchema,
    })
    .optional()
    .prefault({}),
});

export const CheckoutSwitchBranchResponseSchema = z.object({
  type: z.literal("checkout_switch_branch_response"),
  payload: z.object({
    cwd: z.string(),
    success: z.boolean(),
    branch: z.string(),
    source: z.enum(["local", "remote"]).optional(),
    error: CheckoutErrorSchema.nullable(),
    requestId: z.string(),
  }),
});

export const CheckoutRenameBranchResponseSchema = z.object({
  type: z.literal("checkout.rename_branch.response"),
  payload: z.object({
    requestId: z.string(),
    success: z.boolean(),
    cwd: z.string(),
    currentBranch: z.string().nullable(),
    error: CheckoutErrorSchema.nullable(),
  }),
});

const StashEntrySchema = z.object({
  index: z.number().int().min(0),
  message: z.string(),
  branch: z.string().nullable(),
  isJAgentDesk: z.boolean(),
});

export const StashSaveResponseSchema = z.object({
  type: z.literal("stash_save_response"),
  payload: z.object({
    cwd: z.string(),
    success: z.boolean(),
    error: CheckoutErrorSchema.nullable(),
    requestId: z.string(),
  }),
});

export const StashPopResponseSchema = z.object({
  type: z.literal("stash_pop_response"),
  payload: z.object({
    cwd: z.string(),
    success: z.boolean(),
    error: CheckoutErrorSchema.nullable(),
    requestId: z.string(),
  }),
});

export const StashListResponseSchema = z.object({
  type: z.literal("stash_list_response"),
  payload: z.object({
    cwd: z.string(),
    entries: z.array(StashEntrySchema),
    error: CheckoutErrorSchema.nullable(),
    requestId: z.string(),
  }),
});

export const ValidateBranchResponseSchema = z.object({
  type: z.literal("validate_branch_response"),
  payload: z.object({
    exists: z.boolean(),
    resolvedRef: z.string().nullable(),
    isRemote: z.boolean(),
    error: z.string().nullable(),
    requestId: z.string(),
  }),
});

export const BranchSuggestionsResponseSchema = z.object({
  type: z.literal("branch_suggestions_response"),
  payload: z.object({
    branches: z.array(z.string()),
    branchDetails: z
      .array(
        z.object({
          name: z.string(),
          committerDate: z.number(),
          hasLocal: z.boolean().optional(),
          hasRemote: z.boolean().optional(),
          localAhead: z.number().int().nonnegative().optional(),
          localBehind: z.number().int().nonnegative().optional(),
        }),
      )
      .optional(),
    error: z.string().nullable(),
    requestId: z.string(),
  }),
});

const ForgeSearchResponsePayloadSchema = z.object({
  items: z.array(z.unknown()),
  authState: z.unknown().optional(),
  error: z.string().nullable(),
  requestId: z.string(),
});

const GitHubSearchResponsePayloadSchema = z.object({
  items: z.array(z.unknown()),
  featuresEnabled: z.boolean().optional(),
  authState: z.unknown().optional(),
  githubFeaturesEnabled: z.boolean().optional(),
  error: z.string().nullable(),
  requestId: z.string(),
});

export const ForgeSearchResponseSchema = z.object({
  type: z.literal("forge.search.response"),
  payload: ForgeSearchResponsePayloadSchema,
});

// ===== Forge Hub (spec 19 / ADR-0015) — Milestone A responses ===================
export const ForgeConnectionListResponseSchema = z.object({
  type: z.literal("forge.connection.list.response"),
  payload: z.object({ connections: z.array(ForgeConnectionSchema), requestId: z.string() }),
});

export const ForgeConnectionAddResponseSchema = z.object({
  type: z.literal("forge.connection.add.response"),
  payload: z.object({ connection: ForgeConnectionSchema, requestId: z.string() }),
});

export const ForgeConnectionRemoveResponseSchema = z.object({
  type: z.literal("forge.connection.remove.response"),
  payload: z.object({ removed: z.boolean(), requestId: z.string() }),
});

// NOTE: the array payloads below use z.array(z.unknown()) — the SAME pattern as
// ForgeSearchResponsePayloadSchema (`items: z.array(z.unknown())`). Inlining the full
// item schemas here bloats the 250+-member SessionOutbound discriminated union past
// TypeScript's instantiation budget (the most complex member gets dropped from the
// inferred union). Producers/consumers validate items against the exported item
// schemas (ForgeRepoSchema / ForgeChangeRequestSummarySchema / ForgeChangeRequestFileSchema).
export const ForgeRepoListResponseSchema = z.object({
  type: z.literal("forge.repo.list.response"),
  payload: z.object({
    repos: z.array(z.unknown()),
    /** True when a query matched more than `limit`; client can page/refine. */
    truncated: z.boolean().optional(),
    requestId: z.string(),
  }),
});

export const ForgeChangeRequestListResponseSchema = z.object({
  type: z.literal("forge.change_request.list.response"),
  payload: z.object({
    changeRequests: z.array(z.unknown()),
    requestId: z.string(),
  }),
});

export const ForgeChangeRequestFilesResponseSchema = z.object({
  type: z.literal("forge.change_request.files.response"),
  payload: z.object({
    files: z.array(z.unknown()),
    truncated: z.boolean().optional(),
    requestId: z.string(),
  }),
});

// ===== end Forge Hub Milestone A responses ======================================

// ===== Forge Hub — Milestone B responses ========================================
export const ForgeBranchListResponseSchema = z.object({
  type: z.literal("forge.branch.list.response"),
  payload: z.object({ branches: z.array(z.unknown()), requestId: z.string() }),
});

export const ForgeCommitListResponseSchema = z.object({
  type: z.literal("forge.commit.list.response"),
  payload: z.object({ commits: z.array(z.unknown()), requestId: z.string() }),
});

export const ForgeCommitCompareResponseSchema = z.object({
  type: z.literal("forge.commit.compare.response"),
  payload: z.object({
    files: z.array(z.unknown()),
    commits: z.array(z.unknown()),
    requestId: z.string(),
  }),
});

export const ForgeTreeListResponseSchema = z.object({
  type: z.literal("forge.tree.list.response"),
  payload: z.object({ entries: z.array(z.unknown()), requestId: z.string() }),
});

export const ForgeFileGetResponseSchema = z.object({
  type: z.literal("forge.file.get.response"),
  payload: z.object({
    path: z.string(),
    content: z.string().nullable(),
    isBinary: z.boolean(),
    size: z.number().nullable().optional(),
    truncated: z.boolean(),
    requestId: z.string(),
  }),
});

export const ForgeChangeRequestReviewResponseSchema = z.object({
  type: z.literal("forge.change_request.review.response"),
  payload: z.object({ ok: z.boolean(), requestId: z.string() }),
});

export const ForgeChangeRequestMergeResponseSchema = z.object({
  type: z.literal("forge.change_request.merge.response"),
  payload: z.object({ merged: z.boolean(), requestId: z.string() }),
});

export const ForgePipelineListResponseSchema = z.object({
  type: z.literal("forge.pipeline.list.response"),
  payload: z.object({ runs: z.array(z.unknown()), requestId: z.string() }),
});

export const ForgePipelineGetResponseSchema = z.object({
  type: z.literal("forge.pipeline.get.response"),
  // Single pipeline object (kept as unknown to avoid union bloat; parse with
  // ForgePipelineDetailSchema).
  payload: z.object({ pipeline: z.unknown().nullable(), requestId: z.string() }),
});

export const ForgeJobLogResponseSchema = z.object({
  type: z.literal("forge.job.log.response"),
  payload: z.object({
    log: z.string(),
    truncated: z.boolean(),
    running: z.boolean(),
    requestId: z.string(),
  }),
});

export const ForgePipelineRerunResponseSchema = z.object({
  type: z.literal("forge.pipeline.rerun.response"),
  payload: z.object({ ok: z.boolean(), requestId: z.string() }),
});

export const ForgePipelineCancelResponseSchema = z.object({
  type: z.literal("forge.pipeline.cancel.response"),
  payload: z.object({ ok: z.boolean(), requestId: z.string() }),
});

export const ForgeJobPlayResponseSchema = z.object({
  type: z.literal("forge.job.play.response"),
  payload: z.object({ ok: z.boolean(), requestId: z.string() }),
});

// ===== end Forge Hub Milestone B responses ======================================

// ===== Forge Hub — Milestone C responses ========================================
export const ForgeSetAutoMergeResponseSchema = z.object({
  type: z.literal("forge.change_request.set_auto_merge.response"),
  payload: z.object({ enabled: z.boolean(), requestId: z.string() }),
});

export const ForgeArtifactListResponseSchema = z.object({
  type: z.literal("forge.artifact.list.response"),
  payload: z.object({ artifacts: z.array(z.unknown()), requestId: z.string() }),
});

export const ForgeArtifactDownloadResponseSchema = z.object({
  type: z.literal("forge.artifact.download.response"),
  payload: z.object({ url: z.string().nullable(), requestId: z.string() }),
});

export const ForgeReleaseListResponseSchema = z.object({
  type: z.literal("forge.release.list.response"),
  payload: z.object({ releases: z.array(z.unknown()), requestId: z.string() }),
});

export const ForgeTagListResponseSchema = z.object({
  type: z.literal("forge.tag.list.response"),
  payload: z.object({ tags: z.array(z.unknown()), requestId: z.string() }),
});

export const ForgeIssueListResponseSchema = z.object({
  type: z.literal("forge.issue.list.response"),
  payload: z.object({ issues: z.array(z.unknown()), requestId: z.string() }),
});

export const ForgeIssueCreateResponseSchema = z.object({
  type: z.literal("forge.issue.create.response"),
  payload: z.object({ issue: z.unknown().nullable(), requestId: z.string() }),
});

export const ForgeIssueCommentResponseSchema = z.object({
  type: z.literal("forge.issue.comment.response"),
  payload: z.object({ ok: z.boolean(), requestId: z.string() }),
});

export const ForgeIssueCloseResponseSchema = z.object({
  type: z.literal("forge.issue.close.response"),
  payload: z.object({ ok: z.boolean(), requestId: z.string() }),
});

export const ForgeIssueGetResponseSchema = z.object({
  type: z.literal("forge.issue.get.response"),
  payload: z.object({ issue: ForgeIssueDetailSchema.nullable(), requestId: z.string() }),
});

export const ForgeMemberListResponseSchema = z.object({
  type: z.literal("forge.member.list.response"),
  payload: z.object({ members: z.array(ForgeMemberSchema), requestId: z.string() }),
});

export const ForgeMemberAddResponseSchema = z.object({
  type: z.literal("forge.member.add.response"),
  payload: z.object({
    ok: z.boolean(),
    error: z.string().nullable().optional(),
    requestId: z.string(),
  }),
});

export const ForgeMemberRemoveResponseSchema = z.object({
  type: z.literal("forge.member.remove.response"),
  payload: z.object({ ok: z.boolean(), requestId: z.string() }),
});

// ===== Autonomous run (autorun) responses + stream — spec 20 / ADR-0017 =======
// `state` is null when the agent has never had autonomous mode turned on.
const AutorunStatePayload = z.object({
  state: AutorunStateSchema.nullable(),
  error: z.string().nullable().optional(),
  requestId: z.string(),
});

export const AutorunStartResponseSchema = z.object({
  type: z.literal("autorun.start.response"),
  payload: AutorunStatePayload,
});

export const AutorunStopResponseSchema = z.object({
  type: z.literal("autorun.stop.response"),
  payload: AutorunStatePayload,
});

export const AutorunGetResponseSchema = z.object({
  type: z.literal("autorun.get.response"),
  payload: AutorunStatePayload,
});

export const AutorunListResponseSchema = z.object({
  type: z.literal("autorun.list.response"),
  payload: z.object({ states: z.array(AutorunStateSchema), requestId: z.string() }),
});

// Live push whenever an agent's autonomous state changes (turn done, stopped, new item).
export const AutorunStreamSchema = z.object({
  type: z.literal("autorun.stream"),
  payload: z.object({ state: AutorunStateSchema }),
});

// ===== Session sharing responses + stream — spec 21 / ADR-0018 ===============
const SessionSharePayload = z.object({
  share: SessionShareSchema.nullable(),
  error: z.string().nullable().optional(),
  requestId: z.string(),
});

export const SessionShareCreateResponseSchema = z.object({
  type: z.literal("session.share.create.response"),
  payload: SessionSharePayload,
});

export const SessionShareStopResponseSchema = z.object({
  type: z.literal("session.share.stop.response"),
  payload: SessionSharePayload,
});

export const SessionShareKickResponseSchema = z.object({
  type: z.literal("session.share.kick.response"),
  payload: SessionSharePayload,
});

export const SessionShareRespondResponseSchema = z.object({
  type: z.literal("session.share.respond.response"),
  payload: SessionSharePayload,
});

export const SessionShareSetOptionsResponseSchema = z.object({
  type: z.literal("session.share.set_options.response"),
  payload: SessionSharePayload,
});

export const SessionShareListResponseSchema = z.object({
  type: z.literal("session.share.list.response"),
  payload: z.object({ shares: z.array(SessionShareSchema), requestId: z.string() }),
});

// Live push whenever a share changes (guest join/leave, presence, typing, status).
export const SessionShareStreamSchema = z.object({
  type: z.literal("session.share.stream"),
  payload: z.object({ share: SessionShareSchema }),
});

export const ForgeCliStatusResponseSchema = z.object({
  type: z.literal("forge.cli.status.response"),
  payload: z.object({
    binary: z.string(),
    installed: z.boolean(),
    version: z.string().nullable().optional(),
    path: z.string().nullable().optional(),
    packageManager: z.string().nullable().optional(),
    canAutoInstall: z.boolean(),
    requestId: z.string(),
  }),
});

// UNSOLICITED stream event: one forge.cli.install.request yields many progress
// messages, then a single terminal forge.cli.install.response. Not correlated —
// clients filter by top-level requestId via a subscription (see daemon-client).
export const ForgeCliInstallProgressSchema = z.object({
  type: z.literal("forge.cli.install.progress"),
  requestId: z.string(),
  phase: z.enum(["resolving", "downloading", "installing", "verifying", "done", "failed"]),
  percent: z.number().nullable().optional(),
  line: z.string().nullable().optional(),
});

export const ForgeCliInstallResponseSchema = z.object({
  type: z.literal("forge.cli.install.response"),
  payload: z.object({
    ok: z.boolean(),
    binary: z.string(),
    version: z.string().nullable().optional(),
    packageManager: z.string().nullable().optional(),
    error: z.string().nullable().optional(),
    requestId: z.string(),
  }),
});

// UNSOLICITED stream event: one forge.connection.login.request yields many
// progress messages, then a single terminal forge.connection.login.response.
// Not correlated — clients filter by top-level requestId via a subscription.
export const ForgeConnectionLoginProgressSchema = z.object({
  type: z.literal("forge.connection.login.progress"),
  requestId: z.string(),
  phase: z.enum(["starting", "awaiting_authorization", "verifying", "done", "failed"]),
  userCode: z.string().nullable().optional(),
  verificationUri: z.string().nullable().optional(),
  line: z.string().nullable().optional(),
});

export const ForgeConnectionLoginResponseSchema = z.object({
  type: z.literal("forge.connection.login.response"),
  payload: z.object({
    ok: z.boolean(),
    forge: z.string(),
    error: z.string().nullable().optional(),
    requestId: z.string(),
  }),
});

export const ForgeConnectionLoginCancelResponseSchema = z.object({
  type: z.literal("forge.connection.login.cancel.response"),
  payload: z.object({ ok: z.boolean(), requestId: z.string() }),
});

// ===== end Forge Hub Milestone C responses ======================================

// ===== Forge Hub — Milestone D responses ========================================
export const ForgeChangeRequestCreateResponseSchema = z.object({
  type: z.literal("forge.change_request.create.response"),
  payload: z.object({
    number: z.number().int().nullable(),
    url: z.string().nullable(),
    error: z.string().nullable().optional(),
    requestId: z.string(),
  }),
});

export const ForgeChangeRequestCloseResponseSchema = z.object({
  type: z.literal("forge.change_request.close.response"),
  payload: z.object({ ok: z.boolean(), requestId: z.string() }),
});

export const ForgeReleaseCreateResponseSchema = z.object({
  type: z.literal("forge.release.create.response"),
  // Single release object (kept as unknown to avoid union bloat; parse with ForgeReleaseSchema).
  payload: z.object({
    release: z.unknown().nullable(),
    error: z.string().nullable().optional(),
    requestId: z.string(),
  }),
});

export const ForgeReleaseGetResponseSchema = z.object({
  type: z.literal("forge.release.get.response"),
  payload: z.object({ release: z.unknown().nullable(), requestId: z.string() }),
});

// ===== end Forge Hub Milestone D responses ======================================

// COMPAT(githubSearchRpc): added in v0.1.106, remove after 2026-12-28 once
// clients use forge.search.*.
export const GitHubSearchResponseSchema = z.object({
  type: z.literal("github_search_response"),
  payload: GitHubSearchResponsePayloadSchema,
});

export const DirectorySuggestionsResponseSchema = z.object({
  type: z.literal("directory_suggestions_response"),
  payload: z.object({
    directories: z.array(z.string()),
    entries: z
      .array(
        z.object({
          path: z.string(),
          kind: z.enum(["file", "directory"]),
        }),
      )
      .optional()
      .default([]),
    error: z.string().nullable(),
    requestId: z.string(),
  }),
});

const JAgentDeskWorktreeSchema = z.object({
  worktreePath: z.string(),
  createdAt: z.string(),
  branchName: z.string().nullable().optional(),
  head: z.string().nullable().optional(),
});

export const JAgentDeskWorktreeListResponseSchema = z.object({
  type: z.literal("jagentdesk_worktree_list_response"),
  payload: z.object({
    worktrees: z.array(JAgentDeskWorktreeSchema),
    error: CheckoutErrorSchema.nullable(),
    requestId: z.string(),
  }),
});

export const JAgentDeskWorktreeArchiveResponseSchema = z.object({
  type: z.literal("jagentdesk_worktree_archive_response"),
  payload: z.object({
    success: z.boolean(),
    removedAgents: z.array(z.string()).optional(),
    removedDirectory: z.boolean().optional(),
    directoryLeftBehind: z.object({ path: z.string(), reason: z.string() }).optional(),
    error: CheckoutErrorSchema.nullable(),
    requestId: z.string(),
  }),
});

export const CreateJAgentDeskWorktreeResponseSchema = z.object({
  type: z.literal("create_jagentdesk_worktree_response"),
  payload: z.object({
    workspace: WorkspaceDescriptorPayloadSchema.nullable(),
    error: z.string().nullable(),
    errorCode: z.string().optional(),
    setupTerminalId: z.string().nullable(),
    requestId: z.string(),
  }),
});

export const FileExplorerResponseSchema = z.object({
  type: z.literal("file_explorer_response"),
  payload: z.object({
    cwd: z.string(),
    path: z.string(),
    mode: z.enum(["list", "file"]),
    directory: FileExplorerDirectorySchema.nullable(),
    file: FileExplorerFileSchema.nullable(),
    error: z.string().nullable(),
    requestId: z.string(),
  }),
});

export const FileSubscribeResponseSchema = z.object({
  type: z.literal("fs.file.subscribe.response"),
  payload: z.object({
    subscriptionId: z.string(),
    initial: FileVersionSchema,
    requestId: z.string(),
  }),
});

export const FileUnsubscribeResponseSchema = z.object({
  type: z.literal("fs.file.unsubscribe.response"),
  payload: z.object({
    subscriptionId: z.string(),
    requestId: z.string(),
  }),
});

export const FileWriteResultSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("written"),
    modifiedAt: z.string(),
    size: z.number(),
    revision: z.string().optional(),
  }),
  z.object({ status: z.literal("conflict"), version: FileVersionSchema }),
  z.object({ status: z.literal("error"), error: z.string() }),
]);

export const FileWriteResponseSchema = z.object({
  type: z.literal("fs.file.write.response"),
  payload: z.object({
    result: FileWriteResultSchema,
    requestId: z.string(),
  }),
});

export const FileUpdateSchema = z.object({
  type: z.literal("fs.file.update"),
  payload: z.object({
    subscriptionId: z.string(),
    version: FileVersionSchema,
  }),
});

const ProjectIconSchema = z.object({
  data: z.string(),
  mimeType: z.string(),
});

export const ProjectIconResponseSchema = z.object({
  type: z.literal("project_icon_response"),
  payload: z.object({
    cwd: z.string(),
    icon: ProjectIconSchema.nullable(),
    error: z.string().nullable(),
    requestId: z.string(),
  }),
});

export const ProjectIconGetResponseSchema = z.object({
  type: z.literal("project.icon.get.response"),
  payload: z.object({
    projectId: z.string(),
    icon: ProjectIconSchema.nullable(),
    error: z.string().nullable(),
    requestId: z.string(),
  }),
});

export const NetworkTunnelCreateTicketResponseSchema = z.object({
  type: z.literal("network.tunnel.create_ticket.response"),
  payload: z.object({
    requestId: z.string(),
    ticket: z.string().min(1),
    expiresAtMs: z.number().int(),
  }),
});

export const FileDownloadTokenResponseSchema = z.object({
  type: z.literal("file_download_token_response"),
  payload: z.object({
    cwd: z.string(),
    path: z.string(),
    token: z.string().nullable(),
    fileName: z.string().nullable(),
    mimeType: z.string().nullable(),
    size: z.number().nullable(),
    error: z.string().nullable(),
    requestId: z.string(),
  }),
});

export const FileUploadResponseSchema = z.object({
  type: z.literal("file.upload.response"),
  payload: z.object({
    requestId: z.string(),
    file: UploadedFileAttachmentSchema.nullable(),
    error: z.string().nullable(),
  }),
});

export const ListProviderModelsResponseMessageSchema = z.object({
  type: z.literal("list_provider_models_response"),
  payload: z.object({
    provider: AgentProviderSchema,
    models: z.array(AgentModelDefinitionSchema).optional(),
    error: z.string().nullable().optional(),
    fetchedAt: z.string(),
    requestId: z.string(),
  }),
});

export const ListProviderModesResponseMessageSchema = z.object({
  type: z.literal("list_provider_modes_response"),
  payload: z.object({
    provider: AgentProviderSchema,
    modes: z.array(AgentModeSchema).optional(),
    error: z.string().nullable().optional(),
    fetchedAt: z.string(),
    requestId: z.string(),
  }),
});

export const ProviderControlsListResponseMessageSchema = z.object({
  type: z.literal("provider.controls.list.response"),
  payload: z.object({
    provider: AgentProviderSchema,
    controls: z.array(AgentOptionControlSchema).optional(),
    /** Effective options for the draft: `config.json` defaults merged with the draft's own. */
    options: ProviderOptionsSchema.optional(),
    error: z.string().nullable().optional(),
    fetchedAt: z.string(),
    requestId: z.string(),
  }),
});

export const ListProviderFeaturesResponseMessageSchema = z.object({
  type: z.literal("list_provider_features_response"),
  payload: z.object({
    provider: AgentProviderSchema,
    features: z.array(AgentFeatureSchema).optional(),
    error: z.string().nullable().optional(),
    fetchedAt: z.string(),
    requestId: z.string(),
  }),
});

const ProviderAvailabilitySchema = z.object({
  provider: AgentProviderSchema,
  available: z.boolean(),
  error: z.string().nullable().optional(),
});

export const ListAvailableProvidersResponseSchema = z.object({
  type: z.literal("list_available_providers_response"),
  payload: z.object({
    providers: z.array(ProviderAvailabilitySchema),
    error: z.string().nullable().optional(),
    fetchedAt: z.string(),
    requestId: z.string(),
  }),
});

// COMPAT(providersSnapshot): added in v0.1.48, remove gating when all clients use snapshot
export const GetProvidersSnapshotResponseMessageSchema = z.object({
  type: z.literal("get_providers_snapshot_response"),
  payload: z.object({
    // COMPAT(providersSnapshotCwd): added in v0.3.2 — the cwd the snapshot was resolved for.
    cwd: z.string().optional(),
    entries: z.array(ProviderSnapshotEntrySchema),
    generatedAt: z.string(),
    requestId: z.string(),
  }),
});

// COMPAT(providersSnapshot): added in v0.1.48, remove gating when all clients use snapshot
export const ProvidersSnapshotUpdateMessageSchema = z.object({
  type: z.literal("providers_snapshot_update"),
  payload: z.object({
    cwd: z.string().optional(),
    entries: z.array(ProviderSnapshotEntrySchema),
    generatedAt: z.string(),
  }),
});

// COMPAT(providersSnapshot): added in v0.1.48, remove gating when all clients use snapshot
export const RefreshProvidersSnapshotResponseMessageSchema = z.object({
  type: z.literal("refresh_providers_snapshot_response"),
  payload: z.object({
    requestId: z.string(),
    acknowledged: z.boolean(),
  }),
});

// COMPAT(providersSnapshot): added in v0.1.48, remove gating when all clients use snapshot
export const ProviderDiagnosticResponseMessageSchema = z.object({
  type: z.literal("provider_diagnostic_response"),
  payload: z.object({
    provider: AgentProviderSchema,
    diagnostic: z.string(),
    requestId: z.string(),
  }),
});

/** Provider-owned facts; `version` is an opaque string the app shows as written. */
export const ProviderInstallationInspectionSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("installed"), version: z.string().optional() }),
  z.object({ status: z.literal("not_installed") }),
  z.object({ status: z.literal("error"), message: z.string() }),
]);

export const ProviderInstallationSchema = z.object({
  installUrl: z.string().optional(),
  updateUrl: z.string().optional(),
  /** Absent when the provider does not report its installation. */
  inspection: ProviderInstallationInspectionSchema.optional(),
  /** True when the provider can run its own update through `provider.installation.update`. */
  canUpdate: z.boolean().optional(),
});

export const ProviderInstallationInspectResponseMessageSchema = z.object({
  type: z.literal("provider.installation.inspect.response"),
  payload: z.object({
    provider: AgentProviderSchema,
    /** Null when the provider declares no installation contract. */
    installation: ProviderInstallationSchema.nullable(),
    error: z.string().nullable(),
    requestId: z.string(),
  }),
});

/**
 * The provider's answer to "is a newer version available". `versions` and `message` are opaque
 * strings the app shows as written. `error` means the check threw or missed its deadline.
 */
export const ProviderInstallationUpdateCheckSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("current") }),
  z.object({
    status: z.literal("available"),
    versions: z.array(z.string()).optional(),
    message: z.string().optional(),
  }),
  z.object({ status: z.literal("unknown"), message: z.string().optional() }),
  z.object({ status: z.literal("error"), message: z.string() }),
]);

export const ProviderInstallationCheckUpdatesResponseMessageSchema = z.object({
  type: z.literal("provider.installation.check_updates.response"),
  payload: z.object({
    provider: AgentProviderSchema,
    /** Null when the provider cannot check for updates. */
    updateCheck: ProviderInstallationUpdateCheckSchema.nullable(),
    error: z.string().nullable(),
    requestId: z.string(),
  }),
});

/** One piece of updater output, shown unchanged and in order. */
export const ProviderInstallationUpdateOutputSchema = z.object({
  type: z.enum(["stdout", "stderr", "message"]),
  text: z.string(),
});

/** The state of one provider update. Messages are the provider's, shown as written. */
export const ProviderInstallationUpdateOperationSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("running"), id: z.string(), startedAt: z.string() }),
  z.object({
    status: z.literal("succeeded"),
    id: z.string(),
    startedAt: z.string(),
    finishedAt: z.string(),
    message: z.string().optional(),
  }),
  z.object({
    status: z.literal("failed"),
    id: z.string(),
    startedAt: z.string(),
    finishedAt: z.string(),
    message: z.string(),
  }),
]);

/** The latest update of a provider since the daemon started, with its retained output. */
export const ProviderInstallationUpdateSchema = z.object({
  operation: ProviderInstallationUpdateOperationSchema,
  output: z.array(ProviderInstallationUpdateOutputSchema),
  /** True when the oldest output was dropped to stay within the daemon's output limit. */
  truncated: z.boolean().optional(),
});

export const ProviderInstallationUpdateResponseMessageSchema = z.object({
  type: z.literal("provider.installation.update.response"),
  payload: z.object({
    provider: AgentProviderSchema,
    /** The update this request started, or the one already running. */
    update: ProviderInstallationUpdateSchema.nullable(),
    error: z.string().nullable(),
    requestId: z.string(),
  }),
});

export const ProviderInstallationUpdateSubscribeResponseMessageSchema = z.object({
  type: z.literal("provider.installation.update.subscribe.response"),
  payload: z.object({
    provider: AgentProviderSchema,
    subscriptionId: z.string().optional(),
    /** Null when the provider has not been updated since the daemon started. */
    update: ProviderInstallationUpdateSchema.nullable(),
    error: z.string().nullable(),
    requestId: z.string(),
  }),
});

/**
 * Sent to `provider.installation.update.subscribe` owners when an update starts, reports output
 * or finishes. `output` holds only the entries new since the previous progress for `operation.id`.
 */
export const ProviderInstallationUpdateProgressMessageSchema = z.object({
  type: z.literal("provider.installation.update.progress"),
  payload: z.object({
    subscriptionId: z.string().optional(),
    provider: AgentProviderSchema,
    operation: ProviderInstallationUpdateOperationSchema,
    output: z.array(ProviderInstallationUpdateOutputSchema),
  }),
});

/**
 * Sent to `provider.installation.update.subscribe` owners when a refresh of the provider drops
 * the failed update `operationId`, so the provider has no current update.
 */
export const ProviderInstallationUpdateClearedMessageSchema = z.object({
  type: z.literal("provider.installation.update.cleared"),
  payload: z.object({
    subscriptionId: z.string().optional(),
    provider: AgentProviderSchema,
    operationId: z.string(),
  }),
});

export const ProviderUsageToneSchema = z.enum(["default", "ok", "warning", "danger"]);

export const ProviderUsageStatusSchema = z.enum(["available", "unavailable", "error"]);

export const ProviderUsageWindowSchema = z.object({
  id: z.string(),
  label: z.string(),
  /**
   * A few characters naming the window where space is tight, e.g. "5h" or "wk". An empty string
   * shows the percent alone; leaving it out shows `label`.
   */
  shortLabel: z.string().optional(),
  /** Shown in the usage summary until the user pins windows of their own. */
  summary: z.boolean().optional(),
  usedPct: z.number().nullable().optional(),
  remainingPct: z.number().nullable().optional(),
  resetsAt: z.string().nullable().optional(),
  durationSeconds: z.number().optional(),
  runsOutAt: z.string().nullable().optional(),
  shortfallPct: z.number().nullable().optional(),
  tone: ProviderUsageToneSchema.optional(),
});

export const ProviderUsageBalanceSchema = z.object({
  id: z.string(),
  label: z.string(),
  used: z.number().nullable().optional(),
  remaining: z.number().nullable().optional(),
  limit: z.number().nullable().optional(),
  unit: z.enum(["usd", "credits", "requests", "tokens"]),
  resetsAt: z.string().nullable().optional(),
  tone: ProviderUsageToneSchema.optional(),
});

export const ProviderUsageDetailSchema = z.object({
  id: z.string(),
  label: z.string(),
  value: z.string(),
  tone: ProviderUsageToneSchema.optional(),
});

export const ProviderUsageSchema = z.object({
  providerId: z.string(),
  displayName: z.string(),
  status: ProviderUsageStatusSchema,
  planLabel: z.string().nullable(),
  sourceLabel: z.string().nullable().optional(),
  fetchedAt: z.string().nullable().optional(),
  nextRefreshAt: z.string().nullable().optional(),
  windows: z.array(ProviderUsageWindowSchema),
  balances: z.array(ProviderUsageBalanceSchema).optional(),
  details: z.array(ProviderUsageDetailSchema).optional(),
  error: z.string().nullable().optional(),
});

export const SessionLedgerNoteSchema = z.object({
  id: z.string(),
  text: z.string(),
  seq: z.number(),
  at: z.string(),
  closedSeq: z.number().nullable().optional(),
  closedAt: z.string().nullable().optional(),
});

export const SessionLedgerHandoffSchema = z.object({
  id: z.string(),
  at: z.string(),
  seq: z.number(),
  fromProvider: z.string(),
  toProvider: z.string(),
  model: z.string().nullable(),
  mode: z.string(),
  reason: z.string(),
  text: z.string(),
  estimatedTokens: z.number(),
  budgetTokens: z.number(),
});

export const SessionLedgerProviderSessionSchema = z.object({
  provider: z.string(),
  model: z.string().nullable(),
  sessionId: z.string().nullable(),
  turns: z.number(),
  lastUsedAt: z.string(),
  current: z.boolean(),
});

export const SessionLedgerCompactionSchema = z.object({
  id: z.string(),
  at: z.string(),
  provider: z.string(),
  trigger: z.string().nullable(),
  preTokens: z.number().nullable(),
  postTokens: z.number().nullable(),
  inferred: z.boolean(),
  /** Claude's own summary from the PostCompact hook, kept to compare with the ledger. */
  summary: z.string().nullable(),
});

export const SessionLedgerRegroundingSchema = z.object({
  id: z.string(),
  at: z.string(),
  compactionId: z.string().nullable(),
  text: z.string(),
  estimatedTokens: z.number(),
});

export const SessionLedgerSchema = z.object({
  markdown: z.string(),
  // COMPAT(ledgerGoal): added in v0.11.1; older daemons omit it.
  /** The task the agent recorded with update_session_ledger { goal }. */
  goal: SessionLedgerNoteSchema.nullable().optional(),
  decisions: z.array(SessionLedgerNoteSchema),
  openItems: z.array(SessionLedgerNoteSchema),
  nextStep: SessionLedgerNoteSchema.nullable(),
  handoffs: z.array(SessionLedgerHandoffSchema),
  providerSessions: z.array(SessionLedgerProviderSessionSchema),
  // COMPAT(durableContext): added in v0.10.2; older daemons omit them.
  compactions: z.array(SessionLedgerCompactionSchema).optional(),
  regroundings: z.array(SessionLedgerRegroundingSchema).optional(),
});

export const AgentLedgerGetResponseMessageSchema = z.object({
  type: z.literal("agent.ledger.get.response"),
  payload: z.object({
    requestId: z.string(),
    agentId: z.string(),
    ledger: SessionLedgerSchema.nullable(),
    /** Spec 49 A49.11: the composer shows the manual "Roll over?" chip. */
    autoRolloverChip: z.boolean().optional(),
    error: z.string().nullable(),
  }),
});

export const AgentContinuitySettingsSchema = z.object({
  failover: AgentFailoverConfigSchema,
  autoRollover: AgentAutoRolloverConfigSchema,
  crossProviderChildren: CrossProviderChildrenConfigSchema,
});

export const AgentContinuityGetResponseMessageSchema = z.object({
  type: z.literal("agent.continuity.get.response"),
  payload: z.object({
    requestId: z.string(),
    agentId: z.string(),
    host: AgentContinuitySettingsSchema.nullable(),
    override: z
      .object({
        failover: AgentFailoverConfigSchema.nullable(),
        autoRollover: AgentAutoRolloverConfigSchema.nullable(),
        crossProviderChildren: CrossProviderChildrenConfigSchema.nullable(),
      })
      .nullable(),
    error: z.string().nullable(),
  }),
});

export const AgentContinuitySetResponseMessageSchema = z.object({
  type: z.literal("agent.continuity.set.response"),
  payload: z.object({
    requestId: z.string(),
    agentId: z.string(),
    error: z.string().nullable(),
  }),
});

export const AgentFailoverContinueResponseMessageSchema = z.object({
  type: z.literal("agent.failover.continue.response"),
  payload: z.object({
    requestId: z.string(),
    agentId: z.string(),
    accepted: z.boolean(),
    error: z.string().nullable(),
  }),
});

export const AgentRolloverResponseMessageSchema = z.object({
  type: z.literal("agent.rollover.response"),
  payload: z.object({
    requestId: z.string(),
    agentId: z.string(),
    sessionId: z.string().nullable(),
    handoffId: z.string().nullable(),
    error: z.string().nullable(),
  }),
});

export const AgentLessonsCaptureResponseMessageSchema = z.object({
  type: z.literal("agent.lessons.capture.response"),
  payload: z.object({
    requestId: z.string(),
    agentId: z.string(),
    accepted: z.boolean(),
    error: z.string().nullable(),
  }),
});

export const ProviderUsageListResponseMessageSchema = z.object({
  type: z.literal("provider.usage.list.response"),
  payload: z.object({
    requestId: z.string(),
    fetchedAt: z.string(),
    providers: z.array(ProviderUsageSchema),
  }),
});

export const UsageProblemSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("expired"),
    expiresAt: z.iso.datetime(),
    refreshedBy: z.string().optional(),
  }),
  z.object({
    kind: z.literal("rejected"),
    status: z.number().int(),
    refreshedBy: z.string().optional(),
  }),
  z.object({ kind: z.literal("no_quota"), detail: z.string() }),
]);
const AvailableUsageReportSchema = z.object({
  status: z.literal("available"),
  planLabel: z.string().optional(),
  observedAt: z.string().optional(),
  windows: z.array(ProviderUsageWindowSchema),
  balances: z.array(ProviderUsageBalanceSchema).optional(),
  details: z.array(ProviderUsageDetailSchema).optional(),
});
/**
 * A failed fetch. `retryAt` is when the source says asking again can succeed, such as a vendor's
 * rate limit ending; nothing polls the source before then except the user's Refresh.
 */
const UsageErrorReportSchema = z.object({
  status: z.literal("error"),
  error: z.string(),
  retryAt: z.iso.datetime().optional(),
});
export const UsageReportSchema = z.discriminatedUnion("status", [
  AvailableUsageReportSchema,
  z.object({ status: z.literal("unavailable"), problem: UsageProblemSchema }),
  UsageErrorReportSchema,
]);
/**
 * When a usage source fetches. "manual" fetches only on the user's Refresh, never on a list,
 * poll or observation. Absent means "automatic".
 */
export const UsageRefreshSchema = z.enum(["automatic", "manual"]);
export type UsageRefresh = z.infer<typeof UsageRefreshSchema>;
/**
 * A report's latest outcome. `not_fetched` is a manual source the user has not refreshed since the
 * daemon started; sources never return it.
 */
const UsageEntryReportSchema = z.discriminatedUnion("status", [
  ...UsageReportSchema.options,
  z.object({ status: z.literal("not_fetched") }),
]);

export const UsageReportEntrySchema = z.object({
  id: z.string(),
  account: z.object({ label: z.string().optional() }),
  fetchedAt: z.string(),
  sourceId: z.string(),
  sourceLabel: z.string(),
  icon: z.string().optional(),
  /** Host hint for whether this report starts shown until the user overrides it. Absent means true. */
  defaultEnabled: z.boolean().optional(),
  /** Absent means "automatic". */
  refresh: UsageRefreshSchema.optional(),
  report: UsageEntryReportSchema,
  // Successful completion time; fetchedAt remains the attempt timestamp for ordering.
  successfulAt: z.string().optional(),
  lastSuccessful: z
    .object({ fetchedAt: z.string(), report: AvailableUsageReportSchema })
    .optional(),
  loginErrors: z
    .array(
      z.object({
        harness: z.string(),
        report: z.discriminatedUnion("status", [
          z.object({ status: z.literal("unavailable"), problem: UsageProblemSchema }),
          UsageErrorReportSchema,
        ]),
      }),
    )
    .optional(),
});
/**
 * Sent in the `status` envelope when the daemon updates a cached report on its own, e.g. from a
 * Claude or Codex turn's rate-limit event. Only to sources subscribed to
 * `status.usage_report_changed`.
 */
export const UsageReportChangedStatusPayloadSchema = z.object({
  status: z.literal("usage_report_changed"),
  report: UsageReportEntrySchema,
});
export type UsageReportChangedStatusPayload = z.infer<typeof UsageReportChangedStatusPayloadSchema>;
export const UsageListReportsUpdateMessageSchema = z.object({
  type: z.literal("usage.list_reports.update"),
  payload: z.object({ requestId: z.string(), report: UsageReportEntrySchema }),
});

export const UsageListReportsResponseMessageSchema = z.object({
  type: z.literal("usage.list_reports.response"),
  payload: z.object({
    requestId: z.string(),
    reports: z.array(UsageReportEntrySchema),
    error: z.string().nullable().optional(),
  }),
});

const AgentSlashCommandSchema = z.object({
  name: z.string(),
  description: z.string(),
  argumentHint: z.string(),
  kind: z.enum(["command", "skill"]).optional().catch("command"),
});

export const ListCommandsResponseSchema = z.object({
  type: z.literal("list_commands_response"),
  payload: z.object({
    agentId: z.string(),
    commands: z.array(AgentSlashCommandSchema),
    error: z.string().nullable(),
    requestId: z.string(),
  }),
});

// ============================================================================
// Terminal Outbound Messages
// ============================================================================

const TerminalInfoSchema = z.object({
  id: z.string(),
  name: z.string(),
  cwd: z.string(),
  workspaceId: z.string().optional(),
  title: z.string().optional(),
  activity: TerminalActivitySchema.nullable().optional(),
});

export const TerminalCellSchema = z.object({
  char: z.string(),
  fg: z.number().optional(),
  bg: z.number().optional(),
  fgMode: z.number().optional(),
  bgMode: z.number().optional(),
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  underline: z.boolean().optional(),
  dim: z.boolean().optional(),
  inverse: z.boolean().optional(),
  strikethrough: z.boolean().optional(),
});

export const TerminalCursorStyleSchema = z.enum(["block", "underline", "bar"]);

export const TerminalCursorSchema = z.object({
  row: z.number(),
  col: z.number(),
  hidden: z.boolean().optional(),
  style: TerminalCursorStyleSchema.optional(),
  blink: z.boolean().optional(),
});

export const TerminalStateSchema = z.object({
  rows: z.number(),
  cols: z.number(),
  grid: z.array(z.array(TerminalCellSchema)),
  scrollback: z.array(z.array(TerminalCellSchema)),
  cursor: TerminalCursorSchema,
  title: z.string().optional(),
  // Per-row soft-wrap flags aligned 1:1 with `grid` / `scrollback`. `true` means
  // the row continued onto the next row (xterm's GRID_LINE_WRAPPED equivalent),
  // so the client can re-wrap the logical line on resize instead of freezing it
  // at the snapshot width. Optional: only sent to clients that advertise the
  // `terminalReflowableSnapshot` capability, so old daemons/clients are unaffected.
  gridWrapped: z.array(z.boolean()).optional(),
  scrollbackWrapped: z.array(z.boolean()).optional(),
});

export const ListTerminalsResponseSchema = z.object({
  type: z.literal("list_terminals_response"),
  payload: z.object({
    cwd: z.string().optional(),
    terminals: z.array(TerminalInfoSchema.omit({ cwd: true })),
    requestId: z.string(),
  }),
});

export const TerminalsChangedSchema = z.object({
  type: z.literal("terminals_changed"),
  payload: z.object({
    cwd: z.string(),
    terminals: z.array(TerminalInfoSchema.omit({ cwd: true })),
  }),
});

export const CreateTerminalResponseSchema = z.object({
  type: z.literal("create_terminal_response"),
  payload: z.object({
    terminal: TerminalInfoSchema.nullable(),
    error: z.string().nullable(),
    requestId: z.string(),
  }),
});

export const RenameTerminalResponseSchema = z.object({
  type: z.literal("terminal.rename.response"),
  payload: z.object({
    requestId: z.string(),
    success: z.boolean(),
    error: z.string().nullable(),
  }),
});

export const SubscribeTerminalResponseSchema = z.object({
  type: z.literal("subscribe_terminal_response"),
  payload: z.union([
    z.object({
      terminalId: z.string(),
      slot: z.number().int().min(0).max(255),
      error: z.null(),
      requestId: z.string(),
    }),
    z.object({
      terminalId: z.string(),
      error: z.string(),
      requestId: z.string(),
    }),
  ]),
});

export const KillTerminalResponseSchema = z.object({
  type: z.literal("kill_terminal_response"),
  payload: z.object({
    terminalId: z.string(),
    success: z.boolean(),
    requestId: z.string(),
  }),
});

export const CaptureTerminalResponseSchema = z.object({
  type: z.literal("capture_terminal_response"),
  payload: z.object({
    terminalId: z.string(),
    lines: z.array(z.string()),
    totalLines: z.number().int().nonnegative(),
    requestId: z.string(),
  }),
});

export const TerminalStreamExitSchema = z.object({
  type: z.literal("terminal_stream_exit"),
  payload: z.object({
    terminalId: z.string(),
    error: z.string().optional(),
  }),
});

export const TerminalAttentionRequiredSchema = z.object({
  type: z.literal("terminal_attention_required"),
  payload: z.object({
    serverId: z.string().optional(),
    terminalId: z.string(),
    cwd: z.string(),
    workspaceId: z.string().optional(),
    reason: z.enum(["finished", "needs_input"]),
    title: z.string(),
    body: z.string(),
    shouldNotify: z.boolean(),
  }),
});

export const PluginNotificationOpenTargetSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("agent"),
    agentId: z.string(),
  }),
  z.object({
    type: z.literal("workspace"),
    workspaceId: z.string(),
  }),
  z.object({
    type: z.literal("screen"),
    screenId: z.string(),
    params: z.record(z.string(), z.string()).optional(),
  }),
]);

export type PluginNotificationOpenTarget = z.infer<typeof PluginNotificationOpenTargetSchema>;

export const PluginNotificationMessageSchema = z.object({
  type: z.literal("plugin.notification"),
  payload: z.object({
    subscriptionId: z.string().optional(),
    serverId: z.string().optional(),
    pluginId: z.string(),
    notificationId: z.string(),
    title: z.string(),
    body: z.string(),
    open: PluginNotificationOpenTargetSchema.optional(),
    data: z.record(z.string(), JsonWireValueSchema).optional(),
    shouldNotify: z.boolean(),
  }),
});

export type PluginNotificationMessage = z.infer<typeof PluginNotificationMessageSchema>;

export const DaemonUpdateResponseSchema = z.object({
  type: z.literal("daemon.update.response"),
  payload: z.object({
    requestId: z.string(),
    success: z.boolean(),
    error: z.string().nullable(),
    previousVersion: z.string().nullable(),
    newVersion: z.string().nullable(),
  }),
});

export type DaemonUpdateResponse = z.infer<typeof DaemonUpdateResponseSchema>;

export const DaemonUpdateProgressMessageSchema = z.object({
  type: z.literal("daemon.update.progress"),
  payload: z.object({
    requestId: z.string(),
    phase: z.enum(["starting", "downloading", "installing", "complete"]),
  }),
});

export const HubExecutionAgentCreateResponseSchema = z.object({
  type: z.literal("hub.execution.agent.create.response"),
  payload: z.object({
    requestId: z.string(),
    executionId: z.string(),
    agentId: z.string().nullable(),
    agent: AgentSnapshotPayloadSchema.nullable(),
    success: z.boolean(),
    error: z.string().nullable(),
  }),
});

export const HubExecutionControlResponseSchema = z.object({
  type: z.literal("hub.execution.control.response"),
  payload: z.object({
    requestId: z.string(),
    executionId: z.string(),
    action: HubExecutionControlActionSchema,
    success: z.boolean(),
    error: z.string().nullable(),
  }),
});

export const HubExecutionAgentUpdateSchema = z.object({
  type: z.literal("hub.execution.agent.update"),
  payload: z.object({
    executionId: z.string(),
    agentId: z.string(),
    agent: AgentSnapshotPayloadSchema,
  }),
});

export const HubExecutionAgentStreamSchema = z.object({
  type: z.literal("hub.execution.agent.stream"),
  payload: z.object({
    executionId: z.string(),
    agentId: z.string(),
    event: AgentStreamEventPayloadSchema,
  }),
});

export type HubExecutionAgentCreateResponse = z.infer<typeof HubExecutionAgentCreateResponseSchema>;

export type HubExecutionControlResponse = z.infer<typeof HubExecutionControlResponseSchema>;

export type HubExecutionAgentUpdate = z.infer<typeof HubExecutionAgentUpdateSchema>;

export type HubExecutionAgentStream = z.infer<typeof HubExecutionAgentStreamSchema>;

// ===========================================================================
// Upstream v0.7.2 additions — response / notification messages.
// Defined here (before both the Hub-execution and session outbound unions) so
// they can join the discriminated unions below.
// ===========================================================================

export const HubExecutionAgentValidateResponseSchema = z.object({
  type: z.literal("hub.execution.agent.validate.response"),
  payload: z.object({
    requestId: z.string(),
    valid: z.boolean(),
    issues: z.array(HubExecutionAgentValidationIssueSchema),
    error: z.string().nullable(),
  }),
});

export const AgentConfigApplyResponseMessageSchema = z.object({
  type: z.literal("agent.config.apply.response"),
  payload: AgentActionResponsePayloadSchema,
});

export const AgentTimelineReplacementMessageSchema = z.object({
  type: z.literal("agent.timeline.replacement"),
  payload: z.object({
    agentId: z.string(),
    epoch: z.string(),
  }),
});

// Chat Find (0.9.0) response: match locations for a search query. `epoch` lets the client discard
// results computed against a stale timeline.
export const AgentTimelineSearchResponseMessageSchema = z.object({
  type: z.literal("agent.timeline.search.response"),
  payload: z.object({
    requestId: z.string(),
    agentId: z.string(),
    epoch: z.string(),
    locations: z.array(
      z.object({
        seq: z.number().int().nonnegative(),
        role: z.enum(["user", "assistant"]),
        // The host's estimate of occurrences in this message; optional until the
        // server counts them, so the client falls back to 1.
        count: z.number().int().nonnegative().optional(),
      }),
    ),
    nextCursor: z.number().int().nonnegative().nullable(),
    error: z.string().nullable(),
  }),
});

export const CheckoutDiscardChangesResponseSchema = z.object({
  type: z.literal("checkout.discard_changes.response"),
  payload: z.object({
    cwd: z.string(),
    success: z.boolean(),
    error: CheckoutErrorSchema.nullable(),
    requestId: z.string(),
  }),
});

export const DaemonConfigReloadResponseSchema = z.object({
  type: z.literal("daemon.config.reload.response"),
  payload: z
    .object({
      requestId: z.string(),
      appliedPaths: z.array(z.string()),
      restartRequiredPaths: z.array(z.string()),
      overrideControlledPaths: z.array(z.string()),
    })
    .passthrough(),
});

export const HubManagementDaemonPermissionsUpdateResponseSchema = z.object({
  type: z.literal("hub.management.daemon.permissions.update.response"),
  payload: z.object({ requestId: z.string(), status: HubRelationshipStatusSchema }),
});

export const PushUnregisterResponseSchema = z.object({
  type: z.literal("push.unregister.response"),
  payload: z.object({
    requestId: z.string(),
  }),
});

export const FileEntryCreateResponseSchema = z.object({
  type: z.literal("fs.entry.create.response"),
  payload: z.object({
    cwd: z.string(),
    parentPath: z.string(),
    path: z.string().nullable(),
    success: z.boolean(),
    error: z.string().nullable(),
    requestId: z.string(),
  }),
});

export const FileEntryRenameResponseSchema = z.object({
  type: z.literal("fs.entry.rename.response"),
  payload: z.object({
    cwd: z.string(),
    path: z.string(),
    renamedPath: z.string().nullable(),
    success: z.boolean(),
    error: z.string().nullable(),
    requestId: z.string(),
  }),
});

export const FileEntryDuplicateResponseSchema = z.object({
  type: z.literal("fs.entry.duplicate.response"),
  payload: z.object({
    cwd: z.string(),
    path: z.string(),
    duplicatedPath: z.string().nullable(),
    success: z.boolean(),
    error: z.string().nullable(),
    requestId: z.string(),
  }),
});

export const FileEntryDeleteResponseSchema = z.object({
  type: z.literal("fs.entry.delete.response"),
  payload: z.object({
    cwd: z.string(),
    path: z.string(),
    success: z.boolean(),
    error: z.string().nullable(),
    requestId: z.string(),
  }),
});

function agentSkillsStatusResponse<const Type extends string>(type: Type) {
  return z.object({
    type: z.literal(type),
    payload: AgentSkillsStatusSchema.extend({ requestId: z.string() }),
  });
}

export const AgentSkillsGetStatusResponseSchema = agentSkillsStatusResponse(
  "agent.skills.get_status.response",
);

export const AgentSkillsReconcileResponseSchema = agentSkillsStatusResponse(
  "agent.skills.reconcile.response",
);

export const AgentSkillsUninstallResponseSchema = agentSkillsStatusResponse(
  "agent.skills.uninstall.response",
);

export const AgentSkillsSaveSelectionResponseSchema = z.object({
  type: z.literal("agent.skills.save_selection.response"),
  payload: AgentSkillsSaveResultSchema.extend({ requestId: z.string() }),
});

export const AgentSkillsImportLegacySelectionResponseSchema = z.object({
  type: z.literal("agent.skills.import_legacy_selection.response"),
  payload: z.object({
    requestId: z.string(),
    imported: z.boolean(),
    selection: AgentSkillSelectionSchema,
  }),
});

export const WorkspaceLabelListResponseSchema = z.object({
  type: z.literal("workspace.label.list.response"),
  payload: z.object({
    requestId: z.string(),
    labels: z.array(WorkspaceLabelDefinitionSchema),
    sync: WorkspaceLabelSyncMetadataSchema,
  }),
});

export const WorkspaceLabelUpdateSchema = z.object({
  type: z.literal("workspace.label.update"),
  payload: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("upsert"),
      label: WorkspaceLabelDefinitionSchema,
      previousName: z.string().optional(),
      generation: z.string(),
      seq: z.number().int().positive(),
    }),
    z.object({
      kind: z.literal("remove"),
      name: z.string(),
      generation: z.string(),
      seq: z.number().int().positive(),
    }),
  ]),
});

export const WorkspaceLabelAssignmentSetResponseSchema = z.object({
  type: z.literal("workspace.label.assignment.set.response"),
  payload: z.object({
    requestId: z.string(),
    label: WorkspaceLabelDefinitionSchema,
    workspaceLabels: z.array(z.string()),
  }),
});

export const WorkspaceLabelUpdateResponseSchema = z.object({
  type: z.literal("workspace.label.update.response"),
  payload: z.object({
    requestId: z.string(),
    label: WorkspaceLabelDefinitionSchema,
    affectedWorkspaceCount: z.number().int().nonnegative(),
  }),
});

export const WorkspaceLabelDeleteResponseSchema = z.object({
  type: z.literal("workspace.label.delete.response"),
  payload: z.object({
    requestId: z.string(),
    affectedWorkspaceCount: z.number().int().nonnegative(),
  }),
});

export const WorkspaceLabelDeleteInspectResponseSchema = z.object({
  type: z.literal("workspace.label.delete.inspect.response"),
  payload: z.object({
    requestId: z.string(),
    affectedWorkspaceCount: z.number().int().nonnegative(),
  }),
});

export const HubExecutionOutboundMessageSchema = z.discriminatedUnion("type", [
  HubExecutionAgentValidateResponseSchema,
  HubExecutionAgentCreateResponseSchema,
  HubExecutionControlResponseSchema,
  HubExecutionAgentUpdateSchema,
  HubExecutionAgentStreamSchema,
]);

export type HubExecutionOutboundMessage = z.infer<typeof HubExecutionOutboundMessageSchema>;

export class HubMessageCorrelationError extends Error {
  constructor(messageType: HubExecutionOutboundMessage["type"]) {
    super(`Hub message ${messageType} has mismatched agent correlation`);
    this.name = "HubMessageCorrelationError";
  }
}

export function parseHubExecutionOutboundMessage(value: unknown): HubExecutionOutboundMessage {
  const message = HubExecutionOutboundMessageSchema.parse(value);
  const payload = message.payload;
  if (
    "agent" in payload &&
    payload.agent !== null &&
    "agentId" in payload &&
    payload.agentId !== null &&
    payload.agent.id !== payload.agentId
  ) {
    throw new HubMessageCorrelationError(message.type);
  }
  return message;
}

export type DaemonUpdateProgressMessage = z.infer<typeof DaemonUpdateProgressMessageSchema>;

// The outbound union is built from named option tuples and annotated with their alias: written as
// one literal, its declaration grows past what TypeScript will serialize (TS7056). Add new
// namespaces to SessionOutboundPluginOptions.
const SessionOutboundCoreOptions = [
  ...HostPairingResponseSchemas,
  RemoteApprovalsListResponseSchema,
  RemoteApprovalsChangedSchema,
  RemoteApprovalsSetBypassResponseSchema,
  RemoteApprovalsRemoveResponseSchema,
  HostsCallsListResponseSchema,
  HostsCallsChangedSchema,
  HostsListResponseSchema,
  HostsChangedSchema,
  HostsAddResponseSchema,
  HostsUpdateResponseSchema,
  HostsRemoveResponseSchema,
  HostsLinkOpenResponseSchema,
  HostsRouteOpenResponseSchema,
  HostsRouteFrameSchema,
  HostsRouteClosedSchema,
  NetworkTunnelCreateTicketResponseSchema,

  SessionEventsSetSubscriptionResponseSchema,
  SubscriptionReleaseResponseSchema,
  HubExecutionAgentCreateResponseSchema,
  HubExecutionControlResponseSchema,
  HubExecutionAgentUpdateSchema,
  HubExecutionAgentStreamSchema,
  OrchestrationConfigGetResponseSchema,
  OrchestrationConfigUpdateResponseSchema,
  OrchestrationTaskPrepareResponseSchema,
  SkillsGetResponseSchema,
  SkillsMutateResponseSchema,
  ...NativeSkillsResponseSchemas,
  ...MemoryResponseSchemas,
  ...NotificationFeedResponseSchemas,
  ...BrowserTabsViewResponseSchemas,
  ...HostStatsResponseSchemas,
  ...AgentProgressResponseSchemas,
  ...WorktreesResponseSchemas,
  UsageHistoryGetResponseSchema,
  UsageHistoryResetResponseSchema,
  HostCapabilitiesRefreshResponseSchema,
  HostToolsPlanResponseSchema,
  HostToolsInstallResponseSchema,
  HostToolsInstallProgressSchema,
  BrowserAutomationExecuteRequestSchema,
  BrowserScreenshotResponseSchema,
  BrowserListResponseSchema,
  ActivityLogMessageSchema,
  AssistantChunkMessageSchema,
  AudioOutputMessageSchema,
  TranscriptionResultMessageSchema,
  VoiceInputStateMessageSchema,
  DictationStreamAckMessageSchema,
  DictationStreamFinishAcceptedMessageSchema,
  DictationStreamPartialMessageSchema,
  DictationStreamFinalMessageSchema,
  DictationStreamErrorMessageSchema,
  StatusMessageSchema,
  PongMessageSchema,
  RpcErrorMessageSchema,
  ArtifactMessageSchema,
  AgentUpdateMessageSchema,
  WorkspaceUpdateMessageSchema,
  ProjectUpdateMessageSchema,
  ProjectListResponseMessageSchema,
  ProjectSuggestionsResponseSchema,
  ScriptStatusUpdateMessageSchema,
  WorkspaceSetupProgressMessageSchema,
  WorkspaceSetupSubscribeResponseSchema,
  WorkspaceSetupStatusResponseMessageSchema,
  AgentStreamMessageSchema,
  AgentStatusMessageSchema,
  FetchAgentsResponseMessageSchema,
  FetchAgentHistoryResponseMessageSchema,
  FetchRecentProviderSessionsResponseMessageSchema,
  FetchWorkspacesResponseMessageSchema,
  ProjectAddResponseSchema,
  ProjectCreateDirectoryResponseSchema,
  OpenProjectResponseMessageSchema,
  WorkspaceGithubSearchRepositoriesResponseSchema,
  ProjectGithubCloneResponseSchema,
  StartWorkspaceScriptResponseMessageSchema,
  WorkspaceScriptListResponseMessageSchema,
  WorkspaceScriptStartResponseMessageSchema,
  WorkspaceScriptStopResponseMessageSchema,
  WorkspaceScriptTunnelOpenResponseMessageSchema,
  WorkspaceScriptTunnelCloseResponseMessageSchema,
  LegacyListAvailableEditorsResponseMessageSchema,
  LegacyOpenInEditorResponseMessageSchema,
  ArchiveWorkspaceResponseMessageSchema,
  FetchAgentResponseMessageSchema,
  FetchAgentTimelineResponseMessageSchema,
  AgentTimelineListPromptsResponseMessageSchema,
  ProviderSubagentListResponseMessageSchema,
  ProviderSubagentTimelineResponseMessageSchema,
  ProviderSubagentUpdateMessageSchema,
  AgentBackgroundWorkListResponseMessageSchema,
  AgentBackgroundWorkStopResponseMessageSchema,
  AgentBackgroundWorkUpdateMessageSchema,
  AgentBackgroundWorkDetailResponseMessageSchema,
  AgentBackgroundWorkOutputSubscribeResponseMessageSchema,
  AgentBackgroundWorkOutputUnsubscribeResponseMessageSchema,
  AgentBackgroundWorkOutputMessageSchema,
  AgentBackgroundWorkActivitySubscribeResponseMessageSchema,
  AgentBackgroundWorkActivityUnsubscribeResponseMessageSchema,
  AgentBackgroundWorkActivityMessageSchema,
  AgentQueueSyncResponseMessageSchema,
  AgentQueueWithdrawResponseMessageSchema,
  AgentQueuePromoteResponseMessageSchema,
  AgentQueueUpdateMessageSchema,
  SetAgentTimelineSubscriptionResponseMessageSchema,
  SetProviderSubagentTimelineSubscriptionResponseMessageSchema,
  AgentAttentionRequiredMessageSchema,
  AgentForkContextResponseMessageSchema,
  AgentForkResponseMessageSchema,
  CancelAgentResponseMessageSchema,
  ForceStopAgentResponseMessageSchema,
  ClearAgentAttentionResponseMessageSchema,
  WorkspaceCreateResponseSchema,
  AgentCreateResponseSchema,
  WorkspaceCreationUpdateSchema,
  AgentCreationUpdateSchema,
  CreationSubscribeResponseSchema,
  WorkspaceClearAttentionResponseSchema,
  SendAgentMessageResponseMessageSchema,
  SetVoiceModeResponseMessageSchema,
  DaemonGetStatusResponseSchema,
  DaemonGetPairingOfferResponseSchema,
  PairingDeviceRegisterResponseSchema,
  PairingDeviceRequestedMessageSchema,
  PairingDeviceCompletedMessageSchema,
  PairingDeviceCancelledMessageSchema,
  PairingDeviceCancelResponseSchema,
  PairingDeviceRevokeResponseSchema,
  PairingDeviceListResponseSchema,
  HubManagementDaemonConnectResponseSchema,
  HubManagementDaemonGetStatusResponseSchema,
  HubManagementDaemonDisconnectResponseSchema,
  DiagnosticsResponseSchema,
  PluginCatalogGetResponseSchema,
  BuiltinPluginListResponseSchema,
  BuiltinPluginSetResponseSchema,
  BuiltinPluginChangedSchema,
  PluginListResponseSchema,
  PluginLogsGetResponseSchema,
  PluginDirectoryInstallResponseSchema,
  PluginDirectoryInspectResponseSchema,
  PluginReloadResponseSchema,
  PluginEnableResponseSchema,
  PluginDisableResponseSchema,
  PluginRemoveResponseSchema,
  PluginRpcSubscribeResponseSchema,
  PluginRpcEventSchema,
  PluginRpcClosedSchema,
  AgentTimelineAppendResponseSchema,
  PluginRpcInvokeResponseSchema,
  GetDaemonConfigResponseMessageSchema,
  SetDaemonConfigResponseMessageSchema,
  ReadProjectConfigResponseMessageSchema,
  WriteProjectConfigResponseMessageSchema,
  SetAgentModeResponseMessageSchema,
  SetAgentModelResponseMessageSchema,
  SwitchAgentProviderResponseMessageSchema,
  SetAgentThinkingResponseMessageSchema,
  SetAgentFeatureResponseMessageSchema,
  AgentDetachResponseMessageSchema,
  AgentRewindResponseMessageSchema,
  UpdateAgentResponseMessageSchema,
  ProjectRenameResponseSchema,
  ProjectIconSetResponseSchema,
  ProjectRemoveResponseSchema,
  WorkspaceTitleSetResponseSchema,
  AgentMetadataUpdateResponseSchema,
  WorkspaceMetadataUpdateResponseSchema,
  WorkspacePinSetResponseSchema,
  WorkspaceBaseBranchSetResponseSchema,
  WorkspaceRecoveryInspectResponseSchema,
  WorkspaceRecoveryRestoreResponseSchema,
  WorkspaceArchiveUndoResponseSchema,
  WaitForFinishResponseMessageSchema,
  AgentPermissionRequestMessageSchema,
  AgentPermissionResolvedMessageSchema,
  AgentDeletedMessageSchema,
  AgentArchivedMessageSchema,
  CloseItemsResponseSchema,
  CheckoutStatusResponseSchema,
  CheckoutStatusUpdateSchema,
  SubscribeCheckoutDiffResponseSchema,
  CheckoutDiffUpdateSchema,
  CheckoutCommitResponseSchema,
  CheckoutMergeResponseSchema,
  CheckoutMergeFromBaseResponseSchema,
  CheckoutPullResponseSchema,
  CheckoutPushResponseSchema,
  CheckoutRefreshResponseSchema,
  CheckoutPrCreateResponseSchema,
  CheckoutPrMergeResponseSchema,
  CheckoutForgeSetAutoMergeResponseSchema,
  CheckoutGithubSetAutoMergeResponseSchema,
  CheckoutCommitsListResponseSchema,
  CheckoutWorktreesListResponseSchema,
  CheckoutCommitFileDiffResponseSchema,
  CheckoutForgeGetCheckDetailsResponseSchema,
  CheckoutGithubGetCheckDetailsResponseSchema,
  CheckoutPrStatusResponseSchema,
  PullRequestTimelineResponseSchema,
  CheckoutSwitchBranchResponseSchema,
  CheckoutRenameBranchResponseSchema,
  StashSaveResponseSchema,
  StashPopResponseSchema,
  StashListResponseSchema,
  ValidateBranchResponseSchema,
  BranchSuggestionsResponseSchema,
  ForgeSearchResponseSchema,
  ForgeConnectionListResponseSchema,
  ForgeConnectionAddResponseSchema,
  ForgeConnectionRemoveResponseSchema,
  ForgeRepoListResponseSchema,
  ForgeChangeRequestListResponseSchema,
  ForgeChangeRequestFilesResponseSchema,
  ForgeBranchListResponseSchema,
  ForgeCommitListResponseSchema,
  ForgeCommitCompareResponseSchema,
  ForgeTreeListResponseSchema,
  ForgeFileGetResponseSchema,
  ForgeChangeRequestReviewResponseSchema,
  ForgeChangeRequestMergeResponseSchema,
  ForgePipelineListResponseSchema,
  ForgePipelineGetResponseSchema,
  ForgeJobLogResponseSchema,
  ForgePipelineRerunResponseSchema,
  ForgePipelineCancelResponseSchema,
  ForgeJobPlayResponseSchema,
  ForgeSetAutoMergeResponseSchema,
  ForgeArtifactListResponseSchema,
  ForgeArtifactDownloadResponseSchema,
  ForgeReleaseListResponseSchema,
  ForgeTagListResponseSchema,
  ForgeIssueListResponseSchema,
  ForgeIssueCreateResponseSchema,
  ForgeIssueCommentResponseSchema,
  ForgeIssueCloseResponseSchema,
  ForgeIssueGetResponseSchema,
  ForgeMemberListResponseSchema,
  ForgeMemberAddResponseSchema,
  ForgeMemberRemoveResponseSchema,
  AutorunStartResponseSchema,
  AutorunStopResponseSchema,
  AutorunGetResponseSchema,
  AutorunListResponseSchema,
  AutorunStreamSchema,
  SessionShareCreateResponseSchema,
  SessionShareStopResponseSchema,
  SessionShareKickResponseSchema,
  SessionShareRespondResponseSchema,
  SessionShareSetOptionsResponseSchema,
  SessionShareListResponseSchema,
  SessionShareStreamSchema,
  ForgeChangeRequestCreateResponseSchema,
  ForgeChangeRequestCloseResponseSchema,
  ForgeReleaseCreateResponseSchema,
  ForgeReleaseGetResponseSchema,
  ForgeCliStatusResponseSchema,
  ForgeCliInstallProgressSchema,
  ForgeCliInstallResponseSchema,
  ForgeConnectionLoginProgressSchema,
  ForgeConnectionLoginResponseSchema,
  ForgeConnectionLoginCancelResponseSchema,
  GitHubSearchResponseSchema,
  DirectorySuggestionsResponseSchema,
  JAgentDeskWorktreeListResponseSchema,
  JAgentDeskWorktreeArchiveResponseSchema,
  CreateJAgentDeskWorktreeResponseSchema,
  FileExplorerResponseSchema,
  FileSubscribeResponseSchema,
  FileUnsubscribeResponseSchema,
  FileWriteResponseSchema,
  FileUpdateSchema,
  ProjectIconResponseSchema,
  ProjectIconGetResponseSchema,
  FileDownloadTokenResponseSchema,
  FileUploadResponseSchema,
  ListProviderModelsResponseMessageSchema,
  ListProviderModesResponseMessageSchema,
  ListProviderFeaturesResponseMessageSchema,
  ProviderControlsListResponseMessageSchema,
  ListAvailableProvidersResponseSchema,
  GetProvidersSnapshotResponseMessageSchema,
  ProvidersSnapshotUpdateMessageSchema,
  RefreshProvidersSnapshotResponseMessageSchema,
  ProviderDiagnosticResponseMessageSchema,
  ProviderInstallationInspectResponseMessageSchema,
  ProviderInstallationCheckUpdatesResponseMessageSchema,
  ProviderInstallationUpdateResponseMessageSchema,
  ProviderInstallationUpdateSubscribeResponseMessageSchema,
  ProviderInstallationUpdateProgressMessageSchema,
  ProviderInstallationUpdateClearedMessageSchema,
  ProviderUsageListResponseMessageSchema,
  AgentLedgerGetResponseMessageSchema,
  AgentContinuityGetResponseMessageSchema,
  AgentContinuitySetResponseMessageSchema,
  AgentFailoverContinueResponseMessageSchema,
  AgentRolloverResponseMessageSchema,
  AgentLessonsCaptureResponseMessageSchema,
  UsageListReportsResponseMessageSchema,
  UsageListReportsUpdateMessageSchema,
  ListCommandsResponseSchema,
  ListTerminalsResponseSchema,
  TerminalsChangedSchema,
  CreateTerminalResponseSchema,
  RenameTerminalResponseSchema,
  SubscribeTerminalResponseSchema,
  KillTerminalResponseSchema,
  CaptureTerminalResponseSchema,
  TerminalStreamExitSchema,
  TerminalAttentionRequiredSchema,
  PluginNotificationMessageSchema,
  ChatCreateResponseSchema,
  ChatListResponseSchema,
  ChatInspectResponseSchema,
  ChatDeleteResponseSchema,
  ChatPostResponseSchema,
  ChatReadResponseSchema,
  ChatWaitResponseSchema,
  ScheduleCreateResponseSchema,
  ScheduleListResponseSchema,
  SpeechLocalModelsListResponseSchema,
  SpeechLocalModelsDownloadResponseSchema,
  SpeechLocalModelsDeleteResponseSchema,
  ScheduleInspectResponseSchema,
  ScheduleLogsResponseSchema,
  SchedulePauseResponseSchema,
  ScheduleResumeResponseSchema,
  ScheduleDeleteResponseSchema,
  ScheduleRunOnceResponseSchema,
  ScheduleUpdateResponseSchema,
  LoopRunResponseSchema,
  LoopListResponseSchema,
  LoopInspectResponseSchema,
  LoopLogsResponseSchema,
  LoopStopResponseSchema,
  ClusterContextsResponseSchema,
  ClusterImportResponseSchema,
  ClusterListResponseSchema,
  ClusterConnectResponseSchema,
  ClusterDisconnectResponseSchema,
  ClusterResourcesResponseSchema,
  ClusterGetResponseSchema,
  ClusterLogsResponseSchema,
  ClusterLogsSubscribeResponseSchema,
  ClusterLogsChunkSchema,
  ClusterLogsUnsubscribeResponseSchema,
  ClusterWriteResponseSchema,
  ClusterKindsResponseSchema,
  ClusterResourceListResponseSchema,
  ClusterRevealSecretResponseSchema,
  ClusterNodeOpResponseSchema,
  ClusterCronjobOpResponseSchema,
  ClusterMetricsResponseSchema,
  ClusterHelmListResponseSchema,
  ClusterHelmHistoryResponseSchema,
  ClusterHelmValuesResponseSchema,
  ClusterHelmRollbackResponseSchema,
  ClusterHelmUninstallResponseSchema,
  ClusterExecStartResponseSchema,
  ClusterExecDataSchema,
  ClusterExecCloseResponseSchema,
  ClusterPfStartResponseSchema,
  ClusterPfDataSchema,
  ClusterPfCloseResponseSchema,
  DaemonUpdateProgressMessageSchema,
  DaemonUpdateResponseSchema,
  ExportHostDataResponseMessageSchema,
  ImportHostDataResponseMessageSchema,
  // Upstream v0.7.2 response / notification additions
  AgentConfigApplyResponseMessageSchema,
  AgentTimelineReplacementMessageSchema,
  AgentTimelineSearchResponseMessageSchema,
  AgentSkillsGetStatusResponseSchema,
  AgentSkillsReconcileResponseSchema,
  AgentSkillsUninstallResponseSchema,
  AgentSkillsSaveSelectionResponseSchema,
  AgentSkillsImportLegacySelectionResponseSchema,
  CheckoutDiscardChangesResponseSchema,
  DaemonConfigReloadResponseSchema,
  DaemonAuthPasswordSetResponseSchema,
  FileEntryCreateResponseSchema,
  FileEntryRenameResponseSchema,
  FileEntryDuplicateResponseSchema,
  FileEntryDeleteResponseSchema,
  HubManagementDaemonPermissionsUpdateResponseSchema,
  PluginSourceInstallResponseSchema,
  PluginSourceStatusResponseSchema,
  PluginSourceUpdateResponseSchema,
  PluginUpdatePreviewResponseSchema,
  PluginUpdateApplyResponseSchema,
  PushUnregisterResponseSchema,
  WorkspaceLabelListResponseSchema,
  WorkspaceLabelUpdateSchema,
  WorkspaceLabelAssignmentSetResponseSchema,
  WorkspaceLabelUpdateResponseSchema,
  WorkspaceLabelDeleteResponseSchema,
  WorkspaceLabelDeleteInspectResponseSchema,
] as const;

const SessionOutboundPluginOptions = [
  ...HostTsnetResponseSchemas,
  TunnelProvidersListResponseSchema,
  TunnelExposuresListResponseSchema,
  TunnelExposureChangedSchema,
  TunnelExposureOpenResponseSchema,
  TunnelExposureCloseResponseSchema,
  ...SentryResponseSchemas,
  ...SentryPushSchemas,
  ...McpManagerResponseSchemas,
  ...McpManagerPushSchemas,
  ...SpecModeResponseSchemas,
  ...DatabaseResponseSchemas,
  ...ArgoCdResponseSchemas,
  ...ArgoCdPushSchemas,
  ...SignozResponseSchemas,
  ...SignozPushSchemas,
  ...RemoteDevicesResponseSchemas,
  ...RemoteDevicesPushSchemas,
  ...BotsResponseSchemas,
  ...BotsPushSchemas,
  ...JiraResponseSchemas,
  ...JiraPushSchemas,
  ...SshResponseSchemas,
  ...SshPushSchemas,
  ...RemoteExecResponseSchemas,
  ...RemoteExecPushSchemas,
  ...CustomProvidersResponseSchemas,
  ...SideloadResponseSchemas,
  ...SideloadPushSchemas,
  ...SftpOutboundSchemas,
  ...ForwardingOutboundSchemas,
  ...SnippetsOutboundSchemas,
  ...LogsImportOutboundSchemas,
  ...SshEnvironmentOutboundSchemas,
  ...SshRemoteDockerOutboundSchemas,
  ...SshRemoteDbOutboundSchemas,
  ...SshRemoteK8sOutboundSchemas,
  ...DockerResponseSchemas,
  ...DockerPushSchemas,
  ...SimulatorResponseSchemas,
  ...SimulatorPushSchemas,
  ...ProxyResponseSchemas,
  ...ProxyPushSchemas,
  ...AgentDetachedResponseSchemas,
  DaemonClientsListResponseSchema,
  DaemonClientsChangedSchema,
] as const;

type SessionOutboundOptions = [
  ...typeof SessionOutboundCoreOptions,
  ...typeof SessionOutboundPluginOptions,
];

export const SessionOutboundMessageSchema: z.ZodDiscriminatedUnion<SessionOutboundOptions, "type"> =
  z.discriminatedUnion("type", [...SessionOutboundCoreOptions, ...SessionOutboundPluginOptions]);

export type SessionOutboundMessage = z.infer<typeof SessionOutboundMessageSchema>;

// Type exports for individual message types
export type ActivityLogMessage = z.infer<typeof ActivityLogMessageSchema>;

export type AssistantChunkMessage = z.infer<typeof AssistantChunkMessageSchema>;

export type AudioOutputMessage = z.infer<typeof AudioOutputMessageSchema>;

export type TranscriptionResultMessage = z.infer<typeof TranscriptionResultMessageSchema>;

export type StatusMessage = z.infer<typeof StatusMessageSchema>;

export type ServerCapabilityState = z.infer<typeof ServerCapabilityStateSchema>;

export type ServerVoiceCapabilities = z.infer<typeof ServerVoiceCapabilitiesSchema>;

export type ServerCapabilities = z.infer<typeof ServerCapabilitiesSchema>;

export type ServerInfoStatusPayload = z.infer<typeof ServerInfoStatusPayloadSchema>;

export type RpcErrorMessage = z.infer<typeof RpcErrorMessageSchema>;

export type ArtifactMessage = z.infer<typeof ArtifactMessageSchema>;

export type AgentUpdateMessage = z.infer<typeof AgentUpdateMessageSchema>;

export type WorkspaceSetupProgressMessage = z.infer<typeof WorkspaceSetupProgressMessageSchema>;

export type WorkspaceSetupSnapshot = z.infer<typeof WorkspaceSetupSnapshotSchema>;

export type WorkspaceSetupStatusResponseMessage = z.infer<
  typeof WorkspaceSetupStatusResponseMessageSchema
>;

export type AgentStreamMessage = z.infer<typeof AgentStreamMessageSchema>;

export type AgentStatusMessage = z.infer<typeof AgentStatusMessageSchema>;

export type ProjectCheckoutLitePayload = z.infer<typeof ProjectCheckoutLitePayloadSchema>;

export type ProjectPlacementPayload = z.infer<typeof ProjectPlacementPayloadSchema>;

export type WorkspaceStateBucket = z.infer<typeof WorkspaceStateBucketSchema>;

export type WorkspaceDescriptorPayload = z.infer<typeof WorkspaceDescriptorPayloadSchema>;

export type WorkspaceProjectDescriptorPayload = z.infer<
  typeof WorkspaceProjectDescriptorPayloadSchema
>;

export type ProjectListResponseMessage = z.infer<typeof ProjectListResponseMessageSchema>;

export type WorkspaceScriptLifecycle = z.infer<typeof WorkspaceScriptLifecycleSchema>;

export type WorkspaceScriptHealth = z.infer<typeof WorkspaceScriptHealthSchema>;

export type WorkspaceScriptPayload = z.infer<typeof WorkspaceScriptPayloadSchema>;

export type FetchAgentsResponseMessage = z.infer<typeof FetchAgentsResponseMessageSchema>;

export type FetchAgentHistoryResponseMessage = z.infer<
  typeof FetchAgentHistoryResponseMessageSchema
>;

export type FetchRecentProviderSessionsResponseMessage = z.infer<
  typeof FetchRecentProviderSessionsResponseMessageSchema
>;

export type FetchWorkspacesResponseMessage = z.infer<typeof FetchWorkspacesResponseMessageSchema>;

export type ProjectAddResponse = z.infer<typeof ProjectAddResponseSchema>;

export type ProjectCreateDirectoryResponse = z.infer<typeof ProjectCreateDirectoryResponseSchema>;

export type ScriptStatusUpdateMessage = z.infer<typeof ScriptStatusUpdateMessageSchema>;

export type OpenProjectResponseMessage = z.infer<typeof OpenProjectResponseMessageSchema>;

export type WorkspaceGithubSearchRepositoriesResponse = z.infer<
  typeof WorkspaceGithubSearchRepositoriesResponseSchema
>;

export type GithubRepository = z.infer<typeof GithubRepositorySchema>;

export type ProjectGithubCloneResponse = z.infer<typeof ProjectGithubCloneResponseSchema>;

export type StartWorkspaceScriptResponseMessage = z.infer<
  typeof StartWorkspaceScriptResponseMessageSchema
>;

export type WorkspaceScriptListRequest = z.infer<typeof WorkspaceScriptListRequestSchema>;

export type WorkspaceScriptStartRequest = z.infer<typeof WorkspaceScriptStartRequestSchema>;

export type WorkspaceScriptStopRequest = z.infer<typeof WorkspaceScriptStopRequestSchema>;

export type WorkspaceScriptListResponseMessage = z.infer<
  typeof WorkspaceScriptListResponseMessageSchema
>;

export type WorkspaceScriptStartResponseMessage = z.infer<
  typeof WorkspaceScriptStartResponseMessageSchema
>;

export type WorkspaceScriptStopResponseMessage = z.infer<
  typeof WorkspaceScriptStopResponseMessageSchema
>;

export type LegacyListAvailableEditorsResponseMessage = z.infer<
  typeof LegacyListAvailableEditorsResponseMessageSchema
>;

export type LegacyOpenInEditorResponseMessage = z.infer<
  typeof LegacyOpenInEditorResponseMessageSchema
>;

export type ArchiveWorkspaceResponseMessage = z.infer<typeof ArchiveWorkspaceResponseMessageSchema>;

export type FetchAgentResponseMessage = z.infer<typeof FetchAgentResponseMessageSchema>;

export type FetchAgentTimelineResponseMessage = z.infer<
  typeof FetchAgentTimelineResponseMessageSchema
>;

export type AgentTimelineListPromptsResponseMessage = z.infer<
  typeof AgentTimelineListPromptsResponseMessageSchema
>;

export type AgentForkContextResponseMessage = z.infer<typeof AgentForkContextResponseMessageSchema>;

export type CancelAgentResponseMessage = z.infer<typeof CancelAgentResponseMessageSchema>;

export type SendAgentMessageResponseMessage = z.infer<typeof SendAgentMessageResponseMessageSchema>;

export type SetVoiceModeResponseMessage = z.infer<typeof SetVoiceModeResponseMessageSchema>;

export type SetAgentModeResponseMessage = z.infer<typeof SetAgentModeResponseMessageSchema>;

export type SetAgentModelResponseMessage = z.infer<typeof SetAgentModelResponseMessageSchema>;

export type SwitchAgentProviderResponseMessage = z.infer<
  typeof SwitchAgentProviderResponseMessageSchema
>;

export type SetAgentThinkingResponseMessage = z.infer<typeof SetAgentThinkingResponseMessageSchema>;

export type SetAgentFeatureResponseMessage = z.infer<typeof SetAgentFeatureResponseMessageSchema>;

export type AgentDetachResponseMessage = z.infer<typeof AgentDetachResponseMessageSchema>;

export type AgentRewindResponseMessage = z.infer<typeof AgentRewindResponseMessageSchema>;

export type UpdateAgentResponseMessage = z.infer<typeof UpdateAgentResponseMessageSchema>;

export type ProjectRenameResponse = z.infer<typeof ProjectRenameResponseSchema>;

export type ProjectIconSetResponse = z.infer<typeof ProjectIconSetResponseSchema>;

export type ProjectRemoveResponse = z.infer<typeof ProjectRemoveResponseSchema>;

export type WorkspaceTitleSetResponse = z.infer<typeof WorkspaceTitleSetResponseSchema>;

export type WorkspaceTitleSetResponsePayload = z.infer<
  typeof WorkspaceTitleSetResponsePayloadSchema
>;

export type WorkspacePinSetResponse = z.infer<typeof WorkspacePinSetResponseSchema>;

export type WorkspacePinSetResponsePayload = z.infer<typeof WorkspacePinSetResponsePayloadSchema>;

export type WorkspaceRecoveryState = z.infer<typeof WorkspaceRecoveryStateSchema>;

export type WorkspaceRecoveryInspectResponse = z.infer<
  typeof WorkspaceRecoveryInspectResponseSchema
>;

export type WorkspaceRecoveryRestoreResponse = z.infer<
  typeof WorkspaceRecoveryRestoreResponseSchema
>;

export type WorkspaceArchiveUndoResponse = z.infer<typeof WorkspaceArchiveUndoResponseSchema>;

export type WorkspaceCreateRequest = z.infer<typeof WorkspaceCreateRequestSchema>;

export type WorkspaceCreateResponse = z.infer<typeof WorkspaceCreateResponseSchema>;

export type ProjectRenameResponsePayload = z.infer<typeof ProjectRenameResponsePayloadSchema>;

export type ProjectRemoveResponsePayload = z.infer<typeof ProjectRemoveResponsePayloadSchema>;

export type WaitForFinishResponseMessage = z.infer<typeof WaitForFinishResponseMessageSchema>;

export type AgentPermissionRequestMessage = z.infer<typeof AgentPermissionRequestMessageSchema>;

export type AgentPermissionResolvedMessage = z.infer<typeof AgentPermissionResolvedMessageSchema>;

export type AgentDeletedMessage = z.infer<typeof AgentDeletedMessageSchema>;

export type ListProviderModelsResponseMessage = z.infer<
  typeof ListProviderModelsResponseMessageSchema
>;

export type ListProviderModesResponseMessage = z.infer<
  typeof ListProviderModesResponseMessageSchema
>;

export type ListProviderFeaturesResponseMessage = z.infer<
  typeof ListProviderFeaturesResponseMessageSchema
>;

export type ListAvailableProvidersResponse = z.infer<typeof ListAvailableProvidersResponseSchema>;

export type DaemonGetStatusResponse = z.infer<typeof DaemonGetStatusResponseSchema>;

export type DaemonGetPairingOfferResponse = z.infer<typeof DaemonGetPairingOfferResponseSchema>;

export type PairingDeviceRegisterRequest = z.infer<typeof PairingDeviceRegisterRequestSchema>;

export type PairingDeviceRegisterResponse = z.infer<typeof PairingDeviceRegisterResponseSchema>;

export type PairingDeviceCancelRequest = z.infer<typeof PairingDeviceCancelRequestSchema>;

export type PairingDeviceCancelResponse = z.infer<typeof PairingDeviceCancelResponseSchema>;

export type PairingDeviceCancelledMessage = z.infer<typeof PairingDeviceCancelledMessageSchema>;

export type PairingDeviceRevokeRequest = z.infer<typeof PairingDeviceRevokeRequestSchema>;

export type PairingDeviceRevokeResponse = z.infer<typeof PairingDeviceRevokeResponseSchema>;

export type PairingDeviceListRequest = z.infer<typeof PairingDeviceListRequestSchema>;

export type PairingDeviceListResponse = z.infer<typeof PairingDeviceListResponseSchema>;

export type DiagnosticsResponse = z.infer<typeof DiagnosticsResponseSchema>;

export type GetProvidersSnapshotResponseMessage = z.infer<
  typeof GetProvidersSnapshotResponseMessageSchema
>;

export type ProvidersSnapshotUpdateMessage = z.infer<typeof ProvidersSnapshotUpdateMessageSchema>;

export type RefreshProvidersSnapshotResponseMessage = z.infer<
  typeof RefreshProvidersSnapshotResponseMessageSchema
>;

export type ProviderDiagnosticResponseMessage = z.infer<
  typeof ProviderDiagnosticResponseMessageSchema
>;

export type ProviderInstallation = z.infer<typeof ProviderInstallationSchema>;

export type ProviderInstallationInspection = z.infer<typeof ProviderInstallationInspectionSchema>;

export type ProviderInstallationInspectResponseMessage = z.infer<
  typeof ProviderInstallationInspectResponseMessageSchema
>;

export type ProviderInstallationUpdateCheck = z.infer<typeof ProviderInstallationUpdateCheckSchema>;

export type ProviderInstallationCheckUpdatesResponseMessage = z.infer<
  typeof ProviderInstallationCheckUpdatesResponseMessageSchema
>;

export type ProviderInstallationUpdateOutput = z.infer<
  typeof ProviderInstallationUpdateOutputSchema
>;

export type ProviderInstallationUpdateOperation = z.infer<
  typeof ProviderInstallationUpdateOperationSchema
>;

export type ProviderInstallationUpdate = z.infer<typeof ProviderInstallationUpdateSchema>;

export type ProviderInstallationUpdateProgress = Omit<
  z.infer<typeof ProviderInstallationUpdateProgressMessageSchema>["payload"],
  "subscriptionId"
>;

export type ProviderInstallationUpdateCleared = Omit<
  z.infer<typeof ProviderInstallationUpdateClearedMessageSchema>["payload"],
  "subscriptionId"
>;

export type ProviderUsageTone = z.infer<typeof ProviderUsageToneSchema>;

export type UsageProblem = z.infer<typeof UsageProblemSchema>;

export type UsageReport = z.infer<typeof UsageReportSchema>;

export type UsageReportEntry = z.infer<typeof UsageReportEntrySchema>;

export type UsageListReportsResponseMessage = z.infer<typeof UsageListReportsResponseMessageSchema>;

export type ProviderUsageStatus = z.infer<typeof ProviderUsageStatusSchema>;

export type ProviderUsage = z.infer<typeof ProviderUsageSchema>;

export type ProviderUsageWindow = z.infer<typeof ProviderUsageWindowSchema>;

export type ProviderUsageBalance = z.infer<typeof ProviderUsageBalanceSchema>;

export type ProviderUsageDetail = z.infer<typeof ProviderUsageDetailSchema>;

export type SessionLedger = z.infer<typeof SessionLedgerSchema>;
export type ProviderModelRef = z.infer<typeof ProviderModelRefSchema>;
export type AgentFailoverConfig = z.infer<typeof AgentFailoverConfigSchema>;
export type AgentAutoRolloverConfig = z.infer<typeof AgentAutoRolloverConfigSchema>;
export type CrossProviderChildrenConfig = z.infer<typeof CrossProviderChildrenConfigSchema>;
export type AgentContinuityGetPayload = z.infer<
  typeof AgentContinuityGetResponseMessageSchema
>["payload"];
export type SessionLedgerHandoff = z.infer<typeof SessionLedgerHandoffSchema>;
export type SessionLedgerCompaction = z.infer<typeof SessionLedgerCompactionSchema>;
export type SessionLedgerRegrounding = z.infer<typeof SessionLedgerRegroundingSchema>;
export type AgentLedgerGetPayload = z.infer<typeof AgentLedgerGetResponseMessageSchema>["payload"];

export type ProviderUsageListResponseMessage = z.infer<
  typeof ProviderUsageListResponseMessageSchema
>;

export type ChatCreateResponse = z.infer<typeof ChatCreateResponseSchema>;

export type ChatListResponse = z.infer<typeof ChatListResponseSchema>;

export type ChatInspectResponse = z.infer<typeof ChatInspectResponseSchema>;

export type ChatDeleteResponse = z.infer<typeof ChatDeleteResponseSchema>;

export type ChatPostResponse = z.infer<typeof ChatPostResponseSchema>;

export type ChatReadResponse = z.infer<typeof ChatReadResponseSchema>;

export type ChatWaitResponse = z.infer<typeof ChatWaitResponseSchema>;

export type ScheduleCreateResponse = z.infer<typeof ScheduleCreateResponseSchema>;

export type ScheduleListResponse = z.infer<typeof ScheduleListResponseSchema>;

export type ScheduleInspectResponse = z.infer<typeof ScheduleInspectResponseSchema>;

export type ScheduleLogsResponse = z.infer<typeof ScheduleLogsResponseSchema>;

export type SchedulePauseResponse = z.infer<typeof SchedulePauseResponseSchema>;

export type ScheduleResumeResponse = z.infer<typeof ScheduleResumeResponseSchema>;

export type ScheduleDeleteResponse = z.infer<typeof ScheduleDeleteResponseSchema>;

export type ScheduleRunOnceResponse = z.infer<typeof ScheduleRunOnceResponseSchema>;

export type ScheduleUpdateResponse = z.infer<typeof ScheduleUpdateResponseSchema>;

export type LoopRunResponse = z.infer<typeof LoopRunResponseSchema>;

export type LoopListResponse = z.infer<typeof LoopListResponseSchema>;

export type LoopInspectResponse = z.infer<typeof LoopInspectResponseSchema>;

export type LoopLogsResponse = z.infer<typeof LoopLogsResponseSchema>;

export type LoopStopResponse = z.infer<typeof LoopStopResponseSchema>;

// Type exports for payload types
export type ActivityLogPayload = z.infer<typeof ActivityLogPayloadSchema>;

// Type exports for inbound message types
export type VoiceAudioChunkMessage = z.infer<typeof VoiceAudioChunkMessageSchema>;

export type FetchAgentsRequestMessage = z.infer<typeof FetchAgentsRequestMessageSchema>;

export type FetchAgentHistoryRequestMessage = z.infer<typeof FetchAgentHistoryRequestMessageSchema>;

export type FetchRecentProviderSessionsRequestMessage = z.infer<
  typeof FetchRecentProviderSessionsRequestMessageSchema
>;

export type FetchWorkspacesRequestMessage = z.infer<typeof FetchWorkspacesRequestMessageSchema>;

export type ProjectListRequestMessage = z.infer<typeof ProjectListRequestMessageSchema>;

export type ProjectSuggestionsRequest = z.infer<typeof ProjectSuggestionsRequestSchema>;

export type ProjectSuggestion = z.infer<typeof ProjectSuggestionSchema>;

export type ProjectSuggestionsResponse = z.infer<typeof ProjectSuggestionsResponseSchema>;

export type FetchAgentRequestMessage = z.infer<typeof FetchAgentRequestMessageSchema>;

export type AgentForkContextRequestMessage = z.infer<typeof AgentForkContextRequestMessageSchema>;

export type SendAgentMessageRequest = z.infer<typeof SendAgentMessageRequestSchema>;

export type WaitForFinishRequest = z.infer<typeof WaitForFinishRequestSchema>;

export type DictationStreamStartMessage = z.infer<typeof DictationStreamStartMessageSchema>;

export type DictationStreamChunkMessage = z.infer<typeof DictationStreamChunkMessageSchema>;

export type DictationStreamFinishMessage = z.infer<typeof DictationStreamFinishMessageSchema>;

export type DictationStreamCancelMessage = z.infer<typeof DictationStreamCancelMessageSchema>;

export type CreateAgentRequestMessage = z.infer<typeof CreateAgentRequestMessageSchema>;

export type AgentAttachment = z.infer<typeof AgentAttachmentSchema>;

export type ForgeChangeRequestAttachment = z.infer<typeof ForgeChangeRequestAttachmentSchema>;

export type ForgeIssueAttachment = z.infer<typeof ForgeIssueAttachmentSchema>;

export type UploadedFileAttachment = z.infer<typeof UploadedFileAttachmentSchema>;
export type UploadedImage = z.infer<typeof UploadedImageSchema>;
export type FirstAgentContext = z.infer<typeof FirstAgentContextSchema>;

export type ReviewAttachment = z.infer<typeof ReviewAttachmentSchema>;

export type ListProviderModelsRequestMessage = z.infer<
  typeof ListProviderModelsRequestMessageSchema
>;

export type ListProviderModesRequestMessage = z.infer<typeof ListProviderModesRequestMessageSchema>;

export type ProviderControlsListRequestMessage = z.infer<
  typeof ProviderControlsListRequestMessageSchema
>;

export type ProviderControlsListResponseMessage = z.infer<
  typeof ProviderControlsListResponseMessageSchema
>;

export type ListProviderFeaturesRequestMessage = z.infer<
  typeof ListProviderFeaturesRequestMessageSchema
>;

export type ListAvailableProvidersRequestMessage = z.infer<
  typeof ListAvailableProvidersRequestMessageSchema
>;

export type GetProvidersSnapshotRequestMessage = z.infer<
  typeof GetProvidersSnapshotRequestMessageSchema
>;

export type RefreshProvidersSnapshotRequestMessage = z.infer<
  typeof RefreshProvidersSnapshotRequestMessageSchema
>;

export type ProviderDiagnosticRequestMessage = z.infer<
  typeof ProviderDiagnosticRequestMessageSchema
>;

export type ChatCreateRequest = z.infer<typeof ChatCreateRequestSchema>;

export type ChatListRequest = z.infer<typeof ChatListRequestSchema>;

export type ChatInspectRequest = z.infer<typeof ChatInspectRequestSchema>;

export type ChatDeleteRequest = z.infer<typeof ChatDeleteRequestSchema>;

export type ChatPostRequest = z.infer<typeof ChatPostRequestSchema>;

export type ChatReadRequest = z.infer<typeof ChatReadRequestSchema>;

export type ChatWaitRequest = z.infer<typeof ChatWaitRequestSchema>;

export type ScheduleCreateRequest = z.infer<typeof ScheduleCreateRequestSchema>;

export type ScheduleListRequest = z.infer<typeof ScheduleListRequestSchema>;

export type ScheduleInspectRequest = z.infer<typeof ScheduleInspectRequestSchema>;

export type ScheduleLogsRequest = z.infer<typeof ScheduleLogsRequestSchema>;

export type SchedulePauseRequest = z.infer<typeof SchedulePauseRequestSchema>;

export type ScheduleResumeRequest = z.infer<typeof ScheduleResumeRequestSchema>;

export type ScheduleDeleteRequest = z.infer<typeof ScheduleDeleteRequestSchema>;

export type ScheduleRunOnceRequest = z.infer<typeof ScheduleRunOnceRequestSchema>;

export type ScheduleUpdateRequest = z.infer<typeof ScheduleUpdateRequestSchema>;

export type LoopRunRequest = z.infer<typeof LoopRunRequestSchema>;

export type LoopListRequest = z.infer<typeof LoopListRequestSchema>;

export type LoopInspectRequest = z.infer<typeof LoopInspectRequestSchema>;

export type LoopLogsRequest = z.infer<typeof LoopLogsRequestSchema>;

export type LoopStopRequest = z.infer<typeof LoopStopRequestSchema>;

export type ResumeAgentRequestMessage = z.infer<typeof ResumeAgentRequestMessageSchema>;

export type DeleteAgentRequestMessage = z.infer<typeof DeleteAgentRequestMessageSchema>;

export type UpdateAgentRequestMessage = z.infer<typeof UpdateAgentRequestMessageSchema>;

export type ProjectIconSource = z.infer<typeof ProjectIconSourceSchema>;

export type ProjectRenameRequest = z.infer<typeof ProjectRenameRequestSchema>;

export type ProjectIconSetRequest = z.infer<typeof ProjectIconSetRequestSchema>;

export type ProjectRemoveRequest = z.infer<typeof ProjectRemoveRequestSchema>;

export type WorkspaceTitleSetRequest = z.infer<typeof WorkspaceTitleSetRequestSchema>;

export type WorkspacePinSetRequest = z.infer<typeof WorkspacePinSetRequestSchema>;

export type AgentMetadataUpdateRequest = z.infer<typeof AgentMetadataUpdateRequestSchema>;

export type WorkspaceMetadataUpdateRequest = z.infer<typeof WorkspaceMetadataUpdateRequestSchema>;

export type AgentMetadataUpdateResponse = z.infer<typeof AgentMetadataUpdateResponseSchema>;

export type WorkspaceMetadataUpdateResponse = z.infer<typeof WorkspaceMetadataUpdateResponseSchema>;

export type WorkspaceBaseBranchSetRequest = z.infer<typeof WorkspaceBaseBranchSetRequestSchema>;

export type WorkspaceRecoveryInspectRequest = z.infer<typeof WorkspaceRecoveryInspectRequestSchema>;

export type WorkspaceRecoveryRestoreRequest = z.infer<typeof WorkspaceRecoveryRestoreRequestSchema>;

export type WorkspaceArchiveUndoRequest = z.infer<typeof WorkspaceArchiveUndoRequestSchema>;

export type SetAgentModeRequestMessage = z.infer<typeof SetAgentModeRequestMessageSchema>;

export type SetAgentModelRequestMessage = z.infer<typeof SetAgentModelRequestMessageSchema>;

export type SwitchAgentProviderRequestMessage = z.infer<
  typeof SwitchAgentProviderRequestMessageSchema
>;

export type SetAgentThinkingRequestMessage = z.infer<typeof SetAgentThinkingRequestMessageSchema>;

export type SetAgentFeatureRequestMessage = z.infer<typeof SetAgentFeatureRequestMessageSchema>;

export type AgentDetachRequestMessage = z.infer<typeof AgentDetachRequestMessageSchema>;

export type AgentPermissionResponseMessage = z.infer<typeof AgentPermissionResponseMessageSchema>;

export type CheckoutStatusRequest = z.infer<typeof CheckoutStatusRequestSchema>;

export type CheckoutStatusResponse = z.infer<typeof CheckoutStatusResponseSchema>;

export type CheckoutStatusUpdate = z.infer<typeof CheckoutStatusUpdateSchema>;

export type SubscribeCheckoutDiffRequest = z.infer<typeof SubscribeCheckoutDiffRequestSchema>;

export type UnsubscribeCheckoutDiffRequest = z.infer<typeof UnsubscribeCheckoutDiffRequestSchema>;

export type SubscribeCheckoutDiffResponse = z.infer<typeof SubscribeCheckoutDiffResponseSchema>;

export type CheckoutDiffUpdate = z.infer<typeof CheckoutDiffUpdateSchema>;

export type CheckoutCommitRequest = z.infer<typeof CheckoutCommitRequestSchema>;

export type CheckoutCommitResponse = z.infer<typeof CheckoutCommitResponseSchema>;

export type CheckoutMergeRequest = z.infer<typeof CheckoutMergeRequestSchema>;

export type CheckoutMergeResponse = z.infer<typeof CheckoutMergeResponseSchema>;

export type CheckoutMergeFromBaseRequest = z.infer<typeof CheckoutMergeFromBaseRequestSchema>;

export type CheckoutMergeFromBaseResponse = z.infer<typeof CheckoutMergeFromBaseResponseSchema>;

export type CheckoutPullRequest = z.infer<typeof CheckoutPullRequestSchema>;

export type CheckoutPullResponse = z.infer<typeof CheckoutPullResponseSchema>;

export type CheckoutPushRequest = z.infer<typeof CheckoutPushRequestSchema>;

export type CheckoutPushResponse = z.infer<typeof CheckoutPushResponseSchema>;

export type CheckoutRefreshRequest = z.infer<typeof CheckoutRefreshRequestSchema>;

export type CheckoutRefreshResponse = z.infer<typeof CheckoutRefreshResponseSchema>;

export type CheckoutCommitFile = z.infer<typeof CheckoutCommitFileSchema>;

export type CheckoutCommit = z.infer<typeof CheckoutCommitSchema>;

export type CheckoutCommitsListRequest = z.infer<typeof CheckoutCommitsListRequestSchema>;

export type CheckoutCommitsListResponse = z.infer<typeof CheckoutCommitsListResponseSchema>;

export type CheckoutWorktree = z.infer<typeof CheckoutWorktreeSchema>;

export type CheckoutWorktreesListRequest = z.infer<typeof CheckoutWorktreesListRequestSchema>;

export type CheckoutWorktreesListResponse = z.infer<typeof CheckoutWorktreesListResponseSchema>;

export type CheckoutCommitFileDiffRequest = z.infer<typeof CheckoutCommitFileDiffRequestSchema>;

export type CheckoutCommitFileDiffResponse = z.infer<typeof CheckoutCommitFileDiffResponseSchema>;

export type ParsedDiffFile = z.infer<typeof ParsedDiffFileSchema>;

export type CheckoutPrCreateRequest = z.infer<typeof CheckoutPrCreateRequestSchema>;

export type CheckoutPrCreateResponse = z.infer<typeof CheckoutPrCreateResponseSchema>;

export type CheckoutPrMergeRequest = z.infer<typeof CheckoutPrMergeRequestSchema>;

export type CheckoutPrMergeResponse = z.infer<typeof CheckoutPrMergeResponseSchema>;

export type CheckoutPrMergeMethod = z.infer<typeof CheckoutPrMergeRequestSchema>["mergeMethod"];

export type CheckoutForgeSetAutoMergeRequest = z.infer<
  typeof CheckoutForgeSetAutoMergeRequestSchema
>;

export type CheckoutForgeSetAutoMergeResponse = z.infer<
  typeof CheckoutForgeSetAutoMergeResponseSchema
>;

export type CheckoutGithubSetAutoMergeRequest = z.infer<
  typeof CheckoutGithubSetAutoMergeRequestSchema
>;

export type CheckoutGithubSetAutoMergeResponse = z.infer<
  typeof CheckoutGithubSetAutoMergeResponseSchema
>;

export type CheckoutForgeGetCheckDetailsRequest = z.infer<
  typeof CheckoutForgeGetCheckDetailsRequestSchema
>;

export type CheckoutGithubGetCheckDetailsRequest = z.infer<
  typeof CheckoutGithubGetCheckDetailsRequestSchema
>;

export type CheckoutCheckDetails = z.infer<typeof CheckoutCheckDetailsSchema>;

export type CheckoutGithubCheckDetails = z.infer<typeof CheckoutGithubCheckDetailsSchema>;

export type CheckoutPipeline = z.infer<typeof CheckoutPipelineSchema>;

export type CheckoutPipelineStage = z.infer<typeof CheckoutPipelineStageSchema>;

export type CheckoutPipelineJob = z.infer<typeof CheckoutPipelineJobSchema>;

export type CheckoutForgeGetCheckDetailsResponse = z.infer<
  typeof CheckoutForgeGetCheckDetailsResponseSchema
>;

export type CheckoutGithubGetCheckDetailsResponse = z.infer<
  typeof CheckoutGithubGetCheckDetailsResponseSchema
>;

export type PullRequestMergeable = z.infer<typeof CheckoutPrStatusSchema>["mergeable"];

export type CheckoutPrStatusRequest = z.infer<typeof CheckoutPrStatusRequestSchema>;

export type CheckoutPrStatusResponse = z.infer<typeof CheckoutPrStatusResponseSchema>;

export type PullRequestTimelineRequest = z.infer<typeof PullRequestTimelineRequestSchema>;

export type PullRequestTimelineItem = z.infer<typeof PullRequestTimelineItemSchema>;

export type PullRequestTimelineResponse = z.infer<typeof PullRequestTimelineResponseSchema>;

export type CheckoutSwitchBranchRequest = z.infer<typeof CheckoutSwitchBranchRequestSchema>;

export type CheckoutSwitchBranchResponse = z.infer<typeof CheckoutSwitchBranchResponseSchema>;

export type CheckoutRenameBranchRequest = z.infer<typeof CheckoutRenameBranchRequestSchema>;

export type CheckoutRenameBranchResponse = z.infer<typeof CheckoutRenameBranchResponseSchema>;

export type StashSaveRequest = z.infer<typeof StashSaveRequestSchema>;

export type StashSaveResponse = z.infer<typeof StashSaveResponseSchema>;

export type StashPopRequest = z.infer<typeof StashPopRequestSchema>;

export type StashPopResponse = z.infer<typeof StashPopResponseSchema>;

export type StashListRequest = z.infer<typeof StashListRequestSchema>;

export type StashListResponse = z.infer<typeof StashListResponseSchema>;

export type StashEntry = z.infer<typeof StashEntrySchema>;

export type ValidateBranchRequest = z.infer<typeof ValidateBranchRequestSchema>;

export type ValidateBranchResponse = z.infer<typeof ValidateBranchResponseSchema>;

export type BranchSuggestionsRequest = z.infer<typeof BranchSuggestionsRequestSchema>;

export type BranchSuggestionsResponse = z.infer<typeof BranchSuggestionsResponseSchema>;

export type ForgeSearchItem = z.infer<typeof ForgeSearchItemSchema>;

export type ForgeSearchKind = "issue" | "change_request";

export type ForgeSearchRequest = z.infer<typeof ForgeSearchRequestSchema>;

export type ForgeSearchResponse = z.infer<typeof ForgeSearchResponseSchema>;

// Forge Hub (spec 19) — Milestone A types
export type ForgeConnection = z.infer<typeof ForgeConnectionSchema>;

export type ForgeRepo = z.infer<typeof ForgeRepoSchema>;

export type ForgeRepoRef = z.infer<typeof ForgeRepoRefSchema>;

export type ForgeChangeRequestSummary = z.infer<typeof ForgeChangeRequestSummarySchema>;

export type ForgeChangeRequestFile = z.infer<typeof ForgeChangeRequestFileSchema>;

export type ForgeConnectionListRequest = z.infer<typeof ForgeConnectionListRequestSchema>;

export type ForgeConnectionListResponse = z.infer<typeof ForgeConnectionListResponseSchema>;

export type ForgeConnectionAddRequest = z.infer<typeof ForgeConnectionAddRequestSchema>;

export type ForgeConnectionAddResponse = z.infer<typeof ForgeConnectionAddResponseSchema>;

export type ForgeConnectionRemoveRequest = z.infer<typeof ForgeConnectionRemoveRequestSchema>;

export type ForgeConnectionRemoveResponse = z.infer<typeof ForgeConnectionRemoveResponseSchema>;

export type ForgeRepoListRequest = z.infer<typeof ForgeRepoListRequestSchema>;

export type ForgeRepoListResponse = z.infer<typeof ForgeRepoListResponseSchema>;

export type ForgeChangeRequestListRequest = z.infer<typeof ForgeChangeRequestListRequestSchema>;

export type ForgeChangeRequestListResponse = z.infer<typeof ForgeChangeRequestListResponseSchema>;

export type ForgeChangeRequestFilesRequest = z.infer<typeof ForgeChangeRequestFilesRequestSchema>;

export type ForgeChangeRequestFilesResponse = z.infer<typeof ForgeChangeRequestFilesResponseSchema>;

// Forge Hub — Milestone B types
export type ForgeBranch = z.infer<typeof ForgeBranchSchema>;

export type ForgeCommit = z.infer<typeof ForgeCommitSchema>;

export type ForgePipelineRun = z.infer<typeof ForgePipelineRunSchema>;

export type ForgePipelineJob = z.infer<typeof ForgePipelineJobSchema>;

export type ForgePipelineStage = z.infer<typeof ForgePipelineStageSchema>;

export type ForgePipelineDetail = z.infer<typeof ForgePipelineDetailSchema>;

export type ForgeReviewAction = z.infer<typeof ForgeReviewActionSchema>;

export type ForgeMergeMethod = z.infer<typeof ForgeMergeMethodSchema>;

export type ForgeBranchListRequest = z.infer<typeof ForgeBranchListRequestSchema>;

export type ForgeBranchListResponse = z.infer<typeof ForgeBranchListResponseSchema>;

export type ForgeCommitListRequest = z.infer<typeof ForgeCommitListRequestSchema>;

export type ForgeCommitListResponse = z.infer<typeof ForgeCommitListResponseSchema>;

export type ForgeCommitCompareRequest = z.infer<typeof ForgeCommitCompareRequestSchema>;

export type ForgeCommitCompareResponse = z.infer<typeof ForgeCommitCompareResponseSchema>;

export type ForgeTreeEntry = z.infer<typeof ForgeTreeEntrySchema>;

export type ForgeTreeListRequest = z.infer<typeof ForgeTreeListRequestSchema>;

export type ForgeTreeListResponse = z.infer<typeof ForgeTreeListResponseSchema>;

export type ForgeFileGetRequest = z.infer<typeof ForgeFileGetRequestSchema>;

export type ForgeFileGetResponse = z.infer<typeof ForgeFileGetResponseSchema>;

export type ForgeChangeRequestReviewRequest = z.infer<typeof ForgeChangeRequestReviewRequestSchema>;

export type ForgeChangeRequestReviewResponse = z.infer<
  typeof ForgeChangeRequestReviewResponseSchema
>;

export type ForgeChangeRequestMergeRequest = z.infer<typeof ForgeChangeRequestMergeRequestSchema>;

export type ForgeChangeRequestMergeResponse = z.infer<typeof ForgeChangeRequestMergeResponseSchema>;

export type ForgePipelineListRequest = z.infer<typeof ForgePipelineListRequestSchema>;

export type ForgePipelineListResponse = z.infer<typeof ForgePipelineListResponseSchema>;

export type ForgePipelineGetRequest = z.infer<typeof ForgePipelineGetRequestSchema>;

export type ForgePipelineGetResponse = z.infer<typeof ForgePipelineGetResponseSchema>;

export type ForgeJobLogRequest = z.infer<typeof ForgeJobLogRequestSchema>;

export type ForgeJobLogResponse = z.infer<typeof ForgeJobLogResponseSchema>;

export type ForgePipelineRerunRequest = z.infer<typeof ForgePipelineRerunRequestSchema>;

export type ForgePipelineRerunResponse = z.infer<typeof ForgePipelineRerunResponseSchema>;

export type ForgePipelineCancelRequest = z.infer<typeof ForgePipelineCancelRequestSchema>;

export type ForgePipelineCancelResponse = z.infer<typeof ForgePipelineCancelResponseSchema>;

export type ForgeJobPlayRequest = z.infer<typeof ForgeJobPlayRequestSchema>;

export type ForgeJobPlayResponse = z.infer<typeof ForgeJobPlayResponseSchema>;

// Forge Hub — Milestone C types
export type ForgeArtifact = z.infer<typeof ForgeArtifactSchema>;

export type ForgeRelease = z.infer<typeof ForgeReleaseSchema>;

export type ForgeReleaseAsset = z.infer<typeof ForgeReleaseAssetSchema>;

export type ForgeTag = z.infer<typeof ForgeTagSchema>;

export type ForgeIssue = z.infer<typeof ForgeIssueSchema>;

export type ForgeIssueComment = z.infer<typeof ForgeIssueCommentSchema>;

export type ForgeIssueDetail = z.infer<typeof ForgeIssueDetailSchema>;

export type ForgeSetAutoMergeRequest = z.infer<typeof ForgeSetAutoMergeRequestSchema>;

export type ForgeSetAutoMergeResponse = z.infer<typeof ForgeSetAutoMergeResponseSchema>;

export type ForgeArtifactListRequest = z.infer<typeof ForgeArtifactListRequestSchema>;

export type ForgeArtifactListResponse = z.infer<typeof ForgeArtifactListResponseSchema>;

export type ForgeArtifactDownloadRequest = z.infer<typeof ForgeArtifactDownloadRequestSchema>;

export type ForgeArtifactDownloadResponse = z.infer<typeof ForgeArtifactDownloadResponseSchema>;

export type ForgeReleaseListRequest = z.infer<typeof ForgeReleaseListRequestSchema>;

export type ForgeReleaseListResponse = z.infer<typeof ForgeReleaseListResponseSchema>;

export type ForgeTagListRequest = z.infer<typeof ForgeTagListRequestSchema>;

export type ForgeTagListResponse = z.infer<typeof ForgeTagListResponseSchema>;

export type ForgeIssueListRequest = z.infer<typeof ForgeIssueListRequestSchema>;

export type ForgeIssueListResponse = z.infer<typeof ForgeIssueListResponseSchema>;

export type ForgeIssueCreateRequest = z.infer<typeof ForgeIssueCreateRequestSchema>;

export type ForgeIssueCreateResponse = z.infer<typeof ForgeIssueCreateResponseSchema>;

export type ForgeIssueCommentRequest = z.infer<typeof ForgeIssueCommentRequestSchema>;

export type ForgeIssueCommentResponse = z.infer<typeof ForgeIssueCommentResponseSchema>;

export type ForgeIssueCloseRequest = z.infer<typeof ForgeIssueCloseRequestSchema>;

export type ForgeIssueCloseResponse = z.infer<typeof ForgeIssueCloseResponseSchema>;

export type ForgeIssueGetRequest = z.infer<typeof ForgeIssueGetRequestSchema>;

export type ForgeIssueGetResponse = z.infer<typeof ForgeIssueGetResponseSchema>;

export type ForgeMemberRole = z.infer<typeof ForgeMemberRoleSchema>;

export type ForgeMember = z.infer<typeof ForgeMemberSchema>;

export type ForgeMemberListRequest = z.infer<typeof ForgeMemberListRequestSchema>;

export type ForgeMemberListResponse = z.infer<typeof ForgeMemberListResponseSchema>;

export type ForgeMemberAddRequest = z.infer<typeof ForgeMemberAddRequestSchema>;

export type ForgeMemberAddResponse = z.infer<typeof ForgeMemberAddResponseSchema>;

export type ForgeMemberRemoveRequest = z.infer<typeof ForgeMemberRemoveRequestSchema>;

export type ForgeMemberRemoveResponse = z.infer<typeof ForgeMemberRemoveResponseSchema>;

// Autonomous run (autorun) — spec 20 / ADR-0017
export type AutorunStatus = z.infer<typeof AutorunStatusSchema>;

export type AutorunStopReason = z.infer<typeof AutorunStopReasonSchema>;

export type AutorunState = z.infer<typeof AutorunStateSchema>;

export type AutorunStartRequest = z.infer<typeof AutorunStartRequestSchema>;

export type AutorunStartResponse = z.infer<typeof AutorunStartResponseSchema>;

export type AutorunStopRequest = z.infer<typeof AutorunStopRequestSchema>;

export type AutorunStopResponse = z.infer<typeof AutorunStopResponseSchema>;

export type AutorunGetRequest = z.infer<typeof AutorunGetRequestSchema>;

export type AutorunGetResponse = z.infer<typeof AutorunGetResponseSchema>;

export type AutorunListRequest = z.infer<typeof AutorunListRequestSchema>;

export type AutorunListResponse = z.infer<typeof AutorunListResponseSchema>;

export type AutorunStream = z.infer<typeof AutorunStreamSchema>;

export type SessionShareStatus = z.infer<typeof SessionShareStatusSchema>;

export type SessionShareMember = z.infer<typeof SessionShareMemberSchema>;

export type SessionShareActivity = z.infer<typeof SessionShareActivitySchema>;

export type SessionShareCapabilities = z.infer<typeof SessionShareCapabilitiesSchema>;

export type SessionShareRequest = z.infer<typeof SessionShareRequestSchema>;

export type SessionShare = z.infer<typeof SessionShareSchema>;

export type SessionShareRespondRequest = z.infer<typeof SessionShareRespondRequestSchema>;

export type SessionShareRespondResponse = z.infer<typeof SessionShareRespondResponseSchema>;

export type SessionShareSetOptionsRequest = z.infer<typeof SessionShareSetOptionsRequestSchema>;

export type SessionShareSetOptionsResponse = z.infer<typeof SessionShareSetOptionsResponseSchema>;

export type SessionShareCreateRequest = z.infer<typeof SessionShareCreateRequestSchema>;

export type SessionShareCreateResponse = z.infer<typeof SessionShareCreateResponseSchema>;

export type SessionShareStopRequest = z.infer<typeof SessionShareStopRequestSchema>;

export type SessionShareStopResponse = z.infer<typeof SessionShareStopResponseSchema>;

export type SessionShareListRequest = z.infer<typeof SessionShareListRequestSchema>;

export type SessionShareListResponse = z.infer<typeof SessionShareListResponseSchema>;

export type SessionShareKickRequest = z.infer<typeof SessionShareKickRequestSchema>;

export type SessionShareKickResponse = z.infer<typeof SessionShareKickResponseSchema>;

export type SessionShareStream = z.infer<typeof SessionShareStreamSchema>;

// Forge Hub — Milestone D types
export type ForgeChangeRequestCreateRequest = z.infer<typeof ForgeChangeRequestCreateRequestSchema>;

export type ForgeChangeRequestCreateResponse = z.infer<
  typeof ForgeChangeRequestCreateResponseSchema
>;

export type ForgeChangeRequestCloseRequest = z.infer<typeof ForgeChangeRequestCloseRequestSchema>;

export type ForgeChangeRequestCloseResponse = z.infer<typeof ForgeChangeRequestCloseResponseSchema>;

export type ForgeReleaseCreateRequest = z.infer<typeof ForgeReleaseCreateRequestSchema>;

export type ForgeReleaseCreateResponse = z.infer<typeof ForgeReleaseCreateResponseSchema>;

export type ForgeReleaseGetRequest = z.infer<typeof ForgeReleaseGetRequestSchema>;

export type ForgeReleaseGetResponse = z.infer<typeof ForgeReleaseGetResponseSchema>;

export type ForgeCliStatusRequest = z.infer<typeof ForgeCliStatusRequestSchema>;

export type ForgeCliStatusResponse = z.infer<typeof ForgeCliStatusResponseSchema>;

export type ForgeCliInstallRequest = z.infer<typeof ForgeCliInstallRequestSchema>;

export type ForgeCliInstallProgress = z.infer<typeof ForgeCliInstallProgressSchema>;

export type ForgeCliInstallResponse = z.infer<typeof ForgeCliInstallResponseSchema>;

export type ForgeConnectionLoginRequest = z.infer<typeof ForgeConnectionLoginRequestSchema>;

export type ForgeConnectionLoginProgress = z.infer<typeof ForgeConnectionLoginProgressSchema>;

export type ForgeConnectionLoginResponse = z.infer<typeof ForgeConnectionLoginResponseSchema>;

export type ForgeConnectionLoginCancelRequest = z.infer<
  typeof ForgeConnectionLoginCancelRequestSchema
>;

export type ForgeConnectionLoginCancelResponse = z.infer<
  typeof ForgeConnectionLoginCancelResponseSchema
>;

export type GitHubSearchItem = z.infer<typeof GitHubSearchItemSchema>;

export type GitHubSearchKind = z.infer<typeof GitHubSearchKindSchema>;

export type GitHubSearchRequest = z.infer<typeof GitHubSearchRequestSchema>;

export type GitHubSearchResponse = z.infer<typeof GitHubSearchResponseSchema>;

export type ChangeRequestCheckoutSource = z.infer<typeof ChangeRequestCheckoutSourceSchema>;

export type CreateJAgentDeskWorktreeRequest = z.infer<typeof CreateJAgentDeskWorktreeRequestSchema>;

export type CreateJAgentDeskWorktreeResponse = z.infer<
  typeof CreateJAgentDeskWorktreeResponseSchema
>;

export type DirectorySuggestionsRequest = z.infer<typeof DirectorySuggestionsRequestSchema>;

export type DirectorySuggestionsResponse = z.infer<typeof DirectorySuggestionsResponseSchema>;

export type JAgentDeskWorktreeListRequest = z.infer<typeof JAgentDeskWorktreeListRequestSchema>;

export type JAgentDeskWorktreeListResponse = z.infer<typeof JAgentDeskWorktreeListResponseSchema>;

export type JAgentDeskWorktreeArchiveRequest = z.infer<
  typeof JAgentDeskWorktreeArchiveRequestSchema
>;

export type JAgentDeskWorktreeArchiveResponse = z.infer<
  typeof JAgentDeskWorktreeArchiveResponseSchema
>;

export type WorkspaceSetupStatusRequest = z.infer<typeof WorkspaceSetupStatusRequestSchema>;

export type LegacyListAvailableEditorsRequest = z.infer<
  typeof LegacyListAvailableEditorsRequestSchema
>;

export type LegacyOpenInEditorRequest = z.infer<typeof LegacyOpenInEditorRequestSchema>;

export type OpenProjectRequest = z.infer<typeof OpenProjectRequestSchema>;

export type ProjectAddRequest = z.infer<typeof ProjectAddRequestSchema>;

export type ProjectCreateDirectoryRequest = z.infer<typeof ProjectCreateDirectoryRequestSchema>;

export type ProjectCreateDirectoryErrorCode = z.infer<typeof ProjectCreateDirectoryErrorCodeSchema>;

export type WorkspaceGithubSearchRepositoriesRequest = z.infer<
  typeof WorkspaceGithubSearchRepositoriesRequestSchema
>;

export type ProjectGithubCloneRequest = z.infer<typeof ProjectGithubCloneRequestSchema>;

export type ProjectGithubCloneProtocol = z.infer<typeof ProjectGithubCloneProtocolSchema>;

export type ArchiveWorkspaceRequest = z.infer<typeof ArchiveWorkspaceRequestSchema>;

export type WorkspaceClearAttentionRequest = z.infer<typeof WorkspaceClearAttentionRequestSchema>;

export type FileExplorerRequest = z.infer<typeof FileExplorerRequestSchema>;

export type FileExplorerResponse = z.infer<typeof FileExplorerResponseSchema>;

export type FileVersion = z.infer<typeof FileVersionSchema>;

export type FileSubscribeRequest = z.infer<typeof FileSubscribeRequestSchema>;

export type FileSubscribeResponse = z.infer<typeof FileSubscribeResponseSchema>;

export type FileUnsubscribeRequest = z.infer<typeof FileUnsubscribeRequestSchema>;

export type FileUnsubscribeResponse = z.infer<typeof FileUnsubscribeResponseSchema>;

export type FileWriteRequest = z.infer<typeof FileWriteRequestSchema>;

export type FileWriteResponse = z.infer<typeof FileWriteResponseSchema>;

export type FileWriteResult = z.infer<typeof FileWriteResultSchema>;

export type FileUpdate = z.infer<typeof FileUpdateSchema>;

export type ProjectIconRequest = z.infer<typeof ProjectIconRequestSchema>;

export type ProjectIconResponse = z.infer<typeof ProjectIconResponseSchema>;

export type ProjectIconGetRequest = z.infer<typeof ProjectIconGetRequestSchema>;

export type ProjectIconGetResponse = z.infer<typeof ProjectIconGetResponseSchema>;

export type ProjectIcon = z.infer<typeof ProjectIconSchema>;

export type FileDownloadTokenRequest = z.infer<typeof FileDownloadTokenRequestSchema>;

export type FileDownloadTokenResponse = z.infer<typeof FileDownloadTokenResponseSchema>;

export type NetworkTunnelCreateTicketRequest = z.infer<
  typeof NetworkTunnelCreateTicketRequestSchema
>;

export type NetworkTunnelCreateTicketResponse = z.infer<
  typeof NetworkTunnelCreateTicketResponseSchema
>;

export type NetworkTunnelCreateTicketPayload = NetworkTunnelCreateTicketResponse["payload"];

export type FileUploadRequest = z.infer<typeof FileUploadRequestSchema>;

export type FileUploadResponse = z.infer<typeof FileUploadResponseSchema>;

export type RestartServerRequestMessage = z.infer<typeof RestartServerRequestMessageSchema>;

export type ShutdownServerRequestMessage = z.infer<typeof ShutdownServerRequestMessageSchema>;

export type ClearAgentAttentionMessage = z.infer<typeof ClearAgentAttentionMessageSchema>;

export type ClearAgentAttentionResponseMessage = z.infer<
  typeof ClearAgentAttentionResponseMessageSchema
>;

export type ClientHeartbeatMessage = z.infer<typeof ClientHeartbeatMessageSchema>;

export type ListCommandsRequest = z.infer<typeof ListCommandsRequestSchema>;

export type ListCommandsResponse = z.infer<typeof ListCommandsResponseSchema>;

export type RegisterPushTokenMessage = z.infer<typeof RegisterPushTokenMessageSchema>;

// Terminal message types
export type ListTerminalsRequest = z.infer<typeof ListTerminalsRequestSchema>;

export type ListTerminalsResponse = z.infer<typeof ListTerminalsResponseSchema>;

export type SubscribeTerminalsRequest = z.infer<typeof SubscribeTerminalsRequestSchema>;

export type UnsubscribeTerminalsRequest = z.infer<typeof UnsubscribeTerminalsRequestSchema>;

export type TerminalsChanged = z.infer<typeof TerminalsChangedSchema>;

export type CreateTerminalRequest = z.infer<typeof CreateTerminalRequestSchema>;

export type CreateTerminalResponse = z.infer<typeof CreateTerminalResponseSchema>;

export type RenameTerminalRequest = z.infer<typeof RenameTerminalRequestSchema>;

export type RenameTerminalResponse = z.infer<typeof RenameTerminalResponseSchema>;

export type StartWorkspaceScriptRequest = z.infer<typeof StartWorkspaceScriptRequestSchema>;

export type StartWorkspaceScriptResponse = z.infer<
  typeof StartWorkspaceScriptResponseMessageSchema
>;

export type SubscribeTerminalRequest = z.infer<typeof SubscribeTerminalRequestSchema>;

export type SubscribeTerminalResponse = z.infer<typeof SubscribeTerminalResponseSchema>;

export type UnsubscribeTerminalRequest = z.infer<typeof UnsubscribeTerminalRequestSchema>;

export type TerminalInput = z.infer<typeof TerminalInputSchema>;

export type TerminalCell = z.infer<typeof TerminalCellSchema>;

export type TerminalCursorStyle = z.infer<typeof TerminalCursorStyleSchema>;

export type TerminalCursor = z.infer<typeof TerminalCursorSchema>;

export type TerminalState = z.infer<typeof TerminalStateSchema>;

export type CloseItemsRequest = z.infer<typeof CloseItemsRequestMessageSchema>;

export type CloseItemsResponse = z.infer<typeof CloseItemsResponseSchema>;

export type KillTerminalRequest = z.infer<typeof KillTerminalRequestSchema>;

export type KillTerminalResponse = z.infer<typeof KillTerminalResponseSchema>;

export type CaptureTerminalRequest = z.infer<typeof CaptureTerminalRequestSchema>;

export type CaptureTerminalResponse = z.infer<typeof CaptureTerminalResponseSchema>;

export type TerminalStreamExit = z.infer<typeof TerminalStreamExitSchema>;

// ============================================================================
// WebSocket Level Messages (wraps session messages)
// ============================================================================

// WebSocket-only messages (not session messages)
export const WSPingMessageSchema = z.object({
  type: z.literal("ping"),
});

export const WSPongMessageSchema = z.object({
  type: z.literal("pong"),
});

// Daemon → client, tailnet transport only. The daemon issues a single-use
// nonce the client must echo back (signed) in its `hello` message.
export const WSChallengeMessageSchema = z.object({
  type: z.literal("challenge"),
  nonce: z.string().min(1),
});

export const WSHelloMessageSchema = z.object({
  type: z.literal("hello"),
  sessionPermissions: z.array(DaemonPermissionSchema).optional(),
  routed: z.boolean().optional(),
  producer: z
    .object({ serverId: z.string().min(1).max(256), sourceId: z.string().min(1).max(1024) })
    .optional(),
  clientId: z.string().min(1),
  clientType: z.enum(["mobile", "browser", "cli", "mcp"]),
  protocolVersion: z.number().int(),
  appVersion: z.string().optional(),
  capabilities: z
    .object({
      voice: z.boolean().optional(),
      pushNotifications: z.boolean().optional(),
      [CLIENT_CAPS.reasoningMergeEnum]: z.boolean().optional(),
      [CLIENT_CAPS.selectiveAgentTimeline]: z.boolean().optional(),
      [CLIENT_CAPS.customModeIcons]: z.boolean().optional(),
      [CLIENT_CAPS.terminalReflowableSnapshot]: z.boolean().optional(),
      [CLIENT_CAPS.providerSubagents]: z.boolean().optional(),
      [CLIENT_CAPS.projectedSubagentTimeline]: z.boolean().optional(),
      [CLIENT_CAPS.selectiveSubagentTimeline]: z.boolean().optional(),
      [CLIENT_CAPS.projectUpdates]: z.boolean().optional(),
      [CLIENT_CAPS.specMode]: z.boolean().optional(),
      [CLIENT_CAPS.binaryScreenFrames]: z.boolean().optional(),
      [CLIENT_CAPS.backgroundAgents]: z.boolean().optional(),
      [CLIENT_CAPS.browserHost]: BrowserAutomationHostCapabilitySchema.optional(),
      // COMPAT(frameCodecs): added in v0.12.14 (Paseo v0.20.0), keep optional while older clients omit frame codecs.
      [CLIENT_CAPS.frameCodecs]: z.array(z.string().min(1)).optional(),
    })
    .passthrough()
    .optional(),
  // Signed-hello client contract (tailnet transport):
  // - `nonce` is the single-use nonce the daemon issued in the `challenge`
  //   message, echoed back verbatim.
  // - `signature` is base64 (standard, not URL-safe) of the raw 64-byte
  //   Ed25519 signature over the UTF-8 bytes of the nonce string.
  // - `devicePublicKeyB64` is base64 of the raw 32-byte Ed25519 public key of
  //   the paired device.
  nonce: z.string().min(1).optional(),
  signature: z.string().min(1).optional(),
  devicePublicKeyB64: z.string().min(1).optional(),
  // COMPAT(connectedClients): added in v0.12.11; older clients omit clientInfo and older daemons ignore it.
  clientInfo: HelloClientInfoSchema.optional(),
});

export const WSRecordingStateMessageSchema = z.object({
  type: z.literal("recording_state"),
  isRecording: z.boolean(),
});

// Wrapped session message
export const WSSessionInboundSchema = z.object({
  type: z.literal("session"),
  message: SessionInboundMessageSchema,
});

// Annotated for the same reason as SessionOutboundMessageSchema (TS7056).
export const WSSessionOutboundSchema: z.ZodObject<{
  type: z.ZodLiteral<"session">;
  message: typeof SessionOutboundMessageSchema;
}> = z.object({
  type: z.literal("session"),
  message: SessionOutboundMessageSchema,
});

export const WSTunnelHelloMessageSchema = z.object({
  type: z.literal("tunnel_hello"),
  ticket: z.string().min(1),
});

export const WSTunnelReadyMessageSchema = z.object({
  type: z.literal("tunnel_ready"),
  maxFramePayloadBytes: z.number().int().positive(),
  initialStreamWindowBytes: z.number().int().positive(),
  initialConnectionWindowBytes: z.number().int().positive(),
});

export const WSTunnelErrorMessageSchema = z.object({
  type: z.literal("tunnel_error"),
  code: z.string().min(1),
  message: z.string(),
});

export const WSTunnelHandshakeResponseSchema = z.discriminatedUnion("type", [
  WSTunnelReadyMessageSchema,
  WSTunnelErrorMessageSchema,
]);

// Complete WebSocket message schemas
export const WSInboundMessageSchema = z.discriminatedUnion("type", [
  WSPingMessageSchema,
  WSHelloMessageSchema,
  WSTunnelHelloMessageSchema,
  WSRecordingStateMessageSchema,
  WSSessionInboundSchema,
]);

export const WSOutboundMessageSchema: z.ZodDiscriminatedUnion<
  [typeof WSPongMessageSchema, typeof WSChallengeMessageSchema, typeof WSSessionOutboundSchema],
  "type"
> = z.discriminatedUnion("type", [
  WSPongMessageSchema,
  WSChallengeMessageSchema,
  WSSessionOutboundSchema,
]);

export type WSInboundMessage = z.infer<typeof WSInboundMessageSchema>;

export type WSOutboundMessage = z.infer<typeof WSOutboundMessageSchema>;

export type WSHelloMessage = z.infer<typeof WSHelloMessageSchema>;

export type WSTunnelHelloMessage = z.infer<typeof WSTunnelHelloMessageSchema>;

export type WSTunnelReadyMessage = z.infer<typeof WSTunnelReadyMessageSchema>;

export type WSTunnelErrorMessage = z.infer<typeof WSTunnelErrorMessageSchema>;

export type WSTunnelHandshakeResponse = z.infer<typeof WSTunnelHandshakeResponseSchema>;

export type WSChallengeMessage = z.infer<typeof WSChallengeMessageSchema>;

// ============================================================================
// Helper functions for message conversion
// ============================================================================

/**
 * Extract session message from WebSocket message
 * Returns null if message should be handled at WS level only
 */
export function extractSessionMessage(wsMsg: WSInboundMessage): SessionInboundMessage | null {
  if (wsMsg.type === "session") {
    return wsMsg.message;
  }
  // Ping and recording_state are WS-level only
  return null;
}

/**
 * Wrap session message in WebSocket envelope
 */
export function wrapSessionMessage(sessionMsg: SessionOutboundMessage): WSOutboundMessage {
  return {
    type: "session",
    message: sessionMsg,
  };
}

export function parseServerInfoStatusPayload(payload: unknown): ServerInfoStatusPayload | null {
  const parsed = ServerInfoStatusPayloadSchema.safeParse(payload);
  if (!parsed.success) {
    return null;
  }
  return parsed.data;
}

// ===========================================================================
// Upstream v0.7.2 additions — message type exports (schemas defined above).
// ===========================================================================
export type AgentConfigApplyRequestMessage = z.infer<typeof AgentConfigApplyRequestMessageSchema>;

export type AgentConfigApplyResponseMessage = z.infer<typeof AgentConfigApplyResponseMessageSchema>;

export type CheckoutDiscardChangesRequest = z.infer<typeof CheckoutDiscardChangesRequestSchema>;

export type CheckoutDiscardChangesResponse = z.infer<typeof CheckoutDiscardChangesResponseSchema>;

export type DaemonConfigReloadResponse = z.infer<typeof DaemonConfigReloadResponseSchema>;
export type DaemonAuthPasswordSetRequest = z.infer<typeof DaemonAuthPasswordSetRequestSchema>;
export type DaemonAuthPasswordSetResponse = z.infer<typeof DaemonAuthPasswordSetResponseSchema>;

export type FileEntryCreateRequest = z.infer<typeof FileEntryCreateRequestSchema>;

export type FileEntryCreateResponse = z.infer<typeof FileEntryCreateResponseSchema>;

export type FileEntryRenameRequest = z.infer<typeof FileEntryRenameRequestSchema>;

export type FileEntryRenameResponse = z.infer<typeof FileEntryRenameResponseSchema>;

export type FileEntryDuplicateRequest = z.infer<typeof FileEntryDuplicateRequestSchema>;

export type FileEntryDuplicateResponse = z.infer<typeof FileEntryDuplicateResponseSchema>;

export type FileEntryDeleteRequest = z.infer<typeof FileEntryDeleteRequestSchema>;

export type FileEntryDeleteResponse = z.infer<typeof FileEntryDeleteResponseSchema>;

export type PushUnregisterRequest = z.infer<typeof PushUnregisterRequestSchema>;

export type PushUnregisterResponse = z.infer<typeof PushUnregisterResponseSchema>;

export type HubExecutionAgentValidateResponse = z.infer<
  typeof HubExecutionAgentValidateResponseSchema
>;
