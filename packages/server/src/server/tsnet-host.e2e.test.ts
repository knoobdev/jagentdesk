import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test } from "vitest";
import type { TailscaleHostStatus } from "@jagentdesk/protocol/host-tsnet";
import type { SessionOutboundMessage } from "./messages.js";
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
  "TS_STATE_DIR",
] as const;

let homeRoot: string;
let stateFile: string;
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
});

afterEach(async () => {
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
  expect(broadcast).toEqual({ state: "signed_out", checkedAt_ms: expect.any(Number) });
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
