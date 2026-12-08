import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server as HTTPServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, type ChildProcess } from "node:child_process";
import type pino from "pino";
import { WebSocketServer } from "ws";
import type { TailscaleHostStatus } from "@jagentdesk/protocol/host-tsnet";

import {
  deriveTailscaleStatus,
  parseBridgeStateLine,
  readStoredTsnetLogin,
  type BridgeStateReport,
} from "./tsnet-host-state.js";
import type { ExternalSocketMetadata, WebSocketLike } from "./websocket-server.js";

/** Spec 17.3.2: a node still `starting` after this long reports `stopped`. */
export const TSNET_START_TIMEOUT_MS = 30_000;
/** How long sign-out waits for the bridge to confirm the tsnet logout. */
const TSNET_LOGOUT_TIMEOUT_MS = 15_000;
/** Close code and reason for tailnet sockets when the node leaves `running` (07.8.5). */
export const TAILSCALE_OFFLINE_CLOSE_CODE = 4503;
export const TAILSCALE_OFFLINE_REASON = "tailscale_offline_host";

/** A `host.tsnet.*` failure with the wire error code of spec 07.8.7. */
export class TsnetControlError extends Error {
  constructor(
    public readonly code: "tsnet_already_running" | "tsnet_unavailable",
    message: string,
  ) {
    super(message);
    this.name = "TsnetControlError";
  }
}

/**
 * Direct tailnet address clients dial for the /ws endpoint.
 */
export interface DirectTailnetAddress {
  host: string;
  port: number;
  useTls?: boolean;
}

/**
 * Loopback SOCKS5 proxy of the bridge's tsnet node (spec 33.2 / ADR-0044): the
 * daemon dials tailnet targets for `via: "tailnet"` SSH servers through it.
 * Username is fixed to "tsnet"; the password rotates on every bridge run.
 */
export interface TailnetSocksProxy {
  host: string;
  port: number;
  username: string;
  password: string;
}

/**
 * Abstraction over the daemon's tailnet (tsnet) listener.
 *
 * The real listener spawns the Go/tsnet bridge binary
 * (`packages/server/go/tsnet-bridge`) as a child process. The bridge joins the
 * tailnet and listens on `port`; clients dial `ws://<dnsName>:<port>/ws`. It
 * forwards raw TCP to a loopback ingress the Node daemon owns, which performs
 * the HTTP upgrade and WebSocket framing and hands each accepted socket to
 * `attachSocket`. Sockets reach the daemon through `attachExternalSocket` with
 * `transport: "tailnet"`, so the pairing challenge/signed-hello gate applies.
 *
 * An external `tailscale serve`/static-host mode is opt-in only. The normal
 * JAgentDesk path publishes an address only after the embedded tsnet bridge
 * reports `TSNET_READY`; it never silently advertises a configured hostname.
 */
export interface TsnetListener {
  readonly kind: "tsnet";
  /**
   * Direct host:port paired clients on the tailnet dial for /ws. Null when the
   * daemon is not reachable on a tailnet (no tailnet host configured, no bridge
   * ready, or the daemon has no TCP listen port).
   */
  getDirectAddress(): DirectTailnetAddress | null;
  /**
   * The bridge's loopback SOCKS5 proxy. Null unless the bridge is READY and
   * printed a `TSNET_SOCKS5` line; reset when the bridge errors, exits or the
   * listener stops. Never logged verbatim, never persisted, never sent to
   * clients.
   */
  getTailnetSocks(): TailnetSocksProxy | null;
  /** Bind the tailnet listener and begin accepting application sockets. */
  start(): Promise<void>;
  stop(): Promise<void>;
  /** `server_info.tailscale` (spec 07.8.6). */
  getStatus(): TailscaleHostStatus;
  /** Called after every change of `getStatus()`; returns the unsubscribe. */
  onStatusChange(listener: () => void): () => void;
  /**
   * Starts the node now (Settings "Start", 15.12.2). Clears a sign-out. A node without a login
   * goes to `needs_login`; the desktop's sign-in screen opens the URL.
   */
  login(): Promise<TailscaleHostStatus>;
  /** The four sign-out steps of spec 15.12.3, in order. Paired devices are not touched. */
  logout(): Promise<TailscaleHostStatus>;
  /**
   * The host page's "Enable Tailscale" switch (spec 15.12, 2026-12-07). `false` closes the tailnet
   * listener and stops the node but keeps its login, and writes the disabled marker so no launch
   * starts it again. `true` removes the marker and starts the node like `login()`.
   */
  setEnabled(enabled: boolean): Promise<TailscaleHostStatus>;
}

