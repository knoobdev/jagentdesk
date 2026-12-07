import { createWriteStream } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { WebSocket } from "ws";
import { FigmaError } from "../errors.js";
import { CompiledSchema, KiwiWalker } from "./kiwi-walk.js";
import { discoverPages, frameBytes, messageHead } from "./scene-frames.js";
import { mergeFrames } from "./scene-merge.js";
import { LiveSyncError, type LiveCredentials } from "./session.js";
import type { KiwiSchema } from "./kiwi.js";
import { decodeFrame, isFigWireFrame, schemaFromFigWire } from "./wire.js";

// The whole file over Figma's sync channel (ADR-0089), streamed to disk. Pages load lazily: a
// connection sends the DOCUMENT, every CANVAS and the subtree of the page named by
// `scenegraph-queries-initial-nodes` (figma-kiwi-protocol `bin/capture-all-pages.mjs` loads the
// file once per page the same way). So one connection lists the pages, then one connection per
// page (at most `concurrency` at a time) writes each frame to its page's file as it arrives.
// The import merges each page's frames on their own into that page's `.fig` (scene-merge.ts,
// workspace.ts), so no step ever holds or converts the whole file; `downloadScene` merges every
// page into one `.fig` for tests. Memory holds a frame at a time: the largest files are millions
// of nodes, gigabytes as JSON.
//
// The first connection asks for page `0:1`. When that brings no pages (the file has no `0:1`, or
// the server answered with changes only), it is asked again without naming a page, so the server
// picks; if that also lists none, the error says what each connection received (message types,
// access, signals; never names or ids) so a real account's answer can be read from the log.
//
// A page that fails is tried once more, then reported by name while the others carry on. A
// refused cookie (401/403) stops everything with `sign_in_again`; the signal cancels everything.
// The cookie goes only into the upgrade headers; errors never carry it.

export interface SceneDownloadProgress {
  phase: "loading";
  page: string;
  done: number;
  total: number;
}

export interface SceneDownloadResult {
  figPath: string;
  treePath: string;
  pages: { id: string; name: string; nodes: number; bytes: number }[];
  pageErrors: { pageId: string; name: string; error: string; errorCode: string | null }[];
  nodes: number;
  messageBytes: number;
  sessionID: number;
}

/** The node the first connection asks for: Figma's own default (the first page). */
const FIRST_NODE = "0:1";
const DEFAULT_CONCURRENCY = 4;
const DEFAULT_TIMEOUT_MS = 30_000;
/**
 * Without JOIN_END, a page counts as loaded this long after its last NODE_CHANGES. Longer than
 * session.ts's 1.5 s: a heavy page can pause mid-stream, and stopping early loses its layers.
 */
const SYNC_QUIET_MS = 10_000;
/** Largest single frame accepted (ws defaults to 100 MiB). */
const MAX_PAYLOAD = 1024 * 1024 * 1024;

interface Connection {
  schemaChunk: Uint8Array;
  schemaBytes: Uint8Array;
  walker: KiwiWalker;
  sessionID: number | null;
  frames: number;
  bytes: number;
  seen: ConnectionSeen;
}

/** What a connection received, for the error when no pages came (no names, ids or values). */
export interface ConnectionSeen {
  /** Message type name → count, schema frame excluded. */
  types: Record<string, number>;
  /** JOIN_START's `access`, when the schema has it. */
  access: string | null;
  /** SIGNAL names (Figma's constants), at most 8. */
  signals: string[];
  /** How the connection ended: JOIN_END, the quiet timer after NODE_CHANGES. */
  ended: "join_end" | "quiet";
}

/** Small frames other than NODE_CHANGES are decoded whole for ConnectionSeen. */
const SEEN_DECODE_MAX = 64 * 1024;

function describeSeen(asked: string, seen: ConnectionSeen): string {
  const types = Object.entries(seen.types)
    .map(([type, count]) => `${type} ${count}`)
    .join(", ");
  const extra = [
    seen.access ? `access ${seen.access}` : null,
    seen.signals.length ? `signals ${seen.signals.join(", ")}` : null,
    `ended by ${seen.ended === "join_end" ? "JOIN_END" : "silence"}`,
  ].filter(Boolean);
  return `${asked}: ${types || "nothing"}; ${extra.join("; ")}`;
}

/** A Figma constant, or a placeholder when it looks like anything else (never user data). */
function constantName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return /^[A-Za-z][A-Za-z0-9_.-]{0,47}$/.test(value) ? value : "(other)";
}

function cancelled(): FigmaError {
  return new FigmaError("cancelled", "Import cancelled.");
}

