// Remote-desktop pointer pieces of the live view (ADR-0076 §2), platform-free so they are tested
// on their own: picture placement for fit / 100 %, client point → device pixel, pointer moves
// coalesced to ≤ 60 Hz with one request in flight, and wheel/trackpad deltas batched per frame.

import type { DeviceInputAction } from "./types";
import type { Size } from "./model";

/** Pointer moves leave at most this often (60 Hz). */
export const MOVE_INTERVAL_MS = 16;
/** A move still unanswered after this stops holding the next one (a lost or very late answer). */
export const MOVE_STALL_MS = 1_000;
/** Wheel / two-finger deltas are batched this long before one `scroll` leaves. */
export const SCROLL_INTERVAL_MS = 16;
/** Pixels of one wheel notch for devices without pixel scrolling. */
export const PIXELS_PER_NOTCH = 100;
/** A touch held this long without moving is a right click on a computer, a long press on a phone. */
export const TOUCH_LONG_PRESS_MS = 500;
/** A touch that moves less than this (layout px) is a tap. */
export const TOUCH_SLOP = 8;

export type LiveZoom = "fit" | "actual";

/**
 * Layout size of the picture: `fit` scales it into the stage keeping its aspect; `actual` shows
 * one device pixel per screen pixel (device pixels ÷ the screen's pixel ratio), times `scale` from
 * a pinch.
 */
export function pictureSize(input: {
  stage: Size;
  source: Size;
  zoom: LiveZoom;
  pixelRatio: number;
  scale?: number;
}): Size {
  const { stage, source } = input;
  if (source.width <= 0 || source.height <= 0) return { width: 0, height: 0 };
  const pinch = input.scale ?? 1;
  if (input.zoom === "actual") {
    const ratio = Math.max(input.pixelRatio, 0.1);
    return { width: (source.width / ratio) * pinch, height: (source.height / ratio) * pinch };
  }
  if (stage.width <= 0 || stage.height <= 0) return { width: 0, height: 0 };
  const fit = Math.min(stage.width / source.width, stage.height / source.height);
  return { width: source.width * fit * pinch, height: source.height * fit * pinch };
}

/**
 * A point in client coordinates → device pixels, given where the picture is drawn. Outside the
 * picture → null unless `clamp` (a drag that leaves the picture keeps its button held at the edge).
 */
export function clientToDevice(
  point: { x: number; y: number },
  picture: { left: number; top: number; width: number; height: number },
  source: Size,
  clamp = false,
): { x: number; y: number } | null {
  if (picture.width <= 0 || picture.height <= 0) return null;
  let rx = (point.x - picture.left) / picture.width;
  let ry = (point.y - picture.top) / picture.height;
  if (!clamp && (rx < 0 || ry < 0 || rx >= 1 || ry >= 1)) return null;
  rx = Math.min(Math.max(rx, 0), 1);
  ry = Math.min(Math.max(ry, 0), 1);
  return {
    x: Math.min(source.width - 1, Math.round(rx * source.width)),
    y: Math.min(source.height - 1, Math.round(ry * source.height)),
  };
}

/**
 * Pointer moves to the device: the newest point wins, at most one request in flight and one every
 * `MOVE_INTERVAL_MS`. A slow link therefore never queues moves; the device pointer jumps to where
 * the person's pointer is now. A move unanswered for `MOVE_STALL_MS` no longer counts as in
 * flight, so a lost answer never freezes the pointer. `flush` sends the pending point at once (before a button press, so
 * the press lands where the pointer is).
 */
export class MoveCoalescer {
  private pending: { x: number; y: number } | null = null;
  private inFlight = false;
  private flight = 0;
  private stall: ReturnType<typeof setTimeout> | null = null;
  private lastSentMs = Number.NEGATIVE_INFINITY;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly deps: {
      send(point: { x: number; y: number }): Promise<unknown>;
      now(): number;
    },
  ) {}

  offer(point: { x: number; y: number }): void {
    this.pending = point;
    this.pump();
  }

  /** Drops the pending point (a press is about to carry the position itself). */
  cancel(): void {
    this.pending = null;
  }

  stop(): void {
    this.pending = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.stall) clearTimeout(this.stall);
    this.stall = null;
  }

  private pump(): void {
    if (!this.pending || this.inFlight || this.timer) return;
    const wait = this.lastSentMs + MOVE_INTERVAL_MS - this.deps.now();
    if (wait > 0) {
      this.timer = setTimeout(() => {
        this.timer = null;
        this.pump();
      }, wait);
      return;
    }
    const point = this.pending;
    this.pending = null;
    this.inFlight = true;
    this.lastSentMs = this.deps.now();
    const flight = ++this.flight;
    const land = () => {
      if (flight !== this.flight || !this.inFlight) return;
      if (this.stall) clearTimeout(this.stall);
      this.stall = null;
      this.inFlight = false;
      this.pump();
    };
    this.stall = setTimeout(land, MOVE_STALL_MS);
    void this.deps
      .send(point)
      .catch(() => {})
      .finally(land);
  }
}

/** Browser wheel delta → pixels (`deltaMode` 1 = lines, 2 = pages). */
export function wheelPixels(delta: number, deltaMode: number, pageSize: number): number {
  if (deltaMode === 1) return delta * 16;
  if (deltaMode === 2) return delta * pageSize;
  return delta;
}

/**
 * Wheel and trackpad deltas batched per frame into one `scroll`: pixels for devices with
 * `features.pixelScroll` (smooth, keeps the trackpad's own acceleration), fractional notches for
 * the rest. Positive dy scrolls down.
 */
export class ScrollBatcher {
  private dx = 0;
  private dy = 0;
  private at: { x: number; y: number } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly deps: {
      pixelScroll: () => boolean;
      send(action: DeviceInputAction): void;
    },
  ) {}

  add(at: { x: number; y: number }, dx: number, dy: number): void {
    this.dx += dx;
    this.dy += dy;
    this.at = at;
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flush();
    }, SCROLL_INTERVAL_MS);
  }

  flush(): void {
    const at = this.at;
    const { dx, dy } = this;
    this.dx = 0;
    this.dy = 0;
    if (!at || (dx === 0 && dy === 0)) return;
    if (this.deps.pixelScroll()) {
      this.deps.send({ kind: "scroll", ...at, dx, dy, unit: "pixel" });
      return;
    }
    const round = (value: number) => Math.round((value / PIXELS_PER_NOTCH) * 100) / 100;
    if (round(dx) === 0 && round(dy) === 0) {
      // Keep tiny trackpad deltas until they add up to something a wheel can do.
      this.dx = dx;
      this.dy = dy;
      return;
    }
    this.deps.send({ kind: "scroll", ...at, dx: round(dx), dy: round(dy) });
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
