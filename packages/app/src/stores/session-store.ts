import type {
  AgentOptionControl,
  JsonValue,
  ProviderOptions,
} from "@jagentdesk/protocol/agent-types";
import { isWorkspaceArchivePending } from "@/contexts/session-workspace-upserts";
import equal from "fast-deep-equal";
import { create } from "zustand";
import { subscribeWithSelector } from "zustand/middleware";
import { clearUnarchiveAgentPendingForServer } from "./unarchive-agent-store";
import { type DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import { type ViewedTimelineUiBridge } from "@/timeline/viewed-timeline-sync";
import { type AgentDirectoryEntry } from "@/types/agent-directory";
import {
  appendSubmittedUserMessage,
  handoffCreatedAgentUserMessageToStream,
  removeSubmittedUserMessage,
  type StreamItem,
  type UserMessageItem,
} from "@/types/stream";
import {
  acceptMessageSubmission,
  beginMessageSubmission,
  hasActiveMessageSubmission,
  observeMessageSubmissionCanonical,
  rejectMessageSubmission,
  type MessageSubmissionRecord,
  type MessageSubmissionRejectionOutcome,
} from "@/composer/submission/model";
import type { PendingPermission } from "@/types/shared";
import type { AgentLifecycleStatus } from "@jagentdesk/protocol/agent-lifecycle";
import type {
  AgentPermissionRequest,
  AgentProvider,
  AgentMode,
  AgentCapabilityFlags,
  AgentUsage,
  AgentUsageTotals,
  AgentMetric,
  AgentPersistenceHandle,
} from "@jagentdesk/protocol/agent-types";
import type { AgentProgressSummary } from "@jagentdesk/protocol/agent-progress";
import {
  type AgentBackgroundWorkSummary,
  type ServerInfoStatusPayload,
  type ProjectPlacementPayload,
  type ServerCapabilities,
  type WorkspaceDescriptorPayload,
  type WorkspaceProjectDescriptorPayload,
} from "@jagentdesk/protocol/messages";
import {
  normalizeWorkspaceOpaqueId,
  normalizeWorkspacePath,
  resolveWorkspaceMapKeyByIdentity,
} from "@/utils/workspace-identity";
import {
  createAgentLastActivityCoalescer,
  type AgentLastActivityCommitter,
} from "@/runtime/activity";
import {
  buildWorkspaceAgentActivityIndex,
  type WorkspaceAgentActivity,
} from "@/utils/workspace-agent-activity";
import {
  applyTurnLivenessTransition,
  readTurnLiveness,
  resolveTimelineTurnPresentation,
  resolveTurnPresentation,
  TURN_LIVENESS_IDLE,
  type TurnLiveness,
  type TurnPresentation,
  type TurnLivenessTransition,
  type UnsettledTurn,
} from "@/timeline/turn-liveness";

// Re-export types that were in session-context
export type MessageEntry =
  | {
      type: "user";
      id: string;
      timestamp: number;
      message: string;
    }
  | {
      type: "assistant";
      id: string;
      timestamp: number;
      message: string;
    }
  | {
      type: "activity";
      id: string;
      timestamp: number;
      activityType: "system" | "info" | "success" | "error";
      message: string;
      metadata?: Record<string, unknown>;
    }
  | {
      type: "artifact";
      id: string;
      timestamp: number;
      artifactId: string;
      artifactType: string;
      title: string;
    }
  | {
      type: "tool_call";
      id: string;
      timestamp: number;
      toolName: string;
      args: unknown;
      result?: unknown;
      error?: unknown;
      status: "executing" | "completed" | "failed";
    };

export interface AgentRuntimeInfo {
  provider: AgentProvider;
  sessionId: string | null;
  model?: string | null;
  modeId?: string | null;
  thinkingOptionId?: string | null;
  extra?: Record<string, unknown>;
}

export interface Agent {
  serverId: string;

  id: string;

  provider: AgentProvider;

  status: AgentLifecycleStatus;

  backgroundWork?: AgentBackgroundWorkSummary;

  /** ADR-0073: the progress board's counts for the tracker pill. */
  progress?: AgentProgressSummary;

  activeTurn: { turnId: string | null; startedAt: Date | null } | null;

  createdAt: Date;

  updatedAt: Date;

  lastUserMessageAt: Date | null;

  lastActivityAt: Date;

  capabilities: AgentCapabilityFlags;

  currentModeId: string | null;

  availableModes: AgentMode[];

  pendingPermissions: AgentPermissionRequest[];

  persistence: AgentPersistenceHandle | null;

  runtimeInfo?: AgentRuntimeInfo;

  lastUsage?: AgentUsage;

  usageTotals?: AgentUsageTotals;
  usageScopeKey?: string;
  /** What the provider reports about the session, as label and value rows. */
  sessionMetrics?: AgentMetric[];
  lastError?: string | null;

  title: string | null;

  cwd: string;

  workspaceId?: string;

  model: string | null;

  options?: ProviderOptions;

  controls?: AgentOptionControl[];

  thinkingOptionId?: string | null;

  requiresAttention?: boolean;

  attentionReason?: "finished" | "error" | "permission" | null;

  attentionTimestamp?: Date | null;

  archivedAt?: Date | null;

  /** Background agents stay out of tabs, the subagent track and agent lists. Open them by id. */
  background?: boolean;

  parentAgentId: string | null;

  labels: Record<string, string>;

  metadata?: Record<string, JsonValue>;

  projectPlacement?: ProjectPlacementPayload | null;
}

export type AgentOverlay = (agent: Agent) => Agent;

export interface WorkspaceDescriptor {
  parentWorkspaceId?: string;
  createdAt?: string;
  lastUserMessageAt?: string | null;
  activityAt?: string | null;
  id: string;
  projectId: string;
  projectDisplayName: string;
  projectCustomName?: string | null;
  projectCustomIconRevision?: string | null;
  projectRootPath: string;
  workspaceDirectory: string;
  worktreeSlug?: WorkspaceDescriptorPayload["worktreeSlug"];
  projectKind: WorkspaceDescriptorPayload["projectKind"];
  workspaceKind: WorkspaceDescriptorPayload["workspaceKind"];
  background?: boolean;
  name: string;
  title?: string | null;
  pinnedAt?: string | null;
  metadata?: Record<string, JsonValue>;
  status: WorkspaceDescriptorPayload["status"];
  statusEnteredAt: Date | null;
  archivingAt: string | null;
  diffStat: { additions: number; deletions: number } | null;
  scripts: WorkspaceDescriptorPayload["scripts"];
  gitRuntime?: WorkspaceDescriptorPayload["gitRuntime"];
  githubRuntime?: WorkspaceDescriptorPayload["githubRuntime"];
  forge?: WorkspaceDescriptorPayload["forge"];
  forgeWeb?: WorkspaceDescriptorPayload["forgeWeb"];
  project?: ProjectPlacementPayload;
}

export function normalizeWorkspaceDescriptor(
  payload: WorkspaceDescriptorPayload,
): WorkspaceDescriptor {
  const statusEnteredAtRaw = payload.statusEnteredAt;
  const statusEnteredAt: Date | null =
    typeof statusEnteredAtRaw === "string" && statusEnteredAtRaw.length > 0
      ? new Date(statusEnteredAtRaw)
      : null;
  return {
    createdAt: payload.createdAt,
    lastUserMessageAt: payload.lastUserMessageAt,
    activityAt: payload.activityAt,
    id: normalizeWorkspaceOpaqueId(payload.id) ?? payload.id,
    projectId: payload.projectId,
    projectDisplayName: payload.projectDisplayName,
    projectCustomName: payload.projectCustomName ?? null,
    projectCustomIconRevision: payload.projectCustomIconRevision ?? null,
    projectRootPath: payload.projectRootPath,
    // Canonicalize the workspace directory once, at the store boundary, so every
    // consumer can read workspace.workspaceDirectory directly. Empty means "no
    // usable directory" (older daemons may omit it; the wire field is optional).
    workspaceDirectory: normalizeWorkspacePath(payload.workspaceDirectory) ?? "",
    worktreeSlug: payload.worktreeSlug,
    projectKind: payload.projectKind,
    workspaceKind: payload.workspaceKind,
    background: payload.background ?? false,
    parentWorkspaceId: normalizeWorkspaceOpaqueId(payload.parentWorkspaceId) ?? undefined,
    name: payload.name,
    title: payload.title ?? null,
    pinnedAt: payload.pinnedAt ?? null,
    metadata: payload.metadata ?? {},
    status: payload.status,
    statusEnteredAt,
    archivingAt: payload.archivingAt ?? null,
    diffStat: payload.diffStat ?? null,
    scripts: (payload.scripts ?? []).map((s) => Object.assign({}, s)),
    gitRuntime: payload.gitRuntime,
    githubRuntime: payload.githubRuntime,
    forge: payload.forge,
    forgeWeb: payload.forgeWeb,
    project: payload.project,
  };
}

export interface ProjectDescriptor {
  projectId: string;
  projectKey?: string | null;
  projectDisplayName: string;
  projectCustomName: string | null;
  projectCustomIconRevision?: string | null;
  projectRootPath: string;
  projectKind: WorkspaceDescriptorPayload["projectKind"];
}

export function normalizeProjectDescriptor(
  payload: WorkspaceProjectDescriptorPayload,
): ProjectDescriptor {
  return {
    projectId: payload.projectId,
    projectKey: payload.projectKey ?? null,
    projectDisplayName: payload.projectDisplayName,
    projectCustomName: payload.projectCustomName ?? null,
    projectCustomIconRevision: payload.projectCustomIconRevision ?? null,
    projectRootPath: payload.projectRootPath,
    projectKind: payload.projectKind,
  };
}

function preserveWorkspaceDescriptorIdentity(
  incoming: WorkspaceDescriptor,
  existing?: WorkspaceDescriptor | null,
): WorkspaceDescriptor {
  if (existing && equal(existing, incoming)) {
    return existing;
  }
  return incoming;
}

function preserveWorkspaceMapIdentity(
  existing: Map<string, WorkspaceDescriptor>,
  incoming: Map<string, WorkspaceDescriptor>,
): Map<string, WorkspaceDescriptor> {
  if (existing === incoming) {
    return existing;
  }

  const next = new Map<string, WorkspaceDescriptor>();
  let changed = existing.size !== incoming.size;
  const existingEntries = existing.entries();

  for (const [key, workspace] of incoming) {
    const existingWorkspace = existing.get(key);
    const nextWorkspace = preserveWorkspaceDescriptorIdentity(workspace, existingWorkspace);
    next.set(key, nextWorkspace);
    const existingEntry = existingEntries.next().value;
    if (!existingEntry || existingEntry[0] !== key || existingEntry[1] !== nextWorkspace) {
      changed = true;
    }
  }

  return changed ? next : existing;
}

function projectMapsEqual(
  left: ReadonlyMap<string, ProjectDescriptor>,
  right: ReadonlyMap<string, ProjectDescriptor>,
): boolean {
  if (left.size !== right.size) return false;
  for (const [projectId, project] of right) {
    if (!equal(left.get(projectId), project)) return false;
  }
  return true;
}

function preserveAgentFieldIdentity(previous: Agent | undefined, incoming: Agent): Agent {
  if (!previous || previous === incoming) return incoming;
  const next = { ...incoming };
  let changed = Object.keys(previous).length !== Object.keys(next).length;
  for (const key of Object.keys(next) as (keyof Agent)[]) {
    if (next[key] === previous[key]) continue;
    if (key in previous && equal(next[key], previous[key])) {
      Object.assign(next, { [key]: previous[key] });
    } else {
      changed = true;
    }
  }
  return changed ? next : previous;
}

function buildServerBaseView(
  current: Map<string, Agent>,
  bases: Map<string, Agent>,
): Map<string, Agent> {
  let baseView = current;
  let copied = false;
  for (const [id, base] of bases) {
    if (!current.has(id)) continue;
    if (!copied) {
      baseView = new Map(current);
      copied = true;
    }
    baseView.set(id, base);
  }
  return baseView;
}

function shouldDropOverlay(
  serverAgent: Agent | undefined,
  oldBase: Agent | undefined,
): serverAgent is undefined {
  if (!serverAgent) return true;
  if (serverAgent.archivedAt != null) return true;
  return oldBase !== undefined && serverAgent.provider !== oldBase.provider;
}

function projectAgentMapWithOverlays(input: {
  current: Map<string, Agent>;
  otherMap: Map<string, Agent>;
  updater: Map<string, Agent> | ((prev: Map<string, Agent>) => Map<string, Agent>);
  overlays: Map<string, AgentOverlay>;
  bases: Map<string, Agent>;
}): {
  agents: Map<string, Agent>;
  overlays: Map<string, AgentOverlay>;
  bases: Map<string, Agent>;
} | null {
  if (input.overlays.size === 0) {
    const next = typeof input.updater === "function" ? input.updater(input.current) : input.updater;
    return next === input.current
      ? null
      : { agents: next, overlays: input.overlays, bases: input.bases };
  }

  const baseView =
    typeof input.updater === "function"
      ? buildServerBaseView(input.current, input.bases)
      : input.current;
  const rawNext = typeof input.updater === "function" ? input.updater(baseView) : input.updater;
  if (rawNext === baseView) return null;

  const nextAgents = new Map(rawNext);
  let nextOverlays = input.overlays;
  let nextBases = input.bases;
  for (const [id, overlay] of input.overlays) {
    const serverAgent = rawNext.get(id);
    const oldBase = input.bases.get(id);
    if (shouldDropOverlay(serverAgent, oldBase)) {
      // Keep the session overlay when this map dropped the id because it lives in the other map
      // (for example, `agentDetails` clearing after `agents` accepted the directory delta).
      if (!serverAgent && input.otherMap.has(id)) continue;
      if (oldBase && !input.current.has(id)) continue;
      if (nextOverlays === input.overlays) nextOverlays = new Map(input.overlays);
      if (nextBases === input.bases) nextBases = new Map(input.bases);
      nextOverlays.delete(id);
      nextBases.delete(id);
      continue;
    }
    if (nextBases === input.bases) nextBases = new Map(input.bases);
    nextBases.set(id, serverAgent);
    nextAgents.set(id, preserveAgentFieldIdentity(input.current.get(id), overlay(serverAgent)));
  }
  return { agents: nextAgents, overlays: nextOverlays, bases: nextBases };
}

/** Reads the un-overlaid remote snapshot of an agent (used by optimistic mutation queues). */
export function getSessionAgentBase(serverId: string, agentId: string): Agent | null {
  const session = useSessionStore.getState().sessions[serverId];
  if (!session) return null;
  return (
    session.agentOverlayBases.get(agentId) ??
    session.agents.get(agentId) ??
    session.agentDetails.get(agentId) ??
    null
  );
}

export type ExplorerEntryKind = "file" | "directory";

export type ExplorerFileKind = "text" | "image" | "binary";

export type ExplorerEncoding = "utf-8" | "base64" | "none";

export interface ExplorerEntry {
  name: string;
  path: string;
  kind: ExplorerEntryKind;
  size: number;
  modifiedAt: string;
}

export interface ExplorerFile {
  path: string;
  kind: ExplorerFileKind;
  encoding: ExplorerEncoding;
  content?: string;
  // TextDecoder removes a leading UTF-8 BOM; retain this bit so file writes can restore it.
  hasBom: boolean;
  mimeType?: string;
  size: number;
  modifiedAt: string;
  revision?: string;
}

export interface ExplorerDirectory {
  path: string;
  entries: ExplorerEntry[];
}

interface ExplorerRequestState {
  path: string;
  mode: "list" | "file";
}

export interface AgentFileExplorerState {
  listingGeneration: number;
  directories: Map<string, ExplorerDirectory>;
  files: Map<string, ExplorerFile>;
  isLoading: boolean;
  lastError: string | null;
  pendingRequest: ExplorerRequestState | null;
  currentPath: string;
  history: string[];
  lastVisitedPath: string;
  selectedEntryPath: string | null;
}

export interface DaemonServerInfo {
  serverId: string;
  hostname: string | null;
  version: string | null;
  machineKind?: string | null;
  desktopManaged?: boolean;
  passwordConfigured?: boolean;
  passwordManagedByEnv?: boolean;
  permissions?: ServerInfoStatusPayload["permissions"];
  capabilities?: ServerCapabilities;
  features?: ServerInfoStatusPayload["features"];
  /** Spec 15.12: the host's embedded Tailscale node. */
  tailscale?: ServerInfoStatusPayload["tailscale"];
}

export function toDaemonServerInfo(serverInfo: ServerInfoStatusPayload): DaemonServerInfo {
  return {
    serverId: serverInfo.serverId,
    hostname: serverInfo.hostname ?? null,
    version: serverInfo.version ?? null,
    ...(serverInfo.machineKind !== undefined ? { machineKind: serverInfo.machineKind } : {}),
    ...(serverInfo.desktopManaged !== undefined
      ? { desktopManaged: serverInfo.desktopManaged }
      : {}),
    ...(serverInfo.passwordConfigured !== undefined
      ? { passwordConfigured: serverInfo.passwordConfigured }
      : {}),
    ...(serverInfo.passwordManagedByEnv !== undefined
      ? { passwordManagedByEnv: serverInfo.passwordManagedByEnv }
      : {}),
    ...(serverInfo.permissions ? { permissions: serverInfo.permissions } : {}),
    ...(serverInfo.capabilities ? { capabilities: serverInfo.capabilities } : {}),
    ...(serverInfo.features ? { features: serverInfo.features } : {}),
    ...(serverInfo.tailscale ? { tailscale: serverInfo.tailscale } : {}),
  };
}

export interface AgentTimelineCursorState {
  epoch: string;
  startSeq: number;
  endSeq: number;
  retainedRanges?: Array<{
    startSeq: number;
    endSeq: number;
    hasOlder?: boolean;
  }>;
}

export interface SessionReplicaTimeline {
  agentId: string;
  items: StreamItem[];
}

export interface SessionReplica {
  agents: Map<string, Agent>;
  workspaces: Map<string, WorkspaceDescriptor>;
  projects: Map<string, ProjectDescriptor>;
  timeline: SessionReplicaTimeline | null;
}

export type AgentTimelineState =
  | { status: "cold" }
  | { status: "painted"; items: StreamItem[] }
  | {
      status: "synced";
      items: StreamItem[];
      range: AgentTimelineCursorState | null;
      older: "available" | "none";
      newer: "available" | "none";
    };

/** The agent's cached history has been read, so a cold timeline now waits on the host. */
export function hasRestoredCachedTimeline(
  session: SessionState | undefined,
  agentId: string,
): boolean {
  return session?.agentCachedTimelineRestored.get(agentId) === true;
}

/** What a loading agent pane waits for, and whether the cache can still answer or only the host. */
export interface AgentLoadingWait {
  waitingFor: "agent" | "history";
  source: "cache" | "host";
}

export function selectAgentLoadingWait(
  session: SessionState | undefined,
  agentId: string,
): AgentLoadingWait {
  const hasAgent = Boolean(session?.agents.has(agentId) || session?.agentDetails.has(agentId));
  if (!hasAgent) {
    return {
      waitingFor: "agent",
      source: session?.hasRestoredCachedDirectory ? "host" : "cache",
    };
  }
  return {
    waitingFor: "history",
    source: hasRestoredCachedTimeline(session, agentId) ? "host" : "cache",
  };
}

export function selectAgentTimelineState(
  session: SessionState | undefined,
  agentId: string,
): AgentTimelineState {
  if (!session) return { status: "cold" };
  const items = session.agentStreamTail.get(agentId) ?? [];
  if (session.agentAuthoritativeHistoryApplied.get(agentId) === true) {
    return {
      status: "synced",
      items,
      range: session.agentTimelineCursor.get(agentId) ?? null,
      older: session.agentTimelineHasOlder.get(agentId) === true ? "available" : "none",
      newer: session.agentTimelineHasNewer.get(agentId) === true ? "available" : "none",
    };
  }
  return items.length > 0 ? { status: "painted", items } : { status: "cold" };
}

/** Text of the loaded user messages, newest first, with back-to-back repeats collapsed. */
export function selectAgentSentMessages(
  session: SessionState | undefined,
  agentId: string,
): string[] {
  if (!session) return [];
  const items = [
    ...(session.agentStreamTail.get(agentId) ?? []),
    ...(session.agentStreamHead.get(agentId) ?? []),
  ];
  const messages: string[] = [];
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item.kind !== "user_message" || item.text.trim().length === 0) continue;
    if (messages[messages.length - 1] === item.text) continue;
    messages.push(item.text);
  }
  return messages;
}

