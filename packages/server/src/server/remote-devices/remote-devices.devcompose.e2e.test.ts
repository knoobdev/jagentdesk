import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pino from "pino";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { DaemonClient } from "../test-utils/daemon-client.js";
import {
  createTestJAgentDeskDaemon,
  type TestJAgentDeskDaemon,
} from "../test-utils/jagentdesk-daemon.js";
import { SimDeviceAgent } from "./sim/agent.js";

// ADR-0074 acceptance against a simulated device over a real local relay:
//   A45.11 co-control (Take control does not block the agent, one queue, the note, Pause agent)
//   A45.13 the device's agent gets the device context and drives that device (daemon path; the
//          agent is fake-acp-device-agent.mjs as an ACP provider, so the MCP path is the real one)
//   A45.14 Disconnect keeps the device offline without redialing; Reconnect (app or device) ≤ 5 s
// Start packages/relay's `wrangler dev --local --ip 127.0.0.1 --port 8979`, then:
//   JAGENTDESK_REMOTE_DEVICES_RELAY=127.0.0.1:8979 npx vitest run <this file> --maxWorkers=1
// JAGENTDESK_A45_14_HOLD_MS sets how long the disconnected device must stay offline (default 15 s;
// the acceptance run uses 300000). The daemon is isolated (temp home, port 6979, usage sources and
// every real provider off).

const RELAY = process.env.JAGENTDESK_REMOTE_DEVICES_RELAY;
const relay = { endpoint: RELAY ?? "", useTls: false };
const PORT = Number(process.env.JAGENTDESK_REMOTE_DEVICES_PORT ?? 6979);
const HOLD_MS = Number(process.env.JAGENTDESK_A45_14_HOLD_MS ?? 15_000);
const FAKE_ACP = fileURLToPath(new URL("./sim/fake-acp-device-agent.mjs", import.meta.url));
const DEVICE_AGENT_LABEL = "jagentdesk.remote-device.key";
const NOTE = "The user is also controlling this device.";

let root: string;
let daemon: TestJAgentDeskDaemon;
let client: DaemonClient;
const logLines: string[] = [];
const sims: SimDeviceAgent[] = [];
const pushes: { type: string; payload: Record<string, unknown> }[] = [];

async function isolatedHome(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "jad-devcompose-e2e-"));
  const home = path.join(dir, ".jagentdesk");
  await mkdir(home, { recursive: true });
  const usageSources = [
    "claude-usage-source",
    "codex-usage-source",
    "copilot-usage-source",
    "cursor-usage-source",
    "grok-usage-source",
    "kimi-usage-source",
    "minimax-usage-source",
    "omp-usage-source",
    "opencode-go-usage-source",
    "openrouter-host-usage-source",
    "zai-usage-source",
  ];
  await writeFile(
    path.join(home, "config.json"),
    JSON.stringify({
      builtinPlugins: Object.fromEntries(usageSources.map((id) => [id, { enabled: false }])),
      usage: { enabled: false },
      agents: {
        providers: {
          ...Object.fromEntries(
            ["claude", "codex", "copilot", "opencode", "pi", "omp"].map((id) => [
              id,
              { enabled: false },
            ]),
          ),
          devicebot: {
            extends: "acp",
            label: "Device test agent",
            command: [process.execPath, FAKE_ACP],
          },
        },
      },
    }),
  );
  return dir;
}

function logged(fragment: string): boolean {
  return logLines.some((line) => line.includes(fragment));
}

