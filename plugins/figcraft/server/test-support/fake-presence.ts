import type { WebSocket } from "ws";
import type { KiwiSchema, KiwiValue } from "../figma/live/kiwi.js";
import { encodeFrame } from "../figma/live/wire.js";

// Presence on the fake multiplayer servers (spec A48.e1): other people's sessions with a name,
// colour, page, viewport, cursor and selection, sent to every connection as USER_CHANGES. The
// definitions use names Figma's own schema is believed to use (`UserChange`, `mouse`,
// `viewport.canvasSpaceBounds`, `canvasGuid`); the product reads several spellings and whatever
// schema the server sends. Neutral fixture: made-up people, never figma.com.

/** Presence definitions, added after the existing ones (old cached frames keep decoding). */
export const PRESENCE_SCHEMA_DEFS = `
struct PresenceRect float x, float y, float w, float h
message Mouse Vector cursor, GUID canvasGuid
message Viewport PresenceRect canvasSpaceBounds, float pixelDensity, GUID canvasGuid
message UserChange uint sessionID, bool connected, string name, Color color, string imageURL, Mouse mouse, Viewport viewport, GUID[] selection
`;

/** A schema text with presence: `userChanges` on `Message` and the definitions above. */
export function withPresenceSchema(text: string): string {
  return `${text.replace(/^(message Message .*)$/m, "$1, UserChange[] userChanges")}\n${PRESENCE_SCHEMA_DEFS}`;
}

export interface FakeViewer {
  sessionID: number;
  name: string;
  /** 0–1 floats. */
  color: { r: number; g: number; b: number; a: number };
  page: string;
  viewport: { x: number; y: number; w: number; h: number };
  cursor: { x: number; y: number };
  selection: string[];
}

function guid(id: string) {
  const [sessionID, localID] = id.split(":").map(Number);
  return { sessionID, localID };
}

function change(viewer: FakeViewer): KiwiValue {
  return {
    sessionID: viewer.sessionID,
    connected: true,
    name: viewer.name,
    color: viewer.color,
    imageURL: "",
    mouse: { cursor: viewer.cursor, canvasGuid: guid(viewer.page) },
    viewport: {
      canvasSpaceBounds: viewer.viewport,
      pixelDensity: 2,
      canvasGuid: guid(viewer.page),
    },
    selection: viewer.selection.map(guid),
  };
}

/** Everyone's presence, pushed to every open connection that has joined. */
export class FakePresence {
  private readonly clients = new Map<WebSocket, KiwiSchema>();
  readonly viewers = new Map<number, FakeViewer>();
  private timer: NodeJS.Timeout | null = null;
  /** USER_CHANGES messages sent (all connections). */
  sent = 0;

  /** After a connection's JOIN_START: it hears everyone's latest presence, then changes. */
  join(ws: WebSocket, schema: KiwiSchema): void {
    this.clients.set(ws, schema);
    ws.once("close", () => this.clients.delete(ws));
    if (this.viewers.size > 0) this.sendTo(ws, schema, [...this.viewers.values()].map(change));
  }

  get listening(): number {
    return this.clients.size;
  }

  set(viewer: FakeViewer): void {
    this.viewers.set(viewer.sessionID, viewer);
    this.broadcast([change(viewer)]);
  }

  move(sessionID: number, update: Partial<Omit<FakeViewer, "sessionID">>): void {
    const viewer = this.viewers.get(sessionID);
    if (viewer) this.set({ ...viewer, ...update });
  }

  leave(sessionID: number): void {
    if (!this.viewers.delete(sessionID)) return;
    this.broadcast([{ sessionID, connected: false }]);
  }

  /**
   * Two people on two pages (spec A48.e1): Ada pans across `pages[0]` and selects `selectA`, Ben
   * drifts on `pages[1]`; `ticks` steps of `everyMs` (bounded), then they stay.
   */
  script(input: {
    pages: [string, string];
    selectA?: string[];
    selectB?: string[];
    everyMs?: number;
    ticks?: number;
  }): void {
    this.set({
      sessionID: 501,
      name: "Ada Lovelace",
      color: { r: 0.9, g: 0.28, b: 0.3, a: 1 },
      page: input.pages[0],
      viewport: { x: 0, y: 0, w: 1200, h: 800 },
      cursor: { x: 120, y: 90 },
      selection: input.selectA ?? [],
    });
    this.set({
      sessionID: 502,
      name: "Ben Okafor",
      color: { r: 0.24, g: 0.39, b: 0.87, a: 1 },
      page: input.pages[1],
      viewport: { x: 200, y: 100, w: 1600, h: 1000 },
      cursor: { x: 400, y: 300 },
      selection: input.selectB ?? [],
    });
    let tick = 0;
    const ticks = input.ticks ?? 0;
    if (ticks <= 0) return;
    this.timer = setInterval(() => {
      tick += 1;
      const t = tick / 10;
      this.move(501, {
        viewport: { x: tick * 20, y: 0, w: 1200, h: 800 },
        cursor: { x: 120 + 80 * Math.cos(t), y: 90 + 60 * Math.sin(t) },
      });
      this.move(502, { cursor: { x: 400 + 50 * Math.sin(t), y: 300 + 40 * Math.cos(t) } });
      if (tick >= ticks) this.stop();
    }, input.everyMs ?? 100);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private broadcast(userChanges: KiwiValue[]): void {
    for (const [ws, schema] of this.clients) this.sendTo(ws, schema, userChanges);
  }

  private sendTo(ws: WebSocket, schema: KiwiSchema, userChanges: KiwiValue[]): void {
    if (ws.readyState !== ws.OPEN) return;
    this.sent += 1;
    ws.send(encodeFrame(schema, { type: "USER_CHANGES", userChanges }), { binary: true });
  }
}