function isFatal(error: unknown): boolean {
  return (
    (error instanceof LiveSyncError && error.kind === "sign_in_again") ||
    (error instanceof FigmaError && error.code === "cancelled")
  );
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && Buffer.from(a).equals(Buffer.from(b));
}

function toBytes(data: WebSocket.RawData): Uint8Array {
  if (Array.isArray(data)) return new Uint8Array(Buffer.concat(data));
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

interface SeenSchema {
  walker: KiwiWalker;
  kiwi: KiwiSchema;
  /** MessageType value → name. */
  typeNames: Map<number, string>;
}

function seenSchema(kiwi: KiwiSchema): SeenSchema {
  const compiled = new CompiledSchema(kiwi);
  const typeNames = new Map<number, string>();
  if (compiled.msgType)
    for (const [name, value] of compiled.defs[compiled.msgType.def].values)
      typeNames.set(value, name);
  return { walker: new KiwiWalker(compiled), kiwi, typeNames };
}

/** Counts a frame by type; small frames give JOIN_START's `access` and SIGNAL names. */
function noteSeen(schema: SeenSchema, type: number, raw: Uint8Array, seen: ConnectionSeen): void {
  const s = schema.walker.s;
  const name = schema.typeNames.get(type) ?? `#${type}`;
  seen.types[name] = (seen.types[name] ?? 0) + 1;
  if (type === s.NODE_CHANGES || raw.length > SEEN_DECODE_MAX) return;
  try {
    const message = decodeFrame(schema.kiwi, raw) as Record<string, unknown>;
    if (type === s.JOIN_START) seen.access = constantName(message.access);
    const signal = constantName(message.signalName);
    if (signal && seen.signals.length < 8) seen.signals.push(signal);
  } catch {
    // Diagnostics only: a frame this decoder can't read is still counted by type.
  }
}

/** One sync connection; every NODE_CHANGES frame goes to `file` as `u32 length + bytes`. */
function loadConnection(input: {
  url: string;
  credentials: LiveCredentials;
  origin?: string;
  file: string;
  timeoutMs: number;
  signal: AbortSignal;
  /** The schema of the first connection: every page must speak the same one. */
  schemaBytes?: Uint8Array;
}): Promise<Connection> {
  return new Promise((resolve, reject) => {
    if (input.signal.aborted) {
      reject(cancelled());
      return;
    }
    const ws = new WebSocket(input.url, {
      headers: {
        Origin: input.origin ?? "https://www.figma.com",
        Cookie: input.credentials.cookie,
        "User-Agent": input.credentials.userAgent || "Mozilla/5.0",
      },
      perMessageDeflate: false,
      handshakeTimeout: input.timeoutMs,
      maxPayload: MAX_PAYLOAD,
    });
    const out = createWriteStream(input.file);
    out.on("error", (error) => fail(error));
    let settled = false;
    let schema: (Omit<Connection, "sessionID" | "frames" | "bytes" | "seen"> & SeenSchema) | null =
      null;
    const seen: ConnectionSeen = { types: {}, access: null, signals: [], ended: "quiet" };
    let sessionID: number | null = null;
    let frames = 0;
    let bytes = 0;
    let quiet: NodeJS.Timeout | null = null;
    let idle: NodeJS.Timeout | null = null;
    const onAbort = () => fail(cancelled());
    input.signal.addEventListener("abort", onAbort, { once: true });
    const clear = () => {
      if (quiet) clearTimeout(quiet);
      if (idle) clearTimeout(idle);
      input.signal.removeEventListener("abort", onAbort);
    };
    const resetIdle = () => {
      if (idle) clearTimeout(idle);
      idle = setTimeout(
        () => fail(new LiveSyncError("unavailable", "Figma did not send the file in time.")),
        input.timeoutMs,
      );
    };
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      clear();
      ws.terminate();
      out.destroy();
      reject(error);
    };
    const done = () => {
      if (settled || !schema) return;
      settled = true;
      clear();
      ws.close(1000);
      setTimeout(() => ws.terminate(), 2000).unref();
      const { schemaChunk, schemaBytes, walker } = schema;
      out.end(() => resolve({ schemaChunk, schemaBytes, walker, sessionID, frames, bytes, seen }));
    };
    resetIdle();
    ws.on("unexpected-response", (_request, response) => {
      const status = response.statusCode ?? 0;
      fail(
        status === 401 || status === 403
          ? new LiveSyncError("sign_in_again", "Figma refused the saved sign-in.")
          : new LiveSyncError("unavailable", `Figma answered ${status} to the sync connection.`),
      );
    });
    ws.on("error", (error) =>
      fail(
        new LiveSyncError("unavailable", `Could not reach Figma's sync server: ${error.message}`),
      ),
    );
    ws.on("close", (code) =>
      fail(new LiveSyncError("unavailable", `Figma closed the sync connection (${code}).`)),
    );
    ws.on("message", (data, isBinary) => {
      if (!isBinary || settled) return;
      resetIdle();
      const frame = toBytes(data);
      try {
        if (!schema) {
          if (!isFigWireFrame(frame)) throw new Error("The first frame carried no schema.");
          const parsed = schemaFromFigWire(frame);
          if (input.schemaBytes && !sameBytes(parsed.bytes, input.schemaBytes))
            throw new Error("A page came with another schema.");
          schema = {
            schemaChunk: Uint8Array.from(frame.subarray(12)),
            schemaBytes: parsed.bytes,
            ...seenSchema(parsed.schema),
          };
          return;
        }
        const s = schema.walker.s;
        const raw = frameBytes(frame);
        const head = messageHead(schema.walker, raw);
        noteSeen(schema, head.type, raw, seen);
        if (head.sessionID !== null && (head.type === s.JOIN_START || sessionID === null))
          sessionID = head.sessionID;
        if (head.type === s.NODE_CHANGES) {
          const length = Buffer.alloc(4);
          length.writeUInt32LE(frame.length, 0);
          out.write(length);
          if (!out.write(frame)) {
            ws.pause();
            out.once("drain", () => ws.resume());
          }
          frames += 1;
          bytes += frame.length;
          if (quiet) clearTimeout(quiet);
          quiet = setTimeout(done, SYNC_QUIET_MS);
        }
        if (head.type === s.JOIN_END) {
          seen.ended = "join_end";
          done();
        }
      } catch (error) {
        fail(
          new LiveSyncError(
            "unavailable",
            `Figma's sync protocol changed: ${error instanceof Error ? error.message : String(error)}`,
          ),
        );
      }
    });
  });
}

