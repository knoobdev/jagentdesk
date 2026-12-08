import { EventEmitter } from "node:events";
import type { ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Writable } from "node:stream";
import { WebSocket } from "ws";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import pino from "pino";
import { createTsnetListener, type TsnetListenerOptions } from "./tsnet-listener.js";
import { deriveTailscaleStatus, readStoredTsnetLogin } from "./tsnet-host-state.js";

// Spec 15.12 / 07.8: what the daemon reports for its embedded Tailscale node, and the four
// sign-out steps. The bridge is a fake child process speaking the bridge's stdout/stdin lines.

interface FakeBridge extends EventEmitter {
  stdout: EventEmitter;
  stderr: EventEmitter;
  stdin: Writable;
  killed: boolean;
  commands: string[];
  kill(signal?: string): boolean;
  say(line: string): void;
  state(report: Record<string, unknown>): void;
  onCommand?: (command: string) => void;
}

function createFakeBridge(): FakeBridge {
  const bridge = new EventEmitter() as FakeBridge;
  bridge.stdout = new EventEmitter();
  bridge.stderr = new EventEmitter();
  bridge.commands = [];
  bridge.stdin = new Writable({
    write(chunk, _encoding, callback) {
      for (const line of chunk.toString().split("\n")) {
        if (!line) continue;
        bridge.commands.push(line);
        bridge.onCommand?.(line);
      }
      callback();
    },
  });
  bridge.killed = false;
  bridge.kill = () => {
    bridge.killed = true;
    setImmediate(() => bridge.emit("exit", 0, "SIGTERM"));
    return true;
  };
  bridge.say = (line) => bridge.stdout.emit("data", Buffer.from(`${line}\n`));
  bridge.state = (report) => bridge.say(`TSNET_STATE ${JSON.stringify(report)}`);
  return bridge;
}

const RUNNING_REPORT = {
  backendState: "Running",
  nodeName: "workstation",
  stableId: "nStable1",
  dnsName: "workstation.example-tailnet.ts.net",
  tailscaleIps: ["100.64.0.7"],
  tailnetName: "owner@example.test",
  magicDnsEnabled: true,
  loginName: "owner@example.test",
  version: "1.106.1",
};

/** A FileStore `tailscaled.state` with one signed-in profile, as tsnet writes it. */
function writeSignedInState(stateDir: string): void {
  mkdirSync(stateDir, { recursive: true });
  const b64 = (value: unknown) =>
    Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64");
  writeFileSync(
    join(stateDir, "tailscaled.state"),
    JSON.stringify({
      _machinekey: b64("privkey:00"),
      "_current-profile": b64("a1b2"),
      _profiles: b64({
        a1b2: {
          ID: "a1b2",
          Name: "owner@example.test",
          Key: "profile-a1b2",
          NodeID: "nStable1",
          UserProfile: { LoginName: "owner@example.test" },
          NetworkProfile: { MagicDNSName: "example-tailnet.ts.net", DomainName: "example.test" },
        },
      }),
      "profile-a1b2": b64({ Hostname: "workstation" }),
    }),
  );
}

let home: string;
const savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "tsoff-home-"));
  for (const key of [
    "JAGENTDESK_TAILSCALE_ENABLED",
    "JAGENTDESK_TAILSCALE_INTERACTIVE",
    "JAGENTDESK_TAILSCALE_PROXY_PORT",
    "JAGENTDESK_TAILSCALE_AUTH_KEY",
    "TS_STATE_DIR",
  ]) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
});

afterEach(() => {
  vi.useRealTimers();
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(home, { recursive: true, force: true });
});

function options(overrides: Partial<TsnetListenerOptions> = {}): TsnetListenerOptions {
  return {
    logger: pino({ level: "silent" }),
    port: 6768,
    bridgeBinary: "/usr/bin/fake-tailnet-bridge",
    stateDir: join(home, "tailscale"),
    statusFile: join(home, "tailscale-status.json"),
    signedOutMarkerFile: join(home, "tailscale-signed-out.json"),
    disabledMarkerFile: join(home, "tailscale-disabled.json"),
    attachSocket: async () => {},
    ...overrides,
  };
}

