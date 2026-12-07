// A generic decoder and encoder for the Kiwi binary schema format (Evan Wallace's open,
// MIT-licensed message format). Ported from craft-libs `crates/kiwi/src/lib.rs` (storytold,
// MIT OR Apache-2.0), the codec FigCraft itself uses for `.fig` files, so the multiplayer path and
// FigCraft's importer agree on every byte.
//
// A binary schema lists definitions (enums, structs, messages with typed fields); a message is
// decoded with it into plain objects keyed by field name and encoded back from one. Enums decode
// to their names, 64-bit integers to bigint, byte arrays to Uint8Array. Everything here reads
// untrusted bytes: reads are bounds-checked, nesting is capped, array counts can't exceed the
// bytes left, and the number of decoded values is capped.

export const MAX_DEPTH = 64;
export const DEFAULT_MAX_VALUES = 20_000_000;
const MAX_DEFS = 10_000;
const MAX_FIELDS = 10_000;
const MAX_SCHEMA_FIELDS = 200_000;

export class KiwiError extends Error {
  constructor(message: string) {
    super(`kiwi: ${message}`);
    this.name = "KiwiError";
  }
}

export type KiwiBuiltin =
  | "bool"
  | "byte"
  | "int"
  | "uint"
  | "float"
  | "string"
  | "int64"
  | "uint64";
const BUILTINS: readonly KiwiBuiltin[] = [
  "bool",
  "byte",
  "int",
  "uint",
  "float",
  "string",
  "int64",
  "uint64",
];

export type KiwiKind = "enum" | "struct" | "message";

export interface KiwiField {
  name: string;
  /** A builtin, or the index of a definition. Enums' fields carry no type. */
  type: KiwiBuiltin | number | null;
  array: boolean;
  /** Message field id, or enum value. */
  value: number;
}

export interface KiwiDef {
  name: string;
  kind: KiwiKind;
  fields: KiwiField[];
}

export interface KiwiSchema {
  defs: KiwiDef[];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- decoded trees are open-ended
export type KiwiValue = any;

class Reader {
  pos = 0;
  constructor(private readonly data: Uint8Array) {}

  left(): number {
    return this.data.length - this.pos;
  }

  byte(): number {
    if (this.pos >= this.data.length) throw new KiwiError("unexpected end of data");
    return this.data[this.pos++];
  }

