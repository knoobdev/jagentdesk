import type {
  WorktreeEntry,
  WorktreeProjectSummary,
  WorktreeStatus,
  WorktreesChangedPayload,
} from "@jagentdesk/protocol/worktrees";
import type { WorktreeFilter, WorktreeSort } from "./use-worktrees";

export type ChipTone = "success" | "muted" | "warning" | "danger";

/** Chip colours per status (paseo-design-system §4.5, spec 03 §18). Unknown statuses are skipped. */
export const STATUS_TONES: Readonly<Record<WorktreeStatus, ChipTone>> = {
  in_use: "success",
  idle: "muted",
  uncommitted: "warning",
  unpushed: "warning",
  missing: "danger",
};

export function knownStatuses(entry: WorktreeEntry): WorktreeStatus[] {
  return entry.statuses.filter((status): status is WorktreeStatus => status in STATUS_TONES);
}

const UNITS = ["B", "KB", "MB", "GB", "TB"] as const;

/** 1024-based, one decimal under 10 (`8.4 GB`, `312 MB`). */
export function formatBytes(bytes: number): string {
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const rounded = value < 10 && unit > 0 ? value.toFixed(1) : Math.round(value).toString();
  return `${rounded} ${UNITS[unit]}`;
}

/** `/Users/me/x` → `~/x`; the host's home is not known to the app, so its usual shapes are used. */
export function shortenPath(path: string): string {
  const match = /^(\/Users\/[^/]+|\/home\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)(?=[/\\]|$)/.exec(path);
  return match ? `~${path.slice(match[1]!.length)}` : path;
}

/** "Clean up idle" removes these only: JAgentDesk made them and nothing would be lost. */
export function isCleanupCandidate(entry: WorktreeEntry): boolean {
  return (
    entry.createdByJAgentDesk &&
    entry.statuses.length === 1 &&
    entry.statuses[0] === "idle" &&
    entry.uncommittedFiles === 0 &&
    entry.unpushedCommits === 0 &&
    entry.runningAgentIds.length === 0
  );
}

export function needsAttention(entry: WorktreeEntry): boolean {
  return entry.statuses.some(
    (status) => status === "uncommitted" || status === "unpushed" || status === "missing",
  );
}

export function matchesFilter(entry: WorktreeEntry, filter: WorktreeFilter): boolean {
  switch (filter) {
    case "all":
      return true;
    case "in_use":
      return entry.statuses.includes("in_use");
    case "idle":
      return entry.statuses.includes("idle");
    case "attention":
      return needsAttention(entry);
  }
}

/** Largest or most recently used first; unknown values last, then by name. */
export function sortWorktrees(entries: WorktreeEntry[], sort: WorktreeSort): WorktreeEntry[] {
  const key = (entry: WorktreeEntry) =>
    sort === "size" ? (entry.size.bytes ?? -1) : (entry.lastUsedAtMs ?? -1);
  return [...entries].sort(
    (left, right) => key(right) - key(left) || left.name.localeCompare(right.name),
  );
}

export function totalBytes(entries: WorktreeEntry[]): number {
  return entries.reduce((sum, entry) => sum + (entry.size.bytes ?? 0), 0);
}

/** The project key of a summary row: its id, else its repository (repos without a project). */
export function projectKey(project: WorktreeProjectSummary): string {
  return project.projectId ?? project.repoRoot;
}

/** Merges new sizes into rows; returns null when nothing matched. */
export function applyWorktreeSizes(
  worktrees: WorktreeEntry[],
  change: WorktreesChangedPayload,
): WorktreeEntry[] | null {
  const sizes = new Map((change.sizes ?? []).map((entry) => [entry.path, entry.size]));
  if (sizes.size === 0) return null;
  let changed = false;
  const next = worktrees.map((entry) => {
    const size = sizes.get(entry.path);
    if (!size) return entry;
    changed = true;
    return { ...entry, size };
  });
  return changed ? next : null;
}

/** Keeps the start and the end of a long string: `~/.jagentdesk/wor…/abc/feature`. */
export function middleEllipsis(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = Math.ceil((max - 1) / 2);
  const tail = Math.floor((max - 1) / 2);
  return `${text.slice(0, head)}…${text.slice(text.length - tail)}`;
}

/** The last folder of a path, for repository names. */
export function folderName(path: string): string {
  const trimmed = path.replace(/[/\\]+$/, "");
  const index = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  return index >= 0 ? trimmed.slice(index + 1) : trimmed;
}

/** The rows of the page or project in view: the project, and optionally one of its repositories. */
export function inScope(
  entry: WorktreeEntry,
  scope: { project: string | null; repoRoot: string | null },
): boolean {
  if (scope.project && (entry.projectId ?? entry.repoRoot) !== scope.project) return false;
  return !scope.repoRoot || entry.repoRoot === scope.repoRoot;
}

export interface WorktreeSection {
  key: string;
  /** `repo` alone inside one project, `project / repo` across projects. */
  title: string;
  entries: WorktreeEntry[];
}

/**
 * Spec 03 §18: rows of a project folder holding several repositories are grouped by repository.
 * Null when no row belongs to such a project (the list stays flat). Other projects' rows form one
 * section each, titled by the project. Sections keep the order rows come in.
 */
export function groupByRepo(
  entries: WorktreeEntry[],
  projects: WorktreeProjectSummary[],
  options: { withProject: boolean },
): WorktreeSection[] | null {
  const multiRepo = new Set(
    projects.filter((project) => (project.repos?.length ?? 0) > 0).map(projectKey),
  );
  const keyOf = (entry: WorktreeEntry) => entry.projectId ?? entry.repoRoot;
  if (!entries.some((entry) => multiRepo.has(keyOf(entry)))) return null;
  const sections = new Map<string, WorktreeSection>();
  for (const entry of entries) {
    const project = keyOf(entry);
    const grouped = multiRepo.has(project);
    const key = grouped ? `${project}\u0000${entry.repoRoot}` : project;
    let section = sections.get(key);
    if (!section) {
      const projectName = entry.projectName ?? folderName(entry.repoRoot);
      const repo = folderName(entry.repoRoot);
      let title = projectName;
      if (grouped) title = options.withProject ? `${projectName} / ${repo}` : repo;
      section = { key, title, entries: [] };
      sections.set(key, section);
    }
    section.entries.push(entry);
  }
  return [...sections.values()].sort((left, right) => left.title.localeCompare(right.title));
}
