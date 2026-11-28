import { realpath } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import type { BuiltinGitResult } from "../../../packages/server/src/server/plugins/builtin/host-api.js";

export type RunGit = (
  args: string[],
  cwd: string,
  options?: { timeoutMs?: number },
) => Promise<BuiltinGitResult>;

export interface RepoWorktree {
  path: string;
  branch: string | null;
  head: string | null;
  /** The repository's main worktree (never listed or removed). */
  main: boolean;
  /** Git reports the directory gone (`prunable`), or it is not on disk. */
  missing: boolean;
  locked: boolean;
}

/** Real path when the path or its parent exists, so `/var` and `/private/var` compare equal. */
export async function canonicalPath(path: string): Promise<string> {
  const absolute = resolve(path);
  try {
    return await realpath(absolute);
  } catch {
    try {
      return join(await realpath(dirname(absolute)), basename(absolute));
    } catch {
      return absolute;
    }
  }
}

/** The main worktree root of the repository holding `cwd`, or null outside git. */
export async function resolveRepoRoot(runGit: RunGit, cwd: string): Promise<string | null> {
  const result = await runGit(["rev-parse", "--path-format=absolute", "--git-common-dir"], cwd);
  if (result.exitCode !== 0) return null;
  const commonDir = result.stdout.trim();
  if (!commonDir) return null;
  return canonicalPath(basename(commonDir) === ".git" ? dirname(commonDir) : commonDir);
}

/** `git worktree list --porcelain -z`, including worktrees whose directory is gone. */
export async function listRepoWorktrees(runGit: RunGit, repoRoot: string): Promise<RepoWorktree[]> {
  let result = await runGit(["worktree", "list", "--porcelain", "-z"], repoRoot);
  let tokens: string[];
  if (result.exitCode === 0) {
    tokens = result.stdout.split("\0");
  } else {
    // Git before 2.36 has no `-z`; paths with newlines are then ambiguous, as in core.
    result = await runGit(["worktree", "list", "--porcelain"], repoRoot);
    if (result.exitCode !== 0) throw new Error(result.stderr.trim() || "git worktree list failed");
    tokens = result.stdout.split("\n").map((line) => line.replace(/\r$/, ""));
  }
  const worktrees: RepoWorktree[] = [];
  let current: RepoWorktree | null = null;
  for (const token of tokens) {
    if (token.startsWith("worktree ")) {
      current = {
        path: token.slice("worktree ".length),
        branch: null,
        head: null,
        main: worktrees.length === 0,
        missing: false,
        locked: false,
      };
      worktrees.push(current);
    } else if (!current) {
      continue;
    } else if (token.startsWith("branch ")) {
      const ref = token.slice("branch ".length);
      current.branch = ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : ref;
    } else if (token.startsWith("HEAD ")) {
      current.head = token.slice("HEAD ".length);
    } else if (token === "prunable" || token.startsWith("prunable ")) {
      current.missing = true;
    } else if (token === "locked" || token.startsWith("locked ")) {
      current.locked = true;
    }
  }
  for (const worktree of worktrees) worktree.path = await canonicalPath(worktree.path);
  return worktrees;
}

export interface WorktreeGitState {
  uncommittedFiles: number;
  unpushedCommits: number;
  /** Merged into the default branch, or every commit is on a remote. */
  branchSafeToDelete: boolean;
}

/**
 * Uncommitted files (`git status --porcelain`, untracked included) and commits not pushed:
 * against the branch's upstream, else the remote's default branch, else any remote, else (a repo
 * without remotes) the local default branch.
 */
export async function inspectWorktreeGit(
  runGit: RunGit,
  input: { path: string; repoRoot: string; branch: string | null },
): Promise<WorktreeGitState> {
  const status = await runGit(["status", "--porcelain", "--untracked-files=normal"], input.path);
  const uncommittedFiles =
    status.exitCode === 0 ? status.stdout.split("\n").filter((line) => line.trim()).length : 0;
  const base = await resolveComparisonBase(runGit, input.path, input.repoRoot);
  const unpushedCommits = base ? await countCommits(runGit, input.path, ["HEAD", ...base]) : 0;
  return {
    uncommittedFiles,
    unpushedCommits,
    branchSafeToDelete: input.branch
      ? await isBranchSafeToDelete(runGit, input.repoRoot, input.branch)
      : false,
  };
}

async function resolveComparisonBase(
  runGit: RunGit,
  path: string,
  repoRoot: string,
): Promise<string[] | null> {
  const upstream = await runGit(
    ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"],
    path,
  );
  if (upstream.exitCode === 0 && upstream.stdout.trim()) return ["--not", "@{upstream}"];
  const remoteDefault = await remoteDefaultRef(runGit, repoRoot);
  if (remoteDefault) return ["--not", remoteDefault];
  if (await hasRemotes(runGit, repoRoot)) return ["--not", "--remotes"];
  const localDefault = await localDefaultBranch(runGit, repoRoot);
  return localDefault ? ["--not", localDefault] : null;
}

async function countCommits(runGit: RunGit, cwd: string, range: string[]): Promise<number> {
  const result = await runGit(["rev-list", "--count", ...range], cwd);
  const count = Number.parseInt(result.stdout.trim(), 10);
  return result.exitCode === 0 && Number.isFinite(count) ? count : 0;
}

async function remoteDefaultRef(runGit: RunGit, repoRoot: string): Promise<string | null> {
  const result = await runGit(["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"], repoRoot);
  return result.exitCode === 0 && result.stdout.trim() ? result.stdout.trim() : null;
}

async function hasRemotes(runGit: RunGit, repoRoot: string): Promise<boolean> {
  const result = await runGit(["remote"], repoRoot);
  return result.exitCode === 0 && result.stdout.trim().length > 0;
}

/** The branch checked out in the main worktree, else `main` or `master` when it exists. */
async function localDefaultBranch(runGit: RunGit, repoRoot: string): Promise<string | null> {
  const head = await runGit(["symbolic-ref", "--quiet", "--short", "HEAD"], repoRoot);
  if (head.exitCode === 0 && head.stdout.trim()) return `refs/heads/${head.stdout.trim()}`;
  for (const name of ["main", "master"]) {
    const exists = await runGit(
      ["show-ref", "--verify", "--quiet", `refs/heads/${name}`],
      repoRoot,
    );
    if (exists.exitCode === 0) return `refs/heads/${name}`;
  }
  return null;
}

async function isBranchSafeToDelete(
  runGit: RunGit,
  repoRoot: string,
  branch: string,
): Promise<boolean> {
  const ref = `refs/heads/${branch}`;
  const defaultRef =
    (await remoteDefaultRef(runGit, repoRoot)) ?? (await localDefaultBranch(runGit, repoRoot));
  if (defaultRef && defaultRef !== ref) {
    const merged = await runGit(["merge-base", "--is-ancestor", ref, defaultRef], repoRoot);
    if (merged.exitCode === 0) return true;
  }
  if (!(await hasRemotes(runGit, repoRoot))) return false;
  return (await countCommits(runGit, repoRoot, [ref, "--not", "--remotes"])) === 0;
}
