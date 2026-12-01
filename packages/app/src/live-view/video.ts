// H.264 live view in the app (ADR-0076 §1), the platform-independent part: which packets go to
// the decoder, when to ask the device for a keyframe, and the numbers for the corner badge and the
// device's bitrate control. The decoder itself is WebCodecs (`video-surface.web.tsx` on Electron and
// browsers, a WebView page on phones); anything that cannot decode H.264 stays on JPEG.

/** One `remote_devices.live.video` push as the decoder needs it. */
export interface VideoPacket {
  seq: number;
  tsUs: number;
  keyframe: boolean;
  data: Uint8Array;
  codecString?: string;
  width: number;
  height: number;
  capturedAtMs?: number;
}

/** Decoder frames waiting above this: the decoder cannot keep up; skip to the next keyframe. */
export const MAX_DECODE_QUEUE = 4;
/** At most one keyframe request this often (a device answers within a frame or two). */
export const KEYFRAME_REQUEST_INTERVAL_MS = 500;

export type GateDecision =
  | { kind: "drop" }
  | { kind: "decode" }
  /** First keyframe, or the stream's codec string or size changed: configure, then decode. */
  | { kind: "configure"; codec: string };

/**
 * Keeps the decoder on a decodable stream. A P-frame is only useful after its keyframe: after a
 * join, a decode error, a packet lost on the way or a decoder that fell behind, everything up to
 * the next keyframe is dropped and one keyframe is asked for.
 */
export class VideoGate {
  private waitingForKey = true;
  private codec: string | null = null;
  private size = "";
  private lastAskMs = Number.NEGATIVE_INFINITY;
  private lastSeq: number | null = null;
  /** Packets dropped since `takeDropped`. */
  private droppedCount = 0;

  constructor(
    private readonly deps: {
      requestKeyframe(reason: string): void;
      now(): number;
      /** Codec string when a keyframe carries none (read from its SPS). */
      codecOf(packet: VideoPacket): string | null;
    },
  ) {}

  accept(packet: VideoPacket, decodeQueueSize: number): GateDecision {
    const gap = this.lastSeq !== null && packet.seq !== this.lastSeq + 1;
    this.lastSeq = packet.seq;
    if (!packet.keyframe) {
      if (gap) this.lose("dropped");
      else if (decodeQueueSize > MAX_DECODE_QUEUE) this.lose("decoder_behind");
      if (this.waitingForKey) {
        this.droppedCount += 1;
        this.ask("dropped");
        return { kind: "drop" };
      }
      return { kind: "decode" };
    }
    this.waitingForKey = false;
    const codec = packet.codecString ?? this.deps.codecOf(packet) ?? this.codec;
    if (!codec) {
      this.waitingForKey = true;
      this.droppedCount += 1;
      return { kind: "drop" };
    }
    const size = `${packet.width}x${packet.height}`;
    if (codec !== this.codec || size !== this.size) {
      this.codec = codec;
      this.size = size;
      return { kind: "configure", codec };
    }
    return { kind: "decode" };
  }

  /** The decoder failed: start again from the next keyframe (configure again too). */
  decodeFailed(): void {
    this.codec = null;
    this.lose("decode_error");
    this.ask("decode_error");
  }

  /** Viewer joined, or came back after the stream restarted. */
  reset(): void {
    this.waitingForKey = true;
    this.codec = null;
    this.size = "";
    this.lastSeq = null;
  }

  takeDropped(): number {
    const dropped = this.droppedCount;
    this.droppedCount = 0;
    return dropped;
  }

  private lose(reason: string): void {
    if (!this.waitingForKey) this.ask(reason);
    this.waitingForKey = true;
  }

  private ask(reason: string): void {
    const now = this.deps.now();
    if (now - this.lastAskMs < KEYFRAME_REQUEST_INTERVAL_MS) return;
    this.lastAskMs = now;
    this.deps.requestKeyframe(reason);
  }
}

/** The viewer's side of the link, once a second: corner badge and `live.feedback`. */
export interface VideoStatsSnapshot {
  /** Frames rendered in the last second. */
  fps: number;
  /** Kilobits received in the last second. */
  kbps: number;
  /** Mean decode time of the frames rendered in the last second. */
  decodeMs: number | null;
  /** Mean capture → render time of those frames (see `frameLatencyMs`). */
  latencyMs: number | null;
}

