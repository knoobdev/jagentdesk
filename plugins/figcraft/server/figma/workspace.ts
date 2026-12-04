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
import type { FigcraftCli, FigcraftDocumentJson } from "../cli.js";
import type { FigmaAccounts } from "./accounts.js";
import { planLiveSave, type LiveOp } from "./live/plan.js";
import { splitLiveBatches, type LiveSync } from "./live/live-sync.js";
import { loadFigmaFileByPages, type FigmaPageError, type PageProgress } from "./page-loader.js";
import { FigmaRemoteOutcomeUnknownError, type FigmaRemote } from "./remote.js";
import {
  cancelledError,
  FigmaError,
  parseFigmaFileKey,
  parseFigmaTeamId,
  type FigmaRestClient,
} from "./rest.js";
import {
  createdFromResult,
  mapFigmaIds,
  planSave,
  scriptFor,
  type FigmaRestFile,
  type FigmaRestNode,
  type SaveOp,
} from "./save-plan.js";

// Figma files opened in FigCraft (spec 48.2b–48.3b). Opening writes a working copy under
// `<root>/figma/<accountId>/<fileKey>/`: `source.json` (the REST file JSON put together page by
// page, images in `images/<imageRef>.png` beside it, the layout `figcraft-cli` reads),
// `<name>.figcraft` (what the editor and agents change), `baseline.json` (FigCraft JSON of the
// version Figma has) and `meta.json` (version, FigCraft id → Figma id, a Save to Figma still in
// progress). Save (⌘S) writes only the working copy; Save to Figma sends the diff as `use_figma`
// batches.

const MAX_OPS_PER_BATCH = 20;
const MAX_BATCH_BYTES = 40 * 1024;

interface PendingSave {
  /** mtime of the working copy the plan was made from. */
  sourceMtime_ms: number;
  batches: SaveOp[][];
  /** Set for a save going over Live sync (NodeChanges batches instead of scripts). */
  live?: LiveOp[][];
  done: number;
  notSaved: FigcraftFigmaNotSaved[];
}

export interface FigmaFileMeta {
  accountId: string;
  fileKey: string;
  name: string;
  teamName: string | null;
  version: string;
  lastModified: string | null;
  openedAt_ms: number;
  /** FigCraft id → Figma id (grows as Save to Figma creates layers). */
  idMap: Record<string, string>;
  pending: PendingSave | null;
  /** How the file was opened: Figma's multiplayer scenegraph or the REST API. */
  via?: "live" | "official";
}

export interface FigmaSaveResult {
  outcome: string;
  batchesDone: number;
  batchesTotal: number;
  notSaved: FigcraftFigmaNotSaved[];
  fileUrl: string | null;
  error: string | null;
  /** "Live sync is unavailable: …" when Live sync failed and the official path ran. */
  notice?: string | null;
}

