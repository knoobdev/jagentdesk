import { describe, expect, it } from "vitest";
import {
  frameLatencyMs,
  KEYFRAME_REQUEST_INTERVAL_MS,
  liveBadgeParts,
  MAX_DECODE_QUEUE,
  VideoGate,
  VideoStats,
  type VideoPacket,
} from "./video";

function packet(seq: number, keyframe: boolean, extra: Partial<VideoPacket> = {}): VideoPacket {
  return {
    seq,
    tsUs: seq * 33_333,
    keyframe,
    data: new Uint8Array(10),
    width: 1280,
    height: 720,
    ...(keyframe ? { codecString: "avc1.42E01F" } : {}),
    ...extra,
  };
}

function gate(now: { ms: number }) {
  const asks: string[] = [];
  const g = new VideoGate({
    requestKeyframe: (reason) => asks.push(reason),
    now: () => now.ms,
    codecOf: () => null,
  });
  return { g, asks };
}

describe("VideoGate", () => {
  it("drops P-frames before the first keyframe and asks for one once per interval", () => {
    const now = { ms: 0 };
    const { g, asks } = gate(now);
    expect(g.accept(packet(5, false), 0)).toEqual({ kind: "drop" });
    now.ms = 100;
    expect(g.accept(packet(6, false), 0)).toEqual({ kind: "drop" });
    expect(asks).toHaveLength(1);
    now.ms = KEYFRAME_REQUEST_INTERVAL_MS + 1;
    g.accept(packet(7, false), 0);
    expect(asks).toHaveLength(2);
    expect(g.accept(packet(8, true), 0)).toEqual({ kind: "configure", codec: "avc1.42E01F" });
    expect(g.accept(packet(9, false), 0)).toEqual({ kind: "decode" });
    expect(g.takeDropped()).toBe(3);
    expect(g.takeDropped()).toBe(0);
  });

  it("a lost packet drops everything up to the next keyframe, which decodes without reconfiguring", () => {
    const now = { ms: 0 };
    const { g, asks } = gate(now);
    g.accept(packet(0, true), 0);
    g.accept(packet(1, false), 0);
    expect(g.accept(packet(3, false), 0)).toEqual({ kind: "drop" });
    expect(asks).toEqual(["dropped"]);
    expect(g.accept(packet(4, false), 0)).toEqual({ kind: "drop" });
    expect(g.accept(packet(5, true), 0)).toEqual({ kind: "decode" });
  });

  it("a decoder that falls behind skips to the next keyframe", () => {
    const { g, asks } = gate({ ms: 0 });
    g.accept(packet(0, true), 0);
    expect(g.accept(packet(1, false), MAX_DECODE_QUEUE + 1)).toEqual({ kind: "drop" });
    expect(asks).toEqual(["decoder_behind"]);
  });

  it("a decode error asks for a keyframe and configures again", () => {
    const { g, asks } = gate({ ms: 0 });
    g.accept(packet(0, true), 0);
    g.decodeFailed();
    expect(asks).toEqual(["decode_error"]);
    expect(g.accept(packet(1, false), 0)).toEqual({ kind: "drop" });
    expect(g.accept(packet(2, true), 0).kind).toBe("configure");
  });

  it("a new size reconfigures", () => {
    const { g } = gate({ ms: 0 });
    g.accept(packet(0, true), 0);
    expect(g.accept(packet(1, true, { width: 1920, height: 1080 }), 0).kind).toBe("configure");
  });
});

describe("VideoStats", () => {
  it("counts the last second", () => {
    const stats = new VideoStats();
    stats.received(125_000, 0);
    stats.received(125_000, 500);
    stats.renderedFrame(500, 4, 80);
    stats.renderedFrame(900, 6, 100);
    expect(stats.snapshot(1_000)).toEqual({ fps: 2, kbps: 2_000, decodeMs: 5, latencyMs: 90 });
    expect(stats.snapshot(2_000)).toEqual({ fps: 0, kbps: 0, decodeMs: null, latencyMs: null });
  });
});

describe("frameLatencyMs", () => {
  it("uses the device clock when it agrees with the measured legs", () => {
    expect(
      frameLatencyMs({
        nowMs: 10_090,
        capturedAtMs: 10_000,
        encodeMs: 8,
        deviceRttMs: 40,
        appRttMs: 20,
        decodeMs: 3,
      }),
    ).toBe(90);
  });

  it("falls back to the legs when the device clock is off", () => {
    const legs = { encodeMs: 8, deviceRttMs: 40, appRttMs: 20, decodeMs: 2 };
    expect(frameLatencyMs({ nowMs: 10_000, capturedAtMs: 15_000, ...legs })).toBe(40);
    expect(frameLatencyMs({ nowMs: 20_000, capturedAtMs: 10_000, ...legs })).toBe(40);
  });

  it("is unknown without a clock or any leg", () => {
    expect(frameLatencyMs({ nowMs: 1, decodeMs: 2 })).toBeNull();
  });
});

describe("liveBadgeParts", () => {
  it("fps · ms · Mbit/s · codec, or idle", () => {
    expect(liveBadgeParts({ fps: 30, latencyMs: 72.4, mbps: 3.14, codec: "h264" })).toEqual([
      { key: "fps", values: { fps: "30" } },
      { key: "ms", values: { ms: "72" } },
      { key: "mbps", values: { mbps: "3.1" } },
      { key: "h264" },
    ]);
    expect(liveBadgeParts({ fps: 0, latencyMs: 10, mbps: 1, codec: "jpeg" })).toBeNull();
    expect(liveBadgeParts({ fps: 1, latencyMs: 10, mbps: 0.1, codec: "h264" })).toBeNull();
    expect(liveBadgeParts({ fps: 12, latencyMs: null, mbps: null, codec: "jpeg" })).toEqual([
      { key: "fps", values: { fps: "12" } },
      { key: "jpeg" },
    ]);
  });
});
