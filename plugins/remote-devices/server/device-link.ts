// One admitted device socket: request/response correlation, binary dispatch and heartbeats
// (docs/remote-devices-protocol.md § Transport, § Commands).
import {
  DEVICE_CLOSE_HEARTBEAT_TIMEOUT,
  DEVICE_HEARTBEAT_INTERVAL_MS,
  DEVICE_HEARTBEAT_TIMEOUT_MS,
  DEVICE_MAX_MESSAGE_BYTES,
  DeviceToDaemonMessageSchema,
  decodeDeviceBinaryFrame,
  deviceResponseType,
  encodeDeviceBinaryFrame,
  type DeviceBinaryHeader,
  type DeviceRequest,
  type DeviceRequestInput,
  type DeviceToDaemonMessage,
} from "@jagentdesk/protocol/remote-devices/wire";
import type { Logger } from "pino";
import type { DeviceSocket } from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import { DEVICE_MESSAGES, DeviceToolError } from "./types.js";

export type DeviceInbound =
  | { kind: "json"; message: DeviceToDaemonMessage }
  | { kind: "binary"; header: DeviceBinaryHeader; payload: Uint8Array };

export interface DeviceResponseResult {
  payload: Record<string, unknown>;
  /** Bytes of a binary response (screenshot JPEG, shell output). */
  bytes?: Uint8Array;
}

interface PendingRequest {
  type: string;
  sessionId: string;
  /** Position among requests the device answers strictly in arrival order (its input queue). */
  orderedSeq?: number;
  resolve(result: DeviceResponseResult): void;
  reject(error: Error): void;
  timer: ReturnType<typeof setTimeout>;
}

export interface DeviceRequestOptions {
  /**
   * The device runs this request in its input queue, which answers in arrival order: a success
   * for a later ordered request proves this one's answer was lost, and it fails at once instead
   * of waiting out the timeout.
   */
  ordered?: boolean;
  /** Called once the request left on the transport. */
  onWritten?: () => void;
}

/** The device answered with `error`. `code` is the wire error code. */
export class DeviceRequestError extends DeviceToolError {}

export function toBytes(data: unknown): Uint8Array | string | null {
  if (typeof data === "string") return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data))
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (Array.isArray(data) && data.every((part) => Buffer.isBuffer(part)))
    return new Uint8Array(Buffer.concat(data as Buffer[]));
  return null;
}

function closeReason(reason: unknown): string {
  if (typeof reason === "string") return reason;
  if (Buffer.isBuffer(reason)) return reason.toString("utf8");
  return "";
}

/** Wraps a raw device socket. Used before admission (pairing) and after it. */
export class DeviceLink {
  private readonly pending = new Map<string, PendingRequest>();
  private readonly handlers = new Set<(inbound: DeviceInbound) => void>();
  private readonly closeHandlers = new Set<(code: number, reason: string) => void>();
  private lastInboundMs = Date.now();
  private lastOutboundMs = Date.now();
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private nextRequestId = 1;
  private nextOrderedSeq = 1;
  private closed = false;

  constructor(
    readonly socket: DeviceSocket,
    readonly connectionId: string,
    private readonly log: Logger,
  ) {
    socket.on("message", (data: unknown) => this.receive(data));
    socket.on("close", (code: unknown, reason: unknown) =>
      this.markClosed(typeof code === "number" ? code : 1006, closeReason(reason)),
    );
    socket.on("error", (error: unknown) => {
      this.log.debug({ err: error, connectionId }, "remote_device_socket_error");
    });
    this.heartbeat = setInterval(() => this.tick(), 5_000);
    this.heartbeat.unref?.();
  }

  /** When the device last sent anything (logged when the link drops). */
  get lastInboundAtMs(): number {
    return this.lastInboundMs;
  }

  get isOpen(): boolean {
    return !this.closed && this.socket.readyState === 1;
  }

  /** Bytes queued on the transport (for live-view and transfer pacing). */
  get bufferedAmount(): number {
    return this.socket.bufferedAmount;
  }

