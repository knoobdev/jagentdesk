import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MemorySecretStore } from "../../../packages/server/src/server/database/secret-store.js";
import { FigcraftService } from "./service.js";
import { fakeCodex, type FakeCodex } from "./test-support/fake-codex.js";
import { startFakeCodexRelease, type FakeCodexRelease } from "./test-support/fake-codex-release.js";
import {
  FAKE_FILE_KEY,
  FAKE_LARGE_FILE_KEY,
  FAKE_NO_ACCESS_FILE_KEY,
  FAKE_PROJECT_ID,
  FAKE_TEAM_ID,
  FAKE_TOKEN,
  startFakeFigma,
  type FakeFigma,
} from "./test-support/fake-figma.js";
import { linkInstalledRelease, silentLogger } from "./test-support/release.js";

// A48.3 / A48.3b with the real FigCraft CLI, a local Figma (REST + Remote MCP double) and a
// stand-in for Codex's native MCP client: Connect with a token → browse team/project/file → open
// → the working copy has Figma's pages → change a text, a fill and add a frame → Save to Figma
// sends those Plugin API operations in order, in batches, retries without re-applying, and
// asks before overwriting a newer Figma version. No real Figma, account or model is involved.

let figma: FakeFigma;
let codex: FakeCodex;
let codexRelease: FakeCodexRelease;
let root: string;
let service: FigcraftService;
let unavailable: FigcraftService;
let unavailableRoot: string;
const host = "test-host";

async function newService(
  dir: string,
  options: Partial<ConstructorParameters<typeof FigcraftService>[0]>,
) {
  await linkInstalledRelease(dir);
  const created = new FigcraftService({
    rootDir: dir,
    secrets: new MemorySecretStore(),
    logger: silentLogger,
    projects: () => ({ list: async () => [], forAgent: async () => null }),
    hostName: () => host,
    ...options,
  });
  await created.start();
  return created;
}

/** Edits the working copy the way the editor or an agent would: a FigCraft script, in place. */
async function edit(file: string, steps: unknown[]): Promise<void> {
  const binary = service.installer.binaryPath() as string;
  const script = path.join(root, `edit-${Date.now()}.json`);
  await writeFile(script, JSON.stringify(steps));
  execFileSync(binary, ["run", script, "--in", file, "--out", file, "--in-place"]);
}

beforeAll(async () => {
  // The Archive page of the large file cannot be loaded at all (A48.3f: per-page errors).
  figma = await startFakeFigma(0, { unloadablePage: true });
  process.env.JAGENTDESK_FIGCRAFT_FIGMA_API_URL = figma.url;
  codex = fakeCodex(figma.mcpUrl);
  root = await mkdtemp(path.join(os.tmpdir(), "figcraft-figma-"));
  codexRelease = await startFakeCodexRelease();
  // The plugin's pinned Codex comes from a local server; the fake client stands in for running it.
  service = await newService(root, {
    remote: codex.factory,
    codex: { baseUrl: codexRelease.baseUrl, assets: codexRelease.assets },
  });
  unavailableRoot = await mkdtemp(path.join(os.tmpdir(), "figcraft-nocodex-"));
  // A Codex download whose hash does not match: the transport cannot be prepared.
  const [key, asset] = Object.entries(codexRelease.assets)[0];
  unavailable = await newService(unavailableRoot, {
    remote: codex.factory,
    codex: {
      baseUrl: codexRelease.baseUrl,
      assets: { [key]: { ...asset, sha256: "0".repeat(64) } },
    },
  });
}, 600_000);

afterAll(async () => {
  await service.stop();
  await unavailable.stop();
  await figma.close();
  await codexRelease.close();
  delete process.env.JAGENTDESK_FIGCRAFT_FIGMA_API_URL;
  await rm(root, { recursive: true, force: true });
  await rm(unavailableRoot, { recursive: true, force: true });
});

