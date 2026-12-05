import http from "node:http";
import type { AddressInfo } from "node:net";

// A local stand-in for the figma.com web endpoints the FigCraft built-in calls with a signed-in
// session (ADR-0089, figma/web-api.ts): session state, user state (every team: session state lists
// only one, as figma.com does), a team's folders (sub-folders by `parent_folder_id`), a folder's
// files, file metadata and comments. Shapes follow what figma.com's own web app received
// (2026-12-06, keys only). It checks the session cookie the fake multiplayer server uses. Neutral
// fixture: never figma.com, never a real cookie.

export const FAKE_WEB_USER = {
  id: "9001",
  handle: "Sample User",
  email: "sample.user@test.invalid",
};
export const FAKE_WEB_TEAM = { id: "1234567", name: "Sample team" };
export const FAKE_WEB_PROJECT = { id: "777", name: "Sample project" };
/** A second team: only `/api/user/state` lists it. */
export const FAKE_WEB_TEAM_2 = { id: "7654321", name: "Second team" };
/** A sub-folder of the sample project. */
export const FAKE_WEB_SUBFOLDER = { id: "778", name: "Sub folder" };

export interface FakeFigmaWeb {
  url: string;
  requests: string[];
  /** Files listed in the sample project: key → name. */
  files: Map<string, string>;
  setVersion(fileKey: string, version: string): void;
  /** The file's comments as the comments endpoint returns them (tests may change them). */
  comments: Record<string, unknown>[];
  /** Comment writes received: method, path and JSON body (spec A48.e1). */
  writes: { method: string; path: string; body: Record<string, unknown> }[];
  close(): Promise<void>;
}

/** Two threads on two pages, a reply and a resolved one (neutral text, made-up people). */
export function fakeComments(): Record<string, unknown>[] {
  return [
    {
      id: "c1",
      message: "Looks good",
      user: { handle: FAKE_WEB_USER.handle },
      client_meta: { node_id: "1:2", node_offset: { x: 20, y: 20 } },
      created_at: "2026-11-02T00:00:00Z",
      resolved_at: null,
      parent_id: null,
      order_id: 1,
    },
    {
      id: "c2",
      message: "Can the badge be bigger?",
      user: { handle: "Ada Lovelace" },
      client_meta: { node_id: "1:2", node_offset: { x: 10, y: 10 } },
      created_at: "2026-11-02T01:00:00Z",
      resolved_at: null,
      parent_id: "c1",
      order_id: null,
    },
    {
      id: "c3",
      message: "Spacing fixed",
      user: { handle: "Ben Okafor" },
      client_meta: { x: 40, y: 60, page_id: "0:2" },
      created_at: "2026-11-03T00:00:00Z",
      resolved_at: "2026-11-04T00:00:00Z",
      parent_id: null,
      order_id: 2,
    },
  ];
}

