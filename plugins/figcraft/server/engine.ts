import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { mkdir, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type * as Native from "@jagentdesk/figcraft-native";

// FigCraft's engine in the daemon process (ADR-0088 §2): `@jagentdesk/figcraft-native`, loaded the
// first time a design is opened, rendered or converted while the plugin is on (spec 47.1), never
// at daemon start. No `figcraft-cli` process and no download: the module ships prebuilt in the
// app and the daemon package.
//
// An open document stays open while it is used: a large Figma file is parsed once, then its
// previews, the agent's edits and the save all come from memory. Spec 48 §48.2a caps what the
// engine may hold (import ≤ 2 GB, back to idle + ≤ 200 MB within 60 s): one document at a time,
// closed after 30 s unused (each holds its whole document, gigabytes for a large file). The module
// hands a closed document's memory back to the system itself.

export const FIGCRAFT_ENGINE_VERSION = "0.19.0";
const MAX_OPEN_DOCS = 1;
/** Spec 48.2a: memory is back to idle within a minute of the last use. */
const IDLE_CLOSE_MS = 30_000;
/** A closed document is freed on its own thread; the allocator is asked to let go after this. */
const RELEASE_AFTER_MS = 2_000;

export class FigcraftEngineError extends Error {
  constructor(
    message: string,
    readonly code: "render_failed" | "empty_page" | "invalid_input" | "unavailable",
  ) {
    super(message);
    this.name = "FigcraftEngineError";
  }
}

export interface FigcraftInfoPage {
  id: number;
  name: string;
  nodes: number;
}

export interface FigcraftInfo {
  name: string;
  pages: FigcraftInfoPage[];
  notes: string[];
}

export interface FigcraftDocumentNode {
  id: number;
  type: string;
  name?: string;
  parent?: number;
  children?: number[];
  [key: string]: unknown;
}

export interface FigcraftDocumentJson {
  format: string;
  name?: string;
  next_id?: number;
  pages: number[];
  nodes: Record<string, FigcraftDocumentNode>;
}

export type NativeModule = typeof Native;
export type FigcraftDoc = Native.FigcraftDoc;

export interface EngineAvailability {
  state: "ready" | "unsupported" | "failed";
  error: string | null;
}

const require = createRequire(import.meta.url);

/** Threads the engine may keep busy: half the cores, at least 2 (spec 48.2a). */
export function engineThreads(): number {
  return Math.max(2, Math.floor(os.availableParallelism() / 2));
}

/** Whether this host has the prebuilt module, without loading it. */
export function engineAvailability(): EngineAvailability {
  try {
    const { locate } = require("@jagentdesk/figcraft-native/locate") as {
      locate: () => string;
    };
    locate();
    return { state: "ready", error: null };
  } catch (error) {
    const code = (error as { code?: string }).code;
    const message = error instanceof Error ? error.message : String(error);
    return {
      state: code === "FIGCRAFT_UNSUPPORTED_PLATFORM" ? "unsupported" : "failed",
      error: message,
    };
  }
}

/** A file's version: nanosecond mtime and size, so a write in the same millisecond still counts. */
async function fileStamp(file: string): Promise<string> {
  const info = await stat(file, { bigint: true });
  return `${info.mtimeNs}:${info.size}`;
}

interface CachedDoc {
  doc: FigcraftDoc;
  stamp: string;
  /** Calls in flight; an idle close waits for none. */
  busy: number;
  lastUsed: number;
  timer: NodeJS.Timeout | null;
}

export interface FigcraftEngineOptions {
  /** Private temp folder (exports, page copies); never shared with other features. */
  tmpRoot: string;
  /** The engine's private font store (fonts are never downloaded; see the module's offline.rs). */
  fontStoreDir: string;
  maxOpenDocs?: number;
  idleCloseMs?: number;
  /** Test seam: a loaded module instead of `@jagentdesk/figcraft-native`. */
  load?: () => NativeModule;
}

export class FigcraftEngine {
  private native: NativeModule | null = null;
  private readonly docs = new Map<string, CachedDoc>();
  private readonly opening = new Map<string, Promise<CachedDoc>>();
  private stopped = false;

  constructor(private readonly options: FigcraftEngineOptions) {}

  /** The module, loaded on first use. */
  module(): NativeModule {
    if (this.native) return this.native;
    try {
      // Spec 48.2a: the engine renders on at most half the cores (at least 2). Its band pool is
      // built with rayon's defaults, which read this variable when the pool starts.
      process.env.RAYON_NUM_THREADS ??= String(engineThreads());
      const loaded = this.options.load
        ? this.options.load()
        : (require("@jagentdesk/figcraft-native") as NativeModule);
      loaded.configure({ fontStoreDir: this.options.fontStoreDir });
      this.native = loaded;
      return loaded;
    } catch (error) {
      throw new FigcraftEngineError(
        error instanceof Error ? error.message : String(error),
        "unavailable",
      );
    }
  }

  get loaded(): boolean {
    return this.native !== null;
  }

  /** Documents open right now (tests, diagnostics). */
  openPaths(): string[] {
    return [...this.docs.keys()];
  }

  // ── open documents ──

  private touch(file: string, entry: CachedDoc): void {
    entry.lastUsed = Date.now();
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = null;
    if (entry.busy > 0) return;
    entry.timer = setTimeout(() => {
      if (this.docs.get(file) === entry && entry.busy === 0) this.drop(file);
    }, this.options.idleCloseMs ?? IDLE_CLOSE_MS);
    entry.timer.unref?.();
  }

  private drop(file: string): void {
    const entry = this.docs.get(file);
    if (!entry) return;
    this.docs.delete(file);
    if (entry.timer) clearTimeout(entry.timer);
    entry.doc.close();
    this.releaseSoon();
  }

  private releaseTimer: NodeJS.Timeout | null = null;

  /**
   * Asks the module's allocator to return what closed documents left cached (spec 48.2a), once
   * their threads have freed them.
   */
  releaseSoon(): void {
    if (!this.native || this.releaseTimer) return;
    this.releaseTimer = setTimeout(() => {
      this.releaseTimer = null;
      this.native?.releaseMemory();
    }, RELEASE_AFTER_MS);
    this.releaseTimer.unref?.();
  }

  private evict(): void {
    const max = this.options.maxOpenDocs ?? MAX_OPEN_DOCS;
    while (this.docs.size > max) {
      const idle = [...this.docs.entries()]
        .filter(([, entry]) => entry.busy === 0)
        .sort((a, b) => a[1].lastUsed - b[1].lastUsed)[0];
      if (!idle) return;
      this.drop(idle[0]);
    }
  }

  private remember(file: string, doc: FigcraftDoc, stamp: string): CachedDoc {
    const previous = this.docs.get(file);
    if (previous && previous.doc !== doc) this.drop(file);
    const entry: CachedDoc = { doc, stamp, busy: 0, lastUsed: Date.now(), timer: null };
    this.docs.set(file, entry);
    this.touch(file, entry);
    this.evict();
    return entry;
  }

  private async acquire(file: string): Promise<CachedDoc> {
    if (this.stopped) throw new FigcraftEngineError("FigCraft is turned off.", "unavailable");
    const resolved = path.resolve(file);
    const stamp = await fileStamp(resolved);
    const cached = this.docs.get(resolved);
    if (cached && cached.stamp === stamp) return cached;
    const key = `${resolved}\u0000${stamp}`;
    let opening = this.opening.get(key);
    if (!opening) {
      opening = (async () => {
        const doc = new (this.module().FigcraftDoc)();
        try {
          await doc.openFile(resolved);
        } catch (error) {
          doc.close();
          throw asEngineError(error);
        }
        return this.remember(resolved, doc, stamp);
      })();
      this.opening.set(key, opening);
      void opening.finally(() => this.opening.delete(key)).catch(() => undefined);
    }
    return opening;
  }

  /** Run `work` on `file`'s open document (opening it if needed). */
  async withDoc<T>(file: string, work: (doc: FigcraftDoc) => Promise<T>): Promise<T> {
    const resolved = path.resolve(file);
    const entry = await this.acquire(resolved);
    entry.busy += 1;
    try {
      return await work(entry.doc);
    } catch (error) {
      throw asEngineError(error);
    } finally {
      entry.busy -= 1;
      this.touch(resolved, entry);
    }
  }

  /** Close `file`'s document if it is open (the file was deleted, or the caller is done). */
  release(file: string): void {
    this.drop(path.resolve(file));
  }

  /** Plugin off: close every document; the module stays loaded (it can't be unloaded). */
  closeAll(): void {
    for (const file of this.docs.keys()) this.drop(file);
  }

  stop(): void {
    this.stopped = true;
    this.closeAll();
  }

  start(): void {
    this.stopped = false;
  }

  // ── the operations figcraft-cli used to run ──

  async info(file: string): Promise<FigcraftInfo> {
    return this.withDoc(file, async (doc) => {
      const info = await doc.info();
      return {
        name: info.name || path.basename(file),
        pages: info.pages.map((page) => ({ id: page.id, name: page.name, nodes: page.nodes })),
        notes: info.notes,
      };
    });
  }

  /** One page (by name; the opening page without one) as PNG. `empty_page` for an empty page. */
  async render(file: string, options: { page?: string | null; scale: number }): Promise<Buffer> {
    const scale = Math.min(Math.max(options.scale, 0.1), 4);
    return this.withDoc(file, async (doc) => {
      const info = await doc.info();
      const index = options.page ? info.pages.findIndex((page) => page.name === options.page) : 0;
      if (index < 0)
        throw new FigcraftEngineError(`No page named ${options.page}.`, "invalid_input");
      const summary = await doc.renderPages({ pages: [index], scale });
      const page = summary.pages[0];
      if (page?.error) throw new FigcraftEngineError(page.error, "render_failed");
      if (!page || page.empty || !page.png)
        throw new FigcraftEngineError("The page is empty.", "empty_page");
      return page.png;
    });
  }

  /**
   * Every page given, rendered in one native call; `onPage` gets each PNG as soon as it is done
   * (empty pages get an empty buffer). Resolves with the pages that could not be rendered.
   */
  async renderPages(
    file: string,
    pages: { index: number; name: string }[],
    scale: number,
    onPage: (page: { index: number; name: string }, png: Buffer) => void | Promise<void>,
  ): Promise<{ index: number; name: string }[]> {
    const wanted = new Map(pages.map((page) => [page.index, page]));
    const left: { index: number; name: string }[] = [];
    await this.withDoc(file, (doc) =>
      doc.renderPages({ pages: pages.map((page) => page.index), scale }, (rendered) => {
        const page = wanted.get(rendered.index) ?? { index: rendered.index, name: rendered.name };
        if (rendered.error) left.push(page);
        else void onPage(page, rendered.png ?? Buffer.alloc(0));
      }),
    );
    return left;
  }

  /**
   * Converts by extension, as `figcraft-cli convert` did: any supported input → `.figcraft`, or
   * `.figcraft` → FigCraft `.json`. The opened source stays open (keyed by the output), so the
   * previews that follow an import do not parse the file again.
   */
  async convert(
    input: string,
    output: string,
    _readRoots: string[] = [],
    _timeoutMs?: number,
  ): Promise<string[]> {
    const native = this.module();
    const doc = new native.FigcraftDoc();
    try {
      const info = await doc.openFile(path.resolve(input));
      if (path.extname(output).toLowerCase() === ".json") {
        await doc.exportJson(output);
        doc.close();
        return info.notes;
      }
      await doc.saveFigcraft(output);
      this.remember(path.resolve(output), doc, await fileStamp(output));
      return info.notes;
    } catch (error) {
      doc.close();
      throw asEngineError(error);
    }
  }

  /**
   * Runs `work` on a document of `file` opened for this call only and closed after it, outside
   * the cache: a Figma page's `.fig` is read once for its preview or its first open, and keeping
   * it would hold a second large document next to the one the editor or an agent uses.
   */
  async withOnce<T>(file: string, work: (doc: FigcraftDoc, info: Native.DocInfo) => Promise<T>) {
    if (this.stopped) throw new FigcraftEngineError("FigCraft is turned off.", "unavailable");
    const doc = new (this.module().FigcraftDoc)();
    try {
      return await work(doc, await doc.openFile(path.resolve(file)));
    } catch (error) {
      throw asEngineError(error);
    } finally {
      doc.close();
      this.releaseSoon();
    }
  }

  /**
   * `input` (a page's `.fig`) written as the `.figcraft` file `output` with page `page` current,
   * so the editor opens on it (`writeCopy`: no thumbnail render, buffered encode). With `scale`,
   * the page's preview is drawn from the same open first and stored as the file's thumbnail.
   * The document is closed once the file is written.
   */
  async preparePage(
    input: string,
    output: string,
    page: PageRef,
    scale?: number,
  ): Promise<{ notes: string[]; png: Buffer | null }> {
    return this.withOnce(input, async (doc, info) => {
      const index = pageIndex(info.pages, page);
      const png = scale === undefined ? null : await renderIndex(doc, index, scale);
      if (index > 0)
        await doc.apply(JSON.stringify([{ command: "page.select", params: { index } }]));
      await doc.writeCopy(path.resolve(output), png && png.length > 0 ? png : null);
      return { notes: info.notes, png };
    });
  }

  /** One page's PNG from a document opened for this call only (empty buffer: nothing to draw). */
  async renderOnce(file: string, page: PageRef, scale: number): Promise<Buffer> {
    return this.withOnce(file, async (doc, info) =>
      renderIndex(doc, pageIndex(info.pages, page), scale),
    );
  }

  /** `bytes` (named by `name`'s extension) saved as the `.figcraft` file `output`; kept open. */
  async importBytes(bytes: Buffer, name: string, output: string): Promise<string[]> {
    const doc = new (this.module().FigcraftDoc)();
    try {
      const info = await doc.openBytes(bytes, name);
      await doc.saveFigcraft(output);
      this.remember(path.resolve(output), doc, await fileStamp(output));
      return info.notes;
    } catch (error) {
      doc.close();
      throw asEngineError(error);
    }
  }

  /** A new empty document (one page), written to `output`. */
  async createEmpty(output: string): Promise<void> {
    const doc = new (this.module().FigcraftDoc)();
    try {
      await doc.createEmpty(path.basename(output, path.extname(output)));
      await doc.saveFigcraft(output);
      this.remember(path.resolve(output), doc, await fileStamp(output));
    } catch (error) {
      doc.close();
      throw asEngineError(error);
    }
  }

  private async withTemp<T>(run: (dir: string) => Promise<T>): Promise<T> {
    const dir = path.join(this.options.tmpRoot, randomBytes(8).toString("hex"));
    await mkdir(dir, { recursive: true });
    try {
      return await run(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  async export(file: string, format: string): Promise<{ name: string; bytes: Buffer }> {
    if (!["fig", "png", "svg", "pdf"].includes(format))
      throw new FigcraftEngineError(`Unsupported export format ${format}.`, "invalid_input");
    const name = `${path.basename(file).replace(/\.[^.]+$/, "")}.${format}`;
    return this.withTemp(async (tmp) => {
      const out = path.join(tmp, name);
      await this.withDoc(file, (doc) =>
        format === "fig"
          ? doc.exportFig(out)
          : doc.exportPage(format as "png" | "svg" | "pdf", out, null, 1),
      );
      return { name, bytes: await readFile(out) };
    });
  }

  /**
   * The document's bytes with page `index` as its current page, so the editor opens on it. The
   * file on disk is not changed.
   */
  async withCurrentPage(file: string, index: number): Promise<Buffer> {
    return this.withTemp(async (tmp) => {
      const out = path.join(tmp, `page${path.extname(file) || ".figcraft"}`);
      await this.withDoc(file, async (doc) => {
        await doc.apply(JSON.stringify([{ command: "page.select", params: { index } }]));
        await doc.saveFigcraft(out);
      });
      return readFile(out);
    });
  }

  /** The document as FigCraft JSON (Save to Figma's diff). */
  async toJson(file: string): Promise<FigcraftDocumentJson> {
    return this.withTemp(async (tmp) => {
      const out = path.join(tmp, "doc.json");
      await this.withDoc(file, (doc) => doc.exportJson(out));
      return JSON.parse(await readFile(out, "utf8")) as FigcraftDocumentJson;
    });
  }

  /** Run engine commands on `file` and save it (agents' scripts, tests). */
  async apply(file: string, script: unknown[]): Promise<unknown> {
    return this.withDoc(file, async (doc) => {
      const results = JSON.parse(await doc.apply(JSON.stringify(script))) as unknown;
      await doc.saveFigcraft(path.resolve(file));
      const entry = this.docs.get(path.resolve(file));
      if (entry) entry.stamp = await fileStamp(file);
      return results;
    });
  }
}

/** A page of a Figma page document: its name, and its position among the visible pages. */
export interface PageRef {
  name: string;
  index: number;
}

async function renderIndex(doc: FigcraftDoc, index: number, scale: number): Promise<Buffer> {
  const summary = await doc.renderPages({ pages: [index], scale });
  const rendered = summary.pages[0];
  if (rendered?.error) throw new FigcraftEngineError(rendered.error, "render_failed");
  return rendered?.empty || !rendered?.png ? Buffer.alloc(0) : rendered.png;
}

/** The page's index in an opened document: by name when it is there, else by position. */
function pageIndex(pages: Native.PageInfo[], page: PageRef): number {
  const byName = pages.filter((entry) => entry.name === page.name);
  if (byName.length === 1) return byName[0].index;
  const at = pages.find((entry) => entry.index === page.index);
  return at?.index ?? byName[0]?.index ?? 0;
}

function asEngineError(error: unknown): Error {
  if (error instanceof FigcraftEngineError) return error;
  const message = (error instanceof Error ? error.message : String(error)).replace(
    /^error:\s*/,
    "",
  );
  if (/page is empty/.test(message))
    return new FigcraftEngineError("The page is empty.", "empty_page");
  return new FigcraftEngineError(message, "render_failed");
}
