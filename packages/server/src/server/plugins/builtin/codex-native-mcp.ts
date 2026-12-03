import { mkdir } from "node:fs/promises";
import pino, { type Logger } from "pino";
import {
  checkProviderLaunchAvailable,
  resolveProviderLaunch,
} from "../../agent/provider-launch-config.js";
import { findDefaultCodexBinary } from "../../agent/providers/codex-app-server-agent.js";
import {
  CodexAppServerClient,
  CodexAppServerRpcError,
} from "../../agent/providers/codex/app-server-transport.js";
import { ensurePrivateDirectory } from "../../private-files.js";
import { spawnProcess } from "../../../utils/spawn.js";

// A dedicated `codex app-server` used only as an MCP client (ADR-0040): driven through the native
// MCP methods (`mcpServerStatus/list`, `mcpServer/oauth/login`, `mcpServer/tool/call`) on one
// ephemeral thread, never `turn/start`, so no model runs. It gets a private CODEX_HOME and no
// OpenAI auth variables, so it never shares or disturbs the user's own Codex sign-in. FigCraft's
// Save to Figma (spec 48.3b) is its consumer; it lived in the removed Figma code before ADR-0055.

/** The slice of `CodexAppServerClient` a native MCP consumer drives; injectable in tests. */
export interface NativeMcpRpcClient {
  request(method: string, params?: unknown, timeoutMs?: number): Promise<unknown>;
  notify(method: string, params?: unknown): void;
  setRequestHandler(method: string, handler: (params: unknown) => unknown): void;
  setNotificationHandler(handler: (method: string, params: unknown) => void): void;
  setUnexpectedTerminationHandler(handler: (error: Error) => void): void;
  dispose(): Promise<void>;
}

const OPENAI_AUTH_ENV_KEYS = [
  "OPENAI_API_KEY",
  "CODEX_API_KEY",
  "OPENAI_AUTH_TOKEN",
  "ACCESS_TOKEN",
] as const;

/** JSON-RPC "Method not found": the Codex on this host predates native MCP calls. */
export function isNativeMcpUnknownMethod(error: unknown): boolean {
  return error instanceof CodexAppServerRpcError && error.code === -32601;
}

/** The resolved `codex` binary, or null when Codex is not installed on this host. */
export async function findCodexForNativeMcp(): Promise<string | null> {
  const launch = await resolveProviderLaunch({
    defaultBinary: { command: "codex", resolvePath: findDefaultCodexBinary },
  });
  const availability = await checkProviderLaunchAvailable(launch, {
    command: "codex",
    resolvePath: findDefaultCodexBinary,
  });
  return availability.available ? (availability.resolvedPath ?? launch.command) : null;
}

export async function spawnCodexNativeMcpClient(input: {
  codexHome: string;
  workDir: string;
}): Promise<NativeMcpRpcClient> {
  const command = await findCodexForNativeMcp();
  if (!command) throw new Error("Codex is not installed on this host.");
  await mkdir(input.codexHome, { recursive: true, mode: 0o700 });
  ensurePrivateDirectory(input.codexHome);
  await mkdir(input.workDir, { recursive: true, mode: 0o700 });
  const env: NodeJS.ProcessEnv = { ...process.env, CODEX_HOME: input.codexHome };
  for (const key of OPENAI_AUTH_ENV_KEYS) delete env[key];
  const child = spawnProcess(
    command,
    [
      "app-server",
      "-c",
      "mcp_servers={}",
      "-c",
      "plugins={}",
      // Keeps the Figma OAuth tokens in the private CODEX_HOME, out of the OS keyring; the file is
      // created, owned and read by Codex alone.
      "-c",
      "mcp_oauth_credentials_store=file",
    ],
    {
      cwd: input.workDir,
      env,
      stdio: ["pipe", "pipe", "pipe"],
      detached: process.platform !== "win32",
    },
  );
  if (!child.stdin || !child.stdout || !child.stderr)
    throw new Error("Codex app-server started without pipe stdio");
  return new CodexAppServerClient(child as never, nativeMcpLogger());
}

let cachedLogger: Logger | null = null;
function nativeMcpLogger(): Logger {
  if (!cachedLogger) cachedLogger = pino({ level: "warn" }).child({ module: "codex-native-mcp" });
  return cachedLogger;
}
