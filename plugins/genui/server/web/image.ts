// What a fetched body really is. A server's Content-Type is a claim; the
// bytes decide which image type the page is told to decode.

/** Image types the proxy passes on, by MIME type. */
export const IMAGE_MIME_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/svg+xml"] as const;

export type ImageMime = (typeof IMAGE_MIME_TYPES)[number];

function startsWith(body: Uint8Array, bytes: readonly number[], at = 0): boolean {
  return body.length >= at + bytes.length && bytes.every((byte, index) => body[at + index] === byte);
}

function ascii(text: string): number[] {
  return [...text].map((char) => char.charCodeAt(0));
}

// The prolog before <svg>: processing instructions (<?xml …?>, <?xml-stylesheet …?>), comments and a
// DOCTYPE. An instruction runs to "?>" and a comment to "-->", each body matched one way only: a lazy [\s\S]*? could
// stretch a comment over the next ones, and a body with many comments and no <svg> backtracked for seconds.
const SVG_PROLOG = String.raw`(?:(?:<\?(?:[^?]|\?(?!>))*\?>|<!--(?:[^-]|-(?!->))*-->)\s*)*`;
// The second run of prolog tokens sits inside the DOCTYPE group, so without a DOCTYPE the tokens are
// scanned once rather than split every way between two runs.
const SVG_START = new RegExp("^" + SVG_PROLOG + String.raw`(?:<!DOCTYPE[^>]*>\s*` + SVG_PROLOG + String.raw`)?<svg[\s>/]`, "i");

/** The image type `body` holds, from its leading bytes; null when it is not one of IMAGE_MIME_TYPES. */
export function sniffImage(body: Uint8Array): ImageMime | null {
  if (startsWith(body, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(body, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(body, ascii("GIF87a")) || startsWith(body, ascii("GIF89a"))) return "image/gif";
  if (startsWith(body, ascii("RIFF")) && startsWith(body, ascii("WEBP"), 8)) return "image/webp";
  if (startsWith(body, ascii("ftyp"), 4) && (startsWith(body, ascii("avif"), 8) || startsWith(body, ascii("avis"), 8))) {
    return "image/avif";
  }
  const head = new TextDecoder("utf-8", { fatal: false }).decode(body.subarray(0, 4096)).replace(/^\uFEFF/, "").trimStart();
  return SVG_START.test(head) ? "image/svg+xml" : null;
}

/** True when a Content-Type header names an image type (parameters ignored). */
export function declaresImage(contentType: string | undefined): boolean {
  return contentType !== undefined && /^image\/[a-z0-9.+-]+\s*(;|$)/i.test(contentType.trim());
}

export type ImageSize = { readonly width: number; readonly height: number };

function be16(body: Uint8Array, at: number): number {
  return (body[at]! << 8) | body[at + 1]!;
}

function le16(body: Uint8Array, at: number): number {
  return body[at]! | (body[at + 1]! << 8);
}

function le24(body: Uint8Array, at: number): number {
  return body[at]! | (body[at + 1]! << 8) | (body[at + 2]! << 16);
}

function sized(width: number, height: number): ImageSize | undefined {
  return width > 0 && height > 0 ? { width, height } : undefined;
}

function exifOrientation(body: Uint8Array, start: number, end: number): number | undefined {
  if (end - start < 14 || !startsWith(body, ascii("Exif\0\0"), start)) return undefined;
  const tiff = start + 6;
  const little = body[tiff] === 0x49 && body[tiff + 1] === 0x49;
  if (!little && !(body[tiff] === 0x4d && body[tiff + 1] === 0x4d)) return undefined;
  const u16 = (at: number) => (little ? le16(body, at) : be16(body, at));
  if (u16(tiff + 2) !== 42) return undefined;
  const u32 = (at: number) => (little ? (u16(at) | (u16(at + 2) << 16)) >>> 0 : ((u16(at) << 16) | u16(at + 2)) >>> 0);
  const ifd = tiff + u32(tiff + 4);
  if (ifd + 2 > end) return undefined;
  const count = u16(ifd);
  for (let entry = ifd + 2; entry + 12 <= end && entry < ifd + 2 + count * 12; entry += 12) {
    if (u16(entry) !== 0x0112) continue;
    // Orientation is one SHORT stored inline; anything else is not a value to trust.
    const value = u16(entry + 8);
    return u16(entry + 2) === 3 && u32(entry + 4) === 1 && value >= 1 && value <= 8 ? value : undefined;
  }
  return undefined;
}

function jpegSize(body: Uint8Array): ImageSize | undefined {
  let at = 2;
  let orientation: number | undefined;
  while (at + 1 < body.length) {
    if (body[at] !== 0xff) return undefined;
    const marker = body[at + 1]!;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      at += 2;
      continue;
    }
    if (marker === 0xd9 || at + 4 > body.length) return undefined;
    const length = be16(body, at + 2);
    if (length < 2) return undefined;
    // SOF0–SOF15 frame headers; C4 (DHT), C8 (JPG) and CC (DAC) share the range but are not frames.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (length < 7 || at + 2 + length > body.length) return undefined;
      const width = be16(body, at + 7);
      const height = be16(body, at + 5);
      // EXIF orientations 5–8 rotate by 90°, so the displayed width and height are swapped.
      return orientation !== undefined && orientation >= 5 && orientation <= 8 ? sized(height, width) : sized(width, height);
    }
    if (marker === 0xe1 && orientation === undefined) {
      orientation = exifOrientation(body, at + 4, Math.min(body.length, at + 2 + length));
    }
    at += 2 + length;
  }
  return undefined;
}

