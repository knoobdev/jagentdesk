import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { FigcraftFigmaPresence } from "@jagentdesk/protocol/figcraft/rpc-schemas";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { encodeFrame } from "./live/wire.js";
import { PresenceBoard, readPresenceEntry, readPresenceFrame } from "./live/presence.js";
import { FigmaPresenceHub, initials, PRESENCE_MIN_INTERVAL_MS } from "./presence-hub.js";
import { fakeMultiplayerSchema } from "../test-support/fake-multiplayer-schema.js";
import {
  FAKE_LIVE_COOKIE,
  fakeScene,
  startFakeMultiplayer,
  type FakeMultiplayer,
} from "../test-support/fake-multiplayer.js";

// Spec 48.2e / A48.e1: who is viewing a Figma file, from the presence messages of its sync channel,
// against a LOCAL fake sync server with two other people on two pages. Never figma.com.

let multiplayer: FakeMultiplayer;
let dir: string;
let tree: string;

function hub(refused: string[] = []) {
  return new FigmaPresenceHub({
    target: async () => ({
      accountId: "fga_test",
      fileKey: "FileKeySample01",
      pages: [
        { id: "0:1", name: "Page one", treeFile: tree },
        { id: "0:2", name: "Page two", treeFile: tree },
      ],
      wholeTree: null,
    }),
    connection: async () => ({
      url: multiplayer.capturedUrl,
      credentials: {
        cookie: `${FAKE_LIVE_COOKIE.name}=${FAKE_LIVE_COOKIE.value}`,
        userAgent: "test",
      },
    }),
    refused: async (accountId) => {
      refused.push(accountId);
    },
  });
}

const listening = (count: number) => () =>
  multiplayer.presence.listening === count ? true : undefined;
const withViewers = (updates: FigcraftFigmaPresence[], count: number) => () =>
  updates.find((update) => update.viewers.length === count);
const lastHas = (updates: FigcraftFigmaPresence[], count: number) => () =>
  updates.at(-1)?.viewers.length === count ? true : undefined;
const cursorAt = (updates: FigcraftFigmaPresence[], id: string, x: number) => () =>
  updates.at(-1)?.viewers.find((viewer) => viewer.id === id)?.cursor?.x === x ? true : undefined;

