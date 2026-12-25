// The Remote devices engine (spec 45, ADR-0072): device admission and pairing, the registry,
// sessions and lease, commands, transfers, shells, live view and the audit log. Agent tools
// (agent-tools.ts) and app RPCs (rpc.ts) are thin layers over this class.
import { createPublicKey, randomBytes, verify } from "node:crypto";
import {
  DEVICE_CLOSE_REMOVED,
  DEVICE_CLOSE_REPLACED,
  DEVICE_FILE_CHUNK_BYTES,
  DEVICE_FILE_WINDOW_BYTES,
  DEVICE_HEARTBEAT_INTERVAL_MS,
  DEVICE_MAX_MESSAGE_BYTES,
  DEVICE_PROTOCOL_VERSION,
  DEVICE_LIVE_MAX_FPS,
  DEVICE_SCREENSHOT_MAX_EDGE,
  DEVICE_VIDEO_MAX_FPS,
  DEVICE_VIDEO_MIN_KBPS,
  deviceAuthSignedText,
  type DeviceBinaryHeader,
  type DeviceCapability,
  type DeviceDisplay,
  type DeviceFeatures,
  type DeviceHello,
  type DeviceInputAction,
  type DeviceRect,
  type DeviceScope,
  type DeviceScreen,
  type DeviceToDaemonMessage,
  type DeviceUiNode,
} from "@jagentdesk/protocol/remote-devices/wire";
import type { Logger } from "pino";
import type {
  DeviceSocket,
  DeviceSocketMetadata,
  RemoteDevicesHost,
} from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import { AuditLog, type AuditEntry } from "./audit.js";
import { fullScreenMapping, toDevicePoint, type ScreenshotMapping } from "./coords.js";
import { resolveDisplayChoice, type DisplayChoice } from "./displays.js";
import {
  DeviceLink,
  DeviceRequestError,
  type DeviceInbound,
  type DeviceRequestOptions,
} from "./device-link.js";
import { DevicePairing, type PairingDeps, type PairingView } from "./pairing.js";
import { DeviceRegistry } from "./registry.js";
import { sensitiveAtPoint, sensitiveNode } from "./sensitive.js";
import {
  DeviceSessions,
  type DeviceActor,
  type DeviceSession,
  type SessionEvent,
} from "./sessions.js";
import { ShellTable, type ShellOutputSlice } from "./shells.js";
import { TransferEngine, type TransferView } from "./transfers.js";
import { wakeableSleep } from "./wake.js";
import {
  DEVICE_MESSAGES,
  DeviceToolError,
  isChildUsable,
  parseTargetKey,
  type DeviceRecord,
  type DeviceTarget,
} from "./types.js";

/** What the app lists (`remote_devices.list`), one entry per device and per iOS host child. */
export interface DeviceView {
  key: string;
  deviceId: string;
  childId: string | null;
  name: string;
  platform: string;
  formFactor: string;
  osVersion: string;
  model: string | null;
  agentVersion: string;
  online: boolean;
  /** `online`, `offline`, `in_use`, `waiting_for_owner`. */
  state: "online" | "offline" | "in_use" | "waiting_for_owner";
  /** The agent holding the lease, else the person when their input is on. */
  inUseBy: { kind: "agent"; agentId: string; agentTitle: string } | { kind: "user" } | null;
  /** Disconnect in the app: offline and refused until Reconnect (ADR-0074 §5). */
  disconnectedByHost: boolean;
  /** The person took control (their input is on, next to any agent). */
  userControl: boolean;
  /** Pause agent: every agent call on this target fails with "Paused by the user". */
  agentPaused: boolean;
  lastSeenMs: number;
  pairedAtMs: number;
  policy: DeviceRecord["policy"];
  capabilities: DeviceCapability[];
  fileRoots: DeviceRecord["fileRoots"];
  screen: DeviceScreen | null;
  status: DeviceRecord["status"] | null;
  /** iOS host child state (`ready`, `passcode_needed`, …). */
  childState: string | null;
  resignDueInDays: number | null;
  /** Video encoders, cursor, clipboard, pointer and display abilities (ADR-0076). */
  features?: DeviceFeatures;
  displays?: DeviceDisplay[];
}

export interface ScreenshotResult {
  jpeg: Uint8Array;
  mapping: ScreenshotMapping;
  /** The display the picture shows when the call named one (ADR-0082 §3). */
  display?: DisplayChoice;
}

export interface PermissionAsk {
  name: string;
  title: string;
  description: string;
  input: Record<string, unknown>;
}

export interface RemoteDevicesDeps {
  home: string;
  logger: Logger;
  host: RemoteDevicesHost;
  /** Push to every trusted app session. */
  broadcast(message: { type: string; payload: unknown }): void;
  /**
   * The JAgentDesk permission card for `agentId` (spec 04.21); resolves true when allowed. Only
   * sensitive on-screen actions ask here, so `PermissionAsk` has no remote target: standing
   * approvals (ADR-0096 §5, spec 45.3) never answer them.
   */
  requestPermission(agentId: string, ask: PermissionAsk): Promise<boolean>;
  /** Overrides for tests. */
  consentTimeoutMs?: number;
  leaseIdleMs?: number;
  maxWaitForDeviceMs?: number;
  publishCode?: PairingDeps["publishCode"];
}

const ADMISSION_TIMEOUT_MS = 30_000;
/** A device may sit on the pairing screen while the owner reads it. */
const PAIRING_TIMEOUT_MS = 15 * 60_000;
/** An agent's tool result notes the person's input sent within this window (ADR-0074 §1). */
export const USER_ACTIVE_WINDOW_MS = 5_000;
/**
 * How long an input step that left but is not answered yet holds the next one. Answers take
 * well under a second even on a congested 2 Mbit/s link; beyond this the next step goes out behind
 * it on the wire.
 */
export const INPUT_STALL_MS = 1_000;
const SCREEN_SCOPES: DeviceScope[] = ["screen"];
const INPUT_SCOPES: DeviceScope[] = ["screen", "input"];

export type LiveCodec = "h264" | "jpeg";

/** What one viewer asks of a live stream (`remote_devices.live.start`). */
export interface LiveOptions {
  maxFps: number;
  /** Codecs the viewer decodes; absent = JPEG only. */
  codecs?: LiveCodec[];
  maxKbps?: number;
  videoMaxEdge?: number;
  cursor?: boolean;
  clipboard?: boolean;
  display?: string;
}

/** One app session watching a stream; each callback is its own fan-out (rpc.ts). */
export interface LiveViewer {
  frame(frame: LiveFrame): void;
  video(packet: LiveVideoPacket): void;
  cursor(cursor: LiveCursor): void;
  clipboard(change: LiveClipboard): void;
}

/** What the stream asks the device for: the viewers' options merged. */
interface LiveWant {
  codec: LiveCodec;
  maxFps: number;
  maxKbps?: number;
  videoMaxEdge?: number;
  cursor: boolean;
  clipboard: boolean;
  display?: string;
}

interface LiveStream {
  streamId: string;
  key: string;
  /** Null while the person's session is being upgraded (screen → screen,input). */
  session: DeviceSession | null;
  subscribers: Map<string, LiveViewer>;
  /** What each subscriber asked for; the stream runs at the most any of them needs. */
  options: Map<string, LiveOptions>;
  want: LiveWant;
  /** What the device answered (`device.live.start.response`). */
  running: LiveStartResult;
  /** Last pointer per shape, so a viewer that joins later can draw it (ADR-0076 §2). */
  cursorShapes: Map<string, LiveCursor>;
  lastCursor: LiveCursor | null;
  /** Latest `live.feedback` of each subscriber, combined for the device. */
  feedback: Map<string, LiveFeedback>;
}

export interface LiveStartResult {
  streamId: string;
  codec: LiveCodec;
  codecString?: string;
  width?: number;
  height?: number;
}

/** Device rate control as the agent reports it in each frame (ADR-0074 §2). */
export type LiveFrameStats = NonNullable<
  Extract<DeviceBinaryHeader, { type: "device.live.frame" }>["stats"]
>;

export interface LiveFrame {
  deviceKey: string;
  streamId: string;
  seq: number;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  jpeg: Uint8Array;
  capturedAtMs?: number;
  stats?: LiveFrameStats;
}

/** One H.264 access unit (`device.live.video`, ADR-0076). */
export interface LiveVideoPacket {
  deviceKey: string;
  streamId: string;
  seq: number;
  codec: string;
  keyframe: boolean;
  tsUs: number;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  codecString?: string;
  avcC?: string;
  data: Uint8Array;
  capturedAtMs?: number;
  stats?: LiveFrameStats;
}

/** The device pointer (`device.live.cursor`); `png` only when the shape is new. */
export interface LiveCursor {
  deviceKey: string;
  streamId: string;
  x: number;
  y: number;
  visible: boolean;
  shapeId?: string;
  width?: number;
  height?: number;
  hotX?: number;
  hotY?: number;
  scale?: number;
  png?: Uint8Array;
}

export interface LiveClipboard {
  deviceKey: string;
  text?: string;
  imagePngBase64?: string;
}

/** A viewer's numbers (`remote_devices.live.feedback`) plus its session's queue in the daemon. */
export interface LiveFeedback {
  latencyMs?: number;
  rttMs?: number;
  decodeMs?: number;
  fps?: number;
  kbps?: number;
  dropped?: number;
  maxKbps?: number;
  queuedBytes?: number;
}

function hasH264(features: DeviceFeatures | undefined): boolean {
  return features?.videoEncoders?.some((encoder) => encoder.codec === "h264") === true;
}

/**
 * The viewers' options merged into one request: H.264 only when every viewer decodes it and the
 * device can encode it; the highest rate anyone asks for (capped per codec); the lowest bitrate
 * ceiling; the pointer and clipboard when anyone wants them and the device has them.
 */
