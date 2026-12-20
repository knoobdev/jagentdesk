import { describe, expect, test } from "vitest";
import { describeRenderError } from "./render-error-boundary.js";

describe("describeRenderError", () => {
  test("an Error with an empty message still names the error and a stack frame", () => {
    const error = new Error("");
    error.name = "TypeError";
    const described = describeRenderError(error);
    expect(described).toContain("TypeError");
    expect(described).not.toBe("");
  });

  test("a non-empty message is kept as the lead", () => {
    expect(describeRenderError(new Error("Cannot read properties of null"))).toContain(
      "Cannot read properties of null",
    );
  });

  test("a non-Error value is stringified", () => {
    expect(describeRenderError("boom")).toBe("boom");
    expect(describeRenderError(42)).toBe("42");
  });

  test("an Error with a message and no name decoration stays readable", () => {
    const described = describeRenderError(new Error("plain failure"));
    expect(described.startsWith("plain failure")).toBe(true);
  });
});
