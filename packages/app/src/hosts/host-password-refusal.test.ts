import { describe, expect, test } from "vitest";
import { nextHostPasswordSheetPhase, resolveHostPasswordRefusal } from "./host-password-refusal";

describe("resolveHostPasswordRefusal", () => {
  test("reads the daemon's Direct password close reasons", () => {
    expect(
      resolveHostPasswordRefusal({ connectionStatus: "error", lastError: "Password required" }),
    ).toBe("password_required");
    expect(
      resolveHostPasswordRefusal({ connectionStatus: "offline", lastError: "Incorrect password" }),
    ).toBe("incorrect_password");
  });

  test("ignores other failures and an online host", () => {
    expect(
      resolveHostPasswordRefusal({ connectionStatus: "online", lastError: "Incorrect password" }),
    ).toBeNull();
    expect(
      resolveHostPasswordRefusal({ connectionStatus: "error", lastError: "Transport error" }),
    ).toBeNull();
    expect(resolveHostPasswordRefusal({ connectionStatus: "error", lastError: null })).toBeNull();
  });
});

describe("nextHostPasswordSheetPhase", () => {
  const submitted = { kind: "submitted", clientGeneration: 3 } as const;

  test("closes once the host is online", () => {
    expect(
      nextHostPasswordSheetPhase({
        phase: submitted,
        connectionStatus: "online",
        clientGeneration: 4,
        refusal: null,
      }),
    ).toBe("connected");
  });

  test("ignores the refusal that opened the sheet until a newer client reports one", () => {
    expect(
      nextHostPasswordSheetPhase({
        phase: submitted,
        connectionStatus: "error",
        clientGeneration: 3,
        refusal: "incorrect_password",
      }),
    ).toBe(submitted);
    expect(
      nextHostPasswordSheetPhase({
        phase: submitted,
        connectionStatus: "error",
        clientGeneration: 4,
        refusal: "incorrect_password",
      }),
    ).toEqual({ kind: "editing", error: "incorrect_password" });
  });

  test("keeps editing while the user types", () => {
    const editing = { kind: "editing", error: null } as const;
    expect(
      nextHostPasswordSheetPhase({
        phase: editing,
        connectionStatus: "online",
        clientGeneration: 9,
        refusal: null,
      }),
    ).toBe(editing);
  });
});
