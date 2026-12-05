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
  close(): Promise<void>;
}

export async function startFakeFigmaWeb(input: {
  cookie: { name: string; value: string };
  files: Record<string, string>;
  port?: number;
}): Promise<FakeFigmaWeb> {
  const files = new Map(Object.entries(input.files));
  const versions = new Map<string, string>();
  const requests: string[] = [];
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
    if (comments)
      return json(res, 200, {
        meta: [
          {
            id: "c1",
            message: "Looks good",
            user: { handle: FAKE_WEB_USER.handle },
            client_meta: { node_id: "1:2" },
            created_at: "2026-11-02T00:00:00Z",
            resolved_at: null,
          },
        ],
      });
    return json(res, 404, { status: 404, error: true });
  });
  await new Promise<void>((resolve) => server.listen(input.port ?? 0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    files,
    setVersion: (fileKey, version) => versions.set(fileKey, version),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