export function selectAgentTurnPresentation(
  session: SessionState | undefined,
  agentId: string,
): TurnPresentation {
  return resolveTurnPresentation(
    session?.agentTurnLiveness.get(agentId) ?? TURN_LIVENESS_IDLE,
    hasActiveMessageSubmission(session?.messageSubmissions.get(agentId)),
  );
}

/** Turn state for the chat's own timeline. Every other surface reads the true status above. */
export function selectAgentTimelineTurnPresentation(
  session: SessionState | undefined,
  agentId: string,
): TurnPresentation {
  return resolveTimelineTurnPresentation(
    selectAgentTurnPresentation(session, agentId),
    session?.agentTimelineUnsettledTurn.get(agentId),
  );
}

/** The unsettled turn a chat's messages carry: the one open right now, or the one it holds. */
export function selectAgentUnsettledTurn(
  session: SessionState | undefined,
  agentId: string,
): UnsettledTurn | undefined {
  const turn = session?.agentTurnLiveness.get(agentId);
  if (turn?.phase === "open") return { turnId: turn.turnId, startedAt: turn.startedAt };
  return session?.agentTimelineUnsettledTurn.get(agentId);
}

function isSameUnsettledTurn(held: UnsettledTurn, turn: UnsettledTurn): boolean {
  // COMPAT(agentTurnIdentity): added in v0.2.6, remove after 2027-01-31 once daemon floor >= v0.2.6.
  // Hosts without turn ids report null for every turn, so only the start time tells two turns apart.
  if (held.turnId !== null && turn.turnId !== null) return held.turnId === turn.turnId;
  return held.turnId === turn.turnId && held.startedAt?.getTime() === turn.startedAt?.getTime();
}

