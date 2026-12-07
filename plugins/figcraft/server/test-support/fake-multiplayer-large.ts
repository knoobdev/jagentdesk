import { existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile, open } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import { encodeSchema, type KiwiValue } from "../figma/live/kiwi.js";
import { readFrameFile } from "../figma/live/scene-frames.js";
import { decodeFrame, encodeFrame, figWireFrame } from "../figma/live/wire.js";
import { FAKE_LIVE_COOKIE } from "./fake-multiplayer.js";
import { fakeLargeSchema } from "./fake-multiplayer-large-schema.js";
import { FakePresence } from "./fake-presence.js";

// A local stand-in for Figma's multiplayer server with a LARGE file (ADR-0089 scene download).
// Like fake-multiplayer.ts it checks the session cookie on the upgrade and sends the schema in a
// `fig-wire` first frame, JOIN_START, NODE_CHANGES and JOIN_END. It loads pages lazily as Figma
// does: `scenegraph-queries-initial-nodes=<page id>` gets the DOCUMENT, every CANVAS, the
// components the page's instances use (repeated on every page) and that page's subtree, split
// over many NODE_CHANGES frames, each with its own `blobs` (vector outlines and networks; index 0
// of every frame is a blob no node names). Any other id gets the DOCUMENT and the CANVASes only.
//
// The file is generated deterministically: components on page 1, screens of rows (rectangle with
// a shared fill style, text, vector, instance of a page-1 component, ellipse bound to a variable)
// on every page, each screen's "Next" button linking to the next screen (prototype), a flow per
// page, and an internal page holding the style and the variables. The frames are cached under the
// OS temp dir, so a large variant is generated once per machine. Neutral fixture, never figma.com.

export interface LargeSceneShape {
  /** Visible pages (an internal page holding styles and variables comes on top). */
  pages: number;
  screensPerPage: number;
  /** Screens on each visible page (pages of very different sizes); `screensPerPage` when absent. */
  screensByPage?: number[];
  rowsPerScreen: number;
  /** Components on page 1. */
  symbols: number;
  nodesPerFrame: number;
}

/** Fast enough for CI: 20 pages, ~25 layers each, several frames per page. */
export const SMALL_SCENE: LargeSceneShape = {
  pages: 20,
  screensPerPage: 2,
  rowsPerScreen: 2,
  symbols: 3,
  nodesPerFrame: 9,
};

/** ≈1,000,000 nodes over 20 pages, 5,000 nodes a frame. */
export const LARGE_SCENE: LargeSceneShape = {
  pages: 20,
  screensPerPage: 410,
  rowsPerScreen: 20,
  symbols: 40,
  nodesPerFrame: 5000,
};

/**
 * ≈1.75 M nodes over 20 pages of uneven size, the biggest two ≈380 k each (the shape of the
 * largest real files seen: a few huge pages, many small ones).
 */
export const XL_SCENE: LargeSceneShape = {
  pages: 20,
  screensPerPage: 302,
  screensByPage: [
    302, 302, 302, 3115, 302, 302, 1640, 302, 302, 302, 302, 3115, 302, 302, 302, 1640, 302, 302,
    302, 302,
  ],
  rowsPerScreen: 20,
  symbols: 40,
  nodesPerFrame: 5000,
};

export interface LargeSceneMeta {
  shape: LargeSceneShape;
  /** Every CANVAS in order (the internal page last), with the layers under it. */
  pages: { id: string; name: string; nodes: number; internal: boolean }[];
  /** Unique nodes, the DOCUMENT and the CANVASes included. */
  totalNodes: number;
  vectors: number;
  instances: number;
  interactions: number;
  symbolIds: string[];
  /** zstd frame bytes over every page file. */
  frameBytes: number;
  generateMs: number;
}

const CACHE_VERSION = 2;
const DOC = { sessionID: 0, localID: 0 };
const INTERNAL_SESSION = 99;
const BRAND_STYLE = { sessionID: INTERNAL_SESSION, localID: 1 };
const THEME = { sessionID: INTERNAL_SESSION, localID: 2 };
const SURFACE = { sessionID: INTERNAL_SESSION, localID: 3 };
const LIGHT_MODE = { sessionID: INTERNAL_SESSION, localID: 10 };

