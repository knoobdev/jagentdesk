import { describe, expect, it } from "vitest";
import { liveSyncNeedsSignIn, liveSyncStatusKey, pngSize, tileSize } from "./view-model";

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

  it("keeps the page's proportions, at most 240 px wide and 240 px tall", () => {
    // A very wide page keeps a 48 px minimum height so the tile stays clickable.
    expect(tileSize(2250, 406)).toEqual({ width: 240, height: 48 });
    expect(tileSize(1200, 800)).toEqual({ width: 240, height: 160 });
    expect(tileSize(375, 812)).toEqual({ width: 111, height: 240 });
    expect(tileSize(0, 0)).toEqual({ width: 240, height: 150 });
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
