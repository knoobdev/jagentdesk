import { open } from "node:fs/promises";
import { KiwiError } from "./kiwi.js";
import type { KiwiWalker } from "./kiwi-walk.js";
import { inflate, isZstd } from "./wire.js";

// Frame files of the scene download (ADR-0089): every NODE_CHANGES frame a page connection
// receives goes to disk as it arrives, still zstd-compressed, as `u32 LE length + bytes`. The
// merge reads them back one at a time, so memory holds one decompressed frame, never the file.

/** FigCraft 0.19 reads at most this much of one decompressed `.fig` chunk (craft-fig MAX_CHUNK). */
export const MAX_FRAME_BYTES = 512 * 1024 * 1024;

/** Frames of a frame file, in order. */
export async function* readFrameFile(file: string): AsyncGenerator<Uint8Array> {
  const handle = await open(file, "r");
  try {
    const head = Buffer.alloc(4);
    let position = 0;
    for (;;) {
      const got = await readFully(handle, head, position);
      if (got === 0) return;
      if (got < 4) throw new Error(`${file}: truncated frame header`);
      const length = head.readUInt32LE(0);
      const data = Buffer.allocUnsafe(length);
      if ((await readFully(handle, data, position + 4)) < length)
        throw new Error(`${file}: truncated frame`);
      position += 4 + length;
      yield new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    }
  } finally {
    await handle.close();
  }
}

async function readFully(
  handle: Awaited<ReturnType<typeof open>>,
  into: Buffer,
  position: number,
): Promise<number> {
  let done = 0;
  while (done < into.length) {
    const { bytesRead } = await handle.read(into, done, into.length - done, position + done);
    if (bytesRead === 0) break;
    done += bytesRead;
  }
  return done;
}

/** A frame's Kiwi bytes: zstd frames are decompressed, others are taken as they are. */
export function frameBytes(frame: Uint8Array): Uint8Array {
  return isZstd(frame) ? inflate(frame, MAX_FRAME_BYTES) : frame;
}

export interface MessageHead {
  type: number;
  sessionID: number | null;
}

/**
 * The type and session id of a decoded Message. Stops at nodeChanges once the type is known
 * (Figma's encoder writes `type` first), so a large frame costs no walk.
 */
export function messageHead(walker: KiwiWalker, raw: Uint8Array): MessageHead {
  const s = walker.s;
  const def = s.defs[s.message];
  walker.reset(raw);
  let type = -1;
  let sessionID: number | null = null;
  for (;;) {
    const id = walker.varUint();
    if (id === 0) break;
    const field = def.byId[id];
    if (!field) throw new KiwiError(`message: Message has no field ${id}`);
    if (field === s.msgType) type = walker.varUint();
    else if (field === s.msgSession) sessionID = walker.varUint();
    else if (field === s.msgNodes && type >= 0) break;
    else walker.field(field, 0);
  }
  return { type, sessionID };
}

export interface CanvasInfo {
  /** `sessionID:localID`. */
  id: string;
  name: string;
  position: string;
  /** Figma's hidden canvas of local styles and variables (`internalOnly`). */
  internal: boolean;
}

export interface Discovered {
  documentId: string | null;
  /** The document's pages in position order. */
  canvases: CanvasInfo[];
}

/** The DOCUMENT and its CANVAS pages in a frame file, read without decoding other nodes. */
export async function discoverPages(file: string, walker: KiwiWalker): Promise<Discovered> {
  const s = walker.s;
  const def = s.defs[s.message];
  const decoder = new TextDecoder();
  let documentId: string | null = null;
  const canvases = new Map<string, CanvasInfo & { parent: string; order: number }>();
  let order = 0;
  for await (const frame of readFrameFile(file)) {
    const raw = frameBytes(frame);
    walker.reset(raw);
    for (;;) {
      const id = walker.varUint();
      if (id === 0) break;
      const field = def.byId[id];
      if (!field) throw new KiwiError(`message: Message has no field ${id}`);
      if (field !== s.msgNodes) {
        walker.field(field, 0);
        continue;
      }
      const n = walker.varUint();
      if (n > walker.left()) throw new KiwiError("message: array longer than the data");
      for (let i = 0; i < n; i++) {
        walker.node();
        if (walker.pos > raw.length) throw new KiwiError("unexpected end of data");
        if (!walker.hasGuid) continue;
        const key = `${walker.guidS}:${walker.guidL}`;
        if (walker.phase >= 0 && walker.phase === s.REMOVED) {
          canvases.delete(key);
          continue;
        }
        if (walker.type === s.DOCUMENT && documentId === null) documentId = key;
        if (walker.type !== s.CANVAS || canvases.has(key)) continue;
        canvases.set(key, {
          id: key,
          name:
            walker.nameStart >= 0
              ? decoder.decode(raw.subarray(walker.nameStart, walker.nameEnd))
              : "",
          position:
            walker.posStart >= 0
              ? decoder.decode(raw.subarray(walker.posStart, walker.posEnd))
              : "",
          internal: walker.internalOnly,
          parent: walker.hasParent ? `${walker.parentS}:${walker.parentL}` : "",
          order: order++,
        });
      }
    }
  }
  const pages = [...canvases.values()]
    .filter((canvas) => documentId === null || canvas.parent === documentId)
    .sort((a, b) => {
      if (a.position !== b.position) return a.position < b.position ? -1 : 1;
      return a.order - b.order;
    })
    .map(({ id, name, position, internal }) => ({ id, name, position, internal }));
  return { documentId, canvases: pages };
}
