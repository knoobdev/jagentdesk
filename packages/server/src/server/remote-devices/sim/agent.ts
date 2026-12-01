/**
 * Simulated device agent: a complete device agent in TypeScript that speaks the real wire
 * protocol (docs/remote-devices-protocol.md) over the real relay path — role `device`, Noise NK,
 * pairing with the 6-digit SAS, signed admission, consent, owner Stop, commands, resumable files,
 * shells (child_process in a sandbox folder) and live frames of a synthetic screen.
 *
 * Tests, the 50-device scale run and the UI coder use it (scripts/remote-devices-sim.ts). It is
 * also the reference for the native agents.
 */
import { spawn, type ChildProcess } from "node:child_process";
import {
  createHash,
  createPrivateKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  type KeyObject,
} from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import {
  appendFile,
  mkdir,
  open,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
  type FileHandle,
} from "node:fs/promises";
import path from "node:path";
import { WebSocket } from "ws";
import type { z } from "zod";
import {
  createPairingEphemeral,
  derivePairingSas,
  openClientSecureChannel,
  pairingBase64Url,
  type SecureChannel,
  type Transport,
} from "@jagentdesk/relay/e2ee";
import { buildRelayWebSocketUrl } from "@jagentdesk/protocol/daemon-endpoints";
import {
  DEVICE_CONNECTION_ID_PREFIX,
  DEVICE_FILE_CHUNK_BYTES,
  DEVICE_FILE_WINDOW_BYTES,
  DEVICE_HEARTBEAT_INTERVAL_MS,
  DEVICE_HEARTBEAT_TIMEOUT_MS,
  DEVICE_LIVE_MAX_UNACKED_FRAMES,
  DEVICE_PAIRING_LINK_PREFIX,
  DEVICE_PROTOCOL_VERSION,
  DEVICE_SHELL_OUTPUT_RETAINED_BYTES,
  DaemonToDeviceMessageSchema,
  DevicePairingOfferSchema,
  decodeDeviceBinaryFrame,
  deviceAuthSignedText,
  encodeDeviceBinaryFrame,
  type DaemonToDeviceMessage,
  type DeviceBinaryHeader,
  type DeviceCapability,
  type DeviceFormFactor,
  type DevicePairingOffer,
  type DevicePlatform,
  type DevicePolicy,
  type DeviceUpdateSchema,
  type DeviceRequest,
  type DeviceScope,
} from "@jagentdesk/protocol/remote-devices/wire";
import { SimVideoStream } from "./live-video.js";
import { SIM_ALL_DISPLAYS, SimDesktop, type SimDisplaySpec } from "./desktop.js";
import { SimScreen } from "./screen.js";
import { simH264Available } from "./video.js";
import { wakeableSleep } from "./wake.js";

export interface SimConsentRequest {
  sessionId: string;
  requester: { host: string; agentId?: string; agentTitle?: string };
  scopes: DeviceScope[];
}

/** `ignore` leaves the dialog unanswered (the agent times it out). */
export type SimConsentAnswer = { granted: boolean; reason?: string } | "ignore";

export interface SimDeviceOptions {
  /** Absolute folder for identity, files root, partial transfers and the audit log. */
  dataDir: string;
  name: string;
  platform?: DevicePlatform;
  formFactor?: DeviceFormFactor;
  screen?: { width: number; height: number };
  /**
   * Several monitors (ADR-0082), the first one primary; replaces `screen`. Each shows its own
   * Notes window, named "{{name}} {{n}}".
   */
  displays?: SimDisplaySpec[];
  policy?: Partial<DevicePolicy>;
  /** The owner's answer to "Ask me each time" dialogs. Default: allow. */
  consent?: (request: SimConsentRequest) => Promise<SimConsentAnswer> | SimConsentAnswer;
  /** Fixed reconnect delay (tests); default is the protocol's backoff. */
  reconnectDelayMs?: number;
  /** Announce an H.264 encoder (ffmpeg + OpenH264 on PATH) and stream video when asked. */
  video?: boolean;
  /** Redraw a moving block 30 times a second (a screen that changes all the time). */
  animate?: boolean;
  log?: (line: string) => void;
}

export interface SimIdentity {
  deviceId: string;
  publicKey: string;
  privateKeyPkcs8: string;
  serverId: string;
  daemonPublicKeyB64: string;
  relay: { endpoint: string; useTls: boolean };
}

interface Connection {
  generation: number;
  ws: WebSocket;
  channel: SecureChannel | null;
  lastInboundMs: number;
  lastOutboundMs: number;
}

interface Session {
  sessionId: string;
  scopes: DeviceScope[];
}

interface ShellState {
  shellId: string;
  command: string;
  process: ChildProcess;
  running: boolean;
  exitCode: number | null;
  signal: string | null;
  totalBytes: number;
  firstOffset: number;
  chunks: Buffer[];
  retained: number;
  startedAtMs: number;
}

interface PushState {
  path: string;
  size: number;
  sha256: string;
  offset: number;
  handle: FileHandle;
  /** Chunk writes are serialized; acks follow each write. */
  writing: Promise<void>;
}

interface PullState {
  generation: number;
  acked: number;
  cancelled: boolean;
  wake: () => void;
}

interface LiveState {
  streamId: string;
  sessionId: string;
  timer: ReturnType<typeof setInterval> | null;
  /** H.264 stream (ADR-0076); null while streaming JPEG. */
  video: SimVideoStream | null;
  seq: number;
  unacked: number;
  lastVersion: number;
  lastSentMs: number;
  maxEdge: number;
  quality: number;
  /** `DeviceDisplay.id` or "all"; undefined = the primary display. */
  display?: string;
}

const CAPABILITIES_DESKTOP: DeviceCapability[] = [
  "screen",
  "live",
  "input",
  "a11y_tree",
  "open",
  "wait_for",
  "shell",
  "files",
];
const CAPABILITIES_PHONE: DeviceCapability[] = [
  "screen",
  "live",
  "touch",
  "a11y_tree",
  "open",
  "buttons",
  "wait_for",
  "files",
];

