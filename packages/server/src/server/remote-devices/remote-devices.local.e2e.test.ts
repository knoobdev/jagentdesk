import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, mkdtemp, open, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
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
import { SimDeviceAgent, resolveSetupCode, type SimConsentAnswer } from "./sim/agent.js";

// Spec 45 acceptance (A45.2–A45.4, A45.7, A45.9) against simulated device agents over a real local
// relay. Start packages/relay's `wrangler dev --local --ip 127.0.0.1 --port 8973` first, then:
//   JAGENTDESK_REMOTE_DEVICES_RELAY=127.0.0.1:8973 npx vitest run <this file>
// The daemon is isolated (temp home, port 6967, usage sources and real providers off); agents are
// the fake test clients calling tools over the real /mcp/agents path.

const RELAY = process.env.JAGENTDESK_REMOTE_DEVICES_RELAY;
const relay = { endpoint: RELAY ?? "", useTls: false };
const PORT = Number(process.env.JAGENTDESK_REMOTE_DEVICES_PORT ?? 6967);
const FLEET_SCRIPT = fileURLToPath(new URL("./sim/fleet.ts", import.meta.url));
const DEVICES_PER_PROCESS = Number(process.env.JAGENTDESK_REMOTE_DEVICES_PER_PROCESS ?? 5);
const SCALE = Number(process.env.JAGENTDESK_REMOTE_DEVICES_SCALE ?? 50);

let root: string;
let daemon: TestJAgentDeskDaemon;
let client: DaemonClient;
const logLines: string[] = [];
const sims: SimDeviceAgent[] = [];
const pushes: { type: string; payload: Record<string, unknown> }[] = [];

/** A child process hosting simulated devices (sim/fleet.ts), driven over JSON lines. */
class FleetProcess {
  private readonly child: ChildProcess;
  private readonly events: Record<string, unknown>[] = [];
  private readonly waiters = new Set<() => void>();

  constructor(dataRoot: string) {
    this.child = spawn(process.execPath, ["--import", "tsx", FLEET_SCRIPT, dataRoot], {
      stdio: ["pipe", "pipe", "inherit"],
      env: process.env,
    });
    createInterface({ input: this.child.stdout! }).on("line", (line) => {
      try {
        this.events.push(JSON.parse(line) as Record<string, unknown>);
      } catch {
        return;
      }
      for (const wake of this.waiters) wake();
    });
  }

  send(command: Record<string, unknown>): void {
    this.child.stdin!.write(`${JSON.stringify(command)}\n`);
  }

  /** Takes the first unread event of `type` (for `name`). */
  async next(type: string, name?: string): Promise<Record<string, unknown>> {
    const deadline = Date.now() + 60_000;
    for (;;) {
      const index = this.events.findIndex(
        (event) =>
          (event.event === type || event.event === "error") && (!name || event.name === name),
      );
      if (index >= 0) {
        const [event] = this.events.splice(index, 1);
        if (event!.event === "error") throw new Error(`${name}: ${String(event!.message)}`);
        return event!;
      }
      if (Date.now() > deadline) throw new Error(`Fleet event ${type} for ${name} did not arrive`);
      await new Promise<void>((resolve) => {
        this.waiters.add(resolve);
        setTimeout(resolve, 500);
      });
    }
  }

  quit(): void {
    this.send({ cmd: "quit" });
    setTimeout(() => this.child.kill("SIGTERM"), 5_000).unref();
  }
}

/** The `remote_devices.pairing.changed` push of `offerId` in state `comparing`. */
function comparingOffer(offerId: string) {
  return pushes.find(
    (push) =>
      push.type === "remote_devices.pairing.changed" &&
      (push.payload.offer as { offerId: string; state: string }).offerId === offerId &&
      (push.payload.offer as { state: string }).state === "comparing",
  );
}

function relayControlConnects(): number {
  return logLines.filter((line) => line.includes("relay_control_connected")).length;
}

async function listedDevice(key: string) {
  const listed = await client.remoteDevices("remote_devices.list.request", {});
  return listed.devices?.find((entry) => entry.key === key);
}

function logged(fragment: string): boolean {
  return logLines.some((line) => line.includes(fragment));
}

async function isolatedHome(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "jad-devcore-e2e-"));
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
        providers: Object.fromEntries(
          ["claude", "codex", "copilot", "opencode", "pi", "omp"].map((id) => [
            id,
            { enabled: false },
          ]),
        ),
      },
    }),
  );
  return dir;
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

