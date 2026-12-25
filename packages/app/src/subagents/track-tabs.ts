import type { SidebarStateBucket } from "@/utils/sidebar-agent-state";
import type { RemoteCallRow } from "./remote-calls";
import type { SubagentRow } from "./select";
import { buildSubagentRowPresentationData } from "./track-presentation";

/**
 * The track panel's host tabs (spec 04 §15): one tab per host that has an agent in this chat, the
 * open chat's own host first and the rest by label. A tab holds the children created on its host
 * and the targets of this agent's calls to it, one row per agent.
 *
 * Pure: the desktop popover and the phone sheet draw the same model.
 */

export type TrackItem =
  | { kind: "subagent"; key: string; row: SubagentRow }
  | { kind: "remote_call"; key: string; row: RemoteCallRow };

/** The states a tab's dot reports, heaviest first. Anything else earns no dot. */
export type TrackTabAttention = Extract<SidebarStateBucket, "needs_input" | "failed" | "running">;

const ATTENTION_ORDER: readonly TrackTabAttention[] = ["needs_input", "failed", "running"];

export interface TrackTab {
  /** The host's server id; unique across tabs. */
  id: string;
  /** The open chat's own host, which the panel names "This host". */
  isLocal: boolean;
  /** The host's label; for the local tab the caller shows "This host" instead. */
  label: string;
  items: TrackItem[];
  attention: TrackTabAttention | null;
}

export interface BuildTrackTabsInput {
  /** The host the open chat's agent runs on. */
  serverId: string;
  rows: readonly SubagentRow[];
  remoteCalls: readonly RemoteCallRow[];
  /** This app's label for a host, or null when it does not know one. */
  hostLabel: (serverId: string) => string | null;
}

function itemServerId(item: TrackItem, localServerId: string): string {
  if (item.kind === "remote_call") return item.row.address.serverId;
  return item.row.kind === "jagentdesk" ? item.row.address.serverId : localServerId;
}

/** The state an item reports in its tab: what it is doing, permission requests first. */
export function trackItemBucket(item: TrackItem): SidebarStateBucket {
  if (item.kind === "remote_call") {
    switch (item.row.status) {
      case "needs_permission":
        return "needs_input";
      case "failed":
        return "failed";
      case "running":
        return "running";
      default:
        return "done";
    }
  }
  if (item.row.kind === "jagentdesk" && item.row.needsPermission) return "needs_input";
  return buildSubagentRowPresentationData(item.row).statusBucket ?? "done";
}

function trackItemActivityMs(item: TrackItem): number {
  if (item.kind === "remote_call") return item.row.updatedAtMs;
  if (item.row.kind === "jagentdesk") return item.row.lastActivityAt.getTime();
  return item.row.updatedAt.getTime();
}

/**
 * Needs permission, failed, running, then everything else; most recent activity first in each.
 * Failed goes above running because the pill counts "1 failed" out of a long fan-out, and that
 * child has to be in sight when the panel opens.
 */
function orderRank(item: TrackItem): number {
  const bucket = trackItemBucket(item);
  const rank = ATTENTION_ORDER.findIndex((attention) => attention === bucket);
  return rank === -1 ? ATTENTION_ORDER.length : rank;
}

export function orderTrackItems(items: readonly TrackItem[]): TrackItem[] {
  return items
    .map((item, index) => ({ item, index, rank: orderRank(item), at: trackItemActivityMs(item) }))
    .sort((left, right) => left.rank - right.rank || right.at - left.at || left.index - right.index)
    .map(({ item }) => item);
}

function tabAttention(items: readonly TrackItem[]): TrackTabAttention | null {
  const buckets = new Set(items.map(trackItemBucket));
  return ATTENTION_ORDER.find((bucket) => buckets.has(bucket)) ?? null;
}

export function buildTrackTabs({
  serverId,
  rows,
  remoteCalls,
  hostLabel,
}: BuildTrackTabsInput): TrackTab[] {
  const items: TrackItem[] = [
    ...rows.map(
      (row): TrackItem => ({
        kind: "subagent",
        key: row.kind === "jagentdesk" ? `${row.address.serverId}:${row.id}` : row.id,
        row,
      }),
    ),
    ...remoteCalls.map((row): TrackItem => ({ kind: "remote_call", key: row.key, row })),
  ];
  const byHost = new Map<string, TrackItem[]>();
  for (const item of items) {
    const host = itemServerId(item, serverId);
    const list = byHost.get(host);
    if (list) list.push(item);
    else byHost.set(host, [item]);
  }
  const tabs: TrackTab[] = [];
  for (const [host, hostItems] of byHost) {
    const callLabel = hostItems.find(
      (item): item is Extract<TrackItem, { kind: "remote_call" }> => item.kind === "remote_call",
    )?.row.hostLabel;
    tabs.push({
      id: host,
      isLocal: host === serverId,
      label: hostLabel(host) ?? callLabel ?? host,
      items: orderTrackItems(hostItems),
      attention: tabAttention(hostItems),
    });
  }
  tabs.sort(
    (left, right) =>
      Number(right.isLocal) - Number(left.isLocal) ||
      left.label.localeCompare(right.label) ||
      left.id.localeCompare(right.id),
  );
  return tabs;
}

/**
 * The tab the panel opens on: the one the user last chose in this chat while it still exists;
 * otherwise this host, unless nothing there is running or wants attention while another host has
 * something that is.
 */
export function pickTrackTab(tabs: readonly TrackTab[], remembered: string | null): string | null {
  if (remembered && tabs.some((tab) => tab.id === remembered)) return remembered;
  const local = tabs.find((tab) => tab.isLocal);
  const busyElsewhere = tabs.find((tab) => !tab.isLocal && tab.attention !== null);
  if (local && (local.attention !== null || !busyElsewhere)) return local.id;
  return busyElsewhere?.id ?? tabs[0]?.id ?? null;
}

/** The neighbouring tab for an arrow key, wrapping at the ends. */
export function stepTrackTab(
  tabs: readonly TrackTab[],
  current: string | null,
  direction: 1 | -1,
): string | null {
  if (tabs.length === 0) return null;
  const index = tabs.findIndex((tab) => tab.id === current);
  if (index < 0) return tabs[0]?.id ?? null;
  return tabs[(index + direction + tabs.length) % tabs.length]?.id ?? null;
}

const rememberedTabs = new Map<string, string>();

/** The tab the user last chose in a chat, for this app session. */
export function rememberedTrackTab(chatKey: string): string | null {
  return rememberedTabs.get(chatKey) ?? null;
}

export function rememberTrackTab(chatKey: string, tabId: string): void {
  rememberedTabs.set(chatKey, tabId);
}
