import { WebSocket } from "ws";
import type { KiwiSchema, KiwiValue } from "./kiwi.js";
import { decodeFrame, encodeFrame, isFigWireFrame, schemaFromFigWire } from "./wire.js";

// One multiplayer connection to a Figma file (spec 48.2b Live sync, ADR-0086 §2). Ported from
// allan-simon/figma-kiwi-protocol (MIT, © 2026 Allan Simon) `lib/session.mjs`: cookies + Origin
// on the WebSocket upgrade, the schema from the first frame, `sessionID` from JOIN_START, the
// initial sync as NODE_CHANGES, and `mutate()` resolving when the server echoes our `ackID`
// (client-owned, advanced by 25 per message as the reference does).
//
// The cookie is a credential: it goes only into the upgrade request headers. Errors never carry
// it, and nothing here logs.

const ACK_INCREMENT = 25;
const CONNECT_TIMEOUT_MS = 30_000;
const MUTATE_TIMEOUT_MS = 15_000;
/** Without JOIN_END, the initial sync counts as done this long after the last NODE_CHANGES. */
const SYNC_QUIET_MS = 1500;

export class LiveSyncError extends Error {
  constructor(
    /** `sign_in_again` (the server refused the cookie) or `unavailable`. */
    readonly kind: "sign_in_again" | "unavailable",
    message: string,
  ) {
    super(message);
    this.name = "LiveSyncError";
  }
}

export interface LiveCredentials {
  /** `Cookie` header value for figma.com. */
  cookie: string;
  userAgent: string;
}

export interface LiveScene {
  schema: KiwiSchema;
  schemaBytes: Uint8Array;
  sessionID: number;
  /** Every node of the initial sync, by `sessionID:localID`, last write wins. */
  nodes: Map<string, KiwiValue>;
}

interface PendingAck {
  resolve: (nodeChanges: KiwiValue[]) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

export function guidKey(guid: { sessionID?: number; localID?: number } | undefined): string {
  return `${guid?.sessionID ?? 0}:${guid?.localID ?? 0}`;
}

export function parseGuid(id: string): { sessionID: number; localID: number } {
  const [sessionID, localID] = id.split(":").map(Number);
  return { sessionID: sessionID || 0, localID: localID || 0 };
}

export class LiveSession {
  private schema: KiwiSchema | null = null;
  private schemaBytes: Uint8Array | null = null;
  private sessionID: number | null = null;
  private lastAckID = 0;
  private readonly nodes = new Map<string, KiwiValue>();
  private readonly pending = new Map<number, PendingAck>();
  private closed = false;

  private constructor(private readonly ws: WebSocket) {}

  /** Opens the file and waits for its initial sync. */
  static async connect(input: {
    url: string;
    credentials: LiveCredentials;
    origin?: string;
    timeoutMs?: number;
  }): Promise<{ session: LiveSession; scene: LiveScene }> {
    const ws = new WebSocket(input.url, {
      headers: {
        Origin: input.origin ?? "https://www.figma.com",
        Cookie: input.credentials.cookie,
        "User-Agent": input.credentials.userAgent || "Mozilla/5.0",
      },
      perMessageDeflate: false,
      handshakeTimeout: input.timeoutMs ?? CONNECT_TIMEOUT_MS,
    });
    const session = new LiveSession(ws);
    const scene = await session.waitForSync(input.timeoutMs ?? CONNECT_TIMEOUT_MS);
    return { session, scene };
  }

