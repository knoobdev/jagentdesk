import { describe, expect, it } from "vitest";
import { fakeMultiplayerSchema } from "../../test-support/fake-multiplayer-schema.js";
import {
  decodeMessage,
  decodeSchema,
  encodeMessage,
  encodeSchema,
  KiwiError,
  parseSchemaText,
} from "./kiwi.js";
import {
  decodeFrame,
  encodeFrame,
  figCanvas,
  figWireFrame,
  inflate,
  isFigWireFrame,
  schemaFromFigWire,
} from "./wire.js";
import {
  initialNodeOf,
  multiplayerTemplate,
  urlForFile,
  withInitialNode,
  withoutInitialNode,
} from "./sync-url.js";

// The Kiwi codec and the multiplayer frames (spec 48.2b Live sync): what goes over the wire must
// decode with the server's own schema, byte rules as in the Kiwi spec / craft-kiwi.

describe("kiwi codec", () => {
  it("round-trips a schema through its binary form", () => {
    const schema = fakeMultiplayerSchema();
    const decoded = decodeSchema(encodeSchema(schema));
    expect(decoded.defs.map((def) => def.name)).toEqual(schema.defs.map((def) => def.name));
    expect(decoded.defs.find((def) => def.name === "NodeChange")?.fields.length).toBe(
      schema.defs.find((def) => def.name === "NodeChange")?.fields.length,
    );
  });

  it("round-trips messages with enums, structs, floats, uint64 and byte arrays", () => {
    const schema = parseSchemaText(`
enum Kind A B C
struct P float x, float y
message Inner string s, byte[] data
message Root Kind kind, P p, uint64 when, int64 delta, int n, Inner[] items, bool flag
`);
    const value = {
      kind: "C",
      p: { x: 1.5, y: -0.25 },
      when: 1_796_000_000_000n,
      delta: -5n,
      n: -7,
      items: [{ s: "héllo", data: Uint8Array.from([0, 1, 255]) }],
      flag: true,
    };
    const back = decodeMessage(schema, "Root", encodeMessage(schema, "Root", value));
    expect(back).toEqual(value);
  });

  it("writes zero floats as one byte and other floats as four, exponent first", () => {
    const schema = parseSchemaText("message M float f");
    expect([...encodeMessage(schema, "M", { f: 0 })]).toEqual([1, 0, 0]);
    expect(encodeMessage(schema, "M", { f: 1 }).length).toBe(1 + 4 + 1);
    expect(decodeMessage(schema, "M", encodeMessage(schema, "M", { f: 0.1 })).f).toBeCloseTo(
      0.1,
      6,
    );
  });

  it("refuses fields the schema does not have and truncated data", () => {
    const schema = parseSchemaText("message M string a");
    expect(() => encodeMessage(schema, "M", { b: "x" })).toThrow(KiwiError);
    expect(() => decodeMessage(schema, "M", Uint8Array.from([1, 104, 105]))).toThrow(
      /unterminated/,
    );
  });
});

describe("multiplayer frames", () => {
  it("reads the schema from a fig-wire first frame and messages from zstd frames", () => {
    const schema = fakeMultiplayerSchema();
    const frame = figWireFrame(encodeSchema(schema));
    expect(isFigWireFrame(frame)).toBe(true);
    const read = schemaFromFigWire(frame);
    const message = {
      type: "NODE_CHANGES",
      sessionID: 7,
      ackID: 25,
      nodeChanges: [{ guid: { sessionID: 1, localID: 3 }, name: "Title" }],
    };
    const wire = encodeFrame(read.schema, message);
    expect([...wire.subarray(0, 4)]).toEqual([0x28, 0xb5, 0x2f, 0xfd]);
    expect(decodeFrame(read.schema, wire)).toEqual(message);
  });

  it("builds a fig-kiwi canvas with deflated schema and message chunks", () => {
    const schema = fakeMultiplayerSchema();
    const schemaBytes = encodeSchema(schema);
    const message = encodeMessage(schema, "Message", { type: "NODE_CHANGES", nodeChanges: [] });
    const canvas = figCanvas(schemaBytes, message);
    expect(new TextDecoder().decode(canvas.subarray(0, 8))).toBe("fig-kiwi");
    const view = new DataView(canvas.buffer, canvas.byteOffset);
    expect(view.getUint32(8, true)).toBe(101);
    const first = view.getUint32(12, true);
    expect(inflate(canvas.subarray(16, 16 + first), 1 << 20)).toEqual(schemaBytes);
  });

  it("keeps a captured multiplayer URL's query as is, swapping the file key and tracking id", () => {
    const captured =
      "wss://www.figma.com/api/multiplayer/AbC123?role=editor&tracking_session_id=OLDOLDOLDOLDOLD1&version=151&file-load-streaming-compression&scenegraph-queries-initial-nodes=0:1";
    const template = multiplayerTemplate(captured, undefined);
    expect(template).toContain("/api/multiplayer/{fileKey}?");
    const url = urlForFile(template, "XyZ789", "NEWNEWNEWNEWNEW2");
    expect(url).toBe(
      "wss://www.figma.com/api/multiplayer/XyZ789?role=editor&tracking_session_id=NEWNEWNEWNEWNEW2&version=151&file-load-streaming-compression&scenegraph-queries-initial-nodes=0:1",
    );
    // One connection per page: only the initial-nodes value changes, its colon not encoded.
    expect(withInitialNode(url, "12:34")).toBe(
      url.replace("initial-nodes=0:1", "initial-nodes=12:34"),
    );
    expect(withInitialNode("wss://h/api/multiplayer/K?role=editor", "5:6")).toBe(
      "wss://h/api/multiplayer/K?role=editor&scenegraph-queries-initial-nodes=5:6",
    );
    expect(() =>
      multiplayerTemplate("wss://evil.test/api/multiplayer/AbC123?x", undefined),
    ).toThrow(/not Figma/);
  });

  it("drops the parameters of the captured page load: checkpoint reconnect, pinned version, script hash", () => {
    // The parameter order and spelling of figma.com's loader (`mpGlobal.url`), made-up values.
    const captured =
      "wss://www.figma.com/api/multiplayer/AbC123?role=editor&tracking_session_id=OLDOLDOLDOLDOLD1&version=283&recentReload=1&file-load-streaming-compression&use-incremental-for-editors=1&user-id=1&target-file-version=9&client_release=abc&fullscreen-script-hash=h%3D&previousLoadMode=full&reconnect-key=00000000-0000-4000-8000-000000000000&reconnect-sequence-number=4242&initialFileVersion=77";
    const url = urlForFile(multiplayerTemplate(captured, undefined), "XyZ789", "NEWNEWNEWNEWNEW2");
    expect(url).toBe(
      "wss://www.figma.com/api/multiplayer/XyZ789?role=editor&tracking_session_id=NEWNEWNEWNEWNEW2&version=283&recentReload=0&file-load-streaming-compression&use-incremental-for-editors=1&user-id=1&client_release=abc",
    );
    // A template stored before the fix is cleaned when used.
    const stored = captured.replace("/AbC123?", "/{fileKey}?");
    expect(urlForFile(stored, "XyZ789", "NEWNEWNEWNEWNEW2")).toBe(url);
    expect(initialNodeOf(withInitialNode(url, "3:4"))).toBe("3:4");
    expect(withoutInitialNode(withInitialNode(url, "3:4"))).toBe(url);
    expect(withoutInitialNode(`${withInitialNode(url, "3:4")}&x=1`)).toBe(`${url}&x=1`);
  });
});
