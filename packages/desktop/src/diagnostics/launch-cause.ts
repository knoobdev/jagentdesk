import { execFileSync } from "node:child_process";

const MAX_COMMAND_LENGTH = 300;

/** The parent's command line from `ps`, or null where it cannot be read. */
export function readParentCommand(
  ppid: number,
  platform: NodeJS.Platform = process.platform,
): string | null {
  if (platform === "win32" || ppid <= 0) return null;
  try {
    const output = execFileSync("/bin/ps", ["-o", "command=", "-p", String(ppid)], {
      encoding: "utf8",
      timeout: 1000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return output ? output.slice(0, MAX_COMMAND_LENGTH) : null;
  } catch {
    return null;
  }
}

/**
 * ADR-0075 §5: one line at startup that says who opened the app — its argv, the project or link it
 * was opened with, and the parent process. A Finder or `open -a` launch has launchd (pid 1) as
 * parent; a launch from a terminal or an agent shows that shell or tool.
 */
export function describeLaunch(input: {
  argv: string[];
  cwd: string;
  ppid: number;
  openProjectPath: string | null;
  agentLink: string | null;
  parentCommand: string | null;
}): Record<string, unknown> {
  return {
    argv: input.argv,
    cwd: input.cwd,
    openProjectPath: input.openProjectPath,
    agentLink: input.agentLink,
    parent: { pid: input.ppid, command: input.parentCommand },
  };
}
