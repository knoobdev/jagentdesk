import { describe, expect, it } from "vitest";
import {
  DeviceChildSchema,
  DaemonToDeviceMessageSchema,
  DeviceToDaemonMessageSchema,
  decodeDeviceBinaryFrame,
  encodeDeviceBinaryFrame,
} from "./wire.js";

const hello = {
  type: "device.hello",
  protocolVersion: 1,
  deviceId: "dvc_1",
  publicKey: "pk",
  signature: "sig",
  info: {
    name: "PC",
    platform: "linux",
    formFactor: "desktop",
    osVersion: "6",
    agentVersion: "0.12.7",
  },
  screen: { width: 1920, height: 1080 },
  capabilities: ["screen", "live", "input"],
  policy: { mode: "unattended", allowShell: false, allowFiles: false, paused: false },
  fileRoots: [],
};

describe("ADR-0076 wire additions", () => {
  it("parses a hello without the new fields and one that announces an H.264 encoder", () => {
    expect(DeviceToDaemonMessageSchema.safeParse(hello).success).toBe(true);
    const parsed = DeviceToDaemonMessageSchema.parse({
      ...hello,
      policy: { ...hello.policy, allowClipboard: true },
      features: {
        videoEncoders: [{ codec: "h264", api: "vaapi", hardware: true, profiles: ["main"] }],
        cursor: true,
        clipboardText: true,
        pointerButtons: true,
        pixelScroll: true,
      },
      displays: [{ id: "0", x: 0, y: 0, width: 1920, height: 1080, primary: true }],
    });
    expect(parsed.type === "device.hello" && parsed.features?.videoEncoders?.[0]?.api).toBe(
      "vaapi",
    );
  });

  it("keeps an encoder with a codec this build does not know (a newer agent stays admitted)", () => {
    const result = DeviceToDaemonMessageSchema.safeParse({
      ...hello,
      features: { videoEncoders: [{ codec: "av1", api: "nvenc", hardware: true }] },
    });
    expect(result.success).toBe(true);
  });

  it("accepts the JPEG-only live.start an older daemon sends and an H.264 subscribe", () => {
    const base = {
      type: "device.live.start.request",
      requestId: "r1",
      sessionId: "s1",
      streamId: "live1",
      maxFps: 15,
      maxEdge: 1280,
      quality: 60,
    };
    expect(DaemonToDeviceMessageSchema.safeParse(base).success).toBe(true);
    const video = DaemonToDeviceMessageSchema.parse({
      ...base,
      maxFps: 30,
      codec: "h264",
      minKbps: 500,
      maxKbps: 8000,
      cursor: true,
      clipboard: true,
    });
    expect(video.type === "device.live.start.request" && video.codec).toBe("h264");
    expect(DaemonToDeviceMessageSchema.safeParse({ ...base, maxFps: 61 }).success).toBe(false);
  });

  it("carries keyframe requests, viewer feedback and clipboard messages", () => {
    for (const message of [
      { type: "device.live.keyframe", streamId: "live1", reason: "decode_error" },
      { type: "device.live.feedback", streamId: "live1", rttMs: 40, decodeMs: 3, dropped: 2 },
      { type: "device.clipboard.set.request", requestId: "r", sessionId: "s", text: "hi" },
      { type: "device.clipboard.get.request", requestId: "r", sessionId: "s" },
    ]) {
      expect(DaemonToDeviceMessageSchema.safeParse(message).success).toBe(true);
    }
    for (const message of [
      { type: "device.clipboard.changed", streamId: "live1", text: "copied" },
      {
        type: "device.live.start.response",
        payload: { requestId: "r", error: null, codec: "h264", codecString: "avc1.42E01F" },
      },
      {
        type: "device.clipboard.get.response",
        payload: { requestId: "r", error: null, text: "x" },
      },
    ]) {
      expect(DeviceToDaemonMessageSchema.safeParse(message).success).toBe(true);
    }
  });

  it("accepts pointer button and pixel scroll input", () => {
    const input = (action: unknown) =>
      DaemonToDeviceMessageSchema.safeParse({
        type: "device.input.request",
        requestId: "r",
        sessionId: "s",
        action,
      }).success;
    expect(input({ kind: "button_down", x: 1, y: 2, button: "left" })).toBe(true);
    expect(input({ kind: "button_up", x: 3, y: 4, button: "left" })).toBe(true);
    expect(input({ kind: "scroll", x: 1, y: 1, dx: 0, dy: 12.5, unit: "pixel" })).toBe(true);
    expect(input({ kind: "scroll", x: 1, y: 1, dx: 0, dy: 1 })).toBe(true);
  });

  it("round-trips a video packet and a cursor shape through the binary envelope", () => {
    const nal = new Uint8Array([0, 0, 0, 1, 0x67, 0x42, 0, 0, 0, 1, 0x68, 0, 0, 0, 1, 0x65, 0x88]);
    const frame = encodeDeviceBinaryFrame(
      {
        type: "device.live.video",
        streamId: "live1",
        seq: 0,
        codec: "h264",
        keyframe: true,
        tsUs: 0,
        width: 1920,
        height: 1080,
        sourceWidth: 1920,
        sourceHeight: 1080,
        sourceX: 0,
        sourceY: 0,
        codecString: "avc1.42E01F",
        capturedAtMs: 1,
        stats: { codec: "h264", targetKbps: 4000, fps: 30 },
      },
      nal,
    );
    const decoded = decodeDeviceBinaryFrame(frame);
    expect(decoded?.header.type).toBe("device.live.video");
    expect(Array.from(decoded?.payload ?? [])).toEqual(Array.from(nal));

    const cursor = decodeDeviceBinaryFrame(
      encodeDeviceBinaryFrame(
        {
          type: "device.live.cursor",
          streamId: "live1",
          x: 10,
          y: 20,
          visible: true,
          shapeId: "arrow",
          width: 32,
          height: 32,
          hotX: 1,
          hotY: 1,
        },
        new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
      ),
    );
    expect(cursor?.header.type === "device.live.cursor" && cursor.header.shapeId).toBe("arrow");
  });
});

describe("iOS host child stateDetail", () => {
  const unsigned = {
    childId: "ios-00008110-000000000000001e",
    name: "iPhone",
    platform: "ios",
    formFactor: "phone",
    osVersion: "18.5",
    model: "iPhone14,5",
    state: "unavailable",
    stateDetail: "signing_needed",
    capabilities: ["screen", "touch"],
  };

  it("parses an unsigned iPhone in a hello and keeps its stateDetail", () => {
    const parsed = DeviceToDaemonMessageSchema.parse({
      ...hello,
      capabilities: [...hello.capabilities, "ios_host"],
      children: [unsigned],
    });
    expect(parsed.type === "device.hello" && parsed.children?.[0]?.stateDetail).toBe(
      "signing_needed",
    );
  });

  it("stays admitted by a daemon that predates stateDetail (state stays a known value)", () => {
    const oldChild = DeviceChildSchema.omit({ stateDetail: true });
    const parsed = oldChild.parse(unsigned);
    expect(parsed).toMatchObject({ state: "unavailable" });
    expect("stateDetail" in parsed).toBe(false);
    // Why the reason does not travel in `state`: the enum would reject the whole hello.
    expect(DeviceChildSchema.safeParse({ ...unsigned, state: "signing_needed" }).success).toBe(
      false,
    );
  });
});
