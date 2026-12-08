import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test } from "vitest";
import { WebSocket } from "ws";
import type { TailscaleHostStatus } from "@jagentdesk/protocol/host-tsnet";
import {
  DaemonClient as SharedDaemonClient,
  type WebSocketLike,
} from "@jagentdesk/client/internal/daemon-client";
import type { SessionOutboundMessage } from "./messages.js";
import {
  exportDevicePublicKey,
  generateDeviceKeyPair,
  signNonce,
} from "./pairing/device-signature-crypto.js";
import { DaemonClient } from "./test-utils/daemon-client.js";
import {
  createTestJAgentDeskDaemon,
  type TestJAgentDeskDaemon,
} from "./test-utils/jagentdesk-daemon.js";

// Spec 15.12: an isolated daemon with a fake tsnet bridge (never Tailscale), driven through the
// client: server_info.tailscale follows the node, and sign-out broadcasts signed_out.

const FAKE_BRIDGE = fileURLToPath(new URL("./test-utils/fake-tsnet-bridge.mjs", import.meta.url));

// Usage sources and real providers off before the first start (isolation rules).
const ISOLATION_CONFIG = {
  version: 1,
  daemon: { relay: { enabled: false } },
  builtinPlugins: Object.fromEntries(
    [
      "claude",
      "codex",
      "copilot",
      "cursor",
      "grok",
      "kimi",
      "minimax",
      "opencode-go",
      "openrouter-host",
      "zai",
    ].map((id) => [`${id}-usage-source`, { enabled: false }]),
  ),
  usage: { enabled: false },
  agents: {
    resumeOnStartup: false,
    providers: Object.fromEntries(
      ["claude", "codex", "copilot", "opencode", "pi", "omp"].map((id) => [id, { enabled: false }]),
    ),
  },
  features: { dictation: { enabled: false }, voiceMode: { enabled: false } },
};

const ENV_KEYS = [
  "JAGENTDESK_TSNET_BRIDGE_BIN",
  "FAKE_TSNET_STATE_FILE",
  "JAGENTDESK_TAILSCALE_ENABLED",
  "JAGENTDESK_TAILSCALE_INTERACTIVE",
  "JAGENTDESK_TAILSCALE_AUTH_KEY",
  "JAGENTDESK_TAILSCALE_PROXY_PORT",
  "JAGENTDESK_DESKTOP_DEVICE_PUBLIC_KEY",
  "FAKE_TSNET_INFO_FILE",
  "TS_STATE_DIR",
] as const;

let homeRoot: string;
let stateFile: string;
let infoFile: string;
const savedEnv = new Map<string, string | undefined>();
let daemon: TestJAgentDeskDaemon | null = null;
let client: DaemonClient | null = null;

/** A FileStore `tailscaled.state` with one signed-in profile, as tsnet writes it. */
function seedSignedInNode(home: string): void {
  const stateDir = path.join(home, "tailscale");
  mkdirSync(stateDir, { recursive: true });
  const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64");
  writeFileSync(
    path.join(stateDir, "tailscaled.state"),
    JSON.stringify({
      "_current-profile": Buffer.from("a1b2").toString("base64"),
      _profiles: b64({
        a1b2: {
          ID: "a1b2",
          Key: "profile-a1b2",
          NodeID: "nFakeStable1",
          UserProfile: { LoginName: "owner@example.test" },
          NetworkProfile: { DomainName: "example.test" },
        },
      }),
      "profile-a1b2": b64({ Hostname: "workstation" }),
    }),
  );
}

beforeEach(() => {
  for (const key of ENV_KEYS) {
    savedEnv.set(key, process.env[key]);
    delete process.env[key];
  }
  homeRoot = mkdtempSync(path.join(tmpdir(), "tsoff-e2e-"));
  const home = path.join(homeRoot, ".jagentdesk");
  mkdirSync(home, { recursive: true });
  writeFileSync(path.join(home, "config.json"), JSON.stringify(ISOLATION_CONFIG, null, 2));
  seedSignedInNode(home);
  stateFile = path.join(homeRoot, "fake-backend-state");
  writeFileSync(stateFile, "Running");
  process.env.JAGENTDESK_TSNET_BRIDGE_BIN = FAKE_BRIDGE;
  process.env.FAKE_TSNET_STATE_FILE = stateFile;
  infoFile = path.join(homeRoot, "fake-bridge-info.json");
  process.env.FAKE_TSNET_INFO_FILE = infoFile;
});

