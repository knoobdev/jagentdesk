import { existsSync, readFileSync, statSync, unwatchFile, watchFile, type Stats } from "node:fs";
import { createRequire } from "node:module";
import { mkdir, open, readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { Logger } from "pino";
import type {
  FigcraftFile,
  FigcraftStatus,
  FigcraftWebFile,
} from "@jagentdesk/protocol/figcraft/rpc-schemas";
import {
  writeFileAtomic,
  type BuiltinProjectAccess,
  type SecretStore,
} from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import { FigmaAccounts } from "./figma/accounts.js";
import { FigmaSync } from "./figma/live/live-sync.js";
import { findPage, pageUnits } from "./figma/paged-copy.js";
import { FigmaWebApi } from "./figma/web-api.js";
import { FigmaWorkspace, PAGE_JOB_PREVIEW, type PagedCopy } from "./figma/workspace.js";
import {
  engineAvailability,
  FIGCRAFT_ENGINE_VERSION,
  FigcraftEngine,
  FigcraftEngineError,
  type FigcraftInfo,
  type NativeModule,
} from "./engine.js";
import { FigcraftMcpPool } from "./mcp-agents.js";

// The FigCraft built-in's daemon service (spec 48): engine state, design files on this host
// (workspace projects, the `Designs` folder, Figma working copies), previews, exports, the web
// build for the app's editor, Figma accounts and the agents' MCP pool. Data lives in
// `<home>/builtin-plugins/figcraft/`. FigCraft itself ships with JAgentDesk (ADR-0088): the
// engine is `@jagentdesk/figcraft-native` and the editor `@jagentdesk/figcraft-web`; nothing is
// downloaded.

export class FigcraftError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "FigcraftError";
  }
}

const SCAN_MAX_DEPTH = 4;
const SCAN_MAX_DIRS = 4000;
const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  ".next",
  ".expo",
  "target",
  ".venv",
]);
const RENDER_CACHE_ENTRIES = 96;
const INFO_CACHE_ENTRIES = 16;
const LIST_CACHE_MS = 10_000;
const WEB_SLICE_BYTES = 2 * 1024 * 1024;
const requireFromHere = createRequire(import.meta.url);
const DESIGN_EXTENSIONS = new Set([".figcraft"]);
const IMPORT_EXTENSIONS = new Set([".figcraft", ".fig", ".json", ".svg"]);

export interface FigcraftServiceOptions {
  /** `<home>/builtin-plugins/figcraft`. */
  rootDir: string;
  secrets: SecretStore;
  logger: Logger;
  projects: () => BuiltinProjectAccess | undefined;
  hostName: () => string;
  /** Test seam: a loaded engine module instead of `@jagentdesk/figcraft-native`. */
  native?: () => NativeModule;
  /** Test seam: the editor's web build folder instead of `@jagentdesk/figcraft-web`'s `dist`. */
  webDir?: string | null;
  fetchImpl?: typeof fetch;
  mcpIdleMs?: number;
}

export class FigcraftService {
  readonly engine: FigcraftEngine;
  readonly designsDir: string;
  readonly accounts: FigmaAccounts;
  readonly web: FigmaWebApi;
  readonly sync: FigmaSync;
  readonly figma: FigmaWorkspace;
  /** Figma imports in progress by the app's `openId`, for `figcraft.figma.open.cancel`. */
  readonly figmaOpens = new Map<string, AbortController>();
  readonly mcp: FigcraftMcpPool;
  private readonly statusListeners = new Set<(status: FigcraftStatus) => void>();
  private readonly renderCache = new Map<string, Buffer>();
  private readonly infoCache = new Map<string, Promise<FigcraftInfo>>();
  /** Running all-pages renders by file, mtime and scale (`pageBatch`). */
  private readonly pageBatches = new Map<string, Promise<Map<string, Promise<Buffer>>>>();
  /** Page previews of paged Figma copies being drawn, by render key. */
  private readonly pagedRenders = new Map<string, Promise<Buffer>>();
  private listCache: { at: number; files: FigcraftFile[] } | null = null;
  private readonly watchers = new Map<string, Set<(mtime: number | null) => void>>();
  /** mtimes this service wrote itself, so a Save does not report "changed on disk". */
  private readonly ownWrites = new Map<string, number>();

