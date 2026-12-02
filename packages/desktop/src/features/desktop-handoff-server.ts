import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import {
  DESKTOP_HANDOFF_ROUTE,
  DesktopHandoffRequestSchema,
  removeDesktopHandoffRecord,
  writeDesktopHandoffRecord,
  type DesktopHandoffRequest,
} from "@jagentdesk/server/desktop-handoff";

export type DesktopHandoffOutcome = { ok: true } | { ok: false; message: string };

export interface DesktopHandoffServer {
  url: string;
  close(): void;
}

const MAX_BODY_BYTES = 64 * 1024;

function hasToken(header: string | undefined, token: string): boolean {
  const match = /^Bearer\s+(.+)$/i.exec(header ?? "");
  if (!match?.[1]) return false;
  const provided = Buffer.from(match[1].trim());
  const expected = Buffer.from(token);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

function reply(res: ServerResponse, status: number, body: Record<string, unknown>): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve) => {
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (chunk: string) => {
      raw += chunk;
      if (raw.length > MAX_BODY_BYTES) {
        resolve(null);
        req.destroy();
      }
    });
    req.on("end", () => resolve(raw));
    req.on("error", () => resolve(null));
  });
}

/**
 * ADR-0075 §2: while the app runs, `jagentdesk open` reaches it here instead of launching another
 * copy. Loopback only, a per-run token in an owner-only file, and the Host header must be the
 * loopback address so a web page cannot rebind a name to it.
 */
export async function startDesktopHandoffServer(input: {
  home: string;
  pid?: number;
  onRequest: (request: DesktopHandoffRequest) => Promise<DesktopHandoffOutcome>;
}): Promise<DesktopHandoffServer> {
  const token = randomBytes(24).toString("hex");
  const pid = input.pid ?? process.pid;
  let hostHeader = "";
  const server = createServer((req, res) => {
    void (async () => {
      if (req.headers.host !== hostHeader) return reply(res, 403, { message: "Forbidden" });
      if (req.method !== "POST" || req.url !== DESKTOP_HANDOFF_ROUTE) {
        return reply(res, 404, { message: "Not found" });
      }
      if (!hasToken(req.headers.authorization, token)) {
        return reply(res, 401, { message: "Unauthorized" });
      }
      const raw = await readBody(req);
      let parsed: unknown = null;
      try {
        parsed = raw === null ? null : JSON.parse(raw);
      } catch {
        parsed = null;
      }
      const request = DesktopHandoffRequestSchema.safeParse(parsed);
      if (!request.success) return reply(res, 400, { message: "Expected { kind, path | link }" });
      const outcome = await input.onRequest(request.data);
      return outcome.ok ? reply(res, 200, { ok: true }) : reply(res, 400, outcome);
    })().catch(() => {
      if (!res.headersSent) reply(res, 500, { message: "Internal error" });
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  hostHeader = `127.0.0.1:${port}`;
  const url = `http://${hostHeader}`;
  writeDesktopHandoffRecord(input.home, { pid, url, token });
  return {
    url,
    close() {
      removeDesktopHandoffRecord(input.home, pid);
      server.close();
    },
  };
}
