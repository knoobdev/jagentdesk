import { isPluginToolGroupEnabled, isToolInEnabledGroup } from "@jagentdesk/protocol/tool-groups";
import { SessionLedgerUpdateInputSchema } from "../session-ledger/ledger-schema.js";
import { ReportProgressInputSchema } from "@jagentdesk/protocol/agent-progress";
import { addModelVisibleStructuredContent } from "./jagentdesk-tool-serialization.js";
import { parseProviderModel } from "../failover/child-provider-policy.js";
import { builtinServerRegistry } from "../../plugins/builtin/loaded.js";
import type {
  BuiltinDaemonScope,
  BuiltinHostToolPermissionRequest,
  BuiltinToolContext,
} from "../../plugins/builtin/host.js";
import type { BuiltinCoreServices } from "../../plugins/builtin/services.js";
import {
  sendPromptToAgent,
  enqueueAgentMessage,
  resolveAgentTitle,
  setupFinishNotification,
  waitForAgentRunStartWithTimeout,
} from "../agent-prompt.js";
import type { AgentMessage, AgentMessageDelivery } from "../agent-messages/index.js";
import { ActiveTurnBehaviorSchema } from "@jagentdesk/protocol/messages";
import {
  createHostResolver,
  HostOperationRejectedError,
  type HostOperationContext,
  type HostOperations,
  type ToolHosts,
} from "../host-operations/index.js";
import type { FinishSubscriptions } from "../remote-finish-subscriptions/index.js";
import type { RemoteAgentCalls, RemoteCallRegistration } from "../remote-agent-calls/index.js";
import { AgentActiveTurnBehaviorSchema } from "@jagentdesk/protocol/messages";
import type { ChangeRequestWatches } from "../change-request-watches/index.js";
import { changeRequestStatusSchema } from "../../../services/change-request-source.js";
import { type ManagedAgent, type AgentManager } from "../agent-manager.js";
import { admitsAgent } from "../directory.js";
import { type ProviderJAgentDeskToolsPolicy } from "@jagentdesk/protocol/provider-config";
import { isJAgentDeskToolEnabled } from "../jagentdesk-tool-policy.js";
import { createAgentCallerPolicy } from "../agent-caller-policy.js";
import { registerPluginTools } from "./plugin-tools.js";
import { registerHostToolGroupTools, type HostToolGroups } from "./host-tool-groups.js";
import { stat } from "node:fs/promises";
import { z } from "zod";
import { BUILTIN_PLUGIN_IDS, type BuiltinPluginId } from "@jagentdesk/protocol/builtin-plugins";
import { builtinPluginForTool } from "../../plugins/builtin/gates.js";
import type { JsonValue, ProviderOptions } from "@jagentdesk/protocol/agent-types";
import { ensureValidJson } from "../../json-utils.js";
import { fileOutline, findSymbol, getProjectIndex, renderProjectMap } from "./project-index.js";
import { CompactUsageReportSchema, projectCompactUsageReport } from "./usage-projection.js";
import type { TargetUsageReport } from "../../plugins/usage-sources/index.js";
import { applyRecordPatch } from "../../record-patch.js";
import { type Logger } from "pino";
import {
  type AgentMode,
  type AgentProvider,
  type AgentPermissionAction,
  type AgentPermissionResponse,
  type AgentSessionConfig,
} from "../agent-sdk-types.js";
import { AgentProfileSchema } from "@jagentdesk/protocol/messages";
import type { DaemonConfigStore } from "../../daemon-config-store.js";
import {
  AgentFeatureSchema,
  AgentPermissionRequestPayloadSchema,
  AgentListItemPayloadSchema,
  AgentPermissionResponseSchema,
  AgentSnapshotPayloadSchema,
  WorkspaceScriptPayloadSchema,
  type AgentListItemPayload,
  type FirstAgentContext,
} from "../../messages.js";
import {
  buildStoredAgentPayload,
  toAgentListItemPayload,
  toAgentPayload,
} from "../agent-projections.js";
import { pageAgentActivity } from "../activity-curator.js";
import type { AgentTimelineRow } from "../agent-timeline-store-types.js";

import { type AgentStorage, type StoredAgentRecord } from "../agent-storage.js";
import { AgentNotFoundError, ensureAgentLoaded } from "../agent-loading.js";
import { isStoredAgentProviderAvailable } from "../../persistence-hooks.js";
import {
  archiveByScope,
  killTerminalsForWorkspace,
  requireActiveWorkspaceForArchive,
  type ArchiveDependencies,
} from "../../workspace-archive-service.js";
import { createAgentCommand, type CreateAgentFromMcpInput } from "../create-agent/create.js";
import { inheritWorkspaceBackground } from "../create-agent/intent.js";
import { type VoiceCallerContext, type VoiceSpeakHandler } from "../../voice-types.js";
import { everyMsToFiveFieldCron } from "@jagentdesk/protocol/schedule/cadence";
import { expandUserPath, isSameOrDescendantPath, resolvePathFromBase } from "../../path-utils.js";
import { type TerminalManager } from "../../../terminal/terminal-manager.js";
import { encodeTerminalKeyInput } from "@jagentdesk/protocol/terminal-key-input";
import { TerminalInputModeTracker } from "@jagentdesk/protocol/terminal-input-mode";
import { type CreateJAgentDeskWorktreeWorkflowFn } from "../../worktree-session.js";
import { computeNextRunAt, validateScheduleCadence } from "../../schedule/cron.js";
import {
  InvalidScheduleIdError,
  ScheduleNotFoundError,
  ScheduleStateConflictError,
  type ScheduleService,
} from "../../schedule/service.js";
import {
  ScheduleRunSchema,
  ScheduleSummarySchema,
  StoredScheduleSchema,
  type ScheduleCadence,
  type UpdateScheduleInput,
} from "@jagentdesk/protocol/schedule/types";
import { type ProviderSnapshotManager } from "../provider-snapshot-manager.js";
import {
  AgentModelSchema,
  AgentProviderEnum,
  AgentStatusEnum,
  ProviderModeSchema,
  ProviderSummarySchema,
  parseDurationString,
  resolveRequiredProviderModel,
  sanitizePermissionRequest,
  serializeSnapshotWithMetadata,
  toScheduleSummary,
  waitForAgentWithTimeout,
} from "../mcp-shared.js";
import { respondToAgentPermission } from "../permission-response.js";
import {
  archiveAgentCommand,
  cancelAgentRunCommand,
  closeAgentCommand,
  setAgentModeCommand,
  updateAgentCommand,
} from "../lifecycle-command.js";
import { type ForgeService } from "../../../services/forge-service.js";
import { type WorkspaceGitService } from "../../workspace-git-service.js";
import {
  type PersistedWorkspaceRecord,
  type ProjectRegistry,
  type WorkspaceRegistry,
} from "../../workspace-registry.js";
import { resolveWorktreeSourceCwd } from "../../workspace-source.js";
import { type WorkspaceScriptsService } from "../../session/workspace-scripts/workspace-scripts-service.js";
import {
  type ArchiveCommandDependencies,
  type CreateJAgentDeskWorktreeCommandInput,
  createJAgentDeskWorktreeCommand,
} from "../../worktree/commands.js";
import { type BrowserToolsBroker } from "../../browser-tools/broker.js";
import { type BrowserFingerprintProfile } from "@jagentdesk/protocol/browser-automation/fingerprint-profile";
import {
  JAgentDeskToolInputError,
  type JAgentDeskToolCatalog,
  type JAgentDeskToolConfig,
  type JAgentDeskToolDefinition,
  type JAgentDeskToolExecutionContext,
  type JAgentDeskToolResult,
} from "./types.js";
import {
  OrchestrationDissentOutcomeSchema,
  OrchestrationHandbackSchema,
  OrchestrationRouteCategorySchema,
} from "@jagentdesk/protocol/orchestration";
import {
  type OrchestrationAgentContext,
  type OrchestrationRuntime,
} from "../../orchestration/runtime.js";
import { type ClusterRegistry } from "../../cluster/cluster-registry.js";
import { type DatabaseRegistry } from "../../database/database-registry.js";
import { featuresFromControls } from "@jagentdesk/protocol/option-controls";

// This file predates lint enforcement on it (lefthook lints only staged files, and this large tool
// registrar was not previously linted). It carries pre-existing nested-ternary
// style violations in the forge/kubectl tool builders; disabling the stylistic rule file-wide avoids
// rewriting unrelated tooling. New code here should still prefer if/else.
/* oxlint-disable no-nested-ternary */

export interface JAgentDeskToolHostDependencies {
  resolveTargetUsageReports?: (
    targets: { provider: string; model?: string }[],
  ) => Promise<TargetUsageReport[][]>;
  serverId?: string;
  hosts?: () => ToolHosts;
  remoteFinishSubscriptions?: () => FinishSubscriptions;
  /** Agents on other hosts that the caller called (spec 39.4). */
  remoteAgentCalls?: () => RemoteAgentCalls;
  /** The agent-message delivery to enqueue through; unset in production, which resolves the delivery per agent manager. */
  agentMessages?: () => AgentMessageDelivery;
  changeRequestWatches?: ChangeRequestWatches;
  builtinPlugins?: ReadonlySet<BuiltinPluginId>;
  /** The daemon's built-in feature services; tool installers read their instances from it. */
  builtinDaemon?: BuiltinDaemonScope;
  jagentdeskToolPolicy?: ProviderJAgentDeskToolsPolicy;
  agentManager: AgentManager;
  agentStorage: AgentStorage;
  terminalManager?: TerminalManager | null;
  getDaemonTcpPort?: () => number | null;
  scheduleService?: ScheduleService | null;
  providerSnapshotManager: ProviderSnapshotManager;
  /** Read for `list_profiles`: the agent profiles a human configured. */
  daemonConfigStore?: Pick<DaemonConfigStore, "get">;
  github?: ForgeService;
  workspaceGitService?: Pick<
    WorkspaceGitService,
    "getSnapshot" | "listWorktrees" | "resolveRepoRoot" | "invalidateWorktrees"
  >;
  findWorkspaceIdForCwd?: ArchiveDependencies["findWorkspaceIdForCwd"];
  worktreeManagers?: ArchiveDependencies["worktreeManagers"];
  workspaceArchiveOperations?: ArchiveDependencies["workspaceArchiveOperations"];
  assertWorkspaceAutomationAllowed?: ArchiveDependencies["assertWorkspaceAutomationAllowed"];
  isCheckoutUntrusted?: ArchiveDependencies["isCheckoutUntrusted"];
  listActiveWorkspaces?: ArchiveDependencies["listActiveWorkspaces"];
  archiveWorkspaceRecord?: ArchiveDependencies["archiveWorkspaceRecord"];
  emitWorkspaceUpdatesForWorkspaceIds?: ArchiveDependencies["emitWorkspaceUpdatesForWorkspaceIds"];
  workspaceRegistry?: Pick<WorkspaceRegistry, "get" | "list" | "upsert" | "update">;
  projectRegistry?: Pick<ProjectRegistry, "get" | "list">;
  createDirectoryWorkspace?: (
    cwd: string,
    title?: string | null,
    projectId?: string,
    context?: {
      background?: boolean;
      callerWorkspaceId?: string;
      metadata?: Record<string, JsonValue>;
    },
  ) => Promise<PersistedWorkspaceRecord>;
  workspaceScripts?: Pick<WorkspaceScriptsService, "list" | "launch" | "stop">;
  markWorkspaceArchiving?: ArchiveDependencies["markWorkspaceArchiving"];
  clearWorkspaceArchiving?: ArchiveDependencies["clearWorkspaceArchiving"];
  lifecycle?: ArchiveDependencies["lifecycle"];
  createJAgentDeskWorktree?: CreateJAgentDeskWorktreeWorkflowFn;
  // Mints a fresh directory workspace for a cwd and returns its id.
  ensureWorkspaceForCreate?: (
    cwd: string,
    firstAgentContext?: FirstAgentContext,
    context?: { background?: boolean; callerWorkspaceId?: string },
  ) => Promise<string>;
  browserToolsEnabled?: boolean;
  browserToolsBroker?: BrowserToolsBroker | null;
  jagentdeskHome?: string;
  worktreesRoot?: string;
  /**
   * ID of the agent that is using this tool catalog.
   * Used for cwd/mode inheritance when agents spawn child agents.
   */
  callerAgentId?: string;
  callerAgentLabels?: Record<string, string>;
  /**
   * Optional resolver for session-bound speak handlers.
   * Used by hidden voice agents to narrate through daemon-managed TTS.
   */
  resolveSpeakHandler?: (callerAgentId: string) => VoiceSpeakHandler | null;
  resolveCallerContext?: (callerAgentId: string) => VoiceCallerContext | null;
  orchestrationRuntime?: OrchestrationRuntime;
  clusterRegistry?: ClusterRegistry;
  databaseRegistry?: DatabaseRegistry;
  /** Daemon core services handed to built-in feature tool installers. */
  builtinServices?: BuiltinCoreServices;
  botAgentTools?: (callerAgentId: string | null) => JAgentDeskToolDefinition[];
  // Daemon-config-backed store for the agentic browser's anti-detect fingerprint
  // profiles. Lets a chat agent create a coherent profile and switch the active one
  // mid-conversation; the config patch broadcasts status:daemon_config_changed, so
  // the desktop host re-applies it to new browser guests. See ADR-0011.
  browserFingerprintProfiles?: {
    list(): BrowserFingerprintProfile[];
    activeId(): string | null;
    save(profile: BrowserFingerprintProfile): void;
    select(id: string | null): void;
    remove(id: string): void;
  };
  requestHostToolPermission?: (
    agentId: string,
    request: {
      name: string;
      kind: string;
      title?: string;
      description?: string;
      input?: Record<string, unknown>;
      actions?: AgentPermissionAction[];
      alwaysAsk?: boolean;
    },
  ) => Promise<AgentPermissionResponse>;
  /** Built-in tool groups an agent can ask the user to turn on (spec 04 §27b.2). */
  hostToolGroups?: HostToolGroups;
  enableVoiceTools?: boolean;
  voiceOnly?: boolean;
  logger: Logger;
}