const g = (sessionID: number, localID: number) => ({ sessionID, localID });
const key = (guid: { sessionID: number; localID: number }) => `${guid.sessionID}:${guid.localID}`;
const m = (x: number, y: number) => ({ m00: 1, m01: 0, m02: x, m10: 0, m11: 1, m12: y });
const rgb = (r: number, gg: number, b: number) => ({ r, g: gg, b, a: 1 });
const solid = (r: number, gg: number, b: number) => ({
  type: "SOLID",
  color: rgb(r, gg, b),
  opacity: 1,
  visible: true,
});

/** Fixed-width sibling positions that sort as the index does. */
export function fakePosition(index: number): string {
  return String.fromCharCode(
    33 + (Math.floor(index / 8100) % 90),
    33 + (Math.floor(index / 90) % 90),
    33 + (index % 90),
  );
}

/** A closed star outline as a geometry blob (`1` move, `2` line, `0` close; f32 LE pairs). */
function starPath(points: number, size: number): Uint8Array {
  const out = Buffer.alloc(1 + 8 + (points * 2 - 1) * 9 + 1);
  let at = 0;
  for (let i = 0; i < points * 2; i++) {
    const radius = i % 2 === 0 ? size / 2 : size / 4;
    const angle = (Math.PI * i) / points - Math.PI / 2;
    out[at++] = i === 0 ? 1 : 2;
    out.writeFloatLE(size / 2 + radius * Math.cos(angle), at);
    out.writeFloatLE(size / 2 + radius * Math.sin(angle), at + 4);
    at += 8;
  }
  out[at] = 0;
  return out;
}

/** A triangle vector network (craft-fig `network.rs` layout). */
function triangleNetwork(): Uint8Array {
  const out = Buffer.alloc(12 + 3 * 12 + 3 * 28 + 8 + 4 + 12);
  let at = 0;
  const u = (v: number) => {
    out.writeUInt32LE(v, at);
    at += 4;
  };
  const f = (v: number) => {
    out.writeFloatLE(v, at);
    at += 4;
  };
  u(3);
  u(3);
  u(1);
  for (const [x, y] of [
    [0, 0],
    [1, 0],
    [0.5, 1],
  ]) {
    u(0);
    f(x);
    f(y);
  }
  for (let i = 0; i < 3; i++) {
    u(0);
    u(i);
    f(0);
    f(0);
    u((i + 1) % 3);
    f(0);
    f(0);
  }
  u((0 << 1) | 1);
  u(1);
  u(3);
  u(0);
  u(1);
  u(2);
  return out;
}

const NETWORK = triangleNetwork();

type Spec = (blob: (bytes: Uint8Array) => number) => KiwiValue;

function vector(
  guid: { sessionID: number; localID: number },
  parent: { sessionID: number; localID: number },
  position: string,
  name: string,
  points: number,
  network: boolean,
): Spec {
  return (blob) => ({
    guid,
    phase: "CREATED",
    parentIndex: { guid: parent, position },
    type: "VECTOR",
    name,
    size: { x: 24, y: 24 },
    transform: m(8, 8),
    fillPaints: [solid(0.1, 0.1, 0.1)],
    fillGeometry: [{ windingRule: "NONZERO", commandsBlob: blob(starPath(points, 24)) }],
    strokeGeometry: [{ windingRule: "NONZERO", commandsBlob: blob(starPath(points, 26)) }],
    ...(network
      ? { vectorData: { vectorNetworkBlob: blob(NETWORK), normalizedSize: { x: 24, y: 24 } } }
      : {}),
  });
}

/**
 * A vector's name tells what its geometry must import as: `Glyph net` a triangle network
 * (3 vertices), `Glyph <n>` an n-pointed star outline (2n vertices), from `fillGeometry` only.
 */
export function fakeVectorVertices(name: string): number | null {
  if (name === "Glyph net" || name.startsWith("Icon ")) return 3;
  const match = /^Glyph (\d+)$/.exec(name);
  return match ? Number(match[1]) * 2 : null;
}

