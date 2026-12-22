import { describe, expect, it } from "vitest";
import { COL_MIN, columnWeights, columnWidths } from "./table-widths";

describe("columnWeights", () => {
  it("weights columns by average cell length, first column by its longest cell", () => {
    const rows = [
      ["a-long-label", "x", "short text here"],
      ["b", "y", "short text here"],
    ];
    const w = columnWeights(["Name", "Id", "Notes"], rows);
    expect(w[0]).toBeGreaterThan(w[1]!);
    expect(w[2]).toBeGreaterThan(w[1]!);
  });

  it("never grows a column more than 3x the narrowest", () => {
    const w = columnWeights(["A", "B"], [["x", "y".repeat(200)]]);
    expect(Math.max(...w)).toBeLessThanOrEqual(Math.min(...w) * 3);
  });

  it("reads object rows by column name and tolerates missing cells", () => {
    const w = columnWeights(["name", "note"], [{ name: "abc" }, { name: "abcdef", note: "hello world" }]);
    expect(w).toHaveLength(2);
    expect(w.every((n) => n >= 4)).toBe(true);
  });

  it("uses the longest header word as a floor, not the whole header", () => {
    const w = columnWeights(["a very long header title", "B"], [["xx", "yy"]]);
    expect(w[0]).toBe("header".length);
  });

  it("measures visible inline Markdown text instead of raw link URLs and syntax", () => {
    const w = columnWeights(
      ["Link", "Notes"],
      [["[PR #50](https://github.com/anh-chu/paseo-plugin-genui/pull/50)", "A longer plain description"]],
    );
    expect(w[0]).toBe("PR #50".length);
    expect(w[1]!).toBeGreaterThan(w[0]!);
  });

  it("measures only top-level visible array parts and ignores nested arrays", () => {
    const w = columnWeights(["A", "B"], [[[["abcdefghijklmnopqrstuvwx"]], "abcdefgh"]]);
    expect(w[0]).toBe(4);
    expect(w[1]).toBe(8);

    const badge = { kind: "node", type: "Badge", key: "b1", props: { text: "ok" } };
    const topLevel = columnWeights(["A", "B"], [[[badge, "hi"], "abcd"]]);
    expect(topLevel[0]).toBe(11);
  });

  it("parses complete cells before splitting lines so multiline code spans keep literal length", () => {
    const codeLine = "[PR #50](https://example.com/a-very-long-path)";
    const w = columnWeights(["Code", "Notes"], [[`\`\n${codeLine}\n\``, "x".repeat(20)]]);
    expect(w[0]).toBe(codeLine.length);
  });
});

describe("columnWidths", () => {
  it("shares the total in proportion to the weights", () => {
    expect(columnWidths([1, 3], 800)).toEqual([200, 600]);
  });

  it("holds narrow columns at the minimum and re-shares the rest", () => {
    const w = columnWidths([1, 10, 10], 400);
    expect(w[0]).toBe(COL_MIN);
    expect(w[1]).toBe(Math.floor((400 - COL_MIN) / 2));
    expect(w[1]).toBe(w[2]);
  });

  it("returns whole pixel widths", () => {
    for (const w of columnWidths([3, 5, 7], 777)) expect(Number.isInteger(w)).toBe(true);
  });
});
