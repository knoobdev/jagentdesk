import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import { MCP_OAUTH_DEEP_LINK } from "@jagentdesk/protocol/mcp-manager/rpc-schemas";
import type { McpSecrets } from "./secrets.js";

// Sign-in for remote servers (spec 46.4, ADR-0078 §6), on the SDK's MCP Authorization client:
// protected-resource metadata (RFC 9728, from the 401's WWW-Authenticate or the well-known
// path), authorization-server metadata (RFC 8414 / OIDC), Dynamic Client Registration
// (RFC 7591), PKCE S256, resource indicators (RFC 8707) and refresh.
//
// Redirects:
// - loopback: `http://127.0.0.1:<ephemeral>/mcp/callback`, one request, five minutes, `state`
//   checked; the daemon exchanges the code itself.
// - deep_link: `jagentdesk://mcp/oauth` registered through DCR; a server that refuses a custom
//   scheme gets the relay hand-off page `https://<relay>/mcp/oauth/callback`, which only
//   redirects code+state to the deep link. The app forwards code+state (`connect.complete`).
//
// The PKCE code_verifier lives only in this process's memory for the flow's lifetime. Tokens and
// the client registration are saved together in the secret store only after the exchange.

// Spec 47.1: the SDK loads with the first sign-in, not with the daemon.
async function auth(
  ...args: Parameters<typeof import("@modelcontextprotocol/sdk/client/auth.js").auth>
): ReturnType<typeof import("@modelcontextprotocol/sdk/client/auth.js").auth> {
  const sdk = await import("@modelcontextprotocol/sdk/client/auth.js");
  return sdk.auth(...args);
}

export const FLOW_TIMEOUT_MS = 5 * 60_000;
export const LOOPBACK_CALLBACK_PATH = "/mcp/callback";
export const RELAY_CALLBACK_PATH = "/mcp/oauth/callback";

export interface StoredClient {
  redirectUri: string;
  info: OAuthClientInformationMixed;
}

function clientMetadata(redirectUri: string): OAuthClientMetadata {
  return {
    client_name: "JAgentDesk",
    redirect_uris: [redirectUri],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  };
}

/**
 * The provider a live connection uses: stored tokens and client, refresh on 401. A sign-in it
 * cannot do alone (refresh failed, no tokens) surfaces as UnauthorizedError → `needs_sign_in`.
 */
export class StoredOAuthProvider implements OAuthClientProvider {
  constructor(
    private readonly id: string,
    private readonly secrets: McpSecrets,
    private readonly stored: StoredClient | undefined,
  ) {}
  get redirectUrl(): string {
    return this.stored?.redirectUri ?? MCP_OAUTH_DEEP_LINK;
  }
  get clientMetadata(): OAuthClientMetadata {
    return clientMetadata(this.redirectUrl);
  }
  clientInformation(): OAuthClientInformationMixed | undefined {
    return this.stored?.info;
  }
  tokens(): Promise<OAuthTokens | undefined> {
    return this.secrets.json<OAuthTokens>(this.id, "oauth.tokens");
  }
  async saveTokens(tokens: OAuthTokens): Promise<void> {
    await this.secrets.setJson(this.id, "oauth.tokens", tokens);
  }
  redirectToAuthorization(): void {
    // A live connection never opens a browser; the caller reports `needs_sign_in`.
  }
  saveCodeVerifier(): void {}
  codeVerifier(): string {
    throw new Error("No sign-in in progress");
  }
  async invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery") {
    if (scope === "all" || scope === "tokens") await this.secrets.deleteOAuth(this.id);
  }
}

/** One Connect: fresh registration (when needed), fresh PKCE pair, no stored tokens consulted. */
class FlowOAuthProvider implements OAuthClientProvider {
  authorizeUrl: URL | null = null;
  private verifier: string | null = null;
  client: OAuthClientInformationMixed | undefined;
  tokensSaved: OAuthTokens | null = null;

  constructor(
    readonly redirectUri: string,
    readonly stateValue: string,
    reuse: StoredClient | undefined,
  ) {
    if (reuse && reuse.redirectUri === redirectUri) this.client = reuse.info;
  }
  get redirectUrl(): string {
    return this.redirectUri;
  }
  get clientMetadata(): OAuthClientMetadata {
    return clientMetadata(this.redirectUri);
  }
  state(): string {
    return this.stateValue;
  }
  clientInformation(): OAuthClientInformationMixed | undefined {
    return this.client;
  }
  saveClientInformation(info: OAuthClientInformationMixed): void {
    this.client = info;
  }
  tokens(): OAuthTokens | undefined {
    return this.tokensSaved ?? undefined;
  }
  saveTokens(tokens: OAuthTokens): void {
    this.tokensSaved = tokens;
  }
  redirectToAuthorization(url: URL): void {
    this.authorizeUrl = url;
  }
  saveCodeVerifier(verifier: string): void {
    this.verifier = verifier;
  }
  codeVerifier(): string {
    if (!this.verifier) throw new Error("No code verifier for this sign-in");
    return this.verifier;
  }
  forget(): void {
    this.verifier = null;
  }
}

export type FlowOutcome =
  | { ok: true; tokens: OAuthTokens; client: StoredClient }
  | { ok: false; reason: "timeout" | "cancelled" | "error"; error: string };

export interface OAuthFlow {
  flowId: string;
  serverId: string;
  state: string;
  authorizeUrl: string;
  redirectKind: "loopback" | "deep_link" | "relay";
  expiresAt_ms: number;
  agentId: string | null;
  /** Settles once: exchanged, timed out, cancelled or failed. */
  result: Promise<FlowOutcome>;
  /** Deep-link completion (`connect.complete`). */
  complete(input: {
    code?: string | undefined;
    error?: string | undefined;
    errorDescription?: string | undefined;
  }): Promise<FlowOutcome>;
  cancel(): void;
}

