import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MemorySecretStore } from "../../../packages/server/src/server/database/secret-store.js";
import { FIGMA_WEB_URL_ENV } from "./figma/web-api.js";
import { LIVE_ORIGIN_ENV } from "./figma/live/sync-url.js";
import { FigcraftService } from "./service.js";
import { FigcraftSession } from "./session.js";
import {
  FAKE_WEB_PROJECT,
  FAKE_WEB_TEAM,
  FAKE_WEB_USER,
  startFakeFigmaWeb,
  type FakeFigmaWeb,
} from "./test-support/fake-figma-web.js";
import {
  FAKE_LIVE_COOKIE,
  FAKE_LIVE_SESSION_ID,
  startFakeMultiplayer,
  type FakeMultiplayer,
} from "./test-support/fake-multiplayer.js";
import { linkInstalledRelease } from "./test-support/release.js";

// ADR-0089 / A48.3: a Figma account is a "Sign in to Figma" (web session + sync channel), against
// a LOCAL fake sync server and a local fake of figma.com's web endpoints, with the real FigCraft
// CLI. The first sign-in needs the risk answer; the cookie never shows in responses, files or
// logs; browse and comments go through the web session; open streams the pages over the sync
// channel; Save to Figma sends Kiwi NodeChanges; a refused sign-in asks to sign in again; token,
// OAuth and Codex requests of older apps get a clear answer; token/OAuth accounts saved by
// v0.12.11–12 come back as rows that need a new sign-in. Never figma.com.

const FILE_KEY = "FileKeySample01";

let multiplayer: FakeMultiplayer;
let web: FakeFigmaWeb;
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

const session = () =>
  new FigcraftSession(service, (message) => pushes.push(message), pino({ level: "silent" }));

async function rpc(rpcSession: FigcraftSession, message: Record<string, unknown>) {
  const before = pushes.length;
  await rpcSession.handle({ requestId: `r${before}`, ...message } as never);
  return pushes.at(-1) as { type: string; payload: Record<string, unknown> };
}

beforeAll(async () => {
  multiplayer = await startFakeMultiplayer();
  web = await startFakeFigmaWeb({
    cookie: FAKE_LIVE_COOKIE,
    files: { [FILE_KEY]: "Sample board" },
  });
  process.env[LIVE_ORIGIN_ENV] = multiplayer.origin;
  process.env[FIGMA_WEB_URL_ENV] = web.url;
  root = await mkdtemp(path.join(os.tmpdir(), "figcraft-figma-"));
  await linkInstalledRelease(root);
  // An account v0.12.12 saved with a personal access token, to be migrated.
  await mkdir(path.join(root, "figma"), { recursive: true });
  await writeFile(
    path.join(root, "figma", "accounts.json"),
    JSON.stringify({
      version: 1,
      accounts: [
        {
          id: "fga_legacy",
          method: "token",
          figmaUserId: "42",
          handle: "Old token user",
          email: null,
          authState: "connected",
          teams: [],
          lastError: null,
          createdAt_ms: 1,
        },
      ],
    }),
  );
  await secrets.set("figcraft/figma/fga_legacy/token", "old-personal-token");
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
  });
  await service.start();
}, 600_000);

afterAll(async () => {
  await service.stop();
  await multiplayer.close();
  await web.close();
  delete process.env[LIVE_ORIGIN_ENV];
  delete process.env[FIGMA_WEB_URL_ENV];
  await rm(root, { recursive: true, force: true });
});

