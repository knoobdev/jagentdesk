import http from "node:http";
import type { AddressInfo } from "node:net";

// A local Figma for tests (spec A48.3): the REST endpoints the FigCraft built-in reads, with a
// neutral fixture file, and Figma's Remote MCP (`use_figma`) as a JSON-RPC endpoint that records
// every Plugin API script. Never the real Figma API and never a real account.

export const FAKE_TOKEN = "fake-personal-token";
export const FAKE_TEAM_ID = "1234567";
export const FAKE_PROJECT_ID = "777";
export const FAKE_FILE_KEY = "FileKeySample01";
/** A file too large for one request: only page by page, and one page only frame by frame. */
export const FAKE_LARGE_FILE_KEY = "LargeFileKey02";
/** Figma's body for a response that would be too big (HTTP 400). */
export const TOO_LARGE = {
  status: 400,
  err: "Request too large. If applicable, filter by query params.",
};

interface FakeNode {
  id: string;
  name: string;
  type: string;
  children?: FakeNode[];
  [key: string]: unknown;
}

const rgb = (r: number, g: number, b: number) => ({
  type: "SOLID",
  color: { r: r / 255, g: g / 255, b: b / 255, a: 1 },
});
const PALETTE = [rgb(79, 70, 229), rgb(13, 148, 136), rgb(234, 88, 12), rgb(219, 39, 119)];

/** A neutral app screen: header bar, title, two cards and a button. 6 nodes. */
function screenFrame(id: string, name: string, x: number, accent: number): FakeNode {
  const box = (dx: number, dy: number, width: number, height: number) => ({
    absoluteBoundingBox: { x: x + dx, y: dy, width, height },
  });
  const color = PALETTE[accent % PALETTE.length];
  return {
    id,
    name,
    type: "FRAME",
    ...box(0, 0, 375, 812),
    fills: [rgb(248, 250, 252)],
    children: [
      { id: `${id}a`, name: "Header", type: "RECTANGLE", ...box(0, 0, 375, 96), fills: [color] },
      {
        id: `${id}b`,
        name: "Title",
        type: "TEXT",
        characters: name,
        ...box(24, 120, 280, 36),
        style: { fontFamily: "Inter", fontSize: 28, fontWeight: 700 },
        fills: [rgb(15, 23, 42)],
      },
      {
        id: `${id}c`,
        name: "Card",
        type: "RECTANGLE",
        cornerRadius: 16,
        ...box(24, 184, 327, 180),
        fills: [rgb(255, 255, 255)],
        strokes: [rgb(226, 232, 240)],
        strokeWeight: 1,
      },
      {
        id: `${id}d`,
        name: "Card",
        type: "RECTANGLE",
        cornerRadius: 16,
        ...box(24, 388, 327, 180),
        fills: [rgb(241, 245, 249)],
      },
      {
        id: `${id}e`,
        name: "Button",
        type: "RECTANGLE",
        cornerRadius: 12,
        ...box(24, 716, 327, 52),
        fills: [color],
      },
    ],
  };
}

function page(id: string, name: string, children: FakeNode[]): FakeNode {
  return {
    id,
    name,
    type: "CANVAS",
    backgroundColor: { r: 0.96, g: 0.96, b: 0.96, a: 1 },
    children,
  };
}

/**
 * "Large sample board": `Cover` (1 screen), `Screens` (10 screens — too large as one page, fine
 * as frames), `Flows` (3 screens) and, with `unloadablePage`, `Archive` (one frame with more
 * nodes than one request may carry: that page fails, the others open).
 */