export interface StartFlowInput {
  serverId: string;
  serverUrl: string;
  redirect: "loopback" | "deep_link";
  /** `https://<relay>` for the hand-off page; null when the relay is off. */
  relayBaseUrl: string | null;
  stored: StoredClient | undefined;
  agentId: string | null;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

const SUCCESS_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>JAgentDesk</title></head><body style="font-family:system-ui,sans-serif;text-align:center;padding-top:20vh"><h1>Connected to JAgentDesk. You can close this tab.</h1></body></html>`;

function failurePage(message: string): string {
  const safe = message.replace(/[<>&"]/gu, (char) => `&#${char.charCodeAt(0)};`);
  return `<!doctype html><html><head><meta charset="utf-8"><title>JAgentDesk</title></head><body style="font-family:system-ui,sans-serif;text-align:center;padding-top:20vh"><h1>Sign-in did not finish</h1><p>${safe}</p><p>You can close this tab and try again in JAgentDesk.</p></body></html>`;
}

async function listenLoopback(): Promise<Server> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  return server;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function startOAuthFlow(input: StartFlowInput): Promise<OAuthFlow> {
  const flowId = randomBytes(12).toString("hex");
  const state = randomBytes(24).toString("base64url");
  const timeoutMs = input.timeoutMs ?? FLOW_TIMEOUT_MS;
  const fetchFn = input.fetchFn;
  let loopback: Server | null = null;
  let provider: FlowOAuthProvider;
  let redirectKind: OAuthFlow["redirectKind"];

  const begin = async (redirectUri: string): Promise<FlowOAuthProvider> => {
    const candidate = new FlowOAuthProvider(redirectUri, state, input.stored);
    const result = await auth(candidate, { serverUrl: input.serverUrl, fetchFn });
    if (result !== "REDIRECT" || !candidate.authorizeUrl)
      throw new Error("The server did not ask for a browser sign-in");
    return candidate;
  };

  if (input.redirect === "loopback") {
    loopback = await listenLoopback();
    const port = (loopback.address() as AddressInfo).port;
    redirectKind = "loopback";
    try {
      provider = await begin(`http://127.0.0.1:${port}${LOOPBACK_CALLBACK_PATH}`);
    } catch (error) {
      loopback.close();
      throw error;
    }
  } else {
    try {
      redirectKind = "deep_link";
      provider = await begin(MCP_OAUTH_DEEP_LINK);
    } catch (error) {
      // Servers that only register https redirect URIs: the relay page forwards to the deep link.
      if (!input.relayBaseUrl) throw error;
      redirectKind = "relay";
      provider = await begin(`${input.relayBaseUrl.replace(/\/$/u, "")}${RELAY_CALLBACK_PATH}`);
    }
  }

  let settle!: (outcome: FlowOutcome) => void;
  let settled = false;
  const result = new Promise<FlowOutcome>((resolve) => {
    settle = (outcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      provider.forget();
      // close() stops accepting and drops idle sockets; the callback's own response still goes out.
      loopback?.close();
      resolve(outcome);
    };
  });
  const timer = setTimeout(
    () => settle({ ok: false, reason: "timeout", error: "Sign-in timed out" }),
    timeoutMs,
  );
  timer.unref?.();

  let exchanging: Promise<FlowOutcome> | null = null;
  const complete: OAuthFlow["complete"] = (callback) => {
    if (settled) return result;
    if (exchanging) return exchanging;
    if (callback.error) {
      const message = callback.errorDescription
        ? `${callback.error}: ${callback.errorDescription}`
        : callback.error;
      settle({
        ok: false,
        reason: callback.error === "access_denied" ? "cancelled" : "error",
        error: message,
      });
      return result;
    }
    if (!callback.code) {
      settle({ ok: false, reason: "error", error: "The sign-in returned no code" });
      return result;
    }
    const code = callback.code;
    exchanging = (async () => {
      try {
        const outcome = await auth(provider, {
          serverUrl: input.serverUrl,
          authorizationCode: code,
          fetchFn,
        });
        if (outcome !== "AUTHORIZED" || !provider.tokensSaved || !provider.client)
          throw new Error("The server did not issue a token");
        settle({
          ok: true,
          tokens: provider.tokensSaved,
          client: { redirectUri: provider.redirectUri, info: provider.client },
        });
      } catch (error) {
        settle({ ok: false, reason: "error", error: errorText(error) });
      }
      return result;
    })();
    return exchanging;
  };

  if (loopback) {
    loopback.on("request", (request, response) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      if (url.pathname !== LOOPBACK_CALLBACK_PATH) {
        response.writeHead(404).end();
        return;
      }
      if (url.searchParams.get("state") !== state) {
        response.writeHead(400, { "content-type": "text/html; charset=utf-8" });
        response.end(failurePage("This sign-in link is not the one JAgentDesk started."));
        return;
      }
      void complete({
        code: url.searchParams.get("code") ?? undefined,
        error: url.searchParams.get("error") ?? undefined,
        errorDescription: url.searchParams.get("error_description") ?? undefined,
      }).then((outcome) =>
        response
          .writeHead(outcome.ok ? 200 : 400, { "content-type": "text/html; charset=utf-8" })
          .end(outcome.ok ? SUCCESS_PAGE : failurePage(outcome.error)),
      );
    });
  }

  return {
    flowId,
    serverId: input.serverId,
    state,
    authorizeUrl: provider.authorizeUrl!.toString(),
    redirectKind,
    expiresAt_ms: Date.now() + timeoutMs,
    agentId: input.agentId,
    result,
    complete,
    cancel: () => settle({ ok: false, reason: "cancelled", error: "Sign-in cancelled" }),
  };
}