  take(n: number): Uint8Array {
    if (n < 0 || this.pos + n > this.data.length) throw new KiwiError("unexpected end of data");
    const out = this.data.subarray(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }

  varUint(): number {
    let value = 0;
    let shift = 0;
    for (;;) {
      const b = this.byte();
      const part = b & 127;
      if (shift === 28 && (part > 0x0f || b & 128)) throw new KiwiError("u32 varint overflow");
      value = (value | (part << shift)) >>> 0;
      shift += 7;
      if (!(b & 128)) return value;
    }
  }

  varInt(): number {
    const v = this.varUint();
    return v & 1 ? ~(v >>> 1) : v >>> 1;
  }

  varUint64(): bigint {
    let value = 0n;
    let shift = 0n;
    for (;;) {
      const b = this.byte();
      // The ninth byte carries a full eight bits.
      if (shift === 56n) return value | (BigInt(b) << 56n);
      value |= BigInt(b & 127) << shift;
      shift += 7n;
      if (!(b & 128)) return value;
    }
  }

  varInt64(): bigint {
    const v = this.varUint64();
    return v & 1n ? ~(v >> 1n) : v >> 1n;
  }

  varFloat(): number {
    if (this.data[this.pos] === 0) {
      this.pos += 1;
      return 0;
    }
    const b = this.take(4);
    const bits = (b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0;
    // The exponent is stored first so zero fits one byte; move it back into place.
    const rotated = ((bits << 23) | (bits >>> 9)) >>> 0;
    const view = new DataView(new ArrayBuffer(4));
    view.setUint32(0, rotated);
    return view.getFloat32(0);
  }

  string(): string {
    const end = this.data.indexOf(0, this.pos);
    if (end < 0) throw new KiwiError("unterminated string");
    const text = new TextDecoder().decode(this.data.subarray(this.pos, end));
    this.pos = end + 1;
    return text;
  }
}

class Writer {
  private chunks: number[] = [];
  private buffers: Uint8Array[] = [];

  private flush(): void {
    if (this.chunks.length) {
      this.buffers.push(Uint8Array.from(this.chunks));
      this.chunks = [];
    }
  }

  byte(b: number): void {
    this.chunks.push(b & 255);
  }

  bytes(data: Uint8Array): void {
    this.flush();
    this.buffers.push(data);
  }

  varUint(input: number): void {
    let v = input >>> 0;
    for (;;) {
      const b = v & 127;
      v >>>= 7;
      if (v === 0) {
        this.byte(b);
        return;
      }
      this.byte(b | 128);
    }
  }

  varInt(v: number): void {
    this.varUint(((v << 1) ^ (v >> 31)) >>> 0);
  }

  varUint64(input: bigint): void {
    let v = BigInt.asUintN(64, input);
    for (let i = 0; i < 8; i++) {
      const b = Number(v & 127n);
      v >>= 7n;
      if (v === 0n) {
        this.byte(b);
        return;
      }
      this.byte(b | 128);
    }
    this.byte(Number(v));
  }

  varInt64(v: bigint): void {
    const n = BigInt.asIntN(64, v);
    this.varUint64(BigInt.asUintN(64, (n << 1n) ^ (n >> 63n)));
  }

  varFloat(f: number): void {
    const view = new DataView(new ArrayBuffer(4));
    view.setFloat32(0, f);
    const bits = view.getUint32(0);
    const rotated = ((bits >>> 23) | (bits << 9)) >>> 0;
    if ((rotated & 255) === 0) {
      this.byte(0);
      return;
    }
    this.byte(rotated & 255);
    this.byte((rotated >>> 8) & 255);
    this.byte((rotated >>> 16) & 255);
    this.byte((rotated >>> 24) & 255);
  }

  /** A NUL-terminated string (NULs inside are dropped: they would end it early). */
  string(s: string): void {
    for (const b of new TextEncoder().encode(s)) if (b !== 0) this.byte(b);
    this.byte(0);
  }

  finish(): Uint8Array {
    this.flush();
    const total = this.buffers.reduce((sum, part) => sum + part.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const part of this.buffers) {
      out.set(part, offset);
      offset += part.length;
    }
    return out;
  }
}

/** Decodes a binary schema. */
export function decodeSchema(data: Uint8Array): KiwiSchema {
  const r = new Reader(data);
  const count = r.varUint();
  if (count > MAX_DEFS || count > r.left()) throw new KiwiError("schema: too many definitions");
  const defs: KiwiDef[] = [];
  const rawTypes: number[] = [];
  let total = 0;
  for (let i = 0; i < count; i++) {
    const name = r.string();
    const kindByte = r.byte();
    const kind: KiwiKind | undefined = (["enum", "struct", "message"] as const)[kindByte];
    if (!kind) throw new KiwiError(`schema: unknown definition kind ${kindByte}`);
    const n = r.varUint();
    total += n;
    if (n > MAX_FIELDS || n > r.left() || total > MAX_SCHEMA_FIELDS)
      throw new KiwiError("schema: too many fields");
    const fields: KiwiField[] = [];
    const ids = new Set<number>();
    for (let j = 0; j < n; j++) {
      const fieldName = r.string();
      const type = r.varInt();
      const array = (r.byte() & 1) !== 0;
      const value = r.varUint();
      if (kind === "message" && ids.has(value))
        throw new KiwiError(`schema: duplicate field id ${value} in ${name}`);
      ids.add(value);
      rawTypes.push(type);
      fields.push({ name: fieldName, type: null, array, value });
    }
    defs.push({ name, kind, fields });
  }
  let next = 0;
  for (const def of defs) {
    for (const field of def.fields) {
      const raw = rawTypes[next++];
      if (def.kind === "enum") continue;
      if (raw < 0) {
        const builtin = BUILTINS[~raw];
        if (!builtin) throw new KiwiError(`schema: unknown type ${raw}`);
        field.type = builtin;
      } else {
        if (raw >= defs.length)
          throw new KiwiError(`schema: field ${field.name} names missing definition ${raw}`);
        field.type = raw;
      }
    }
  }
  return { defs };
}

const KIND_BYTE: Record<KiwiKind, number> = { enum: 0, struct: 1, message: 2 };

/** Encodes a schema to its binary form. */
export function encodeSchema(schema: KiwiSchema): Uint8Array {
  const w = new Writer();
  w.varUint(schema.defs.length);
  for (const def of schema.defs) {
    w.string(def.name);
    w.byte(KIND_BYTE[def.kind]);
    w.varUint(def.fields.length);
    for (const field of def.fields) {
      w.string(field.name);
      let type = 0;
      if (typeof field.type === "number") type = field.type;
      else if (field.type) type = ~BUILTINS.indexOf(field.type);
      w.varInt(type);
      w.byte(field.array ? 1 : 0);
      w.varUint(field.value);
    }
  }
  return w.finish();
}

/**
 * The compact text form craft-kiwi's tests use (one definition per line):
 * `enum Name A B C`, `struct Name type field, type[] field`, `message Name type field, …`.
 * Message field ids and enum values count from 1 and 0 in order.
 */
export function parseSchemaText(text: string): KiwiSchema {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const names = lines.map((line) => line.split(/\s+/)[1]);
  const defs: KiwiDef[] = lines.map((line, index) => {
    const [kindWord, name, ...rest] = line.split(/\s+/);
    if (kindWord === "enum")
      return {
        name,
        kind: "enum",
        fields: rest.map((value, position) => ({
          name: value,
          type: null,
          array: false,
          value: position,
        })),
      };
    if (kindWord !== "struct" && kindWord !== "message")
      throw new KiwiError(`schema text: unknown kind ${kindWord} (line ${index + 1})`);
    const fields = rest
      .join(" ")
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part, position) => {
        const [typeWord, fieldName] = part.split(/\s+/);
        const array = typeWord.endsWith("[]");
        const base = array ? typeWord.slice(0, -2) : typeWord;
        const builtin = (BUILTINS as readonly string[]).includes(base)
          ? (base as KiwiBuiltin)
          : null;
        const defIndex = builtin ? -1 : names.indexOf(base);
        if (!builtin && defIndex < 0) throw new KiwiError(`schema text: unknown type ${base}`);
        return {
          name: fieldName,
          type: builtin ?? defIndex,
          array,
          value: position + 1,
        };
      });
    return { name, kind: kindWord, fields };
  });
  return { defs };
}

export function findDef(schema: KiwiSchema, name: string): number {
  const index = schema.defs.findIndex((def) => def.name === name);
  if (index < 0) throw new KiwiError(`no definition ${name}`);
  return index;
}

class Decoder {
  private spent = 0;
  constructor(
    private readonly schema: KiwiSchema,
    private readonly r: Reader,
    private readonly budget: number,
  ) {}

