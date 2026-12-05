import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FigcraftInstaller } from "../../installer.js";
import { FAKE_LIVE_COOKIE } from "../../test-support/fake-multiplayer.js";
import {
  ensureLargeScene,
  fakeUrlFor,
  fakeVectorVertices,
  SMALL_SCENE,
  startFakeMultiplayerLarge,
  type FakeMultiplayerLarge,
} from "../../test-support/fake-multiplayer-large.js";
import { fakeLargeSchema } from "../../test-support/fake-multiplayer-large-schema.js";
import { linkInstalledRelease } from "../../test-support/release.js";
import { FigmaError } from "../errors.js";
import { decodeMessage, decodeSchema, encodeSchema, type KiwiValue } from "./kiwi.js";
import { downloadScene, type SceneDownloadProgress } from "./scene-download.js";
import { mergeFrames } from "./scene-merge.js";
import { guidKey, LiveSyncError } from "./session.js";
import { figWireFrame, inflate } from "./wire.js";

// ADR-0089 scene download against a LOCAL fake multiplayer server that loads pages lazily (one
// connection per page, frames with their own blobs, shared components repeated on every page),
// then the real pinned figcraft-cli: every page arrives, nodes keep their count, vectors keep
// their outlines and networks, instances stay instances of components on another page, and
// prototype links survive. Never figma.com.

let fake: FakeMultiplayerLarge;
let root: string;
let cli: string;
const credentials = {
  cookie: `${FAKE_LIVE_COOKIE.name}=${FAKE_LIVE_COOKIE.value}`,
  userAgent: "test",
};

async function download(extra: Partial<Parameters<typeof downloadScene>[0]> = {}) {
  const dir = await mkdtemp(path.join(root, "scene-"));
  return downloadScene({
    urlFor: (node) => fakeUrlFor(fake.capturedUrl, node),
    credentials,
    origin: "https://www.figma.com",
    dir,
    timeoutMs: 10_000,
    ...extra,
  });
}

