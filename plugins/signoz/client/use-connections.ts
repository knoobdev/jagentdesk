import { useCallback, useEffect, useState } from "react";
import type { SignozConnection } from "@jagentdesk/protocol/signoz/rpc-schemas";
import { useHostRuntimeClient } from "../../../packages/app/src/plugins/builtin/host-api";

// The host's SigNoz connections: one list request, then `signoz.connections.changed` pushes.

export interface SignozConnectionsState {
  connections: SignozConnection[];
  defaultId: string | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

export function useSignozConnections(serverId: string): SignozConnectionsState {
  const client = useHostRuntimeClient(serverId);
  const [connections, setConnections] = useState<SignozConnection[]>([]);
  const [defaultId, setDefaultId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    if (!client) return undefined;
    let cancelled = false;
    const off = client.on("signoz.connections.changed", (message) => {
      if (cancelled) return;
      setConnections(message.payload.connections);
      setDefaultId(message.payload.defaultId);
    });
    setLoading(true);
    client
      .signoz("signoz.connections.list.request", {})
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
