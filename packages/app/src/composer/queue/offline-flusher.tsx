import { useEffect } from "react";
import type { DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import { useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { useSessionStore } from "@/stores/session-store";
import { type OfflineOutbox, type OfflineQueuedMessage, offlineOutbox } from "./offline-outbox";

export type OfflineDeliver = (input: {
  client: DaemonClient;
  serverId: string;
  agentId: string;
  message: OfflineQueuedMessage;
}) => Promise<void>;

/**
 * Flushes every agent's outbox on this host each time the host is connected and its session is
 * ready, whether or not that agent's chat is open, so messages queued before an app restart still
 * go out. Mounted once per host next to its session (`app/_layout.tsx`).
 */
export function OfflineOutboxFlusher({
  serverId,
  client,
  deliver,
  outbox = offlineOutbox,
}: {
  serverId: string;
  client: DaemonClient;
  /** `deliverOfflineQueuedMessage` in the app; passed in so this stays clear of the send pipeline. */
  deliver: OfflineDeliver;
  outbox?: OfflineOutbox;
}): null {
  const connected = useHostRuntimeIsConnected(serverId);
  const sessionReady = useSessionStore((state) => Boolean(state.sessions[serverId]?.serverInfo));
  const agentIds = outbox.useAgentIds(serverId);
  const agentKey = agentIds.join("\n");
  useEffect(() => {
    if (!connected || !sessionReady || !agentKey) return;
    for (const agentId of agentKey.split("\n")) {
      void outbox.flush({
        serverId,
        agentId,
        deliver: (message) => deliver({ client, serverId, agentId, message }),
      });
    }
  }, [agentKey, client, connected, deliver, outbox, serverId, sessionReady]);
  return null;
}
