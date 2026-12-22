import { describe, expect, it } from "vitest";
import { imageSize, sniffImage } from "./image";

const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));
const be16 = (n: number) => [(n >> 8) & 0xff, n & 0xff];
const be32 = (n: number) => [(n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
const le16 = (n: number) => [n & 0xff, (n >> 8) & 0xff];
const le24 = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff];
const bytes = (...parts: number[][]) => Uint8Array.from(parts.flat());

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function png(width: number, height: number): Uint8Array {
  return bytes(PNG_SIGNATURE, be32(13), ascii("IHDR"), be32(width), be32(height), [8, 6, 0, 0, 0]);
}

function jpegSegment(marker: number, payload: number[]): number[] {
  return [0xff, marker, ...be16(payload.length + 2), ...payload];
}

function jpeg(sof: number, width: number, height: number): Uint8Array {
  return bytes(
    [0xff, 0xd8],
    jpegSegment(0xe0, [...ascii("JFIF"), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]),
    jpegSegment(0xdb, new Array<number>(65).fill(1)),
    jpegSegment(0xc4, new Array<number>(20).fill(0)),
    jpegSegment(sof, [8, ...be16(height), ...be16(width), 1, 1, 0x11, 0]),
    [0xff, 0xd9],
  );
}

function exif(orientation: number, little: boolean): number[] {
  const u16 = little ? le16 : be16;
  const u32 = (n: number) => (little ? [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff] : be32(n));
  return jpegSegment(0xe1, [
    ...ascii("Exif"), 0, 0,
    ...(little ? ascii("II") : ascii("MM")), ...u16(42), ...u32(8),
    ...u16(1), ...u16(0x0112), ...u16(3), ...u32(1), ...u16(orientation), 0, 0,
    ...u32(0),
  ]);
}

function jpegWithExif(orientation: number, little: boolean, width: number, height: number): Uint8Array {
  return bytes(
    [0xff, 0xd8],
    exif(orientation, little),
    jpegSegment(0xc0, [8, ...be16(height), ...be16(width), 1, 1, 0x11, 0]),
    [0xff, 0xd9],
  );
}

function webp(chunk: string, payload: number[]): Uint8Array {
  return bytes(ascii("RIFF"), [0, 0, 0, 0], ascii("WEBP"), ascii(chunk), [payload.length, 0, 0, 0], payload);
}

describe("imageSize", () => {
  it("swaps the size for a JPEG rotated by EXIF orientation 5–8", () => {
    expect(imageSize(jpegWithExif(6, false, 4032, 3024))).toEqual({ width: 3024, height: 4032 });
    expect(imageSize(jpegWithExif(8, true, 4032, 3024))).toEqual({ width: 3024, height: 4032 });
    expect(imageSize(jpegWithExif(1, true, 4032, 3024))).toEqual({ width: 4032, height: 3024 });
    expect(imageSize(jpegWithExif(3, false, 4032, 3024))).toEqual({ width: 4032, height: 3024 });
  });


  it("reads a PNG IHDR", () => {
    expect(imageSize(png(1920, 1080))).toEqual({ width: 1920, height: 1080 });
  });

  it("reads baseline and progressive JPEG frame headers past other segments", () => {
    expect(imageSize(jpeg(0xc0, 640, 480))).toEqual({ width: 640, height: 480 });
    expect(imageSize(jpeg(0xc2, 3024, 4032))).toEqual({ width: 3024, height: 4032 });
  });

  it("skips JPEG fill bytes between segments", () => {
    const body = jpeg(0xc0, 10, 20);
    const filled = bytes([...body.subarray(0, 2)], [0xff, 0xff], [...body.subarray(2)]);
    expect(imageSize(filled)).toEqual({ width: 10, height: 20 });
  });

  it("reads a GIF logical screen descriptor", () => {
    expect(imageSize(bytes(ascii("GIF89a"), le16(300), le16(200), [0, 0, 0]))).toEqual({ width: 300, height: 200 });
  });

  it("reads lossy, lossless and extended WebP", () => {
    const vp8 = webp("VP8 ", [0, 0, 0, 0x9d, 0x01, 0x2a, ...le16(800), ...le16(600), 0, 0]);
    expect(imageSize(vp8)).toEqual({ width: 800, height: 600 });

    const bits = (1024 - 1) | ((768 - 1) << 14);
    const vp8l = webp("VP8L", [0x2f, bits & 0xff, (bits >> 8) & 0xff, (bits >> 16) & 0xff, (bits >>> 24) & 0xff]);
    expect(imageSize(vp8l)).toEqual({ width: 1024, height: 768 });

    const vp8x = webp("VP8X", [0x10, 0, 0, 0, ...le24(4000 - 1), ...le24(3000 - 1)]);
    expect(imageSize(vp8x)).toEqual({ width: 4000, height: 3000 });
  });

  it("ignores an EXIF orientation that is not one inline SHORT in 1–8", () => {
    const bad = (type: number, count: number, value: number) =>
      bytes(
        [0xff, 0xd8],
        jpegSegment(0xe1, [...ascii("Exif"), 0, 0, ...ascii("MM"), ...be16(42), ...be32(8), ...be16(1), ...be16(0x0112), ...be16(type), ...be32(count), ...be16(value), 0, 0, ...be32(0)]),
        jpegSegment(0xc0, [8, ...be16(3024), ...be16(4032), 1, 1, 0x11, 0]),
        [0xff, 0xd9],
      );
    expect(imageSize(bad(4, 1, 6))).toEqual({ width: 4032, height: 3024 });
    expect(imageSize(bad(3, 2, 6))).toEqual({ width: 4032, height: 3024 });
    expect(imageSize(bad(3, 1, 9))).toEqual({ width: 4032, height: 3024 });
    const badMagic = bytes(
      [0xff, 0xd8],
      jpegSegment(0xe1, [...ascii("Exif"), 0, 0, ...ascii("MM"), ...be16(43), ...be32(8), ...be16(1), ...be16(0x0112), ...be16(3), ...be32(1), ...be16(6), 0, 0, ...be32(0)]),
      jpegSegment(0xc0, [8, ...be16(3024), ...be16(4032), 1, 1, 0x11, 0]),
      [0xff, 0xd9],
    );
    expect(imageSize(badMagic)).toEqual({ width: 4032, height: 3024 });
  });

  it("leaves extended WebP with an EXIF chunk to the client", () => {
    expect(imageSize(webp("VP8X", [0x08, 0, 0, 0, ...le24(4000 - 1), ...le24(3000 - 1)]))).toBeUndefined();
  });

  it("rejects frame and IHDR headers too short to hold a size", () => {
    expect(imageSize(bytes([0xff, 0xd8], [0xff, 0xc0, 0, 5, 8, ...be16(10), ...be16(20)], [0xff, 0xd9]))).toBeUndefined();
    expect(imageSize(bytes(PNG_SIGNATURE, be32(8), ascii("IHDR"), be32(10), be32(10), [8, 6, 0, 0, 0]))).toBeUndefined();
    expect(imageSize(png(10, 10).subarray(0, 26))).toBeUndefined();
    expect(imageSize(bytes([0xff, 0xd8], [0xff, 0xc0, 0, 17, 8, ...be16(10), ...be16(20)]))).toBeUndefined();
    expect(imageSize(webp("VP8X", [0, 0, 0, 0, ...le24(9), ...le24(9)]).subarray(0, 29))).toBeUndefined();
    const shortChunk = webp("VP8X", [0, 0, 0, 0, ...le24(9), ...le24(9)]);
    shortChunk[16] = 4;
    expect(imageSize(shortChunk)).toBeUndefined();
  });

  it("returns undefined for SVG, unknown types and cut-off or broken headers", () => {
    expect(imageSize(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'))).toBeUndefined();
    expect(imageSize(bytes(ascii("hello world, not an image")))).toBeUndefined();
    expect(imageSize(new Uint8Array(0))).toBeUndefined();
    expect(imageSize(png(10, 10).subarray(0, 20))).toBeUndefined();
    expect(imageSize(png(0, 10))).toBeUndefined();
    expect(imageSize(bytes([0xff, 0xd8, 0xff, 0xe0, 0x00]))).toBeUndefined();
    expect(imageSize(bytes([0xff, 0xd8], jpegSegment(0xe0, [0, 0]), [0x00, 0x00]))).toBeUndefined();
    expect(imageSize(bytes(ascii("GIF89a"), [1]))).toBeUndefined();
    expect(imageSize(webp("VP8 ", [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBeUndefined();
    expect(imageSize(webp("ALPH", [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBeUndefined();
  });
});

describe("sniffImage", () => {
  it("finds SVG after comments and gives up on many comments without one quickly", () => {
    expect(sniffImage(new TextEncoder().encode("<!-- a -- b --><!----><svg/>"))).toBe("image/svg+xml");
    expect(sniffImage(new TextEncoder().encode('<?xml version="1.0"?><!-- a --><?xml-stylesheet href="s.css"?><!-- b --><svg/>'))).toBe("image/svg+xml");
    expect(sniffImage(new TextEncoder().encode('<?pi a > b?><svg/>'))).toBe("image/svg+xml");
    expect(sniffImage(new TextEncoder().encode("<?metadata><svg/>"))).toBeNull();
    const start = performance.now();
    expect(sniffImage(new TextEncoder().encode("<!---->".repeat(500) + "x"))).toBeNull();
    expect(performance.now() - start).toBeLessThan(200);
  });
});