export function mergeLiveOptions(
  options: Iterable<LiveOptions>,
  features: DeviceFeatures | undefined,
): LiveWant {
  const list = [...options];
  const h264 =
    hasH264(features) &&
    list.length > 0 &&
    list.every((option) => option.codecs?.includes("h264") === true);
  const codec: LiveCodec = h264 ? "h264" : "jpeg";
  const fps = Math.max(0.1, ...list.map((option) => option.maxFps));
  const ceilings = list.flatMap((option) => (option.maxKbps ? [option.maxKbps] : []));
  const edges = list.flatMap((option) => (option.videoMaxEdge ? [option.videoMaxEdge] : []));
  let display: string | undefined;
  for (const option of list) if (option.display) display = option.display;
  return {
    codec,
    maxFps: Math.min(fps, codec === "h264" ? DEVICE_VIDEO_MAX_FPS : DEVICE_LIVE_MAX_FPS),
    ...(ceilings.length > 0 ? { maxKbps: Math.min(...ceilings) } : {}),
    ...(edges.length > 0 ? { videoMaxEdge: Math.max(...edges) } : {}),
    cursor: features?.cursor === true && list.some((option) => option.cursor),
    clipboard:
      (features?.clipboardText === true || features?.clipboardImage === true) &&
      list.some((option) => option.clipboard),
    ...(display && features?.displays ? { display } : {}),
  };
}

/** Viewers' feedback combined the way the device's rate control should see it: the worst. */
export function mergeLiveFeedback(entries: Iterable<LiveFeedback>): LiveFeedback {
  const list = [...entries];
  const pick = (field: keyof LiveFeedback, how: "max" | "min" | "sum") => {
    const values = list.flatMap((entry) =>
      typeof entry[field] === "number" ? [entry[field]] : [],
    );
    if (values.length === 0) return {};
    let value: number;
    if (how === "sum") value = values.reduce((sum, item) => sum + item, 0);
    else value = how === "max" ? Math.max(...values) : Math.min(...values);
    return { [field]: value };
  };
  return {
    ...pick("latencyMs", "max"),
    ...pick("rttMs", "max"),
    ...pick("decodeMs", "max"),
    ...pick("fps", "min"),
    ...pick("kbps", "min"),
    ...pick("dropped", "sum"),
    ...pick("maxKbps", "min"),
    ...pick("queuedBytes", "max"),
  };
}

function verifyDeviceSignature(publicKey: string, text: string, signature: string): boolean {
  try {
    const key = createPublicKey({
      format: "jwk",
      key: { kty: "OKP", crv: "Ed25519", x: publicKey },
    });
    return verify(null, Buffer.from(text, "utf8"), key, Buffer.from(signature, "base64url"));
  } catch {
    return false;
  }
}

function liveStartRequest(stream: LiveStream, session: DeviceSession, target: DeviceTarget) {
  const want = stream.want;
  return {
    type: "device.live.start.request" as const,
    sessionId: session.sessionId,
    ...(target.childId ? { target: target.childId } : {}),
    streamId: stream.streamId,
    maxFps: want.maxFps,
    maxEdge: DEVICE_SCREENSHOT_MAX_EDGE,
    // The starting (and best) quality; agents from v0.12.7 lower it while the link is congested.
    quality: 60,
    // H.264 (ADR-0076): the JPEG fields above stay, so a device whose encoder fails answers
    // `codec: "jpeg"` and streams JPEG.
    ...(want.codec === "h264"
      ? {
          codec: "h264" as const,
          minKbps: DEVICE_VIDEO_MIN_KBPS,
          ...(want.maxKbps ? { maxKbps: want.maxKbps } : {}),
          ...(want.videoMaxEdge ? { videoMaxEdge: want.videoMaxEdge } : {}),
        }
      : {}),
    ...(want.cursor ? { cursor: true } : {}),
    ...(want.clipboard ? { clipboard: true } : {}),
    ...(want.display ? { display: want.display } : {}),
  };
}

/**
 * Input the device can take: held buttons need `features.pointerButtons`; pixel scrolling becomes
 * wheel notches (100 px each) on devices without `features.pixelScroll`.
 */
export function forDevice(
  action: DeviceInputAction,
  features: DeviceFeatures | undefined,
): DeviceInputAction {
  if ((action.kind === "button_down" || action.kind === "button_up") && !features?.pointerButtons)
    throw new DeviceToolError("not_supported", "This device cannot hold a mouse button");
  if (action.kind === "scroll" && action.unit === "pixel" && !features?.pixelScroll) {
    const { unit: _unit, ...rest } = action;
    return { ...rest, dx: action.dx / 100, dy: action.dy / 100 };
  }
  return action;
}

function requireCapability(
  record: { capabilities: DeviceCapability[] },
  capability: DeviceCapability,
) {
  if (!record.capabilities.includes(capability))
    throw new DeviceToolError("not_supported", `This device does not support ${capability}`);
}

export class RemoteDevicesService {
  readonly registry: DeviceRegistry;
  readonly audit: AuditLog;
  readonly pairing: DevicePairing;
  readonly sessions: DeviceSessions;
  readonly transfers: TransferEngine;
  readonly shells = new ShellTable();
  private readonly links = new Map<string, DeviceLink>();
  private readonly onlineWaiters = new Map<string, Set<() => void>>();
  /** `${actorKey}|${deviceKey}` → mapping of that actor's last screenshot. */
  private readonly mappings = new Map<string, ScreenshotMapping>();
  private readonly live = new Map<string, LiveStream>();
  private readonly unattached = new Set<DeviceLink>();
  /** Device id → its socket parked with `host_disconnected`, kept so Reconnect is instant. */
  private readonly parked = new Map<string, { link: DeviceLink; hello: DeviceHello }>();
  /**
   * Target key → tail of its input queue. The person's and the agents' input actions run one at a
   * time in arrival order, so a click never lands in the middle of another actor's typing.
   */
  private readonly inputQueues = new Map<string, Promise<unknown>>();
  /** Target key → when the person last sent input. */
  private readonly userInputAtMs = new Map<string, number>();
  /** Target key → timer that clears "In use by you" 5 s after the person's last input. */
  private readonly userIdleTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Shell id → the read of its missed output under way (one at a time per shell). */
  private readonly shellCatchUps = new Map<string, Promise<void>>();
  private removeHandler: (() => void) | null = null;
  private readonly log: Logger;

  constructor(private readonly deps: RemoteDevicesDeps) {
    this.log = deps.logger;
    this.registry = new DeviceRegistry(deps.home);
    this.audit = new AuditLog(deps.home);
    this.audit.onAppend((entry) =>
      deps.broadcast({ type: "remote_devices.activity.appended", payload: { entry } }),
    );
    this.pairing = new DevicePairing({
      context: () => deps.host.offerContext(),
      logger: deps.logger,
      changed: (offer) =>
        deps.broadcast({ type: "remote_devices.pairing.changed", payload: { offer } }),
      completed: (pairing) => this.completePairing(pairing),
      publishCode: deps.publishCode,
    });
    this.sessions = new DeviceSessions({
      link: (deviceId) => this.links.get(deviceId) ?? null,
      hostName: () => deps.host.offerContext().hostName,
      changed: (event) => this.sessionChanged(event),
      consentTimeoutMs: deps.consentTimeoutMs,
      idleMs: deps.leaseIdleMs,
    });
    this.transfers = new TransferEngine({
      logger: deps.logger,
      waitForLink: (deviceId, timeoutMs) => this.waitForLink(deviceId, timeoutMs),
      changed: (transfer) =>
        deps.broadcast({ type: "remote_devices.transfer.changed", payload: { transfer } }),
      maxWaitForDeviceMs: deps.maxWaitForDeviceMs,
    });
  }

  start(): void {
    this.removeHandler ??= this.deps.host.ingress.setHandler((socket, metadata) =>
      this.attach(socket, metadata),
    );
  }

  stop(): void {
    this.removeHandler?.();
    this.removeHandler = null;
    this.pairing.stop();
    this.sessions.stop();
    for (const timer of this.userIdleTimers.values()) clearTimeout(timer);
    this.userIdleTimers.clear();
    for (const link of [
      ...this.links.values(),
      ...this.unattached,
      ...[...this.parked.values()].map((entry) => entry.link),
    ])
      link.close(1001, "Daemon stopping");
    this.links.clear();
    this.unattached.clear();
    this.parked.clear();
  }

  // ── Admission ─────────────────────────────────────────────────────────

  attach(socket: DeviceSocket, metadata: DeviceSocketMetadata): void {
    const link = new DeviceLink(socket, metadata.connectionId, this.log);
    this.log.info({ connectionId: metadata.connectionId }, "remote_device_socket_attached");
    this.unattached.add(link);
    let nonce = "";
    let pairing = false;
    const challenge = () => {
      nonce = randomBytes(32).toString("base64url");
      void link
        .sendJson({
          type: "device.challenge",
          protocolVersion: DEVICE_PROTOCOL_VERSION,
          serverId: this.deps.host.offerContext().serverId,
          nonce,
        })
        .catch(() => {});
    };
    let deadline = setTimeout(() => link.close(4001, "Admission timeout"), ADMISSION_TIMEOUT_MS);
    deadline.unref?.();
    const stopListening = link.onInbound((inbound) => {
      if (inbound.kind !== "json") return;
      const message = inbound.message;
      if (message.type === "device.pair.hello") {
        pairing = true;
        clearTimeout(deadline);
        deadline = setTimeout(() => link.close(4001, "Pairing timeout"), PAIRING_TIMEOUT_MS);
        deadline.unref?.();
        this.pairing.hello(link, message);
        return;
      }
      if (message.type === "device.pair.confirm") {
        if (pairing) this.pairing.deviceConfirm(link, message.pk, message.accepted);
        return;
      }
      if (message.type === "device.hello") {
        clearTimeout(deadline);
        stopListening();
        this.unattached.delete(link);
        this.admit(link, message, nonce);
      }
    });
    link.onClose(() => {
      clearTimeout(deadline);
      this.unattached.delete(link);
    });
    (link as DeviceLink & { reissueChallenge?: () => void }).reissueChallenge = challenge;
    challenge();
  }

  private completePairing(pairing: Parameters<PairingDeps["completed"]>[0]): void {
    const deviceId = `dvc_${randomBytes(12).toString("base64url")}`;
    const now = Date.now();
    this.registry.put({
      deviceId,
      publicKey: pairing.publicKey,
      info: pairing.info,
      pairedAtMs: now,
      lastSeenMs: now,
      policy: pairing.policy,
      capabilities: [],
      fileRoots: [],
    });
    this.audit.append({
      device_id: deviceId,
      actor: "user",
      action: "paired",
      ok: true,
      detail: pairing.info.platform,
    });
    pairing.finish(deviceId);
    // The same socket continues with admission (docs/remote-devices-protocol.md § Pairing).
    (pairing.link as DeviceLink & { reissueChallenge?: () => void }).reissueChallenge?.();
    this.emitDevice(deviceId);
  }