function withUnsettledTurn(
  current: Map<string, UnsettledTurn>,
  agentId: string,
  turn: UnsettledTurn,
): Map<string, UnsettledTurn> {
  const held = current.get(agentId);
  if (held?.turnId === turn.turnId && held?.startedAt?.getTime() === turn.startedAt?.getTime()) {
    return current;
  }
  const next = new Map(current);
  next.set(agentId, turn);
  return next;
}

function withoutUnsettledTurn(
  current: Map<string, UnsettledTurn>,
  agentId: string,
): Map<string, UnsettledTurn> {
  if (!current.has(agentId)) return current;
  const next = new Map(current);
  next.delete(agentId);
  return next;
}

/**
 * The hold waits for a chat to catch up past its turn's end. It goes when that is no longer in
 * doubt: the chat's live stream delivered the held turn's own end, in order after its rows; or the
 * agent opened a different turn, so the held one is over (keeping it would show the old turn
 * running again, timed from the old start, once the newer one ends).
 */
function releaseSettledUnsettledTurn(
  current: Map<string, UnsettledTurn>,
  agentId: string,
  liveness: TurnLiveness,
  transitions: readonly TurnLivenessTransition[],
): Map<string, UnsettledTurn> {
  const held = current.get(agentId);
  if (!held) return current;
  // COMPAT(agentTurnIdentity): added in v0.2.6, remove after 2027-01-31 once daemon floor >= v0.2.6.
  // Without turn ids a live end cannot be matched to the held turn, so only a newer turn releases it.
  const endedLive = transitions.some(
    (transition) =>
      transition.type === "stream_close" &&
      held.turnId !== null &&
      transition.turnId === held.turnId,
  );
  const newerTurn =
    liveness.phase === "open" &&
    !isSameUnsettledTurn(held, { turnId: liveness.turnId, startedAt: liveness.startedAt });
  return endedLive || newerTurn ? withoutUnsettledTurn(current, agentId) : current;
}

// The messages that bring a chat current settle its turn in this same commit.
function commitUnsettledTurn(
  current: Map<string, UnsettledTurn>,
  agentId: string,
  commit: { synchronized: boolean; unsettledTurn?: UnsettledTurn },
): Map<string, UnsettledTurn> {
  if (commit.synchronized) return withoutUnsettledTurn(current, agentId);
  if (commit.unsettledTurn) return withUnsettledTurn(current, agentId, commit.unsettledTurn);
  return current;
}

export type WorkspaceRestoreStatus = "restoring" | "failed" | "needs-host-upgrade";

// Per-session state
export interface SessionState {
  serverId: string;

  // Daemon client (immutable reference)
  client: DaemonClient | null;
  clientGeneration: number;
  viewedTimelineSync: ViewedTimelineUiBridge | null;

  // Server metadata (from server_info handshake)
  serverInfo: DaemonServerInfo | null;

  // Hydration status
  hasHydratedAgents: boolean;
  hasHydratedWorkspaces: boolean;
  hasWorkspaceDirectorySnapshot: boolean;
  /** The cached directory has been read, so whatever it holds is in this session. */
  hasRestoredCachedDirectory: boolean;

  // Audio state
  isPlayingAudio: boolean;

  // Focus
  focusedAgentId: string | null;
  focusedTerminalId: string | null;

  // Messages
  messages: MessageEntry[];
  currentAssistantMessage: string;

  // Stream state (head/tail model)
  agentStreamTail: Map<string, StreamItem[]>;
  agentStreamHead: Map<string, StreamItem[]>;
  agentTurnLiveness: Map<string, TurnLiveness>;
  messageSubmissions: Map<string, MessageSubmissionRecord[]>;
  agentTimelineCursor: Map<string, AgentTimelineCursorState>;
  agentTimelineUnsettledTurn: Map<string, UnsettledTurn>;
  agentTimelineHasOlder: Map<string, boolean>;
  agentTimelineHasNewer: Map<string, boolean>;
  agentTimelineOlderFetchInFlight: Map<string, boolean>;
  historySyncGeneration: number;
  agentHistorySyncGeneration: Map<string, number>;
  agentAuthoritativeHistoryApplied: Map<string, boolean>;
  agentCachedTimelineRestored: Map<string, boolean>;

  // Initializing agents (used for UI loading state)
  initializingAgents: Map<string, boolean>;

  // Agents
  agents: Map<string, Agent>;
  workspaceAgentActivity: Map<string, WorkspaceAgentActivity>;
  agentDetails: Map<string, Agent>;
  // Pending optimistic projections layered onto `agents` / `agentDetails`.
  // `agentOverlayBases` keeps the un-overlaid remote snapshot only for overlaid ids.
  agentOverlays: Map<string, AgentOverlay>;
  agentOverlayBases: Map<string, Agent>;
  workspaces: Map<string, WorkspaceDescriptor>;
  // All active project descriptors, keyed by host-local projectId.
  projects: Map<string, ProjectDescriptor>;
  // Transient restore state for archived workspaces, keyed by normalized
  // workspaceId. Cleared in mergeWorkspaces when the descriptor lands.
  restoringWorkspaces: Map<string, WorkspaceRestoreStatus>;

  // Permissions
  pendingPermissions: Map<string, PendingPermission>;

  // File explorer
  fileExplorer: Map<string, AgentFileExplorerState>;
}

// Global store state
interface SessionStoreState {
  sessions: Record<string, SessionState>;

  // Agent activity timestamps (top-level, keyed by agentId to prevent cascade rerenders)
  agentLastActivity: Map<string, Date>;
}

// Action types
interface SessionStoreActions {
  // Session management
  initializeSession: (
    serverId: string,
    client: DaemonClient | null,
    clientGeneration?: number,
  ) => void;
  restoreSessionReplica: (serverId: string, replica: SessionReplica) => void;
  // Rewrite agent-id-keyed state for one host after a migration assigned new ids
  // (idMap: oldAgentId -> newAgentId). Authoritative agent state still arrives
  // from the target daemon's directory sync; this keeps local state (focus,
  // cached snapshots) consistent in the meantime.
  remapAgentIds: (serverId: string, idMap: Record<string, string>) => void;
  clearSession: (serverId: string) => void;
  getSession: (serverId: string) => SessionState | undefined;
  updateSessionClient: (serverId: string, client: DaemonClient, clientGeneration?: number) => void;
  setViewedTimelineSync: (serverId: string, sync: ViewedTimelineUiBridge | null) => void;
  updateSessionServerInfo: (serverId: string, info: DaemonServerInfo) => void;

  // Audio state
  setIsPlayingAudio: (serverId: string, playing: boolean) => void;

  // Focus
  setFocusedAgentId: (serverId: string, agentId: string | null) => void;
  setFocusedTerminalId: (serverId: string, terminalId: string | null) => void;

