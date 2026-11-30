import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RemoteDevicesApi, RemoteDevicesPush } from "./api";
import { countRecent, hostFps, liveRateLabel, staleAfterMs, watchDevice } from "./live";
import type { RemoteDeviceLiveFrame } from "./types";

function fakeApi(live15 = true) {
  const calls: Array<{ type: string; params: Record<string, unknown> }> = [];
  const handlers = new Set<(message: RemoteDevicesPush) => void>();
  const api = {
    client: { getLastServerInfoMessage: () => ({ features: { remoteDevicesLive15: live15 } }) },
    call: async (type: string, params: Record<string, unknown>) => {
      calls.push({ type, params });
      return { requestId: "r", error: null, streamId: "s" };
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
  return { api, calls, frame };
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
  it("says Idle while an unchanged screen sends no frames", () => {
    expect(liveRateLabel({ fps: 0, rttMs: 40 })).toEqual({ kind: "idle" });
    expect(liveRateLabel({ fps: 12, rttMs: 40 })).toEqual({ kind: "fps", fps: 12, rttMs: 40 });
    expect(liveRateLabel({ fps: 3, rttMs: null })).toEqual({ kind: "fps", fps: 3, rttMs: null });
  });
});

describe("watchDevice", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("asks an older host for 4 fps when the device page wants 15", () => {
    const { api, calls } = fakeApi(false);
    const stop = watchDevice(
      api,
      "d1",
      15,
      () => {},
      () => {},
    );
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
      0.5,
      (f) => grid.push(f.seq),
      () => {},
    );
    const stopPage = watchDevice(
      api,
      "d1",
      4,
      (f) => page.push(f.seq),
      () => {},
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
    const stop = watchDevice(
      api,
      "d1",
      4,
      () => {},
      () => {},
    );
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
