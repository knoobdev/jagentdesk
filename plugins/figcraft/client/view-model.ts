// Pure helpers of the FigCraft screen and settings (spec 48.2, 48.2b), kept apart for tests.

/** Tiles keep the page's proportions inside this box (spec 48.2: at most 240 px wide). */
export const TILE_MAX_WIDTH = 240;
export const TILE_MAX_HEIGHT = 240;
export const TILE_LOADING = { width: TILE_MAX_WIDTH, height: 150 } as const;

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

/** The tile box for a page `width` × `height`: proportional, inside 240 × 240. */
export function tileSize(width: number, height: number): { width: number; height: number } {
  if (width <= 0 || height <= 0) return TILE_LOADING;
  const scale = Math.min(TILE_MAX_WIDTH / width, TILE_MAX_HEIGHT / height);
  return {
    width: Math.max(48, Math.round(width * scale)),
    height: Math.max(48, Math.round(height * scale)),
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
