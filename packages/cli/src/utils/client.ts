import { createNodeDeflateRawCodec } from "@jagentdesk/protocol/node-frame-codec";
import { existsSync, readFileSync, mkdirSync, writeFileSync, chmodSync } from "node:fs";
import { createPrivateKey, generateKeyPairSync, sign } from "node:crypto";
import { loadConfig } from "@jagentdesk/server/configuration";
import { resolveJAgentDeskHome } from "@jagentdesk/server/daemon-files";
import {
  buildDaemonWebSocketUrl,
  buildRelayWebSocketUrl,
  normalizeHostPort,
  parseConnectionUri,
} from "@jagentdesk/protocol/daemon-endpoints";
import { DEFAULT_JAGENTDESK_DAEMON_PORT } from "@jagentdesk/protocol/defaults";
import {
  parseConnectionOfferFromUrl,
  type ConnectionOffer,
  type TailnetConnectionOffer,
} from "@jagentdesk/protocol/connection-offer";
import {
  DaemonClient,
  type DaemonClientConfig,
  type WebSocketLike,
} from "@jagentdesk/client/internal/daemon-client";
import path from "node:path";
import { hostname } from "node:os";
import type { HelloClientInfo, HelloClientPlatform } from "@jagentdesk/protocol/daemon-clients";
import { WebSocket } from "ws";
import { getOrCreateCliClientId } from "./client-id.js";

function mapNodePlatform(platform: NodeJS.Platform): HelloClientPlatform {
  if (platform === "darwin") return "macos";
  if (platform === "linux") return "linux";
  if (platform === "win32") return "windows";
  return "unknown";
}

function mapNodeOsName(platform: NodeJS.Platform): string | undefined {
  if (platform === "darwin") return "macOS";
  if (platform === "linux") return "Linux";
  if (platform === "win32") return "Windows";
  return undefined;
}

/** How this CLI appears in a host's Connected clients list (Paseo #11902). */
function resolveCliClientInfo(): HelloClientInfo {
  const name = hostname()
    .replace(/\.local$/i, "")
    .trim()
    .slice(0, 128);
  const osName = mapNodeOsName(process.platform);
  return {
    appKind: "cli",
    platform: mapNodePlatform(process.platform),
    ...(name ? { name } : {}),
    ...(osName ? { osName } : {}),
  };
}
import { resolveCliVersion } from "../version.js";

export interface ConnectOptions {
  host?: string;
  timeout?: number;
  /**
   * Optional client capabilities to advertise during the connect handshake, e.g.
   * `{ browser_host: { hostKind, supportedCommands } }` to register a CLI-based
   * browser automation host with the daemon's browser-tools broker.
   */
  capabilities?: Record<string, unknown>;
}

export interface DaemonConnectionCommandError {
  code: "DAEMON_NOT_RUNNING" | DaemonAuthFailureCode;
  message: string;
  details: string;
}

export type DaemonAuthFailureCode = "AUTH_REQUIRED" | "AUTH_FAILED";

/**
 * A daemon that rejects the CLI's password is running, so telling the user to start it
 * sends them the wrong way. Map the daemon's auth close reasons to a JAGENTDESK_PASSWORD
 * remedy instead.
 */
export function describeDaemonAuthFailure(
  cause: unknown,
): { code: DaemonAuthFailureCode; details: string } | null {
  const message = cause instanceof Error ? cause.message : String(cause);
  if (message.includes("Password required")) {
    return {
      code: "AUTH_REQUIRED",
      details: "The daemon requires a password. Set JAGENTDESK_PASSWORD and retry.",
    };
  }
  if (message.includes("Incorrect password")) {
    return {
      code: "AUTH_FAILED",
      details: "The daemon rejected the password. Check JAGENTDESK_PASSWORD and retry.",
    };
  }
  return null;
}

const DEFAULT_HOST = `localhost:${DEFAULT_JAGENTDESK_DAEMON_PORT}`;
const DEFAULT_TIMEOUT = 15000;
const PID_FILENAME = "jagentdesk.pid";

interface CliDeviceKeypair {
  publicKeyB64: string;
  privateKeyPem: string;
}

