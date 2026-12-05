import { KiwiError, MAX_DEPTH, type KiwiDef, type KiwiField, type KiwiSchema } from "./kiwi.js";

// A schema-driven walker over Kiwi bytes that allocates nothing per value (ADR-0089 scene
// download). The scene of a large Figma file is millions of NodeChanges: decoding them into JS
// objects and encoding them again takes gigabytes and minutes, so the merge walks the bytes
// instead. It finds where each NodeChange starts and ends, reads the handful of fields the merge
// needs (guid, type, name, parentIndex, phase), notes where every blob index sits (a `uint` field
// named `…Blob`, or a `uint[]` named `…Blobs`) so those can be rewritten, and counts values with
// the same rules as the decoders (kiwi.ts and craft-kiwi), so FigCraft's value budget can be
// checked before the file is written.
//
// The bytes are untrusted: array counts can't exceed the bytes left, nesting is capped, unknown
// field ids and unterminated strings are errors. Reads past the end yield `undefined`, which ends
// varints and messages, so callers check `pos <= buf.length` after each element.

const T_BOOL = 0;
const T_BYTE = 1;
const T_INT = 2;
const T_UINT = 3;
const T_FLOAT = 4;
const T_STRING = 5;
const T_INT64 = 6;
const T_UINT64 = 7;
const T_DEF = 8;

const BUILTIN_CODE: Record<string, number> = {
  bool: T_BOOL,
  byte: T_BYTE,
  int: T_INT,
  uint: T_UINT,
  float: T_FLOAT,
  string: T_STRING,
  int64: T_INT64,
  uint64: T_UINT64,
};

export interface WalkField {
  name: string;
  id: number;
  /** One of the T_* codes. */
  t: number;
  /** Definition index when `t` is T_DEF, else -1. */
  def: number;
  array: boolean;
  /** Holds an index into the message's `blobs`. */
  blobRef: boolean;
  /** A GUID naming a component (see SYMBOL_REF_FIELDS); set by CompiledSchema. */
  symbolRef: boolean;
}

export interface WalkDef {
  name: string;
  kind: "enum" | "struct" | "message";
  fields: WalkField[];
  /** Message fields by id (sparse). */
  byId: (WalkField | undefined)[];
  /** Enum values by name. */
  values: Map<string, number>;
}

/**
 * GUID fields that name the component an instance draws: `symbolData.symbolID`, an instance swap
 * in `symbolOverrides` (`overriddenSymbolID`) and an instance-swap property's value
 * (`componentPropAssignments[].value.guidValue`). A part of a split page keeps the components
 * its instances name (scene-merge.ts).
 */
const SYMBOL_REF_FIELDS = new Set(["symbolID", "overriddenSymbolID", "guidValue"]);

function isBlobRef(name: string, t: number, array: boolean): boolean {
  if (t !== T_UINT) return false;
  return array ? name.endsWith("Blobs") : name.endsWith("Blob");
}

/** The parts of a schema the scene merge reads by name, resolved once. */
export class CompiledSchema {
  readonly defs: WalkDef[];
  readonly message: number;
  readonly nodeChange: number;
  readonly msgType: WalkField | undefined;
  readonly msgSession: WalkField | undefined;
  readonly msgNodes: WalkField;
  readonly msgBlobs: WalkField | undefined;
  readonly nGuid: WalkField | undefined;
  readonly nType: WalkField | undefined;
  readonly nName: WalkField | undefined;
  readonly nParent: WalkField | undefined;
  readonly nPhase: WalkField | undefined;
  /** `internalOnly`: Figma's hidden canvas of local styles and variables. */
  readonly nInternal: WalkField | undefined;
  /** Enum values, -1 when the schema lacks them. */
  readonly NODE_CHANGES: number;
  readonly JOIN_START: number;
  readonly JOIN_END: number;
  readonly DOCUMENT: number;
  readonly CANVAS: number;
  readonly REMOVED: number;

