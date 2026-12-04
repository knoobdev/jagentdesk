import type { HostRuntimeConnectionStatus } from "@/runtime/host-runtime";
import type { WorkspaceDescriptor } from "@/stores/session-store";
import type { WorkspaceRecoveryModel } from "@/workspace-recovery/model";

export type WorkspaceRouteState =
  | { kind: "ready" }
  | {
      kind: "reconnecting";
      hostName: string;
      serverId: string;
      isTailnet: boolean;
      connectionStatus: Exclude<HostRuntimeConnectionStatus, "online">;
      lastError: string | null;
    }
  | {
      kind: "unreachable";
      hostName: string;
      serverId: string;
      isTailnet: boolean;
      connectionStatus: Exclude<HostRuntimeConnectionStatus, "online">;
      lastError: string | null;
    }
  | {
      // REQ 4: a local host failed to connect MAX_LOCAL_RETRIES times; auto-retry
      // stopped and the user is offered a remove-and-recreate action.
      kind: "localRetriesExhausted";
      hostName: string;
      serverId: string;
      lastError: string | null;
    }
  | { kind: "loading"; hostName: string; waitingFor: WorkspaceLoadingSource }
  | { kind: "missing"; hostName: string }
  | { kind: "needsHostUpgrade"; hostName: string }
  | {
      kind: "archived";
      hostName: string;
      recovery: Extract<WorkspaceRecoveryModel, { kind: "recoverable" }>;
    }
  | { kind: "recoveryUnavailable"; hostName: string; message: string }
  | { kind: "recoveryInspectionFailed"; hostName: string; error: string };

/**
 * What a missing workspace is waiting on. The local cache answers without the host; "connection"
 * and "workspace" wait on the host, first for it to connect, then for it to send the workspace.
 */
export type WorkspaceLoadingSource = "cache" | "connection" | "workspace";

export function resolveWorkspaceRouteState(input: {
  hostName: string;
  serverId: string;
  isTailnet: boolean;
  connectionStatus: HostRuntimeConnectionStatus;
  lastError: string | null;
  localRetriesExhausted: boolean;
  workspace: WorkspaceDescriptor | null;
  hasHydratedWorkspaces: boolean;
  /** The host's cached directory has been read, so a workspace it holds is in the store. */
  hasRestoredCachedDirectory: boolean;
  recovery: WorkspaceRecoveryModel;
}): WorkspaceRouteState {
  if (input.workspace) {
    if (input.connectionStatus === "online") {
      if (input.recovery.kind === "recoverable" && input.recovery.phase === "restoring") {
        return { kind: "archived", hostName: input.hostName, recovery: input.recovery };
      }
      return { kind: "ready" };
    }

    return {
      kind: "reconnecting",
      hostName: input.hostName,
      serverId: input.serverId,
      isTailnet: input.isTailnet,
      connectionStatus: input.connectionStatus,
      lastError: input.lastError,
    };
  }

  if (!input.hasRestoredCachedDirectory) {
    return { kind: "loading", hostName: input.hostName, waitingFor: "cache" };
  }

  if (input.connectionStatus !== "online") {
    if (input.localRetriesExhausted && !input.isTailnet) {
      return {
        kind: "localRetriesExhausted",
        hostName: input.hostName,
        serverId: input.serverId,
        lastError: input.lastError,
      };
    }
    // A host that is still connecting has not failed yet, so the workspace is still loading.
    if (input.connectionStatus === "connecting" || input.connectionStatus === "idle") {
      return { kind: "loading", hostName: input.hostName, waitingFor: "connection" };
    }
    return {
      kind: "unreachable",
      hostName: input.hostName,
      serverId: input.serverId,
      isTailnet: input.isTailnet,
      connectionStatus: input.connectionStatus,
      lastError: input.lastError,
    };
  }

  if (!input.hasHydratedWorkspaces) {
    return { kind: "loading", hostName: input.hostName, waitingFor: "workspace" };
  }
  if (input.recovery.kind === "idle") {
    return { kind: "missing", hostName: input.hostName };
  }

  switch (input.recovery.kind) {
    case "checking":
      return { kind: "loading", hostName: input.hostName, waitingFor: "workspace" };
    case "needsHostUpgrade":
      return { kind: "needsHostUpgrade", hostName: input.hostName };
    case "recoverable":
      return { kind: "archived", hostName: input.hostName, recovery: input.recovery };
    case "unavailable":
      return {
        kind: "recoveryUnavailable",
        hostName: input.hostName,
        message: input.recovery.recovery.message,
      };
    case "unsupportedAction":
      return {
        kind: "recoveryUnavailable",
        hostName: input.hostName,
        message: "Update JAgentDesk to recover this workspace.",
      };
    case "inspectionFailed":
      return {
        kind: "recoveryInspectionFailed",
        hostName: input.hostName,
        error: input.recovery.error,
      };
  }
}