export interface TsnetListenerOptions {
  logger: pino.Logger;
  /** Daemon listen port, reused as the tailnet serve port. 0 when the daemon
   * listens on a non-TCP target (unix socket / named pipe). */
  port: number;
  /** Static direct tailnet host (e.g. `myhost.tailnet.ts.net`) used in serve
   * mode. It is ignored unless `allowExternalServe` is explicitly true. */
  tailnetHost?: string | null;
  /** Explicit compatibility escape hatch for an externally managed serve. */
  allowExternalServe?: boolean;
  /** Whether tailnet dials should use wss (TLS). Defaults to false. */
  useTls?: boolean;
  /** Hands an accepted tailnet socket to the daemon WS server. */
  attachSocket(ws: WebSocketLike, metadata?: ExternalSocketMetadata): Promise<void>;
  /** Path to the tsnet bridge binary. Resolved from
   * `JAGENTDESK_TSNET_BRIDGE_BIN`, the package's built dist, or the source-tree
   * prebuilt binary when omitted. */
  bridgeBinary?: string;
  /** tsnet state directory (Tailscale login/session). Defaults to
   * `$JAGENTDESK_HOME/tailscale` when omitted. */
  stateDir?: string;
  /** JAGENTDESK_TAILSCALE_AUTH_KEY for first-time tailnet joins. */
  authKey?: string;
  /** Desired tailnet hostname. Defaults to the machine hostname in the bridge. */
  hostname?: string;
  /** Local status file consumed by the desktop health monitor. */
  statusFile?: string;
  /**
   * Written by sign-out, removed by sign-in. While it exists an interactive start
   * (`JAGENTDESK_TAILSCALE_INTERACTIVE=1`) does not launch the bridge, so a daemon restart
   * keeps a signed-out host signed out. An auth key still joins (an explicit setup path).
   */
  signedOutMarkerFile?: string;
  /**
   * Written when the "Enable Tailscale" switch is turned off, removed when it is turned on or the
   * host signs in. While it exists no launch starts the bridge: not the desktop's tailnet mode,
   * not an auth key, not a stored login.
   */
  disabledMarkerFile?: string;
  /** Public Ed25519 key used by the desktop renderer for signed tailnet hello. */
  daemonPublicKeyB64?: string;
  /** Injectable process spawner (defaults to `node:child_process.spawn`). */
  spawnBridge?: (binary: string, args: string[], env: NodeJS.ProcessEnv) => ChildProcess;
}

export type TsnetListenerFactory = (options: TsnetListenerOptions) => TsnetListener;

const SERVER_PACKAGE_ROOT = fileURLToPath(new URL("../../", import.meta.url));

function defaultBridgeCandidates(): string[] {
  return [
    process.env.JAGENTDESK_TSNET_BRIDGE_BIN ?? "",
    // In the built server, SERVER_PACKAGE_ROOT is packages/server/dist/server.
    // In source/test runs it is packages/server. Both layouts keep the bridge
    // under a sibling `go/tsnet-bridge` directory.
    // In the published package SERVER_PACKAGE_ROOT resolves to `dist`, while
    // the executable produced by build:tsnet-bridge lives under `dist/server`.
    // Prefer that freshly built binary over the source-tree fallback so a
    // desktop dev run cannot silently execute a stale bridge.
    path.join(SERVER_PACKAGE_ROOT, "server/go/tsnet-bridge/tailnet-bridge"),
    path.join(SERVER_PACKAGE_ROOT, "go/tsnet-bridge/tailnet-bridge"),
    path.join(SERVER_PACKAGE_ROOT, "../go/tsnet-bridge/tailnet-bridge"),
  ].filter((candidate) => candidate.length > 0 && existsSync(candidate));
}