export function largeFile(version: string, unloadablePage: boolean) {
  const screens = (prefix: string, names: string[]) =>
    names.map((name, index) => screenFrame(`${prefix}:${index + 1}`, name, index * 455, index));
  const pages = [
    page("10:0", "Cover", screens("11", ["Welcome"])),
    page(
      "20:0",
      "Screens",
      screens("21", [
        "Sign in",
        "Home",
        "Search",
        "Results",
        "Details",
        "Cart",
        "Checkout",
        "Receipt",
        "Profile",
        "Settings",
      ]),
    ),
    page("30:0", "Flows", screens("31", ["Step one", "Step two", "Step three"])),
  ];
  if (unloadablePage) {
    const crowded = screenFrame("41:1", "Everything", 0, 0);
    crowded.children = Array.from({ length: 60 }, (_, index) => ({
      id: `41:1n${index}`,
      name: `Dot ${index}`,
      type: "RECTANGLE",
      absoluteBoundingBox: {
        x: (index % 10) * 36,
        y: 120 + Math.floor(index / 10) * 36,
        width: 24,
        height: 24,
      },
      fills: [PALETTE[index % PALETTE.length]],
    }));
    pages.push(page("40:0", "Archive", [crowded]));
  }
  return {
    name: "Large sample board",
    lastModified: "2026-11-01T00:00:00Z",
    version,
    schemaVersion: 0,
    document: { id: "0:0", name: "Document", type: "DOCUMENT", children: pages },
    components: {},
    componentSets: {},
    styles: {},
  };
}

function countNodes(node: FakeNode): number {
  return 1 + (node.children ?? []).reduce((sum, child) => sum + countNodes(child), 0);
}

function findNode(node: FakeNode, id: string): FakeNode | null {
  if (node.id === id) return node;
  for (const child of node.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

/** `depth` levels of children kept below `node` (Figma's `depth` query parameter). */
function cut(node: FakeNode, depth: number | null): FakeNode {
  if (depth === null || !node.children) return node;
  if (depth <= 0) {
    const { children: _children, ...rest } = node;
    return rest as FakeNode;
  }
  return { ...node, children: node.children.map((child) => cut(child, depth - 1)) };
}

export interface FakeFigmaOptions {
  /** Most nodes one response may carry before the fake answers "Request too large" (40). */
  maxNodesPerRequest?: number;
  /** Adds the large file's `Archive` page, which cannot be loaded at all. */
  unloadablePage?: boolean;
  /** Holds each `/nodes` answer this long, so the harness can see page-by-page progress. */
  nodesDelayMs?: number;
}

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
export async function startFakeFigma(port = 0, options: FakeFigmaOptions = {}): Promise<FakeFigma> {
  const maxNodes = options.maxNodesPerRequest ?? 40;
  const fileFor = (key: string): FakeNode & { document: FakeNode } => {
    const file =
      key === FAKE_FILE_KEY
        ? sampleFile(state.version)
        : largeFile(state.version, options.unloadablePage === true);
    return file as unknown as FakeNode & { document: FakeNode };
  };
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
            {
              key: FAKE_LARGE_FILE_KEY,
              name: "Large sample board",
              last_modified: "2026-11-01T00:00:00Z",
            },
          ],
        });
      const fileMatch = /^\/v1\/files\/([A-Za-z0-9]+)(\/nodes|\/images)?$/.exec(url.pathname);
      const fileKey = fileMatch?.[1];
      if (fileKey === FAKE_FILE_KEY || fileKey === FAKE_LARGE_FILE_KEY) {
        const file = fileFor(fileKey);
        const depthParam = url.searchParams.get("depth");
        const depth = depthParam === null ? null : Number(depthParam);
        if (fileMatch?.[2] === "/images") return json(res, 200, { meta: { images: {} } });
        if (fileMatch?.[2] === "/nodes") {
          const reply = (status: number, payload: unknown) =>
            options.nodesDelayMs
              ? void setTimeout(() => json(res, status, payload), options.nodesDelayMs)
              : json(res, status, payload);
          const ids = (url.searchParams.get("ids") ?? "").split(",").filter(Boolean);
          const found = ids.map((id) => [id, findNode(file.document, id)] as const);
          const nodes = found.map(([id, node]) => [id, node ? cut(node, depth) : null] as const);
          const size = nodes.reduce((sum, [, node]) => sum + (node ? countNodes(node) : 0), 0);
          if (size > maxNodes) return reply(400, TOO_LARGE);
          return reply(200, {
            name: file.name,
            lastModified: file.lastModified,
            version: file.version,
            nodes: Object.fromEntries(
              nodes.map(([id, node]) => [
                id,
                node
                  ? {
                      document: node,
                      components: {},
                      componentSets: {},
                      styles: {},
                      schemaVersion: 0,
                    }
                  : null,
              ]),
            ),
          });
        }
        // Like Figma with a big file: the whole file in one response is refused.
        if (depth === null) return json(res, 400, TOO_LARGE);
        return json(res, 200, { ...file, document: cut(file.document, depth) });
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