const FS_ERROR_CODES: Record<string, string> = {
  ENOENT: "not_found",
  EEXIST: "exists",
  ENOSPC: "no_space",
};

function entryType(entry: {
  isDirectory(): boolean;
  isFile(): boolean;
  isSymbolicLink(): boolean;
}) {
  if (entry.isDirectory()) return "dir";
  if (entry.isFile()) return "file";
  return entry.isSymbolicLink() ? "symlink" : "other";
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const out = new Uint8Array(bytes.byteLength);
  out.set(bytes);
  return out.buffer;
}

async function sha256File(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

export function parseDevicePairingLink(link: string): DevicePairingOffer {
  if (!link.startsWith(DEVICE_PAIRING_LINK_PREFIX)) throw new Error("Not a device pairing link");
  const json = Buffer.from(link.slice(DEVICE_PAIRING_LINK_PREFIX.length), "base64url").toString(
    "utf8",
  );
  return DevicePairingOfferSchema.parse(JSON.parse(json));
}

/** `ABCD-EFGH` → the pairing link, via the relay (docs/remote-devices-protocol.md § Pairing). */
export async function resolveSetupCode(
  relay: { endpoint: string; useTls: boolean },
  code: string,
): Promise<string> {
  const clean = code.replace(/-/g, "").toUpperCase();
  const response = await fetch(
    `${relay.useTls ? "https" : "http"}://${relay.endpoint}/device-pair/${clean}`,
  );
  if (response.status !== 200)
    throw new Error(`Unknown or expired setup code (${response.status})`);
  const body = (await response.json()) as { link: string };
  return body.link;
}

export class SimDeviceAgent {
  /** The primary display's screen. */
  readonly screen: SimScreen;
  /** Every display (one for a device without `displays`). */
  readonly desktop: SimDesktop;
  readonly filesRoot: string;
  policy: DevicePolicy;
  identity: SimIdentity | null = null;
  /** Owner-side audit lines (also written to `<dataDir>/audit.jsonl`). */
  readonly auditLines: Record<string, unknown>[] = [];
  /** Every request type the device served, in order (tests assert no screenshot after decline). */
  readonly served: string[] = [];
  private readonly sessions = new Map<string, Session>();
  private readonly shells = new Map<string, ShellState>();
  private readonly pushes = new Map<string, PushState>();
  private readonly pulls = new Map<string, PullState>();
  private readonly lives = new Map<string, LiveState>();
  private connection: Connection | null = null;
  /** `animate`: the screen's moving block (rendering is lazy, so it costs nothing unwatched). */
  private animation: ReturnType<typeof setInterval> | null = null;
  private generation = 0;
  private stopped = true;
  private attempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private onlineWaiters = new Set<() => void>();
  private online = false;
  /** Connection attempts so far (tests check that a disconnected device does not redial). */
  connects = 0;
  /**
   * `"Disconnected by {{host}}"` while the host refuses this device (ADR-0074 §5). The agent waits
   * on the parked socket for `device.welcome` instead of redialing.
   */
  hostDisconnected: string | null = null;
  private pairing: {
    offer: DevicePairingOffer;
    secretKey: Uint8Array;
    pkClient: string;
    nonceClient: string;
    confirm: (code: string) => Promise<boolean>;
    resolve: (identity: SimIdentity) => void;
    reject: (error: Error) => void;
    privateKey: KeyObject;
    publicKey: string;
  } | null = null;

  constructor(private readonly options: SimDeviceOptions) {
    if (!path.isAbsolute(options.dataDir)) throw new Error("dataDir must be absolute");
    this.filesRoot = path.join(options.dataDir, "files");
    mkdirSync(this.filesRoot, { recursive: true });
    mkdirSync(path.join(options.dataDir, ".partials"), { recursive: true });
    this.policy = {
      mode: "ask",
      allowShell: true,
      allowFiles: true,
      paused: false,
      ...options.policy,
    };
    const specs = options.displays?.length
      ? options.displays
      : [{ ...(options.screen ?? { width: 1920, height: 1080 }), x: 0, y: 0 }];
    const monitors = specs.map((spec, index) => ({
      id: String(index),
      spec,
      screen: new SimScreen({
        width: spec.width,
        height: spec.height,
        name: specs.length > 1 ? `${options.name} ${index + 1}` : options.name,
        saveDir: this.filesRoot,
      }),
    }));
    this.desktop = new SimDesktop(monitors);
    this.screen = monitors[0]!.screen;
    if (options.animate) this.animation = setInterval(() => this.screen.tick(), 33);
    const identityFile = path.join(options.dataDir, "identity.json");
    if (existsSync(identityFile))
      this.identity = JSON.parse(readFileSync(identityFile, "utf8")) as SimIdentity;
  }

  get isOnline(): boolean {
    return this.online;
  }

  get capabilities(): DeviceCapability[] {
    return this.options.formFactor === "phone" ? CAPABILITIES_PHONE : CAPABILITIES_DESKTOP;
  }

  /** Pairs with the offer in `link` (or a setup code resolved first) and stays connected. */
  async pair(
    link: string,
    confirm: (code: string) => Promise<boolean> = async () => true,
  ): Promise<SimIdentity> {
    const offer = parseDevicePairingLink(link);
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const raw = publicKey.export({ format: "jwk" }).x!;
    const ephemeral = createPairingEphemeral();
    const identity = await new Promise<SimIdentity>((resolve, reject) => {
      this.pairing = {
        offer,
        secretKey: ephemeral.secretKey,
        pkClient: ephemeral.publicKey,
        nonceClient: pairingBase64Url(randomBytes(32)),
        confirm,
        resolve,
        reject,
        privateKey,
        publicKey: raw,
      };
      this.stopped = false;
      void this.connect({
        serverId: offer.serverId,
        daemonPublicKeyB64: offer.daemonPublicKeyB64,
        relay: { endpoint: offer.relay.endpoint, useTls: offer.relay.useTls ?? true },
      });
    });
    return identity;
  }

  /** Connects with the stored identity and keeps reconnecting until `stop()`. */
  start(): void {
    if (!this.identity) throw new Error("Not paired");
    this.stopped = false;
    void this.connect(this.identity);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.animation) clearInterval(this.animation);
    this.animation = null;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    for (const live of this.lives.values()) this.endLive(live);
    this.lives.clear();
    for (const shell of this.shells.values()) if (shell.running) shell.process.kill("SIGKILL");
    this.connection?.ws.terminate();
    this.connection = null;
    this.online = false;
    if (this.heartbeat) clearInterval(this.heartbeat);
    for (const push of this.pushes.values()) await push.handle.close().catch(() => {});
    this.pushes.clear();
  }

  /** Waits until admitted (welcome received). */
  async waitOnline(timeoutMs = 30_000): Promise<void> {
    if (this.online) return;
    const sleep = wakeableSleep(timeoutMs);
    this.onlineWaiters.add(sleep.wake);
    await sleep.promise;
    this.onlineWaiters.delete(sleep.wake);
    if (!this.online) throw new Error(`${this.options.name} did not come online`);
  }

  /** The owner pressed Reconnect after the host disconnected this device. */
  ownerReconnect(): void {
    this.send({ type: "device.reconnect" });
  }

  /** Cuts the relay connection without a close handshake; the agent reconnects. */
  dropConnection(): void {
    this.connection?.ws.terminate();
  }

  /** The owner pressed Stop. */
  ownerStop(): void {
    for (const live of this.lives.values()) this.endLive(live);
    this.lives.clear();
    for (const pull of this.pulls.values()) {
      pull.cancelled = true;
      pull.wake();
    }
    this.sessions.clear();
    this.send({ type: "device.session.stopped", sessionId: null, reason: "owner_stop" });
    this.audit("owner_stop", true);
  }

  /** Any hello field changed (an iPhone plugged into an iOS host, battery…): `device.update`. */
  update(patch: Omit<z.infer<typeof DeviceUpdateSchema>, "type">): void {
    this.send({ type: "device.update", ...patch });
  }

  /** The owner changed a setting; the daemon learns it through `device.update`. */
  setPolicy(patch: Partial<DevicePolicy>): void {
    this.policy = { ...this.policy, ...patch };
    if (patch.paused) {
      this.sessions.clear();
      this.send({ type: "device.session.stopped", sessionId: null, reason: "paused" });
    }
    this.send({ type: "device.update", policy: this.policy });
    this.audit("policy_changed", true, JSON.stringify(patch));
  }

  get activeSessions(): number {
    return this.sessions.size;
  }

  // ── Connection ────────────────────────────────────────────────────────

  private async connect(peer: {
    serverId: string;
    daemonPublicKeyB64: string;
    relay: { endpoint: string; useTls: boolean };
  }) {
    if (this.stopped) return;
    this.connects++;
    const generation = ++this.generation;
    const connectionId = `${DEVICE_CONNECTION_ID_PREFIX}${randomBytes(16).toString("base64url")}`;
    const url = buildRelayWebSocketUrl({
      endpoint: peer.relay.endpoint,
      useTls: peer.relay.useTls,
      serverId: peer.serverId,
      role: "device",
      connectionId,
    });
    const ws = new WebSocket(url, { perMessageDeflate: false, handshakeTimeout: 10_000 });
    const connection: Connection = {
      generation,
      ws,
      channel: null,
      lastInboundMs: Date.now(),
      lastOutboundMs: Date.now(),
    };
    this.connection = connection;
    const transport: Transport = {
      send: (data) =>
        new Promise<void>((resolve, reject) => {
          ws.send(data, (error) => {
            if (error) reject(error);
            else resolve();
          });
        }),
      close: (code, reason) => ws.close(code, reason),
      onmessage: null,
      onclose: null,
      onerror: null,
    };
    ws.on("message", (data, isBinary) => {
      connection.lastInboundMs = Date.now();
      const buffer = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as ArrayBuffer);
      transport.onmessage?.({
        data: isBinary ? toArrayBuffer(buffer) : buffer.toString("utf8"),
        isBinary,
      });
    });
    ws.on("close", (code, reason) => {
      transport.onclose?.(code, reason.toString());
      this.disconnected(connection);
    });
    ws.on("error", (error) => transport.onerror?.(error));
    try {
      await new Promise<void>((resolve, reject) => {
        ws.once("open", () => resolve());
        ws.once("error", reject);
      });
      const channel = await openClientSecureChannel(transport, {
        daemonPublicKeyB64: peer.daemonPublicKeyB64,
        minimumMode: "protected",
        onHandshakeEvent: (event) => this.log(`handshake ${event.type}`),
        events: {
          // The promise resolves when the hello is sent; the channel is usable from onopen.
          onopen: () => {
            if (this.connection === connection && this.pairing) this.sendPairHello();
          },
          onmessage: (data) => {
            connection.lastInboundMs = Date.now();
            void this.receive(connection, data);
          },
        },
      });
      if (this.connection !== connection) return;
      connection.channel = channel;
    } catch (error) {
      this.log(`connect failed: ${error instanceof Error ? error.message : String(error)}`);
      ws.terminate();
    }
  }

  private disconnected(connection: Connection): void {
    if (this.connection !== connection) return;
    this.connection = null;
    this.online = false;
    for (const live of this.lives.values()) this.endLive(live);
    this.lives.clear();
    for (const pull of this.pulls.values()) {
      pull.cancelled = true;
      pull.wake();
    }
    if (this.stopped) return;
    const delay =
      this.options.reconnectDelayMs ??
      Math.min(30_000, 1_500 * 2 ** Math.min(this.attempt, 5)) * (0.8 + Math.random() * 0.4);
    this.attempt++;
    const peer =
      this.identity ??
      (this.pairing
        ? {
            serverId: this.pairing.offer.serverId,
            daemonPublicKeyB64: this.pairing.offer.daemonPublicKeyB64,
            relay: {
              endpoint: this.pairing.offer.relay.endpoint,
              useTls: this.pairing.offer.relay.useTls ?? true,
            },
          }
        : null);
    if (!peer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect(peer);
    }, delay);
  }

  private send(message: unknown): void {
    const connection = this.connection;
    if (!connection?.channel) return;
    connection.lastOutboundMs = Date.now();
    void connection.channel
      .send(JSON.stringify(message))
      .catch((error: unknown) => this.log(`send failed: ${String(error)}`));
  }

  private sendBinary(
    header: DeviceBinaryHeader,
    payload: Uint8Array,
    connection = this.connection,
  ): Promise<void> {
    if (!connection?.channel) return Promise.reject(new Error("offline"));
    connection.lastOutboundMs = Date.now();
    return connection.channel.send(toArrayBuffer(encodeDeviceBinaryFrame(header, payload)));
  }

  private respond(type: string, requestId: string, result: Record<string, unknown> = {}): void {
    this.send({
      type: type.replace(/\.request$/, ".response"),
      payload: { requestId, error: null, ...result },
    });
  }

  private fail(type: string, requestId: string, code: string, message: string): void {
    this.send({
      type: type.replace(/\.request$/, ".response"),
      payload: { requestId, error: { code, message } },
    });
  }

  private startHeartbeat(): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = setInterval(() => {
      const connection = this.connection;
      if (!connection) return;
      const now = Date.now();
      if (now - connection.lastInboundMs > DEVICE_HEARTBEAT_TIMEOUT_MS) connection.ws.terminate();
      else if (now - connection.lastOutboundMs >= DEVICE_HEARTBEAT_INTERVAL_MS)
        this.send({ type: "device.ping", ts: now });
    }, 5_000);
    this.heartbeat.unref?.();
  }

  // ── Pairing and admission ─────────────────────────────────────────────

  private sendPairHello(): void {
    const pairing = this.pairing!;
    this.send({
      type: "device.pair.hello",
      protocolVersion: DEVICE_PROTOCOL_VERSION,
      pk: pairing.offer.pk,
      pkClient: pairing.pkClient,
      nonceClient: pairing.nonceClient,
      publicKey: pairing.publicKey,
      info: this.info(),
      policy: this.policy,
    });
  }

  private info() {
    return {
      name: this.options.name,
      platform: this.options.platform ?? "linux",
      formFactor: this.options.formFactor ?? "desktop",
      osVersion: "sim-1",
      arch: process.arch,
      agentVersion: "0.12.5-sim",
    };
  }

  private sendHello(nonce: string, serverId: string): void {
    const identity = this.identity!;
    const key = createPrivateKey({
      key: Buffer.from(identity.privateKeyPkcs8, "base64"),
      format: "der",
      type: "pkcs8",
    });
    const signature = sign(
      null,
      Buffer.from(deviceAuthSignedText(serverId, nonce), "utf8"),
      key,
    ).toString("base64url");
    this.send({
      type: "device.hello",
      protocolVersion: DEVICE_PROTOCOL_VERSION,
      deviceId: identity.deviceId,
      publicKey: identity.publicKey,
      signature,
      info: this.info(),
      screen: { width: this.screen.width, height: this.screen.height, scale: 1 },
      capabilities: this.capabilities,
      policy: this.policy,
      fileRoots: [{ id: "files", path: this.filesRoot, label: "Files" }],
      status: { network: "ethernet" },
      ...(this.options.formFactor === "phone" ? {} : { features: this.features() }),
      ...(this.desktop.multi ? { displays: this.desktop.displays() } : {}),
    });
  }

  // oxlint-disable-next-line complexity -- one case per daemon message type
  private async receive(connection: Connection, data: string | ArrayBuffer): Promise<void> {
    if (this.connection !== connection) return;
    if (typeof data !== "string") {
      const frame = decodeDeviceBinaryFrame(new Uint8Array(data));
      if (frame?.header.type === "device.file.chunk")
        this.pushChunk(frame.header.transferId, frame.header.offset, frame.payload);
      return;
    }
    const parsed = DaemonToDeviceMessageSchema.safeParse(JSON.parse(data));
    if (!parsed.success) return;
    const message = parsed.data;
    switch (message.type) {
      case "device.challenge":
        if (this.pairing) return; // answered after the pairing result
        if (this.identity) this.sendHello(message.nonce, message.serverId);
        return;
      case "device.pair.challenge":
        return this.pairChallenge(message.nonceHost);
      case "device.pair.result":
        return this.pairResult(message);
      case "device.welcome":
        this.hostDisconnected = null;
        this.online = true;
        this.attempt = 0;
        this.startHeartbeat();
        for (const wake of this.onlineWaiters) wake();
        this.onlineWaiters.clear();
        this.log(`online as ${message.deviceId}`);
        this.resendShellExits();
        return;
      case "device.rejected":
        this.log(`rejected: ${message.reason}`);
        if (message.reason === "removed") this.stopped = true;
        if (message.reason === "host_disconnected") {
          // Mid-session the daemon closes the socket next and the redial is parked; during
          // admission this socket stays open and the next frame is the welcome.
          this.hostDisconnected = message.message;
          this.online = false;
          this.attempt = 0;
        }
        return;
      case "device.ping":
        this.send({ type: "device.pong", ts: message.ts });
        return;
      case "device.pong":
        return;
      case "device.session.request":
        return void this.sessionRequest(message);
      case "device.session.end":
        this.sessions.delete(message.sessionId);
        // Protocol: a session's end ends its live streams.
        for (const live of this.lives.values())
          if (live.sessionId === message.sessionId) {
            this.endLive(live);
            this.lives.delete(live.streamId);
          }
        this.audit("session_end", true, message.reason);
        return;
      case "device.file.pull.ack": {
        const pull = this.pulls.get(message.transferId);
        if (pull) {
          pull.acked = Math.max(pull.acked, message.offset);
          pull.wake();
        }
        return;
      }
      case "device.live.ack": {
        const live = this.lives.get(message.streamId);
        if (live?.video) live.video.ack(message.seq);
        else if (live) live.unacked = Math.max(0, live.unacked - 1);
        return;
      }
      case "device.live.keyframe":
        this.lives.get(message.streamId)?.video?.keyframe();
        return;
      case "device.live.feedback":
        this.lives.get(message.streamId)?.video?.feedback(message);
        return;
      default:
        return void this.request(connection, message as DeviceRequest);
    }
  }

  private async pairChallenge(nonceHost: string): Promise<void> {
    const pairing = this.pairing;
    if (!pairing) return;
    const code = derivePairingSas(
      pairing.secretKey,
      pairing.offer.pk,
      pairing.nonceClient,
      nonceHost,
      pairing.pkClient,
      pairing.offer.pk,
    );
    const accepted = await pairing.confirm(code);
    this.send({ type: "device.pair.confirm", pk: pairing.offer.pk, accepted });
  }

  private pairResult(
    message: Extract<DaemonToDeviceMessage, { type: "device.pair.result" }>,
  ): void {
    const pairing = this.pairing;
    if (!pairing) return;
    this.pairing = null;
    if (!message.ok || !message.deviceId) {
      this.stopped = true;
      pairing.reject(new Error(`Pairing failed: ${message.reason ?? "unknown"}`));
      return;
    }
    const identity: SimIdentity = {
      deviceId: message.deviceId,
      publicKey: pairing.publicKey,
      privateKeyPkcs8: pairing.privateKey
        .export({ format: "der", type: "pkcs8" })
        .toString("base64"),
      serverId: pairing.offer.serverId,
      daemonPublicKeyB64: pairing.offer.daemonPublicKeyB64,
      relay: { endpoint: pairing.offer.relay.endpoint, useTls: pairing.offer.relay.useTls ?? true },
    };
    this.identity = identity;
    writeFileSync(path.join(this.options.dataDir, "identity.json"), JSON.stringify(identity), {
      mode: 0o600,
    });
    this.audit("paired", true, message.deviceId);
    pairing.resolve(identity);
  }

  // ── Sessions ──────────────────────────────────────────────────────────

  private async sessionRequest(
    message: Extract<DaemonToDeviceMessage, { type: "device.session.request" }>,
  ) {
    const answer = (granted: boolean, extra: { scopes?: DeviceScope[]; reason?: string }) => {
      this.send({
        type: "device.session.response",
        sessionId: message.sessionId,
        granted,
        ...extra,
      });
      this.audit(granted ? "consent_granted" : "consent_declined", granted, extra.reason);
      if (!granted || this.policy.mode === "ask")
        this.send({
          type: "device.audit",
          tsMs: Date.now(),
          action: granted ? "consent_granted" : "consent_declined",
          ...(extra.reason ? { detail: extra.reason } : {}),
        });
    };
    if (this.policy.paused) return answer(false, { reason: "paused" });
    const scopes = message.scopes.filter(
      (scope) =>
        (scope !== "shell" || this.policy.allowShell) &&
        (scope !== "files" || this.policy.allowFiles),
    );
    if (scopes.length === 0) return answer(false, { reason: "not_permitted" });
    if (this.policy.mode === "ask") {
      const decision = await Promise.race([
        Promise.resolve(
          this.options.consent?.({
            sessionId: message.sessionId,
            requester: message.requester,
            scopes,
          }) ?? { granted: true },
        ),
        new Promise<SimConsentAnswer>((resolve) =>
          setTimeout(() => resolve({ granted: false, reason: "timeout" }), message.timeoutMs),
        ),
      ]);
      if (decision === "ignore") {
        await new Promise((resolve) => setTimeout(resolve, message.timeoutMs));
        return answer(false, { reason: "timeout" });
      }
      if (!decision.granted) return answer(false, { reason: decision.reason ?? "declined" });
    }
    this.sessions.set(message.sessionId, { sessionId: message.sessionId, scopes });
    answer(true, { scopes });
  }

  // ── Commands ──────────────────────────────────────────────────────────

  private scopeFor(type: string): DeviceScope {
    if (type.startsWith("device.shell.")) return "shell";
    if (type.startsWith("device.file.")) return "files";
    if (
      type === "device.input.request" ||
      type === "device.clipboard.set.request" ||
      type === "device.open.request" ||
      type === "device.button.request"
    )
      return "input";
    return "screen";
  }

  private async request(connection: Connection, message: DeviceRequest): Promise<void> {
    const { type, requestId } = message;
    const session = this.sessions.get(message.sessionId);
    if (!session) return this.fail(type, requestId, "no_session", "No active session");
    const scope = this.scopeFor(type);
    if (scope === "shell" && !this.policy.allowShell)
      return this.fail(type, requestId, "not_permitted", "Shell is turned off on this device");
    if (scope === "files" && !this.policy.allowFiles)
      return this.fail(
        type,
        requestId,
        "not_permitted",
        "File transfer is turned off on this device",
      );
    if (!session.scopes.includes(scope))
      return this.fail(type, requestId, "not_permitted", `The session does not allow ${scope}`);
    this.served.push(type);
    try {
      await this.serve(connection, message);
    } catch (error) {
      const code = (error as { code?: string }).code ?? "";
      const wireCode =
        FS_ERROR_CODES[code] ?? (error as { wireCode?: string }).wireCode ?? "io_error";
      this.fail(type, requestId, wireCode, error instanceof Error ? error.message : String(error));
    }
  }

  private inRoot(file: string): string {
    const resolved = path.resolve(file);
    if (resolved !== this.filesRoot && !resolved.startsWith(`${this.filesRoot}${path.sep}`))
      throw Object.assign(new Error("Path is outside the allowed folders"), {
        wireCode: "not_permitted",
      });
    return resolved;
  }

  // oxlint-disable-next-line complexity -- one case per request type
  private async serve(connection: Connection, message: DeviceRequest): Promise<void> {
    const { requestId } = message;
    switch (message.type) {
      case "device.screenshot.request": {
        const shot = this.desktop.screenshot(message.display, {
          maxEdge: message.maxEdge,
          quality: message.quality,
          region: message.region,
        });
        await this.sendBinary(
          {
            type: "device.screenshot.response",
            payload: {
              requestId,
              error: null,
              mime: "image/jpeg",
              width: shot.width,
              height: shot.height,
              sourceX: shot.region.x,
              sourceY: shot.region.y,
              sourceWidth: shot.region.width,
              sourceHeight: shot.region.height,
            },
          },
          shot.jpeg,
          connection,
        );
        this.audit("screenshot", true);
        return;
      }
      case "device.input.request": {
        const monitor = this.desktop.apply(message.display, message.action);
        this.audit(
          `input.${message.action.kind}`,
          true,
          this.desktop.multi ? `display ${monitor.id}` : undefined,
        );
        return this.respond(message.type, requestId);
      }
      case "device.ui_tree.request": {
        const tree = this.desktop.uiTree(message.display, message.filter, message.maxNodes);
        return this.respond(message.type, requestId, {
          ...tree,
          screen: this.desktop.size(message.display),
        });
      }
      case "device.open.request":
        this.screen.open(message);
        return this.respond(message.type, requestId);
      case "device.button.request":
        this.screen.button(message.button);
        return this.respond(message.type, requestId);
      case "device.wait_for.request": {
        const deadline = Date.now() + message.timeoutMs;
        for (;;) {
          const node = this.screen.uiTree(message.text, 1).nodes[0];
          if (node || Date.now() >= deadline)
            return this.respond(message.type, requestId, {
              found: Boolean(node),
              ...(node ? { node } : {}),
            });
          await new Promise((resolve) => setTimeout(resolve, 200));
        }
      }
      case "device.shell.start.request":
        this.startShell(
          message.shellId,
          message.command,
          message.cwd ? this.inRoot(message.cwd) : this.filesRoot,
          message.env,
          Boolean(message.pty),
        );
        this.audit("shell_start", true);
        return this.respond(message.type, requestId, {
          pid: this.shells.get(message.shellId)?.process.pid ?? 0,
        });
      case "device.shell.input.request":
        this.shell(message.shellId).process.stdin?.write(message.data);
        return this.respond(message.type, requestId);
      case "device.shell.resize.request":
        this.shell(message.shellId);
        return this.respond(message.type, requestId);
      case "device.shell.kill.request":
        this.shell(message.shellId).process.kill(message.signal);
        return this.respond(message.type, requestId);
      case "device.shell.read.request": {
        const shell = this.shell(message.shellId);
        const from = Math.max(message.offset, shell.firstOffset);
        const all = Buffer.concat(shell.chunks);
        const slice = all.subarray(
          from - shell.firstOffset,
          from - shell.firstOffset + message.limit,
        );
        await this.sendBinary(
          {
            type: "device.shell.read.response",
            payload: {
              requestId,
              error: null,
              shellId: shell.shellId,
              offset: from,
              totalBytes: shell.totalBytes,
              firstRetainedOffset: shell.firstOffset,
              running: shell.running,
              exitCode: shell.exitCode,
            },
          },
          slice,
          connection,
        );
        return;
      }
      case "device.shell.list.request":
        return this.respond(message.type, requestId, {
          shells: [...this.shells.values()].map((shell) => ({
            shellId: shell.shellId,
            command: shell.command,
            running: shell.running,
            exitCode: shell.exitCode,
            outputBytes: shell.totalBytes,
            startedAtMs: shell.startedAtMs,
          })),
        });
      case "device.file.list.request": {
        const dir = this.inRoot(message.path);
        const names = await readdir(dir, { withFileTypes: true });
        const entries = await Promise.all(
          names.slice(0, 5000).map(async (entry) => {
            const info = await stat(path.join(dir, entry.name)).catch(() => null);
            return {
              name: entry.name,
              type: entryType(entry),
              size: info?.size ?? 0,
              mtimeMs: info?.mtimeMs ?? 0,
            };
          }),
        );
        return this.respond(message.type, requestId, { entries, truncated: names.length > 5000 });
      }
      case "device.file.stat.request": {
        const info = await stat(this.inRoot(message.path)).catch(() => null);
        return this.respond(
          message.type,
          requestId,
          info
            ? {
                exists: true,
                entry: {
                  name: path.basename(message.path),
                  type: info.isDirectory() ? "dir" : "file",
                  size: info.size,
                  mtimeMs: info.mtimeMs,
                },
              }
            : { exists: false },
        );
      }
      case "device.file.mkdir.request":
        await mkdir(this.inRoot(message.path), { recursive: true });
        return this.respond(message.type, requestId);
      case "device.file.push.begin.request":
        return this.pushBegin(message);
      case "device.file.push.commit.request":
        return this.pushCommit(message.transferId, requestId);
      case "device.file.pull.begin.request":
        return this.pullBegin(connection, message);
      case "device.file.cancel.request": {
        const pull = this.pulls.get(message.transferId);
        if (pull) {
          pull.cancelled = true;
          pull.wake();
        }
        const push = this.pushes.get(message.transferId);
        if (push) {
          this.pushes.delete(message.transferId);
          await push.handle.close().catch(() => {});
          await rm(this.partial(message.transferId), { force: true });
          await rm(`${this.partial(message.transferId)}.json`, { force: true });
        }
        return this.respond(message.type, requestId);
      }
      case "device.live.start.request":
        return this.respond(message.type, requestId, this.startLive(message.sessionId, message));
      case "device.clipboard.set.request":
        this.requireClipboard();
        if (message.text !== undefined) this.screen.setClipboard(message.text);
        this.audit("clipboard_set", true);
        return this.respond(message.type, requestId);
      case "device.clipboard.get.request":
        this.requireClipboard();
        return this.respond(message.type, requestId, { text: this.screen.clipboard });
      case "device.live.stop.request": {
        const live = this.lives.get(message.streamId);
        if (live) this.endLive(live);
        this.lives.delete(message.streamId);
        return this.respond(message.type, requestId);
      }
    }
  }

  // ── Shells ────────────────────────────────────────────────────────────

  private shell(shellId: string): ShellState {
    const shell = this.shells.get(shellId);
    if (!shell)
      throw Object.assign(new Error(`Unknown shell ${shellId}`), { wireCode: "not_found" });
    return shell;
  }

  private startShell(
    shellId: string,
    command: string,
    cwd: string,
    env: Record<string, string> | undefined,
    interactive: boolean,
  ) {
    const child = interactive
      ? spawn("/bin/sh", ["-i"], {
          cwd,
          env: { ...process.env, ...env },
          stdio: ["pipe", "pipe", "pipe"],
        })
      : spawn("/bin/sh", ["-c", command], {
          cwd,
          env: { ...process.env, ...env },
          stdio: ["pipe", "pipe", "pipe"],
        });
    const shell: ShellState = {
      shellId,
      command,
      process: child,
      running: true,
      exitCode: null,
      signal: null,
      totalBytes: 0,
      firstOffset: 0,
      chunks: [],
      retained: 0,
      startedAtMs: Date.now(),
    };
    this.shells.set(shellId, shell);
    const output = (data: Buffer) => {
      const offset = shell.totalBytes;
      shell.chunks.push(data);
      shell.retained += data.length;
      shell.totalBytes += data.length;
      while (shell.retained > DEVICE_SHELL_OUTPUT_RETAINED_BYTES && shell.chunks.length > 1) {
        const dropped = shell.chunks.shift()!;
        shell.retained -= dropped.length;
        shell.firstOffset += dropped.length;
      }
      void this.sendBinary({ type: "device.shell.output", shellId, offset }, data).catch(() => {});
    };
    child.stdout?.on("data", output);
    child.stderr?.on("data", output);
    child.on("close", (code, signal) => {
      shell.running = false;
      shell.exitCode = code;
      shell.signal = signal;
      this.send({
        type: "device.shell.exited",
        shellId,
        exitCode: code,
        signal,
        outputBytes: shell.totalBytes,
      });
    });
  }

  /** Exits that happened while offline reach the daemon on the next welcome. */
  private resendShellExits(): void {
    for (const shell of this.shells.values())
      if (!shell.running)
        this.send({
          type: "device.shell.exited",
          shellId: shell.shellId,
          exitCode: shell.exitCode,
          signal: shell.signal,
          outputBytes: shell.totalBytes,
        });
  }

  // ── Files ─────────────────────────────────────────────────────────────

  private partial(transferId: string): string {
    return path.join(
      this.options.dataDir,
      ".partials",
      `${transferId.replace(/[^A-Za-z0-9_-]/g, "_")}.part`,
    );
  }

  private async pushBegin(
    message: Extract<DeviceRequest, { type: "device.file.push.begin.request" }>,
  ) {
    const target = this.inRoot(message.path);
    if (!message.overwrite && existsSync(target))
      throw Object.assign(new Error("The file exists"), { wireCode: "exists" });
    const part = this.partial(message.transferId);
    const meta = { path: target, size: message.size, sha256: message.sha256 };
    let offset = 0;
    const existing = this.pushes.get(message.transferId);
    if (existing) {
      await existing.writing;
      await existing.handle.close().catch(() => {});
      this.pushes.delete(message.transferId);
    }
    const savedMeta = await readFile(`${part}.json`, "utf8")
      .then((text) => JSON.parse(text) as typeof meta)
      .catch(() => null);
    if (
      savedMeta &&
      savedMeta.size === meta.size &&
      savedMeta.sha256 === meta.sha256 &&
      savedMeta.path === meta.path
    ) {
      offset = (await stat(part).catch(() => null))?.size ?? 0;
    } else {
      await writeFile(`${part}.json`, JSON.stringify(meta));
      await writeFile(part, "");
    }
    const handle = await open(part, "r+");
    this.pushes.set(message.transferId, { ...meta, offset, handle, writing: Promise.resolve() });
    this.respond(message.type, message.requestId, { offset });
  }

  private pushChunk(transferId: string, offset: number, bytes: Uint8Array): void {
    const push = this.pushes.get(transferId);
    if (!push) return;
    if (offset !== push.offset) {
      this.send({ type: "device.file.push.ack", transferId, offset: push.offset });
      return;
    }
    push.offset += bytes.length;
    const copy = Buffer.from(bytes);
    push.writing = push.writing
      .then(() => push.handle.write(copy, 0, copy.length, offset))
      .then(() =>
        this.send({ type: "device.file.push.ack", transferId, offset: offset + copy.length }),
      );
  }

  private async pushCommit(transferId: string, requestId: string): Promise<void> {
    const push = this.pushes.get(transferId);
    if (!push) throw Object.assign(new Error("Unknown transfer"), { wireCode: "not_found" });
    await push.writing;
    await push.handle.close();
    this.pushes.delete(transferId);
    const part = this.partial(transferId);
    const sha256 = await sha256File(part);
    const size = (await stat(part)).size;
    if (sha256 !== push.sha256 || size !== push.size) {
      await rm(part, { force: true });
      await rm(`${part}.json`, { force: true });
      throw Object.assign(new Error("Checksum mismatch"), { wireCode: "checksum_mismatch" });
    }
    await mkdir(path.dirname(push.path), { recursive: true });
    await rename(part, push.path);
    await rm(`${part}.json`, { force: true });
    this.audit("file_push", true, path.basename(push.path));
    this.respond("device.file.push.commit.request", requestId, { size, sha256 });
  }

  private async pullBegin(
    connection: Connection,
    message: Extract<DeviceRequest, { type: "device.file.pull.begin.request" }>,
  ) {
    const file = this.inRoot(message.path);
    const info = await stat(file);
    if (!info.isFile()) throw Object.assign(new Error("Not a file"), { wireCode: "bad_request" });
    const sha256 = await sha256File(file);
    this.respond(message.type, message.requestId, {
      size: info.size,
      sha256,
      mtimeMs: info.mtimeMs,
    });
    const state: PullState = {
      generation: connection.generation,
      acked: message.offset,
      cancelled: false,
      wake: () => {},
    };
    this.pulls.get(message.transferId)?.wake();
    this.pulls.set(message.transferId, state);
    const handle = await open(file, "r");
    try {
      let sent = message.offset;
      while (sent < info.size) {
        if (state.cancelled || this.connection !== connection) return;
        if (sent - state.acked >= DEVICE_FILE_WINDOW_BYTES) {
          const sleep = wakeableSleep(1_000);
          state.wake = sleep.wake;
          await sleep.promise;
          continue;
        }
        const length = Math.min(DEVICE_FILE_CHUNK_BYTES, info.size - sent);
        const buffer = Buffer.allocUnsafe(length);
        await handle.read(buffer, 0, length, sent);
        await this.sendBinary(
          { type: "device.file.chunk", transferId: message.transferId, offset: sent },
          buffer,
          connection,
        );
        sent += length;
      }
      if (this.connection === connection && !state.cancelled) {
        this.send({
          type: "device.file.pull.done",
          transferId: message.transferId,
          size: info.size,
        });
        this.audit("file_pull", true, path.basename(file));
      }
    } catch {
      // The connection dropped; the daemon begins again from what it holds.
    } finally {
      await handle.close();
      if (this.pulls.get(message.transferId) === state) this.pulls.delete(message.transferId);
    }
  }

  // ── Live view ─────────────────────────────────────────────────────────

  private features() {
    return {
      ...(this.desktop.multi ? { displays: true, allDisplays: true } : {}),
      cursor: true,
      clipboardText: true,
      pointerButtons: true,
      pixelScroll: true,
      ...(this.options.video && simH264Available()
        ? {
            videoEncoders: [
              {
                codec: "h264",
                api: "openh264",
                hardware: false,
                profiles: ["constrained_baseline"],
                maxFps: 60,
              },
            ],
          }
        : {}),
    };
  }

  private requireClipboard(): void {
    if (this.policy.allowClipboard !== true)
      throw Object.assign(new Error("Clipboard sharing is turned off on this device"), {
        wireCode: "not_permitted",
      });
  }

  private endLive(live: LiveState): void {
    if (live.timer) clearInterval(live.timer);
    live.timer = null;
    live.video?.stop();
    live.video = null;
  }

  /** Starts (or retunes) a stream; H.264 when asked and available, else JPEG. */
  private startLive(
    sessionId: string,
    request: Extract<DeviceRequest, { type: "device.live.start.request" }>,
  ): Record<string, unknown> {
    const { streamId, maxFps, maxEdge, quality } = request;
    const previous = this.lives.get(streamId);
    if (previous) this.endLive(previous);
    const live: LiveState = {
      streamId,
      sessionId,
      timer: null,
      video: null,
      seq: 0,
      unacked: 0,
      lastVersion: 0,
      lastSentMs: 0,
      maxEdge,
      quality,
      ...(request.display ? { display: request.display } : {}),
    };
    this.desktop.monitor(request.display === SIM_ALL_DISPLAYS ? undefined : request.display);
    this.lives.set(streamId, live);
    // The simulated encoder films the primary display only; other displays stream JPEG.
    const primary = !request.display || request.display === this.desktop.monitors[0]!.id;
    if (request.codec === "h264" && primary && this.options.video && simH264Available()) {
      live.video = new SimVideoStream({
        streamId,
        fps: maxFps,
        minKbps: request.minKbps ?? 500,
        maxKbps: request.maxKbps ?? 8_000,
        maxEdge: Math.min(request.videoMaxEdge ?? 1920, 1280),
        cursor: request.cursor === true,
        clipboard: request.clipboard === true && this.policy.allowClipboard === true,
        screen: this.screen,
        sendBinary: (header, payload) => this.sendBinary(header, payload),
        sendJson: (message) => this.send(message),
        onFailed: (reason) => {
          // The encoder died: the same stream goes on as JPEG (protocol § H.264 video).
          this.log(`h264 encoder failed, streaming JPEG: ${reason}`);
          if (this.lives.get(streamId) !== live) return;
          live.video?.stop();
          live.video = null;
          this.startJpeg(live, Math.min(maxFps, 20));
        },
      });
      return live.video.info;
    }
    this.startJpeg(live, maxFps);
    return { codec: "jpeg" };
  }

  private startJpeg(live: LiveState, maxFps: number): void {
    live.timer = setInterval(
      () => {
        const now = Date.now();
        if (live.unacked >= DEVICE_LIVE_MAX_UNACKED_FRAMES) return;
        const version = this.desktop.version(live.display);
        if (live.lastVersion === version && now - live.lastSentMs < 2_000) return;
        const shot = this.desktop.screenshot(live.display, {
          maxEdge: live.maxEdge,
          quality: live.quality,
        });
        live.lastVersion = version;
        live.lastSentMs = now;
        live.unacked++;
        void this.sendBinary(
          {
            type: "device.live.frame",
            streamId: live.streamId,
            seq: live.seq++,
            mime: "image/jpeg",
            width: shot.width,
            height: shot.height,
            sourceX: 0,
            sourceY: 0,
            sourceWidth: shot.region.width,
            sourceHeight: shot.region.height,
            capturedAtMs: now,
          },
          shot.jpeg,
        ).catch(() => {});
      },
      Math.max(250, Math.round(1000 / maxFps)),
    );
  }

  // ── Audit ─────────────────────────────────────────────────────────────

  private audit(action: string, ok: boolean, detail?: string): void {
    const line = { ts_ms: Date.now(), action, ok, ...(detail ? { detail } : {}) };
    this.auditLines.push(line);
    void appendFile(
      path.join(this.options.dataDir, "audit.jsonl"),
      `${JSON.stringify(line)}\n`,
    ).catch(() => {});
  }

  private log(line: string): void {
    this.options.log?.(`[sim ${this.options.name}] ${line}`);
  }
}
