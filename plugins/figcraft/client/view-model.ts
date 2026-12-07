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

/** Account state line in Settings (ADR-0089): `needs_reauth` comes from older daemons. */
export function accountNeedsSignIn(authState: string): boolean {
  return authState === "sign_in_again" || authState === "needs_reauth";
}

export function accountStateKey(authState: string): string {
  return accountNeedsSignIn(authState)
    ? "figcraft.settings.signedOut"
    : "figcraft.settings.signedIn";
}

/**
 * The first sign-in on a host shows the risk dialog (spec 48.2b): the host has no account
 * signed in with the desktop window yet. Token/OAuth accounts of older daemons do not count.
 */
export function signInNeedsRisk(accounts: readonly { method: string }[]): boolean {
  return !accounts.some((account) => account.method === "figma_web");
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
    case "invalid_input":
      return "figcraft.importDialog.errors.notAFileLink";
    case "too_large":
      return "figcraft.importDialog.errors.tooLarge";
    default:
      return accountErrorKey(code) ?? "figcraft.importDialog.errors.generic";
  }
}

/** Errors about the account or the connection, the same for import, browse and Add team. */
function accountErrorKey(code: string | null | undefined): string | null {
  switch (code) {
    case "sign_in_again":
    case "auth_failed":
    case "needs_reauth":
      return "figcraft.importDialog.errors.signedOut";
    case "unavailable":
      return "figcraft.importDialog.errors.unavailable";
    case "network":
      return "figcraft.importDialog.errors.network";
    case "rate_limited":
      return "figcraft.importDialog.errors.rateLimited";
    default:
      return null;
  }
}

/**
 * Browse and Add team: a known code's sentence; null means show the daemon's own sentence
 * (the web-session listing answers in readable words, never Figma's raw text).
 */
export function browseErrorKey(code: string | null | undefined): string | null {
  if (code === "forbidden" || code === "not_found")
    return "figcraft.importDialog.errors.noTeamAccess";
  return accountErrorKey(code);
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
  /** The daemon's time since the import started, as of `receivedAt` (app clock). */
  elapsed_ms?: number;
  receivedAt?: number;
}

/** The bar's fill (0–1): pages up to 80 %, converting to 85 %, previews to 100 %. */
export function importFraction(progress: ImportProgress | null): number {
  if (!progress) return 0.02;
  const part = progress.total > 0 ? progress.done / progress.total : 0;
  if (progress.phase === "converting") return 0.85;
  if (progress.phase === "rendering") return 0.85 + 0.15 * part;
  return Math.max(0.02, 0.8 * part);
}

/**
 * The progress line's key and values (spec 48.2c): `loading` sends the index of the page being
 * fetched (`done` pages finished), so the line counts from 1; all pages in → converting.
 */
export function importProgressLine(progress: ImportProgress | null): {
  key: string;
  values: Record<string, string | number>;
} {
  if (!progress) return { key: "figcraft.importDialog.starting", values: {} };
  const { phase, page, done, total } = progress;
  if (phase === "loading" && total > 0 && done < total) {
    const values = { done: done + 1, total, page };
    return {
      key: page ? "figcraft.importDialog.loadingPage" : "figcraft.importDialog.loadingPageCount",
      values,
    };
  }
  if (phase === "rendering" && total > 0)
    return { key: "figcraft.importDialog.renderingCount", values: { done, total } };
  if (phase === "rendering") return { key: "figcraft.importDialog.rendering", values: {} };
  return { key: "figcraft.importDialog.converting", values: {} };
}

/** Time since the import started: the daemon's `elapsed_ms` plus what passed since it came. */
export function importElapsedMs(
  progress: ImportProgress | null,
  startedAt: number,
  now: number,
): number {
  if (progress?.elapsed_ms !== undefined)
    return progress.elapsed_ms + Math.max(0, now - (progress.receivedAt ?? now));
  return Math.max(0, now - startedAt);
}

/** `m:ss` (`1:05`); hours stay in minutes (`75:00`). */
export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
