import { once } from "node:events";
import { createReadStream, createWriteStream, type WriteStream } from "node:fs";
import { open, rm, stat, writeFile } from "node:fs/promises";
import type { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import zlib from "node:zlib";
import { FigmaError } from "../errors.js";
import { decodeSchema, KiwiError } from "./kiwi.js";
import { CompiledSchema, KiwiWalker, varUintBytes, varUintLength } from "./kiwi-walk.js";
import { frameBytes, readFrameFile } from "./scene-frames.js";
import { LiveSyncError } from "./session.js";

// The merge of the scene download (ADR-0089): every page's NODE_CHANGES frames → ONE Kiwi
// Message in a `.fig` canvas (`fig-kiwi`, version 101, the schema chunk, the message chunk) that
// figcraft-cli imports, plus `figma-tree.jsonl` for the FigCraft → Figma id map.
//
// Bytes are copied, not decoded: each NodeChange's bytes go through as they are, except blob
// indices (Message.blobs is per message, so `commandsBlob`, `vectorNetworkBlob`, … are renumbered
// into the merged list) and nodes already taken from another frame (pages repeat the DOCUMENT,
// the CANVAS nodes and shared nodes; the first full copy of a guid wins). Two passes over the
// frames on disk: the first picks the nodes and blobs and counts them (Kiwi arrays are
// count-prefixed), the second streams them into the message chunk (stored, see
// MessageCompression; the blobs go to a side file and follow the nodes, Kiwi fields being
// tagged). Per node the merge keeps ~60 bytes in typed arrays plus its name and position bytes.

/** FigCraft 0.19 refuses a `.fig` whose decompressed message is larger (craft-fig MAX_CHUNK). */
export const FIGCRAFT_MAX_MESSAGE_BYTES = 512 * 1024 * 1024;
/** FigCraft 0.19's value ceiling for one message on 64-bit hosts (craft-fig `value_budget`). */
export const FIGCRAFT_MAX_VALUES = 128 * 1024 * 1024;
/** A blob index that names no blob (an index the source message did not have). */
const NO_BLOB = 0xffffffff;
const FIG_KIWI = Buffer.from("fig-kiwi");
const CANVAS_VERSION = 101;

const F_PARENT = 1;
const F_REMOVED = 2;

/** guid → record, open addressing over typed arrays (a Map of strings costs ~10× as much). */
class GuidTable {
  private mask: number;
  private keyS: Uint32Array;
  private keyL: Uint32Array;
  private vals: Int32Array;
  private size = 0;

  constructor(capacity = 1 << 16) {
    this.mask = capacity - 1;
    this.keyS = new Uint32Array(capacity);
    this.keyL = new Uint32Array(capacity);
    this.vals = new Int32Array(capacity).fill(-1);
  }

  private slot(s: number, l: number): number {
    let h = Math.imul(s ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(l, 0xc2b2ae35);
    h ^= h >>> 15;
    h = Math.imul(h, 0x27d4eb2f);
    h ^= h >>> 13;
    let i = h & this.mask;
    while (this.vals[i] !== -1 && (this.keyS[i] !== s || this.keyL[i] !== l))
      i = (i + 1) & this.mask;
    return i;
  }

  get(s: number, l: number): number {
    return this.vals[this.slot(s, l)];
  }

  set(s: number, l: number, value: number): void {
    const i = this.slot(s, l);
    if (this.vals[i] === -1) {
      this.size += 1;
      this.keyS[i] = s;
      this.keyL[i] = l;
    }
    this.vals[i] = value;
    if (this.size * 2 > this.mask) this.grow();
  }

  private grow(): void {
    const { keyS, keyL, vals } = this;
    const capacity = (this.mask + 1) * 2;
    this.mask = capacity - 1;
    this.keyS = new Uint32Array(capacity);
    this.keyL = new Uint32Array(capacity);
    this.vals = new Int32Array(capacity).fill(-1);
    for (let i = 0; i < vals.length; i++) {
      if (vals[i] === -1) continue;
      const j = this.slot(keyS[i], keyL[i]);
      this.keyS[j] = keyS[i];
      this.keyL[j] = keyL[i];
      this.vals[j] = vals[i];
    }
  }
}

function grown<T extends Uint8Array | Uint32Array | Int32Array | Float64Array>(
  array: T,
  need: number,
): T {
  if (need <= array.length) return array;
  const next = new (array.constructor as new (n: number) => T)(
    Math.max(need, array.length * 2, 1024),
  );
  next.set(array);
  return next;
}

class ByteArena {
  buf = Buffer.allocUnsafe(1 << 20);
  length = 0;

  push(src: Uint8Array, start: number, end: number): number {
    const n = end - start;
    if (this.length + n > this.buf.length) {
      const next = Buffer.allocUnsafe(Math.max(this.buf.length * 2, this.length + n));
      this.buf.copy(next, 0, 0, this.length);
      this.buf = next;
    }
    this.buf.set(src.subarray(start, end), this.length);
    const at = this.length;
    this.length += n;
    return at;
  }
}

/** The nodes the merge keeps: one row per unique guid, columns in typed arrays. */
class NodeRecords {
  count = 0;
  guidS = new Uint32Array(0);
  guidL = new Uint32Array(0);
  parentS = new Uint32Array(0);
  parentL = new Uint32Array(0);
  flags = new Uint8Array(0);
  type = new Int32Array(0);
  ordinal = new Float64Array(0);
  bytes = new Uint32Array(0);
  values = new Uint32Array(0);
  nameOff = new Uint32Array(0);
  nameLen = new Uint32Array(0);
  posOff = new Uint32Array(0);
  posLen = new Uint32Array(0);
  readonly names = new ByteArena();
  readonly positions = new ByteArena();

  add(): number {
    const r = this.count++;
    const n = this.count;
    this.guidS = grown(this.guidS, n);
    this.guidL = grown(this.guidL, n);
    this.parentS = grown(this.parentS, n);
    this.parentL = grown(this.parentL, n);
    this.flags = grown(this.flags, n);
    this.type = grown(this.type, n);
    this.ordinal = grown(this.ordinal, n);
    this.bytes = grown(this.bytes, n);
    this.values = grown(this.values, n);
    this.nameOff = grown(this.nameOff, n);
    this.nameLen = grown(this.nameLen, n);
    this.posOff = grown(this.posOff, n);
    this.posLen = grown(this.posLen, n);
    return r;
  }
}

/** Writes into a streaming compressor with backpressure and counts what goes in. */
class CompressedSink {
  written = 0;
  private readonly compressor: Transform;
  private readonly done: Promise<void>;

  constructor(
    file: WriteStream,
    private readonly limit: number,
    compression: MessageCompression,
  ) {
    const zstd = (zlib as unknown as { createZstdCompress?: () => Transform }).createZstdCompress;
    // FigCraft reads zstd (by magic) or raw deflate chunks; Node < 22.15 has no zstd stream.
    this.compressor = compression === "zstd" && zstd ? zstd() : zlib.createDeflateRaw({ level: 0 });
    this.done = pipeline(this.compressor, file);
    this.done.catch(() => undefined);
  }

  async write(data: Uint8Array): Promise<void> {
    if (data.length === 0) return;
    this.written += data.length;
    if (this.written > this.limit) throw tooLarge(this.written, this.limit);
    if (!this.compressor.write(data)) await once(this.compressor, "drain");
  }

  async end(): Promise<void> {
    this.compressor.end();
    await this.done;
  }

  destroy(): void {
    this.compressor.destroy();
  }
}

function mib(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

function tooLarge(bytes: number, limit: number): FigmaError {
  return new FigmaError(
    "too_large",
    `This Figma file's scene is ${mib(bytes)} uncompressed (or more); FigCraft 0.19 opens at most ${mib(limit)} in one .fig.`,
  );
}

function tooManyValues(values: number, limit: number): FigmaError {
  return new FigmaError(
    "too_large",
    `This Figma file's scene holds ${values.toLocaleString("en-US")} values; FigCraft 0.19 opens at most ${limit.toLocaleString("en-US")}.`,
  );
}

/** A malformed frame is a protocol change, as the sync connection reports it. */
function protocolError(error: unknown): unknown {
  if (!(error instanceof KiwiError)) return error;
  return new LiveSyncError("unavailable", `Figma's sync protocol changed: ${error.message}`);
}

export interface MergeInput {
  /** The schema chunk as the fig-wire frame carried it (compressed), written as is. */
  schemaChunk: Uint8Array;
  /** The decompressed binary schema. */
  schemaBytes: Uint8Array;
  /** Frame files in merge order; earlier files win for repeated nodes. */
  frameFiles: string[];
  figPath: string;
  treePath: string;
  sessionID: number;
  signal?: AbortSignal;
  /** Defaults: FigCraft 0.19's limits. */
  maxMessageBytes?: number;
  maxValues?: number;
  /** Default `store`; see MessageCompression. */
  compression?: MessageCompression;
}

/**
 * How the message chunk is written. `store`: raw deflate in stored blocks, so the `.fig` is as
 * large as the message. FigCraft 0.19 sizes its budgets from the `.fig`'s byte count (4 values
 * and 1/8 layer per byte, at least 20 M values and 200 k layers, at most 128 M and 2 M) and
 * `figcraft-cli convert` never retries with more, so a well-compressed file is refused: 1 M
 * nodes of the large fake zstd-compress to 6.9 MB, a 27.5 M value budget for 38.6 M values.
 * Stored, anything past 32 MiB gets the ceilings. `zstd` makes small files for other uses.
 */
export type MessageCompression = "store" | "zstd";

export interface MergeResult {
  /** Unique nodes in the message. */
  nodes: number;
  /** Lines of figma-tree.jsonl (nodes reachable from the DOCUMENT). */
  treeNodes: number;
  /** Decompressed message bytes. */
  messageBytes: number;
  /** Values FigCraft's decoder counts for the message. */
  values: number;
  blobs: number;
  /** Layers under each page (by page id), the page itself not counted. */
  pageNodes: Map<string, number>;
}

/** Where each walked element of the current frame ends up. */
interface FrameScan {
  sizes: number[];
  values: number[];
  refs: number[];
}

class SceneMerger {
  private readonly schema: CompiledSchema;
  private readonly walker: KiwiWalker;
  private readonly table = new GuidTable();
  private readonly rec = new NodeRecords();
  /** Per frame, old blob index → new index, or -1 when no kept node names it. */
  private readonly maps: Int32Array[] = [];
  private readonly blobDef: number;
  private ordinal = 0;
  private kept = 0;
  private nodeBytes = 0;
  private nodeValues = 0;
  private usedBlobs = 0;
  private blobBytes = 0;
  private blobValues = 0;
  private refDelta = 0;
  private readonly scan: FrameScan = { sizes: [], values: [], refs: [] };

  constructor(private readonly input: MergeInput) {
    this.schema = new CompiledSchema(decodeSchema(input.schemaBytes));
    this.walker = new KiwiWalker(this.schema);
    this.blobDef = this.schema.msgBlobs?.def ?? -1;
  }

  private aborted(): void {
    if (this.input.signal?.aborted) throw new FigmaError("cancelled", "Import cancelled.");
  }

  private async *frames(): AsyncGenerator<Uint8Array> {
    for (const file of this.input.frameFiles)
      for await (const frame of readFrameFile(file)) {
        this.aborted();
        yield frameBytes(frame);
      }
  }

  /** Walks a frame's Message, handing its node and blob lists to the callbacks. */
  private walkMessage(raw: Uint8Array, onNodes: (n: number) => void, onBlobs: (n: number) => void) {
    const { walker, schema } = this;
    const def = schema.defs[schema.message];
    walker.reset(raw);
    for (;;) {
      const id = walker.varUint();
      if (id === 0) break;
      const field = def.byId[id];
      if (!field) throw new KiwiError(`message: Message has no field ${id}`);
      if (field === schema.msgNodes || field === schema.msgBlobs) {
        const n = walker.varUint();
        if (n > walker.left()) throw new KiwiError("message: array longer than the data");
        if (field === schema.msgNodes) onNodes(n);
        else onBlobs(n);
      } else walker.field(field, 0);
    }
    if (walker.pos > raw.length) throw new KiwiError("unexpected end of data");
  }

  // Pass 1 -------------------------------------------------------------------------------------

  async pickNodes(): Promise<void> {
    for await (const raw of this.frames()) {
      const { scan } = this;
      scan.sizes.length = 0;
      scan.values.length = 0;
      scan.refs.length = 0;
      this.walkMessage(
        raw,
        (n) => {
          for (let i = 0; i < n; i++) this.pickNode(raw);
        },
        (n) => this.measureBlobs(n),
      );
      this.mapBlobs();
    }
  }

  private measureBlobs(n: number): void {
    const { walker, scan } = this;
    for (let i = 0; i < n; i++) {
      const start = walker.pos;
      walker.values = 0;
      walker.def(this.blobDef, 1);
      scan.sizes.push(walker.pos - start);
      scan.values.push(walker.values);
    }
  }

  private pickNode(raw: Uint8Array): void {
    const { walker, schema, rec, table } = this;
    const start = walker.pos;
    walker.node();
    const end = walker.pos;
    if (end > raw.length) throw new KiwiError("unexpected end of data");
    const ord = this.ordinal++;
    if (!walker.hasGuid) return;
    let r = table.get(walker.guidS, walker.guidL);
    const live = r >= 0 && !(rec.flags[r] & F_REMOVED);
    if (schema.REMOVED >= 0 && walker.phase === schema.REMOVED) {
      if (live) this.drop(r);
      return;
    }
    // A sparse patch (no type) is not a node of the initial sync; a repeat is not new.
    if (walker.type < 0 || live) return;
    if (r < 0) {
      r = rec.add();
      table.set(walker.guidS, walker.guidL, r);
    }
    rec.guidS[r] = walker.guidS;
    rec.guidL[r] = walker.guidL;
    rec.flags[r] = walker.hasParent ? F_PARENT : 0;
    rec.parentS[r] = walker.parentS;
    rec.parentL[r] = walker.parentL;
    rec.type[r] = walker.type;
    rec.ordinal[r] = ord;
    rec.bytes[r] = end - start;
    rec.values[r] = walker.values;
    rec.nameOff[r] =
      walker.nameStart >= 0 ? rec.names.push(raw, walker.nameStart, walker.nameEnd) : 0;
    rec.nameLen[r] = walker.nameStart >= 0 ? walker.nameEnd - walker.nameStart : 0;
    rec.posOff[r] =
      walker.posStart >= 0 ? rec.positions.push(raw, walker.posStart, walker.posEnd) : 0;
    rec.posLen[r] = walker.posStart >= 0 ? walker.posEnd - walker.posStart : 0;
    this.kept += 1;
    this.nodeBytes += end - start;
    this.nodeValues += walker.values;
    const refs = walker.refs;
    for (let k = 2; k < refs.length; k += 3) this.scan.refs.push(refs[k]);
  }

  private drop(r: number): void {
    const { rec } = this;
    rec.flags[r] |= F_REMOVED;
    this.kept -= 1;
    this.nodeBytes -= rec.bytes[r];
    this.nodeValues -= rec.values[r];
  }

  /** Numbers the frame's blobs that kept nodes name, in order, after the earlier frames'. */
  private mapBlobs(): void {
    const { sizes, values, refs } = this.scan;
    const map = new Int32Array(sizes.length).fill(-1);
    for (const old of refs) if (old < map.length) map[old] = -2;
    for (let b = 0; b < map.length; b++) {
      if (map[b] !== -2) continue;
      map[b] = this.usedBlobs++;
      this.blobBytes += sizes[b];
      this.blobValues += values[b];
    }
    for (const old of refs)
      this.refDelta += varUintLength(old < map.length ? map[old] : NO_BLOB) - varUintLength(old);
    this.maps.push(map);
  }

  /** Message bytes and values as counted after pass 1; throws past FigCraft's limits. */
  plan(): { header: Buffer; blobsHeader: Buffer; values: number } {
    const { schema, input } = this;
    const maxBytes = input.maxMessageBytes ?? FIGCRAFT_MAX_MESSAGE_BYTES;
    const maxValues = input.maxValues ?? FIGCRAFT_MAX_VALUES;
    const header = messageHeader(schema, input.sessionID, this.kept);
    const blobsHeader =
      schema.msgBlobs && this.usedBlobs > 0
        ? Buffer.concat([varUintBytes(schema.msgBlobs.id), varUintBytes(this.usedBlobs)])
        : Buffer.alloc(0);
    const bytes =
      header.length + this.nodeBytes + this.refDelta + blobsHeader.length + this.blobBytes + 1;
    if (bytes > maxBytes) throw tooLarge(bytes, maxBytes);
    let values = 2 + this.kept + this.nodeValues;
    if (schema.msgType) values += 1;
    if (schema.msgSession) values += 1;
    if (blobsHeader.length) values += 1 + this.usedBlobs + this.blobValues;
    if (values > maxValues) throw tooManyValues(values, maxValues);
    return { header, blobsHeader, values };
  }

  // Pass 2 -------------------------------------------------------------------------------------

  /** Streams the kept nodes into `sink` and their blobs into `blobOut`. */
  async writeNodes(sink: CompressedSink, blobOut: WriteStream): Promise<void> {
    this.ordinal = 0;
    let frame = 0;
    let written = 0;
    for await (const raw of this.frames()) {
      const map = this.maps[frame++];
      const out = new Parts(raw);
      const blobs = new Parts(raw);
      this.walkMessage(
        raw,
        (n) => {
          for (let i = 0; i < n; i++) if (this.copyNode(out, map)) written += 1;
        },
        (n) => this.copyBlobs(n, blobs, map),
      );
      await sink.write(out.finish());
      const blobBytes = blobs.finish();
      if (blobBytes.length && !blobOut.write(blobBytes)) await once(blobOut, "drain");
    }
    if (written !== this.kept) throw new KiwiError("the frames changed between the two passes");
  }

  private copyNode(out: Parts, map: Int32Array): boolean {
    const { walker, rec } = this;
    const start = walker.pos;
    walker.node();
    const end = walker.pos;
    const ord = this.ordinal++;
    if (!walker.hasGuid) return false;
    const r = this.table.get(walker.guidS, walker.guidL);
    if (r < 0 || rec.flags[r] & F_REMOVED || rec.ordinal[r] !== ord) return false;
    const refs = walker.refs;
    let at = start;
    for (let k = 0; k < refs.length; k += 3) {
      const old = refs[k + 2];
      const next = old < map.length ? map[old] : NO_BLOB;
      if (next === old) continue;
      out.copy(at, refs[k]);
      out.bytes(varUintBytes(next));
      at = refs[k + 1];
    }
    out.copy(at, end);
    return true;
  }

  private copyBlobs(n: number, blobs: Parts, map: Int32Array): void {
    const { walker } = this;
    for (let b = 0; b < n; b++) {
      const start = walker.pos;
      walker.def(this.blobDef, 1);
      if (map[b] >= 0) blobs.copy(start, walker.pos);
    }
  }

  tree(): Promise<{ lines: number; pageNodes: Map<string, number> }> {
    return writeTree(this.rec, this.table, this.schema, this.input.treePath);
  }

  get nodes(): number {
    return this.kept;
  }

  get blobs(): number {
    return this.usedBlobs;
  }
}

export async function mergeFrames(input: MergeInput): Promise<MergeResult> {
  const merger = new SceneMerger(input);
  let plan: ReturnType<SceneMerger["plan"]>;
  try {
    await merger.pickNodes();
    plan = merger.plan();
  } catch (error) {
    throw protocolError(error);
  }
  const maxBytes = input.maxMessageBytes ?? FIGCRAFT_MAX_MESSAGE_BYTES;
  const schemaLength = Buffer.alloc(4);
  schemaLength.writeUInt32LE(input.schemaChunk.length, 0);
  const versionBytes = Buffer.alloc(4);
  versionBytes.writeUInt32LE(CANVAS_VERSION, 0);
  const prefix = Buffer.concat([
    FIG_KIWI,
    versionBytes,
    schemaLength,
    input.schemaChunk,
    Buffer.alloc(4),
  ]);
  await writeFile(input.figPath, prefix);
  const blobsPath = `${input.figPath}.blobs`;
  const sink = new CompressedSink(
    createWriteStream(input.figPath, { flags: "a" }),
    maxBytes,
    input.compression ?? "store",
  );
  const blobOut = createWriteStream(blobsPath);
  try {
    await sink.write(plan.header);
    await merger.writeNodes(sink, blobOut);
    blobOut.end();
    await once(blobOut, "finish");
    if (plan.blobsHeader.length) {
      await sink.write(plan.blobsHeader);
      for await (const chunk of createReadStream(blobsPath, { highWaterMark: 1 << 22 }))
        await sink.write(chunk as Buffer);
    }
    await sink.write(Uint8Array.of(0));
    await sink.end();
    const packed = (await stat(input.figPath)).size - prefix.length;
    if (packed > 0xffffffff) throw tooLarge(sink.written, maxBytes);
    const handle = await open(input.figPath, "r+");
    try {
      const length = Buffer.alloc(4);
      length.writeUInt32LE(packed, 0);
      await handle.write(length, 0, 4, prefix.length - 4);
    } finally {
      await handle.close();
    }
  } catch (error) {
    sink.destroy();
    blobOut.destroy();
    await rm(input.figPath, { force: true });
    throw protocolError(error);
  } finally {
    await rm(blobsPath, { force: true });
  }
  const tree = await merger.tree();
  return {
    nodes: merger.nodes,
    treeNodes: tree.lines,
    messageBytes: sink.written,
    values: plan.values,
    blobs: merger.blobs,
    pageNodes: tree.pageNodes,
  };
}

function messageHeader(schema: CompiledSchema, sessionID: number, count: number): Buffer {
  const parts: Uint8Array[] = [];
  if (schema.msgType && schema.NODE_CHANGES >= 0)
    parts.push(varUintBytes(schema.msgType.id), varUintBytes(schema.NODE_CHANGES));
  if (schema.msgSession) parts.push(varUintBytes(schema.msgSession.id), varUintBytes(sessionID));
  parts.push(varUintBytes(schema.msgNodes.id), varUintBytes(count));
  return Buffer.concat(parts);
}

/** Runs of one frame's bytes plus small rewritten pieces, joined once per frame. */
class Parts {
  private readonly list: Uint8Array[] = [];
  private runStart = -1;
  private runEnd = -1;

  constructor(private readonly raw: Uint8Array) {}

  copy(start: number, end: number): void {
    if (end <= start) return;
    if (this.runStart >= 0 && this.runEnd === start) {
      this.runEnd = end;
      return;
    }
    this.flush();
    this.runStart = start;
    this.runEnd = end;
  }

  bytes(data: Uint8Array): void {
    this.flush();
    this.list.push(data);
  }

  private flush(): void {
    if (this.runStart >= 0) this.list.push(this.raw.subarray(this.runStart, this.runEnd));
    this.runStart = -1;
  }

  finish(): Buffer {
    this.flush();
    return this.list.length === 1 ? Buffer.from(this.list[0]) : Buffer.concat(this.list);
  }
}

interface ChildLists {
  root: number;
  childCount: Int32Array;
  /** Children of r are children[first[r] .. first[r + 1]), in position order. */
  first: Int32Array;
  children: Int32Array;
}

/** Each kept node's children by `parentIndex`, siblings by position (then first seen). */
function childLists(rec: NodeRecords, table: GuidTable, schema: CompiledSchema): ChildLists {
  const n = rec.count;
  const parent = new Int32Array(n).fill(-1);
  const childCount = new Int32Array(n);
  let root = -1;
  for (let r = 0; r < n; r++) {
    if (rec.flags[r] & F_REMOVED) continue;
    if (root < 0 && rec.type[r] === schema.DOCUMENT) root = r;
    if (!(rec.flags[r] & F_PARENT)) continue;
    const p = table.get(rec.parentS[r], rec.parentL[r]);
    if (p < 0 || p === r || rec.flags[p] & F_REMOVED) continue;
    parent[r] = p;
    childCount[p] += 1;
  }
  if (root < 0) throw new LiveSyncError("unavailable", "Figma's scenegraph has no document node.");
  const first = new Int32Array(n + 1);
  for (let r = 0; r < n; r++) first[r + 1] = first[r] + childCount[r];
  const fill = first.slice(0, n);
  const children = new Int32Array(first[n]);
  for (let r = 0; r < n; r++) if (parent[r] >= 0) children[fill[parent[r]]++] = r;
  const pos = rec.positions.buf;
  const compare = (a: number, b: number) => {
    const ao = rec.posOff[a];
    const bo = rec.posOff[b];
    const al = rec.posLen[a];
    const bl = rec.posLen[b];
    const m = al < bl ? al : bl;
    for (let i = 0; i < m; i++) {
      const d = pos[ao + i] - pos[bo + i];
      if (d !== 0) return d;
    }
    return al - bl || a - b;
  };
  for (let r = 0; r < n; r++)
    if (childCount[r] > 1) children.subarray(first[r], first[r + 1]).sort(compare);
  return { root, childCount, first, children };
}

/**
 * `figma-tree.jsonl`: `[id, name, childCount]` per node in post-order (children before their
 * parent, siblings by `parentIndex.position`), the DOCUMENT last. Nodes whose parent never
 * arrived are left out (they are not in the document's tree).
 */
async function writeTree(
  rec: NodeRecords,
  table: GuidTable,
  schema: CompiledSchema,
  treePath: string,
): Promise<{ lines: number; pageNodes: Map<string, number> }> {
  const { root, childCount, first, children } = childLists(rec, table, schema);
  const n = rec.count;
  const out = createWriteStream(treePath);
  const done = once(out, "finish");
  const size = new Int32Array(n);
  const stack = new Int32Array(n);
  const cursor = new Int32Array(n);
  const pageNodes = new Map<string, number>();
  const names = rec.names.buf;
  let lines = 0;
  let batch: string[] = [];
  stack[0] = root;
  size[root] = 1;
  let depth = 1;
  while (depth > 0) {
    const r = stack[depth - 1];
    const i = cursor[depth - 1];
    if (i < childCount[r]) {
      cursor[depth - 1] = i + 1;
      const c = children[first[r] + i];
      stack[depth] = c;
      cursor[depth] = 0;
      size[c] = 1;
      depth += 1;
      continue;
    }
    depth -= 1;
    if (depth > 0) size[stack[depth - 1]] += size[r];
    const id = `${rec.guidS[r]}:${rec.guidL[r]}`;
    if (depth === 1 && rec.type[r] === schema.CANVAS) pageNodes.set(id, size[r] - 1);
    const name = names.toString("utf8", rec.nameOff[r], rec.nameOff[r] + rec.nameLen[r]);
    batch.push(JSON.stringify([id, name, childCount[r]]));
    lines += 1;
    if (batch.length >= 20_000) {
      if (!out.write(`${batch.join("\n")}\n`)) await once(out, "drain");
      batch = [];
    }
  }
  if (batch.length) out.write(`${batch.join("\n")}\n`);
  out.end();
  await done;
  return { lines, pageNodes };
}
