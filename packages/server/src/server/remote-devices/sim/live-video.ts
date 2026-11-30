/**
 * The simulated device's H.264 live stream (ADR-0076, docs/remote-devices-protocol.md § H.264
 * video): capture at the asked rate while the picture changes (1 frame/s while it is still),
 * encode with `SimH264Encoder`, one `device.live.video` per access unit, acked by the daemon.
 * Bitrate follows `device.live.feedback` and the ack round trip; the pointer leaves as
 * `device.live.cursor` and the clipboard as `device.clipboard.changed`.
 */
import { deflateSync } from "node:zlib";
import type { DeviceBinaryHeader } from "@jagentdesk/protocol/remote-devices/wire";
import type { SimScreen } from "./screen.js";
import { SimH264Encoder, type SimAccessUnit } from "./video.js";

/** Unacknowledged packets in flight; capture skips while the window is full. */
const VIDEO_WINDOW = 8;
const STILL_INTERVAL_MS = 1_000;
const CURSOR_INTERVAL_MS = 16;
const KEYFRAME_COOLDOWN_MS = 1_000;
/** The encoder restarts (an IDR) for a bitrate step at most this often. */
const RATE_STEP_MS = 2_000;

export interface SimVideoOptions {
  streamId: string;
  fps: number;
  minKbps: number;
  maxKbps: number;
  maxEdge: number;
  cursor: boolean;
  clipboard: boolean;
  screen: SimScreen;
  sendBinary(header: DeviceBinaryHeader, payload: Uint8Array): Promise<void>;
  sendJson(message: unknown): void;
  /** The encoder could not start: the stream should go on as JPEG. */
  onFailed(reason: string): void;
}

export interface SimVideoFeedback {
  /** What the viewer received in the last second. */
  kbps?: number;
  dropped?: number;
  queuedBytes?: number;
  latencyMs?: number;
  maxKbps?: number;
}

export class SimVideoStream {
  readonly width: number;
  readonly height: number;
  private encoder: SimH264Encoder | null = null;
  private readonly timer: ReturnType<typeof setInterval>;
  private readonly cursorTimer: ReturnType<typeof setInterval> | null;
  private seq = 0;
  private readonly startedMs = Date.now();
  private readonly sentAtMs = new Map<number, number>();
  /** Capture time of each frame written to the current encoder, by input index. */
  private captures: number[] = [];
  private lastVersion = -1;
  private lastCaptureMs = 0;
  private kbps: number;
  private ceilingKbps: number;
  private rttMs: number | null = null;
  private encodeMs: number | null = null;
  private keyframeAtMs = 0;
  /** Share of the asked frame rate captured now (the last resort of rate control). */
  private fpsScale = 1;
  private calmSinceMs = Date.now();
  private sentWindow: Array<{ atMs: number; bytes: number }> = [];
  private lastCursorKey = "";
  private shapeSent = false;
  private stopped = false;

  constructor(private readonly options: SimVideoOptions) {
    const scale = Math.min(
      1,
      options.maxEdge / Math.max(options.screen.width, options.screen.height),
    );
    this.width = Math.max(2, Math.floor((options.screen.width * scale) / 2) * 2);
    this.height = Math.max(2, Math.floor((options.screen.height * scale) / 2) * 2);
    this.ceilingKbps = options.maxKbps;
    this.kbps = Math.min(options.maxKbps, Math.max(options.minKbps, 2_500));
    this.restartEncoder();
    this.timer = setInterval(() => this.capture(), Math.max(10, Math.round(1000 / options.fps)));
    this.cursorTimer = options.cursor
      ? setInterval(() => this.sendCursor(), CURSOR_INTERVAL_MS)
      : null;
    if (options.clipboard) options.screen.onClipboard = (text) => this.clipboardChanged(text);
  }

  get info() {
    return {
      codec: "h264",
      encoder: "openh264",
      hardware: false,
      width: this.width,
      height: this.height,
    };
  }

