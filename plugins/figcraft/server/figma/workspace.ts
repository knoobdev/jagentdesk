import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  FigcraftFigmaBrowseEntry,
  FigcraftFigmaComment,
  FigcraftFigmaNotSaved,
} from "@jagentdesk/protocol/figcraft/rpc-schemas";
import { writeJsonFileAtomic } from "../../../../packages/server/src/server/plugins/builtin/host-api.js";
import type { FigcraftCli, FigcraftDocumentJson } from "../cli.js";
import type { FigmaAccounts } from "./accounts.js";
import { FigmaRemoteOutcomeUnknownError, type FigmaRemote } from "./remote.js";
import { FigmaError, parseFigmaFileKey, parseFigmaTeamId, type FigmaRestClient } from "./rest.js";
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
// `<root>/figma/<accountId>/<fileKey>/`: `source.json` (the REST file JSON, images in
// `images/<imageRef>.png` beside it, the layout `figcraft-cli` reads), `<name>.figcraft` (what the
// editor and agents change), `baseline.json` (FigCraft JSON of the version Figma has) and
// `meta.json` (version, FigCraft id → Figma id, a Save to Figma still in progress). Save (⌘S)
// writes only the working copy; Save to Figma sends the diff as `use_figma` batches.

const MAX_OPS_PER_BATCH = 20;
const MAX_BATCH_BYTES = 40 * 1024;

interface PendingSave {
  /** mtime of the working copy the plan was made from. */
  sourceMtime_ms: number;
  batches: SaveOp[][];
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
}

export interface FigmaSaveResult {
  outcome: string;
  batchesDone: number;
  batchesTotal: number;
  notSaved: FigcraftFigmaNotSaved[];
  fileUrl: string | null;
  error: string | null;
}

export class FigmaWorkspace {
  constructor(
    private readonly root: string,
    private readonly accounts: FigmaAccounts,
    private readonly rest: FigmaRestClient,
    private readonly cli: FigcraftCli,
    private readonly remote: FigmaRemote,
    private readonly hostName: () => string,
  ) {}

  private fileDir(accountId: string, fileKey: string): string {
    return path.join(this.root, accountId, fileKey);
  }

  /** Working copies on this host, for the file list. */
  async workingCopies(): Promise<{ path: string; meta: FigmaFileMeta }[]> {
    const out: { path: string; meta: FigmaFileMeta }[] = [];
    if (!existsSync(this.root)) return out;
    for (const account of await readdir(this.root, { withFileTypes: true })) {
      if (!account.isDirectory()) continue;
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

  /** Fetches the file (per page when `pageIds` is set), its image fills, and imports it. */
  async open(input: {
    accountId: string;
    fileKey: string;
    pageIds?: string[];
    teamName?: string | null;
  }): Promise<{ path: string; notes: string[] }> {
    const fileKey = parseFigmaFileKey(input.fileKey);
    if (!fileKey) throw new FigmaError("invalid_input", "Paste a Figma file URL or file key.");
    const dir = this.fileDir(input.accountId, fileKey);
    const rest = await this.rest.getJson<FigmaRestFile>(input.accountId, `/v1/files/${fileKey}`, {
      ids: input.pageIds?.length ? input.pageIds.join(",") : undefined,
    });
    if (!rest.document) throw new FigmaError("figma_error", "Figma returned no document.");
    await rm(dir, { recursive: true, force: true });
    await mkdir(path.join(dir, "images"), { recursive: true });
    await this.downloadImages(input.accountId, fileKey, rest.document, path.join(dir, "images"));
    const source = path.join(dir, "source.json");
    await writeFile(source, JSON.stringify(rest));
    const name = safeName(rest.name ?? fileKey);
    const working = path.join(dir, `${name}.figcraft`);
    const notes = await this.cli.convert(source, working);
    const baseline = await this.cli.toJson(working);
    await writeFile(path.join(dir, "baseline.json"), JSON.stringify(baseline));
    const meta: FigmaFileMeta = {
      accountId: input.accountId,
      fileKey,
      name,
      teamName: input.teamName ?? this.accounts.get(input.accountId).teams[0]?.name ?? null,
      version: rest.version ?? "",
      lastModified: rest.lastModified ?? null,
      openedAt_ms: Date.now(),
      idMap: mapFigmaIds(rest, baseline),
      pending: null,
    };
    await writeMeta(dir, meta);
    return { path: working, notes };
  }

  /** Image fills the opened nodes use, saved where `figcraft-cli` looks for them. */
  private async downloadImages(
    accountId: string,
    fileKey: string,
    document: FigmaRestNode,
    into: string,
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
    );
    for (const ref of refs) {
      const url = images.meta?.images?.[ref];
      if (!url || !/^[A-Za-z0-9]+$/.test(ref)) continue;
      await writeFile(path.join(into, `${ref}.png`), await this.rest.getBytes(url));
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
    const access = await this.remote.status();
    if (access.state === "unavailable")
      return result("unavailable", {
        error: `Unavailable: install Claude Code or Codex on ${this.hostName()}`,
      });
    if (access.state !== "ready")
      return result("needs_sign_in", {
        error: "Allow saving to Figma first (Settings → FigCraft).",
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
    return { outcome: "saved", ...done, fileUrl, error: null };
  }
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
