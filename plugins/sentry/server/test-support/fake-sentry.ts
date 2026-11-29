import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

// A local stand-in for the Sentry routes the daemon calls, with the JSON shapes Sentry 26.11.0
// returns (`/api/0/`, organizations, issues, events, OAuth device grant and refresh). Tests only.

export interface FakeToken {
  scopes: string[];
  /** OAuth tokens: issued to this client, with this refresh token. */
  clientId?: string;
  refreshToken?: string;
  expired?: boolean;
}

export interface FakeSentryState {
  tokens: Map<string, FakeToken>;
  /** Effective org scopes for the member (role ∩ token is applied by the fake). */
  roleScopes: string[];
  orgRole: string;
  /** device_code → status. */
  devices: Map<
    string,
    { status: "pending" | "approved" | "denied"; clientId: string; scopes: string[] }
  >;
  issueStatus: Map<string, string>;
  requests: { method: string; path: string; auth: string | null; body: string }[];
  deviceRoute: boolean;
}

const ISSUE = {
  id: "11",
  shortId: "WEB-JS-4",
  title: "TypeError: Cannot read properties of undefined (reading 'amount')",
  culprit: "computeCartTotal(src:cart)",
  level: "error",
  status: "unresolved",
  substatus: "new",
  priority: "high",
  isUnhandled: false,
  isBookmarked: false,
  hasSeen: false,
  type: "error",
  issueCategory: "error",
  metadata: {
    type: "TypeError",
    value: "Cannot read properties of undefined (reading 'amount')",
    filename: "src/cart.js",
    function: "computeCartTotal",
  },
  project: { id: "2", slug: "web-js", name: "web-js", platform: "node" },
  count: "3",
  userCount: 3,
  firstSeen: "2026-11-29T06:30:00.000000Z",
  lastSeen: "2026-11-29T06:40:00.000000Z",
  assignedTo: null,
  numComments: 0,
  stats: {
    "24h": [
      [1764396000, 1],
      [1764399600, 2],
    ],
  },
  permalink: "",
};

function stackFrames() {
  const list = Array.from({ length: 40 }, (_, index) => ({
    filename: `node:internal/module${index}`,
    absPath: `node:internal/module${index}`,
    module: null,
    function: `internal${index}`,
    lineNo: index + 1,
    colNo: 1,
    inApp: false,
    context: [],
    vars: null,
  }));
  list.push({
    filename: "src/cart.js",
    absPath: "/app/src/cart.js",
    module: null,
    function: "computeCartTotal",
    lineNo: 3,
    colNo: 60,
    inApp: true,
    context: [
      [1, "// In-app code that the sample errors come from."],
      [2, "export function computeCartTotal(cart) {"],
      [3, "  return cart.items.reduce((sum, item) => sum + item.price.amount * item.quantity, 0);"],
      [4, "}"],
    ] as never,
    vars: { password: "hunter2", total: "0" } as never,
  });
  return list;
}

export const LATEST_EVENT = {
  id: "e1",
  eventID: "0123456789abcdef0123456789abcdef",
  groupID: "11",
  projectSlug: "web-js",
  title: ISSUE.title,
  message: "",
  culprit: ISSUE.culprit,
  type: "error",
  platform: "node",
  dateCreated: "2026-11-29T06:40:00Z",
  dateReceived: "2026-11-29T06:40:01Z",
  release: { version: "web-js@1.4.0" },
  dist: null,
  tags: [
    { key: "environment", value: "production" },
    { key: "level", value: "error" },
    { key: "release", value: "web-js@1.4.0" },
    { key: "user", value: "email:cust1@shop.jad.test" },
  ],
  user: { id: "cust-1", email: "cust1@shop.jad.test", ip_address: "192.0.2.44" },
  contexts: {
    runtime: { name: "node", version: "v22.22.3" },
    trace: { trace_id: "a".repeat(32), span_id: "b".repeat(16) },
  },
  entries: [
    {
      type: "exception",
      data: {
        values: [
          {
            type: "TypeError",
            value: "Cannot read properties of undefined (reading 'amount')",
            module: null,
            mechanism: { type: "generic", handled: true },
            stacktrace: { frames: stackFrames() },
          },
        ],
      },
    },
    {
      type: "breadcrumbs",
      data: {
        values: [
          {
            type: "default",
            category: "cart",
            level: "debug",
            message: "computing total",
            timestamp: "2026-11-29T06:39:59.5Z",
            data: { items: 2 },
          },
          {
            type: "http",
            category: "fetch",
            level: "info",
            message: null,
            timestamp: 1764398399.1,
            data: { url: "http://10.0.0.5/api", method: "GET" },
          },
        ],
      },
    },
    {
      type: "request",
      data: {
        url: "http://shop/checkout",
        method: "POST",
        query: [["a", "1"]],
        headers: [
          ["Cookie", "sid=1"],
          ["User-Agent", "x"],
        ],
        data: { card: "4111111111111111" },
      },
    },
  ],
  sdk: { name: "sentry.javascript.node", version: "11.20.0" },
  previousEventID: null,
  nextEventID: null,
};