  ack(seq: number): void {
    const sent = this.sentAtMs.get(seq);
    if (sent === undefined) return;
    this.sentAtMs.delete(seq);
    const sample = Date.now() - sent;
    this.rttMs = this.rttMs === null ? sample : this.rttMs * 0.8 + sample * 0.2;
  }

  /** `device.live.keyframe`: restart the encoder (its first frame is an IDR) and resend the shape. */
  keyframe(): void {
    this.shapeSent = false;
    this.lastCursorKey = "";
    if (Date.now() - this.keyframeAtMs < KEYFRAME_COOLDOWN_MS) return;
    this.restartEncoder();
    this.lastVersion = -1;
  }

  /** `device.live.feedback`: drops or a growing queue lower the bitrate; calm raises it again. */
  feedback(feedback: SimVideoFeedback): void {
    if (feedback.maxKbps) this.ceilingKbps = Math.min(this.options.maxKbps, feedback.maxKbps);
    const congested =
      (feedback.dropped ?? 0) > 0 ||
      (feedback.queuedBytes ?? 0) > 256 * 1024 ||
      (feedback.latencyMs ?? 0) > 300;
    const now = Date.now();
    let next = this.kbps;
    if (congested) {
      // Aim under what actually got through; at the bottom of the range, fewer frames.
      const delivered = feedback.kbps && feedback.kbps > 0 ? feedback.kbps * 0.85 : this.kbps * 0.6;
      const atBottom = this.kbps <= this.options.minKbps * 1.05;
      next = Math.max(this.options.minKbps, Math.round(Math.min(this.kbps * 0.75, delivered)));
      // Frame rate only once the bitrate is already at the bottom (ADR-0076: bitrate first).
      if (atBottom) this.fpsScale = Math.max(0.4, this.fpsScale * 0.8);
      this.calmSinceMs = now;
    } else if (now - this.calmSinceMs > 3_000) {
      if (this.fpsScale < 1) this.fpsScale = Math.min(1, this.fpsScale * 1.25);
      else next = Math.round(this.kbps * 1.25);
      this.calmSinceMs = now;
    }
    next = Math.min(this.ceilingKbps, next);
    if (Math.abs(next - this.kbps) / this.kbps >= 0.15 && now - this.keyframeAtMs >= RATE_STEP_MS) {
      this.kbps = next;
      this.restartEncoder();
    }
  }

  stop(): void {
    this.stopped = true;
    clearInterval(this.timer);
    if (this.cursorTimer) clearInterval(this.cursorTimer);
    this.encoder?.close();
    this.encoder = null;
    if (this.options.screen.onClipboard) this.options.screen.onClipboard = null;
  }

  private restartEncoder(): void {
    this.encoder?.close();
    this.captures = [];
    this.keyframeAtMs = Date.now();
    const encoder = new SimH264Encoder({
      width: this.width,
      height: this.height,
      fps: this.options.fps,
      kbps: this.kbps,
      onUnit: (unit, index) => this.sendUnit(unit, this.captures[index] ?? Date.now()),
      onExit: (error) => {
        if (this.encoder === encoder && !this.stopped && error) this.options.onFailed(error);
      },
    });
    this.encoder = encoder;
  }

  private capture(): void {
    const now = Date.now();
    const screen = this.options.screen;
    const changed = screen.version !== this.lastVersion;
    if (!changed && now - this.lastCaptureMs < STILL_INTERVAL_MS) return;
    if (now - this.lastCaptureMs < 1000 / (this.options.fps * this.fpsScale) - 5) return;
    if (this.sentAtMs.size >= VIDEO_WINDOW || !this.encoder) return;
    const frame = screen.grayFrame(Math.max(this.width, this.height));
    if (!this.encoder.write(frame.pixels)) return;
    this.captures.push(now);
    this.lastVersion = screen.version;
    this.lastCaptureMs = now;
  }

