import { existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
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
import { compactDocument, mapFigmaIds } from "./save-plan.js";
import { readTree } from "./tree.js";
import type { FigmaWebApi, FigmaWebComment } from "./web-api.js";

// Figma files opened in FigCraft (spec 48.2b–48.3b, ADR-0089). Opening streams every page over the
// sync channel into `<root>/<accountId>/<fileKey>/`: `<name>.figcraft` (what the editor and agents
// change), `baseline.figcraft` (the import, untouched), `figma-tree.jsonl` (ids and names, see
// tree.ts), `baseline.json` (compact FigCraft JSON of the version Figma has, made on the first
// Save to Figma) and `meta.json` (version, FigCraft id → Figma id, a Save to Figma in progress).
// Save (⌘S) writes only the working copy; Save to Figma sends the diff as NodeChanges batches.

/** The import as it came from Figma, never edited: the source of the lazy baseline. */
const BASELINE_COPY = "baseline.figcraft";
const TREE_FILE = "figma-tree.jsonl";
/** Converting a file of 1.75 M nodes takes minutes. */
const CONVERT_TIMEOUT_MS = 30 * 60_000;

/** One import step (spec 48.2c: `Fetching page n/N`, `Converting`, `Rendering previews n/N`). */
export interface PageProgress {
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
  constructor(
    private readonly root: string,
    private readonly accounts: FigmaAccounts,
    private readonly web: FigmaWebApi,
    private readonly engine: FigcraftEngine,
    private readonly sync: FigmaSync,
  ) {}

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

  async browse(input: {
    accountId: string;
    teamId?: string | null;
    projectId?: string | null;
  }): Promise<FigcraftFigmaBrowseEntry[]> {
    const { accountId, projectId, teamId } = input;
    if (projectId) {
      const files = await this.withWeb(accountId, (credentials) =>
        this.web.projectFiles(credentials, projectId),
      );
      return files.map((file) => ({
        id: file.key,
        name: file.name,
        kind: "file",
        lastModified_ms: file.lastModified_ms,
        thumbnailUrl: file.thumbnailUrl,
      }));
    }
    if (teamId) {
      const { projects } = await this.withWeb(accountId, (credentials) =>
        this.web.teamProjects(credentials, teamId),
      );
      return projects.map((project) => ({
        id: project.id,
        name: project.name,
        kind: "project",
        lastModified_ms: null,
        thumbnailUrl: null,
      }));
    }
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
   * Streams the file page by page over the sync channel and imports it (spec 48.2c). The import is
   * built in `.staging/` and swapped in at the end, so a failure or a cancel (`signal`) never
   * leaves a half-made file. `afterImport` runs on the swapped-in copy (the preview renders); if
   * it throws, the copy this import replaced comes back.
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
    let notes: string[];
    let pageErrors: FigmaPageError[];
    try {
      await mkdir(staging, { recursive: true });
      const scene = await this.sync.download({
        accountId: input.accountId,
        fileKey,
        dir: path.join(staging, "scene"),
        onProgress: input.onProgress,
        signal,
      });
      pageErrors = scene.pageErrors;
      if (signal?.aborted) throw cancelledError();
      input.onProgress?.({ phase: "converting", page: "", done: 0, total: 1 });
      const working = path.join(staging, `${name}.figcraft`);
      // FigCraft names the document after the canvas file.
      const canvas = path.join(path.dirname(scene.figPath), `${name}.fig`);
      await rename(scene.figPath, canvas);
      notes = await this.engine.convert(canvas, working, [], CONVERT_TIMEOUT_MS);
      if (signal?.aborted) throw cancelledError();
      await rename(scene.treePath, path.join(staging, TREE_FILE));
      await rm(path.join(staging, "scene"), { recursive: true, force: true });
      await copyFile(working, path.join(staging, BASELINE_COPY));
      await writeMeta(staging, {
        accountId: input.accountId,
        fileKey,
        name,
        teamName: input.teamName ?? this.accounts.get(input.accountId).teams[0]?.name ?? null,
        version: head.version ?? "",
        lastModified: null,
        openedAt_ms: Date.now(),
        idMap: {},
        baseline: "pending",
        pending: null,
        via: "live",
      });
    } catch (error) {
      await rm(staging, { recursive: true, force: true });
      throw error;
    }
    const working = await this.swapIn(staging, input.accountId, fileKey, name, input.afterImport);
    return { path: working, notes, notice: null, pageErrors };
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
   * compact FigCraft JSON, and the FigCraft id → Figma id map from `figma-tree.jsonl`. Copies
   * opened before v0.12.13 already have both.
   */
  private async ensureBaseline(dir: string, meta: FigmaFileMeta): Promise<FigcraftDocumentJson> {
    const file = path.join(dir, "baseline.json");
    if (meta.baseline !== "pending" && existsSync(file))
      return compactDocument(JSON.parse(await readFile(file, "utf8")) as FigcraftDocumentJson);
    const imported = await this.engine.toJson(path.join(dir, BASELINE_COPY));
    const tree = readTree(await readFile(path.join(dir, TREE_FILE), "utf8"));
    if (!tree)
      throw new FigmaError("figma_error", "This copy's Figma ids are damaged; open it again.");
    meta.idMap = { ...mapFigmaIds({ document: tree }, imported), ...meta.idMap };
    const baseline = compactDocument(imported);
    await writeFile(file, JSON.stringify(baseline));
    meta.baseline = "ready";
    await writeMeta(dir, meta);
    return baseline;
  }

  // ── comments ──

  async comments(file: string): Promise<FigcraftFigmaComment[]> {
    const meta = await this.requireMeta(file);
    const comments = await this.withWeb(meta.accountId, (credentials) =>
      this.web.comments(credentials, meta.fileKey),
    );
    return comments.map(toComment);
  }

  /** ADR-0089 §5: no known web endpoint to post a comment; the app hides the field. */
  async addComment(): Promise<FigcraftFigmaComment> {
    throw new FigmaError(
      "unsupported",
      "Adding comments to Figma is not available with a Figma sign-in.",
    );
  }

  private async requireMeta(file: string): Promise<FigmaFileMeta> {
    const meta = await this.metaFor(file);
    if (!meta) throw new FigmaError("invalid_input", "This design did not come from Figma.");
    return meta;
  }

  // ── Save to Figma ──

  /**
   * NodeChanges batches on one sync connection (spec 48.3b): same version check and "Not saved
   * to Figma" list as before ADR-0089. A save that stopped resumes with its next batch (Retry).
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
    const mtime = (await stat(file)).mtimeMs;
    if (!meta.pending?.live || meta.pending.sourceMtime_ms !== mtime) {
      if (meta.pending?.live && meta.pending.done > 0)
        return {
          outcome: "failed",
          ...base,
          batchesDone: meta.pending.done,
          batchesTotal: meta.pending.live.length,
          fileUrl: null,
          error: "Retry the save that stopped before changing the design again.",
        };
      const baseline = await this.ensureBaseline(dir, meta);
      const plan = planLiveSave({
        baseline,
        current: compactDocument(await this.engine.toJson(file)),
        idMap: meta.idMap,
      });
      if (plan.ops.length === 0)
        return {
          outcome: "nothing_to_save",
          ...base,
          notSaved: plan.notSaved,
          fileUrl,
          error: null,
        };
      meta.pending = {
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
        created: meta.idMap,
        notSaved: pending.notSaved,
        onBatch: async (index, made) => {
          Object.assign(meta.idMap, made);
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
    // Done: what was saved becomes the baseline; Figma's new marker the comparison point.
    const current = compactDocument(await this.engine.toJson(file));
    await writeFile(path.join(dir, "baseline.json"), JSON.stringify(current));
    meta.baseline = "ready";
    const after = await this.fileMeta(meta.accountId, meta.fileKey);
    meta.version = after.version ?? meta.version;
    const notSaved = dedupe(pending.notSaved);
    meta.pending = null;
    await writeMeta(dir, meta);
    return {
      outcome: "saved",
      batchesDone: total,
      batchesTotal: total,
      notSaved,
      fileUrl,
      error: null,
      notice: null,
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

function toComment(comment: FigmaWebComment): FigcraftFigmaComment {
  return {
    id: comment.id,
    author: comment.user?.handle ?? "",
    message: comment.message ?? "",
    nodeId: comment.client_meta?.node_id ?? null,
    createdAt_ms: comment.created_at ? Date.parse(comment.created_at) : 0,
    resolved: Boolean(comment.resolved_at),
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