  private admit(link: DeviceLink, hello: DeviceHello, nonce: string): void {
    const reject = (reason: string, message: string) => {
      this.log.warn({ connectionId: link.connectionId, reason }, "remote_device_rejected");
      void link
        .sendJson({ type: "device.rejected", reason, message })
        .catch(() => {})
        .finally(() => link.close(reason === "removed" ? DEVICE_CLOSE_REMOVED : 4001, reason));
    };
    if (hello.protocolVersion !== DEVICE_PROTOCOL_VERSION)
      return reject("protocol_version", "Update the device agent");
    const record = this.registry.get(hello.deviceId);
    if (!record || record.publicKey !== hello.publicKey)
      return reject(
        record ? "bad_signature" : "removed",
        "This device is not paired with this host",
      );
    const serverId = this.deps.host.offerContext().serverId;
    if (
      !nonce ||
      !verifyDeviceSignature(
        record.publicKey,
        deviceAuthSignedText(serverId, nonce),
        hello.signature,
      )
    )
      return reject("bad_signature", "Signature check failed");
    if (record.disconnectedByHost) return this.park(link, record.deviceId, hello);
    this.accept(link, record.deviceId, hello);
  }

  /**
   * Disconnect (ADR-0074 §5): refuse the device with `host_disconnected` but keep its socket, so
   * the device does not redial and Reconnect (here or on the device) takes effect at once.
   */
  private park(link: DeviceLink, deviceId: string, hello: DeviceHello): void {
    const previous = this.parked.get(deviceId);
    if (previous && previous.link !== link)
      previous.link.close(DEVICE_CLOSE_REPLACED, "Replaced by a newer connection");
    this.parked.set(deviceId, { link, hello });
    this.log.info({ deviceId }, "remote_device_parked_host_disconnected");
    void link
      .sendJson({
        type: "device.rejected",
        reason: "host_disconnected",
        message: `Disconnected by ${this.deps.host.offerContext().hostName}`,
      })
      .catch(() => {});
    const stop = link.onInbound((inbound) => {
      if (inbound.kind !== "json" || inbound.message.type !== "device.reconnect") return;
      stop();
      this.audit.append({ device_id: deviceId, actor: "owner", action: "reconnected", ok: true });
      this.reconnect(deviceId, "owner");
    });
    link.onClose(() => {
      if (this.parked.get(deviceId)?.link === link) this.parked.delete(deviceId);
    });
  }

  private accept(link: DeviceLink, deviceId: string, hello: DeviceHello): void {
    const record = this.registry.get(deviceId);
    if (!record) return link.close(DEVICE_CLOSE_REMOVED, "removed");
    const serverId = this.deps.host.offerContext().serverId;
    const previous = this.links.get(record.deviceId);
    if (previous && previous !== link)
      previous.close(DEVICE_CLOSE_REPLACED, "Replaced by a newer connection");
    this.links.set(record.deviceId, link);
    this.registry.update(record.deviceId, {
      info: hello.info,
      policy: hello.policy,
      capabilities: hello.capabilities,
      fileRoots: hello.fileRoots,
      lastSeenMs: Date.now(),
      ...(hello.screen ? { screen: hello.screen } : {}),
      ...(hello.children ? { children: hello.children } : {}),
      ...(hello.status ? { status: hello.status } : {}),
      // An agent that lost an ability (older build after a downgrade) must not keep it here.
      features: hello.features,
      displays: hello.displays,
    });
    // The link logs a failed send and closes itself; the device dials again.
    const welcome = link.sendJson({
      type: "device.welcome",
      deviceId: record.deviceId,
      serverId,
      hostName: this.deps.host.offerContext().hostName,
      heartbeatIntervalMs: DEVICE_HEARTBEAT_INTERVAL_MS,
      limits: {
        maxMessageBytes: DEVICE_MAX_MESSAGE_BYTES,
        fileChunkBytes: DEVICE_FILE_CHUNK_BYTES,
        fileWindowBytes: DEVICE_FILE_WINDOW_BYTES,
      },
    });
    void welcome.catch(() => {});
    link.onInbound((inbound) => this.dispatch(record.deviceId, link, inbound));
    const onlineAtMs = Date.now();
    link.onClose((code, reason) => {
      if (this.links.get(record.deviceId) !== link) return;
      this.links.delete(record.deviceId);
      this.registry.update(record.deviceId, { lastSeenMs: Date.now() });
      this.sessions.deviceOffline(record.deviceId);
      // The person's live streams stay: granted sessions outlive a relay drop on the device for
      // 2 minutes, so the stream resumes when the device is back (ADR-0074 §4).
      this.log.info(
        {
          deviceId: record.deviceId,
          code,
          reason,
          connectedMs: Date.now() - onlineAtMs,
          lastInboundAgoMs: Date.now() - link.lastInboundAtMs,
        },
        "remote_device_offline",
      );
      this.audit.append({
        device_id: record.deviceId,
        actor: "daemon",
        action: "offline",
        ok: true,
        detail: String(code),
      });
      this.emitDevice(record.deviceId);
    });
    this.log.info(
      { deviceId: record.deviceId, platform: hello.info.platform },
      "remote_device_online",
    );
    this.audit.append({ device_id: record.deviceId, actor: "daemon", action: "online", ok: true });
    for (const wake of this.onlineWaiters.get(record.deviceId) ?? []) wake();
    this.onlineWaiters.delete(record.deviceId);
    this.catchUpShells(record.deviceId);
    this.resumeLiveAfterReconnect(record.deviceId);
    this.emitDevice(record.deviceId);
  }

  /** Live view packets: JPEG frames, H.264 access units and the pointer (ADR-0074 §2, ADR-0076). */
  private dispatchLive(link: DeviceLink, header: DeviceBinaryHeader, payload: Uint8Array): void {
    if (header.type === "device.live.frame" || header.type === "device.live.video")
      // Both are acked: the device's window follows the daemon's acks (ADR-0074 §2, ADR-0076).
      void link
        .sendJson({ type: "device.live.ack", streamId: header.streamId, seq: header.seq })
        .catch(() => {});
    const stream =
      "streamId" in header && typeof header.streamId === "string"
        ? this.live.get(header.streamId)
        : undefined;
    if (!stream) return;
    if (header.type === "device.live.frame") {
      // A device whose encoder died keeps the same stream on JPEG.
      stream.running.codec = "jpeg";
      const { type: _type, mime: _mime, sourceX: _x, sourceY: _y, ...fields } = header;
      const frame: LiveFrame = { deviceKey: stream.key, ...fields, jpeg: payload };
      for (const viewer of stream.subscribers.values()) viewer.frame(frame);
    } else if (header.type === "device.live.video") {
      stream.running.codec = "h264";
      if (header.codecString) stream.running.codecString = header.codecString;
      const { type: _type, sourceX: _x, sourceY: _y, ...fields } = header;
      const packet: LiveVideoPacket = { deviceKey: stream.key, ...fields, data: payload };
      for (const viewer of stream.subscribers.values()) viewer.video(packet);
    } else if (header.type === "device.live.cursor") this.dispatchCursor(stream, header, payload);
  }

  private dispatchCursor(
    stream: LiveStream,
    header: Extract<DeviceBinaryHeader, { type: "device.live.cursor" }>,
    payload: Uint8Array,
  ): void {
    const { type: _type, ...fields } = header;
    const cursor: LiveCursor = {
      deviceKey: stream.key,
      ...fields,
      ...(payload.length > 0 ? { png: payload } : {}),
    };
    if (cursor.png && cursor.shapeId) {
      stream.cursorShapes.set(cursor.shapeId, cursor);
      // A handful of shapes per session (arrow, I-beam, hand, resize…); keep the newest.
      if (stream.cursorShapes.size > 32)
        stream.cursorShapes.delete(stream.cursorShapes.keys().next().value!);
    }
    stream.lastCursor = cursor;
    for (const viewer of stream.subscribers.values()) viewer.cursor(cursor);
  }

  /** The device clipboard changed while a stream with `clipboard: true` runs. */
  private deliverClipboard(
    message: Extract<DeviceToDaemonMessage, { type: "device.clipboard.changed" }>,
  ): void {
    const stream = this.live.get(message.streamId);
    if (!stream) return;
    const change: LiveClipboard = {
      deviceKey: stream.key,
      ...(message.text !== undefined ? { text: message.text } : {}),
      ...(message.imagePngBase64 !== undefined ? { imagePngBase64: message.imagePngBase64 } : {}),
    };
    for (const [subscriberId, viewer] of stream.subscribers)
      if (stream.options.get(subscriberId)?.clipboard) viewer.clipboard(change);
    this.auditAction(
      { kind: "user" },
      stream.key,
      "clipboard_from_device",
      true,
      change.text !== undefined ? `${change.text.length} chars` : "image",
    );
  }

  private dispatch(deviceId: string, link: DeviceLink, inbound: DeviceInbound): void {
    if (inbound.kind === "binary") {
      const header = inbound.header;
      if (header.type === "device.file.chunk")
        this.transfers.pullChunk(header.transferId, header.offset, inbound.payload);
      else if (header.type === "device.shell.output") {
        if (!this.shells.append(header.shellId, header.offset, inbound.payload))
          void this.catchUpShell(header.shellId);
      } else this.dispatchLive(link, header, inbound.payload);
      return;
    }
    const message = inbound.message;
    switch (message.type) {
      case "device.clipboard.changed":
        this.deliverClipboard(message);
        return;
      case "device.update": {
        const { type: _type, ...patch } = message;
        this.registry.update(deviceId, patch);
        this.emitDevice(deviceId);
        return;
      }
      case "device.session.response":
        this.sessions.answer(message.sessionId, message);
        return;
      case "device.session.stopped":
        this.sessions.ownerStopped(deviceId, message.sessionId, message.reason);
        return;
      case "device.audit":
        this.audit.append({
          ts_ms: message.tsMs,
          device_id: deviceId,
          actor: "owner",
          action: message.action,
          ok: true,
          ...(message.detail ? { detail: message.detail } : {}),
        });
        return;
      case "device.file.push.ack":
        this.transfers.pushAck(message.transferId, message.offset);
        return;
      case "device.file.pull.done":
        this.transfers.pullDone(message.transferId);
        return;
      case "device.shell.exited":
        // Output still in flight is read before the exit is recorded.
        void this.finishShell(
          message.shellId,
          message.exitCode,
          message.signal,
          message.outputBytes,
        ).catch((error: unknown) =>
          this.log.warn({ err: error, deviceId }, "remote_device_shell_exit_failed"),
        );
        return;
      default:
        return;
    }
  }

