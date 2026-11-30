import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { canonicalPath } from "./git.js";

/** Spec 03 §18: a non-git project folder is searched this deep for repositories. */
export const DISCOVERY_MAX_DEPTH = 3;
/** At most this many repositories per project folder. */
export const DISCOVERY_MAX_REPOS = 200;
/** Folders read per project before the search stops; keeps a huge tree from stalling a list. */
export const DISCOVERY_MAX_FOLDERS = 5_000;

/** Hidden folders that still hold worktrees and are searched. */
const WORKTREE_FOLDERS: ReadonlySet<string> = new Set([".wt", ".worktrees"]);
const SKIPPED_FOLDERS: ReadonlySet<string> = new Set(["node_modules", ".git"]);

export interface DiscoveredRepos {
  /** Main worktree roots of the repositories found, real paths, sorted. */
  repoRoots: string[];
  /** The search stopped at a cap before seeing the whole tree. */
  truncated: boolean;
}

/**
 * The git repositories inside a project folder that is not a repository itself (spec 03 §18):
 * breadth first, depth ≤ 3, skipping `node_modules`, `.git` and hidden folders other than
 * `.wt`/`.worktrees`, never following symlinks, at most 200 repositories. A folder holding a
 * `.git` directory is a repository and is not searched further; a `.git` file marks a linked
 * worktree or submodule, which its main repository lists.
 */
export async function discoverChildRepos(
  root: string,
  options: { maxDepth?: number; maxRepos?: number; maxFolders?: number } = {},
): Promise<DiscoveredRepos> {
  const maxDepth = options.maxDepth ?? DISCOVERY_MAX_DEPTH;
  const maxRepos = options.maxRepos ?? DISCOVERY_MAX_REPOS;
  const maxFolders = options.maxFolders ?? DISCOVERY_MAX_FOLDERS;
  const repoRoots: string[] = [];
  let truncated = false;
  let visited = 0;
  let level: string[] = [await canonicalPath(root)];
  for (let depth = 0; depth <= maxDepth && level.length > 0; depth++) {
    const next: string[] = [];
    for (const folder of level) {
      if (visited >= maxFolders || repoRoots.length >= maxRepos) {
        truncated = true;
        break;
      }
      visited++;
      let entries: Dirent[];
      try {
        entries = await readdir(folder, { withFileTypes: true });
      } catch {
        continue;
      }
      if (holdsGitDirectory(entries)) {
        repoRoots.push(folder);
        continue;
      }
      if (depth === maxDepth) continue;
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        if (SKIPPED_FOLDERS.has(entry.name)) continue;
        if (entry.name.startsWith(".") && !WORKTREE_FOLDERS.has(entry.name)) continue;
        next.push(join(folder, entry.name));
      }
    }
    if (truncated) break;
    level = next.sort();
  }
  return { repoRoots: repoRoots.sort(), truncated };
}

function holdsGitDirectory(entries: Dirent[]): boolean {
  return entries.some((entry) => entry.name === ".git" && entry.isDirectory());
}
