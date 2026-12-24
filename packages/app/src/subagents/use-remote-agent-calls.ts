import type { RemoteAgentCall } from "@jagentdesk/protocol/hosts";
import { useEffect, useState } from "react";
import { useHostRuntimeIsConnected, useHostRuntimeIsRouted } from "@/runtime/host-runtime";
import { useSessionStore } from "@/stores/session-store";

const NO_CALLS: RemoteAgentCall[] = [];

interface RemoteCallsState {
  key: string;
  calls: RemoteAgentCall[];
}

/**
 * The agents on other hosts that `agentId` called, as A reports them (`hosts.calls.list` with
 * `observe: true`, spec 39.4). Observed while the caller's chat is mounted and released on
 * unmount; a reconnect observes again. A host reached through another one refuses the request, so
 * it is not asked. There, without `features.remoteAgentCalls`, and when A fails the request, the
 * list is empty: the group hides without an error and is never rebuilt from the timeline.
 */
export function useRemoteAgentCalls(serverId: string, agentId: string): RemoteAgentCall[] {
  const client = useSessionStore((state) => state.sessions[serverId]?.client ?? null);
  const supported = useSessionStore(
    (state) => state.sessions[serverId]?.serverInfo?.features?.remoteAgentCalls === true,
  );
  const isRouted = useHostRuntimeIsRouted(serverId);
  const canObserve = supported && !isRouted;
  const isConnected = useHostRuntimeIsConnected(serverId);
  const key = `${serverId}:${agentId}`;
  const [state, setState] = useState<RemoteCallsState>({ key, calls: NO_CALLS });

  useEffect(() => {
    if (!client || !canObserve) {
      setState({ key, calls: NO_CALLS });
      return;
    }
    // Offline keeps the last list on screen; the next connection observes again.
    if (!isConnected) return;
    let observation: ReturnType<typeof client.observeRemoteAgentCalls>;
    try {
      observation = client.observeRemoteAgentCalls(agentId);
    } catch {
      setState({ key, calls: NO_CALLS });
      return;
    }
    const unsubscribe = observation.subscribe({
      snapshot: (snapshot) => setState({ key, calls: snapshot.calls }),
      update: (message) => {
        if (message.type === "hosts.calls.changed") setState({ key, calls: message.payload.calls });
      },
      error: () => setState({ key, calls: NO_CALLS }),
    });
    return () => {
      unsubscribe();
      void observation.release().catch(() => undefined);
    };
  }, [agentId, canObserve, client, isConnected, key]);

  return state.key === key ? state.calls : NO_CALLS;
}
