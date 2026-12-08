import pino from "pino";
import { afterEach, describe, expect, test, vi } from "vitest";
import { HostStatsSampler } from "./host-stats/sampler.js";
import type { SessionOutboundMessage } from "./messages.js";
import { Session, type SessionOptions } from "./session.js";
import { createStub } from "./test-utils/class-mocks.js";
import { createProviderSnapshotManagerStub } from "./test-utils/session-stubs.js";
import { createWorkspaceRuntimeStore } from "./workspace-runtime-store/index.js";

function createSessionForTest(options: {
  messages: SessionOutboundMessage[];
  agentManager?: Record<string, unknown>;
  hostStats?: HostStatsSampler;
}): Session {
  return new Session({
    hostStats: options.hostStats,
    workspaceRuntimeStore: createWorkspaceRuntimeStore(),
    clientId: "test-client",
    scopes: ["*"],
    onMessage: (message) => options.messages.push(message),
    logger: pino({ level: "silent" }),
    downloadTokenStore: createStub<SessionOptions["downloadTokenStore"]>({}),
    pushNotifications: createStub<SessionOptions["pushNotifications"]>({}),
    jagentdeskHome: "/tmp/jagentdesk-test",
    agentManager: createStub<SessionOptions["agentManager"]>({
      subscribe: () => () => {},
      onStop: () => () => {},
      listAgents: () => [],
      listProviderSubagentActivity: () => [],
      getAgentBackgroundWorkSummary: () => undefined,
      warmAgentProgress: async () => {},
      getAgentProgressSummary: () => undefined,
      onStop: () => () => {},
      ...options.agentManager,
    }),
    agentStorage: createStub<SessionOptions["agentStorage"]>({
      list: async () => [],
      get: async () => ({ id: "agent-1", internal: false }),
    }),
    projectRegistry: createStub<SessionOptions["projectRegistry"]>({
      subscribeToMutations: () => () => {},
      initialize: async () => {},
      existsOnDisk: async () => true,
      list: async () => [],
      get: async () => null,
    }),
    workspaceRegistry: createStub<SessionOptions["workspaceRegistry"]>({
      subscribeToMutations: () => () => {},
      subscribeBeforePublish: () => () => {},
      initialize: async () => {},
      existsOnDisk: async () => true,
      list: async () => [],
      get: async () => null,
    }),
    checkoutDiffManager: createStub<SessionOptions["checkoutDiffManager"]>({
      scheduleRefreshForCwd: () => {},
      dispose: () => {},
    }),
    workspaceGitService: createStub<SessionOptions["workspaceGitService"]>({}),
    daemonConfigStore: createStub<NonNullable<SessionOptions["daemonConfigStore"]>>({
      get: () => ({ mcp: { injectIntoAgents: false }, providers: {} }),
      onChange: () => () => {},
    }),
    mcpBaseUrl: null,
    stt: null,
    tts: null,
    providerSnapshotManager: createProviderSnapshotManagerStub().manager,
    terminalManager: null,
  });
}

