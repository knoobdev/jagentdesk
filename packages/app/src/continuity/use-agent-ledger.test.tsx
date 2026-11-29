/** @vitest-environment jsdom */
import { createElement, type ReactNode } from "react";
import { act, cleanup, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SessionLedger } from "@jagentdesk/protocol/messages";
import { LEDGER_FOLLOW_INTERVAL_MS, useAgentLedger } from "./use-agent-ledger";

const ledger: SessionLedger = {
  markdown: "# Session ledger",
  goal: null,
  decisions: [],
  openItems: [],
  nextStep: null,
  handoffs: [],
  providerSessions: [],
};

const state = vi.hoisted(() => ({ getAgentLedger: vi.fn() }));
const sessionStore = vi.hoisted(() => ({
  setState: null as null | ((state: { sessions: object }) => void),
}));

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@/runtime/host-runtime", () => ({
  useHostRuntimeClient: () => ({ getAgentLedger: state.getAgentLedger }),
}));
vi.mock("@/stores/session-store", async () => {
  const { create: createStore } = await import("zustand");
  const store = createStore(() => ({
    sessions: { host: { agents: new Map([["a1", { updatedAt: new Date(0) }]]) } } as object,
  }));
  sessionStore.setState = store.setState;
  return { useSessionStore: store };
});

function setUpdatedAt(time: number): void {
  sessionStore.setState?.({
    sessions: { host: { agents: new Map([["a1", { updatedAt: new Date(time) }]]) } },
  });
}

let queryClient: QueryClient;
function Wrapper({ children }: { children: ReactNode }) {
  return createElement(QueryClientProvider, { client: queryClient }, children);
}

beforeEach(() => {
  vi.useFakeTimers();
  state.getAgentLedger.mockReset();
  state.getAgentLedger.mockResolvedValue({ requestId: "r", agentId: "a1", ledger, error: null });
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.useRealTimers();
});

it("refetches a followed ledger once per interval while its agent streams, not once per update", async () => {
  // Read `data` during render, as the Ledger pane does: React Query re-renders only for the fields
  // a render reads.
  const { result } = renderHook(
    () => useAgentLedger({ serverId: "host", agentId: "a1", enabled: true, follow: true }).data,
    { wrapper: Wrapper },
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10);
  });
  expect(result.current?.markdown).toBe("# Session ledger");
  expect(state.getAgentLedger).toHaveBeenCalledTimes(1);

  // A streaming agent: 40 record updates over two seconds.
  for (let update = 1; update <= 40; update += 1) {
    await act(async () => {
      setUpdatedAt(update * 50);
      await vi.advanceTimersByTimeAsync(50);
    });
  }
  expect(state.getAgentLedger).toHaveBeenCalledTimes(1);

  await act(async () => {
    await vi.advanceTimersByTimeAsync(LEDGER_FOLLOW_INTERVAL_MS);
  });
  expect(state.getAgentLedger).toHaveBeenCalledTimes(2);

  // Quiet agent: no more reads.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(LEDGER_FOLLOW_INTERVAL_MS * 3);
  });
  expect(state.getAgentLedger).toHaveBeenCalledTimes(2);
});
