import { once } from "node:events";
import { createReadStream, createWriteStream, type WriteStream } from "node:fs";
import { mkdir, open, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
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
// tagged). Per node the merge keeps ~80 bytes in typed arrays plus its name and position bytes,
// and where its copy and its blob references sit: the frames are walked once (spec 48.2a F1: the
// walk is most of the import's CPU), and pass 2 and every part of a split page copy byte ranges.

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
  /** Where the row's copy sits: its frame (in merge order) and byte offset in that frame. */
  frame = new Uint32Array(0);
  start = new Uint32Array(0);
  /** The row's blob references: triples refs[refStart[r] * 3 ..] of (start, end, old index). */
  refStart = new Uint32Array(0);
  refLen = new Uint32Array(0);
  refs = new Uint32Array(0);
  refCount = 0;
  /** The components each node names: pairs symS/symL[symStart[r] .. + symLen[r]). */
  symStart = new Uint32Array(0);
  symLen = new Uint32Array(0);
  symS = new Uint32Array(0);
  symL = new Uint32Array(0);
  symCount = 0;
  readonly names = new ByteArena();
  readonly positions = new ByteArena();

  /** Records the components row `r` names (walker pairs: sessionID, localID). */
  setSymbols(r: number, pairs: number[]): void {
    const n = pairs.length / 2;
    this.symStart[r] = this.symCount;
    this.symLen[r] = n;
    if (n === 0) return;
    this.symS = grown(this.symS, this.symCount + n);
    this.symL = grown(this.symL, this.symCount + n);
    for (let i = 0; i < n; i++) {
      this.symS[this.symCount + i] = pairs[i * 2];
      this.symL[this.symCount + i] = pairs[i * 2 + 1];
    }
    this.symCount += n;
  }

  /** Records the blob references of row `r` (walker triples: start, end, old index). */
  setRefs(r: number, triples: number[]): void {
    const n = triples.length / 3;
    this.refStart[r] = this.refCount;
    this.refLen[r] = n;
    if (n === 0) return;
    this.refs = grown(this.refs, (this.refCount + n) * 3);
    const at = this.refCount * 3;
    for (let k = 0; k < triples.length; k++) this.refs[at + k] = triples[k];
    this.refCount += n;
  }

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
    this.symStart = grown(this.symStart, n);
    this.symLen = grown(this.symLen, n);
    this.frame = grown(this.frame, n);
    this.start = grown(this.start, n);
    this.refStart = grown(this.refStart, n);
    this.refLen = grown(this.refLen, n);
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
  /**
   * Spec 48.2a "Trang quá nặng": a page with more than `maxNodes` layers is written as parts by
   * top-level frame instead of one `.fig` at `figPath`: part `n` (from 1) goes to
   * `<dir>/<n>/<name>.fig` with its own `figma-tree.jsonl`. Each part holds its frames, the
   * page's components its instances name (with the frames holding them, nothing else of those),
   * and everything off the page (the DOCUMENT, every CANVAS, components of other pages, styles).
   */
  split?: { pageId: string; maxNodes: number; dir: string; name: string };
}

/** One part of a split page (MergeInput.split). */
export interface MergedPart {
  /** From 1. */
  n: number;
  /** Layers of the page in the part, the page itself not counted. */
  nodes: number;
  /** The part's top-level frames, in page order. */
  frames: { id: string; name: string }[];
  figPath: string;
  treePath: string;
  messageBytes: number;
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
  /** Set when the page was split (MergeInput.split): `figPath` and `treePath` are not written. */
  parts?: MergedPart[];
}

/** The blobs of one frame: where each sits in the decompressed frame, and its values. */
interface FrameBlobs {
  start: Uint32Array;
  end: Uint32Array;
  values: Uint32Array;
}

const NO_BLOBS: FrameBlobs = {
  start: new Uint32Array(0),
  end: new Uint32Array(0),
  values: new Uint32Array(0),
};

class SceneMerger {
  private readonly schema: CompiledSchema;
  private readonly walker: KiwiWalker;
  private readonly table = new GuidTable();
  private readonly rec = new NodeRecords();
  /** Per frame, old blob index → new index, or -1 when no kept node names it. */
  private maps: Int32Array[] = [];
  /** Rows written (MergeInput.split: one part's); null writes every row. */
  private keep: Uint8Array | null = null;
  private lists: ChildLists | null = null;
  private readonly blobDef: number;
  private ordinal = 0;
  private kept = 0;
  private nodeBytes = 0;
  private nodeValues = 0;
  private usedBlobs = 0;
  private blobBytes = 0;
  private blobValues = 0;
  private refDelta = 0;
  /** Old blob indices the current frame's kept nodes name. */
  private readonly frameRefs: number[] = [];
  /** Per frame (merge order), its blobs; filled by the one walk (pickNodes). */
  private readonly frameBlobs: FrameBlobs[] = [];
  /** Rows not removed, by ordinal (so by frame): what pass 2 and `restrict` go through. */
  private rowOrder: Int32Array | null = null;