function symbolSpecs(shape: LargeSceneShape): { specs: Spec[]; ids: string[] } {
  const specs: Spec[] = [];
  const ids: string[] = [];
  const session = 101;
  for (let k = 0; k < shape.symbols; k++) {
    const base = 1 + k * 4;
    const symbol = g(session, base);
    ids.push(key(symbol));
    specs.push(
      () => ({
        guid: symbol,
        phase: "CREATED",
        parentIndex: { guid: g(0, 1), position: fakePosition(k) },
        type: "SYMBOL",
        name: `Button ${k}`,
        size: { x: 40, y: 40 },
        transform: m(k * 60, -200),
        fillPaints: [solid(0.9, 0.9, 1)],
      }),
      vector(g(session, base + 1), symbol, fakePosition(0), `Icon ${k}`, 3 + (k % 5), true),
      () => ({
        guid: g(session, base + 2),
        phase: "CREATED",
        parentIndex: { guid: symbol, position: fakePosition(1) },
        type: "ROUNDED_RECTANGLE",
        name: "Bg",
        size: { x: 40, y: 40 },
        transform: m(0, 0),
        cornerRadius: 6,
        fillPaints: [solid(0.2, 0.4, 0.9)],
      }),
      () => ({
        guid: g(session, base + 3),
        phase: "CREATED",
        parentIndex: { guid: symbol, position: fakePosition(2) },
        type: "TEXT",
        name: "Label",
        size: { x: 30, y: 14 },
        transform: m(5, 13),
        fontSize: 10,
        fontName: { family: "Inter", style: "Regular", postscript: "" },
        textData: { characters: `B${k}` },
        fillPaints: [solid(0, 0, 0)],
      }),
    );
  }
  return { specs, ids };
}

function headSpecs(shape: LargeSceneShape): Spec[] {
  const specs: Spec[] = [
    () => ({ guid: DOC, phase: "CREATED", type: "DOCUMENT", name: "Document" }),
  ];
  for (let p = 1; p <= shape.pages; p++)
    specs.push(() => ({
      guid: g(0, p),
      phase: "CREATED",
      parentIndex: { guid: DOC, position: fakePosition(p) },
      type: "CANVAS",
      name: p === 1 ? "Components" : `Page ${p}`,
    }));
  specs.push(() => ({
    guid: g(0, shape.pages + 1),
    phase: "CREATED",
    parentIndex: { guid: DOC, position: "~~~" },
    type: "CANVAS",
    name: "Internal Only Canvas",
    internalOnly: true,
  }));
  return specs;
}

function internalSpecs(shape: LargeSceneShape): Spec[] {
  const canvas = g(0, shape.pages + 1);
  return [
    () => ({
      guid: BRAND_STYLE,
      phase: "CREATED",
      parentIndex: { guid: canvas, position: fakePosition(0) },
      type: "RECTANGLE",
      name: "Brand",
      styleType: "FILL",
      fillPaints: [solid(0.95, 0.95, 0.97)],
    }),
    () => ({
      guid: THEME,
      phase: "CREATED",
      parentIndex: { guid: canvas, position: fakePosition(1) },
      type: "VARIABLE_SET",
      name: "Theme",
      variableSetModes: [{ id: LIGHT_MODE, name: "Light", sortPosition: "!" }],
    }),
    () => ({
      guid: SURFACE,
      phase: "CREATED",
      parentIndex: { guid: canvas, position: fakePosition(2) },
      type: "VARIABLE",
      name: "surface",
      variableSetID: { guid: THEME },
      variableResolvedType: "COLOR",
      variableDataValues: {
        entries: [
          {
            modeID: LIGHT_MODE,
            variableData: { value: { colorValue: rgb(0.3, 0.6, 0.3) }, dataType: "COLOR" },
          },
        ],
      },
    }),
  ];
}

/** Screens on visible page `page` (1-based). */
function screensOn(shape: LargeSceneShape, page: number): number {
  return shape.screensByPage?.[page - 1] ?? shape.screensPerPage;
}

