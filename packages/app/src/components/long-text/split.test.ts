import { describe, expect, it } from "vitest";
import { isLongText, splitIntoBlocks } from "./split";

const numbered = (count: number) => Array.from({ length: count }, (_, i) => `line ${i + 1}`);

describe("isLongText", () => {
  it("leaves what one text can draw alone", () => {
    expect(isLongText("")).toBe(false);
    expect(isLongText(numbered(120).join("\n"))).toBe(false);
    expect(isLongText("a".repeat(300))).toBe(false);
  });

  it("finds many lines, one wide line anywhere, and a lot of text", () => {
    expect(isLongText(numbered(121).join("\n"))).toBe(true);
    expect(isLongText("a".repeat(301))).toBe(true);
    expect(isLongText(`${"a".repeat(301)}\nshort`)).toBe(true);
    expect(isLongText(`short\n${"a".repeat(301)}`)).toBe(true);
    expect(isLongText(Array.from({ length: 50 }, () => "a".repeat(290)).join("\n"))).toBe(true);
  });
});

describe("splitIntoBlocks", () => {
  it("keeps every line, in order, forty to a block", () => {
    const lines = numbered(1_258);
    const blocks = splitIntoBlocks(lines.join("\n"));

    expect(blocks).toHaveLength(32);
    expect(blocks.every((block) => block.split("\n").length <= 40)).toBe(true);
    expect(blocks.join("\n")).toBe(lines.join("\n"));
  });

  it("cuts a line no block could hold and loses nothing of it", () => {
    const line = "0123456789".repeat(2_087);
    const blocks = splitIntoBlocks(line);

    expect(blocks.every((block) => block.length <= 2_000)).toBe(true);
    expect(blocks.join("")).toBe(line);
  });

  it("does not cut an emoji in half", () => {
    const line = `a${"😀".repeat(1_500)}`;
    const blocks = splitIntoBlocks(line);

    expect(blocks.length).toBeGreaterThan(1);
    expect(blocks.join("")).toBe(line);
    for (const block of blocks) expect(block).not.toMatch(/[\uD800-\uDBFF]$/);
  });

  it("gives an empty line a height wherever its block ends", () => {
    expect(splitIntoBlocks("a\n\nb\n")).toEqual(["a\n\u200b\nb\n\u200b"]);
  });
});