const extraClients: SharedDaemonClient[] = [];

afterEach(async () => {
  await Promise.all(extraClients.splice(0).map((extra) => extra.close().catch(() => undefined)));
  await client?.close().catch(() => undefined);
  client = null;
  await daemon?.close().catch(() => undefined);
  daemon = null;
  for (const [key, value] of savedEnv) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(homeRoot, { recursive: true, force: true });
});

function tailscaleUpdates(target: DaemonClient): TailscaleHostStatus[] {
  const seen: TailscaleHostStatus[] = [];
  target.subscribeRawMessages((message: SessionOutboundMessage) => {
    if (message.type !== "status") return;
    const payload = message.payload as { status?: string; tailscale?: TailscaleHostStatus };
    if (payload.status === "server_info" && payload.tailscale) seen.push(payload.tailscale);
  });
  return seen;
}

async function waitFor<T>(read: () => T | null | undefined, timeoutMs = 10_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

test("server_info follows the node and sign-out broadcasts signed_out", async () => {
  daemon = await createTestJAgentDeskDaemon({ jagentdeskHomeRoot: homeRoot, cleanup: false });
  client = new DaemonClient({ url: `ws://127.0.0.1:${daemon.port}/ws` });
  const updates = tailscaleUpdates(client);
  await client.connect();

  expect(client.getLastServerInfoMessage()?.features?.tailscaleHost).toBe(true);
  const running = await waitFor(() => updates.find((status) => status.state === "running"));
  expect(running).toMatchObject({
    nodeName: "workstation",
    magicDnsName: "workstation.example-tailnet.ts.net",
    tailnetIps: ["100.64.0.7"],
    account: "owner@example.test",
  });
  expect((await client.getTailscaleHostStatus()).state).toBe("running");

  writeFileSync(stateFile, "NeedsMachineAuth");
  await waitFor(() => updates.find((status) => status.state === "needs_machine_auth"));

  const home = daemon.jagentdeskHome;
  const devicesFile = path.join(home, "paired-devices.json");
  const devicesBefore = existsSync(devicesFile) ? readFileSync(devicesFile) : null;
  const before = updates.length;

  const result = await client.logoutTailscaleHost();

  expect(result.state).toBe("signed_out");
  const broadcast = await waitFor(() =>
    updates.slice(before).find((status) => status.state === "signed_out"),
  );
  expect(broadcast).toEqual({
    state: "signed_out",
    enabled: false,
    checkedAt_ms: expect.any(Number),
  });
  // No intermediate state reaches clients during sign-out.
  expect(updates.slice(before).map((status) => status.state)).toEqual(["signed_out"]);
  expect(existsSync(path.join(home, "tailscale"))).toBe(false);
  expect(existsSync(path.join(home, "tailscale-signed-out.json"))).toBe(true);
  expect(existsSync(devicesFile) ? readFileSync(devicesFile) : null).toEqual(devicesBefore);
  const statusFile = JSON.parse(readFileSync(path.join(home, "tailscale-status.json"), "utf8"));
  expect(statusFile).toMatchObject({ connected: false, enabled: false });
}, 60_000);

test("a restart with an interactive launch stays signed out until sign-in", async () => {
  daemon = await createTestJAgentDeskDaemon({ jagentdeskHomeRoot: homeRoot, cleanup: false });
  client = new DaemonClient({ url: `ws://127.0.0.1:${daemon.port}/ws` });
  const firstUpdates = tailscaleUpdates(client);
  await client.connect();
  await waitFor(() => firstUpdates.find((status) => status.state === "running"));
  await client.logoutTailscaleHost();
  await client.close();
  client = null;
  await daemon.close();

  // The desktop relaunches a tailnet-mode daemon this way.
  process.env.JAGENTDESK_TAILSCALE_ENABLED = "1";
  process.env.JAGENTDESK_TAILSCALE_INTERACTIVE = "1";
  writeFileSync(stateFile, "NeedsLogin");
  daemon = await createTestJAgentDeskDaemon({ jagentdeskHomeRoot: homeRoot, cleanup: false });
  client = new DaemonClient({ url: `ws://127.0.0.1:${daemon.port}/ws` });
  const updates = tailscaleUpdates(client);
  await client.connect();
  expect((await client.getTailscaleHostStatus()).state).toBe("signed_out");
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  expect(updates.every((status) => status.state === "signed_out")).toBe(true);

  // Sign in again: the node starts and asks for a login.
  await client.loginTailscaleHost();
  await waitFor(() => updates.find((status) => status.state === "needs_login"));
  expect(existsSync(path.join(daemon.jagentdeskHome, "tailscale-signed-out.json"))).toBe(false);
}, 60_000);

/** The fake bridge's pid and the daemon's ingress token, or null while no bridge has started. */
function readBridgeInfo(): { pid: number; token: string } | null {
  if (!existsSync(infoFile)) return null;
  return JSON.parse(readFileSync(infoFile, "utf8")) as { pid: number; token: string };
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function readStatusFile(home: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path.join(home, "tailscale-status.json"), "utf8")) as Record<
    string,
    unknown
  >;
}