interface Sample {
  atMs: number;
  value: number;
}

function trim(samples: Sample[], now: number, windowMs: number): void {
  while (samples.length > 0 && now - samples[0]!.atMs > windowMs) samples.shift();
}

function mean(samples: Sample[]): number | null {
  if (samples.length === 0) return null;
  return samples.reduce((sum, sample) => sum + sample.value, 0) / samples.length;
}

export class VideoStats {
  private readonly bytes: Sample[] = [];
  private readonly decode: Sample[] = [];
  private readonly latency: Sample[] = [];
  private readonly rendered: Sample[] = [];

  received(bytes: number, now: number): void {
    this.bytes.push({ atMs: now, value: bytes });
  }

  renderedFrame(now: number, decodeMs: number, latencyMs: number | null): void {
    this.rendered.push({ atMs: now, value: 1 });
    this.decode.push({ atMs: now, value: decodeMs });
    if (latencyMs !== null) this.latency.push({ atMs: now, value: latencyMs });
  }

  snapshot(now: number, windowMs = 1_000): VideoStatsSnapshot {
    for (const list of [this.bytes, this.decode, this.latency, this.rendered])
      trim(list, now, windowMs);
    const bits = this.bytes.reduce((sum, sample) => sum + sample.value, 0) * 8;
    const decodeMs = mean(this.decode);
    const latencyMs = mean(this.latency);
    return {
      fps: this.rendered.length,
      kbps: Math.round(bits / windowMs),
      decodeMs: decodeMs === null ? null : Math.round(decodeMs * 10) / 10,
      latencyMs: latencyMs === null ? null : Math.round(latencyMs),
    };
  }
}

/**
 * Capture → render time of one frame. The device stamps `capturedAtMs` on its own clock, so the
 * direct difference is only right when the clocks agree; the sum of the measured legs (device
 * encode, half the device ↔ host round trip, half the host ↔ app round trip, decode) is right on
 * any clock. The direct value wins while it is plausible next to that sum, which on one machine or
 * NTP-synced machines it is; a skewed device clock falls back to the sum.
 */
export function frameLatencyMs(input: {
  nowMs: number;
  capturedAtMs?: number;
  encodeMs?: number;
  deviceRttMs?: number;
  appRttMs?: number | null;
  decodeMs: number;
}): number | null {
  const legs = [input.encodeMs, input.deviceRttMs, input.appRttMs];
  const known = legs.some((leg) => typeof leg === "number");
  const sum =
    (input.encodeMs ?? 0) +
    (input.deviceRttMs ?? 0) / 2 +
    (input.appRttMs ?? 0) / 2 +
    input.decodeMs;
  if (input.capturedAtMs !== undefined) {
    const direct = input.nowMs - input.capturedAtMs;
    if (direct >= 0 && (!known || direct <= sum * 3 + 100)) return direct;
  }
  return known ? sum : null;
}

/** "H.264" / "JPEG" in the corner badge. */
export type LiveCodec = "h264" | "jpeg";

export interface LiveBadge {
  fps: number;
  latencyMs: number | null;
  /** Megabits per second received, one decimal. */
  mbps: number | null;
  codec: LiveCodec;
}

/**
 * The corner badge (ADR-0076 §3): "{fps} fps · {latency} ms · {Mbit/s} · H.264|JPEG", or "Idle"
 * when nothing arrived in the last second (a device sends nothing while its screen is unchanged).
 */
export function liveBadgeParts(
  badge: LiveBadge,
): Array<{ key: "fps" | "ms" | "mbps" | "h264" | "jpeg"; values?: Record<string, string> }> | null {
  // A still screen: JPEG sends nothing, H.264 one tiny frame a second.
  if (badge.fps <= 1) return null;
  const parts: NonNullable<ReturnType<typeof liveBadgeParts>> = [
    { key: "fps", values: { fps: String(badge.fps) } },
  ];
  if (badge.latencyMs !== null)
    parts.push({ key: "ms", values: { ms: String(Math.round(badge.latencyMs)) } });
  if (badge.mbps !== null) parts.push({ key: "mbps", values: { mbps: badge.mbps.toFixed(1) } });
  parts.push({ key: badge.codec });
  return parts;
}
