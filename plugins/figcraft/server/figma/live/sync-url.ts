import { FigmaError } from "../errors.js";

// Figma's sync address (figma-kiwi-protocol, MIT, `lat.md/wire-protocol.md` and
// `lat.md/standalone-client.md`): `wss://www.figma.com/api/multiplayer/<key>?…`. The server parses
// the query string strictly, so it is kept byte for byte; only the file key, the
// `tracking_session_id` and the `scenegraph-queries-initial-nodes` value (the page the server
// sends whole) are swapped, with plain string edits (`URL.searchParams` would percent-encode the
// colon and add `=` to the bare `file-load-streaming-compression` flag).
//
// Parameters that belong to the one page load the sign-in window made are dropped
// (PER_LOAD_PARAMS). figma.com's loader (`mpGlobal.url` in the page's early script) opens a file
// from a checkpoint when the page offers one: it downloads a snapshot over HTTP, then connects with
// `reconnect-key`, `reconnect-sequence-number`, `initialFileVersion` and `previousLoadMode=full`
// and without `scenegraph-queries-initial-nodes`. The server then sends only what changed since
// that snapshot. Kept in the template, every later connection asked for those changes, never got
// the DOCUMENT or its pages, and the import of a real file failed with "Figma sent no pages"
// (fcreal, 2026-12-06).

/**
 * Query parameters of one page load, never replayed: checkpoint reconnect, a pinned file version,
 * the page's script hash, log tags and the reload flag (sent as `recentReload=0`).
 */
const PER_LOAD_PARAMS = new Set([
  "reconnect-key",
  "reconnect-sequence-number",
  "initialFileVersion",
  "previousLoadMode",
  "target-file-version",
  "fullscreen-script-hash",
  "tag-for-logging",
  "canvas-query-skip-containers",
  "force-dpl-journaled-reconnect",
]);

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
  return withoutLoadParams(raw.trim().replace(match[0], "/api/multiplayer/{fileKey}"));
}

/** `url` without the parameters of the load it was captured from (PER_LOAD_PARAMS). */
export function withoutLoadParams(url: string): string {
  const query = url.indexOf("?");
  if (query < 0) return url;
  const kept = url
    .slice(query + 1)
    .split("&")
    .filter((pair) => pair && !PER_LOAD_PARAMS.has(pair.split("=")[0]))
    .map((pair) => (pair.split("=")[0] === "recentReload" ? "recentReload=0" : pair));
  return `${url.slice(0, query)}?${kept.join("&")}`;
}

export function urlForFile(template: string, fileKey: string, tracking = trackingId()): string {
  // Templates stored before PER_LOAD_PARAMS existed still carry them.
  const url = withoutLoadParams(template.replace("{fileKey}", fileKey));
  return /tracking_session_id=[^&]*/.test(url)
    ? url.replace(/tracking_session_id=[^&]*/, `tracking_session_id=${tracking}`)
    : url;
}

/** The `scenegraph-queries-initial-nodes` value of `url`, if any. */
export function initialNodeOf(url: string): string | null {
  return /[?&]scenegraph-queries-initial-nodes=([^&]*)/.exec(url)?.[1] ?? null;
}

/** The same address without `scenegraph-queries-initial-nodes`: the server picks what to send. */
export function withoutInitialNode(url: string): string {
  return url.replace(/([?&])scenegraph-queries-initial-nodes=[^&]*(&?)/, (_all, lead, tail) =>
    tail ? lead : "",
  );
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