/** One page's screens, last screen first and children before their parents. */
function* screenSpecs(shape: LargeSceneShape, page: number, symbolIds: string[]): Generator<Spec> {
  const session = 100 + page + (page === 1 ? 1000 : 0);
  const canvas = g(0, page);
  const rows = shape.rowsPerScreen;
  const unit = 2 + rows * 6;
  const offset = page === 1 ? shape.symbols : 0;
  const screenGuid = (i: number) => g(session, 1 + i * unit);
  const symbol = (n: number) => {
    const [s, l] = symbolIds[n % symbolIds.length].split(":").map(Number);
    return g(s, l);
  };
  const screens = screensOn(shape, page);
  for (let i = screens - 1; i >= 0; i--) {
    const screen = screenGuid(i);
    const base = screen.localID;
    for (let j = rows - 1; j >= 0; j--) {
      const row = g(session, base + 2 + j * 6);
      const child = (n: number) => g(session, row.localID + 1 + n);
      yield () => ({
        guid: child(4),
        phase: "CREATED",
        parentIndex: { guid: row, position: fakePosition(4) },
        type: "ELLIPSE",
        name: "Dot",
        size: { x: 8, y: 8 },
        transform: m(300, 20),
        fillPaints: [
          {
            ...solid(0, 0, 0),
            colorVar: { value: { alias: { guid: SURFACE } }, dataType: "ALIAS" },
          },
        ],
      });
      yield () => ({
        guid: child(3),
        phase: "CREATED",
        parentIndex: { guid: row, position: fakePosition(3) },
        type: "INSTANCE",
        name: "Button",
        size: { x: 40, y: 40 },
        transform: m(250, 4),
        symbolData: { symbolID: symbol(i * rows + j) },
      });
      const points = 3 + ((i + j) % 5);
      const network = (i + j) % 2 === 0;
      yield vector(
        child(2),
        row,
        fakePosition(2),
        network ? "Glyph net" : `Glyph ${points}`,
        points,
        network,
      );
      yield () => ({
        guid: child(1),
        phase: "CREATED",
        parentIndex: { guid: row, position: fakePosition(1) },
        type: "TEXT",
        name: `Title ${page}.${i}.${j}`,
        size: { x: 160, y: 18 },
        transform: m(48, 15),
        fontSize: 14,
        fontName: { family: "Inter", style: "Regular", postscript: "" },
        textData: { characters: `Row ${j} of screen ${i}` },
        fillPaints: [solid(0, 0, 0)],
      });
      yield () => ({
        guid: child(0),
        phase: "CREATED",
        parentIndex: { guid: row, position: fakePosition(0) },
        type: "RECTANGLE",
        name: "Card",
        size: { x: 343, y: 48 },
        transform: m(0, 0),
        fillPaints: [solid(0.95, 0.95, 0.97)],
        styleIdForFill: { guid: BRAND_STYLE },
      });
      yield () => ({
        guid: row,
        phase: "CREATED",
        parentIndex: { guid: screen, position: fakePosition(j) },
        type: "FRAME",
        name: `Row ${j}`,
        size: { x: 343, y: 48 },
        transform: m(16, 16 + j * 56),
        fillPaints: [solid(1, 1, 1)],
      });
    }
    yield () => ({
      guid: g(session, base + 1),
      phase: "CREATED",
      parentIndex: { guid: screen, position: fakePosition(rows) },
      type: "RECTANGLE",
      name: "Next",
      size: { x: 120, y: 40 },
      transform: m(127, 740),
      fillPaints: [solid(0.2, 0.4, 0.9)],
      prototypeInteractions: [
        {
          event: { interactionType: "ON_CLICK" },
          actions: [
            {
              transitionNodeID: screenGuid((i + 1) % screens),
              transitionType: "DISSOLVE",
              transitionDuration: 0.3,
              connectionType: "INTERNAL_NODE",
              navigationType: "NAVIGATE",
            },
          ],
        },
      ],
    });
    yield () => ({
      guid: screen,
      phase: "CREATED",
      parentIndex: { guid: canvas, position: fakePosition(offset + i) },
      type: "FRAME",
      name: `Screen ${page}.${i}`,
      size: { x: 375, y: 812 },
      transform: m(i * 400, 0),
      fillPaints: [solid(1, 1, 1)],
      ...(i === 0 ? { prototypeStartingPoint: { name: `Flow ${page}`, position: "!" } } : {}),
    });
  }
}

