import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  BrowserWindow: function BrowserWindow() {},
  ipcMain: {},
  session: {},
}));

const { figmaCookies, isMultiplayerUrl } = await import("./figma-live-sign-in");

// The pieces of "Sign in to Figma" (spec 48.2b) that decide what reaches the daemon: only a
// figma.com file's multiplayer socket counts as the sync address, and only figma.com cookies go.

describe("figma live sign-in", () => {
  it("accepts only a figma.com file's multiplayer socket", () => {
    expect(
      isMultiplayerUrl("wss://www.figma.com/api/multiplayer/AbC123?role=editor&version=151"),
    ).toBe(true);
    expect(isMultiplayerUrl("wss://www.figma.com/api/multiplayer/AbC123/extra")).toBe(false);
    expect(isMultiplayerUrl("wss://www.figma.com.evil.test/api/multiplayer/AbC123")).toBe(false);
    expect(isMultiplayerUrl("https://www.figma.com/api/multiplayer/AbC123")).toBe(false);
    expect(isMultiplayerUrl("not a url")).toBe(false);
  });

  it("keeps figma.com cookies only", () => {
    expect(
      figmaCookies([
        { name: "a", value: "1", domain: ".figma.com" },
        { name: "b", value: "2", domain: "www.figma.com" },
        { name: "c", value: "3", domain: "accounts.example.test" },
        { name: "d", value: "4", domain: "notfigma.com" },
      ]),
    ).toEqual([
      { name: "a", value: "1" },
      { name: "b", value: "2" },
    ]);
  });
});
