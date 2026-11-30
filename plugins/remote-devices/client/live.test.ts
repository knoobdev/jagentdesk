import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RemoteDevicesApi, RemoteDevicesPush } from "./api";
import { staleAfterMs, watchDevice } from "./live";
import type { RemoteDeviceLiveFrame } from "./types";

function fakeApi() {
  const calls: Array<{ type: string; params: Record<string, unknown> }> = [];
  const handlers = new Set<(message: RemoteDevicesPush) => void>();
  const api = {
    client: null,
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

describe("watchDevice", () => {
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
