import { getRemoteParentServerId } from "@jagentdesk/protocol/agent-labels";

/**
 * The one rule for whether an agent is hidden on this host (spec 39.4). An agent that another
 * host's agent created is never hidden here: models send `background: true` to mean "don't wait",
 * and whoever owns this machine sees what runs on it. Same-host background agents stay hidden.
 */
export function effectiveBackground(
  background: boolean | undefined,
  labels: Record<string, string> | undefined,
  serverId: string | undefined,
): boolean {
  if (background !== true) return false;
  return !serverId || getRemoteParentServerId(labels, serverId) === null;
}

/**
 * The `background` a create request may ask for here, for the agent and for the workspace made
 * for it: `true` from another host's agent (an older daemon still sends it) becomes `false`.
 * `undefined` still means "inherit".
 */
export function requestedBackground(
  requested: boolean | undefined,
  labels: Record<string, string> | undefined,
  serverId: string | undefined,
): boolean | undefined {
  return requested === true ? effectiveBackground(true, labels, serverId) : requested;
}