function resolveBridgeBinary(explicit: string | undefined): string | null {
  if (explicit) {
    // An explicit path is honored as-is: spawn failures surface through the
    // child process error event rather than being silently downgraded to
    // serve mode. A missing auto-detected candidate falls through instead.
    return explicit;
  }
  const [found] = defaultBridgeCandidates();
  return found ?? null;
}

function defaultStateDir(jagentdeskHome: string | undefined): string {
  if (process.env.TS_STATE_DIR) {
    return process.env.TS_STATE_DIR;
  }
  return jagentdeskHome ? path.join(jagentdeskHome, "tailscale") : "";
}

/**
 * Default tsnet adapter.
 *
 * Spawns the Go/tsnet bridge and binds a loopback `/ws` ingress that hands
 * sockets to `options.attachSocket`. The direct address is only advertised
 * after the bridge prints `TSNET_READY <dnsName>` on stdout.
 */
export function createTsnetListener(options: TsnetListenerOptions): TsnetListener {
  const logger = options.logger.child({ module: "tsnet-listener" });
  let started = false;
  let stopped = false;
  let child: ChildProcess | null = null;
  let ingressServer: HTTPServer | null = null;
  let ingressWss: WebSocketServer | null = null;
  let readyHost: string | null = null;
  let loginUrl: string | null = null;
  let localProxyPort: number | null = null;
  let tailnetSocks: TailnetSocksProxy | null = null;
  let report: BridgeStateReport | null = null;
  let startingSince: number | null = null;
  let startTimer: ReturnType<typeof setTimeout> | null = null;
  let startTimedOut = false;
  let nodeRemoved = false;
  // Set by login/logout: the runtime answer to "is Tailscale on for this daemon" that the
  // status file reports to the desktop instead of the launch environment.
  let enabledOverride: boolean | null = null;
  let lastStatusKey = "";
  // Sign-out passes through "bridge gone, login still on disk" (stopped); clients see only the end.
  let signingOut = false;
  let logoutWaiter: ((outcome: "logged_out" | "error" | "exit") => void) | null = null;
  const statusListeners = new Set<() => void>();

  function resolveConfiguredLocalProxyPort(): number {
    const raw = process.env.JAGENTDESK_TAILSCALE_PROXY_PORT?.trim() ?? "";
    const parsed = Number.parseInt(raw, 10);
    return Number.isInteger(parsed) && parsed > 0 && parsed <= 65_535 ? parsed : 0;
  }

  const bridgeToken = randomBytes(32).toString("base64url");
  const staticHost = (options.tailnetHost ?? "").trim();
  const allowExternalServe = options.allowExternalServe === true;
  const binary = resolveBridgeBinary(options.bridgeBinary);
  const stateDir = options.stateDir ?? defaultStateDir(undefined);

  function writeStatus(connected: boolean, host: string | null = null): void {
    if (!options.statusFile) return;
    try {
      mkdirSync(path.dirname(options.statusFile), { recursive: true });
      const status: Record<string, unknown> = {
        connected,
        host,
        loginUrl,
        port: connected ? options.port : null,
        tailnetProxyAddress: localProxyPort !== null ? `127.0.0.1:${localProxyPort}` : null,
        daemonPublicKeyB64: options.daemonPublicKeyB64 ?? null,
        updatedAt: Date.now(),
      };
      if (enabledOverride !== null) {
        status.enabled = enabledOverride;
      } else if (process.env.JAGENTDESK_TAILSCALE_ENABLED === "0") {
        status.enabled = false;
      } else if (process.env.JAGENTDESK_TAILSCALE_ENABLED === "1") {
        status.enabled = true;
      }
      writeFileSync(options.statusFile, JSON.stringify(status), "utf8");
    } catch {
      // Health reporting is best effort and must never prevent the daemon from serving.
    }
  }

  function computeStatus(): TailscaleHostStatus {
    return {
      ...deriveTailscaleStatus({
        bridgeRunning: child !== null,
        report,
        startTimedOut,
        storedLogin: child === null ? readStoredTsnetLogin(stateDir) : null,
        nodeRemoved,
        port: options.port > 0 ? options.port : null,
        nowMs: Date.now(),
      }),
      // The switch shows whether the node runs; a crashed bridge reads as off.
      enabled: child !== null,
    };
  }

  /** Tells listeners when anything but the timestamp moved. */
  function publishStatus(): void {
    if (signingOut) return;
    const { checkedAt_ms: _checkedAt, ...rest } = computeStatus();
    const key = JSON.stringify(rest);
    if (key === lastStatusKey) return;
    lastStatusKey = key;
    for (const listener of statusListeners) {
      try {
        listener();
      } catch (error) {
        logger.warn({ err: error }, "tailscale status listener failed");
      }
    }
  }

  function clearStartTimer(): void {
    if (startTimer) clearTimeout(startTimer);
    startTimer = null;
    startingSince = null;
    startTimedOut = false;
  }

  function applyBridgeReport(next: BridgeStateReport): void {
    const previous = report?.backendState ?? null;
    if (previous === "Running" && next.backendState !== "Running") {
      if (next.backendState === "NeedsLogin") {
        // Spec 07.8.5 / 15.12.5: the node was removed in the admin console.
        nodeRemoved = true;
        logger.warn({ code: "tsnet_node_revoked" }, "tsnet node left the tailnet: needs login");
      }
      closeTailnetConnections();
    } else if (next.backendState !== "NeedsLogin") {
      nodeRemoved = false;
    }
    report = next;
    if (next.backendState === "Running" && isSignedOut() && options.signedOutMarkerFile) {
      // Signed in again by some path (an auth key, the desktop's sign-in): the sign-out is over.
      rmSync(options.signedOutMarkerFile, { force: true });
    }
    if (next.backendState === "Starting" || next.backendState === "NoState") {
      if (startingSince === null) {
        startingSince = Date.now();
        startTimer = setTimeout(() => {
          startTimer = null;
          startTimedOut = true;
          logger.warn(
            { code: "tsnet_start_timeout", timeoutMs: TSNET_START_TIMEOUT_MS },
            "tsnet_start_timeout: node stayed starting; reporting stopped",
          );
          publishStatus();
        }, TSNET_START_TIMEOUT_MS);
        startTimer.unref?.();
      }
    } else {
      clearStartTimer();
    }
    publishStatus();
  }

  /** Closes every open tailnet socket with `tailscale_offline_host`; local sockets stay. */
  function closeTailnetConnections(): number {
    if (!ingressWss) return 0;
    let closed = 0;
    for (const socket of ingressWss.clients) {
      socket.close(TAILSCALE_OFFLINE_CLOSE_CODE, TAILSCALE_OFFLINE_REASON);
      closed += 1;
    }
    return closed;
  }

  function extractTailscaleLoginUrl(line: string): string | null {
    const marker = "https://login.tailscale.com/";
    const start = line.indexOf(marker);
    if (start < 0) return null;
    const candidate = line.slice(start).split(/\s+/)[0] ?? "";
    return candidate.replace(/[),.;]+$/, "") || null;
  }

  function recordLoginUrl(url: string): void {
    loginUrl = url;
    writeStatus(false);
    // The URL contains a one-time login token. Persist it for the renderer but
    // never put the token in daemon logs.
    logger.info(
      { port: options.port, loginUrlAvailable: true },
      "tsnet bridge awaiting interactive login",
    );
  }

  /**
   * `TSNET_SOCKS5 <addr> <proxyCred>` → the loopback SOCKS5 proxy. Returns null
   * when the line is malformed; the credential never leaves memory in clear.
   */
  function parseSocksLine(line: string): TailnetSocksProxy | null {
    const rest = line.slice("TSNET_SOCKS5 ".length);
    const lastSpace = rest.lastIndexOf(" ");
    if (lastSpace <= 0) return null;
    const addr = rest.slice(0, lastSpace);
    const password = rest.slice(lastSpace + 1);
    const colon = addr.lastIndexOf(":");
    if (colon <= 0) return null;
    const host = addr.slice(0, colon);
    const port = Number.parseInt(addr.slice(colon + 1), 10);
    if (!host || !Number.isInteger(port) || port <= 0 || port > 65_535 || !password) return null;
    return { host, port, username: "tsnet", password };
  }

  /** Loggable form of a `TSNET_SOCKS5` line: the credential becomes `***`. */
  function redactSocksCredential(line: string): string {
    if (!line.startsWith("TSNET_SOCKS5 ")) return line;
    const lastSpace = line.lastIndexOf(" ");
    if (lastSpace < "TSNET_SOCKS5 ".length) return "TSNET_SOCKS5 ***";
    return `${line.slice(0, lastSpace)} ***`;
  }

  function attachBridgeOutputHandlers(bridgeProcess: ChildProcess): void {
    bridgeProcess.stdout?.on("data", (chunk: Buffer) => {
      for (const line of chunk.toString().split("\n")) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        if (trimmed.startsWith("TSNET_READY ")) {
          const host = trimmed.slice("TSNET_READY ".length).trim();
          readyHost = host || null;
          // A login URL is one-time state. Once the bridge is ready, remove it
          // so a later restart can never reopen an obsolete browser URL.
          loginUrl = null;
          writeStatus(Boolean(readyHost), readyHost);
          continue;
        }
        if (trimmed.startsWith("TSNET_STATE ")) {
          const parsed = parseBridgeStateLine(trimmed);
          if (parsed) applyBridgeReport(parsed);
          continue;
        }
        if (trimmed === "TSNET_LOGGED_OUT") {
          logoutWaiter?.("logged_out");
          continue;
        }
        if (trimmed.startsWith("TSNET_LOGOUT_ERROR ")) {
          logger.warn(
            { message: trimmed.slice("TSNET_LOGOUT_ERROR ".length) },
            "tsnet logout failed; removing the local login anyway",
          );
          logoutWaiter?.("error");
          continue;
        }
        if (trimmed.startsWith("TSNET_SOCKS5 ")) {
          const parsed = parseSocksLine(trimmed);
          if (parsed) {
            tailnetSocks = parsed;
            logger.info(
              { line: redactSocksCredential(trimmed) },
              "tsnet bridge loopback SOCKS5 ready",
            );
          } else {
            logger.warn(
              { line: redactSocksCredential(trimmed) },
              "tsnet bridge SOCKS5 line unparsable",
            );
          }
          continue;
        }
        if (trimmed.startsWith("TSNET_SOCKS5_ERROR ")) {
          const message = trimmed.slice("TSNET_SOCKS5_ERROR ".length).trim();
          logger.warn({ message }, "tsnet bridge loopback SOCKS5 unavailable");
          tailnetSocks = null;
          continue;
        }
        if (trimmed.startsWith("TSNET_ERROR ")) {
          const message = trimmed.slice("TSNET_ERROR ".length).trim();
          logger.error({ message }, "tsnet bridge startup failed");
          readyHost = null;
          loginUrl = null;
          localProxyPort = null;
          tailnetSocks = null;
          writeStatus(false);
          continue;
        }
        const stdoutLoginUrl = extractTailscaleLoginUrl(trimmed);
        if (stdoutLoginUrl) {
          recordLoginUrl(stdoutLoginUrl);
          continue;
        }
        logger.info({ line: trimmed }, "tsnet bridge output");
      }
    });
    bridgeProcess.stderr?.on("data", (chunk: Buffer) => {
      for (const line of chunk.toString().split("\n")) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const stderrLoginUrl = extractTailscaleLoginUrl(trimmed);
        if (stderrLoginUrl) {
          recordLoginUrl(stderrLoginUrl);
        } else {
          logger.debug({ stderr: trimmed }, "tsnet bridge stderr");
        }
      }
    });
    bridgeProcess.on("exit", (code, signal) => {
      logger.warn({ code, signal }, "tsnet bridge exited");
      logoutWaiter?.("exit");
      if (child !== bridgeProcess) return;
      readyHost = null;
      loginUrl = null;
      tailnetSocks = null;
      child = null;
      report = null;
      nodeRemoved = false;
      clearStartTimer();
      closeTailnetConnections();
      writeStatus(false);
      publishStatus();
    });
    bridgeProcess.on("error", (error) => {
      logger.error({ err: error }, "tsnet bridge spawn failed");
      logoutWaiter?.("exit");
      if (child !== bridgeProcess) return;
      readyHost = null;
      loginUrl = null;
      tailnetSocks = null;
      child = null;
      report = null;
      clearStartTimer();
      writeStatus(false);
      publishStatus();
    });
  }

  function shouldStartBridge(): boolean {
    if (options.port <= 0) {
      logger.info("tsnet listener unavailable: daemon has no TCP listen port");
      return false;
    }
    if (isDisabled()) {
      // Wins over the desktop's tailnet mode, an auth key and a stored login: the user turned it off.
      logger.info("tsnet listener: Tailscale is switched off on this host; skipping bridge");
      return false;
    }
    if (process.env.JAGENTDESK_TAILSCALE_ENABLED === "0") {
      logger.info("tsnet listener disabled by the desktop transport mode");
      return false;
    }
    if (options.bridgeBinary && !options.spawnBridge && !existsSync(options.bridgeBinary)) {
      throw new Error("Configured Tailscale bridge does not exist: " + options.bridgeBinary);
    }
    if (!binary) {
      if (!allowExternalServe) {
        throw new Error(
          "Embedded Tailscale bridge is unavailable; build tailnet-bridge or explicitly enable external serve mode",
        );
      }
      // Explicit compatibility mode: an external tailscale process forwards
      // the daemon port. This is never enabled by the packaged app.
      logger.info(
        {
          host: staticHost || null,
          hint: "set JAGENTDESK_TSNET_BRIDGE_BIN or build go/tsnet-bridge to enable the embedded tailnet listener",
        },
        "tsnet listener: no bridge binary; relying on external tailscale serve",
      );
      return false;
    }

    // Only spawn the bridge when the daemon actually wants to join a tailnet:
    // an explicit bridge binary override, a TS auth key, or an existing tsnet
    // state directory. Otherwise the embedded listener would try to join with
    // no credentials and block startup.
    const stateDirExists = stateDir.length > 0 && existsSync(stateDir);
    const signedOut = isSignedOut();
    const tailnetEnabled =
      Boolean(options.authKey) ||
      stateDirExists ||
      (!signedOut &&
        (options.bridgeBinary !== undefined ||
          process.env.JAGENTDESK_TAILSCALE_INTERACTIVE === "1"));
    if (!tailnetEnabled && signedOut) {
      logger.info("tsnet listener: this host was signed out of Tailscale; skipping bridge");
      return false;
    }
    if (!tailnetEnabled) {
      logger.info(
        {
          host: staticHost || null,
          hint: "set JAGENTDESK_TAILSCALE_AUTH_KEY or a tailnet state directory to enable the embedded tailnet listener",
        },
        "tsnet listener: tailnet not enabled; skipping bridge",
      );
      return false;
    }
    return true;
  }

  function isSignedOut(): boolean {
    return Boolean(options.signedOutMarkerFile && existsSync(options.signedOutMarkerFile));
  }

  function isDisabled(): boolean {
    return Boolean(options.disabledMarkerFile && existsSync(options.disabledMarkerFile));
  }

  async function ensureIngress(): Promise<number> {
    if (ingressServer && localProxyPort !== null) return localProxyPort;
    // Local ingress the bridge forwards tailnet TCP to. It performs the HTTP
    // upgrade and WebSocket framing, then hands the socket to the daemon.
    const server = createServer();
    const wss = new WebSocketServer({ server, path: "/ws" });
    wss.on("connection", (ws, request) => {
      const verified = request.headers["x-jagentdesk-bridge"] === bridgeToken;
      const nodeId = verified ? request.headers["x-jagentdesk-node"] : undefined;
      void options.attachSocket(ws as unknown as WebSocketLike, {
        transport: "tailnet",
        ...(typeof nodeId === "string" ? { tailnetNodeId: nodeId } : {}),
        // The bridge stamps its token on every tailnet peer's request. Without it the socket was
        // dialed on this loopback port by a process on this machine: the desktop's own route.
        ...(verified ? {} : { localDial: true }),
      });
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(resolveConfiguredLocalProxyPort(), "127.0.0.1", () => resolve());
    });
    ingressServer = server;
    ingressWss = wss;
    const localPort = (server.address() as AddressInfo).port;
    localProxyPort = localPort;
    // Persist the loopback ingress as soon as it exists. Desktop uses this
    // endpoint to send its own client through the same tailnet-authenticated
    // WebSocket path as mobile, without relying on the OS Tailscale DNS
    // resolver (the embedded tsnet node owns DNS internally).
    writeStatus(false);
    return localPort;
  }

  async function closeIngress(): Promise<void> {
    closeTailnetConnections();
    if (ingressWss) {
      ingressWss.close();
      ingressWss = null;
    }
    if (ingressServer) {
      const server = ingressServer;
      ingressServer = null;
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      });
    }
    localProxyPort = null;
  }

  async function launchBridge(bridgeBinary: string): Promise<void> {
    const localPort = await ensureIngress();
    const args = [
      "--tailnet-port",
      String(options.port),
      "--local-port",
      String(localPort),
      ...(stateDir ? ["--state-dir", stateDir] : []),
      ...(options.hostname ? ["--hostname", options.hostname] : []),
      ...(options.useTls ? ["--tls"] : []),
    ];
    // The default spawner must translate the (binary, args, env) contract into
    // node's spawn(command, args, { env }) shape. Passing the env object as the
    // options argument directly would drop TS_AUTHKEY (it is not a SpawnOptions
    // field), leaving the bridge stuck on interactive login.
    const spawnBridge =
      options.spawnBridge ??
      ((binaryPath, bridgeArgs, bridgeEnv) => spawn(binaryPath, bridgeArgs, { env: bridgeEnv }));
    report = null;
    clearStartTimer();
    const bridgeProcess = spawnBridge(bridgeBinary, args, {
      ...process.env,
      JAGENTDESK_TSNET_INGRESS_TOKEN: bridgeToken,
      // The Go bridge consumes the standard Tailscale variable only inside
      // this child process. JAgentDesk configuration uses its own namespace.
      TS_AUTHKEY: options.authKey ?? process.env.JAGENTDESK_TAILSCALE_AUTH_KEY ?? "",
      TS_STATE_DIR: stateDir,
    });
    child = bridgeProcess;
    attachBridgeOutputHandlers(bridgeProcess);
    publishStatus();
  }

  /** Step 2 of sign-out: tsnet logout through the bridge, then make sure it is gone. */
  async function logoutBridge(): Promise<"logged_out" | "error" | "exit" | "timeout" | "none"> {
    const proc = child;
    if (!proc) return "none";
    type LogoutOutcome = "logged_out" | "error" | "exit" | "timeout";
    let resolveOutcome: (result: LogoutOutcome) => void = () => {};
    const outcomePromise = new Promise<LogoutOutcome>((resolve) => {
      resolveOutcome = resolve;
    });
    let settled = false;
    const settle = (result: LogoutOutcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveOutcome(result);
    };
    const timer = setTimeout(() => settle("timeout"), TSNET_LOGOUT_TIMEOUT_MS);
    timer.unref?.();
    logoutWaiter = settle;
    if (!proc.stdin || proc.stdin.destroyed) {
      settle("exit");
    } else {
      proc.stdin.write("LOGOUT\n", (error) => {
        if (error) settle("exit");
      });
    }
    const outcome = await outcomePromise;
    logoutWaiter = null;
    if (child === proc) {
      child = null;
      proc.kill("SIGTERM");
    }
    readyHost = null;
    loginUrl = null;
    tailnetSocks = null;
    report = null;
    nodeRemoved = false;
    clearStartTimer();
    return outcome;
  }

  /** Spec 15.12.3: the four sign-out steps, in order. devices.json is not touched. */
  async function runLogout(): Promise<TailscaleHostStatus> {
    const closed = closeTailnetConnections();
    await closeIngress();
    readyHost = null;
    logger.info({ step: 1, closedConnections: closed }, "tsnet sign-out: tailnet listener closed");
    const logoutOutcome = await logoutBridge();
    logger.info({ step: 2, outcome: logoutOutcome }, "tsnet sign-out: tsnet logout");
    if (stateDir) rmSync(stateDir, { recursive: true, force: true });
    logger.info({ step: 3 }, "tsnet sign-out: login state removed");
    if (options.signedOutMarkerFile) {
      mkdirSync(path.dirname(options.signedOutMarkerFile), { recursive: true });
      writeFileSync(
        options.signedOutMarkerFile,
        JSON.stringify({ signedOutAt: new Date().toISOString() }),
        "utf8",
      );
    }
    enabledOverride = false;
    writeStatus(false);
    signingOut = false;
    publishStatus();
    logger.info({ step: 4, state: computeStatus().state }, "tsnet sign-out: status broadcast");
    return computeStatus();
  }

  /** Starts the node (Settings "Start", sign-in, the switch turned on). Clears both markers. */
  async function startNode(): Promise<TailscaleHostStatus> {
    if (stopped) throw new TsnetControlError("tsnet_unavailable", "The daemon is stopping.");
    if (child) return computeStatus();
    if (options.port <= 0 || !binary) {
      throw new TsnetControlError(
        "tsnet_unavailable",
        "This daemon cannot run Tailscale: it has no TCP listen port or no tailnet bridge.",
      );
    }
    if (options.signedOutMarkerFile) rmSync(options.signedOutMarkerFile, { force: true });
    if (options.disabledMarkerFile) rmSync(options.disabledMarkerFile, { force: true });
    enabledOverride = true;
    logger.info("tsnet start requested: starting the bridge");
    await launchBridge(binary);
    return computeStatus();
  }

  /**
   * "Enable Tailscale" off: close the tailnet listener and every tailnet socket, stop the bridge.
   * The login stays in the state dir, so the node comes back without a new sign-in.
   */
  async function stopNode(): Promise<TailscaleHostStatus> {
    if (options.disabledMarkerFile) {
      mkdirSync(path.dirname(options.disabledMarkerFile), { recursive: true });
      writeFileSync(
        options.disabledMarkerFile,
        JSON.stringify({ disabledAt: new Date().toISOString() }),
        "utf8",
      );
    }
    const closed = closeTailnetConnections();
    await closeIngress();
    if (child) {
      const proc = child;
      child = null;
      proc.kill("SIGTERM");
    }
    readyHost = null;
    loginUrl = null;
    tailnetSocks = null;
    report = null;
    nodeRemoved = false;
    clearStartTimer();
    enabledOverride = false;
    writeStatus(false);
    publishStatus();
    logger.info(
      { closedConnections: closed, state: computeStatus().state },
      "tsnet switched off: listener closed, node stopped, login kept",
    );
    return computeStatus();
  }

  function currentAddress(): DirectTailnetAddress | null {
    const host = readyHost ?? (allowExternalServe ? staticHost : "");
    if (!host || options.port <= 0) {
      return null;
    }
    return { host, port: options.port, ...(options.useTls ? { useTls: true } : {}) };
  }

  return {
    kind: "tsnet",
    getDirectAddress: () => currentAddress(),
    // READY-with-a-SOCKS-line is the contract: an unparsed or error line leaves
    // the accessor null even when the bridge is otherwise up.
    getTailnetSocks: () => (readyHost !== null && tailnetSocks ? tailnetSocks : null),
    start: async () => {
      if (started || stopped) {
        return;
      }
      started = true;
      writeStatus(false);
      if (!shouldStartBridge()) {
        publishStatus();
        return;
      }
      if (!binary) return;
      await launchBridge(binary);
    },
    stop: async () => {
      if (stopped) {
        return;
      }
      stopped = true;
      started = false;
      readyHost = null;
      loginUrl = null;
      localProxyPort = null;
      tailnetSocks = null;
      writeStatus(false);

      clearStartTimer();
      statusListeners.clear();

      if (child) {
        const proc = child;
        child = null;
        proc.kill("SIGTERM");
      }
      await closeIngress();
    },
    getStatus: () => computeStatus(),
    onStatusChange: (listener) => {
      statusListeners.add(listener);
      return () => statusListeners.delete(listener);
    },
    login: async () => {
      if (stopped) throw new TsnetControlError("tsnet_unavailable", "The daemon is stopping.");
      if (computeStatus().state === "running") {
        throw new TsnetControlError("tsnet_already_running", "Tailscale is already running.");
      }
      return startNode();
    },
    logout: async () => {
      signingOut = true;
      try {
        return await runLogout();
      } finally {
        signingOut = false;
      }
    },
    setEnabled: async (enabled) => {
      if (stopped) throw new TsnetControlError("tsnet_unavailable", "The daemon is stopping.");
      return enabled ? startNode() : stopNode();
    },
  };
}