  private sessionChanged(event: SessionEvent): void {
    if (event.kind === "granted") {
      this.audit.append({
        device_id: event.session.target.key,
        actor: event.session.actor.kind === "agent" ? "agent" : "user",
        ...(event.session.actor.kind === "agent" ? { agent_id: event.session.actor.agentId } : {}),
        action: "session_granted",
        ok: true,
        detail: event.session.scopes.join(","),
      });
    } else if (event.kind === "refused") {
      this.audit.append({
        device_id: event.target.key,
        actor: event.actor.kind === "agent" ? "agent" : "user",
        ...(event.actor.kind === "agent" ? { agent_id: event.actor.agentId } : {}),
        action: "session_refused",
        ok: false,
        detail: event.reason,
      });
    } else if (event.kind === "ended") {
      this.audit.append({
        device_id: event.session.target.key,
        actor: event.session.actor.kind === "agent" ? "agent" : "user",
        ...(event.session.actor.kind === "agent" ? { agent_id: event.session.actor.agentId } : {}),
        action: "session_ended",
        ok: true,
        detail: event.reason,
      });
    } else {
      this.audit.append({
        device_id: event.target.key,
        actor: "owner",
        action: event.reason,
        ok: true,
      });
    }
    this.liveSessionChanged(event);
    if (event.kind === "granted" && event.session.scopes.includes("shell"))
      for (const shell of this.shells.list(event.session.target.key))
        if (shell.behind) void this.catchUpShell(shell.shellId);
    const deviceId =
      event.kind === "granted" || event.kind === "ended"
        ? event.session.target.deviceId
        : event.target.deviceId;
    this.emitDevice(deviceId);
  }

  // ── Views ─────────────────────────────────────────────────────────────

  isOnline(deviceId: string): boolean {
    return this.links.get(deviceId)?.isOpen === true;
  }

  list(filter: { query?: string; platform?: string; state?: string } = {}): DeviceView[] {
    const views: DeviceView[] = [];
    for (const record of this.registry.list()) {
      views.push(this.view(record, null));
      for (const child of record.children ?? []) views.push(this.view(record, child.childId));
    }
    const query = filter.query?.toLowerCase();
    return views.filter(
      (view) =>
        (!query || view.name.toLowerCase().includes(query) || view.key === filter.query) &&
        (!filter.platform || view.platform === filter.platform) &&
        (!filter.state ||
          view.state === filter.state ||
          (filter.state === "online" && view.online)),
    );
  }

  get(key: string): DeviceView | null {
    const target = parseTargetKey(key);
    const record = this.registry.get(target.deviceId);
    if (!record) return null;
    if (target.childId && !record.children?.some((child) => child.childId === target.childId))
      return null;
    return this.view(record, target.childId ?? null);
  }

  // oxlint-disable-next-line complexity -- field-by-field view with child fallbacks
  private view(record: DeviceRecord, childId: string | null): DeviceView {
    const key = childId ? `${record.deviceId}/${childId}` : record.deviceId;
    const child = childId ? record.children?.find((entry) => entry.childId === childId) : undefined;
    const online = this.isOnline(record.deviceId) && (!child || isChildUsable(child));
    const lease = this.sessions.holder(key);
    // "In use by you" (ADR-0082 §1): input in the last 5 s; an older app's Take control too.
    const userControl = this.userActiveRecently(key) || this.sessions.isTakenOver(key);
    let inUseBy: DeviceView["inUseBy"] = null;
    if (lease?.actor.kind === "agent")
      inUseBy = { kind: "agent", agentId: lease.actor.agentId, agentTitle: lease.actor.agentTitle };
    else if (userControl) inUseBy = { kind: "user" };
    let state: DeviceView["state"] = "online";
    if (!online) state = "offline";
    else if (lease?.state === "pending") state = "waiting_for_owner";
    else if (inUseBy) state = "in_use";
    return {
      key,
      deviceId: record.deviceId,
      childId,
      name: child?.name ?? record.info.name,
      platform: child?.platform ?? record.info.platform,
      formFactor: child?.formFactor ?? record.info.formFactor,
      osVersion: child?.osVersion ?? record.info.osVersion,
      model: child?.model ?? record.info.model ?? null,
      agentVersion: record.info.agentVersion,
      online,
      state,
      inUseBy,
      disconnectedByHost: record.disconnectedByHost === true,
      userControl,
      agentPaused: this.sessions.isAgentPaused(key),
      lastSeenMs: online ? Date.now() : record.lastSeenMs,
      pairedAtMs: record.pairedAtMs,
      policy: record.policy,
      capabilities: child?.capabilities ?? record.capabilities,
      fileRoots: child ? [] : record.fileRoots,
      screen: child?.screen ?? record.screen ?? null,
      status: child ? null : (record.status ?? null),
      childState: child?.stateDetail ?? child?.state ?? null,
      resignDueInDays: child?.resignDueInDays ?? null,
      ...(!child && record.features ? { features: record.features } : {}),
      ...(!child && record.displays ? { displays: record.displays } : {}),
    };
  }

  private emitDevice(deviceId: string): void {
    const record = this.registry.get(deviceId);
    const keys = record
      ? [deviceId, ...(record.children ?? []).map((child) => `${deviceId}/${child.childId}`)]
      : [deviceId];
    for (const key of keys)
      this.deps.broadcast({
        type: "remote_devices.device.changed",
        payload: { key, device: record ? this.get(key) : null },
      });
  }

  // ── Management (app) ──────────────────────────────────────────────────

  remove(deviceId: string): boolean {
    const record = this.registry.get(deviceId);
    if (!record) return false;
    this.sessions.endAll("removed", deviceId);
    const link = this.links.get(deviceId) ?? this.parked.get(deviceId)?.link;
    this.parked.delete(deviceId);
    this.registry.remove(deviceId);
    if (link) {
      void link
        .sendJson({
          type: "device.rejected",
          reason: "removed",
          message: "This device was removed on the host",
        })
        .catch(() => {})
        .finally(() => link.close(DEVICE_CLOSE_REMOVED, "Removed"));
    }
    this.audit.append({ device_id: deviceId, actor: "user", action: "removed", ok: true });
    this.emitDevice(deviceId);
    return true;
  }

  /**
   * Disconnect (ADR-0074 §5): ends every session, drops the device's socket and refuses it with
   * `host_disconnected` until Reconnect. The pairing stays; Remove is what forgets the device.
   */
  disconnect(deviceId: string): boolean {
    if (!this.registry.get(deviceId)) return false;
    this.registry.update(deviceId, { disconnectedByHost: true });
    this.sessions.endAll("released", deviceId);
    const link = this.links.get(deviceId);
    if (link) {
      // A current agent waits on the parked socket after it redials once; an older one retries
      // every 30 s and is refused each time.
      void link
        .sendJson({
          type: "device.rejected",
          reason: "host_disconnected",
          message: `Disconnected by ${this.deps.host.offerContext().hostName}`,
        })
        .catch(() => {})
        .finally(() => link.close(4001, "host_disconnected"));
    }
    this.audit.append({ device_id: deviceId, actor: "user", action: "disconnected", ok: true });
    this.emitDevice(deviceId);
    return true;
  }

  /** Reconnect from the app (`user`) or the device (`owner`): a parked socket is admitted now. */
  reconnect(deviceId: string, by: "user" | "owner" = "user"): boolean {
    if (!this.registry.get(deviceId)) return false;
    this.registry.update(deviceId, { disconnectedByHost: false });
    if (by === "user")
      this.audit.append({ device_id: deviceId, actor: "user", action: "reconnected", ok: true });
    const parked = this.parked.get(deviceId);
    this.parked.delete(deviceId);
    if (parked?.link.isOpen) this.accept(parked.link, deviceId, parked.hello);
    else this.emitDevice(deviceId);
    return true;
  }

  // ── Sessions ──────────────────────────────────────────────────────────

  private record(target: DeviceTarget): {
    record: DeviceRecord;
    capabilities: DeviceCapability[];
    screen?: DeviceScreen;
  } {
    const record = this.registry.get(target.deviceId);
    if (!record) throw new DeviceToolError("not_found", `Unknown device ${target.key}`);
    if (!target.childId)
      return { record, capabilities: record.capabilities, screen: record.screen };
    const child = record.children?.find((entry) => entry.childId === target.childId);
    if (!child) throw new DeviceToolError("not_found", `Unknown device ${target.key}`);
    if (!isChildUsable(child))
      throw new DeviceToolError(
        "offline",
        `${child.name} is not ready (${child.state.replace(/_/g, " ")})`,
      );
    return { record, capabilities: child.capabilities, screen: child.screen };
  }

  /**
   * Runs `fn` inside a granted session of `actor`. A device that lost the session (restarted) is
   * asked once more.
   */
  async withSession<T>(
    key: string,
    actor: DeviceActor,
    scopes: DeviceScope[],
    fn: (ctx: {
      link: DeviceLink;
      session: DeviceSession;
      target: DeviceTarget;
      capabilities: DeviceCapability[];
      screen?: DeviceScreen;
    }) => Promise<T>,
  ): Promise<T> {
    const target = parseTargetKey(key);
    const { capabilities, screen } = this.record(target);
    for (let attempt = 0; ; attempt++) {
      const session = await this.sessions.acquire(target, actor, scopes);
      const link = this.links.get(target.deviceId);
      if (!link?.isOpen) throw new DeviceToolError("offline", DEVICE_MESSAGES.offline);
      try {
        return await fn({ link, session, target, capabilities, screen });
      } catch (error) {
        if (attempt === 0 && error instanceof DeviceRequestError && error.code === "no_session") {
          this.sessions.forget(session);
          continue;
        }
        throw error;
      } finally {
        this.sessions.touch(session);
      }
    }
  }

  release(key: string, actor: DeviceActor): boolean {
    const released = this.sessions.release(parseTargetKey(key), actor);
    if (released) this.emitDevice(parseTargetKey(key).deviceId);
    return released;
  }

