import { useCallback, useEffect, useState } from "react";
import type { SentryConnection } from "@jagentdesk/protocol/sentry/rpc-schemas";
import { useHostRuntimeClient } from "../../../packages/app/src/plugins/builtin/host-api";

// The host's Sentry connections: one list request, then `sentry.connections.changed` pushes.

export interface SentryConnectionsState {
  connections: SentryConnection[];
  defaultId: string | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

export function useSentryConnections(serverId: string): SentryConnectionsState {
  const client = useHostRuntimeClient(serverId);
  const [connections, setConnections] = useState<SentryConnection[]>([]);
  const [defaultId, setDefaultId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    if (!client) return undefined;
    let cancelled = false;
    const off = client.on("sentry.connections.changed", (message) => {
      if (cancelled) return;
      setConnections(message.payload.connections);
      setDefaultId(message.payload.defaultId);
    });
    setLoading(true);
    client
      .sentry("sentry.connections.list.request", {})
      .then((payload) => {
        if (cancelled) return undefined;
        setConnections(payload.connections);
        setDefaultId(payload.defaultId);
        setError(payload.error);
        return undefined;
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : String(caught));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      off();
    };
  }, [client, generation]);

  const reload = useCallback(() => setGeneration((value) => value + 1), []);
  return { connections, defaultId, loading, error, reload };
}
