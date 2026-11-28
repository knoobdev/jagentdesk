import type {
  JAgentDeskAgentBackgroundWorkActivity,
  JAgentDeskAgentBackgroundWorkActivityMilestone,
} from "@jagentdesk/client";
import { formatDuration } from "@/utils/time";
import type { ActivityProcess, ProcessStatus } from "./layout";

/** What the activity view says, from the daemon's structured milestones (ADR-0068 §2). */

type Translate = (key: string, options?: Record<string, unknown>) => string;

const K = "message.backgroundWork.activity";
const KNOWN_UNITS = new Set(["tests", "steps", "files", "items", "packages", "modules"]);
const KNOWN_PHASES = new Set(["install", "build", "test", "lint"]);

export type ActivityProgress = NonNullable<JAgentDeskAgentBackgroundWorkActivity["progress"]>;

/** 0–1 for the bar, or null when the progress is not a clear N/M or %. */
export function progressFraction(progress: ActivityProgress | undefined): number | null {
  if (!progress) return null;
  if (progress.percent !== undefined) return clamp01(progress.percent / 100);
  if (progress.current !== undefined && progress.total) {
    return clamp01(progress.current / progress.total);
  }
  return null;
}

/** "45 / 120 tests", "62%". */
export function progressLabel(t: Translate, progress: ActivityProgress): string {
  if (progress.percent !== undefined) {
    return t(`${K}.progressPercent`, { percent: Math.round(progress.percent) });
  }
  const unit =
    progress.unit && KNOWN_UNITS.has(progress.unit)
      ? t(`${K}.units.${progress.unit}`)
      : (progress.unit ?? "");
  return t(`${K}.progressCount`, {
    current: progress.current ?? 0,
    total: progress.total ?? 0,
    unit,
  }).trim();
}

/** A milestone's text, or null for a kind this app does not know. */
export function milestoneText(
  t: Translate,
  milestone: JAgentDeskAgentBackgroundWorkActivityMilestone,
): string | null {
  switch (milestone.kind) {
    case "phase":
      return milestone.phase && KNOWN_PHASES.has(milestone.phase)
        ? t(`${K}.phase.${milestone.phase}`)
        : null;
    case "tests":
      return testSummary(t, milestone);
    case "error":
      return milestone.text ? t(`${K}.firstError`, { text: milestone.text }) : null;
    case "build":
      return milestone.status === "failed" ? t(`${K}.buildFailed`) : t(`${K}.buildSucceeded`);
    case "install":
      return milestone.total ? t(`${K}.installed`, { count: milestone.total }) : t(`${K}.upToDate`);
    case "end":
      return endText(t, milestone);
    default:
      return null;
  }
}

function testSummary(t: Translate, milestone: JAgentDeskAgentBackgroundWorkActivityMilestone) {
  const parts: string[] = [];
  if (milestone.passed !== undefined)
    parts.push(t(`${K}.count.passed`, { count: milestone.passed }));
  if (milestone.failed !== undefined)
    parts.push(t(`${K}.count.failed`, { count: milestone.failed }));
  if (milestone.skipped) parts.push(t(`${K}.count.skipped`, { count: milestone.skipped }));
  if (milestone.total !== undefined && parts.length === 0) {
    parts.push(t(`${K}.count.total`, { count: milestone.total }));
  }
  const summary = parts.join(", ");
  return milestone.unit === "packages"
    ? t(`${K}.packagesSummary`, { summary })
    : t(`${K}.testsSummary`, { summary });
}

function endText(t: Translate, milestone: JAgentDeskAgentBackgroundWorkActivityMilestone) {
  const code = milestone.exitCode;
  if (milestone.status === "stopped") return t(`${K}.end.stopped`);
  if (milestone.status === "failed" || (code !== null && code !== undefined && code !== 0)) {
    return code === null || code === undefined
      ? t(`${K}.end.failed`)
      : t(`${K}.end.failedExit`, { code });
  }
  return t(`${K}.end.finished`);
}

export function isMilestoneProblem(milestone: JAgentDeskAgentBackgroundWorkActivityMilestone) {
  return (
    milestone.kind === "error" ||
    (milestone.kind === "tests" && (milestone.failed ?? 0) > 0) ||
    (milestone.kind === "build" && milestone.status === "failed") ||
    (milestone.kind === "end" && (milestone.status === "failed" || (milestone.exitCode ?? 0) !== 0))
  );
}

/** The chip on a card: "Running", "Done", "Waiting", "Failed · exit 2". */
export function statusChipLabel(t: Translate, status: ProcessStatus, exitCode: number | null) {
  if (status === "failed" && exitCode !== null)
    return t(`${K}.status.failedExit`, { code: exitCode });
  return t(`${K}.status.${status}`);
}

/** "12% CPU · 48 MB · 1m 05s" while running; "ran 3s" once it exited. */
export function usageLine(t: Translate, process: ActivityProcess, now: number): string {
  const started = Date.parse(process.startedAt);
  const ended = process.endedAt ? Date.parse(process.endedAt) : now;
  const duration = Number.isFinite(started) ? formatDuration(Math.max(0, ended - started)) : "—";
  if (process.state !== "running") return t(`${K}.ranFor`, { duration });
  const cpu =
    process.cpuPercent === null ? "—" : t(`${K}.cpu`, { value: formatCpu(process.cpuPercent) });
  const memory = process.memoryBytes === null ? "—" : formatBytes(process.memoryBytes);
  return t(`${K}.usage`, { cpu, memory, duration });
}

function formatCpu(value: number): string {
  return value >= 10 ? String(Math.round(value)) : String(Math.round(value * 10) / 10);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${Math.round(bytes / (1024 * 1024))} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

/** "12:04" for the milestone list. */
export function milestoneTime(at: string): string {
  const date = new Date(at);
  return Number.isFinite(date.getTime())
    ? date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : "";
}

export type ProcessIconKind = "node" | "python" | "git" | "docker" | "shell" | "other";

const NODE_TOOLS = new Set([
  "node",
  "nodejs",
  "npm",
  "npx",
  "pnpm",
  "yarn",
  "bun",
  "deno",
  "tsx",
  "ts-node",
  "vitest",
  "jest",
  "mocha",
  "tsc",
  "webpack",
  "vite",
  "next",
  "eslint",
  "expo",
]);
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "fish", "ksh", "tcsh", "csh"]);

/** Spec 04 §27c: node/npm → Node, python, git, docker, shells → terminal, others → cog. */
export function processIconKind(
  process: Pick<ActivityProcess, "name" | "executable">,
): ProcessIconKind {
  const names = [process.name, process.executable].map((value) => value.toLowerCase());
  if (names.some((name) => NODE_TOOLS.has(name))) return "node";
  if (names.some((name) => /^(python\d*(\.\d+)*|pytest|pip\d*|uv|poetry)$/.test(name))) {
    return "python";
  }
  if (names.some((name) => name === "git" || name.startsWith("git-"))) return "git";
  if (names.some((name) => name === "docker" || name.startsWith("docker-"))) return "docker";
  if (names.some((name) => SHELLS.has(name))) return "shell";
  return "other";
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}