// Spec 47.1 (B4): sampling that only feeds one client's screen stops while that client reports
// its app hidden in `client_heartbeat`, and comes back with a fresh value when it shows again.
describe("view streams follow the client's visibility", () => {
  let current: Session | null = null;
  afterEach(async () => {
    await current?.cleanup();
    current = null;
  });

  const heartbeat = (appVisible: boolean) => ({
    type: "client_heartbeat" as const,
    deviceType: "web" as const,
    focusedAgentId: null,
    focusedTerminalId: null,
    lastActivityAt: "2026-12-02T00:00:00.000Z",
    appVisible,
  });

  function hostStatsSampler() {
    let reads = 0;
    const sampler = new HostStatsSampler({
      intervalMs: 60_000,
      source: {
        cpuTimes: () => {
          reads += 1;
          return { total: reads * 400, idle: reads * 300 };
        },
        memory: async () => ({ usedBytes: 42, totalBytes: 100 }),
        network: async () => ({ rxBytes: reads * 1000, txBytes: reads * 2000 }),
        disk: async () => ({ usedBytes: 1, availableBytes: 1, totalBytes: 2, volume: "/" }),
      },
    });
    return { sampler, reads: () => reads };
  }

  test("host stats stop on a hidden heartbeat and resume with a reading when visible", async () => {
    const messages: SessionOutboundMessage[] = [];
    const { sampler, reads } = hostStatsSampler();
    const session = createSessionForTest({ messages, hostStats: sampler });
    current = session;

    await session.handleMessage({
      type: "host.stats.subscribe.request",
      requestId: "r1",
      subscriptionId: "sub-1",
    });
    expect(sampler.subscriberCount).toBe(1);

    await session.handleMessage(heartbeat(false));
    expect(sampler.subscriberCount).toBe(0);
    expect(sampler.sampling).toBe(false);
    await session.handleMessage(heartbeat(false));
    const readsWhileHidden = reads();

    await session.handleMessage(heartbeat(true));
    await vi.waitFor(() => expect(sampler.subscriberCount).toBe(1));
    expect(reads()).toBeGreaterThan(readsWhileHidden);

    await session.cleanup();
    current = null;
    expect(sampler.subscriberCount).toBe(0);
  });

  test("subscribing again under an open id changes its interval, not its baseline", async () => {
    const messages: SessionOutboundMessage[] = [];
    const { sampler, reads } = hostStatsSampler();
    const session = createSessionForTest({ messages, hostStats: sampler });
    current = session;

    await session.handleMessage({
      type: "host.stats.subscribe.request",
      requestId: "r1",
      subscriptionId: "sub-1",
      intervalMs: 600_000,
    });
    expect(reads()).toBe(1);
    await session.handleMessage({
      type: "host.stats.subscribe.request",
      requestId: "r2",
      subscriptionId: "sub-1",
    });
    // Same sampler run: no second baseline read, and the latest reading comes back.
    expect(reads()).toBe(1);
    expect(sampler.subscriberCount).toBe(1);
    expect(messages).toContainEqual({
      type: "host.stats.subscribe.response",
      payload: {
        requestId: "r2",
        subscriptionId: "sub-1",
        sample: expect.objectContaining({ memory: { usedBytes: 42, totalBytes: 100 } }),
      },
    });

    // The interval survives a hidden spell.
    await session.handleMessage({
      type: "host.stats.subscribe.request",
      requestId: "r3",
      subscriptionId: "sub-1",
      intervalMs: 600_000,
    });
    await session.handleMessage(heartbeat(false));
    expect(sampler.subscriberCount).toBe(0);
    const subscribe = vi.spyOn(sampler, "subscribe");
    await session.handleMessage(heartbeat(true));
    await vi.waitFor(() => expect(sampler.subscriberCount).toBe(1));
    expect(subscribe).toHaveBeenCalledWith(expect.any(Function), { intervalMs: 600_000 });

    await session.cleanup();
    current = null;
    expect(sampler.subscriberCount).toBe(0);
  });

  test("a host stats subscription opened or closed while hidden follows the client", async () => {
    const messages: SessionOutboundMessage[] = [];
    const { sampler } = hostStatsSampler();
    const session = createSessionForTest({ messages, hostStats: sampler });
    current = session;

    await session.handleMessage(heartbeat(false));
    await session.handleMessage({
      type: "host.stats.subscribe.request",
      requestId: "r1",
      subscriptionId: "sub-open",
    });
    expect(sampler.subscriberCount).toBe(0);
    expect(messages).toContainEqual({
      type: "host.stats.subscribe.response",
      payload: { requestId: "r1", subscriptionId: "sub-open", sample: null },
    });
    await session.handleMessage({
      type: "host.stats.subscribe.request",
      requestId: "r2",
      subscriptionId: "sub-closed",
    });
    await session.handleMessage({
      type: "host.stats.unsubscribe.request",
      requestId: "r3",
      subscriptionId: "sub-closed",
    });

    await session.handleMessage(heartbeat(true));
    await vi.waitFor(() => expect(sampler.subscriberCount).toBe(1));
    await vi.waitFor(() =>
      expect(messages).toContainEqual(
        expect.objectContaining({
          type: "host.stats",
          payload: expect.objectContaining({ subscriptionId: "sub-open" }),
        }),
      ),
    );
    expect(
      messages.filter(
        (m) =>
          m.type === "host.stats" &&
          (m.payload as { subscriptionId: string }).subscriptionId === "sub-closed",
      ),
    ).toEqual([]);
    await session.handleMessage({
      type: "host.stats.unsubscribe.request",
      requestId: "r4",
      subscriptionId: "sub-open",
    });
    expect(sampler.subscriberCount).toBe(0);
  });

  test("a hidden flag that heartbeats stopped confirming does not hold a new subscribe", async () => {
    // Field wedge (v0.12.13): the app swapped its connection, the daemon resumed this session
    // with the last heartbeat's "hidden", and no heartbeat came after. Every subscribe got
    // `sample: null` and no push, so the row stayed at "–".
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const messages: SessionOutboundMessage[] = [];
      const { sampler } = hostStatsSampler();
      const session = createSessionForTest({ messages, hostStats: sampler });
      current = session;

      await session.handleMessage(heartbeat(false));
      vi.setSystemTime(Date.now() + 46_000);
      await session.handleMessage({
        type: "host.stats.subscribe.request",
        requestId: "r1",
        subscriptionId: "sub-1",
      });
      expect(sampler.subscriberCount).toBe(1);
      const response = messages.find((m) => m.type === "host.stats.subscribe.response");
      if (response?.type !== "host.stats.subscribe.response") throw new Error("no response");
      expect(response.payload.subscriptionId).toBe("sub-1");
      expect(response.payload.sample).not.toBeNull();

      // A fresh hidden heartbeat is trusted again.
      await session.handleMessage(heartbeat(false));
      expect(sampler.subscriberCount).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  test("an agent's progress sampling pauses while hidden and resumes with a fresh push", async () => {
    const messages: SessionOutboundMessage[] = [];
    const releases: string[] = [];
    let subscribed = 0;
    const progress = { agentId: "agent-1", board: null, inferred: { waits: [] } };
    const session = createSessionForTest({
      messages,
      agentManager: {
        getAgent: vi.fn(() => ({ id: "agent-1", internal: false })),
        progress: {
          subscribe: vi.fn(() => {
            subscribed += 1;
            const n = subscribed;
            return () => releases.push(`release-${n}`);
          }),
          get: vi.fn(async () => progress),
          primed: vi.fn(),
        },
      },
    });
    current = session;

    await session.handleMessage({
      type: "agent.progress.subscribe.request",
      requestId: "r1",
      subscriptionId: "p-1",
      agentId: "agent-1",
    });
    expect(subscribed).toBe(1);

    await session.handleMessage(heartbeat(false));
    expect(releases).toEqual(["release-1"]);

    messages.length = 0;
    await session.handleMessage(heartbeat(true));
    await vi.waitFor(() =>
      expect(messages).toContainEqual({
        type: "agent.progress.changed",
        payload: { subscriptionId: "p-1", agentId: "agent-1", progress },
      }),
    );
    expect(subscribed).toBe(2);

    await session.handleMessage(heartbeat(false));
    await session.handleMessage({
      type: "agent.progress.unsubscribe.request",
      requestId: "r2",
      subscriptionId: "p-1",
    });
    await session.handleMessage(heartbeat(true));
    expect(subscribed).toBe(2);
    expect(releases).toEqual(["release-1", "release-2"]);
  });

  test("an agent's detached-process sampling pauses while hidden", async () => {
    const messages: SessionOutboundMessage[] = [];
    let open = 0;
    const detached = { agentId: "agent-1", groups: [] };
    const session = createSessionForTest({
      messages,
      agentManager: {
        getAgent: vi.fn(() => ({ id: "agent-1", internal: false })),
        detached: {
          subscribe: vi.fn(() => {
            open += 1;
            return () => {
              open -= 1;
            };
          }),
          get: vi.fn(async () => detached),
          primed: vi.fn(),
        },
      },
    });
    current = session;

    await session.handleMessage({
      type: "agent.detached.subscribe.request",
      requestId: "r1",
      subscriptionId: "d-1",
      agentId: "agent-1",
    });
    expect(open).toBe(1);
    await session.handleMessage(heartbeat(false));
    expect(open).toBe(0);
    await session.handleMessage(heartbeat(true));
    await vi.waitFor(() =>
      expect(messages).toContainEqual({
        type: "agent.detached.changed",
        payload: { subscriptionId: "d-1", agentId: "agent-1", detached },
      }),
    );
    expect(open).toBe(1);
    await session.cleanup();
    current = null;
    expect(open).toBe(0);
  });
});