describe("deriveTailscaleStatus", () => {
  const base = {
    bridgeRunning: true,
    startTimedOut: false,
    storedLogin: null,
    nodeRemoved: false,
    port: 6768,
    nowMs: 1,
  };

  test("maps every bridge state to one of the six wire states", () => {
    const cases: Array<[string, string]> = [
      ["NoState", "starting"],
      ["NeedsLogin", "needs_login"],
      ["Starting", "starting"],
      ["Running", "running"],
      ["NeedsMachineAuth", "needs_machine_auth"],
      ["Stopped", "stopped"],
      ["InUseOtherUser", "stopped"],
    ];
    for (const [backendState, state] of cases) {
      const status = deriveTailscaleStatus({
        ...base,
        report: { ...RUNNING_REPORT, backendState },
      });
      expect(status.state).toBe(state);
    }
  });

  test("has no node values while signed out, signing in or starting", () => {
    for (const backendState of ["NeedsLogin", "Starting"]) {
      const status = deriveTailscaleStatus({
        ...base,
        report: { ...RUNNING_REPORT, backendState },
      });
      expect(status.nodeName).toBeUndefined();
      expect(status.magicDnsName).toBeUndefined();
      expect(status.tailnetIps).toBeUndefined();
      expect(status.account).toBeUndefined();
    }
    const signedOut = deriveTailscaleStatus({ ...base, bridgeRunning: false, report: null });
    expect(signedOut).toEqual({ state: "signed_out", checkedAt_ms: 1 });
  });

  test("running reports the node's name, address, tailnet and account", () => {
    expect(deriveTailscaleStatus({ ...base, report: RUNNING_REPORT })).toEqual({
      state: "running",
      nodeName: "workstation",
      nodeStableId: "nStable1",
      magicDnsName: "workstation.example-tailnet.ts.net",
      magicDnsEnabled: true,
      tailnetName: "owner@example.test",
      tailnetIps: ["100.64.0.7"],
      port: 6768,
      account: "owner@example.test",
      tsnetVersion: "1.106.1",
      checkedAt_ms: 1,
    });
  });

  test("a start past the time limit reports stopped", () => {
    const status = deriveTailscaleStatus({
      ...base,
      startTimedOut: true,
      report: { backendState: "Starting" },
    });
    expect(status.state).toBe("stopped");
  });
});

describe("readStoredTsnetLogin", () => {
  test("reads the signed-in profile without starting tsnet", () => {
    const stateDir = join(home, "tailscale");
    writeSignedInState(stateDir);
    expect(readStoredTsnetLogin(stateDir)).toEqual({
      account: "owner@example.test",
      tailnetName: "example.test",
      nodeStableId: "nStable1",
      nodeName: "workstation",
    });
  });

  test("a node that only began a browser sign-in has no login", () => {
    const stateDir = join(home, "tailscale");
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(
      join(stateDir, "tailscaled.state"),
      JSON.stringify({ _machinekey: Buffer.from("privkey:00").toString("base64") }),
    );
    expect(readStoredTsnetLogin(stateDir)).toBeNull();
    expect(readStoredTsnetLogin(join(home, "missing"))).toBeNull();
  });
});

