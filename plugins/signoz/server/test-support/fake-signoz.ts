import http from "node:http";
import type { AddressInfo } from "node:net";

// A minimal SigNoz for tests: opaque session pairs with rotation (like v0.152's tokenizer),
// service-account API keys, `/api/v2/users/me`, and a v5 query_range that serves one trace.
// Shapes copy the live v0.152.0 responses recorded in docs/signoz.md.

export interface FakeSignozOptions {
  /** Managed role name of the session user, e.g. `signoz-viewer`. */
  userRole?: string;
  apiKeys?: Record<string, string>;
  rotationIntervalMs?: number;
}

interface Session {
  access: string;
  refresh: string;
  rotatedAt: number;
  revoked: boolean;
}

export interface FakeSignoz {
  url: string;
  calls: { method: string; path: string }[];
  issueSession(): { accessToken: string; refreshToken: string; expiresIn: number };
  /** Ages every session past its rotation interval. */
  expireAccessTokens(): void;
  revokeAll(): void;
  rotations(): number;
  close(): Promise<void>;
}

let counter = 0;
const token = (prefix: string) => `${prefix}-${++counter}-${Math.random().toString(36).slice(2)}`;

export const FAKE_TRACE_ID = "4bf92f3577b34da6a3ce929d0e0e4736";

function traceRows() {
  const base = Date.parse("2026-11-29T00:00:00.000Z");
  const span = (
    id: string,
    parent: string,
    service: string,
    name: string,
    offset: number,
    duration: number,
    error = false,
  ) => ({
    data: {
      trace_id: FAKE_TRACE_ID,
      span_id: id,
      parent_span_id: parent,
      name,
      kind: 2,
      kind_string: "Server",
      timestamp: new Date(base + offset).toISOString(),
      duration_nano: duration * 1_000_000,
      has_error: error,
      status_code: error ? 2 : 1,
      status_code_string: error ? "Error" : "Ok",
      status_message: error ? "card declined" : "",
      attributes: { "http.route": "/pay" },
      resource: { "service.name": service },
      events: error
        ? [
            {
              name: "exception",
              timeUnixNano: (base + offset + 1) * 1_000_000,
              attributes: { "exception.type": "PaymentDeclinedError" },
            },
          ]
        : [],
    },
  });
  return [
    span("a1", "", "frontend", "GET /checkout", 0, 300),
    span("b1", "a1", "checkout", "PlaceOrder", 5, 280, true),
    span("c1", "b1", "payments", "ChargeCard", 20, 200, true),
    span("c2", "b1", "checkout", "SELECT orders", 10, 5),
  ];
}

export async function startFakeSignoz(options: FakeSignozOptions = {}): Promise<FakeSignoz> {
  const sessions: Session[] = [];
  const calls: { method: string; path: string }[] = [];
  const interval = options.rotationIntervalMs ?? 30 * 60_000;
  let rotationCount = 0;
  const send = (res: http.ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const unauthenticated = (res: http.ServerResponse, message = "unauthenticated") =>
    send(res, 401, {
      status: "error",
      error: { type: "unauthenticated", code: "unauthenticated", message, errors: [] },
    });
  const bearer = (req: http.IncomingMessage) =>
    /^Bearer (.+)$/u.exec(req.headers.authorization ?? "")?.[1] ?? null;
  const validSession = (req: http.IncomingMessage) => {
    const access = bearer(req);
    const session = sessions.find((entry) => entry.access === access && !entry.revoked);
    if (!session) return null;
    if (Date.now() - session.rotatedAt > interval) return null;
    return session;
  };
  const apiKeyRole = (req: http.IncomingMessage) => {
    const key = req.headers["signoz-api-key"];
    return typeof key === "string" ? (options.apiKeys?.[key] ?? null) : null;
  };

  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    // oxlint-disable-next-line complexity
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://fake");
      calls.push({ method: req.method ?? "GET", path: url.pathname });
      const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      if (url.pathname === "/api/v1/version")
        return send(res, 200, { version: "v0.152.0", ee: "Y", setupCompleted: true });
      if (url.pathname === "/api/v2/sessions/rotate") {
        const access = bearer(req);
        const session = sessions.find((entry) => entry.access === access && !entry.revoked);
        if (!session || session.refresh !== body.refreshToken)
          return unauthenticated(res, "invalid token pair");
        rotationCount += 1;
        session.access = token("at");
        session.refresh = token("rt");
        session.rotatedAt = Date.now();
        return send(res, 200, {
          status: "success",
          data: {
            tokenType: "bearer",
            accessToken: session.access,
            refreshToken: session.refresh,
            expiresIn: Math.round(interval / 1000),
          },
        });
      }
      if (url.pathname === "/api/v2/sessions" && req.method === "DELETE") {
        const session = validSession(req);
        if (session) session.revoked = true;
        res.writeHead(204).end();
        return;
      }
      const keyRole = apiKeyRole(req);
      const session = keyRole ? null : validSession(req);
      if (!keyRole && !session) return unauthenticated(res);
      if (url.pathname === "/api/v2/users/me") {
        if (!session)
          return send(res, 404, {
            status: "error",
            error: { code: "user_not_found", message: "user does not exist" },
          });
        return send(res, 200, {
          status: "success",
          data: {
            email: "viewer@fake.test",
            userRoles: [{ role: { name: options.userRole ?? "signoz-viewer" } }],
          },
        });
      }
      if (url.pathname === "/api/v1/service_accounts/me") {
        if (!keyRole) return unauthenticated(res);
        return send(res, 200, {
          status: "success",
          data: { name: "ci-readonly", serviceAccountRoles: [{ role: { name: keyRole } }] },
        });
      }
      if (url.pathname === "/api/v5/query_range") {
        const rows = body.requestType === "raw" ? traceRows() : [];
        return send(res, 200, {
          status: "success",
          data: { type: body.requestType, meta: {}, data: { results: [{ queryName: "A", rows }] } },
        });
      }
      if (url.pathname === "/api/v1/alerts") return send(res, 200, { status: "success", data: [] });
      return send(res, 404, {
        status: "error",
        error: { code: "not_found", message: `no route ${url.pathname}` },
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    calls,
    issueSession() {
      const session: Session = {
        access: token("at"),
        refresh: token("rt"),
        rotatedAt: Date.now(),
        revoked: false,
      };
      sessions.push(session);
      return {
        accessToken: session.access,
        refreshToken: session.refresh,
        expiresIn: Math.round(interval / 1000),
      };
    },
    expireAccessTokens() {
      for (const session of sessions) session.rotatedAt = Date.now() - interval - 1000;
    },
    revokeAll() {
      for (const session of sessions) session.revoked = true;
    },
    rotations: () => rotationCount,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
