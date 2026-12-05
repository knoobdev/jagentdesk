import { existsSync, unwatchFile, watchFile, type Stats } from "node:fs";
import { mkdir, open, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Logger } from "pino";
import type { FigcraftFile, FigcraftStatus } from "@jagentdesk/protocol/figcraft/rpc-schemas";
import {
  writeFileAtomic,
  type BuiltinProjectAccess,
  type SecretStore,
} from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import { FigcraftCli, FigcraftCliError } from "./cli.js";
import { CodexInstaller, type CodexInstallerOptions } from "./codex/installer.js";
import { FigmaAccounts } from "./figma/accounts.js";
import { FigmaMcpProxy } from "./figma/mcp-proxy.js";
import { LiveSync } from "./figma/live/live-sync.js";
import { FigmaRemote } from "./figma/remote.js";
import { FigmaRestClient } from "./figma/rest.js";
import { FigmaWorkspace } from "./figma/workspace.js";
import { FigcraftInstaller, type FigcraftInstallerOptions } from "./installer.js";
import { FigcraftMcpPool } from "./mcp-agents.js";

// The FigCraft built-in's daemon service (spec 48): install state, design files on this host
// (workspace projects, the `Designs` folder, Figma working copies), previews, exports, the web
// build for the app's editor, Figma accounts and the agents' MCP pool. Data lives in
// `<home>/builtin-plugins/figcraft/`.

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
const LIST_CACHE_MS = 10_000;
const WEB_SLICE_BYTES = 2 * 1024 * 1024;
const DESIGN_EXTENSIONS = new Set([".figcraft"]);
const IMPORT_EXTENSIONS = new Set([".figcraft", ".fig", ".json", ".svg"]);

export interface FigcraftServiceOptions {
  /** `<home>/builtin-plugins/figcraft`. */
  rootDir: string;
  secrets: SecretStore;
  logger: Logger;
  projects: () => BuiltinProjectAccess | undefined;
  hostName: () => string;
  installer?: Partial<FigcraftInstallerOptions>;
  remote?: ConstructorParameters<typeof FigmaRemote>[0]["createClient"];
  /** Test seams for the pinned Codex download (base URL, assets). */
  codex?: Partial<Omit<CodexInstallerOptions, "rootDir" | "onChange">>;
  fetchImpl?: typeof fetch;
  mcpIdleMs?: number;
}

export class FigcraftService {
  readonly installer: FigcraftInstaller;
  readonly cli: FigcraftCli;
  readonly accounts: FigmaAccounts;
  readonly rest: FigmaRestClient;
  readonly remote: FigmaRemote;
  readonly figma: FigmaWorkspace;
  /** Figma imports in progress by the app's `openId`, for `figcraft.figma.open.cancel`. */
  readonly figmaOpens = new Map<string, AbortController>();
  readonly figmaMcp: FigmaMcpProxy;
  readonly codex: CodexInstaller;
  private readonly remoteListeners = new Set<() => void>();
  readonly live: LiveSync;
  readonly mcp: FigcraftMcpPool;
  private readonly statusListeners = new Set<(status: FigcraftStatus) => void>();
  private readonly renderCache = new Map<string, Buffer>();
  /** Running all-pages renders by file, mtime and scale (`pageBatch`). */
  private readonly pageBatches = new Map<string, Promise<Map<string, Promise<Buffer>>>>();
  private listCache: { at: number; files: FigcraftFile[] } | null = null;
  private readonly watchers = new Map<string, Set<(mtime: number | null) => void>>();
  /** mtimes this service wrote itself, so a Save does not report "changed on disk". */
  private readonly ownWrites = new Map<string, number>();