async function withMcp<T>(agentId: string, run: (mcp: Client) => Promise<T>): Promise<T> {
  const mcp = new Client({ name: "remote-devices-acceptance", version: "1" });
  await mcp.connect(
    new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${daemon.port}/mcp/agents?callerAgentId=${agentId}`),
    ),
  );
  try {
    return await run(mcp);
  } finally {
    await mcp.close();
  }
}

interface ToolOutcome {
  text: string;
  images: { data: string; mimeType: string }[];
  isError: boolean;
  ms: number;
}

/** One MCP session per agent, as a real agent keeps (its catalog is built once). */
async function openMcp(agentId: string): Promise<Client> {
  const mcp = new Client({ name: "remote-devices-acceptance", version: "1" });
  await mcp.connect(
    new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${daemon.port}/mcp/agents?callerAgentId=${agentId}`),
    ),
  );
  return mcp;
}

async function timedScreenshot(
  mcp: Client,
  device: string,
): Promise<{ ms: number; isError: boolean }> {
  const started = Date.now();
  const result = (await mcp.callTool(
    { name: "device_screenshot", arguments: { device } },
    undefined,
    {
      timeout: 60_000,
    },
  )) as { isError?: boolean };
  return { ms: Date.now() - started, isError: result.isError === true };
}

async function callTool(
  agentId: string,
  name: string,
  args: Record<string, unknown>,
  timeout = 180_000,
): Promise<ToolOutcome> {
  return withMcp(agentId, async (mcp) => {
    const started = Date.now();
    const result = (await mcp.callTool({ name, arguments: args }, undefined, { timeout })) as {
      content: { type: string; text?: string; data?: string; mimeType?: string }[];
      isError?: boolean;
    };
    return {
      text: result.content
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("\n"),
      images: result.content
        .filter((part) => part.type === "image")
        .map((part) => ({ data: part.data!, mimeType: part.mimeType! })),
      isError: result.isError === true,
      ms: Date.now() - started,
    };
  });
}

async function newAgent(cwd: string) {
  await mkdir(cwd, { recursive: true });
  return daemon.daemon.agentManager.createAgent({ provider: "codex", cwd }, undefined, {});
}

/** Answers the next permission card of `agentId` through the WebSocket, like the app. */
async function answerNextCard(agentId: string, behavior: "allow" | "deny") {
  const card = await until(
    () => {
      const agent = daemon.daemon.agentManager.getAgent(agentId);
      return agent ? [...agent.pendingPermissions.values()][0] : undefined;
    },
    20_000,
    "a permission card",
  );
  await client.respondToPermission(
    agentId,
    card.id,
    behavior === "allow" ? { behavior: "allow" } : { behavior: "deny", message: "Denied" },
  );
  return card;
}

async function pairSim(params: {
  name: string;
  mode?: "ask" | "unattended";
  consent?: (request: unknown) => Promise<SimConsentAnswer> | SimConsentAnswer;
  viaSetupCode?: boolean;
}): Promise<SimDeviceAgent> {
  const begun = await client.remoteDevices("remote_devices.pairing.begin.request", {});
  expect(begun.error).toBeNull();
  const offer = begun.offer!;
  let link = offer.link;
  if (params.viaSetupCode) {
    expect(offer.setupCode).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    link = await resolveSetupCode(relay, offer.setupCode!);
    expect(link).toBe(offer.link);
  }
  const dataDir = await mkdtemp(path.join(root, "sim-"));
  const sim = new SimDeviceAgent({
    dataDir,
    name: params.name,
    policy: { mode: params.mode ?? "unattended" },
    consent: params.consent as never,
    reconnectDelayMs: 300,
    log: (line) => logLines.push(JSON.stringify({ sim: line })),
  });
  sims.push(sim);
  let deviceCode = "";
  const paired = sim.pair(link, async (code) => {
    deviceCode = code;
    return true;
  });
  // The app sees the same 6 digits and approves.
  const comparing = await until(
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
  const appCode = (comparing.payload.offer as { code: string }).code;
  await until(() => deviceCode, 10_000, "device code");
  expect(appCode).toMatch(/^\d{6}$/);
  expect(appCode).toBe(deviceCode);
  const approved = await client.remoteDevices("remote_devices.pairing.approve.request", {
    offerId: offer.offerId,
    accepted: true,
  });
  expect(approved.error).toBeNull();
  await paired;
  await sim.waitOnline(20_000);
  return sim;
}

function sha256(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(file)
      .on("data", (chunk) => hash.update(chunk))
      .on("end", () => resolve(hash.digest("hex")))
      .on("error", reject);
  });
}

