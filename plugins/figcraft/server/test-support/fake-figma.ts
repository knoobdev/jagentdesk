import http from "node:http";
import type { AddressInfo } from "node:net";

// A local Figma for tests (spec A48.3): the REST endpoints the FigCraft built-in reads, with a
// neutral fixture file, and Figma's Remote MCP (`use_figma`) as a JSON-RPC endpoint that records
// every Plugin API script. Never the real Figma API and never a real account.

export const FAKE_TOKEN = "fake-personal-token";
export const FAKE_TEAM_ID = "1234567";
export const FAKE_PROJECT_ID = "777";
export const FAKE_FILE_KEY = "FileKeySample01";

export function sampleFile(version: string) {
  return {
    name: "Sample board",
    lastModified: "2026-11-01T00:00:00Z",
    version,
    schemaVersion: 0,
    document: {
      id: "0:0",
      name: "Document",
      type: "DOCUMENT",
      children: [
        {
          id: "0:1",
          name: "Page one",
          type: "CANVAS",
          backgroundColor: { r: 0.95, g: 0.95, b: 0.95, a: 1 },
          children: [
            {
              id: "1:2",
              name: "Card",
              type: "FRAME",
              absoluteBoundingBox: { x: 0, y: 0, width: 240, height: 140 },
              fills: [{ type: "SOLID", color: { r: 1, g: 1, b: 1, a: 1 } }],
              children: [
                {
                  id: "1:3",
                  name: "Title",
                  type: "TEXT",
                  characters: "Hello",
                  absoluteBoundingBox: { x: 16, y: 16, width: 120, height: 24 },
                  style: { fontFamily: "Inter", fontSize: 16, fontWeight: 400 },
                  fills: [{ type: "SOLID", color: { r: 0, g: 0, b: 0, a: 1 } }],
                },
                {
                  id: "1:4",
                  name: "Badge",
                  type: "RECTANGLE",
                  absoluteBoundingBox: { x: 16, y: 60, width: 60, height: 30 },
                  fills: [{ type: "SOLID", color: { r: 0.2, g: 0.4, b: 0.9, a: 1 } }],
                },
              ],
            },
          ],
        },
        {
          id: "0:2",
          name: "Page two",
          type: "CANVAS",
          children: [
            {
              id: "2:1",
              name: "Empty frame",
              type: "FRAME",
              absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 100 },
              fills: [{ type: "SOLID", color: { r: 0.9, g: 0.9, b: 0.9, a: 1 } }],
              children: [],
            },
          ],
        },
      ],
    },
    components: {},
    styles: {},
  };
}

export interface McpCall {
  fileKey: string;
  code: string;
  description: string;
}

export interface FakeFigma {
  url: string;
  mcpUrl: string;
  version: string;
  setVersion(version: string): void;
  restCalls: string[];
  mcpCalls: McpCall[];
  comments: { id: string; message: string }[];
  /** Fail the next `use_figma` with this text. */
  failNextUse(text: string): void;
  close(): Promise<void>;
}

function authorized(req: http.IncomingMessage): boolean {
  return req.headers["x-figma-token"] === FAKE_TOKEN;
}

/** `port` 0 picks a free port; the live proof harness passes a fixed one. */
export async function startFakeFigma(port = 0): Promise<FakeFigma> {
  const state = {
    version: "100",
    restCalls: [] as string[],
    mcpCalls: [] as McpCall[],
    comments: [] as { id: string; message: string }[],
    failNext: null as string | null,
    nextNode: 50,
  };
  const json = (res: http.ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    let body = "";
    req.on("data", (chunk: Buffer) => (body += chunk.toString()));
    req.on("end", () => {
      if (url.pathname === "/mcp") {
        handleMcp(
          JSON.parse(body) as {
            id: number;
            method: string;
            params: { name?: string; arguments?: McpCall };
          },
        );
        return;
      }
      state.restCalls.push(`${req.method} ${url.pathname}${url.search}`);
      if (!authorized(req)) return json(res, 403, { status: 403, err: "Invalid token" });
      if (url.pathname === "/v1/me")
        return json(res, 200, {
          id: "9001",
          handle: "Sample User",
          email: "sample.user@test.invalid",
        });
      if (url.pathname === `/v1/teams/${FAKE_TEAM_ID}/projects`)
        return json(res, 200, {
          name: "Sample team",
          projects: [{ id: FAKE_PROJECT_ID, name: "Sample project" }],
        });
      if (url.pathname === `/v1/projects/${FAKE_PROJECT_ID}/files`)
        return json(res, 200, {
          files: [
            { key: FAKE_FILE_KEY, name: "Sample board", last_modified: "2026-11-01T00:00:00Z" },
          ],
        });
      if (url.pathname === `/v1/files/${FAKE_FILE_KEY}`) {
        const file = sampleFile(state.version);
        if (url.searchParams.get("depth") === "1")
          file.document.children = file.document.children.map((page) => ({
            ...page,
            children: [],
          }));
        return json(res, 200, file);
      }
      if (url.pathname === `/v1/files/${FAKE_FILE_KEY}/comments`) {
        if (req.method === "POST") {
          const parsed = JSON.parse(body) as { message: string };
          const comment = { id: `c${state.comments.length + 1}`, message: parsed.message };
          state.comments.push(comment);
          return json(res, 200, {
            ...comment,
            user: { handle: "Sample User" },
            created_at: "2026-11-02T00:00:00Z",
          });
        }
        return json(res, 200, {
          comments: state.comments.map((comment) => ({
            ...comment,
            user: { handle: "Sample User" },
            created_at: "2026-11-02T00:00:00Z",
          })),
        });
      }
      return json(res, 404, { status: 404, err: "Not found" });
    });

    function handleMcp(message: {
      id: number;
      method: string;
      params: { name?: string; arguments?: McpCall };
    }) {
      if (message.method === "tools/list")
        return json(res, 200, {
          jsonrpc: "2.0",
          id: message.id,
          result: {
            tools: [
              {
                name: "use_figma",
                inputSchema: {
                  type: "object",
                  properties: { fileKey: {}, code: {}, description: {}, skillNames: {} },
                },
              },
            ],
          },
        });
      if (message.method === "tools/call" && message.params.name === "use_figma") {
        const args = message.params.arguments as McpCall;
        if (state.failNext) {
          const text = state.failNext;
          state.failNext = null;
          return json(res, 200, {
            jsonrpc: "2.0",
            id: message.id,
            result: { isError: true, content: [{ type: "text", text }] },
          });
        }
        state.mcpCalls.push({
          fileKey: args.fileKey,
          code: args.code,
          description: args.description,
        });
        const created: Record<string, string> = {};
        for (const match of args.code.matchAll(/made\["(\d+)"\] = n;/g))
          created[match[1]] = `9:${state.nextNode++}`;
        state.version = String(Number(state.version) + 1);
        return json(res, 200, {
          jsonrpc: "2.0",
          id: message.id,
          result: { content: [{ type: "text", text: JSON.stringify({ created }) }] },
        });
      }
      return json(res, 200, {
        jsonrpc: "2.0",
        id: message.id,
        error: { code: -32601, message: "unknown" },
      });
    }
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url,
    mcpUrl: `${url}/mcp`,
    get version() {
      return state.version;
    },
    setVersion: (version) => {
      state.version = version;
    },
    restCalls: state.restCalls,
    mcpCalls: state.mcpCalls,
    comments: state.comments,
    failNextUse: (text) => {
      state.failNext = text;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