  private spend(n: number): void {
    this.spent += n;
    if (this.spent > this.budget) throw new KiwiError("message: too many values");
  }

  def(index: number, depth: number): KiwiValue {
    if (depth > MAX_DEPTH) throw new KiwiError("message: nested too deeply");
    const def = this.schema.defs[index];
    this.spend(1);
    if (def.kind === "enum") {
      const value = this.r.varUint();
      return def.fields.find((field) => field.value === value)?.name ?? value;
    }
    const out: Record<string, KiwiValue> = {};
    if (def.kind === "struct") {
      for (const field of def.fields) out[field.name] = this.field(field, depth);
      return out;
    }
    for (;;) {
      const id = this.r.varUint();
      if (id === 0) return out;
      const field = def.fields.find((entry) => entry.value === id);
      if (!field) throw new KiwiError(`message: ${def.name} has no field ${id}`);
      out[field.name] = this.field(field, depth);
    }
  }

  private field(field: KiwiField, depth: number): KiwiValue {
    if (field.type === null) throw new KiwiError("message: untyped field");
    if (!field.array) {
      if (typeof field.type !== "number") this.spend(1);
      return this.value(field.type, depth);
    }
    const n = this.r.varUint();
    if (n > this.r.left()) throw new KiwiError("message: array longer than the data");
    this.spend(1);
    if (field.type === "byte") return Uint8Array.from(this.r.take(n));
    this.spend(n);
    const out: KiwiValue[] = [];
    for (let i = 0; i < n; i++) out.push(this.value(field.type, depth));
    return out;
  }