function figcraft(args: string[]): string {
  return execFileSync(cli, ["--no-system-fonts", ...args], {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
}

/** Runs a script against `file`; one parsed result per step. */
async function run(file: string, steps: unknown[]): Promise<KiwiValue[]> {
  const script = path.join(root, `script-${Date.now()}-${Math.random()}.json`);
  await writeFile(script, JSON.stringify(steps));
  return figcraft(["run", script, "--in", file])
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
    .map((line) => {
      expect(line.ok, JSON.stringify(line)).toBe(true);
      return line.result;
    });
}

/** The schema and decoded message of a `.fig` canvas. */
async function readCanvas(file: string) {
  const bytes = new Uint8Array(await readFile(file));
  expect(new TextDecoder().decode(bytes.subarray(0, 8))).toBe("fig-kiwi");
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  expect(view.getUint32(8, true)).toBe(101);
  const schemaLength = view.getUint32(12, true);
  const schemaChunk = bytes.subarray(16, 16 + schemaLength);
  const messageLength = view.getUint32(16 + schemaLength, true);
  const messageChunk = bytes.subarray(20 + schemaLength, 20 + schemaLength + messageLength);
  expect(20 + schemaLength + messageLength).toBe(bytes.length);
  const schema = decodeSchema(inflate(schemaChunk, 16 << 20));
  const raw = inflate(messageChunk, 512 << 20);
  return { schema, raw, message: decodeMessage(schema, "Message", raw) };
}

/** Star outline points of a geometry blob (`1` move, `2` line, `0` close). */
function outlinePoints(blob: Uint8Array): number {
  let points = 0;
  for (let i = 0; i < blob.length; ) {
    const command = blob[i];
    i += command === 0 ? 1 : 9;
    if (command !== 0) points += 1;
  }
  return points;
}

beforeAll(async () => {
  fake = await startFakeMultiplayerLarge({ shape: SMALL_SCENE });
  root = await mkdtemp(path.join(os.tmpdir(), "figcraft-scene-"));
  await linkInstalledRelease(root);
  const installer = new FigcraftInstaller({ rootDir: root });
  expect(await installer.loadInstalled()).toBe(true);
  cli = installer.binaryPath() as string;
}, 300_000);

afterAll(async () => {
  await fake?.close();
  if (root) await rm(root, { recursive: true, force: true });
});

describe("scene download over the sync channel", () => {
  it("loads every page on its own connection and merges one .fig FigCraft opens whole", async () => {
    const meta = fake.meta;
    const before = fake.initialNodes.length;
    const progress: SceneDownloadProgress[] = [];
    const result = await download({ onProgress: (p) => progress.push(p) });

    // One connection lists the pages (and is page 1), then one per other page, at most 4 open.
    const asked = fake.initialNodes.slice(before);
    expect(asked[0]).toBe("0:1");
    expect([...asked].sort()).toEqual(meta.pages.map((page) => page.id).sort());
    expect(fake.peakOpen).toBeLessThanOrEqual(4);
    expect(progress.at(-1)).toMatchObject({ done: meta.pages.length, total: meta.pages.length });

    expect(result.pageErrors).toEqual([]);
    expect(result.pages.map((page) => [page.id, page.name, page.nodes])).toEqual(
      meta.pages.map((page) => [page.id, page.name, page.nodes]),
    );
    expect(result.pages.every((page) => page.bytes > 0)).toBe(true);
    expect(result.nodes).toBe(meta.totalNodes);
    expect(result.sessionID).toBeGreaterThan(1000);
    const left = await readdir(path.dirname(result.figPath));
    expect(left.sort()).toEqual(["figma-tree.jsonl", "scene.fig"]);

    // The message: every node once, every blob index resolving to the right bytes.
    const { message, raw } = await readCanvas(result.figPath);
    expect(raw.length).toBe(result.messageBytes);
    // Stored, not compressed: FigCraft sizes its value and layer budgets from the file's bytes.
    expect((await readFile(result.figPath)).length).toBeGreaterThan(result.messageBytes);
    expect(message.type).toBe("NODE_CHANGES");
    const nodes: KiwiValue[] = message.nodeChanges;
    expect(nodes.length).toBe(meta.totalNodes);
    expect(new Set(nodes.map((node) => guidKey(node.guid))).size).toBe(meta.totalNodes);
    const blobs: Uint8Array[] = message.blobs.map((blob: KiwiValue) => blob.bytes);
    const named = new Set<number>();
    for (const node of nodes) {
      if (node.type !== "VECTOR") continue;
      const want = fakeVectorVertices(node.name);
      expect(want, node.name).not.toBeNull();
      const fill = node.fillGeometry[0].commandsBlob;
      const stroke = node.strokeGeometry[0].commandsBlob;
      named.add(fill).add(stroke);
      expect(outlinePoints(blobs[fill])).toBe(outlinePoints(blobs[stroke]));
      if (node.vectorData) {
        named.add(node.vectorData.vectorNetworkBlob);
        expect(blobs[node.vectorData.vectorNetworkBlob].length).toBeGreaterThan(12);
      } else expect(outlinePoints(blobs[fill])).toBe(want);
    }
    // Blobs no kept node names (each frame's first) are left out.
    expect(named.size).toBe(blobs.length);
    expect(nodes.filter((node) => node.type === "VECTOR").length).toBe(meta.vectors);
    expect(nodes.filter((node) => node.type === "INSTANCE").length).toBe(meta.instances);
    expect(nodes.filter((node) => node.prototypeInteractions).length).toBe(meta.interactions);

    // figma-tree.jsonl: post-order, siblings by position, the DOCUMENT last.
    const lines = (await readFile(result.treePath, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as [string, string, number]);
    expect(lines.length).toBe(meta.totalNodes);
    expect(lines.at(-1)).toEqual(["0:0", "Document", meta.pages.length]);
    const stack: { id: string; name: string; children: string[] }[] = [];
    for (const [id, name, count] of lines) {
      const children = stack.splice(stack.length - count, count).map((child) => child.name);
      stack.push({ id, name, children });
      if (id === "102:3")
        expect(children).toEqual(["Card", "Title 2.0.0", "Glyph net", "Button", "Dot"]);
    }
    expect(stack.length).toBe(1);
    expect(stack[0].children).toEqual(meta.pages.map((page) => page.name));

    // FigCraft: 20 pages (the internal one holds the style and the variable), every layer.
    const converted = path.join(path.dirname(result.figPath), "scene.figcraft");
    figcraft(["convert", result.figPath, converted]);
    const info = JSON.parse(figcraft(["info", "--json", converted]));
    expect(info.notes).toEqual([]);
    expect(info.styles).toBe(1);
    expect(info.variables).toBe(1);
    const visible = meta.pages.filter((page) => !page.internal);
    expect(info.pages.map((page: KiwiValue) => page.name)).toEqual(visible.map((p) => p.name));
    // An instance's layers come from its component (3 each).
    const instancesPerPage = SMALL_SCENE.screensPerPage * SMALL_SCENE.rowsPerScreen;
    expect(info.pages.map((page: KiwiValue) => page.nodes)).toEqual(
      visible.map((page) => page.nodes + instancesPerPage * 3),
    );

    // Vectors keep their geometry, instances point at page 1's components, links survive.
    for (const index of [0, 1, 19]) {
      const [, vectors, instances, links, components] = await run(converted, [
        { command: "page.select", params: { index } },
        { command: "node.find", params: { type: "vector", limit: 1000 } },
        { command: "node.find", params: { type: "instance", limit: 1000 } },
        { command: "node.find", params: { name: "Next", limit: 1000 } },
        { command: "node.find", params: { type: "frame", limit: 1000 } },
      ]);
      const ids = [...vectors.ids, ...instances.ids, ...links.ids];
      const got = await run(
        converted,
        ids.map((id: number) => ({ command: "node.get", params: { id } })),
      );
      const vectorNodes = got.slice(0, vectors.ids.length);
      const instanceNodes = got.slice(
        vectors.ids.length,
        vectors.ids.length + instances.ids.length,
      );
      const linkNodes = got.slice(vectors.ids.length + instances.ids.length);
      expect(vectorNodes.length).toBeGreaterThan(0);
      for (const node of vectorNodes)
        expect(node.vertices, node.name).toBe(fakeVectorVertices(node.name));
      expect(instanceNodes.length).toBe(instancesPerPage);
      for (const node of instanceNodes) {
        expect(node.type).toBe("INSTANCE");
        expect(node.mainComponentName).toMatch(/^Button \d+$/);
      }
      expect(linkNodes.length).toBe(SMALL_SCENE.screensPerPage);
      const screens = new Set(components.ids);
      for (const node of linkNodes) {
        expect(node.interactions[0].trigger.type).toBe("onClick");
        expect(node.interactions[0].actions[0].type).toBe("navigate");
        expect(screens.has(node.interactions[0].actions[0].dest)).toBe(true);
      }
    }
  }, 120_000);

  it("tries a broken page once more and reports one that keeps failing by name", async () => {
    const before = fake.initialNodes.length;
    fake.failures.set("0:5", 1);
    fake.failures.set("0:7", 2);
    const result = await download();
    const asked = fake.initialNodes.slice(before);
    expect(asked.filter((node) => node === "0:5").length).toBe(2);
    expect(asked.filter((node) => node === "0:7").length).toBe(2);
    expect(result.pageErrors).toEqual([
      expect.objectContaining({ pageId: "0:7", name: "Page 7", errorCode: "unavailable" }),
    ]);
    const lost = fake.meta.pages.find((page) => page.id === "0:7")?.nodes ?? 0;
    expect(result.nodes).toBe(fake.meta.totalNodes - lost);
    expect(result.pages.find((page) => page.id === "0:5")?.nodes).toBe(
      fake.meta.pages.find((page) => page.id === "0:5")?.nodes,
    );
  }, 60_000);

  it("stops everything with sign_in_again when Figma refuses the cookie", async () => {
    const refused = download({ credentials: { cookie: "other=1", userAgent: "test" } });
    await expect(refused).rejects.toMatchObject({ name: "LiveSyncError", kind: "sign_in_again" });
    // Refused after the page list: every page stops, nothing is retried.
    const before = fake.initialNodes.length;
    const midway = download({
      onProgress: () => {
        fake.reject = true;
      },
    });
    await expect(midway).rejects.toBeInstanceOf(LiveSyncError);
    await expect(midway).rejects.toMatchObject({ kind: "sign_in_again" });
    fake.reject = false;
    expect(fake.initialNodes.length - before).toBe(1);
  }, 60_000);

  it("cancels every connection and leaves no frames behind", async () => {
    const controller = new AbortController();
    const dir = await mkdtemp(path.join(root, "cancel-"));
    const cancelled = downloadScene({
      urlFor: (node) => fakeUrlFor(fake.capturedUrl, node),
      credentials,
      dir,
      signal: controller.signal,
      onProgress: (p) => {
        if (p.done >= 3) controller.abort();
      },
    });
    await expect(cancelled).rejects.toMatchObject({ name: "FigmaError", code: "cancelled" });
    expect(await readdir(dir)).toEqual([]);
  }, 60_000);

  it("refuses a scene over FigCraft 0.19's limits before writing it, naming the size", async () => {
    const { dir, meta } = await ensureLargeScene(SMALL_SCENE);
    const schemaBytes = encodeSchema(fakeLargeSchema());
    const input = {
      schemaChunk: figWireFrame(schemaBytes).subarray(12),
      schemaBytes,
      frameFiles: meta.pages.map((page) =>
        path.join(dir, `page-${page.id.replace(":", "_")}.frames`),
      ),
      figPath: path.join(root, "limit.fig"),
      treePath: path.join(root, "limit.jsonl"),
      sessionID: 1,
    };
    const bytes = mergeFrames({ ...input, maxMessageBytes: 4096 });
    await expect(bytes).rejects.toBeInstanceOf(FigmaError);
    await expect(bytes).rejects.toMatchObject({
      code: "too_large",
      message: expect.stringMatching(/scene is [\d.]+ MiB uncompressed .* at most 0\.0 MiB/),
    });
    const values = mergeFrames({ ...input, maxValues: 1000 });
    await expect(values).rejects.toMatchObject({
      code: "too_large",
      message: expect.stringMatching(/holds [\d,]+ values; FigCraft 0\.19 opens at most 1,000/),
    });
    expect(existsSync(input.figPath)).toBe(false);
    // Within the limits the same frames merge, and the value count is what FigCraft counts.
    const merged = await mergeFrames(input);
    expect(merged.nodes).toBe(meta.totalNodes);
    expect(merged.values).toBeGreaterThan(merged.nodes * 10);
  }, 60_000);
});
