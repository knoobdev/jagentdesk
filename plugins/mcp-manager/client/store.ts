import type {
  DaemonClient,
  McpManagerRequestParams,
  McpManagerRequestType,
  McpManagerResponsePayload,
} from "@jagentdesk/client/internal/daemon-client";
import type { McpServerSummary } from "@jagentdesk/protocol/mcp-manager/rpc-schemas";

// One store per daemon connection: the installed servers (`mcp_manager.changed`), each agent's
// "using" list (`mcp_manager.agent.changed`) and the sign-in in progress per server
// (`mcp_manager.connect.finished`). The chat cards, the MCP pill and Settings read the same
// state, so a sign-in started on one shows on all of them.

export type McpConnectState =
  | { phase: "idle" }
  | { phase: "starting" }
  | { phase: "waiting"; flowId: string; expiresAt: number | null }
  | { phase: "connected"; toolCount: number | null }
  | { phase: "timed_out" }
  | { phase: "failed"; message: string };

const IDLE: McpConnectState = { phase: "idle" };
/** The daemon reports the 5-minute timeout; this covers a push lost to a reconnect. */
const LOCAL_TIMEOUT_GRACE_MS = 10_000;

/** Sends one request; a payload `error` becomes a thrown Error with the daemon's message. */
export async function mcpRequest<T extends McpManagerRequestType>(
  client: DaemonClient,
  type: T,
  params: McpManagerRequestParams<T>,
): Promise<McpManagerResponsePayload<T>> {
  const payload = await client.mcpManager(type, params);
  // Every mcp_manager response payload carries these (rpc-schemas `errorFields`).
  const failure = payload as unknown as { error: string | null; errorCode: string | null };
  if (failure.error) throw new McpRequestError(failure.error, failure.errorCode);
  return payload;
}

export class McpRequestError extends Error {
  constructor(
    message: string,
    readonly code: string | null,
  ) {
    super(message);
    this.name = "McpRequestError";
  }
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export interface McpServersSnapshot {
  servers: McpServerSummary[] | null;
  error: string | null;
}

export class McpHostStore {
  private snapshot: McpServersSnapshot = { servers: null, error: null };
  private readonly agentLists = new Map<string, string[]>();
  private readonly agentLoads = new Set<string>();
  private readonly connects = new Map<string, McpConnectState>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly listeners = new Set<() => void>();
  private started = false;
  private readonly offs: (() => void)[] = [];

  constructor(private readonly client: DaemonClient) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    this.start();
    return () => {
      this.listeners.delete(listener);
    };
  };

  servers(): McpServersSnapshot {
    return this.snapshot;
  }

  server(id: string): McpServerSummary | null {
    return this.snapshot.servers?.find((server) => server.id === id) ?? null;
  }

  agentIds(agentId: string): string[] | null {
    if (!this.agentLists.has(agentId)) this.loadAgent(agentId);
    return this.agentLists.get(agentId) ?? null;
  }

  connectState(id: string): McpConnectState {
    return this.connects.get(id) ?? IDLE;
  }

  setConnectState(id: string, state: McpConnectState): void {
    const timer = this.timers.get(id);
    if (timer) clearTimeout(timer);
    this.timers.delete(id);
    if (state.phase === "waiting" && state.expiresAt !== null) {
      const delay = Math.max(0, state.expiresAt - Date.now()) + LOCAL_TIMEOUT_GRACE_MS;
      this.timers.set(
        id,
        setTimeout(() => {
          const current = this.connects.get(id);
          if (current?.phase === "waiting" && current.flowId === state.flowId)
            this.setConnectState(id, { phase: "timed_out" });
        }, delay),
      );
    }
    this.connects.set(id, state);
    this.emit();
  }

  /** Re-reads the list, for example after a request the daemon answers without a push. */
  reload(): void {
    void this.loadServers();
  }

  applyServer(server: McpServerSummary | null): void {
    if (!server || !this.snapshot.servers) return;
    const servers = this.snapshot.servers.some((entry) => entry.id === server.id)
      ? this.snapshot.servers.map((entry) => (entry.id === server.id ? server : entry))
      : [...this.snapshot.servers, server];
    this.snapshot = { servers, error: null };
    this.emit();
  }

  applyAgentIds(agentId: string, ids: string[]): void {
    this.agentLists.set(agentId, ids);
    this.emit();
  }

  private start(): void {
    if (this.started) return;
    this.started = true;
    this.offs.push(
      this.client.on("mcp_manager.changed", (message) => {
        this.snapshot = { servers: message.payload.servers, error: null };
        this.emit();
      }),
      this.client.on("mcp_manager.agent.changed", (message) => {
        this.applyAgentIds(message.payload.agentId, message.payload.ids);
      }),
      this.client.on("mcp_manager.connect.finished", (message) => {
        const { id, ok, reason, error, toolCount } = message.payload;
        if (ok) this.setConnectState(id, { phase: "connected", toolCount });
        else if (reason === "timeout") this.setConnectState(id, { phase: "timed_out" });
        else if (reason === "cancelled") this.setConnectState(id, IDLE);
        else this.setConnectState(id, { phase: "failed", message: error ?? "" });
      }),
    );
    void this.loadServers();
  }

  private async loadServers(): Promise<void> {
    try {
      const payload = await mcpRequest(this.client, "mcp_manager.servers.list.request", {});
      this.snapshot = { servers: payload.servers, error: null };
    } catch (error) {
      this.snapshot = { servers: this.snapshot.servers ?? [], error: errorText(error) };
    }
    this.emit();
  }

  private loadAgent(agentId: string): void {
    if (this.agentLoads.has(agentId)) return;
    this.agentLoads.add(agentId);
    mcpRequest(this.client, "mcp_manager.agent.list.request", { agentId })
      .then((payload) => this.applyAgentIds(agentId, payload.ids))
      .catch(() => this.applyAgentIds(agentId, []));
  }

  private emit(): void {
    for (const listener of Array.from(this.listeners)) listener();
  }
}

const stores = new WeakMap<DaemonClient, McpHostStore>();

export function mcpHostStore(client: DaemonClient): McpHostStore {
  let store = stores.get(client);
  if (!store) {
    store = new McpHostStore(client);
    stores.set(client, store);
  }
  return store;
}