describe("tsnet listener status", () => {
  test("follows the bridge's state lines and tells listeners about each change", async () => {
    const bridge = createFakeBridge();
    const listener = createTsnetListener(
      options({ spawnBridge: () => bridge as unknown as ChildProcess }),
    );
    const seen: string[] = [];
    listener.onStatusChange(() => seen.push(listener.getStatus().state));
    await listener.start();
    expect(listener.getStatus().state).toBe("starting");

    bridge.state({ backendState: "NeedsLogin" });
    bridge.state({ backendState: "NeedsLogin" });
    bridge.state({ ...RUNNING_REPORT, backendState: "NeedsMachineAuth" });
    bridge.state(RUNNING_REPORT);

    expect(seen).toEqual(["starting", "needs_login", "needs_machine_auth", "running"]);
    expect(listener.getStatus().magicDnsName).toBe("workstation.example-tailnet.ts.net");
    await listener.stop();
  });

  test("a running node that falls back to needs_login was removed from the tailnet", async () => {
    const bridge = createFakeBridge();
    const listener = createTsnetListener(
      options({ spawnBridge: () => bridge as unknown as ChildProcess }),
    );
    await listener.start();
    bridge.state(RUNNING_REPORT);
    bridge.state({ backendState: "NeedsLogin" });
    expect(listener.getStatus()).toMatchObject({ state: "needs_login", nodeRemoved: true });
    await listener.stop();
  });

  test("a node stuck starting for 30 s reports stopped", async () => {
    vi.useFakeTimers();
    const bridge = createFakeBridge();
    const listener = createTsnetListener(
      options({ spawnBridge: () => bridge as unknown as ChildProcess }),
    );
    await listener.start();
    bridge.state({ backendState: "Starting" });
    vi.advanceTimersByTime(29_999);
    expect(listener.getStatus().state).toBe("starting");
    vi.advanceTimersByTime(1);
    expect(listener.getStatus().state).toBe("stopped");
    bridge.state(RUNNING_REPORT);
    expect(listener.getStatus().state).toBe("running");
    vi.useRealTimers();
    await listener.stop();
  });

  test("a signed-in node the desktop turned off reports stopped with its account", async () => {
    process.env.JAGENTDESK_TAILSCALE_ENABLED = "0";
    writeSignedInState(join(home, "tailscale"));
    const spawned: string[] = [];
    const listener = createTsnetListener(
      options({
        spawnBridge: (binary) => {
          spawned.push(binary);
          return createFakeBridge() as unknown as ChildProcess;
        },
      }),
    );
    await listener.start();
    expect(spawned).toEqual([]);
    expect(listener.getStatus()).toMatchObject({
      state: "stopped",
      account: "owner@example.test",
      tailnetName: "example.test",
      nodeName: "workstation",
    });
    await listener.stop();
  });
});

describe("tsnet sign-out", () => {
  test("runs the four steps in order and leaves paired devices alone", async () => {
    const devicesFile = join(home, "devices.json");
    const devicesBytes = JSON.stringify({ devices: [{ deviceId: "dev_1", name: "Phone" }] });
    writeFileSync(devicesFile, devicesBytes);
    writeSignedInState(join(home, "tailscale"));
    const bridge = createFakeBridge();
    const steps: string[] = [];
    let tailnetClose: { code: number; reason: string } | null = null;
    const listener = createTsnetListener(
      options({
        spawnBridge: () => bridge as unknown as ChildProcess,
        attachSocket: async (ws) => {
          ws.on?.("close", () => undefined);
        },
      }),
    );
    bridge.onCommand = (command) => {
      steps.push(`bridge:${command}`);
      // Step 2 runs before the login state is removed.
      steps.push(`stateDirPresentAtLogout:${existsSync(join(home, "tailscale"))}`);
      bridge.say("TSNET_LOGGED_OUT");
      bridge.emit("exit", 0, null);
    };
    await listener.start();
    bridge.state(RUNNING_REPORT);
    bridge.say("TSNET_READY workstation.example-tailnet.ts.net");

    const status = JSON.parse(readFileSync(join(home, "tailscale-status.json"), "utf8"));
    const client = new WebSocket(`ws://${status.tailnetProxyAddress}/ws`);
    await new Promise<void>((resolve, reject) => {
      client.once("open", () => resolve());
      client.once("error", reject);
    });
    const closed = new Promise<void>((resolve) => {
      client.once("close", (code, reason) => {
        tailnetClose = { code, reason: reason.toString() };
        steps.push("tailnet-socket-closed");
        resolve();
      });
    });
    listener.onStatusChange(() => {
      steps.push(
        `broadcast:${listener.getStatus().state}:stateDir=${existsSync(join(home, "tailscale"))}`,
      );
    });

    const result = await listener.logout();
    await closed;

    expect(result.state).toBe("signed_out");
    expect(tailnetClose).toEqual({ code: 4503, reason: "tailscale_offline_host" });
    expect(steps.filter((step) => !step.startsWith("tailnet-socket"))).toEqual([
      "bridge:LOGOUT",
      "stateDirPresentAtLogout:true",
      "broadcast:signed_out:stateDir=false",
    ]);
    expect(existsSync(join(home, "tailscale"))).toBe(false);
    expect(readFileSync(devicesFile, "utf8")).toBe(devicesBytes);
    expect(listener.getDirectAddress()).toBeNull();
    const after = JSON.parse(readFileSync(join(home, "tailscale-status.json"), "utf8"));
    expect(after).toMatchObject({ connected: false, enabled: false });
    await listener.stop();
  });

  test("a waiting-for-approval node can sign out", async () => {
    const bridge = createFakeBridge();
    bridge.onCommand = () => {
      bridge.say("TSNET_LOGGED_OUT");
      bridge.emit("exit", 0, null);
    };
    const listener = createTsnetListener(
      options({ spawnBridge: () => bridge as unknown as ChildProcess }),
    );
    await listener.start();
    bridge.state({ ...RUNNING_REPORT, backendState: "NeedsMachineAuth" });
    expect(listener.getStatus().state).toBe("needs_machine_auth");
    expect((await listener.logout()).state).toBe("signed_out");
    await listener.stop();
  });

  test("a bridge that never answers is stopped and the login is still removed", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const bridge = createFakeBridge();
    const listener = createTsnetListener(
      options({ spawnBridge: () => bridge as unknown as ChildProcess }),
    );
    await listener.start();
    bridge.state(RUNNING_REPORT);
    const pending = listener.logout();
    await vi.advanceTimersByTimeAsync(15_000);
    expect((await pending).state).toBe("signed_out");
    expect(bridge.killed).toBe(true);
    vi.useRealTimers();
    await listener.stop();
  });
});

