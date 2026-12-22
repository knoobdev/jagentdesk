import { describe, expect, it } from "vitest";
import { drawingHeight, fitBothScale, popOutScale } from "./zoom";

describe("pop-out scale", () => {
  const stage = { width: 1000, height: 600 };

  it("grows a small drawing to fill the stage, past the row's 1.15 cap", () => {
    expect(popOutScale({ width: 200, height: 100 }, stage, 1, 0)).toBe(5);
  });

  it("shrinks a large drawing to fit both axes", () => {
    expect(popOutScale({ width: 2000, height: 300 }, stage, 1, 0)).toBe(0.5);
    expect(popOutScale({ width: 500, height: 1200 }, stage, 1, 0)).toBe(0.5);
  });

  it("keeps padding clear and multiplies by the zoom", () => {
    const fit = fitBothScale({ width: 400, height: 400 }, stage, 20);
    expect(fit).toBe(560 / 400);
    expect(popOutScale({ width: 400, height: 400 }, stage, 1.25, 20)).toBeCloseTo(fit * 1.25);
  });

  it("falls back to 1 before the stage is measured", () => {
    expect(popOutScale({ width: 400, height: 400 }, { width: 0, height: 0 }, 1, 16)).toBe(1);
  });
});

describe("drawingHeight", () => {
  it("prefers a measured sequence height over the layout's", () => {
    expect(drawingHeight(300, 420)).toBe(420);
  });

  it("uses the layout height until something is measured", () => {
    expect(drawingHeight(300)).toBe(300);
    expect(drawingHeight(300, 0)).toBe(300);
  });
});