export class FigmaWorkspace {
  constructor(
    private readonly root: string,
    private readonly accounts: FigmaAccounts,
    private readonly rest: FigmaRestClient,
    private readonly cli: FigcraftCli,
    private readonly remote: FigmaRemote,
    private readonly live: LiveSync | null = null,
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

  // ── browse ──

  async addTeam(accountId: string, team: string): Promise<void> {
    const teamId = parseFigmaTeamId(team);
    if (!teamId) throw new FigmaError("invalid_input", "Paste a Figma team URL or team id.");
    const projects = await this.rest.getJson<{ name?: string }>(
      accountId,
      `/v1/teams/${teamId}/projects`,
    );
    await this.accounts.addTeam(accountId, { id: teamId, name: projects.name ?? `Team ${teamId}` });
  }

  async browse(input: {
    accountId: string;
    teamId?: string | null;
    projectId?: string | null;
  }): Promise<FigcraftFigmaBrowseEntry[]> {
    if (input.projectId) {
      const result = await this.rest.getJson<{
        files?: { key: string; name: string; last_modified?: string; thumbnail_url?: string }[];
      }>(input.accountId, `/v1/projects/${encodeURIComponent(input.projectId)}/files`);
      return (result.files ?? []).map((file) => ({
        id: file.key,
        name: file.name,
        kind: "file",
        lastModified_ms: file.last_modified ? Date.parse(file.last_modified) : null,
        thumbnailUrl: file.thumbnail_url ?? null,
      }));
    }
    if (input.teamId) {
      const result = await this.rest.getJson<{
        projects?: { id: string | number; name: string }[];
      }>(input.accountId, `/v1/teams/${encodeURIComponent(input.teamId)}/projects`);
      return (result.projects ?? []).map((project) => ({
        id: String(project.id),
        name: project.name,
        kind: "project",
        lastModified_ms: null,
        thumbnailUrl: null,
      }));
    }
    return this.accounts.get(input.accountId).teams.map((team) => ({
      id: team.id,
      name: team.name,
      kind: "team",
      lastModified_ms: null,
      thumbnailUrl: null,
    }));
  }

  // ── open ──

  /**
   * Fetches the file page by page (spec 48.2c), its image fills, and imports it. The import is
   * built in `.staging/` and swapped in at the end, so a failure or a cancel (`signal`) never
   * leaves a half-made file. `afterImport` runs on the swapped-in copy (the preview renders); if
   * it throws, the copy this import replaced comes back.
   */
  async open(input: {
    accountId: string;
    fileKey: string;
    pageIds?: string[];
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
    if (!fileKey) throw new FigmaError("invalid_input", "Paste a Figma file URL or file key.");
    let notice: string | null = null;
    if (this.live?.usable(input.accountId)) {
      try {
        return { ...(await this.openLive({ ...input, fileKey })), notice: null, pageErrors: [] };
      } catch (error) {
        notice = await this.live.failed(input.accountId, error);
      }
    }
    const signal = input.signal;
    const { file: rest, pageErrors } = await loadFigmaFileByPages({
      rest: this.rest,
      accountId: input.accountId,
      fileKey,
      pageIds: input.pageIds,
      onProgress: input.onProgress,
      signal,
    });
    if (!rest.document) throw new FigmaError("figma_error", "Figma returned no document.");
    const name = safeName(rest.name ?? fileKey);
    const { staging, notes } = await this.stage({ ...input, fileKey, rest, name });
    const working = await this.swapIn(staging, input.accountId, fileKey, name, input.afterImport);
    return { path: working, notes, notice, pageErrors };
  }

  /** Builds the working copy in `.staging/`; removes it on any failure or cancel. */
  private async stage(input: {
    accountId: string;
    fileKey: string;
    teamName?: string | null;
    rest: FigmaRestFile & { document?: FigmaRestNode };
    name: string;
    onProgress?: (progress: PageProgress) => void;
    signal?: AbortSignal;
  }): Promise<{ staging: string; notes: string[] }> {
    const { rest, name, fileKey, signal } = input;
    const staging = path.join(this.root, ".staging", `${fileKey}-${randomUUID().slice(0, 8)}`);
    try {
      await mkdir(path.join(staging, "images"), { recursive: true });
      await this.downloadImages(
        input.accountId,
        fileKey,
        rest.document as FigmaRestNode,
        path.join(staging, "images"),
        signal,
      );
      const source = path.join(staging, "source.json");
      await writeFile(source, JSON.stringify(rest));
      if (signal?.aborted) throw cancelledError();
      input.onProgress?.({ phase: "converting", page: "", done: 0, total: 1 });
      const stagedWorking = path.join(staging, `${name}.figcraft`);
      const notes = await this.cli.convert(source, stagedWorking);
      const baseline = await this.cli.toJson(stagedWorking);
      await writeFile(path.join(staging, "baseline.json"), JSON.stringify(baseline));
      if (signal?.aborted) throw cancelledError();
      await writeMeta(staging, {
        accountId: input.accountId,
        fileKey,
        name,
        teamName: input.teamName ?? this.accounts.get(input.accountId).teams[0]?.name ?? null,
        version: rest.version ?? "",
        lastModified: rest.lastModified ?? null,
        openedAt_ms: Date.now(),
        idMap: mapFigmaIds(rest, baseline),
        pending: null,
        via: "official",
      });
      return { staging, notes };
    } catch (error) {
      await rm(staging, { recursive: true, force: true });
      throw error;
    }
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

  /** Live sync: the multiplayer scenegraph as a `.fig`, imported by FigCraft (no REST limits). */
  private async openLive(input: {
    accountId: string;
    fileKey: string;
    teamName?: string | null;
  }): Promise<{ path: string; notes: string[] }> {
    const live = this.live as LiveSync;
    const scene = await live.openScene(input.accountId, input.fileKey);
    // Name and version come from the REST API (one light call): the scenegraph has neither.
    const head = await this.rest.getJson<FigmaRestFile>(
      input.accountId,
      `/v1/files/${input.fileKey}`,
      {
        depth: 1,
      },
    );
    const dir = this.fileDir(input.accountId, input.fileKey);
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
    const source = path.join(dir, "source.fig");
    await writeFile(source, scene.canvas);
    const name = safeName(head.name ?? input.fileKey);
    const working = path.join(dir, `${name}.figcraft`);
    const notes = await this.cli.convert(source, working);
    const baseline = await this.cli.toJson(working);
    await writeFile(path.join(dir, "baseline.json"), JSON.stringify(baseline));
    await writeMeta(dir, {
      accountId: input.accountId,
      fileKey: input.fileKey,
      name,
      teamName: input.teamName ?? this.accounts.get(input.accountId).teams[0]?.name ?? null,
      version: head.version ?? "",
      lastModified: head.lastModified ?? null,
      openedAt_ms: Date.now(),
      idMap: mapFigmaIds(scene.tree, baseline),
      pending: null,
      via: "live",
    });
    return { path: working, notes };
  }

  /** Image fills the opened nodes use, saved where `figcraft-cli` looks for them. */
  private async downloadImages(
    accountId: string,
    fileKey: string,
    document: FigmaRestNode,
    into: string,
    signal?: AbortSignal,
  ): Promise<void> {
    const refs = new Set<string>();
    const visit = (node: FigmaRestNode) => {
      for (const paint of (node.fills as { type?: string; imageRef?: string }[] | undefined) ?? [])
        if (paint.type === "IMAGE" && paint.imageRef) refs.add(paint.imageRef);
      for (const child of node.children ?? []) visit(child);
    };
    visit(document);
    if (refs.size === 0) return;
    const images = await this.rest.getJson<{ meta?: { images?: Record<string, string> } }>(
      accountId,
      `/v1/files/${fileKey}/images`,
      undefined,
      signal,
    );
    for (const ref of refs) {
      const url = images.meta?.images?.[ref];
      if (!url || !/^[A-Za-z0-9]+$/.test(ref)) continue;
      await writeFile(path.join(into, `${ref}.png`), await this.rest.getBytes(url, signal));
    }
  }

  // ── comments ──

  async comments(file: string): Promise<FigcraftFigmaComment[]> {
    const meta = await this.requireMeta(file);
    const result = await this.rest.getJson<{ comments?: RestComment[] }>(
      meta.accountId,
      `/v1/files/${meta.fileKey}/comments`,
    );
    return (result.comments ?? []).map(toComment);
  }

  async addComment(
    file: string,
    message: string,
    nodeId?: string | null,
  ): Promise<FigcraftFigmaComment> {
    const meta = await this.requireMeta(file);
    if (!message.trim()) throw new FigmaError("invalid_input", "Write a comment first.");
    const comment = await this.rest.postJson<RestComment>(
      meta.accountId,
      `/v1/files/${meta.fileKey}/comments`,
      {
        message,
        ...(nodeId ? { client_meta: { node_id: nodeId, node_offset: { x: 0, y: 0 } } } : {}),
      },
    );
    return toComment(comment);
  }

  private async requireMeta(file: string): Promise<FigmaFileMeta> {
    const meta = await this.metaFor(file);
    if (!meta) throw new FigmaError("invalid_input", "This design did not come from Figma.");
    return meta;
  }

  // ── Save to Figma ──

  // oxlint-disable-next-line complexity -- Live sync first, then the official path with its checks
  async save(
    file: string,
    options: { force: boolean; onProgress: (done: number, total: number) => void },
  ): Promise<FigmaSaveResult> {
    const meta = await this.requireMeta(file);
    const dir = path.dirname(file);
    const fileUrl = `https://www.figma.com/design/${meta.fileKey}`;
    const result = (outcome: string, patch: Partial<FigmaSaveResult> = {}): FigmaSaveResult => ({
      outcome,
      batchesDone: meta.pending?.done ?? 0,
      batchesTotal: meta.pending?.batches.length ?? 0,
      notSaved: meta.pending?.notSaved ?? [],
      fileUrl: null,
      error: null,
      ...patch,
    });
    // Live sync first when the account has it; a save it began always finishes over it (Retry),
    // so the official path never replays batches Live sync already applied.
    let notice: string | null = null;
    const resumingLive = Boolean(meta.pending?.live);
    const resumingOfficial = Boolean(meta.pending && !meta.pending.live && meta.pending.done > 0);
    if (this.live && !resumingOfficial && (resumingLive || this.live.usable(meta.accountId))) {
      const live = await this.saveLive(file, meta, options);
      if (live.outcome !== "live_failed_before_start") return live;
      notice = live.notice ?? null;
    }
    const access = await this.remote.status();
    if (access.state === "unavailable")
      return result("unavailable", {
        error: `Unavailable: ${access.message ?? "the Figma connection could not start."}`,
        notice,
      });
    if (access.state !== "ready")
      return result("needs_sign_in", {
        error: "Allow saving to Figma first (Settings → FigCraft).",
        notice,
      });

    const latest = await this.rest.getJson<FigmaRestFile>(
      meta.accountId,
      `/v1/files/${meta.fileKey}`,
      {
        depth: 1,
      },
    );
    // A save in progress already took the version check before its first batch.
    if (!meta.pending && !options.force && latest.version && latest.version !== meta.version)
      return result("version_changed", {
        error: "This file changed in Figma since you opened it.",
      });

    const mtime = (await stat(file)).mtimeMs;
    if (!meta.pending || meta.pending.sourceMtime_ms !== mtime) {
      const baseline = JSON.parse(
        await readFile(path.join(dir, "baseline.json"), "utf8"),
      ) as FigcraftDocumentJson;
      const current = await this.cli.toJson(file);
      const plan = planSave({ baseline, current, idMap: meta.idMap });
      if (plan.ops.length === 0)
        return result("nothing_to_save", {
          notSaved: plan.notSaved,
          fileUrl,
          batchesDone: 0,
          batchesTotal: 0,
        });
      meta.pending = {
        sourceMtime_ms: mtime,
        batches: splitBatches(plan.ops),
        done: 0,
        notSaved: plan.notSaved,
      };
      await writeMeta(dir, meta);
    }
    const pending = meta.pending;
    options.onProgress(pending.done, pending.batches.length);
    while (pending.done < pending.batches.length) {
      const batch = pending.batches[pending.done];
      // Layers earlier batches made are in idMap, so their children find them.
      const created = { ...meta.idMap };
      try {
        const response = await this.remote.useFigma({
          fileKey: meta.fileKey,
          code: scriptFor(batch, created),
          description: `JAgentDesk FigCraft: save ${batch.length} change${batch.length === 1 ? "" : "s"} to ${meta.name} (batch ${pending.done + 1} of ${pending.batches.length})`,
        });
        if (response.isError) {
          const text = response.content
            .map((block) => block.text ?? "")
            .join(" ")
            .trim();
          throw new Error(text || "Figma refused the change.");
        }
        Object.assign(meta.idMap, createdFromResult(response.content));
        pending.done += 1;
        await writeMeta(dir, meta);
        options.onProgress(pending.done, pending.batches.length);
      } catch (error) {
        await writeMeta(dir, meta);
        const unknown = error instanceof FigmaRemoteOutcomeUnknownError;
        return result("failed", {
          error: `${error instanceof Error ? error.message : String(error)}${unknown ? " Check the file in Figma before you retry." : ""}`,
        });
      }
    }
    // Done: what was saved becomes the baseline; Figma's new version the comparison point.
    const current = await this.cli.toJson(file);
    await writeFile(path.join(dir, "baseline.json"), JSON.stringify(current));
    const after = await this.rest
      .getJson<FigmaRestFile>(meta.accountId, `/v1/files/${meta.fileKey}`, { depth: 1 })
      .catch(() => latest);
    const done = {
      batchesDone: pending.done,
      batchesTotal: pending.batches.length,
      notSaved: pending.notSaved,
    };
    meta.version = after.version ?? meta.version;
    meta.lastModified = after.lastModified ?? meta.lastModified;
    meta.pending = null;
    await writeMeta(dir, meta);
    return { outcome: "saved", ...done, fileUrl, error: null, notice };
  }

  /**
   * Save to Figma over Live sync: same version check and "Not saved to Figma" list, NodeChanges
   * batches on one multiplayer connection, no Codex. A failure before the first batch reports
   * `live_failed_before_start` so the caller falls back to the official path.
   */
  private async saveLive(
    file: string,
    meta: FigmaFileMeta,
    options: { force: boolean; onProgress: (done: number, total: number) => void },
  ): Promise<FigmaSaveResult> {
    const live = this.live as LiveSync;
    const dir = path.dirname(file);
    const fileUrl = `https://www.figma.com/design/${meta.fileKey}`;
    const latest = await this.rest.getJson<FigmaRestFile>(
      meta.accountId,
      `/v1/files/${meta.fileKey}`,
      {
        depth: 1,
      },
    );
    const base = {
      batchesDone: 0,
      batchesTotal: 0,
      notSaved: [] as FigcraftFigmaNotSaved[],
      fileUrl: null,
    };
    if (!meta.pending && !options.force && latest.version && latest.version !== meta.version)
      return {
        outcome: "version_changed",
        ...base,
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
          error: "Retry the Live sync save that stopped before changing the design again.",
        };
      const baseline = JSON.parse(
        await readFile(path.join(dir, "baseline.json"), "utf8"),
      ) as FigcraftDocumentJson;
      const plan = planLiveSave({
        baseline,
        current: await this.cli.toJson(file),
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
    const startedAt = pending.done;
    options.onProgress(pending.done, total);
    try {
      await live.send({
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
      const notice = await live.failed(meta.accountId, error);
      if (pending.done === 0 && startedAt === 0) {
        // Nothing reached Figma: drop the Live plan so the official path plans its own.
        meta.pending = null;
        await writeMeta(dir, meta);
        return { outcome: "live_failed_before_start", ...base, error: notice, notice };
      }
      await writeMeta(dir, meta);
      return {
        outcome: "failed",
        ...base,
        batchesDone: pending.done,
        batchesTotal: total,
        notSaved: dedupe(pending.notSaved),
        error: notice,
        notice,
      };
    }
    const current = await this.cli.toJson(file);
    await writeFile(path.join(dir, "baseline.json"), JSON.stringify(current));
    const after = await this.rest
      .getJson<FigmaRestFile>(meta.accountId, `/v1/files/${meta.fileKey}`, { depth: 1 })
      .catch(() => latest);
    meta.version = after.version ?? meta.version;
    meta.lastModified = after.lastModified ?? meta.lastModified;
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

interface RestComment {
  id: string;
  message?: string;
  user?: { handle?: string };
  client_meta?: { node_id?: string } | null;
  created_at?: string;
  resolved_at?: string | null;
}

function toComment(comment: RestComment): FigcraftFigmaComment {
  return {
    id: comment.id,
    author: comment.user?.handle ?? "",
    message: comment.message ?? "",
    nodeId: comment.client_meta?.node_id ?? null,
    createdAt_ms: comment.created_at ? Date.parse(comment.created_at) : 0,
    resolved: Boolean(comment.resolved_at),
  };
}

function splitBatches(ops: SaveOp[]): SaveOp[][] {
  const batches: SaveOp[][] = [];
  let batch: SaveOp[] = [];
  let bytes = 0;
  for (const op of ops) {
    const size = Buffer.byteLength(op.code, "utf8");
    if (batch.length >= MAX_OPS_PER_BATCH || (batch.length > 0 && bytes + size > MAX_BATCH_BYTES)) {
      batches.push(batch);
      batch = [];
      bytes = 0;
    }
    batch.push(op);
    bytes += size;
  }
  if (batch.length) batches.push(batch);
  return batches;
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