async function until<T>(
  check: () => T | Promise<T>,
  timeoutMs: number,
  what: string,
): Promise<NonNullable<T>> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value as NonNullable<T>;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function callTool(agentId: string, name: string, args: Record<string, unknown>) {
  const mcp = new Client({ name: "devcompose-acceptance", version: "1" });
  await mcp.connect(
    new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${daemon.port}/mcp/agents?callerAgentId=${agentId}`),
    ),
  );
  try {
    const result = (await mcp.callTool({ name, arguments: args }, undefined, {
      timeout: 60_000,
    })) as { content: { type: string; text?: string }[]; isError?: boolean };
    return {
      text: result.content
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("\n"),
      isError: result.isError === true,
    };
  } finally {
    await mcp.close();
  }
}

async function listed(key: string) {
  const list = await client.remoteDevices("remote_devices.list.request", {});
  return list.devices?.find((entry) => entry.key === key);
}

async function pairSim(name: string): Promise<SimDeviceAgent> {
  const begun = await client.remoteDevices("remote_devices.pairing.begin.request", {});
  const offer = begun.offer!;
  const sim = new SimDeviceAgent({
    dataDir: await mkdtemp(path.join(root, "sim-")),
    name,
    policy: { mode: "unattended" },
    reconnectDelayMs: 300,
    log: (line) => logLines.push(JSON.stringify({ sim: line })),
  });
  sims.push(sim);
  const paired = sim.pair(offer.link, async () => true);
  await until(
    () =>
      pushes.find(
        (push) =>
          push.type === "remote_devices.pairing.changed" &&
          (push.payload.offer as { offerId: string; state: string }).offerId === offer.offerId &&
          (push.payload.offer as { state: string }).state === "comparing",
      ),
    20_000,
    "pairing comparing",
  );
  await client.remoteDevices("remote_devices.pairing.approve.request", {
    offerId: offer.offerId,
    accepted: true,
  });
  await paired;
  await sim.waitOnline(20_000);
  return sim;
}

describe.skipIf(!RELAY)("Remote devices co-control, composer agent, Disconnect (ADR-0074)", () => {
  beforeAll(async () => {
    root = await isolatedHome();
    daemon = await createTestJAgentDeskDaemon({
      jagentdeskHomeRoot: root,
      cleanup: false,
      listenPort: PORT,
      relay,
      providerOverrides: {
        devicebot: {
          extends: "acp",
          label: "Device test agent",
          command: [process.execPath, FAKE_ACP],
        },
      },
      logger: pino({ level: "debug" }, { write: (line: string) => logLines.push(line) }),
    });
    await until(() => logged("relay_control_connected"), 30_000, "relay control socket");
    client = new DaemonClient({ url: `ws://127.0.0.1:${daemon.port}/ws`, appVersion: "0.12.7" });
    await client.connect();
    client.subscribeRawMessages((message) => {
      if (message.type.startsWith("remote_devices.")) pushes.push(message as never);
    });
    await until(
      () => client.getLastServerInfoMessage()?.features?.remoteDevicesCoControl === true,
      10_000,
      "remoteDevicesCoControl feature",
    );
  }, 90_000);

  afterAll(async () => {
    for (const sim of sims) await sim.stop();
    if (process.env.JAGENTDESK_REMOTE_DEVICES_LOG)
      await writeFile(process.env.JAGENTDESK_REMOTE_DEVICES_LOG, logLines.join("\n"));
    await client?.close();
    await daemon?.close();
    if (root && process.env.JAGENTDESK_REMOTE_DEVICES_KEEP !== "1")
      await rm(root, { recursive: true, force: true });
  }, 60_000);

  test("A45.11: Take control + agent act together; the note; Pause agent / Resume agent", async () => {
    const sim = await pairSim("Office PC");
    const key = sim.identity!.deviceId;
    const cwd = path.join(root, "workspace-a4511");
    await mkdir(cwd, { recursive: true });
    const agent = await daemon.daemon.agentManager.createAgent(
      { provider: "devicebot", cwd },
      undefined,
      {
        workspaceId: undefined,
        initialTitle: "Office PC agent",
      },
    );
    // Notes focused, so typed text lands in its text area.
    expect((await callTool(agent.id, "device_open", { device: key, app: "Notes" })).isError).toBe(
      false,
    );

    await client.remoteDevices("remote_devices.control.take.request", { key });
    expect(await listed(key)).toMatchObject({ userControl: true, inUseBy: { kind: "agent" } });
    // The person types while the agent clicks and types: every step runs, none is refused.
    const userTyping = (async () => {
      for (const chunk of ["u1 ", "u2 ", "u3 "]) {
        const sent = await client.remoteDevices("remote_devices.input.request", {
          key,
          action: { kind: "type", text: chunk },
        });
        expect(sent.error).toBeNull();
      }
    })();
    const [, click, typed] = await Promise.all([
      userTyping,
      callTool(agent.id, "device_click", { device: key, x: 400, y: 300 }),
      callTool(agent.id, "device_type", { device: key, text: "agent " }),
    ]);
    expect(click.isError).toBe(false);
    expect(typed.isError).toBe(false);
    expect(typed.text).toContain(NOTE);
    for (const part of ["u1 ", "u2 ", "u3 ", "agent "]) expect(sim.screen.text).toContain(part);

    await client.remoteDevices("remote_devices.agent.pause.request", { key });
    expect(await listed(key)).toMatchObject({ agentPaused: true });
    expect(await callTool(agent.id, "device_click", { device: key, x: 10, y: 10 })).toEqual({
      text: "Paused by the user",
      isError: true,
    });
    expect(await callTool(agent.id, "device_screenshot", { device: key })).toMatchObject({
      text: "Paused by the user",
    });
    const userWhilePaused = await client.remoteDevices("remote_devices.input.request", {
      key,
      action: { kind: "type", text: "still-me " },
    });
    expect(userWhilePaused.error).toBeNull();

    await client.remoteDevices("remote_devices.agent.resume.request", { key });
    const resumed = await callTool(agent.id, "device_type", { device: key, text: "back " });
    expect(resumed.isError).toBe(false);
    expect(sim.screen.text).toContain("still-me back ");
    await client.remoteDevices("remote_devices.control.give_back.request", { key });
  }, 120_000);

  test("A45.13: the device's agent gets the device context and opens Chrome on that device", async () => {
    const sim = await pairSim("Studio PC");
    const key = sim.identity!.deviceId;
    const cwd = path.join(root, "workspace-a4513");
    await mkdir(cwd, { recursive: true });
    // What the device page sends on the first message (plugins/remote-devices/client/chat-model.ts):
    // the typed text, and the device context as a hidden text attachment.
    const context = `[Device: "Studio PC" · id ${key} · Windows 11 — use the device_* tools with device "${key}"]`;
    const created = await client.createAgent({
      provider: "devicebot",
      cwd,
      title: "Studio PC agent",
      labels: { [DEVICE_AGENT_LABEL]: key },
      initialPrompt: "open Chrome",
      clientMessageId: "a4513-first",
      attachments: [{ type: "text", mimeType: "text/plain", title: "Device", text: context }],
    });
    await until(() => sim.screen.status === "Opened Chrome", 60_000, "Chrome opened on the sim");
    // The device page and the owner's dialog name the agent by its title.
    expect((await listed(key))?.inUseBy).toMatchObject({
      kind: "agent",
      agentTitle: "Studio PC agent",
    });
    const timeline = await until(
      async () => {
        const page = await client.fetchAgentTimeline(created.id, { limit: 200 });
        const text = JSON.stringify(page);
        return text.includes("Opened Chrome on Studio PC") ? text : null;
      },
      30_000,
      "agent reply",
    );
    expect(timeline).toContain("Device context received");
    // The user's bubble shows only what they typed (ADR-0074 §3).
    expect(userMessageTexts(JSON.parse(timeline))).toEqual(["open Chrome"]);
    expect(timeline).toContain(key);
    expect(timeline).toContain("device_open");
    const activity = await client.remoteDevices("remote_devices.activity.list.request", {
      key,
      agentId: created.id,
    });
    expect(activity.entries?.some((entry) => entry.action === "open")).toBe(true);
  }, 120_000);

  test(
    "A45.14: Disconnect stays offline without redialing; Reconnect from the app or the device ≤ 5 s",
    async () => {
      const sim = await pairSim("Laptop");
      const key = sim.identity!.deviceId;
      const disconnected = await client.remoteDevices("remote_devices.disconnect.request", {
        deviceId: key,
      });
      expect(disconnected.error).toBeNull();
      await until(() => sim.hostDisconnected, 10_000, "host_disconnected on the device");
      expect(sim.hostDisconnected).toMatch(/^Disconnected by .+/);
      expect(await listed(key)).toMatchObject({
        online: false,
        state: "offline",
        disconnectedByHost: true,
      });
      // One redial lands on the parked socket; after that the device does not dial again.
      await new Promise((resolve) => setTimeout(resolve, 3_000));
      const connects = sim.connects;
      await new Promise((resolve) => setTimeout(resolve, HOLD_MS));
      expect(sim.connects).toBe(connects);
      expect(sim.isOnline).toBe(false);
      expect((await listed(key))?.online).toBe(false);
      const agent = await daemon.daemon.agentManager.createAgent(
        { provider: "devicebot", cwd: root },
        undefined,
        { workspaceId: undefined },
      );
      expect((await callTool(agent.id, "device_screenshot", { device: key })).text).toBe(
        "Device offline",
      );

      let started = Date.now();
      await client.remoteDevices("remote_devices.reconnect.request", { deviceId: key });
      await sim.waitOnline(5_000);
      const appReconnectMs = Date.now() - started;
      expect(appReconnectMs).toBeLessThanOrEqual(5_000);
      await until(async () => (await listed(key))?.online, 5_000, "online in the list");
      expect(await listed(key)).toMatchObject({ disconnectedByHost: false, deviceId: key });

      await client.remoteDevices("remote_devices.disconnect.request", { deviceId: key });
      await until(() => sim.hostDisconnected, 10_000, "host_disconnected again");
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      started = Date.now();
      sim.ownerReconnect();
      await sim.waitOnline(5_000);
      const ownerReconnectMs = Date.now() - started;
      expect(ownerReconnectMs).toBeLessThanOrEqual(5_000);
      expect(await listed(key)).toMatchObject({ online: true, disconnectedByHost: false });
      logLines.push(
        JSON.stringify({ a4514: { appReconnectMs, ownerReconnectMs, holdMs: HOLD_MS } }),
      );
      console.log(
        `A45.14 app reconnect ${appReconnectMs} ms, owner reconnect ${ownerReconnectMs} ms`,
      );
    },
    120_000 + HOLD_MS,
  );
});

/** Texts of every `user_message` item in a timeline page, in order. */
function userMessageTexts(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(userMessageTexts);
  if (!value || typeof value !== "object") return [];
  const record = value as Record<string, unknown>;
  if (record.type === "user_message" && typeof record.text === "string") return [record.text];
  return Object.values(record).flatMap(userMessageTexts);
}
