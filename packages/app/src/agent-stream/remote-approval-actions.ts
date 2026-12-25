import type { DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import type {
  AgentPermissionAction,
  AgentPermissionRequest,
} from "@jagentdesk/protocol/agent-types";
import {
  REMOTE_APPROVAL_ALWAYS_ACTION_ID,
  REMOTE_APPROVAL_METADATA_KEY,
} from "@jagentdesk/protocol/remote-approvals";

/**
 * ADR-0096 §4: "Always allow on …" changes the host's policy, so a session without
 * `daemon.manage` does not see it on a remote-machine card (the daemon refuses it anyway).
 * Provider cards that happen to use the same action id keep it.
 */
export function visiblePermissionActions(
  request: Pick<AgentPermissionRequest, "actions" | "metadata">,
  client: Pick<DaemonClient, "getLastServerInfoMessage"> | null,
): AgentPermissionAction[] {
  const actions = request.actions ?? [];
  if (!request.metadata?.[REMOTE_APPROVAL_METADATA_KEY]) return actions;
  const permissions = client?.getLastServerInfoMessage()?.permissions;
  if (!permissions || permissions.includes("daemon.manage")) return actions;
  return actions.filter((action) => action.id !== REMOTE_APPROVAL_ALWAYS_ACTION_ID);
}