  private sendUnit(unit: SimAccessUnit, capturedAtMs: number): void {
    if (this.stopped) return;
    const now = Date.now();
    this.encodeMs =
      this.encodeMs === null
        ? now - capturedAtMs
        : this.encodeMs * 0.8 + (now - capturedAtMs) * 0.2;
    this.sentWindow.push({ atMs: now, bytes: unit.data.length });
    while (this.sentWindow.length > 0 && now - this.sentWindow[0]!.atMs > 1_000)
      this.sentWindow.shift();
    const seq = this.seq++;
    this.sentAtMs.set(seq, now);
    const screen = this.options.screen;
    void this.options
      .sendBinary(
        {
          type: "device.live.video",
          streamId: this.options.streamId,
          seq,
          codec: "h264",
          keyframe: unit.keyframe,
          tsUs: (capturedAtMs - this.startedMs) * 1000,
          width: this.width,
          height: this.height,
          sourceWidth: screen.width,
          sourceHeight: screen.height,
          sourceX: 0,
          sourceY: 0,
          ...(unit.keyframe && unit.codecString ? { codecString: unit.codecString } : {}),
          capturedAtMs,
          stats: {
            codec: "h264",
            fps: this.sentWindow.length,
            targetFps: this.options.fps,
            kbps: Math.round(this.sentWindow.reduce((sum, entry) => sum + entry.bytes, 0) / 125),
            targetKbps: this.kbps,
            encodeMs: Math.round(this.encodeMs),
            encoder: "openh264",
            hardware: false,
            ...(this.rttMs !== null ? { rttMs: Math.round(this.rttMs) } : {}),
          },
        },
        unit.data,
      )
      .catch(() => this.sentAtMs.delete(seq));
  }

  private sendCursor(): void {
    const { x, y } = this.options.screen.pointer;
    const key = `${Math.round(x)},${Math.round(y)}`;
    if (key === this.lastCursorKey && this.shapeSent) return;
    this.lastCursorKey = key;
    const withShape = !this.shapeSent;
    this.shapeSent = true;
    void this.options
      .sendBinary(
        {
          type: "device.live.cursor",
          streamId: this.options.streamId,
          x,
          y,
          visible: true,
          shapeId: "arrow",
          width: ARROW.width,
          height: ARROW.height,
          hotX: 0,
          hotY: 0,
          scale: 1,
        },
        withShape ? arrowPng() : new Uint8Array(0),
      )
      .catch(() => {});
  }

  private clipboardChanged(text: string): void {
    this.options.sendJson({
      type: "device.clipboard.changed",
      streamId: this.options.streamId,
      text,
    });
  }
}

// ── Pointer image ──────────────────────────────────────────────────────

const ARROW = {
  width: 12,
  height: 19,
  // B = border, W = fill, . = transparent
  rows: [
    "B...........",
    "BB..........",
    "BWB.........",
    "BWWB........",
    "BWWWB.......",
    "BWWWWB......",
    "BWWWWWB.....",
    "BWWWWWWB....",
    "BWWWWWWWB...",
    "BWWWWWWWWB..",
    "BWWWWWWWWWB.",
    "BWWWWWWBBBBB",
    "BWWWBWWB....",
    "BWWBBWWB....",
    "BWB..BWWB...",
    "BB...BWWB...",
    "B.....BWWB..",
    "......BWWB..",
    ".......BB...",
  ],
};

let arrowCache: Uint8Array | null = null;

function crc32(bytes: Uint8Array): number {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ -1) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** The arrow pointer as an RGBA PNG (what a desktop agent sends for its system pointer). */
export function arrowPng(): Uint8Array {
  if (arrowCache) return arrowCache;
  const { width, height, rows } = ARROW;
  const raw = new Uint8Array(height * (1 + width * 4));
  rows.forEach((row, y) => {
    raw[y * (1 + width * 4)] = 0;
    for (let x = 0; x < width; x++) {
      const at = y * (1 + width * 4) + 1 + x * 4;
      const cell = row[x];
      const value = cell === "W" ? 255 : 0;
      raw.set([value, value, value, cell === "." ? 0 : 255], at);
    }
  });
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, 6, 0, 0, 0], 8);
  const parts = [
    Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", new Uint8Array(deflateSync(raw))),
    chunk("IEND", new Uint8Array(0)),
  ];
  const png = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    png.set(part, offset);
    offset += part.length;
  }
  arrowCache = png;
  return png;
}