async function until<T>(read: () => T | undefined, timeoutMs = 5000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const value = read();
    if (value !== undefined) return value;
    if (Date.now() - start > timeoutMs) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

beforeAll(async () => {
  multiplayer = await startFakeMultiplayer();
  dir = await mkdtemp(path.join(os.tmpdir(), "figcraft-presence-"));
  tree = path.join(dir, "figma-tree.jsonl");
  const lines = [
    ["1:3", "Title", 0],
    ["1:4", "Badge", 0],
    ["1:2", "Card", 2],
    ["0:1", "Page one", 1],
    ["2:1", "Empty frame", 0],
    ["0:2", "Page two", 1],
    ["0:0", "Document", 2],
  ];
  await writeFile(tree, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
});

afterAll(async () => {
  multiplayer.presence.stop();
  await multiplayer.close();
  await rm(dir, { recursive: true, force: true });
});

describe("presence entries", () => {
  it("reads several spellings of a viewer's page, viewport, cursor and selection", () => {
    const read = readPresenceEntry({
      sessionId: 9,
      userName: "Hana",
      color: { r: 1, g: 0.5, b: 0, a: 1 },
      currentPage: "0:2",
      viewport: { left: 10, top: 20, right: 110, bottom: 220 },
      cursor: { position: { x: 5, y: 6 } },
      selectedNodes: [{ sessionID: 1, localID: 4 }, "bad"],
    });
    expect(read).toEqual({
      sessionId: 9,
      left: false,
      update: {
        name: "Hana",
        color: "#ff8000",
        pageId: "0:2",
        viewport: { x: 10, y: 20, width: 100, height: 200 },
        cursor: { x: 5, y: 6 },
        selection: ["1:4"],
      },
    });
    expect(readPresenceEntry({ sessionID: 9, connected: false })).toEqual({
      sessionId: 9,
      left: true,
    });
    expect(readPresenceEntry({ name: "no session" })).toBeNull();
  });

  it("reads a viewer in the shape figma.com's own schema sends (fcreal, made-up values)", () => {
    // UserChange as the real sync channel declared it: `viewport.canvasSpaceBounds` {x, y, w, h},
    // `mouse` {cursor: MouseCursor enum, canvasSpaceLocation, canvasGuid}.
    const read = readPresenceEntry({
      sessionID: 41,
      stableSessionID: "s",
      connected: true,
      name: "Ana Lee",
      color: { r: 0, g: 0.5, b: 1, a: 1 },
      imageURL: "",
      deviceName: "desktop",
      userID: "1",
      canWrite: true,
      connectedAtTimeS: 1,
      viewport: {
        canvasSpaceBounds: { x: -10, y: 20, w: 300, h: 200 },
        pixelPreview: false,
        pixelDensity: 2,
        canvasGuid: { sessionID: 12, localID: 3 },
      },
      mouse: {
        cursor: "DEFAULT",
        canvasSpaceLocation: { x: 40, y: 50 },
        canvasGuid: { sessionID: 12, localID: 3 },
      },
      selection: [],
    });
    expect(read).toEqual({
      sessionId: 41,
      left: false,
      update: {
        name: "Ana Lee",
        color: "#0080ff",
        pageId: "12:3",
        viewport: { x: -10, y: 20, width: 300, height: 200 },
        cursor: { x: 40, y: 50 },
        selection: [],
      },
    });
  });

  it("decodes only presence frames: the scenegraph and large frames are skipped unread", () => {
    const schema = fakeMultiplayerSchema();
    const scene = encodeFrame(schema, { type: "NODE_CHANGES", nodeChanges: fakeScene() });
    expect(readPresenceFrame(schema, scene)).toBeNull();
    const big = new Uint8Array(512 * 1024);
    expect(readPresenceFrame(schema, big)).toBeNull();
    const users = encodeFrame(schema, {
      type: "USER_CHANGES",
      userChanges: [{ sessionID: 3, name: "Ada" }],
    });
    expect(readPresenceFrame(schema, users)?.userChanges?.[0]?.name).toBe("Ada");
  });

  it("never lists our own session", () => {
    const board = new PresenceBoard();
    board.apply({ type: "JOIN_START", sessionID: 7 });
    board.apply({
      type: "USER_CHANGES",
      userChanges: [
        { sessionID: 7, name: "Me" },
        { sessionID: 8, name: "Other" },
      ],
    });
    expect(board.list().map((viewer) => viewer.name)).toEqual(["Other"]);
  });

  it("makes initials, never pictures", () => {
    expect(initials("Ada Lovelace")).toBe("AL");
    expect(initials("ben")).toBe("B");
    expect(initials("")).toBe("?");
  });
});

describe("watching a file (A48.e1)", () => {
  it("lists two people on two pages with page names and selections as layer paths", async () => {
    const updates: FigcraftFigmaPresence[] = [];
    const presence = hub();
    const stop = await presence.watch("/copy/Sample board.figcraft", (update) =>
      updates.push(update),
    );
    await until(() => (multiplayer.presence.listening > 0 ? true : undefined));
    multiplayer.presence.script({ pages: ["0:1", "0:2"], selectA: ["1:4"] });
    const both = await until(withViewers(updates, 2));
    expect(both.state).toBe("live");
    const ada = both.viewers.find((viewer) => viewer.name === "Ada Lovelace");
    const ben = both.viewers.find((viewer) => viewer.name === "Ben Okafor");
    expect(ada).toMatchObject({
      initials: "AL",
      color: expect.stringMatching(/^#e[56]474d$/),
      pageId: "0:1",
      pageName: "Page one",
      viewport: { x: 0, y: 0, width: 1200, height: 800 },
      cursor: { x: 120, y: 90 },
      selectionPaths: [
        [
          ["Card", 0],
          ["Badge", 0],
        ],
      ],
    });
    expect(ben).toMatchObject({ pageName: "Page two", selectionPaths: [] });
    // Someone leaving goes from the list.
    multiplayer.presence.leave(502);
    await until(lastHas(updates, 1));
    stop();
    await until(listening(0));
    expect(presence.watching).toBe(0);
  });

  it("coalesces a burst of moves to at most 20 updates a second and is quiet when idle", async () => {
    const updates: FigcraftFigmaPresence[] = [];
    const presence = hub();
    const stop = await presence.watch("/copy/Sample board.figcraft", (update) =>
      updates.push(update),
    );
    await until(withViewers(updates, 1));
    const before = updates.length;
    const start = Date.now();
    for (let i = 0; i < 200; i++) multiplayer.presence.move(501, { cursor: { x: i, y: i } });
    await until(cursorAt(updates, "501", 199));
    const elapsed = Date.now() - start;
    const sent = updates.length - before;
    expect(sent).toBeLessThanOrEqual(Math.ceil(elapsed / PRESENCE_MIN_INTERVAL_MS) + 2);
    expect(sent).toBeLessThan(200);
    // Nothing changes: nothing is sent.
    const settled = updates.length;
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(updates.length).toBe(settled);
    stop();
    await until(listening(0));
  });

  it("shares one connection between watchers of the same file", async () => {
    await until(listening(0));
    const presence = hub();
    const connectionsBefore = multiplayer.connections;
    const stopA = await presence.watch("/copy/Sample board.figcraft", () => undefined);
    const stopB = await presence.watch("/copy/Sample board.figcraft", () => undefined);
    await until(listening(1));
    expect(multiplayer.connections - connectionsBefore).toBe(1);
    stopA();
    expect(presence.watching).toBe(1);
    stopB();
    expect(presence.watching).toBe(0);
  });

  it("stops and forgets the sign-in when Figma refuses it", async () => {
    const refused: string[] = [];
    const updates: FigcraftFigmaPresence[] = [];
    multiplayer.mode = "reject";
    try {
      const stop = await hub(refused).watch("/copy/x.figcraft", (update) => updates.push(update));
      await until(() => (refused.length > 0 ? true : undefined));
      await until(() => (updates.at(-1)?.state === "sign_in_again" ? true : undefined));
      stop();
    } finally {
      multiplayer.mode = "normal";
    }
    expect(refused).toEqual(["fga_test"]);
  });
});
