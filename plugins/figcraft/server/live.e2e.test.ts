import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MemorySecretStore } from "../../../packages/server/src/server/database/secret-store.js";
import { LIVE_ORIGIN_ENV, RETRY_AFTER_MS } from "./figma/live/live-sync.js";
import { FigcraftService } from "./service.js";
import { FigcraftSession } from "./session.js";
import {
  FAKE_FILE_KEY,
  FAKE_TOKEN,
  startFakeFigma,
  type FakeFigma,
} from "./test-support/fake-figma.js";
import {
  FAKE_LIVE_COOKIE,
  FAKE_LIVE_SESSION_ID,
  startFakeMultiplayer,
  type FakeMultiplayer,
} from "./test-support/fake-multiplayer.js";
import { linkInstalledRelease } from "./test-support/release.js";

// A48.3d: Live sync against a LOCAL fake multiplayer server (Kiwi schema in the first frame,
// NodeChanges recorded) with the real FigCraft CLI. Off by default; on only through the risk
// answer; Save to Figma sends Kiwi-encoded NodeChanges (no Codex); the cookie never shows in
// logs, the app's responses or files; the fake closing its connections falls back to the
// official path with "Live sync is unavailable: …" and no retry storm. Never figma.com.

let figma: FakeFigma;
let multiplayer: FakeMultiplayer;
let root: string;
let service: FigcraftService;
let accountId = "";
let working = "";
const logLines: string[] = [];
const secrets = new MemorySecretStore();
const pushes: unknown[] = [];

async function edit(file: string, steps: unknown[]): Promise<void> {
  const script = path.join(root, `edit-${Date.now()}-${Math.random()}.json`);
  await writeFile(script, JSON.stringify(steps));
  execFileSync(service.installer.binaryPath() as string, [
    "run",
    script,
    "--in",
    file,
    "--out",
    file,
    "--in-place",
  ]);
}

async function rpc(session: FigcraftSession, message: Record<string, unknown>) {
  const before = pushes.length;
  await session.handle({ requestId: `r${before}`, ...message } as never);
  return pushes.at(-1) as { type: string; payload: Record<string, unknown> };
}

beforeAll(async () => {
  figma = await startFakeFigma();
  multiplayer = await startFakeMultiplayer();
  process.env.JAGENTDESK_FIGCRAFT_FIGMA_API_URL = figma.url;
  process.env[LIVE_ORIGIN_ENV] = multiplayer.origin;
  root = await mkdtemp(path.join(os.tmpdir(), "figcraft-live-"));
  await linkInstalledRelease(root);
  const logger = pino(
    { level: "trace" },
    new Writable({
      write(chunk, _encoding, callback) {
        logLines.push(String(chunk));
        callback();
      },
    }),
  );
  service = new FigcraftService({
    rootDir: root,
    secrets,
    logger,
    projects: () => ({ list: async () => [], forAgent: async () => null }),
    hostName: () => "test-host",
    // Saving to Figma is never allowed here (no Codex transport set up), so a save that reaches
    // Figma proves Live sync carried it.
  });
  await service.start();
  accountId = (await service.accounts.connectToken(FAKE_TOKEN)).id;
}, 600_000);

afterAll(async () => {
  await service.stop();
  await multiplayer.close();
  await figma.close();
  delete process.env.JAGENTDESK_FIGCRAFT_FIGMA_API_URL;
  delete process.env[LIVE_ORIGIN_ENV];
  await rm(root, { recursive: true, force: true });
});

