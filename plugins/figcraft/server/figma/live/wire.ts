import zlib from "node:zlib";
import {
  decodeMessage,
  decodeSchema,
  encodeMessage,
  type KiwiSchema,
  type KiwiValue,
} from "./kiwi.js";

// Figma's multiplayer frames (spec 48.2b Live sync, ADR-0086 §2). Ported from
// allan-simon/figma-kiwi-protocol (MIT, © 2026 Allan Simon) `lib/kiwi.mjs` and `lib/session.mjs`
// with its wire notes (`lat.md/wire-protocol.md`): the first binary frame is `fig-wire` + a
// uint32 version + the compressed binary Kiwi schema; every later frame is one zstd-compressed
// Kiwi `Message`, the same envelope in both directions. And the `.fig` canvas FigCraft imports
// (craft-libs `crates/fig/src/canvas.rs`): `fig-kiwi`, version 101, then the deflated schema and
// message, each after its uint32 length.

const ZSTD_MAGIC = [0x28, 0xb5, 0x2f, 0xfd] as const;
const FIG_WIRE = new TextEncoder().encode("fig-wire");
const FIG_KIWI = new TextEncoder().encode("fig-kiwi");
const CANVAS_VERSION = 101;
const MAX_SCHEMA_BYTES = 16 * 1024 * 1024;
const MAX_MESSAGE_BYTES = 512 * 1024 * 1024;

interface ZstdZlib {
  zstdCompressSync(data: Uint8Array): Buffer;
  zstdDecompressSync(data: Uint8Array, options?: { maxOutputLength?: number }): Buffer;
}

/** Node ≥ 22.15 ships zstd in node:zlib; older runtimes cannot use Live sync. */
function zstd(): ZstdZlib {
  const candidate = zlib as unknown as Partial<ZstdZlib>;
  if (
    typeof candidate.zstdCompressSync !== "function" ||
    typeof candidate.zstdDecompressSync !== "function"
  )
    throw new Error("This Node.js has no zstd support (needs 22.15 or newer).");
  return candidate as ZstdZlib;
}

export function isZstd(data: Uint8Array): boolean {
  return data.length >= 4 && ZSTD_MAGIC.every((byte, index) => data[index] === byte);
}

function startsWith(data: Uint8Array, prefix: Uint8Array): boolean {
  return data.length >= prefix.length && prefix.every((byte, index) => data[index] === byte);
}

export function isFigWireFrame(data: Uint8Array): boolean {
  return data.length >= 12 && startsWith(data, FIG_WIRE);
}

/** zstd by magic number, else raw deflate, else zlib (as FigCraft reads `.fig` chunks). */
export function inflate(data: Uint8Array, max: number): Uint8Array {
  if (isZstd(data))
    return new Uint8Array(zstd().zstdDecompressSync(data, { maxOutputLength: max }));
  try {
    return new Uint8Array(zlib.inflateRawSync(data, { maxOutputLength: max }));
  } catch {
    return new Uint8Array(zlib.inflateSync(data, { maxOutputLength: max }));
  }
}

/** The binary schema a `fig-wire` frame carries (decompressed) and the schema it decodes to. */
export function schemaFromFigWire(frame: Uint8Array): { bytes: Uint8Array; schema: KiwiSchema } {
  if (!isFigWireFrame(frame))
    throw new Error("The first multiplayer frame is not a fig-wire schema.");
  const bytes = inflate(frame.subarray(12), MAX_SCHEMA_BYTES);
  return { bytes, schema: decodeSchema(bytes) };
}

/** A `fig-wire` frame for a schema (the fake multiplayer server in tests sends one). */
export function figWireFrame(schemaBytes: Uint8Array, version = 1): Uint8Array {
  const compressed = zstd().zstdCompressSync(schemaBytes);
  const out = new Uint8Array(12 + compressed.length);
  out.set(FIG_WIRE, 0);
  new DataView(out.buffer).setUint32(8, version, true);
  out.set(compressed, 12);
  return out;
}

export function decodeFrame(schema: KiwiSchema, frame: Uint8Array): KiwiValue {
  const raw = isZstd(frame) ? inflate(frame, MAX_MESSAGE_BYTES) : frame;
  return decodeMessage(schema, "Message", raw);
}

export function encodeFrame(schema: KiwiSchema, message: KiwiValue): Uint8Array {
  return new Uint8Array(zstd().zstdCompressSync(encodeMessage(schema, "Message", message)));
}

/** A `.fig` canvas FigCraft imports: the multiplayer schema and one message of every node. */
export function figCanvas(schemaBytes: Uint8Array, message: Uint8Array): Uint8Array {
  const chunks = [schemaBytes, message].map((chunk) => new Uint8Array(zlib.deflateRawSync(chunk)));
  const out = new Uint8Array(12 + chunks.reduce((sum, chunk) => sum + 4 + chunk.length, 0));
  const view = new DataView(out.buffer);
  out.set(FIG_KIWI, 0);
  view.setUint32(8, CANVAS_VERSION, true);
  let offset = 12;
  for (const chunk of chunks) {
    view.setUint32(offset, chunk.length, true);
    out.set(chunk, offset + 4);
    offset += 4 + chunk.length;
  }
  return out;
}
