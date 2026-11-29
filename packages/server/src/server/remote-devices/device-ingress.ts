/**
 * Hand-off point for device agent sockets (spec 45, docs/remote-devices-protocol.md).
 *
 * Relay data sockets whose connectionId starts with `dev_` are device agents, not app clients.
 * Bootstrap secures them (Noise NK, protected mode only) and passes the decrypted socket here; the
 * Remote devices built-in installs the handler while it runs. Without a handler the socket is
 * refused with `device.rejected { reason: "disabled" }` and close 4006.
 */
import {
  DEVICE_CLOSE_DISABLED,
  DEVICE_CONNECTION_ID_PREFIX,
} from "@jagentdesk/protocol/remote-devices/wire";

export interface DeviceSocket {
  readonly readyState: number;
  readonly bufferedAmount: number;
  send: (data: string | Uint8Array | ArrayBuffer) => void | Promise<void>;
  close: (code?: number, reason?: string) => void;
  terminate: () => void;
  on: (event: "message" | "close" | "error", listener: (...args: unknown[]) => void) => void;
}

export interface DeviceSocketMetadata {
  /** Relay connection id (`dev_…`); identifies the socket in logs, never the device. */
  connectionId: string;
}

export type DeviceSocketHandler = (socket: DeviceSocket, metadata: DeviceSocketMetadata) => void;

export interface DeviceIngress {
  attach(socket: DeviceSocket, metadata: DeviceSocketMetadata): void;
  /** Installs (or with null removes) the handler; returns a function that removes this one. */
  setHandler(handler: DeviceSocketHandler | null): () => void;
}

export function isDeviceConnectionId(connectionId: string | null | undefined): boolean {
  return typeof connectionId === "string" && connectionId.startsWith(DEVICE_CONNECTION_ID_PREFIX);
}

export function createDeviceIngress(): DeviceIngress {
  let handler: DeviceSocketHandler | null = null;
  return {
    attach(socket, metadata) {
      if (handler) {
        handler(socket, metadata);
        return;
      }
      const refusal = JSON.stringify({
        type: "device.rejected",
        reason: "disabled",
        message: "Remote devices is turned off on this host",
      });
      const close = () => socket.close(DEVICE_CLOSE_DISABLED, "Remote devices disabled");
      Promise.resolve()
        .then(() => socket.send(refusal))
        .then(close, close);
    },
    setHandler(next) {
      handler = next;
      return () => {
        if (handler === next) handler = null;
      };
    },
  };
}