describe("FigCraft with a Figma account", () => {
  let working = "";

  it("connects with a personal access token, confirmed with GET /v1/me, and keeps the token out of the account", async () => {
    await expect(service.accounts.connectToken("wrong-token")).rejects.toThrow(/rejected/);
    const account = await service.accounts.connectToken(FAKE_TOKEN);
    expect(account).toMatchObject({
      method: "token",
      handle: "Sample User",
      authState: "connected",
    });
    expect(JSON.stringify(service.accounts.list())).not.toContain(FAKE_TOKEN);
    const stored = await readFile(path.join(root, "figma", "accounts.json"), "utf8");
    expect(stored).not.toContain(FAKE_TOKEN);
  });

  it("browses team → project → file and opens the file with Figma's pages", async () => {
    const [account] = service.accounts.list();
    await service.figma.addTeam(
      account.id,
      `https://www.figma.com/files/team/${FAKE_TEAM_ID}/Sample`,
    );
    expect(await service.figma.browse({ accountId: account.id })).toEqual([
      expect.objectContaining({ id: FAKE_TEAM_ID, kind: "team", name: "Sample team" }),
    ]);
    expect(await service.figma.browse({ accountId: account.id, teamId: FAKE_TEAM_ID })).toEqual([
      expect.objectContaining({ id: FAKE_PROJECT_ID, kind: "project" }),
    ]);
    const files = await service.figma.browse({ accountId: account.id, projectId: FAKE_PROJECT_ID });
    expect(files).toEqual([
      expect.objectContaining({ id: FAKE_FILE_KEY, kind: "file", name: "Sample board" }),
      expect.objectContaining({ id: FAKE_LARGE_FILE_KEY, kind: "file" }),
      expect.objectContaining({ id: FAKE_NO_ACCESS_FILE_KEY, kind: "file", thumbnailUrl: null }),
    ]);
    expect(files[0].thumbnailUrl).toMatch(/\/thumbs\/FileKeySample01\.svg$/);
    const opened = await service.figma.open({
      accountId: account.id,
      fileKey: `https://www.figma.com/design/${FAKE_FILE_KEY}/Sample-board`,
    });
    working = opened.path;
    expect(path.basename(working)).toBe("Sample board.figcraft");
    const info = await service.inspect(working);
    expect(info.pages.map((page) => page.name)).toEqual(["Page one", "Page two"]);
    const listed = await service.listFiles({});
    expect(listed).toEqual([
      expect.objectContaining({
        path: working,
        source: "figma",
        groupLabel: "Sample team",
        figmaFileKey: FAKE_FILE_KEY,
      }),
    ]);
    const preview = await service.render({ path: working, scale: 1 });
    expect(preview.png.subarray(1, 4).toString()).toBe("PNG");
  });

  it("opens a file Figma refuses whole: depth=1, then page by page, a too-large page frame by frame (A48.3f)", async () => {
    const [account] = service.accounts.list();
    const before = figma.restCalls.length;
    const progress: string[] = [];
    const opened = await service.figma.open({
      accountId: account.id,
      fileKey: FAKE_LARGE_FILE_KEY,
      onProgress: (step) => progress.push(`${step.phase} ${step.page} ${step.done}/${step.total}`),
    });
    service.touched(); // the session does this after an open: the file list reloads
    const calls = figma.restCalls.slice(before);
    // Never the whole file: every file request is bounded (depth) or node-scoped.
    const fileCalls = calls.filter((call) =>
      call.startsWith(`GET /v1/files/${FAKE_LARGE_FILE_KEY}`),
    );
    expect(fileCalls[0]).toBe(`GET /v1/files/${FAKE_LARGE_FILE_KEY}?depth=1`);
    for (const call of fileCalls)
      expect(call.includes("depth=") || call.includes("/nodes?")).toBe(true);
    // "Screens" was refused whole, then fetched shallow and as groups of frames.
    expect(calls).toContain(`GET /v1/files/${FAKE_LARGE_FILE_KEY}/nodes?ids=20%3A0&depth=1`);
    expect(progress).toEqual([
      "loading Cover 0/4",
      "loading Screens 1/4",
      "loading Flows 2/4",
      "loading Archive 3/4",
      "loading  4/4",
      "converting  0/1",
    ]);
    // The page that cannot load is named; the other pages are there with every screen.
    expect(opened.pageErrors).toEqual([
      expect.objectContaining({
        pageId: "40:0",
        name: "Archive",
        error: expect.stringMatching(/Request too large/),
      }),
    ]);
    const info = await service.inspect(opened.path);
    expect(info.pages.map((entry) => entry.name)).toEqual(["Cover", "Screens", "Flows", "Archive"]);
    const source = JSON.parse(
      await readFile(path.join(path.dirname(opened.path), "source.json"), "utf8"),
    ) as {
      version: string;
      document: { children: { name: string; children: { name: string }[] }[] };
    };
    expect(source.version).toBe(figma.version);
    expect(source.document.children.map((entry) => entry.children.length)).toEqual([1, 10, 3, 0]);
    expect(source.document.children[1].children.map((entry) => entry.name)).toEqual([
      "Sign in",
      "Home",
      "Search",
      "Results",
      "Details",
      "Cart",
      "Checkout",
      "Receipt",
      "Profile",
      "Settings",
    ]);
    const preview = await service.render({ path: opened.path, page: "Screens", scale: 0.25 });
    expect(preview.png.subarray(1, 4).toString()).toBe("PNG");
  });

  it("opens the editor on a clicked page: a copy with that page current, the file unchanged", async () => {
    const copy = (await service.listFiles({})).find(
      (file) => file.figmaFileKey === FAKE_LARGE_FILE_KEY,
    ) as { path: string };
    const before = await readFile(copy.path);
    const read = await service.readFile(copy.path, "Flows");
    expect(Buffer.compare(read.bytes, before)).not.toBe(0);
    expect(Buffer.compare(await readFile(copy.path), before)).toBe(0);
    const out = path.join(root, "flows-copy.figcraft");
    await writeFile(out, read.bytes);
    const json = await service.cli.toJson(out);
    const flows = json.pages[2];
    expect(json.nodes[String(flows)]?.name).toBe("Flows");
    expect((json as unknown as { current_page: number }).current_page).toBe(flows);
    // The first page or an unknown name: the file as it is.
    expect(Buffer.compare((await service.readFile(copy.path, "Cover")).bytes, before)).toBe(0);
  });

  it("Cancel stops the import: no half-made file, and the earlier copy comes back (A48.3g)", async () => {
    const [account] = service.accounts.list();
    const listed = async () => (await service.listFiles({})).map((file) => file.path).sort();
    const before = await listed();
    const copy = before.find((file) => file.includes(FAKE_LARGE_FILE_KEY)) as string;
    const bytes = await readFile(copy);
    // Cancelled while loading pages.
    const loading = new AbortController();
    await expect(
      service.figma.open({
        accountId: account.id,
        fileKey: FAKE_LARGE_FILE_KEY,
        signal: loading.signal,
        onProgress: (step) => {
          if (step.page === "Screens") loading.abort();
        },
      }),
    ).rejects.toMatchObject({ code: "cancelled" });
    // Cancelled while rendering previews: the new copy is rolled back.
    await expect(
      service.figma.open({
        accountId: account.id,
        fileKey: FAKE_LARGE_FILE_KEY,
        afterImport: async () => {
          throw new Error("cancelled during previews");
        },
      }),
    ).rejects.toThrow(/previews/);
    expect(await listed()).toEqual(before);
    expect(Buffer.compare(await readFile(copy), bytes)).toBe(0);
    const staging = path.join(root, "figma", "files", ".staging");
    expect(existsSync(staging) ? await readdir(staging) : []).toEqual([]);
  });

  it("a file the account cannot open fails with forbidden (the app's readable message)", async () => {
    const [account] = service.accounts.list();
    await expect(
      service.figma.open({ accountId: account.id, fileKey: FAKE_NO_ACCESS_FILE_KEY }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("Allow saving to Figma: Not set up → Needs sign-in (Figma's URL) → Ready (codex)", async () => {
    expect((await service.remote.status()).state).toBe("not_set_up");
    const notReady = await service.figma.save(working, {
      force: false,
      onProgress: () => undefined,
    });
    expect(notReady.outcome).toBe("needs_sign_in");
    codex.signedIn = false;
    const begun = await service.remote.begin();
    expect(begun.status.state).toBe("needs_sign_in");
    expect(begun.authorizationUrl).toMatch(/^https:\/\/www\.figma\.com\//);
    codex.signedIn = true;
    expect(await service.remote.status()).toMatchObject({ state: "ready", client: "codex" });
    // The transport is the plugin's own pinned Codex, installed under its data dir.
    const install = service.codex.current();
    expect(install.state).toBe("ready");
    expect(
      (install as { binary: string }).binary.startsWith(path.join(root, "codex") + path.sep),
    ).toBe(true);
    // A connected account + a Ready connection put `figma` in MCP Manager's list for agents.
    expect(service.figmaMcpWanted()).toBe(true);
    expect(service.figmaMcp.tools().map((tool) => tool.name)).toEqual(["use_figma"]);
    expect(codex.methods).not.toContain("turn/start");
  });

  it("Save to Figma sends the text, fill and new frame as Plugin API operations, in order", async () => {
    // FigCraft ids of the import (ids follow the tree): Title = 4, Badge = 5, Page one = 2.
    await edit(working, [
      { command: "node.set", params: { ids: [4], props: { characters: "Hi there" } } },
      { command: "node.set", params: { ids: [5], props: { fill: "#ff0000" } } },
      {
        command: "node.create",
        params: {
          type: "frame",
          name: "New panel",
          parent: 2,
          x: 300,
          y: 0,
          width: 120,
          height: 80,
        },
      },
    ]);
    const progress: string[] = [];
    const result = await service.figma.save(working, {
      force: false,
      onProgress: (done, total) => progress.push(`${done}/${total}`),
    });
    expect(result).toMatchObject({
      outcome: "saved",
      batchesDone: 1,
      batchesTotal: 1,
      error: null,
    });
    expect(result.fileUrl).toBe(`https://www.figma.com/design/${FAKE_FILE_KEY}`);
    expect(progress).toEqual(["0/1", "1/1"]);
    expect(figma.mcpCalls).toHaveLength(1);
    const { code, fileKey } = figma.mcpCalls[0];
    expect(fileKey).toBe(FAKE_FILE_KEY);
    const title = code.indexOf('await node("1:3")');
    const badge = code.indexOf('await node("1:4")');
    const frame = code.indexOf("figma.createFrame()");
    expect(title).toBeGreaterThan(-1);
    expect(code).toContain('n.characters = "Hi there"');
    expect(badge).toBeGreaterThan(title);
    expect(code).toMatch(/n\.fills = \[\{"type":"SOLID","color":\{"r":1,"g":0,"b":0\}/);
    expect(frame).toBeGreaterThan(badge);
    expect(code).toContain('const p = await node("0:1");');
    expect(code).toContain('n.name = "New panel"');
    // No model turn: only native MCP methods reached the client.
    expect(codex.methods).not.toContain("turn/start");
    expect(codex.methods).toContain("mcpServer/tool/call");
  });

  it("asks before overwriting a newer Figma version, then saves anyway on request", async () => {
    figma.setVersion("500");
    await edit(working, [
      { command: "node.set", params: { ids: [4], props: { characters: "Changed again" } } },
    ]);
    const blocked = await service.figma.save(working, {
      force: false,
      onProgress: () => undefined,
    });
    expect(blocked.outcome).toBe("version_changed");
    expect(blocked.error).toBe("This file changed in Figma since you opened it.");
    expect(figma.mcpCalls).toHaveLength(1);
    const forced = await service.figma.save(working, { force: true, onProgress: () => undefined });
    expect(forced.outcome).toBe("saved");
    expect(figma.mcpCalls).toHaveLength(2);
    expect(figma.mcpCalls[1].code).toContain('n.characters = "Changed again"');
  });

  it("splits a large save into batches and retries only the batches not applied", async () => {
    const steps = Array.from({ length: 25 }, (_, index) => ({
      command: "node.create",
      params: {
        type: "rectangle",
        name: `Tile ${index + 1}`,
        parent: 2,
        x: index * 10,
        y: 300,
        width: 8,
        height: 8,
      },
    }));
    await edit(working, steps);
    const before = figma.mcpCalls.length;
    const failed = await service.figma.save(working, {
      force: false,
      onProgress: (done) => {
        if (done === 1) figma.failNextUse("Figma could not apply the change.");
      },
    });
    expect(failed).toMatchObject({ outcome: "failed", batchesDone: 1, batchesTotal: 2 });
    expect(failed.error).toContain("Figma could not apply the change.");
    expect(figma.mcpCalls.length).toBe(before + 1);
    const retried = await service.figma.save(working, {
      force: false,
      onProgress: () => undefined,
    });
    expect(retried).toMatchObject({ outcome: "saved", batchesDone: 2, batchesTotal: 2 });
    const sent = figma.mcpCalls.slice(before).map((call) => call.code);
    expect(sent).toHaveLength(2);
    const tiles = sent.join("\n").match(/n\.name = "Tile \d+"/g) ?? [];
    expect(tiles).toHaveLength(25);
    expect(new Set(tiles).size).toBe(25);
  });

  it("lists features Figma cannot take instead of dropping them", async () => {
    await edit(working, [
      {
        command: "node.set",
        params: {
          ids: [5],
          props: { fills: [{ type: "linearGradient", stops: ["#ff0000", "#0000ff"] }] },
        },
      },
    ]);
    const result = await service.figma.save(working, { force: false, onProgress: () => undefined });
    expect(result.notSaved).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          nodeId: "1:4",
          reason: expect.stringMatching(/paints are not saved/),
        }),
      ]),
    );
  });

  it("reads and adds Figma comments over REST", async () => {
    const added = await service.figma.addComment(working, "Looks good");
    expect(added.message).toBe("Looks good");
    const comments = await service.figma.comments(working);
    expect(comments.map((comment) => comment.message)).toEqual(["Looks good"]);
  });
});

describe("FigCraft when the Codex transport cannot be prepared", () => {
  it("says Unavailable with the reason and still saves the working copy (A48.3b)", async () => {
    const account = await unavailable.accounts.connectToken(FAKE_TOKEN);
    const opened = await unavailable.figma.open({ accountId: account.id, fileKey: FAKE_FILE_KEY });
    const begun = await unavailable.remote.begin();
    expect(begun.status.state).toBe("unavailable");
    const result = await unavailable.figma.save(opened.path, {
      force: false,
      onProgress: () => undefined,
    });
    expect(result.outcome).toBe("unavailable");
    expect(result.error).toMatch(/^Unavailable: .*does not match the pinned SHA-256/);
    expect(result.error).not.toContain("install Codex");
    const before = await unavailable.readFile(opened.path);
    const written = await unavailable.writeFile({
      path: opened.path,
      bytes: before.bytes,
      expectedMtime_ms: before.mtime_ms,
    });
    expect(written.mtime_ms).toBeGreaterThan(0);
  });
});
