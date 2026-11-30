import type { AgentDetachedGroup } from "@jagentdesk/protocol/agent-detached";
import { i18n } from "@/i18n/i18next";
import { formatInterval } from "@/progress/format";

/** "3 processes · running 12 min · CPU 4.5% · 210 MB" for a group's summary line. */
export function describeGroupUsage(group: AgentDetachedGroup): string {
  const processes =
    group.processCount === 1
      ? i18n.t("detached.processesOne", { count: group.processCount })
      : i18n.t("detached.processes", { count: group.processCount });
  return [
    processes,
    i18n.t("detached.runtime", { time: formatInterval(group.elapsedSeconds) }),
    i18n.t("detached.cpu", { value: formatPercent(group.cpuPercent) }),
    formatBytes(group.memoryBytes),
  ].join(" · ");
}

export function formatPercent(value: number): string {
  return String(Math.round(value * 10) / 10);
}

/** "512 KB", "210 MB", "1.4 GB". */
export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${Math.round(bytes / (1024 * 1024))} MB`;
  return `${Math.round((bytes / (1024 * 1024 * 1024)) * 10) / 10} GB`;
}

/** "claude coder · codex coder", or "No coder agent inside". */
export function describeCoders(group: AgentDetachedGroup): string {
  if (group.coders.length === 0) return i18n.t("detached.noCoder");
  return [...new Set(group.coders.map((coder) => coder.cli))]
    .map((cli) => i18n.t("detached.coder", { cli }))
    .join(" · ");
}

/**
 * How many detached process groups to offer to stop with the agent, or 0 to ask nothing: the host
 * can stop them all, the setting is on (its default), and the agent left some running.
 */
export function detachedToOfferStop(input: {
  count: number | null | undefined;
  supported: boolean;
  setting: boolean | undefined;
}): number {
  if (!input.supported || input.setting === false) return 0;
  return input.count && input.count > 0 ? input.count : 0;
}
