import { describe, expect, it } from "vitest";
import {
  accountNeedsSignIn,
  accountStateKey,
  browseErrorKey,
  figmaFileKeyFromLink,
  figmaTeamIdFromLink,
  formatElapsed,
  importElapsedMs,
  importErrorKey,
  importFraction,
  importProgressLine,
  pageErrorReasonKey,
  pngSize,
  signInNeedsRisk,
  tileLayout,
} from "./view-model";

// The first 33 bytes of a PNG: signature and the IHDR chunk with the given size.
function pngBase64(width: number, height: number): string {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return Buffer.from(bytes).toString("base64");
}

describe("page tiles (spec 48.2)", () => {
  it("reads the rendered page's size from the PNG header", () => {
    expect(pngSize(pngBase64(750, 1624))).toEqual({ width: 750, height: 1624 });
    expect(pngSize(Buffer.from("not a png at all, really not").toString("base64"))).toBeNull();
  });

  it("keeps the page's proportions in a 180 px high frame at most 240 px wide", () => {
    // A row of ten screens: a full-width frame, the page letterboxed inside.
    expect(tileLayout(2250, 406)).toEqual({
      frame: { width: 240, height: 180 },
      image: { width: 240, height: 43 },
    });
    expect(tileLayout(1200, 800)).toEqual({
      frame: { width: 240, height: 180 },
      image: { width: 240, height: 160 },
    });
    // One phone screen: a narrower frame, never under 120 px.
    expect(tileLayout(375, 812)).toEqual({
      frame: { width: 120, height: 180 },
      image: { width: 83, height: 180 },
    });
    expect(tileLayout(0, 0).frame).toEqual({ width: 240, height: 180 });
  });
});

describe("Figma accounts (spec 48.2b, ADR-0089)", () => {
  it("offers Sign in to Figma again only after Figma refused the stored sign-in", () => {
    expect(accountStateKey("connected")).toBe("figcraft.settings.signedIn");
    expect(accountStateKey("sign_in_again")).toBe("figcraft.settings.signedOut");
    expect(accountNeedsSignIn("sign_in_again")).toBe(true);
    // Older daemons said needs_reauth.
    expect(accountNeedsSignIn("needs_reauth")).toBe(true);
    expect(accountNeedsSignIn("connected")).toBe(false);
  });

  it("shows the risk dialog until the host has an account signed in with the window", () => {
    expect(signInNeedsRisk([])).toBe(true);
    expect(signInNeedsRisk([{ method: "token" }, { method: "oauth" }])).toBe(true);
    expect(signInNeedsRisk([{ method: "figma_web" }])).toBe(false);
  });
});

