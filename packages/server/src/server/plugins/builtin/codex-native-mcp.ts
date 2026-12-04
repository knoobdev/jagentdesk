import { mkdir } from "node:fs/promises";
import pino, { type Logger } from "pino";
import { ensurePrivateDirectory } from "../../private-files.js";
import { spawnProcess } from "../../../utils/spawn.js";

// A dedicated `codex app-server` used only as an MCP client (ADR-0040): driven through the native
// MCP methods (`mcpServerStatus/list`, `mcpServer/oauth/login`, `mcpServer/tool/call`) on one
// ephemeral thread, never `turn/start`, so no model runs. It gets a private CODEX_HOME and no
// OpenAI or Codex variables, so it never shares or disturbs the user's own Codex sign-in. The
// caller passes its own binary: FigCraft (spec 48.2b, ADR-0086 §2b) runs a Codex it downloaded and
// pinned, never the user's. It lived in the removed Figma code before ADR-0055.

/** The slice of `CodexAppServerClient` a native MCP consumer drives; injectable in tests. */
export interface NativeMcpRpcClient {
  request(method: string, params?: unknown, timeoutMs?: number): Promise<unknown>;
  notify(method: string, params?: unknown): void;
  setRequestHandler(method: string, handler: (params: unknown) => unknown): void;
  setNotificationHandler(handler: (method: string, params: unknown) => void): void;
  setUnexpectedTerminationHandler(handler: (error: Error) => void): void;
  dispose(): Promise<void>;
}

/**
 * JSON-RPC "Method not found": the Codex binary predates native MCP calls. Read from the error's
 * code (CodexAppServerRpcError carries it) so this module never loads the Codex provider
 * transport: host-api is in every idle daemon, the provider classes load on first use (spec 47.1).
 */
export function isNativeMcpUnknownMethod(error: unknown): boolean {
  return error instanceof Error && (error as { code?: unknown }).code === -32601;
}

/**
 * The child's environment: the daemon's, without any OpenAI or Codex variable (no API key, no
 * other CODEX_HOME), plus the private CODEX_HOME.
 */
export function nativeMcpEnv(base: NodeJS.ProcessEnv, codexHome: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(base)) {
    if (/^(OPENAI_|CODEX_|AZURE_OPENAI)/i.test(key) || key === "ACCESS_TOKEN") continue;
    env[key] = value;
  }
  env.CODEX_HOME = codexHome;
  return env;
}

/** Spawns `command` (the caller's own pinned Codex binary) as `codex app-server`. */
export async function spawnCodexNativeMcpClient(input: {
  command: string;
  codexHome: string;
  workDir: string;
}): Promise<NativeMcpRpcClient> {
  await mkdir(input.codexHome, { recursive: true, mode: 0o700 });
  ensurePrivateDirectory(input.codexHome);
  await mkdir(input.workDir, { recursive: true, mode: 0o700 });
  const child = spawnProcess(
    input.command,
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
      env: nativeMcpEnv(process.env, input.codexHome),
      stdio: ["pipe", "pipe", "pipe"],
      detached: process.platform !== "win32",
    },
  );
  if (!child.stdin || !child.stdout || !child.stderr)
    throw new Error("Codex app-server started without pipe stdio");
  const { CodexAppServerClient } =
    await import("../../agent/providers/codex/app-server-transport.js");
  return new CodexAppServerClient(child as never, nativeMcpLogger());
}

let cachedLogger: Logger | null = null;
function nativeMcpLogger(): Logger {
  if (!cachedLogger) cachedLogger = pino({ level: "warn" }).child({ module: "codex-native-mcp" });
  return cachedLogger;
}
