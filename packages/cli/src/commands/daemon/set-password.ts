import path from "node:path";
import type { Command } from "commander";
import { isCancel, password as passwordPrompt } from "@clack/prompts";
import { DaemonRpcError } from "@jagentdesk/client";
import { DAEMON_PASSWORD_MAX_UTF8_BYTES, hashDaemonPassword } from "@jagentdesk/server/auth";
import {
  loadPersistedConfig,
  savePersistedConfig,
  type PersistedConfig,
} from "@jagentdesk/server/configuration";
import type {
  CommandError,
  CommandOptions,
  OutputOptions,
  OutputSchema,
  SingleResult,
} from "../../output/index.js";
import { connectToDaemon, resolveDaemonPassword } from "../../utils/client.js";
import { resolveLocalDaemonState, resolveLocalJAgentDeskHome } from "./local-daemon.js";

const CONFIG_FILENAME = "config.json";

export interface SetPasswordResult {
  action: "password_set" | "password_removed";
  appliedLive: boolean;
  passwordConfigured: boolean;
  disconnectedSessionCount: number;
  configPath: string;
  restartCommand?: string;
  message: string;
}

export type PromptPassword = (message: string) => Promise<string | symbol>;

export interface LivePasswordClient {
  getLastServerInfoMessage(): {
    features?: { daemonPasswordManagement?: boolean };
  } | null;
  setDaemonPassword(input: {
    password: string | null;
    currentPassword?: string;
  }): Promise<{ passwordConfigured: boolean; disconnectedSessionCount: number }>;
  close(): Promise<void>;
}

export interface SetPasswordOptions {
  home?: string;
  promptPassword?: PromptPassword;
}

const setPasswordResultSchema: OutputSchema<SetPasswordResult> = {
  idField: "action",
  columns: [
    { header: "STATUS", field: "action", color: () => "green" },
    { header: "CONFIG", field: "configPath" },
  ],
  renderHuman: (result, options: OutputOptions) => {
    const data = result.data as SetPasswordResult;
    if (options.format === "table") {
      const rows = [data.message];
      if (data.restartCommand && !data.appliedLive) {
        rows.push(`Run: ${data.restartCommand}`);
      }
      return rows.join("\n");
    }
    return data.message;
  },
};

function createCommandError(code: string, message: string, details?: string): CommandError {
  return { code, message, ...(details ? { details } : {}) };
}

function terminalPasswordPrompt(): PromptPassword {
  if (!process.stdin.isTTY) {
    throw createCommandError(
      "PASSWORD_TTY_REQUIRED",
      "jagentdesk daemon set-password needs a terminal to read the password",
      "Run it in an interactive terminal, or set JAGENTDESK_PASSWORD in the daemon's environment instead.",
    );
  }
  return (message) => passwordPrompt({ message });
}

function validatePasswordBytes(password: string): void {
  const bytes = Buffer.byteLength(password, "utf8");
  if (bytes < 1) {
    throw createCommandError("PASSWORD_REQUIRED", "Password cannot be empty");
  }
  if (bytes > DAEMON_PASSWORD_MAX_UTF8_BYTES) {
    throw createCommandError(
      "INVALID_PASSWORD",
      `Password must be ${DAEMON_PASSWORD_MAX_UTF8_BYTES} bytes or fewer`,
    );
  }
}

async function promptForPassword(promptPassword: PromptPassword): Promise<string> {
  const first = await promptPassword("New daemon password");
  if (isCancel(first)) {
    throw createCommandError("PASSWORD_CANCELLED", "Password update cancelled");
  }
  if (typeof first !== "string" || first.length === 0) {
    throw createCommandError("PASSWORD_REQUIRED", "Password cannot be empty");
  }
  validatePasswordBytes(first);

  const second = await promptPassword("Confirm daemon password");
  if (isCancel(second)) {
    throw createCommandError("PASSWORD_CANCELLED", "Password update cancelled");
  }
  if (first !== second) {
    throw createCommandError("PASSWORD_MISMATCH", "Passwords do not match");
  }

  return first;
}