describe("Figma by sign-in only (ADR-0089)", () => {
  it("keeps a v0.12.12 token account as a row that needs a new sign-in, without its token", async () => {
    expect(service.accounts.get("fga_legacy")).toMatchObject({
      method: "figma_web",
      authState: "sign_in_again",
      handle: "Old token user",
    });
    expect(await secrets.get("figcraft/figma/fga_legacy/token")).toBeNull();
    await service.accounts.remove("fga_legacy");
  });

  it("answers token, OAuth, Codex and Live-switch requests with a sign-in sentence", async () => {
    const rpcSession = session();
    for (const type of [
      "figcraft.figma.accounts.connect.request",
      "figcraft.figma.write_access.begin.request",
      "figcraft.figma.live.set_enabled.request",
    ]) {
      const reply = await rpc(rpcSession, {
        type,
        method: "token",
        token: "x",
        accountId: "a",
        enabled: true,
      });
      expect(reply.payload).toMatchObject({ errorCode: "unsupported" });
      expect(String(reply.payload.error)).toMatch(/^Sign in to Figma/);
    }
  });

  it("needs the risk answer on the first sign-in, then stores the session only on the daemon", async () => {
    const rpcSession = session();
    const signIn = {
      type: "figcraft.figma.live.sign_in.request",
      cookies: [FAKE_LIVE_COOKIE, { name: "other", value: "x" }],
      multiplayerUrl: multiplayer.capturedUrl,
      userAgent: "TestAgent/1",
    };
    const refused = await rpc(rpcSession, signIn);
    expect(refused.payload.errorCode).toBe("risk_not_accepted");
    const signedIn = await rpc(rpcSession, { ...signIn, acceptRisk: true });
    const account = signedIn.payload.account as { id: string; handle: string; email: string };
    expect(account).toMatchObject({
      method: "figma_web",
      authState: "connected",
      handle: FAKE_WEB_USER.handle,
      email: FAKE_WEB_USER.email,
    });
    accountId = account.id;
    // A second sign-in of the same Figma user signs the same account in again, no risk dialog.
    const again = await rpc(rpcSession, signIn);
    expect((again.payload.account as { id: string }).id).toBe(accountId);
    expect(service.accounts.list()).toHaveLength(1);
    const listed = await rpc(rpcSession, { type: "figcraft.figma.accounts.list.request" });
    const everything = JSON.stringify([signedIn, listed, pushes]);
    expect(everything).not.toContain(FAKE_LIVE_COOKIE.value);
    expect(everything).not.toContain("/api/multiplayer/");
    expect(await readFile(path.join(root, "figma", "accounts.json"), "utf8")).not.toContain(
      FAKE_LIVE_COOKIE.value,
    );
    expect(await secrets.get(`figcraft/figma/${accountId}/live`)).toContain(FAKE_LIVE_COOKIE.value);
  });

  it("browses team → project → file with the web session", async () => {
    await service.figma.addTeam(
      accountId,
      `https://www.figma.com/files/team/${FAKE_WEB_TEAM.id}/x`,
    );
    expect(await service.figma.browse({ accountId })).toEqual([
      expect.objectContaining({ id: FAKE_WEB_TEAM.id, kind: "team", name: FAKE_WEB_TEAM.name }),
    ]);
    expect(await service.figma.browse({ accountId, teamId: FAKE_WEB_TEAM.id })).toEqual([
      expect.objectContaining({ id: FAKE_WEB_PROJECT.id, kind: "project" }),
    ]);
    expect(await service.figma.browse({ accountId, projectId: FAKE_WEB_PROJECT.id })).toEqual([
      expect.objectContaining({ id: FILE_KEY, kind: "file", name: "Sample board" }),
    ]);
  });

  it("opens every page over the sync channel, with progress", async () => {
    const progress: string[] = [];
    const opened = await service.figma.open({
      accountId,
      fileKey: `https://www.figma.com/design/${FILE_KEY}/Sample-board`,
      onProgress: (step) => progress.push(step.phase),
    });
    working = opened.path;
    expect(path.basename(working)).toBe("Sample board.figcraft");
    expect(opened.pageErrors).toEqual([]);
    expect(multiplayer.lastCookie).toContain(`${FAKE_LIVE_COOKIE.name}=${FAKE_LIVE_COOKIE.value}`);
    expect(progress).toContain("loading");
    expect(progress.at(-1)).toBe("converting");
    const info = await service.inspect(working);
    expect(info.pages.map((page) => page.name)).toEqual(["Page one", "Page two"]);
    expect(info.pages.every((page) => page.nodes > 0)).toBe(true);
    const meta = JSON.parse(await readFile(path.join(path.dirname(working), "meta.json"), "utf8"));
    expect(meta).toMatchObject({ via: "live", baseline: "pending", idMap: {} });
  });

  it("lists comments through the web session; adding one is not offered", async () => {
    expect(await service.figma.comments(working)).toEqual([
      expect.objectContaining({ id: "c1", author: FAKE_WEB_USER.handle, nodeId: "1:2" }),
    ]);
    await expect(service.figma.addComment()).rejects.toMatchObject({ code: "unsupported" });
  });

  it("Save to Figma builds the baseline once and sends the changes as Kiwi NodeChanges", async () => {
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
    expect(saved).toMatchObject({ outcome: "saved", batchesDone: 1, batchesTotal: 1, error: null });
    expect(progress).toEqual(["0/1", "1/1"]);
    const [changes] = multiplayer.received;
    const at = (sessionID: number, localID: number) =>
      changes.findIndex(
        (change: { guid: { sessionID: number; localID: number } }) =>
          change.guid.sessionID === sessionID && change.guid.localID === localID,
      );
    const title = at(1, 3);
    const badge = at(1, 4);
    const frame = changes.findIndex((change: { phase?: string }) => change.phase === "CREATED");
    expect(changes[title].textData).toEqual({ characters: "Hi there" });
    expect(changes[badge].fillPaints[0]).toMatchObject({ color: { r: 1, g: 0, b: 0, a: 1 } });
    expect(changes[frame]).toMatchObject({
      type: "FRAME",
      name: "New panel",
      guid: { sessionID: FAKE_LIVE_SESSION_ID },
      parentIndex: { guid: { sessionID: 0, localID: 1 } },
    });
    const meta = JSON.parse(await readFile(path.join(path.dirname(working), "meta.json"), "utf8"));
    expect(meta.baseline).toBe("ready");
    expect(Object.values(meta.idMap)).toEqual(expect.arrayContaining(["1:2", "1:3", "1:4"]));
    const baseline = JSON.parse(
      await readFile(path.join(path.dirname(working), "baseline.json"), "utf8"),
    );
    expect(baseline.format).toBe("figcraft-baseline-compact-1");
  });

  it("asks before overwriting a file that changed in Figma", async () => {
    web.setVersion(FILE_KEY, "777");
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

  it("a refused sign-in asks to sign in again and forgets the session", async () => {
    multiplayer.mode = "reject";
    await expect(service.figma.open({ accountId, fileKey: FILE_KEY })).rejects.toMatchObject({
      code: "sign_in_again",
    });
    expect(service.accounts.get(accountId).authState).toBe("sign_in_again");
    expect(await secrets.get(`figcraft/figma/${accountId}/live`)).toBeNull();
    // The copy opened before stays.
    expect((await service.inspect(working)).pages).toHaveLength(2);
    expect(logLines.join("\n")).not.toContain(FAKE_LIVE_COOKIE.value);
    multiplayer.mode = "normal";
  });
});
