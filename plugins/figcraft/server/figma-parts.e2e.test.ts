import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MemorySecretStore } from "../../../packages/server/src/server/database/secret-store.js";
import { FIGMA_WEB_URL_ENV } from "./figma/web-api.js";
import { LIVE_ORIGIN_ENV } from "./figma/live/sync-url.js";
import { guidKey } from "./figma/live/session.js";
import { FigcraftService } from "./service.js";
import { FigcraftSession } from "./session.js";
import { startFakeFigmaWeb, type FakeFigmaWeb } from "./test-support/fake-figma-web.js";
import { FAKE_LIVE_COOKIE } from "./test-support/fake-multiplayer.js";
import {
  SMALL_SCENE,
  startFakeMultiplayerLarge,
  type FakeMultiplayerLarge,
} from "./test-support/fake-multiplayer-large.js";
import { requireEngine } from "./test-support/release.js";

// Spec 48.2a "Trang quá nặng": a page over the part threshold is kept in parts by top-level frame.
// Against a LOCAL fake sync server (the large fake, small shape) with FigCraft's real engine: the
// grid lists each part, a part previews and opens on its own, an edit of a part is saved with its
// part, and Save to Figma sends it to the Figma node it came from. Never figma.com.

const FILE_KEY = "LargeFileKey0001";
let multiplayer: FakeMultiplayerLarge;
let web: FakeFigmaWeb;
let root: string;
let service: FigcraftService;
let working = "";
const pushes: unknown[] = [];

beforeAll(async () => {
  multiplayer = await startFakeMultiplayerLarge({ shape: SMALL_SCENE });
  web = await startFakeFigmaWeb({ cookie: FAKE_LIVE_COOKIE, files: { [FILE_KEY]: "Parts board" } });
  process.env[LIVE_ORIGIN_ENV] = multiplayer.origin;
  process.env[FIGMA_WEB_URL_ENV] = web.url;
  // One screen a part (a screen of the small shape is ~14 layers).
  process.env.JAGENTDESK_FIGCRAFT_PART_NODES = "20";
  root = await mkdtemp(path.join(os.tmpdir(), "figcraft-parts-"));
  requireEngine();
  service = new FigcraftService({
    rootDir: root,
    secrets: new MemorySecretStore(),
    logger: pino({ level: "silent" }),
    projects: () => ({ list: async () => [], forAgent: async () => null }),
    hostName: () => "test-host",
  });
  await service.start();
  const session = new FigcraftSession(
    service,
    (message) => pushes.push(message),
    pino({ level: "silent" }),
  );
  await session.handle({
    requestId: "r0",
    type: "figcraft.figma.live.sign_in.request",
    cookies: [FAKE_LIVE_COOKIE],
    multiplayerUrl: multiplayer.capturedUrl,
    userAgent: "TestAgent/1",
    acceptRisk: true,
  } as never);
}, 600_000);

afterAll(async () => {
  await service.stop();
  await multiplayer.close();
  await web.close();
  delete process.env[LIVE_ORIGIN_ENV];
  delete process.env[FIGMA_WEB_URL_ENV];
  delete process.env.JAGENTDESK_FIGCRAFT_PART_NODES;
  await rm(root, { recursive: true, force: true });
});

describe("pages too heavy to open whole (spec 48.2a)", () => {
  it("lists, previews, opens, saves and sends each part on its own", async () => {
    const [account] = service.accounts.list();
    const opened = await service.figma.open({ accountId: account.id, fileKey: FILE_KEY });
    working = opened.path;
    expect(opened.pageErrors).toEqual([]);
    const info = await service.inspect(working);
    const page7 = info.pages.filter((page) => page.name === "Page 7");
    expect(page7.map((page) => page.part)).toEqual([
      { n: 1, m: 2, frames: ["Screen 7.0"] },
      { n: 2, m: 2, frames: ["Screen 7.1"] },
    ]);
    const meta = JSON.parse(await readFile(path.join(path.dirname(working), "meta.json"), "utf8"));
    const entry = meta.pages[6];
    expect(entry.parts.map((part: { dir: string }) => part.dir)).toEqual([
      path.join("pages", "6", "parts", "1"),
      path.join("pages", "6", "parts", "2"),
    ]);
    const dir = path.dirname(working);
    const partDoc = (n: number) =>
      path.join(dir, "pages", "6", "parts", String(n), "Parts board.figcraft");

    // A part's preview makes that part's document only.
    const preview = await service.render({ path: working, page: "Page 7", part: 2, scale: 0.5 });
    expect(preview.empty).toBe(false);
    expect(existsSync(partDoc(2))).toBe(true);
    expect(existsSync(partDoc(1))).toBe(false);

    // Opening part 2 reads part 2's document, on Page 7, holding Screen 7.1 and not Screen 7.0.
    const read = await service.readFile(working, "Page 7", 2);
    expect(read).toMatchObject({ page: "Page 7", part: 2 });
    const [found0, found1] = (await service.engine.apply(partDoc(2), [
      { command: "node.find", params: { name: "Screen 7.0" } },
      { command: "node.find", params: { name: "Title 7.1.0" } },
    ])) as { ids: number[] }[];
    expect(found0.ids).toEqual([]);
    expect(found1.ids).toHaveLength(1);

    // Edit part 2 as the editor does, then Save to Figma: the change goes to Figma's node.
    await service.engine.apply(partDoc(2), [
      { command: "node.set", params: { ids: found1.ids, props: { characters: "Part two" } } },
    ]);
    await service.writeFile({
      path: working,
      page: "Page 7",
      part: 2,
      bytes: await readFile(partDoc(2)),
    });
    const saved = await service.figma.save(working, { force: false, onProgress: () => undefined });
    expect(saved).toMatchObject({ outcome: "saved", error: null });
    const changes = multiplayer.received.flat();
    const text = changes.find((change) => change.textData?.characters === "Part two");
    expect(text).toBeDefined();
    const tree = await readFile(
      path.join(dir, "pages", "6", "parts", "2", "figma-tree.jsonl"),
      "utf8",
    );
    expect(tree).toContain(JSON.stringify([guidKey(text?.guid), "Title 7.1.0", 0]));
    const after = JSON.parse(await readFile(path.join(dir, "meta.json"), "utf8"));
    expect(Object.keys(after.pageIdMaps)).toEqual(["6.2"]);
    expect(after.pages[6].parts[1].editedAt_ms ?? null).toBeNull();
  }, 300_000);
});