  // Messages
  setMessages: (
    serverId: string,
    messages: MessageEntry[] | ((prev: MessageEntry[]) => MessageEntry[]),
  ) => void;
  setCurrentAssistantMessage: (
    serverId: string,
    message: string | ((prev: string) => string),
  ) => void;

  // Stream state (head/tail model)
  setAgentStreamTail: (
    serverId: string,
    state:
      | Map<string, StreamItem[]>
      | ((prev: Map<string, StreamItem[]>) => Map<string, StreamItem[]>),
  ) => void;
  setAgentStreamHead: (
    serverId: string,
    state:
      | Map<string, StreamItem[]>
      | ((prev: Map<string, StreamItem[]>) => Map<string, StreamItem[]>),
  ) => void;
  setAgentStreamState: (
    serverId: string,
    agentId: string,
    state: {
      tail?: StreamItem[];
      head?: StreamItem[];
      acknowledgedClientMessageIds?: readonly string[];
    },
  ) => void;
  applyAgentTurnLiveness: (
    serverId: string,
    agentId: string,
    transition: TurnLivenessTransition | readonly TurnLivenessTransition[],
  ) => void;
  beginAgentCancellation: (serverId: string, agentId: string) => number;
  settleAgentCancellation: (serverId: string, agentId: string, requestId: number) => void;
  clearAgentTurnLiveness: (serverId: string) => void;
  beginAgentMessageSubmission: (
    serverId: string,
    agentId: string,
    message: UserMessageItem,
  ) => void;
  acceptAgentMessageSubmission: (
    serverId: string,
    agentId: string,
    clientMessageId: string,
  ) => void;
  rejectAgentMessageSubmission: (
    serverId: string,
    agentId: string,
    clientMessageId: string,
  ) => MessageSubmissionRejectionOutcome;
  handoffCreatedAgentUserMessage: (
    serverId: string,
    agentId: string,
    message: UserMessageItem,
  ) => boolean;
  clearAgentStreamHead: (serverId: string, agentId: string) => void;
  /** Drops every piece of one chat's resident transcript: rows, cursors, paging and sync marks. */
  releaseAgentTimeline: (serverId: string, agentId: string) => void;
  setAgentTimelineCursor: (
    serverId: string,
    state:
      | Map<string, AgentTimelineCursorState>
      | ((prev: Map<string, AgentTimelineCursorState>) => Map<string, AgentTimelineCursorState>),
  ) => void;
  setAgentTimelineHasOlder: (
    serverId: string,
    state: Map<string, boolean> | ((prev: Map<string, boolean>) => Map<string, boolean>),
  ) => void;
  setAgentTimelineHasNewer: (
    serverId: string,
    state: Map<string, boolean> | ((prev: Map<string, boolean>) => Map<string, boolean>),
  ) => void;
  setAgentTimelineOlderFetchInFlight: (
    serverId: string,
    state: Map<string, boolean> | ((prev: Map<string, boolean>) => Map<string, boolean>),
  ) => void;
  bumpHistorySyncGeneration: (serverId: string) => void;
  markAgentHistorySynchronized: (serverId: string, agentId: string) => void;
  setAgentAuthoritativeHistoryApplied: (
    serverId: string,
    agentId: string,
    applied: boolean,
  ) => void;
  applyAgentTimelineResponseState: (
    serverId: string,
    agentId: string,
    state: {
      items: StreamItem[];
      head: StreamItem[];
      range: AgentTimelineCursorState | null;
      older: "available" | "none" | "unchanged";
      newer: boolean;
      synchronized: boolean;
      acknowledgedClientMessageIds: string[];
      unsettledTurn?: UnsettledTurn;
    },
  ) => void;
  setAgentTimelineUnsettledTurn: (
    serverId: string,
    agentId: string,
    turn: UnsettledTurn | null,
  ) => void;

  // Initializing agents
  setInitializingAgents: (
    serverId: string,
    state: Map<string, boolean> | ((prev: Map<string, boolean>) => Map<string, boolean>),
  ) => void;

  // Agents
  setAgents: (
    serverId: string,
    agents: Map<string, Agent> | ((prev: Map<string, Agent>) => Map<string, Agent>),
  ) => void;
  setAgentDetails: (
    serverId: string,
    agents: Map<string, Agent> | ((prev: Map<string, Agent>) => Map<string, Agent>),
  ) => void;
  setAgentOverlay: (serverId: string, agentId: string, overlay: AgentOverlay | null) => void;
  setWorkspaces: (
    serverId: string,
    workspaces:
      | Map<string, WorkspaceDescriptor>
      | ((prev: Map<string, WorkspaceDescriptor>) => Map<string, WorkspaceDescriptor>),
  ) => void;
  mergeWorkspaces: (serverId: string, workspaces: Iterable<WorkspaceDescriptor>) => void;
  seedWorkspaces: (serverId: string, workspaces: Iterable<WorkspaceDescriptor>) => void;
  removeWorkspace: (serverId: string, workspaceId: string) => void;
  setProjects: (serverId: string, projects: Iterable<ProjectDescriptor>) => void;
  upsertProject: (serverId: string, project: ProjectDescriptor) => void;
  removeProject: (serverId: string, projectId: string) => void;
  setWorkspaceRestoreStatus: (
    serverId: string,
    workspaceId: string,
    status: WorkspaceRestoreStatus,
  ) => void;
  clearWorkspaceRestoreStatus: (serverId: string, workspaceId: string) => void;

  // Agent activity timestamps
  setAgentLastActivity: (agentId: string, timestamp: Date) => void;
  setAgentLastActivityBatch: (
    updates: Map<string, Date> | ((prev: Map<string, Date>) => Map<string, Date>),
  ) => void;
  flushAgentLastActivity: () => void;

  // Permissions
  setPendingPermissions: (
    serverId: string,
    perms:
      | Map<string, PendingPermission>
      | ((prev: Map<string, PendingPermission>) => Map<string, PendingPermission>),
  ) => void;

  // File explorer
  setFileExplorer: (
    serverId: string,
    state:
      | Map<string, AgentFileExplorerState>
      | ((prev: Map<string, AgentFileExplorerState>) => Map<string, AgentFileExplorerState>),
  ) => void;

  // Hydration
  setHasHydratedAgents: (serverId: string, hydrated: boolean) => void;
  setHasHydratedWorkspaces: (serverId: string, hydrated: boolean) => void;
  setHasWorkspaceDirectorySnapshot: (serverId: string, available: boolean) => void;
  markCachedDirectoryRestored: (serverId: string) => void;
  markCachedTimelineRestored: (serverId: string, agentId: string) => void;

  // Agent directory (derived from agents)
  getAgentDirectory: (serverId: string) => AgentDirectoryEntry[] | undefined;
}

type SessionStore = SessionStoreState & SessionStoreActions;

const agentLastActivityCoalescer = createAgentLastActivityCoalescer();

// Helper to create initial session state
function createInitialSessionState(
  serverId: string,
  client: DaemonClient | null,
  clientGeneration = 0,
): SessionState {
  return {
    serverId,
    client,
    clientGeneration,
    viewedTimelineSync: null,
    serverInfo: null,
    hasHydratedAgents: false,
    hasHydratedWorkspaces: false,
    hasWorkspaceDirectorySnapshot: false,
    hasRestoredCachedDirectory: false,
    isPlayingAudio: false,
    focusedAgentId: null,
    focusedTerminalId: null,
    messages: [],
    currentAssistantMessage: "",
    agentStreamTail: new Map(),
    agentStreamHead: new Map(),
    agentTurnLiveness: new Map(),
    messageSubmissions: new Map(),
    agentTimelineCursor: new Map(),
    agentTimelineUnsettledTurn: new Map(),
    agentTimelineHasOlder: new Map(),
    agentTimelineHasNewer: new Map(),
    agentTimelineOlderFetchInFlight: new Map(),
    historySyncGeneration: 0,
    agentHistorySyncGeneration: new Map(),
    agentAuthoritativeHistoryApplied: new Map(),
    agentCachedTimelineRestored: new Map(),
    initializingAgents: new Map(),
    agents: new Map(),
    workspaceAgentActivity: new Map(),
    agentDetails: new Map(),
    agentOverlays: new Map(),
    agentOverlayBases: new Map(),
    workspaces: new Map(),
    projects: new Map(),
    restoringWorkspaces: new Map(),
    pendingPermissions: new Map(),
    fileExplorer: new Map(),
  };
}

function areServerCapabilitiesEqual(
  current: ServerCapabilities | undefined,
  next: ServerCapabilities | undefined,
): boolean {
  return JSON.stringify(current ?? null) === JSON.stringify(next ?? null);
}

function areServerInfoFeaturesEqual(
  current: ServerInfoStatusPayload["features"] | undefined,
  next: ServerInfoStatusPayload["features"] | undefined,
): boolean {
  return JSON.stringify(current ?? null) === JSON.stringify(next ?? null);
}

function isSessionServerInfoUnchanged(input: {
  currentServerInfo: SessionState["serverInfo"] | undefined;
  nextHostname: string | null;
  nextVersion: string | null;
  nextMachineKind: string | null;
  nextDesktopManaged: boolean | undefined;
  nextPasswordConfigured: boolean | undefined;
  nextPasswordManagedByEnv: boolean | undefined;
  nextPermissions: ServerInfoStatusPayload["permissions"] | undefined;
  nextCapabilities: ServerCapabilities | undefined;
  nextFeatures: ServerInfoStatusPayload["features"] | undefined;
  nextServerId: string;
}): boolean {
  const { currentServerInfo } = input;
  if (!currentServerInfo) {
    return false;
  }
  const prevHostname = currentServerInfo.hostname?.trim() || null;
  const prevVersion = currentServerInfo.version?.trim() || null;
  const prevMachineKind = currentServerInfo.machineKind?.trim() || null;
  return (
    currentServerInfo.serverId === input.nextServerId &&
    prevHostname === input.nextHostname &&
    prevVersion === input.nextVersion &&
    prevMachineKind === input.nextMachineKind &&
    currentServerInfo.desktopManaged === input.nextDesktopManaged &&
    areServerInfoAuthFieldsEqual(currentServerInfo, input) &&
    areServerCapabilitiesEqual(currentServerInfo.capabilities, input.nextCapabilities) &&
    areServerInfoFeaturesEqual(currentServerInfo.features, input.nextFeatures)
  );
}

