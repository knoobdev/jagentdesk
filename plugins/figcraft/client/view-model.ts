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
