import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { ServerJson } from "../registry.js";

// A local stand-in for the official MCP Registry (`/v0.1/servers`, `/versions/latest`) and the
// npm / PyPI version lookups, for spec 46.7 tests. Entries are ServerJSON as the registry serves.

export interface FakeRegistry {
  url: string;
  requests: string[];
  entries: ServerJson[];
  npm: Record<string, string>;
  pypi: Record<string, string>;
  close(): Promise<void>;
}

const OFFICIAL = "io.modelcontextprotocol.registry/official";

export async function startFakeRegistry(
  entries: ServerJson[],
  versions: { npm?: Record<string, string>; pypi?: Record<string, string> } = {},
): Promise<FakeRegistry> {
  const registry: Omit<FakeRegistry, "url" | "close"> = {
    requests: [],
    entries,
    npm: versions.npm ?? {},
    pypi: versions.pypi ?? {},
  };
  const wrap = (server: ServerJson) => ({
    server,
    _meta: {
      [OFFICIAL]: { status: "active", isLatest: true, publishedAt: "2026-11-30T00:00:00Z" },
    },
  });
  const http: Server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    registry.requests.push(`${url.pathname}${url.search}`);
    const send = (status: number, body: unknown) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };
    const latest = /^\/v0\.1\/servers\/(.+)\/versions\/latest$/u.exec(url.pathname);
    if (latest) {
      const name = decodeURIComponent(latest[1]!);
      const entry = registry.entries.find((candidate) => candidate.name === name);
      return entry ? send(200, wrap(entry)) : send(404, { title: "Not Found" });
    }
    if (url.pathname === "/v0.1/servers") {
      const search = (url.searchParams.get("search") ?? "").toLowerCase();
      const found = registry.entries.filter((entry) => entry.name.toLowerCase().includes(search));
      return send(200, { servers: found.map(wrap), metadata: { count: found.length } });
    }
    const npm = /^\/npm\/(.+)\/latest$/u.exec(url.pathname);
    if (npm) {
      const version = registry.npm[decodeURIComponent(npm[1]!)];
      return version ? send(200, { version }) : send(404, {});
    }
    const pypi = /^\/pypi\/pypi\/(.+)\/json$/u.exec(url.pathname);
    if (pypi) {
      const version = registry.pypi[decodeURIComponent(pypi[1]!)];
      return version ? send(200, { info: { version } }) : send(404, {});
    }
    send(404, {});
  });
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  return {
    ...registry,
    url,
    close: () =>
      new Promise<void>((resolve) => {
        http.closeAllConnections();
        http.close(() => resolve());
      }),
  };
}
