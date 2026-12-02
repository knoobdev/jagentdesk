import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import {
  handOffToDesktopApp,
  type DesktopHandoffRequest,
  type DesktopHandoffResult,
} from "@jagentdesk/server/desktop-handoff";
import { spawnProcess } from "@jagentdesk/server/process";
import { buildAgentDeepLink, type AgentDeepLinkTarget } from "@jagentdesk/protocol/agent-deep-link";

function findDesktopApp(): string | null {
  if (process.platform === "darwin") {
    const candidates = [
      "/Applications/JAgentDesk.app",
      path.join(homedir(), "Applications", "JAgentDesk.app"),
    ];

    for (const candidate of candidates) {
      if (existsSync(candidate)) {
        return candidate;
      }
    }

    return null;
  }

  if (process.platform === "linux") {
    const candidates = [
      "/usr/bin/JAgentDesk",
      "/opt/JAgentDesk/JAgentDesk",
      path.join(homedir(), "Applications", "JAgentDesk.AppImage"),
    ];

    for (const candidate of candidates) {
      if (existsSync(candidate)) {
        return candidate;
      }
    }

    return null;
  }

  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA;
    if (!localAppData) {
      return null;
    }

    const candidate = path.join(localAppData, "Programs", "JAgentDesk", "JAgentDesk.exe");
    return existsSync(candidate) ? candidate : null;
  }

  return null;
}

function cleanEnvForDesktopLaunch(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  // The CLI runs via ELECTRON_RUN_AS_NODE=1. On Linux/Windows the spawned
  // desktop process inherits the env directly, so we must strip it or the
  // desktop app would start as a bare Node process instead of Electron.
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ELECTRON_NO_ATTACH_CONSOLE;
  delete env.JAGENTDESK_NODE_ENV;
  return env;
}

function spawnDetached(command: string, args: string[]): void {
  spawnProcess(command, args, {
    detached: true,
    stdio: "ignore",
    env: cleanEnvForDesktopLaunch(),
  }).unref();
}

function launchDesktop(args: string[]): void {
  if (process.env.JAGENTDESK_DESKTOP_CLI === "1") {
    throw new Error(
      "Cannot open JAgentDesk Desktop while running in desktop CLI passthrough mode.",
    );
  }

  const desktopApp = findDesktopApp();
  if (!desktopApp) {
    throw new Error("JAgentDesk desktop app not found. Install the JAgentDesk desktop app.");
  }

  if (process.platform === "darwin") {
    // -n forces a new instance even if the app is already running. The new
    // instance forwards its argv to the existing one through Electron's
    // single-instance lock. -g keeps the terminal in the foreground.
    spawnDetached("open", ["-n", "-g", "-a", desktopApp, "--args", ...args]);
    return;
  }

  spawnDetached(desktopApp, args);
}

export const DESKTOP_NOT_RUNNING_MESSAGE = "JAgentDesk is not running";

/**
 * ADR-0075 §2: only a person at a terminal starts the desktop app. Inside an agent
 * (JAGENTDESK_AGENT_ID, inherited by everything an agent starts, detached or not) or without a
 * TTY the request goes to a running app or fails.
 */
export function mayLaunchDesktop(input: { env: NodeJS.ProcessEnv; interactive: boolean }): boolean {
  return !input.env.JAGENTDESK_AGENT_ID && input.interactive;
}

function isInteractive(): boolean {
  return process.stdin.isTTY === true && process.stdout.isTTY === true;
}

export interface OpenDesktopDeps {
  env: NodeJS.ProcessEnv;
  interactive: boolean;
  handOff: (request: DesktopHandoffRequest) => Promise<DesktopHandoffResult>;
  launch: (args: string[]) => void;
}

function defaultDeps(): OpenDesktopDeps {
  return {
    env: process.env,
    interactive: isInteractive(),
    handOff: (request) => handOffToDesktopApp({ request, env: process.env }),
    launch: launchDesktop,
  };
}

/** A running app takes the request; otherwise only an interactive user's call starts it. */
export async function openInDesktop(
  request: DesktopHandoffRequest,
  launchArgs: string[],
  deps: OpenDesktopDeps = defaultDeps(),
): Promise<void> {
  const handedOff = await deps.handOff(request);
  if (handedOff.status === "opened") return;
  if (handedOff.status === "rejected") throw new Error(handedOff.message);
  if (!mayLaunchDesktop(deps)) throw new Error(DESKTOP_NOT_RUNNING_MESSAGE);
  deps.launch(launchArgs);
}

export async function openDesktopWithProject(
  projectPath: string,
  deps?: OpenDesktopDeps,
): Promise<void> {
  try {
    await openInDesktop({ kind: "project", path: projectPath }, [projectPath], deps);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}

export async function openDesktopWithAgent(
  target: AgentDeepLinkTarget,
  deps?: OpenDesktopDeps,
): Promise<void> {
  const link = buildAgentDeepLink(target);
  await openInDesktop({ kind: "agent", link }, [link], deps);
}