function webpSize(body: Uint8Array): ImageSize | undefined {
  // The first chunk's payload starts at 20 and its declared length sits at 16: a size field counts
  // only when it lies inside both that payload and the bytes we have.
  const holds = (bytes: number) => body.length >= 20 + bytes && (le16(body, 16) | (le16(body, 18) << 16)) >>> 0 >= bytes;
  if (startsWith(body, ascii("VP8 "), 12)) {
    if (!holds(10) || !startsWith(body, [0x9d, 0x01, 0x2a], 23)) return undefined;
    return sized(le16(body, 26) & 0x3fff, le16(body, 28) & 0x3fff);
  }
  if (startsWith(body, ascii("VP8L"), 12)) {
    if (!holds(5) || body[20] !== 0x2f) return undefined;
    const bits = (body[21]! | (body[22]! << 8) | (body[23]! << 16) | (body[24]! << 24)) >>> 0;
    return sized((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
  }
  if (startsWith(body, ascii("VP8X"), 12)) {
    // An EXIF chunk may rotate the canvas, which VP8X does not reflect: leave the size to the client.
    if (!holds(10) || (body[20]! & 0x08) !== 0) return undefined;
    return sized(le24(body, 24) + 1, le24(body, 27) + 1);
  }
  return undefined;
}

/** Pixel size read from a PNG, JPEG, GIF or WebP header; undefined for other types or a header too short to read. */
export function imageSize(body: Uint8Array): ImageSize | undefined {
  switch (sniffImage(body)) {
    case "image/png":
      // IHDR is the first chunk and always 13 bytes; read it only when all of it is here.
      if (body.length < 29 || !startsWith(body, ascii("IHDR"), 12) || be16(body, 8) !== 0 || be16(body, 10) !== 13) return undefined;
      return sized(((be16(body, 16) << 16) | be16(body, 18)) >>> 0, ((be16(body, 20) << 16) | be16(body, 22)) >>> 0);
    case "image/jpeg":
      return jpegSize(body);
    case "image/gif":
      return body.length < 10 ? undefined : sized(le16(body, 6), le16(body, 8));
    case "image/webp":
      return webpSize(body);
    default:
      return undefined;
  }
}