describe("signed out across a restart", () => {
  test("an interactive start after sign-out does not launch the bridge until sign-in", async () => {
    const first = createFakeBridge();
    first.onCommand = () => {
      first.say("TSNET_LOGGED_OUT");
      first.emit("exit", 0, null);
    };
    const before = createTsnetListener(
      options({ spawnBridge: () => first as unknown as ChildProcess }),
    );
    await before.start();
    first.state(RUNNING_REPORT);
    await before.logout();
    await before.stop();

    // The desktop relaunches the daemon the way a tailnet-mode launch does.
    process.env.JAGENTDESK_TAILSCALE_ENABLED = "1";
    process.env.JAGENTDESK_TAILSCALE_INTERACTIVE = "1";
    const spawned: FakeBridge[] = [];
    // No bridge binary on disk in tests: give the listener one through the env path.
    process.env.JAGENTDESK_TSNET_BRIDGE_BIN = process.execPath;
    try {
      const restarted = createTsnetListener(
        options({
          bridgeBinary: undefined,
          spawnBridge: () => {
            const bridge = createFakeBridge();
            spawned.push(bridge);
            return bridge as unknown as ChildProcess;
          },
        }),
      );
      await restarted.start();
      expect(spawned).toHaveLength(0);
      expect(restarted.getStatus().state).toBe("signed_out");

      // Sign in again ("Start"/"Sign in"): the marker goes and the node starts.
      const status = await restarted.login();
      expect(spawned).toHaveLength(1);
      expect(status.state).toBe("starting");
      expect(existsSync(join(home, "tailscale-signed-out.json"))).toBe(false);
      const file = JSON.parse(readFileSync(join(home, "tailscale-status.json"), "utf8"));
      expect(file.enabled).toBe(true);
      await restarted.stop();
    } finally {
      delete process.env.JAGENTDESK_TSNET_BRIDGE_BIN;
    }
  });

  test("login on a running node is refused with tsnet_already_running", async () => {
    const bridge = createFakeBridge();
    const listener = createTsnetListener(
      options({ spawnBridge: () => bridge as unknown as ChildProcess }),
    );
    await listener.start();
    bridge.state(RUNNING_REPORT);
    await expect(listener.login()).rejects.toMatchObject({ code: "tsnet_already_running" });
    await listener.stop();
  });
});

async function openIngress(headers: Record<string, string> = {}): Promise<WebSocket> {
  const status = JSON.parse(readFileSync(join(home, "tailscale-status.json"), "utf8"));
  const client = new WebSocket(`ws://${status.tailnetProxyAddress}/ws`, { headers });
  await new Promise<void>((resolve, reject) => {
    client.once("open", () => resolve());
    client.once("error", reject);
  });
  return client;
}

