import { execFile } from "node:child_process";
import { lstat, readdir, readlink, realpath, stat } from "node:fs/promises";
import { basename } from "node:path";
import { promisify } from "node:util";
import type { AgentProgressCommitSchema } from "@jagentdesk/protocol/agent-progress";
import type { z } from "zod";
import { shortCommand } from "../background-work/activity/mask.js";
import { allowedRoots, isBlockedSecretPath } from "../background-work/extra-sources.js";
import { openVerifiedOutputFile } from "../background-work/output-stream.js";

const execFileAsync = promisify(execFile);

/** The end of the log read for its last line. */
const LOG_TAIL_BYTES = 8 * 1024;
const COMMITS_MAX = 5;
const EXEC_TIMEOUT_MS = 3000;
// oxlint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007]*\u0007/g;

type Commit = z.infer<typeof AgentProgressCommitSchema>;

export interface CoderLog {
  line: string | null;
  modifiedAt: string | null;
  exists: boolean;
}

/**
 * The last non-empty line of a coder's log. The file follows ADR-0064 §1: inside the agent's
 * folder or a system temp folder, a regular file opened without following symlinks, never a
 * secret. Only the line leaves this function; nothing is logged.
 */
export async function readLastLogLine(input: {
  path: string;
  agentCwd: string | null;
}): Promise<CoderLog | null> {
  const roots = allowedRoots(input.path, input.agentCwd);
  if (!roots) return null;
  try {
    await lstat(input.path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { line: null, modifiedAt: null, exists: false };
    }
    return null;
  }
  let handle: Awaited<ReturnType<typeof openVerifiedOutputFile>>;
  try {
    handle = await openVerifiedOutputFile({
      path: input.path,
      roots,
      refuse: isBlockedSecretPath,
    });
  } catch {
    return null;
  }
  try {
    const info = await handle.stat();
    const length = Math.min(info.size, LOG_TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, info.size - length);
    return {
      line: lastLine(buffer.subarray(0, bytesRead).toString("utf8")),
      modifiedAt: info.mtime.toISOString(),
      exists: true,
    };
  } catch {
    return null;
  } finally {
    await handle.close().catch(() => undefined);
  }
}

export function lastLine(text: string): string | null {
  const lines = text.replace(ANSI, "").split(/\r?\n|\r/);
  for (let index = lines.length - 1; index >= 0; index--) {
    const line = lines[index].trim();
    // The first line of a tail may be cut in the middle; it still beats nothing.
    if (line) return shortCommand(line);
  }
  return null;
}

/**
 * Which processes hold each of `paths` open. Only the coder's own log files are asked about, and
 * only pids come back. Null when the platform cannot tell.
 */
export type FileWriterReader = (paths: readonly string[]) => Promise<Map<string, number[]> | null>;

export function createFileWriterReader(
  platform: NodeJS.Platform = process.platform,
): FileWriterReader {
  if (platform === "win32") return async () => null;
  return platform === "linux" ? linuxWriters : lsofWriters;
}

async function lsofWriters(paths: readonly string[]): Promise<Map<string, number[]> | null> {
  const real = await realPaths(paths);
  const result = new Map<string, number[]>(paths.map((path) => [path, []]));
  if (real.size === 0) return result;
  let stdout = "";
  try {
    ({ stdout } = await execFileAsync("lsof", ["-w", "-F", "pn", "--", ...real.keys()], {
      timeout: EXEC_TIMEOUT_MS,
      maxBuffer: 1024 * 1024,
    }));
  } catch (error) {
    // lsof exits 1 when no process has any of the files open.
    const failed = error as NodeJS.ErrnoException & { stdout?: string };
    if (failed.code === "ENOENT") return null;
    stdout = typeof failed.stdout === "string" ? failed.stdout : "";
  }
  let pid: number | null = null;
  for (const line of stdout.split("\n")) {
    if (line.startsWith("p")) pid = Number(line.slice(1));
    else if (line.startsWith("n") && pid !== null) {
      const original = real.get(line.slice(1));
      if (original) {
        const pids = result.get(original) ?? [];
        if (!pids.includes(pid)) pids.push(pid);
        result.set(original, pids);
      }
    }
  }
  return result;
}