describe("Live sync like the Figma app (unofficial)", () => {
  const session = () =>
    new FigcraftSession(service, (message) => pushes.push(message), pino({ level: "silent" }));

  it("is off by default and turns on only with the risk accepted", async () => {
    expect(service.accounts.get(accountId).liveSync).toBe("off");
    const rpcSession = session();
    const refused = await rpc(rpcSession, {
      type: "figcraft.figma.live.set_enabled.request",
      accountId,
      enabled: true,
    });
    expect(refused.payload.errorCode).toBe("invalid_input");
    expect(service.accounts.get(accountId).liveSync).toBe("off");
    const accepted = await rpc(rpcSession, {
      type: "figcraft.figma.live.set_enabled.request",
      accountId,
      enabled: true,
      acceptRisk: true,
    });
    // Never signed in: "not signed in", not "sign in again" (A48.3f).
    expect((accepted.payload.account as { liveSync: string }).liveSync).toBe("not_signed_in");
    expect(service.live.usable(accountId)).toBe(false);
  });

  it("stores the desktop sign-in only on the daemon: no cookie in responses, files or logs", async () => {
    const rpcSession = session();
    const signedIn = await rpc(rpcSession, {
      type: "figcraft.figma.live.sign_in.request",
      accountId,
      cookies: [FAKE_LIVE_COOKIE, { name: "other", value: "x" }],
      multiplayerUrl: multiplayer.capturedUrl,
      userAgent: "TestAgent/1",
    });
    expect((signedIn.payload.account as { liveSync: string }).liveSync).toBe("on");
    const listed = await rpc(rpcSession, { type: "figcraft.figma.accounts.list.request" });
    const everything = JSON.stringify([signedIn, listed, pushes]);
    expect(everything).not.toContain(FAKE_LIVE_COOKIE.value);
    expect(everything).not.toContain("/api/multiplayer/");
    expect(await readFile(path.join(root, "figma", "accounts.json"), "utf8")).not.toContain(
      FAKE_LIVE_COOKIE.value,
    );
    expect(await secrets.get(`figcraft/figma/${accountId}/live`)).toContain(FAKE_LIVE_COOKIE.value);
  });

  it("opens the file through the multiplayer scenegraph", async () => {
    const before = multiplayer.connections;
    const opened = await service.figma.open({ accountId, fileKey: FAKE_FILE_KEY });
    expect(opened.notice).toBeNull();
    working = opened.path;
    expect(multiplayer.connections).toBe(before + 1);
    expect(multiplayer.lastCookie).toContain(`${FAKE_LIVE_COOKIE.name}=${FAKE_LIVE_COOKIE.value}`);
    // Only the light REST call for name and version: the content came over Live sync.
    expect(
      figma.restCalls.filter((call) => call.startsWith(`GET /v1/files/${FAKE_FILE_KEY}`)),
    ).toEqual([`GET /v1/files/${FAKE_FILE_KEY}?depth=1`]);
    const info = await service.inspect(working);
    expect(info.pages.map((page) => page.name)).toEqual(["Page one", "Page two"]);
    const meta = JSON.parse(await readFile(path.join(path.dirname(working), "meta.json"), "utf8"));
    expect(meta.via).toBe("live");
    expect(Object.values(meta.idMap)).toEqual(expect.arrayContaining(["1:2", "1:3", "1:4", "2:1"]));
  });

  it("Save to Figma sends the text, fill and new frame as Kiwi NodeChanges, without Codex", async () => {
    // FigCraft ids of the import follow the tree: Card 3, Title 4, Badge 5; Page one is 2.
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
    const saved = await service.figma.save(working, {
      force: false,
      onProgress: (done, total) => progress.push(`${done}/${total}`),
    });
    expect(saved).toMatchObject({
      outcome: "saved",
      batchesDone: 1,
      batchesTotal: 1,
      error: null,
      notice: null,
    });
    expect(progress).toEqual(["0/1", "1/1"]);
    expect(figma.mcpCalls).toEqual([]);
    expect(multiplayer.received).toHaveLength(1);
    const [changes] = multiplayer.received;
    const title = changes.findIndex(
      (change: { guid: { sessionID: number; localID: number } }) =>
        change.guid.sessionID === 1 && change.guid.localID === 3,
    );
    const badge = changes.findIndex(
      (change: { guid: { sessionID: number; localID: number } }) =>
        change.guid.sessionID === 1 && change.guid.localID === 4,
    );
    const frame = changes.findIndex((change: { phase?: string }) => change.phase === "CREATED");
    expect(title).toBeGreaterThan(-1);
    expect(changes[title].textData).toEqual({ characters: "Hi there" });
    expect(badge).toBeGreaterThan(title);
    expect(changes[badge].fillPaints[0]).toMatchObject({
      type: "SOLID",
      color: { r: 1, g: 0, b: 0, a: 1 },
    });
    expect(frame).toBeGreaterThan(badge);
    expect(changes[frame]).toMatchObject({
      type: "FRAME",
      name: "New panel",
      guid: { sessionID: FAKE_LIVE_SESSION_ID },
      parentIndex: { guid: { sessionID: 0, localID: 1 } },
      size: { x: 120, y: 80 },
    });
    const meta = JSON.parse(await readFile(path.join(path.dirname(working), "meta.json"), "utf8"));
    expect(Object.values(meta.idMap)).toContain(
      `${FAKE_LIVE_SESSION_ID}:${changes[frame].guid.localID}`,
    );
  });

  it("asks before overwriting a newer Figma version, as on the official path", async () => {
    figma.setVersion("777");
    await edit(working, [
      { command: "node.set", params: { ids: [4], props: { characters: "Again" } } },
    ]);
    const blocked = await service.figma.save(working, {
      force: false,
      onProgress: () => undefined,
    });
    expect(blocked.outcome).toBe("version_changed");
    const forced = await service.figma.save(working, { force: true, onProgress: () => undefined });
    expect(forced.outcome).toBe("saved");
    expect(multiplayer.received.at(-1)?.[0].textData).toEqual({ characters: "Again" });
  });

  it("falls back to the official path with a notice when the server closes, and does not retry", async () => {
    multiplayer.mode = "close";
    await edit(working, [
      { command: "node.set", params: { ids: [3], props: { name: "Card renamed" } } },
    ]);
    const before = multiplayer.connections;
    const first = await service.figma.save(working, { force: true, onProgress: () => undefined });
    expect(first.outcome).toBe("needs_sign_in");
    expect(first.notice).toMatch(/^Live sync is unavailable: Figma closed the sync connection/);
    expect(first.error).toBe("Allow saving to Figma first (Settings → FigCraft).");
    expect(multiplayer.connections).toBe(before + 1);
    expect(service.accounts.get(accountId)).toMatchObject({ liveSync: "unavailable" });
    // The account waits RETRY_AFTER_MS: the next save and open do not touch Live sync.
    const second = await service.figma.save(working, { force: true, onProgress: () => undefined });
    expect(second.outcome).toBe("needs_sign_in");
    expect(multiplayer.connections).toBe(before + 1);
    expect(RETRY_AFTER_MS).toBe(600_000);
    const logs = logLines.join("\n");
    expect(logs).not.toContain(FAKE_LIVE_COOKIE.value);
  });

  it("a refused cookie asks to sign in again", async () => {
    multiplayer.mode = "reject";
    await service.live.setEnabled(accountId, false, false);
    await service.live.setEnabled(accountId, true, true);
    await service.live.signIn(accountId, {
      cookies: [FAKE_LIVE_COOKIE],
      multiplayerUrl: multiplayer.capturedUrl,
      userAgent: "TestAgent/1",
    });
    const opened = await service.figma.open({ accountId, fileKey: FAKE_FILE_KEY });
    expect(opened.notice).toMatch(/Sign in to Figma again\.$/);
    expect(service.accounts.get(accountId).liveSync).toBe("sign_in_again");
    expect(await secrets.get(`figcraft/figma/${accountId}/live`)).toBeNull();
    // The REST path opened the file.
    expect((await service.inspect(opened.path)).pages.map((page) => page.name)).toEqual([
      "Page one",
      "Page two",
    ]);
  });
});
