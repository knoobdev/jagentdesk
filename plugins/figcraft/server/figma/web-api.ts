import { FigmaError } from "./errors.js";

// What the FigCraft built-in asks figma.com with the signed-in web session (ADR-0089 §2): who is
// signed in, a team's projects, a project's files, a file's name, its comments. These are the
// endpoints Figma's own web app calls; they are not a public API, so every answer is read
// defensively and an unexpected one fails with a sentence the app can show.
//
// Sources: `/api/file/<key>/comments?file_id=<key>&include_resolved=true` with the session
// cookies is documented in allan-simon/figma-kiwi-protocol (MIT) `bin/comments.mjs`; the comment
// objects match the REST shape (`lib/comments.mjs`). The session, team folder and file listing
// endpoints are the web app's (`/api/session/state`, `/api/teams/<id>/folders`,
// `/api/folders/<id>/paginated_files`, `/api/file_metadata/<key>`) and are not covered by that
// reference: if Figma answers anything else, browsing says so and pasting a file link still works.
//
// The cookie goes only into the request headers; errors and logs never carry it.

export const FIGMA_WEB_URL = "https://www.figma.com";
/** Tests point the web API at a local fake. */
export const FIGMA_WEB_URL_ENV = "JAGENTDESK_FIGCRAFT_FIGMA_WEB_URL";

const REQUEST_TIMEOUT_MS = 30_000;

export interface FigmaWebCredentials {
  cookie: string;
  userAgent: string;
}

export interface FigmaWebUser {
  id: string | null;
  handle: string | null;
  email: string | null;
}

export interface FigmaWebComment {
  id: string;
  message?: string;
  user?: { handle?: string };
  client_meta?: { node_id?: string } | null;
  created_at?: string;
  resolved_at?: string | null;
}

type Json = Record<string, unknown>;

function record(value: unknown): Json | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : null;
}

function text(value: unknown): string | null {
  if (typeof value === "string" && value) return value;
  if (typeof value === "number") return String(value);
  return null;
}

/** The first array found under `meta`, `meta.<key>` or the body itself. */
function list(body: unknown, keys: string[]): Json[] {
  const meta = record(body)?.meta ?? body;
  if (Array.isArray(meta)) return meta.filter(record) as Json[];
  for (const key of keys) {
    const value = record(meta)?.[key] ?? record(body)?.[key];
    if (Array.isArray(value)) return value.filter(record) as Json[];
  }
  return [];
}

