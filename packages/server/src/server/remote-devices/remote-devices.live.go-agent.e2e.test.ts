import { spawn, execFile, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import pino from "pino";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { DaemonClient } from "../test-utils/daemon-client.js";
import {
  createTestJAgentDeskDaemon,
  type TestJAgentDeskDaemon,
} from "../test-utils/jagentdesk-daemon.js";

// A45.12 (spec 45, ADR-0074 §2/§4): live view of the real Go desktop agent through a real local
// relay (`wrangler dev --local`), with the screen changing all the time (a full-screen xterm that
// scrolls), measured the way the person sees it: frames pushed to an app session.
//
// The device reaches the relay through a TCP proxy in this process, so a phase can cap its
// bandwidth (token bucket per direction, a bottleneck queue of ~1 s) and add one-way delay.
//
//   docker build -t jagentdesk-devlive-xvfb:test packages/device-agent/test/xvfb
//   (cd packages/device-agent && GOOS=linux GOARCH=arm64 CGO_ENABLED=0 go build -tags notray \
//      -o /abs/bin/jagentdesk-device-agent ./cmd/jagentdesk-device-agent)
//   JAGENTDESK_GO_AGENT_BIN_DIR=/abs/bin npx vitest run <this file> --maxWorkers=1
//
// JAGENTDESK_LIVE_SOAK_MIN=30 adds the 30-minute continuous view; JAGENTDESK_LIVE_METRICS appends
// one JSON line per phase to a file.

const execFileAsync = promisify(execFile);
const BIN_DIR = process.env.JAGENTDESK_GO_AGENT_BIN_DIR;
const IMAGE = process.env.JAGENTDESK_GO_AGENT_IMAGE ?? "jagentdesk-devlive-xvfb:test";
const RELAY_PORT = Number(process.env.JAGENTDESK_LIVE_RELAY_PORT ?? 8983);
const PROXY_PORT = Number(process.env.JAGENTDESK_LIVE_PROXY_PORT ?? 8984);
const DAEMON_PORT = Number(process.env.JAGENTDESK_LIVE_DAEMON_PORT ?? 6979);
const FPS = Number(process.env.JAGENTDESK_LIVE_FPS ?? 15);
const PHASE_MS = Number(process.env.JAGENTDESK_LIVE_PHASE_MS ?? 30_000);
const SOAK_MIN = Number(process.env.JAGENTDESK_LIVE_SOAK_MIN ?? 0);
/** Soak link: bits per second (0 = unlimited) and one-way delay, e.g. a remote network. */
const SOAK_BPS = Number(process.env.JAGENTDESK_LIVE_SOAK_BPS ?? 0);
const SOAK_DELAY_MS = Number(process.env.JAGENTDESK_LIVE_SOAK_DELAY_MS ?? 0);
/** Soak: the person scrolls with the wheel (scroll actions per second) and an agent works. */
const SOAK_INPUT_PER_S = Number(process.env.JAGENTDESK_LIVE_SOAK_INPUT_PER_S ?? 0);
const ONLY = process.env.JAGENTDESK_LIVE_ONLY;
const METRICS = process.env.JAGENTDESK_LIVE_METRICS;
const HOME_IN_BOX = "/home/owner/.config/jagentdesk-device-agent";
const AGENT_IN_BOX = "/opt/agent/jagentdesk-device-agent";
const DEVICE_NAME = "Xvfb live desktop";
const relay = { endpoint: `127.0.0.1:${RELAY_PORT}`, useTls: false };

let root: string;
let daemon: TestJAgentDeskDaemon;
let client: DaemonClient;
let box: string;
let wrangler: ChildProcess | null = null;
let deviceId = "";
const logLines: string[] = [];

interface FrameSample {
  atMs: number;
  seq: number;
  bytes: number;
  width: number;
  latencyMs: number | null;
  stats: Record<string, unknown> | null;
}
let frameSink: ((sample: FrameSample) => void) | null = null;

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
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function startRelay(persistTo: string): Promise<void> {
  wrangler = spawn(
    "npx",
    [
      "wrangler",
      "dev",
      "--local",
      "--ip",
      "127.0.0.1",
      "--port",
      String(RELAY_PORT),
      "--persist-to",
      persistTo,
    ],
    {
      cwd: fileURLToPath(new URL("../../../../relay/", import.meta.url)),
      env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let out = "";
  const collect = (chunk: Buffer) => {
    out += String(chunk);
    for (const line of String(chunk).split("\n"))
      if (line.includes("[Relay DO]") && line.includes("disconnected"))
        logLines.push(`relay ${line}`);
  };
  wrangler.stdout?.on("data", collect);
  wrangler.stderr?.on("data", collect);
  await until(
    async () => {
      try {
        const response = await fetch(`http://127.0.0.1:${RELAY_PORT}/device-pair/ABCDEFGH`);
        return response.status === 404 || response.status === 200;
      } catch {
        return false;
      }
    },
    60_000,
    `wrangler on :${RELAY_PORT} (${out.slice(-400)})`,
  );
}

// ── Bottleneck proxy ──────────────────────────────────────────────────────

interface Shape {
  /** Bits per second per direction; 0 = unlimited. */
  bitsPerSecond: number;
  /** Added one-way delay. */
  delayMs: number;
}

const shape: Shape = { bitsPerSecond: 0, delayMs: 0 };

/** One direction of a link: a token bucket draining a bounded queue, then a fixed delay. */
function pipeShaped(from: net.Socket, to: net.Socket): void {
  const queue: Buffer[] = [];
  let queued = 0;
  let tokens = 0;
  let last = Date.now();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const QUEUE_LIMIT = 256 * 1024;
  const deliver = (chunk: Buffer) => {
    if (shape.delayMs > 0) setTimeout(() => to.writable && to.write(chunk), shape.delayMs);
    else if (to.writable) to.write(chunk);
  };
  const pump = () => {
    timer = null;
    const now = Date.now();
    const rate = shape.bitsPerSecond / 8;
    if (rate <= 0) {
      while (queue.length) deliver(queue.shift()!);
      queued = 0;
    } else {
      tokens = Math.min(tokens + ((now - last) / 1000) * rate, 16 * 1024);
      while (queue.length && tokens > 0) {
        const head = queue[0]!;
        const take = Math.min(head.length, Math.floor(tokens));
        if (take <= 0) break;
        deliver(head.subarray(0, take));
        tokens -= take;
        queued -= take;
        if (take === head.length) queue.shift();
        else queue[0] = head.subarray(take);
      }
    }
    last = now;
    if (queued < QUEUE_LIMIT / 2 && from.isPaused()) from.resume();
    if (queue.length && !timer) timer = setTimeout(pump, 5);
  };
  from.on("data", (chunk: Buffer) => {
    queue.push(chunk);
    queued += chunk.length;
    if (queued >= QUEUE_LIMIT) from.pause();
    if (!timer) pump();
  });
  from.on("close", () => {
    const end = () => to.destroy();
    if (shape.delayMs > 0) setTimeout(end, shape.delayMs + 50);
    else end();
  });
}

function startProxy(): net.Server {
  const server = net.createServer((inbound) => {
    const outbound = net.connect(RELAY_PORT, "127.0.0.1");
    inbound.on("error", () => outbound.destroy());
    outbound.on("error", () => inbound.destroy());
    pipeShaped(inbound, outbound);
    pipeShaped(outbound, inbound);
  });
  server.listen(PROXY_PORT, "127.0.0.1");
  return server;
}

// ── Device ────────────────────────────────────────────────────────────────

async function docker(...args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("docker", args, { maxBuffer: 16 * 1024 * 1024 });
  return stdout;
}

async function owner(...args: string[]): Promise<string> {
  return docker("exec", box, AGENT_IN_BOX, "--home", HOME_IN_BOX, ...args);
}

async function callTool(agentId: string, name: string, args: Record<string, unknown>) {
  const mcp = new Client({ name: "live-acceptance", version: "1" });
  await mcp.connect(
    new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${daemon.port}/mcp/agents?callerAgentId=${agentId}`),
    ),
  );
  try {
    const started = Date.now();
    const result = (await mcp.callTool({ name, arguments: args }, undefined, {
      timeout: 60_000,
    })) as { content: { type: string; text?: string }[]; isError?: boolean };
    return {
      ms: Date.now() - started,
      isError: result.isError === true,
      text: result.content
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("\n"),
    };
  } finally {
    await mcp.close();
  }
}

function offlineCount(): number {
  return logLines.filter((line) => line.includes('"remote_device_offline"')).length;
}

interface PhaseResult {
  phase: string;
  seconds: number;
  frames: number;
  fps: number;
  worstSecondFps: number;
  kbps: number;
  medianBytes: number;
  medianLatencyMs: number | null;
  p95LatencyMs: number | null;
  maxGapMs: number;
  offline: number;
  commandsMs: number[];
  lastStats: Record<string, unknown> | null;
  widths: number[];
  /** Device stats every 5 s (fps/targetFps/maxEdge/quality/rttMs/captureMs). */
  trace: string[];
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

function p95(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]!;
}

async function measure(
  phase: string,
  durationMs: number,
  during?: (stop: () => boolean) => Promise<number[]>,
): Promise<PhaseResult> {
  const samples: FrameSample[] = [];
  const offlineBefore = offlineCount();
  frameSink = (sample) => samples.push(sample);
  const started = Date.now();
  let done = false;
  const commands = during ? during(() => done) : Promise.resolve([]);
  await sleep(durationMs);
  done = true;
  frameSink = null;
  const commandsMs = await commands;
  const seconds = durationMs / 1000;
  const perSecond = Array.from({ length: Math.floor(seconds) }, () => 0);
  let maxGapMs = 0;
  let lastAt = started;
  for (const sample of samples) {
    const bucket = Math.floor((sample.atMs - started) / 1000);
    if (bucket < perSecond.length) perSecond[bucket]! += 1;
    maxGapMs = Math.max(maxGapMs, sample.atMs - lastAt);
    lastAt = sample.atMs;
  }
  maxGapMs = Math.max(maxGapMs, started + durationMs - lastAt);
  const bytes = samples.reduce((sum, sample) => sum + sample.bytes, 0);
  const latencies = samples.flatMap((sample) =>
    sample.latencyMs === null ? [] : [sample.latencyMs],
  );
  const result: PhaseResult = {
    phase,
    seconds,
    frames: samples.length,
    fps: Math.round((samples.length / seconds) * 10) / 10,
    worstSecondFps: Math.min(...perSecond),
    kbps: Math.round((bytes * 8) / seconds / 1000),
    medianBytes: median(samples.map((sample) => sample.bytes)) ?? 0,
    medianLatencyMs: median(latencies),
    p95LatencyMs: p95(latencies),
    maxGapMs,
    offline: offlineCount() - offlineBefore,
    commandsMs,
    lastStats: samples.at(-1)?.stats ?? null,
    widths: [...new Set(samples.map((sample) => sample.width))],
    trace: samples
      .filter((sample, index) => {
        const previous = samples[index - 1];
        return (
          !previous ||
          Math.floor((sample.atMs - started) / 5000) !==
            Math.floor((previous.atMs - started) / 5000)
        );
      })
      .map((sample) => {
        const st = sample.stats ?? {};
        return `${st.fps}/${st.targetFps}fps ${st.maxEdge}q${st.quality} rtt${st.rttMs} cap${st.captureMs}`;
      }),
  };
  console.log(`A45.12 ${phase}: ${JSON.stringify(result)}`);
  if (METRICS)
    await appendFile(METRICS, `${JSON.stringify({ at: new Date().toISOString(), ...result })}\n`);
  return result;
}

/** Agent tool calls while the person watches: one screenshot + one click every ~3 s. */
function agentCommands(agentId: string) {
  return async (stop: () => boolean): Promise<number[]> => {
    const times: number[] = [];
    while (!stop()) {
      const shot = await callTool(agentId, "device_screenshot", { device: deviceId });
      expect(shot.isError, shot.text).toBe(false);
      times.push(shot.ms);
      const click = await callTool(agentId, "device_click", { device: deviceId, x: 5, y: 5 });
      expect(click.isError, click.text).toBe(false);
      times.push(click.ms);
      await sleep(3_000);
    }
    return times;
  };
}

interface Activity {
  active: boolean;
}

function logged(fragment: string): boolean {
  return logLines.some((line) => line.includes(fragment));
}

function onPush(message: { type: string }): void {
  if (message.type !== "remote_devices.live.frame" || !frameSink) return;
  const payload = (message as unknown as { payload: Record<string, unknown> }).payload;
  const jpeg = String(payload.jpegBase64 ?? "");
  const capturedAtMs = typeof payload.capturedAtMs === "number" ? payload.capturedAtMs : null;
  const now = Date.now();
  frameSink({
    atMs: now,
    seq: Number(payload.seq),
    bytes: Math.floor((jpeg.length * 3) / 4),
    width: Number(payload.width),
    latencyMs: capturedAtMs === null ? null : now - capturedAtMs,
    stats: (payload.stats as Record<string, unknown> | undefined) ?? null,
  });
}

async function offerComparing(offerId: string): Promise<boolean> {
  const list = await client.remoteDevices("remote_devices.pairing.list.request", {});
  return (list.offers ?? []).some(
    (entry: { offerId: string; state: string }) =>
      entry.offerId === offerId && entry.state === "comparing",
  );
}

async function onlineDeviceKey(): Promise<string> {
  const result = await client.remoteDevices("remote_devices.list.request", {});
  const online = (result.devices ?? []).find(
    (device: { state?: string }) => device.state === "online",
  ) as { key: string } | undefined;
  return online?.key ?? "";
}

/** The person: wheel scrolls at SOAK_INPUT_PER_S, not waiting for answers (a trackpad does not). */
async function personScrolls(soak: Activity): Promise<void> {
  let sent = 0;
  let failed = 0;
  const count = (result: { error: unknown }) => {
    if (result.error) failed += 1;
    return result;
  };
  while (soak.active) {
    void client
      .remoteDevices("remote_devices.input.request", {
        key: deviceId,
        action: { kind: "scroll", x: 800, y: 500, dx: 0, dy: sent % 2 ? 1 : -1 },
      })
      .then(count)
      .catch(() => (failed += 1));
    sent += 1;
    await sleep(1000 / SOAK_INPUT_PER_S);
  }
  console.log(`A45.12 soak input: ${sent} scrolls, ${failed} failed`);
}

/** An agent takes a screenshot every 10 s while the person watches. */
async function agentScreenshots(agentId: string, soak: Activity): Promise<void> {
  const times: number[] = [];
  const failedCall = () => ({ ms: -1, isError: true, text: "" });
  while (soak.active) {
    const shot = await callTool(agentId, "device_screenshot", { device: deviceId }).catch(
      failedCall,
    );
    times.push(shot.isError ? -shot.ms : shot.ms);
    await sleep(10_000);
  }
  console.log(`A45.12 soak agent screenshots ms: ${JSON.stringify(times)}`);
}

describe.skipIf(!BIN_DIR)("A45.12 live view with the Go desktop agent (Xvfb, local relay)", () => {
  let persist: string;
  let proxy: net.Server;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), "jad-devlive-e2e-"));
    persist = path.join(root, "wrangler");
    const home = path.join(root, ".jagentdesk");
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
            ["claude", "copilot", "opencode", "pi", "omp"].map((id) => [id, { enabled: false }]),
          ),
        },
      }),
    );
    await startRelay(persist);
    proxy = startProxy();
    daemon = await createTestJAgentDeskDaemon({
      jagentdeskHomeRoot: root,
      cleanup: false,
      listenPort: DAEMON_PORT,
      relay,
      logger: pino({ level: "debug" }, { write: (line: string) => logLines.push(line) }),
    });
    await until(() => logged("relay_control_connected"), 30_000, "relay control socket");
    client = new DaemonClient({ url: `ws://127.0.0.1:${daemon.port}/ws`, appVersion: "0.12.7" });
    await client.connect();
    client.subscribeRawMessages(onPush);
    await until(
      () => client.getLastServerInfoMessage()?.features?.remoteDevices === true,
      10_000,
      "remoteDevices feature",
    );
    // The device: unattended, with a full-screen xterm that scrolls text all the time.
    box = `jad-devlive-${randomBytes(3).toString("hex")}`;
    const script =
      `mkdir -p ${HOME_IN_BOX} && ${AGENT_IN_BOX} --home ${HOME_IN_BOX} settings --name '${DEVICE_NAME}'` +
      ` --mode unattended --shell on --files on --folder /home/owner --auto-update off >/dev/null &&` +
      ` (xterm -geometry 230x66+0+0 -fa Monospace -fs 9 -e sh -c 'while :; do ls -la /usr/lib /usr/share; date +%T.%N; done' &) &&` +
      ` exec ${AGENT_IN_BOX} --home ${HOME_IN_BOX} run --headless --backend x11 >/tmp/agent.out 2>&1`;
    await docker(
      "run",
      "-d",
      "--rm",
      "--name",
      box,
      "--add-host",
      "host.docker.internal:host-gateway",
      "-v",
      `${BIN_DIR}:/opt/agent:ro`,
      IMAGE,
      "/usr/local/bin/session.sh",
      "sh",
      "-c",
      script,
    );
    await until(
      async () => {
        try {
          await owner("status");
          return true;
        } catch {
          return false;
        }
      },
      30_000,
      "device agent owner API",
    );
    // Pair with a setup code through the proxy (the device's relay is the proxy from now on).
    const begun = await client.remoteDevices("remote_devices.pairing.begin.request", {});
    const offer = begun.offer!;
    const pair = spawn("docker", [
      "exec",
      box,
      AGENT_IN_BOX,
      "--home",
      HOME_IN_BOX,
      "pair",
      "--code",
      offer.setupCode!,
      "--relay",
      `http://host.docker.internal:${PROXY_PORT}`,
      "--yes",
    ]);
    const exit = new Promise<number>((resolve) => pair.on("exit", (code) => resolve(code ?? -1)));
    await until(() => offerComparing(offer.offerId), 30_000, "pairing comparing");
    await client.remoteDevices("remote_devices.pairing.approve.request", {
      offerId: offer.offerId,
      accepted: true,
    });
    expect(await exit).toBe(0);
    deviceId = await until(onlineDeviceKey, 30_000, "device online");
  }, 240_000);

  afterAll(async () => {
    if (process.env.JAGENTDESK_GO_AGENT_LOG) {
      await writeFile(process.env.JAGENTDESK_GO_AGENT_LOG, logLines.join("\n"));
      await writeFile(
        `${process.env.JAGENTDESK_GO_AGENT_LOG}.agent.out`,
        await docker("exec", box, "cat", "/tmp/agent.out").catch(() => ""),
      );
      await writeFile(
        `${process.env.JAGENTDESK_GO_AGENT_LOG}.device-activity.jsonl`,
        await docker("exec", box, "cat", `${HOME_IN_BOX}/activity.jsonl`).catch(() => ""),
      );
    }
    if (box) await docker("rm", "-f", box).catch(() => undefined);
    await client?.close();
    await daemon?.close();
    proxy?.close();
    wrangler?.kill("SIGTERM");
    if (root && process.env.JAGENTDESK_GO_AGENT_KEEP !== "1")
      await rm(root, { recursive: true, force: true });
  }, 60_000);

  test.skipIf(ONLY === "soak" || ONLY === "throttled")(
    "unthrottled: ≥ 12 fps average over 30 s while the screen scrolls",
    async () => {
      const started = await client.remoteDevices("remote_devices.live.start.request", {
        key: deviceId,
        maxFps: FPS,
      });
      expect(started.error).toBeNull();
      await sleep(3_000);
      const result = await measure("unthrottled", PHASE_MS);
      expect(result.offline).toBe(0);
      expect(result.fps).toBeGreaterThanOrEqual(12);
    },
    120_000,
  );

  test.skipIf(ONLY === "soak" || ONLY === "unthrottled")(
    "2 Mbit/s: ≥ 5 fps and agent commands answer in ≤ 2 s",
    async () => {
      if (ONLY === "throttled") {
        const started = await client.remoteDevices("remote_devices.live.start.request", {
          key: deviceId,
          maxFps: FPS,
        });
        expect(started.error).toBeNull();
      }
      shape.bitsPerSecond = 2_000_000;
      shape.delayMs = 40;
      const agent = await daemon.daemon.agentManager.createAgent(
        { provider: "codex", cwd: root },
        undefined,
        {},
      );
      await sleep(5_000);
      const result = await measure("throttled-2mbit", PHASE_MS, agentCommands(agent.id));
      shape.bitsPerSecond = 0;
      shape.delayMs = 0;
      expect(result.offline).toBe(0);
      expect(result.fps).toBeGreaterThanOrEqual(5);
      expect(Math.max(...result.commandsMs)).toBeLessThanOrEqual(2_000);
    },
    180_000,
  );

  test.skipIf(SOAK_MIN <= 0)(
    "continuous view: the device stays connected",
    async () => {
      if (ONLY === "soak") {
        const started = await client.remoteDevices("remote_devices.live.start.request", {
          key: deviceId,
          maxFps: FPS,
        });
        expect(started.error).toBeNull();
      }
      shape.bitsPerSecond = SOAK_BPS;
      shape.delayMs = SOAK_DELAY_MS;
      await sleep(3_000);
      const soak: Activity = { active: true };
      const load: Promise<unknown>[] = [];
      if (SOAK_INPUT_PER_S > 0) {
        const agent = await daemon.daemon.agentManager.createAgent(
          { provider: "codex", cwd: root },
          undefined,
          {},
        );
        load.push(personScrolls(soak), agentScreenshots(agent.id, soak));
      }
      const minutes: PhaseResult[] = [];
      for (let minute = 0; minute < SOAK_MIN; minute += 1)
        minutes.push(await measure(`soak-minute-${minute + 1}`, 60_000));
      soak.active = false;
      await Promise.all(load);
      shape.bitsPerSecond = 0;
      shape.delayMs = 0;
      const offline = minutes.reduce((sum, entry) => sum + entry.offline, 0);
      const fps = minutes.reduce((sum, entry) => sum + entry.fps, 0) / minutes.length;
      console.log(`A45.12 soak: ${SOAK_MIN} min, avg ${fps.toFixed(1)} fps, offline ${offline}`);
      expect(offline).toBe(0);
    },
    (SOAK_MIN * 60 + 120) * 1000,
  );
});
