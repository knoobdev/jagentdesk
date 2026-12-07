import { WebSocket } from "ws";
import { decodeMessage, peekFirstEnum, type KiwiSchema, type KiwiValue } from "./kiwi.js";
import { guidKey, type LiveCredentials } from "./session.js";
import { inflate, isFigWireFrame, schemaFromFigWire } from "./wire.js";

// Who else has a Figma file open (spec 48.2e): the presence messages of the file's sync channel,
// read the way figma-kiwi-protocol (MIT, © 2026 Allan Simon, `lat.md/wire-protocol.md`) describes
// the envelope: `USER_CHANGES` carries cursor, selection, viewport and heartbeat, and
// `CLIENT_BROADCAST` presence broadcasts. Only those are decoded. Scenegraph frames are skipped by
// size or by their first field (`Message.type`), never decoded, so the open file costs nothing here.
//
// The reference does not list the fields of a presence entry. They are read by name with a few
// spellings each (`pickers` below), from whatever schema the server sends, and an entry without
// a session id is ignored. Nothing is sent to Figma: the connection only listens.
//
// The cookie goes only into the upgrade headers; nothing here logs.

/** Presence frames are small; a frame larger than this is the scenegraph and is skipped unread. */
const MAX_PRESENCE_FRAME = 256 * 1024;
const MAX_PRESENCE_MESSAGE = 4 * 1024 * 1024;
const MAX_PRESENCE_VALUES = 200_000;
const PRESENCE_TYPES = new Set(["USER_CHANGES", "CLIENT_BROADCAST", "JOIN_START"]);
const MAX_VIEWERS = 200;
const MAX_SELECTION = 200;
const PING_MS = 25_000;
const RETRY_BASE_MS = 1000;
const RETRY_MAX_MS = 30_000;
const MAX_RETRIES = 8;

export interface FigmaViewer {
  /** The viewer's sync session (one per open tab). */
  sessionId: number;
  name: string;
  /** `#rrggbb`. */
  color: string;
  /** The Figma page (CANVAS id) they look at, when known. */
  pageId: string | null;
  cursor: { x: number; y: number } | null;
  /** Figma ids of their selected layers. */
  selection: string[];
  viewport: { x: number; y: number; width: number; height: number } | null;
}

export type PresenceState = "connecting" | "live" | "unavailable" | "sign_in_again";

type Json = Record<string, unknown>;

function record(value: unknown): Json | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : null;
}

function num(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "bigint") return Number(value);
  return null;
}

function pick(entry: Json, names: readonly string[]): unknown {
  for (const name of names)
    if (entry[name] !== undefined && entry[name] !== null) return entry[name];
  return undefined;
}

function guid(value: unknown): string | null {
  if (typeof value === "string" && /^\d+:\d+$/.test(value)) return value;
  const g = record(value);
  if (!g || num(g.sessionID) === null || num(g.localID) === null) return null;
  return guidKey(g as { sessionID: number; localID: number });
}

