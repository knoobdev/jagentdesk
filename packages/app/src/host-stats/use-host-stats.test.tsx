/** @vitest-environment jsdom */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { HostStatsSample } from "@jagentdesk/protocol/host-stats";
import { HOST_STATS_UNFOCUSED_REFRESH_MS, useHostStatsSample } from "./use-host-stats";

const host = vi.hoisted(() => {
  const state = {
    listener: null as null | ((sample: HostStatsSample) => void),
    unsubscribe: vi.fn(),
    client: {
      subscribeHostStats: (listener: (sample: HostStatsSample) => void) => {
        state.listener = listener;
        return state.unsubscribe;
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
