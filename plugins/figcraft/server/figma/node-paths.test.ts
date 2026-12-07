import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { locateInTree, NodePaths } from "./node-paths.js";

// Spec 48.2e: a Figma layer named by its path from its page, `[name, nth]` per step, from
// `figma-tree.jsonl` (post-order, the DOCUMENT last).

let dir: string;
let tree: string;

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "figcraft-paths-"));
  tree = path.join(dir, "figma-tree.jsonl");
  // DOCUMENT 0:0 › Page one 0:1 › [Card 1:2 › (Title 1:3, Badge 1:4, Badge 1:5)], Card 1:6
  //              › Page two 0:2 › Card 2:1
  const lines = [
    ["1:3", "Title", 0],
    ["1:4", "Badge", 0],
    ["1:5", "Badge", 0],
    ["1:2", "Card", 3],
    ["1:6", "Card", 0],
    ["0:1", "Page one", 2],
    ["2:1", "Card", 0],
    ["0:2", "Page two", 1],
    ["0:0", "Document", 2],
  ];
  await writeFile(tree, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("layer paths from figma-tree.jsonl", () => {
  it("names a layer by name and position among same-named siblings, with its page", async () => {
    const found = await locateInTree(tree, new Set(["1:5", "1:6", "2:1", "0:2", "9:9"]));
    expect(found.get("1:5")).toEqual({
      pageId: "0:1",
      path: [
        ["Card", 0],
        ["Badge", 1],
      ],
    });
    expect(found.get("1:6")).toEqual({ pageId: "0:1", path: [["Card", 1]] });
    expect(found.get("2:1")).toEqual({ pageId: "0:2", path: [["Card", 0]] });
    expect(found.get("0:2")).toEqual({ pageId: "0:2", path: [] });
    expect(found.has("9:9")).toBe(false);
  });

  it("answers again from its cache, and reads the file again once it changes", async () => {
    const paths = new NodePaths();
    expect((await paths.locate(tree, ["1:4"])).get("1:4")?.path).toEqual([
      ["Card", 0],
      ["Badge", 0],
    ]);
    const other = path.join(dir, "other.jsonl");
    await writeFile(other, `${JSON.stringify(["1:4", "Badge", 0])}\n`);
    expect((await paths.locate(other, ["1:4"])).size).toBe(0);
    await writeFile(
      other,
      `${[
        ["1:4", "Badge", 0],
        ["0:1", "P", 1],
        ["0:0", "D", 1],
      ]
        .map((line) => JSON.stringify(line))
        .join("\n")}\n`,
    );
    // A later mtime: read again.
    const later = new Date(Date.now() + 5000);
    await import("node:fs/promises").then((fs) => fs.utimes(other, later, later));
    expect((await paths.locate(other, ["1:4"])).get("1:4")).toEqual({
      pageId: "0:1",
      path: [["Badge", 0]],
    });
  });
});