function loadOrCreateCliDeviceKeypair(home: string): CliDeviceKeypair {
  const pathToKey = path.join(home, "cli-device-keypair.json");
  try {
    const parsed = JSON.parse(readFileSync(pathToKey, "utf8")) as Partial<CliDeviceKeypair>;
    if (typeof parsed.publicKeyB64 === "string" && typeof parsed.privateKeyPem === "string") {
      return { publicKeyB64: parsed.publicKeyB64, privateKeyPem: parsed.privateKeyPem };
    }
  } catch {
    // Generate below when the key is absent or invalid.
  }
  mkdirSync(home, { recursive: true });
  const pair = generateKeyPairSync("ed25519");
  const privateKeyPem = pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const der = pair.publicKey.export({ type: "spki", format: "der" });
  const publicKeyB64 = Buffer.from(der).subarray(-32).toString("base64");
  writeFileSync(pathToKey, JSON.stringify({ publicKeyB64, privateKeyPem }) + "\n", { mode: 0o600 });
  chmodSync(pathToKey, 0o600);
  return { publicKeyB64, privateKeyPem };
}

type DaemonTarget =
  | {
      type: "tcp";
      url: string;
    }
  | {
      type: "ipc";
      url: string;
      socketPath: string;
    };

/**
 * Get the daemon host from environment or options
 */
export function getDaemonHost(options?: ConnectOptions): string {
  return resolveDaemonHostCandidates(options)[0] ?? DEFAULT_HOST;
}

export function buildDaemonConnectionCommandError(options: {
  host?: string;
  error: unknown;
}): DaemonConnectionCommandError {
  const host = getDaemonHost({ host: options.host });
  const message = options.error instanceof Error ? options.error.message : String(options.error);
  const authFailure = describeDaemonAuthFailure(options.error);
  return {
    code: authFailure?.code ?? "DAEMON_NOT_RUNNING",
    message: `Cannot connect to daemon at ${host}: ${message}`,
    details: authFailure?.details ?? "Start the daemon with: jagentdesk daemon start",
  };
}

export function normalizeDaemonHost(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }

  if (trimmed.startsWith("tcp://")) {
    try {
      const parsed = parseConnectionUri(trimmed);
      const endpoint = normalizeHostPort(
        parsed.isIpv6 ? `[${parsed.host}]:${parsed.port}` : `${parsed.host}:${parsed.port}`,
      );
      const query = new URLSearchParams();
      if (parsed.useTls) {
        query.set("ssl", "true");
      }
      if (parsed.password) {
        query.set("password", parsed.password);
      }
      const queryString = query.toString();
      const suffix = queryString ? `?${queryString}` : "";
      return `tcp://${endpoint}${suffix}`;
    } catch {
      return null;
    }
  }

  if (
    trimmed.startsWith("unix://") ||
    trimmed.startsWith("pipe://") ||
    trimmed.startsWith("\\\\.\\pipe\\")
  ) {
    return trimmed.startsWith("\\\\.\\pipe\\") ? `pipe://${trimmed}` : trimmed;
  }

  if (trimmed.startsWith("/") || trimmed.startsWith("~")) {
    return `unix://${trimmed}`;
  }

  // Windows absolute paths (e.g. C:\Users\foo) are filesystem paths, not TCP or IPC targets.
  if (/^[A-Za-z]:[/\\]/.test(trimmed)) {
    return null;
  }

  if (/^\d+$/.test(trimmed)) {
    return `127.0.0.1:${trimmed}`;
  }

  return trimmed.includes(":") ? trimmed : null;
}

export function resolveDefaultDaemonHost(env: NodeJS.ProcessEnv = process.env): string {
  return resolveDefaultDaemonHosts(env)[0] ?? DEFAULT_HOST;
}

function isIpcDaemonHost(host: string | null): host is string {
  return host !== null && (host.startsWith("unix://") || host.startsWith("pipe://"));
}

function isTcpDaemonHost(host: string | null): host is string {
  return host !== null && !isIpcDaemonHost(host);
}

function readPidSocketTarget(jagentdeskHome: string): string | null {
  const pidPath = path.join(jagentdeskHome, PID_FILENAME);
  if (!existsSync(pidPath)) {
    return null;
  }

  try {
    const parsed = JSON.parse(readFileSync(pidPath, "utf-8")) as {
      listen?: unknown;
      sockPath?: unknown;
    };
    if (typeof parsed.listen === "string") return parsed.listen;
    if (typeof parsed.sockPath === "string") return parsed.sockPath;
    return null;
  } catch {
    return null;
  }
}

function resolveConfiguredIpcDaemonHost(
  env: NodeJS.ProcessEnv,
  jagentdeskHome: string,
): string | null {
  const directEnvHost = normalizeDaemonHost(env.JAGENTDESK_LISTEN ?? "");
  if (isIpcDaemonHost(directEnvHost)) {
    return directEnvHost;
  }

  const pidHost = normalizeDaemonHost(readPidSocketTarget(jagentdeskHome) ?? "");
  if (isIpcDaemonHost(pidHost)) {
    return pidHost;
  }

  const config = loadConfig(jagentdeskHome, { env });
  const configuredHost = normalizeDaemonHost(config.listen);
  return isIpcDaemonHost(configuredHost) ? configuredHost : null;
}

