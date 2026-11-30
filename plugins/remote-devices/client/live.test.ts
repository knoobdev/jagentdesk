import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RemoteDevicesApi, RemoteDevicesPush } from "./api";
import {
  countRecent,
  hostFps,
  liveRateLabel,
  liveStartParams,
  staleAfterMs,
  watchDevice,
  type LiveCursor,
} from "./live";
import type { RemoteDeviceLiveFrame } from "./types";

function fakeApi(live15 = true, video = false, codec = "jpeg") {
  const calls: Array<{ type: string; params: Record<string, unknown> }> = [];
  const handlers = new Set<(message: RemoteDevicesPush) => void>();
  const api = {
    client: {
      getLastServerInfoMessage: () => ({
        features: { remoteDevicesLive15: live15, remoteDevicesVideo: video },
      }),
    },
    call: async (type: string, params: Record<string, unknown>) => {
      calls.push({ type, params });
      return { requestId: "r", error: null, streamId: "s", codec };
    },
    subscribe: (handler: (message: RemoteDevicesPush) => void) => {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
  } as unknown as RemoteDevicesApi;
  const frame = (key: string, seq: number) => {
    const payload: RemoteDeviceLiveFrame = {
      key,
      streamId: "s",
      seq,
      width: 10,
      height: 10,
      sourceWidth: 20,
      sourceHeight: 20,
      jpegBase64: "AA==",
    };
    for (const handler of handlers) handler({ type: "remote_devices.live.frame", payload });
  };
  const emit = (type: string, payload: unknown) => {
    for (const handler of handlers) handler({ type, payload });
  };
  return { api, calls, frame, emit };
}

describe("live rate", () => {
  it("asks hosts without the adaptive live view for at most 4 fps", () => {
    expect(hostFps(15, true)).toBe(15);
    expect(hostFps(15, false)).toBe(4);
    expect(hostFps(0.5, false)).toBe(0.5);
  });

  it("counts the frames of the last second", () => {
    const arrivals = [0, 100, 900, 1_050, 1_500];
    expect(countRecent(arrivals, 1_600)).toBe(3);
    expect(arrivals).toEqual([900, 1_050, 1_500]);
    expect(countRecent(arrivals, 5_000)).toBe(0);
  });
});

describe("live rate label", () => {
  it("says Idle while an unchanged screen sends no frames (or H.264's one a second)", () => {
    expect(liveRateLabel({ fps: 0, rttMs: 40 })).toEqual({ kind: "idle" });
    expect(liveRateLabel({ fps: 1, rttMs: 40 })).toEqual({ kind: "idle" });
    expect(liveRateLabel({ fps: 12, rttMs: 40 })).toEqual({ kind: "fps", fps: 12, rttMs: 40 });
    expect(liveRateLabel({ fps: 3, rttMs: null })).toEqual({ kind: "fps", fps: 3, rttMs: null });
  });
});

describe("watchDevice", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("asks an older host for 4 fps when the device page wants 15", () => {
    const { api, calls } = fakeApi(false);
    const stop = watchDevice(api, "d1", { fps: 15 }, { onFrame: () => {}, onError: () => {} });
    expect(calls[0]).toEqual({
      type: "remote_devices.live.start.request",
      params: { key: "d1", maxFps: 4 },
    });
    stop();
  });

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("shares one stream per device at the highest rate and stops with the last viewer", async () => {
    const { api, calls, frame } = fakeApi();
    const grid: number[] = [];
    const page: number[] = [];
    const stopGrid = watchDevice(
      api,
      "d1",
      { fps: 0.5 },
      { onFrame: (f) => grid.push(f.seq), onError: () => {} },
    );
    const stopPage = watchDevice(
      api,
      "d1",
      { fps: 4 },
      { onFrame: (f) => page.push(f.seq), onError: () => {} },
    );
    frame("d1", 1);
    frame("other", 2);
    expect(grid).toEqual([1]);
    expect(page).toEqual([1]);
    expect(calls.map((c) => [c.type, c.params.maxFps])).toEqual([
      ["remote_devices.live.start.request", 0.5],
      ["remote_devices.live.start.request", 4],
    ]);
    stopPage();
    expect(calls.at(-1)).toEqual({
      type: "remote_devices.live.start.request",
      params: { key: "d1", maxFps: 0.5 },
    });
    stopGrid();
    expect(calls.at(-1)).toEqual({
      type: "remote_devices.live.stop.request",
      params: { key: "d1" },
    });
  });

  it("starts a stream again when it goes quiet", async () => {
    const { api, calls, frame } = fakeApi();
    const stop = watchDevice(api, "d1", { fps: 4 }, { onFrame: () => {}, onError: () => {} });
    frame("d1", 1);
    vi.advanceTimersByTime(staleAfterMs(4) - 1_000);
    expect(calls.filter((c) => c.type.endsWith("live.start.request"))).toHaveLength(1);
    vi.advanceTimersByTime(4_000);
    expect(calls.filter((c) => c.type.endsWith("live.start.request"))).toHaveLength(2);
    stop();
  });

  it("gives the grid rate enough room before calling a stream stale", () => {
    expect(staleAfterMs(4)).toBe(6_000);
    expect(staleAfterMs(0.5)).toBe(6_000);
    expect(staleAfterMs(0.2)).toBe(15_000);
  });
});

