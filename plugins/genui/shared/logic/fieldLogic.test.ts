import { describe, expect, it } from "vitest";
import { cellKeyboardType, sliderValueAt } from "./fieldLogic";

describe("sliderValueAt", () => {
  it("maps a touch to the measured track width, not a fixed one", () => {
    expect(sliderValueAt(150, 300, 0, 100, 1)).toBe(50);
    expect(sliderValueAt(100, 200, 0, 100, 1)).toBe(50);
  });
  it("snaps to step and clamps", () => {
    expect(sliderValueAt(33, 100, 0, 100, 10)).toBe(30);
    expect(sliderValueAt(-5, 100, 10, 20, 1)).toBe(10);
    expect(sliderValueAt(500, 100, 10, 20, 1)).toBe(20);
  });
  it("returns min before the track is measured", () => {
    expect(sliderValueAt(10, 0, 5, 9, 1)).toBe(5);
  });
});

describe("cellKeyboardType", () => {
  it("uses a decimal pad for number columns only", () => {
    expect(cellKeyboardType("number")).toBe("decimal-pad");
    expect(cellKeyboardType("text")).toBe("default");
  });
});
