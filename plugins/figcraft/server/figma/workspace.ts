import { existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  FigcraftFigmaBrowseEntry,
  FigcraftFigmaComment,
  FigcraftFigmaNotSaved,
} from "@jagentdesk/protocol/figcraft/rpc-schemas";
import { writeJsonFileAtomic } from "../../../../packages/server/src/server/plugins/builtin/host-api.js";
import type { FigcraftDocumentJson, FigcraftEngine } from "../engine.js";
import type { FigmaAccounts } from "./accounts.js";
import {
  cancelledError,
  FigmaError,
  fileNameFromLink,
  parseFigmaFileKey,
  parseFigmaTeamId,
} from "./errors.js";
import { planLiveSave, type LiveOp } from "./live/plan.js";
import { splitLiveBatches, type FigmaSync } from "./live/live-sync.js";
import {
  dropFrames,
  findPage,
  mergePages,
  pageDocPath,
  pageFigPath,
  pageUnits,
  unitKey,
  type FigmaPageEntry,
} from "./paged-copy.js";
import { compactDocument, mapFigmaIds } from "./save-plan.js";
import { readTree } from "./tree.js";
import type { FigmaWebApi } from "./web-api.js";
import { FigmaCommentsWriter, type CommentPin, type FigmaWebThreadComment } from "./comments.js";
import { NodePaths, type LocatedNode } from "./node-paths.js";
import { FigmaPresenceHub, type PresenceTarget } from "./presence-hub.js";

// Figma files opened in FigCraft (spec 48.2b–48.3b, ADR-0089). Opening streams every page over the
// sync channel into `<root>/<accountId>/<fileKey>/` and keeps it page by page (paged-copy.ts):
// `pages/<n>/` holds the page's `.fig` (as Figma sent it), its `figma-tree.jsonl` (ids and names,
// see tree.ts), its `.figcraft` once the page was opened and its `baseline.json` (compact FigCraft
// JSON of the version Figma has, made on the first Save to Figma); `meta.json` holds the pages,
// the version, FigCraft id → Figma id per page and a Save to Figma in progress. Save (⌘S) writes
// one page's document; Save to Figma sends the diff of every edited page as NodeChanges batches.
//
// Copies opened by v0.12.13 before paging are one `<name>.figcraft` with `baseline.figcraft` and
// one `figma-tree.jsonl`; they keep working as one unit.

/** Whole-file copies: the import as it came from Figma, the source of the lazy baseline. */
const BASELINE_COPY = "baseline.figcraft";
const TREE_FILE = "figma-tree.jsonl";
/** Page work order: the page the user is opening goes before the previews. */
export const PAGE_JOB_OPEN = 2;
export const PAGE_JOB_PREVIEW = 1;

/** One import step (spec 48.2c: `Fetching page n/N`, `Converting`, `Rendering previews n/N`). */
export interface PageProgress {
  /** `converting`: each page's sync frames merged into its own `.fig`. */
  phase: "loading" | "converting" | "rendering";
  page: string;
  done: number;
  total: number;
}

export interface FigmaPageError {
  pageId: string;
  name: string;
  error: string;
  errorCode: string | null;
}

interface PendingSave {
  /** The page being saved (paged copies). */
  page?: number;
  /** Its part, for a page kept in parts. */
  part?: number;
  /** mtime of the working copy the plan was made from. */
  sourceMtime_ms: number;
  /** Unused since ADR-0089 (the Remote MCP path); kept so older meta files still parse. */
  batches: unknown[];
  live?: LiveOp[][];
  done: number;
  notSaved: FigcraftFigmaNotSaved[];
}

export interface FigmaFileMeta {
  accountId: string;
  fileKey: string;
  name: string;
  teamName: string | null;
  /** Figma's change marker when its web app says one; empty when unknown. */
  version: string;
  lastModified: string | null;
  openedAt_ms: number;
  /** FigCraft id → Figma id (grows as Save to Figma creates layers). */
  idMap: Record<string, string>;
  pending: PendingSave | null;
  /** `pending`: `baseline.json` and `idMap` are made on the first Save to Figma (spec 48.2c). */
  baseline?: "pending" | "ready";
  via?: "live" | "official";
  /** `pages`: kept page by page (paged-copy.ts). Absent: one whole-file working copy. */
  layout?: "pages";
  pages?: FigmaPageEntry[];
  /** Per page (`unitKey`): FigCraft id → Figma id, made on the page's first Save to Figma. */
  pageIdMaps?: Record<string, Record<string, string>>;
}

export interface PagedCopy {
  dir: string;
  meta: FigmaFileMeta & { pages: FigmaPageEntry[] };
}

