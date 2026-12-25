import { describe, expect, it } from "vitest";
import { followsEnd } from "./follow-end";

const at = (offset: number, content = 2_000) => ({ offset, viewport: 600, content });

describe("followsEnd", () => {
  it("keeps following when text arrives below the reader", () => {
    expect(followsEnd(true, 1_400, at(1_400, 2_300))).toBe(true);
  });

  it("stops when the reader scrolls up, and stays stopped while more text arrives", () => {
    expect(followsEnd(true, 1_400, at(1_300))).toBe(false);
    expect(followsEnd(false, 1_300, at(1_300, 2_600))).toBe(false);
    expect(followsEnd(false, 1_300, at(1_350, 2_600))).toBe(false);
  });

  it("resumes at the end, also when the scroller bounces past it", () => {
    expect(followsEnd(false, 1_300, at(1_390))).toBe(true);
    expect(followsEnd(true, 1_460, at(1_430))).toBe(true);
  });
});
