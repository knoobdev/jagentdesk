// Recents over figma.com's LiveGraph (spec 48.2d). figma.com's file browser reads the account's
// recent files from the view `FileBrowserRecentResourcesByPlanView`, never over HTTP. Its rows
// arrive in `denormalizedPendingMutations` messages: `mutations` is keyed by `[viewName, args]`
// (JSON), then by entity, each with `queries` (`initial`: rows by id) and `computations`
// (`[entity, field, id, …]` → `{fieldName, value}`). Shapes seen on a real account (fcr2/fcreal,
// 2026-12-06, keys only):
//   UserRecentResource   {id, actionAt, userId, action, resourceType, isActive, planId}
//   UserRecentResourceFile {id (= the UserRecentResource id), resourceIdOrKey, resourceType}
//   File                 {key, _name, folderId, teamId, updatedAt, trashedAt, deletedAt, …}
//   File computations    name, touchedAt, signedThumbnailUrl, editorType, url
// None of this is a public API: anything unexpected is skipped, never thrown.
//
// How the view is asked for, as figma.com's own page does it (the early script inlined in every
// figma.com page, read 2026-12-06, and a real Recents page load's socket, keys only): the page's
// `<script type="application/json" data-initial>` holds `INITIAL_OPTIONS` with `page_load_token`
// (a signed query string: `pv`, `pr`, `pt`, `ph`), `user_data.id`, `release_manifest_git_commit`
// and `livegraph_preload_views` (`{viewName: {hash, args}}`; Recents is preloaded with
// `{firstPageSize, resourceTypes, planId}`). The socket is
// `wss://www.figma.com/api/livegraph?<page_load_token>&userId&anonUserId&clientType=web&
// commitHash&preload=<JSON>&requestedProtocolVersion=2&clientUrl&connectionType=initial&reconnect=0`
// with the session cookie; the client sends `auth` and the server answers `authSuccess`,
// `viewLoaded` and `denormalizedPendingMutations`. JAgentDesk preloads only the Recents view.

import { WebSocket } from "ws";
import { FigmaError } from "./errors.js";

export const RECENTS_VIEW = "FileBrowserRecentResourcesByPlanView";

type Json = Record<string, unknown>;

function record(value: unknown): Json | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

export interface RecentFile {
  key: string;
  name: string;
  /** When the user last opened it (`actionAt`), else Figma's `touchedAt`/`updatedAt`. */
  lastOpened_ms: number | null;
  lastModified_ms: number | null;
  thumbnailUrl: string | null;
  /** `design`, `whiteboard`, `slides`, …; null when Figma did not say. */
  editorType: string | null;
}

/** The view name of a mutations key (`["ViewName",{…args}]`), or null. */
function viewOf(key: string): string | null {
  try {
    const parsed = JSON.parse(key) as unknown;
    return Array.isArray(parsed) && typeof parsed[0] === "string" ? parsed[0] : null;
  } catch {
    return null;
  }
}

/** Every `initial` row of one entity, by id, across its queries. */
function rowsOf(entity: Json | null): Map<string, Json> {
  const out = new Map<string, Json>();
  for (const query of Object.values(record(entity?.queries) ?? {})) {
    for (const [id, row] of Object.entries(record(record(query)?.initial) ?? {})) {
      const r = record(row);
      if (r) out.set(id, { ...out.get(id), ...r });
    }
  }
  return out;
}

/** `computations` of one entity: id → field → value. */
function computedOf(entity: Json | null): Map<string, Map<string, unknown>> {
  const out = new Map<string, Map<string, unknown>>();
  for (const [key, value] of Object.entries(record(entity?.computations) ?? {})) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(key);
    } catch {
      continue;
    }
    if (!Array.isArray(parsed) || typeof parsed[2] !== "string") continue;
    const field =
      text(record(value)?.fieldName) ?? (typeof parsed[1] === "string" ? parsed[1] : null);
    if (!field) continue;
    const fields = out.get(parsed[2]) ?? new Map<string, unknown>();
    fields.set(field, record(value)?.value);
    out.set(parsed[2], fields);
  }
  return out;
}

function time(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const t = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isFinite(t) ? t : null;
}

/** Collects the Recents view's entities from LiveGraph messages, then lists its files. */
export class RecentsCollector {
  private readonly entities = new Map<string, Json[]>();

  /** One LiveGraph message (parsed JSON); messages of other kinds or views are ignored. */
  add(message: unknown): void {
    const m = record(message);
    if (m?.messageType !== "denormalizedPendingMutations") return;
    for (const [key, byEntity] of Object.entries(record(m.mutations) ?? {})) {
      if (viewOf(key) !== RECENTS_VIEW) continue;
      for (const [entity, value] of Object.entries(record(byEntity) ?? {})) {
        const v = record(value);
        if (!v) continue;
        this.entities.set(entity, [...(this.entities.get(entity) ?? []), v]);
      }
    }
  }

  /** Whether any row of the view came yet. */
  get loaded(): boolean {
    return this.entities.has("UserRecentResource");
  }

  private merged(entity: string): {
    rows: Map<string, Json>;
    computed: Map<string, Map<string, unknown>>;
  } {
    const rows = new Map<string, Json>();
    const computed = new Map<string, Map<string, unknown>>();
    for (const part of this.entities.get(entity) ?? []) {
      for (const [id, row] of rowsOf(part)) rows.set(id, { ...rows.get(id), ...row });
      for (const [id, fields] of computedOf(part))
        computed.set(id, new Map([...(computed.get(id) ?? []), ...fields]));
    }
    return { rows, computed };
  }