/** What one Save to Figma diff works on: a whole-file copy, or one page of a paged copy. */
interface SaveUnit {
  page: FigmaPageEntry | null;
  /** The version Figma has, as FigCraft reads it (never edited). */
  baselineSource: string;
  /** What the editor changed. */
  current: string;
  treeFile: string;
  baselineJson: string;
  baselineReady: boolean;
  idMap: Record<string, string>;
}

export interface FigmaSaveResult {
  outcome: string;
  batchesDone: number;
  batchesTotal: number;
  notSaved: FigcraftFigmaNotSaved[];
  fileUrl: string | null;
  error: string | null;
  notice?: string | null;
}

export class FigmaWorkspace {
  /** Page documents being made, by path: one engine open per page however many ask. */
  private readonly preparing = new Map<string, Promise<void>>();
  /** Engine work on pages, one at a time (memory: one page document), highest priority first. */
  private readonly pageJobs: { priority: number; weight: number; run: () => Promise<void> }[] = [];
  private pageJobRunning = false;
  /** Who is viewing each open Figma file (spec 48.2e). */
  readonly presence: FigmaPresenceHub;
  private readonly commentsWriter: FigmaCommentsWriter;
  private readonly nodePaths = new NodePaths();

  constructor(
    private readonly root: string,
    private readonly accounts: FigmaAccounts,
    private readonly web: FigmaWebApi,
    private readonly engine: FigcraftEngine,
    private readonly sync: FigmaSync,
  ) {
    this.commentsWriter = new FigmaCommentsWriter({ baseUrl: web.baseUrl });
    this.presence = new FigmaPresenceHub({
      target: (file) => this.presenceTarget(file),
      connection: (accountId, fileKey) => sync.listenConnection(accountId, fileKey),
      refused: (accountId) => accounts.refused(accountId, "Figma refused the saved sign-in."),
    });
  }

  private fileDir(accountId: string, fileKey: string): string {
    return path.join(this.root, accountId, fileKey);
  }

  /** Working copies on this host, for the file list. */
  async workingCopies(): Promise<{ path: string; meta: FigmaFileMeta }[]> {
    const out: { path: string; meta: FigmaFileMeta }[] = [];
    if (!existsSync(this.root)) return out;
    for (const account of await readdir(this.root, { withFileTypes: true })) {
      // `.staging` holds imports in progress and the copy an import replaces: never listed.
      if (!account.isDirectory() || account.name.startsWith(".")) continue;
      for (const file of await readdir(path.join(this.root, account.name), {
        withFileTypes: true,
      })) {
        if (!file.isDirectory()) continue;
        const dir = path.join(this.root, account.name, file.name);
        const meta = await readMeta(dir);
        if (meta) out.push({ path: workingCopyPath(dir, meta), meta });
      }
    }
    return out;
  }

  /** The meta of a working copy, or null for a file that did not come from Figma. */
  async metaFor(file: string): Promise<FigmaFileMeta | null> {
    if (!file.startsWith(this.root + path.sep)) return null;
    return readMeta(path.dirname(file));
  }

  /** A web API call with the account's sign-in; a refused sign-in is recorded. */
  private async withWeb<T>(
    accountId: string,
    call: (credentials: { cookie: string; userAgent: string }) => Promise<T>,
  ): Promise<T> {
    const credentials = await this.accounts.credentials(accountId);
    try {
      return await call(credentials);
    } catch (error) {
      throw await this.sync.failure(accountId, error);
    }
  }

  private async fileMeta(
    accountId: string,
    fileKey: string,
  ): Promise<{ name: string | null; version: string | null }> {
    const credentials = await this.accounts.credentials(accountId);
    return this.web.fileMeta(credentials, fileKey).catch(() => ({ name: null, version: null }));
  }

  // ── browse ──

  async addTeam(accountId: string, team: string): Promise<void> {
    const teamId = parseFigmaTeamId(team);
    if (!teamId) throw new FigmaError("invalid_input", "Paste a Figma team link.");
    const { teamName } = await this.withWeb(accountId, (credentials) =>
      this.web.teamProjects(credentials, teamId),
    );
    await this.accounts.addTeam(accountId, { id: teamId, name: teamName ?? `Team ${teamId}` });
  }