  onInbound(handler: (inbound: DeviceInbound) => void): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  onClose(handler: (code: number, reason: string) => void): () => void {
    this.closeHandlers.add(handler);
    return () => this.closeHandlers.delete(handler);
  }

  sendJson(message: unknown): Promise<void> {
    return this.write(JSON.stringify(message));
  }

  sendBinary(header: DeviceBinaryHeader, payload: Uint8Array): Promise<void> {
    return this.write(encodeDeviceBinaryFrame(header, payload));
  }

  /**
   * Sends a request and resolves with its response payload, or rejects with the device's error,
   * `Device offline` when the socket closes, or a timeout.
   */
  request(
    message: DeviceRequestInput,
    timeoutMs = 30_000,
    options: DeviceRequestOptions = {},
  ): Promise<DeviceResponseResult> {
    if (!this.isOpen)
      return Promise.reject(new DeviceToolError("offline", DEVICE_MESSAGES.offline));
    const requestId = `r${this.nextRequestId++}`;
    const full = { ...message, requestId } as DeviceRequest;
    const queuedAtMs = Date.now();
    let writtenAtMs: number | null = null;
    return new Promise<DeviceResponseResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        // Request id and type only: payloads can hold typed text.
        this.log.info(
          {
            connectionId: this.connectionId,
            requestId,
            type: message.type,
            writeMs: writtenAtMs === null ? null : writtenAtMs - queuedAtMs,
            lastInboundAgoMs: Date.now() - this.lastInboundMs,
            bufferedAmount: this.socket.bufferedAmount,
          },
          "remote_device_request_timeout",
        );
        reject(new DeviceToolError("timeout", `The device did not answer ${message.type} in time`));
      }, timeoutMs);
      this.pending.set(requestId, {
        type: deviceResponseType(full.type),
        sessionId: full.sessionId,
        ...(options.ordered ? { orderedSeq: this.nextOrderedSeq++ } : {}),
        resolve,
        reject,
        timer,
      });
      this.sendJson(full)
        .then(() => {
          writtenAtMs = Date.now();
          options.onWritten?.();
          this.log.debug(
            {
              connectionId: this.connectionId,
              requestId,
              type: message.type,
              writeMs: writtenAtMs - queuedAtMs,
            },
            "remote_device_request_sent",
          );
          return undefined;
        })
        .catch((error: unknown) => {
          const entry = this.pending.get(requestId);
          if (!entry) return;
          this.pending.delete(requestId);
          clearTimeout(entry.timer);
          entry.reject(error instanceof Error ? error : new Error(String(error)));
        });
    });
  }

  /** Fails every in-flight request of `sessionId` at once (owner Stop). */
  rejectSession(sessionId: string, error: Error): void {
    for (const [requestId, entry] of this.pending) {
      if (entry.sessionId !== sessionId) continue;
      this.pending.delete(requestId);
      clearTimeout(entry.timer);
      entry.reject(error);
    }
  }

  close(code: number, reason: string): void {
    try {
      this.socket.close(code, reason);
    } catch {
      // already closed
    }
    this.markClosed(code, `daemon: ${reason}`);
  }

  private async write(data: string | Uint8Array): Promise<void> {
    if (!this.isOpen) throw new DeviceToolError("offline", DEVICE_MESSAGES.offline);
    const size = typeof data === "string" ? Buffer.byteLength(data) : data.byteLength;
    if (size > DEVICE_MAX_MESSAGE_BYTES)
      throw new Error(`Device message too large (${size} bytes)`);
    this.lastOutboundMs = Date.now();
    try {
      await this.socket.send(data);
    } catch (error) {
      // A failed send means the transport is broken (the relay socket is often still CLOSING
      // here). Drop the link at once: pending requests fail as offline, transfers wait and resume.
      this.log.info(
        {
          connectionId: this.connectionId,
          reason: error instanceof Error ? error.message : "send failed",
        },
        "remote_device_send_failed",
      );
      try {
        this.socket.terminate();
      } catch {
        // already gone
      }
      this.markClosed(1006, "daemon: send failed");
      throw new DeviceToolError("offline", DEVICE_MESSAGES.offline);
    }
  }

  private receive(data: unknown): void {
    this.lastInboundMs = Date.now();
    const bytes = toBytes(data);
    if (bytes === null) return;
    if (typeof bytes !== "string") {
      const frame = decodeDeviceBinaryFrame(bytes);
      if (!frame) {
        this.log.warn({ connectionId: this.connectionId }, "remote_device_bad_binary_frame");
        return;
      }
      const header = frame.header;
      if ("payload" in header && this.settle(header.type, header.payload, frame.payload)) return;
      this.emit({ kind: "binary", header, payload: frame.payload });
      return;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(bytes);
    } catch {
      this.log.warn({ connectionId: this.connectionId }, "remote_device_bad_json");
      return;
    }
    const parsed = DeviceToDaemonMessageSchema.safeParse(raw);
    if (!parsed.success) {
      // Newer agents may send types this daemon does not know; never log the frame itself.
      const type = typeof raw === "object" && raw && "type" in raw ? String(raw.type) : "?";
      this.log.debug({ connectionId: this.connectionId, type }, "remote_device_unknown_message");
      return;
    }
    const message = parsed.data;
    if (message.type === "device.ping") {
      void this.sendJson({ type: "device.pong", ts: message.ts }).catch(() => {});
      return;
    }
    if (message.type === "device.pong") return;
    if ("payload" in message && this.settle(message.type, message.payload)) return;
    if ("payload" in message && message.type.endsWith(".response"))
      this.log.debug(
        {
          connectionId: this.connectionId,
          requestId: message.payload.requestId,
          type: message.type,
        },
        "remote_device_response_unmatched",
      );
    this.emit({ kind: "json", message });
  }

  private settle(type: string, payload: { requestId: string; error: unknown }, bytes?: Uint8Array) {
    const entry = this.pending.get(payload.requestId);
    if (!entry || entry.type !== type) return false;
    this.pending.delete(payload.requestId);
    clearTimeout(entry.timer);
    const error = payload.error as { code: string; message: string } | null;
    if (error) entry.reject(new DeviceRequestError(error.code, error.message));
    else entry.resolve({ payload: payload as Record<string, unknown>, bytes });
    if (!error && entry.orderedSeq !== undefined) this.failLostOrdered(entry.orderedSeq);
    return true;
  }

  /** Fails ordered requests sent before `seq`: the device answered past them, so theirs was lost. */
  private failLostOrdered(seq: number): void {
    for (const [requestId, entry] of this.pending) {
      if (entry.orderedSeq === undefined || entry.orderedSeq >= seq) continue;
      this.pending.delete(requestId);
      clearTimeout(entry.timer);
      this.log.info(
        { connectionId: this.connectionId, requestId, type: entry.type },
        "remote_device_answer_lost",
      );
      entry.reject(
        new DeviceToolError(
          "timeout",
          "The device did not answer this input; later input went through",
        ),
      );
    }
  }

  private emit(inbound: DeviceInbound): void {
    for (const handler of this.handlers) {
      try {
        handler(inbound);
      } catch (error) {
        this.log.warn(
          { err: error, connectionId: this.connectionId },
          "remote_device_handler_failed",
        );
      }
    }
  }

  private tick(): void {
    const now = Date.now();
    if (now - this.lastInboundMs > DEVICE_HEARTBEAT_TIMEOUT_MS) {
      this.close(DEVICE_CLOSE_HEARTBEAT_TIMEOUT, "Heartbeat timeout");
      return;
    }
    if (now - this.lastOutboundMs >= DEVICE_HEARTBEAT_INTERVAL_MS)
      void this.sendJson({ type: "device.ping", ts: now }).catch(() => {});
  }

  private markClosed(code: number, reason: string): void {
    if (this.closed) return;
    this.closed = true;
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    const offline = new DeviceToolError("offline", DEVICE_MESSAGES.offline);
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(offline);
    }
    this.pending.clear();
    for (const handler of this.closeHandlers) handler(code, reason);
  }
}
