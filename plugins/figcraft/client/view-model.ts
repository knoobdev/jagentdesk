// Pure helpers of the FigCraft screen and settings (spec 48.2, 48.2b), kept apart for tests.

/**
 * Page tiles (spec 48.2): one row height so names line up; the frame's width follows the page
 * (at most 240 px), and the rendered page sits inside it at its own proportions.
 */
export const TILE_MAX_WIDTH = 240;
export const TILE_MIN_WIDTH = 120;
export const TILE_HEIGHT = 180;
export const TILE_LOADING = { width: TILE_MAX_WIDTH, height: TILE_HEIGHT } as const;

/** Width and height from a PNG's IHDR chunk (bytes 16–23 of the file). */
export function pngSize(base64: string): { width: number; height: number } | null {
  let binary: string;
  try {
    binary = globalThis.atob(base64.slice(0, 32));
  } catch {
    return null;
  }
  if (binary.length < 24 || binary.slice(1, 4) !== "PNG") return null;
  const word = (at: number) =>
    ((binary.charCodeAt(at) << 24) |
      (binary.charCodeAt(at + 1) << 16) |
      (binary.charCodeAt(at + 2) << 8) |
      binary.charCodeAt(at + 3)) >>>
    0;
  return { width: word(16), height: word(20) };
}

export interface TileLayout {
  frame: { width: number; height: number };
  image: { width: number; height: number };
}

/** The tile frame and the page image inside it for a page `width` × `height`. */
export function tileLayout(width: number, height: number): TileLayout {
  if (width <= 0 || height <= 0) return { frame: TILE_LOADING, image: TILE_LOADING };
  const ratio = width / height;
  const frameWidth = Math.min(TILE_MAX_WIDTH, Math.max(TILE_MIN_WIDTH, TILE_HEIGHT * ratio));
  const scale = Math.min(frameWidth / width, TILE_HEIGHT / height);
  return {
    frame: { width: Math.round(frameWidth), height: TILE_HEIGHT },
    image: { width: Math.round(width * scale), height: Math.round(height * scale) },
  };
}

/** The status line under the Live sync switch; null while off. */
export function liveSyncStatusKey(state: string): string | null {
  switch (state) {
    case "on":
      return "figcraft.live.on";
    case "not_signed_in":
      return "figcraft.live.notSignedIn";
    case "sign_in_again":
      return "figcraft.live.signInAgain";
    case "unavailable":
      return "figcraft.live.unavailable";
    default:
      return null;
  }
}

/** Live sync is on without a usable sign-in: offer "Sign in to Figma". */
export function liveSyncNeedsSignIn(state: string): boolean {
  return state === "not_signed_in" || state === "sign_in_again" || state === "unavailable";
}

/** A file key from a key or a figma.com file link (`/file/`, `/design/`, branch links). */
export function figmaFileKeyFromLink(input: string): string | null {
  const text = input.trim();
  if (/^[A-Za-z0-9]{10,64}$/.test(text)) return text;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (!/(^|\.)figma\.com$/.test(url.hostname)) return null;
  const parts = url.pathname.split("/").filter(Boolean);
  const branch = parts.indexOf("branch");
  if (branch !== -1 && parts[branch + 1]) return parts[branch + 1];
  const index = parts.findIndex((part) => part === "file" || part === "design");
  const key = index === -1 ? undefined : parts[index + 1];
  return key && /^[A-Za-z0-9]{10,64}$/.test(key) ? key : null;
}

/** A team id from an id or a `figma.com/files/team/<id>/…` link. */
export function figmaTeamIdFromLink(input: string): string | null {
  const text = input.trim();
  if (/^\d{5,30}$/.test(text)) return text;
  const match = /figma\.com\/files\/(?:[^/]+\/)?team\/(\d+)/.exec(text);
  return match ? match[1] : null;
}

/**
 * The readable sentence for a failed import (spec 48.2c): never Figma's own text such as
 * "filter by query params". Null for a cancel, which needs no message.
 */
export function importErrorKey(code: string | null | undefined): string | null {
  switch (code) {
    case "cancelled":
      return null;
    case "forbidden":
    case "not_found":
      return "figcraft.importDialog.errors.noAccess";
    case "too_large":
      return "figcraft.importDialog.errors.tooLarge";
    case "network":
      return "figcraft.importDialog.errors.network";
    case "rate_limited":
      return "figcraft.importDialog.errors.rateLimited";
    case "auth_failed":
      return "figcraft.importDialog.errors.signedOut";
    case "invalid_input":
      return "figcraft.importDialog.errors.notAFileLink";
    default:
      return "figcraft.importDialog.errors.generic";
  }
}

/** Why one page did not load, in words (the page still opens, empty). */
export function pageErrorReasonKey(code: string | null | undefined): string {
  if (code === "too_large") return "figcraft.importDialog.pageReasons.tooLarge";
  if (code === "forbidden" || code === "not_found")
    return "figcraft.importDialog.pageReasons.noAccess";
  return "figcraft.importDialog.pageReasons.generic";
}

export interface ImportProgress {
  phase: string;
  page: string;
  done: number;
  total: number;
}

/** The bar's fill (0–1): pages up to 80 %, converting to 85 %, previews to 100 %. */
export function importFraction(progress: ImportProgress | null): number {
  if (!progress) return 0.02;
  const part = progress.total > 0 ? progress.done / progress.total : 0;
  if (progress.phase === "converting") return 0.85;
  if (progress.phase === "rendering") return 0.85 + 0.15 * part;
  return Math.max(0.02, 0.8 * part);
}