function areServerInfoPermissionsEqual(
  left: ServerInfoStatusPayload["permissions"] | undefined,
  right: ServerInfoStatusPayload["permissions"] | undefined,
): boolean {
  if (left === right) return true;
  if (!left || !right || left.length !== right.length) return false;
  return left.every((permission, index) => permission === right[index]);
}

function areServerInfoAuthFieldsEqual(
  current: NonNullable<SessionState["serverInfo"]>,
  input: {
    nextPasswordConfigured: boolean | undefined;
    nextPasswordManagedByEnv: boolean | undefined;
    nextPermissions: ServerInfoStatusPayload["permissions"] | undefined;
  },
): boolean {
  return (
    current.passwordConfigured === input.nextPasswordConfigured &&
    current.passwordManagedByEnv === input.nextPasswordManagedByEnv &&
    areServerInfoPermissionsEqual(current.permissions, input.nextPermissions)
  );
}

/** The poll timestamp alone is not a change worth a render. */
function isSameTailscaleStatus(
  current: ServerInfoStatusPayload["tailscale"] | undefined,
  next: ServerInfoStatusPayload["tailscale"] | undefined,
): boolean {
  const strip = (status: ServerInfoStatusPayload["tailscale"] | undefined) => {
    if (!status) return null;
    const { checkedAt_ms: _checkedAt, ...rest } = status;
    return rest;
  };
  return JSON.stringify(strip(current)) === JSON.stringify(strip(next));
}

