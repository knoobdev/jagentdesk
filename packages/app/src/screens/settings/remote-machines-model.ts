import type { RemoteApprovalRule } from "@jagentdesk/protocol/remote-approvals";
import type { DaemonPermission } from "@jagentdesk/protocol/messages";
import { i18n } from "@/i18n/i18next";
import { formatTimeAgo } from "@/utils/time";

/** One "Allowed machines" row (spec 15.13): machine · scope · added · last used. */
export interface RemoteRuleRow {
  id: string;
  title: string;
  detail: string;
}

export function remoteRuleRow(rule: RemoteApprovalRule, now: Date = new Date()): RemoteRuleRow {
  let scope: string;
  if (rule.scope.kind === "host") scope = i18n.t("remoteApprovals.everyChat");
  else scope = rule.scope.title ?? i18n.t("remoteApprovals.untitledChat");
  const parts = [
    scope,
    i18n.t("remoteApprovals.added", { time: formatTimeAgo(new Date(rule.createdAt_ms), now) }),
  ];
  if (rule.lastUsedAt_ms !== null)
    parts.push(
      i18n.t("remoteApprovals.lastUsed", {
        time: formatTimeAgo(new Date(rule.lastUsedAt_ms), now),
      }),
    );
  return { id: rule.id, title: rule.target.label, detail: parts.join(" · ") };
}

/**
 * Whether this session may manage the host's remote-machine approvals (`daemon.manage`).
 * A daemon that reports no permissions is an owner session from before the permission list.
 */
export function canManageRemoteApprovals(
  permissions: readonly DaemonPermission[] | undefined,
): boolean {
  return !permissions || permissions.includes("daemon.manage");
}