function errorCode(error: unknown): string | null {
  if (error instanceof LiveSyncError) return error.kind;
  if (error instanceof FigmaError) return error.code;
  return null;
}

/** Runs `load` and, unless it failed for good (sign-in, cancel), once more. */
async function withRetry<T>(load: () => Promise<T>): Promise<T> {
  try {
    return await load();
  } catch (error) {
    if (isFatal(error)) throw error;
    return load();
  }
}

export interface DownloadInput {
  /** The sync address asking for `initialNode` whole; `null` asks for no page (server's pick). */
  urlFor: (initialNode: string | null) => string;
  credentials: LiveCredentials;
  origin?: string;
  dir: string;
  concurrency?: number;
  onProgress?: (p: SceneDownloadProgress) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
}

/**
 * The first connection: page FIRST_NODE, then (no pages listed) no page named. Throws naming
 * what each connection received when neither lists a page.
 */
async function listPages(file: string, connect: (node: string | null) => Promise<Connection>) {
  const tried: string[] = [];
  for (const node of [FIRST_NODE, null]) {
    const opened = await withRetry(() => connect(node));
    const { canvases } = await discoverPages(file, opened.walker);
    if (canvases.length > 0) return { opened, firstNode: node, canvases };
    tried.push(describeSeen(node ? `page ${node}` : "no page", opened.seen));
  }
  throw new LiveSyncError(
    "unavailable",
    `Figma sent no pages for this file. Received (${tried.join(" | ")}).`,
  );
}

/** One page's frames on disk (`file` null when Figma would not send the page). */
export interface PageFrames {
  /** The CANVAS guid. */
  id: string;
  name: string;
  /** Figma's hidden canvas of local styles and variables. */
  internal: boolean;
  file: string | null;
  /** zstd frame bytes Figma sent for the page. */
  bytes: number;
}

export interface DownloadedPages {
  /** The schema chunk as the fig-wire frame carried it, and decompressed. */
  schemaChunk: Uint8Array;
  schemaBytes: Uint8Array;
  sessionID: number;
  /** The first connection's frames (the DOCUMENT, every CANVAS; page 1 when it is `0:1`). */
  firstFile: string;
  /** Every CANVAS in position order. */
  pages: PageFrames[];
  pageErrors: SceneDownloadResult["pageErrors"];
}

/**
 * Every page's NODE_CHANGES frames, one file per page in `dir` (`page-<n>.frames`), kept for the
 * caller: a page's frames alone are a complete document of that page (Figma sends the DOCUMENT,
 * every CANVAS and what the page uses with each page), so pages can be merged one at a time.
 */
