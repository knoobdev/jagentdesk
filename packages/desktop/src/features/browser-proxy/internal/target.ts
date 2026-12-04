/** A daemon Electron main dials directly and sends `tunnel_hello` to. */
export type BrowserProxyDaemonTarget =
  | {
      type: "directTcp";
      endpoint: string;
      useTls?: boolean;
    }
  | {
      type: "relay";
      serverId: string;
      relayEndpoint: string;
      useTls?: boolean;
      daemonPublicKeyB64: string;
      minimumSecurityMode?: "protected";
    };

/**
 * The daemon a routed host is reached through (Paseo #11561). Main opens a client session to it
 * with the origin's own credentials. Relay and tailnet origins need a paired-device signature main
 * does not hold, so the renderer never sends them.
 */
export type BrowserProxyOriginTarget =
  | { type: "directTcp"; endpoint: string; useTls?: boolean; password?: string }
  | { type: "directSocket"; path: string }
  | { type: "directPipe"; path: string };

export type BrowserProxyTarget =
  | BrowserProxyDaemonTarget
  | {
      type: "routed";
      serverId: string;
      originServerId: string;
      origin: BrowserProxyOriginTarget;
    };

export interface TunnelReadyLimits {
  maxFramePayloadBytes: number;
  initialStreamWindowBytes: number;
  initialConnectionWindowBytes: number;
}

export interface TunnelWireConnection {
  readonly ready: TunnelReadyLimits;
  sendBinary(bytes: Uint8Array): Promise<void>;
  onBinary(handler: (bytes: Uint8Array) => void): () => void;
  onClose(handler: (error?: Error) => void): () => void;
  close(): void;
}

export class TunnelHandshakeError extends Error {
  public readonly code: string;

  public constructor(code: string, message: string) {
    super(message);
    this.name = "TunnelHandshakeError";
    this.code = code;
  }
}

export function originTargetsEqual(
  left: BrowserProxyOriginTarget,
  right: BrowserProxyOriginTarget,
): boolean {
  if (left.type === "directTcp" && right.type === "directTcp") {
    return (
      left.endpoint === right.endpoint &&
      (left.useTls ?? false) === (right.useTls ?? false) &&
      left.password === right.password
    );
  }
  if (left.type === "directSocket" && right.type === "directSocket")
    return left.path === right.path;
  if (left.type === "directPipe" && right.type === "directPipe") return left.path === right.path;
  return false;
}
