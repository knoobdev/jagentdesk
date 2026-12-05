import { describe, expect, it } from "vitest";
import { electronSwitches } from "./electron-flags";

function features(flags: string | undefined): string[] {
  const entry = electronSwitches(flags).filter(([key]) => key === "enable-features");
  expect(entry).toHaveLength(1);
  return entry[0][1]?.split(",") ?? [];
}

describe("electronSwitches", () => {
  it("turns SharedArrayBuffer on without user flags", () => {
    expect(features(undefined)).toContain("SharedArrayBuffer");
  });

  it("keeps SharedArrayBuffer when the user enables other features", () => {
    const merged = features("--enable-features=Vulkan,UseOzonePlatform --disable-gpu");
    expect(merged).toEqual(
      expect.arrayContaining(["SharedArrayBuffer", "Vulkan", "UseOzonePlatform"]),
    );
  });

  it("passes other switches through", () => {
    expect(electronSwitches("--disable-gpu --ozone-platform=x11")).toEqual(
      expect.arrayContaining([
        ["disable-gpu", undefined],
        ["ozone-platform", "x11"],
      ]),
    );
  });
});
