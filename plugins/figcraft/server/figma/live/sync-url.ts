import { FigmaError } from "../errors.js";

// Figma's sync address (figma-kiwi-protocol, MIT, `lat.md/wire-protocol.md` and
// `lat.md/standalone-client.md`): `wss://www.figma.com/api/multiplayer/<key>?…`. The server parses
// the query string strictly, so it is kept byte for byte; only the file key, the
// `tracking_session_id` and the `scenegraph-queries-initial-nodes` value (the page the server
// sends whole) are swapped, with plain string edits (`URL.searchParams` would percent-encode the
// colon and add `=` to the bare `file-load-streaming-compression` flag).

/** Tests point the allowed sync origin at a local fake (`ws://127.0.0.1:<port>`); never a proxy. */
export const LIVE_ORIGIN_ENV = "JAGENTDESK_FIGCRAFT_FIGMA_MULTIPLAYER_ORIGIN";
const FIGMA_SYNC_HOSTS = new Set(["www.figma.com", "figma.com"]);

/** The captured sync address → a template for any file (`{fileKey}`). */
export function multiplayerTemplate(
  raw: string,
  allowedOrigin = process.env[LIVE_ORIGIN_ENV],
): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new FigmaError("invalid_input", "The sign-in did not capture Figma's sync address.");
  }
  const official = url.protocol === "wss:" && FIGMA_SYNC_HOSTS.has(url.hostname);
  const local = Boolean(allowedOrigin) && `${url.protocol}//${url.host}` === allowedOrigin;
  if (!official && !local)
    throw new FigmaError("invalid_input", "The sync address is not Figma's.");
  const match = /\/api\/multiplayer\/([A-Za-z0-9]+)/.exec(raw);
  if (!match)
    throw new FigmaError("invalid_input", "The sign-in did not capture Figma's sync address.");
  return raw.trim().replace(match[0], "/api/multiplayer/{fileKey}");
}

export function urlForFile(template: string, fileKey: string, tracking = trackingId()): string {
  const url = template.replace("{fileKey}", fileKey);
  return /tracking_session_id=[^&]*/.test(url)
    ? url.replace(/tracking_session_id=[^&]*/, `tracking_session_id=${tracking}`)
    : url;
}

/** The same address asking for `nodeId` (a page) whole; added when the capture had none. */
export function withInitialNode(url: string, nodeId: string): string {
  if (/scenegraph-queries-initial-nodes=[^&]*/.test(url))
    return url.replace(
      /scenegraph-queries-initial-nodes=[^&]*/,
      `scenegraph-queries-initial-nodes=${nodeId}`,
    );
  return `${url}${url.includes("?") ? "&" : "?"}scenegraph-queries-initial-nodes=${nodeId}`;
}

/** A new 16-character tracking session id per connection, as the web app rotates it. */
export function trackingId(): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  let out = "";
  for (let i = 0; i < 16; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
  return out;
}