export function persistDaemonPasswordHash(jagentdeskHome: string, hash: string | null): string {
  const configPath = path.join(jagentdeskHome, CONFIG_FILENAME);
  const persisted = loadPersistedConfig(jagentdeskHome);
  const nextDaemon: NonNullable<PersistedConfig["daemon"]> = { ...persisted.daemon };
  if (hash !== null) {
    nextDaemon.auth = { ...nextDaemon.auth, password: hash };
  } else if (nextDaemon.auth) {
    const { password: _removed, ...restAuth } = nextDaemon.auth;
    if (Object.keys(restAuth).length > 0) {
      nextDaemon.auth = restAuth;
    } else {
      delete nextDaemon.auth;
    }
  }
  const { daemon: _prevDaemon, ...restPersisted } = persisted;
  const nextConfig: PersistedConfig =
    Object.keys(nextDaemon).length > 0
      ? { ...restPersisted, daemon: nextDaemon }
      : (restPersisted as PersistedConfig);
  savePersistedConfig(jagentdeskHome, nextConfig);
  return configPath;
}

export async function setDaemonPasswordInConfig(
  newPassword: string | null,
  options: SetPasswordOptions & { daemonRunning?: boolean } = {},
): Promise<SetPasswordResult> {
  if (newPassword !== null) {
    validatePasswordBytes(newPassword);
  }
  const jagentdeskHome = resolveLocalJAgentDeskHome(options.home);
  const configPath = persistDaemonPasswordHash(
    jagentdeskHome,
    newPassword === null ? null : hashDaemonPassword(newPassword),
  );
  const restartCommand = "jagentdesk daemon restart";
  const isRemove = newPassword === null;
  const baseLine = isRemove
    ? `Password removed from ${configPath}`
    : `Password written to ${configPath}`;
  const message = options.daemonRunning
    ? `${baseLine}\nRestart the daemon for the change to take effect.`
    : baseLine;

  return {
    action: isRemove ? "password_removed" : "password_set",
    appliedLive: false,
    passwordConfigured: !isRemove,
    disconnectedSessionCount: 0,
    configPath,
    restartCommand,
    message,
  };
}

function formatLiveMessage(isRemove: boolean, disconnectedSessionCount: number): string {
  if (isRemove) {
    return "Daemon password removed.";
  }
  if (disconnectedSessionCount === 1) {
    return "Daemon password updated.\nDisconnected 1 other Direct session.";
  }
  if (disconnectedSessionCount > 1) {
    return `Daemon password updated.\nDisconnected ${disconnectedSessionCount} other Direct sessions.`;
  }
  return "Daemon password updated.";
}

interface LivePasswordConnection {
  client: LivePasswordClient;
  connectedPassword?: string;
}

type LiveTarget =
  | { kind: "local"; running: boolean; host: string }
  | { kind: "remote"; host: string };

function resolveLiveTarget(options: CommandOptions): LiveTarget {
  if (typeof options.host === "string" && options.host.trim().length > 0) {
    return { kind: "remote", host: options.host.trim() };
  }
  const state = resolveLocalDaemonState({
    home: typeof options.home === "string" ? options.home : undefined,
  });
  return { kind: "local", running: state.running, host: state.listen.trim() };
}

