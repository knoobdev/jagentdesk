import type {
  AgentProgressItemStatus,
  AgentProgressWait,
} from "@jagentdesk/protocol/agent-progress";
import { AGENT_PROGRESS_ITEM_STATUSES } from "@jagentdesk/protocol/agent-progress";
import { i18n } from "@/i18n/i18next";

/** An unknown status from a newer host reads as "todo". */
export function itemStatus(status: string): AgentProgressItemStatus {
  return (AGENT_PROGRESS_ITEM_STATUSES as readonly string[]).includes(status)
    ? (status as AgentProgressItemStatus)
    : "todo";
}

/** "2 min", "45 s", "1.5 h": the loop's interval in its largest whole-ish unit. */
export function formatInterval(seconds: number): string {
  if (seconds < 60) return i18n.t("progress.duration.seconds", { count: round(seconds) });
  if (seconds < 3600) return i18n.t("progress.duration.minutes", { count: round(seconds / 60) });
  return i18n.t("progress.duration.hours", { count: round(seconds / 3600) });
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}

/** "Waits for done to exist · checks every 2 min · 3 checks so far" (spec 04 §27g). */
export function describeWait(wait: AgentProgressWait): string {
  const parts = [i18n.t("progress.waits.waitsFor", { condition: describeCondition(wait) })];
  if (wait.intervalSeconds !== null) {
    parts.push(i18n.t("progress.waits.every", { interval: formatInterval(wait.intervalSeconds) }));
  }
  if (wait.checks !== null) {
    const key = wait.checks === 1 ? "progress.waits.checksOne" : "progress.waits.checks";
    parts.push(i18n.t(key, { count: wait.checks }));
  }
  return parts.join(" · ");
}

const CONDITION_KEYS: Record<string, string> = {
  "file-exists": "progress.waits.condition.fileExists",
  "file-missing": "progress.waits.condition.fileMissing",
  "process-exit": "progress.waits.condition.processExit",
  "log-match": "progress.waits.condition.logMatch",
  command: "progress.waits.condition.command",
};

function describeCondition(wait: AgentProgressWait): string {
  const condition = wait.condition;
  if (!condition) return i18n.t("progress.waits.unknownCondition");
  const key = CONDITION_KEYS[condition.kind] ?? CONDITION_KEYS.command;
  return i18n.t(key, { target: condition.target, pattern: condition.pattern ?? "" });
}