function point(value: unknown): { x: number; y: number } | null {
  const v = record(value);
  if (!v) return null;
  const x = num(v.x);
  const y = num(v.y);
  if (x !== null && y !== null) return { x, y };
  // Figma's own schema: `Mouse.canvasSpaceLocation` (`Mouse.cursor` is the pointer's shape, an enum).
  for (const inner of [
    "canvasSpaceLocation",
    "position",
    "canvasSpacePosition",
    "cursor",
    "point",
    "canvasPosition",
  ]) {
    const p = point(v[inner]);
    if (p) return p;
  }
  return null;
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

function box(
  x: number | null,
  y: number | null,
  width: number | null,
  height: number | null,
): Box | null {
  return x !== null && y !== null && width !== null && height !== null
    ? { x, y, width, height }
    : null;
}

function rect(value: unknown): Box | null {
  const v = record(value);
  if (!v) return null;
  const direct =
    box(num(v.x), num(v.y), num(v.w ?? v.width), num(v.h ?? v.height)) ?? sides(v) ?? corners(v);
  if (direct) return direct;
  for (const inner of ["canvasSpaceBounds", "bounds", "rect", "visibleRect", "canvasBounds"]) {
    const r = rect(v[inner]);
    if (r) return r;
  }
  return null;
}

function sides(v: Json): Box | null {
  const [left, top, right, bottom] = [v.left, v.top, v.right, v.bottom].map(num);
  if (left === null || top === null || right === null || bottom === null) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function corners(v: Json): Box | null {
  const origin = point(v.origin ?? v.min);
  if (!origin) return null;
  const size = record(v.size);
  const sized = size ? box(origin.x, origin.y, num(size.x), num(size.y)) : null;
  if (sized) return sized;
  const max = point(v.max);
  return max
    ? { x: origin.x, y: origin.y, width: max.x - origin.x, height: max.y - origin.y }
    : null;
}

function hex(value: unknown): string | null {
  if (typeof value === "string" && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(value))
    return value.slice(0, 7).toLowerCase();
  const c = record(value);
  if (!c) return null;
  const parts = [c.r, c.g, c.b].map(num);
  if (parts.some((part) => part === null)) return null;
  const scale = (parts as number[]).every((part) => part <= 1) ? 255 : 1;
  return `#${(parts as number[])
    .map((part) =>
      Math.max(0, Math.min(255, Math.round(part * scale)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

const pickers = {
  name: ["name", "userName", "handle", "displayName"],
  color: ["color", "userColor", "cursorColor"],
  page: [
    "canvasGuid",
    "currentPage",
    "currentPageGuid",
    "pageGuid",
    "pageID",
    "pageId",
    "canvasID",
  ],
  viewport: ["viewport", "canvasViewport", "visibleRect", "canvasSpaceBounds", "viewportRect"],
  cursor: ["mouse", "cursor", "mousePosition", "cursorPosition", "pointer"],
  selection: ["selection", "selectedNodes", "selectionGuids", "selectedNodeIds", "selectedGuids"],
} as const;

/** The parts of one presence entry it carries; `left` when it says the viewer went. */
export function readPresenceEntry(
  value: unknown,
):
  | { sessionId: number; left: true }
  | { sessionId: number; left: false; update: Partial<FigmaViewer> }
  | null {
  const entry = record(value);
  if (!entry) return null;
  const sessionId = num(entry.sessionID ?? entry.sessionId);
  if (sessionId === null) return null;
  if (entry.connected === false) return { sessionId, left: true };
  const update: Partial<FigmaViewer> = {};
  const name = pick(entry, pickers.name);
  if (typeof name === "string" && name.trim()) update.name = name.trim().slice(0, 80);
  const color = hex(pick(entry, pickers.color));
  if (color) update.color = color;
  const viewportValue = pick(entry, pickers.viewport);
  const cursorValue = pick(entry, pickers.cursor);
  const viewport = rect(viewportValue);
  if (viewport && viewport.width > 0 && viewport.height > 0) update.viewport = viewport;
  const cursor = point(cursorValue);
  if (cursor) update.cursor = cursor;
  const page =
    guid(pick(entry, pickers.page)) ??
    guid(pick(record(viewportValue) ?? {}, pickers.page)) ??
    guid(pick(record(cursorValue) ?? {}, pickers.page));
  if (page) update.pageId = page;
  const selection = pick(entry, pickers.selection);
  if (Array.isArray(selection))
    update.selection = selection
      .map(guid)
      .filter((id): id is string => id !== null)
      .slice(0, MAX_SELECTION);
  return { sessionId, left: false, update };
}

/** The presence entries a message carries (`userChanges`, `broadcasts`). */
export function presenceEntries(message: KiwiValue): unknown[] {
  const out: unknown[] = [];
  for (const key of ["userChanges", "broadcasts", "clientBroadcasts"]) {
    const list = message?.[key];
    if (Array.isArray(list)) out.push(...list);
  }
  return out;
}

/** Decodes a frame only when it is a presence message (see the module notes); else null. */
export function readPresenceFrame(schema: KiwiSchema, frame: Uint8Array): KiwiValue | null {
  if (frame.byteLength > MAX_PRESENCE_FRAME) return null;
  let raw: Uint8Array;
  try {
    raw = inflate(frame, MAX_PRESENCE_MESSAGE);
  } catch {
    return null;
  }
  const type = peekFirstEnum(schema, "Message", raw, "type");
  if (typeof type !== "string" || !PRESENCE_TYPES.has(type)) return null;
  try {
    return decodeMessage(schema, "Message", raw, MAX_PRESENCE_VALUES);
  } catch {
    return null;
  }
}

/** Everyone's latest presence, from the messages applied in order. */
export class PresenceBoard {
  private readonly viewers = new Map<number, FigmaViewer>();
  /** Our own session (from JOIN_START): never listed. */
  self: number | null = null;
  private version = 0;

  get revision(): number {
    return this.version;
  }

  apply(message: KiwiValue): void {
    if (message?.type === "JOIN_START" && typeof message.sessionID === "number") {
      this.self = message.sessionID;
      if (this.viewers.delete(message.sessionID)) this.version++;
    }
    for (const value of presenceEntries(message)) {
      const read = readPresenceEntry(value);
      if (!read || read.sessionId === this.self) continue;
      if (read.left) {
        if (this.viewers.delete(read.sessionId)) this.version++;
        continue;
      }
      const before = this.viewers.get(read.sessionId);
      if (!before && this.viewers.size >= MAX_VIEWERS) continue;
      const next: FigmaViewer = {
        ...(before ?? {
          sessionId: read.sessionId,
          name: "",
          color: "#7b61ff",
          pageId: null,
          cursor: null,
          selection: [],
          viewport: null,
        }),
        ...read.update,
      };
      if (JSON.stringify(next) !== JSON.stringify(before)) {
        this.viewers.set(read.sessionId, next);
        this.version++;
      }
    }
  }

  clear(): void {
    if (this.viewers.size > 0) this.version++;
    this.viewers.clear();
  }

  list(): FigmaViewer[] {
    return [...this.viewers.values()].filter((viewer) => viewer.name || viewer.pageId);
  }
}

export interface PresenceWatchOptions {
  url: string;
  credentials: LiveCredentials;
  origin?: string;
  /** Called with the board each time it changed or the state did (the caller coalesces). */
  onChange: (state: PresenceState, viewers: FigmaViewer[], reason: string | null) => void;
}

/**
 * One listening connection to a file's sync channel, kept while someone watches; reconnects with
 * backoff (at most `MAX_RETRIES` times in a row), stops for good when Figma refuses the sign-in.
 */
export class PresenceWatch {
  private ws: WebSocket | null = null;
  private schema: KiwiSchema | null = null;
  private readonly board = new PresenceBoard();
  private state: PresenceState = "connecting";
  private retries = 0;
  private retryTimer: NodeJS.Timeout | null = null;
  private pingTimer: NodeJS.Timeout | null = null;
  private stopped = false;

  constructor(private readonly options: PresenceWatchOptions) {
    this.connect();
  }

  private emit(reason: string | null = null): void {
    if (!this.stopped) this.options.onChange(this.state, this.board.list(), reason);
  }

  private connect(): void {
    if (this.stopped) return;
    this.schema = null;
    this.board.clear();
    const ws = new WebSocket(this.options.url, {
      headers: {
        Origin: this.options.origin ?? "https://www.figma.com",
        Cookie: this.options.credentials.cookie,
        "User-Agent": this.options.credentials.userAgent || "Mozilla/5.0",
      },
      perMessageDeflate: false,
      handshakeTimeout: 30_000,
    });
    this.ws = ws;
    ws.on("unexpected-response", (_request, response) => {
      const status = response.statusCode ?? 0;
      if (status === 401 || status === 403) {
        this.state = "sign_in_again";
        this.stop();
        this.emitRefused();
        return;
      }
      ws.terminate();
    });
    ws.on("error", () => undefined);
    ws.on("open", () => {
      if (this.pingTimer) clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => ws.ping(), PING_MS);
      this.pingTimer.unref();
    });
    ws.on("close", () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.pingTimer) clearInterval(this.pingTimer);
      this.pingTimer = null;
      if (this.stopped) return;
      this.retries += 1;
      this.board.clear();
      if (this.retries > MAX_RETRIES) {
        this.state = "unavailable";
        this.emit("Figma's sync channel keeps closing.");
        return;
      }
      this.state = "connecting";
      this.emit();
      const delay = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** (this.retries - 1));
      this.retryTimer = setTimeout(() => this.connect(), delay);
      this.retryTimer.unref();
    });
    ws.on("message", (data, isBinary) => {
      if (!isBinary || this.stopped) return;
      const frame = toBytes(data);
      if (!this.schema) {
        if (!isFigWireFrame(frame)) return;
        try {
          this.schema = schemaFromFigWire(frame).schema;
        } catch {
          ws.terminate();
        }
        return;
      }
      const message = readPresenceFrame(this.schema, frame);
      if (!message) return;
      const before = this.board.revision;
      this.board.apply(message);
      const joined = message.type === "JOIN_START";
      if (joined) {
        this.retries = 0;
        this.state = "live";
      }
      if (joined || this.board.revision !== before) this.emit();
    });
  }

  private refusedHandler: (() => void) | null = null;

  /** Called once when Figma refuses the sign-in (the owner forgets it). */
  onRefused(handler: () => void): void {
    this.refusedHandler = handler;
  }

  private emitRefused(): void {
    this.options.onChange("sign_in_again", [], "Figma refused the saved sign-in.");
    this.refusedHandler?.();
  }

  get current(): { state: PresenceState; viewers: FigmaViewer[] } {
    return { state: this.state, viewers: this.board.list() };
  }

  stop(): void {
    this.stopped = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.retryTimer = null;
    this.pingTimer = null;
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.removeAllListeners("message");
      ws.on("error", () => undefined);
      if (ws.readyState === WebSocket.CONNECTING) ws.terminate();
      else ws.close(1000);
    }
  }
}

function toBytes(data: WebSocket.RawData): Uint8Array {
  if (Array.isArray(data)) return new Uint8Array(Buffer.concat(data));
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}
