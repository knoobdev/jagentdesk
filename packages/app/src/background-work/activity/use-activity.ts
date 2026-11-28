import { useEffect, useState } from "react";
import type { JAgentDeskAgentBackgroundWorkActivity } from "@jagentdesk/client";
import { useHostRuntimeClient, useHostRuntimeIsConnected } from "@/runtime/host-runtime";

export type BackgroundWorkActivityState =
  | { status: "connecting" }
  | { status: "live"; activity: JAgentDeskAgentBackgroundWorkActivity }
  | { status: "error" }
  | { status: "update-host" }
  | { status: "disconnected" };

/** The host can show a task's activity (ADR-0068). */
export function hostSupportsActivity(
  client: ReturnType<typeof useHostRuntimeClient> | null,
): boolean {
  // COMPAT(backgroundWorkActivity): added in v0.12.4, remove gate after 2027-05-29.
  return client?.getLastServerInfoMessage()?.features?.backgroundWorkActivity === true;
}

/**
 * Follows one background task's process tree and milestones while mounted. The daemon samples
 * the tree only while this subscription is open, so the tab costs nothing once closed.
 */
export function useBackgroundWorkActivity(input: {
  serverId: string;
  agentId: string;
  itemId: string;
}): BackgroundWorkActivityState {
  const { serverId, agentId, itemId } = input;
  const client = useHostRuntimeClient(serverId);
  const connected = useHostRuntimeIsConnected(serverId);
  const [state, setState] = useState<BackgroundWorkActivityState>({ status: "connecting" });

  useEffect(() => {
    if (!client || !connected) {
      setState({ status: "disconnected" });
      return undefined;
    }
    if (!hostSupportsActivity(client)) {
      setState({ status: "update-host" });
      return undefined;
    }
    let cancelled = false;
    let release: (() => void) | null = null;
    setState({ status: "connecting" });
    void client
      .subscribeAgentBackgroundWorkActivity({
        agentId,
        itemId,
        onActivity: (activity) => {
          if (!cancelled) setState({ status: "live", activity });
        },
      })
      .then((unsubscribe) => {
        if (cancelled) unsubscribe();
        else release = unsubscribe;
        return undefined;
      })
      .catch(() => {
        if (!cancelled) setState({ status: "error" });
      });
    return () => {
      cancelled = true;
      release?.();
    };
  }, [agentId, client, connected, itemId]);

  return state;
}
