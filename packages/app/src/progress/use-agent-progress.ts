import { useEffect, useState } from "react";
import type { AgentProgress } from "@jagentdesk/protocol/agent-progress";
import { useHostRuntimeClient, useHostRuntimeIsConnected } from "@/runtime/host-runtime";

export type AgentProgressState =
  | { status: "connecting" }
  | { status: "live"; progress: AgentProgress }
  | { status: "error"; message: string }
  | { status: "update-host" }
  | { status: "disconnected" };

/** The host keeps progress boards (ADR-0073). */
export function hostSupportsProgress(
  client: ReturnType<typeof useHostRuntimeClient> | null,
): boolean {
  // COMPAT(agentProgress): added in v0.12.6, remove gate after 2027-06-01.
  return client?.getLastServerInfoMessage()?.features?.agentProgress === true;
}

/**
 * Follows an agent's progress while mounted. The daemon samples coder state (15 s) only while
 * this subscription is open, so a closed panel costs nothing.
 */
export function useAgentProgress(input: {
  serverId: string;
  agentId: string | null;
}): AgentProgressState {
  const { serverId, agentId } = input;
  const client = useHostRuntimeClient(serverId);
  const connected = useHostRuntimeIsConnected(serverId);
  const [state, setState] = useState<AgentProgressState>({ status: "connecting" });

  useEffect(() => {
    if (!client || !connected || !agentId) {
      setState({ status: "disconnected" });
      return undefined;
    }
    if (!hostSupportsProgress(client)) {
      setState({ status: "update-host" });
      return undefined;
    }
    let cancelled = false;
    let release: (() => void) | null = null;
    setState({ status: "connecting" });
    void client
      .subscribeAgentProgress({
        agentId,
        onProgress: (progress) => {
          if (!cancelled) setState({ status: "live", progress });
        },
      })
      .then((unsubscribe) => {
        if (cancelled) unsubscribe();
        else release = unsubscribe;
        return undefined;
      })
      .catch((error: unknown) => {
        if (!cancelled)
          setState({
            status: "error",
            message: error instanceof Error ? error.message : String(error),
          });
      });
    return () => {
      cancelled = true;
      release?.();
    };
  }, [agentId, client, connected]);

  return state;
}
