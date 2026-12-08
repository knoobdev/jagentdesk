/**
 * @vitest-environment jsdom
 */
import { renderHook } from "@testing-library/react";
import type { DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HeartbeatPayload } from "./client-activity-tracker";
import { reportNativeUserActivity } from "./native-user-activity";
import { useClientActivity } from "./use-client-activity";

vi.mock("@/constants/platform", () => ({
  isWeb: false,
  isNative: true,
  getIsElectron: () => false,
}));

const START_MS = new Date("2026-10-28T10:00:00.000Z").getTime();
const READING_WITHOUT_NAVIGATING_MS = 4 * 60_000;

function createConnectedClient() {
  const heartbeats: HeartbeatPayload[] = [];
  const client = {
    isConnected: true,
    sendHeartbeat: (payload: HeartbeatPayload) => heartbeats.push(payload),
    subscribeConnectionStatus: (listener: (state: { status: string }) => void) => {
      listener({ status: "connected" });
      return () => undefined;
    },
  } as unknown as DaemonClient;
  return { client, heartbeats };
}

describe("useClientActivity on native", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: START_MS });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps a client reading one agent present while the user touches or types", () => {
    const { client, heartbeats } = createConnectedClient();
    renderHook(() =>
      useClientActivity({ client, focusedAgentId: "agent-1", focusedTerminalId: null }),
    );

    vi.advanceTimersByTime(READING_WITHOUT_NAVIGATING_MS);
    reportNativeUserActivity();

    expect(heartbeats.at(-1)).toMatchObject({
      deviceType: "mobile",
      focusedAgentId: "agent-1",
      lastActivityAt: new Date(START_MS + READING_WITHOUT_NAVIGATING_MS).toISOString(),
    });
  });

  it("stops reporting activity for a session after it unmounts", () => {
    const { client, heartbeats } = createConnectedClient();
    const { unmount } = renderHook(() =>
      useClientActivity({ client, focusedAgentId: "agent-1", focusedTerminalId: null }),
    );
    unmount();
    const sentBeforeActivity = heartbeats.length;

    vi.advanceTimersByTime(READING_WITHOUT_NAVIGATING_MS);
    reportNativeUserActivity();

    expect(heartbeats).toHaveLength(sentBeforeActivity);
  });

  it("sends heartbeats on the client the host swapped to, not the closed one", () => {
    // The host runtime replaces its DaemonClient on a connection switch (same client id, so the
    // daemon resumes the session) while this hook stays mounted. Heartbeats sent to the closed
    // client were dropped, so the daemon kept the last "hidden" and the stats row stayed at "–".
    const first = createConnectedClient();
    const { rerender } = renderHook(
      ({ client }: { client: DaemonClient }) =>
        useClientActivity({ client, focusedAgentId: "agent-1", focusedTerminalId: null }),
      { initialProps: { client: first.client } },
    );
    (first.client as unknown as { isConnected: boolean }).isConnected = false;
    const second = createConnectedClient();
    rerender({ client: second.client });

    expect(second.heartbeats.length).toBeGreaterThan(0);
    const afterSwap = second.heartbeats.length;
    vi.advanceTimersByTime(15_000);
    expect(second.heartbeats.length).toBeGreaterThan(afterSwap);
    expect(second.heartbeats.at(-1)).toMatchObject({ appVisible: true, focusedAgentId: "agent-1" });
  });
});
