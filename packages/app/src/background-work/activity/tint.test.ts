import { describe, expect, test } from "vitest";
import { tint } from "./tint";

describe("tint", () => {
  test("hex on native, color-mix for a CSS variable on web", () => {
    expect(tint("#20744A", 0.08)).toBe("rgba(32, 116, 74, 0.08)");
    expect(tint("var(--colors-accent)", 0.08)).toBe(
      "color-mix(in srgb, var(--colors-accent) 8%, transparent)",
    );
  });
});