export async function downloadPages(input: DownloadInput): Promise<DownloadedPages> {
  const controller = new AbortController();
  const stop = () => controller.abort();
  if (input.signal?.aborted) throw cancelled();
  input.signal?.addEventListener("abort", stop, { once: true });
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const concurrency = Math.max(1, input.concurrency ?? DEFAULT_CONCURRENCY);
  await mkdir(input.dir, { recursive: true });
  const frameFiles: string[] = [];
  let kept = false;
  const connect = (initialNode: string | null, file: string, schemaBytes?: Uint8Array) =>
    loadConnection({
      url: input.urlFor(initialNode),
      credentials: input.credentials,
      origin: input.origin,
      file,
      timeoutMs,
      signal: controller.signal,
      schemaBytes,
    });
  try {
    const firstFile = path.join(input.dir, "page-first.frames");
    frameFiles.push(firstFile);
    const { opened, firstNode, canvases } = await listPages(firstFile, (node) =>
      connect(node, firstFile),
    );
    const total = canvases.length;
    const fileOf = new Map<string, string>();
    const bytesOf = new Map<string, number>();
    const pageErrors: SceneDownloadResult["pageErrors"] = [];
    let done = 0;
    // Only a page the first connection named is known to have come whole with it.
    const firstPage = firstNode ? canvases.find((canvas) => canvas.id === firstNode) : undefined;
    if (firstPage) {
      fileOf.set(firstPage.id, firstFile);
      bytesOf.set(firstPage.id, opened.bytes);
      done += 1;
    }
    input.onProgress?.({ phase: "loading", page: (firstPage ?? canvases[0]).name, done, total });
    const queue = canvases
      .map((canvas, index) => ({ canvas, index }))
      .filter(({ canvas }) => canvas !== firstPage);
    let fatal: unknown = null;
    const worker = async () => {
      for (;;) {
        const next = queue.shift();
        if (!next || fatal) return;
        const { canvas, index } = next;
        const file = path.join(input.dir, `page-${index}.frames`);
        frameFiles.push(file);
        input.onProgress?.({ phase: "loading", page: canvas.name, done, total });
        try {
          const loaded = await withRetry(() => connect(canvas.id, file, opened.schemaBytes));
          fileOf.set(canvas.id, file);
          bytesOf.set(canvas.id, loaded.bytes);
        } catch (error) {
          if (isFatal(error)) {
            fatal ??= error;
            controller.abort();
            return;
          }
          pageErrors.push({
            pageId: canvas.id,
            name: canvas.name,
            error: error instanceof Error ? error.message : String(error),
            errorCode: errorCode(error),
          });
        }
        done += 1;
        input.onProgress?.({ phase: "loading", page: canvas.name, done, total });
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker));
    if (fatal) throw input.signal?.aborted ? cancelled() : fatal;
    if (controller.signal.aborted) throw cancelled();
    kept = true;
    return {
      schemaChunk: opened.schemaChunk,
      schemaBytes: opened.schemaBytes,
      sessionID: opened.sessionID ?? 0,
      firstFile,
      pages: canvases.map((canvas) => ({
        id: canvas.id,
        name: canvas.name,
        internal: canvas.internal,
        file: fileOf.get(canvas.id) ?? null,
        bytes: bytesOf.get(canvas.id) ?? 0,
      })),
      pageErrors,
    };
  } finally {
    input.signal?.removeEventListener("abort", stop);
    controller.abort();
    if (!kept) await Promise.all(frameFiles.map((file) => rm(file, { force: true })));
  }
}

/** The whole file as one `.fig` (every page merged) and `figma-tree.jsonl`. */
export async function downloadScene(input: DownloadInput): Promise<SceneDownloadResult> {
  const downloaded = await downloadPages(input);
  const frameFiles = [downloaded.firstFile, ...downloaded.pages.map((page) => page.file)];
  try {
    // The first connection's file goes first (its DOCUMENT and CANVAS copies win), then the
    // pages in order.
    const order = [downloaded.firstFile];
    for (const page of downloaded.pages)
      if (page.file && page.file !== downloaded.firstFile) order.push(page.file);
    const figPath = path.join(input.dir, "scene.fig");
    const treePath = path.join(input.dir, "figma-tree.jsonl");
    const merged = await mergeFrames({
      schemaChunk: downloaded.schemaChunk,
      schemaBytes: downloaded.schemaBytes,
      frameFiles: order,
      figPath,
      treePath,
      sessionID: downloaded.sessionID,
      signal: input.signal,
    });
    return {
      figPath,
      treePath,
      pages: downloaded.pages.map((page) => ({
        id: page.id,
        name: page.name,
        nodes: merged.pageNodes.get(page.id) ?? 0,
        bytes: page.bytes,
      })),
      pageErrors: downloaded.pageErrors,
      nodes: merged.nodes,
      messageBytes: merged.messageBytes,
      sessionID: downloaded.sessionID,
    };
  } finally {
    await Promise.all(frameFiles.flatMap((file) => (file ? [rm(file, { force: true })] : [])));
  }
}
