import { existsSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { cancelledError, FigmaError } from "./errors.js";
import type { DownloadedPages } from "./live/scene-download.js";
import { mergeFrames, type MergedPart, type MergeInput } from "./live/scene-merge.js";
import { LiveSyncError } from "./live/session.js";

// A Figma file kept page by page (spec 48.2c), the way Figma's own app loads it: a page at a
// time. The import merges each page's sync frames on their own into `pages/<n>/<name>.fig` (that
// page's Kiwi scene, never edited: the page's baseline) and `pages/<n>/figma-tree.jsonl`. The
// editor and the agents get `pages/<n>/<name>.figcraft`, made from the `.fig` the first time the
// page is opened. No step reads, converts or holds the whole file, so memory follows the biggest
// page. The working copy's listed path (`<dir>/<name>.figcraft`) names the file; it does not
// exist on disk for a paged copy.

export const PAGES_DIR = "pages";

export interface FigmaPageEntry {
  /** Position among the file's visible pages: FigCraft's page index in every page document. */
  index: number;
  figmaId: string;
  name: string;
  /** Layers on the page, the page itself not counted. */
  nodes: number;
  /** Sync bytes Figma sent for the page; previews go smallest first. */
  bytes: number;
  /** `pages/<n>`, relative to the copy; null when Figma did not send the page. */
  dir: string | null;
  /** Last save of this page's document from the editor; Save to Figma diffs these pages. */
  editedAt_ms?: number | null;
  /**
   * Spec 48.2a "Trang quá nặng": a page over the part threshold is kept as parts by top-level
   * frame (`pages/<n>/parts/<k>/`); each part is an entry of its own (with `part` set) that opens,
   * previews, saves and goes to Figma like a page. The page's own `dir` then has no `.fig`.
   */
  parts?: FigmaPageEntry[];
  /** Set on a part's entry. */
  part?: { n: number; m: number; frames: string[]; frameIds: string[] } | null;
}

/**
 * Sync layers above which a page is split into parts (spec 48.2a): FigCraft's in-memory document
 * for a page is what F1 (daemon ≤ 2 GB while importing) and F3 (editor heap ≤ 1.5 GB) bound.
 * Measured on an 8-core M1 Pro (docs/figcraft-native.md › CPU and memory budget): opening a page's
 * `.fig` and drawing its preview peaks at about 9 KB a sync layer (a 127 k part 1.57 GB, a 200 k
 * page 2.3 GB), so F1 binds first. `JAGENTDESK_FIGCRAFT_PART_NODES` overrides it (tests; raise it
 * as FigCraft's document gets lighter).
 */
export const DEFAULT_PART_NODES = 130_000;

export function partNodes(): number {
  const raw = Number(process.env.JAGENTDESK_FIGCRAFT_PART_NODES);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : DEFAULT_PART_NODES;
}

/** What opens, previews and saves on its own: every page, or its parts when it was split. */
export function pageUnits(pages: FigmaPageEntry[]): FigmaPageEntry[] {
  return pages.flatMap((page) => (page.parts?.length ? page.parts : [page]));
}

/** A unit's key in `pageIdMaps` and the page work queue: `<index>` or `<index>.<part>`. */
export function unitKey(page: FigmaPageEntry): string {
  return page.part ? `${page.index}.${page.part.n}` : String(page.index);
}

/**
 * Merges running at once. Spec 48.2a F1 caps the whole daemon at half the cores (at least 2) in
 * every 1 s window; a merge keeps its thread busy and adds file and compression work on libuv's
 * pool, and the daemon's own thread and V8's GC need room too, so half that budget. On the
 * 1.75 M-node fake, 8 cores: 2 workers merge every page in 2.1 s at 2.5 cores at most; 3 reach 3.8.
 */
export function mergeWorkers(): number {
  const override = Number(process.env.JAGENTDESK_FIGCRAFT_MERGE_WORKERS);
  if (Number.isFinite(override) && override > 0) return Math.floor(override);
  const budget = Math.max(2, Math.floor(os.availableParallelism() / 2));
  return Math.max(1, Math.floor(budget / 2));
}

/** The engine module's path, for the workers' thread priority; null without one. */
function nativeModulePath(): string | null {
  try {
    return createRequire(import.meta.url).resolve("@jagentdesk/figcraft-native");
  } catch {
    return null;
  }
}

/**
 * A worker that merges pages (eval source, like the WAL checkpointer): it imports scene-merge by
 * URL, so the built daemon runs the same module. Where the module can't load in a worker (vitest
 * transforms TypeScript only in its own threads), the pages merge in the daemon thread instead.
 * The worker lowers its own priority through the engine module (utility QoS, as the engine's
 * threads): an import is background work (spec 48.2a F1).
 */
const MERGE_WORKER = `
const { parentPort, workerData } = require("node:worker_threads");
try {
  if (workerData.native) require(workerData.native).lowerThisThread?.();
} catch {}
import(workerData.module).then(
  ({ mergeFrames }) => {
    parentPort.postMessage({ ready: true });
    parentPort.on("message", async (input) => {
      try {
        const merged = await mergeFrames(input);
        parentPort.postMessage({ ok: true, pageNodes: [...merged.pageNodes], parts: merged.parts });
      } catch (error) {
        parentPort.postMessage({
          ok: false,
          name: error && error.name,
          message: String((error && error.message) || error),
          code: error && error.code,
          kind: error && error.kind,
        });
      }
    });
  },
  (error) => parentPort.postMessage({ ready: false, message: String((error && error.message) || error) }),
);
`;

interface WorkerReply {
  ready?: boolean;
  ok?: boolean;
  pageNodes?: [string, number][];
  parts?: MergedPart[];
  name?: string;
  message?: string;
  code?: string;
  kind?: string;
}

function replyError(reply: WorkerReply): Error {
  const message = reply.message ?? "The page merge failed.";
  if (reply.name === "FigmaError" && reply.code) return new FigmaError(reply.code, message);
  if (reply.name === "LiveSyncError" && reply.kind)
    return new LiveSyncError(reply.kind as LiveSyncError["kind"], message);
  return new Error(message);
}

interface MergeOutcome {
  pageNodes: Map<string, number>;
  parts?: MergedPart[];
}

/** A merge worker, or null when the merge module doesn't load in one. */
async function startMergeWorker(): Promise<{
  merge: (input: Omit<MergeInput, "signal">) => Promise<MergeOutcome>;
  stop: () => void;
} | null> {
  const worker = new Worker(MERGE_WORKER, {
    eval: true,
    workerData: {
      module: new URL("./live/scene-merge.js", import.meta.url).href,
      native: nativeModulePath(),
    },
  });
  worker.unref();
  const ready = await new Promise<boolean>((resolve) => {
    worker.once("message", (reply: WorkerReply) => resolve(reply.ready === true));
    worker.once("error", () => resolve(false));
  });
  if (!ready) {
    void worker.terminate();
    return null;
  }
  return {
    merge: (input) =>
      new Promise((resolve, reject) => {
        const onError = (error: Error) => reject(error);
        // Stopped (a cancel) or crashed mid-merge: no answer will come.
        const onExit = () => reject(cancelledError());
        worker.once("error", onError);
        worker.once("exit", onExit);
        worker.once("message", (reply: WorkerReply) => {
          worker.off("error", onError);
          worker.off("exit", onExit);
          if (reply.ok) resolve({ pageNodes: new Map(reply.pageNodes ?? []), parts: reply.parts });
          else reject(replyError(reply));
        });
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a worker thread
        worker.postMessage(input);
      }),
    stop: () => void worker.terminate(),
  };
}

/**
 * The page entries of a download, merging every page that arrived into its own `.fig`: several
 * pages at a time on worker threads, the biggest first so the last one to finish is a small one.
 */
export async function mergePages(input: {
  downloaded: DownloadedPages;
  copyDir: string;
  name: string;
  signal?: AbortSignal;
  onPage?: (page: FigmaPageEntry, done: number, total: number) => void;
  /** Default partNodes(). */
  partNodes?: number;
}): Promise<FigmaPageEntry[]> {
  const { downloaded, copyDir, name, signal } = input;
  const maxNodes = input.partNodes ?? partNodes();
  // Local styles and variables live on Figma's hidden canvas; every page document gets them.
  const internal = downloaded.pages.filter((page) => page.internal && page.file);
  const visible = downloaded.pages.filter((page) => !page.internal);
  const entries: FigmaPageEntry[] = visible.map((page, index) => ({
    index,
    figmaId: page.id,
    name: page.name,
    nodes: 0,
    bytes: page.bytes,
    dir: null,
  }));
  const jobs = visible
    .map((page, index) => ({ page, entry: entries[index] }))
    .filter(({ page }) => page.file)
    .sort((a, b) => b.page.bytes - a.page.bytes);
  let done = visible.length - jobs.length;
  const mergeInput = (job: (typeof jobs)[number]): Omit<MergeInput, "signal"> => ({
    schemaChunk: downloaded.schemaChunk,
    schemaBytes: downloaded.schemaBytes,
    frameFiles: [job.page.file as string, ...internal.map((other) => other.file as string)],
    figPath: path.join(copyDir, PAGES_DIR, String(job.entry.index), `${name}.fig`),
    treePath: path.join(copyDir, PAGES_DIR, String(job.entry.index), "figma-tree.jsonl"),
    sessionID: downloaded.sessionID,
    // The engine opens `.fig` with FigCraft's raised budget, so the size needn't buy it.
    compression: "zstd",
    split: {
      pageId: job.page.id,
      maxNodes,
      dir: path.join(copyDir, PAGES_DIR, String(job.entry.index), "parts"),
      name,
    },
  });
  const finish = (job: (typeof jobs)[number], merged: MergeOutcome) => {
    const { entry } = job;
    entry.nodes = merged.pageNodes.get(job.page.id) ?? 0;
    entry.dir = path.join(PAGES_DIR, String(entry.index));
    if (merged.parts?.length) {
      const m = merged.parts.length;
      entry.parts = merged.parts.map((part) => ({
        index: entry.index,
        figmaId: entry.figmaId,
        name: entry.name,
        nodes: part.nodes,
        // Previews go lightest first: a part weighs its share of the page's bytes.
        bytes: Math.round((entry.bytes * part.nodes) / Math.max(1, entry.nodes)),
        dir: path.relative(copyDir, path.dirname(part.figPath)),
        part: {
          n: part.n,
          m,
          frames: part.frames.map((frame) => frame.name),
          frameIds: part.frames.map((frame) => frame.id),
        },
      }));
    }
    done += 1;
    input.onPage?.(entry, done, visible.length);
  };
  for (const job of jobs)
    await mkdir(path.join(copyDir, PAGES_DIR, String(job.entry.index)), { recursive: true });
  const workers: NonNullable<Awaited<ReturnType<typeof startMergeWorker>>>[] = [];
  const stopAll = () => workers.forEach((worker) => worker.stop());
  signal?.addEventListener("abort", stopAll, { once: true });
  try {
    const size = Math.min(mergeWorkers(), jobs.length);
    for (let i = 0; i < size; i++) {
      const worker = await startMergeWorker();
      if (!worker) break;
      workers.push(worker);
    }
    const queue = [...jobs];
    if (workers.length === 0) {
      for (const job of queue) {
        if (signal?.aborted) throw cancelledError();
        finish(job, await mergeFrames({ ...mergeInput(job), signal }));
      }
    } else {
      await Promise.all(
        workers.map(async (worker) => {
          for (let job = queue.shift(); job; job = queue.shift()) {
            if (signal?.aborted) throw cancelledError();
            finish(job, await worker.merge(mergeInput(job)));
          }
        }),
      );
    }
    if (signal?.aborted) throw cancelledError();
    return entries;
  } catch (error) {
    throw signal?.aborted ? cancelledError() : error;
  } finally {
    signal?.removeEventListener("abort", stopAll);
    stopAll();
  }
}

/** Removes a download's frame files (kept until every page is merged). */
export async function dropFrames(downloaded: DownloadedPages): Promise<void> {
  const files = new Set([downloaded.firstFile, ...downloaded.pages.map((page) => page.file)]);
  await Promise.all(
    [...files].flatMap((file) => (file && existsSync(file) ? [rm(file, { force: true })] : [])),
  );
}

export function pageFigPath(copyDir: string, name: string, page: FigmaPageEntry): string | null {
  return page.dir ? path.join(copyDir, page.dir, `${name}.fig`) : null;
}

/** The page's document for the editor and agents (FigCraft names it after the file). */
export function pageDocPath(copyDir: string, name: string, page: FigmaPageEntry): string | null {
  return page.dir ? path.join(copyDir, page.dir, `${name}.figcraft`) : null;
}

/**
 * A page by name (and part, for a split page: its first part without one); without a name (or no
 * match) the first page Figma sent. The result is what opens: a page, or one part of it.
 */
export function findPage(
  pages: FigmaPageEntry[],
  name: string | null | undefined,
  part?: number | null,
): FigmaPageEntry | null {
  const page =
    (name ? pages.find((entry) => entry.name === name) : undefined) ??
    pages.find((entry) => entry.dir !== null) ??
    pages[0] ??
    null;
  if (!page?.parts?.length) return page;
  return page.parts.find((entry) => entry.part?.n === part) ?? page.parts[0];
}