describe("H.264 negotiation (ADR-0076)", () => {
  const host = { live15: true, video: true };

  it("asks for H.264 only when every viewer decodes it", () => {
    expect(
      liveStartParams("d1", [{ fps: 30, codecs: ["h264", "jpeg"], cursor: true }], host),
    ).toEqual({ key: "d1", maxFps: 30, codecs: ["h264", "jpeg"], cursor: true });
    expect(
      liveStartParams("d1", [{ fps: 30, codecs: ["h264", "jpeg"] }, { fps: 0.5 }], host).codecs,
    ).toEqual(["jpeg"]);
  });

  it("sends an older host only what it knows", () => {
    expect(
      liveStartParams("d1", [{ fps: 30, codecs: ["h264"], clipboard: true }], {
        live15: true,
        video: false,
      }),
    ).toEqual({ key: "d1", maxFps: 30 });
  });

  it("hands video packets, the pointer and the clipboard to the viewer, and follows a switch to JPEG", async () => {
    const { api, emit } = fakeApi(true, true, "h264");
    const codecs: string[] = [];
    const packets: number[] = [];
    const cursors: LiveCursor[] = [];
    const clips: string[] = [];
    const jpegs: number[] = [];
    const stop = watchDevice(
      api,
      "d1",
      { fps: 30, codecs: ["h264", "jpeg"], cursor: true, clipboard: true },
      {
        onFrame: (f) => jpegs.push(f.seq),
        onError: () => {},
        onCodec: (codec) => codecs.push(codec),
        onVideo: (packet) => packets.push(packet.data.length),
        onCursor: (cursor) => cursors.push(cursor),
        onClipboard: (text) => clips.push(text),
      },
    );
    await Promise.resolve();
    await Promise.resolve();
    emit("remote_devices.live.video", {
      key: "d1",
      streamId: "s",
      seq: 0,
      keyframe: true,
      tsUs: 0,
      width: 2,
      height: 2,
      sourceWidth: 4,
      sourceHeight: 4,
      dataBase64: "AAAAAWdC",
    });
    emit("remote_devices.live.cursor", {
      key: "d1",
      x: 1,
      y: 2,
      visible: true,
      shapeId: "arrow",
      width: 24,
      height: 38,
      hotX: 2,
      hotY: 4,
      scale: 2,
      imagePngBase64: "iVBO",
    });
    emit("remote_devices.live.cursor", { key: "d1", x: 3, y: 4, visible: true, shapeId: "arrow" });
    emit("remote_devices.clipboard.changed", { key: "d1", text: "copied" });
    emit("remote_devices.live.frame", {
      key: "d1",
      streamId: "s",
      seq: 9,
      width: 1,
      height: 1,
      sourceWidth: 1,
      sourceHeight: 1,
      jpegBase64: "AA==",
    });
    expect(codecs).toEqual(["h264", "jpeg"]);
    expect(packets).toEqual([6]);
    expect(cursors.at(-1)).toEqual({
      x: 3,
      y: 4,
      visible: true,
      image: { uri: "data:image/png;base64,iVBO", width: 12, height: 19, hotX: 1, hotY: 2 },
    });
    expect(clips).toEqual(["copied"]);
    expect(jpegs).toEqual([9]);
    stop();
  });
});