/** Packs specs into NODE_CHANGES frames and appends them to `file` (`u32 length + bytes`). */
async function writeFrames(
  file: string,
  specs: Iterable<Spec>,
  shape: LargeSceneShape,
): Promise<number> {
  const schema = fakeLargeSchema();
  const handle = await open(file, "w");
  let raw = 0;
  let nodes: KiwiValue[] = [];
  let blobs: { bytes: Uint8Array }[] = [];
  const reset = () => {
    nodes = [];
    blobs = [{ bytes: Uint8Array.of(9, 9, 9) }];
  };
  const blob = (bytes: Uint8Array) => blobs.push({ bytes }) - 1;
  const flush = async () => {
    if (!nodes.length) return;
    const frame = encodeFrame(schema, {
      type: "NODE_CHANGES",
      sessionID: 0,
      nodeChanges: nodes,
      blobs,
    });
    raw += frame.length;
    const length = Buffer.alloc(4);
    length.writeUInt32LE(frame.length, 0);
    await handle.write(length);
    await handle.write(frame);
    reset();
  };
  reset();
  try {
    for (const spec of specs) {
      nodes.push(spec(blob));
      if (nodes.length >= shape.nodesPerFrame) await flush();
    }
    await flush();
  } finally {
    await handle.close();
  }
  return raw;
}

function cacheDir(shape: LargeSceneShape): string {
  const id = [
    shape.pages,
    shape.screensByPage ? `w${shape.screensByPage.join("_")}` : shape.screensPerPage,
    shape.rowsPerScreen,
    shape.symbols,
    shape.nodesPerFrame,
  ].join("-");
  return path.join(os.tmpdir(), `jagentdesk-fake-multiplayer-large-v${CACHE_VERSION}-${id}`);
}

/** The frames of every page on disk (generated once, then cached) and what they hold. */
export async function ensureLargeScene(
  shape: LargeSceneShape,
): Promise<{ dir: string; meta: LargeSceneMeta }> {
  const dir = cacheDir(shape);
  const metaFile = path.join(dir, "meta.json");
  if (existsSync(metaFile))
    return { dir, meta: JSON.parse(await readFile(metaFile, "utf8")) as LargeSceneMeta };
  const started = Date.now();
  const work = `${dir}.part-${process.pid}-${Date.now()}`;
  await mkdir(work, { recursive: true });
  const head = headSpecs(shape);
  const symbols = symbolSpecs(shape);
  const unit = 2 + shape.rowsPerScreen * 6;
  const pages: LargeSceneMeta["pages"] = [];
  let frameBytes = 0;
  frameBytes += await writeFrames(path.join(work, "head.frames"), head, shape);
  for (let p = 1; p <= shape.pages; p++) {
    const own = p === 1 ? symbols.specs : [];
    const shared = p === 1 ? [] : symbols.specs;
    const specs = function* () {
      yield* head;
      yield* shared;
      yield* own;
      yield* screenSpecs(shape, p, symbols.ids);
    };
    frameBytes += await writeFrames(path.join(work, `page-0_${p}.frames`), specs(), shape);
    pages.push({
      id: `0:${p}`,
      name: p === 1 ? "Components" : `Page ${p}`,
      nodes: screensOn(shape, p) * unit + own.length,
      internal: false,
    });
  }
  const internal = shape.pages + 1;
  frameBytes += await writeFrames(
    path.join(work, `page-0_${internal}.frames`),
    [...head, ...internalSpecs(shape)],
    shape,
  );
  pages.push({ id: `0:${internal}`, name: "Internal Only Canvas", nodes: 3, internal: true });
  let screens = 0;
  for (let p = 1; p <= shape.pages; p++) screens += screensOn(shape, p);
  const meta: LargeSceneMeta = {
    shape,
    pages,
    totalNodes: 1 + pages.length + pages.reduce((sum, page) => sum + page.nodes, 0),
    vectors: screens * shape.rowsPerScreen + shape.symbols,
    instances: screens * shape.rowsPerScreen,
    interactions: screens,
    symbolIds: symbols.ids,
    frameBytes,
    generateMs: Date.now() - started,
  };
  await writeFile(path.join(work, "meta.json"), JSON.stringify(meta, null, 2));
  try {
    await rename(work, dir);
  } catch {
    // Another process cached it first.
    await rm(work, { recursive: true, force: true });
  }
  return { dir, meta };
}