  constructor(private readonly options: FigcraftServiceOptions) {
    this.installer = new FigcraftInstaller({
      rootDir: options.rootDir,
      fetchImpl: options.fetchImpl,
      ...options.installer,
      onProgress: (status) => {
        for (const listener of this.statusListeners) listener(status);
      },
    });
    this.cli = new FigcraftCli(
      () => this.installer.binaryPath(),
      path.join(options.rootDir, "tmp"),
    );
    this.accounts = new FigmaAccounts(path.join(options.rootDir, "figma"), options.secrets, {
      fetchImpl: options.fetchImpl,
    });
    this.rest = new FigmaRestClient(this.accounts, { fetchImpl: options.fetchImpl });
    this.codex = new CodexInstaller({
      rootDir: path.join(options.rootDir, "codex"),
      fetchImpl: options.fetchImpl,
      ...options.codex,
      onChange: () => this.remoteListeners.forEach((listener) => listener()),
    });
    this.remote = new FigmaRemote({
      logger: options.logger,
      installer: this.codex,
      allowedFile: path.join(options.rootDir, "codex", "figma-allowed.json"),
      ...(options.remote ? { createClient: options.remote } : {}),
    });
    this.remote.onChange(() => this.remoteListeners.forEach((listener) => listener()));
    this.figmaMcp = new FigmaMcpProxy(this.remote);
    this.live = new LiveSync(this.accounts, options.secrets);
    this.figma = new FigmaWorkspace(
      path.join(options.rootDir, "figma", "files"),
      this.accounts,
      this.rest,
      this.cli,
      this.remote,
      this.live,
    );
    this.mcp = new FigcraftMcpPool({
      binary: () => this.installer.binaryPath(),
      version: this.installer.version,
      dataDir: options.rootDir,
      fallbackRoot: this.installer.designsDir,
      logger: options.logger,
      idleMs: options.mcpIdleMs,
    });
  }

  /** `figma` belongs in MCP Manager: a Figma account is connected and the connection is Ready. */
  figmaMcpWanted(): boolean {
    return this.remote.ready && this.accounts.list().length > 0;
  }

  /** The Figma connection (Codex install or remote state) changed. */
  onRemoteChange(listener: () => void): () => void {
    this.remoteListeners.add(listener);
    return () => this.remoteListeners.delete(listener);
  }

  hostName(): string {
    return this.options.hostName();
  }

