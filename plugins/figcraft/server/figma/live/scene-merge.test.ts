import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeLargeSchema } from "../../test-support/fake-multiplayer-large-schema.js";
import { decodeMessage, encodeMessage, encodeSchema, type KiwiValue } from "./kiwi.js";
import { mergeFrames } from "./scene-merge.js";
import { inflate } from "./wire.js";

// The merge walks the frames once and copies byte ranges afterwards (spec 48.2a F1). These cases
// are the ones where a copy is not where the guid was first seen: a node removed and sent again
// in a later frame, blobs numbered per frame, and a page written as parts.

const schema = fakeLargeSchema();
const schemaBytes = encodeSchema(schema);
let root: string;

const g = (localID: number) => ({ sessionID: 1, localID });
const DOC = { sessionID: 0, localID: 0 };
const PAGE = g(1);

function node(
  guid: { sessionID: number; localID: number },
  parent: typeof DOC | null,
  extra: Record<string, KiwiValue> = {},
) {
  return {
    guid,
    phase: "CREATED",
    ...(parent ? { parentIndex: { guid: parent, position: `!${guid.localID}` } } : {}),
    ...extra,
  } as Record<string, KiwiValue>;
}

function vector(
  guid: { sessionID: number; localID: number },
  parent: typeof DOC,
  name: string,
  blob: number,
) {
  return node(guid, parent, {
    type: "VECTOR",
    name,
    fillGeometry: [{ windingRule: "NONZERO", commandsBlob: blob }],
  });
}

const bytes = (...values: number[]) => ({ bytes: Uint8Array.from(values) });

async function frameFile(name: string, messages: Record<string, KiwiValue>[]): Promise<string> {
  const chunks: Buffer[] = [];
  for (const message of messages) {
    const raw = encodeMessage(schema, "Message", {
      type: "NODE_CHANGES",
      sessionID: 7,
      ...message,
    });
    const length = Buffer.alloc(4);
    length.writeUInt32LE(raw.length, 0);
    chunks.push(length, Buffer.from(raw));
  }
  const file = path.join(root, name);
  await writeFile(file, Buffer.concat(chunks));
  return file;
}

/** The decoded message of a merged `.fig` and each node's first fill blob bytes by name. */
async function readFig(file: string) {
  const data = new Uint8Array(await readFile(file));
  const view = new DataView(data.buffer, data.byteOffset);
  const schemaLength = view.getUint32(12, true);
  const messageLength = view.getUint32(16 + schemaLength, true);
  const chunk = data.subarray(20 + schemaLength, 20 + schemaLength + messageLength);
  const message = decodeMessage(schema, "Message", inflate(chunk, 64 << 20)) as {
    nodeChanges: { name?: string; fillGeometry?: { commandsBlob: number }[] }[];
    blobs?: { bytes: Uint8Array }[];
  };
  const blobOf = new Map<string, number[]>();
  for (const change of message.nodeChanges) {
    const index = change.fillGeometry?.[0]?.commandsBlob;
    if (change.name && index !== undefined)
      blobOf.set(change.name, [...(message.blobs?.[index]?.bytes ?? [])]);
  }
  return {
    names: message.nodeChanges.map((change) => change.name ?? ""),
    blobOf,
    blobs: message.blobs?.length ?? 0,
  };
}

beforeAll(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "figcraft-merge-"));
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("scene merge", () => {
  it("writes a node removed and sent again from its later copy, with that frame's blob", async () => {
    const file = await frameFile("resend.frames", [
      {
        nodeChanges: [
          node(DOC, null, { type: "DOCUMENT", name: "Document" }),
          node(PAGE, DOC, { type: "CANVAS", name: "Page" }),
          vector(g(2), PAGE, "first-x", 1),
          vector(g(3), PAGE, "y", 0),
        ],
        blobs: [bytes(1, 1), bytes(2, 2), bytes(3, 3)],
      },
      { nodeChanges: [{ guid: g(2), phase: "REMOVED" }] },
      { nodeChanges: [vector(g(2), PAGE, "second-x", 1)], blobs: [bytes(9), bytes(4, 4, 4)] },
    ]);
    const result = await mergeFrames({
      schemaChunk: schemaBytes,
      schemaBytes,
      frameFiles: [file],
      figPath: path.join(root, "resend.fig"),
      treePath: path.join(root, "resend-tree.jsonl"),
      sessionID: 7,
      compression: "zstd",
    });
    expect(result.nodes).toBe(4);
    const fig = await readFig(path.join(root, "resend.fig"));
    // The re-sent node comes where it was sent again, after the nodes that stayed.
    expect(fig.names).toEqual(["Document", "Page", "y", "second-x"]);
    expect(fig.blobOf.get("y")).toEqual([1, 1]);
    expect(fig.blobOf.get("second-x")).toEqual([4, 4, 4]);
    const tree = (await readFile(path.join(root, "resend-tree.jsonl"), "utf8")).trim().split("\n");
    // Post-order, siblings by position ("!2" before "!3").
    expect(tree.map((line) => JSON.parse(line)[1])).toEqual(["second-x", "y", "Page", "Document"]);
  });

  it("writes each part of a split page with only its frames' blobs, renumbered from 0", async () => {
    const frames: Record<string, KiwiValue>[] = [];
    const nodes = [
      node(DOC, null, { type: "DOCUMENT", name: "Document" }),
      node(PAGE, DOC, { type: "CANVAS", name: "Page" }),
    ];
    // Two top-level frames of 3 layers each (frame + 2 vectors), in separate sync frames.
    for (const [k, base] of [10, 20].entries()) {
      const top = g(base);
      frames.push({
        nodeChanges: [
          ...(k === 0 ? nodes : []),
          node(top, PAGE, { type: "FRAME", name: `frame-${k}` }),
          vector(g(base + 1), top, `v${k}a`, 2),
          vector(g(base + 2), top, `v${k}b`, 0),
        ],
        blobs: [bytes(k, 0), bytes(k, 1), bytes(k, 2)],
      });
    }
    const file = await frameFile("split.frames", frames);
    const result = await mergeFrames({
      schemaChunk: schemaBytes,
      schemaBytes,
      frameFiles: [file],
      figPath: path.join(root, "split.fig"),
      treePath: path.join(root, "split-tree.jsonl"),
      sessionID: 7,
      compression: "zstd",
      split: { pageId: "1:1", maxNodes: 4, dir: path.join(root, "parts"), name: "Board" },
    });
    const frameNames = (list: { name: string }[]) => list.map((frame) => frame.name);
    expect(result.parts?.map((part) => [part.n, part.nodes, frameNames(part.frames)])).toEqual([
      [1, 3, ["frame-0"]],
      [2, 3, ["frame-1"]],
    ]);
    for (const [k, part] of (result.parts ?? []).entries()) {
      const fig = await readFig(part.figPath);
      expect(fig.names).toEqual(["Document", "Page", `frame-${k}`, `v${k}a`, `v${k}b`]);
      expect(fig.blobs).toBe(2);
      expect(fig.blobOf.get(`v${k}a`)).toEqual([k, 2]);
      expect(fig.blobOf.get(`v${k}b`)).toEqual([k, 0]);
    }
  });
});
