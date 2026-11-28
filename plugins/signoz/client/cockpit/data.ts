import { useCallback, useEffect, useMemo } from "react";
import type { SignozConnection } from "@jagentdesk/protocol/signoz/rpc-schemas";
import type {
  SignozRequestParams,
  SignozRequestType,
  SignozResponsePayload,
} from "@jagentdesk/client/internal/daemon-client";
import {
  useFetchQuery,
  useHostRuntimeClient,
  useHostRuntimeIsConnected,
} from "../../../../packages/app/src/plugins/builtin/host-api";
import { useSignozConnections } from "../use-connections";
import { resolveRange, type ResolvedRange } from "./model";
import { useCockpitActions, useCockpitView } from "./store";

/** A failed `signoz.*` request: the daemon's message and error code (`sign_in_again`, …). */
export class SignozRequestError extends Error {
  constructor(
    message: string,
    readonly code: string | null,
  ) {
    super(message);
    this.name = "SignozRequestError";
  }
}

export function errorCodeOf(error: unknown): string | null {
  if (error instanceof SignozRequestError) return error.code;
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("plugin_disabled") || message.includes("Plugin turned off")
    ? "plugin_disabled"
    : null;
}

function asRequestError(error: Error | null): SignozRequestError | null {
  if (!error) return null;
  if (error instanceof SignozRequestError) return error;
  return new SignozRequestError(error.message, errorCodeOf(error));
}

export interface SignozLoad<T> {
  data: T | undefined;
  error: SignozRequestError | null;
  /** First load, nothing to show yet. */
  loading: boolean;
  /** Any request in flight, including a refresh behind shown data. */
  fetching: boolean;
  reload: () => void;
}

/**
 * One `signoz.*` request as a cached query. `params === null` skips it. Payload errors become a
 * `SignozRequestError` so every screen renders them the same way; a refresh keeps the previous
 * data on screen.
 */
export function useSignoz<T extends SignozRequestType>(
  serverId: string,
  type: T,
  params: SignozRequestParams<T> | null,
): SignozLoad<SignozResponsePayload<T>> {
  const client = useHostRuntimeClient(serverId);
  const connected = useHostRuntimeIsConnected(serverId);
  // A refresh moves the anchor; keying on it refetches even inside the same minute.
  const { anchor_ms } = useCockpitView(serverId);
  const query = useFetchQuery({
    queryKey: ["signoz", serverId, type, params, anchor_ms],
    enabled: Boolean(client && connected && params),
    dataShape: "list",
    staleTimeMs: 15_000,
    retry: false,
    queryFn: async () => {
      if (!client || !params) throw new SignozRequestError("Host is not connected", null);
      const payload = await client.signoz(type, params, { timeout: 60_000 });
      const failure = payload as { error: string | null; errorCode: string | null };
      if (failure.error) throw new SignozRequestError(failure.error, failure.errorCode);
      return payload;
    },
  });
  const { refetch } = query;
  const reload = useCallback(() => {
    void refetch();
  }, [refetch]);
  return {
    data: query.data,
    error: asRequestError(query.error),
    loading: query.isPending && query.fetchStatus !== "idle",
    fetching: query.isFetching,
    reload,
  };
}

export interface ActiveConnection {
  connections: SignozConnection[];
  connection: SignozConnection | null;
  loading: boolean;
  error: string | null;
}

/** The connection the cockpit reads: the one picked in the left column, else the Default. */
export function useActiveConnection(serverId: string): ActiveConnection {
  const { connections, defaultId, loading, error } = useSignozConnections(serverId);
  const { connectionId } = useCockpitView(serverId);
  const connection = useMemo(
    () =>
      connections.find((entry) => entry.id === connectionId) ??
      connections.find((entry) => entry.id === defaultId) ??
      connections.find((entry) => entry.isDefault) ??
      connections[0] ??
      null,
    [connectionId, connections, defaultId],
  );
  return { connections, connection, loading, error };
}

/** The resolved window of the current time range. Moves when the view refreshes. */
export function useRange(serverId: string): ResolvedRange {
  const { range, anchor_ms } = useCockpitView(serverId);
  return useMemo(() => resolveRange(range, anchor_ms), [anchor_ms, range]);
}

/** Moves the window forward on the preset's cadence while auto refresh is on. */
export function useAutoRefresh(serverId: string, active: boolean): void {
  const { range, refreshMs } = useCockpitView(serverId);
  const { refresh } = useCockpitActions(serverId);
  // A custom window is fixed; refreshing it would only repeat the same query.
  const interval = range.kind === "custom" ? 0 : refreshMs;
  useEffect(() => {
    if (!active || interval <= 0) return undefined;
    const timer = setInterval(refresh, interval);
    return () => clearInterval(timer);
  }, [active, interval, refresh]);
}
