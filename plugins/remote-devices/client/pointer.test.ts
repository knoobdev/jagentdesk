import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clientToDevice,
  MOVE_INTERVAL_MS,
  MOVE_STALL_MS,
  MoveCoalescer,
  pictureSize,
  SCROLL_INTERVAL_MS,
  ScrollBatcher,
  wheelPixels,
} from "./pointer";
import type { DeviceInputAction } from "./types";

describe("pictureSize", () => {
  const source = { width: 1920, height: 1080 };
  it("fits the stage keeping the aspect", () => {
    expect(
      pictureSize({ stage: { width: 960, height: 1000 }, source, zoom: "fit", pixelRatio: 2 }),
    ).toEqual({ width: 960, height: 540 });
  });

  it("100 % is one device pixel per screen pixel, times a pinch", () => {
    expect(
      pictureSize({ stage: { width: 10, height: 10 }, source, zoom: "actual", pixelRatio: 2 }),
    ).toEqual({ width: 960, height: 540 });
    expect(
      pictureSize({
        stage: { width: 10, height: 10 },
        source,
        zoom: "actual",
        pixelRatio: 1,
        scale: 2,
      }),
    ).toEqual({ width: 3840, height: 2160 });
  });
});

describe("clientToDevice", () => {
  const box = { left: 100, top: 50, width: 960, height: 540 };
  const source = { width: 1920, height: 1080 };
  it("maps through the picture box, outside is null unless clamped", () => {
    expect(clientToDevice({ x: 580, y: 320 }, box, source)).toEqual({ x: 960, y: 540 });
    expect(clientToDevice({ x: 90, y: 320 }, box, source)).toBeNull();
    expect(clientToDevice({ x: 90, y: 2000 }, box, source, true)).toEqual({ x: 0, y: 1079 });
  });
});

describe("MoveCoalescer", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("sends the newest point, one in flight, at most every 16 ms", async () => {
    const sent: Array<{ x: number; y: number }> = [];
    const pending: Array<() => void> = [];
    const coalescer = new MoveCoalescer({
      send: (point) => {
        sent.push(point);
        return new Promise<void>((resolve) => pending.push(resolve));
      },
      now: () => Date.now(),
    });
    coalescer.offer({ x: 1, y: 1 });
    coalescer.offer({ x: 2, y: 2 });
    coalescer.offer({ x: 3, y: 3 });
    expect(sent).toEqual([{ x: 1, y: 1 }]);
    pending.shift()!();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(MOVE_INTERVAL_MS);
    expect(sent).toEqual([
      { x: 1, y: 1 },
      { x: 3, y: 3 },
    ]);
    coalescer.offer({ x: 4, y: 4 });
    coalescer.cancel();
    pending.shift()!();
    await vi.advanceTimersByTimeAsync(MOVE_INTERVAL_MS * 2);
    expect(sent).toHaveLength(2);
    coalescer.stop();
  });

  it("a move whose answer never comes holds the next one for MOVE_STALL_MS only", async () => {
    const sent: Array<{ x: number; y: number }> = [];
    const pending: Array<() => void> = [];
    const coalescer = new MoveCoalescer({
      send: (point) => {
        sent.push(point);
        return new Promise<void>((resolve) => pending.push(resolve));
      },
      now: () => Date.now(),
    });
    coalescer.offer({ x: 1, y: 1 });
    coalescer.offer({ x: 2, y: 2 });
    await vi.advanceTimersByTimeAsync(MOVE_STALL_MS - 1);
    expect(sent).toEqual([{ x: 1, y: 1 }]);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent).toEqual([
      { x: 1, y: 1 },
      { x: 2, y: 2 },
    ]);
    // The late answer of the first move does not release the second one early.
    coalescer.offer({ x: 3, y: 3 });
    pending.shift()!();
    await vi.advanceTimersByTimeAsync(MOVE_INTERVAL_MS);
    expect(sent).toHaveLength(2);
    pending.shift()!();
    await vi.advanceTimersByTimeAsync(MOVE_INTERVAL_MS);
    expect(sent).toHaveLength(3);
    coalescer.stop();
  });
});

describe("ScrollBatcher", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("sends one pixel scroll per frame to pixel-scrolling devices", () => {
    const sent: DeviceInputAction[] = [];
    const batcher = new ScrollBatcher({ pixelScroll: () => true, send: (a) => sent.push(a) });
    batcher.add({ x: 5, y: 6 }, 0, 3);
    batcher.add({ x: 5, y: 6 }, 1, 4.5);
    vi.advanceTimersByTime(SCROLL_INTERVAL_MS);
    expect(sent).toEqual([{ kind: "scroll", x: 5, y: 6, dx: 1, dy: 7.5, unit: "pixel" }]);
  });

  it("turns pixels into notches for the rest and keeps tiny deltas until they add up", () => {
    const sent: DeviceInputAction[] = [];
    const batcher = new ScrollBatcher({ pixelScroll: () => false, send: (a) => sent.push(a) });
    batcher.add({ x: 0, y: 0 }, 0, 0.4);
    vi.advanceTimersByTime(SCROLL_INTERVAL_MS);
    expect(sent).toEqual([]);
    batcher.add({ x: 0, y: 0 }, 0, 120);
    vi.advanceTimersByTime(SCROLL_INTERVAL_MS);
    expect(sent).toEqual([{ kind: "scroll", x: 0, y: 0, dx: 0, dy: 1.2 }]);
  });
});

describe("wheelPixels", () => {
  it("lines and pages become pixels", () => {
    expect(wheelPixels(3, 1, 800)).toBe(48);
    expect(wheelPixels(1, 2, 800)).toBe(800);
    expect(wheelPixels(7, 0, 800)).toBe(7);
  });
});