  /**
   * Teams → folders → sub-folders and files, as figma.com's file browser (spec 48.2d). Teams come
   * from the account's web session (every team of the user) plus any added by link.
   */
  async browse(input: {
    accountId: string;
    teamId?: string | null;
    projectId?: string | null;
    recents?: boolean;
  }): Promise<FigcraftFigmaBrowseEntry[]> {
    const { accountId, projectId, teamId } = input;
    if (input.recents) {
      const files = await this.withWeb(accountId, (credentials) => this.web.recents(credentials));
      return files.map((file) => ({
        id: file.key,
        name: file.name,
        kind: "file",
        lastModified_ms: file.lastModified_ms ?? file.lastOpened_ms,
        thumbnailUrl: file.thumbnailUrl,
      }));
    }
    const folderEntry = (folder: { id: string; name: string }): FigcraftFigmaBrowseEntry => ({
      id: folder.id,
      name: folder.name,
      kind: "project",
      lastModified_ms: null,
      thumbnailUrl: null,
    });
    if (projectId) {
      const listed = await this.withWeb(accountId, (credentials) =>
        this.web.projectFiles(credentials, projectId),
      );
      // Sub-folders come with the team's folder list (each folder names its parent).
      const subfolders = listed.teamId
        ? (
            await this.withWeb(accountId, (credentials) =>
              this.web.teamProjects(credentials, listed.teamId as string),
            )
          ).projects.filter((folder) => folder.parentId === projectId)
        : [];
      return [
        ...subfolders.map(folderEntry),
        ...listed.files.map((file) => ({
          id: file.key,
          name: file.name,
          kind: "file",
          lastModified_ms: file.lastModified_ms,
          thumbnailUrl: file.thumbnailUrl,
        })),
      ];
    }
    if (teamId) {
      const { projects } = await this.withWeb(accountId, (credentials) =>
        this.web.teamProjects(credentials, teamId),
      );
      const ids = new Set(projects.map((folder) => folder.id));
      // The top level: folders whose parent is not one of the team's folders.
      return projects
        .filter((folder) => !folder.parentId || !ids.has(folder.parentId))
        .map(folderEntry);
    }
    const stored = this.accounts.get(accountId).teams;
    const fromWeb = await this.withWeb(accountId, (credentials) => this.web.teams(credentials));
    for (const team of fromWeb)
      if (!stored.some((entry) => entry.id === team.id))
        await this.accounts.addTeam(accountId, team);
    return this.accounts.get(accountId).teams.map((team) => ({
      id: team.id,
      name: team.name,
      kind: "team",
      lastModified_ms: null,
      thumbnailUrl: null,
    }));
  }

  // ── open ──

  /**
   * Streams the file page by page over the sync channel and keeps it page by page (spec 48.2c):
   * each page's frames are merged into that page's `.fig`; nothing converts the whole file. The
   * import is built in `.staging/` and swapped in at the end, so a failure or a cancel (`signal`)
   * never leaves a half-made file. `afterImport` runs on the swapped-in copy; if it throws, the
   * copy this import replaced comes back.
   */
  async open(input: {
    accountId: string;
    fileKey: string;
    teamName?: string | null;
    onProgress?: (progress: PageProgress) => void;
    signal?: AbortSignal;
    afterImport?: (working: string) => Promise<void>;
  }): Promise<{
    path: string;
    notes: string[];
    notice: string | null;
    pageErrors: FigmaPageError[];
  }> {
    const fileKey = parseFigmaFileKey(input.fileKey);
    if (!fileKey) throw new FigmaError("invalid_input", "Paste a Figma file link.");
    const { signal } = input;
    // The name and change marker from the web app; the link's own name when it says nothing.
    // Best effort: the sync channel is what tells whether the sign-in still works.
    const head = await this.fileMeta(input.accountId, fileKey);
    const name = safeName(head.name ?? fileNameFromLink(input.fileKey) ?? fileKey);
    const staging = path.join(this.root, ".staging", `${fileKey}-${randomUUID().slice(0, 8)}`);
    let pageErrors: FigmaPageError[];
    try {
      await mkdir(staging, { recursive: true });
      const downloaded = await this.sync.download({
        accountId: input.accountId,
        fileKey,
        dir: path.join(staging, "scene"),
        onProgress: input.onProgress,
        signal,
      });
      pageErrors = downloaded.pageErrors;
      let pages: FigmaPageEntry[];
      try {
        input.onProgress?.({ phase: "converting", page: "", done: 0, total: 1 });
        pages = await mergePages({
          downloaded,
          copyDir: staging,
          name,
          signal,
          onPage: (page, done, total) =>
            input.onProgress?.({ phase: "converting", page: page.name, done, total }),
        });
      } finally {
        await dropFrames(downloaded);
      }
      if (signal?.aborted) throw cancelledError();
      await rm(path.join(staging, "scene"), { recursive: true, force: true });
      await writeMeta(staging, {
        accountId: input.accountId,
        fileKey,
        name,
        teamName: input.teamName ?? this.accounts.get(input.accountId).teams[0]?.name ?? null,
        version: head.version ?? "",
        lastModified: null,
        openedAt_ms: Date.now(),
        idMap: {},
        pending: null,
        via: "live",
        layout: "pages",
        pages,
        pageIdMaps: {},
      });
    } catch (error) {
      await rm(staging, { recursive: true, force: true });
      throw error;
    }
    const working = await this.swapIn(staging, input.accountId, fileKey, name, input.afterImport);
    return { path: working, notes: [], notice: null, pageErrors };
  }