  private value(type: KiwiBuiltin | number, depth: number): KiwiValue {
    switch (type) {
      case "bool":
        return this.r.byte() !== 0;
      case "byte":
        return this.r.byte();
      case "int":
        return this.r.varInt();
      case "uint":
        return this.r.varUint();
      case "float":
        return this.r.varFloat();
      case "string":
        return this.r.string();
      case "int64":
        return this.r.varInt64();
      case "uint64":
        return this.r.varUint64();
      default:
        return this.def(type, depth + 1);
    }
  }
}

/** Decodes `data` as definition `root` (by name). */
export function decodeMessage(
  schema: KiwiSchema,
  root: string,
  data: Uint8Array,
  budget = DEFAULT_MAX_VALUES,
): KiwiValue {
  return new Decoder(schema, new Reader(data), budget).def(findDef(schema, root), 0);
}

function encodeDef(
  schema: KiwiSchema,
  index: number,
  v: KiwiValue,
  w: Writer,
  depth: number,
): void {
  if (depth > MAX_DEPTH) throw new KiwiError("encode: nested too deeply");
  const def = schema.defs[index];
  if (def.kind === "enum") {
    const value = typeof v === "number" ? v : def.fields.find((field) => field.name === v)?.value;
    if (value === undefined)
      throw new KiwiError(`encode: ${String(v)} is not a value of ${def.name}`);
    w.varUint(value);
    return;
  }
  if (typeof v !== "object" || v === null)
    throw new KiwiError(`encode: ${def.name} needs an object`);
  if (def.kind === "struct") {
    for (const field of def.fields) {
      if (!(field.name in v)) throw new KiwiError(`encode: ${def.name} needs field ${field.name}`);
      encodeField(schema, field, v[field.name], w, depth);
    }
    return;
  }
  for (const [name, fieldValue] of Object.entries(v)) {
    if (fieldValue === undefined) continue;
    const field = def.fields.find((entry) => entry.name === name);
    if (!field) throw new KiwiError(`encode: ${def.name} has no field ${name}`);
    w.varUint(field.value);
    encodeField(schema, field, fieldValue, w, depth);
  }
  w.varUint(0);
}

function encodeField(
  schema: KiwiSchema,
  field: KiwiField,
  v: KiwiValue,
  w: Writer,
  depth: number,
): void {
  if (field.type === null) throw new KiwiError("encode: untyped field");
  if (!field.array) {
    encodeValue(schema, field.type, v, w, depth, field.name);
    return;
  }
  if (field.type === "byte" && v instanceof Uint8Array) {
    w.varUint(v.length);
    w.bytes(v);
    return;
  }
  if (!Array.isArray(v)) throw new KiwiError(`encode: ${field.name} needs a list`);
  w.varUint(v.length);
  for (const item of v) encodeValue(schema, field.type, item, w, depth, field.name);
}

// oxlint-disable-next-line complexity -- one branch per Kiwi type
function encodeValue(
  schema: KiwiSchema,
  type: KiwiBuiltin | number,
  v: KiwiValue,
  w: Writer,
  depth: number,
  name: string,
): void {
  const bad = () => new KiwiError(`encode: ${name} has the wrong type`);
  switch (type) {
    case "bool":
      if (typeof v !== "boolean") throw bad();
      w.byte(v ? 1 : 0);
      return;
    case "byte":
      if (!Number.isInteger(v) || v < 0 || v > 255) throw bad();
      w.byte(v);
      return;
    case "int":
      if (!Number.isInteger(v)) throw bad();
      w.varInt(v);
      return;
    case "uint":
      if (!Number.isInteger(v) || v < 0) throw bad();
      w.varUint(v);
      return;
    case "float":
      if (typeof v !== "number" || !Number.isFinite(v)) throw bad();
      w.varFloat(v);
      return;
    case "string":
      if (typeof v !== "string") throw bad();
      w.string(v);
      return;
    case "int64":
      w.varInt64(typeof v === "bigint" ? v : BigInt(v));
      return;
    case "uint64":
      w.varUint64(typeof v === "bigint" ? v : BigInt(v));
      return;
    default:
      encodeDef(schema, type, v, w, depth + 1);
  }
}

/** Encodes `value` as definition `root` (by name). */
export function encodeMessage(schema: KiwiSchema, root: string, value: KiwiValue): Uint8Array {
  const w = new Writer();
  encodeDef(schema, findDef(schema, root), value, w, 0);
  return w.finish();
}

/**
 * The value of enum field `field` when it is the first field of message `root` in `data` (Figma
 * writes `Message.type` first), else null: lets a reader skip a message without decoding it.
 */
export function peekFirstEnum(
  schema: KiwiSchema,
  root: string,
  data: Uint8Array,
  field: string,
): string | number | null {
  const def = schema.defs[findDef(schema, root)];
  const entry = def.fields.find((candidate) => candidate.name === field);
  if (!entry || typeof entry.type !== "number" || entry.array) return null;
  const enumDef = schema.defs[entry.type];
  if (enumDef?.kind !== "enum") return null;
  try {
    const reader = new Reader(data);
    if (reader.varUint() !== entry.value) return null;
    const value = reader.varUint();
    return enumDef.fields.find((candidate) => candidate.value === value)?.name ?? value;
  } catch {
    return null;
  }
}