  private waitForSync(timeoutMs: number): Promise<LiveScene> {
    return new Promise((resolve, reject) => {
      let quiet: NodeJS.Timeout | null = null;
      let settled = false;
      const timer = setTimeout(
        () => fail(new LiveSyncError("unavailable", "Figma did not send the file in time.")),
        timeoutMs,
      );
      const done = () => {
        if (settled || !this.schema || !this.schemaBytes || this.sessionID === null) return;
        settled = true;
        clearTimeout(timer);
        if (quiet) clearTimeout(quiet);
        resolve({
          schema: this.schema,
          schemaBytes: this.schemaBytes,
          sessionID: this.sessionID,
          nodes: this.nodes,
        });
      };
      const fail = (error: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (quiet) clearTimeout(quiet);
        this.ws.terminate();
        reject(error);
      };
      this.ws.on("unexpected-response", (_request, response) => {
        const status = response.statusCode ?? 0;
        fail(
          status === 401 || status === 403
            ? new LiveSyncError("sign_in_again", "Figma refused the saved sign-in.")
            : new LiveSyncError("unavailable", `Figma answered ${status} to the sync connection.`),
        );
      });
      this.ws.on("error", (error) =>
        fail(
          new LiveSyncError("unavailable", `Could not reach Figma's sync server: ${error.message}`),
        ),
      );
      this.ws.on("close", (code) => {
        this.closed = true;
        for (const [, ack] of this.pending) {
          clearTimeout(ack.timer);
          ack.reject(
            new LiveSyncError("unavailable", `Figma closed the sync connection (${code}).`),
          );
        }
        this.pending.clear();
        fail(new LiveSyncError("unavailable", `Figma closed the sync connection (${code}).`));
      });
      this.ws.on("message", (data, isBinary) => {
        if (!isBinary) return;
        const frame = toBytes(data);
        try {
          if (!this.schema) {
            if (!isFigWireFrame(frame)) throw new Error("The first frame carried no schema.");
            const { bytes, schema } = schemaFromFigWire(frame);
            this.schema = schema;
            this.schemaBytes = bytes;
            return;
          }
          const message = decodeFrame(this.schema, frame);
          this.onMessage(message, () => {
            if (quiet) clearTimeout(quiet);
            quiet = setTimeout(done, SYNC_QUIET_MS);
          });
          if (message.type === "JOIN_END") done();
        } catch (error) {
          fail(
            new LiveSyncError(
              "unavailable",
              `Figma's sync protocol changed: ${error instanceof Error ? error.message : String(error)}`,
            ),
          );
        }
      });
    });
  }

  private onMessage(message: KiwiValue, onSyncChanges: () => void): void {
    if (typeof message.sessionID === "number" && message.type === "JOIN_START")
      this.sessionID = message.sessionID;
    if (typeof message.sessionID === "number" && this.sessionID === null)
      this.sessionID = message.sessionID;
    if (typeof message.ackID === "number" && message.ackID > this.lastAckID)
      this.lastAckID = message.ackID;
    if (message.type !== "NODE_CHANGES") return;
    const ack = typeof message.ackID === "number" ? this.pending.get(message.ackID) : undefined;
    for (const change of message.nodeChanges ?? []) {
      const key = guidKey(change.guid);
      if (change.phase === "REMOVED") this.nodes.delete(key);
      else this.nodes.set(key, { ...this.nodes.get(key), ...change });
    }
    if (ack && typeof message.ackID === "number") {
      this.pending.delete(message.ackID);
      clearTimeout(ack.timer);
      ack.resolve(message.nodeChanges ?? []);
      return;
    }
    onSyncChanges();
  }

  get id(): number {
    if (this.sessionID === null) throw new LiveSyncError("unavailable", "Not joined yet.");
    return this.sessionID;
  }

  /** Sends one NODE_CHANGES message; resolves when the server echoes its ackID. */
  mutate(nodeChanges: KiwiValue[], timeoutMs = MUTATE_TIMEOUT_MS): Promise<KiwiValue[]> {
    if (this.closed || !this.schema)
      return Promise.reject(new LiveSyncError("unavailable", "The sync connection is closed."));
    const ackID = this.lastAckID + ACK_INCREMENT;
    this.lastAckID = ackID;
    const frame = encodeFrame(this.schema, {
      type: "NODE_CHANGES",
      sessionID: this.id,
      ackID,
      sentTimestamp: BigInt(Date.now()),
      nodeChanges,
    });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(ackID);
        reject(new LiveSyncError("unavailable", "Figma did not confirm the change in time."));
      }, timeoutMs);
      this.pending.set(ackID, { resolve, reject, timer });
      this.ws.send(frame, { binary: true }, (error) => {
        if (!error) return;
        clearTimeout(timer);
        this.pending.delete(ackID);
        reject(new LiveSyncError("unavailable", `Could not send to Figma: ${error.message}`));
      });
    });
  }

  close(): Promise<void> {
    if (this.closed) return Promise.resolve();
    return new Promise((resolve) => {
      this.ws.once("close", () => resolve());
      this.ws.close(1000);
      setTimeout(() => {
        this.ws.terminate();
        resolve();
      }, 2000).unref();
    });
  }
}

function toBytes(data: WebSocket.RawData): Uint8Array {
  if (Array.isArray(data)) return new Uint8Array(Buffer.concat(data));
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}