  constructor(schema: KiwiSchema) {
    this.defs = schema.defs.map(compileDef);
    for (const def of this.defs)
      for (const field of def.fields)
        field.symbolRef =
          !field.array &&
          field.t === T_DEF &&
          SYMBOL_REF_FIELDS.has(field.name) &&
          this.defs[field.def]?.name === "GUID";
    const find = (name: string) => this.defs.findIndex((def) => def.name === name);
    this.message = find("Message");
    this.nodeChange = find("NodeChange");
    if (this.message < 0 || this.defs[this.message].kind !== "message")
      throw new KiwiError("the schema has no Message");
    if (this.nodeChange < 0 || this.defs[this.nodeChange].kind !== "message")
      throw new KiwiError("the schema has no NodeChange message");
    const msg = this.defs[this.message];
    const nodes = fieldOf(msg, "nodeChanges", (f) => f.array && f.def === this.nodeChange);
    if (!nodes) throw new KiwiError("Message has no nodeChanges list");
    this.msgNodes = nodes;
    const isEnum = (f: WalkField) => !f.array && f.t === T_DEF && this.defs[f.def].kind === "enum";
    const isDef = (f: WalkField) => !f.array && f.t === T_DEF;
    this.msgType = fieldOf(msg, "type", isEnum);
    this.msgSession = fieldOf(msg, "sessionID", (f) => !f.array && f.t === T_UINT);
    this.msgBlobs = fieldOf(msg, "blobs", (f) => f.array && f.t === T_DEF);
    const node = this.defs[this.nodeChange];
    this.nGuid = fieldOf(node, "guid", isDef);
    this.nType = fieldOf(node, "type", isEnum);
    this.nName = fieldOf(node, "name", (f) => !f.array && f.t === T_STRING);
    this.nParent = fieldOf(node, "parentIndex", isDef);
    this.nPhase = fieldOf(node, "phase", isEnum);
    this.nInternal = fieldOf(node, "internalOnly", (f) => !f.array && f.t === T_BOOL);
    const value = (f: WalkField | undefined, name: string) =>
      f ? (this.defs[f.def].values.get(name) ?? -1) : -1;
    this.NODE_CHANGES = value(this.msgType, "NODE_CHANGES");
    this.JOIN_START = value(this.msgType, "JOIN_START");
    this.JOIN_END = value(this.msgType, "JOIN_END");
    this.DOCUMENT = value(this.nType, "DOCUMENT");
    this.CANVAS = value(this.nType, "CANVAS");
    this.REMOVED = value(this.nPhase, "REMOVED");
  }
}

function typeCode(type: KiwiField["type"]): number {
  if (typeof type === "number") return T_DEF;
  if (type === null) return -1;
  return BUILTIN_CODE[type];
}

function compileDef(def: KiwiDef): WalkDef {
  const fields: WalkField[] = def.fields.map((field) => {
    const t = typeCode(field.type);
    return {
      name: field.name,
      id: field.value,
      t,
      def: typeof field.type === "number" ? field.type : -1,
      array: field.array,
      blobRef: isBlobRef(field.name, t, field.array),
      symbolRef: false,
    };
  });
  const byId: (WalkField | undefined)[] = [];
  const values = new Map<string, number>();
  if (def.kind === "message") for (const field of fields) byId[field.id] = field;
  if (def.kind === "enum") for (const field of fields) values.set(field.name, field.id);
  return { name: def.name, kind: def.kind, fields, byId, values };
}

/** Field `name` of `def` when it has the expected shape. */
function fieldOf(
  def: WalkDef,
  name: string,
  shape: (field: WalkField) => boolean,
): WalkField | undefined {
  const found = def.fields.find((entry) => entry.name === name);
  return found && shape(found) ? found : undefined;
}

const EMPTY = new Uint8Array(0);

/** Reads one buffer at a time; the fields below describe the last element walked. */
export class KiwiWalker {
  buf: Uint8Array = EMPTY;
  pos = 0;
  /** Values counted as the decoders count them, since the last reset. */
  values = 0;
  /** Blob indices of the last node: start, end and value, three entries per index. */
  readonly refs: number[] = [];
  /** Components the last node names (SYMBOL_REF_FIELDS): sessionID, localID pairs. */
  readonly symbolRefs: number[] = [];

