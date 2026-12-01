import { describe, expect, it } from "vitest";

import {
  FileTransferOpcode,
  PluginFrameOpcode,
  ScreenFrameOpcode,
  ScreenVideoOpcode,
  TerminalStreamOpcode,
  decodeBinaryFrame,
  decodeScreenFrame,
  decodeScreenVideoFrame,
  encodeScreenFrame,
  encodeScreenVideoFrame,
} from "./index.js";

describe("screen binary frames", () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0x01, 0x02, 0xff, 0xd9]);

  it("uses an opcode no other binary frame family uses", () => {
    expect(Object.values(TerminalStreamOpcode)).not.toContain(ScreenFrameOpcode);
    expect(Object.values(FileTransferOpcode)).not.toContain(ScreenFrameOpcode);
  });

  it("round-trips the fixed header and the JPEG bytes", () => {
    const encoded = encodeScreenFrame({
      subscriptionId: "screen-a1b2c3",
      seq: 4_000_000_001,
      width: 576,
      height: 1280,
      timestamp_ms: 1_793_000_000_123,
      jpeg,
    });
    expect(encoded[0]).toBe(0x20);
    expect(encoded.byteLength).toBe(2 + "screen-a1b2c3".length + 16 + jpeg.byteLength);
    expect(decodeScreenFrame(encoded)).toEqual({
      subscriptionId: "screen-a1b2c3",
      seq: 4_000_000_001,
      width: 576,
      height: 1280,
      timestamp_ms: 1_793_000_000_123,
      jpeg,
    });
  });

  it("is routed by the shared demux", () => {
    const encoded = encodeScreenFrame({
      subscriptionId: "s",
      seq: 1,
      width: 1,
      height: 1,
      timestamp_ms: 0,
      jpeg,
    });
    expect(decodeBinaryFrame(encoded)?.kind).toBe("screen");
  });

  it("rejects truncated frames", () => {
    const encoded = encodeScreenFrame({
      subscriptionId: "s",
      seq: 1,
      width: 1,
      height: 1,
      timestamp_ms: 0,
      jpeg,
    });
    expect(decodeScreenFrame(encoded.subarray(0, 10))).toBeNull();
    expect(decodeScreenFrame(new Uint8Array([0x20, 0]))).toBeNull();
  });
});

describe("screen video binary frames (ADR-0080)", () => {
  const annexB = new Uint8Array([0, 0, 0, 1, 0x67, 0x42, 0xc0, 0x1f, 0, 0, 0, 1, 0x65, 0x88]);

  it("uses an opcode no other binary frame family uses", () => {
    expect(ScreenVideoOpcode).not.toBe(ScreenFrameOpcode);
    expect(Object.values(TerminalStreamOpcode)).not.toContain(ScreenVideoOpcode);
    expect(Object.values(FileTransferOpcode)).not.toContain(ScreenVideoOpcode);
    expect(Object.values(PluginFrameOpcode)).not.toContain(ScreenVideoOpcode);
  });

  it("round-trips header, flags and the Annex-B bytes", () => {
    const frame = {
      subscriptionId: "screen-v1",
      seq: 42,
      width: 576,
      height: 1280,
      timestamp_ms: 1_793_000_000_123.5,
      pts_us: 123_456_789,
      keyframe: true,
      data: annexB,
    };
    const encoded = encodeScreenVideoFrame(frame);
    expect(encoded[0]).toBe(0x21);
    expect(encoded.byteLength).toBe(2 + "screen-v1".length + 25 + annexB.byteLength);
    expect(decodeScreenVideoFrame(encoded)).toEqual(frame);
    expect(decodeScreenVideoFrame(encodeScreenVideoFrame({ ...frame, keyframe: false }))).toEqual({
      ...frame,
      keyframe: false,
    });
    expect(decodeBinaryFrame(encoded)).toEqual({ kind: "screen_video", frame });
  });

  it("rejects truncated frames and a JPEG frame", () => {
    const encoded = encodeScreenVideoFrame({
      subscriptionId: "s",
      seq: 1,
      width: 2,
      height: 2,
      timestamp_ms: 1,
      pts_us: 1,
      keyframe: false,
      data: annexB,
    });
    expect(decodeScreenVideoFrame(encoded.subarray(0, 10))).toBeNull();
    expect(
      decodeScreenVideoFrame(
        encodeScreenFrame({
          subscriptionId: "s",
          seq: 1,
          width: 2,
          height: 2,
          timestamp_ms: 1,
          jpeg: annexB,
        }),
      ),
    ).toBeNull();
  });
});
