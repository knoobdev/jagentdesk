import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { OpenCodeEvent } from "@opencode/client";
import type { V2Harness } from "./v2-harness.js";

/**
 * Serves one `V2Harness` session over OpenCode 2.x's HTTP API, so the real `@opencode/client` and
 * the daemon's shared-server connection run against it. Only the routes a session open, reopen,
 * history read and idle check use are served; any other route answers 404 and is recorded in
 * `unserved`.
 */
export interface V2HttpServer {
  url: string;
  /** Routes the daemon reached that this server does not serve. */
  unserved: string[];
  /** Open `/api/event` streams. */
  eventStreams(): number;
  /** Ends every open event stream, as an OpenCode server that drops its SSE connections does. */
  dropEventStreams(): void;
  close(): Promise<void>;
}

export async function startV2HttpServer(harness: V2Harness): Promise<V2HttpServer> {
  const unserved: string[] = [];
  const streams = new Set<ServerResponse>();
  const server = createServer((request, response) => {
    void handle(request, response).catch((error: unknown) => {
      if (!response.headersSent) response.writeHead(500, { "content-type": "application/json" });
      response.end(JSON.stringify({ message: String(error) }));
    });
  });

  function json(response: ServerResponse, body: unknown) {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
  }
  /** Routes the client unwraps from `{ data }`. */
  function data(response: ServerResponse, body: unknown) {
    json(response, { data: body });
  }
  function empty(response: ServerResponse) {
    response.writeHead(204);
    response.end();
  }
  async function readBody(request: IncomingMessage): Promise<unknown> {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const text = Buffer.concat(chunks).toString("utf8");
    return text ? JSON.parse(text) : undefined;
  }
  function openEventStream(request: IncomingMessage, response: ServerResponse) {
    response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    streams.add(response);
    const send = (event: OpenCodeEvent) => response.write(`data: ${JSON.stringify(event)}\n\n`);
    send({ id: "connected", created: 1, type: "server.connected", data: {} } as OpenCodeEvent);
    request.on("close", () => streams.delete(response));
  }

  interface RouteContext {
    request: IncomingMessage;
    response: ServerResponse;
    url: URL;
    sessionID: string;
  }
  const api = harness.api;
  const routes = new Map<string, (context: RouteContext) => Promise<void> | void>([
    [
      "GET /api/info",
      ({ response }) =>
        json(response, { version: "2.0.29", pid: 1, urls: [], paths: { tmp: "/tmp" } }),
    ],
    ["GET /api/event", ({ request, response }) => openEventStream(request, response)],
    ["GET /api/plugin", async ({ response }) => json(response, await api.plugin.list())],
    ["GET /api/agent", async ({ response }) => json(response, await api.agent.list())],
    ["GET /api/shell", async ({ response }) => json(response, await api.shell.list())],
    ["GET /api/mcp", async ({ response }) => json(response, await api.mcp.list())],
    ["GET /api/session", async ({ response }) => json(response, await api.session.list())],
    ["GET /api/session/active", async ({ response }) => data(response, await api.session.active())],
    ["GET /api/session/:id", async ({ response }) => data(response, await api.session.get())],
    [
      "GET /api/session/:id/message",
      async ({ response, url, sessionID }) => {
        const limit = url.searchParams.get("limit");
        const order = url.searchParams.get("order");
        const cursor = url.searchParams.get("cursor");
        const type = url.searchParams.get("type");
        json(
          response,
          await api.message.list({
            sessionID,
            ...(limit ? { limit: Number(limit) } : {}),
            ...(order ? { order: order as "asc" | "desc" } : {}),
            ...(cursor ? { cursor } : {}),
            ...(type ? { type: type as never } : {}),
          }),
        );
      },
    ],
    ["GET /api/session/:id/inbox", ({ response }) => data(response, [])],
    ["GET /api/session/:id/form", ({ response }) => data(response, [])],
    ["GET /api/session/:id/permission", ({ response }) => data(response, [])],
    ["GET /api/session/:id/context", ({ response }) => data(response, [])],
    [
      "POST /api/session/:id/model",
      async ({ request, response, sessionID }) => {
        const body = (await readBody(request)) as { model: never };
        await api.session.switchModel({ sessionID, model: body.model });
        empty(response);
      },
    ],
    [
      "POST /api/session/:id/agent",
      async ({ request, response, sessionID }) => {
        const body = (await readBody(request)) as { agent: string };
        await api.session.switchAgent({ sessionID, agent: body.agent });
        empty(response);
      },
    ],
    ["PUT /api/session/:id/environment", ({ request, response }) => drain(request, response)],
    [
      "GET /api/experimental/session/:id/instructions/entries",
      ({ response }) => data(response, []),
    ],
    [
      "PUT /api/experimental/session/:id/instructions/entries/:key",
      ({ request, response }) => drain(request, response),
    ],
    [
      "DELETE /api/experimental/session/:id/instructions/entries/:key",
      ({ request, response }) => drain(request, response),
    ],
  ]);
  async function drain(request: IncomingMessage, response: ServerResponse) {
    await readBody(request);
    empty(response);
  }
  /** The route pattern and session of a request path. */
  function match(method: string, parts: string[]): { pattern: string; sessionID: string } {
    const pattern = [...parts];
    const sessionIndex = parts[1] === "experimental" ? 3 : 2;
    const sessionID = parts[sessionIndex - 1] === "session" ? (parts[sessionIndex] ?? "") : "";
    if (sessionID && sessionID !== "active") pattern[sessionIndex] = ":id";
    if (pattern[5] === "entries" && pattern[6]) pattern[6] = ":key";
    return { pattern: `${method} /${pattern.join("/")}`, sessionID };
  }

  async function handle(request: IncomingMessage, response: ServerResponse) {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    const { pattern, sessionID } = match(request.method ?? "GET", parts);
    const route = routes.get(pattern);
    if (route) {
      await route({ request, response, url, sessionID });
      return;
    }
    unserved.push(pattern);
    response.writeHead(404, { "content-type": "application/json" });
    response.end(JSON.stringify({ message: `Not served: ${pattern}` }));
  }

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    unserved,
    eventStreams: () => streams.size,
    dropEventStreams() {
      for (const stream of streams) stream.destroy();
      streams.clear();
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        for (const stream of streams) stream.destroy();
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        });
        server.closeAllConnections();
      }),
  };
}