  async waitForLink(deviceId: string, timeoutMs: number): Promise<DeviceLink> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if (!this.registry.get(deviceId))
        throw new DeviceToolError("not_found", "The device was removed");
      const link = this.links.get(deviceId);
      if (link?.isOpen) return link;
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new DeviceToolError("offline_timeout", DEVICE_MESSAGES.offline);
      const sleep = wakeableSleep(Math.min(remaining, 5_000));
      const waiters = this.onlineWaiters.get(deviceId) ?? new Set();
      waiters.add(sleep.wake);
      this.onlineWaiters.set(deviceId, waiters);
      await sleep.promise;
      waiters.delete(sleep.wake);
    }
  }

  // ── Screen and input ──────────────────────────────────────────────────

  private actorKey(actor: DeviceActor): string {
    return actor.kind === "agent" ? `agent:${actor.agentId}` : "user";
  }

  /**
   * The mapping of the actor's last screenshot of `display` (undefined = the default display), or
   * of a full screenshot of it when there was none.
   */
  mappingFor(actor: DeviceActor, key: string, display?: DisplayChoice): ScreenshotMapping | null {
    const saved = this.mappings.get(this.mappingKey(actor, key, display));
    if (saved) return saved;
    if (display) return fullScreenMapping({ width: display.width, height: display.height });
    const target = parseTargetKey(key);
    const { screen } = this.record(target);
    return screen ? fullScreenMapping(screen) : null;
  }

  private mappingKey(actor: DeviceActor, key: string, display?: DisplayChoice): string {
    return `${this.actorKey(actor)}|${key}|${display?.id ?? ""}`;
  }

  /**
   * An agent's `display` argument for `key` (ADR-0082 §3): a number from device_list, a display id
   * or "all". Undefined = the device's primary display.
   */
  displayChoice(key: string, ref: string | undefined): DisplayChoice | undefined {
    const target = parseTargetKey(key);
    if (target.childId) {
      if (ref === undefined || ref === "1") return undefined;
      throw new DeviceToolError("bad_display", "This device has one display; omit `display`.");
    }
    const { record } = this.record(target);
    return resolveDisplayChoice(record.displays, record.features, ref);
  }

  /** `region` is in pixels of a full-screen screenshot (the model's frame of reference). */
  async screenshot(
    actor: DeviceActor,
    key: string,
    options: {
      region?: DeviceRect;
      maxEdge?: number;
      quality?: number;
      display?: DisplayChoice;
    } = {},
  ): Promise<ScreenshotResult> {
    const { display } = options;
    const startedMs = Date.now();
    return this.withSession(
      key,
      actor,
      SCREEN_SCOPES,
      async ({ link, session, target, capabilities, screen }) => {
        const sessionMs = Date.now() - startedMs;
        requireCapability({ capabilities }, "screen");
        let region: DeviceRect | undefined;
        const shown = display ?? screen;
        if (options.region && shown) {
          const full = fullScreenMapping(shown);
          const topLeft = toDevicePoint(full, options.region.x, options.region.y);
          const bottomRight = toDevicePoint(
            full,
            options.region.x + options.region.width,
            options.region.y + options.region.height,
          );
          region = {
            x: topLeft.x,
            y: topLeft.y,
            width: Math.max(1, bottomRight.x - topLeft.x),
            height: Math.max(1, bottomRight.y - topLeft.y),
          };
        }
        const result = await link.request({
          type: "device.screenshot.request",
          sessionId: session.sessionId,
          ...(target.childId ? { target: target.childId } : {}),
          maxEdge: Math.min(
            options.maxEdge ?? DEVICE_SCREENSHOT_MAX_EDGE,
            DEVICE_SCREENSHOT_MAX_EDGE,
          ),
          ...(region ? { region } : {}),
          quality: options.quality ?? 70,
          ...(display ? { display: display.id } : {}),
        });
        const meta = result.payload as unknown as ScreenshotMapping;
        const mapping: ScreenshotMapping = {
          width: meta.width,
          height: meta.height,
          sourceX: meta.sourceX,
          sourceY: meta.sourceY,
          sourceWidth: meta.sourceWidth,
          sourceHeight: meta.sourceHeight,
        };
        this.mappings.set(this.mappingKey(actor, key, display), mapping);
        this.audit.append({
          device_id: key,
          actor: actor.kind,
          ...(actor.kind === "agent" ? { agent_id: actor.agentId } : {}),
          action: "screenshot",
          ok: true,
          detail: `${mapping.width}x${mapping.height}${display ? ` ${display.id === "all" ? "all displays" : `display ${display.id}`}` : ""}`,
        });
        this.log.debug(
          {
            deviceId: target.deviceId,
            sessionMs,
            totalMs: Date.now() - startedMs,
            bytes: result.bytes?.length ?? 0,
          },
          "remote_device_screenshot_timing",
        );
        return { jpeg: result.bytes ?? new Uint8Array(), mapping, ...(display ? { display } : {}) };
      },
    );
  }

  async uiTree(
    actor: DeviceActor,
    key: string,
    filter?: string,
    maxNodes = 1500,
  ): Promise<{ nodes: DeviceUiNode[]; truncated: boolean }> {
    return this.withSession(
      key,
      actor,
      SCREEN_SCOPES,
      async ({ link, session, target, capabilities }) => {
        requireCapability({ capabilities }, "a11y_tree");
        const result = await link.request({
          type: "device.ui_tree.request",
          sessionId: session.sessionId,
          ...(target.childId ? { target: target.childId } : {}),
          ...(filter ? { filter } : {}),
          maxNodes,
        });
        this.auditAction(actor, key, "ui_tree", true);
        return {
          nodes: (result.payload.nodes as DeviceUiNode[] | undefined) ?? [],
          truncated: result.payload.truncated === true,
        };
      },
    );
  }

  /**
   * One input action. Points are image pixels of the actor's last screenshot of that display
   * when `space` is `image` (agents), or device pixels of the live view (the person). Presses on
   * sensitive labels ask the permission card first (agents only). `display`: an agent's chosen
   * display (undefined = primary); `liveDisplay`: the display id the person's app watches
   * (undefined = the running live view's).
   */
  async input(
    actor: DeviceActor,
    key: string,
    action: DeviceInputAction,
    options: {
      space: "image" | "device";
      toolName?: string;
      display?: DisplayChoice;
      liveDisplay?: string;
    } = { space: "image" },
  ): Promise<void> {
    await this.withSession(
      key,
      actor,
      INPUT_SCOPES,
      async ({ link, session, target, capabilities }) => {
        const touch = ["tap", "long_press", "swipe"].includes(action.kind);
        requireCapability({ capabilities }, touch ? "touch" : "input");
        const features = this.featuresOf(target);
        const mapped = forDevice(
          options.space === "image" ? this.mapAction(actor, key, action, options.display) : action,
          features,
        );
        // The person's input goes to the display they watch (ADR-0076 §2, ADR-0082 §2); an
        // agent's to the display it named.
        const display =
          actor.kind === "user"
            ? ((features?.displays ? options.liveDisplay : undefined) ?? this.liveDisplay(key))
            : options.display?.id;
        if (
          actor.kind === "agent" &&
          capabilities.includes("a11y_tree") &&
          "x" in mapped &&
          ["click", "tap", "long_press"].includes(mapped.kind)
        ) {
          await this.guardSensitivePoint({
            actor,
            key,
            link,
            session,
            target,
            x: mapped.x,
            y: mapped.y,
            toolName: options.toolName ?? `device_${action.kind}`,
            ...(display ? { display } : {}),
          });
        }
        await this.enqueueInput(key, actor, (ordered) =>
          link.request(
            {
              type: "device.input.request",
              sessionId: session.sessionId,
              ...(target.childId ? { target: target.childId } : {}),
              action: mapped,
              ...(display ? { display } : {}),
            },
            undefined,
            ordered,
          ),
        );
        // A person's pointer moves arrive up to 60 times a second; the audit keeps the clicks,
        // drags, keys and scrolls around them.
        if (actor.kind === "user" && action.kind === "move") return;
        this.auditAction(
          actor,
          key,
          `input.${action.kind}`,
          true,
          action.kind === "key" ? action.keys.join(" ") : undefined,
        );
      },
    );
  }

  /** Taps (or clicks) the element whose text matches; sensitive labels ask first. */
  async tapElement(
    actor: DeviceActor & { kind: "agent" },
    key: string,
    text: string,
  ): Promise<DeviceUiNode> {
    return this.withSession(
      key,
      actor,
      INPUT_SCOPES,
      async ({ link, session, target, capabilities }) => {
        requireCapability({ capabilities }, "a11y_tree");
        const tree = await link.request({
          type: "device.ui_tree.request",
          sessionId: session.sessionId,
          ...(target.childId ? { target: target.childId } : {}),
          filter: text,
          maxNodes: 500,
        });
        const nodes = (tree.payload.nodes as DeviceUiNode[] | undefined) ?? [];
        const wanted = text.trim().toLowerCase();
        const score = (node: DeviceUiNode) => {
          const values = [node.text, node.label, node.value].map((value) =>
            value?.trim().toLowerCase(),
          );
          const exact = values.includes(wanted) ? 4 : 0;
          return (
            exact +
            (node.clickable ? 2 : 0) +
            (node.enabled === false ? -5 : 0) +
            (node.bounds.width > 0 ? 1 : 0)
          );
        };
        const node = [...nodes].sort((a, b) => score(b) - score(a))[0];
        if (!node || node.bounds.width <= 0 || node.bounds.height <= 0)
          throw new DeviceToolError("not_found", `No element with text "${text}" on screen`);
        const sensitive = sensitiveNode(node);
        if (sensitive)
          await this.askSensitive(
            actor,
            key,
            "device_tap_element",
            sensitive.label,
            sensitive.text,
          );
        const x = Math.round(node.bounds.x + node.bounds.width / 2);
        const y = Math.round(node.bounds.y + node.bounds.height / 2);
        const action: DeviceInputAction = capabilities.includes("touch")
          ? { kind: "tap", x, y }
          : { kind: "click", x, y, button: "left", count: 1 };
        await this.enqueueInput(key, actor, (ordered) =>
          link.request(
            {
              type: "device.input.request",
              sessionId: session.sessionId,
              ...(target.childId ? { target: target.childId } : {}),
              action,
            },
            undefined,
            ordered,
          ),
        );
        this.auditAction(actor, key, "tap_element", true);
        return node;
      },
    );
  }

  async open(actor: DeviceActor, key: string, what: { app?: string; url?: string }): Promise<void> {
    await this.simple(
      actor,
      key,
      INPUT_SCOPES,
      "open",
      { type: "device.open.request", ...what },
      what.url ? "url" : "app",
    );
  }

  async button(actor: DeviceActor, key: string, button: string): Promise<void> {
    await this.simple(
      actor,
      key,
      INPUT_SCOPES,
      "buttons",
      { type: "device.button.request", button },
      button,
    );
  }

  async waitFor(
    actor: DeviceActor,
    key: string,
    text: string,
    timeoutMs: number,
  ): Promise<DeviceUiNode | null> {
    return this.withSession(
      key,
      actor,
      SCREEN_SCOPES,
      async ({ link, session, target, capabilities }) => {
        const base = {
          sessionId: session.sessionId,
          ...(target.childId ? { target: target.childId } : {}),
        };
        if (capabilities.includes("wait_for")) {
          const result = await link.request(
            { type: "device.wait_for.request", ...base, text, timeoutMs },
            timeoutMs + 15_000,
          );
          this.auditAction(actor, key, "wait_for", result.payload.found === true);
          return result.payload.found === true
            ? ((result.payload.node as DeviceUiNode | undefined) ?? null)
            : null;
        }
        requireCapability({ capabilities }, "a11y_tree");
        const deadline = Date.now() + timeoutMs;
        for (;;) {
          const tree = await link.request({
            type: "device.ui_tree.request",
            ...base,
            filter: text,
            maxNodes: 50,
          });
          const node = ((tree.payload.nodes as DeviceUiNode[] | undefined) ?? [])[0];
          if (node || Date.now() >= deadline) {
            this.auditAction(actor, key, "wait_for", Boolean(node));
            return node ?? null;
          }
          this.sessions.touch(session);
          await new Promise((resolve) => setTimeout(resolve, 1_000));
          this.sessions.assertNotPaused(key, actor);
        }
      },
    );
  }

  private async simple(
    actor: DeviceActor,
    key: string,
    scopes: DeviceScope[],
    capability: DeviceCapability,
    request: Record<string, unknown> & { type: string },
    detail?: string,
  ): Promise<void> {
    await this.withSession(key, actor, scopes, async ({ link, session, target, capabilities }) => {
      requireCapability({ capabilities }, capability);
      const send = (ordered?: DeviceRequestOptions) =>
        link.request(
          {
            ...request,
            sessionId: session.sessionId,
            ...(target.childId ? { target: target.childId } : {}),
          } as never,
          undefined,
          ordered,
        );
      // Open and OS buttons drive the screen, so they share the input queue; file calls do not.
      await (scopes.includes("input") ? this.enqueueInput(key, actor, send) : send());
      this.auditAction(actor, key, request.type.replace(/^device\.|\.request$/g, ""), true, detail);
    });
  }

  /**
   * Runs one input step of `actor` on `key` after every step queued before it (ADR-0074 §1: one
   * queue in arrival order). An agent step that waited behind others is checked against Pause
   * agent again before it runs.
   *
   * The next step goes out when this one is answered, or {@link INPUT_STALL_MS} after this one
   * left while its answer is still missing. The device runs input in arrival order either way,
   * so order holds, and an answer that is slow or lost (a congested link) never freezes the
   * input behind it; the device's answer to that later step fails a lost one at once
   * (`DeviceLink` ordered requests).
   */
  private enqueueInput<T>(
    key: string,
    actor: DeviceActor,
    run: (ordered: DeviceRequestOptions) => Promise<T>,
  ): Promise<T> {
    if (actor.kind === "user") this.noteUserInput(key);
    const previous = this.inputQueues.get(key) ?? Promise.resolve();
    let release!: () => void;
    const turn = new Promise<void>((resolve) => {
      release = resolve;
    });
    let stall: ReturnType<typeof setTimeout> | null = null;
    const next = previous.then(() => {
      this.sessions.assertNotPaused(key, actor);
      return run({
        ordered: true,
        onWritten: () => {
          stall = setTimeout(release, INPUT_STALL_MS);
          stall.unref?.();
        },
      });
    });
    void next
      .catch(() => {})
      .finally(() => {
        if (stall) clearTimeout(stall);
        release();
      });
    this.inputQueues.set(key, turn);
    void turn.then(() => {
      if (this.inputQueues.get(key) === turn) this.inputQueues.delete(key);
      return undefined;
    });
    return next;
  }

  /**
   * The person's input on `key`: the status chip turns to "In use by you" now and back 5 s after
   * the last one (ADR-0082 §1). Pointer moves keep it on without a device update each.
   */
  private noteUserInput(key: string): void {
    const wasActive = this.userActiveRecently(key);
    this.userInputAtMs.set(key, Date.now());
    const deviceId = parseTargetKey(key).deviceId;
    if (!wasActive) this.emitDevice(deviceId);
    const pending = this.userIdleTimers.get(key);
    if (pending) clearTimeout(pending);
    const timer = setTimeout(() => {
      this.userIdleTimers.delete(key);
      if (!this.userActiveRecently(key)) this.emitDevice(deviceId);
    }, USER_ACTIVE_WINDOW_MS + 50);
    timer.unref?.();
    this.userIdleTimers.set(key, timer);
  }

  /** True when the person sent input on `key` in the last 5 s (ADR-0074 §1). */
  userActiveRecently(key: string, nowMs = Date.now()): boolean {
    const at = this.userInputAtMs.get(key);
    return at !== undefined && nowMs - at <= USER_ACTIVE_WINDOW_MS;
  }

  private mapAction(
    actor: DeviceActor,
    key: string,
    action: DeviceInputAction,
    display?: DisplayChoice,
  ): DeviceInputAction {
    const mapping = this.mappingFor(actor, key, display);
    if (!mapping) return action;
    const map = (point: { x: number; y: number }) => toDevicePoint(mapping, point.x, point.y);
    switch (action.kind) {
      case "click":
      case "move":
      case "scroll":
      case "tap":
      case "long_press":
        return { ...action, ...map(action) };
      case "drag":
      case "swipe":
        return { ...action, from: map(action.from), to: map(action.to) };
      default:
        return action;
    }
  }

  private async guardSensitivePoint(params: {
    actor: DeviceActor & { kind: "agent" };
    key: string;
    link: DeviceLink;
    session: DeviceSession;
    target: DeviceTarget;
    x: number;
    y: number;
    toolName: string;
    /** The display the point is on: the tree's bounds must be relative to it too. */
    display?: string;
  }): Promise<void> {
    const tree = await params.link.request({
      type: "device.ui_tree.request",
      sessionId: params.session.sessionId,
      ...(params.target.childId ? { target: params.target.childId } : {}),
      maxNodes: 3000,
      ...(params.display ? { display: params.display } : {}),
    });
    const sensitive = sensitiveAtPoint(
      (tree.payload.nodes as DeviceUiNode[] | undefined) ?? [],
      params.x,
      params.y,
    );
    if (sensitive)
      await this.askSensitive(
        params.actor,
        params.key,
        params.toolName,
        sensitive.label,
        sensitive.text,
      );
  }

  private async askSensitive(
    actor: DeviceActor & { kind: "agent" },
    key: string,
    toolName: string,
    label: string,
    shown: string,
  ): Promise<void> {
    const device = this.get(key);
    const allowed = await this.deps.requestPermission(actor.agentId, {
      name: toolName,
      title: `Press "${shown}" on ${device?.name ?? key}`,
      description: `The agent wants to press a control labelled "${shown}" on ${device?.name ?? key}. Actions like send, pay, buy, delete and transfer need your approval.`,
      input: { device: key, label },
    });
    this.audit.append({
      device_id: key,
      actor: "user",
      agent_id: actor.agentId,
      action: "sensitive_action",
      ok: allowed,
      detail: label,
    });
    if (!allowed) throw new DeviceToolError("declined", DEVICE_MESSAGES.userDeclined);
  }

  private auditAction(
    actor: DeviceActor,
    key: string,
    action: string,
    ok: boolean,
    detail?: string,
  ): void {
    this.audit.append({
      device_id: key,
      actor: actor.kind,
      ...(actor.kind === "agent" ? { agent_id: actor.agentId } : {}),
      action,
      ok,
      ...(detail ? { detail } : {}),
    });
  }

  // ── Shell ─────────────────────────────────────────────────────────────

  async shellStart(
    actor: DeviceActor,
    key: string,
    params: {
      command: string;
      cwd?: string;
      env?: Record<string, string>;
      pty?: { cols: number; rows: number };
    },
  ): Promise<string> {
    return this.withSession(
      key,
      actor,
      ["shell"],
      async ({ link, session, target, capabilities }) => {
        requireCapability({ capabilities }, "shell");
        const shell = this.shells.create({
          deviceKey: key,
          deviceId: target.deviceId,
          command: params.command,
          agentId: actor.kind === "agent" ? actor.agentId : null,
          pty: Boolean(params.pty),
        });
        await link.request({
          type: "device.shell.start.request",
          sessionId: session.sessionId,
          ...(target.childId ? { target: target.childId } : {}),
          shellId: shell.shellId,
          command: params.command,
          ...(params.cwd ? { cwd: params.cwd } : {}),
          ...(params.env ? { env: params.env } : {}),
          ...(params.pty ? { pty: params.pty } : {}),
        });
        // The command line can carry secrets; the audit line keeps its first word only.
        this.auditAction(
          actor,
          key,
          params.pty ? "terminal_open" : "shell_start",
          true,
          params.command.trim().split(/\s+/)[0],
        );
        return shell.shellId;
      },
    );
  }

  async shellControl(
    actor: DeviceActor,
    shellId: string,
    request:
      | { kind: "input"; data: string }
      | { kind: "resize"; cols: number; rows: number }
      | { kind: "kill"; signal: "SIGINT" | "SIGTERM" | "SIGKILL" },
  ): Promise<void> {
    const shell = this.shells.get(shellId);
    if (!shell) throw new DeviceToolError("not_found", `Unknown shell ${shellId}`);
    await this.withSession(shell.deviceKey, actor, ["shell"], async ({ link, session }) => {
      const base = { sessionId: session.sessionId, shellId };
      if (request.kind === "input")
        await link.request({ type: "device.shell.input.request", ...base, data: request.data });
      else if (request.kind === "resize")
        await link.request({
          type: "device.shell.resize.request",
          ...base,
          cols: request.cols,
          rows: request.rows,
        });
      else {
        await link.request({ type: "device.shell.kill.request", ...base, signal: request.signal });
        this.auditAction(actor, shell.deviceKey, "shell_kill", true, request.signal);
      }
    });
  }

  /** Output from the daemon mirror; asks the device for missed bytes when it is behind. */
  async shellOutput(
    shellId: string,
    offset: number | undefined,
    limit: number,
  ): Promise<ShellOutputSlice> {
    const shell = this.shells.get(shellId);
    if (!shell) throw new DeviceToolError("not_found", `Unknown shell ${shellId}`);
    return offset === undefined
      ? this.shells.tail(shellId, limit)!
      : this.shells.read(shellId, offset, limit)!;
  }

  private async finishShell(
    shellId: string,
    exitCode: number | null,
    signal: string | null,
    outputBytes: number,
  ) {
    const shell = this.shells.get(shellId);
    if (!shell) return;
    // A read already under way may have started before the last bytes: ask once more after it.
    for (let turn = 0; turn < 2 && shell.totalBytes < outputBytes; turn++) {
      shell.behind = true;
      await this.catchUpShell(shellId);
    }
    this.shells.exited(shellId, exitCode, signal);
    this.audit.append({
      device_id: shell.deviceKey,
      actor: "daemon",
      ...(shell.agentId ? { agent_id: shell.agentId } : {}),
      action: "shell_exited",
      ok: exitCode === 0,
      detail: signal ? signal : `exit ${exitCode}`,
    });
  }

  /**
   * Catches the mirror of `shellId` up under `actor`'s session: a device job restored after a
   * daemon restart has no session, and `device.shell.read` needs one.
   */
  async syncShell(actor: DeviceActor, shellId: string): Promise<void> {
    const shell = this.shells.get(shellId);
    if (!shell) throw new DeviceToolError("not_found", `Unknown shell ${shellId}`);
    await this.withSession(shell.deviceKey, actor, ["shell"], ({ link, session }) =>
      this.readMissingOutput(shellId, link, session),
    );
  }

  /** Reads output `actor` is about to look at when the mirror missed some; keeps what it has on failure. */
  async refreshShell(actor: DeviceActor, shellId: string): Promise<void> {
    if (!this.shells.get(shellId)?.behind) return;
    await this.syncShell(actor, shellId).catch((error: unknown) =>
      this.log.info({ err: error, shellId }, "remote_device_shell_refresh_failed"),
    );
  }

  /**
   * Reads output the daemon missed (reconnect or dropped frames). Runs from socket events, where
   * nobody awaits it, so it never rejects. Missed output is not worth a consent dialog: without a
   * session that has `shell` the shell stays `behind` until one is granted or an actor reads it.
   */
  private catchUpShell(shellId: string): Promise<void> {
    const running = this.shellCatchUps.get(shellId);
    if (running) return running;
    const shell = this.shells.get(shellId);
    const link = shell && this.links.get(shell.deviceId);
    const session =
      shell &&
      this.sessions
        .sessionsOf(shell.deviceId)
        .find(
          (entry) =>
            entry.state === "granted" &&
            entry.target.key === shell.deviceKey &&
            entry.scopes.includes("shell"),
        );
    if (!link?.isOpen || !session) return Promise.resolve();
    const read = this.readMissingOutput(shellId, link, session)
      .catch((error: unknown) =>
        this.log.info({ err: error, shellId }, "remote_device_shell_catch_up_failed"),
      )
      .finally(() => this.shellCatchUps.delete(shellId));
    this.shellCatchUps.set(shellId, read);
    return read;
  }

  private async readMissingOutput(
    shellId: string,
    link: DeviceLink,
    session: DeviceSession,
  ): Promise<void> {
    const shell = this.shells.get(shellId);
    if (!shell) return;
    for (let guard = 0; guard < 64; guard++) {
      const result = await link.request({
        type: "device.shell.read.request",
        sessionId: session.sessionId,
        shellId,
        offset: shell.totalBytes,
        limit: DEVICE_FILE_CHUNK_BYTES,
      });
      const header = result.payload as {
        offset: number;
        totalBytes: number;
        firstRetainedOffset: number;
        running: boolean;
        exitCode: number | null;
      };
      const bytes = result.bytes ?? new Uint8Array();
      if (header.offset > shell.totalBytes) {
        // Output older than the device's window is gone; continue from what it still has.
        shell.firstOffset = header.offset;
        shell.chunks = [];
        shell.retainedBytes = 0;
        shell.totalBytes = header.offset;
      }
      this.shells.append(shellId, header.offset, bytes);
      if (!header.running && shell.running) this.shells.exited(shellId, header.exitCode, null);
      if (bytes.length === 0 || shell.totalBytes >= header.totalBytes) {
        shell.behind = false;
        return;
      }
    }
  }

  private catchUpShells(deviceId: string): void {
    for (const shell of this.shells.list()) {
      if (shell.deviceId !== deviceId || (!shell.running && !shell.behind)) continue;
      void this.catchUpShell(shell.shellId);
    }
  }

  // ── Files ─────────────────────────────────────────────────────────────

  async fileList(actor: DeviceActor, key: string, remotePath: string) {
    return this.withSession(
      key,
      actor,
      ["files"],
      async ({ link, session, target, capabilities }) => {
        requireCapability({ capabilities }, "files");
        const result = await link.request({
          type: "device.file.list.request",
          sessionId: session.sessionId,
          ...(target.childId ? { target: target.childId } : {}),
          path: remotePath,
        });
        this.auditAction(actor, key, "file_list", true, remotePath);
        return {
          entries:
            (result.payload.entries as
              | { name: string; type: string; size: number; mtimeMs: number }[]
              | undefined) ?? [],
          truncated: result.payload.truncated === true,
        };
      },
    );
  }

  async fileMkdir(actor: DeviceActor, key: string, remotePath: string): Promise<void> {
    await this.simple(
      actor,
      key,
      ["files"],
      "files",
      { type: "device.file.mkdir.request", path: remotePath },
      remotePath,
    );
  }

  private transferSession(key: string, actor: DeviceActor) {
    const target = parseTargetKey(key);
    let current: DeviceSession | null = null;
    return {
      sessionId: async () => {
        if (!current || current.state !== "granted")
          current = await this.sessions.acquire(target, actor, ["files"]);
        this.sessions.touch(current);
        return current.sessionId;
      },
      invalidate: () => {
        if (current) this.sessions.forget(current);
        current = null;
      },
    };
  }

  async filePush(
    actor: DeviceActor,
    key: string,
    localPath: string,
    remotePath: string,
    overwrite = true,
  ): Promise<TransferView> {
    const target = parseTargetKey(key);
    requireCapability(this.record(target), "files");
    const view = await this.transfers.push({
      deviceId: target.deviceId,
      deviceKey: key,
      ...(target.childId ? { target: target.childId } : {}),
      localPath,
      remotePath,
      overwrite,
      session: this.transferSession(key, actor),
    });
    this.auditAction(actor, key, "file_push", view.state === "done", `${remotePath} ${view.size}B`);
    return view;
  }

  async filePull(
    actor: DeviceActor,
    key: string,
    remotePath: string,
    localPath: string,
  ): Promise<TransferView> {
    const target = parseTargetKey(key);
    requireCapability(this.record(target), "files");
    const view = await this.transfers.pull({
      deviceId: target.deviceId,
      deviceKey: key,
      ...(target.childId ? { target: target.childId } : {}),
      remotePath,
      localPath,
      session: this.transferSession(key, actor),
    });
    this.auditAction(actor, key, "file_pull", view.state === "done", `${remotePath} ${view.size}B`);
    return view;
  }

  // ── Live view (the person in the app) ─────────────────────────────────

  async liveSubscribe(
    key: string,
    subscriberId: string,
    viewer: LiveViewer,
    options: LiveOptions,
  ): Promise<LiveStartResult> {
    const requested: LiveOptions = {
      ...options,
      maxFps: Math.min(Math.max(options.maxFps, 0.1), DEVICE_VIDEO_MAX_FPS),
    };
    const existing = [...this.live.values()].find((stream) => stream.key === key);
    if (existing) {
      existing.subscribers.set(subscriberId, viewer);
      existing.options.set(subscriberId, requested);
      await this.retuneLive(existing);
      // A viewer that joins a running H.264 stream decodes from the next keyframe; the pointer
      // it has not seen yet comes from the shapes kept here.
      if (existing.running.codec === "h264") this.liveKeyframe(key, "subscribe");
      if (existing.lastCursor) {
        const shape = existing.lastCursor.shapeId
          ? existing.cursorShapes.get(existing.lastCursor.shapeId)
          : undefined;
        viewer.cursor(
          shape?.png ? { ...existing.lastCursor, png: shape.png } : existing.lastCursor,
        );
      }
      return { ...existing.running };
    }
    return this.withSession(
      key,
      { kind: "user" },
      SCREEN_SCOPES,
      async ({ link, session, target, capabilities }) => {
        requireCapability({ capabilities }, "live");
        const streamId = `lv_${randomBytes(9).toString("base64url")}`;
        const optionsBySubscriber = new Map([[subscriberId, requested]]);
        const stream: LiveStream = {
          streamId,
          key,
          session,
          subscribers: new Map([[subscriberId, viewer]]),
          options: optionsBySubscriber,
          want: mergeLiveOptions(optionsBySubscriber.values(), this.featuresOf(target)),
          running: { streamId, codec: "jpeg" },
          cursorShapes: new Map(),
          lastCursor: null,
          feedback: new Map(),
        };
        this.live.set(streamId, stream);
        try {
          await this.startLive(link, stream, session, target);
        } catch (error) {
          // A device that lost the session answers no_session and withSession runs this again
          // with a new stream: a failed one must not stay behind (it was resumed next to the
          // real one after every reconnect, two encoders on the device).
          if (this.live.get(streamId) === stream) this.live.delete(streamId);
          throw error;
        }
        this.auditAction({ kind: "user" }, key, "live_start", true, stream.running.codec);
        return { ...stream.running };
      },
    );
  }

  private featuresOf(target: DeviceTarget): DeviceFeatures | undefined {
    if (target.childId) return undefined;
    return this.registry.get(target.deviceId)?.features;
  }

  /** Sends `device.live.start` for the stream's current wants and records what the device runs. */
  private async startLive(
    link: DeviceLink,
    stream: LiveStream,
    session: DeviceSession,
    target: DeviceTarget,
  ): Promise<void> {
    const { payload } = await link.request(liveStartRequest(stream, session, target));
    const codec: LiveCodec = payload.codec === "h264" ? "h264" : "jpeg";
    stream.running = {
      streamId: stream.streamId,
      codec,
      ...(typeof payload.codecString === "string" ? { codecString: payload.codecString } : {}),
      ...(typeof payload.width === "number" ? { width: payload.width } : {}),
      ...(typeof payload.height === "number" ? { height: payload.height } : {}),
    };
    if (stream.want.codec === "h264" && codec !== "h264")
      this.log.info(
        { deviceKey: stream.key, streamId: stream.streamId },
        "remote_device_live_h264_fell_back_to_jpeg",
      );
  }

  async liveUnsubscribe(key: string, subscriberId: string): Promise<void> {
    for (const stream of this.live.values()) {
      if (stream.key !== key) continue;
      stream.subscribers.delete(subscriberId);
      stream.options.delete(subscriberId);
      stream.feedback.delete(subscriberId);
      if (stream.subscribers.size > 0) {
        await this.retuneLive(stream).catch(() => {});
        continue;
      }
      this.live.delete(stream.streamId);
      const link = this.links.get(parseTargetKey(key).deviceId);
      if (link?.isOpen && stream.session?.state === "granted")
        await link
          .request({
            type: "device.live.stop.request",
            sessionId: stream.session.sessionId,
            streamId: stream.streamId,
          })
          .catch(() => {});
      if (!this.sessions.isTakenOver(key))
        this.sessions.release(parseTargetKey(key), { kind: "user" });
    }
  }

  /** The viewer's decoder needs an IDR (joined late, decode error, a gap): `device.live.keyframe`. */
  liveKeyframe(key: string, reason?: string): void {
    const stream = [...this.live.values()].find((entry) => entry.key === key);
    const link = this.links.get(parseTargetKey(key).deviceId);
    if (!stream || !link?.isOpen || stream.running.codec !== "h264") return;
    void link
      .sendJson({
        type: "device.live.keyframe",
        streamId: stream.streamId,
        ...(reason ? { reason: reason.slice(0, 64) } : {}),
      })
      .catch(() => {});
  }

  /**
   * One viewer's numbers (about once a second): combined with the other viewers' (the worst wins)
   * and passed to the device's rate control as `device.live.feedback` (ADR-0076 §1).
   */
  liveFeedback(key: string, subscriberId: string, feedback: LiveFeedback): void {
    const stream = [...this.live.values()].find((entry) => entry.key === key);
    const link = this.links.get(parseTargetKey(key).deviceId);
    if (!stream || !stream.subscribers.has(subscriberId)) return;
    stream.feedback.set(subscriberId, feedback);
    if (!link?.isOpen || stream.running.codec !== "h264") return;
    void link
      .sendJson({
        type: "device.live.feedback",
        streamId: stream.streamId,
        ...mergeLiveFeedback(stream.feedback.values()),
      })
      .catch(() => {});
  }

  /** A pointer image this stream already received (for a viewer that missed it). */
  cursorShape(key: string, shapeId: string): Uint8Array | undefined {
    return [...this.live.values()].find((entry) => entry.key === key)?.cursorShapes.get(shapeId)
      ?.png;
  }

  /** The display the person watches; their input goes there too. */
  private liveDisplay(key: string): string | undefined {
    return [...this.live.values()].find((entry) => entry.key === key)?.want.display;
  }

  /** Puts text (or a PNG) on the device clipboard, in line with the person's input (ADR-0076 §2). */
  async clipboardSet(
    key: string,
    value: { text?: string; imagePngBase64?: string },
  ): Promise<void> {
    const actor: DeviceActor = { kind: "user" };
    await this.withSession(key, actor, INPUT_SCOPES, async ({ link, session, target }) => {
      this.requireClipboard(target, value.imagePngBase64 !== undefined);
      await this.enqueueInput(key, actor, (ordered) =>
        link.request(
          {
            type: "device.clipboard.set.request",
            sessionId: session.sessionId,
            ...(value.text !== undefined ? { text: value.text } : {}),
            ...(value.imagePngBase64 !== undefined ? { imagePngBase64: value.imagePngBase64 } : {}),
          },
          undefined,
          ordered,
        ),
      );
      this.auditAction(
        actor,
        key,
        "clipboard_to_device",
        true,
        value.text !== undefined ? `${value.text.length} chars` : "image",
      );
    });
  }

  async clipboardGet(key: string): Promise<{ text?: string; imagePngBase64?: string }> {
    return this.withSession(
      key,
      { kind: "user" },
      SCREEN_SCOPES,
      async ({ link, session, target }) => {
        this.requireClipboard(target, false);
        const { payload } = await link.request({
          type: "device.clipboard.get.request",
          sessionId: session.sessionId,
        });
        return {
          ...(typeof payload.text === "string" ? { text: payload.text } : {}),
          ...(typeof payload.imagePngBase64 === "string"
            ? { imagePngBase64: payload.imagePngBase64 }
            : {}),
        };
      },
    );
  }

  private requireClipboard(target: DeviceTarget, image: boolean): void {
    const record = this.registry.get(target.deviceId);
    const features = this.featuresOf(target);
    if (!(image ? features?.clipboardImage : features?.clipboardText))
      throw new DeviceToolError("not_supported", "This device does not share its clipboard");
    if (record?.policy.allowClipboard !== true)
      throw new DeviceToolError(
        "not_permitted",
        "The device owner has not allowed clipboard sharing",
      );
  }

  /**
   * The person's first input upgrades their session (screen → screen,input): the old session ends
   * `superseded` and the device ends its stream; the new session restarts the stream under the
   * same id, so the live view keeps running. Other ends, refusals and Stop drop the streams.
   */
  private liveSessionChanged(event: SessionEvent): void {
    if (event.kind === "granted") {
      if (event.session.actor.kind === "user") this.resumeLive(event.session);
      return;
    }
    for (const stream of this.live.values()) {
      if (event.kind === "ended") {
        if (stream.session !== event.session) continue;
        if (event.reason === "superseded" && event.session.actor.kind === "user")
          stream.session = null;
        else this.live.delete(stream.streamId);
      } else if (event.kind === "refused") {
        if (event.actor.kind === "user" && stream.key === event.target.key && !stream.session)
          this.live.delete(stream.streamId);
      } else if (stream.key === event.target.key) this.live.delete(stream.streamId);
    }
  }

  /** Restarts a running stream when its viewers' merged wants changed (same id, same session). */
  private async retuneLive(stream: LiveStream): Promise<void> {
    const target = parseTargetKey(stream.key);
    const want = mergeLiveOptions(stream.options.values(), this.featuresOf(target));
    if (JSON.stringify(want) === JSON.stringify(stream.want)) return;
    stream.want = want;
    const session = stream.session;
    const link = this.links.get(target.deviceId);
    if (!session || session.state !== "granted" || !link?.isOpen) return;
    await this.startLive(link, stream, session, session.target).catch((error: unknown) =>
      this.log.warn({ err: error, deviceKey: stream.key }, "remote_device_live_retune_failed"),
    );
  }

  /**
   * The device is back after a drop: restart the person's streams under the same id and session
   * (the device keeps granted sessions for 2 minutes, so no new consent). A device that lost the
   * session (it restarted) is asked once more by `withSession`.
   */
  private resumeLiveAfterReconnect(deviceId: string): void {
    for (const stream of this.live.values()) {
      if (parseTargetKey(stream.key).deviceId !== deviceId || !stream.session) continue;
      const scopes = stream.session.scopes;
      void this.withSession(
        stream.key,
        { kind: "user" },
        scopes,
        async ({ link, session, target }) => {
          if (this.live.get(stream.streamId) !== stream) return;
          stream.session = session;
          await this.startLive(link, stream, session, target);
          this.log.info({ deviceId, streamId: stream.streamId }, "remote_device_live_resumed");
        },
      ).catch((error: unknown) => {
        if (this.live.get(stream.streamId) === stream) this.live.delete(stream.streamId);
        this.log.warn({ err: error, deviceKey: stream.key }, "remote_device_live_resume_failed");
      });
    }
  }

  /** Restarts the person's live streams of `session.target` that lost their session to an upgrade. */
  private resumeLive(session: DeviceSession): void {
    const link = this.links.get(session.target.deviceId);
    for (const stream of this.live.values()) {
      if (stream.key !== session.target.key || stream.session) continue;
      stream.session = session;
      if (!link?.isOpen) continue;
      void this.startLive(link, stream, session, session.target).catch((error: unknown) => {
        if (this.live.get(stream.streamId) === stream) this.live.delete(stream.streamId);
        this.log.warn({ err: error, deviceKey: stream.key }, "remote_device_live_resume_failed");
      });
    }
  }

  // COMPAT(remoteDevicesTakeControl): apps up to v0.12.7 send these; remove after 2027-06-01.
  takeControl(key: string): void {
    this.sessions.takeControl(parseTargetKey(key));
    this.auditAction({ kind: "user" }, key, "take_control", true);
    this.emitDevice(parseTargetKey(key).deviceId);
  }

  giveBack(key: string): void {
    this.sessions.giveBack(parseTargetKey(key));
    this.auditAction({ kind: "user" }, key, "give_back", true);
    this.emitDevice(parseTargetKey(key).deviceId);
  }

  /** Pause agent (ADR-0074 §1): agents keep their lease, every `device_*` call is refused. */
  pauseAgents(key: string): void {
    this.sessions.pauseAgents(parseTargetKey(key));
    this.auditAction({ kind: "user" }, key, "pause_agents", true);
    this.emitDevice(parseTargetKey(key).deviceId);
  }

  resumeAgents(key: string): void {
    this.sessions.resumeAgents(parseTargetKey(key));
    this.auditAction({ kind: "user" }, key, "resume_agents", true);
    this.emitDevice(parseTargetKey(key).deviceId);
  }

  activity(filter: { deviceKey?: string; agentId?: string; limit: number }): AuditEntry[] {
    return this.audit.read({
      deviceId: filter.deviceKey,
      agentId: filter.agentId,
      limit: filter.limit,
    });
  }

  offers(): PairingView[] {
    return this.pairing.list();
  }
}