  constructor(private readonly input: MergeInput) {
    this.schema = new CompiledSchema(decodeSchema(input.schemaBytes));
    this.walker = new KiwiWalker(this.schema);
    this.blobDef = this.schema.msgBlobs?.def ?? -1;
  }

  private aborted(): void {
    if (this.input.signal?.aborted) throw new FigmaError("cancelled", "Import cancelled.");
  }

  /** Each frame's Kiwi bytes in merge order; null for the frames `want` declines (not decompressed). */
  private async *frames(want?: (frame: number) => boolean): AsyncGenerator<Uint8Array | null> {
    let index = 0;
    for (const file of this.input.frameFiles)
      for await (const frame of readFrameFile(file)) {
        this.aborted();
        yield !want || want(index) ? frameBytes(frame) : null;
        index += 1;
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

  /**
   * The only walk of the frames: picks the nodes, and keeps where each kept copy and each blob
   * sits, so `restrict` and pass 2 copy bytes without walking them again.
   */
  async pickNodes(): Promise<void> {
    let frame = 0;
    for await (const raw of this.frames()) {
      if (!raw) continue;
      this.frameRefs.length = 0;
      let blobs = NO_BLOBS;
      this.walkMessage(
        raw,
        (n) => {
          for (let i = 0; i < n; i++) this.pickNode(raw, frame);
        },
        (n) => {
          blobs = this.measureBlobs(n);
        },
      );
      this.frameBlobs.push(blobs);
      this.mapBlobs(frame);
      frame += 1;
    }
  }

  private measureBlobs(n: number): FrameBlobs {
    const { walker } = this;
    const blobs: FrameBlobs = {
      start: new Uint32Array(n),
      end: new Uint32Array(n),
      values: new Uint32Array(n),
    };
    for (let i = 0; i < n; i++) {
      blobs.start[i] = walker.pos;
      walker.values = 0;
      walker.def(this.blobDef, 1);
      blobs.end[i] = walker.pos;
      blobs.values[i] = walker.values;
    }
    return blobs;
  }

  private pickNode(raw: Uint8Array, frame: number): void {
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
    rec.setSymbols(r, walker.symbolRefs);
    rec.frame[r] = frame;
    rec.start[r] = start;
    rec.setRefs(r, walker.refs);
    this.rowOrder = null;
    this.kept += 1;
    this.nodeBytes += end - start;
    this.nodeValues += walker.values;
    const refs = walker.refs;
    for (let k = 2; k < refs.length; k += 3) this.frameRefs.push(refs[k]);
  }

  /** Rows not removed, in ordinal order (computed once after pass 1). */
  private order(): Int32Array {
    if (this.rowOrder) return this.rowOrder;
    const { rec } = this;
    let live = 0;
    for (let r = 0; r < rec.count; r++) if (!(rec.flags[r] & F_REMOVED)) live += 1;
    const order = new Int32Array(live);
    let at = 0;
    let sorted = true;
    for (let r = 0; r < rec.count; r++) {
      if (rec.flags[r] & F_REMOVED) continue;
      if (at > 0 && rec.ordinal[order[at - 1]] > rec.ordinal[r]) sorted = false;
      order[at++] = r;
    }
    // Rows are added in ordinal order; only a node removed and sent again moves.
    if (!sorted) order.sort((a, b) => rec.ordinal[a] - rec.ordinal[b]);
    this.rowOrder = order;
    return order;
  }

  /**
   * Narrows what is written to the rows `keep` marks (one part of a split page): counts and blob
   * numbering are made again, from what pass 1 noted, for those rows only, so a part carries only
   * its blobs.
   */
  async restrict(keep: Uint8Array): Promise<void> {
    this.keep = keep;
    this.maps = [];
    this.kept = 0;
    this.nodeBytes = 0;
    this.nodeValues = 0;
    this.usedBlobs = 0;
    this.blobBytes = 0;
    this.blobValues = 0;
    this.refDelta = 0;
    const { rec, frameRefs } = this;
    const order = this.order();
    let i = 0;
    for (let frame = 0; frame < this.frameBlobs.length; frame++) {
      this.aborted();
      frameRefs.length = 0;
      for (; i < order.length && rec.frame[order[i]] === frame; i++) {
        const r = order[i];
        if (!keep[r]) continue;
        this.kept += 1;
        this.nodeBytes += rec.bytes[r];
        this.nodeValues += rec.values[r];
        for (let k = rec.refStart[r] * 3, end = k + rec.refLen[r] * 3; k < end; k += 3)
          frameRefs.push(rec.refs[k + 2]);
      }
      this.mapBlobs(frame);
    }
  }

  /** The kept rows as a tree (computed once). */
  childLists(): ChildLists {
    this.lists ??= childLists(this.rec, this.table, this.schema);
    return this.lists;
  }

  /**
   * The parts of page `pageId` when it has more than `maxNodes` layers (null: write it whole):
   * its top-level frames in page order, packed into ⌈layers / maxNodes⌉ parts of about even size
   * (a frame goes to the part it fills most; one bigger than a part is a part of its own), each
   * with its keep mask. Also every page's
   * layer count, as `tree()` reports it.
   */
  splitPlan(
    pageId: string,
    maxNodes: number,
  ): {
    pageNodes: Map<string, number>;
    parts: { frames: number[]; keep: Uint8Array; nodes: number }[] | null;
  } {
    const { rec, table, schema } = this;
    const { root, childCount, first, children, parent } = this.childLists();
    const n = rec.count;
    const size = subtreeSizes(root, childCount, first, children, n);
    const pageNodes = new Map<string, number>();
    for (let i = first[root]; i < first[root + 1]; i++) {
      const c = children[i];
      if (rec.type[c] === schema.CANVAS)
        pageNodes.set(`${rec.guidS[c]}:${rec.guidL[c]}`, size[c] - 1);
    }
    const [ps, pl] = pageId.split(":").map(Number);
    const page = table.get(ps, pl);
    if (page < 0 || parent[page] !== root || size[page] - 1 <= maxNodes)
      return { pageNodes, parts: null };
    const frames = Array.from(children.subarray(first[page], first[page + 1]));
    // As few parts as the threshold allows, of even size: a frame goes to the part its middle falls
    // in; more parts while one with several frames is still over the threshold.
    const total = size[page] - 1;
    let groups: number[][] = [];
    for (let m = Math.ceil(total / maxNodes); ; m++) {
      const parts: { frames: number[]; weight: number }[] = Array.from({ length: m }, () => ({
        frames: [],
        weight: 0,
      }));
      let before = 0;
      for (const frame of frames) {
        const k = Math.min(m - 1, Math.floor(((before + size[frame] / 2) * m) / total));
        parts[k].frames.push(frame);
        parts[k].weight += size[frame];
        before += size[frame];
      }
      const kept = parts.filter((part) => part.frames.length > 0);
      groups = kept.map((part) => part.frames);
      if (m >= frames.length || kept.every((p) => p.frames.length === 1 || p.weight <= maxNodes))
        break;
    }
    if (groups.length < 2) return { pageNodes, parts: null };
    // Rows under the page; everything else goes into every part.
    const onPage = new Uint8Array(n);
    const stack: number[] = [];
    const markSubtree = (top: number, mark: Uint8Array, added?: number[]) => {
      stack.length = 0;
      stack.push(top);
      while (stack.length > 0) {
        const r = stack.pop() as number;
        if (mark[r]) continue;
        mark[r] = 1;
        added?.push(r);
        for (let i = first[r]; i < first[r + 1]; i++) stack.push(children[i]);
      }
    };
    for (let i = first[page]; i < first[page + 1]; i++) markSubtree(children[i], onPage);
    const parts = groups.map((group) => {
      const keep = new Uint8Array(n);
      for (let r = 0; r < n; r++) if (!onPage[r]) keep[r] = 1;
      const pending: number[] = [];
      for (const frame of group) markSubtree(frame, keep, pending);
      // Components named by what the part holds, then by those components, until none is new.
      for (let r = 0; r < n; r++) if (keep[r] && !onPage[r]) pending.push(r);
      while (pending.length > 0) {
        const r = pending.pop() as number;
        for (let k = rec.symStart[r], end = k + rec.symLen[r]; k < end; k++) {
          const target = table.get(rec.symS[k], rec.symL[k]);
          if (target < 0 || keep[target] || !onPage[target]) continue;
          // The component and the frames holding it (not their other layers).
          for (let up = parent[target]; up >= 0 && up !== page && !keep[up]; up = parent[up]) {
            keep[up] = 1;
            pending.push(up);
          }
          const added: number[] = [];
          markSubtree(target, keep, added);
          pending.push(...added);
        }
      }
      let nodes = 0;
      for (let r = 0; r < n; r++) if (keep[r] && onPage[r]) nodes += 1;
      return { frames: group, keep, nodes };
    });
    return { pageNodes, parts };
  }

  frameName(r: number): { id: string; name: string } {
    const { rec } = this;
    return {
      id: `${rec.guidS[r]}:${rec.guidL[r]}`,
      name: rec.names.buf.toString("utf8", rec.nameOff[r], rec.nameOff[r] + rec.nameLen[r]),
    };
  }

  private drop(r: number): void {
    const { rec } = this;
    rec.flags[r] |= F_REMOVED;
    this.rowOrder = null;
    this.kept -= 1;
    this.nodeBytes -= rec.bytes[r];
    this.nodeValues -= rec.values[r];
  }

  /** Numbers the frame's blobs that kept nodes name, in order, after the earlier frames'. */
  private mapBlobs(frame: number): void {
    const refs = this.frameRefs;
    const blobs = this.frameBlobs[frame];
    const map = new Int32Array(blobs.start.length).fill(-1);
    for (const old of refs) if (old < map.length) map[old] = -2;
    for (let b = 0; b < map.length; b++) {
      if (map[b] !== -2) continue;
      map[b] = this.usedBlobs++;
      this.blobBytes += blobs.end[b] - blobs.start[b];
      this.blobValues += blobs.values[b];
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

  /**
   * Streams the kept nodes into `sink` and their blobs into `blobOut`: byte ranges pass 1 noted,
   * blob indices renumbered; a frame nothing is taken from is not decompressed.
   */
  async writeNodes(sink: CompressedSink, blobOut: WriteStream): Promise<void> {
    const { rec, keep } = this;
    const order = this.order();
    // Each frame's first row in `order`.
    const firstRow = new Int32Array(this.frameBlobs.length + 1);
    for (let i = 0, frame = 0; frame <= this.frameBlobs.length; frame++) {
      while (i < order.length && rec.frame[order[i]] < frame) i++;
      firstRow[frame] = i;
    }
    const want = (frame: number) => {
      if (this.maps[frame].some((b) => b >= 0)) return true;
      for (let i = firstRow[frame]; i < firstRow[frame + 1]; i++)
        if (!keep || keep[order[i]]) return true;
      return false;
    };
    let frame = 0;
    let written = 0;
    for await (const raw of this.frames(want)) {
      const f = frame++;
      if (!raw) continue;
      const map = this.maps[f];
      const out = new Parts(raw);
      for (let i = firstRow[f]; i < firstRow[f + 1]; i++) {
        const r = order[i];
        if (keep && !keep[r]) continue;
        const end = rec.start[r] + rec.bytes[r];
        if (end > raw.length) throw new KiwiError("the frames changed between the two passes");
        let at = rec.start[r];
        for (let k = rec.refStart[r] * 3, last = k + rec.refLen[r] * 3; k < last; k += 3) {
          const old = rec.refs[k + 2];
          const next = old < map.length ? map[old] : NO_BLOB;
          if (next === old) continue;
          out.copy(at, rec.refs[k]);
          out.bytes(varUintBytes(next));
          at = rec.refs[k + 1];
        }
        out.copy(at, end);
        written += 1;
      }
      const blobs = new Parts(raw);
      const { start, end } = this.frameBlobs[f];
      for (let b = 0; b < map.length; b++) if (map[b] >= 0) blobs.copy(start[b], end[b]);
      await sink.write(out.finish());
      const blobBytes = blobs.finish();
      if (blobBytes.length && !blobOut.write(blobBytes)) await once(blobOut, "drain");
    }
    if (written !== this.kept) throw new KiwiError("the frames changed between the two passes");
  }

  tree(treePath = this.input.treePath): Promise<{ lines: number; pageNodes: Map<string, number> }> {
    return writeTree(this.rec, this.childLists(), this.schema, treePath, this.keep);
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
  let split: ReturnType<SceneMerger["splitPlan"]> | null = null;
  try {
    await merger.pickNodes();
    if (input.split) split = merger.splitPlan(input.split.pageId, input.split.maxNodes);
  } catch (error) {
    throw protocolError(error);
  }
  if (input.split && split?.parts) {
    const { dir, name } = input.split;
    const parts: MergedPart[] = [];
    let values = 0;
    let blobs = 0;
    let nodes = 0;
    let treeNodes = 0;
    let messageBytes = 0;
    for (const [i, part] of split.parts.entries()) {
      const n = i + 1;
      const figPath = path.join(dir, String(n), `${name}.fig`);
      const treePath = path.join(dir, String(n), "figma-tree.jsonl");
      await mkdir(path.dirname(figPath), { recursive: true });
      let plan: ReturnType<SceneMerger["plan"]>;
      try {
        await merger.restrict(part.keep);
        plan = merger.plan();
      } catch (error) {
        throw protocolError(error);
      }
      const written = await writeFig(merger, plan, input, figPath);
      const tree = await merger.tree(treePath);
      parts.push({
        n,
        nodes: part.nodes,
        frames: part.frames.map((frame) => merger.frameName(frame)),
        figPath,
        treePath,
        messageBytes: written,
      });
      values = Math.max(values, plan.values);
      blobs = Math.max(blobs, merger.blobs);
      nodes += merger.nodes;
      treeNodes += tree.lines;
      messageBytes += written;
    }
    return { nodes, treeNodes, messageBytes, values, blobs, pageNodes: split.pageNodes, parts };
  }
  let plan: ReturnType<SceneMerger["plan"]>;
  try {
    plan = merger.plan();
  } catch (error) {
    throw protocolError(error);
  }
  const messageBytes = await writeFig(merger, plan, input, input.figPath);
  const tree = await merger.tree();
  return {
    nodes: merger.nodes,
    treeNodes: tree.lines,
    messageBytes,
    values: plan.values,
    blobs: merger.blobs,
    pageNodes: tree.pageNodes,
  };
}

/** Writes the merger's rows as the `.fig` `figPath`; the decompressed message size. */
async function writeFig(
  merger: SceneMerger,
  plan: ReturnType<SceneMerger["plan"]>,
  input: MergeInput,
  figPath: string,
): Promise<number> {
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
  await writeFile(figPath, prefix);
  const blobsPath = `${figPath}.blobs`;
  const sink = new CompressedSink(
    createWriteStream(figPath, { flags: "a" }),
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
    const packed = (await stat(figPath)).size - prefix.length;
    if (packed > 0xffffffff) throw tooLarge(sink.written, maxBytes);
    const handle = await open(figPath, "r+");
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
    await rm(figPath, { force: true });
    throw protocolError(error);
  } finally {
    await rm(blobsPath, { force: true });
  }
  return sink.written;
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
  /** Each row's parent row, -1 for the root and rows whose parent never arrived. */
  parent: Int32Array;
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
  return { root, parent, childCount, first, children };
}

/** Rows in each row's subtree (itself counted), for the rows reachable from `root`. */
function subtreeSizes(
  root: number,
  childCount: Int32Array,
  first: Int32Array,
  children: Int32Array,
  n: number,
): Int32Array {
  const size = new Int32Array(n);
  const stack = new Int32Array(n);
  const cursor = new Int32Array(n);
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
  }
  return size;
}

/**
 * `figma-tree.jsonl`: `[id, name, childCount]` per node in post-order (children before their
 * parent, siblings by `parentIndex.position`), the DOCUMENT last. Nodes whose parent never
 * arrived are left out (they are not in the document's tree).
 */
async function writeTree(
  rec: NodeRecords,
  lists: ChildLists,
  schema: CompiledSchema,
  treePath: string,
  keep: Uint8Array | null,
): Promise<{ lines: number; pageNodes: Map<string, number> }> {
  const { root, first, children } = lists;
  // A part's tree lists its rows only, as its `.fig` holds them (MergeInput.split).
  const childCount = keep ? keptChildCounts(lists, keep) : lists.childCount;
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
    if (cursor[depth - 1] < lists.childCount[r]) {
      cursor[depth - 1] = i + 1;
      const c = children[first[r] + i];
      if (keep && !keep[c]) continue;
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

/** Children of each row that `keep` marks. */
function keptChildCounts(lists: ChildLists, keep: Uint8Array): Int32Array {
  const counts = new Int32Array(lists.childCount.length);
  for (let r = 0; r < counts.length; r++) {
    if (!keep[r]) continue;
    let count = 0;
    for (let i = lists.first[r]; i < lists.first[r + 1]; i++) if (keep[lists.children[i]]) count++;
    counts[r] = count;
  }
  return counts;
}