  // ── paged copies ──

  /** The paged copy `file` names (its listed path), or null for any other design. */
  async pagedCopy(file: string): Promise<PagedCopy | null> {
    const meta = await this.metaFor(file);
    if (!meta || meta.layout !== "pages" || !meta.pages) return null;
    return { dir: path.dirname(file), meta: meta as PagedCopy["meta"] };
  }

  /**
   * Runs `run` when no other page work is running: the highest `priority` first, then the
   * lightest `weight` (a page's size: small pages' previews come first, the biggest last).
   */
  pageJob<T>(priority: number, run: () => Promise<T>, weight = 0): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const job = {
        priority,
        weight,
        run: () => run().then(resolve, reject),
      };
      const at = this.pageJobs.findIndex(
        (queued) =>
          queued.priority < priority || (queued.priority === priority && queued.weight > weight),
      );
      if (at < 0) this.pageJobs.push(job);
      else this.pageJobs.splice(at, 0, job);
      void this.nextPageJob();
    });
  }

  private async nextPageJob(): Promise<void> {
    if (this.pageJobRunning) return;
    const job = this.pageJobs.shift();
    if (!job) return;
    this.pageJobRunning = true;
    try {
      await job.run();
    } finally {
      this.pageJobRunning = false;
      void this.nextPageJob();
    }
  }

  /**
   * The page (by name; the first page without one) and the paths of its files. A page kept in
   * parts answers with part `part` (its first without one).
   */
  page(
    copy: PagedCopy,
    name: string | null | undefined,
    part?: number | null,
  ): { page: FigmaPageEntry; fig: string; doc: string } {
    const page = findPage(copy.meta.pages, name, part);
    if (!page) throw new FigmaError("not_found", "This Figma file has no pages.");
    const fig = pageFigPath(copy.dir, copy.meta.name, page);
    const doc = pageDocPath(copy.dir, copy.meta.name, page);
    if (!fig || !doc)
      throw new FigmaError(
        "unavailable",
        `Figma did not send the page ${page.name}. Import the file again to load it.`,
      );
    return { page, fig, doc };
  }

  /**
   * The page's document for the editor and agents: made from the page's `.fig` the first time
   * (one engine open of that page, ahead of any preview), then reused.
   */
  async pageDocument(
    copy: PagedCopy,
    name: string | null | undefined,
    part?: number | null,
  ): Promise<{ page: FigmaPageEntry; path: string }> {
    const { page, fig, doc } = this.page(copy, name, part);
    if (existsSync(doc)) return { page, path: doc };
    let making = this.preparing.get(doc);
    if (!making) {
      making = this.pageJob(PAGE_JOB_OPEN, async () => {
        if (existsSync(doc)) return;
        await this.engine.preparePage(fig, doc, page);
      }).finally(() => this.preparing.delete(doc));
      this.preparing.set(doc, making);
    }
    await making;
    return { page, path: doc };
  }

  /** What a page's preview is drawn from: its document once made (it may be edited), else its `.fig`. */
  pagePreviewSource(copy: PagedCopy, name: string, part?: number | null): string {
    const { fig, doc } = this.page(copy, name, part);
    return existsSync(doc) ? doc : fig;
  }

  /**
   * A page's preview (run as page work). A page without its document yet gets it from the same
   * open of its `.fig`, so by the time every preview is drawn every page opens without waiting.
   */
  async pagePreview(
    copy: PagedCopy,
    name: string,
    scale: number,
    part?: number | null,
  ): Promise<Buffer> {
    const { page, fig, doc } = this.page(copy, name, part);
    if (existsSync(doc)) return this.engine.renderOnce(doc, page, scale);
    const prepared = await this.engine.preparePage(fig, doc, page, scale);
    return prepared.png ?? Buffer.alloc(0);
  }

  /** Records that the editor saved a page, so Save to Figma diffs it. */
  async pageEdited(copy: PagedCopy, page: FigmaPageEntry): Promise<void> {
    const meta = (await readMeta(copy.dir)) ?? copy.meta;
    const entry = pageUnits(meta.pages ?? []).find((other) => unitKey(other) === unitKey(page));
    if (!entry) return;
    entry.editedAt_ms = Date.now();
    await writeMeta(copy.dir, meta);
  }

  /**
   * Moves a staged copy into place. The copy it replaces waits in `.staging/` until `afterImport`
   * succeeds; if that throws (the user cancelled during the previews), the old copy comes back.
   */
  private async swapIn(
    staging: string,
    accountId: string,
    fileKey: string,
    name: string,
    afterImport?: (working: string) => Promise<void>,
  ): Promise<string> {
    const dir = this.fileDir(accountId, fileKey);
    const working = path.join(dir, `${name}.figcraft`);
    const previous = existsSync(dir) ? `${staging}.previous` : null;
    await mkdir(path.dirname(dir), { recursive: true });
    if (previous) await rename(dir, previous);
    await rename(staging, dir);
    try {
      await afterImport?.(working);
    } catch (error) {
      await rm(dir, { recursive: true, force: true });
      if (previous) await rename(previous, dir);
      throw error;
    }
    if (previous) await rm(previous, { recursive: true, force: true });
    return working;
  }

  /**
   * Save to Figma's comparison point, made the first time it is needed: the untouched import as
   * compact FigCraft JSON, and the FigCraft id → Figma id map from the tree file. Copies opened
   * before v0.12.13 already have both.
   */
  private async ensureBaseline(unit: SaveUnit): Promise<FigcraftDocumentJson> {
    if (unit.baselineReady && existsSync(unit.baselineJson))
      return compactDocument(
        JSON.parse(await readFile(unit.baselineJson, "utf8")) as FigcraftDocumentJson,
      );
    const imported = await this.engine.toJson(unit.baselineSource);
    const tree = readTree(await readFile(unit.treeFile, "utf8"));
    if (!tree)
      throw new FigmaError("figma_error", "This copy's Figma ids are damaged; open it again.");
    Object.assign(unit.idMap, { ...mapFigmaIds({ document: tree }, imported), ...unit.idMap });
    const baseline = compactDocument(imported);
    await writeFile(unit.baselineJson, JSON.stringify(baseline));
    unit.baselineReady = true;
    return baseline;
  }

  /** The units a Save to Figma diffs: the whole copy, or each page saved in the editor. */
  private saveUnits(file: string, meta: FigmaFileMeta): SaveUnit[] {
    const dir = path.dirname(file);
    if (meta.layout !== "pages" || !meta.pages)
      return [
        {
          page: null,
          baselineSource: path.join(dir, BASELINE_COPY),
          current: file,
          treeFile: path.join(dir, TREE_FILE),
          baselineJson: path.join(dir, "baseline.json"),
          baselineReady: meta.baseline !== "pending",
          idMap: meta.idMap,
        },
      ];
    meta.pageIdMaps ??= {};
    const maps = meta.pageIdMaps;
    return pageUnits(meta.pages).flatMap((page) => {
      const fig = pageFigPath(dir, meta.name, page);
      const doc = pageDocPath(dir, meta.name, page);
      if (!page.dir || !fig || !doc || !page.editedAt_ms || !existsSync(doc)) return [];
      const baselineJson = path.join(dir, page.dir, "baseline.json");
      const key = unitKey(page);
      maps[key] ??= {};
      return [
        {
          page,
          baselineSource: fig,
          current: doc,
          treeFile: path.join(dir, page.dir, TREE_FILE),
          baselineJson,
          baselineReady: existsSync(baselineJson),
          idMap: maps[key],
        },
      ];
    });
  }

  // ── comments ──

  /** Every comment of the file (threads with their replies, resolved ones too), pins located. */
  async comments(file: string): Promise<FigcraftFigmaComment[]> {
    const meta = await this.requireMeta(file);
    const comments = await this.withWeb(meta.accountId, (credentials) =>
      this.web.comments(credentials, meta.fileKey),
    );
    const listed = comments.map((comment) => toComment(comment as FigmaWebThreadComment));
    await this.locatePins(file, meta, listed);
    return listed;
  }

  /** Spec 48.2e: the pinned layers' paths in FigCraft's copy, and their pages' names. */
  private async locatePins(
    file: string,
    meta: FigmaFileMeta,
    comments: FigcraftFigmaComment[],
  ): Promise<void> {
    const target = await this.presenceTarget(file, meta);
    const names = new Map(target.pages.map((page) => [page.id, page.name]));
    const trees = target.wholeTree
      ? [target.wholeTree]
      : target.pages.flatMap((page) => (page.treeFile ? [page.treeFile] : []));
    const nodeIds = comments.flatMap((comment) => (comment.nodeId ? [comment.nodeId] : []));
    const located = new Map<string, LocatedNode>();
    for (const tree of nodeIds.length > 0 ? trees : []) {
      const missing = nodeIds.filter((id) => !located.has(id));
      if (missing.length === 0) break;
      for (const [id, at] of await this.nodePaths.locate(tree, missing)) located.set(id, at);
    }
    for (const comment of comments) {
      const at = comment.nodeId ? located.get(comment.nodeId) : undefined;
      if (at) {
        comment.pageId ??= at.pageId;
        comment.nodePath = at.path;
      }
      comment.pageName = comment.pageId ? (names.get(comment.pageId) ?? null) : null;
    }
  }

  /**
   * A reply (`parentId`) or a new thread pinned to a point of a page or to a layer of the open
   * page (`nodePath`, found in the page's Figma tree), written to Figma (spec 48.2e).
   */
  async addComment(file: string, input: NewFigmaComment): Promise<FigcraftFigmaComment> {
    const meta = await this.requireMeta(file);
    const pin = input.parentId ? null : await this.commentPin(file, meta, input);
    const made = await this.withWeb(meta.accountId, (credentials) =>
      this.commentsWriter.add({
        credentials,
        fileKey: meta.fileKey,
        message: input.message,
        parentId: input.parentId ?? null,
        pin,
      }),
    );
    return withPin(toComment(made), input, pin);
  }

  /** Where a new thread goes: the layer at `nodePath` when Figma's tree has it, else the point. */
  private async commentPin(
    file: string,
    meta: FigmaFileMeta,
    input: NewFigmaComment,
  ): Promise<CommentPin> {
    const pageId = input.pageId ?? null;
    const nodeId =
      input.nodePath && input.nodePath.length > 0 && pageId
        ? await this.nodeAtPath(file, meta, pageId, input.nodePath)
        : null;
    if (nodeId)
      return {
        kind: "node",
        pageId,
        nodeId,
        offsetX: input.offsetX ?? 0,
        offsetY: input.offsetY ?? 0,
      };
    if (typeof input.x === "number" && typeof input.y === "number")
      return { kind: "point", pageId, x: input.x, y: input.y };
    throw new FigmaError("invalid_input", "A new comment needs a place on the page.");
  }

  async resolveComment(
    file: string,
    commentId: string,
    resolved: boolean,
  ): Promise<FigcraftFigmaComment | null> {
    const meta = await this.requireMeta(file);
    const answer = await this.withWeb(meta.accountId, (credentials) =>
      this.commentsWriter.resolve({ credentials, fileKey: meta.fileKey, commentId, resolved }),
    );
    return answer ? toComment(answer) : null;
  }

  /** The Figma id of the layer at `nodePath` on page `pageId`, from the page's tree. */
  private async nodeAtPath(
    file: string,
    meta: FigmaFileMeta,
    pageId: string,
    nodePath: [string, number][],
  ): Promise<string | null> {
    const target = await this.presenceTarget(file, meta);
    const tree = target.pages.find((page) => page.id === pageId)?.treeFile ?? target.wholeTree;
    if (!tree) return null;
    const root = readTree(await readFile(tree, "utf8").catch(() => ""));
    let at = root?.children?.find((page) => page.id === pageId);
    for (const [name, nth] of nodePath) {
      at = at?.children?.filter((child) => (child.name ?? "") === name)[nth];
      if (!at) return null;
    }
    return at && at.id !== pageId ? at.id : null;
  }

  // ── presence (spec 48.2e) ──

  /** The Figma file behind a working copy, its pages and where their layer trees are. */
  async presenceTarget(file: string, known?: FigmaFileMeta): Promise<PresenceTarget> {
    const meta = known ?? (await this.requireMeta(file));
    const dir = path.dirname(file);
    if (meta.layout === "pages" && meta.pages)
      return {
        accountId: meta.accountId,
        fileKey: meta.fileKey,
        pages: meta.pages.map((page) => ({
          id: page.figmaId,
          name: page.name,
          treeFile: page.dir ? path.join(dir, page.dir, TREE_FILE) : null,
        })),
        wholeTree: null,
      };
    return {
      accountId: meta.accountId,
      fileKey: meta.fileKey,
      pages: [],
      wholeTree: path.join(dir, TREE_FILE),
    };
  }

  private async requireMeta(file: string): Promise<FigmaFileMeta> {
    const meta = await this.metaFor(file);
    if (!meta) throw new FigmaError("invalid_input", "This design did not come from Figma.");
    return meta;
  }

  // ── Save to Figma ──

  /**
   * NodeChanges batches on one sync connection (spec 48.3b): same version check and "Not saved
   * to Figma" list as before ADR-0089. A paged copy saves each edited page in turn, each with its
   * own id map. A save that stopped resumes with its next batch (Retry).
   */
  async save(
    file: string,
    options: { force: boolean; onProgress: (done: number, total: number) => void },
  ): Promise<FigmaSaveResult> {
    const meta = await this.requireMeta(file);
    const dir = path.dirname(file);
    const fileUrl = `https://www.figma.com/design/${meta.fileKey}`;
    const base = { batchesDone: 0, batchesTotal: 0, notSaved: [] as FigcraftFigmaNotSaved[] };
    // Figma's change marker, when its web app gives one; no marker means no check.
    const latest = await this.fileMeta(meta.accountId, meta.fileKey);
    if (
      !meta.pending &&
      !options.force &&
      latest.version &&
      meta.version &&
      latest.version !== meta.version
    )
      return {
        outcome: "version_changed",
        ...base,
        fileUrl: null,
        error: "This file changed in Figma since you opened it.",
      };
    const units = this.saveUnits(file, meta);
    // A stopped save of a page goes first.
    if (meta.pending?.page !== undefined) {
      const stopped = (unit: SaveUnit) =>
        Number(
          unit.page?.index === meta.pending?.page &&
            (unit.page?.part?.n ?? undefined) === meta.pending?.part,
        );
      units.sort((a, b) => stopped(b) - stopped(a));
    }
    const notSaved: FigcraftFigmaNotSaved[] = [];
    let done = 0;
    let total = 0;
    let sent = false;
    for (const unit of units) {
      const result = await this.saveUnit(dir, meta, unit, {
        onProgress: (unitDone, unitTotal) => options.onProgress(done + unitDone, total + unitTotal),
      });
      notSaved.push(...result.notSaved);
      if (result.outcome === "nothing_to_save") continue;
      if (result.outcome !== "saved")
        return {
          ...result,
          batchesDone: done + result.batchesDone,
          batchesTotal: total + result.batchesTotal,
          notSaved: dedupe(notSaved),
        };
      sent = true;
      done += result.batchesTotal;
      total += result.batchesTotal;
    }
    if (!sent)
      return {
        outcome: "nothing_to_save",
        ...base,
        notSaved: dedupe(notSaved),
        fileUrl,
        error: null,
      };
    // Done: Figma's new marker is the comparison point.
    const after = await this.fileMeta(meta.accountId, meta.fileKey);
    meta.version = after.version ?? meta.version;
    meta.pending = null;
    await writeMeta(dir, meta);
    return {
      outcome: "saved",
      batchesDone: total,
      batchesTotal: total,
      notSaved: dedupe(notSaved),
      fileUrl,
      error: null,
      notice: null,
    };
  }

  /** Save to Figma of one unit; `saved` leaves what was sent as the unit's new baseline. */
  private async saveUnit(
    dir: string,
    meta: FigmaFileMeta,
    unit: SaveUnit,
    options: { onProgress: (done: number, total: number) => void },
  ): Promise<FigmaSaveResult> {
    const base = { batchesDone: 0, batchesTotal: 0, notSaved: [] as FigcraftFigmaNotSaved[] };
    const mine = (pending: PendingSave | null): pending is PendingSave =>
      pending !== null &&
      (pending.page ?? null) === (unit.page?.index ?? null) &&
      (pending.part ?? null) === (unit.page?.part?.n ?? null);
    const mtime = (await stat(unit.current)).mtimeMs;
    if (!mine(meta.pending) || !meta.pending.live || meta.pending.sourceMtime_ms !== mtime) {
      if (mine(meta.pending) && meta.pending.live && meta.pending.done > 0)
        return {
          outcome: "failed",
          ...base,
          batchesDone: meta.pending.done,
          batchesTotal: meta.pending.live.length,
          fileUrl: null,
          error: "Retry the save that stopped before changing the design again.",
        };
      const baseline = await this.ensureBaseline(unit);
      if (!unit.page) meta.baseline = "ready";
      const plan = planLiveSave({
        baseline,
        current: compactDocument(await this.engine.toJson(unit.current)),
        idMap: unit.idMap,
      });
      if (plan.ops.length === 0) {
        await writeMeta(dir, meta);
        return {
          outcome: "nothing_to_save",
          ...base,
          notSaved: plan.notSaved,
          fileUrl: null,
          error: null,
        };
      }
      meta.pending = {
        ...(unit.page ? { page: unit.page.index } : {}),
        ...(unit.page?.part ? { part: unit.page.part.n } : {}),
        sourceMtime_ms: mtime,
        batches: [],
        live: splitLiveBatches(plan.ops),
        done: 0,
        notSaved: plan.notSaved,
      };
      await writeMeta(dir, meta);
    }
    const pending = meta.pending as PendingSave & { live: LiveOp[][] };
    const total = pending.live.length;
    options.onProgress(pending.done, total);
    try {
      await this.sync.send({
        accountId: meta.accountId,
        fileKey: meta.fileKey,
        batches: pending.live,
        start: pending.done,
        created: unit.idMap,
        notSaved: pending.notSaved,
        onBatch: async (index, made) => {
          Object.assign(unit.idMap, made);
          pending.done = index + 1;
          await writeMeta(dir, meta);
          options.onProgress(pending.done, total);
        },
      });
    } catch (error) {
      const failure = await this.sync.failure(meta.accountId, error);
      await writeMeta(dir, meta);
      return {
        outcome: failure.code === "sign_in_again" ? "sign_in_again" : "failed",
        batchesDone: pending.done,
        batchesTotal: total,
        notSaved: dedupe(pending.notSaved),
        fileUrl: null,
        error: failure.message,
      };
    }
    // What was saved becomes the unit's baseline.
    const current = compactDocument(await this.engine.toJson(unit.current));
    await writeFile(unit.baselineJson, JSON.stringify(current));
    if (!unit.page) meta.baseline = "ready";
    else {
      const done = unit.page;
      const entry = pageUnits(meta.pages ?? []).find((page) => unitKey(page) === unitKey(done));
      if (entry && (await stat(unit.current)).mtimeMs === mtime) entry.editedAt_ms = null;
    }
    const notSaved = pending.notSaved;
    meta.pending = null;
    await writeMeta(dir, meta);
    return {
      outcome: "saved",
      batchesDone: total,
      batchesTotal: total,
      notSaved,
      fileUrl: null,
      error: null,
    };
  }
}

