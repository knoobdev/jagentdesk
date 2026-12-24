/** @vitest-environment jsdom */
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  OwnedSubscription,
  SubscriptionObserver,
  SubscriptionSnapshot,
} from "@jagentdesk/client";
import type { RemoteAgentCall } from "@jagentdesk/protocol/hosts";
import { useSessionStore } from "@/stores/session-store";
import { useRemoteAgentCalls } from "./use-remote-agent-calls";

const connection = vi.hoisted(() => ({ online: true, routed: false }));
vi.mock("@/runtime/host-runtime", () => ({
  useHostRuntimeIsConnected: () => connection.online,
  useHostRuntimeIsRouted: () => connection.routed,
}));

interface Calls {
  calls: RemoteAgentCall[];
}

/** Daemon A's side of `hosts.calls.list { observe: true }`, driven by the test. */
class FakeCallsClient {
  observed: string[] = [];
  released = 0;
  observer: SubscriptionObserver<SubscriptionSnapshot<Calls>> | null = null;
  unsupported = false;

  observeRemoteAgentCalls(callerAgentId: string): OwnedSubscription<Calls> {
    if (this.unsupported)
      throw Object.assign(new Error("Update the managing daemon"), {
        code: "unsupported_capability",
      });
    this.observed.push(callerAgentId);
    return {
      subscriptionId: "sub_calls",
      ready: new Promise(() => {}),
      subscribe: (observer) => {
        this.observer = observer;
        return () => {
          this.observer = null;
        };
      },
      release: async () => {
        this.released += 1;
      },
    };
  }
}

const CALL: RemoteAgentCall = {
  serverId: "srv_b",
  hostLabel: "build",
  agentId: "agent_b",
  title: "Review",
  kind: "prompt",
  status: "running",
  calledAt_ms: 1,
  updatedAt_ms: 1,
};

function setHost(client: FakeCallsClient, remoteAgentCalls: boolean): void {
  useSessionStore.setState({
    sessions: {
      srv_a: { client, serverInfo: { features: { remoteAgentCalls } } },
    } as unknown as ReturnType<typeof useSessionStore.getState>["sessions"],
  });
}

afterEach(() => {
  connection.online = true;
  connection.routed = false;
  useSessionStore.setState({ sessions: {} });
});

describe("useRemoteAgentCalls", () => {
  it("observes while mounted, follows changes, and releases on unmount", () => {
    const client = new FakeCallsClient();
    setHost(client, true);
    const { result, unmount } = renderHook(() => useRemoteAgentCalls("srv_a", "agent_a"));
    expect(client.observed).toEqual(["agent_a"]);

    act(() => client.observer?.snapshot({ calls: [CALL], subscriptionId: "sub_calls" }));
    expect(result.current).toEqual([CALL]);

    const finished = { ...CALL, status: "finished" as const };
    act(() =>
      client.observer?.update({
        type: "hosts.calls.changed",
        payload: { subscriptionId: "sub_calls", calls: [finished] },
      }),
    );
    expect(result.current).toEqual([finished]);

    unmount();
    expect(client.released).toBe(1);
  });

  it("observes again after a reconnect and keeps the last list while offline", () => {
    const client = new FakeCallsClient();
    setHost(client, true);
    const { result, rerender } = renderHook(() => useRemoteAgentCalls("srv_a", "agent_a"));
    act(() => client.observer?.snapshot({ calls: [CALL], subscriptionId: "sub_calls" }));

    connection.online = false;
    rerender();
    expect(client.released).toBe(1);
    expect(result.current).toEqual([CALL]);

    connection.online = true;
    rerender();
    expect(client.observed).toEqual(["agent_a", "agent_a"]);
  });

  it("shows nothing without the feature, and hides silently on unsupported_capability", () => {
    const client = new FakeCallsClient();
    setHost(client, false);
    const { result, rerender } = renderHook(() => useRemoteAgentCalls("srv_a", "agent_a"));
    expect(client.observed).toEqual([]);
    expect(result.current).toEqual([]);

    client.unsupported = true;
    setHost(client, true);
    rerender();
    expect(result.current).toEqual([]);
  });

  it("does not ask a host reached through another one, until the app connects to it directly", () => {
    const client = new FakeCallsClient();
    setHost(client, true);
    connection.routed = true;
    const { result, rerender } = renderHook(() => useRemoteAgentCalls("srv_a", "agent_a"));
    expect(client.observed).toEqual([]);
    expect(result.current).toEqual([]);

    connection.routed = false;
    rerender();
    expect(client.observed).toEqual(["agent_a"]);
  });

  it("empties the list when A fails the request", () => {
    const client = new FakeCallsClient();
    setHost(client, true);
    const { result } = renderHook(() => useRemoteAgentCalls("srv_a", "agent_a"));
    act(() => client.observer?.snapshot({ calls: [CALL], subscriptionId: "sub_calls" }));
    act(() =>
      client.observer?.error?.(
        Object.assign(new Error("routed"), { code: "unsupported_capability" }),
      ),
    );
    expect(result.current).toEqual([]);
  });
});