function resolveConfiguredTcpDaemonHost(
  env: NodeJS.ProcessEnv,
  jagentdeskHome: string,
): string | null {
  const configuredHost = normalizeDaemonHost(loadConfig(jagentdeskHome, { env }).listen);
  if (!isTcpDaemonHost(configuredHost)) {
    return null;
  }
  return configuredHost === `127.0.0.1:${DEFAULT_JAGENTDESK_DAEMON_PORT}` ? null : configuredHost;
}

export function resolveDefaultDaemonHosts(env: NodeJS.ProcessEnv = process.env): string[] {
  const jagentdeskHome = resolveJAgentDeskHome(env);
  const candidates: string[] = [];
  const configuredIpcHost = resolveConfiguredIpcDaemonHost(env, jagentdeskHome);
  if (configuredIpcHost) {
    candidates.push(configuredIpcHost);
  }
  const configuredTcpHost = resolveConfiguredTcpDaemonHost(env, jagentdeskHome);
  if (configuredTcpHost) {
    candidates.push(configuredTcpHost);
  }
  candidates.push(DEFAULT_HOST);
  return Array.from(new Set(candidates));
}

function resolveDaemonHostCandidates(options?: ConnectOptions): string[] {
  const explicitHost = options?.host ?? process.env.JAGENTDESK_HOST;
  if (explicitHost) {
    return [explicitHost];
  }

  return resolveDefaultDaemonHosts();
}

function stripIpcPrefix(trimmed: string): string {
  if (trimmed.startsWith("unix://")) return trimmed.slice("unix://".length).trim();
  if (trimmed.startsWith("pipe://")) return trimmed.slice("pipe://".length).trim();
  return trimmed;
}

export function resolveDaemonTarget(host: string): DaemonTarget {
  const trimmed = normalizeDaemonHost(host);
  if (!trimmed) {
    throw new Error(`Invalid daemon target: ${host}`);
  }
  if (
    trimmed.startsWith("unix://") ||
    trimmed.startsWith("pipe://") ||
    trimmed.startsWith("\\\\.\\pipe\\")
  ) {
    const socketPath = stripIpcPrefix(trimmed);
    if (!socketPath) {
      throw new Error("Invalid IPC daemon target: missing socket path");
    }
    const isUnixSocket = trimmed.startsWith("unix://");
    return {
      type: "ipc",
      url: isUnixSocket ? `ws+unix://${socketPath}:/ws` : "ws://localhost/ws",
      socketPath,
    };
  }

  if (trimmed.startsWith("tcp://")) {
    const parsed = parseConnectionUri(trimmed);
    const endpoint = normalizeHostPort(
      parsed.isIpv6 ? `[${parsed.host}]:${parsed.port}` : `${parsed.host}:${parsed.port}`,
    );
    return {
      type: "tcp",
      url: buildDaemonWebSocketUrl(endpoint, { useTls: parsed.useTls }),
    };
  }

  return {
    type: "tcp",
    url: `ws://${trimmed}/ws`,
  };
}

export function resolveDaemonPassword(host: string): string | undefined {
  const trimmed = host.trim();
  if (trimmed.startsWith("tcp://")) {
    const fromUri = parseConnectionUri(trimmed).password;
    if (fromUri) return fromUri;
  }
  const fromEnv = process.env.JAGENTDESK_PASSWORD;
  return fromEnv && fromEnv.length > 0 ? fromEnv : undefined;
}

/**
 * Create a WebSocket factory that works in Node.js
 */
function createNodeWebSocketFactory() {
  return (
    url: string,
    options?: { headers?: Record<string, string>; protocols?: string[]; socketPath?: string },
  ): WebSocketLike => {
    return new WebSocket(url, options?.protocols, {
      headers: options?.headers,
      ...(options?.socketPath ? { socketPath: options.socketPath } : {}),
    }) as unknown as WebSocketLike;
  };
}

/**
 * Create and connect a daemon client
 * Returns the connected client or throws if connection fails
 */