describe("Import from Figma dialog (spec 48.2c, A48.3g)", () => {
  it("knows a Figma file link as it is pasted, and refuses anything else", () => {
    expect(figmaFileKeyFromLink("https://www.figma.com/design/LargeFileKey02/Large-sample")).toBe(
      "LargeFileKey02",
    );
    expect(figmaFileKeyFromLink("https://www.figma.com/file/FileKeySample01/x?node-id=1-2")).toBe(
      "FileKeySample01",
    );
    expect(
      figmaFileKeyFromLink("https://www.figma.com/design/Main0000001/x/branch/Branch00001/y"),
    ).toBe("Branch00001");
    expect(figmaFileKeyFromLink("https://example.org/design/LargeFileKey02/x")).toBeNull();
    expect(figmaFileKeyFromLink("https://www.figma.com/files/team/1234567/Sample")).toBeNull();
    expect(figmaFileKeyFromLink("hello")).toBeNull();
    expect(figmaTeamIdFromLink("https://www.figma.com/files/team/1234567/Sample")).toBe("1234567");
    expect(figmaTeamIdFromLink("not a team")).toBeNull();
  });

  it("shows a readable sentence, never Figma's raw text, and nothing for a cancel", () => {
    expect(importErrorKey("forbidden")).toBe("figcraft.importDialog.errors.noAccess");
    expect(importErrorKey("too_large")).toBe("figcraft.importDialog.errors.tooLarge");
    expect(importErrorKey("cancelled")).toBeNull();
    expect(importErrorKey("something_new")).toBe("figcraft.importDialog.errors.generic");
    expect(pageErrorReasonKey("too_large")).toBe("figcraft.importDialog.pageReasons.tooLarge");
  });

  it("says to sign in again or retry for the sign-in and sync server errors", () => {
    expect(importErrorKey("sign_in_again")).toBe("figcraft.importDialog.errors.signedOut");
    expect(importErrorKey("unavailable")).toBe("figcraft.importDialog.errors.unavailable");
    expect(importErrorKey("network")).toBe("figcraft.importDialog.errors.network");
    expect(importErrorKey("invalid_input")).toBe("figcraft.importDialog.errors.notAFileLink");
    expect(importErrorKey("figma_error")).toBe("figcraft.importDialog.errors.generic");
  });

  it("keeps the daemon's sentence for browse errors it has no words for", () => {
    expect(browseErrorKey("sign_in_again")).toBe("figcraft.importDialog.errors.signedOut");
    expect(browseErrorKey("forbidden")).toBe("figcraft.importDialog.errors.noTeamAccess");
    expect(browseErrorKey("unavailable")).toBe("figcraft.importDialog.errors.unavailable");
    expect(browseErrorKey("figma_error")).toBeNull();
    expect(browseErrorKey(null)).toBeNull();
  });

  it("names each stage of the import, counting pages from 1", () => {
    expect(importProgressLine(null)).toEqual({ key: "figcraft.importDialog.starting", values: {} });
    expect(importProgressLine({ phase: "loading", page: "Cover", done: 0, total: 21 })).toEqual({
      key: "figcraft.importDialog.loadingPage",
      values: { done: 1, total: 21, page: "Cover" },
    });
    expect(importProgressLine({ phase: "loading", page: "", done: 3, total: 21 }).key).toBe(
      "figcraft.importDialog.loadingPageCount",
    );
    // All pages in: the daemon converts next.
    expect(importProgressLine({ phase: "loading", page: "", done: 21, total: 21 }).key).toBe(
      "figcraft.importDialog.converting",
    );
    expect(importProgressLine({ phase: "converting", page: "", done: 0, total: 1 }).key).toBe(
      "figcraft.importDialog.converting",
    );
    expect(importProgressLine({ phase: "rendering", page: "Flows", done: 4, total: 21 })).toEqual({
      key: "figcraft.importDialog.renderingCount",
      values: { done: 4, total: 21 },
    });
    expect(importProgressLine({ phase: "rendering", page: "", done: 0, total: 0 }).key).toBe(
      "figcraft.importDialog.rendering",
    );
  });

  it("shows the elapsed time as m:ss, running on between the daemon's pushes", () => {
    expect(formatElapsed(0)).toBe("0:00");
    expect(formatElapsed(65_400)).toBe("1:05");
    expect(formatElapsed(4_500_000)).toBe("75:00");
    const progress = { phase: "converting", page: "", done: 0, total: 1 };
    expect(importElapsedMs({ ...progress, elapsed_ms: 30_000, receivedAt: 1_000 }, 0, 6_000)).toBe(
      35_000,
    );
    // An older daemon sends no elapsed_ms: count from the press of Import.
    expect(importElapsedMs(progress, 1_000, 13_000)).toBe(12_000);
    expect(importElapsedMs(null, 1_000, 3_000)).toBe(2_000);
  });

  it("fills the progress bar through pages, converting and previews", () => {
    expect(importFraction({ phase: "loading", page: "Cover", done: 1, total: 4 })).toBeCloseTo(0.2);
    expect(importFraction({ phase: "converting", page: "", done: 0, total: 1 })).toBe(0.85);
    expect(importFraction({ phase: "rendering", page: "Flows", done: 2, total: 4 })).toBeCloseTo(
      0.925,
    );
  });
});