  constructor(private readonly options: FigcraftServiceOptions) {
    this.designsDir = path.join(options.rootDir, "Designs");
    this.engine = new FigcraftEngine({
      tmpRoot: path.join(options.rootDir, "tmp"),
      fontStoreDir: path.join(options.rootDir, "font-store"),
      load: options.native,
    });
    // ADR-0089: a Figma sign-in (web session + sync channel) is the only way to Figma. The
    // Codex download v0.12.11–12 kept in `<root>/codex/` is no longer used and is left on disk.
    this.web = new FigmaWebApi({ fetchImpl: options.fetchImpl });
    this.accounts = new FigmaAccounts(
      path.join(options.rootDir, "figma"),
      options.secrets,
      this.web,
    );
    this.sync = new FigmaSync(this.accounts);
    this.figma = new FigmaWorkspace(
      path.join(options.rootDir, "figma", "files"),
      this.accounts,
      this.web,
      this.engine,
      this.sync,
    );
    this.mcp = new FigcraftMcpPool({
      native: () => this.engine.module(),
      version: FIGCRAFT_ENGINE_VERSION,
      dataDir: options.rootDir,
      fallbackRoot: this.designsDir,
      logger: options.logger,
      idleMs: options.mcpIdleMs,
    });
  }

  hostName(): string {
    return this.options.hostName();
  }