async function tryConnectHost(
  host: string,
  password: string | undefined,
  clientId: string,
  timeout: number,
  nodeWebSocketFactory: ReturnType<typeof createNodeWebSocketFactory>,
  capabilities?: Record<string, unknown>,
): Promise<{ client: DaemonClient } | { error: unknown }> {
  const target = resolveDaemonTarget(host);
  // ADR-0010: a daemon that enforces local device pairing issues a challenge on
  // direct/loopback too. Carry the CLI device signer so we can answer it. This
  // is backward-compatible: when the daemon issues no challenge (gate off or
  // old daemon), the client falls back to sending a plain hello on open.
  const keypair = loadOrCreateCliDeviceKeypair(resolveJAgentDeskHome());
  const client = new DaemonClient({
    url: target.url,
    clientId,
    clientType: "cli",
    clientInfo: resolveCliClientInfo(),
    appVersion: resolveCliVersion(),
    password,
    connectTimeoutMs: timeout,
    frameCodecs: [createNodeDeflateRawCodec()],
    ...(capabilities ? { capabilities: capabilities as DaemonClientConfig["capabilities"] } : {}),
    webSocketFactory: (
      url: string,
      config?: { headers?: Record<string, string>; protocols?: string[] },
    ) =>
      nodeWebSocketFactory(url, {
        headers: config?.headers,
        protocols: config?.protocols,
        ...(target.type === "ipc" ? { socketPath: target.socketPath } : {}),
      }),
    reconnect: { enabled: false },
    expectChallenge: true,
    // The daemon issues the local challenge synchronously on connect, so a short
    // wait is enough; if none arrives (gate off / old daemon) fall back to a
    // plain hello so the ordinary local connection keeps working.
    challengeWaitFallbackMs: 750,
    unsignedHelloFallbackOnChallengeTimeout: true,
    deviceSigning: {
      devicePublicKeyB64: keypair.publicKeyB64,
      signNonce: (nonce: string) =>
        sign(null, Buffer.from(nonce, "utf8"), createPrivateKey(keypair.privateKeyPem)).toString(
          "base64",
        ),
    },
  });

  try {
    await client.connect();
    return { client };
  } catch (error) {
    await client.close().catch(() => {});
    return { error };
  }
}

async function connectViaTailnetOffer(
  offer: TailnetConnectionOffer,
  clientId: string,
  timeout: number,
  nodeWebSocketFactory: ReturnType<typeof createNodeWebSocketFactory>,
): Promise<DaemonClient> {
  // Spec 35.4: an offer can carry a tailnet address, a relay endpoint, or both.
  // Prefer the tailnet when present; relay-only offers dial the Worker E2EE.
  const relay = offer.relay;
  const tailnetAddress = offer.tailnetAddress;
  let url: string;
  if (tailnetAddress) {
    url = buildDaemonWebSocketUrl(tailnetAddress, { useTls: offer.useTls ?? false });
  } else if (relay) {
    url = buildRelayWebSocketUrl({
      endpoint: relay.endpoint,
      useTls: relay.useTls ?? true,
      serverId: offer.serverId,
      role: "client",
    });
  } else {
    // Spec 35.4: an offer must carry at least one dialable route.
    throw new Error("Pairing offer carries no dialable route (tailnet address or relay endpoint)");
  }
  const overRelay = !tailnetAddress;

  const keypair = loadOrCreateCliDeviceKeypair(resolveJAgentDeskHome());
  const client = new DaemonClient({
    url,
    clientId,
    clientType: "cli",
    clientInfo: resolveCliClientInfo(),
    appVersion: resolveCliVersion(),
    connectTimeoutMs: timeout,
    frameCodecs: [createNodeDeflateRawCodec()],
    webSocketFactory: (
      target: string,
      config?: { headers?: Record<string, string>; protocols?: string[] },
    ) => nodeWebSocketFactory(target, { headers: config?.headers, protocols: config?.protocols }),
    reconnect: { enabled: false },
    expectChallenge: true,
    ...(overRelay ? { e2ee: { enabled: true, daemonPublicKeyB64: offer.daemonPublicKeyB64 } } : {}),
    deviceSigning: {
      devicePublicKeyB64: keypair.publicKeyB64,
      signNonce: (nonce: string) =>
        sign(null, Buffer.from(nonce, "utf8"), createPrivateKey(keypair.privateKeyPem)).toString(
          "base64",
        ),
    },
    pairingRegistration: {
      daemonPublicKeyB64: offer.daemonPublicKeyB64,
      deviceName: "JAgentDesk CLI",
    },
  } as DaemonClientConfig);

  try {
    await client.connect();
    return client;
  } catch (error) {
    await client.close().catch(() => {});
    const message = error instanceof Error ? error.message : String(error);
    const lastError = client.lastError ? ` (${client.lastError})` : "";
    throw new Error(`Failed to connect via tailnet offer: ${message}${lastError}`, {
      cause: error,
    });
  }
}