export class FigmaWebApi {
  readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: { baseUrl?: string; fetchImpl?: typeof fetch } = {}) {
    this.baseUrl = (options.baseUrl ?? process.env[FIGMA_WEB_URL_ENV] ?? FIGMA_WEB_URL).replace(
      /\/+$/,
      "",
    );
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private async get(credentials: FigmaWebCredentials, path: string): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        headers: {
          Accept: "application/json",
          Cookie: credentials.cookie,
          "User-Agent": credentials.userAgent || "Mozilla/5.0",
          Origin: FIGMA_WEB_URL,
          Referer: `${FIGMA_WEB_URL}/`,
          "X-Csrf-Bypass": "yes",
        },
        redirect: "manual",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      throw new FigmaError(
        "network",
        `Could not reach figma.com: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    // A signed-out session answers 401 or redirects to the login page.
    if (response.status === 401 || (response.status >= 300 && response.status < 400)) {
      await response.body?.cancel();
      throw new FigmaError("sign_in_again", "Figma refused the saved sign-in.");
    }
    if (response.status === 403) {
      await response.body?.cancel();
      throw new FigmaError("forbidden", "This Figma account can't open this.");
    }
    if (response.status === 404) {
      await response.body?.cancel();
      throw new FigmaError("not_found", "Figma has nothing at this address for this account.");
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new FigmaError("figma_error", `figma.com answered ${response.status}.`);
    }
    try {
      return await response.json();
    } catch {
      throw new FigmaError("figma_error", "figma.com answered in an unexpected format.");
    }
  }

  /** The signed-in user; fields Figma does not send stay null. */
  async me(credentials: FigmaWebCredentials): Promise<FigmaWebUser> {
    const body = await this.get(credentials, "/api/session/state");
    const meta = record(record(body)?.meta) ?? record(body) ?? {};
    const users = list(meta, ["users"]);
    const user = record(meta.user) ?? users[0] ?? {};
    return {
      id: text(user.id),
      handle: text(user.handle) ?? text(user.name),
      email: text(user.email),
    };
  }

  /**
   * Every team of the signed-in user. `/api/session/state` lists only some of them (one of two on
   * a real account, 2026-12-06); `/api/user/state` has them all, as figma.com's team switcher.
   */
  async teams(credentials: FigmaWebCredentials): Promise<{ id: string; name: string }[]> {
    const body = await this.get(credentials, "/api/user/state");
    return list(body, ["teams"])
      .map((team) => ({ id: text(team.id), name: text(team.name) }))
      .filter((team): team is { id: string; name: string } => Boolean(team.id && team.name));
  }

  /**
   * A team's folders (the API's "folders"; the old REST API called them projects) and the team's
   * name if it says. Every folder of the team comes back at once; `parentId` is the folder it sits
   * in (null at the top).
   */
  async teamProjects(
    credentials: FigmaWebCredentials,
    teamId: string,
  ): Promise<{
    teamName: string | null;
    projects: { id: string; name: string; parentId: string | null }[];
  }> {
    const body = await this.get(credentials, `/api/teams/${encodeURIComponent(teamId)}/folders`);
    const rows = list(body, ["folder_rows", "folders", "projects"]);
    const projects = rows
      .map((row) => ({
        id: text(row.id),
        name: text(row.name) ?? text(row.path),
        parentId: text(row.parent_folder_id),
      }))
      .filter((row): row is { id: string; name: string; parentId: string | null } =>
        Boolean(row.id && row.name),
      );
    if (rows.length > 0 && projects.length === 0)
      throw new FigmaError("figma_error", "Figma listed this team in a way JAgentDesk can't read.");
    const meta = record(record(body)?.meta);
    return { teamName: text(record(meta?.team)?.name) ?? text(meta?.team_name), projects };
  }

  /** A folder's files, newest first, and the team the folder belongs to (for its sub-folders). */
  async projectFiles(
    credentials: FigmaWebCredentials,
    projectId: string,
  ): Promise<{
    teamId: string | null;
    files: {
      key: string;
      name: string;
      lastModified_ms: number | null;
      thumbnailUrl: string | null;
    }[];
  }> {
    const body = await this.get(
      credentials,
      `/api/folders/${encodeURIComponent(projectId)}/paginated_files?sort_column=touched_at&sort_order=desc&page_size=100`,
    );
    const folder = record(record(record(body)?.meta)?.folder);
    const files = list(body, ["files"])
      .map((file) => {
        const touched = text(file.touched_at) ?? text(file.updated_at);
        return {
          key: text(file.key) ?? "",
          name: text(file.name) ?? "",
          lastModified_ms: touched ? Date.parse(touched) || null : null,
          thumbnailUrl: text(file.thumbnail_url),
        };
      })
      .filter((file) => file.key && file.name);
    return { teamId: text(folder?.team_id), files };
  }

  /** The file's name and a change marker (Figma's `touched_at`/`version`), when Figma says. */
  async fileMeta(
    credentials: FigmaWebCredentials,
    fileKey: string,
  ): Promise<{ name: string | null; version: string | null }> {
    const body = await this.get(credentials, `/api/file_metadata/${encodeURIComponent(fileKey)}`);
    const meta = record(record(body)?.meta) ?? record(body) ?? {};
    const file = record(meta.file) ?? meta;
    return {
      name: text(file.name),
      version: text(file.version) ?? text(file.checkpoint_created_at) ?? text(file.touched_at),
    };
  }

  async comments(credentials: FigmaWebCredentials, fileKey: string): Promise<FigmaWebComment[]> {
    const key = encodeURIComponent(fileKey);
    const body = await this.get(
      credentials,
      `/api/file/${key}/comments?file_id=${key}&include_resolved=true`,
    );
    return list(body, ["comments"])
      .map((comment) => comment as unknown as FigmaWebComment)
      .filter((comment) => Boolean(text(comment.id)));
  }
}
