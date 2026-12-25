import type { TFunction } from "i18next";
import type { AgentAddress } from "@jagentdesk/protocol/addresses";
import type { RemoteAgentCall } from "@jagentdesk/protocol/hosts";
import type { HostRuntimeConnectionStatus } from "@/runtime/host-runtime";
import type { SidebarStateBucket } from "@/utils/sidebar-agent-state";
import type { SubagentRow } from "./select";

export type RemoteCallStatus = RemoteAgentCall["status"];

/** One agent on another host that the open chat's agent called (spec 39.4, 04 §15). */
export interface RemoteCallRow {
  key: string;
  address: AgentAddress;
  /** The registration's label on A, or the destination's server id when it has none. */
  hostLabel: string;
  /** The destination agent's title, or a prefix of its id. */
  title: string;
  status: RemoteCallStatus;
  calledAtMs: number;
  /** When A last saw the call change; the track's recency order. */
  updatedAtMs: number;
}

const AGENT_ID_PREFIX_LENGTH = 8;

/**
 * How a call counts in the track pill: the same marks the sidebar and the Subagents rows use.
 * `idle`, `finished` and `host_unavailable` earn no mark: the first two are settled, and the last
 * has no known outcome, so calling it "failed" or "working" would say something A does not know.
 */
export function remoteCallStatusBucket(status: RemoteCallStatus): SidebarStateBucket {
  switch (status) {
    case "running":
      return "running";
    case "needs_permission":
      return "needs_input";
    case "failed":
      return "failed";
    case "idle":
    case "finished":
    case "host_unavailable":
      return "done";
  }
}

/** The panel's order for calls: what wants the user first, then settled ones, each by call time. */
const STATUS_ORDER: readonly RemoteCallStatus[] = [
  "needs_permission",
  "failed",
  "host_unavailable",
  "running",
  "idle",
  "finished",
];

function trimmed(value: string | null): string | null {
  const text = value?.trim() ?? "";
  return text ? text : null;
}

/**
 * The "Remote calls" rows for the open chat. Built only from A's `hosts.calls.*` list, never from
 * the timeline. A target that already has a Subagents row (same server and agent — a child that
 * `create_agent` labelled with this parent) shows there only.
 */
export function selectRemoteCallRows(
  calls: readonly RemoteAgentCall[],
  subagentRows: readonly SubagentRow[],
): RemoteCallRow[] {
  const children = new Set(
    subagentRows.flatMap((row) =>
      row.kind === "jagentdesk" ? [`${row.address.serverId}:${row.address.agentId}`] : [],
    ),
  );
  const rows: RemoteCallRow[] = [];
  for (const call of calls) {
    const key = `${call.serverId}:${call.agentId}`;
    if (children.has(key)) continue;
    rows.push({
      key,
      address: { serverId: call.serverId, agentId: call.agentId },
      hostLabel: trimmed(call.hostLabel) ?? call.serverId,
      title: trimmed(call.title) ?? call.agentId.slice(0, AGENT_ID_PREFIX_LENGTH),
      status: call.status,
      calledAtMs: call.calledAt_ms,
      updatedAtMs: call.updatedAt_ms,
    });
  }
  rows.sort(
    (left, right) =>
      STATUS_ORDER.indexOf(left.status) - STATUS_ORDER.indexOf(right.status) ||
      left.calledAtMs - right.calledAtMs,
  );
  return rows;
}

export type RemoteCallOpenDecision =
  | { kind: "open"; address: AgentAddress }
  | { kind: "unavailable" };

/**
 * Whether this app can show a host's agents now. For a host it has no connection to at all
 * (`null`: neither its own nor a route through another host) or one that is down, opening would
 * only show a cached copy.
 */
export function canShowAgentsOf(status: HostRuntimeConnectionStatus | null): boolean {
  return status !== null && status !== "offline" && status !== "error";
}

/**
 * Whether pressing a row opens the target. A row whose link died (`host_unavailable`) and a host
 * this app can't show right now give the host-unavailable notice instead, and that holds for a
 * call that already finished too (spec 39.4).
 */
export function decideRemoteCallOpen(
  row: RemoteCallRow,
  hostStatus: (serverId: string) => HostRuntimeConnectionStatus | null,
): RemoteCallOpenDecision {
  const status = row.status === "host_unavailable" ? null : hostStatus(row.address.serverId);
  if (!canShowAgentsOf(status)) return { kind: "unavailable" };
  return { kind: "open", address: row.address };
}

/** The chip of each status, word for word from spec 39.4. */
export function remoteCallStatusLabel(t: TFunction, status: RemoteCallStatus): string {
  switch (status) {
    case "running":
      return t("subagents.remoteCalls.status.running");
    case "idle":
      return t("subagents.remoteCalls.status.idle");
    case "needs_permission":
      return t("subagents.remoteCalls.status.needsPermission");
    case "finished":
      return t("subagents.remoteCalls.status.finished");
    case "failed":
      return t("subagents.remoteCalls.status.failed");
    case "host_unavailable":
      return t("subagents.remoteCalls.status.hostUnavailable");
  }
}

export function remoteCallBadgeVariant(status: RemoteCallStatus): "success" | "error" | "muted" {
  if (status === "finished") return "success";
  if (status === "failed") return "error";
  return "muted";
}
