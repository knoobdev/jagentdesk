import { isAbsolute, normalize, resolve } from "node:path";
import {
  parseShellCommands,
  type AgentTimelineItem,
} from "../../../packages/server/src/server/plugins/builtin/host-api.js";

/** A worktree an agent's shell command added: where it is, and the repository folder git ran in. */
export interface WorktreeAddCommand {
  /** Absolute worktree path, normalized against the folder git ran in. */
  path: string;
  /** The folder git ran in (`-C` applied), any folder inside the repository; null when unknown. */
  repoDir: string | null;
}

/** Git options before the subcommand that take the next word as their value. */
const GIT_VALUE_OPTIONS = new Set(["-c", "--exec-path", "--namespace", "--config-env"]);
/** Git options that point git somewhere other than the folder; the add is then not read. */
const GIT_RELOCATING_OPTIONS = /^--(?:git-dir|work-tree)(?:=|$)/;
/** `git worktree add` options that take the next word as their value. */
const ADD_VALUE_OPTIONS = new Set(["-b", "-B", "--reason"]);

/**
 * The worktrees `git worktree add` creates in an agent's shell command (spec 03 §18): plain,
 * `git -C <repo> worktree add`, after `cd <repo> &&`, inside `sh -c "…"`. Relative paths are
 * resolved against the folder git runs in. Anything the ADR-0064 reader cannot be sure of
 * (variables in the path, subshells, `--git-dir`) yields nothing.
 */
export function parseWorktreeAdds(
  command: string,
  context: { cwd: string | null; home: string | null },
): WorktreeAddCommand[] {
  const adds: WorktreeAddCommand[] = [];
  for (const simple of parseShellCommands(command, context)) {
    const add = readWorktreeAdd(simple.argv, simple.cwd);
    if (add) adds.push(add);
  }
  return adds;
}

function readWorktreeAdd(argv: (string | null)[], cwd: string | null): WorktreeAddCommand | null {
  const name = argv[0];
  if (!name || (name !== "git" && !name.endsWith("/git"))) return null;
  let dir = cwd;
  let index = 1;
  for (; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === null) return null;
    if (!arg.startsWith("-")) break;
    if (arg === "-C") {
      const target = argv[++index];
      if (!target) return null;
      dir = resolveAgainst(target, dir);
      if (!dir) return null;
      continue;
    }
    if (GIT_RELOCATING_OPTIONS.test(arg)) return null;
    if (GIT_VALUE_OPTIONS.has(arg)) index++;
  }
  if (argv[index] !== "worktree" || argv[index + 1] !== "add") return null;
  const path = firstPositional(argv.slice(index + 2));
  if (!path) return null;
  const absolute = resolveAgainst(path, dir);
  return absolute ? { path: absolute, repoDir: dir } : null;
}

/** git permutes options and arguments, so `add ../wt -b x` and `add -b x ../wt` are the same. */
function firstPositional(args: (string | null)[]): string | null {
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === null) return null;
    if (arg === "--") return args[index + 1] ?? null;
    if (ADD_VALUE_OPTIONS.has(arg)) {
      index++;
      continue;
    }
    if (arg.startsWith("-")) continue;
    return arg;
  }
  return null;
}

function resolveAgainst(path: string, dir: string | null): string | null {
  if (isAbsolute(path)) return normalize(path);
  return dir ? resolve(dir, path) : null;
}

/** Git prints this on stderr once the worktree exists, even when a later `&&` step fails. */
const PREPARED = /Preparing worktree/;

/**
 * The worktrees one finished shell tool call created. A failed call counts only when git's own
 * output says the worktree was prepared (a later step of the same command line may have failed).
 */
export function worktreeAddsOfToolCall(
  item: AgentTimelineItem,
  context: { agentCwd: string | null; home: string | null },
): WorktreeAddCommand[] {
  if (item.type !== "tool_call" || item.detail.type !== "shell") return [];
  if (item.status !== "completed" && item.status !== "failed") return [];
  const detail = item.detail;
  if (!/\bworktree\b/.test(detail.command)) return [];
  if (item.status === "failed" && !PREPARED.test(detail.output ?? "")) return [];
  return parseWorktreeAdds(detail.command, {
    cwd: detail.cwd ?? context.agentCwd,
    home: context.home,
  });
}