async function tryConnectLiveClient(
  options: CommandOptions,
  target: LiveTarget,
): Promise<LivePasswordConnection | null> {
  if (typeof options.connectLiveClient === "function") {
    const client = await (options.connectLiveClient as () => Promise<LivePasswordClient | null>)();
    return client ? { client } : null;
  }
  // Only the daemon of this --home (or the explicit --host) is ever contacted, never a default.
  if (target.kind === "local" && (!target.running || !target.host)) {
    return null;
  }
  try {
    const client = await connectToDaemon({ host: target.host, timeout: 2_000 });
    return { client, connectedPassword: resolveDaemonPassword(target.host) };
  } catch (error) {
    if (target.kind === "remote") {
      throw createCommandError(
        "DAEMON_UNREACHABLE",
        `Could not connect to the daemon at ${target.host}`,
        error instanceof Error ? error.message : String(error),
      );
    }
    throw createCommandError(
      "DAEMON_UNREACHABLE",
      "The local daemon is running but could not be reached",
      "Set JAGENTDESK_PASSWORD to the current password if one is set, or stop the daemon and retry.",
    );
  }
}

function toPasswordRpcCommandError(error: DaemonRpcError): CommandError {
  if (error.code === "managed_by_env") {
    return createCommandError(
      "PASSWORD_MANAGED_BY_ENV",
      "Daemon password is controlled by JAGENTDESK_PASSWORD",
      "Update or unset JAGENTDESK_PASSWORD in the daemon's environment and restart.",
    );
  }
  if (error.code === "current_password_required") {
    return createCommandError(
      "CURRENT_PASSWORD_REQUIRED",
      error.userMessage,
      "Set JAGENTDESK_PASSWORD to the current daemon password and retry.",
    );
  }
  return createCommandError(
    (error.code ?? "PASSWORD_UPDATE_FAILED").toUpperCase(),
    error.userMessage || error.message,
  );
}

export async function runSetPasswordCommand(
  options: CommandOptions,
  _command: Command,
): Promise<SingleResult<SetPasswordResult>> {
  const isRemove = options.remove === true;
  const newPassword = isRemove
    ? null
    : await promptForPassword(
        typeof options.promptPassword === "function"
          ? (options.promptPassword as PromptPassword)
          : terminalPasswordPrompt(),
      );

  const home = typeof options.home === "string" ? options.home : undefined;
  const configPath = path.join(resolveLocalJAgentDeskHome(home), CONFIG_FILENAME);
  const target = resolveLiveTarget(options);

  const liveConnection = await tryConnectLiveClient(options, target);
  if (liveConnection) {
    const { client: liveClient, connectedPassword } = liveConnection;
    try {
      const serverInfo = liveClient.getLastServerInfoMessage();
      if (serverInfo?.features?.daemonPasswordManagement === true) {
        const res = await liveClient.setDaemonPassword({
          password: newPassword,
          ...(connectedPassword ? { currentPassword: connectedPassword } : {}),
        });
        return {
          type: "single",
          data: {
            action: isRemove ? "password_removed" : "password_set",
            appliedLive: true,
            passwordConfigured: res.passwordConfigured,
            disconnectedSessionCount: res.disconnectedSessionCount,
            configPath,
            message: formatLiveMessage(isRemove, res.disconnectedSessionCount),
          },
          schema: setPasswordResultSchema,
        };
      }
      if (target.kind === "remote") {
        throw createCommandError(
          "DAEMON_UPDATE_REQUIRED",
          "Remote daemon does not support live password updates",
          "Update the remote daemon or run jagentdesk daemon set-password directly on that host.",
        );
      }
      // An older running daemon cannot apply the password live: write config.json and ask for a restart.
      const fallback = await setDaemonPasswordInConfig(newPassword, { home, daemonRunning: true });
      return { type: "single", data: fallback, schema: setPasswordResultSchema };
    } catch (error) {
      if (error instanceof DaemonRpcError) {
        throw toPasswordRpcCommandError(error);
      }
      throw error;
    } finally {
      await liveClient.close().catch(() => undefined);
    }
  }

  if (target.kind === "remote") {
    throw createCommandError(
      "DAEMON_UNREACHABLE",
      `Could not connect to the daemon at ${target.host}`,
    );
  }
  const result = await setDaemonPasswordInConfig(newPassword, { home, daemonRunning: false });
  return { type: "single", data: result, schema: setPasswordResultSchema };
}
