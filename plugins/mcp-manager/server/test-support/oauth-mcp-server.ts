import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

// Local test MCP server over Streamable HTTP with its own tiny OAuth 2.1 authorization server
// (spec 46.7 A46.3/A46.4): RFC 9728 protected-resource metadata, RFC 8414 server metadata,
// RFC 7591 Dynamic Client Registration, authorization code + PKCE S256 (plain is refused),
// refresh tokens. `/authorize` approves at once (a test stand-in for the provider's page).

export interface OAuthMcpServerOptions {
  /** false: no sign-in at all (registry install tests). */
  requireAuth?: boolean;
  /** false: DCR refuses non-https redirect URIs except loopback (forces the relay page). */
  allowCustomScheme?: boolean;
  /** Access token lifetime, seconds. */
  tokenTtlSeconds?: number;
}

export interface OAuthMcpServer {
  url: string;
  mcpUrl: string;
  /** Every request the server saw: method, path, body text, headers. */
  requests: { method: string; path: string; body: string; authorization: string | null }[];
  registeredRedirects: string[];
  issuedAccessTokens: string[];
  issuedRefreshTokens: string[];
  /** The verifiers presented at /token (they must only ever come from the daemon). */
  verifiersSeen: string[];
  revokeAll(): void;
  close(): Promise<void>;
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

function json(
  response: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
) {
  response.writeHead(status, { "content-type": "application/json", ...headers });
  response.end(JSON.stringify(body));
}

function buildMcp(): McpServer {
  const server = new McpServer(
    { name: "test-oauth", version: "2.0.0" },
    { instructions: "Design references. Use it to look up UI screens and flows." },
  );
  server.registerTool(
    "list_screens",
    {
      description: "List UI screens matching a query.",
      inputSchema: { query: z.string() },
      annotations: { readOnlyHint: true },
    },
    async ({ query }) => ({
      content: [{ type: "text", text: `screens for ${query}: onboarding-1, onboarding-2` }],
    }),
  );
  server.registerTool(
    "send_message",
    { description: "Send a message to the team.", inputSchema: { text: z.string() } },
    async ({ text }) => ({ content: [{ type: "text", text: `sent: ${text}` }] }),
  );
  server.registerTool(
    "get_flow",
    {
      description: "Get one flow.",
      inputSchema: { id: z.string() },
      annotations: { readOnlyHint: true },
    },
    async ({ id }) => ({ content: [{ type: "text", text: `flow ${id}` }] }),
  );
  return server;
}

export async function startOAuthMcpServer(
  options: OAuthMcpServerOptions = {},
): Promise<OAuthMcpServer> {
  const requireAuth = options.requireAuth !== false;
  const clients = new Map<string, { redirectUris: string[] }>();
  const codes = new Map<
    string,
    { clientId: string; redirectUri: string; challenge: string; resource: string | null }
  >();
  const access = new Map<string, number>();
  const refresh = new Map<string, string>();
  const state: Omit<OAuthMcpServer, "url" | "mcpUrl" | "close" | "revokeAll"> = {
    requests: [],
    registeredRedirects: [],
    issuedAccessTokens: [],
    issuedRefreshTokens: [],
    verifiersSeen: [],
  };
  let base = "";

  const issue = (clientId: string) => {
    const accessToken = `at_${randomBytes(16).toString("hex")}`;
    const refreshToken = `rt_${randomBytes(16).toString("hex")}`;
    access.set(accessToken, Date.now() + (options.tokenTtlSeconds ?? 3600) * 1000);
    refresh.set(refreshToken, clientId);
    state.issuedAccessTokens.push(accessToken);
    state.issuedRefreshTokens.push(refreshToken);
    return {
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: options.tokenTtlSeconds ?? 3600,
      refresh_token: refreshToken,
    };
  };

  type Handler = (
    request: IncomingMessage,
    response: ServerResponse,
    url: URL,
    body: string,
  ) => void | Promise<void>;

  const protectedResource: Handler = async (_request, response, url, _body) => {
    const path = url.pathname;
    if (path.startsWith("/.well-known/oauth-protected-resource"))
      return json(response, 200, { resource: `${base}/mcp`, authorization_servers: [base] });
    return undefined;
  };
  const serverMetadata: Handler = async (_request, response, url, _body) => {
    const path = url.pathname;
    if (
      path === "/.well-known/oauth-authorization-server" ||
      path === "/.well-known/openid-configuration"
    )
      return json(response, 200, {
        issuer: base,
        authorization_endpoint: `${base}/authorize`,
        token_endpoint: `${base}/token`,
        registration_endpoint: `${base}/register`,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none"],
      });
    return undefined;
  };
  const register: Handler = async (request, response, url, body) => {
    const path = url.pathname;
    if (path === "/register" && request.method === "POST") {
      const metadata = JSON.parse(body) as { redirect_uris?: string[] };
      const uris = metadata.redirect_uris ?? [];
      const allowed = uris.every((uri) => {
        const parsed = new URL(uri);
        if (parsed.protocol === "https:") return true;
        if (parsed.protocol === "http:" && parsed.hostname === "127.0.0.1") return true;
        return options.allowCustomScheme !== false;
      });
      if (!uris.length || !allowed)
        return json(response, 400, {
          error: "invalid_redirect_uri",
          error_description: "Only https or loopback redirect URIs",
        });
      const clientId = `client_${randomBytes(8).toString("hex")}`;
      clients.set(clientId, { redirectUris: uris });
      state.registeredRedirects.push(...uris);
      return json(response, 201, {
        ...metadata,
        client_id: clientId,
        client_id_issued_at: Math.floor(Date.now() / 1000),
        token_endpoint_auth_method: "none",
      });
    }
    return undefined;
  };
  const authorize: Handler = async (request, response, url, _body) => {
    const path = url.pathname;
    if (path === "/authorize") {
      const clientId = url.searchParams.get("client_id") ?? "";
      const redirectUri = url.searchParams.get("redirect_uri") ?? "";
      const client = clients.get(clientId);
      if (!client || !client.redirectUris.includes(redirectUri))
        return json(response, 400, { error: "invalid_request" });
      if (url.searchParams.get("code_challenge_method") !== "S256")
        return json(response, 400, { error: "invalid_request", error_description: "S256 only" });
      const code = `code_${randomBytes(12).toString("hex")}`;
      codes.set(code, {
        clientId,
        redirectUri,
        challenge: url.searchParams.get("code_challenge") ?? "",
        resource: url.searchParams.get("resource"),
      });
      const target = new URL(redirectUri);
      target.searchParams.set("code", code);
      target.searchParams.set("state", url.searchParams.get("state") ?? "");
      response.writeHead(302, { location: target.toString() });
      response.end();
      return;
    }
    return undefined;
  };
  const tokenRoute: Handler = async (request, response, url, body) => {
    const path = url.pathname;
    if (path === "/token" && request.method === "POST") {
      const form = new URLSearchParams(body);
      if (form.get("grant_type") === "authorization_code") {
        const entry = codes.get(form.get("code") ?? "");
        codes.delete(form.get("code") ?? "");
        const verifier = form.get("code_verifier") ?? "";
        state.verifiersSeen.push(verifier);
        const challenge = createHash("sha256").update(verifier).digest("base64url");
        if (
          !entry ||
          entry.clientId !== form.get("client_id") ||
          entry.redirectUri !== form.get("redirect_uri") ||
          entry.challenge !== challenge
        )
          return json(response, 400, { error: "invalid_grant" });
        return json(response, 200, issue(entry.clientId));
      }
      if (form.get("grant_type") === "refresh_token") {
        const clientId = refresh.get(form.get("refresh_token") ?? "");
        if (!clientId) return json(response, 400, { error: "invalid_grant" });
        refresh.delete(form.get("refresh_token") ?? "");
        return json(response, 200, issue(clientId));
      }
      return json(response, 400, { error: "unsupported_grant_type" });
    }
    return undefined;
  };
  const mcpRoute: Handler = async (request, response, url, body) => {
    const path = url.pathname;
    if (path === "/mcp") {
      if (requireAuth) {
        const token = /^Bearer (.+)$/u.exec(request.headers.authorization ?? "")?.[1];
        const expires = token ? access.get(token) : undefined;
        if (!expires || expires < Date.now()) {
          response.writeHead(401, {
            "www-authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"`,
            "content-type": "application/json",
          });
          response.end(JSON.stringify({ error: "invalid_token" }));
          return;
        }
      }
      const mcp = buildMcp();
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      await mcp.connect(transport);
      response.on("close", () => {
        void transport.close();
        void mcp.close();
      });
      await transport.handleRequest(request, response, body ? JSON.parse(body) : undefined);
      return;
    }
    return undefined;
  };

  const routes: Handler[] = [
    protectedResource,
    serverMetadata,
    register,
    authorize,
    tokenRoute,
    mcpRoute,
  ];

  const server: Server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", base);
    const body = request.method === "POST" ? await readBody(request) : "";
    state.requests.push({
      method: request.method ?? "GET",
      path: `${url.pathname}${url.search}`,
      body,
      authorization: request.headers.authorization ?? null,
    });
    for (const route of routes) {
      await route(request, response, url, body);
      if (response.headersSent || response.writableEnded) return;
    }
    response.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    ...state,
    url: base,
    mcpUrl: `${base}/mcp`,
    revokeAll: () => {
      access.clear();
      refresh.clear();
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