  hasGuid = false;
  guidS = 0;
  guidL = 0;
  type = -1;
  phase = -1;
  internalOnly = false;
  nameStart = -1;
  nameEnd = -1;
  hasParent = false;
  parentS = 0;
  parentL = 0;
  posStart = -1;
  posEnd = -1;

  private gS = 0;
  private gL = 0;

  constructor(readonly s: CompiledSchema) {}

  reset(buf: Uint8Array): void {
    this.buf = buf;
    this.pos = 0;
  }

  left(): number {
    return this.buf.length - this.pos;
  }

  varUint(): number {
    const b = this.buf;
    let value = 0;
    let shift = 0;
    for (;;) {
      if (this.pos >= b.length) throw new KiwiError("unexpected end of data");
      const byte = b[this.pos++];
      const part = byte & 127;
      if (shift === 28 && (part > 0x0f || byte & 128)) throw new KiwiError("u32 varint overflow");
      value = (value | (part << shift)) >>> 0;
      shift += 7;
      if (!(byte & 128)) return value;
    }
  }

  private skipVar(): void {
    const b = this.buf;
    let p = this.pos;
    while (b[p++] & 128);
    this.pos = p;
  }

  private skipVar64(): void {
    const b = this.buf;
    let p = this.pos;
    for (let i = 0; i < 9; i++) {
      const byte = b[p++];
      if (i === 8 || !(byte & 128)) break;
    }
    this.pos = p;
  }

  private skipString(): void {
    const end = this.buf.indexOf(0, this.pos);
    if (end < 0) throw new KiwiError("unterminated string");
    this.pos = end + 1;
  }

  // oxlint-disable-next-line complexity -- one branch per Kiwi type
  private scalar(t: number): void {
    switch (t) {
      case T_BOOL:
      case T_BYTE:
        this.pos += 1;
        return;
      case T_INT:
      case T_UINT:
        this.skipVar();
        return;
      case T_FLOAT:
        this.pos += this.buf[this.pos] === 0 ? 1 : 4;
        return;
      case T_STRING:
        this.skipString();
        return;
      case T_INT64:
      case T_UINT64:
        this.skipVar64();
        return;
      default:
        throw new KiwiError("message: untyped field");
    }
  }

  /** Skips one value of definition `index`, noting blob indices. */
  def(index: number, depth: number): void {
    if (depth > MAX_DEPTH) throw new KiwiError("message: nested too deeply");
    const def = this.s.defs[index];
    this.values += 1;
    if (def.kind === "enum") {
      this.skipVar();
      return;
    }
    if (def.kind === "struct") {
      for (const field of def.fields) this.field(field, depth);
      return;
    }
    for (;;) {
      const id = this.varUint();
      if (id === 0) return;
      const field = def.byId[id];
      if (!field) throw new KiwiError(`message: ${def.name} has no field ${id}`);
      this.field(field, depth);
    }
  }

  private ref(): void {
    const start = this.pos;
    const value = this.varUint();
    this.refs.push(start, this.pos, value);
  }

  field(field: WalkField, depth: number): void {
    if (!field.array) {
      if (field.symbolRef) {
        this.guid(field.def, depth + 1);
        this.symbolRefs.push(this.gS, this.gL);
        return;
      }
      if (field.t === T_DEF) {
        this.def(field.def, depth + 1);
        return;
      }
      this.values += 1;
      if (field.blobRef) this.ref();
      else this.scalar(field.t);
      return;
    }
    const n = this.varUint();
    if (n > this.left()) throw new KiwiError("message: array longer than the data");
    this.values += 1;
    if (field.t === T_BYTE) {
      this.pos += n;
      return;
    }
    this.values += n;
    if (field.t === T_DEF) {
      for (let i = 0; i < n; i++) this.def(field.def, depth + 1);
    } else if (field.blobRef) {
      for (let i = 0; i < n; i++) this.ref();
    } else if (field.t === T_BOOL) {
      this.pos += n;
    } else {
      for (let i = 0; i < n; i++) this.scalar(field.t);
    }
  }

