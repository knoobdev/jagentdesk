import { useEffect, useState } from "react";
import type { AgentDetached } from "@jagentdesk/protocol/agent-detached";
import { useHostRuntimeClient, useHostRuntimeIsConnected } from "@/runtime/host-runtime";

export type AgentDetachedState =
  | { status: "connecting" }
  | { status: "live"; detached: AgentDetached }
  | { status: "error"; message: string }
  | { status: "update-host" }
  | { status: "disconnected" };

/** The host finds detached processes (ADR-0073 §6). */
export function hostSupportsDetached(
  client: ReturnType<typeof useHostRuntimeClient> | null,
): boolean {
  // COMPAT(agentDetached): added in v0.12.6, remove gate after 2027-06-01.
  return client?.getLastServerInfoMessage()?.features?.agentDetached === true;
}

/**
 * Follows the agent's detached processes while mounted. The daemon samples them (15 s) only
 * while this subscription is open, so a closed panel costs nothing.
 */
export function useAgentDetached(input: {
  serverId: string;
  agentId: string | null;
}): AgentDetachedState {
  const { serverId, agentId } = input;
  const client = useHostRuntimeClient(serverId);
  const connected = useHostRuntimeIsConnected(serverId);
  const [state, setState] = useState<AgentDetachedState>({ status: "connecting" });

  useEffect(() => {
    if (!client || !connected || !agentId) {
      setState({ status: "disconnected" });
      return undefined;
    }
    if (!hostSupportsDetached(client)) {
      setState({ status: "update-host" });
      return undefined;
    }
    let cancelled = false;
    let release: (() => void) | null = null;
    setState({ status: "connecting" });
    void client
      .subscribeAgentDetached({
        agentId,
        onDetached: (detached) => {
          if (!cancelled) setState({ status: "live", detached });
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
