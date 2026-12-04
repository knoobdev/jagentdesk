import { describe, expect, it } from "vitest";
import {
  figmaFileKeyFromLink,
  figmaTeamIdFromLink,
  importErrorKey,
  importFraction,
  liveSyncNeedsSignIn,
  liveSyncStatusKey,
  pageErrorReasonKey,
  pngSize,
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

describe("Live sync status line (spec 48.2b, A48.3f)", () => {
  it("says not signed in when the switch was just turned on, sign in again only after a refusal", () => {
    expect(liveSyncStatusKey("not_signed_in")).toBe("figcraft.live.notSignedIn");
    expect(liveSyncStatusKey("sign_in_again")).toBe("figcraft.live.signInAgain");
    expect(liveSyncStatusKey("on")).toBe("figcraft.live.on");
    expect(liveSyncStatusKey("off")).toBeNull();
    expect(liveSyncNeedsSignIn("not_signed_in")).toBe(true);
    expect(liveSyncNeedsSignIn("on")).toBe(false);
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

  it("fills the progress bar through pages, converting and previews", () => {
    expect(importFraction({ phase: "loading", page: "Cover", done: 1, total: 4 })).toBeCloseTo(0.2);
    expect(importFraction({ phase: "converting", page: "", done: 0, total: 1 })).toBe(0.85);
    expect(importFraction({ phase: "rendering", page: "Flows", done: 2, total: 4 })).toBeCloseTo(
      0.925,
    );
  });
});
