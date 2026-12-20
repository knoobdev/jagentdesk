import { spawn } from "node:child_process";

/**
 * A schedule's check: a shell command the daemon runs before a scheduled run, with no model
 * involved. Exit code 0 means there is nothing to do, and the run ends there. Any other exit code
 * (or a timeout) starts the agent, with the command's output added to its prompt.
 *
 * Most firings of a watching schedule ("is CI red?", "is there a new issue?", "did the build
 * finish?") find nothing. Without a check each of them starts an agent and pays for a model turn
 * just to learn that; with one, only the firings that found something reach a model.
 */

export interface ScheduleCheckResult {
  /** True when the agent has work: the command did not exit 0. */
  needsAgent: boolean;
  exitCode: number | null;
  timedOut: boolean;
  /** The last part of what the command printed (stdout and stderr together). */
  output: string;
  durationMs: number;
}

const OUTPUT_TAIL_CHARS = 4000;
export const DEFAULT_CHECK_TIMEOUT_SECONDS = 120;

export function runScheduleCheck(input: {
  command: string;
  cwd: string;
  timeoutSeconds?: number;
  env?: NodeJS.ProcessEnv;
}): Promise<ScheduleCheckResult> {
  const started = Date.now();
  return new Promise((resolve) => {
    let output = "";
    let timedOut = false;
    let settled = false;
    const finish = (exitCode: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        needsAgent: exitCode !== 0,
        exitCode,
        timedOut,
        output: output.trim(),
        durationMs: Date.now() - started,
      });
    };
    // Its own process group, so a command that outlives its time is stopped with its children.
    const ownGroup = process.platform !== "win32";
    const child = spawn(input.command, {
      cwd: input.cwd,
      shell: true,
      env: input.env ?? process.env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: ownGroup,
    });
    const collect = (chunk: Buffer) => {
      output = (output + chunk.toString("utf8")).slice(-OUTPUT_TAIL_CHARS);
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    const timer = setTimeout(
      () => {
        timedOut = true;
        try {
          if (ownGroup && child.pid) process.kill(-child.pid, "SIGKILL");
          else child.kill("SIGKILL");
        } catch {
          // Already gone.
        }
        // A grandchild may still hold the pipes open; the run does not wait for it.
        finish(null);
      },
      (input.timeoutSeconds ?? DEFAULT_CHECK_TIMEOUT_SECONDS) * 1000,
    );
    child.on("error", (error) => {
      output = `${output}\n${error.message}`.slice(-OUTPUT_TAIL_CHARS);
      finish(null);
    });
    child.on("close", (code) => finish(code));
  });
}

/** What the agent is told when the check found something. */
export function describeCheckForAgent(command: string, result: ScheduleCheckResult): string {
  const how = result.timedOut
    ? "did not finish in time"
    : `exited with code ${result.exitCode ?? "unknown"}`;
  return (
    `Before this run the check command \`${command}\` ${how}, which is why you were started. ` +
    `Its output (last lines):\n${result.output || "(no output)"}`
  );
}
