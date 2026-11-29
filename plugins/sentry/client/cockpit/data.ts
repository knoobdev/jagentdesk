import { useCallback } from "react";
import type {
  SentryRequestParams,
  SentryRequestType,
  SentryResponsePayload,
} from "@jagentdesk/client/internal/daemon-client";
import {
  useFetchQuery,
  useHostRuntimeClient,
  useHostRuntimeIsConnected,
} from "../../../../packages/app/src/plugins/builtin/host-api";
import type { CockpitContext } from "./context";
import { statsPeriodOf } from "./model";
import { useCockpitView } from "./store";
import type { RequestFailure } from "./ui";

/** A failed `sentry.*` request: the daemon's message and error code (`sign_in_again`, …). */
export class SentryRequestError extends Error implements RequestFailure {
  constructor(
    message: string,
    readonly code: string | null,
  ) {
    super(message);
    this.name = "SentryRequestError";
  }
}

function asRequestError(error: Error | null): SentryRequestError | null {
  if (!error) return null;
  if (error instanceof SentryRequestError) return error;
  const code =
    error.message.includes("plugin_disabled") || error.message.includes("Plugin turned off")
      ? "plugin_disabled"
      : null;
  return new SentryRequestError(error.message, code);
}

export interface SentryLoad<T> {
  data: T | undefined;
  error: SentryRequestError | null;
  /** First load, nothing to show yet. */
  loading: boolean;
  /** Any request in flight, including a refresh behind shown data. */
  fetching: boolean;
  reload: () => void;
}

/**
 * One `sentry.*` request as a cached query, keyed on the page's refresh anchor. `params === null`
 * skips it; `map` turns the payload into the view type (`adapt.ts`).
 */
export function useSentry<T extends SentryRequestType, R>(
  serverId: string,
  type: T,
  params: SentryRequestParams<T> | null,
  map: (payload: SentryResponsePayload<T>) => R,
): SentryLoad<R> {
  const client = useHostRuntimeClient(serverId);
  const connected = useHostRuntimeIsConnected(serverId);
  const { anchor_ms } = useCockpitView(serverId);
  const query = useFetchQuery({
    queryKey: ["sentry", serverId, type, params, anchor_ms],
    enabled: Boolean(client && connected && params),
    dataShape: "list",
    staleTimeMs: 15_000,
    retry: false,
    queryFn: async () => {
      if (!client || !params) throw new SentryRequestError("Host is not connected", null);
      const payload = await client.sentry(type, params, { timeout: 60_000 });
      const failure = payload as { error: string | null; errorCode: string | null };
      if (failure.error) throw new SentryRequestError(failure.error, failure.errorCode);
      return map(payload);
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

/** Sentry's page filter on a data request: projects, environment and the window. */
export function pageFilter(ctx: CockpitContext): {
  connectionId: string;
  projects?: number[];
  environments?: string[];
  statsPeriod?: string;
  start_ms?: number;
  end_ms?: number;
} {
  const period = statsPeriodOf(ctx.timeRange);
  return {
    connectionId: ctx.connectionId,
    ...(ctx.projects.length > 0 ? { projects: ctx.projects.map(Number) } : {}),
    ...(ctx.environment ? { environments: [ctx.environment] } : {}),
    ...(period
      ? { statsPeriod: period }
      : { start_ms: ctx.range.start_ms, end_ms: ctx.range.end_ms }),
  };
}
