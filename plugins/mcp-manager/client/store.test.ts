import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import type { McpServerSummary } from "@jagentdesk/protocol/mcp-manager/rpc-schemas";
import { McpHostStore } from "./store";

function summary(id: string, overrides: Partial<McpServerSummary> = {}): McpServerSummary {
  return {
    id,
    name: id,
    publisher: null,
    sourceUrl: null,
    sourceKind: "command",
    official: false,
    version: null,
    transport: "stdio",
    remoteTransport: null,
    command: `node ${id}.js`,
    url: null,
    status: "ready",
    lastError: null,
    useWhen: "",
    useWhenEdited: false,
    toolCount: 1,
    agentIds: [],
    auth: { kind: "none", connected: true },
    installedAt_ms: 0,
    ...overrides,
  };
}

/** A daemon client double: answers requests from a table and lets the test push messages. */
function fakeClient(answers: Record<string, unknown>) {
  const handlers = new Map<string, ((message: { payload: unknown }) => void)[]>();
  const requests: { type: string; params: unknown }[] = [];
  const client = {
    mcpManager: async (type: string, params: unknown) => {
      requests.push({ type, params });
      return { requestId: "r", error: null, errorCode: null, ...(answers[type] as object) };
    },
    on: (type: string, handler: (message: { payload: unknown }) => void) => {
      handlers.set(type, [...(handlers.get(type) ?? []), handler]);
      return () => undefined;
    },
  };
  const push = (type: string, payload: unknown) => {
    for (const handler of handlers.get(type) ?? []) handler({ payload });
  };
  return { client: client as unknown as DaemonClient, push, requests };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("McpHostStore", () => {
  beforeEach(() => vi.useRealTimers());
  afterEach(() => vi.useRealTimers());

  it("loads the list on first subscribe and follows pushes", async () => {
    const { client, push } = fakeClient({
      "mcp_manager.servers.list.request": { servers: [summary("a")] },
    });
    const store = new McpHostStore(client);
    const listener = vi.fn();
    store.subscribe(listener);
    await flush();
    expect(store.servers().servers?.map((server) => server.id)).toEqual(["a"]);
    push("mcp_manager.changed", { servers: [summary("a"), summary("b")] });
    expect(store.servers().servers?.map((server) => server.id)).toEqual(["a", "b"]);
    expect(listener).toHaveBeenCalled();
  });

  it("keeps each agent's list from the request and from pushes", async () => {
    const { client, push } = fakeClient({
      "mcp_manager.servers.list.request": { servers: [] },
      "mcp_manager.agent.list.request": { ids: ["a"] },
    });
    const store = new McpHostStore(client);
    store.subscribe(() => undefined);
    expect(store.agentIds("agent-1")).toBeNull();
    await flush();
    expect(store.agentIds("agent-1")).toEqual(["a"]);
    push("mcp_manager.agent.changed", { agentId: "agent-1", ids: [] });
    expect(store.agentIds("agent-1")).toEqual([]);
  });

  it("turns connect.finished into the card states", () => {
    const { client, push } = fakeClient({ "mcp_manager.servers.list.request": { servers: [] } });
    const store = new McpHostStore(client);
    store.subscribe(() => undefined);
    store.setConnectState("a", { phase: "waiting", flowId: "f", expiresAt: null });
    push("mcp_manager.connect.finished", {
      flowId: "f",
      id: "a",
      ok: true,
      reason: null,
      error: null,
      toolCount: 4,
    });
    expect(store.connectState("a")).toEqual({ phase: "connected", toolCount: 4 });
    push("mcp_manager.connect.finished", {
      flowId: "g",
      id: "b",
      ok: false,
      reason: "timeout",
      error: null,
      toolCount: null,
    });
    expect(store.connectState("b")).toEqual({ phase: "timed_out" });
    push("mcp_manager.connect.finished", {
      flowId: "h",
      id: "c",
      ok: false,
      reason: "error",
      error: "invalid_grant",
      toolCount: null,
    });
    expect(store.connectState("c")).toEqual({ phase: "failed", message: "invalid_grant" });
  });

  it("times a waiting flow out locally when the daemon's result never arrives", () => {
    vi.useFakeTimers();
    const { client } = fakeClient({ "mcp_manager.servers.list.request": { servers: [] } });
    const store = new McpHostStore(client);
    store.setConnectState("a", { phase: "waiting", flowId: "f", expiresAt: Date.now() + 1_000 });
    vi.advanceTimersByTime(5_000);
    expect(store.connectState("a").phase).toBe("waiting");
    vi.advanceTimersByTime(10_000);
    expect(store.connectState("a")).toEqual({ phase: "timed_out" });
  });

  it("merges a server a request returned", async () => {
    const { client } = fakeClient({
      "mcp_manager.servers.list.request": { servers: [summary("a")] },
    });
    const store = new McpHostStore(client);
    store.subscribe(() => undefined);
    await flush();
    store.applyServer(summary("a", { status: "needs_sign_in" }));
    expect(store.server("a")?.status).toBe("needs_sign_in");
  });
});
