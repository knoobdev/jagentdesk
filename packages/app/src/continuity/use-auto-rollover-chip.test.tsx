/** @vitest-environment jsdom */
import { createElement, type ReactNode } from "react";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useAutoRolloverChip } from "./use-auto-rollover-chip";

const state = vi.hoisted(() => ({ getAgentLedger: vi.fn() }));
const sessionStore = vi.hoisted(() => ({
  setState: null as null | ((state: { sessions: object }) => void),
}));

vi.mock("@/runtime/host-runtime", () => ({
  useHostRuntimeClient: () => ({ getAgentLedger: state.getAgentLedger }),
}));
vi.mock("@/stores/session-store", async () => {
  const { create: createStore } = await import("zustand");
  const store = createStore(() => ({ sessions: {} as object }));
  sessionStore.setState = store.setState;
  return { useSessionStore: store };
});

function setAgent(status: string, updatedAt: number): void {
  sessionStore.setState?.({
    sessions: {
      host: {
        agents: new Map([["a1", { status, updatedAt: new Date(updatedAt) }]]),
        agentDetails: new Map(),
      },
    },
  });
}

let queryClient: QueryClient;
function Wrapper({ children }: { children: ReactNode }) {
  return createElement(QueryClientProvider, { client: queryClient }, children);
}

beforeEach(() => {
  state.getAgentLedger.mockReset();
  state.getAgentLedger.mockResolvedValue({
    requestId: "r",
    agentId: "a1",
    ledger: null,
    autoRolloverChip: true,
    error: null,
  });
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  setAgent("idle", 1);
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.useRealTimers();
});

function renderChip() {
  return renderHook(() => useAutoRolloverChip({ serverId: "host", agentId: "a1", enabled: true }), {
    wrapper: Wrapper,
  });
}

it("asks once for an idle agent and not again while nothing changes", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const { result } = renderChip();
  await waitFor(() => expect(result.current).toBe(true));
  expect(state.getAgentLedger).toHaveBeenCalledTimes(1);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5 * 60_000);
  });
  expect(state.getAgentLedger).toHaveBeenCalledTimes(1);
});

it("does not ask while the agent runs and asks again when its turn ends", async () => {
  setAgent("running", 1);
  const { result } = renderChip();
  act(() => setAgent("running", 2));
  act(() => setAgent("running", 3));
  expect(result.current).toBe(false);
  expect(state.getAgentLedger).not.toHaveBeenCalled();
  act(() => setAgent("idle", 4));
  await waitFor(() => expect(result.current).toBe(true));
  expect(state.getAgentLedger).toHaveBeenCalledTimes(1);
});

it("hides the chip as soon as the agent starts running", async () => {
  const { result } = renderChip();
  await waitFor(() => expect(result.current).toBe(true));
  act(() => setAgent("running", 2));
  expect(result.current).toBe(false);
});