export interface FakeMultiplayerLarge {
  origin: string;
  /** A multiplayer URL as the sign-in window would capture it. */
  capturedUrl: string;
  meta: LargeSceneMeta;
  connections: number;
  /** The `scenegraph-queries-initial-nodes` value of each connection, in order. */
  initialNodes: string[];
  /** Page id → how many more connections for it break off halfway. */
  failures: Map<string, number>;
  /** Answer 403 to every upgrade. */
  reject: boolean;
  /** Most connections being served at once (upgrade to JOIN_END or break). */
  peakOpen: number;
  /** NodeChanges sent by clients (Save to Figma), one list per message; each is acknowledged. */
  received: KiwiValue[][];
  close(): Promise<void>;
  /** Other people on the file (spec A48.e1). */
  presence: FakePresence;
  /** The full upgrade URL of each connection, in order. */
  urls: string[];
  /**
   * Answer like figma.com did to the sign-in window (fcreal): JOIN_START with `access`,
   * `stableSessionID` and `fileVersion`, an empty NODE_CHANGES with the real envelope fields,
   * then the page, SCENE_GRAPH_REPLY, SIGNALs, JOIN_END and a CLIENT_BROADCAST.
   */
  realEnvelope: boolean;
  /**
   * Nodes the file doesn't have: a connection asking for one gets no NODE_CHANGES with nodes
   * (the same as a checkpoint reconnect, below).
   */
  absentNodes: Set<string>;
}

/**
 * A sync address as figma.com's loader builds it after downloading a checkpoint (`mpGlobal.url`
 * in the page's early script, read 2026-12-06): no `scenegraph-queries-initial-nodes`, plus
 * `previousLoadMode=full`, `reconnect-key`, `reconnect-sequence-number` and `initialFileVersion`.
 * Made-up values.
 */
export function fakeCheckpointUrl(origin: string, fileKey = "LargeFileKey0001"): string {
  return `${origin}/api/multiplayer/${fileKey}?role=editor&tracking_session_id=AAAAAAAAAAAAAAAA&version=283&recentReload=1&file-load-streaming-compression&use-incremental-for-editors=1&user-id=1000000000000000001&client_release=0000000000000000000000000000000000000000&previousLoadMode=full&reconnect-key=00000000-0000-4000-8000-000000000000&reconnect-sequence-number=4242&initialFileVersion=77`;
}

