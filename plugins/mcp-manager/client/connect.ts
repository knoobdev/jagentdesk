import { useCallback } from "react";
import type { DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import {
  getHostRuntimeStore,
  beginMcpSignIn,
  onMcpOAuthCallback,
  useHostRuntimeClient,
  useLocalDaemonServerId,
  type McpOAuthCallback,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { readOAuthState } from "./model";
import { errorText, mcpHostStore, mcpRequest } from "./store";

// "Connect" (spec 46.4, ADR-0078 §6). The daemon starts OAuth and returns the provider's page; the
// app opens it and waits for `mcp_manager.connect.finished`. On the daemon's own machine (the
// desktop app with its bundled daemon) the redirect is the daemon's loopback port. Anywhere else
// it is `jagentdesk://mcp/oauth`, which comes back to this app and is forwarded with
// `connect.complete` — only `code` and `state`; the PKCE verifier never leaves the daemon.

/** `state` → the host that started the flow, so a redirect goes back to the right daemon. */
const flowHosts = new Map<string, string>();

export interface StartConnectInput {
  client: DaemonClient;
  serverId: string;
  id: string;
  agentId?: string;
  loopback: boolean;
}

/** Call from the press handler itself: a browser only opens a tab during the user's click. */
export async function startMcpConnect(input: StartConnectInput): Promise<void> {
  const signIn = beginMcpSignIn();
  const store = mcpHostStore(input.client);
  store.setConnectState(input.id, { phase: "starting" });
  try {
    const started = await mcpRequest(input.client, "mcp_manager.connect.start.request", {
      id: input.id,
      redirect: input.loopback ? "loopback" : "deep_link",
      ...(input.agentId ? { agentId: input.agentId } : {}),
    });
    if (!started.flowId || !started.authorizeUrl) throw new Error("The host did not start sign-in");
    const state = readOAuthState(started.authorizeUrl);
    if (state) flowHosts.set(state, input.serverId);
    store.setConnectState(input.id, {
      phase: "waiting",
      flowId: started.flowId,
      expiresAt: started.expiresAt_ms,
    });
    await signIn.open(started.authorizeUrl);
  } catch (error) {
    signIn.abandon();
    store.setConnectState(input.id, { phase: "failed", message: errorText(error) });
  }
}

export async function cancelMcpConnect(client: DaemonClient, id: string): Promise<void> {
  const store = mcpHostStore(client);
  const state = store.connectState(id);
  store.setConnectState(id, { phase: "idle" });
  if (state.phase !== "waiting") return;
  await mcpRequest(client, "mcp_manager.connect.cancel.request", { flowId: state.flowId }).catch(
    () => undefined,
  );
}

/** Starts or cancels sign-in for one server of one host. */
export function useMcpConnect(serverId: string) {
  const client = useHostRuntimeClient(serverId);
  const localServerId = useLocalDaemonServerId();
  const loopback = localServerId !== null && localServerId === serverId;
  const connect = useCallback(
    (id: string, agentId?: string) => {
      if (!client) return;
      void startMcpConnect({ client, serverId, id, agentId, loopback });
    },
    [client, loopback, serverId],
  );
  const cancel = useCallback(
    (id: string) => {
      if (client) void cancelMcpConnect(client, id);
    },
    [client],
  );
  return { available: client !== null, connect, cancel };
}

function connectedMcpClients(): { serverId: string; client: DaemonClient }[] {
  const runtime = getHostRuntimeStore();
  return runtime.getHosts().flatMap((host) => {
    const snapshot = runtime.getSnapshot(host.serverId);
    return snapshot?.client && snapshot.connectionStatus === "online"
      ? [{ serverId: host.serverId, client: snapshot.client }]
      : [];
  });
}

async function forwardTo(client: DaemonClient, callback: McpOAuthCallback): Promise<boolean> {
  const params =
    callback.kind === "code"
      ? { state: callback.state, code: callback.code }
      : {
          state: callback.state ?? "",
          error: callback.error,
          ...(callback.description ? { errorDescription: callback.description } : {}),
        };
  try {
    const payload = await mcpRequest(client, "mcp_manager.connect.complete.request", params);
    mcpHostStore(client).applyServer(payload.server);
    return true;
  } catch {
    return false;
  }
}

/**
 * Forwards a redirect to the host whose flow it belongs to. After an app restart the state is
 * unknown here, so each connected host is asked in turn; only the one holding the flow accepts it.
 */
export async function forwardMcpOAuthCallback(
  callback: McpOAuthCallback,
  options: { attempts?: number; delayMs?: number } = {},
): Promise<void> {
  const known = callback.state ? flowHosts.get(callback.state) : undefined;
  // A redirect that launched the app arrives before any host is connected: wait for one.
  let hosts = connectedMcpClients();
  for (let attempt = 1; hosts.length === 0 && attempt < (options.attempts ?? 30); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, options.delayMs ?? 1_000));
    hosts = connectedMcpClients();
  }
  const ordered = known ? hosts.filter((host) => host.serverId === known) : hosts;
  for (const host of ordered) {
    if (await forwardTo(host.client, callback)) {
      if (callback.state) flowHosts.delete(callback.state);
      return;
    }
  }
}

let installed = false;

/** Once per app: route every MCP sign-in redirect to its daemon. */
export function installMcpOAuthForwarding(): void {
  if (installed) return;
  installed = true;
  onMcpOAuthCallback((callback) => {
    void forwardMcpOAuthCallback(callback);
  });
}
