import http from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer, type WebSocket } from "ws";
import { encodeSchema, type KiwiValue } from "../figma/live/kiwi.js";
import { decodeFrame, encodeFrame, figWireFrame } from "../figma/live/wire.js";
import { guidKey } from "../figma/live/session.js";
import { fakeMultiplayerSchema } from "./fake-multiplayer-schema.js";
import { FakePresence } from "./fake-presence.js";

// A local stand-in for Figma's multiplayer server (spec A48.3d): checks the session cookie on the
// upgrade, sends the Kiwi schema in a `fig-wire` first frame, JOIN_START with a session id, the
// file as NODE_CHANGES, JOIN_END; records every NodeChanges message a client sends (decoded with
// the same schema) and echoes its ackID. Neutral fixture, never figma.com, never a real cookie.

export const FAKE_LIVE_COOKIE = { name: "fake.session", value: "fake-live-cookie-value-123" };
export const FAKE_LIVE_SESSION_ID = 7;

const g = (sessionID: number, localID: number) => ({ sessionID, localID });
const m = (x: number, y: number) => ({ m00: 1, m01: 0, m02: x, m10: 0, m11: 1, m12: y });
const solid = (r: number, gg: number, b: number) => [
  { type: "SOLID", color: { r, g: gg, b, a: 1 }, opacity: 1, visible: true, blendMode: "NORMAL" },
];

/** The same neutral file as fake-figma.ts's REST fixture, as a scenegraph. */
export function fakeScene(): KiwiValue[] {
  return [
    { guid: g(0, 0), type: "DOCUMENT", name: "Document" },
    {
      guid: g(0, 1),
      parentIndex: { guid: g(0, 0), position: "a" },
      type: "CANVAS",
      name: "Page one",
    },
    {
      guid: g(1, 2),
      parentIndex: { guid: g(0, 1), position: "a" },
      type: "FRAME",
      name: "Card",
      size: { x: 240, y: 140 },
      transform: m(0, 0),
      fillPaints: solid(1, 1, 1),
    },
    {
      guid: g(1, 3),
      parentIndex: { guid: g(1, 2), position: "a" },
      type: "TEXT",
      name: "Title",
      size: { x: 120, y: 24 },
      transform: m(16, 16),
      fontSize: 16,
      textData: { characters: "Hello" },
      fillPaints: solid(0, 0, 0),
    },
    {
      guid: g(1, 4),
      parentIndex: { guid: g(1, 2), position: "b" },
      type: "ROUNDED_RECTANGLE",
      name: "Badge",
      size: { x: 60, y: 30 },
      transform: m(16, 60),
      fillPaints: solid(0.2, 0.4, 0.9),
    },
    {
      guid: g(0, 2),
      parentIndex: { guid: g(0, 0), position: "b" },
      type: "CANVAS",
      name: "Page two",
    },
    {
      guid: g(2, 1),
      parentIndex: { guid: g(0, 2), position: "a" },
      type: "FRAME",
      name: "Empty frame",
      size: { x: 100, y: 100 },
      transform: m(0, 0),
      fillPaints: solid(0.9, 0.9, 0.9),
    },
  ];
}

export interface FakeMultiplayer {
  /** `ws://127.0.0.1:<port>` (the allowed origin in tests). */
  origin: string;
  /** A multiplayer URL as the sign-in window would capture it (any file key). */
  capturedUrl: string;
  connections: number;
  /** Each client message's nodeChanges, decoded, in order. */
  received: KiwiValue[][];
  /** Headers of the last upgrade (tests check the cookie travels only there). */
  lastCookie: string | null;
  /** `close`: drop every connection right after the upgrade; `reject`: answer 403. */
  mode: "normal" | "close" | "reject";
  /** Other people on the file (spec A48.e1). */
  presence: FakePresence;
  close(): Promise<void>;
}

export async function startFakeMultiplayer(port = 0): Promise<FakeMultiplayer> {
  const schema = fakeMultiplayerSchema();
  const schemaBytes = encodeSchema(schema);
  const server = http.createServer((_req, res) => res.writeHead(404).end());
  const wss = new WebSocketServer({ noServer: true });
  const state: FakeMultiplayer = {
    origin: "",
    capturedUrl: "",
    connections: 0,
    received: [],
    lastCookie: null,
    mode: "normal",
    presence: new FakePresence(),
    close: async () => {
      state.presence.stop();
      for (const client of wss.clients) client.terminate();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
  const scene = new Map<string, KiwiValue>(fakeScene().map((node) => [guidKey(node.guid), node]));
  server.on("upgrade", (request, socket, head) => {
    state.connections += 1;
    state.lastCookie = request.headers.cookie ?? null;
    const cookieOk = (request.headers.cookie ?? "").includes(
      `${FAKE_LIVE_COOKIE.name}=${FAKE_LIVE_COOKIE.value}`,
    );
    if (state.mode === "reject" || !cookieOk || !request.url?.startsWith("/api/multiplayer/")) {
      socket.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => serve(ws));
  });
  function serve(ws: WebSocket) {
    if (state.mode === "close") {
      ws.close(1011, "fake closes");
      return;
    }
    const send = (message: KiwiValue) => ws.send(encodeFrame(schema, message), { binary: true });
    ws.send(figWireFrame(schemaBytes), { binary: true });
    send({ type: "JOIN_START", sessionID: FAKE_LIVE_SESSION_ID });
    send({
      type: "NODE_CHANGES",
      sessionID: FAKE_LIVE_SESSION_ID,
      nodeChanges: [...scene.values()],
    });
    send({ type: "JOIN_END" });
    state.presence.join(ws, schema);
    ws.on("message", (data, isBinary) => {
      if (!isBinary) return;
      const message = decodeFrame(schema, new Uint8Array(data as Buffer));
      if (message.type !== "NODE_CHANGES") return;
      state.received.push(message.nodeChanges ?? []);
      for (const change of message.nodeChanges ?? []) {
        const key = guidKey(change.guid);
        if (change.phase === "REMOVED") scene.delete(key);
        else scene.set(key, { ...scene.get(key), ...change });
      }
      send({
        type: "NODE_CHANGES",
        sessionID: FAKE_LIVE_SESSION_ID,
        ackID: message.ackID,
        nodeChanges: message.nodeChanges,
      });
    });
  }
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  const bound = (server.address() as AddressInfo).port;
  state.origin = `ws://127.0.0.1:${bound}`;
  state.capturedUrl = `${state.origin}/api/multiplayer/AnyFileKey0001?role=editor&tracking_session_id=AAAAAAAAAAAAAAAA&version=151&recentReload=0&file-load-streaming-compression&scenegraph-queries-initial-nodes=0:1`;
  return state;
}