function parseHostOfferOrNull(host: string | undefined): ConnectionOffer | null {
  if (!host) return null;
  try {
    return parseConnectionOfferFromUrl(host);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid pairing offer URL: ${message}`, { cause: error });
  }
}

/**
 * A bare host:port that answers a plaintext WebSocket upgrade with HTTP 400 is usually a TLS
 * endpoint (a reverse proxy or tunnel). Say how to reach it over TLS instead of only failing.
 */
export function describeTlsHint(host: string, message: string): string | null {
  if (message !== "Unexpected server response: 400") return null;
  const trimmed = host.trim();
  if (!trimmed || trimmed.includes("://") || trimmed.startsWith("\\\\.\\pipe\\")) return null;
  return `The endpoint returned HTTP 400 to a plaintext WebSocket request. If this endpoint uses TLS, use tcp://${trimmed}?ssl=true.`;
}

export async function connectToDaemon(options?: ConnectOptions): Promise<DaemonClient> {
  const timeout = options?.timeout ?? DEFAULT_TIMEOUT;
  const clientId = await getOrCreateCliClientId();
  const nodeWebSocketFactory = createNodeWebSocketFactory();

  const explicitHost = options?.host ?? process.env.JAGENTDESK_HOST;
  const offer = parseHostOfferOrNull(explicitHost);
  if (offer) {
    return connectViaTailnetOffer(offer, clientId, timeout, nodeWebSocketFactory);
  }

  const hosts = resolveDaemonHostCandidates(options);

  async function tryNext(index: number, lastError: unknown): Promise<DaemonClient> {
    if (index >= hosts.length) {
      if (lastError instanceof Error) {
        const hint = explicitHost ? describeTlsHint(explicitHost, lastError.message) : null;
        if (hint) throw new Error(`${lastError.message}. ${hint}`, { cause: lastError });
        throw lastError;
      }
      throw new Error(`Unable to connect to JAgentDesk daemon via ${hosts.join(", ")}`);
    }
    const host = hosts[index];
    const password = resolveDaemonPassword(host);
    const result = await tryConnectHost(
      host,
      password,
      clientId,
      timeout,
      nodeWebSocketFactory,
      options?.capabilities,
    );
    if ("client" in result) {
      return result.client;
    }
    return tryNext(index + 1, result.error);
  }

  return tryNext(0, null);
}

/**
 * Try to connect to the daemon, returns null if connection fails
 */
export async function tryConnectToDaemon(options?: ConnectOptions): Promise<DaemonClient | null> {
  try {
    return await connectToDaemon(options);
  } catch {
    return null;
  }
}

/** Minimal agent type for ID resolution */
interface AgentLike {
  id: string;
  title?: string | null;
}

const FULL_AGENT_UUID_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * Resolve an agent ID from a partial ID or name.
 * Supports:
 * - Full ID match
 * - Prefix match (first N characters)
 * - Title/name match (case-insensitive)
 *
 * Returns the full agent ID if found, null otherwise.
 */
export function resolveAgentId(idOrName: string, agents: AgentLike[]): string | null {
  if (!idOrName || agents.length === 0) {
    return null;
  }

  const query = idOrName.toLowerCase();

  // A complete agent UUID is an exact identity, never a name search fallback.
  if (FULL_AGENT_UUID_PATTERN.test(idOrName)) {
    return agents.find((a) => a.id.toLowerCase() === query)?.id ?? null;
  }

  // Try exact ID match first
  const exactMatch = agents.find((a) => a.id === idOrName);
  if (exactMatch) {
    return exactMatch.id;
  }

  // Try ID prefix match
  const prefixMatches = agents.filter((a) => a.id.toLowerCase().startsWith(query));
  if (prefixMatches.length === 1 && prefixMatches[0]) {
    return prefixMatches[0].id;
  }

  // Try title/name match (case-insensitive)
  const titleMatches = agents.filter((a) => a.title?.toLowerCase() === query);
  if (titleMatches.length === 1 && titleMatches[0]) {
    return titleMatches[0].id;
  }

  // Try partial title match
  const partialTitleMatches = agents.filter((a) => a.title?.toLowerCase().includes(query));
  if (partialTitleMatches.length === 1 && partialTitleMatches[0]) {
    return partialTitleMatches[0].id;
  }

  // If we have multiple prefix matches and no unique title match, return first prefix match
  const firstPrefixMatch = prefixMatches[0];
  if (firstPrefixMatch) {
    return firstPrefixMatch.id;
  }

  return null;
}
