import type {
  DaemonClient,
  RemoteDevicesRequestParams,
  RemoteDevicesRequestType,
  RemoteDevicesResponsePayload,
} from "@jagentdesk/client/internal/daemon-client";

// Thin wrapper over `client.remoteDevices(type, params)` (gated on
// `server_info.features.remoteDevices`) and the raw push stream. Failures come back as `error` on
// the payload; `call` turns them into thrown errors so callers have one failure path.

export interface RemoteDevicesPush {
  type: string;
  payload: unknown;
}

export interface RemoteDevicesApi {
  call<T extends RemoteDevicesRequestType>(
    type: T,
    params: RemoteDevicesRequestParams<T>,
    options?: { timeout?: number },
  ): Promise<RemoteDevicesResponsePayload<T>>;
  subscribe(handler: (message: RemoteDevicesPush) => void): () => void;
  client: DaemonClient;
}

export class RemoteDevicesError extends Error {}

export function createRemoteDevicesApi(client: DaemonClient): RemoteDevicesApi {
  return {
    client,
    async call(type, params, options) {
      const payload = await client.remoteDevices(type, params, options);
      // Every remote_devices response carries `error: string | null`.
      const { error } = payload as { error?: string | null };
      if (error) throw new RemoteDevicesError(error);
      return payload;
    },
    subscribe(handler) {
      return client.subscribeRawMessages((message) => {
        if (message.type.startsWith("remote_devices."))
          handler({ type: message.type, payload: (message as { payload?: unknown }).payload });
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