  onStatus(listener: (status: FigcraftStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  status(): FigcraftStatus {
    return this.installer.current();
  }

  /** Plugin turned on: install if needed (in the background), then learn the MCP tools. */
  async start(): Promise<void> {
    await mkdir(this.options.rootDir, { recursive: true });
    await this.codex.load();
    void this.remote.resume().catch(() => undefined);
    const ready = await this.installer.loadInstalled();
    const after = async () => {
      if (this.installer.current().state !== "ready") return;
      await this.mcp.loadTools().catch((error) => {
        this.options.logger.warn(
          { err: error instanceof Error ? error.message : String(error) },
          "figcraft MCP tool list failed",
        );
      });
    };
    if (ready) await after();
    else void this.installer.ensureInstalled().then(after);
  }

  async retryInstall(): Promise<FigcraftStatus> {
    const status = await this.installer.ensureInstalled();
    if (status.state === "ready") await this.mcp.loadTools().catch(() => undefined);
    return status;
  }

  /** Plugin turned off: stop every FigCraft process and watcher; files and accounts stay. */
  async stop(): Promise<void> {
    await this.mcp.stopAll();
    await this.remote.dispose();
    for (const file of this.watchers.keys()) unwatchFile(file);
    this.watchers.clear();
    this.renderCache.clear();
  }

  private requireReady(): void {
    if (this.installer.current().state !== "ready")
      throw new FigcraftError("not_installed", "FigCraft is not installed on this host yet.");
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
      this.installer.designsDir,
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
    await mkdir(this.installer.designsDir, { recursive: true });
    for (const file of await findDesigns(this.installer.designsDir))
      files.push(await describe(file, "designs", null, "Designs"));
    for (const copy of await this.figma.workingCopies()) {
      if (!existsSync(copy.path)) continue;
      const described = await describe(
        copy.path,
        "figma",
        copy.meta.accountId,
        copy.meta.teamName ?? this.accountLabel(copy.meta.accountId),
      );
      files.push({ ...described, figmaFileKey: copy.meta.fileKey });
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
  ): Promise<{ name: string; bytes: Buffer; mtime_ms: number }> {
    const resolved = await this.resolveDesignPath(file);
    const info = await stat(resolved).catch(() => null);
    if (!info?.isFile()) throw new FigcraftError("not_found", "This design no longer exists.");
    let bytes: Buffer | null = null;
    if (page && path.extname(resolved).toLowerCase() === ".figcraft") {
      const index = (await this.inspect(resolved)).pages.findIndex((entry) => entry.name === page);
      if (index > 0) bytes = await this.cli.withCurrentPage(resolved, index);
    }
    return {
      name: path.basename(resolved),
      bytes: bytes ?? (await readFile(resolved)),
      mtime_ms: info.mtimeMs,
    };
  }

  /** What the HTTP download route needs to stream a design (`figcraft.files.read {stream}`). */
  async describeForStream(
    file: string,
  ): Promise<{ absolutePath: string; name: string; size: number; mtime_ms: number }> {
    const resolved = await this.resolveDesignPath(file);
    const info = await stat(resolved).catch(() => null);
    if (!info?.isFile()) throw new FigcraftError("not_found", "This design no longer exists.");
    return {
      absolutePath: resolved,
      name: path.basename(resolved),
      size: info.size,
      mtime_ms: info.mtimeMs,
    };
  }

  /** Atomic write (temp file + rename); `conflict` when the disk has a newer version. */
  async writeFile(input: { path: string; bytes: Buffer; expectedMtime_ms?: number | null }) {
    const resolved = await this.resolveDesignPath(input.path);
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
    this.invalidateList();
    return { mtime_ms: mtime };
  }

  private async targetDir(workspaceId?: string | null): Promise<string> {
    if (!workspaceId) {
      await mkdir(this.installer.designsDir, { recursive: true });
      return this.installer.designsDir;
    }
    const project = (await this.projectRoots()).find((entry) => entry.id === workspaceId);
    if (!project) throw new FigcraftError("not_found", "No such workspace on this host.");
    return project.root;
  }

  async createFile(input: { name: string; workspaceId?: string | null }): Promise<FigcraftFile> {
    this.requireReady();
    const dir = await this.targetDir(input.workspaceId);
    const target = uniquePath(dir, `${cleanName(input.name) || "Untitled"}.figcraft`);
    await this.cli.createEmpty(target);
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
    if (ext === ".figcraft") {
      await writeFileAtomic(target, input.bytes);
    } else {
      const tmp = path.join(this.options.rootDir, "tmp", `import-${Date.now()}`);
      await mkdir(tmp, { recursive: true });
      try {
        const source = path.join(tmp, `source${ext}`);
        await writeFile(source, input.bytes);
        await this.cli.convert(source, target);
      } finally {
        await rm(tmp, { recursive: true, force: true });
      }
    }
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
    const info = await this.cli.info(resolved);
    return { name: info.name, pages: info.pages, mtime_ms: (await stat(resolved)).mtimeMs };
  }

  /**
   * PNG of one page, cached by file mtime, page and scale. A page of a `.figcraft` file that is
   * not cached starts (or joins) one render of every page of that file (`renderAllPages`), so a
   * grid of 21 tiles reads the file once instead of 21 times.
   */
  async render(input: { path: string; page?: string | null; scale: number }) {
    this.requireReady();
    const resolved = await this.resolveDesignPath(input.path);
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
   * Every page's preview at `scale` from one `figcraft-cli` run (spec 48.2c), each cached the
   * moment it is drawn; `onPage` follows along (the import's `Rendering previews n/N`).
   */
  async renderAllPages(
    file: string,
    scale: number,
    onPage?: (page: string, done: number, total: number) => void,
  ): Promise<void> {
    this.requireReady();
    const resolved = await this.resolveDesignPath(file);
    const mtime = (await stat(resolved)).mtimeMs;
    const pages = await this.pageBatch(resolved, mtime, scale);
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
      const info = await this.cli.info(file);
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
      void this.cli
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
      return await this.cli.render(file, { page, scale });
    } catch (error) {
      if (error instanceof FigcraftCliError && error.code === "empty_page") return Buffer.alloc(0);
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

  async export(file: string, format: string) {
    this.requireReady();
    return this.cli.export(await this.resolveDesignPath(file), format);
  }

  // ── web build ──

  async webAsset(input: { name: string; offset?: number; length?: number }) {
    this.requireReady();
    const entry = this.installer.current().webFiles.find((file) => file.name === input.name);
    if (!entry)
      throw new FigcraftError("not_found", `The FigCraft web build has no ${input.name}.`);
    const offset = Math.max(0, Math.floor(input.offset ?? 0));
    const length = Math.min(
      Math.max(1, Math.floor(input.length ?? WEB_SLICE_BYTES)),
      WEB_SLICE_BYTES,
    );
    const handle = await open(path.join(this.installer.webDir, ...entry.name.split("/")), "r");
    try {
      const buffer = Buffer.alloc(Math.max(0, Math.min(length, entry.size - offset)));
      await handle.read(buffer, 0, buffer.length, offset);
      return {
        name: entry.name,
        version: this.installer.version,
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
