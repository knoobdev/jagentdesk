/** @vitest-environment jsdom */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { HostStatsSample } from "@jagentdesk/protocol/host-stats";
import { HOST_STATS_UNFOCUSED_REFRESH_MS, useHostStatsSample } from "./use-host-stats";

const host = vi.hoisted(() => {
  const state = {
    listener: null as null | ((sample: HostStatsSample) => void),
    unsubscribe: vi.fn(),
    /** The interval the hook asked for, as the daemon client would send it. */
    intervals: [] as (number | null)[],
    client: {
      subscribeHostStats: (
        listener: (sample: HostStatsSample) => void,
        options?: { intervalMs?: number | null },
      ) => {
        state.listener = listener;
        state.intervals.push(options?.intervalMs ?? null);
        return state.unsubscribe;
      },
      setHostStatsInterval: (
        listener: (sample: HostStatsSample) => void,
        intervalMs: number | null,
      ) => {
        if (listener !== state.listener) throw new Error("unknown listener");
        if (state.intervals.at(-1) !== intervalMs) state.intervals.push(intervalMs);
      },
    },
  };
  return state;
});

vi.mock("@/runtime/host-features", () => ({ useHostFeature: () => true }));
vi.mock("@/runtime/host-runtime", () => ({
  useHostRuntimeIsConnected: () => true,
  // The real client is one object per host; a new one per render would resubscribe each time.
  useHostRuntimeClient: () => host.client,
}));

function sample(cpuPercent: number): HostStatsSample {
  return { sampledAtMs: Date.now(), cpuPercent, memory: null, disk: null, network: null };
}

function push(cpuPercent: number): void {
  act(() => host.listener?.(sample(cpuPercent)));
}

beforeEach(() => {
  vi.useFakeTimers();
  host.listener = null;
  host.intervals = [];
  host.unsubscribe.mockClear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("shows every sample while the window is focused", () => {
  const { result } = renderHook(() => useHostStatsSample("host", true, true));
  push(10);
  push(20);
  expect(result.current?.cpuPercent).toBe(20);
});

it("moves at most every 10 s while the window is not focused, and catches up on focus", () => {
  const { result, rerender } = renderHook(
    ({ focused }: { focused: boolean }) => useHostStatsSample("host", true, focused),
    { initialProps: { focused: false } },
  );
  push(10);
  expect(result.current?.cpuPercent).toBe(10);

  vi.advanceTimersByTime(2_000);
  push(20);
  expect(result.current?.cpuPercent).toBe(10);

  vi.advanceTimersByTime(HOST_STATS_UNFOCUSED_REFRESH_MS);
  push(30);
  expect(result.current?.cpuPercent).toBe(30);

  vi.advanceTimersByTime(2_000);
  push(40);
  expect(result.current?.cpuPercent).toBe(30);
  rerender({ focused: true });
  expect(result.current?.cpuPercent).toBe(40);
  // The subscription stayed open the whole time.
  expect(host.unsubscribe).not.toHaveBeenCalled();
});

it("asks the daemon for a reading every 10 s while unfocused and the default pace on focus", () => {
  const { rerender } = renderHook(
    ({ focused }: { focused: boolean }) => useHostStatsSample("host", true, focused),
    { initialProps: { focused: false } },
  );
  expect(host.intervals).toEqual([HOST_STATS_UNFOCUSED_REFRESH_MS]);
  rerender({ focused: true });
  rerender({ focused: false });
  expect(host.intervals).toEqual([
    HOST_STATS_UNFOCUSED_REFRESH_MS,
    null,
    HOST_STATS_UNFOCUSED_REFRESH_MS,
  ]);
  expect(host.unsubscribe).not.toHaveBeenCalled();
});

it("shows a reading the daemon sends a little early at the unfocused pace", () => {
  const { result } = renderHook(() => useHostStatsSample("host", true, false));
  push(10);
  vi.advanceTimersByTime(HOST_STATS_UNFOCUSED_REFRESH_MS - 200);
  push(20);
  expect(result.current?.cpuPercent).toBe(20);
});