describe("Enable Tailscale switch (15.12, 2026-12-07)", () => {
  test("off closes the tailnet, stops the node without a logout and keeps the login", async () => {
    writeSignedInState(join(home, "tailscale"));
    const bridge = createFakeBridge();
    const listener = createTsnetListener(
      options({ spawnBridge: () => bridge as unknown as ChildProcess }),
    );
    await listener.start();
    bridge.state(RUNNING_REPORT);
    bridge.say("TSNET_READY workstation.example-tailnet.ts.net");
    expect(listener.getStatus()).toMatchObject({ state: "running", enabled: true });
    const peer = await openIngress();
    const closed = new Promise<{ code: number; reason: string }>((resolve) => {
      peer.once("close", (code, reason) => resolve({ code, reason: reason.toString() }));
    });
    const broadcasts: string[] = [];
    listener.onStatusChange(() => broadcasts.push(listener.getStatus().state));

    const result = await listener.setEnabled(false);

    expect(result).toMatchObject({
      state: "stopped",
      enabled: false,
      nodeName: "workstation",
      account: "owner@example.test",
    });
    expect(await closed).toEqual({ code: 4503, reason: "tailscale_offline_host" });
    expect(bridge.killed).toBe(true);
    expect(bridge.commands).toEqual([]);
    expect(broadcasts).toEqual(["stopped"]);
    expect(listener.getDirectAddress()).toBeNull();
    expect(existsSync(join(home, "tailscale", "tailscaled.state"))).toBe(true);
    expect(existsSync(join(home, "tailscale-disabled.json"))).toBe(true);
    const file = JSON.parse(readFileSync(join(home, "tailscale-status.json"), "utf8"));
    expect(file).toMatchObject({ connected: false, enabled: false, tailnetProxyAddress: null });
    await listener.stop();
  });

  test("a host switched off stays off on a tailnet-mode launch with an auth key; on starts it", async () => {
    writeSignedInState(join(home, "tailscale"));
    writeFileSync(join(home, "tailscale-disabled.json"), "{}");
    process.env.JAGENTDESK_TAILSCALE_ENABLED = "1";
    process.env.JAGENTDESK_TAILSCALE_INTERACTIVE = "1";
    const spawned: FakeBridge[] = [];
    const listener = createTsnetListener(
      options({
        authKey: "tskey-test-not-real",
        spawnBridge: () => {
          const bridge = createFakeBridge();
          spawned.push(bridge);
          return bridge as unknown as ChildProcess;
        },
      }),
    );
    await listener.start();
    expect(spawned).toHaveLength(0);
    expect(listener.getStatus()).toMatchObject({ state: "stopped", enabled: false });

    const status = await listener.setEnabled(true);
    expect(spawned).toHaveLength(1);
    expect(status).toMatchObject({ state: "starting", enabled: true });
    expect(existsSync(join(home, "tailscale-disabled.json"))).toBe(false);
    // On again while it runs changes nothing.
    await listener.setEnabled(true);
    expect(spawned).toHaveLength(1);
    await listener.stop();
  });

  test("Start and sign-in also turn the switch back on", async () => {
    writeFileSync(join(home, "tailscale-disabled.json"), "{}");
    const listener = createTsnetListener(
      options({ spawnBridge: () => createFakeBridge() as unknown as ChildProcess }),
    );
    await listener.start();
    await listener.login();
    expect(existsSync(join(home, "tailscale-disabled.json"))).toBe(false);
    expect(listener.getStatus().enabled).toBe(true);
    await listener.stop();
  });
});

describe("tailnet ingress", () => {
  test("a dial without the bridge's token is this machine's own; a bridged peer is not", async () => {
    const attached: Array<Record<string, unknown> | undefined> = [];
    let token = "";
    const listener = createTsnetListener(
      options({
        spawnBridge: (_binary, _args, env) => {
          token = env.JAGENTDESK_TSNET_INGRESS_TOKEN ?? "";
          return createFakeBridge() as unknown as ChildProcess;
        },
        attachSocket: async (_ws, metadata) => {
          attached.push(metadata as Record<string, unknown> | undefined);
        },
      }),
    );
    await listener.start();
    expect(token).not.toBe("");
    const own = await openIngress();
    const bridged = await openIngress({
      "x-jagentdesk-bridge": token,
      "x-jagentdesk-node": "nPeer1",
    });
    const forged = await openIngress({ "x-jagentdesk-bridge": "not-the-token" });
    await vi.waitFor(() => expect(attached).toHaveLength(3));
    expect(attached).toEqual([
      { transport: "tailnet", localDial: true },
      { transport: "tailnet", tailnetNodeId: "nPeer1" },
      { transport: "tailnet", localDial: true },
    ]);
    for (const socket of [own, bridged, forged]) socket.close();
    await listener.stop();
  });
});
