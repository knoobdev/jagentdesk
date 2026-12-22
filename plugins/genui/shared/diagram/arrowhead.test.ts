import { expect, it } from "vitest";
import { arrowheadStyle } from "./arrowhead";

it.each([
  ["down", "borderTopColor"],
  ["up", "borderBottomColor"],
  ["right", "borderLeftColor"],
  ["left", "borderRightColor"],
] as const)("draws a %s triangle in one border colour", (direction, solid) => {
  const style = arrowheadStyle({ x: 20, y: 20, direction }, "#fff", 4) as Record<string, unknown>;
  expect(style[solid]).toBe("#fff");
  const colours = Object.entries(style).filter(([k]) => k.endsWith("Color"));
  expect(colours.filter(([, v]) => v === "#fff")).toHaveLength(1);
});