describe.skipIf(!RELAY)("Remote devices acceptance (local relay + simulated devices)", () => {
  beforeAll(async () => {
    root = await isolatedHome();
    daemon = await createTestJAgentDeskDaemon({
      jagentdeskHomeRoot: root,
      cleanup: false,
      listenPort: PORT,
      relay,
      logger: pino({ level: "debug" }, { write: (line: string) => logLines.push(line) }),
    });
    await until(() => logged("relay_control_connected"), 30_000, "relay control socket");
    client = new DaemonClient({ url: `ws://127.0.0.1:${daemon.port}/ws`, appVersion: "0.12.5" });
    await client.connect();
    client.subscribeRawMessages((message) => {
      if (message.type.startsWith("remote_devices.")) pushes.push(message as never);
    });
    await until(
      () => client.getLastServerInfoMessage()?.features?.remoteDevices === true,
      10_000,
      "remoteDevices feature",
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

  test("A45.2: screenshot → ui tree → click → type → save → file_pull matches", async () => {
    const consents: unknown[] = [];
    const sim = await pairSim({
      name: "Office PC",
      mode: "ask",
      viaSetupCode: true,
      consent: (request) => {
        consents.push(request);
        return { granted: true };
      },
    });
    const workspace = path.join(root, "workspace-a452");
    const agent = await newAgent(workspace);
    const listed = await callTool(agent.id, "device_list", {});
    expect(listed.isError).toBe(false);
    const deviceId = sim.identity!.deviceId;
    expect(listed.text).toContain(deviceId);

    const shot = await callTool(agent.id, "device_screenshot", { device: "Office PC" });
    expect(shot.isError, shot.text).toBe(false);
    expect(consents).toHaveLength(1); // "Ask me each time": the first tool waited for the owner.
    expect(shot.images[0]?.mimeType).toBe("image/jpeg");
    const jpeg = Buffer.from(shot.images[0]!.data, "base64");
    expect(jpeg.subarray(0, 2).toString("hex")).toBe("ffd8");
    expect(shot.text).toContain("1280×720");

    const tree = await callTool(agent.id, "device_ui_tree", {
      device: deviceId,
      filter: "Note text",
    });
    const box = /\[(\d+),(\d+) (\d+)×(\d+)\]/.exec(tree.text);
    expect(box, tree.text).not.toBeNull();
    const [x, y, w, h] = box!.slice(1).map(Number) as [number, number, number, number];
    const click = await callTool(agent.id, "device_click", {
      device: deviceId,
      x: x + w / 2,
      y: y + h / 2,
    });
    expect(click.isError, click.text).toBe(false);
    expect(sim.screen.focused).toBe(true);

    const line = `Remote line ${randomBytes(4).toString("hex")}`;
    expect(
      (await callTool(agent.id, "device_type", { device: deviceId, text: line })).isError,
    ).toBe(false);
    const saved = await callTool(agent.id, "device_key", {
      device: deviceId,
      keys: "ctrl+s",
      // oxlint-disable-next-line unicorn/no-thenable -- the `then` tool argument of spec 45.3
      then: "screenshot",
    });
    expect(saved.isError, saved.text).toBe(false);
    expect(saved.images).toHaveLength(1);

    const pulled = await callTool(agent.id, "device_file_pull", {
      device: deviceId,
      from: sim.screen.savePath,
      to: "pulled/notes.txt",
    });
    expect(pulled.isError, pulled.text).toBe(false);
    expect(await readFile(path.join(workspace, "pulled", "notes.txt"), "utf8")).toBe(line);
    expect(await readFile(sim.screen.savePath, "utf8")).toBe(line);
  }, 120_000);

  test("A45.4: owner declines → no screenshot sent; Stop mid-session → refused in ≤ 1 s", async () => {
    const decliner = await pairSim({
      name: "Declines",
      mode: "ask",
      consent: () => ({ granted: false }),
    });
    const agent = await newAgent(path.join(root, "workspace-a454"));
    const declined = await callTool(agent.id, "device_screenshot", {
      device: decliner.identity!.deviceId,
    });
    expect(declined.isError).toBe(true);
    expect(declined.text).toBe("The device owner declined");
    expect(decliner.served).not.toContain("device.screenshot.request");

    const stopper = await pairSim({
      name: "Stopper",
      mode: "ask",
      consent: () => ({ granted: true }),
    });
    const id = stopper.identity!.deviceId;
    expect((await callTool(agent.id, "device_screenshot", { device: id })).isError).toBe(false);
    // A long wait is in flight when the owner presses Stop.
    const waiting = callTool(agent.id, "device_wait_for", {
      device: id,
      text: "never appears",
      timeout_s: 60,
    });
    await until(
      () => stopper.served.includes("device.wait_for.request"),
      10_000,
      "wait_for on the device",
    );
    const stopAt = Date.now();
    stopper.ownerStop();
    const interrupted = await waiting;
    const interruptMs = Date.now() - stopAt;
    expect(interrupted.isError).toBe(true);
    expect(interrupted.text).toBe("The device owner stopped control");
    expect(interruptMs).toBeLessThanOrEqual(1_000);
    const next = await callTool(agent.id, "device_screenshot", { device: id });
    expect(next.isError).toBe(true);
    expect(next.text).toBe("The device owner stopped control");
    expect(next.ms).toBeLessThanOrEqual(1_000);
    console.log(
      `A45.4 stop: in-flight refused after ${interruptMs} ms, next call refused in ${next.ms} ms`,
    );
  }, 120_000);

  test("sensitive label: clicking Pay now raises the permission card; deny keeps it unpressed", async () => {
    const sim = await pairSim({ name: "Payments" });
    const agent = await newAgent(path.join(root, "workspace-sensitive"));
    const id = sim.identity!.deviceId;
    const tree = await callTool(agent.id, "device_ui_tree", { device: id, filter: "Pay now" });
    const [x, y, w, h] = /\[(\d+),(\d+) (\d+)×(\d+)\]/.exec(tree.text)!.slice(1).map(Number) as [
      number,
      number,
      number,
      number,
    ];
    const denied = callTool(agent.id, "device_click", { device: id, x: x + w / 2, y: y + h / 2 });
    const card = await answerNextCard(agent.id, "deny");
    expect(JSON.stringify(card)).toContain("Pay now");
    expect((await denied).text).toBe("The user declined");
    expect(sim.screen.paid).toBe(0);
    const allowed = callTool(agent.id, "device_tap_element", { device: id, text: "Pay now" });
    await Promise.race([
      answerNextCard(agent.id, "allow"),
      allowed.then((result) => {
        throw new Error(`device_tap_element returned before a card: ${result.text}`);
      }),
    ]);
    expect((await allowed).isError).toBe(false);
    expect(sim.screen.paid).toBe(1);
  }, 60_000);

  test("live view keeps streaming across the person's first input (session upgrade)", async () => {
    const sim = await pairSim({ name: "Live box" });
    const key = sim.identity!.deviceId;
    const frames = () =>
      pushes.filter((push) => push.type === "remote_devices.live.frame" && push.payload.key === key)
        .length;
    const started = await client.remoteDevices("remote_devices.live.start.request", {
      key,
      maxFps: 4,
    });
    expect(started.error).toBeNull();
    await until(() => frames() > 0, 10_000, "first live frame");

    // The first input upgrades the session (screen → screen,input); the device ends the old
    // session's stream.
    const input = await client.remoteDevices("remote_devices.input.request", {
      key,
      action: {
        kind: "click",
        x: sim.screen.textArea.x + 5,
        y: sim.screen.textArea.y + 5,
        button: "left",
        count: 1,
      },
    });
    expect(input.error).toBeNull();
    const audit = (
      await readFile(path.join(daemon.jagentdeskHome, "remote-devices", "audit.jsonl"), "utf8")
    )
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { device_id: string; action: string; detail?: string });
    const mine = audit.filter((entry) => entry.device_id === key);
    expect(mine.some((e) => e.action === "session_ended" && e.detail === "superseded")).toBe(true);
    expect(mine.some((e) => e.action === "session_granted" && e.detail === "screen,input")).toBe(
      true,
    );

    // Frames keep coming on the upgraded session without the app restarting the stream.
    const afterUpgrade = frames();
    sim.screen.apply({ kind: "type", text: "still live" });
    await until(() => frames() > afterUpgrade + 1, 8_000, "live frames after the upgrade");
    await client.remoteDevices("remote_devices.live.stop.request", { key });
  }, 60_000);

  test("ADR-0074 §4: live view resumes by itself after the device reconnects, without a new consent", async () => {
    let asked = 0;
    const sim = await pairSim({
      name: "Resume box",
      mode: "ask",
      consent: () => {
        asked += 1;
        return { granted: true };
      },
    });
    const key = sim.identity!.deviceId;
    const frames = () =>
      pushes.filter((push) => push.type === "remote_devices.live.frame" && push.payload.key === key)
        .length;
    const started = await client.remoteDevices("remote_devices.live.start.request", {
      key,
      maxFps: 4,
    });
    expect(started.error).toBeNull();
    await until(() => frames() > 0, 10_000, "first live frame");
    expect(asked).toBe(1);

    sim.dropConnection();
    await until(() => !sim.isOnline, 5_000, "the device dropped");
    const beforeDrop = frames();
    const droppedAt = Date.now();
    // Nobody calls live.start again: the daemon restarts the stream once the device is back.
    await until(() => frames() > beforeDrop + 1, 10_000, "live frames after the reconnect");
    const resumedMs = Date.now() - droppedAt;
    expect(asked).toBe(1);
    expect(logLines.some((line) => line.includes("remote_device_live_resumed"))).toBe(true);
    const offline = logLines.find(
      (line) => line.includes('"remote_device_offline"') && line.includes(key),
    );
    expect(offline).toContain('"reason"');
    console.log(`ADR-0074 §4 live view back ${resumedMs} ms after the drop, consent asked once`);
    await client.remoteDevices("remote_devices.live.stop.request", { key });
  }, 60_000);

  test("an iOS host child due for re-signing is online and usable", async () => {
    const host = await pairSim({ name: "iOS host" });
    const deviceId = host.identity!.deviceId;
    host.update({
      capabilities: [
        "screen",
        "live",
        "input",
        "a11y_tree",
        "open",
        "wait_for",
        "shell",
        "files",
        "ios_host",
      ],
      children: [
        {
          childId: "ipad-test",
          name: "Test iPad",
          platform: "ios",
          formFactor: "tablet",
          osVersion: "18.1",
          state: "resign_due",
          resignDueInDays: 3,
          screen: { width: 1640, height: 2360 },
          capabilities: ["screen", "touch", "a11y_tree", "buttons", "open", "wait_for"],
        },
        {
          childId: "iphone-locked",
          name: "Locked iPhone",
          platform: "ios",
          formFactor: "phone",
          osVersion: "18.1",
          state: "passcode_needed",
          screen: { width: 1179, height: 2556 },
          capabilities: ["screen", "touch"],
        },
        {
          // Agents after v0.12.7 send WDA-not-signed as unavailable + stateDetail (old daemons drop it).
          childId: "iphone-unsigned",
          name: "Unsigned iPhone",
          platform: "ios",
          formFactor: "phone",
          osVersion: "18.5",
          model: "iPhone14,5",
          state: "unavailable",
          stateDetail: "signing_needed",
          capabilities: ["screen", "touch"],
        },
      ],
    });
    const child = await until(
      () => listedDevice(`${deviceId}/ipad-test`),
      10_000,
      "the iPad child",
    );
    expect(child).toMatchObject({
      online: true,
      state: "online",
      childState: "resign_due",
      resignDueInDays: 3,
    });
    const listed = await client.remoteDevices("remote_devices.list.request", {});
    expect(
      listed.devices?.find((entry) => entry.key === `${deviceId}/iphone-locked`),
    ).toMatchObject({ online: false, childState: "passcode_needed" });
    expect(
      listed.devices?.find((entry) => entry.key === `${deviceId}/iphone-unsigned`),
    ).toMatchObject({ online: false, childState: "signing_needed" });
  }, 60_000);

  test("A45.3: 200 MB push with 2 forced disconnects resumes and matches; download likewise", async () => {
    const sim = await pairSim({ name: "Big files" });
    const id = sim.identity!.deviceId;
    const workspace = path.join(root, "workspace-a453");
    const agent = await newAgent(workspace);
    const source = path.join(workspace, "big.bin");
    const handle = await open(source, "w");
    for (let i = 0; i < 200; i++) await handle.write(randomBytes(1024 * 1024));
    await handle.close();
    const expected = await sha256(source);
    const target = path.join(sim.filesRoot, "big.bin");

    const progress = (direction: string) =>
      pushes
        .toReversed()
        .find(
          (push) =>
            push.type === "remote_devices.transfer.changed" &&
            (push.payload.transfer as { direction: string }).direction === direction,
        )?.payload.transfer as { bytesDone: number; state: string; resumes: number } | undefined;
    const drops = async (direction: string) => {
      await until(() => (progress(direction)?.bytesDone ?? 0) > 60 * 1024 * 1024, 120_000, "60 MB");
      sim.dropConnection();
      await until(
        () => (progress(direction)?.bytesDone ?? 0) > 130 * 1024 * 1024,
        180_000,
        "130 MB",
      );
      sim.dropConnection();
    };

    const started = Date.now();
    const push = callTool(
      agent.id,
      "device_file_push",
      { device: id, from: "big.bin", to: target },
      600_000,
    );
    await answerNextCard(agent.id, "allow");
    await drops("push");
    const pushed = await push;
    expect(pushed.isError, pushed.text).toBe(false);
    expect(JSON.parse(pushed.text)).toMatchObject({ bytes: 200 * 1024 * 1024, resumes: 2 });
    expect(await sha256(target)).toBe(expected);
    console.log(`A45.3 push 200 MB with 2 drops: ${Date.now() - started} ms`);

    // The Files tab download goes through the same engine.
    const downloadStarted = Date.now();
    const download = await client.remoteDevices("remote_devices.files.download.request", {
      key: id,
      remotePath: target,
    });
    expect(download.error).toBeNull();
    await drops("pull");
    const done = await until(
      () => {
        const view = progress("pull");
        return view && (view.state === "done" || view.state === "failed") ? view : null;
      },
      300_000,
      "download done",
    );
    expect(done).toMatchObject({ state: "done", resumes: 2 });
    expect(await sha256(download.transfer!.localPath)).toBe(expected);
    console.log(`A45.3 download 200 MB with 2 drops: ${Date.now() - downloadStarted} ms`);
  }, 900_000);

  test(`A45.7: ${SCALE} simulated devices, p95 screenshot ≤ 2 s, lease contention`, async () => {
    // Devices run in their own processes (DEVICES_PER_PROCESS each) so their screen encoding does not share
    // the daemon's event loop, as on real hardware.
    // Earlier tests force disconnects (A45.3); only this fleet's lines count.
    const firstLogLine = logLines.length;
    const processes = Array.from(
      { length: Math.ceil(SCALE / DEVICES_PER_PROCESS) },
      () => new FleetProcess(root),
    );
    const fleet: { name: string; deviceId: string; process: FleetProcess }[] = [];
    try {
      for (let i = 0; i < SCALE; i++) {
        const name = `Fleet ${String(i).padStart(2, "0")}`;
        const owner = processes[i % processes.length]!;
        const begun = await client.remoteDevices("remote_devices.pairing.begin.request", {});
        const offer = begun.offer!;
        owner.send({ cmd: "pair", name, link: offer.link });
        const deviceCode = (await owner.next("code", name)).code as string;
        const comparing = await until(
          () => comparingOffer(offer.offerId),
          20_000,
          `pairing ${name}`,
        );
        expect((comparing.payload.offer as { code: string }).code).toBe(deviceCode);
        await client.remoteDevices("remote_devices.pairing.approve.request", {
          offerId: offer.offerId,
          accepted: true,
        });
        const online = await owner.next("online", name);
        fleet.push({ name, deviceId: online.deviceId as string, process: owner });
      }
      const agents = await Promise.all(
        fleet.map((_, i) => newAgent(path.join(root, `fleet-agent-${i}`))),
      );
      const sessions: Client[] = [];
      for (const agent of agents) sessions.push(await openMcp(agent.id));
      const latencies: number[] = [];
      // Round 0 warms up (MCP session, consent, lease); rounds 1-3 are measured.
      for (let round = 0; round < 4; round++) {
        const shots = await Promise.all(
          fleet.map(async (device, i) => {
            // Change the screen first so every screenshot is freshly encoded.
            device.process.send({ cmd: "touch", name: device.name, text: `round ${round} ` });
            await device.process.next("touched", device.name);
            return timedScreenshot(sessions[i]!, device.deviceId);
          }),
        );
        expect(shots.filter((shot) => shot.isError)).toEqual([]);
        if (round > 0) latencies.push(...shots.map((shot) => shot.ms));
      }
      await Promise.all(sessions.map((mcp) => mcp.close()));
      latencies.sort((x, y) => x - y);
      const p95 = latencies[Math.ceil(latencies.length * 0.95) - 1]!;
      const summary = `A45.7 ${latencies.length} screenshots from ${SCALE} devices: p50 ${latencies[Math.floor(latencies.length / 2)]} ms, p95 ${p95} ms, max ${latencies.at(-1)} ms`;
      console.log(summary);
      if (process.env.JAGENTDESK_REMOTE_DEVICES_METRICS)
        await writeFile(process.env.JAGENTDESK_REMOTE_DEVICES_METRICS, `${summary}\n`, {
          flag: "a",
        });
      // The relay dropped nobody: no device went offline during the run.
      expect(
        logLines.slice(firstLogLine).filter((line) => line.includes("remote_device_offline")),
      ).toEqual([]);
      for (const owner of processes) {
        owner.send({ cmd: "status" });
        const status = await owner.next("status");
        expect(Object.values(status.online as Record<string, boolean>).every(Boolean)).toBe(true);
      }

      // Two agents contend for one device: the holder keeps it, the others are told who has it.
      const contested = fleet[0]!.deviceId;
      const [first, second] = await Promise.all([
        callTool(agents[1]!.id, "device_screenshot", { device: contested }),
        callTool(agents[2]!.id, "device_screenshot", { device: contested }),
      ]);
      // agents[0] still holds fleet[0] from the rounds above (the lease lasts 2 idle minutes).
      expect([first, second].every((outcome) => outcome.text.startsWith("Device in use by"))).toBe(
        true,
      );
      await callTool(agents[0]!.id, "device_release", { device: contested });
      const [a, b] = await Promise.all([
        callTool(agents[1]!.id, "device_screenshot", { device: contested }),
        callTool(agents[2]!.id, "device_screenshot", { device: contested }),
      ]);
      expect([a, b].filter((outcome) => !outcome.isError)).toHaveLength(1);
      expect([a, b].filter((outcome) => outcome.text.startsWith("Device in use by"))).toHaveLength(
        1,
      );
      // Last, so a slow host still reports the checks above.
      expect(p95).toBeLessThanOrEqual(2_000);
    } finally {
      for (const owner of processes) owner.quit();
    }
  }, 900_000);

  test("A45.8: remote_run on a paired desktop device (no SSH): background job, log, pull result", async () => {
    const sim = await pairSim({ name: "Build box" });
    const workspace = path.join(root, "workspace-a458");
    await mkdir(path.join(workspace, "src"), { recursive: true });
    await writeFile(path.join(workspace, "src", "data.txt"), "payload-from-workspace\n");
    await writeFile(path.join(workspace, ".env"), "SECRET=never-sent\n");
    const agent = await newAgent(workspace);
    const serverId = `device:${sim.identity!.deviceId}`;
    const targets = await callTool(agent.id, "remote_targets", {});
    expect(targets.isError, targets.text).toBe(false);
    expect(targets.text).toContain(serverId);

    const run = callTool(agent.id, "remote_run", {
      serverId,
      command: "cat src/data.txt; ls -a; sleep 2; echo built > result.txt; echo finished",
      waitMs: 0,
    });
    const card = await answerNextCard(agent.id, "allow");
    expect(JSON.stringify(card)).toContain("Build box");
    const started = JSON.parse((await run).text) as { job: { id: string; status: string } };
    expect(["syncing", "running"]).toContain(started.job.status);
    const waited = await callTool(agent.id, "remote_job_wait", {
      jobId: started.job.id,
      waitMs: 60_000,
    });
    const result = JSON.parse(waited.text) as {
      job: {
        status: string;
        exitCode: number;
        sync: { filesUploaded: number; excludedSecrets: string[] };
      };
      output: string;
    };
    expect(result.job).toMatchObject({ status: "succeeded", exitCode: 0 });
    expect(result.job.sync.excludedSecrets).toContain(".env");
    expect(result.output).toContain("payload-from-workspace");
    expect(result.output).toContain("finished");
    expect(result.output).not.toContain(".env");
    const log = JSON.parse(
      (await callTool(agent.id, "remote_job_output", { jobId: started.job.id })).text,
    ) as {
      chunk: string;
      complete: boolean;
    };
    expect(log.complete).toBe(true);
    expect(log.chunk).toContain("finished");

    const remoteResult = path.join(
      sim.filesRoot,
      ".jagentdesk-jobs",
      started.job.id,
      "src",
      "result.txt",
    );
    const pulled = await callTool(agent.id, "device_file_pull", {
      device: sim.identity!.deviceId,
      from: remoteResult,
      to: "result.txt",
    });
    expect(pulled.isError, pulled.text).toBe(false);
    expect(await readFile(path.join(workspace, "result.txt"), "utf8")).toBe("built\n");
  }, 180_000);

  test("A45.9: daemon and device audit lines exist; no screenshot or file content in logs", async () => {
    const home = daemon.jagentdeskHome;
    const auditText = await readFile(path.join(home, "remote-devices", "audit.jsonl"), "utf8");
    const audit = auditText
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { action: string; ts_ms: number });
    for (const action of [
      "paired",
      "online",
      "session_granted",
      "session_refused",
      "screenshot",
      "input.click",
      "input.type",
      "input.key",
      "file_pull",
      "file_push",
      "owner_stop",
      "sensitive_action",
    ])
      expect(
        audit.some((entry) => entry.action === action),
        action,
      ).toBe(true);
    expect(audit.every((entry) => Number.isInteger(entry.ts_ms))).toBe(true);
    expect(sims.every((sim) => sim.auditLines.length > 0)).toBe(true);

    const typed = await readFile(sims[0]!.screen.savePath, "utf8");
    const haystacks = [logLines.join("\n"), auditText];
    for (const sim of sims.slice(0, 3)) {
      const dir = path.dirname(sim.filesRoot);
      haystacks.push(await readFile(path.join(dir, "audit.jsonl"), "utf8").catch(() => ""));
    }
    for (const text of haystacks) {
      expect(text).not.toContain(typed);
      expect(text).not.toContain("/9j/"); // base64 JPEG
      expect(text).not.toContain("JFIF");
    }
    const files = await readdir(path.join(home, "remote-devices"));
    expect(files.filter((name) => /\.(jpe?g|png)$/i.test(name))).toEqual([]);
  });
  // Last: it restarts the shared daemon.
  test("a device job survives a daemon restart and finishes; job cards read it", async () => {
    const sim = await pairSim({ name: "Restart box" });
    const workspace = path.join(root, "workspace-restart");
    const agent = await newAgent(workspace);
    const run = callTool(agent.id, "remote_run", {
      serverId: `device:${sim.identity!.deviceId}`,
      command: "echo before-restart; sleep 8; echo after-restart",
      sendCode: false,
      waitMs: 0,
    });
    await answerNextCard(agent.id, "allow");
    const jobId = (JSON.parse((await run).text) as { job: { id: string } }).job.id;
    await until(
      async () =>
        (await client.remoteExecGetJob({ jobId })).job?.status === "running" ? true : null,
      30_000,
      "job running",
    );

    await client.close();
    await daemon.close();
    const controlLines = relayControlConnects();
    daemon = await createTestJAgentDeskDaemon({
      jagentdeskHomeRoot: root,
      cleanup: false,
      listenPort: PORT,
      relay,
      logger: pino({ level: "debug" }, { write: (line: string) => logLines.push(line) }),
    });
    await until(
      () => relayControlConnects() > controlLines,
      30_000,
      "relay control socket after restart",
    );
    client = new DaemonClient({ url: `ws://127.0.0.1:${daemon.port}/ws`, appVersion: "0.12.5" });
    await client.connect();

    const listed = await client.remoteExecListJobs({});
    expect(listed.jobs.map((job) => job.id)).toContain(jobId);
    const finished = await until(
      async () => {
        const { job } = await client.remoteExecGetJob({ jobId });
        return job && job.status !== "running" ? job : null;
      },
      60_000,
      "job finished after restart",
    );
    expect(finished).toMatchObject({ status: "succeeded", exitCode: 0 });
    const output = await client.remoteExecReadJobOutput({ jobId, offset: 0 });
    expect(output.error).toBeNull();
    expect(output.chunk).toContain("before-restart");
    expect(output.chunk).toContain("after-restart");
  }, 180_000);
});
