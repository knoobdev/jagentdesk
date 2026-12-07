import { spawn, execFile, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { DaemonClient } from "../test-utils/daemon-client.js";
import {
  createTestJAgentDeskDaemon,
  type TestJAgentDeskDaemon,
} from "../test-utils/jagentdesk-daemon.js";

// A45.15 (spec 45, ADR-0076): H.264 live view of the real Go desktop agent through a real local
// relay (`wrangler dev --local`), screen scrolling all the time, measured as the app sees it
// (remote_devices.live.video pushes to an app session), plus the person's input round trip.
// No provider agent is created: input comes from the app session itself.
//
// 1. The device starts WITHOUT OpenH264: live.start with codecs [h264, jpeg] must stream JPEG.
// 2. Cisco's OpenH264 is downloaded inside the container (test/video/get-openh264.sh) and the
//    agent restarted: the same request streams H.264. Phases: unthrottled, then 2 Mbit/s + 40 ms.
//    The received Annex-B is decoded with ffmpeg in the container.
//
//   docker build -t jagentdesk-videoagent-xvfb:test packages/device-agent/test/video
//   (cd packages/device-agent && GOOS=linux GOARCH=arm64 CGO_ENABLED=0 go build -tags notray \
//      -o /abs/bin/jagentdesk-device-agent ./cmd/jagentdesk-device-agent)
//   JAGENTDESK_GO_AGENT_BIN_DIR=/abs/bin npx vitest run <this file> --maxWorkers=1
//
// Needs a daemon that forwards H.264 (server_info.features.remoteDevicesVideo).

const execFileAsync = promisify(execFile);
const BIN_DIR = process.env.JAGENTDESK_GO_AGENT_BIN_DIR;
const IMAGE = process.env.JAGENTDESK_GO_AGENT_IMAGE ?? "jagentdesk-videoagent-xvfb:test";
const RELAY_PORT = Number(process.env.JAGENTDESK_LIVE_RELAY_PORT ?? 8993);
const PROXY_PORT = Number(process.env.JAGENTDESK_LIVE_PROXY_PORT ?? 8994);
const DAEMON_PORT = Number(process.env.JAGENTDESK_LIVE_DAEMON_PORT ?? 6993);
const FPS = Number(process.env.JAGENTDESK_LIVE_FPS ?? 30);
const PHASE_MS = Number(process.env.JAGENTDESK_LIVE_PHASE_MS ?? 30_000);
const METRICS = process.env.JAGENTDESK_LIVE_METRICS;
/** Throttled phases to run back to back (each: 8 s unthrottled, switch, 5 s, measured phase). */
const THROTTLE_CYCLES = Number(process.env.JAGENTDESK_LIVE_THROTTLE_CYCLES ?? 1);
/** Per-direction proxy byte counts (1/s) and every relay→device chunk, as JSON lines. */
const PROXY_TRACE = process.env.JAGENTDESK_LIVE_PROXY_TRACE;
/**
 * CPUs the device container gets during throttled phases (`docker update --cpus`): a busy device
 * whose encoder cannot hold the frame rate on a slow link. Empty = unlimited.
 */
const THROTTLED_DEVICE_CPUS = process.env.JAGENTDESK_LIVE_THROTTLED_DEVICE_CPUS;
/** Dump the agent's goroutines (SIGQUIT, ends the agent) on the first input timeout. */
const SIGQUIT_ON_TIMEOUT = process.env.JAGENTDESK_LIVE_SIGQUIT === "1";
const STREAM_OUT = process.env.JAGENTDESK_LIVE_STREAM_OUT;
const HOME_IN_BOX = "/home/owner/.config/jagentdesk-device-agent";
const AGENT_IN_BOX = "/opt/agent/jagentdesk-device-agent";
const DEVICE_NAME = "Xvfb video desktop";
const relay = { endpoint: `127.0.0.1:${RELAY_PORT}`, useTls: false };

let root: string;
let daemon: TestJAgentDeskDaemon;
let client: DaemonClient;
let box: string;
let wrangler: ChildProcess | null = null;
let deviceId = "";
const logLines: string[] = [];

interface Sample {
  atMs: number;
  codec: "h264" | "jpeg";
  keyframe: boolean;
  bytes: number;
  width: number;
  latencyMs: number | null;
  stats: Record<string, unknown> | null;
}
let sink: ((sample: Sample) => void) | null = null;
/** Device clock minus host clock (the container's VM clock drifts from the Mac's). */
let clockOffsetMs = 0;
const received: Buffer[] = [];
let keyframeSeen = false;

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

/** Bytes through the proxy per direction since the last trace line. */
const proxyBytes = {
  toDevice: 0,
  toRelay: 0,
  queuedToDevice: 0,
  queuedToRelay: 0,
  /** Bytes Node holds for the socket because the peer (Docker's port forwarder, the relay) is not taking them. */
  unflushedToDevice: 0,
  unflushedToRelay: 0,
};
const proxyTrace: string[] = [];
function traceProxy(entry: Record<string, unknown>): void {
  if (PROXY_TRACE) proxyTrace.push(JSON.stringify({ at: Date.now(), ...entry }));
}

/** One direction of a link: a token bucket draining a bounded queue, then a fixed delay. */
function pipeShaped(from: net.Socket, to: net.Socket, direction: "toDevice" | "toRelay"): void {
  const queue: Buffer[] = [];
  let queued = 0;
  let tokens = 0;
  let last = Date.now();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const QUEUE_LIMIT = 256 * 1024;
  // The delay is a FIFO line: when the delay drops (40 ms → 0) a later chunk must still wait
  // for the earlier ones. Per-chunk timers let it overtake them, which corrupted the stream
  // (Noise "authentication failed", "RSV bits set") at every throttled → unthrottled switch.
  const line: Array<{ at: number; chunk: Buffer }> = [];
  let lineTimer: ReturnType<typeof setTimeout> | null = null;
  const drain = () => {
    lineTimer = null;
    const now = Date.now();
    while (line.length && line[0]!.at <= now) {
      const { chunk } = line.shift()!;
      if (to.writable) to.write(chunk);
    }
    if (line.length) lineTimer = setTimeout(drain, Math.max(1, line[0]!.at - now));
  };
  const deliver = (chunk: Buffer) => {
    proxyBytes[direction] += chunk.length;
    if (direction === "toDevice")
      traceProxy({ dir: direction, bytes: chunk.length, queued: queued - chunk.length });
    if (shape.delayMs <= 0 && line.length === 0) {
      if (to.writable) to.write(chunk);
      return;
    }
    line.push({ at: Date.now() + shape.delayMs, chunk });
    if (!lineTimer) lineTimer = setTimeout(drain, Math.max(0, line[0]!.at - Date.now()));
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
    proxyBytes[direction === "toDevice" ? "queuedToDevice" : "queuedToRelay"] = queued;
    proxyBytes[direction === "toDevice" ? "unflushedToDevice" : "unflushedToRelay"] =
      to.writableLength;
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
    pipeShaped(inbound, outbound, "toRelay");
    pipeShaped(outbound, inbound, "toDevice");
  });
  server.listen(PROXY_PORT, "127.0.0.1");
  const timer = setInterval(() => {
    traceProxy({ second: true, shape: { ...shape }, ...proxyBytes });
    proxyBytes.toDevice = 0;
    proxyBytes.toRelay = 0;
  }, 1000);
  server.on("close", () => clearInterval(timer));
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

function offlineCount(): number {
  return logLines.filter((line) => line.includes('"remote_device_offline"')).length;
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

function onlineCount(): number {
  return logLines.filter((line) => line.includes('"remote_device_online"')).length;
}

function logged(fragment: string): boolean {
  return logLines.some((line) => line.includes(fragment));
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

interface PhaseResult {
  phase: string;
  seconds: number;
  clockOffsetMs: number;
  codec: string[];
  frames: number;
  keyframes: number;
  fps: number;
  worstSecondFps: number;
  kbps: number;
  medianLatencyMs: number | null;
  p95LatencyMs: number | null;
  maxGapMs: number;
  inputMedianMs: number | null;
  inputMaxMs: number | null;
  inputErrors: number;
  offline: number;
  widths: number[];
  trace: string[];
}

function onPush(message: { type: string }): void {
  const payload = (message as unknown as { payload: Record<string, unknown> }).payload;
  const now = Date.now();
  const capturedAtMs = typeof payload?.capturedAtMs === "number" ? payload.capturedAtMs : null;
  if (message.type === "remote_devices.live.video") {
    const data = Buffer.from(String(payload.dataBase64 ?? ""), "base64");
    const keyframe = payload.keyframe === true;
    if (keyframe) keyframeSeen = true;
    if (keyframeSeen) received.push(data);
    sink?.({
      atMs: now,
      codec: "h264",
      keyframe,
      bytes: data.length,
      width: Number(payload.width),
      latencyMs: capturedAtMs === null ? null : now - (capturedAtMs - clockOffsetMs),
      stats: (payload.stats as Record<string, unknown> | undefined) ?? null,
    });
  } else if (message.type === "remote_devices.live.frame") {
    sink?.({
      atMs: now,
      codec: "jpeg",
      keyframe: false,
      bytes: Math.floor((String(payload.jpegBase64 ?? "").length * 3) / 4),
      width: Number(payload.width),
      latencyMs: capturedAtMs === null ? null : now - (capturedAtMs - clockOffsetMs),
      stats: (payload.stats as Record<string, unknown> | undefined) ?? null,
    });
  }
}

/** The person moves the pointer once a second and the app reports how it plays (feedback). */
const inputErrors: string[] = [];

async function personAndViewer(stop: () => boolean, samples: Sample[]): Promise<number[]> {
  const times: number[] = [];
  let x = 100;
  let seen = 0;
  while (!stop()) {
    const started = Date.now();
    const moved = await client.remoteDevices("remote_devices.input.request", {
      key: deviceId,
      action: { kind: "move", x, y: 300 },
    });
    if (moved.error) {
      const note = `${new Date(started).toISOString()} after ${Date.now() - started} ms: ${JSON.stringify(moved.error)}`;
      inputErrors.push(note);
      logLines.push(`input error ${note}`);
      traceProxy({ inputError: note });
      if (inputErrors.length === 1) {
        // Where are the bytes? rx_queue > 0 on the agent's socket = they reached the container and
        // the agent is not reading; 0 = they never arrived.
        const tcp = await docker("exec", box, "sh", "-c", "cat /proc/net/tcp /proc/net/tcp6").catch(
          (error: unknown) => String(error),
        );
        logLines.push(`proc-net-tcp at first input error:\n${tcp}`);
        traceProxy({ procNetTcp: tcp });
        if (SIGQUIT_ON_TIMEOUT)
          await docker("exec", box, "pkill", "-QUIT", "-f", `${AGENT_IN_BOX} --home`).catch(
            () => "",
          );
      }
    }
    times.push(Date.now() - started);
    x = x === 100 ? 900 : 100;
    const recent = samples.slice(seen);
    seen = samples.length;
    const latencies = recent.flatMap((s) => (s.latencyMs === null ? [] : [s.latencyMs]));
    await client
      .remoteDevices("remote_devices.live.feedback.request", {
        key: deviceId,
        fps: recent.length,
        kbps: Math.round((recent.reduce((sum, s) => sum + s.bytes, 0) * 8) / 1000),
        ...(latencies.length ? { latencyMs: median(latencies) ?? 0 } : {}),
        decodeMs: 2,
        dropped: 0,
      })
      .catch(() => undefined);
    await sleep(Math.max(0, 1000 - (Date.now() - started)));
  }
  return times;
}

/**
 * Device clock minus host clock from ten `date` readings: the one with the shortest round trip
 * (NTP's rule), since docker exec under load is slow and lopsided.
 */
async function measureClockOffset(): Promise<number> {
  let best = { rtt: Infinity, offset: 0 };
  for (let i = 0; i < 10; i += 1) {
    const before = Date.now();
    const device = Number((await docker("exec", box, "date", "+%s%3N")).trim());
    const after = Date.now();
    if (after - before < best.rtt)
      best = { rtt: after - before, offset: device - (before + after) / 2 };
  }
  return best.offset;
}

async function measure(phase: string, durationMs: number): Promise<PhaseResult> {
  clockOffsetMs = await measureClockOffset();
  const samples: Sample[] = [];
  const offlineBefore = offlineCount();
  const inputErrorsBefore = inputErrors.length;
  sink = (sample) => samples.push(sample);
  const started = Date.now();
  let done = false;
  const input = personAndViewer(() => done, samples);
  await sleep(durationMs);
  done = true;
  sink = null;
  const inputMs = await input;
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
  const latencies = samples.flatMap((s) => (s.latencyMs === null ? [] : [s.latencyMs]));
  const result: PhaseResult = {
    phase,
    seconds,
    clockOffsetMs: Math.round(clockOffsetMs),
    codec: [...new Set(samples.map((s) => s.codec))],
    frames: samples.length,
    keyframes: samples.filter((s) => s.keyframe).length,
    fps: Math.round((samples.length / seconds) * 10) / 10,
    worstSecondFps: Math.min(...perSecond),
    kbps: Math.round((bytes * 8) / seconds / 1000),
    medianLatencyMs: median(latencies),
    p95LatencyMs: p95(latencies),
    maxGapMs,
    inputMedianMs: median(inputMs),
    inputMaxMs: inputMs.length ? Math.max(...inputMs) : null,
    inputErrors: inputErrors.length - inputErrorsBefore,
    offline: offlineCount() - offlineBefore,
    widths: [...new Set(samples.map((s) => s.width))],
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
        return `${st.codec ?? "jpeg"} ${st.fps}/${st.targetFps}fps ${st.targetKbps ?? st.quality}kbps ${st.maxEdge}px rtt${st.rttMs} enc${st.encodeMs ?? st.captureMs} ${st.encoder ?? ""}`;
      }),
  };
  console.log(`A45.15 ${phase}: ${JSON.stringify(result)}`);
  if (METRICS)
    await appendFile(METRICS, `${JSON.stringify({ at: new Date().toISOString(), ...result })}\n`);
  return result;
}

async function startAgent(): Promise<void> {
  await docker(
    "exec",
    "-d",
    box,
    "sh",
    "-c",
    `exec env JAGENTDESK_DEVICE_LOG_LEVEL=debug ${AGENT_IN_BOX} --home ${HOME_IN_BOX} run --headless --backend x11 >>/tmp/agent.out 2>&1`,
  );
}

async function stopAgent(): Promise<void> {
  await docker("exec", box, "pkill", "-TERM", "-f", `${AGENT_IN_BOX} --home`).catch(() => "");
  await until(
    async () =>
      !(await docker("exec", box, "pgrep", "-f", `${AGENT_IN_BOX} --home`).catch(() => "")),
    15_000,
    "agent to stop",
  );
}

async function startLive(): Promise<{ codec?: string; error: unknown }> {
  return client.remoteDevices("remote_devices.live.start.request", {
    key: deviceId,
    maxFps: FPS,
    codecs: ["h264", "jpeg"],
    cursor: true,
  });
}

describe.skipIf(!BIN_DIR)(
  "A45.15 H.264 live view with the Go desktop agent (Xvfb, local relay)",
  () => {
    let persist: string;
    let proxy: net.Server;

    beforeAll(async () => {
      root = await mkdtemp(path.join(tmpdir(), "jad-videoagent-e2e-"));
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
      // Isolation: no usage source, no real provider, no dictation/voice model download.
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
          features: { dictation: { enabled: false }, voiceMode: { enabled: false } },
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
        () => client.getLastServerInfoMessage()?.features?.remoteDevicesVideo === true,
        10_000,
        "remoteDevicesVideo feature",
      );
      box = `jad-videoagent-${randomBytes(3).toString("hex")}`;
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
      );
      await docker(
        "exec",
        box,
        "sh",
        "-c",
        `mkdir -p ${HOME_IN_BOX} && ${AGENT_IN_BOX} --home ${HOME_IN_BOX} settings --name '${DEVICE_NAME}'` +
          ` --mode unattended --shell off --files off --auto-update off --clipboard on >/dev/null`,
      );
      await startAgent();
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
      const take = await client.remoteDevices("remote_devices.control.take.request", {
        key: deviceId,
      });
      expect(take.error).toBeNull();
    }, 300_000);

    afterAll(async () => {
      if (PROXY_TRACE) await writeFile(PROXY_TRACE, `${proxyTrace.join("\n")}\n`);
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

    test("without an encoder on the device the same request streams JPEG", async () => {
      const started = await startLive();
      expect(started.error).toBeNull();
      expect(started.codec).toBe("jpeg");
      await sleep(2_000);
      const result = await measure("no-encoder-jpeg", 10_000);
      expect(result.codec).toEqual(["jpeg"]);
      expect(result.frames).toBeGreaterThan(0);
      await client.remoteDevices("remote_devices.live.stop.request", { key: deviceId });
    }, 120_000);

    test(
      "with OpenH264: ≥ 25 fps, ≤ 150 ms, input ≤ 200 ms unthrottled; ≥ 15 fps at 2 Mbit/s",
      async () => {
        const lib = await docker("exec", box, "/usr/local/bin/get-openh264.sh");
        logLines.push(`openh264 ${lib.trim()}`);
        const onlineBefore = logLines.filter((line) =>
          line.includes('"remote_device_online"'),
        ).length;
        await stopAgent();
        await startAgent();
        // After Take control the device's state is in_use, not online: wait for the new socket.
        await until(() => onlineCount() > onlineBefore, 60_000, "device online again");
        await until(
          async () => {
            const got = await client.remoteDevices("remote_devices.get.request", { key: deviceId });
            return (got as { device?: { online?: boolean } | null }).device?.online === true;
          },
          30_000,
          "device view online",
        );
        await client.remoteDevices("remote_devices.control.take.request", { key: deviceId });
        const started = await startLive();
        expect(started.error).toBeNull();
        expect(started.codec).toBe("h264");
        await sleep(3_000);
        const fast = await measure("h264-unthrottled", PHASE_MS);
        const slowPhases: PhaseResult[] = [];
        const fullCpus = (await docker("info", "--format", "{{.NCPU}}")).trim();
        for (let cycle = 0; cycle < THROTTLE_CYCLES; cycle += 1) {
          if (cycle > 0) {
            shape.bitsPerSecond = 0;
            shape.delayMs = 0;
            if (THROTTLED_DEVICE_CPUS) await docker("update", "--cpus", fullCpus, box);
            traceProxy({ switch: "unthrottled", cycle });
            await sleep(8_000);
          }
          shape.bitsPerSecond = 2_000_000;
          shape.delayMs = 40;
          if (THROTTLED_DEVICE_CPUS) await docker("update", "--cpus", THROTTLED_DEVICE_CPUS, box);
          traceProxy({ switch: "2mbit-40ms", cycle, deviceCpus: THROTTLED_DEVICE_CPUS ?? null });
          await sleep(5_000);
          slowPhases.push(await measure(`h264-2mbit-40ms#${cycle + 1}`, PHASE_MS));
        }
        const slow = slowPhases[0]!;
        shape.bitsPerSecond = 0;
        shape.delayMs = 0;
        console.log(
          `A45.15 throttled phases: ${slowPhases.length}, with input errors: ${slowPhases.filter((p) => p.inputErrors > 0).length}; errors: ${JSON.stringify(inputErrors)}`,
        );
        await client.remoteDevices("remote_devices.live.stop.request", { key: deviceId });
        if (STREAM_OUT) {
          await writeFile(STREAM_OUT, Buffer.concat(received));
          await docker("cp", STREAM_OUT, `${box}:/tmp/received.h264`);
          const decoded = await docker(
            "exec",
            box,
            "sh",
            "-c",
            "ffmpeg -v error -i /tmp/received.h264 -f null - 2>&1 | tail -5; ffprobe -v error -count_frames -select_streams v:0 -show_entries stream=profile,width,height,nb_read_frames -of compact /tmp/received.h264",
          );
          console.log(`A45.15 decode of ${received.length} received access units: ${decoded}`);
        }
        expect(inputErrors).toEqual([]);
        expect(fast.codec).toEqual(["h264"]);
        expect(fast.offline + slow.offline).toBe(0);
        expect(fast.fps).toBeGreaterThanOrEqual(25);
        expect(fast.medianLatencyMs ?? Infinity).toBeLessThanOrEqual(150);
        expect(fast.inputMaxMs ?? Infinity).toBeLessThanOrEqual(200);
        for (const phase of slowPhases) expect(phase.fps).toBeGreaterThanOrEqual(15);
        expect(slow.inputMedianMs ?? Infinity).toBeLessThanOrEqual(200);
      },
      240_000 + THROTTLE_CYCLES * (PHASE_MS + 30_000),
    );
  },
);
