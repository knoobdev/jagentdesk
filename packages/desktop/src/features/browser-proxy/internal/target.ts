import {
  hostTransportSpecsEqual,
  type HostDaemonTransportSpec,
  type HostOriginTransportSpec,
  type HostTransportSpec,
} from "@jagentdesk/protocol/host-target";

// The browser proxy target is the shared transport contract (Paseo #11577); the renderer builds it
// from a host's connection and main dials it.
export type BrowserProxyDaemonTarget = HostDaemonTransportSpec;
export type BrowserProxyOriginTarget = HostOriginTransportSpec;
export type BrowserProxyTarget = HostTransportSpec;
export const browserProxyTargetsEqual = hostTransportSpecsEqual;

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