  onStatus(listener: (status: FigcraftStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  /**
   * The engine's state (`ready`, or `unsupported` / `failed` when this build has no module for
   * the host) and the editor's web build. Checks files only; the module loads on first use.
   */
  status(): FigcraftStatus {
    const engine = this.options.native
      ? { state: "ready" as const, error: null }
      : engineAvailability();
    const web = this.webBuild();
    return {
      state: engine.state,
      version: web?.version ?? FIGCRAFT_ENGINE_VERSION,
      os: process.platform,
      arch: process.arch,
      receivedBytes: null,
      totalBytes: null,
      error: engine.error,
      webFiles: engine.state === "ready" ? (web?.files ?? []) : [],
      designsDir: this.designsDir,
    };
  }

  private publishStatus(): FigcraftStatus {
    const status = this.status();
    for (const listener of this.statusListeners) listener(status);
    return status;
  }

  /** Plugin turned on: learn the MCP tools (cached per engine version, so no module load). */
  async start(): Promise<void> {
    await mkdir(this.options.rootDir, { recursive: true });
    this.engine.start();
    await this.accounts.migrate();
    if (this.status().state !== "ready") return;
    await this.mcp.loadTools().catch((error) => {
      this.options.logger.warn(
        { err: error instanceof Error ? error.message : String(error) },
        "figcraft MCP tool list failed",
      );
    });
  }

  /** `figcraft.install.retry`: there is nothing to install any more; report the state again. */
  async retryInstall(): Promise<FigcraftStatus> {
    const status = this.publishStatus();
    if (status.state === "ready") await this.mcp.loadTools().catch(() => undefined);
    return status;
  }

  /** Plugin turned off: close every open document, agent session and watcher; files stay. */
  async stop(): Promise<void> {
    await this.mcp.stopAll();
    this.figma.presence.stopAll();
    this.engine.stop();
    for (const file of this.watchers.keys()) unwatchFile(file);
    this.watchers.clear();
    this.renderCache.clear();
  }

  private requireReady(): void {
    const status = this.status();
    if (status.state !== "ready")
      throw new FigcraftError(
        "not_installed",
        status.state === "unsupported"
          ? `FigCraft is not available for ${status.os}/${status.arch}.`
          : `FigCraft is missing from this build: ${status.error ?? "no engine"}`,
      );
  }

  // ── roots and files ──

  private async projectRoots(): Promise<{ id: string; name: string; root: string }[]> {
    const projects = (await this.options.projects()?.list()) ?? [];
    return projects
      .filter((project) => project.rootPath && existsSync(project.rootPath))
      .map((project) => ({ id: project.projectId, name: project.name, root: project.rootPath }));
  }

  private figmaRoot(): string {
    return path.join(this.options.rootDir, "figma", "files");
  }

  /** A path the plugin may read and write: inside a project, Designs, or a Figma working copy. */
  async resolveDesignPath(file: string): Promise<string> {
    const resolved = path.resolve(file);
    const roots = [
      this.designsDir,
      this.figmaRoot(),
      ...(await this.projectRoots()).map((project) => project.root),
    ];
    if (
      !roots.some((root) => resolved === root || resolved.startsWith(path.resolve(root) + path.sep))
    )
      throw new FigcraftError("outside_roots", "This file is not in a workspace or in Designs.");
    return resolved;
  }

  async listFiles(input: { workspaceId?: string | null; query?: string }): Promise<FigcraftFile[]> {
    if (!this.listCache || Date.now() - this.listCache.at > LIST_CACHE_MS) {
      this.listCache = { at: Date.now(), files: await this.scanFiles() };
    }
    const query = input.query?.trim().toLowerCase();
    return this.listCache.files.filter(
      (file) =>
        (!input.workspaceId || file.source !== "workspace" || file.groupId === input.workspaceId) &&
        (!query || file.name.toLowerCase().includes(query)),
    );
  }

  private invalidateList(): void {
    this.listCache = null;
  }

  private async scanFiles(): Promise<FigcraftFile[]> {
    const files: FigcraftFile[] = [];
    for (const project of await this.projectRoots()) {
      for (const file of await findDesigns(project.root))
        files.push(await describe(file, "workspace", project.id, project.name));
    }
    await mkdir(this.designsDir, { recursive: true });
    for (const file of await findDesigns(this.designsDir))
      files.push(await describe(file, "designs", null, "Designs"));
    for (const copy of await this.figma.workingCopies()) {
      const paged = copy.meta.layout === "pages";
      if (!paged && !existsSync(copy.path)) continue;
      const described = await describe(
        // A paged copy's listed path is not a file: its meta says when a page last changed.
        paged ? path.join(path.dirname(copy.path), "meta.json") : copy.path,
        "figma",
        copy.meta.accountId,
        copy.meta.teamName ?? this.accountLabel(copy.meta.accountId),
      );
      files.push({
        ...described,
        path: copy.path,
        name: copy.meta.name,
        ...(paged
          ? { size: (copy.meta.pages ?? []).reduce((sum, page) => sum + page.bytes, 0) }
          : {}),
        figmaFileKey: copy.meta.fileKey,
      });
    }
    return files.sort((a, b) => b.mtime_ms - a.mtime_ms);
  }

  private accountLabel(accountId: string): string {
    return this.accounts.list().find((account) => account.id === accountId)?.handle ?? "Figma";
  }

  /**
   * The design's bytes; with `page` (a page name, spec 48.2: a page tile was clicked) a copy whose
   * current page is that page, so the editor opens on it. The file on disk is not changed.
   */
  async readFile(
    file: string,
    page?: string | null,
    part?: number | null,
  ): Promise<{
    name: string;
    bytes: Buffer;
    mtime_ms: number;
    page: string | null;
    part: number | null;
  }> {
    const resolved = await this.resolveDesignPath(file);
    const paged = await this.figma.pagedCopy(resolved);
    if (paged) {
      // Only the page asked for (the first without one): a page at a time, like Figma.
      const doc = await this.figma.pageDocument(paged, page, part);
      return {
        name: `${paged.meta.name}.figcraft`,
        bytes: await readFile(doc.path),
        mtime_ms: (await stat(doc.path)).mtimeMs,
        page: doc.page.name,
        part: doc.page.part?.n ?? null,
      };
    }
    const info = await stat(resolved).catch(() => null);
    if (!info?.isFile()) throw new FigcraftError("not_found", "This design no longer exists.");
    let bytes: Buffer | null = null;
    if (page && path.extname(resolved).toLowerCase() === ".figcraft") {
      const index = (await this.inspect(resolved)).pages.findIndex((entry) => entry.name === page);
      if (index > 0) bytes = await this.engine.withCurrentPage(resolved, index);
    }
    return {
      name: path.basename(resolved),
      bytes: bytes ?? (await readFile(resolved)),
      mtime_ms: info.mtimeMs,
      page: null,
      part: null,
    };
  }

  /** What the HTTP download route needs to stream a design (`figcraft.files.read {stream}`). */
  async describeForStream(
    file: string,
    page?: string | null,
    part?: number | null,
  ): Promise<{
    absolutePath: string;
    name: string;
    size: number;
    mtime_ms: number;
    page: string | null;
    part: number | null;
  }> {
    const resolved = await this.resolveDesignPath(file);
    const paged = await this.figma.pagedCopy(resolved);
    const target = paged ? await this.figma.pageDocument(paged, page, part) : null;
    const absolutePath = target?.path ?? resolved;
    const info = await stat(absolutePath).catch(() => null);
    if (!info?.isFile()) throw new FigcraftError("not_found", "This design no longer exists.");
    return {
      absolutePath,
      name: paged ? `${paged.meta.name}.figcraft` : path.basename(resolved),
      size: info.size,
      mtime_ms: info.mtimeMs,
      page: target?.page.name ?? null,
      part: target?.page.part?.n ?? null,
    };
  }

  /** Atomic write (temp file + rename); `conflict` when the disk has a newer version. */
  async writeFile(input: {
    path: string;
    bytes: Buffer;
    expectedMtime_ms?: number | null;
    /** A paged Figma copy: the page whose document this is. */
    page?: string | null;
    /** Its part, for a page kept in parts (spec 48.2a). */
    part?: number | null;
  }) {
    const listed = await this.resolveDesignPath(input.path);
    const paged = await this.figma.pagedCopy(listed);
    if (paged && !input.page)
      throw new FigcraftError(
        "invalid_input",
        "This Figma file is kept page by page; update the app to save it.",
      );
    const page = paged ? this.figma.page(paged, input.page, input.part) : null;
    const resolved = page?.doc ?? listed;
    if (
      !DESIGN_EXTENSIONS.has(path.extname(resolved).toLowerCase()) &&
      path.extname(resolved) !== ".json"
    )
      throw new FigcraftError("invalid_input", "Designs are saved as .figcraft files.");
    if (input.expectedMtime_ms != null) {
      const info = await stat(resolved).catch(() => null);
      if (info && Math.abs(info.mtimeMs - input.expectedMtime_ms) > 1)
        throw new FigcraftError("conflict", "This file changed on disk since it was opened.");
    }
    await writeFileAtomic(resolved, input.bytes);
    const mtime = (await stat(resolved)).mtimeMs;
    this.ownWrites.set(resolved, mtime);
    if (paged && page) await this.figma.pageEdited(paged, page.page);
    this.invalidateList();
    return { mtime_ms: mtime };
  }

  private async targetDir(workspaceId?: string | null): Promise<string> {
    if (!workspaceId) {
      await mkdir(this.designsDir, { recursive: true });
      return this.designsDir;
    }
    const project = (await this.projectRoots()).find((entry) => entry.id === workspaceId);
    if (!project) throw new FigcraftError("not_found", "No such workspace on this host.");
    return project.root;
  }

  async createFile(input: { name: string; workspaceId?: string | null }): Promise<FigcraftFile> {
    this.requireReady();
    const dir = await this.targetDir(input.workspaceId);
    const target = uniquePath(dir, `${cleanName(input.name) || "Untitled"}.figcraft`);
    await this.engine.createEmpty(target);
    this.invalidateList();
    return this.describeTarget(target, input.workspaceId);
  }

  async importFile(input: {
    name: string;
    bytes: Buffer;
    workspaceId?: string | null;
  }): Promise<FigcraftFile> {
    this.requireReady();
    const ext = path.extname(input.name).toLowerCase();
    if (!IMPORT_EXTENSIONS.has(ext))
      throw new FigcraftError("invalid_input", "Import a .figcraft, .fig, .json or .svg file.");
    const dir = await this.targetDir(input.workspaceId);
    const base = cleanName(path.basename(input.name, ext)) || "Imported";
    const target = uniquePath(dir, `${base}.figcraft`);
    if (ext === ".figcraft") await writeFileAtomic(target, input.bytes);
    else await this.engine.importBytes(input.bytes, input.name, target);
    this.invalidateList();
    return this.describeTarget(target, input.workspaceId);
  }

  private async describeTarget(target: string, workspaceId?: string | null): Promise<FigcraftFile> {
    if (!workspaceId) return describe(target, "designs", null, "Designs");
    const project = (await this.projectRoots()).find((entry) => entry.id === workspaceId);
    return describe(target, "workspace", workspaceId, project?.name ?? "Workspace");
  }

  async inspect(file: string) {
    this.requireReady();
    const resolved = await this.resolveDesignPath(file);
    const paged = await this.figma.pagedCopy(resolved);
    if (paged)
      // The page list is the import's: no engine, nothing opened.
      return {
        name: paged.meta.name,
        // A page kept in parts lists each part (spec 48.2a: "Part n of m · frames").
        pages: pageUnits(paged.meta.pages).map((page) => ({
          id: page.index,
          name: page.name,
          nodes: page.nodes,
          part: page.part ? { n: page.part.n, m: page.part.m, frames: page.part.frames } : null,
        })),
        mtime_ms: (await stat(path.join(paged.dir, "meta.json"))).mtimeMs,
      };
    const mtime = (await stat(resolved)).mtimeMs;
    const info = await this.info(resolved, mtime);
    return { name: info.name, pages: info.pages, mtime_ms: mtime };
  }

  /**
   * The engine's `info`, cached by file and mtime: a 12 MB design takes seconds and over a GB to
   * read, and the import's previews already read it, so the grid's page list is instant after.
   */
  private info(file: string, mtime: number): Promise<FigcraftInfo> {
    const key = `${file}\u0000${mtime}`;
    let cached = this.infoCache.get(key);
    if (!cached) {
      cached = this.engine.info(file);
      cached.catch(() => this.infoCache.delete(key));
      this.infoCache.set(key, cached);
      while (this.infoCache.size > INFO_CACHE_ENTRIES) {
        const oldest = this.infoCache.keys().next().value;
        if (oldest === undefined) break;
        this.infoCache.delete(oldest);
      }
    }
    return cached;
  }

  /**
   * PNG of one page, cached by file mtime, page and scale. A page of a `.figcraft` file that is
   * not cached starts (or joins) one render of every page of that file (`renderAllPages`), so a
   * grid of 21 tiles reads the file once instead of 21 times.
   */
  async render(input: { path: string; page?: string | null; part?: number | null; scale: number }) {
    this.requireReady();
    const resolved = await this.resolveDesignPath(input.path);
    const paged = await this.figma.pagedCopy(resolved);
    if (paged)
      return this.renderPagedPage(paged, input.page ?? null, input.scale, input.part ?? null);
    const mtime = (await stat(resolved)).mtimeMs;
    const key = renderKey(resolved, mtime, input.page ?? "", input.scale);
    const cached = this.renderCache.get(key);
    if (cached) return { png: cached, empty: cached.length === 0, mtime_ms: mtime };
    const batched =
      input.page && path.extname(resolved).toLowerCase() === ".figcraft"
        ? (await this.pageBatch(resolved, mtime, input.scale)).get(input.page)
        : undefined;
    const png = await (batched ?? this.renderOne(resolved, input.page ?? null, input.scale));
    this.cacheRender(key, png);
    return { png, empty: png.length === 0, mtime_ms: mtime };
  }

  /**
   * Every page's preview at `scale` from one engine call (spec 48.2c), each cached the
   * moment it is drawn; `onPage` follows along (the import's `Rendering previews n/N`).
   */
  async renderAllPages(
    file: string,
    scale: number,
    onPage?: (page: string, done: number, total: number) => void,
  ): Promise<void> {
    this.requireReady();
    const resolved = await this.resolveDesignPath(file);
    const paged = await this.figma.pagedCopy(resolved);
    if (paged) return this.renderPagedPages(paged, scale, onPage);
    const mtime = (await stat(resolved)).mtimeMs;
    const pages = await this.pageBatch(resolved, mtime, scale);
    onPage?.("", 0, pages.size);
    let done = 0;
    await Promise.all(
      [...pages.entries()].map(async ([name, png]) => {
        await png.catch(() => undefined);
        onPage?.(name, ++done, pages.size);
      }),
    );
  }

  /** One render of every page of `file` at `scale`, shared by every caller while it runs. */
  private pageBatch(
    file: string,
    mtime: number,
    scale: number,
  ): Promise<Map<string, Promise<Buffer>>> {
    const key = renderKey(file, mtime, "", scale);
    const running = this.pageBatches.get(key);
    if (running) return running;
    const started = (async () => {
      const info = await this.info(file, mtime);
      const waiting = new Map<
        string,
        { resolve: (png: Buffer) => void; reject: (error: unknown) => void }
      >();
      const results = new Map<string, Promise<Buffer>>();
      const drawn: { index: number; name: string }[] = [];
      for (const [index, page] of info.pages.entries()) {
        if (results.has(page.name)) continue;
        results.set(
          page.name,
          new Promise<Buffer>((resolve, reject) => waiting.set(page.name, { resolve, reject })),
        );
        // Silences an unobserved rejection; callers still see it through `results`.
        results.get(page.name)?.catch(() => undefined);
        if (page.nodes > 0) drawn.push({ index, name: page.name });
      }
      const settle = (name: string, png: Buffer) => {
        this.cacheRender(renderKey(file, mtime, name, scale), png);
        waiting.get(name)?.resolve(png);
      };
      for (const page of info.pages) if (page.nodes === 0) settle(page.name, Buffer.alloc(0));
      void this.engine
        .renderPages(file, drawn, scale, (page, png) => settle(page.name, png))
        // Pages the run did not draw (a step failed): one render each, as before.
        .then(async (left) => {
          for (const page of left)
            await this.renderOne(file, page.name, scale).then(
              (png) => settle(page.name, png),
              (error: unknown) => waiting.get(page.name)?.reject(error),
            );
          return left;
        })
        .catch((error: unknown) => {
          for (const entry of waiting.values()) entry.reject(error);
        })
        .finally(() => this.pageBatches.delete(key));
      return results;
    })();
    started.catch(() => this.pageBatches.delete(key));
    this.pageBatches.set(key, started);
    return started;
  }

  private async renderOne(file: string, page: string | null, scale: number): Promise<Buffer> {
    try {
      return await this.engine.render(file, { page, scale });
    } catch (error) {
      if (error instanceof FigcraftEngineError && error.code === "empty_page")
        return Buffer.alloc(0);
      throw error;
    }
  }

  private cacheRender(key: string, png: Buffer): void {
    this.renderCache.set(key, png);
    while (this.renderCache.size > RENDER_CACHE_ENTRIES) {
      const oldest = this.renderCache.keys().next().value;
      if (oldest === undefined) break;
      this.renderCache.delete(oldest);
    }
  }

  async export(file: string, format: string, page?: string | null, part?: number | null) {
    this.requireReady();
    const resolved = await this.resolveDesignPath(file);
    const paged = await this.figma.pagedCopy(resolved);
    if (!paged) return this.engine.export(resolved, format);
    // A paged copy exports one page's document (the whole file would need every page at once).
    const doc = await this.figma.pageDocument(paged, page, part);
    const exported = await this.engine.export(doc.path, format);
    const suffix = doc.page.part ? ` (part ${doc.page.part.n})` : "";
    return {
      ...exported,
      name: `${paged.meta.name} - ${cleanName(doc.page.name)}${suffix}.${format}`,
    };
  }

  // ── paged Figma copies (spec 48.2c: a page at a time) ──

  /** A page's preview, from the page's own document or `.fig`; cached by that file's mtime. */
  private async renderPagedPage(
    paged: PagedCopy,
    page: string | null,
    scale: number,
    part: number | null,
  ) {
    const entry = findPage(paged.meta.pages, page, part);
    if (!entry?.dir || entry.nodes === 0)
      return { png: Buffer.alloc(0), empty: true, mtime_ms: null as number | null };
    const n = entry.part?.n ?? null;
    const source = this.figma.pagePreviewSource(paged, entry.name, n);
    // Synchronous, so pages queued together reach the page work queue in call order.
    const mtime = statSync(source).mtimeMs;
    const key = renderKey(source, mtime, entry.name, scale);
    let png = this.renderCache.get(key);
    if (!png) {
      const running = this.pagedRenders.get(key);
      const rendering =
        running ??
        this.figma.pageJob(
          PAGE_JOB_PREVIEW,
          async () =>
            this.renderCache.get(key) ?? this.figma.pagePreview(paged, entry.name, scale, n),
          entry.bytes,
        );
      if (!running) {
        this.pagedRenders.set(key, rendering);
        void rendering.finally(() => this.pagedRenders.delete(key)).catch(() => undefined);
      }
      png = await rendering;
      this.cacheRender(key, png);
      // Drawn from the `.fig`, the page got its document in the same step: the same picture.
      const after = this.figma.pagePreviewSource(paged, entry.name, n);
      if (after !== source)
        this.cacheRender(renderKey(after, statSync(after).mtimeMs, entry.name, scale), png);
    }
    return { png, empty: png.length === 0, mtime_ms: mtime as number | null };
  }

  /**
   * Every page's preview, one page document at a time, the smallest pages first so the grid
   * fills quickly and the biggest page is the most memory any step needs (spec 48.2c).
   */
  private async renderPagedPages(
    paged: PagedCopy,
    scale: number,
    onPage?: (page: string, done: number, total: number) => void,
  ): Promise<void> {
    const pages = pageUnits(paged.meta.pages).sort(
      (a, b) => a.bytes - b.bytes || a.index - b.index,
    );
    let done = 0;
    onPage?.("", 0, pages.length);
    // Queued together; the page work queue draws them lightest first.
    await Promise.all(
      pages.map(async (page) => {
        await this.renderPagedPage(paged, page.name, scale, page.part?.n ?? null).catch(
          (error: unknown) =>
            this.options.logger.warn(
              { err: error instanceof Error ? error.message : String(error), page: page.index },
              "figcraft page preview failed",
            ),
        );
        onPage?.(page.name, ++done, pages.length);
      }),
    );
  }

  // ── web build ──

  /**
   * The editor's web builds that ship with JAgentDesk (`@jagentdesk/figcraft-web`'s `dist`, built
   * in CI): `dist/manifest.json` lists every file of `threaded/` and `single/`. Null when this
   * build has none; the editor is then unavailable and nothing is downloaded.
   */
  private webBuild(): { dir: string; version: string; files: FigcraftWebFile[] } | null {
    const dir = this.options.webDir === undefined ? bundledWebDir() : this.options.webDir;
    if (!dir) return null;
    try {
      const manifest = JSON.parse(
        readFileSync(path.join(dir, "manifest.json"), "utf8"),
      ) as WebManifest;
      const files = Object.entries(manifest.builds ?? {}).flatMap(([build, entry]) =>
        (entry.files ?? []).map((file) => ({
          name: `${build}/${file.name}`,
          size: file.size,
          sha256: file.sha256,
        })),
      );
      return { dir, version: manifest.version ?? FIGCRAFT_ENGINE_VERSION, files };
    } catch {
      return null;
    }
  }

  async webAsset(input: { name: string; offset?: number; length?: number }) {
    this.requireReady();
    const web = this.webBuild();
    if (!web) throw new FigcraftError("not_found", "This build has no FigCraft editor.");
    const entry = web.files.find((file) => file.name === input.name);
    if (!entry || input.name.split("/").some((part) => part === ".." || part === ""))
      throw new FigcraftError("not_found", `The FigCraft web build has no ${input.name}.`);
    const offset = Math.max(0, Math.floor(input.offset ?? 0));
    const length = Math.min(
      Math.max(1, Math.floor(input.length ?? WEB_SLICE_BYTES)),
      WEB_SLICE_BYTES,
    );
    const file = path.resolve(web.dir, ...entry.name.split("/"));
    if (!file.startsWith(path.resolve(web.dir) + path.sep))
      throw new FigcraftError("not_found", `The FigCraft web build has no ${input.name}.`);
    const handle = await open(file, "r");
    try {
      const buffer = Buffer.alloc(Math.max(0, Math.min(length, entry.size - offset)));
      await handle.read(buffer, 0, buffer.length, offset);
      return {
        name: entry.name,
        version: web.version,
        offset,
        size: entry.size,
        bytes: buffer,
      };
    } finally {
      await handle.close();
    }
  }

  // ── change watching (spec 48.2: "This file changed on disk.") ──

  watch(file: string, listener: (mtime: number | null) => void): () => void {
    const resolved = path.resolve(file);
    let listeners = this.watchers.get(resolved);
    if (!listeners) {
      const created = new Set<(mtime: number | null) => void>();
      listeners = created;
      this.watchers.set(resolved, created);
      watchFile(resolved, { interval: 1000 }, (current: Stats, previous: Stats) => {
        if (current.mtimeMs === previous.mtimeMs) return;
        const own = this.ownWrites.get(resolved);
        if (own !== undefined && Math.abs(own - current.mtimeMs) <= 1) return;
        this.invalidateList();
        for (const notify of created) notify(current.mtimeMs || null);
      });
    }
    listeners.add(listener);
    return () => {
      const set = this.watchers.get(resolved);
      if (!set) return;
      set.delete(listener);
      if (set.size === 0) {
        this.watchers.delete(resolved);
        unwatchFile(resolved);
      }
    };
  }

  /** Files written outside the editor (an agent, an import) refresh the list. */
  touched(): void {
    this.invalidateList();
  }
}

interface WebManifest {
  version?: string;
  builds?: Record<string, { files?: { name: string; size: number; sha256: string }[] }>;
}

/** `@jagentdesk/figcraft-web`'s `dist`, when this build has it. */
function bundledWebDir(): string | null {
  try {
    const dir = path.join(
      path.dirname(requireFromHere.resolve("@jagentdesk/figcraft-web/package.json")),
      "dist",
    );
    return existsSync(path.join(dir, "manifest.json")) ? dir : null;
  } catch {
    return null;
  }
}

async function findDesigns(root: string): Promise<string[]> {
  const found: string[] = [];
  let visited = 0;
  async function walk(dir: string, depth: number): Promise<void> {
    if (depth > SCAN_MAX_DEPTH || visited > SCAN_MAX_DIRS) return;
    visited++;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith("."))
          await walk(path.join(dir, entry.name), depth + 1);
      } else if (entry.isFile() && DESIGN_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
        found.push(path.join(dir, entry.name));
      }
    }
  }
  await walk(root, 0);
  return found;
}

async function describe(
  file: string,
  source: string,
  groupId: string | null,
  groupLabel: string,
): Promise<FigcraftFile> {
  const info = await stat(file);
  return {
    path: file,
    name: path.basename(file, path.extname(file)),
    source,
    groupId,
    groupLabel,
    mtime_ms: info.mtimeMs,
    size: info.size,
  };
}

function renderKey(file: string, mtime: number, page: string, scale: number): string {
  return `${file}\u0000${mtime}\u0000${page}\u0000${scale}`;
}

function cleanName(name: string): string {
  return withoutControlChars(name)
    .replace(/[\\/:*?"<>|]/g, "-")
    .trim()
    .slice(0, 120);
}

function uniquePath(dir: string, name: string): string {
  const ext = path.extname(name);
  const base = name.slice(0, name.length - ext.length);
  let candidate = path.join(dir, name);
  for (let index = 2; existsSync(candidate); index++)
    candidate = path.join(dir, `${base} ${index}${ext}`);
  return candidate;
}

/** Drops control characters (U+0000–U+001F) from a file name. */
function withoutControlChars(name: string): string {
  return [...name].filter((char) => char.charCodeAt(0) >= 32).join("");
}