export const useSessionStore = create<SessionStore>()(
  subscribeWithSelector((set, get) => {
    let nextCancellationRequestId = 0;
    const commitActivityUpdates: AgentLastActivityCommitter = (updates) => {
      set((prev) => {
        let nextActivity: Map<string, Date> | null = null;
        for (const [agentId, timestamp] of updates.entries()) {
          const current = prev.agentLastActivity.get(agentId);
          if (current && current.getTime() >= timestamp.getTime()) {
            continue;
          }
          if (!nextActivity) {
            nextActivity = new Map(prev.agentLastActivity);
          }
          nextActivity.set(agentId, timestamp);
        }
        if (!nextActivity) {
          return prev;
        }
        return {
          ...prev,
          agentLastActivity: nextActivity,
        };
      });
    };
    agentLastActivityCoalescer.setCommitter(commitActivityUpdates);

    return {
      sessions: {},
      agentLastActivity: new Map(),

      // Session management
      initializeSession: (serverId, client, clientGeneration) => {
        set((prev) => {
          if (prev.sessions[serverId]) {
            return prev;
          }
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: createInitialSessionState(serverId, client, clientGeneration),
            },
          };
        });
      },

      restoreSessionReplica: (serverId, replica) => {
        set((prev) => {
          if (prev.sessions[serverId]) {
            return prev;
          }
          const session = createInitialSessionState(serverId, null);
          const timeline = replica.timeline;
          const agentStreamTail = new Map<string, StreamItem[]>();
          if (timeline) {
            agentStreamTail.set(timeline.agentId, timeline.items);
          }
          const agentLastActivity = new Map(prev.agentLastActivity);
          for (const agent of replica.agents.values()) {
            agentLastActivity.set(agent.id, agent.lastActivityAt);
          }
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: {
                ...session,
                agents: replica.agents,
                workspaceAgentActivity: buildWorkspaceAgentActivityIndex(replica.agents),
                workspaces: replica.workspaces,
                projects: replica.projects,
                agentStreamTail,
              },
            },
            agentLastActivity,
          };
        });
      },

      remapAgentIds: (serverId, idMap) => {
        if (Object.keys(idMap).length === 0) {
          return;
        }
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session) {
            return prev;
          }
          const remapKey = (id: string): string => idMap[id] ?? id;
          const rekeyMap = <T>(map: Map<string, T>): Map<string, T> => {
            let changed = false;
            const next = new Map<string, T>();
            for (const [key, value] of map) {
              const nextKey = remapKey(key);
              if (nextKey !== key) {
                changed = true;
              }
              if (!next.has(nextKey)) {
                next.set(nextKey, value);
              }
            }
            return changed ? next : map;
          };
          const rekeyAgentMap = (map: Map<string, Agent>): Map<string, Agent> => {
            let changed = false;
            const next = new Map<string, Agent>();
            for (const [key, agent] of map) {
              const nextKey = remapKey(key);
              if (nextKey !== key) {
                changed = true;
              }
              if (!next.has(nextKey)) {
                next.set(nextKey, nextKey === key ? agent : { ...agent, id: nextKey });
              }
            }
            return changed ? next : map;
          };
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: {
                ...session,
                focusedAgentId: session.focusedAgentId
                  ? remapKey(session.focusedAgentId)
                  : session.focusedAgentId,
                agents: rekeyAgentMap(session.agents),
                agentDetails: rekeyAgentMap(session.agentDetails),
                agentStreamTail: rekeyMap(session.agentStreamTail),
                agentStreamHead: rekeyMap(session.agentStreamHead),
                agentTurnLiveness: rekeyMap(session.agentTurnLiveness),
                messageSubmissions: rekeyMap(session.messageSubmissions),
                agentTimelineCursor: rekeyMap(session.agentTimelineCursor),
                agentTimelineUnsettledTurn: rekeyMap(session.agentTimelineUnsettledTurn),
                agentTimelineHasOlder: rekeyMap(session.agentTimelineHasOlder),
                agentTimelineHasNewer: rekeyMap(session.agentTimelineHasNewer),
                agentTimelineOlderFetchInFlight: rekeyMap(session.agentTimelineOlderFetchInFlight),
                agentHistorySyncGeneration: rekeyMap(session.agentHistorySyncGeneration),
                agentAuthoritativeHistoryApplied: rekeyMap(
                  session.agentAuthoritativeHistoryApplied,
                ),
                agentCachedTimelineRestored: rekeyMap(session.agentCachedTimelineRestored),
                initializingAgents: rekeyMap(session.initializingAgents),
                pendingPermissions: rekeyMap(session.pendingPermissions),
                fileExplorer: rekeyMap(session.fileExplorer),
              },
            },
          };
        });
      },

      clearSession: (serverId) => {
        clearUnarchiveAgentPendingForServer(serverId);
        agentLastActivityCoalescer.flushNow();
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session) {
            return prev;
          }
          const nextSessions = { ...prev.sessions };
          delete nextSessions[serverId];
          let nextActivity = prev.agentLastActivity;
          if (session.agents.size > 0 || session.agentDetails.size > 0) {
            const candidate = new Map(prev.agentLastActivity);
            let changed = false;
            for (const agentId of new Set([
              ...session.agents.keys(),
              ...session.agentDetails.keys(),
            ])) {
              if (candidate.delete(agentId)) {
                changed = true;
              }
              agentLastActivityCoalescer.deletePending(agentId);
            }
            if (changed) {
              nextActivity = candidate;
            }
          }
          return {
            ...prev,
            sessions: nextSessions,
            agentLastActivity: nextActivity,
          };
        });
      },

      updateSessionClient: (serverId, client, clientGeneration = 0) => {
        set((prev) => {
          const session = prev.sessions[serverId];

          if (!session) {
            return prev;
          }

          if (session.client === client && session.clientGeneration === clientGeneration) {
            return prev;
          }

          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: {
                ...session,
                client,
                clientGeneration,
              },
            },
          };
        });
      },

      setViewedTimelineSync: (serverId, viewedTimelineSync) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session || session.viewedTimelineSync === viewedTimelineSync) {
            return prev;
          }
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: { ...session, viewedTimelineSync },
            },
          };
        });
      },

      updateSessionServerInfo: (serverId, info) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session) {
            return prev;
          }

          const nextHostname = info.hostname?.trim() || null;
          const nextVersion = info.version?.trim() || null;
          const nextMachineKind = info.machineKind?.trim() || null;
          const nextDesktopManaged = info.desktopManaged;
          const nextPasswordConfigured = info.passwordConfigured;
          const nextPasswordManagedByEnv = info.passwordManagedByEnv;
          const nextPermissions = info.permissions;
          const nextCapabilities = info.capabilities;
          const nextFeatures = info.features;
          const nextTailscale = info.tailscale;

          if (
            isSessionServerInfoUnchanged({
              currentServerInfo: session.serverInfo,
              nextHostname,
              nextVersion,
              nextMachineKind,
              nextDesktopManaged,
              nextPasswordConfigured,
              nextPasswordManagedByEnv,
              nextPermissions,
              nextCapabilities,
              nextFeatures,
              nextServerId: info.serverId,
            }) &&
            isSameTailscaleStatus(session.serverInfo?.tailscale, nextTailscale)
          ) {
            return prev;
          }

          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: {
                ...session,
                serverInfo: {
                  serverId: info.serverId,
                  hostname: nextHostname,
                  version: nextVersion,
                  ...(nextMachineKind !== null ? { machineKind: nextMachineKind } : {}),
                  ...(nextDesktopManaged !== undefined
                    ? { desktopManaged: nextDesktopManaged }
                    : {}),
                  ...(nextPasswordConfigured !== undefined
                    ? { passwordConfigured: nextPasswordConfigured }
                    : {}),
                  ...(nextPasswordManagedByEnv !== undefined
                    ? { passwordManagedByEnv: nextPasswordManagedByEnv }
                    : {}),
                  ...(nextPermissions ? { permissions: nextPermissions } : {}),
                  ...(nextCapabilities ? { capabilities: nextCapabilities } : {}),
                  ...(nextFeatures ? { features: nextFeatures } : {}),
                  ...(nextTailscale ? { tailscale: nextTailscale } : {}),
                },
              },
            },
          };
        });
      },

      getSession: (serverId) => {
        return get().sessions[serverId];
      },

      // Audio state
      setIsPlayingAudio: (serverId, playing) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session || session.isPlayingAudio === playing) {
            return prev;
          }
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: { ...session, isPlayingAudio: playing },
            },
          };
        });
      },

      // Focus
      setFocusedAgentId: (serverId, agentId) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session || session.focusedAgentId === agentId) {
            return prev;
          }
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: {
                ...session,
                focusedAgentId: agentId,
              },
            },
          };
        });
      },

      setFocusedTerminalId: (serverId, terminalId) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session || session.focusedTerminalId === terminalId) {
            return prev;
          }
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: {
                ...session,
                focusedTerminalId: terminalId,
              },
            },
          };
        });
      },

      // Messages
      setMessages: (serverId, messages) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session) {
            return prev;
          }
          const nextMessages =
            typeof messages === "function" ? messages(session.messages) : messages;
          if (session.messages === nextMessages) {
            return prev;
          }
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: { ...session, messages: nextMessages },
            },
          };
        });
      },

      setCurrentAssistantMessage: (serverId, message) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session) {
            return prev;
          }
          const nextMessage =
            typeof message === "function" ? message(session.currentAssistantMessage) : message;
          if (session.currentAssistantMessage === nextMessage) {
            return prev;
          }
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: { ...session, currentAssistantMessage: nextMessage },
            },
          };
        });
      },

      // Stream state (head/tail model)
      setAgentStreamTail: (serverId, state) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session) {
            return prev;
          }
          const nextState = typeof state === "function" ? state(session.agentStreamTail) : state;
          if (session.agentStreamTail === nextState) {
            return prev;
          }
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: { ...session, agentStreamTail: nextState },
            },
          };
        });
      },

      setAgentStreamHead: (serverId, state) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session) {
            return prev;
          }
          const nextState = typeof state === "function" ? state(session.agentStreamHead) : state;
          if (session.agentStreamHead === nextState) {
            return prev;
          }
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: { ...session, agentStreamHead: nextState },
            },
          };
        });
      },

      setAgentStreamState: (serverId, agentId, state) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session) {
            return prev;
          }

          let nextTail = session.agentStreamTail;
          let nextHead = session.agentStreamHead;
          let changedTail = false;
          let changedHead = false;

          if (state.tail !== undefined) {
            const existingTail = session.agentStreamTail.get(agentId);
            if (existingTail !== state.tail) {
              nextTail = new Map(session.agentStreamTail);
              nextTail.set(agentId, state.tail);
              changedTail = true;
            }
          }

          if (state.head !== undefined) {
            const existingHead = session.agentStreamHead.get(agentId);
            const shouldDeleteHead = state.head.length === 0;
            if (shouldDeleteHead) {
              if (session.agentStreamHead.has(agentId)) {
                nextHead = new Map(session.agentStreamHead);
                nextHead.delete(agentId);
                changedHead = true;
              }
            } else if (existingHead !== state.head) {
              nextHead = new Map(session.agentStreamHead);
              nextHead.set(agentId, state.head);
              changedHead = true;
            }
          }

          const currentSubmissions = session.messageSubmissions.get(agentId) ?? [];
          const observedSubmissions = observeMessageSubmissionCanonical(
            currentSubmissions,
            state.acknowledgedClientMessageIds ?? [],
          );
          const changedSubmissions = observedSubmissions !== currentSubmissions;

          if (!changedTail && !changedHead && !changedSubmissions) {
            return prev;
          }

          let messageSubmissions = session.messageSubmissions;
          if (changedSubmissions) {
            messageSubmissions = new Map(session.messageSubmissions);
            if (observedSubmissions.length > 0) {
              messageSubmissions.set(agentId, observedSubmissions);
            } else {
              messageSubmissions.delete(agentId);
            }
          }

          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: {
                ...session,
                agentStreamTail: nextTail,
                agentStreamHead: nextHead,
                messageSubmissions,
              },
            },
          };
        });
      },

      applyAgentTurnLiveness: (serverId, agentId, transition) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session) return prev;
          const agentTurnLiveness = applyTurnLivenessTransition(
            session.agentTurnLiveness,
            agentId,
            transition,
          );
          const agentTimelineUnsettledTurn = releaseSettledUnsettledTurn(
            session.agentTimelineUnsettledTurn,
            agentId,
            readTurnLiveness(agentTurnLiveness, agentId),
            Array.isArray(transition) ? transition : [transition],
          );
          if (
            agentTurnLiveness === session.agentTurnLiveness &&
            agentTimelineUnsettledTurn === session.agentTimelineUnsettledTurn
          ) {
            return prev;
          }
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: { ...session, agentTurnLiveness, agentTimelineUnsettledTurn },
            },
          };
        });
      },

      beginAgentCancellation: (serverId, agentId) => {
        nextCancellationRequestId += 1;
        const requestId = nextCancellationRequestId;
        get().applyAgentTurnLiveness(serverId, agentId, {
          type: "cancellation_started",
          requestId,
        });
        return requestId;
      },

      settleAgentCancellation: (serverId, agentId, requestId) => {
        get().applyAgentTurnLiveness(serverId, agentId, {
          type: "cancellation_settled",
          requestId,
        });
      },

      clearAgentTurnLiveness: (serverId) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session || session.agentTurnLiveness.size === 0) return prev;
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: { ...session, agentTurnLiveness: new Map() },
            },
          };
        });
      },

      beginAgentMessageSubmission: (serverId, agentId, message) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session) return prev;
          if (!message.clientMessageId) {
            throw new Error("Beginning a message submission requires client identity");
          }
          const currentTail = session.agentStreamTail.get(agentId) ?? [];
          const currentHead = session.agentStreamHead.get(agentId) ?? [];
          const stream = appendSubmittedUserMessage({
            tail: currentTail,
            head: currentHead,
            message,
          });
          const submissions = beginMessageSubmission(
            session.messageSubmissions.get(agentId) ?? [],
            { clientMessageId: message.clientMessageId },
          );
          const messageSubmissions = new Map(session.messageSubmissions);
          messageSubmissions.set(agentId, submissions);
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: {
                ...session,
                agentStreamTail:
                  stream.tail === currentTail
                    ? session.agentStreamTail
                    : new Map(session.agentStreamTail).set(agentId, stream.tail),
                agentStreamHead:
                  stream.head === currentHead
                    ? session.agentStreamHead
                    : new Map(session.agentStreamHead).set(agentId, stream.head),
                messageSubmissions,
              },
            },
          };
        });
      },

      acceptAgentMessageSubmission: (serverId, agentId, clientMessageId) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session) return prev;
          const currentSubmissions = session.messageSubmissions.get(agentId) ?? [];
          const submissions = acceptMessageSubmission(currentSubmissions, clientMessageId);
          if (submissions === currentSubmissions) return prev;
          const messageSubmissions = new Map(session.messageSubmissions);
          if (submissions.length > 0) {
            messageSubmissions.set(agentId, submissions);
          } else {
            messageSubmissions.delete(agentId);
          }
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: { ...session, messageSubmissions },
            },
          };
        });
      },

      rejectAgentMessageSubmission: (serverId, agentId, clientMessageId) => {
        let outcome: MessageSubmissionRejectionOutcome = "unknown";
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session) return prev;
          const currentTail = session.agentStreamTail.get(agentId) ?? [];
          const currentHead = session.agentStreamHead.get(agentId) ?? [];
          const currentSubmissions = session.messageSubmissions.get(agentId) ?? [];
          const result = rejectMessageSubmission(currentSubmissions, clientMessageId);
          outcome = result.outcome;
          if (outcome === "unknown") return prev;
          const stream =
            outcome === "rejected"
              ? removeSubmittedUserMessage({
                  tail: currentTail,
                  head: currentHead,
                  clientMessageId,
                })
              : { tail: currentTail, head: currentHead };
          const messageSubmissions = new Map(session.messageSubmissions);
          if (result.submissions.length > 0) {
            messageSubmissions.set(agentId, result.submissions);
          } else {
            messageSubmissions.delete(agentId);
          }
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: {
                ...session,
                agentStreamTail:
                  stream.tail === currentTail
                    ? session.agentStreamTail
                    : new Map(session.agentStreamTail).set(agentId, stream.tail),
                agentStreamHead:
                  stream.head === currentHead
                    ? session.agentStreamHead
                    : new Map(session.agentStreamHead).set(agentId, stream.head),
                messageSubmissions,
              },
            },
          };
        });
        return outcome;
      },

      handoffCreatedAgentUserMessage: (serverId, agentId, message) => {
        let didHandoff = false;
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session) {
            return prev;
          }

          const currentTail = session.agentStreamTail.get(agentId) ?? [];
          const currentHead = session.agentStreamHead.get(agentId) ?? [];
          const result = handoffCreatedAgentUserMessageToStream({
            tail: currentTail,
            head: currentHead,
            message,
          });
          if (!result.changedTail && !result.changedHead) {
            return prev;
          }

          const nextTail = result.changedTail
            ? new Map(session.agentStreamTail).set(agentId, result.tail)
            : session.agentStreamTail;
          const nextHead = result.changedHead
            ? new Map(session.agentStreamHead).set(agentId, result.head)
            : session.agentStreamHead;
          didHandoff = true;

          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: {
                ...session,
                agentStreamTail: nextTail,
                agentStreamHead: nextHead,
              },
            },
          };
        });
        return didHandoff;
      },

      clearAgentStreamHead: (serverId, agentId) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session) {
            return prev;
          }
          if (!session.agentStreamHead.has(agentId)) {
            return prev;
          }
          const nextHead = new Map(session.agentStreamHead);
          nextHead.delete(agentId);
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: { ...session, agentStreamHead: nextHead },
            },
          };
        });
      },

      releaseAgentTimeline: (serverId, agentId) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session) return prev;
          const timelineKeys = [
            "agentStreamTail",
            "agentStreamHead",
            "agentTimelineCursor",
            "agentTimelineUnsettledTurn",
            "agentTimelineHasOlder",
            "agentTimelineHasNewer",
            "agentTimelineOlderFetchInFlight",
            "agentHistorySyncGeneration",
            "agentAuthoritativeHistoryApplied",
            "agentCachedTimelineRestored",
          ] as const satisfies readonly (keyof SessionState)[];
          let next: SessionState | null = null;
          for (const key of timelineKeys) {
            const current: Map<string, unknown> = session[key];
            if (!current.has(agentId)) continue;
            const without = new Map(current);
            without.delete(agentId);
            next = { ...(next ?? session), [key]: without };
          }
          if (!next) return prev;
          return { ...prev, sessions: { ...prev.sessions, [serverId]: next } };
        });
      },

      setAgentTimelineCursor: (serverId, state) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session) {
            return prev;
          }
          const nextState =
            typeof state === "function" ? state(session.agentTimelineCursor) : state;
          if (session.agentTimelineCursor === nextState) {
            return prev;
          }
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: { ...session, agentTimelineCursor: nextState },
            },
          };
        });
      },

      setAgentTimelineHasOlder: (serverId, state) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session) {
            return prev;
          }
          const nextState =
            typeof state === "function" ? state(session.agentTimelineHasOlder) : state;
          if (session.agentTimelineHasOlder === nextState) {
            return prev;
          }
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: { ...session, agentTimelineHasOlder: nextState },
            },
          };
        });
      },

      setAgentTimelineHasNewer: (serverId, state) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session) return prev;
          const nextState =
            typeof state === "function" ? state(session.agentTimelineHasNewer) : state;
          if (session.agentTimelineHasNewer === nextState) return prev;
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: { ...session, agentTimelineHasNewer: nextState },
            },
          };
        });
      },

      setAgentTimelineOlderFetchInFlight: (serverId, state) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session) {
            return prev;
          }
          const nextState =
            typeof state === "function" ? state(session.agentTimelineOlderFetchInFlight) : state;
          if (session.agentTimelineOlderFetchInFlight === nextState) {
            return prev;
          }
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: { ...session, agentTimelineOlderFetchInFlight: nextState },
            },
          };
        });
      },

      bumpHistorySyncGeneration: (serverId) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session) {
            return prev;
          }
          const nextGeneration = session.historySyncGeneration + 1;
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: {
                ...session,
                historySyncGeneration: nextGeneration,
              },
            },
          };
        });
      },

      markAgentHistorySynchronized: (serverId, agentId) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session) {
            return prev;
          }
          const currentGeneration = session.historySyncGeneration;
          const previousGeneration = session.agentHistorySyncGeneration.get(agentId);
          if (previousGeneration === currentGeneration) {
            return prev;
          }
          const nextMap = new Map(session.agentHistorySyncGeneration);
          nextMap.set(agentId, currentGeneration);
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: {
                ...session,
                agentHistorySyncGeneration: nextMap,
              },
            },
          };
        });
      },

      setAgentAuthoritativeHistoryApplied: (serverId, agentId, applied) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session) {
            return prev;
          }

          const previousApplied = session.agentAuthoritativeHistoryApplied.get(agentId) ?? false;
          if (previousApplied === applied) {
            return prev;
          }

          const nextApplied = new Map(session.agentAuthoritativeHistoryApplied);
          if (applied) {
            nextApplied.set(agentId, true);
          } else {
            nextApplied.delete(agentId);
          }

          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: {
                ...session,
                agentAuthoritativeHistoryApplied: nextApplied,
              },
            },
          };
        });
      },

      applyAgentTimelineResponseState: (serverId, agentId, state) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session) return prev;

          const nextTail = new Map(session.agentStreamTail);
          nextTail.set(agentId, state.items);
          const nextHead = new Map(session.agentStreamHead);
          if (state.head.length > 0) nextHead.set(agentId, state.head);
          else nextHead.delete(agentId);
          const nextCursor = new Map(session.agentTimelineCursor);
          if (state.range) nextCursor.set(agentId, state.range);
          else nextCursor.delete(agentId);
          const nextHasOlder = new Map(session.agentTimelineHasOlder);
          if (state.older !== "unchanged") {
            nextHasOlder.set(agentId, state.older === "available");
          }
          const nextHasNewer = new Map(session.agentTimelineHasNewer);
          nextHasNewer.set(agentId, state.newer);
          const nextAuthoritative = new Map(session.agentAuthoritativeHistoryApplied);
          const nextSyncGeneration = new Map(session.agentHistorySyncGeneration);
          const currentSubmissions = session.messageSubmissions.get(agentId) ?? [];
          const observedSubmissions = observeMessageSubmissionCanonical(
            currentSubmissions,
            state.acknowledgedClientMessageIds,
          );
          let messageSubmissions = session.messageSubmissions;
          if (observedSubmissions !== currentSubmissions) {
            messageSubmissions = new Map(session.messageSubmissions);
            if (observedSubmissions.length > 0) {
              messageSubmissions.set(agentId, observedSubmissions);
            } else {
              messageSubmissions.delete(agentId);
            }
          }
          if (state.synchronized) {
            nextAuthoritative.set(agentId, true);
            nextSyncGeneration.set(agentId, session.historySyncGeneration);
          }
          const agentTimelineUnsettledTurn = commitUnsettledTurn(
            session.agentTimelineUnsettledTurn,
            agentId,
            state,
          );

          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: {
                ...session,
                agentStreamTail: nextTail,
                agentStreamHead: nextHead,
                agentTimelineCursor: nextCursor,
                agentTimelineHasOlder: nextHasOlder,
                agentTimelineHasNewer: nextHasNewer,
                agentTimelineUnsettledTurn,
                agentAuthoritativeHistoryApplied: nextAuthoritative,
                agentHistorySyncGeneration: nextSyncGeneration,
                messageSubmissions,
              },
            },
          };
        });
      },

      setAgentTimelineUnsettledTurn: (serverId, agentId, turn) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session) return prev;
          const current = session.agentTimelineUnsettledTurn;
          const next = turn
            ? withUnsettledTurn(current, agentId, turn)
            : withoutUnsettledTurn(current, agentId);
          if (next === current) return prev;
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: { ...session, agentTimelineUnsettledTurn: next },
            },
          };
        });
      },

      // Initializing agents
      setInitializingAgents: (serverId, state) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session) {
            return prev;
          }
          const nextState = typeof state === "function" ? state(session.initializingAgents) : state;
          if (session.initializingAgents === nextState) {
            return prev;
          }
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: { ...session, initializingAgents: nextState },
            },
          };
        });
      },

      // Agents
      setAgents: (serverId, agents) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session) {
            return prev;
          }
          const projected = projectAgentMapWithOverlays({
            current: session.agents,
            otherMap: session.agentDetails,
            updater: agents,
            overlays: session.agentOverlays,
            bases: session.agentOverlayBases,
          });
          if (!projected) {
            return prev;
          }
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: {
                ...session,
                agents: projected.agents,
                agentOverlays: projected.overlays,
                agentOverlayBases: projected.bases,
                workspaceAgentActivity: buildWorkspaceAgentActivityIndex(
                  projected.agents,
                  session.workspaceAgentActivity,
                ),
              },
            },
          };
        });
      },

      setAgentDetails: (serverId, agents) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session) {
            return prev;
          }
          const projected = projectAgentMapWithOverlays({
            current: session.agentDetails,
            otherMap: session.agents,
            updater: agents,
            overlays: session.agentOverlays,
            bases: session.agentOverlayBases,
          });
          if (!projected) {
            return prev;
          }
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: {
                ...session,
                agentDetails: projected.agents,
                agentOverlays: projected.overlays,
                agentOverlayBases: projected.bases,
              },
            },
          };
        });
      },

      setAgentOverlay: (serverId, agentId, overlay) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session) return prev;
          const inAgents = session.agents.has(agentId);
          const inDetails = !inAgents && session.agentDetails.has(agentId);
          if (!inAgents && !inDetails) {
            if (!session.agentOverlays.has(agentId) && !session.agentOverlayBases.has(agentId)) {
              return prev;
            }
            const agentOverlays = new Map(session.agentOverlays);
            const agentOverlayBases = new Map(session.agentOverlayBases);
            agentOverlays.delete(agentId);
            agentOverlayBases.delete(agentId);
            return {
              ...prev,
              sessions: {
                ...prev.sessions,
                [serverId]: { ...session, agentOverlays, agentOverlayBases },
              },
            };
          }
          const targetMap = inAgents ? session.agents : session.agentDetails;
          const currentProjected = targetMap.get(agentId)!;
          const base = session.agentOverlayBases.get(agentId) ?? currentProjected;
          const agentOverlays = new Map(session.agentOverlays);
          const agentOverlayBases = new Map(session.agentOverlayBases);
          let nextAgent: Agent;
          if (overlay === null) {
            if (!agentOverlays.has(agentId) && !agentOverlayBases.has(agentId)) return prev;
            agentOverlays.delete(agentId);
            agentOverlayBases.delete(agentId);
            nextAgent = preserveAgentFieldIdentity(currentProjected, base);
          } else {
            agentOverlays.set(agentId, overlay);
            agentOverlayBases.set(agentId, base);
            nextAgent = preserveAgentFieldIdentity(currentProjected, overlay(base));
          }
          const nextMap =
            nextAgent === currentProjected ? targetMap : new Map(targetMap).set(agentId, nextAgent);
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: {
                ...session,
                agentOverlays,
                agentOverlayBases,
                ...(inAgents
                  ? {
                      agents: nextMap,
                      workspaceAgentActivity:
                        nextMap === session.agents
                          ? session.workspaceAgentActivity
                          : buildWorkspaceAgentActivityIndex(
                              nextMap,
                              session.workspaceAgentActivity,
                            ),
                    }
                  : { agentDetails: nextMap }),
              },
            },
          };
        });
      },

      setWorkspaces: (serverId, workspaces) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session) {
            return prev;
          }
          const nextWorkspaces =
            typeof workspaces === "function" ? workspaces(session.workspaces) : workspaces;
          const preservedWorkspaces = preserveWorkspaceMapIdentity(
            session.workspaces,
            nextWorkspaces,
          );
          if (session.workspaces === preservedWorkspaces) {
            return prev;
          }
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: { ...session, workspaces: preservedWorkspaces },
            },
          };
        });
      },

      setProjects: (serverId, projects) => {
        const next = new Map<string, ProjectDescriptor>();
        for (const project of projects) next.set(project.projectId, project);
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session || projectMapsEqual(session.projects, next)) return prev;
          return {
            ...prev,
            sessions: { ...prev.sessions, [serverId]: { ...session, projects: next } },
          };
        });
      },

      upsertProject: (serverId, project) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session || equal(session.projects.get(project.projectId), project)) return prev;
          const projects = new Map(session.projects);
          projects.set(project.projectId, project);
          return {
            ...prev,
            sessions: { ...prev.sessions, [serverId]: { ...session, projects } },
          };
        });
      },

      removeProject: (serverId, projectId) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session?.projects.has(projectId)) return prev;
          const projects = new Map(session.projects);
          projects.delete(projectId);
          return {
            ...prev,
            sessions: { ...prev.sessions, [serverId]: { ...session, projects } },
          };
        });
      },

      setWorkspaceRestoreStatus: (serverId, workspaceId, status) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session) {
            return prev;
          }
          if (session.restoringWorkspaces.get(workspaceId) === status) {
            return prev;
          }
          // A late dir-gone timeout must not override a successful restore:
          // only mark failed while still restoring and the descriptor is absent.
          if (
            status === "failed" &&
            (session.restoringWorkspaces.get(workspaceId) !== "restoring" ||
              session.workspaces.has(workspaceId))
          ) {
            return prev;
          }
          const next = new Map(session.restoringWorkspaces);
          next.set(workspaceId, status);
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: { ...session, restoringWorkspaces: next },
            },
          };
        });
      },

      clearWorkspaceRestoreStatus: (serverId, workspaceId) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session || !session.restoringWorkspaces.has(workspaceId)) {
            return prev;
          }
          const next = new Map(session.restoringWorkspaces);
          next.delete(workspaceId);
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: { ...session, restoringWorkspaces: next },
            },
          };
        });
      },

      seedWorkspaces: (serverId, workspaces) => {
        const existing = get().sessions[serverId]?.workspaces;
        // Creation responses seed missing rows; live directory updates own existing rows.
        const missing = Array.from(workspaces).filter(
          (workspace) =>
            !existing?.has(workspace.id) &&
            !isWorkspaceArchivePending({ serverId, workspaceId: workspace.id }),
        );
        get().mergeWorkspaces(serverId, missing);
      },

      mergeWorkspaces: (serverId, workspaces) => {
        const nextEntries = Array.from(workspaces);
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session || nextEntries.length === 0) {
            return prev;
          }
          const next = new Map(session.workspaces);
          let changed = false;
          // A descriptor arriving is the success signal for a pending restore:
          // clear it at the source so every entry point converges to "ready".
          let nextRestoring: Map<string, WorkspaceRestoreStatus> | null = null;
          for (const workspace of nextEntries) {
            if (session.restoringWorkspaces.has(workspace.id)) {
              nextRestoring ??= new Map(session.restoringWorkspaces);
              nextRestoring.delete(workspace.id);
              changed = true;
            }
            const existing = next.get(workspace.id);
            const nextWorkspace = preserveWorkspaceDescriptorIdentity(workspace, existing);
            if (existing === nextWorkspace) {
              continue;
            }
            next.set(workspace.id, nextWorkspace);
            changed = true;
          }
          if (!changed) {
            return prev;
          }
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: {
                ...session,
                workspaces: next,
                restoringWorkspaces: nextRestoring ?? session.restoringWorkspaces,
              },
            },
          };
        });
      },

      removeWorkspace: (serverId, workspaceId) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          const workspaceKey = resolveWorkspaceMapKeyByIdentity({
            workspaces: session?.workspaces,
            workspaceId,
          });
          if (!session || !workspaceKey) {
            return prev;
          }
          const next = new Map(session.workspaces);
          next.delete(workspaceKey);
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: { ...session, workspaces: next },
            },
          };
        });
      },

      // Agent activity timestamps (top-level, does NOT mutate session object)
      setAgentLastActivity: (agentId, timestamp) => {
        agentLastActivityCoalescer.enqueue(agentId, timestamp);
      },

      setAgentLastActivityBatch: (updates) => {
        set((prev) => {
          const nextActivity =
            typeof updates === "function" ? updates(prev.agentLastActivity) : updates;
          if (nextActivity === prev.agentLastActivity) {
            return prev;
          }
          if (nextActivity.size === 0) {
            if (prev.agentLastActivity.size === 0) {
              return prev;
            }
            return {
              ...prev,
              agentLastActivity: new Map(),
            };
          }
          let changed = false;
          for (const [agentId, timestamp] of nextActivity.entries()) {
            const currentTimestamp = prev.agentLastActivity.get(agentId);
            if (!currentTimestamp || currentTimestamp.getTime() !== timestamp.getTime()) {
              changed = true;
              break;
            }
          }
          if (!changed && nextActivity.size === prev.agentLastActivity.size) {
            return prev;
          }
          return {
            ...prev,
            agentLastActivity: new Map(nextActivity),
          };
        });
      },

      flushAgentLastActivity: () => {
        agentLastActivityCoalescer.flushNow();
      },

      // Permissions
      setPendingPermissions: (serverId, perms) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session) {
            return prev;
          }
          const nextPerms = typeof perms === "function" ? perms(session.pendingPermissions) : perms;
          if (session.pendingPermissions === nextPerms) {
            return prev;
          }
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: { ...session, pendingPermissions: nextPerms },
            },
          };
        });
      },

      // File explorer
      setFileExplorer: (serverId, state) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session) {
            return prev;
          }
          const nextState = typeof state === "function" ? state(session.fileExplorer) : state;
          if (session.fileExplorer === nextState) {
            return prev;
          }
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: { ...session, fileExplorer: nextState },
            },
          };
        });
      },

      // Hydration
      setHasHydratedAgents: (serverId, hydrated) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session || session.hasHydratedAgents === hydrated) {
            return prev;
          }
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: { ...session, hasHydratedAgents: hydrated },
            },
          };
        });
      },

      setHasHydratedWorkspaces: (serverId, hydrated) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session || session.hasHydratedWorkspaces === hydrated) {
            return prev;
          }
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: { ...session, hasHydratedWorkspaces: hydrated },
            },
          };
        });
      },

      setHasWorkspaceDirectorySnapshot: (serverId, available) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session || session.hasWorkspaceDirectorySnapshot === available) return prev;
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: { ...session, hasWorkspaceDirectorySnapshot: available },
            },
          };
        });
      },

      markCachedDirectoryRestored: (serverId) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session || session.hasRestoredCachedDirectory) return prev;
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: { ...session, hasRestoredCachedDirectory: true },
            },
          };
        });
      },

      markCachedTimelineRestored: (serverId, agentId) => {
        set((prev) => {
          const session = prev.sessions[serverId];
          if (!session || session.agentCachedTimelineRestored.get(agentId) === true) return prev;
          const restored = new Map(session.agentCachedTimelineRestored);
          restored.set(agentId, true);
          return {
            ...prev,
            sessions: {
              ...prev.sessions,
              [serverId]: { ...session, agentCachedTimelineRestored: restored },
            },
          };
        });
      },

      // Agent directory - derived from agents (computed on-demand)
      getAgentDirectory: (serverId) => {
        const state = get();
        const session = state.sessions[serverId];
        if (!session) {
          return undefined;
        }

        const entries: AgentDirectoryEntry[] = [];
        for (const agent of session.agents.values()) {
          // Get lastActivityAt from top-level slice, fallback to agent.lastActivityAt
          const lastActivityAt = state.agentLastActivity.get(agent.id) ?? agent.lastActivityAt;
          entries.push({
            id: agent.id,
            serverId,
            title: agent.title ?? null,
            status: agent.status,
            lastActivityAt,
            cwd: agent.cwd,
            provider: agent.provider,
            pendingPermissionCount: agent.pendingPermissions.length,
            requiresAttention: agent.requiresAttention ?? false,
            attentionReason: agent.attentionReason ?? null,
            attentionTimestamp: agent.attentionTimestamp ?? null,
            createdAt: agent.createdAt,
            labels: agent.labels,
          });
        }
        return entries;
      },
    };
  }),
);

export function useWorkspaceRestoreStatus(
  serverId: string | null,
  workspaceId: string | null,
): WorkspaceRestoreStatus | null {
  return useSessionStore((state) =>
    serverId && workspaceId
      ? (state.sessions[serverId]?.restoringWorkspaces.get(workspaceId) ?? null)
      : null,
  );
}
