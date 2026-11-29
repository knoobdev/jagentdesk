import type { DaemonClient } from "@jagentdesk/client/internal/daemon-client";

// Thin wrapper over `client.remoteDevices(type, params)` (gated on
// `server_info.features.remoteDevices`) and the raw push stream. Failures come back as `error` on
// the payload; `call` turns them into thrown errors so callers have one failure path.

export type RemoteDevicesPayload = Record<string, unknown> & { error?: string | null };

type Caller = (
  type: string,
  params: Record<string, unknown>,
  options?: { timeout?: number },
) => Promise<RemoteDevicesPayload>;

export interface RemoteDevicesPush {
  type: string;
  payload: unknown;
}

export interface RemoteDevicesApi {
  call<T = RemoteDevicesPayload>(
    type: `remote_devices.${string}.request`,
    params?: Record<string, unknown>,
    options?: { timeout?: number },
  ): Promise<T>;
  subscribe(handler: (message: RemoteDevicesPush) => void): () => void;
  client: DaemonClient;
}

export class RemoteDevicesError extends Error {}

export function createRemoteDevicesApi(client: DaemonClient): RemoteDevicesApi {
  const caller = (client as unknown as { remoteDevices: Caller }).remoteDevices.bind(client);
  return {
    client,
    async call<T>(
      type: `remote_devices.${string}.request`,
      params: Record<string, unknown> = {},
      options?: { timeout?: number },
    ): Promise<T> {
      const payload = await caller(type, params, options);
      if (payload.error) throw new RemoteDevicesError(payload.error);
      return payload as T;
    },
    subscribe(handler) {
      return client.subscribeRawMessages((message) => {
        const typed = message as { type?: unknown; payload?: unknown };
        if (typeof typed.type === "string" && typed.type.startsWith("remote_devices."))
          handler({ type: typed.type, payload: typed.payload });
      });
    },
  };
}

const apis = new WeakMap<DaemonClient, RemoteDevicesApi>();

export function remoteDevicesApiFor(client: DaemonClient): RemoteDevicesApi {
  let api = apis.get(client);
  if (!api) {
    api = createRemoteDevicesApi(client);
    apis.set(client, api);
  }
  return api;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