  /** A GUID value (struct or message) into gS/gL; other fields are skipped. */
  private guid(index: number, depth: number): void {
    if (depth > MAX_DEPTH) throw new KiwiError("message: nested too deeply");
    const def = this.s.defs[index];
    this.values += 1;
    this.gS = 0;
    this.gL = 0;
    const one = (field: WalkField) => {
      if (!field.array && field.t === T_UINT && field.name === "sessionID") {
        this.values += 1;
        this.gS = this.varUint();
      } else if (!field.array && field.t === T_UINT && field.name === "localID") {
        this.values += 1;
        this.gL = this.varUint();
      } else this.field(field, depth);
    };
    if (def.kind === "struct") {
      for (const field of def.fields) one(field);
      return;
    }
    if (def.kind !== "message") throw new KiwiError("message: GUID is an enum");
    for (;;) {
      const id = this.varUint();
      if (id === 0) return;
      const field = def.byId[id];
      if (!field) throw new KiwiError(`message: ${def.name} has no field ${id}`);
      one(field);
    }
  }

  private parentIndex(index: number, depth: number): void {
    if (depth > MAX_DEPTH) throw new KiwiError("message: nested too deeply");
    const def = this.s.defs[index];
    this.values += 1;
    if (def.kind !== "message") {
      if (def.kind === "struct") for (const field of def.fields) this.field(field, depth);
      else this.skipVar();
      return;
    }
    for (;;) {
      const id = this.varUint();
      if (id === 0) return;
      const field = def.byId[id];
      if (!field) throw new KiwiError(`message: ${def.name} has no field ${id}`);
      if (field.name === "guid" && !field.array && field.t === T_DEF) {
        this.guid(field.def, depth + 1);
        this.hasParent = true;
        this.parentS = this.gS;
        this.parentL = this.gL;
      } else if (field.name === "position" && !field.array && field.t === T_STRING) {
        this.values += 1;
        this.posStart = this.pos;
        this.skipString();
        this.posEnd = this.pos - 1;
      } else this.field(field, depth);
    }
  }

  /**
   * Walks one NodeChange (an element of Message.nodeChanges) and fills the fields above. `values`
   * counts from zero for the node.
   */
  node(): void {
    const s = this.s;
    const def = s.defs[s.nodeChange];
    const depth = 1;
    this.values = 1;
    this.refs.length = 0;
    this.symbolRefs.length = 0;
    this.hasGuid = false;
    this.type = -1;
    this.phase = -1;
    this.internalOnly = false;
    this.nameStart = -1;
    this.nameEnd = -1;
    this.hasParent = false;
    this.posStart = -1;
    this.posEnd = -1;
    for (;;) {
      const id = this.varUint();
      if (id === 0) return;
      const field = def.byId[id];
      if (!field) throw new KiwiError(`message: ${def.name} has no field ${id}`);
      if (field === s.nGuid) {
        this.guid(field.def, depth + 1);
        this.hasGuid = true;
        this.guidS = this.gS;
        this.guidL = this.gL;
      } else if (field === s.nType) {
        this.values += 1;
        this.type = this.varUint();
      } else if (field === s.nPhase) {
        this.values += 1;
        this.phase = this.varUint();
      } else if (field === s.nInternal) {
        this.values += 1;
        this.internalOnly = this.buf[this.pos++] === 1;
      } else if (field === s.nName) {
        this.values += 1;
        this.nameStart = this.pos;
        this.skipString();
        this.nameEnd = this.pos - 1;
      } else if (field === s.nParent) {
        this.parentIndex(field.def, depth + 1);
      } else this.field(field, depth);
    }
  }
}

/** Bytes of `value` as a Kiwi varint. */
export function varUintBytes(value: number): Uint8Array {
  const out: number[] = [];
  let v = value >>> 0;
  for (;;) {
    const b = v & 127;
    v >>>= 7;
    if (v === 0) {
      out.push(b);
      return Uint8Array.from(out);
    }
    out.push(b | 128);
  }
}

export function varUintLength(value: number): number {
  let v = value >>> 0;
  let n = 1;
  while (v >= 128) {
    v >>>= 7;
    n += 1;
  }
  return n;
}
