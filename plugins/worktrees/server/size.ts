import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";

/** Directories whose bytes count as dependencies or build output (shown as "of which …"). */
export const DEPENDENCY_DIRECTORY_NAMES: ReadonlySet<string> = new Set([
  "node_modules",
  "dist",
  "build",
  "out",
  ".next",
  ".nuxt",
  ".turbo",
  ".expo",
  ".gradle",
  "Pods",
  "target",
  ".venv",
  "venv",
  "__pycache__",
  "coverage",
]);

export interface DirectorySize {
  bytes: number;
  dependencyBytes: number;
  /** The walk stopped at its deadline; the numbers are lower bounds. */
  partial: boolean;
}

export interface MeasureOptions {
  /** Wall-clock budget for one worktree. */
  timeLimitMs: number;
  signal?: AbortSignal;
  /** Concurrent directory reads. */
  concurrency?: number;
}

interface PendingDirectory {
  path: string;
  dependency: boolean;
}

/**
 * Disk usage of a directory tree the way `du -sk` counts it: allocated blocks, every hard-linked
 * inode once, symlinks as links (never followed), the directories themselves included. Unreadable
 * entries are skipped.
 */
export async function measureDirectorySize(
  root: string,
  options: MeasureOptions,
): Promise<DirectorySize> {
  const deadline = Date.now() + options.timeLimitMs;
  const seenInodes = new Set<string>();
  const result: DirectorySize = { bytes: 0, dependencyBytes: 0, partial: false };
  const rootStat = await lstat(root);
  add(result, rootStat, false, seenInodes);
  if (!rootStat.isDirectory()) return result;

  const queue: PendingDirectory[] = [{ path: root, dependency: false }];
  const concurrency = options.concurrency ?? 8;
  async function worker(): Promise<void> {
    for (let next = queue.pop(); next; next = queue.pop()) {
      if (Date.now() > deadline || options.signal?.aborted) {
        result.partial = true;
        queue.length = 0;
        return;
      }
      await visit(next);
    }
  }
  async function visit(directory: PendingDirectory): Promise<void> {
    let names: string[];
    try {
      names = await readdir(directory.path);
    } catch {
      return;
    }
    for (const name of names) {
      const path = join(directory.path, name);
      let stats;
      try {
        stats = await lstat(path);
      } catch {
        continue;
      }
      const dependency = directory.dependency || DEPENDENCY_DIRECTORY_NAMES.has(name);
      add(result, stats, dependency, seenInodes);
      if (stats.isDirectory()) queue.push({ path, dependency });
    }
  }
  // Workers drain a shared stack; a worker that finds it empty while others still read may exit
  // early, so keep starting rounds until nothing is left.
  while (queue.length > 0 && !result.partial) {
    await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker));
  }
  return result;
}

function add(
  result: DirectorySize,
  stats: { blocks: number; size: number; nlink: number; dev: number; ino: number },
  dependency: boolean,
  seenInodes: Set<string>,
): void {
  if (stats.nlink > 1) {
    const key = `${stats.dev}:${stats.ino}`;
    if (seenInodes.has(key)) return;
    seenInodes.add(key);
  }
  // `blocks` is in 512-byte units on every POSIX platform; Windows reports 0, use the size there.
  const bytes = stats.blocks > 0 ? stats.blocks * 512 : stats.size;
  result.bytes += bytes;
  if (dependency) result.dependencyBytes += bytes;
}