function dedupe(items: FigcraftFigmaNotSaved[]): FigcraftFigmaNotSaved[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = `${item.nodeId ?? ""}\u0000${item.nodeName}\u0000${item.reason}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export interface NewFigmaComment {
  message: string;
  parentId?: string | null;
  pageId?: string | null;
  x?: number | null;
  y?: number | null;
  nodePath?: [string, number][] | null;
  offsetX?: number | null;
  offsetY?: number | null;
}

/** A comment Figma confirmed, with what was asked for where Figma's answer leaves it out. */
function withPin(
  comment: FigcraftFigmaComment,
  input: NewFigmaComment,
  pin: CommentPin | null,
): FigcraftFigmaComment {
  comment.parentId ??= input.parentId ?? null;
  if (comment.parentId || !pin) return comment;
  comment.pageId ??= pin.pageId;
  if (pin.kind === "point") {
    comment.x ??= pin.x;
    comment.y ??= pin.y;
    return comment;
  }
  comment.nodeId ??= pin.nodeId;
  comment.nodePath = input.nodePath ?? null;
  comment.offsetX ??= pin.offsetX;
  comment.offsetY ??= pin.offsetY;
  return comment;
}

function toComment(comment: FigmaWebThreadComment): FigcraftFigmaComment {
  const meta = comment.client_meta ?? null;
  const finite = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value) ? value : null;
  return {
    id: comment.id,
    author: comment.user?.handle ?? "",
    message: comment.message ?? "",
    nodeId: meta?.node_id ?? null,
    createdAt_ms: comment.created_at ? Date.parse(comment.created_at) : 0,
    resolved: Boolean(comment.resolved_at),
    parentId: comment.parent_id ? String(comment.parent_id) : null,
    orderId:
      comment.order_id === null || comment.order_id === undefined ? null : String(comment.order_id),
    pageId: meta?.page_id ?? null,
    pageName: null,
    x: finite(meta?.x),
    y: finite(meta?.y),
    nodePath: null,
    offsetX: finite(meta?.node_offset?.x),
    offsetY: finite(meta?.node_offset?.y),
  };
}

function safeName(name: string): string {
  return (
    withoutControlChars(name)
      .replace(/[\\/:*?"<>|]/g, "-")
      .trim()
      .slice(0, 120) || "Figma file"
  );
}

function workingCopyPath(dir: string, meta: FigmaFileMeta): string {
  return path.join(dir, `${meta.name}.figcraft`);
}

async function readMeta(dir: string): Promise<FigmaFileMeta | null> {
  try {
    return JSON.parse(await readFile(path.join(dir, "meta.json"), "utf8")) as FigmaFileMeta;
  } catch {
    return null;
  }
}

async function writeMeta(dir: string, meta: FigmaFileMeta): Promise<void> {
  await writeJsonFileAtomic(path.join(dir, "meta.json"), meta);
}

/** Drops control characters (U+0000–U+001F) from a file name. */
function withoutControlChars(name: string): string {
  return [...name].filter((char) => char.charCodeAt(0) >= 32).join("");
}