/**
 * A client of the desktop app: one clientId and one device key on every transport, as
 * `getOrCreateClientId` and the desktop device key give it. `headers` lets a test dial the tailnet
 * ingress the way the bridge forwards a tailnet peer.
 */
function desktopClient(input: {
  url: string;
  clientId: string;
  signing: { devicePublicKeyB64: string; signNonce: (nonce: string) => string };
  headers?: Record<string, string>;
}): SharedDaemonClient {
  const created = new SharedDaemonClient({
    url: input.url,
    clientId: input.clientId,
    expectChallenge: true,
    deviceSigning: input.signing,
    reconnect: { enabled: false },
    webSocketFactory: (url, options) =>
      new WebSocket(url, options?.protocols, {
        headers: { ...options?.headers, ...input.headers },
      }) as unknown as WebSocketLike,
  });
  extraClients.push(created);
  return created;
}

async function rejectionCode(promise: Promise<unknown>): Promise<string | null> {
  try {
    await promise;
    return null;
  } catch (error) {
    return error && typeof error === "object" && "code" in error ? String(error.code) : "no-code";
  }
}

test("the host's own app is local on loopback even when its session began on the tailnet", async () => {
  // The desktop's device key, registered at bootstrap the way the supervisor passes it.
  const key = generateDeviceKeyPair();
  const devicePublicKeyB64 = exportDevicePublicKey(key.publicKey);
  process.env.JAGENTDESK_DESKTOP_DEVICE_PUBLIC_KEY = devicePublicKeyB64;
  const signing = { devicePublicKeyB64, signNonce: (nonce: string) => signNonce(key, nonce) };
  daemon = await createTestJAgentDeskDaemon({ jagentdeskHomeRoot: homeRoot, cleanup: false });
  const home = daemon.jagentdeskHome;
  const bridge = await waitFor(() => readBridgeInfo());
  const proxyAddress = await waitFor(() => {
    const value = existsSync(path.join(home, "tailscale-status.json"))
      ? readStatusFile(home).tailnetProxyAddress
      : null;
    return typeof value === "string" ? value : null;
  });

  // 1. The session starts on a tailnet socket the bridge forwarded (token + node headers).
  const overTailnet = desktopClient({
    url: `ws://${proxyAddress}/ws?paired=1`,
    clientId: "desktop-app",
    signing,
    headers: { "x-jagentdesk-bridge": bridge.token, "x-jagentdesk-node": "nPeer1" },
  });
  await overTailnet.connect();
  await waitFor(() =>
    overTailnet.getLastServerInfoMessage()?.tailscale?.state === "running" ? true : null,
  );
  // 2. The same app, same clientId and key, now on loopback: it resumes that session.
  const overLoopback = desktopClient({
    url: `ws://127.0.0.1:${daemon.port}/ws?paired=1`,
    clientId: "desktop-app",
    signing,
  });
  await overLoopback.connect();

  // A request on the tailnet socket is refused, the same request on loopback runs.
  expect(await rejectionCode(overTailnet.setTailscaleHostEnabled(false))).toBe(
    "local_channel_required",
  );
  expect(await rejectionCode(overTailnet.logoutTailscaleHost())).toBe("local_channel_required");
  expect((await overLoopback.getTailscaleHostStatus()).state).toBe("running");
  // Login passes the local gate and reaches the node (which says it is already running).
  expect(await rejectionCode(overLoopback.loginTailscaleHost())).toBe("tsnet_already_running");

  // 3. The desktop dialing the loopback ingress itself (no bridge token) is local too.
  const overIngress = desktopClient({
    url: `ws://${proxyAddress}/ws?paired=1`,
    clientId: "desktop-app-ingress",
    signing,
  });
  await overIngress.connect();
  expect(await rejectionCode(overIngress.loginTailscaleHost())).toBe("tsnet_already_running");

  const stopped = await overLoopback.setTailscaleHostEnabled(false);
  expect(stopped).toMatchObject({ state: "stopped", enabled: false });
  await waitFor(() => (processAlive(bridge.pid) ? null : true));
}, 60_000);

