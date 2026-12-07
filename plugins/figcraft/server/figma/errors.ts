// Errors and link parsing shared by the Figma side of the FigCraft built-in (ADR-0089: a signed-in
// web session and the sync channel; no REST API, no tokens).

export class FigmaError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryAt_ms?: number,
  ) {
    super(message);
    this.name = "FigmaError";
  }
}

export function cancelledError(): FigmaError {
  return new FigmaError("cancelled", "Import cancelled.");
}

/** A file key from a key or any figma.com file URL (`/file/`, `/design/`, branch URLs). */
export function parseFigmaFileKey(input: string): string | null {
  const text = input.trim();
  if (/^[A-Za-z0-9]{10,64}$/.test(text)) return text;
  try {
    const url = new URL(text);
    if (!/(^|\.)figma\.com$/.test(url.hostname)) return null;
    const parts = url.pathname.split("/").filter(Boolean);
    const branch = parts.indexOf("branch");
    if (branch !== -1 && parts[branch + 1]) return parts[branch + 1];
    const index = parts.findIndex((part) => part === "file" || part === "design");
    return index !== -1 && parts[index + 1] ? parts[index + 1] : null;
  } catch {
    return null;
  }
}

/** The file name a figma.com link carries after the key (`/design/<key>/Checkout-flow`). */
export function fileNameFromLink(input: string): string | null {
  try {
    const parts = new URL(input.trim()).pathname.split("/").filter(Boolean);
    const index = parts.findIndex((part) => part === "file" || part === "design");
    const slug = index !== -1 ? parts[index + 2] : undefined;
    if (!slug || slug === "branch") return null;
    return decodeURIComponent(slug).replace(/-/g, " ").trim() || null;
  } catch {
    return null;
  }
}

/** A team id from an id or a `figma.com/files/team/<id>/…` URL. */
export function parseFigmaTeamId(input: string): string | null {
  const text = input.trim();
  if (/^\d{5,30}$/.test(text)) return text;
  const match = /\/team\/(\d+)/.exec(text);
  return match ? match[1] : null;
}