export async function startFakeMultiplayerLarge(
  input: { shape?: LargeSceneShape; port?: number } = {},
): Promise<FakeMultiplayerLarge> {
  const shape = input.shape ?? SMALL_SCENE;
  const { dir, meta } = await ensureLargeScene(shape);
  const schemaBytes = encodeSchema(fakeLargeSchema());
  const schema = fakeLargeSchema();
  const server = http.createServer((_req, res) => res.writeHead(404).end());
  const wss = new WebSocketServer({ noServer: true });
  let openNow = 0;
  const state: FakeMultiplayerLarge = {
    origin: "",
    capturedUrl: "",
    meta,
    connections: 0,
    initialNodes: [],
    failures: new Map(),
    reject: false,
    peakOpen: 0,
    received: [],
    presence: new FakePresence(),
    urls: [],
    realEnvelope: false,
    absentNodes: new Set(),
    close: async () => {
      state.presence.stop();
      for (const client of wss.clients) client.terminate();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
  const pageIds = new Set(meta.pages.map((page) => page.id));
  server.on("upgrade", (request, socket, head) => {
    // A client that gives up (cancel, sign-in refused elsewhere) resets its socket.
    socket.on("error", () => undefined);
    state.connections += 1;
    const cookieOk = (request.headers.cookie ?? "").includes(
      `${FAKE_LIVE_COOKIE.name}=${FAKE_LIVE_COOKIE.value}`,
    );
    if (state.reject || !cookieOk || !request.url?.startsWith("/api/multiplayer/")) {
      socket.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
      return;
    }
    state.urls.push(request.url);
    // A checkpoint reconnect asks for what changed since the snapshot, not for a page.
    const node = /[?&]reconnect-key=/.test(request.url)
      ? "checkpoint"
      : decodeURIComponent(
          /scenegraph-queries-initial-nodes=([^&]*)/.exec(request.url)?.[1] ?? "head",
        );
    state.initialNodes.push(node);
    const sessionID = 1000 + state.connections;
    wss.handleUpgrade(request, socket, head, (ws) => {
      ws.on("error", () => undefined);
      openNow += 1;
      state.peakOpen = Math.max(state.peakOpen, openNow);
      serve(ws, node, sessionID)
        .catch(() => ws.terminate())
        .finally(() => {
          openNow -= 1;
        });
    });
  });
  const send = (ws: WebSocket, data: Uint8Array) =>
    new Promise<void>((resolve, reject) =>
      ws.send(data, { binary: true }, (error) => {
        if (error) reject(error);
        else resolve();
      }),
    );
  async function serve(ws: WebSocket, node: string, sessionID: number) {
    ws.on("message", (data, isBinary) => {
      if (!isBinary) return;
      const message = decodeFrame(schema, new Uint8Array(data as Buffer));
      if (message.type !== "NODE_CHANGES") return;
      state.received.push(message.nodeChanges ?? []);
      void send(
        ws,
        encodeFrame(schema, {
          type: "NODE_CHANGES",
          sessionID,
          ackID: message.ackID,
          nodeChanges: message.nodeChanges,
        }),
      ).catch(() => undefined);
    });
    await send(ws, figWireFrame(schemaBytes));
    const real = state.realEnvelope;
    await send(
      ws,
      encodeFrame(
        schema,
        real
          ? {
              type: "JOIN_START",
              sessionID,
              stableSessionID: `stable-${sessionID}`,
              access: "edit",
              fileVersion: 77,
            }
          : { type: "JOIN_START", sessionID },
      ),
    );
    const envelope = {
      type: "NODE_CHANGES",
      sessionID,
      ackID: 0,
      blobBaseIndex: 0,
      reconnectSequenceNumber: 4243,
      nodeChangeOrder: "0",
      blobs: [],
      nodeChanges: [],
    };
    const signals = ["FILE_LOADED", "PRESENCE_READY"].map((signalName) =>
      encodeFrame(schema, { type: "SIGNAL", signalName, signalPayload: "{}" }),
    );
    if (node === "checkpoint" || state.absentNodes.has(node)) {
      // Changes since the snapshot (none here): no DOCUMENT, no pages.
      await send(ws, encodeFrame(schema, envelope));
      for (const signal of signals) await send(ws, signal);
      await send(ws, encodeFrame(schema, { type: "JOIN_END", sessionID }));
      return;
    }
    if (real) await send(ws, encodeFrame(schema, envelope));
    const file = pageIds.has(node)
      ? path.join(dir, `page-${node.replace(":", "_")}.frames`)
      : path.join(dir, "head.frames");
    const breaks = (state.failures.get(node) ?? 0) > 0;
    if (breaks) state.failures.set(node, (state.failures.get(node) ?? 0) - 1);
    let sent = 0;
    for await (const frame of readFrameFile(file)) {
      if (ws.readyState !== ws.OPEN) return;
      if (breaks && sent >= 1) {
        ws.terminate();
        return;
      }
      await send(ws, frame);
      sent += 1;
    }
    if (real) {
      const [sessionPart, localPart] = (pageIds.has(node) ? node : "0:0").split(":").map(Number);
      await send(
        ws,
        encodeFrame(schema, {
          type: "SCENE_GRAPH_REPLY",
          ackID: 0,
          sceneGraphQueries: [
            { startingNode: { sessionID: 0, localID: 0 }, depth: 1 },
            { startingNode: { sessionID: sessionPart, localID: localPart }, depth: 0 },
          ],
        }),
      );
      for (const signal of signals) await send(ws, signal);
    }
    await send(ws, encodeFrame(schema, { type: "JOIN_END", sessionID }));
    if (real) await send(ws, encodeFrame(schema, { type: "CLIENT_BROADCAST" }));
    state.presence.join(ws, schema);
  }
  await new Promise<void>((resolve) => server.listen(input.port ?? 0, "127.0.0.1", resolve));
  const bound = (server.address() as AddressInfo).port;
  state.origin = `ws://127.0.0.1:${bound}`;
  state.capturedUrl = `${state.origin}/api/multiplayer/LargeFileKey0001?role=editor&tracking_session_id=AAAAAAAAAAAAAAAA&version=151&recentReload=0&file-load-streaming-compression&scenegraph-queries-initial-nodes=0:1`;
  return state;
}

/** The captured URL asking for `node` (string edits, as the product keeps the query raw). */
export function fakeUrlFor(capturedUrl: string, node: string | null): string {
  if (node === null) return capturedUrl.replace(/&scenegraph-queries-initial-nodes=[^&]*/, "");
  return capturedUrl.replace(
    /scenegraph-queries-initial-nodes=[^&]*/,
    `scenegraph-queries-initial-nodes=${node}`,
  );
}
