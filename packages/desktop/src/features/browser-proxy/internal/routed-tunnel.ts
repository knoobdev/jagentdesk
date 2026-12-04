import { randomUUID } from "node:crypto";
import { WebSocket } from "ws";
import { DaemonClient, type DaemonClientConfig } from "@jagentdesk/client/internal/daemon-client";
import type { WebSocketLike } from "@jagentdesk/client/internal/daemon-client-transport-types";
import { createHostChannelTransport } from "@jagentdesk/client/node";
import { buildDaemonWebSocketUrl } from "@jagentdesk/protocol/daemon-endpoints";
import { WSTunnelHandshakeResponseSchema } from "@jagentdesk/protocol/messages";
import {
  TunnelHandshakeError,
  type BrowserProxyOriginTarget,
  type BrowserProxyTarget,
  type TunnelWireConnection,
} from "./target.js";

// Paseo #11561: a routed host has no address of its own. Main opens a client session to the
// origin daemon and runs the network tunnel over a host channel to the routed host; the origin
// forwards the first-frame `tunnel_hello` and the destination redeems the ticket.

type RoutedTarget = Extract<BrowserProxyTarget, { type: "routed" }>;

/** The URL and socket a client session to the origin dials. */
export function originWebSocketTarget(origin: BrowserProxyOriginTarget): {
  url: string;
  socketPath?: string;
} {
  if (origin.type === "directTcp") {
    return { url: buildDaemonWebSocketUrl(origin.endpoint, { useTls: origin.useTls ?? false }) };
  }
  // ws dials a unix socket or a Windows named pipe through `socketPath`; the host is ignored.
  return { url: "ws://localhost/ws", socketPath: origin.path };
}

function createOriginClient(origin: BrowserProxyOriginTarget, timeoutMs: number): DaemonClient {
  const { url, socketPath } = originWebSocketTarget(origin);
  const config: DaemonClientConfig = {
    url,
    clientId: `browser-proxy-${randomUUID()}`,
    reconnect: { enabled: false },
    connectTimeoutMs: timeoutMs,
    ...(origin.type === "directTcp" && origin.password ? { password: origin.password } : {}),
    webSocketFactory: (target, options) =>
      new WebSocket(target, options?.protocols, {
        headers: options?.headers,
        perMessageDeflate: false,
        ...(socketPath ? { socketPath } : {}),
      }) as unknown as WebSocketLike,
  };
  return new DaemonClient(config);
}

function toBytes(data: unknown): Uint8Array | null {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return null;
}

export async function openRoutedTunnel(input: {
  target: RoutedTarget;
  ticket: string;
  timeoutMs: number;
}): Promise<TunnelWireConnection> {
  const { target, ticket, timeoutMs } = input;
  const origin = createOriginClient(target.origin, timeoutMs);
  try {
    await origin.connect();
  } catch (error) {
    await origin.close().catch(() => undefined);
    throw error;
  }

  const transport = createHostChannelTransport(
    origin,
    target.serverId,
    randomUUID(),
    null,
  )({ url: "ws://host-route/ws" });

  const binaryListeners = new Set<(bytes: Uint8Array) => void>();
  const closeListeners = new Set<(error?: Error) => void>();
  let closed = false;
  const notifyClose = (failure?: Error) => {
    if (closed) return;
    closed = true;
    transport.close();
    void origin.close().catch(() => undefined);
    for (const listener of closeListeners) listener(failure);
    closeListeners.clear();
    binaryListeners.clear();
  };

  let settle!: { resolve: (value: unknown) => void; reject: (error: Error) => void };
  const handshake = new Promise<unknown>((resolve, reject) => {
    settle = { resolve, reject };
  });
  let handshakeDone = false;
  const failHandshake = (error: Error) => {
    if (handshakeDone) return;
    handshakeDone = true;
    settle.reject(error);
  };
  const timer = setTimeout(
    () => failHandshake(new Error("Timed out waiting for routed tunnel_ready handshake")),
    timeoutMs,
  );
  timer.unref?.();

  transport.onMessage((data, binary) => {
    if (!handshakeDone) {
      if (binary) {
        failHandshake(new Error("Received binary frame before tunnel_ready handshake"));
        return;
      }
      handshakeDone = true;
      try {
        settle.resolve(JSON.parse(String(data)));
      } catch {
        settle.reject(new Error("Invalid routed tunnel handshake response"));
      }
      return;
    }
    if (!binary) return;
    const bytes = toBytes(data);
    if (!bytes) return;
    for (const listener of binaryListeners) listener(bytes);
  });
  transport.onError((error) => {
    const failure = error instanceof Error ? error : new Error(String(error));
    failHandshake(failure);
    notifyClose(failure);
  });
  transport.onClose((error) => {
    const failure =
      error instanceof Error ? error : new Error(`Routed tunnel to ${target.serverId} closed`);
    failHandshake(failure);
    notifyClose(failure);
  });
  transport.onOpen(() => {
    try {
      void Promise.resolve(transport.send(JSON.stringify({ type: "tunnel_hello", ticket }))).catch(
        (error: unknown) =>
          failHandshake(error instanceof Error ? error : new Error(String(error))),
      );
    } catch (error) {
      failHandshake(error instanceof Error ? error : new Error(String(error)));
    }
  });

  let response;
  try {
    response = WSTunnelHandshakeResponseSchema.parse(await handshake);
  } catch (error) {
    notifyClose(error instanceof Error ? error : new Error(String(error)));
    throw error;
  } finally {
    clearTimeout(timer);
  }
  if (response.type === "tunnel_error") {
    const error = new TunnelHandshakeError(response.code, response.message);
    notifyClose(error);
    throw error;
  }

  return {
    ready: {
      maxFramePayloadBytes: response.maxFramePayloadBytes,
      initialStreamWindowBytes: response.initialStreamWindowBytes,
      initialConnectionWindowBytes: response.initialConnectionWindowBytes,
    },
    sendBinary: async (bytes) => {
      if (closed) throw new Error("Routed tunnel is not open");
      await transport.send(bytes);
    },
    onBinary: (handler) => {
      binaryListeners.add(handler);
      return () => {
        binaryListeners.delete(handler);
      };
    },
    onClose: (handler) => {
      if (closed) {
        handler();
        return () => {};
      }
      closeListeners.add(handler);
      return () => {
        closeListeners.delete(handler);
      };
    },
    close: () => notifyClose(),
  };
}
