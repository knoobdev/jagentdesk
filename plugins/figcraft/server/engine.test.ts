import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MemorySecretStore } from "../../../packages/server/src/server/database/secret-store.js";
import { FigcraftEngine } from "./engine.js";
import { FigcraftService } from "./service.js";
import { requireEngine, silentLogger } from "./test-support/release.js";

// FigCraft's engine in the daemon process (ADR-0088 §2) with the real `@jagentdesk/figcraft-native`:
// a design is created, edited the way an agent's script edits it, previewed page by page from
// the open document, saved, exported as .fig and opened again, with no child process. Open
// documents are bounded (the oldest idle one closes) and close when idle.

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

let root: string;
let service: FigcraftService;

function figcraftChildren(): string[] {
  return execFileSync("ps", ["-A", "-o", "ppid=,comm="])
    .toString()
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith(`${process.pid} `) && line.includes("figcraft"));
}

beforeAll(async () => {
  requireEngine();
  root = await mkdtemp(path.join(os.tmpdir(), "figcraft-engine-"));
  service = new FigcraftService({
    rootDir: path.join(root, "data"),
    secrets: new MemorySecretStore(),
    logger: silentLogger,
    projects: () => ({ list: async () => [], forAgent: async () => null }),
    hostName: () => "test-host",
    webDir: null,
  });
  await service.start();
});

afterAll(async () => {
  await service.stop();
  await rm(root, { recursive: true, force: true });
});

describe("FigCraft engine in the daemon", () => {
  it("creates, edits, previews, saves and exports a design without a child process", async () => {
    expect(service.status().state).toBe("ready");
    const file = await service.createFile({ name: "Engine design" });
    await service.engine.apply(file.path, [
      { command: "page.add", params: { name: "Second" } },
      {
        command: "node.create",
        params: { type: "frame", name: "Hero", x: 0, y: 0, width: 320, height: 200 },
      },
    ]);
    const info = await service.inspect(file.path);
    expect(info.pages.map((page) => page.name)).toEqual(expect.arrayContaining(["Second"]));

    const tiles: { name: string; bytes: number }[] = [];
    const left = await service.engine.renderPages(
      file.path,
      info.pages.map((page, index) => ({ index, name: page.name })),
      0.5,
      (page, png) => {
        tiles.push({ name: page.name, bytes: png.length });
      },
    );
    expect(left).toEqual([]);
    expect(tiles).toHaveLength(info.pages.length);
    // The page with the frame has a picture; the empty one says so with no bytes.
    expect(tiles.some((tile) => tile.bytes > 0)).toBe(true);
    expect(tiles.some((tile) => tile.bytes === 0)).toBe(true);

    const preview = await service.render({ path: file.path, page: "Second", scale: 0.5 });
    expect(preview.empty).toBe(false);
    expect(preview.png.subarray(0, 4).equals(PNG)).toBe(true);

    const fig = await service.export(file.path, "fig");
    expect(fig.name).toBe("Engine design.fig");
    const figPath = path.join(root, fig.name);
    await writeFile(figPath, fig.bytes);
    const reopened = await service.engine.info(figPath);
    expect(reopened.pages.map((page) => page.name)).toEqual(info.pages.map((page) => page.name));

    expect(figcraftChildren()).toEqual([]);
  }, 60_000);

  it("imports .fig bytes into a .figcraft design that opens again", async () => {
    const source = await service.createFile({ name: "Source" });
    await service.engine.apply(source.path, [
      { command: "node.create", params: { type: "rectangle", name: "Box", width: 40, height: 40 } },
    ]);
    const fig = await service.export(source.path, "fig");
    const imported = await service.importFile({ name: "From Figma.fig", bytes: fig.bytes });
    expect(path.extname(imported.path)).toBe(".figcraft");
    service.engine.release(imported.path);
    const tree = await service.engine.toJson(imported.path);
    expect(Object.values(tree.nodes).map((node) => node.name)).toContain("Box");
  }, 60_000);

  it("re-reads a design that changed on disk", async () => {
    const file = await service.createFile({ name: "Changing" });
    expect((await service.inspect(file.path)).pages).toHaveLength(1);
    // Another engine document (an agent, the editor's Save) writes the file.
    const other = new FigcraftEngine({
      tmpRoot: path.join(root, "other-tmp"),
      fontStoreDir: path.join(root, "other-fonts"),
    });
    await other.apply(file.path, [{ command: "page.add", params: { name: "Added elsewhere" } }]);
    other.closeAll();
    expect((await service.inspect(file.path)).pages.map((page) => page.name)).toContain(
      "Added elsewhere",
    );
  }, 60_000);

  it("keeps a bounded number of documents open and closes idle ones", async () => {
    const engine = new FigcraftEngine({
      tmpRoot: path.join(root, "lru-tmp"),
      fontStoreDir: path.join(root, "lru-fonts"),
      maxOpenDocs: 2,
      idleCloseMs: 300,
    });
    const dir = path.join(root, "lru");
    await mkdir(dir, { recursive: true });
    const files = ["a", "b", "c"].map((name) => path.join(dir, `${name}.figcraft`));
    for (const file of files) await engine.createEmpty(file);
    expect(engine.openPaths()).toEqual(files.slice(1));
    await engine.info(files[0]);
    expect(engine.openPaths()).toHaveLength(2);
    expect(engine.openPaths()).toContain(files[0]);
    await expect.poll(() => engine.openPaths().length, { timeout: 5_000 }).toBe(0);
  }, 60_000);

  it("serves only the bundled editor files the manifest lists", async () => {
    const web = path.join(root, "web");
    await mkdir(path.join(web, "threaded"), { recursive: true });
    await writeFile(path.join(web, "threaded", "figcraft-web.js"), "export {};");
    await writeFile(path.join(web, "secret.txt"), "no");
    await writeFile(
      path.join(web, "manifest.json"),
      JSON.stringify({
        version: "0.19.0+jad.1",
        builds: { threaded: { files: [{ name: "figcraft-web.js", size: 10, sha256: "x" }] } },
      }),
    );
    const withWeb = new FigcraftService({
      rootDir: path.join(root, "data-web"),
      secrets: new MemorySecretStore(),
      logger: silentLogger,
      projects: () => ({ list: async () => [], forAgent: async () => null }),
      hostName: () => "test-host",
      webDir: web,
    });
    const status = withWeb.status();
    expect(status.version).toBe("0.19.0+jad.1");
    expect(status.webFiles.map((file) => file.name)).toEqual(["threaded/figcraft-web.js"]);
    const asset = await withWeb.webAsset({ name: "threaded/figcraft-web.js" });
    expect(asset.bytes.toString()).toBe("export {};");
    await expect(withWeb.webAsset({ name: "../web/secret.txt" })).rejects.toThrow(/no/);
    await expect(withWeb.webAsset({ name: "secret.txt" })).rejects.toThrow(/no/);
    // Without a bundled build the editor is unavailable; nothing is fetched.
    expect(service.status().webFiles).toEqual([]);
    await expect(service.webAsset({ name: "threaded/figcraft-web.js" })).rejects.toThrow(
      /no FigCraft editor/,
    );
  });

  it("writes a design atomically and keeps its bytes", async () => {
    const file = await service.createFile({ name: "Atomic" });
    const before = await readFile(file.path);
    const written = await service.writeFile({ path: file.path, bytes: before });
    expect(written.mtime_ms).toBe((await stat(file.path)).mtimeMs);
  });
});