/** Linux without lsof: the daemon user's own processes' descriptors under /proc. */
async function linuxWriters(paths: readonly string[]): Promise<Map<string, number[]> | null> {
  const real = await realPaths(paths);
  const result = new Map<string, number[]>(paths.map((path) => [path, []]));
  if (real.size === 0) return result;
  const uid = process.getuid?.();
  const entries = await readdir("/proc").catch(() => null);
  if (!entries) return null;
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue;
    const info = await stat(`/proc/${entry}`).catch(() => null);
    if (!info || (uid !== undefined && info.uid !== uid)) continue;
    const fds = await readdir(`/proc/${entry}/fd`).catch(() => [] as string[]);
    for (const fd of fds) {
      const target = await readlink(`/proc/${entry}/fd/${fd}`).catch(() => null);
      const original = target ? real.get(target) : undefined;
      if (original) result.get(original)?.push(Number(entry));
    }
  }
  return result;
}

async function realPaths(paths: readonly string[]): Promise<Map<string, string>> {
  const real = new Map<string, string>();
  for (const path of paths) {
    const resolved = await realpath(path).catch(() => null);
    if (resolved) real.set(resolved, path);
  }
  return real;
}

/** Process command lines for `pids`, to tell the coder itself from a shell holding its log. */
export async function readCommandLines(pids: readonly number[]): Promise<Map<number, string>> {
  const lines = new Map<number, string>();
  if (pids.length === 0) return lines;
  let stdout = "";
  try {
    ({ stdout } = await execFileAsync("ps", ["-o", "pid=,args=", "-p", pids.join(",")], {
      timeout: EXEC_TIMEOUT_MS,
    }));
  } catch (error) {
    const failed = error as { stdout?: unknown };
    stdout = typeof failed.stdout === "string" ? failed.stdout : "";
  }
  for (const line of stdout.split("\n")) {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (match) lines.set(Number(match[1]), match[2]);
  }
  return lines;
}

/** True when a process's command line runs `cli` (`node …/claude -p`, `codex exec`). */
export function runsCli(commandLine: string, cli: string): boolean {
  return commandLine.split(/\s+/).some((word) => basename(word) === cli);
}

export interface GitActivity {
  branch: string | null;
  commits: Commit[];
}

/** The folder's branch and its commits since `sinceMs`, newest first. */
export async function readGitActivity(input: {
  workdir: string;
  sinceMs: number;
}): Promise<GitActivity | null> {
  const info = await stat(input.workdir).catch(() => null);
  if (!info?.isDirectory()) return null;
  try {
    const since = Math.floor(input.sinceMs / 1000);
    const [{ stdout: branch }, { stdout: log }] = await Promise.all([
      execFileAsync("git", ["-C", input.workdir, "rev-parse", "--abbrev-ref", "HEAD"], {
        timeout: EXEC_TIMEOUT_MS,
      }),
      execFileAsync(
        "git",
        [
          "-C",
          input.workdir,
          "log",
          `--since=@${since}`,
          `-n${COMMITS_MAX}`,
          "--format=%h%x1f%s%x1f%cI",
          "HEAD",
        ],
        { timeout: EXEC_TIMEOUT_MS },
      ),
    ]);
    const commits: Commit[] = [];
    for (const line of log.split("\n")) {
      const [sha, subject, at] = line.split("\u001f");
      if (sha && subject !== undefined && at) {
        commits.push({ sha, subject: shortCommand(subject), at: new Date(at).toISOString() });
      }
    }
    const name = branch.trim();
    return { branch: name && name !== "HEAD" ? name : null, commits };
  } catch {
    return null;
  }
}
