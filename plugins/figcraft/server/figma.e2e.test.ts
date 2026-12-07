import { existsSync } from "node:fs";
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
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
  FAKE_WEB_SUBFOLDER,
  FAKE_WEB_TEAM,
  FAKE_WEB_TEAM_2,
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
import { requireEngine } from "./test-support/release.js";

// ADR-0089 / A48.3: a Figma account is a "Sign in to Figma" (web session + sync channel), against
// a LOCAL fake sync server and a local fake of figma.com's web endpoints, with FigCraft's real
// engine. The first sign-in needs the risk answer; the cookie never shows in responses, files or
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

/** Edits a page the way the editor does: the page's document, changed and saved with its page. */
async function edit(file: string, steps: unknown[], page = "Page one"): Promise<void> {
  const paged = await service.figma.pagedCopy(file);
  if (!paged) throw new Error("not a paged copy");
  const doc = await service.figma.pageDocument(paged, page);
  await service.engine.apply(doc.path, steps);
  await service.writeFile({ path: file, page, bytes: await readFile(doc.path) });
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
  requireEngine();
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

interface PresencePush {
  type: string;
  payload: { viewers: { name: string; pageName: string | null }[] };
}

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

  it("browses every team of the account → folders → sub-folders and files (spec 48.2d)", async () => {
    // No team link pasted: the account's teams come from its web session, all of them (session
    // state lists only one, like figma.com).
    expect(await service.figma.browse({ accountId })).toEqual([
      expect.objectContaining({ id: FAKE_WEB_TEAM.id, kind: "team", name: FAKE_WEB_TEAM.name }),
      expect.objectContaining({ id: FAKE_WEB_TEAM_2.id, kind: "team", name: FAKE_WEB_TEAM_2.name }),
    ]);
    // A team's top-level folders only; the sub-folder shows inside its folder, before the files.
    expect(await service.figma.browse({ accountId, teamId: FAKE_WEB_TEAM.id })).toEqual([
      expect.objectContaining({ id: FAKE_WEB_PROJECT.id, kind: "project" }),
    ]);
    expect(await service.figma.browse({ accountId, projectId: FAKE_WEB_PROJECT.id })).toEqual([
      expect.objectContaining({ id: FAKE_WEB_SUBFOLDER.id, kind: "project" }),
      expect.objectContaining({ id: FILE_KEY, kind: "file", name: "Sample board" }),
    ]);
    expect(await service.figma.browse({ accountId, projectId: FAKE_WEB_SUBFOLDER.id })).toEqual([]);
    // A team added by link stays next to them.
    await service.figma.addTeam(
      accountId,
      `https://www.figma.com/files/team/${FAKE_WEB_TEAM.id}/x`,
    );
    expect(service.accounts.get(accountId).teams).toHaveLength(2);
  });

  it("lists the account's Recents over figma.com's LiveGraph, newest first (spec 48.2d)", async () => {
    web.files.set("RecentKey0000000000002", "Second recent");
    web.recents = ["RecentKey0000000000002", FILE_KEY];
    try {
      const entries = await service.figma.browse({ accountId, recents: true });
      expect(entries).toEqual([
        expect.objectContaining({
          id: "RecentKey0000000000002",
          kind: "file",
          name: "Second recent",
        }),
        expect.objectContaining({ id: FILE_KEY, kind: "file", name: "Sample board" }),
      ]);
      // As figma.com's page: its options, then one socket preloading only the Recents view.
      expect(web.requests).toContain("GET /files/recents-and-sharing/recently-viewed");
      const query = new URLSearchParams(web.liveGraph.urls.at(-1));
      expect([...query.keys()]).toEqual([
        "pv",
        "pr",
        "pt",
        "ph",
        "userId",
        "anonUserId",
        "clientType",
        "commitHash",
        "preload",
        "requestedProtocolVersion",
        "clientUrl",
        "connectionType",
        "reconnect",
      ]);
      expect(Object.keys(JSON.parse(query.get("preload") ?? "{}"))).toEqual([
        "FileBrowserRecentResourcesByPlanView",
      ]);
      expect(query.get("clientUrl")).toMatch(
        /^https:\/\/www\.figma\.com\/files\/team\/\d+\/recents/,
      );
      expect(web.liveGraph.sent.at(-1)).toMatchObject({ messageType: "auth", clientType: "web" });
      // Read only: nothing but auth went out.
      expect(web.liveGraph.sent.every((m) => m.messageType === "auth")).toBe(true);
    } finally {
      web.recents = null;
      web.files.delete("RecentKey0000000000002");
    }
  });

  it("opens every page over the sync channel and keeps it page by page, with progress", async () => {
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
    const dir = path.dirname(working);
    const meta = JSON.parse(await readFile(path.join(dir, "meta.json"), "utf8"));
    expect(meta).toMatchObject({ via: "live", layout: "pages", pageIdMaps: {} });
    expect(meta.pages.map((page: { dir: string }) => page.dir)).toEqual(["pages/0", "pages/1"]);
    // Each page is its own `.fig`; nothing whole-file, and no page document until it is opened.
    expect(existsSync(working)).toBe(false);
    expect((await readdir(path.join(dir, "pages", "1"))).sort()).toEqual([
      "Sample board.fig",
      "figma-tree.jsonl",
    ]);
    // A page's preview comes from its own `.fig`, and the same open makes the page's document.
    const preview = await service.render({ path: working, page: "Page two", scale: 0.5 });
    expect(preview.empty).toBe(false);
    expect(existsSync(path.join(dir, "pages", "1", "Sample board.figcraft"))).toBe(true);
    expect(existsSync(path.join(dir, "pages", "0", "Sample board.figcraft"))).toBe(false);
    // Opening a page reads that page's document only, on that page.
    const read = await service.readFile(working, "Page two");
    expect(read).toMatchObject({ name: "Sample board.figcraft", page: "Page two" });
    const doc = new (service.engine.module().FigcraftDoc)();
    const pageDoc = await doc.openFile(path.join(dir, "pages", "1", "Sample board.figcraft"));
    expect(pageDoc.pages.map((page) => page.name)).toEqual(["Page one", "Page two"]);
    doc.close();
    // Page one has no document until it is opened.
    await service.readFile(working, "Page one");
    expect(existsSync(path.join(dir, "pages", "0", "Sample board.figcraft"))).toBe(true);
    // A paged copy is saved page by page only.
    await expect(service.writeFile({ path: working, bytes: read.bytes })).rejects.toMatchObject({
      code: "invalid_input",
    });
  });

  it("lists comment threads with their pins; reply, resolve and a new pinned thread reach Figma (A48.e1)", async () => {
    const comments = await service.figma.comments(working);
    expect(comments.map((comment) => comment.id)).toEqual(["c1", "c2", "c3"]);
    expect(comments[0]).toMatchObject({
      author: FAKE_WEB_USER.handle,
      nodeId: "1:2",
      parentId: null,
      orderId: "1",
      pageId: "0:1",
      pageName: "Page one",
      nodePath: [["Card", 0]],
      offsetX: 20,
      offsetY: 20,
    });
    expect(comments[1]).toMatchObject({ parentId: "c1" });
    expect(comments[2]).toMatchObject({ resolved: true, pageName: "Page two", x: 40, y: 60 });

    const rpcSession = session();
    const writes = web.writes.length;
    const reply = await rpc(rpcSession, {
      type: "figcraft.figma.comments.add.request",
      path: working,
      message: "On it",
      parentId: "c1",
    });
    expect(reply.payload).toMatchObject({
      error: null,
      comment: { parentId: "c1", message: "On it" },
    });
    const resolved = await rpc(rpcSession, {
      type: "figcraft.figma.comments.resolve.request",
      path: working,
      commentId: "c1",
      resolved: true,
    });
    expect(resolved.payload).toMatchObject({ error: null, comment: { id: "c1", resolved: true } });
    const pinned = await rpc(rpcSession, {
      type: "figcraft.figma.comments.add.request",
      path: working,
      message: "Title too long",
      pageId: "0:1",
      nodePath: [
        ["Card", 0],
        ["Title", 0],
      ],
      offsetX: 4,
      offsetY: 6,
      x: 20,
      y: 22,
    });
    expect(pinned.payload).toMatchObject({
      error: null,
      comment: { nodeId: "1:3", pageId: "0:1" },
    });
    const point = await rpc(rpcSession, {
      type: "figcraft.figma.comments.add.request",
      path: working,
      message: "Empty area",
      pageId: "0:2",
      x: 300,
      y: 400,
    });
    expect(point.payload).toMatchObject({ error: null, comment: { x: 300, y: 400 } });
    const sent = web.writes.slice(writes);
    expect(sent.map((write) => `${write.method} ${write.path}`)).toEqual([
      `POST /api/file/${FILE_KEY}/comments`,
      `PUT /api/file/${FILE_KEY}/comments/c1`,
      `POST /api/file/${FILE_KEY}/comments`,
      `POST /api/file/${FILE_KEY}/comments`,
    ]);
    expect(sent[0].body).toMatchObject({ message: "On it", parent_id: "c1" });
    expect(sent[1].body.resolved_at).toEqual(expect.any(String));
    expect(sent[2].body).toMatchObject({
      client_meta: { node_id: "1:3", node_offset: { x: 4, y: 6 }, page_id: "0:1" },
    });
    expect(sent[3].body).toMatchObject({ client_meta: { x: 300, y: 400, page_id: "0:2" } });
    // An empty message is refused before anything is sent.
    const empty = await rpc(rpcSession, {
      type: "figcraft.figma.comments.add.request",
      path: working,
      message: "  ",
      parentId: "c1",
    });
    expect(empty.payload.errorCode).toBe("invalid_input");
    expect(web.writes.length).toBe(writes + 4);
  });

  it("pushes who is viewing the open file while the editor watches it (A48.e1)", async () => {
    const rpcSession = session();
    rpcSession.start();
    const watched = await rpc(rpcSession, {
      type: "figcraft.figma.presence.watch.request",
      path: working,
    });
    expect(watched.payload.error).toBeNull();
    const deadline = Date.now() + 10_000;
    while (multiplayer.presence.listening === 0 && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 20));
    multiplayer.presence.script({ pages: ["0:1", "0:2"], selectA: ["1:4"] });
    const latest = () =>
      (pushes as PresencePush[]).findLast((push) => push.type === "figcraft.figma.presence");
    while ((latest()?.payload.viewers.length ?? 0) < 2 && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 20));
    expect(
      latest()
        ?.payload.viewers.map((viewer) => `${viewer.name} · ${viewer.pageName}`)
        .sort(),
    ).toEqual(["Ada Lovelace · Page one", "Ben Okafor · Page two"]);
    await rpc(rpcSession, { type: "figcraft.figma.presence.unwatch.request", path: working });
    while (multiplayer.presence.listening > 0 && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 20));
    expect(multiplayer.presence.listening).toBe(0);
    multiplayer.presence.leave(501);
    multiplayer.presence.leave(502);
    rpcSession.stop();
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
    expect(Object.values(meta.pageIdMaps["0"])).toEqual(
      expect.arrayContaining(["1:2", "1:3", "1:4"]),
    );
    // Saved pages are no longer edited; Page two was opened but never changed.
    expect(
      meta.pages.map((page: { editedAt_ms?: number | null }) => page.editedAt_ms ?? null),
    ).toEqual([null, null]);
    const baseline = JSON.parse(
      await readFile(path.join(path.dirname(working), "pages", "0", "baseline.json"), "utf8"),
    );
    expect(baseline.format).toBe("figcraft-baseline-compact-1");
    expect(existsSync(path.join(path.dirname(working), "pages", "1", "baseline.json"))).toBe(false);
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
