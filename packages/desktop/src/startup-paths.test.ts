import { describe, expect, it } from "vitest";
import { resolvePathOverride } from "./startup-paths.js";

describe("resolvePathOverride", () => {
  it("resolves a relative override against the launch directory", () => {
    expect(
      resolvePathOverride("JAGENTDESK_ELECTRON_USER_DATA_DIR", "desk1/userData", "/tmp/run"),
    ).toEqual({
      kind: "ok",
      dir: "/tmp/run/desk1/userData",
    });
  });

  it("keeps an absolute override and ignores an empty one", () => {
    expect(resolvePathOverride("X", " /var/data/ ", "/tmp")).toEqual({
      kind: "ok",
      dir: "/var/data",
    });
    expect(resolvePathOverride("X", "   ", "/tmp")).toEqual({ kind: "none" });
    expect(resolvePathOverride("X", undefined)).toEqual({ kind: "none" });
  });

  it("rejects a value no directory can have", () => {
    expect(resolvePathOverride("X", "a\0b", "/tmp")).toMatchObject({ kind: "invalid" });
  });
});