export interface FakeSentry {
  url: string;
  state: FakeSentryState;
  close(): Promise<void>;
}

function send(
  response: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
) {
  response
    .writeHead(status, { "Content-Type": "application/json", ...headers })
    .end(JSON.stringify(body));
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

let counter = 0;

export async function startFakeSentry(): Promise<FakeSentry> {
  const state: FakeSentryState = {
    tokens: new Map(),
    roleScopes: [
      "org:read",
      "project:read",
      "team:read",
      "member:read",
      "event:read",
      "event:write",
      "alerts:read",
    ],
    orgRole: "member",
    devices: new Map(),
    issueStatus: new Map([["11", "unresolved"]]),
    requests: [],
    deviceRoute: true,
  };
  let base = "";
  // oxlint-disable-next-line complexity
  const server: Server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const body = await readBody(request);
    const auth = request.headers.authorization ?? null;
    state.requests.push({ method: request.method ?? "GET", path: url.pathname, auth, body });
    const bearer = auth?.startsWith("Bearer ") ? auth.slice(7) : null;
    const token = bearer ? state.tokens.get(bearer) : undefined;
    const form = new URLSearchParams(body);
    if (url.pathname === "/oauth/device/code/" && request.method === "POST") {
      if (!state.deviceRoute) return send(response, 404, { detail: "Not found" });
      const device = `dev${++counter}`;
      state.devices.set(device, {
        status: "pending",
        clientId: form.get("client_id") ?? "",
        scopes: (form.get("scope") ?? "").split(" "),
      });
      return send(response, 200, {
        device_code: device,
        user_code: "ABCD-EFGH",
        verification_uri: `${base}/oauth/device/`,
        verification_uri_complete: `${base}/oauth/device/?user_code=ABCD-EFGH`,
        expires_in: 600,
        interval: 0,
      });
    }
    if (url.pathname === "/oauth/token/" && request.method === "POST") {
      const grant = form.get("grant_type");
      if (grant === "urn:ietf:params:oauth:grant-type:device_code") {
        const device = state.devices.get(form.get("device_code") ?? "");
        if (!device) return send(response, 400, { error: "invalid_grant" });
        if (device.status === "pending")
          return send(response, 400, { error: "authorization_pending" });
        if (device.status === "denied") return send(response, 400, { error: "access_denied" });
        return send(response, 200, issue(device.clientId, device.scopes));
      }
      if (grant === "authorization_code") {
        if (form.get("code") !== "good-code" || !form.get("code_verifier"))
          return send(response, 400, { error: "invalid_grant" });
        return send(response, 200, issue(form.get("client_id") ?? "", state.roleScopes));
      }
      if (grant === "refresh_token") {
        const entry = [...state.tokens.entries()].find(
          ([, value]) => value.refreshToken === form.get("refresh_token"),
        );
        if (!entry) return send(response, 400, { error: "invalid_grant" });
        state.tokens.delete(entry[0]);
        return send(response, 200, issue(entry[1].clientId ?? "", entry[1].scopes));
      }
      return send(response, 400, { error: "unsupported_grant_type" });
    }
    if (!url.pathname.startsWith("/api/0/")) return send(response, 404, { detail: "Not found" });
    if (bearer && (!token || token.expired))
      return send(response, 401, { detail: token ? "Token expired" : "Invalid token" });
    if (url.pathname === "/api/0/") {
      if (!token) return send(response, 200, { version: "0", auth: null, user: null });
      return send(response, 200, {
        version: "0",
        auth: { scopes: token.scopes },
        user: { id: "2", email: "member@jad.test", username: "member", name: "Member" },
      });
    }
    if (!token) return send(response, 401, { detail: "Invalid token" });
    if (token.expired) return send(response, 401, { detail: "Token expired" });
    if (url.pathname === "/api/0/organizations/")
      return send(response, 200, [{ id: "1", slug: "jad-test", name: "JAD Test" }]);
    if (url.pathname === "/api/0/organizations/jad-test/") {
      return send(response, 200, {
        id: "1",
        slug: "jad-test",
        name: "JAD Test",
        access: state.roleScopes.filter((scope) => token.scopes.includes(scope)),
        orgRole: state.orgRole,
        links: { organizationUrl: base, regionUrl: base },
      });
    }
    if (url.pathname === "/api/0/organizations/jad-test/issues/" && request.method === "GET") {
      const issueRow = {
        ...ISSUE,
        status: state.issueStatus.get("11"),
        permalink: `${base}/organizations/jad-test/issues/11/`,
      };
      return send(response, 200, [issueRow], {
        "X-Hits": "1",
        Link: `<${base}${url.pathname}?cursor=0:0:1>; rel="previous"; results="false"; cursor="0:0:1", <${base}${url.pathname}?cursor=0:25:0>; rel="next"; results="false"; cursor="0:25:0"`,
      });
    }
    if (url.pathname === "/api/0/organizations/jad-test/issues/" && request.method === "PUT") {
      if (!state.roleScopes.includes("event:write") || !token.scopes.includes("event:write"))
        return send(response, 403, {
          detail: "You do not have permission to perform this action.",
        });
      const update = JSON.parse(body) as { status?: string };
      for (const id of url.searchParams.getAll("id"))
        if (update.status) state.issueStatus.set(id, update.status);
      return send(response, 200, update);
    }
    if (url.pathname === "/api/0/organizations/jad-test/projects/")
      return send(response, 200, [
        {
          id: "2",
          slug: "web-js",
          name: "web-js",
          platform: "node",
          isMember: true,
          hasAccess: true,
          teams: [{ slug: "backend" }],
          environments: ["production"],
        },
      ]);
    if (url.pathname === "/api/0/organizations/jad-test/shortids/WEB-JS-4/")
      return send(response, 200, { groupId: "11", shortId: "WEB-JS-4" });
    if (url.pathname === "/api/0/organizations/jad-test/issues/11/") {
      return send(response, 200, {
        ...ISSUE,
        status: state.issueStatus.get("11"),
        firstRelease: { version: "web-js@1.4.0" },
        lastRelease: { version: "web-js@1.4.0" },
        activity: [],
        seenBy: [],
        participants: [],
        stats: { "24h": [], "30d": [] },
        statusDetails: {},
        userReportCount: 0,
      });
    }
    if (url.pathname === "/api/0/organizations/jad-test/issues/11/tags/") {
      return send(response, 200, [
        {
          key: "browser",
          name: "Browser",
          totalValues: 3,
          topValues: [
            { value: "Chrome", name: "Chrome", count: 3, firstSeen: null, lastSeen: null },
          ],
        },
        {
          key: "user",
          name: "User",
          totalValues: 3,
          topValues: [
            {
              value: "email:cust1@shop.jad.test",
              name: "cust1@shop.jad.test",
              count: 1,
              firstSeen: null,
              lastSeen: null,
            },
          ],
        },
      ]);
    }
    if (url.pathname === "/api/0/organizations/jad-test/issues/11/events/latest/")
      return send(response, 200, LATEST_EVENT);
    return send(response, 404, { detail: "The requested resource does not exist" });
  });
  function issue(clientId: string, scopes: string[]) {
    const access = `oauth-${++counter}`;
    const refresh = `refresh-${counter}`;
    state.tokens.set(access, { scopes, clientId, refreshToken: refresh });
    return {
      access_token: access,
      refresh_token: refresh,
      expires_in: 2_592_000,
      expires_at: "2026-12-29T00:00:00Z",
      token_type: "Bearer",
      scope: scopes.join(" "),
      user: { id: "2", name: "Member", email: "member@jad.test" },
    };
  }
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url: base,
    state,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