export async function startFakeFigmaWeb(input: {
  cookie: { name: string; value: string };
  files: Record<string, string>;
  port?: number;
}): Promise<FakeFigmaWeb> {
  const files = new Map(Object.entries(input.files));
  const versions = new Map<string, string>();
  const requests: string[] = [];
  const state = { comments: fakeComments(), writes: [] as FakeFigmaWeb["writes"] };
  const json = (res: http.ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    requests.push(`${req.method} ${url.pathname}`);
    const cookie = req.headers.cookie ?? "";
    if (!cookie.split(/;\s*/).includes(`${input.cookie.name}=${input.cookie.value}`))
      return json(res, 401, { status: 401, error: true, message: "Unauthorized" });
    if (url.pathname === "/api/session/state")
      return json(res, 200, { meta: { users: [FAKE_WEB_USER], teams: [FAKE_WEB_TEAM] } });
    if (url.pathname === "/api/user/state")
      return json(res, 200, { meta: { teams: [FAKE_WEB_TEAM, FAKE_WEB_TEAM_2] } });
    if (url.pathname === `/api/teams/${FAKE_WEB_TEAM.id}/folders`) {
      const project = { ...FAKE_WEB_PROJECT, team_id: FAKE_WEB_TEAM.id, parent_folder_id: null };
      const sub = {
        ...FAKE_WEB_SUBFOLDER,
        team_id: FAKE_WEB_TEAM.id,
        parent_folder_id: FAKE_WEB_PROJECT.id,
      };
      return json(res, 200, {
        meta: {
          folders: { [project.id]: project, [sub.id]: sub },
          folder_rows: [project, sub],
        },
      });
    }
    if (url.pathname === `/api/teams/${FAKE_WEB_TEAM_2.id}/folders`)
      return json(res, 200, { meta: { folders: {}, folder_rows: [] } });
    if (url.pathname === `/api/folders/${FAKE_WEB_SUBFOLDER.id}/paginated_files`)
      return json(res, 200, {
        meta: {
          folder: {
            ...FAKE_WEB_SUBFOLDER,
            team_id: FAKE_WEB_TEAM.id,
            parent_folder_id: FAKE_WEB_PROJECT.id,
          },
          files: [],
        },
      });
    if (url.pathname === `/api/folders/${FAKE_WEB_PROJECT.id}/paginated_files`)
      return json(res, 200, {
        meta: {
          folder: { ...FAKE_WEB_PROJECT, team_id: FAKE_WEB_TEAM.id, parent_folder_id: null },
          files: [...files].map(([key, name]) => ({
            key,
            name,
            touched_at: "2026-11-01T00:00:00Z",
            thumbnail_url: null,
          })),
        },
      });
    const meta = /^\/api\/file_metadata\/([A-Za-z0-9]+)$/.exec(url.pathname);
    if (meta) {
      const name = files.get(meta[1]);
      if (!name) return json(res, 404, { status: 404, error: true });
      return json(res, 200, { meta: { file: { name, version: versions.get(meta[1]) ?? "100" } } });
    }
    const comments = /^\/api\/file\/([A-Za-z0-9]+)\/comments$/.exec(url.pathname);
    if (comments && req.method === "GET") return json(res, 200, { meta: state.comments });
    const one = /^\/api\/file\/([A-Za-z0-9]+)\/comments(?:\/([A-Za-z0-9-]+))?$/.exec(url.pathname);
    if (one && (req.method === "POST" || req.method === "PUT")) {
      let raw = "";
      req.setEncoding("utf8");
      req.on("data", (chunk: string) => {
        raw += chunk;
      });
      req.on("end", () => {
        let body: Record<string, unknown> = {};
        try {
          body = JSON.parse(raw) as Record<string, unknown>;
        } catch {
          return json(res, 400, { status: 400, error: true });
        }
        state.writes.push({ method: req.method ?? "", path: url.pathname, body });
        if (req.method === "POST" && !one[2]) {
          const made = {
            id: `c${state.comments.length + 1}`,
            message: body.message,
            user: { handle: FAKE_WEB_USER.handle },
            client_meta: body.client_meta ?? null,
            created_at: new Date().toISOString(),
            resolved_at: null,
            parent_id: body.parent_id ?? null,
            order_id: body.parent_id ? null : state.comments.length + 1,
          };
          state.comments.push(made);
          return json(res, 200, { meta: made });
        }
        const found = state.comments.find((comment) => comment.id === one[2]);
        if (req.method !== "PUT" || !found) return json(res, 404, { status: 404, error: true });
        found.resolved_at = body.resolved_at ?? null;
        return json(res, 200, { meta: found });
      });
      return undefined;
    }
    return json(res, 404, { status: 404, error: true });
  });
  await new Promise<void>((resolve) => server.listen(input.port ?? 0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    files,
    setVersion: (fileKey, version) => versions.set(fileKey, version),
    get comments() {
      return state.comments;
    },
    set comments(value) {
      state.comments = value;
    },
    writes: state.writes,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
