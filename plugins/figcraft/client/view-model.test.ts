import { describe, expect, it } from "vitest";
import { liveSyncNeedsSignIn, liveSyncStatusKey, pngSize, tileLayout } from "./view-model";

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