  /** Recent files, most recently opened first; repos and prototypes are left out. */
  files(): RecentFile[] {
    const recents = this.merged("UserRecentResource").rows;
    const links = this.merged("UserRecentResourceFile").rows;
    const files = this.merged("File");
    const out: RecentFile[] = [];
    const seen = new Set<string>();
    const ordered = [...recents.entries()]
      .filter(([, row]) => row.isActive !== false)
      .map(([id, row]) => ({ id, at: time(row.actionAt) }))
      .sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
    for (const { id, at } of ordered) {
      const key = text(links.get(id)?.resourceIdOrKey);
      if (!key || seen.has(key)) continue;
      const file = files.rows.get(key) ?? {};
      if (file.trashedAt || file.deletedAt) continue;
      const computed = files.computed.get(key);
      const name = text(computed?.get("name")) ?? text(file._name) ?? text(file.name);
      if (!name) continue;
      seen.add(key);
      out.push({
        key,
        name,
        lastOpened_ms: at,
        lastModified_ms: time(computed?.get("touchedAt")) ?? time(file.updatedAt),
        thumbnailUrl: text(computed?.get("signedThumbnailUrl")),
        editorType: text(computed?.get("editorType")),
      });
    }
    return out;
  }
}

export interface RecentsPageOptions {
  pageLoadToken: string;
  userId: string;
  commitHash: string;
  /** The Recents view's preload entry (`{hash, args}`), as the page had it. */
  view: Json;
}

/** The parts of a figma.com page's `INITIAL_OPTIONS` the Recents socket needs, or null. */
export function readRecentsPage(html: string): RecentsPageOptions | null {
  const match = /<script[^>]*\bdata-initial\b[^>]*>([\s\S]*?)<\/script>/.exec(html);
  if (!match) return null;
  let initial: Json | null;
  try {
    initial = record(JSON.parse(match[1]));
  } catch {
    return null;
  }
  const options = record(initial?.INITIAL_OPTIONS);
  const view = record(record(options?.livegraph_preload_views)?.[RECENTS_VIEW]);
  const pageLoadToken = text(options?.page_load_token);
  const userId = text(record(options?.user_data)?.id);
  if (!view || !pageLoadToken || !userId) return null;
  return {
    pageLoadToken,
    userId,
    commitHash: text(options?.release_manifest_git_commit) ?? "missing",
    view,
  };
}

/** The LiveGraph address figma.com's page would open, preloading only Recents. */
export function recentsSocketUrl(wsOrigin: string, page: RecentsPageOptions, clientUrl: string) {
  // Same order and encoding as the page (URLSearchParams over the token, then appended).
  const params = new URLSearchParams(page.pageLoadToken);
  params.append("userId", page.userId);
  params.append("anonUserId", "");
  params.append("clientType", "web");
  params.append("commitHash", page.commitHash);
  params.append("preload", JSON.stringify({ [RECENTS_VIEW]: page.view }));
  params.append("requestedProtocolVersion", "2");
  params.append("clientUrl", clientUrl);
  params.append("connectionType", "initial");
  params.append("reconnect", "0");
  return `${wsOrigin}/api/livegraph?${params.toString()}`;
}

/** After the first rows, wait this long for more messages of the view. */
const SETTLE_MS = 700;

/**
 * The account's recent files over LiveGraph: one socket, closed as soon as the view's rows have
 * settled. The cookie goes only into the upgrade headers.
 */
export function readRecentsOverLiveGraph(input: {
  url: string;
  page: RecentsPageOptions;
  clientUrl: string;
  cookie: string;
  userAgent: string;
  origin: string;
  timeoutMs: number;
}): Promise<RecentFile[]> {
  return new Promise((resolve, reject) => {
    const collector = new RecentsCollector();
    const ws = new WebSocket(input.url, {
      headers: { Origin: input.origin, Cookie: input.cookie, "User-Agent": input.userAgent },
      handshakeTimeout: input.timeoutMs,
    });
    let settled = false;
    let settle: NodeJS.Timeout | null = null;
    const finish = (error: FigmaError | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      if (settle) clearTimeout(settle);
      ws.terminate();
      if (error) reject(error);
      else resolve(collector.files());
    };
    const deadline = setTimeout(
      () =>
        collector.loaded
          ? finish(null)
          : finish(new FigmaError("figma_error", "Figma did not send the recent files in time.")),
      input.timeoutMs,
    );
    ws.on("unexpected-response", (_request, response) =>
      finish(
        response.statusCode === 401 || response.statusCode === 403
          ? new FigmaError("sign_in_again", "Figma refused the saved sign-in.")
          : new FigmaError("figma_error", `figma.com answered ${response.statusCode}.`),
      ),
    );
    ws.on("error", (error) =>
      finish(new FigmaError("network", `Could not reach figma.com: ${error.message}`)),
    );
    ws.on("close", () =>
      finish(
        collector.loaded
          ? null
          : new FigmaError("figma_error", "Figma closed the connection before sending Recents."),
      ),
    );
    ws.on("open", () => {
      ws.send(
        JSON.stringify({
          messageType: "auth",
          clientType: "web",
          args: { userId: input.page.userId, anonymousUserId: null },
          tags: {
            clientType: "web",
            commitHash: input.page.commitHash,
            clientUrl: input.clientUrl,
          },
          clientRequestedVersion: 2,
        }),
      );
    });
    ws.on("message", (data, isBinary) => {
      if (isBinary) return;
      let message: unknown;
      try {
        message = JSON.parse(String(data));
      } catch {
        return;
      }
      collector.add(message);
      if (!collector.loaded) return;
      if (settle) clearTimeout(settle);
      settle = setTimeout(() => finish(null), SETTLE_MS);
    });
  });
}