test("Enable Tailscale off stops the node, keeps the login and survives a desktop relaunch", async () => {
  daemon = await createTestJAgentDeskDaemon({ jagentdeskHomeRoot: homeRoot, cleanup: false });
  const home = daemon.jagentdeskHome;
  client = new DaemonClient({ url: `ws://127.0.0.1:${daemon.port}/ws` });
  const updates = tailscaleUpdates(client);
  await client.connect();
  expect(client.getLastServerInfoMessage()?.features?.tailscaleSwitch).toBe(true);
  const running = await waitFor(() => updates.find((status) => status.state === "running"));
  expect(running.enabled).toBe(true);
  expect((await client.getDaemonStatus()).tailnet).not.toBeNull();
  const bridge = await waitFor(() => readBridgeInfo());

  const before = updates.length;
  const result = await client.setTailscaleHostEnabled(false);

  // Off: stopped with the stored login's rows, bridge gone, no tailnet address anywhere.
  expect(result).toMatchObject({
    state: "stopped",
    enabled: false,
    nodeName: "workstation",
    account: "owner@example.test",
  });
  const broadcast = await waitFor(() =>
    updates.slice(before).find((status) => status.state === "stopped"),
  );
  expect(broadcast.enabled).toBe(false);
  await waitFor(() => (processAlive(bridge.pid) ? null : true));
  expect((await client.getDaemonStatus()).tailnet).toBeNull();
  expect(existsSync(path.join(home, "tailscale", "tailscaled.state"))).toBe(true);
  expect(existsSync(path.join(home, "tailscale-disabled.json"))).toBe(true);
  // What the desktop reads to add its Tailscale connection: nothing to add.
  expect(readStatusFile(home)).toMatchObject({
    connected: false,
    host: null,
    enabled: false,
    tailnetProxyAddress: null,
  });

  await client.close();
  client = null;
  await daemon.close();
  rmSync(infoFile, { force: true });

  // The desktop relaunches a tailnet-mode daemon with Tailscale on; the switch still wins.
  process.env.JAGENTDESK_TAILSCALE_ENABLED = "1";
  process.env.JAGENTDESK_TAILSCALE_INTERACTIVE = "1";
  daemon = await createTestJAgentDeskDaemon({ jagentdeskHomeRoot: homeRoot, cleanup: false });
  client = new DaemonClient({ url: `ws://127.0.0.1:${daemon.port}/ws` });
  const relaunched = tailscaleUpdates(client);
  await client.connect();
  expect(await client.getTailscaleHostStatus()).toMatchObject({ state: "stopped", enabled: false });
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  expect(readBridgeInfo()).toBeNull();
  expect(relaunched.every((status) => status.state === "stopped")).toBe(true);

  // On again: the node starts from the kept login, no sign-in needed.
  const started = await client.setTailscaleHostEnabled(true);
  expect(started.enabled).toBe(true);
  await waitFor(() => relaunched.find((status) => status.state === "running"));
  expect(existsSync(path.join(home, "tailscale-disabled.json"))).toBe(false);
  expect(readBridgeInfo()).not.toBeNull();
}, 90_000);