function parseTimestamp(value: string | null | undefined): number {
  if (!value) {
    return 0;
  }
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function resolveAgentListActivityTime(agent: AgentListItemPayload): number {
  return Math.max(
    parseTimestamp(agent.updatedAt),
    parseTimestamp(agent.lastUserMessageAt),
    parseTimestamp(agent.attentionTimestamp),
    parseTimestamp(agent.archivedAt),
    parseTimestamp(agent.createdAt),
  );
}

interface ProviderSummary {
  id: AgentProvider;
  label: string;
  description: string;
  enabled: boolean;
  modes: AgentMode[];
  status: string;
  error?: string;
}

const FULL_AGENT_UUID_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const AGENT_ID_INPUT_SCHEMA = z
  .string()
  .describe(
    "Full agent UUID or a unique ID prefix (for example, shortId from list_agents or jagentdesk ls).",
  );

function formatAmbiguousAgentMatches(ids: readonly string[]): string {
  const preview = ids.slice(0, 5).join(", ");
  return ids.length > 5 ? `${preview}, …` : preview;
}

const WorkspaceAutomationSummarySchema = z.object({
  parentWorkspaceId: z.string().optional(),
  workspaceId: z.string(),
  projectId: z.string(),
  cwd: z.string(),
  isolation: z.enum(["local", "worktree"]),
  kind: z.enum(["directory", "local_checkout", "worktree"]),
  title: z.string().nullable(),
  background: z.boolean().optional(),
  metadata: z.record(z.string(), z.unknown()),
});

function toWorkspaceAutomationSummary(workspace: PersistedWorkspaceRecord) {
  return {
    workspaceId: workspace.workspaceId,
    projectId: workspace.projectId,
    cwd: workspace.cwd,
    isolation: workspace.kind === "worktree" ? ("worktree" as const) : ("local" as const),
    kind: workspace.kind,
    title: workspace.title,
    background: workspace.background,
    parentWorkspaceId: workspace.parentWorkspaceId,
    metadata: workspace.metadata ?? {},
  };
}

function validateWorkspaceMetadataPatch(
  metadata: Record<string, unknown>,
): Record<string, JsonValue> {
  try {
    const serialized = JSON.stringify(metadata, (_key, value) => {
      if (typeof value === "number" && !Number.isFinite(value)) {
        throw new JAgentDeskToolInputError("Invalid metadata value: numbers must be finite");
      }
      if (
        value === undefined ||
        typeof value === "function" ||
        typeof value === "symbol" ||
        typeof value === "bigint"
      ) {
        throw new JAgentDeskToolInputError(
          "Invalid metadata value: values must be JSON-serializable",
        );
      }
      return value;
    });
    return JSON.parse(serialized) as Record<string, JsonValue>;
  } catch (error) {
    if (error instanceof JAgentDeskToolInputError) throw error;
    throw new JAgentDeskToolInputError(
      `Invalid metadata value: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

type WorkspaceWorktreeMode = "branch-off" | "checkout-branch" | "checkout-pr";

interface WorkspaceWorktreeOptions {
  mode?: WorkspaceWorktreeMode;
  worktreeSlug?: string;
  branchName?: string;
  baseBranch?: string;
  branch?: string;
  prNumber?: number;
  forge?: string;
}

type WorkspaceWorktreeTarget = Pick<
  CreateJAgentDeskWorktreeCommandInput,
  "action" | "branchName" | "refName" | "checkoutSource"
>;

function assertOptionsAbsent(
  options: Array<[name: string, value: unknown]>,
  message: string,
): void {
  if (options.some(([, value]) => value !== undefined)) {
    throw new JAgentDeskToolInputError(message);
  }
}

async function isExistingDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch (error) {
    if (isMissingPathError(error)) return false;
    throw error;
  }
}

function isMissingPathError(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("code" in error)) return false;
  return error.code === "ENOENT" || error.code === "ENOTDIR";
}

function resolveWorkspaceWorktreeTarget(input: WorkspaceWorktreeOptions): WorkspaceWorktreeTarget {
  switch (input.mode ?? "branch-off") {
    case "branch-off":
      assertOptionsAbsent(
        [
          ["branch", input.branch],
          ["prNumber", input.prNumber],
          ["forge", input.forge],
        ],
        "branch, prNumber, and forge require a checkout mode",
      );
      return {
        action: "branch-off",
        ...(input.branchName ? { branchName: input.branchName } : {}),
        ...(input.baseBranch ? { refName: input.baseBranch } : {}),
      };
    case "checkout-branch":
      if (!input.branch) {
        throw new JAgentDeskToolInputError("branch is required for checkout-branch mode");
      }
      assertOptionsAbsent(
        [
          ["branchName", input.branchName],
          ["baseBranch", input.baseBranch],
          ["prNumber", input.prNumber],
          ["forge", input.forge],
        ],
        "branchName, baseBranch, prNumber, and forge are not valid for checkout-branch mode",
      );
      return { action: "checkout", refName: input.branch };
    case "checkout-pr":
      if (input.prNumber === undefined) {
        throw new JAgentDeskToolInputError("prNumber is required for checkout-pr mode");
      }
      assertOptionsAbsent(
        [
          ["branchName", input.branchName],
          ["baseBranch", input.baseBranch],
          ["branch", input.branch],
        ],
        "branchName, baseBranch, and branch are not valid for checkout-pr mode",
      );
      return {
        action: "checkout",
        checkoutSource: {
          kind: "change_request",
          ...(input.forge ? { forge: input.forge } : {}),
          number: input.prNumber,
        },
      };
  }
}

function toProviderSummary(entry: {
  provider: AgentProvider;
  label?: string;
  description?: string;
  enabled: boolean;
  modes?: AgentMode[];
  status: string;
  error?: string;
}): ProviderSummary {
  return {
    id: entry.provider,
    label: entry.label ?? entry.provider,
    description: entry.description ?? "",
    enabled: entry.enabled,
    modes: entry.modes ?? [],
    status: entry.status === "ready" ? "available" : entry.status,
    ...(entry.error ? { error: entry.error } : {}),
  };
}

function compareAgentListItems(a: AgentListItemPayload, b: AgentListItemPayload): number {
  const attentionDelta =
    Number(b.requiresAttention ?? false) - Number(a.requiresAttention ?? false);
  if (attentionDelta !== 0) {
    return attentionDelta;
  }

  const statusOrder = {
    running: 0,
    initializing: 1,
    idle: 2,
    error: 3,
    closed: 4,
  } as Record<string, number>;
  const statusDelta = (statusOrder[a.status] ?? 999) - (statusOrder[b.status] ?? 999);
  if (statusDelta !== 0) {
    return statusDelta;
  }

  return resolveAgentListActivityTime(b) - resolveAgentListActivityTime(a);
}

function resolveScheduleProviderAndModel(params: {
  provider?: string;
  defaultProvider: AgentProvider;
}): { provider: AgentProvider; model?: string } {
  const providerInput = params.provider?.trim() || params.defaultProvider;
  const slashIndex = providerInput.indexOf("/");
  if (slashIndex === -1) {
    return { provider: providerInput };
  }

  const provider = providerInput.slice(0, slashIndex).trim();
  const model = providerInput.slice(slashIndex + 1).trim();
  if (!provider || !model) {
    throw new JAgentDeskToolInputError("provider must be <provider> or <provider>/<model>");
  }

  return {
    provider: provider,
    model,
  };
}

function resolveScheduleUpdateProviderAndModel(params: {
  provider?: string;
  model?: string | null;
}): { provider?: string; model?: string | null } {
  const providerInput = params.provider?.trim();
  const modelInput = typeof params.model === "string" ? params.model.trim() : params.model;

  if (params.model !== undefined && modelInput === "") {
    throw new JAgentDeskToolInputError("model cannot be empty");
  }

  if (!providerInput) {
    return params.model !== undefined ? { model: modelInput } : {};
  }

  const slashIndex = providerInput.indexOf("/");
  if (slashIndex === -1) {
    return {
      provider: providerInput,
      ...(params.model !== undefined ? { model: modelInput } : {}),
    };
  }

  const provider = providerInput.slice(0, slashIndex).trim();
  const modelFromProvider = providerInput.slice(slashIndex + 1).trim();
  if (!provider || !modelFromProvider) {
    throw new JAgentDeskToolInputError("provider must be <provider> or <provider>/<model>");
  }
  if (params.model === null) {
    throw new JAgentDeskToolInputError("provider specifies a model but model is null");
  }
  if (typeof modelInput === "string" && modelInput !== modelFromProvider) {
    throw new JAgentDeskToolInputError("Conflicting model values provided");
  }

  return {
    provider,
    model: modelInput ?? modelFromProvider,
  };
}

interface ScheduleUpdateToolInput {
  id: string;
  every?: string;
  cron?: string;
  timezone?: string;
  name?: string | null;
  prompt?: string;
  maxRuns?: number | null;
  provider?: string;
  model?: string | null;
  mode?: string | null;
  cwd?: string;
  archiveOnFinish?: boolean;
  expiresIn?: string;
  clearExpires?: boolean;
}

function normalizeScheduleCadenceArg(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }

  return trimmed;
}

function normalizeScheduleTimeZoneArg(value: string | undefined): string | undefined {
  return normalizeScheduleCadenceArg(value);
}

function addScheduleCadenceIssue(
  input: { cron?: string; timezone?: string },
  context: z.RefinementCtx,
): void {
  const expression = input.cron?.trim();
  if (!expression) {
    return;
  }
  const cadence: ScheduleCadence = {
    type: "cron",
    expression,
    ...(input.timezone !== undefined ? { timezone: input.timezone.trim() } : {}),
  };
  try {
    validateScheduleCadence(cadence);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    context.addIssue({
      code: "custom",
      path: [message.startsWith("Invalid cron time zone:") ? "timezone" : "cron"],
      message,
    });
    return;
  }
  try {
    computeNextRunAt(cadence, new Date());
  } catch (error) {
    context.addIssue({
      code: "custom",
      path: ["cron"],
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

function parseToolArguments<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new JAgentDeskToolInputError(result.error.message, result.error.issues);
  }
  return result.data;
}

function addScheduleDurationIssue(value: string, context: z.RefinementCtx): void {
  try {
    parseDurationString(value);
  } catch (error) {
    context.addIssue({
      code: "custom",
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

const scheduleDurationInputSchema = z.string().superRefine(addScheduleDurationIssue);

function resolveScheduleUpdateCadence(input: ScheduleUpdateToolInput): ScheduleCadence | undefined {
  const every = normalizeScheduleCadenceArg(input.every);
  const cron = normalizeScheduleCadenceArg(input.cron);
  const timeZone = normalizeScheduleTimeZoneArg(input.timezone);

  if (every !== undefined && cron !== undefined) {
    throw new JAgentDeskToolInputError("Specify at most one of every or cron");
  }
  if (timeZone !== undefined && cron === undefined) {
    throw new JAgentDeskToolInputError("timezone can only be used with cron");
  }
  if (every !== undefined) {
    // COMPAT(scheduleEveryInput): accept the old hidden field and canonicalize it before write.
    // Added in v0.2.0; remove after 2027-01-17.
    const everyMs = parseDurationString(parseToolArguments(scheduleDurationInputSchema, every));
    const expression = everyMsToFiveFieldCron(everyMs);
    if (expression) {
      return { type: "cron", expression };
    }
    throw new JAgentDeskToolInputError(
      `${every} cannot be represented faithfully by five-field cron`,
    );
  }
  if (cron !== undefined) {
    return {
      type: "cron",
      expression: cron,
      ...(timeZone !== undefined ? { timezone: timeZone } : {}),
    };
  }
  return undefined;
}

function resolveScheduleUpdateExpiresAt(input: ScheduleUpdateToolInput): string | null | undefined {
  if (input.expiresIn !== undefined && input.clearExpires) {
    throw new JAgentDeskToolInputError("Specify at most one of expiresIn or clearExpires");
  }
  if (input.expiresIn !== undefined) {
    return new Date(Date.now() + parseDurationString(input.expiresIn)).toISOString();
  }
  if (input.clearExpires) {
    return null;
  }
  return undefined;
}

function buildScheduleUpdateInput(input: ScheduleUpdateToolInput): UpdateScheduleInput {
  const cadence = resolveScheduleUpdateCadence(input);
  const expiresAt = resolveScheduleUpdateExpiresAt(input);
  const providerModelPatch = resolveScheduleUpdateProviderAndModel({
    provider: input.provider,
    model: input.model,
  });
  const newAgentConfig = {
    ...(providerModelPatch.provider !== undefined ? { provider: providerModelPatch.provider } : {}),
    ...(providerModelPatch.model !== undefined ? { model: providerModelPatch.model } : {}),
    ...(input.mode !== undefined ? { modeId: input.mode } : {}),
    ...(input.cwd !== undefined ? { cwd: input.cwd } : {}),
    ...(input.archiveOnFinish !== undefined ? { archiveOnFinish: input.archiveOnFinish } : {}),
  };

  return {
    id: input.id,
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.prompt !== undefined ? { prompt: input.prompt } : {}),
    ...(cadence !== undefined ? { cadence } : {}),
    ...(input.maxRuns !== undefined ? { maxRuns: input.maxRuns } : {}),
    ...(expiresAt !== undefined ? { expiresAt } : {}),
    ...(Object.keys(newAgentConfig).length > 0 ? { newAgentConfig } : {}),
  };
}

function resolveChildAgentCwd(params: {
  parentCwd: string;
  requestedCwd?: string;
  lockedCwd?: string;
  allowCustomCwd: boolean;
}): string {
  const lockedCwd = params.lockedCwd?.trim();
  if (lockedCwd) {
    return expandUserPath(lockedCwd);
  }

  const requestedCwd = params.requestedCwd?.trim();
  if (!requestedCwd || !params.allowCustomCwd) {
    return params.parentCwd;
  }

  return resolvePathFromBase(params.parentCwd, requestedCwd);
}

const TerminalSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  cwd: z.string(),
});

interface TerminalKeyTokenInput {
  key: string;
  literal: boolean;
  preamble: string;
}

function resolveTerminalKeyToken({ key, literal, preamble }: TerminalKeyTokenInput): string {
  if (literal) {
    return key;
  }

  const match = /^((?:[CMS]-)*)(.+)$/.exec(key);
  if (!match) {
    return key;
  }
  const [, modifiers, token] = match;
  const aliases: Record<string, string> = {
    Up: "ArrowUp",
    Down: "ArrowDown",
    Left: "ArrowLeft",
    Right: "ArrowRight",
    BSpace: "Backspace",
    Space: " ",
  };
  const inputMode = new TerminalInputModeTracker();
  inputMode.feed(preamble);
  const encodedKey = Object.hasOwn(aliases, token) ? aliases[token] : token;
  return (
    encodeTerminalKeyInput(
      {
        key: encodedKey,
        ctrl: modifiers.includes("C-"),
        alt: modifiers.includes("M-"),
        shift: modifiers.includes("S-"),
      },
      { inputMode: inputMode.getState() },
    ) || key
  );
}

function validateSendPromptCaller(
  callerOrchestrationContext: Pick<
    OrchestrationAgentContext,
    "role" | "briefId" | "workspaceId"
  > | null,
  orchestrationRuntime: OrchestrationRuntime | null | undefined,
  agentId: string,
): void {
  if (callerOrchestrationContext?.role === "peer") {
    throw new Error("Peer cannot dispatch prompts; return a structured orchestration.handback");
  }
  const targetContext = orchestrationRuntime?.getAgentContext(agentId);
  if (
    callerOrchestrationContext?.role === "lead" &&
    targetContext?.role === "peer" &&
    targetContext.briefId === callerOrchestrationContext.briefId
  ) {
    throw new Error("Lead must use orchestration.create_peer and its bounded assignment contract");
  }
  if (
    callerOrchestrationContext?.role === "supervisor" &&
    targetContext?.role === "peer" &&
    targetContext.briefId === callerOrchestrationContext.briefId
  ) {
    throw new Error("Supervisor cannot dispatch directly to a Peer");
  }
}

function registerOrchestrationTools(params: {
  registerTool: (
    name: string,
    config: JAgentDeskToolConfig,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Tool handlers are schema-validated at registration boundaries.
    handler: (input: any, context: JAgentDeskToolExecutionContext) => Promise<JAgentDeskToolResult>,
  ) => void;
  orchestrationRuntime: OrchestrationRuntime;
  callerAgentId: string;
  callerOrchestrationContext: Pick<OrchestrationAgentContext, "role" | "briefId" | "workspaceId">;
  callerContext: {
    lockedCwd?: string;
    allowCustomCwd?: boolean;
    childAgentDefaultLabels?: Record<string, string>;
  } | null;
}): void {
  const {
    registerTool,
    orchestrationRuntime,
    callerAgentId,
    callerOrchestrationContext,
    callerContext,
  } = params;

  if (callerOrchestrationContext.role === "supervisor") {
    registerTool(
      "orchestration.bootstrap_lead",
      {
        title: "Bootstrap orchestration Lead",
        description:
          "Supervisor-only operation: create or reuse the single engineering Lead for this workspace and orchestration run.",
        inputSchema: {
          assignment: z.string().trim().min(1).max(12000),
          title: z.string().trim().min(1).max(60).optional(),
        },
        outputSchema: {
          agentId: z.string(),
          provider: z.string(),
          model: z.string(),
          thinkingOptionId: z.string(),
          reused: z.boolean(),
        },
      },
      async ({ assignment, title }) => {
        const result = await orchestrationRuntime.bootstrapLead({
          callerAgentId,
          assignment,
          title,
          callerContext,
        });
        return { content: [], structuredContent: ensureValidJson(result) };
      },
    );
  }

  if (callerOrchestrationContext.role === "lead") {
    registerTool(
      "orchestration.create_peer",
      {
        title: "Create bounded orchestration Peer",
        description:
          "Lead-only operation: create one bounded Peer using the configured semantic route, provider/model, thinking level, and fan-out limit.",
        inputSchema: {
          routeCategory: OrchestrationRouteCategorySchema,
          assignment: z.string().trim().min(1).max(12000),
          ownershipBoundary: z.string().trim().min(1).max(12000),
          expectedHandback: z.string().trim().min(1).max(12000),
          title: z.string().trim().min(1).max(60).optional(),
        },
        outputSchema: {
          agentId: z.string(),
          assignmentId: z.string(),
          routeCategory: OrchestrationRouteCategorySchema,
          profileId: z.string(),
          provider: z.string(),
          model: z.string(),
          thinkingOptionId: z.string(),
        },
      },
      async ({ routeCategory, assignment, ownershipBoundary, expectedHandback, title }) => {
        const result = await orchestrationRuntime.createPeer({
          callerAgentId,
          routeCategory,
          assignment,
          ownershipBoundary,
          expectedHandback,
          title,
          callerContext,
        });
        return { content: [], structuredContent: ensureValidJson(result) };
      },
    );
  }

  if (
    callerOrchestrationContext.role !== "supervisor" &&
    callerOrchestrationContext.role !== "lead"
  ) {
    registerTool(
      "orchestration.handback",
      {
        title: "Return orchestration handback",
        description:
          "Peer-only operation: persist evidence-bearing handback and deliver it to the owning Lead.",
        inputSchema: OrchestrationHandbackSchema,
        outputSchema: { handbackId: z.string(), leadAgentId: z.string() },
      },
      async (handback) => {
        const result = await orchestrationRuntime.recordHandback({ callerAgentId, handback });
        return { content: [], structuredContent: ensureValidJson(result) };
      },
    );
  }

  if (callerOrchestrationContext.role === "lead") {
    registerTool(
      "orchestration.resolve_dissent",
      {
        title: "Resolve orchestration dissent",
        description:
          "Lead-only operation: close a Peer dissent with exactly one allowed outcome and an explicit next action.",
        inputSchema: {
          peerAgentId: z.string().min(1),
          outcome: OrchestrationDissentOutcomeSchema,
          rationale: z.string().trim().min(1).max(12000),
          nextAction: z.string().trim().min(1).max(12000),
        },
        outputSchema: { dissentId: z.string(), verificationRound: z.number() },
      },
      async ({ peerAgentId, outcome, rationale, nextAction }) => {
        const result = await orchestrationRuntime.resolveDissent({
          callerAgentId,
          peerAgentId,
          outcome,
          rationale,
          nextAction,
        });
        return { content: [], structuredContent: ensureValidJson(result) };
      },
    );
  }

  if (callerOrchestrationContext.role === "lead") {
    registerTool(
      "orchestration.accept_result",
      {
        title: "Accept orchestration engineering result",
        description:
          "Lead-only operation: record technical acceptance after validation and notify the Supervisor.",
        inputSchema: {
          summary: z.string().trim().min(1).max(12000),
          evidence: z.string().trim().min(1).max(12000),
          remainingUncertainty: z.string().trim().min(1).max(12000),
        },
        outputSchema: { supervisorAgentId: z.string() },
      },
      async ({ summary, evidence, remainingUncertainty }) => {
        const result = await orchestrationRuntime.acceptResult({
          callerAgentId,
          summary,
          evidence,
          remainingUncertainty,
        });
        return { content: [], structuredContent: ensureValidJson(result) };
      },
    );
  }
}

export function createJAgentDeskToolCatalog(
  options: JAgentDeskToolHostDependencies,
): JAgentDeskToolCatalog {
  return createToolCatalog(options, options.callerAgentId ? "agent" : "top-level");
}

export function createJAgentDeskAgentToolManifest(
  options: JAgentDeskToolHostDependencies,
): Pick<JAgentDeskToolCatalog, "tools"> {
  // Plugins register before a caller exists, but every execution uses an agent-bound catalog.
  return { tools: createToolCatalog(options, "agent").tools };
}

// oxlint-disable-next-line complexity -- pre-existing large tool registrar (one branch per tool group)
function createToolCatalog(
  options: JAgentDeskToolHostDependencies,
  scope: "agent" | "top-level",
): JAgentDeskToolCatalog {
  const {
    agentManager,
    agentStorage,
    terminalManager,
    workspaceScripts,
    scheduleService,
    providerSnapshotManager,
    daemonConfigStore,
    callerAgentId,
    resolveSpeakHandler,
    resolveCallerContext,
    orchestrationRuntime,
    logger,
  } = options;
  const childLogger = logger.child({ module: "agent", component: "jagentdesk-tool-catalog" });
  async function resolveToolAgentId(requestedId: string): Promise<string> {
    const trimmed = requestedId.trim();
    if (!trimmed) {
      throw new JAgentDeskToolInputError("Agent ID cannot be empty");
    }

    const liveAgents = agentManager.listAgents();
    const liveExact = liveAgents.find((agent) => !agent.internal && agent.id === trimmed);
    if (liveExact) {
      return liveExact.id;
    }

    const storedRecords = await agentStorage.list();
    const knownIds = new Set<string>();
    for (const agent of liveAgents) {
      if (!agent.internal) {
        knownIds.add(agent.id);
      }
    }
    for (const record of storedRecords) {
      if (!record.internal) {
        knownIds.add(record.id);
      }
    }

    if (knownIds.has(trimmed)) {
      return trimmed;
    }

    const normalized = trimmed.toLowerCase();
    if (FULL_AGENT_UUID_PATTERN.test(trimmed)) {
      for (const id of knownIds) {
        if (id.toLowerCase() === normalized) {
          return id;
        }
      }
      return trimmed;
    }

    const prefixMatches = Array.from(knownIds).filter((id) =>
      id.toLowerCase().startsWith(normalized),
    );
    if (prefixMatches.length === 1 && prefixMatches[0]) {
      return prefixMatches[0];
    }
    if (prefixMatches.length > 1) {
      throw new JAgentDeskToolInputError(
        `Agent ID prefix "${trimmed}" is ambiguous (${formatAmbiguousAgentMatches(prefixMatches)}). Pass a longer prefix or the full agent UUID.`,
      );
    }

    return trimmed;
  }
  const callerContext = callerAgentId ? (resolveCallerContext?.(callerAgentId) ?? null) : null;
  const callerPolicy = createAgentCallerPolicy({
    callerAgentId,
    serverId: options.serverId,
    agentManager,
    agentStorage,
    providerSnapshotManager,
  });
  const openingLabels = options.callerAgentLabels;
  const openingRole = openingLabels?.["jagentdesk.orchestration.role"];
  const callerLabel = (key: string): string | undefined =>
    openingLabels?.[key] ??
    (callerAgentId ? agentManager.getAgent(callerAgentId)?.labels[key] : undefined);
  // A bot's own chat (its ORC supervisor) reaches the core schedule tools for its own automations
  // only (spec 37.2.6); its workers and other bot agents get none.
  const scheduleBotId =
    callerLabel("jagentdesk.orchestration.role") === "supervisor"
      ? callerLabel("jagentdesk.bot.id")
      : undefined;
  const botScheduleTools = new Set([
    "create_schedule",
    "pause_schedule",
    "resume_schedule",
    "delete_schedule",
    "update_schedule",
    "run_schedule_once",
  ]);
  const callerOrchestrationContext = callerAgentId
    ? (orchestrationRuntime?.getAgentContext(callerAgentId) ??
      (openingRole
        ? {
            role: openingRole,
            briefId: openingLabels!["jagentdesk.orchestration.brief-id"],
            workspaceId: openingLabels!["jagentdesk.orchestration.workspace-id"],
          }
        : null))
    : null;

  const parseToolInput = async (
    tool: JAgentDeskToolDefinition,
    input: unknown,
  ): Promise<unknown> => {
    const inputSchema = tool.inputSchema;
    if (!inputSchema) {
      return input;
    }
    const schema =
      typeof inputSchema === "object" &&
      inputSchema !== null &&
      typeof (inputSchema as { safeParseAsync?: unknown }).safeParseAsync === "function"
        ? (inputSchema as z.ZodType)
        : z.object(inputSchema as z.ZodRawShape).passthrough();
    const result = await schema.safeParseAsync(input);
    if (!result.success) {
      throw new JAgentDeskToolInputError(result.error.message, result.error.issues);
    }
    return result.data;
  };

  const hostTools = new Map<string, keyof HostOperations>([
    ["create_agent", "createAgent"],
    ["create_workspace", "createWorkspace"],
    ["list_workspaces", "listWorkspaces"],
    ["update_workspace", "updateWorkspace"],
    ["send_agent_prompt", "sendPrompt"],
    ["get_agent_status", "getStatus"],
    ["get_agent_activity", "getActivity"],
    ["list_agents", "listAgents"],
  ]);
  const localHostOperations = new Map<string, HostOperations["createAgent"]>();
  const local = Object.fromEntries(
    [...hostTools].map(([tool, operation]) => [
      operation,
      (input: Record<string, unknown>, context: JAgentDeskToolExecutionContext) =>
        localHostOperations.get(tool)!(input, context),
    ]),
  ) as unknown as HostOperations;
  const hostResolver = createHostResolver({
    serverId: options.serverId ?? "self",
    local,
    hosts: () => {
      if (!options.hosts) throw new Error("Connected hosts are unavailable");
      return options.hosts();
    },
    callerAgentId,
    callerPolicy,
    lockedCwd: callerContext?.lockedCwd,
    caller: () => {
      const caller = callerAgentId ? agentManager.getAgent(callerAgentId) : null;
      return caller
        ? {
            provider: caller.provider,
            currentModeId: caller.currentModeId,
            background: caller.background,
          }
        : null;
    },
    callerTitle: async () =>
      callerAgentId ? resolveAgentTitle(callerAgentId, agentManager, agentStorage) : undefined,
  });
  async function settleRemoteDispatch(
    rejected: boolean,
    ...registrations: Array<{ accept(): void; reject(): Promise<void> } | undefined>
  ): Promise<void> {
    for (const registration of registrations) {
      if (!registration) continue;
      if (rejected) await registration.reject();
      else registration.accept();
    }
  }
  /** A child created on another host gets its "Remote calls" entry and its finish watch. */
  async function recordRemoteChild(input: {
    caller: string;
    serverId: string;
    childAgentId: string;
    title: string | null;
    notifyOnFinish: boolean;
  }): Promise<void> {
    const { caller, serverId, childAgentId } = input;
    // The child exists on the destination whatever happens to this bookkeeping.
    await options
      .remoteAgentCalls?.()
      .begin({
        callerAgentId: caller,
        serverId,
        agentId: childAgentId,
        kind: "create",
        title: input.title,
      })
      .then((created) => created.accept())
      .catch((error) =>
        childLogger.warn(
          { err: error, serverId, agentId: childAgentId },
          "Failed to record the remote agent call",
        ),
      );
    if (input.notifyOnFinish)
      await options.remoteFinishSubscriptions?.().register({
        callerAgentId: caller,
        childAgentId,
        serverId,
        requireParentOwnership: true,
      });
  }
  const tools = new Map<string, JAgentDeskToolDefinition>();
  const builtinNames = new Set<string>();
  // ADR-0087: a built-in's tool group switched off under "Enable tools" hides its tools while the
  // built-in itself stays on.
  const toolGroups = daemonConfigStore?.get().tools?.groups;
  const builtinToolPlugins: ReadonlySet<BuiltinPluginId> | undefined = toolGroups?.plugins
    ? new Set(
        [...(options.builtinPlugins ?? BUILTIN_PLUGIN_IDS)].filter((id) =>
          isPluginToolGroupEnabled(id, toolGroups),
        ),
      )
    : options.builtinPlugins;
  const registerTool = (
    name: string,
    config: JAgentDeskToolConfig,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Tool handlers are schema-validated at registration boundaries.
    handler: (input: any, context: JAgentDeskToolExecutionContext) => Promise<JAgentDeskToolResult>,
  ) => {
    builtinNames.add(name);
    const botId =
      openingLabels?.["jagentdesk.bot.id"] ??
      (callerAgentId
        ? agentManager.getAgent(callerAgentId)?.labels["jagentdesk.bot.id"]
        : undefined);
    if (
      botId &&
      ([
        "set_agent_mode",
        "update_agent",
        "respond_to_permission",
        "orchestration.bootstrap_lead",
      ].includes(name) ||
        (botScheduleTools.has(name) && botId !== scheduleBotId))
    )
      return;
    const plugin = builtinPluginForTool(name);
    if (plugin && builtinToolPlugins && !builtinToolPlugins.has(plugin)) return;
    if (!isJAgentDeskToolEnabled(options.jagentdeskToolPolicy, name)) return;
    // Paseo #11189: Settings → Tools & prompts can switch off whole core tool groups.
    if (!isToolInEnabledGroup(name, toolGroups)) return;
    const operation = hostTools.get(name);
    if (operation) {
      localHostOperations.set(name, handler);
      const original = config.inputSchema;
      const selector = {
        serverId: z
          .string()
          .min(1)
          .optional()
          .describe("Destination server ID from list_hosts; omit for this host."),
      };
      config = {
        ...config,
        inputSchema:
          original instanceof z.ZodObject
            ? original.extend(selector)
            : { ...(original as z.ZodRawShape), ...selector },
      };
      const localHandler = handler;
      handler = async ({ serverId, ...input }, context) => {
        if (!serverId || serverId === options.serverId) return localHandler(input, context);
        let registration: Awaited<ReturnType<FinishSubscriptions["register"]>> | undefined;
        let call: RemoteCallRegistration | undefined;
        // The destination resolves a short agent ID; the finish watch and the "Remote calls" entry
        // follow the full ID it found. Both are recorded before the prompt is sent (spec 39.4).
        const operationContext: HostOperationContext =
          name === "send_agent_prompt" && callerAgentId
            ? {
                ...context,
                beforeRemotePromptSend: async (resolvedAgentId, target) => {
                  call = await options.remoteAgentCalls?.().begin({
                    callerAgentId,
                    serverId,
                    agentId: resolvedAgentId,
                    kind: "prompt",
                    title: target.title,
                  });
                  if (input.notifyOnFinish !== false)
                    registration = await options
                      .remoteFinishSubscriptions?.()
                      .register({ callerAgentId, childAgentId: resolvedAgentId, serverId }, true);
                },
              }
            : context;
        try {
          const response = await hostResolver.use(serverId, (host) =>
            host[operation](input, operationContext),
          );
          if (name === "create_agent" && callerAgentId)
            await recordRemoteChild({
              caller: callerAgentId,
              serverId,
              childAgentId: (response.structuredContent as { agentId: string }).agentId,
              title: typeof input.title === "string" ? input.title : null,
              notifyOnFinish: input.notifyOnFinish !== false,
            });
          await settleRemoteDispatch(false, registration, call);
          return {
            ...response,
            structuredContent: { ...(response.structuredContent as object), serverId },
          };
        } catch (error) {
          // A definite rejection leaves the earlier records as they were; anything else may have
          // reached the destination, so it is observed.
          await settleRemoteDispatch(
            error instanceof HostOperationRejectedError,
            registration,
            call,
          );
          const failure = {
            serverId,
            error: error instanceof Error ? error.message : String(error),
            ...(error instanceof Error && "code" in error ? { code: error.code } : {}),
            ...(error instanceof Error && "outcome" in error ? { outcome: error.outcome } : {}),
          };
          return {
            isError: true,
            content: [{ type: "text", text: JSON.stringify(failure) }],
            structuredContent: failure,
          };
        }
      };
    }
    tools.set(name, {
      name,
      title: config.title,
      description: config.description ?? name,
      inputSchema: config.inputSchema,
      outputSchema: config.outputSchema,
      ...(config._meta ? { _meta: config._meta } : {}),
      handler: handler as JAgentDeskToolDefinition["handler"],
    });
  };
  const toCatalog = (): JAgentDeskToolCatalog => ({
    tools,
    getTool(name: string): JAgentDeskToolDefinition | undefined {
      return tools.get(name);
    },
    async executeTool(
      name: string,
      input: unknown,
      context: JAgentDeskToolExecutionContext = {},
    ): Promise<JAgentDeskToolResult> {
      const tool = tools.get(name);
      if (!tool) {
        throw new JAgentDeskToolInputError(`JAgentDesk tool not found: ${name}`);
      }
      const result = await tool.handler(await parseToolInput(tool, input), context);
      // ADR-0073 §2: the reminder rides on a result the agent receives anyway; no turn starts.
      const nudge =
        callerAgentId && name !== "report_progress" && !result.isError
          ? agentManager.takeProgressNudge(callerAgentId)
          : null;
      if (!nudge) return result;
      const visible = addModelVisibleStructuredContent(result);
      return { ...visible, content: [...visible.content, { type: "text", text: nudge }] };
    },
  });

  const buildCronScheduleCadence = (input: {
    cron: string | undefined;
    timezone?: string;
  }): ScheduleCadence => {
    const expression = input.cron?.trim() ?? "";
    if (!expression) {
      throw new JAgentDeskToolInputError("cron is required");
    }
    const timezone = normalizeScheduleTimeZoneArg(input.timezone);
    return {
      type: "cron",
      expression,
      ...(timezone !== undefined ? { timezone } : {}),
    };
  };

  const buildScheduleExpiry = (expiresIn: string | undefined): string | undefined => {
    return expiresIn === undefined
      ? undefined
      : new Date(Date.now() + parseDurationString(expiresIn)).toISOString();
  };

  const resolveCallerAgent = () => {
    if (!callerAgentId) {
      return null;
    }
    const parentAgent = agentManager.getAgent(callerAgentId);
    if (!parentAgent) {
      throw new JAgentDeskToolInputError(`Parent agent ${callerAgentId} not found`);
    }
    return parentAgent;
  };

  const workspaceBackgroundIntent = (background: boolean | undefined) => {
    const caller = resolveCallerAgent();
    return {
      background: inheritWorkspaceBackground(background, caller),
      callerWorkspaceId: caller?.workspaceId,
    };
  };

  const resolveCreateAgentConfig = (
    rawSystemPrompt?: string,
  ): Partial<AgentSessionConfig> | undefined => {
    const systemPrompt = rawSystemPrompt?.trim();
    return systemPrompt ? { systemPrompt } : undefined;
  };

  const resolveScopedCwd = (requestedCwd?: string, opts?: { required?: boolean }): string => {
    const callerAgent = resolveCallerAgent();
    if (callerAgent) {
      return resolveChildAgentCwd({
        parentCwd: callerAgent.cwd,
        requestedCwd,
        lockedCwd: callerContext?.lockedCwd,
        allowCustomCwd: callerContext?.allowCustomCwd ?? true,
      });
    }

    const trimmedCwd = requestedCwd?.trim();
    if (!trimmedCwd) {
      if (opts?.required) {
        throw new JAgentDeskToolInputError("cwd is required");
      }
      throw new JAgentDeskToolInputError("cwd is required outside an agent-scoped session");
    }

    return expandUserPath(trimmedCwd);
  };

  async function resolveTerminalWorkspaceId(resolvedCwd: string): Promise<string> {
    // An agent-spawned terminal belongs to the caller agent's workspace. Only if
    // the caller has no workspace do we mint one for the cwd.
    const callerAgent = callerAgentId ? agentManager.getAgent(callerAgentId) : null;
    if (callerAgent?.workspaceId) {
      return callerAgent.workspaceId;
    }

    if (!options.ensureWorkspaceForCreate) {
      if (callerAgentId) {
        throw new Error(
          `Caller agent ${callerAgentId} has no workspace and workspace minting is not configured`,
        );
      }
      throw new JAgentDeskToolInputError("workspaceId is required outside an agent-scoped session");
    }

    return options.ensureWorkspaceForCreate(resolvedCwd);
  }

  function resolveWorkspaceIdForRename(requestedWorkspaceId?: string): string {
    const explicitWorkspaceId = requestedWorkspaceId?.trim();
    if (explicitWorkspaceId) {
      return explicitWorkspaceId;
    }

    if (callerAgentId) {
      const callerAgent = resolveCallerAgent();
      if (!callerAgent?.workspaceId) {
        throw new JAgentDeskToolInputError(
          `Caller agent ${callerAgentId} has no current workspace`,
        );
      }
      return callerAgent.workspaceId;
    }
    throw new JAgentDeskToolInputError("workspaceId is required outside an agent-scoped session");
  }

  const buildCallerAgentScheduleConfigExtras = (
    callerAgent: NonNullable<ReturnType<typeof resolveCallerAgent>>,
  ): Record<string, unknown> => {
    return {
      ...(callerAgent.config.thinkingOptionId
        ? { thinkingOptionId: callerAgent.config.thinkingOptionId }
        : {}),
      ...(callerAgent.config.approvalPolicy
        ? { approvalPolicy: callerAgent.config.approvalPolicy }
        : {}),
      ...(callerAgent.config.sandboxMode ? { sandboxMode: callerAgent.config.sandboxMode } : {}),
      ...(typeof callerAgent.config.networkAccess === "boolean"
        ? { networkAccess: callerAgent.config.networkAccess }
        : {}),
      ...(typeof callerAgent.config.webSearch === "boolean"
        ? { webSearch: callerAgent.config.webSearch }
        : {}),
      ...(callerAgent.config.extra ? { extra: callerAgent.config.extra } : {}),
      ...(callerAgent.config.providerOptions
        ? { providerOptions: callerAgent.config.providerOptions }
        : {}),
      ...(callerAgent.config.systemPrompt ? { systemPrompt: callerAgent.config.systemPrompt } : {}),
      ...(callerAgent.config.mcpServers ? { mcpServers: callerAgent.config.mcpServers } : {}),
    };
  };

  const buildCallerAgentScheduleConfig = (
    callerAgent: NonNullable<ReturnType<typeof resolveCallerAgent>>,
    params?: { provider?: string; cwd?: string },
  ) => {
    const hasProviderOverride = params?.provider !== undefined;
    const resolvedProviderModel = hasProviderOverride
      ? resolveScheduleProviderAndModel({
          provider: params?.provider,
          defaultProvider: callerAgent.provider,
        })
      : null;
    const resolvedProvider = resolvedProviderModel?.provider ?? callerAgent.provider;
    let resolvedModel: string | undefined;
    if (resolvedProviderModel?.model) {
      resolvedModel = resolvedProviderModel.model;
    } else if (!hasProviderOverride && callerAgent.config.model) {
      resolvedModel = callerAgent.config.model;
    }
    return {
      provider: resolvedProvider,
      cwd: params?.cwd?.trim() ? expandUserPath(params.cwd) : callerAgent.cwd,
      ...(callerAgent.currentModeId && callerAgent.provider === resolvedProvider
        ? {
            modeId: callerAgent.currentModeId,
          }
        : {}),
      ...(resolvedModel ? { model: resolvedModel } : {}),
      ...buildCallerAgentScheduleConfigExtras(callerAgent),
    };
  };

  const resolveNewAgentScheduleTarget = (params?: {
    provider?: string;
    cwd?: string;
    isolation?: "local" | "worktree";
    archiveOnFinish?: boolean;
  }) => {
    const archiveOnFinish =
      params?.archiveOnFinish === undefined ? {} : { archiveOnFinish: params.archiveOnFinish };
    const callerAgent = resolveCallerAgent();
    if (callerAgent) {
      return {
        type: "new-agent" as const,
        config: {
          ...buildCallerAgentScheduleConfig(callerAgent, params),
          ...(params?.isolation ? { isolation: params.isolation } : {}),
          ...archiveOnFinish,
        },
      };
    }

    if (!params?.provider?.trim()) {
      throw new JAgentDeskToolInputError("provider is required when target is new-agent");
    }

    const resolvedProviderModel = resolveScheduleProviderAndModel({
      provider: params?.provider,
      defaultProvider: params.provider,
    });
    return {
      type: "new-agent" as const,
      config: {
        provider: resolvedProviderModel.provider,
        cwd: params?.cwd?.trim() ? expandUserPath(params.cwd) : process.cwd(),
        ...(resolvedProviderModel.model ? { model: resolvedProviderModel.model } : {}),
        ...(params?.isolation ? { isolation: params.isolation } : {}),
        ...archiveOnFinish,
      },
    };
  };

  async function requireScheduleTarget(
    id: string,
    type: "agent" | "new-agent",
    access: "read" | "write" = "write",
  ) {
    if (!scheduleService) {
      throw new Error("Schedule service is not configured");
    }
    let schedule: Awaited<ReturnType<ScheduleService["inspect"]>>;
    try {
      schedule = await scheduleService.inspect(id);
    } catch (error) {
      if (error instanceof ScheduleNotFoundError || error instanceof InvalidScheduleIdError) {
        throw new JAgentDeskToolInputError(error.message);
      }
      throw error;
    }
    if (schedule.target.type !== type) {
      throw new JAgentDeskToolInputError(
        type === "agent" ? `Heartbeat not found: ${id}` : `Schedule not found: ${id}`,
      );
    }
    // A bot reaches only its own automations; anyone else reads a bot's but changes it only
    // through that bot's chat (spec 37.2.6).
    if (scheduleBotId !== undefined && schedule.bot?.botId !== scheduleBotId) {
      throw new JAgentDeskToolInputError(`Schedule not found: ${id}`);
    }
    if (scheduleBotId === undefined && schedule.bot && access === "write") {
      throw new JAgentDeskToolInputError(
        `Schedule ${id} is a bot's automation; change it in that bot's chat`,
      );
    }
    return schedule;
  }

  async function runScheduleAction<T>(action: () => Promise<T>): Promise<T> {
    try {
      return await action();
    } catch (error) {
      if (error instanceof ScheduleStateConflictError || error instanceof InvalidScheduleIdError) {
        throw new JAgentDeskToolInputError(error.message);
      }
      throw error;
    }
  }

  async function requireCallerHeartbeat(id: string) {
    if (!callerAgentId) {
      throw new JAgentDeskToolInputError("Heartbeat operations require an agent-scoped session");
    }
    const schedule = await requireScheduleTarget(id, "agent");
    if (schedule.target.type !== "agent" || schedule.target.agentId !== callerAgentId) {
      throw new JAgentDeskToolInputError(
        `Heartbeat ${id} does not belong to caller ${callerAgentId}`,
      );
    }
    return schedule;
  }
  const ProviderModelInputSchema = AgentProviderEnum.trim()
    .refine((value) => value.includes("/"), {
      message: "provider must be provider/model, for example codex/gpt-5.4",
    })
    .refine(
      (value) => {
        if (!value.includes("/")) {
          return true;
        }
        try {
          resolveRequiredProviderModel(value);
          return true;
        } catch {
          return false;
        }
      },
      { message: "provider must be provider/model, for example codex/gpt-5.4" },
    );
  const ProviderOrProviderModelInputSchema = AgentProviderEnum.trim()
    .min(1, "provider is required")
    .refine(
      (value) => {
        if (!value.includes("/")) {
          return true;
        }
        try {
          resolveRequiredProviderModel(value);
          return true;
        } catch {
          return false;
        }
      },
      { message: "provider must be provider or provider/model, for example codex/gpt-5.4" },
    );
  const CreateAgentSettingsInputSchema = z
    .object({
      modeId: z.string().optional().describe("Session mode to configure before the first run."),
      thinkingOptionId: z.string().optional().describe("Thinking option ID."),
      features: z
        .record(z.string(), z.unknown())
        .optional()
        .describe("Provider-specific feature values, for example { fast_mode: true } for Codex."),
      systemPrompt: z
        .string()
        .optional()
        .describe("Optional system prompt applied to the new agent."),
    })
    .strict();
  const UpdateAgentSettingsInputSchema = z
    .object({
      modeId: z.string().optional().describe("Session mode ID."),
      model: z.string().nullable().optional().describe("Model ID. Pass null to clear."),
      thinkingOptionId: z
        .string()
        .nullable()
        .optional()
        .describe("Thinking option ID. Pass null to clear."),
      features: z
        .record(z.string(), z.unknown())
        .optional()
        .describe("Provider-specific feature values, for example { fast_mode: true } for Codex."),
    })
    .strict();
  const InspectProviderSettingsInputSchema = z
    .object({
      modeId: z.string().optional().describe("Draft session mode ID."),
      model: z.string().optional().describe("Draft model ID."),
      thinkingOptionId: z.string().optional().describe("Draft thinking option ID."),
      features: z
        .record(z.string(), z.unknown())
        .optional()
        .describe("Draft provider feature values."),
    })
    .strict();
  const AgentRelationshipInputSchema = z.discriminatedUnion("kind", [
    z
      .object({ kind: z.literal("subagent") })
      .strict()
      .describe("Create a child agent under this agent's subagent track."),
    z
      .object({ kind: z.literal("detached") })
      .strict()
      .describe("Create a root agent that does not appear in this agent's subagent track."),
  ]);
  const AgentCreateWorktreeTargetInputSchema = z.discriminatedUnion("kind", [
    z
      .object({
        kind: z.literal("branch-off"),
        worktreeSlug: z
          .string()
          .min(1)
          .optional()
          .describe("Optional worktree slug/path label. Omit to let JAgentDesk generate one."),
        branchName: z
          .string()
          .min(1)
          .optional()
          .describe("Optional git branch name. Defaults to the worktree slug."),
        baseBranch: z
          .string()
          .min(1)
          .optional()
          .describe("Optional base branch. Defaults to the repository default branch."),
      })
      .strict()
      .describe("Create a new branch in a new JAgentDesk worktree."),
    z
      .object({
        kind: z.literal("checkout-branch"),
        branch: z.string().min(1).describe("Existing branch to check out."),
      })
      .strict()
      .describe("Check out an existing branch in a new JAgentDesk worktree."),
    z
      .object({
        kind: z.literal("checkout-pr"),
        githubPrNumber: z.number().int().positive().describe("GitHub pull request number."),
      })
      .strict()
      .describe("Check out a GitHub pull request in a new JAgentDesk worktree."),
  ]);
  const AgentWorkspaceInputSchema = z.discriminatedUnion("kind", [
    z
      .object({
        kind: z.literal("current"),
        cwd: z.string().optional().describe("Optional runtime cwd. Defaults to the caller's cwd."),
      })
      .strict()
      .describe("Use the caller's current workspace."),
    z
      .object({
        kind: z.literal("existing"),
        workspaceId: z.string().min(1).describe("Existing workspace id to attach the agent to."),
        cwd: z
          .string()
          .optional()
          .describe("Optional runtime cwd. Defaults to the existing workspace cwd."),
      })
      .strict()
      .describe("Attach the agent to an existing workspace."),
    z
      .object({
        kind: z.literal("create"),
        source: z.discriminatedUnion("kind", [
          z
            .object({
              kind: z.literal("directory"),
              path: z
                .string()
                .optional()
                .describe("Optional directory path. Defaults to the caller's cwd."),
            })
            .strict(),
          z
            .object({
              kind: z.literal("worktree"),
              cwd: z
                .string()
                .optional()
                .describe("Optional source repository. Defaults to the caller's cwd."),
              target: AgentCreateWorktreeTargetInputSchema,
            })
            .strict(),
        ]),
      })
      .strict()
      .describe("Create a new workspace for the agent."),
  ]);
  const commonCreateAgentFields = {
    title: z
      .string()
      .trim()
      .min(1, "Title is required")
      .max(60, "Title must be 60 characters or fewer")
      .describe("Short descriptive title (<= 60 chars) summarizing the agent's focus."),
    provider: ProviderModelInputSchema.describe(
      "Required provider/model pair, for example codex/gpt-5.4.",
    ),
    labels: z.record(z.string(), z.string()).optional().describe("Labels to set on the agent"),
    settings: CreateAgentSettingsInputSchema.optional().describe(
      "Initial runtime settings for the new agent.",
    ),
    initialPrompt: z
      .string()
      .trim()
      .min(1, "initialPrompt is required")
      .describe("Required first task to run immediately after creation."),
    background: z
      .boolean()
      .optional()
      .describe(
        "Hide the agent from the app: no tab, no list entry, no notification. It has nothing to do with waiting: create_agent always returns at once. Ignored with the serverId of another host, where agents are always visible. Inherits your visibility when omitted. Set it only when the user asks for a hidden agent.",
      ),
  };
  const legacyCreateAgentPlacementFields = {
    relationship: AgentRelationshipInputSchema.describe(
      "Whether the created agent is a subagent under you or a detached root agent.",
    ),
    workspace: AgentWorkspaceInputSchema.describe(
      "Workspace ownership/location for the created agent.",
    ),
  };
  const canonicalCreateAgentFields = {
    ...commonCreateAgentFields,
    workspaceId: z
      .string()
      .min(1)
      .optional()
      .describe(
        "Existing workspace id. Agent-scoped calls default to the caller workspace; top-level calls create a new local workspace when omitted.",
      ),
  };
  const agentToAgentInputSchema = {
    ...canonicalCreateAgentFields,
    notifyOnFinish: z
      .boolean()
      .optional()
      .default(true)
      .describe(
        "Get notified when the created agent finishes, errors, or needs permission. Set false only for truly fire-and-forget agents.",
      ),
  };
  const canonicalTopLevelInputSchema = {
    ...canonicalCreateAgentFields,
    background: z
      .boolean()
      .optional()
      .default(false)
      .describe(
        "Run agent in background. If false (default), waits for completion or permission request. If true, returns immediately.",
      ),
    notifyOnFinish: z
      .boolean()
      .optional()
      .default(false)
      .describe(
        "Agent-scoped only: get notified when the created agent finishes, errors, or needs permission.",
      ),
  };
  const legacyAgentToAgentInputSchema = {
    ...commonCreateAgentFields,
    ...legacyCreateAgentPlacementFields,
    notifyOnFinish: agentToAgentInputSchema.notifyOnFinish,
  };
  const legacyTopLevelCreateAgentInputSchema = {
    ...commonCreateAgentFields,
    relationship: legacyCreateAgentPlacementFields.relationship.optional(),
    workspace: legacyCreateAgentPlacementFields.workspace.optional(),
    background: canonicalTopLevelInputSchema.background,
    notifyOnFinish: canonicalTopLevelInputSchema.notifyOnFinish,
    cwd: z
      .string()
      .optional()
      .describe("Legacy top-level working directory. Prefer workspace.source.path."),
    mode: z.string().optional().describe("Legacy session mode ID. Prefer settings.modeId."),
    thinking: z
      .string()
      .optional()
      .describe("Legacy thinking option ID. Prefer settings.thinkingOptionId."),
    features: z
      .record(z.string(), z.unknown())
      .optional()
      .describe("Legacy feature values. Prefer settings.features."),
    worktreeName: z
      .string()
      .min(1)
      .optional()
      .describe("Legacy worktree slug. Prefer workspace.source.target.worktreeSlug."),
    branchName: z
      .string()
      .min(1)
      .optional()
      .describe("Legacy branch name. Prefer workspace.source.target.branchName."),
    baseBranch: z
      .string()
      .min(1)
      .optional()
      .describe("Legacy base branch. Prefer workspace.source.target.baseBranch."),
    refName: z
      .string()
      .min(1)
      .optional()
      .describe("Legacy branch/ref to check out. Prefer workspace.source.target.branch."),
    githubPrNumber: z
      .number()
      .int()
      .positive()
      .optional()
      .describe("Legacy GitHub PR number. Prefer workspace.source.target.githubPrNumber."),
  };
  const createAgentInputSchema = z
    .object(scope === "agent" ? agentToAgentInputSchema : canonicalTopLevelInputSchema)
    .passthrough();
  const agentToAgentCreateAgentArgsSchema = z.object(agentToAgentInputSchema).strict();
  const legacyAgentToAgentCreateAgentArgsSchema = z.object(legacyAgentToAgentInputSchema).strict();
  const canonicalTopLevelCreateAgentArgsSchema = z.object(canonicalTopLevelInputSchema).strict();
  const legacyTopLevelCreateAgentArgsSchema = z
    .object(legacyTopLevelCreateAgentInputSchema)
    .strict();
  const commonSendAgentPromptInputSchema = {
    agentId: AGENT_ID_INPUT_SCHEMA,
    prompt: z.string(),
    sessionMode: z.string().optional().describe("Optional mode to set before running the prompt."),
    skillIds: z
      .array(z.string())
      .optional()
      .describe(
        "Skill ids (from the Skills screen / create_skill) to invoke for this turn; the daemon prefixes the provider's native skill invocation.",
      ),
    activeTurnBehavior: AgentActiveTurnBehaviorSchema.optional().describe(
      'Default "steer": the message joins the running turn, or waits until the turn ends if the provider cannot steer. "queue": the message waits until the running turn ends. "interrupt": the running turn stops and a new turn starts with the message. A steer or interrupt carries earlier agent-queued messages ahead of it (never human-queued items), in order.',
    ),
  };
  const agentToAgentSendAgentPromptInputSchema = {
    ...commonSendAgentPromptInputSchema,
    background: z
      .boolean()
      .optional()
      .default(true)
      .describe(
        "Run agent in background. Agent-scoped default is true so you can continue until the finish notification arrives. Set false only when you need a blocking response.",
      ),
    notifyOnFinish: z
      .boolean()
      .optional()
      .default(true)
      .describe(
        "Get notified when the prompted agent finishes, errors, or needs permission. Set false only for truly fire-and-forget prompts.",
      ),
  };
  const topLevelSendAgentPromptInputSchema = {
    ...commonSendAgentPromptInputSchema,
    activeTurnBehavior: ActiveTurnBehaviorSchema.optional().describe(
      'Default "interrupt": the running turn stops and a new turn starts with the prompt. "steer": the prompt joins the running turn; a provider that cannot steer interrupts the turn instead.',
    ),
    background: z
      .boolean()
      .optional()
      .default(false)
      .describe(
        "Run agent in background. If false (default), waits for completion or permission request. If true, returns immediately.",
      ),
    notifyOnFinish: z
      .boolean()
      .optional()
      .default(false)
      .describe(
        "Agent-scoped only: get notified when the prompted agent finishes, errors, or needs permission.",
      ),
  };
  const sendAgentPromptInputSchema =
    scope === "agent" ? agentToAgentSendAgentPromptInputSchema : topLevelSendAgentPromptInputSchema;
  const inspectProviderInputSchema = {
    provider: ProviderOrProviderModelInputSchema.describe(
      "Provider ID, optionally with a model ID (for example codex or codex/gpt-5.4).",
    ),
    cwd: z
      .string()
      .optional()
      .describe("Working directory used to resolve provider feature availability."),
    settings: InspectProviderSettingsInputSchema.optional().describe(
      "Draft provider settings used to compute available features.",
    ),
  };
  type AgentToAgentCreateAgentArgs = z.infer<typeof agentToAgentCreateAgentArgsSchema>;
  type LegacyAgentToAgentCreateAgentArgs = z.infer<typeof legacyAgentToAgentCreateAgentArgsSchema>;
  type TopLevelCreateAgentArgs = z.infer<typeof canonicalTopLevelCreateAgentArgsSchema>;
  type LegacyTopLevelCreateAgentArgs = z.infer<typeof legacyTopLevelCreateAgentArgsSchema>;

  const registerSpeakTool = () => {
    registerTool(
      "speak",
      {
        title: "Speak",
        description:
          "Speak text to the user via daemon-managed voice output. Blocks until playback completes.",
        inputSchema: {
          text: z
            .string()
            .trim()
            .min(1, "text is required")
            .max(4000, "text must be 4000 characters or fewer"),
        },
        outputSchema: {
          ok: z.boolean(),
        },
      },
      async (args, context) => {
        if (!callerAgentId) {
          throw new JAgentDeskToolInputError(
            "speak is only available to agent-scoped tool sessions",
          );
        }
        const handler = resolveSpeakHandler?.(callerAgentId) ?? null;
        if (!handler) {
          throw new JAgentDeskToolInputError(
            `No speak handler registered for your session '${callerAgentId}'`,
          );
        }
        await handler({
          text: args.text,
          callerAgentId,
          signal: context?.signal,
        });
        return {
          content: [],
          structuredContent: ensureValidJson({ ok: true }),
        };
      },
    );
  };

  // Voice-only (Paseo #11161): an agent in voice mode with agent tools off gets `speak` and
  // nothing else.
  if (options.voiceOnly) {
    registerSpeakTool();
    return toCatalog();
  }

  if (orchestrationRuntime && callerAgentId && callerOrchestrationContext) {
    registerOrchestrationTools({
      registerTool,
      orchestrationRuntime,
      callerAgentId,
      callerOrchestrationContext,
      callerContext,
    });
  }

  // Kubectl tools are core cluster functionality and must be available to every
  // agent (the k8s chat agent relies on them). Register them BEFORE the
  // voice-only early return below — otherwise a voice-only session silently
  // drops kubectl_get/kubectl_apply and the agent falls back to shelling out.
  const builtinToolContext: BuiltinToolContext = {
    callerAgentId: callerAgentId ?? null,
    callerLabels: () => (callerAgentId ? agentManager.getAgent(callerAgentId)?.labels : undefined),
    callerAgentTitle: () => {
      // A managed agent keeps its title in its config (the device header, the owner's consent
      // dialog and "Device in use by …" showed every agent as "Agent").
      const title = callerAgentId ? agentManager.getAgent(callerAgentId)?.config.title : null;
      return typeof title === "string" && title.trim() ? title : null;
    },
    requestPermission: (agentId: string, request: BuiltinHostToolPermissionRequest) =>
      options.requestHostToolPermission
        ? options.requestHostToolPermission(agentId, request)
        : agentManager.requestHostToolPermission(agentId, request),
    service:
      options.builtinDaemon?.service ?? builtinServerRegistry.lookup(options.jagentdeskHome ?? ""),
    provided: options.builtinDaemon?.provided ?? builtinServerRegistry.provided,
    requestHostToolPermission: options.requestHostToolPermission,
    clusters: options.clusterRegistry,
    databases: options.databaseRegistry,
    services: options.builtinServices,
    daemon: options.builtinDaemon,
    agentManager,
    resolveCallerAgent: () => resolveCallerAgent(),
    browser: {
      enabled: options.browserToolsEnabled === true,
      broker: options.browserToolsBroker ?? null,
      fingerprintProfiles: options.browserFingerprintProfiles ?? null,
    },
  };
  const reserveBuiltinTool = (name: string) => builtinNames.add(name);
  // Keep the catalog order: kubectl_*, sql_*, docker_*, then the SSH, remote and provider tools.
  const earlyBuiltinTools: BuiltinPluginId[] = [
    "clusters",
    "databases",
    "docker",
    "ssh-servers",
    "remote-tasks",
    "custom-providers",
  ];
  // Last: the agentic browser's tools, then skill authoring.
  const trailingBuiltinTools: BuiltinPluginId[] = ["browser-tools", "skills"];
  builtinServerRegistry.registerAgentTools(
    builtinToolPlugins,
    registerTool,
    reserveBuiltinTool,
    builtinToolContext,
    { only: earlyBuiltinTools },
  );
  builtinServerRegistry.registerAgentTools(
    builtinToolPlugins,
    registerTool,
    reserveBuiltinTool,
    builtinToolContext,
    "accounts",
  );
  if (options.botAgentTools) {
    for (const tool of options.botAgentTools(callerAgentId ?? null))
      registerTool(
        tool.name,
        { title: tool.title, description: tool.description, inputSchema: tool.inputSchema },
        tool.handler,
      );
  }
  builtinServerRegistry.registerAgentTools(
    builtinToolPlugins,
    registerTool,
    reserveBuiltinTool,
    builtinToolContext,
    "integrations",
  );
  // Device, workbench and forge tools: available to every agent.
  builtinServerRegistry.registerAgentTools(
    builtinToolPlugins,
    registerTool,
    reserveBuiltinTool,
    builtinToolContext,
    "late",
  );
  // Argo CD (spec 30.4) and any later default-slot feature tools follow Forge Hub.
  builtinServerRegistry.registerAgentTools(
    builtinToolPlugins,
    registerTool,
    reserveBuiltinTool,
    builtinToolContext,
    { except: [...earlyBuiltinTools, ...trailingBuiltinTools] },
  );

  if (options.enableVoiceTools || callerContext?.enableVoiceTools) {
    registerSpeakTool();
  }

  // Skill authoring is a normal chat-agent capability (not gated behind a
  // workspace/DB/cluster).
  builtinServerRegistry.registerAgentTools(
    builtinToolPlugins,
    registerTool,
    reserveBuiltinTool,
    builtinToolContext,
    { only: trailingBuiltinTools },
  );

  if (scope === "agent" && callerAgentId && options.hostToolGroups) {
    registerHostToolGroupTools({
      registerTool,
      groups: options.hostToolGroups,
      callerAgentId,
      requestPermission: (agentId, request) =>
        options.requestHostToolPermission
          ? options.requestHostToolPermission(agentId, request)
          : agentManager.requestHostToolPermission(agentId, request),
    });
  }

  registerTool(
    "list_hosts",
    {
      title: "List hosts",
      description:
        'List this daemon and the other hosts whose agents you can call. Pass a host\'s serverId to create_agent, send_agent_prompt, list_agents, get_agent_status, get_agent_activity, list_workspaces or create_workspace to act on that host; only a host with status "connected" answers right away.',
      inputSchema: {},
    },
    async () => {
      const directory = await hostResolver.directory();
      return {
        content: [],
        structuredContent: {
          hosts: ensureValidJson([
            { serverId: directory.self.serverId, label: directory.self.label, status: "connected" },
            // A disabled registration is not callable, so it is not listed (spec 39.4).
            ...directory.hosts
              .filter((host) => host.enabled)
              .map((host) => ({
                serverId: host.serverId,
                label: host.label,
                status: host.status,
              })),
          ]),
        },
      };
    },
  );
  registerTool(
    "create_workspace",
    {
      title: "Create workspace",
      description:
        "Create a workspace using an existing local checkout or a new JAgentDesk-managed worktree.",
      inputSchema: {
        isolation: z.enum(["local", "worktree"]),
        path: z
          .string()
          .optional()
          .describe(
            "Local directory or source checkout. Defaults to your current workspace. Local isolation adopts an existing directory and never creates one.",
          ),
        projectId: z.string().optional().describe("Existing project id to own the workspace."),
        title: z.string().trim().min(1).optional(),
        background: z
          .boolean()
          .optional()
          .describe(
            "Hide the workspace from the app. It has nothing to do with waiting. Ignored with the serverId of another host, where workspaces are always visible. Inherits your visibility when omitted. Set it only when the user asks for a hidden workspace.",
          ),
        mode: z
          .enum(["branch-off", "checkout-branch", "checkout-pr"])
          .optional()
          .describe("Worktree creation mode. Defaults to branch-off."),
        worktreeSlug: z.string().trim().min(1).optional(),
        branchName: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe("New branch name for branch-off mode."),
        baseBranch: z.string().trim().min(1).optional().describe("Base ref for branch-off mode."),
        branch: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe("Existing branch for checkout-branch mode."),
        prNumber: z
          .number()
          .int()
          .positive()
          .optional()
          .describe("Pull request or change request number for checkout-pr mode."),
        forge: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe("Forge for checkout-pr mode. Defaults to the source checkout."),
        metadata: z
          .record(z.string(), z.unknown())
          .optional()
          .describe(
            "Optional structured metadata to attach to the workspace (top-level JSON keys; null values are omitted). Common keys include issues (array of issue URLs or refs) and body/summary/notes; any JSON-serializable custom keys are allowed.",
          ),
      },
      outputSchema: WorkspaceAutomationSummarySchema.shape,
    },
    async ({
      isolation,
      path,
      projectId,
      title,
      background,
      mode,
      worktreeSlug,
      branchName,
      baseBranch,
      branch,
      prNumber,
      forge,
      metadata,
    }) => {
      const initialMetadata =
        metadata !== undefined
          ? applyRecordPatch<JsonValue>({}, validateWorkspaceMetadataPatch(metadata))
          : undefined;
      let workspace: PersistedWorkspaceRecord;
      if (isolation === "local") {
        const cwd = resolveScopedCwd(path, { required: true });
        if (!(await isExistingDirectory(cwd))) {
          throw new JAgentDeskToolInputError(`Directory not found: ${cwd}`);
        }
        assertOptionsAbsent(
          [
            ["mode", mode],
            ["worktreeSlug", worktreeSlug],
            ["branchName", branchName],
            ["baseBranch", baseBranch],
            ["branch", branch],
            ["prNumber", prNumber],
            ["forge", forge],
          ],
          "Worktree options require isolation worktree",
        );
        if (!options.createDirectoryWorkspace) {
          throw new Error("Workspace provisioning is not configured");
        }
        workspace = await options.createDirectoryWorkspace(cwd, title, projectId, {
          ...workspaceBackgroundIntent(background),
          ...(initialMetadata !== undefined ? { metadata: initialMetadata } : {}),
        });
      } else {
        let cwd =
          path !== undefined || !projectId ? resolveScopedCwd(path, { required: true }) : null;
        if (!cwd) {
          if (!options.projectRegistry) {
            throw new Error("Project registry is not configured");
          }
          cwd = await resolveWorktreeSourceCwd({ projectId }, options.projectRegistry);
        }
        const worktreeTarget = resolveWorkspaceWorktreeTarget({
          mode,
          worktreeSlug,
          branchName,
          baseBranch,
          branch,
          prNumber,
          forge,
        });
        const result = await createJAgentDeskWorktreeCommand(
          {
            jagentdeskHome: options.jagentdeskHome,
            worktreesRoot: options.worktreesRoot,
            createJAgentDeskWorktreeWorkflow: options.createJAgentDeskWorktree,
          },
          {
            cwd,
            ...(projectId ? { projectId } : {}),
            ...(worktreeSlug ? { worktreeSlug } : {}),
            ...worktreeTarget,
            ...(title ? { title } : {}),
            ...(initialMetadata !== undefined ? { metadata: initialMetadata } : {}),
            ...workspaceBackgroundIntent(background),
            // The calling agent asked for this worktree (ADR-0067 "Created by").
            ...(callerAgentId
              ? { createdBy: { kind: "agent" as const, agentId: callerAgentId } }
              : {}),
          },
        );
        if (!result.ok) {
          throw result.cause;
        }
        workspace = result.createdWorktree.workspace;
      }

      return {
        content: [],
        structuredContent: ensureValidJson(toWorkspaceAutomationSummary(workspace)),
      };
    },
  );

  if (callerAgentId) {
    registerTool(
      "list_child_providers",
      {
        title: "List child providers",
        description:
          "List the providers and models you may use for a child agent on a provider other than your " +
          "own, with the share of usage quota each has left (remainingPercent, resetsAt). The entry " +
          "with the most quota left is marked suggested; pick it unless the task needs a specific " +
          "model. When enabled is false, child agents run on your own provider unless the user named " +
          "another one.",
        inputSchema: {},
        outputSchema: {
          enabled: z.boolean(),
          parentProvider: z.string(),
          entries: z.array(
            z.object({
              provider: z.string(),
              model: z.string().nullable(),
              remainingPercent: z.number().nullable(),
              resetsAt: z.string().nullable(),
              suggested: z.boolean(),
            }),
          ),
        },
      },
      async () => ({
        content: [],
        structuredContent: ensureValidJson(await agentManager.listChildProviders(callerAgentId)),
      }),
    );

    registerTool(
      "update_session_ledger",
      {
        title: "Update session ledger",
        description:
          "Record the current goal (the task the user is giving you now), decisions (with a one-line " +
          "reason), open or finished work items, and the next step in this session's ledger. The ledger " +
          "is what another model reads if this session moves to a different provider, and JAgentDesk " +
          "repeats its goal and next step to you every turn. Entries are merged: decisions and open items " +
          'are appended, an item sent as {"text", "done": true} is closed, goal and nextStep replace the ' +
          "previous ones.",
        inputSchema: SessionLedgerUpdateInputSchema.shape,
        outputSchema: {
          added: z.object({ decisions: z.number(), openItems: z.number() }),
          closed: z.number(),
          goalChanged: z.boolean(),
          nextStepChanged: z.boolean(),
          openItems: z.array(z.object({ id: z.string(), text: z.string() })),
        },
      },
      async (input) => {
        const result = await agentManager.updateSessionLedger(
          callerAgentId,
          SessionLedgerUpdateInputSchema.parse(input),
        );
        const openItems = result.ledger.openItems
          .filter((item) => item.closedSeq == null)
          .map((item) => ({ id: item.id, text: item.text }));
        return {
          content: [],
          structuredContent: ensureValidJson({
            added: result.added,
            closed: result.closed,
            goalChanged: result.goalChanged,
            nextStepChanged: result.nextStepChanged,
            openItems,
          }),
        };
      },
    );
  }

  if (callerAgentId) {
    registerTool(
      "export_handoff",
      {
        title: "Export handoff for another machine",
        description:
          "Write this session's handoff (goal, decisions, open items, recent requests, changed files) " +
          "to a file in the workspace, by default .jagentdesk/handoff.md. Use it before the user's " +
          "computer sleeps or goes offline and the work should go on elsewhere: remote_run sends the " +
          "file with the workspace to a device or SSH target, and a provider CLI there can continue " +
          "from it as a background job, for example " +
          '`codex exec --skip-git-repo-check "$(cat .jagentdesk/handoff.md)"`. Read the result later ' +
          "with remote_job_output. This call does not use a model.",
        inputSchema: { path: z.string().min(1).max(512).optional() },
        outputSchema: {
          path: z.string(),
          relativePath: z.string(),
          estimatedTokens: z.number(),
        },
      },
      async (input) => ({
        content: [],
        structuredContent: ensureValidJson(
          await agentManager.exportHandoffFile(callerAgentId, input.path),
        ),
      }),
    );
  }

  if (callerAgentId) {
    const indexRoot = () => resolveScopedCwd(undefined, { required: true });
    registerTool(
      "project_map",
      {
        title: "Project map",
        description:
          "A brief of the workspace built without a model: how many code files, the main folders, " +
          "and the most imported files with what they export. Call it first in a project you do not " +
          "know, instead of listing the tree or opening files to look around.",
        inputSchema: {
          under: z
            .string()
            .max(512)
            .optional()
            .describe("Only this folder, relative to the workspace."),
          maxTokens: z.number().int().min(200).max(6000).optional().describe("Default 1500."),
        },
      },
      async ({ under, maxTokens }) => ({
        content: [
          {
            type: "text" as const,
            text: renderProjectMap(await getProjectIndex(indexRoot()), { under, maxTokens }),
          },
        ],
      }),
    );
    registerTool(
      "find_symbol",
      {
        title: "Find symbol",
        description:
          "Where a function, class, type or constant is defined in the workspace: file, line and the " +
          "definition line. Exact names first, then names containing the text. Cheaper than grep " +
          "followed by opening files.",
        inputSchema: {
          name: z.string().min(2).max(200),
          limit: z.number().int().min(1).max(50).optional(),
        },
      },
      async ({ name, limit }) => {
        const found = findSymbol(await getProjectIndex(indexRoot()), name, limit ?? 10);
        const text = found.length
          ? found.map((row) => `${row.file}:${row.line} ${row.signature}`).join("\n")
          : `No definition named or containing "${name}" in the indexed code files.`;
        return { content: [{ type: "text" as const, text }] };
      },
    );
    registerTool(
      "file_outline",
      {
        title: "File outline",
        description:
          "The top-level definitions of one file with their line numbers, so you can read only the " +
          "lines you need from a large file.",
        inputSchema: { path: z.string().min(1).max(1024).describe("Relative to the workspace.") },
      },
      async ({ path: file }) => {
        const outline = fileOutline(await getProjectIndex(indexRoot()), file);
        const text = outline
          ? [
              `${file}: ${outline.lines} lines, ${outline.symbols.length} top-level definitions`,
              ...outline.symbols.map((symbol) => `${symbol.line}: ${symbol.signature}`),
            ].join("\n")
          : `${file} is not an indexed code file in this workspace.`;
        return { content: [{ type: "text" as const, text }] };
      },
    );
  }

  if (callerAgentId) {
    registerTool(
      "report_progress",
      {
        title: "Report progress",
        description:
          "Show the user where multi-part work stands, as a board of parts. Each call replaces the " +
          "whole board (earlier boards stay in its history), so send every part. status is one of " +
          "todo, doing, waiting, done, blocked, failed; use done for what is finished, doing for what " +
          "runs now, waitingOn for what you wait for, and progress {current, total} for counted " +
          "steps. next lists the steps after this. Call it when you start multi-part work, whenever " +
          "a part changes status or a phase ends, and before you wait for a long time.",
        inputSchema: ReportProgressInputSchema.shape,
        outputSchema: {
          revision: z.number(),
          done: z.number(),
          total: z.number(),
        },
      },
      async (input) => {
        const board = await agentManager.progress.report(
          callerAgentId,
          ReportProgressInputSchema.parse(input),
        );
        return {
          content: [],
          structuredContent: ensureValidJson({
            revision: board.revision,
            done: board.items.filter((item) => item.status === "done").length,
            total: board.items.length,
          }),
        };
      },
    );
  }

  registerTool(
    "jagentdesk_read_rolled_over_transcript",
    {
      title: "Read rolled-over transcript",
      description:
        "Read back part of the timeline of a session this agent rolled over away from (spec 49 " +
        "demand paging). Pass the sessionId of a rolled-over session; fromSeq is where to start " +
        "(default: the session's first seq) and limit the maximum number of rows. Rows come back " +
        "in seq order, at most 50,000 characters per call; when truncated is true, continue from " +
        "nextSeq. Use it to look up a detail from before the rollover instead of guessing.",
      inputSchema: {
        sessionId: z.string().min(1),
        fromSeq: z.number().int().optional(),
        limit: z.number().int().optional(),
      },
      outputSchema: {
        sessionId: z.string(),
        rows: z.array(z.object({ seq: z.number(), text: z.string() })),
        truncated: z.boolean(),
        nextSeq: z.number().nullable(),
      },
    },
    async ({ sessionId, fromSeq, limit }) => {
      if (!callerAgentId) throw new Error("This tool runs inside an agent session only");
      const result = await agentManager.readRolledOverTranscript(callerAgentId, sessionId, {
        fromSeq,
        limit,
      });
      return {
        content: [],
        structuredContent: ensureValidJson(result),
      };
    },
  );

  registerTool(
    "list_workspaces",
    {
      title: "List workspaces",
      description: "List active workspaces.",
      inputSchema: { includeBackground: z.boolean().optional().default(false) },
      outputSchema: { workspaces: z.array(WorkspaceAutomationSummarySchema) },
    },
    async ({ includeBackground = false }) => {
      if (!options.workspaceRegistry) {
        throw new Error("Workspace registry is not configured");
      }
      const workspaces = (await options.workspaceRegistry.list())
        .filter(
          (workspace) => !workspace.archivedAt && (includeBackground || !workspace.background),
        )
        .map(toWorkspaceAutomationSummary);
      return {
        content: [],
        structuredContent: ensureValidJson({ workspaces }),
      };
    },
  );

  registerTool(
    "archive_workspace",
    {
      title: "Archive workspace",
      description:
        "Archive a workspace. Keep worktrees with uncommitted changes unless force is true.",
      inputSchema: { workspaceId: z.string().min(1), force: z.boolean().optional() },
      outputSchema: {
        workspaceId: z.string(),
        archivedAgentIds: z.array(z.string()),
        removedDirectory: z.boolean(),
        directoryLeftBehind: z.object({ path: z.string(), reason: z.string() }).optional(),
      },
    },
    async ({ workspaceId, force }) => {
      if (!options.listActiveWorkspaces) {
        throw new Error("Active workspace lister is required to archive workspaces");
      }
      const workspace = await requireActiveWorkspaceForArchive(
        { listActiveWorkspaces: options.listActiveWorkspaces },
        workspaceId,
      );
      const result = await archiveByScope(
        archiveWorktreeDependencies(options, {
          agentManager,
          agentStorage,
          terminalManager: terminalManager ?? null,
          logger: childLogger,
        }),
        {
          requestId: "mcp:archive_workspace",
          force,
          scope: { kind: "workspace", workspaceId: workspace.workspaceId },
        },
      );
      return {
        content: [],
        structuredContent: ensureValidJson({
          workspaceId,
          archivedAgentIds: result.archivedAgentIds,
          removedDirectory: result.removedDirectory,
          ...(result.directoryLeftBehind
            ? { directoryLeftBehind: result.directoryLeftBehind }
            : {}),
        }),
      };
    },
  );

  // Paseo #11862: agent callers stay within their mode ceiling and cannot write reserved labels.
  async function assertCreateWithinCallerPolicy(input: {
    provider: string;
    cwd: string | undefined;
    labels: Record<string, string> | undefined;
    settings: { modeId?: string; features?: ProviderOptions } | undefined;
    inheritedProviderOptions: ProviderOptions | undefined;
  }): Promise<void> {
    callerPolicy.assertMutableLabels(input.labels);
  }

  async function assertSessionModeWithinCallerPolicy(
    agentId: string,
    sessionMode: string | undefined,
  ): Promise<void> {
    if (sessionMode === undefined) return;
    // An unknown agent is reported by the send itself.
    if (!agentManager.getAgent(agentId) && !(await agentStorage.get(agentId))) return;
    await callerPolicy.assertSelfWithinCeiling({ agentId, modeId: sessionMode });
  }

  registerTool(
    "create_agent",
    {
      title: "Create agent",
      description:
        "Create an agent. Agent-scoped creation defaults to your workspace and creates your subagent. Top-level creation without workspaceId creates a new local workspace. Requires provider/model (for example codex/gpt-5.4) and an initial prompt. For a different provider, set settings.modeId from inspect_provider; omission is accepted for targets with no modes and for unattended execution supported by the target. Do not guess; call list_providers and list_models first if uncertain.",
      inputSchema: createAgentInputSchema,
      outputSchema: {
        agentId: z.string(),
        type: AgentProviderEnum,
        status: AgentStatusEnum,
        cwd: z.string(),
        workspaceId: z.string().optional(),
        currentModeId: z.string().nullable(),
        availableModes: z.array(ProviderModeSchema),
        lastMessage: z.string().nullable().optional(),
        permission: AgentPermissionRequestPayloadSchema.nullable().optional(),
        guidance: z.string().optional(),
      },
    },
    async (args: unknown) => {
      if (callerOrchestrationContext) {
        throw new Error(
          `Orchestration ${callerOrchestrationContext.role} cannot use generic create_agent; use the role-scoped orchestration tool`,
        );
      }
      const resolvedArgs = await resolveCreateAgentToolArgs(args);
      const { parsedArgs, worktree } = resolvedArgs;
      const settings = parsedArgs.settings ?? {};
      const createConfig = resolveCreateAgentConfig(settings.systemPrompt);
      await assertCreateWithinCallerPolicy({
        provider: parsedArgs.provider,
        cwd: resolvedArgs.cwd,
        labels: parsedArgs.labels,
        settings,
        inheritedProviderOptions: createConfig?.providerOptions,
      });
      const initialPrompt = await withChildProviderHandoff(
        parsedArgs.provider,
        parsedArgs.initialPrompt,
      );
      let requestedBackground: boolean;
      let notifyOnFinish: boolean;
      if (resolvedArgs.kind === "agent-scoped") {
        requestedBackground = true;
        notifyOnFinish = parsedArgs.notifyOnFinish;
      } else {
        requestedBackground = resolvedArgs.parsedArgs.background;
        notifyOnFinish = resolvedArgs.parsedArgs.notifyOnFinish ?? false;
      }
      const {
        snapshot,
        background: createdInBackground,
        initialPromptStarted,
      } = await createAgentCommand(
        {
          agentManager,
          agentStorage,
          logger: childLogger,
          jagentdeskHome: options.jagentdeskHome,
          worktreesRoot: options.worktreesRoot,
          terminalManager,
          providerSnapshotManager,
          createJAgentDeskWorktree: options.createJAgentDeskWorktree,
          ...(options.ensureWorkspaceForCreate
            ? { ensureWorkspaceForCreate: options.ensureWorkspaceForCreate }
            : {}),
        },
        {
          kind: "mcp",
          provider: parsedArgs.provider,
          title: parsedArgs.title,
          initialPrompt,
          config: createConfig,
          cwd: resolvedArgs.cwd,
          workspaceId: resolvedArgs.workspaceId,
          thinking: settings.thinkingOptionId,
          providerOptions: settings.features,
          labels: parsedArgs.labels,
          mode: settings.modeId,
          background: requestedBackground,
          notifyOnFinish,
          agentBackground: parsedArgs.background,
          detached: resolvedArgs.detached,
          callerAgentId,
          callerContext,
          worktree,
        },
      );

      try {
        if (!createdInBackground && initialPromptStarted) {
          const result = await waitForAgentWithTimeout(agentManager, snapshot.id, {
            waitForActive: true,
          });

          const liveSnapshot = agentManager.getAgent(snapshot.id) ?? snapshot;
          const responseData = {
            agentId: snapshot.id,
            type: snapshot.provider,
            status: result.status,
            cwd: liveSnapshot.cwd,
            ...(liveSnapshot.workspaceId ? { workspaceId: liveSnapshot.workspaceId } : {}),
            currentModeId: liveSnapshot.currentModeId,
            availableModes: liveSnapshot.availableModes,
            lastMessage: result.lastMessage,
            permission: sanitizePermissionRequest(result.permission),
          };
          const validJson = ensureValidJson(responseData);

          const response = {
            content: [],
            structuredContent: validJson,
          };
          return response;
        }
      } catch (error) {
        childLogger.error({ err: error, agentId: snapshot.id }, "Failed to run initial prompt");
        throw error;
      }

      // Return immediately for async creation.
      const currentSnapshot = agentManager.getAgent(snapshot.id) ?? snapshot;
      const guidance =
        callerAgentId && notifyOnFinish && initialPromptStarted
          ? "You will get notified when the created agent finishes, errors, or needs permission. Do not poll for status; continue with other work until the notification arrives."
          : undefined;
      const response = {
        content: [],
        structuredContent: ensureValidJson({
          agentId: currentSnapshot.id,
          type: snapshot.provider,
          status: currentSnapshot.lifecycle,
          cwd: currentSnapshot.cwd,
          ...(currentSnapshot.workspaceId ? { workspaceId: currentSnapshot.workspaceId } : {}),
          currentModeId: currentSnapshot.currentModeId,
          availableModes: currentSnapshot.availableModes,
          lastMessage: null,
          permission: null,
          ...(guidance ? { guidance } : {}),
        }),
      };
      return response;
    },
  );

  /**
   * Spec 40 §5: a child's provider must be the caller's own, an allowed one, or one the user
   * named; a child on another provider starts with the caller's compact handoff.
   */
  async function withChildProviderHandoff(
    provider: string | undefined,
    prompt: string | undefined,
  ): Promise<string | undefined> {
    if (!callerAgentId) return prompt;
    const { handoff } = await agentManager.prepareChildProvider(
      callerAgentId,
      parseProviderModel(provider),
    );
    return handoff && prompt ? `${handoff}\n\n${prompt}` : prompt;
  }

  type ResolvedCreateAgentToolArgs =
    | {
        kind: "agent-scoped";
        parsedArgs: AgentToAgentCreateAgentArgs | LegacyAgentToAgentCreateAgentArgs;
        detached: boolean;
        cwd: string | undefined;
        workspaceId: string | undefined;
        worktree: CreateAgentFromMcpInput["worktree"];
      }
    | {
        kind: "top-level";
        parsedArgs: TopLevelCreateAgentArgs | LegacyTopLevelCreateAgentArgs;
        detached: boolean;
        cwd: string | undefined;
        workspaceId: string | undefined;
        worktree: CreateAgentFromMcpInput["worktree"];
      };

  async function resolveCreateAgentToolArgs(args: unknown): Promise<ResolvedCreateAgentToolArgs> {
    if (callerAgentId) {
      if (hasLegacyCreateAgentPlacement(args)) {
        // COMPAT(nestedCreateAgentPlacement): accept the old relationship/workspace shape without
        // advertising it to models. Added in v0.2.0; remove after 2027-01-17.
        const parsed = parseToolArguments(legacyAgentToAgentCreateAgentArgsSchema, args);
        const { cwd, workspaceId, worktree } = await resolveCreateAgentWorkspace(parsed.workspace, {
          prompt: parsed.initialPrompt,
        });
        return {
          kind: "agent-scoped",
          parsedArgs: parsed,
          detached: parsed.relationship.kind === "detached",
          cwd,
          workspaceId,
          worktree,
        };
      }
      const parsed = parseToolArguments(agentToAgentCreateAgentArgsSchema, args);
      const { cwd, workspaceId } = await resolveCanonicalCreateAgentWorkspace(parsed.workspaceId, {
        prompt: parsed.initialPrompt,
      });
      return {
        kind: "agent-scoped",
        parsedArgs: parsed,
        detached: false,
        cwd,
        workspaceId,
        worktree: undefined,
      };
    }
    if (hasLegacyCreateAgentPlacement(args)) {
      // COMPAT(nestedCreateAgentPlacement): see the agent-scoped branch above.
      const parsedArgs = normalizeTopLevelCreateAgentArgs(
        parseToolArguments(legacyTopLevelCreateAgentArgsSchema, args),
      );
      if (parsedArgs.relationship?.kind === "subagent") {
        throw new JAgentDeskToolInputError(
          "relationship subagent requires an agent-scoped tool session",
        );
      }
      if (!parsedArgs.workspace) {
        throw new JAgentDeskToolInputError("Legacy create_agent placement could not be resolved");
      }
      const { cwd, workspaceId, worktree } = await resolveCreateAgentWorkspace(
        parsedArgs.workspace,
        { prompt: parsedArgs.initialPrompt },
      );
      return {
        kind: "top-level",
        parsedArgs,
        detached: true,
        cwd,
        workspaceId,
        worktree,
      };
    }
    const parsedArgs = parseToolArguments(canonicalTopLevelCreateAgentArgsSchema, args);
    const { cwd, workspaceId } = await resolveCanonicalCreateAgentWorkspace(
      parsedArgs.workspaceId,
      { prompt: parsedArgs.initialPrompt },
    );
    return {
      kind: "top-level",
      parsedArgs,
      detached: false,
      cwd,
      workspaceId,
      worktree: undefined,
    };
  }

  function hasLegacyCreateAgentPlacement(args: unknown): boolean {
    if (!args || typeof args !== "object") {
      return false;
    }
    const input = args as Record<string, unknown>;
    return [
      "relationship",
      "workspace",
      "cwd",
      "worktreeName",
      "branchName",
      "baseBranch",
      "refName",
      "githubPrNumber",
    ].some((key) => input[key] !== undefined);
  }

  async function resolveCanonicalCreateAgentWorkspace(
    workspaceId?: string,
    firstAgentContext?: FirstAgentContext,
  ): Promise<{
    cwd: string | undefined;
    workspaceId: string;
  }> {
    if (workspaceId) {
      const resolved = await resolveCreateAgentWorkspace(
        { kind: "existing", workspaceId },
        undefined,
      );
      return { cwd: resolved.cwd, workspaceId };
    }
    if (!callerAgentId) {
      if (!options.ensureWorkspaceForCreate) {
        throw new Error("Workspace creation is not configured");
      }
      const cwd = process.cwd();
      return {
        cwd,
        workspaceId: await options.ensureWorkspaceForCreate(
          cwd,
          firstAgentContext,
          workspaceBackgroundIntent(undefined),
        ),
      };
    }
    const caller = resolveCallerAgent();
    if (!caller?.workspaceId) {
      throw new JAgentDeskToolInputError(`Caller agent ${callerAgentId} has no current workspace`);
    }
    return { cwd: undefined, workspaceId: caller.workspaceId };
  }

  function normalizeTopLevelCreateAgentArgs(
    args: LegacyTopLevelCreateAgentArgs,
  ): LegacyTopLevelCreateAgentArgs {
    const {
      cwd,
      mode,
      thinking,
      features,
      worktreeName,
      branchName,
      baseBranch,
      refName,
      githubPrNumber,
      ...canonicalCandidate
    } = args;
    const settings = {
      ...canonicalCandidate.settings,
      ...(mode ? { modeId: mode } : {}),
      ...(thinking ? { thinkingOptionId: thinking } : {}),
      ...(features ? { features } : {}),
    };

    if (canonicalCandidate.relationship && canonicalCandidate.workspace) {
      return parseToolArguments(legacyTopLevelCreateAgentArgsSchema, {
        ...canonicalCandidate,
        ...(Object.keys(settings).length > 0 ? { settings } : {}),
      });
    }

    if (canonicalCandidate.relationship || canonicalCandidate.workspace) {
      throw new JAgentDeskToolInputError("relationship and workspace must be provided together");
    }

    if (!cwd?.trim()) {
      throw new JAgentDeskToolInputError("cwd is required for legacy top-level create_agent calls");
    }

    const legacyWorktreeTarget = resolveLegacyCreateAgentWorktreeTarget({
      worktreeName,
      branchName,
      baseBranch,
      refName,
      githubPrNumber,
    });
    const workspace = legacyWorktreeTarget
      ? {
          kind: "create" as const,
          source: {
            kind: "worktree" as const,
            cwd,
            target: legacyWorktreeTarget,
          },
        }
      : {
          kind: "create" as const,
          source: {
            kind: "directory" as const,
            path: cwd,
          },
        };

    return parseToolArguments(legacyTopLevelCreateAgentArgsSchema, {
      ...canonicalCandidate,
      relationship: { kind: "detached" },
      workspace,
      ...(Object.keys(settings).length > 0 ? { settings } : {}),
    });
  }

  function resolveLegacyCreateAgentWorktreeTarget(input: {
    worktreeName?: string;
    branchName?: string;
    baseBranch?: string;
    refName?: string;
    githubPrNumber?: number;
  }): z.infer<typeof AgentCreateWorktreeTargetInputSchema> | null {
    if (input.githubPrNumber !== undefined) {
      return {
        kind: "checkout-pr",
        githubPrNumber: input.githubPrNumber,
      };
    }

    if (input.refName) {
      return {
        kind: "checkout-branch",
        branch: input.refName,
      };
    }

    if (input.worktreeName || input.branchName || input.baseBranch) {
      return {
        kind: "branch-off",
        worktreeSlug: input.worktreeName,
        branchName: input.branchName,
        baseBranch: input.baseBranch,
      };
    }

    return null;
  }

  async function resolveCreateAgentWorkspace(
    workspace:
      | LegacyAgentToAgentCreateAgentArgs["workspace"]
      | NonNullable<LegacyTopLevelCreateAgentArgs["workspace"]>,
    firstAgentContext: FirstAgentContext | undefined,
  ): Promise<{
    cwd: string | undefined;
    workspaceId: string | undefined;
    worktree: CreateAgentFromMcpInput["worktree"];
  }> {
    if (workspace.kind === "current") {
      if (!callerAgentId) {
        throw new JAgentDeskToolInputError(
          "workspace current requires an agent-scoped tool session",
        );
      }
      const callerAgent = resolveCallerAgent();
      if (!callerAgent?.workspaceId) {
        throw new JAgentDeskToolInputError(
          `Caller agent ${callerAgentId} has no current workspace`,
        );
      }
      return {
        cwd: resolveScopedCwd(workspace.cwd),
        workspaceId: callerAgent.workspaceId,
        worktree: undefined,
      };
    }

    if (workspace.kind === "existing") {
      if (!options.listActiveWorkspaces) {
        throw new Error("Workspace lookup is not configured");
      }
      const existingWorkspace = (await options.listActiveWorkspaces()).find(
        (candidate) => candidate.workspaceId === workspace.workspaceId,
      );
      if (!existingWorkspace) {
        throw new JAgentDeskToolInputError(`Workspace ${workspace.workspaceId} not found`);
      }
      const cwd = workspace.cwd
        ? resolveScopedCwd(workspace.cwd, { required: true })
        : existingWorkspace.cwd;
      const lockedCwd = callerContext?.lockedCwd?.trim();
      if (lockedCwd && !isSameOrDescendantPath(expandUserPath(lockedCwd), cwd)) {
        throw new JAgentDeskToolInputError(
          `Workspace ${workspace.workspaceId} is outside the allowed cwd`,
        );
      }
      return {
        cwd,
        workspaceId: workspace.workspaceId,
        worktree: undefined,
      };
    }

    if (workspace.source.kind === "directory") {
      const cwd = resolveScopedCwd(workspace.source.path, { required: true });
      if (!options.ensureWorkspaceForCreate) {
        throw new Error("Workspace creation is not configured");
      }
      return {
        cwd,
        workspaceId: await options.ensureWorkspaceForCreate(
          cwd,
          firstAgentContext,
          workspaceBackgroundIntent(undefined),
        ),
        worktree: undefined,
      };
    }

    const cwd = resolveScopedCwd(workspace.source.cwd, { required: true });
    return {
      cwd,
      workspaceId: undefined,
      worktree: resolveCreateAgentWorktree(workspace.source.target),
    };
  }

  function resolveCreateAgentWorktree(
    target: z.infer<typeof AgentCreateWorktreeTargetInputSchema>,
  ): NonNullable<CreateAgentFromMcpInput["worktree"]> {
    switch (target.kind) {
      case "branch-off":
        return {
          action: "branch-off",
          worktreeName: target.worktreeSlug,
          branchName: target.branchName,
          baseBranch: target.baseBranch,
        };
      case "checkout-branch":
        return {
          action: "checkout",
          refName: target.branch,
        };
      case "checkout-pr":
        return {
          action: "checkout",
          githubPrNumber: target.githubPrNumber,
        };
      default:
        throw new Error("unreachable");
    }
  }

  const PROMPTED_AGENT_NOTIFICATION_GUIDANCE =
    "You will get notified when the prompted agent finishes, errors, or needs permission. Do not poll for status; continue with other work until the notification arrives.";

  function validateBotPromptCaller(agentId: string, sessionMode?: string): void {
    const callerBotId = callerAgentId
      ? agentManager.getAgent(callerAgentId)?.labels["jagentdesk.bot.id"]
      : undefined;
    if (callerBotId && sessionMode)
      throw new Error("Only the owner can change bot execution modes");
    if (callerBotId && agentManager.getAgent(agentId)?.labels["jagentdesk.bot.id"] !== callerBotId)
      throw new Error(
        "Use bot_handoff to contact another bot; bot prompts stay within their own ORC tree",
      );
  }

  async function sendQueuedAgentPrompt(input: {
    agentId: string;
    senderAgentId: string;
    prompt: string;
    sessionMode?: string;
    activeTurnBehavior?: "queue" | "steer" | "interrupt";
    skillIds?: string[];
    background: boolean;
    notifyOnFinish: boolean;
    armFinishNotification: () => Promise<boolean>;
  }) {
    const {
      agentId,
      senderAgentId,
      prompt,
      sessionMode,
      activeTurnBehavior,
      background,
      notifyOnFinish,
      armFinishNotification,
      skillIds,
    } = input;
    if (!agentManager.getAgent(agentId) && !(await agentStorage.get(agentId))) {
      throw new JAgentDeskToolInputError(`Agent ${agentId} not found`);
    }
    let notifying = false;
    const message: AgentMessage = {
      recipientId: agentId,
      text: prompt,
      source: {
        kind: "agent-message",
        agentId: senderAgentId,
        ...(resolveCallerAgent()?.config?.title
          ? { title: resolveCallerAgent()!.config.title! }
          : {}),
      },
      sessionMode,
      activeTurnBehavior: activeTurnBehavior ?? "steer",
      // The queue builds the invocation at dispatch, so the skills survive a restart.
      ...(skillIds?.length ? { skillIds } : {}),
      // Arm right before dispatch so the notification follows this task's turn.
      beforeDispatch: async () => {
        if (background) await armFinishNotification();
      },
    };
    const receipt = options.agentMessages
      ? await options.agentMessages().enqueue(message)
      : await enqueueAgentMessage({ agentManager, agentStorage, logger: childLogger }, message);
    if (background) {
      notifying = Boolean(notifyOnFinish);
      return {
        content: [],
        structuredContent: ensureValidJson({
          success: true,
          deliveryStatus: receipt.status,
          activeTurnBehavior: receipt.activeTurnBehavior,
          messageId: receipt.messageId,
          status: agentManager.getAgent(agentId)?.lifecycle ?? "idle",
          lastMessage: null,
          permission: null,
          guidance: notifying
            ? `${receipt.guidance} ${PROMPTED_AGENT_NOTIFICATION_GUIDANCE}`
            : receipt.guidance,
        }),
      };
    }
    // Blocking callers wait for the message to be dispatched before waiting for the turn.
    await receipt.dispatched;
    const result = await waitForAgentWithTimeout(agentManager, agentId, {
      waitForActive: true,
    });
    notifying =
      result.timedOut &&
      agentManager.getAgent(agentId)?.lifecycle === "running" &&
      (await armFinishNotification());
    return {
      content: [],
      structuredContent: ensureValidJson({
        success: true,
        messageId: receipt.messageId,
        status: result.status,
        lastMessage: result.lastMessage,
        permission: sanitizePermissionRequest(result.permission),
        ...(notifying ? { guidance: PROMPTED_AGENT_NOTIFICATION_GUIDANCE } : {}),
      }),
    };
  }

  registerTool(
    "send_agent_prompt",
    {
      title: "Send agent prompt",
      description:
        "Send a message to another agent. Agent callers receive a receipt at once; read its guidance. By default activeTurnBehavior is steer (or queue if the provider cannot steer); pass queue to wait for turn end. Use a short steer or interrupt follow-up to deliver waiting messages now instead of resending them. An unread steer is lost if its turn stops or is interrupted, along with the agent-queued messages it carried. Completion reports include the last response by default. JAgentDesk supplies caller identity.",
      inputSchema: sendAgentPromptInputSchema,
      outputSchema: {
        success: z.boolean(),
        status: AgentStatusEnum,
        lastMessage: z.string().nullable().optional(),
        permission: AgentPermissionRequestPayloadSchema.nullable().optional(),
        guidance: z.string().optional(),
        deliveryStatus: z.literal("queued").optional(),
        activeTurnBehavior: AgentActiveTurnBehaviorSchema.optional(),
        messageId: z.string().optional(),
      },
    },
    async ({
      agentId: requestedAgentId,
      prompt,
      sessionMode,
      skillIds,
      background = Boolean(callerAgentId),
      notifyOnFinish = Boolean(callerAgentId),
      activeTurnBehavior,
    }) => {
      const agentId = await resolveToolAgentId(requestedAgentId);
      validateBotPromptCaller(agentId, sessionMode);
      validateSendPromptCaller(callerOrchestrationContext, orchestrationRuntime, agentId);
      await assertSessionModeWithinCallerPolicy(agentId, sessionMode);
      async function armFinishNotification(): Promise<boolean> {
        if (!callerAgentId || !notifyOnFinish) {
          return false;
        }
        const registration = setupFinishNotification({
          agentManager,
          agentStorage,
          childAgentId: agentId,
          callerAgentId,
          logger: childLogger,
        });
        await registration.ready;
        return true;
      }
      // Every agent send uses the shared queue; native skill prefixes are added at dispatch.
      if (callerAgentId) {
        return await sendQueuedAgentPrompt({
          agentId,
          senderAgentId: callerAgentId,
          skillIds,
          prompt,
          sessionMode,
          activeTurnBehavior,
          background,
          notifyOnFinish,
          armFinishNotification,
        });
      }

      let notifying = false;
      const dispatchResult = await sendPromptToAgent({
        agentManager,
        agentStorage,
        agentId,
        prompt,
        source: callerAgentId ? { kind: "agent-message", agentId: callerAgentId } : undefined,
        activeTurnBehavior,
        sessionMode,
        skillIds,
        skillInvocation: options.builtinDaemon?.port("skillInvocation") ?? null,
        beforeDispatch: async () => {
          if (background) notifying = await armFinishNotification();
        },
        logger: childLogger,
      }).catch((error) => {
        if (error instanceof AgentNotFoundError) {
          throw new JAgentDeskToolInputError(error.message);
        }
        throw error;
      });

      // Queued messages ahead of it need their own turn first (Paseo #11722), so it waits there.
      if (dispatchResult.disposition === "queued") {
        const { receipt } = dispatchResult;
        void receipt.dispatched.catch(() => undefined);
        return {
          content: [],
          structuredContent: ensureValidJson({
            success: true,
            deliveryStatus: receipt.status,
            messageId: receipt.messageId,
            activeTurnBehavior: receipt.activeTurnBehavior,
            status: agentManager.getAgent(agentId)?.lifecycle ?? "idle",
            lastMessage: null,
            permission: null,
            guidance: receipt.guidance,
          }),
        };
      }

      // If not running in background, wait for completion
      if (!background) {
        const result = await waitForAgentWithTimeout(agentManager, agentId, {
          waitForActive: true,
        });
        // The wait ran out while the agent keeps working, so its result arrives as a
        // finish notification instead of in this response.
        const timeoutNotifying =
          result.timedOut &&
          agentManager.getAgent(agentId)?.lifecycle === "running" &&
          (await armFinishNotification());

        const responseData = {
          success: true,
          status: result.status,
          lastMessage: result.lastMessage,
          permission: sanitizePermissionRequest(result.permission),
          ...(timeoutNotifying ? { guidance: PROMPTED_AGENT_NOTIFICATION_GUIDANCE } : {}),
        };
        const validJson = ensureValidJson(responseData);

        const response = {
          content: [],
          structuredContent: validJson,
        };
        return response;
      }

      // Return once the provider has accepted the turn, so the status reports it running.
      if (dispatchResult.disposition === "turn_started") {
        await waitForAgentRunStartWithTimeout(agentManager, agentId, dispatchResult.started);
      }
      const currentSnapshot = agentManager.getAgent(agentId);

      const responseData = {
        success: true,
        status: currentSnapshot?.lifecycle ?? "idle",
        lastMessage: null,
        permission: null,
        ...(notifying ? { guidance: PROMPTED_AGENT_NOTIFICATION_GUIDANCE } : {}),
      };
      const validJson = ensureValidJson(responseData);

      const response = {
        content: [],
        structuredContent: validJson,
      };
      return response;
    },
  );

  // Match the WebSocket snapshot: idle agents can still own background work.
  async function projectLiveAgent(agent: ManagedAgent) {
    const snapshot = await serializeSnapshotWithMetadata(agentStorage, agent, childLogger);
    const backgroundWork = agentManager.getAgentBackgroundWorkSummary(agent.id);
    return backgroundWork ? { ...snapshot, backgroundWork } : snapshot;
  }

  function projectStoredAgent(record: StoredAgentRecord) {
    return buildStoredAgentPayload(
      record,
      new Set(providerSnapshotManager.listRegisteredProviderIds()),
      (provider, own) => agentManager.effectiveOptionsFor(provider, own),
      agentManager.getAgentBackgroundWorkSummary(record.id),
    );
  }

  registerTool(
    "get_agent_status",
    {
      title: "Get agent status",
      description:
        "Return the latest snapshot for an agent, including lifecycle state, capabilities, and pending permissions.",
      inputSchema: {
        agentId: AGENT_ID_INPUT_SCHEMA,
      },
      outputSchema: {
        status: AgentStatusEnum,
        snapshot: AgentSnapshotPayloadSchema,
      },
    },
    async ({ agentId: requestedAgentId }) => {
      const agentId = await resolveToolAgentId(requestedAgentId);
      const snapshot = agentManager.getAgent(agentId);
      if (snapshot) {
        const structuredSnapshot = await projectLiveAgent(snapshot);
        return {
          content: [],
          structuredContent: ensureValidJson({
            status: snapshot.lifecycle,
            snapshot: structuredSnapshot,
          }),
        };
      }

      const record = await agentStorage.get(agentId);
      if (!record || record.internal) {
        throw new JAgentDeskToolInputError(`Agent ${agentId} not found`);
      }

      const structuredSnapshot = projectStoredAgent(record);
      return {
        content: [],
        structuredContent: ensureValidJson({
          status: structuredSnapshot.status,
          snapshot: structuredSnapshot,
        }),
      };
    },
  );

  registerTool(
    "list_agents",
    {
      title: "List agents",
      description:
        "List agents on this host as compact metadata (id, title, provider, status). Defaults to your " +
        "workspace; pass cwd for another one. Archived agents are not listed; read any agent's " +
        "history, archived or not, by id with get_agent_activity.",
      inputSchema: {
        includeBackground: z.boolean().optional().default(false),
        includeArchived: z.boolean().optional().default(false),
        cwd: z.string().optional(),
        sinceHours: z
          .number()
          .int()
          .positive()
          .max(24 * 30)
          .optional()
          .default(48),
        statuses: z.array(AgentStatusEnum).optional(),
        limit: z.number().int().positive().max(200).optional().default(50),
      },
      outputSchema: {
        agents: z.array(AgentListItemPayloadSchema),
      },
    },
    async ({ includeBackground = false, cwd, sinceHours = 48, statuses, limit = 50 }) => {
      const callerCwd = callerAgentId ? resolveCallerAgent()?.cwd : undefined;
      const requestedCwd = cwd?.trim() ? expandUserPath(cwd) : callerCwd;
      const statusFilter = statuses && statuses.length > 0 ? new Set(statuses) : null;
      const sinceMs = Date.now() - sinceHours * 60 * 60 * 1000;
      const liveSnapshots = agentManager.listAgents();
      const projectedLiveAgents = await Promise.all(
        liveSnapshots.map((snapshot) => projectLiveAgent(snapshot)),
      );
      const liveAgents = projectedLiveAgents.filter((agent) => !agent.archivedAt);
      const liveIds = new Set(liveSnapshots.map((snapshot) => snapshot.id));
      const storedRecords = await agentStorage.list();
      const registeredProviderIds = new Set(providerSnapshotManager.listRegisteredProviderIds());
      const storedAgents = storedRecords
        .filter((record) => !record.internal && !liveIds.has(record.id))
        .filter((record) => !record.archivedAt)
        .filter((record) => isStoredAgentProviderAvailable(record, registeredProviderIds))
        .map(projectStoredAgent);
      const backgroundWorkspaceIds = new Set(
        ((await options.workspaceRegistry?.list()) ?? [])
          .filter((workspace) => workspace.background)
          .map((workspace) => workspace.workspaceId),
      );
      const agents = [...liveAgents, ...storedAgents]
        .filter((agent) =>
          admitsAgent(
            agent,
            backgroundWorkspaceIds.has(agent.workspaceId ?? ""),
            includeBackground,
          ),
        )
        .filter((agent) => !agent.archivedAt)
        .map(toAgentListItemPayload)
        .filter((agent) => !requestedCwd || isSameOrDescendantPath(requestedCwd, agent.cwd))
        .filter((agent) => !statusFilter || statusFilter.has(agent.status))
        .filter((agent) => !agent.archivedAt || resolveAgentListActivityTime(agent) >= sinceMs)
        .sort(compareAgentListItems)
        .slice(0, limit);

      return {
        content: [],
        structuredContent: ensureValidJson({ agents }),
      };
    },
  );

  registerTool(
    "cancel_agent",
    {
      title: "Cancel agent run",
      description: "Abort the agent's current run but keep the agent alive for future tasks.",
      inputSchema: {
        agentId: AGENT_ID_INPUT_SCHEMA,
      },
      outputSchema: {
        success: z.boolean(),
      },
    },
    async ({ agentId: requestedAgentId }) => {
      const agentId = await resolveToolAgentId(requestedAgentId);
      const { cancelled } = await cancelAgentRunCommand(
        { agentManager, logger: childLogger },
        agentId,
      );
      return {
        content: [],
        structuredContent: ensureValidJson({ success: cancelled }),
      };
    },
  );

  registerTool(
    "archive_agent",
    {
      title: "Archive agent",
      description:
        "Archive an agent (soft-delete). The agent is interrupted if running and removed from the active list.",
      inputSchema: {
        agentId: AGENT_ID_INPUT_SCHEMA,
      },
      outputSchema: {
        success: z.boolean(),
      },
    },
    async ({ agentId: requestedAgentId }) => {
      const agentId = await resolveToolAgentId(requestedAgentId);
      await archiveAgentCommand(
        {
          agentManager,
          agentStorage,
          logger: childLogger,
        },
        agentId,
      );
      return {
        content: [],
        structuredContent: ensureValidJson({ success: true }),
      };
    },
  );

  registerTool(
    "kill_agent",
    {
      title: "Kill agent",
      description: "Terminate an agent session permanently.",
      inputSchema: {
        agentId: AGENT_ID_INPUT_SCHEMA,
      },
      outputSchema: {
        success: z.boolean(),
      },
    },
    async ({ agentId: requestedAgentId }) => {
      const agentId = await resolveToolAgentId(requestedAgentId);
      await closeAgentCommand({ agentManager }, agentId);
      return {
        content: [],
        structuredContent: ensureValidJson({ success: true }),
      };
    },
  );

  registerTool(
    "update_agent",
    {
      title: "Update agent",
      description: "Update an agent name, labels, and/or runtime settings.",
      inputSchema: {
        agentId: AGENT_ID_INPUT_SCHEMA,
        name: z.string().optional(),
        labels: z.record(z.string(), z.string()).optional().describe("Labels to set on the agent"),
        settings: UpdateAgentSettingsInputSchema.optional().describe(
          "Runtime settings to apply to the agent.",
        ),
      },
      outputSchema: {
        success: z.boolean(),
      },
    },
    async ({ agentId: requestedAgentId, name, labels, settings }) => {
      const agentId = await resolveToolAgentId(requestedAgentId);
      callerPolicy.assertMutableLabels(labels);
      await callerPolicy.assertSelfWithinCeiling({
        agentId,
        modeId: settings?.modeId,
        featurePatch: settings?.features,
      });
      if (settings?.modeId !== undefined) {
        await agentManager.setAgentMode(agentId, settings.modeId);
      }
      if (settings?.model !== undefined) {
        await agentManager.setAgentModel(agentId, settings.model);
      }
      if (settings?.thinkingOptionId !== undefined) {
        await agentManager.setAgentThinkingOption(agentId, settings.thinkingOptionId);
      }
      if (settings?.features) {
        for (const [featureId, value] of Object.entries(settings.features)) {
          await agentManager.setAgentFeature(agentId, featureId, value);
        }
      }

      await updateAgentCommand({ agentManager }, { agentId, name, labels });

      return {
        content: [],
        structuredContent: ensureValidJson({ success: true }),
      };
    },
  );

  registerTool(
    "rename_workspace",
    {
      title: "Rename workspace",
      description:
        "Rename a workspace by setting its user-visible title. Omit workspaceId to rename your current workspace.",
      inputSchema: {
        workspaceId: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe("Workspace id to rename. Omit to rename your current workspace."),
        title: z
          .string()
          .trim()
          .min(1, "title is required")
          .describe("New user-visible workspace title."),
      },
      outputSchema: {
        success: z.boolean(),
        workspaceId: z.string(),
        title: z.string(),
      },
    },
    async ({ workspaceId: requestedWorkspaceId, title }) => {
      if (!options.workspaceRegistry) {
        throw new Error("Workspace registry is required to rename workspaces");
      }
      if (!options.emitWorkspaceUpdatesForWorkspaceIds) {
        throw new Error("Workspace update emitter is required to rename workspaces");
      }

      const workspaceId = resolveWorkspaceIdForRename(requestedWorkspaceId);
      const existing = await options.workspaceRegistry.get(workspaceId);
      if (!existing) {
        throw new JAgentDeskToolInputError(`Workspace ${workspaceId} not found`);
      }
      if (existing.archivedAt) {
        throw new JAgentDeskToolInputError(`Workspace ${workspaceId} is archived`);
      }

      await options.workspaceRegistry.upsert({
        ...existing,
        title,
        updatedAt: new Date().toISOString(),
      });
      await options.emitWorkspaceUpdatesForWorkspaceIds([workspaceId]);

      return {
        content: [],
        structuredContent: ensureValidJson({
          success: true,
          workspaceId,
          title,
        }),
      };
    },
  );

  registerTool(
    "update_workspace",
    {
      title: "Update workspace",
      description:
        "Update a workspace's title and/or structured metadata. Omit workspaceId to update your current workspace. Metadata is a top-level patch where keys replace their values and null removes a key. Common keys include issues (array of issue URLs or refs) and body/summary/notes; any JSON-serializable custom keys are allowed.",
      inputSchema: {
        workspaceId: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe("Workspace id to update. Omit to update your current workspace."),
        title: z
          .string()
          .trim()
          .min(1, "title cannot be empty")
          .nullable()
          .optional()
          .describe(
            "New user-visible workspace title. Pass null to clear and revert to the derived name.",
          ),
        metadata: z
          .record(z.string(), z.unknown())
          .optional()
          .describe(
            "Structured metadata patch (top-level keys replace; null removes a key). Common keys include issues (array of issue URLs or refs) and body/summary/notes; any JSON-serializable custom keys are allowed.",
          ),
      },
      outputSchema: WorkspaceAutomationSummarySchema.shape,
    },
    async ({ workspaceId: requestedWorkspaceId, title, metadata }) => {
      if (title === undefined && metadata === undefined) {
        throw new JAgentDeskToolInputError(
          "Specify at least one field to update: title or metadata",
        );
      }
      if (!options.workspaceRegistry) {
        throw new Error("Workspace registry is required to update workspaces");
      }
      if (!options.emitWorkspaceUpdatesForWorkspaceIds) {
        throw new Error("Workspace update emitter is required to update workspaces");
      }

      const validatedPatch =
        metadata !== undefined ? validateWorkspaceMetadataPatch(metadata) : undefined;
      const workspaceId = resolveWorkspaceIdForRename(requestedWorkspaceId);
      const updated = await options.workspaceRegistry.update(workspaceId, (existing) => {
        if (existing.archivedAt) {
          throw new JAgentDeskToolInputError(`Workspace ${workspaceId} is archived`);
        }
        return {
          ...existing,
          ...(title !== undefined ? { title } : {}),
          ...(validatedPatch !== undefined
            ? { metadata: applyRecordPatch<JsonValue>(existing.metadata, validatedPatch) }
            : {}),
          updatedAt: new Date().toISOString(),
        };
      });
      if (!updated) {
        throw new JAgentDeskToolInputError(`Workspace ${workspaceId} not found`);
      }
      await options.emitWorkspaceUpdatesForWorkspaceIds([workspaceId]);

      return {
        content: [],
        structuredContent: ensureValidJson(toWorkspaceAutomationSummary(updated)),
      };
    },
  );

  registerTool(
    "list_workspace_scripts",
    {
      title: "List workspace scripts",
      description:
        "List configured workspace scripts and their lifecycle, service port, proxy URL, health, and terminal ID.",
      inputSchema: {
        workspaceId: z.string().describe("Workspace ID whose configured scripts to list."),
      },
      outputSchema: {
        scripts: z.array(WorkspaceScriptPayloadSchema),
      },
    },
    async ({ workspaceId }) => {
      if (!workspaceScripts) {
        throw new Error("Workspace script management is not configured");
      }
      return {
        content: [],
        structuredContent: ensureValidJson({ scripts: await workspaceScripts.list(workspaceId) }),
      };
    },
  );

  registerTool(
    "start_workspace_script",
    {
      title: "Start workspace script",
      description:
        "Start one configured workspace script through JAgentDesk's managed workspace-script launcher.",
      inputSchema: {
        workspaceId: z.string().describe("Workspace ID containing the configured script."),
        scriptName: z.string().min(1).describe("Configured jagentdesk.json script name to start."),
      },
      outputSchema: {
        script: WorkspaceScriptPayloadSchema,
      },
    },
    async ({ workspaceId, scriptName }) => {
      if (!workspaceScripts) {
        throw new Error("Workspace script management is not configured");
      }
      return {
        content: [],
        structuredContent: ensureValidJson({
          script: await workspaceScripts.launch({ workspaceId, scriptName }),
        }),
      };
    },
  );

  registerTool(
    "stop_workspace_script",
    {
      title: "Stop workspace script",
      description: "Stop a running workspace script through its supervised terminal lifecycle.",
      inputSchema: {
        workspaceId: z.string().describe("Workspace ID containing the running script."),
        scriptName: z.string().min(1).describe("Configured jagentdesk.json script name to stop."),
      },
      outputSchema: {
        script: WorkspaceScriptPayloadSchema,
      },
    },
    async ({ workspaceId, scriptName }) => {
      if (!workspaceScripts) {
        throw new Error("Workspace script management is not configured");
      }
      return {
        content: [],
        structuredContent: ensureValidJson({
          script: await workspaceScripts.stop({ workspaceId, scriptName }),
        }),
      };
    },
  );

  registerTool(
    "list_terminals",
    {
      title: "List terminals",
      description: "List terminals for a working directory or across all working directories.",
      inputSchema: {
        cwd: z
          .string()
          .optional()
          .describe("Optional working directory. Defaults to your current working directory."),
        all: z.boolean().optional().describe("List terminals across all working directories."),
      },
      outputSchema: {
        terminals: z.array(TerminalSummarySchema),
      },
    },
    async ({ cwd, all }) => {
      if (!terminalManager) {
        throw new Error("Terminal manager is not configured");
      }

      const terminals = all
        ? (
            await Promise.all(
              terminalManager.listDirectories().map(async (directory) =>
                (await terminalManager.getTerminals(directory)).map((terminal) => ({
                  id: terminal.id,
                  name: terminal.name,
                  cwd: terminal.cwd,
                })),
              ),
            )
          ).flat()
        : (await terminalManager.getTerminals(resolveScopedCwd(cwd, { required: true }))).map(
            (terminal) => ({
              id: terminal.id,
              name: terminal.name,
              cwd: terminal.cwd,
            }),
          );

      return {
        content: [],
        structuredContent: ensureValidJson({ terminals }),
      };
    },
  );

  registerTool(
    "create_terminal",
    {
      title: "Create terminal",
      description: "Create a terminal session for a working directory.",
      inputSchema: {
        cwd: z
          .string()
          .optional()
          .describe("Optional working directory. Defaults to your current working directory."),
        name: z.string().optional().describe("Optional terminal name."),
      },
      outputSchema: TerminalSummarySchema.shape,
    },
    async ({ cwd, name }) => {
      if (!terminalManager) {
        throw new Error("Terminal manager is not configured");
      }

      const resolvedCwd = resolveScopedCwd(cwd, { required: true });
      const workspaceId = await resolveTerminalWorkspaceId(resolvedCwd);

      const terminal = await terminalManager.createTerminal({
        origin: { source: "agent" },
        cwd: resolvedCwd,
        workspaceId,
        ...(name?.trim() ? { name: name.trim() } : {}),
      });

      return {
        content: [],
        structuredContent: ensureValidJson({
          id: terminal.id,
          name: terminal.name,
          cwd: terminal.cwd,
        }),
      };
    },
  );

  registerTool(
    "kill_terminal",
    {
      title: "Kill terminal",
      description: "Kill an existing terminal session.",
      inputSchema: {
        terminalId: z.string(),
      },
      outputSchema: {
        success: z.boolean(),
      },
    },
    async ({ terminalId }) => {
      if (!terminalManager) {
        throw new Error("Terminal manager is not configured");
      }

      const terminal = terminalManager.getTerminal(terminalId);
      if (!terminal) {
        throw new JAgentDeskToolInputError(`Terminal ${terminalId} not found`);
      }

      terminal.kill();

      return {
        content: [],
        structuredContent: ensureValidJson({ success: true }),
      };
    },
  );

  registerTool(
    "capture_terminal",
    {
      title: "Capture terminal",
      description: "Capture plain-text terminal output lines from a terminal session.",
      inputSchema: {
        terminalId: z.string(),
        start: z.number().optional(),
        end: z.number().optional(),
        scrollback: z.boolean().optional(),
        stripAnsi: z.boolean().optional().default(true),
      },
      outputSchema: {
        terminalId: z.string(),
        lines: z.array(z.string()),
        totalLines: z.number().int().nonnegative(),
      },
    },
    async ({ terminalId, start, end, scrollback, stripAnsi = true }) => {
      if (!terminalManager) {
        throw new Error("Terminal manager is not configured");
      }

      if (!terminalManager.getTerminal(terminalId)) {
        throw new JAgentDeskToolInputError(`Terminal ${terminalId} not found`);
      }

      const capture = await terminalManager.captureTerminal(terminalId, {
        start: scrollback ? 0 : start,
        end,
        stripAnsi,
      });

      return {
        content: [],
        structuredContent: ensureValidJson({
          terminalId,
          lines: capture.lines,
          totalLines: capture.totalLines,
        }),
      };
    },
  );

  registerTool(
    "send_terminal_keys",
    {
      title: "Send terminal keys",
      description:
        "Send text or a key token: Enter, Tab, Escape, Space, BSpace, Up, Down, Left, Right, Home, End, Insert, Delete, PageUp, PageDown, or F1-F12. Combine C- (Ctrl), M- (Alt), and S- (Shift) prefixes, e.g. C-r, S-Tab, or C-M-Left. Set literal=true to send the text unchanged.",
      inputSchema: {
        terminalId: z.string(),
        keys: z.string(),
        literal: z.boolean().optional(),
      },
      outputSchema: {
        success: z.boolean(),
      },
    },
    async ({ terminalId, keys, literal = false }) => {
      if (!terminalManager) {
        throw new Error("Terminal manager is not configured");
      }

      const terminal = terminalManager.getTerminal(terminalId);
      if (!terminal) {
        throw new JAgentDeskToolInputError(`Terminal ${terminalId} not found`);
      }

      terminal.send({
        type: "input",
        data: resolveTerminalKeyToken({
          key: keys,
          literal,
          preamble: terminal.getReplayPreamble(),
        }),
      });

      return {
        content: [],
        structuredContent: ensureValidJson({ success: true }),
      };
    },
  );

  registerTool(
    "create_schedule",
    {
      title: "Create schedule",
      description:
        "Create a new recurring schedule: do something every hour, every day or on any cron cadence. Each firing starts a new agent with the prompt; give `check` to start it only when a command finds something to do.",
      inputSchema: z
        .object({
          prompt: z.string().trim().min(1, "prompt is required"),
          cron: z.string().trim().min(1, "cron is required"),
          timezone: z
            .string()
            .trim()
            .min(1)
            .optional()
            .describe("IANA time zone for the cron cadence. For example: America/New_York."),
          name: z.string().optional(),
          provider: (scope === "agent" ? AgentProviderEnum.optional() : AgentProviderEnum).describe(
            "Provider, or provider/model (for example: codex or codex/gpt-5.4). Defaults to the caller's provider in an agent-scoped session.",
          ),
          cwd: z.string().optional(),
          isolation: z.enum(["local", "worktree"]).optional(),
          archiveOnFinish: z
            .boolean()
            .optional()
            .describe(
              "Archive each run's workspace and agent when the run ends. Defaults to true; pass false to keep them active.",
            ),
          maxRuns: z.number().int().positive().optional(),
          expiresIn: scheduleDurationInputSchema.optional(),
          check: z
            .string()
            .trim()
            .min(1)
            .max(2000)
            .optional()
            .describe(
              "A shell command the host runs first on every firing, without any model. Exit code 0 means nothing to do: no agent is started and no tokens are spent. Any other exit code starts the agent, with the command's output in its prompt. Use it for anything that watches for a condition (failing CI, a new issue, a finished build).",
            ),
          checkTimeoutSeconds: z.number().int().min(1).max(3600).optional(),
        })
        .superRefine(addScheduleCadenceIssue),
      outputSchema: ScheduleSummarySchema.shape,
    },
    async ({
      prompt,
      cron,
      timezone,
      name,
      provider,
      cwd,
      isolation,
      archiveOnFinish,
      maxRuns,
      expiresIn,
      check,
      checkTimeoutSeconds,
    }) => {
      if (!scheduleService) {
        throw new Error("Schedule service is not configured");
      }

      if (scheduleBotId !== undefined) {
        if (maxRuns !== undefined || expiresIn !== undefined) {
          throw new JAgentDeskToolInputError(
            "A bot's automation runs until it is removed; maxRuns and expiresIn don't apply",
          );
        }
        const schedule = await scheduleService.createForBot({
          bot: { botId: scheduleBotId, runsIn: "home" },
          name: name?.trim() || prompt.trim().slice(0, 100),
          prompt: prompt.trim(),
          cadence: buildCronScheduleCadence({
            cron,
            ...(timezone !== undefined ? { timezone } : {}),
          }),
          enabled: true,
        });
        return {
          content: [],
          structuredContent: ensureValidJson(toScheduleSummary(schedule)),
        };
      }

      const expiresAt = buildScheduleExpiry(expiresIn);
      const schedule = await scheduleService.createOrReplace({
        prompt: prompt.trim(),
        cadence: buildCronScheduleCadence({
          cron,
          ...(timezone !== undefined ? { timezone } : {}),
        }),
        target: resolveNewAgentScheduleTarget({ provider, cwd, isolation, archiveOnFinish }),
        ...(name?.trim() ? { name: name.trim() } : {}),
        ...(maxRuns === undefined ? {} : { maxRuns }),
        ...(expiresAt === undefined ? {} : { expiresAt }),
        ...(check
          ? {
              check: {
                command: check,
                ...(checkTimeoutSeconds ? { timeoutSeconds: checkTimeoutSeconds } : {}),
              },
            }
          : {}),
      });

      return {
        content: [],
        structuredContent: ensureValidJson(toScheduleSummary(schedule)),
      };
    },
  );

  if (options.changeRequestWatches) {
    const watches = options.changeRequestWatches;
    const inputSchema = {
      url: z
        .string()
        .trim()
        .min(1)
        .describe("URL of a pull request or merge request on a supported forge."),
    };
    registerTool(
      "subscribe_change_request",
      {
        title: "Watch change request",
        description:
          "Watch a pull request or merge request for check failures, passing checks, new comments, reviews, approvals, and closure. Returns the current state and sends future updates after your current turn.",
        inputSchema,
        outputSchema: {
          url: z.string(),
          ...changeRequestStatusSchema.shape,
          subscribed: z.boolean(),
          stale: z
            .boolean()
            .describe("The last stored status is shown because a fresh read is pending or failed."),
        },
      },
      async ({ url }) => {
        if (!callerAgentId) {
          throw new JAgentDeskToolInputError(
            "subscribe_change_request requires an agent-scoped session",
          );
        }
        resolveCallerAgent();
        return {
          content: [],
          structuredContent: ensureValidJson(await watches.subscribe(callerAgentId, url)),
        };
      },
    );
    registerTool(
      "unsubscribe_change_request",
      {
        title: "Stop watching change request",
        description: "Stop your watch and discard its unsent updates.",
        inputSchema,
        outputSchema: { url: z.string(), removed: z.boolean() },
      },
      async ({ url }) => {
        if (!callerAgentId) {
          throw new JAgentDeskToolInputError(
            "unsubscribe_change_request requires an agent-scoped session",
          );
        }
        resolveCallerAgent();
        return {
          content: [],
          structuredContent: ensureValidJson(await watches.unsubscribe(callerAgentId, url)),
        };
      },
    );
  }

  registerTool(
    "create_heartbeat",
    {
      title: "Create heartbeat",
      description: "Create a recurring heartbeat that sends you a prompt on a cron cadence.",
      inputSchema: z
        .object({
          prompt: z.string().trim().min(1, "prompt is required"),
          cron: z.string().trim().min(1, "cron is required"),
          timezone: z
            .string()
            .trim()
            .min(1)
            .optional()
            .describe("IANA time zone for the cron cadence. For example: America/New_York."),
          name: z.string().optional(),
          maxRuns: z.number().int().positive().optional(),
          expiresIn: scheduleDurationInputSchema.optional(),
        })
        .superRefine(addScheduleCadenceIssue),
      outputSchema: ScheduleSummarySchema.shape,
    },
    async ({ prompt, cron, timezone, name, maxRuns, expiresIn }) => {
      if (!scheduleService) {
        throw new Error("Schedule service is not configured");
      }
      if (!callerAgentId) {
        throw new JAgentDeskToolInputError("create_heartbeat requires an agent-scoped session");
      }
      resolveCallerAgent();

      const expiresAt = buildScheduleExpiry(expiresIn);
      const schedule = await scheduleService.createOrReplace({
        prompt: prompt.trim(),
        cadence: buildCronScheduleCadence({
          cron,
          ...(timezone !== undefined ? { timezone } : {}),
        }),
        target: { type: "agent", agentId: callerAgentId },
        ...(name?.trim() ? { name: name.trim() } : {}),
        ...(maxRuns === undefined ? {} : { maxRuns }),
        ...(expiresAt === undefined ? {} : { expiresAt }),
      });

      return {
        content: [],
        structuredContent: ensureValidJson(toScheduleSummary(schedule)),
      };
    },
  );

  registerTool(
    "delete_heartbeat",
    {
      title: "Delete heartbeat",
      description: "Delete one of your heartbeats.",
      inputSchema: { id: z.string().min(1) },
      outputSchema: { success: z.boolean() },
    },
    async ({ id }) => {
      if (!scheduleService) {
        throw new Error("Schedule service is not configured");
      }
      await requireCallerHeartbeat(id);
      await scheduleService.delete(id);
      return {
        content: [],
        structuredContent: ensureValidJson({ success: true }),
      };
    },
  );

  registerTool(
    "list_schedules",
    {
      title: "List schedules",
      description: "List all schedules managed by the daemon.",
      inputSchema: {},
      outputSchema: {
        schedules: z.array(ScheduleSummarySchema),
      },
    },
    async () => {
      if (!scheduleService) {
        throw new Error("Schedule service is not configured");
      }

      const schedules = (await scheduleService.list())
        .filter(
          (schedule) =>
            schedule.target.type === "new-agent" &&
            (scheduleBotId === undefined || schedule.bot?.botId === scheduleBotId),
        )
        .map((schedule) => toScheduleSummary(schedule));
      return {
        content: [],
        structuredContent: ensureValidJson({ schedules }),
      };
    },
  );

  registerTool(
    "inspect_schedule",
    {
      title: "Inspect schedule",
      description: "Inspect a schedule and its run history.",
      inputSchema: {
        id: z.string(),
      },
      outputSchema: StoredScheduleSchema.shape,
    },
    async ({ id }) => {
      if (!scheduleService) {
        throw new Error("Schedule service is not configured");
      }

      const schedule = await requireScheduleTarget(id, "new-agent", "read");
      return {
        content: [],
        structuredContent: ensureValidJson(schedule),
      };
    },
  );

  registerTool(
    "pause_schedule",
    {
      title: "Pause schedule",
      description: "Pause an active schedule.",
      inputSchema: {
        id: z.string(),
      },
      outputSchema: {
        success: z.boolean(),
      },
    },
    async ({ id }) => {
      if (!scheduleService) {
        throw new Error("Schedule service is not configured");
      }

      await requireScheduleTarget(id, "new-agent");
      await runScheduleAction(() => scheduleService.pause(id));
      return {
        content: [],
        structuredContent: ensureValidJson({ success: true }),
      };
    },
  );

  registerTool(
    "resume_schedule",
    {
      title: "Resume schedule",
      description: "Resume a paused schedule.",
      inputSchema: {
        id: z.string(),
      },
      outputSchema: {
        success: z.boolean(),
      },
    },
    async ({ id }) => {
      if (!scheduleService) {
        throw new Error("Schedule service is not configured");
      }

      await requireScheduleTarget(id, "new-agent");
      await runScheduleAction(() => scheduleService.resume(id));
      return {
        content: [],
        structuredContent: ensureValidJson({ success: true }),
      };
    },
  );

  registerTool(
    "delete_schedule",
    {
      title: "Delete schedule",
      description: "Delete a schedule permanently.",
      inputSchema: {
        id: z.string(),
      },
      outputSchema: {
        success: z.boolean(),
      },
    },
    async ({ id }) => {
      if (!scheduleService) {
        throw new Error("Schedule service is not configured");
      }

      await requireScheduleTarget(id, "new-agent");
      await scheduleService.delete(id);
      return {
        content: [],
        structuredContent: ensureValidJson({ success: true }),
      };
    },
  );

  registerTool(
    "update_schedule",
    {
      title: "Update schedule",
      description:
        "Update an existing schedule. Only provided fields are changed; omitted fields remain unchanged.",
      inputSchema: z
        .object({
          id: z.string(),
          cron: z.string().optional().describe("New cron expression."),
          timezone: z
            .string()
            .trim()
            .min(1)
            .optional()
            .describe(
              "IANA time zone for cron cadence; requires cron. For example: America/New_York.",
            ),
          name: z.string().nullable().optional().describe("New name (null to clear)."),
          prompt: z.string().trim().min(1).optional().describe("New prompt text."),
          maxRuns: z
            .number()
            .int()
            .positive()
            .nullable()
            .optional()
            .describe("New max runs limit (null to clear)."),
          provider: z
            .string()
            .trim()
            .min(1)
            .optional()
            .describe("New provider for new-agent target."),
          model: z
            .string()
            .trim()
            .min(1)
            .nullable()
            .optional()
            .describe("New model for new-agent target (null to clear)."),
          mode: z
            .string()
            .trim()
            .min(1)
            .nullable()
            .optional()
            .describe("New mode for new-agent target (null to clear)."),
          cwd: z.string().trim().min(1).optional().describe("New cwd for new-agent target."),
          archiveOnFinish: z
            .boolean()
            .optional()
            .describe("Archive the workspace and agent of later runs when each run ends."),
          expiresIn: scheduleDurationInputSchema
            .optional()
            .describe("New relative expiry duration (for example: 1h, 2d)."),
          clearExpires: z.boolean().optional().describe("Clear any schedule expiry."),
        })
        .passthrough()
        .superRefine(addScheduleCadenceIssue),
      outputSchema: StoredScheduleSchema.shape,
    },
    async (input) => {
      if (!scheduleService) {
        throw new Error("Schedule service is not configured");
      }

      const current = await requireScheduleTarget(input.id, "new-agent");
      const update = buildScheduleUpdateInput(input);
      if (current.bot && update.newAgentConfig) {
        throw new JAgentDeskToolInputError(
          "A bot's automation runs as the bot; provider, model, mode and cwd don't apply",
        );
      }
      const schedule = await scheduleService.update(update);

      return {
        content: [],
        structuredContent: ensureValidJson(schedule),
      };
    },
  );

  registerTool(
    "schedule_logs",
    {
      title: "Schedule logs",
      description: "Get the run history (logs) for a schedule.",
      inputSchema: {
        id: z.string(),
      },
      outputSchema: {
        runs: z.array(ScheduleRunSchema),
      },
    },
    async ({ id }) => {
      if (!scheduleService) {
        throw new Error("Schedule service is not configured");
      }

      await requireScheduleTarget(id, "new-agent", "read");
      const runs = await scheduleService.logs(id);
      return {
        content: [],
        structuredContent: ensureValidJson({ runs }),
      };
    },
  );

  registerTool(
    "run_schedule_once",
    {
      title: "Run schedule once",
      description: "Run a schedule immediately without changing its cron cadence.",
      inputSchema: { id: z.string().min(1) },
      outputSchema: StoredScheduleSchema.shape,
    },
    async ({ id }) => {
      if (!scheduleService) {
        throw new Error("Schedule service is not configured");
      }
      const current = await requireScheduleTarget(id, "new-agent");
      // A bot's run may need the very chat that asked, so it starts and is not waited for.
      const schedule = current.bot
        ? await runScheduleAction(async () => {
            await scheduleService.startRunOnce(id);
            return scheduleService.inspect(id);
          })
        : await runScheduleAction(() => scheduleService.runOnce(id));
      return {
        content: [],
        structuredContent: ensureValidJson(schedule),
      };
    },
  );

  registerTool(
    "list_providers",
    {
      title: "List providers",
      description: "List configured agent providers, availability, and their modes.",
      inputSchema: {},
      outputSchema: {
        providers: z.array(ProviderSummarySchema),
      },
    },
    async () => {
      const providers = (await providerSnapshotManager.listProviders({ wait: true })).map(
        toProviderSummary,
      );
      return {
        content: [],
        structuredContent: ensureValidJson({ providers }),
      };
    },
  );

  registerTool(
    "list_models",
    {
      title: "List models",
      description: "List models for an agent provider.",
      inputSchema: {
        provider: AgentProviderEnum,
      },
      outputSchema: {
        provider: z.string(),
        models: z.array(AgentModelSchema),
      },
    },
    async ({ provider }) => {
      const models = await providerSnapshotManager.listModels({
        provider,
        wait: true,
      });
      return {
        content: [],
        structuredContent: ensureValidJson({
          provider,
          models,
        }),
      };
    },
  );

  registerTool(
    "list_profiles",
    {
      title: "List agent profiles",
      description:
        "List agent profiles: named provider/model/mode bundles a human configured for specific " +
        "kinds of work. Read each profile's `notes` to pick the one that fits the task you're " +
        "delegating, then copy its `provider`, `model`, `modeId`, `thinkingOptionId`, " +
        "`systemPrompt` (as `settings.systemPrompt`), and `options` (as `settings.features`) " +
        "into create_agent (there is no `profile` parameter). " +
        "Returns an empty list if none are configured. When host usage reporting is enabled, " +
        "usage is keyed by report ID and matching profiles reference it in usageReportIds. " +
        "Factor usage, exhaustion, reset times and staleness into profile choice alongside notes.",
      inputSchema: {},
      outputSchema: {
        usage: z.record(z.string(), CompactUsageReportSchema).optional(),
        profiles: z.array(
          AgentProfileSchema.extend({ usageReportIds: z.array(z.string()).optional() }),
        ),
      },
    },
    async () => {
      const profiles = daemonConfigStore?.get().agentProfiles ?? [];
      let output: {
        usage?: Record<string, z.infer<typeof CompactUsageReportSchema>>;
        profiles: typeof profiles;
      } = { profiles };
      if (options.resolveTargetUsageReports && profiles.length) {
        try {
          const reports = await options.resolveTargetUsageReports(
            profiles.map(({ provider, model }) => ({ provider, model })),
          );
          const usage: Record<string, z.infer<typeof CompactUsageReportSchema>> = {};
          const matched = profiles.map((profile, index) => {
            const entries = reports[index] ?? [];
            for (const entry of entries) usage[entry.id] = projectCompactUsageReport(entry);
            return entries.length
              ? Object.assign({}, profile, { usageReportIds: entries.map((entry) => entry.id) })
              : profile;
          });
          if (Object.keys(usage).length) output = { usage, profiles: matched };
        } catch (error) {
          childLogger.warn({ err: error }, "Failed to resolve profile usage");
        }
      }
      return {
        content: [],
        structuredContent: ensureValidJson(JSON.parse(JSON.stringify(output))),
      };
    },
  );

  registerTool(
    "inspect_provider",
    {
      title: "Inspect provider",
      description:
        "Inspect compact provider capabilities for orchestration, including modes and draft feature settings. Use list_models for the full model list.",
      inputSchema: inspectProviderInputSchema,
      outputSchema: {
        provider: AgentProviderEnum,
        label: z.string().nullable().optional(),
        description: z.string().nullable().optional(),
        enabled: z.boolean(),
        status: z.string(),
        modes: z.array(ProviderModeSchema).nullish(),
        selectedModel: z.string().nullable(),
        features: z.array(AgentFeatureSchema),
      },
    },
    async ({ provider, cwd, settings }) => {
      const resolvedProviderModel = resolveScheduleProviderAndModel({
        provider,
        defaultProvider: provider,
      });
      const providerId = resolvedProviderModel.provider;
      const resolvedCwd = resolveScopedCwd(cwd, { required: true });
      const entry = await providerSnapshotManager.getProvider({
        cwd: resolvedCwd,
        provider: providerId,
        wait: true,
      });
      const summary = toProviderSummary(entry);
      if (!entry.enabled) {
        throw new JAgentDeskToolInputError(`Provider '${providerId}' is disabled`);
      }
      if (entry.status !== "ready") {
        throw new JAgentDeskToolInputError(
          entry.error ?? `Provider '${providerId}' is unavailable`,
        );
      }
      const selectedModel = settings?.model ?? resolvedProviderModel.model;
      const described = await agentManager.listDraftControls({
        provider: providerId,
        cwd: resolvedCwd,
        ...(settings?.modeId ? { modeId: settings.modeId } : {}),
        ...(selectedModel ? { model: selectedModel } : {}),
        ...(settings?.thinkingOptionId ? { thinkingOptionId: settings.thinkingOptionId } : {}),
        ...(settings?.features ? { providerOptions: settings.features } : {}),
      });
      return {
        content: [],
        structuredContent: ensureValidJson({
          provider: providerId,
          label: summary.label,
          description: summary.description,
          enabled: summary.enabled,
          status: summary.status,
          modes: summary.modes,
          selectedModel: selectedModel ?? null,
          features: featuresFromControls(described),
        }),
      };
    },
  );

  /**
   * An agent that is not loaded (idle, archived, another provider) is read from the durable
   * timeline without resuming it; without one it is loaded the old way, which hydrates history.
   */
  async function readAgentActivityRows(agentId: string): Promise<AgentTimelineRow[]> {
    const durable = agentManager.getAgent(agentId)
      ? null
      : await agentManager.readAgentTimelineRows(agentId);
    if (durable && durable.length > 0) return durable;
    await ensureAgentLoaded(agentId, { agentManager, agentStorage, logger: childLogger });
    return agentManager.getTimelineRows(agentId);
  }

  registerTool(
    "get_agent_activity",
    {
      title: "Get agent activity",
      description:
        "Read any JAgentDesk agent's timeline on this host as a curated summary: live, idle or archived, " +
        "on any provider, including your own id. Use this (with list_agents) to learn what another " +
        "agent did; never search provider session folders such as ~/.claude or ~/.codex for it. " +
        "Pages backwards: pass limit, then the returned nextBeforeSeq as beforeSeq for older entries.",
      inputSchema: {
        agentId: AGENT_ID_INPUT_SCHEMA,
        limit: z
          .number()
          .optional()
          .describe("Optional limit for number of activities to include (most recent first)."),
        beforeSeq: z
          .number()
          .int()
          .positive()
          .optional()
          .describe(
            "Only entries older than this timeline seq (nextBeforeSeq of the previous page).",
          ),
      },
      outputSchema: {
        agentId: z.string(),
        updateCount: z.number(),
        currentModeId: z.string().nullable(),
        content: z.string(),
        isYou: z.boolean().optional(),
        title: z.string().nullable().optional(),
        provider: z.string().optional(),
        archived: z.boolean().optional(),
        nextBeforeSeq: z.number().nullable().optional(),
      },
    },
    async ({ agentId: requestedAgentId, limit, beforeSeq }) => {
      const agentId = await resolveToolAgentId(requestedAgentId);
      if (!(await agentStorage.get(agentId)) && !agentManager.getAgent(agentId)) {
        throw new JAgentDeskToolInputError(`Agent ${agentId} not found`);
      }
      const rows = await readAgentActivityRows(agentId);
      const record = await agentStorage.get(agentId);
      const snapshot = agentManager.getAgent(agentId);
      const page = pageAgentActivity({ rows, limit, beforeSeq });
      const isYou = Boolean(callerAgentId) && agentId === callerAgentId;
      return {
        content: [],
        structuredContent: ensureValidJson({
          agentId,
          updateCount: rows.length,
          currentModeId: snapshot?.currentModeId ?? null,
          content: isYou
            ? page.content.replace("\n\n", "\n(This is your own timeline.)\n\n")
            : page.content,
          isYou,
          title: snapshot?.config?.title ?? record?.title ?? null,
          provider: snapshot?.provider ?? record?.provider,
          archived: Boolean(record?.archivedAt),
          nextBeforeSeq: page.nextBeforeSeq,
        }),
      };
    },
  );

  registerTool(
    "set_agent_mode",
    {
      title: "Set agent session mode",
      description:
        "Switch the agent's session mode (plan, bypassPermissions, read-only, auto, etc.).",
      inputSchema: {
        agentId: AGENT_ID_INPUT_SCHEMA,
        modeId: z.string(),
      },
      outputSchema: {
        success: z.boolean(),
        newMode: z.string(),
      },
    },
    async ({ agentId: requestedAgentId, modeId }) => {
      const agentId = await resolveToolAgentId(requestedAgentId);
      await callerPolicy.assertSelfWithinCeiling({ agentId, modeId });
      const result = await setAgentModeCommand({ agentManager }, { agentId, modeId });
      return {
        content: [],
        structuredContent: ensureValidJson({ success: true, newMode: result.modeId }),
      };
    },
  );

  registerTool(
    "list_pending_permissions",
    {
      title: "List pending permissions",
      description:
        "Return all pending permission requests across all agents with the normalized payloads.",
      inputSchema: {},
      outputSchema: {
        permissions: z.array(
          z.object({
            agentId: z.string(),
            status: AgentStatusEnum,
            request: AgentPermissionRequestPayloadSchema,
          }),
        ),
      },
    },
    async () => {
      const visibleAgents: ManagedAgent[] = [];
      for (const agent of agentManager.listAgents()) {
        if (await callerPolicy.isDescendant({ agentId: agent.id, labels: agent.labels })) {
          visibleAgents.push(agent);
        }
      }
      const permissions = visibleAgents.flatMap((agent) => {
        const payload = toAgentPayload(agent);
        return payload.pendingPermissions.map((request) => ({
          agentId: agent.id,
          status: payload.status,
          request: sanitizePermissionRequest(request),
        }));
      });

      return {
        content: [],
        structuredContent: ensureValidJson({ permissions }),
      };
    },
  );

  registerTool(
    "respond_to_permission",
    {
      title: "Respond to permission",
      description:
        "Approve or deny a pending permission request with an AgentManager-compatible response payload.",
      inputSchema: {
        agentId: AGENT_ID_INPUT_SCHEMA,
        requestId: z.string(),
        response: AgentPermissionResponseSchema,
      },
      outputSchema: {
        success: z.boolean(),
      },
    },
    async ({ agentId: requestedAgentId, requestId, response }) => {
      const agentId = await resolveToolAgentId(requestedAgentId);
      await callerPolicy.assertDescendant({ agentId }, "respond to permissions for");
      await respondToAgentPermission({
        agentManager,
        agentId,
        requestId,
        response,
        logger: childLogger,
      });
      return {
        content: [],
        structuredContent: ensureValidJson({ success: true }),
      };
    },
  );

  registerPluginTools({
    agentManager,
    callerAgentId,
    scope,
    tools,
    builtinNames,
    policy: options.jagentdeskToolPolicy,
  });
  return toCatalog();
}

interface ArchiveWorktreeCommandContext {
  agentManager: AgentManager;
  agentStorage: AgentStorage;
  terminalManager: TerminalManager | null;
  logger: Logger;
}

function archiveWorktreeDependencies(
  options: JAgentDeskToolHostDependencies,
  context: ArchiveWorktreeCommandContext,
): ArchiveCommandDependencies {
  if (!options.github) {
    throw new Error("GitHub service is required to archive worktrees");
  }
  if (!options.workspaceGitService) {
    throw new Error("WorkspaceGitService is required to archive worktrees");
  }
  if (!options.archiveWorkspaceRecord) {
    throw new Error("Workspace registry archiver is required to archive worktrees");
  }
  if (!options.findWorkspaceIdForCwd) {
    throw new Error("Workspace resolver is required to archive worktrees");
  }
  if (!options.listActiveWorkspaces) {
    throw new Error("Active workspace lister is required to archive worktrees");
  }
  if (!options.emitWorkspaceUpdatesForWorkspaceIds) {
    throw new Error("Workspace update emitter is required to archive worktrees");
  }
  if (!options.markWorkspaceArchiving) {
    throw new Error("Workspace archiving marker is required to archive worktrees");
  }
  if (!options.clearWorkspaceArchiving) {
    throw new Error("Workspace archiving clearer is required to archive worktrees");
  }
  if (!options.assertWorkspaceAutomationAllowed) {
    throw new Error("Workspace automation gate is required to archive worktrees");
  }
  if (!options.isCheckoutUntrusted) {
    throw new Error("Checkout trust lookup is required to archive worktrees");
  }
  return {
    lifecycle: options.lifecycle ?? null,
    jagentdeskHome: options.jagentdeskHome,
    jagentdeskWorktreesBaseRoot: options.worktreesRoot,
    worktreeManagers: options.worktreeManagers,
    workspaceArchiveOperations: options.workspaceArchiveOperations,
    assertWorkspaceAutomationAllowed: options.assertWorkspaceAutomationAllowed,
    isCheckoutUntrusted: options.isCheckoutUntrusted,
    github: options.github,
    workspaceGitService: options.workspaceGitService,
    agentManager: context.agentManager,
    agentStorage: context.agentStorage,
    findWorkspaceIdForCwd: options.findWorkspaceIdForCwd,
    ...(options.workspaceRegistry
      ? { getWorkspace: (workspaceId: string) => options.workspaceRegistry!.get(workspaceId) }
      : {}),
    listActiveWorkspaces: options.listActiveWorkspaces,
    archiveWorkspaceRecord: options.archiveWorkspaceRecord,
    emitWorkspaceUpdatesForWorkspaceIds: options.emitWorkspaceUpdatesForWorkspaceIds,
    markWorkspaceArchiving: options.markWorkspaceArchiving,
    clearWorkspaceArchiving: options.clearWorkspaceArchiving,
    killTerminalsForWorkspace: (workspaceId: string) =>
      killTerminalsForWorkspace(
        {
          terminalManager: context.terminalManager,
          sessionLogger: context.logger,
        },
        workspaceId,
      ),
    sessionLogger: context.logger,
  };
}
