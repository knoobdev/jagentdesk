import { useCallback, useSyncExternalStore } from "react";
import type { McpServerSummary } from "@jagentdesk/protocol/mcp-manager/rpc-schemas";
import { useHostRuntimeClient } from "../../../packages/app/src/plugins/builtin/host-api";
import { mcpHostStore, type McpConnectState, type McpServersSnapshot } from "./store";

const EMPTY: McpServersSnapshot = { servers: null, error: null };
const IDLE: McpConnectState = { phase: "idle" };
const noopSubscribe = () => () => undefined;

export function useMcpStore(serverId: string) {
  const client = useHostRuntimeClient(serverId);
  return client ? mcpHostStore(client) : null;
}

export function useMcpServers(serverId: string): McpServersSnapshot {
  const store = useMcpStore(serverId);
  const getSnapshot = useCallback(() => store?.servers() ?? EMPTY, [store]);
  return useSyncExternalStore(store?.subscribe ?? noopSubscribe, getSnapshot, getSnapshot);
}

export function useMcpServer(serverId: string, id: string): McpServerSummary | null {
  const { servers } = useMcpServers(serverId);
  return servers?.find((server) => server.id === id) ?? null;
}

/** Ids of the servers this agent uses, null while loading. */
export function useAgentMcpIds(serverId: string, agentId: string): string[] | null {
  const store = useMcpStore(serverId);
  const getSnapshot = useCallback(() => store?.agentIds(agentId) ?? null, [agentId, store]);
  return useSyncExternalStore(store?.subscribe ?? noopSubscribe, getSnapshot, getSnapshot);
}

export function useMcpConnectState(serverId: string, id: string): McpConnectState {
  const store = useMcpStore(serverId);
  const getSnapshot = useCallback(() => store?.connectState(id) ?? IDLE, [id, store]);
  return useSyncExternalStore(store?.subscribe ?? noopSubscribe, getSnapshot, getSnapshot);
}
