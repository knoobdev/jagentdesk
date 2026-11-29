import { SentryError } from "./errors.js";
import {
  expectOk,
  hits,
  nextCursor,
  type SentryFetch,
  type SentryHttpRequest,
  type SentryHttpResponse,
  sentryErrorMessage,
  sentryRequest,
} from "./http.js";
import type { AppSecret, ConnectionSecret } from "./store.js";

// Authenticated access to one Sentry connection.
//
// Auth tokens (user auth tokens) never expire here; a 401 means the token was revoked or is wrong
// ("Unauthorized"). OAuth tokens (Sign in with browser) expire after 30 days
// (`ApiToken.DEFAULT_EXPIRATION`); the daemon refreshes a day early and once on a 401 with
// `POST /oauth/token/ grant_type=refresh_token`. Sentry rotates the refresh token on every refresh
// and rejects the old one, so refresh is single-flight per connection. A refresh Sentry rejects
// leaves the connection "Sign in again".

const REFRESH_EARLY_MS = 24 * 3_600_000;

export interface SentryAuthHooks {
  readSecret(): Promise<ConnectionSecret | null>;
  writeSecret(secret: ConnectionSecret): Promise<void>;
  /** The API Application of this Sentry URL (refresh needs the Client ID, maybe the secret). */
  readApp(): Promise<AppSecret | null>;
  /** The token cannot be refreshed (OAuth) or was rejected (auth token). */
  authLost(code: "sign_in_again" | "unauthorized", message: string): void;
  /** A request reached Sentry (any HTTP status), or failed to reach it. */
  reachability(reachable: boolean, message: string | null): void;
}

export interface TokenResponse {
  accessToken: string;
  refreshToken: string | null;
  expiresIn_s: number | null;
  scopes: string[];
  user: { id: string; name: string | null; email: string | null } | null;
}

/** Reads `/oauth/token/` success JSON (`process_token_details`). */
export function parseTokenResponse(body: unknown): TokenResponse | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  if (typeof record.access_token !== "string" || !record.access_token) return null;
  const user =
    record.user && typeof record.user === "object"
      ? (record.user as Record<string, unknown>)
      : null;
  return {
    accessToken: record.access_token,
    refreshToken: typeof record.refresh_token === "string" ? record.refresh_token : null,
    expiresIn_s: typeof record.expires_in === "number" ? record.expires_in : null,
    scopes: typeof record.scope === "string" ? record.scope.split(/\s+/u).filter(Boolean) : [],
    user: user
      ? {
          id: String(user.id ?? ""),
          name: typeof user.name === "string" ? user.name : null,
          email: typeof user.email === "string" ? user.email : null,
        }
      : null,
  };
}

export function oauthSecret(
  token: TokenResponse,
  clientId: string,
  now = Date.now(),
): ConnectionSecret {
  return {
    kind: "oauth",
    accessToken: token.accessToken,
    refreshToken: token.refreshToken,
    expiresAt_ms: token.expiresIn_s !== null ? now + token.expiresIn_s * 1000 : null,
    clientId,
  };
}

export interface PageResult<T = unknown> {
  body: T;
  nextCursor: string | null;
  total: number | null;
}

export class SentryApi {
  private refreshing: Promise<ConnectionSecret> | null = null;

  constructor(
    readonly baseUrl: string,
    readonly authMethod: "browser" | "token",
    private readonly fetchImpl: SentryFetch,
    private readonly hooks: SentryAuthHooks,
    /** Organization slug for `org()` paths; null until one is picked. */
    readonly organization: string | null = null,
    /** Origin for organization routes when Sentry names a region (sentry.io). */
    readonly regionUrl: string | null = null,
  ) {}

  /** `/api/0/organizations/<org><suffix>`; throws `no_organization` before one is picked. */
  org(suffix: string): string {
    if (!this.organization) {
      throw new SentryError(
        "no_organization",
        "Choose an organization for this Sentry connection first",
      );
    }
    return `/api/0/organizations/${encodeURIComponent(this.organization)}${suffix}`;
  }

  /** `/api/0/projects/<org>/<project><suffix>`. */
  project(projectSlug: string, suffix: string): string {
    if (!this.organization) {
      throw new SentryError(
        "no_organization",
        "Choose an organization for this Sentry connection first",
      );
    }
    return `/api/0/projects/${encodeURIComponent(this.organization)}/${encodeURIComponent(projectSlug)}${suffix}`;
  }

  /** One authenticated call; returns the JSON body. */
  async call(request: SentryHttpRequest, what: string): Promise<unknown> {
    const response = await this.send(request);
    return expectOk(response, what);
  }

  /** A paginated list call: body plus the `Link` next cursor and `X-Hits`. */
  async page<T = unknown>(request: SentryHttpRequest, what: string): Promise<PageResult<T>> {
    const response = await this.send(request);
    const body = expectOk(response, what) as T;
    return { body, nextCursor: nextCursor(response.headers), total: hits(response.headers) };
  }

  /** As `call`, but `null` on 404: list routes this Sentry version does not have. */
  async callOptional(request: SentryHttpRequest, what: string): Promise<unknown | null> {
    try {
      return await this.call(request, what);
    } catch (error) {
      if (error instanceof SentryError && error.status === 404) return null;
      throw error;
    }
  }

  async send(request: SentryHttpRequest): Promise<SentryHttpResponse> {
    let secret = await this.hooks.readSecret();
    if (!secret) {
      if (this.authMethod === "token") {
        const message = "No auth token is stored for this connection";
        this.hooks.authLost("unauthorized", message);
        throw new SentryError("unauthorized", message);
      }
      const message = "Sign in again: this Sentry connection is not signed in";
      this.hooks.authLost("sign_in_again", message);
      throw new SentryError("sign_in_again", message);
    }
    let refreshed = false;
    if (
      secret.kind === "oauth" &&
      secret.expiresAt_ms !== null &&
      Date.now() >= secret.expiresAt_ms - REFRESH_EARLY_MS &&
      secret.refreshToken
    ) {
      secret = await this.refresh(secret);
      refreshed = true;
    }
    let response = await this.exchange(request, secret);
    if (response.status === 401 && secret.kind === "oauth" && !refreshed && secret.refreshToken) {
      secret = await this.refresh(secret);
      response = await this.exchange(request, secret);
    }
    if (response.status === 401) {
      const detail = sentryErrorMessage(response.body) ?? "unauthenticated";
      if (secret.kind === "token") {
        const message = `Unauthorized: Sentry rejected the auth token (${detail})`;
        this.hooks.authLost("unauthorized", message);
        throw new SentryError("unauthorized", message, 401);
      }
      const message = `Sign in again: Sentry rejected the token (${detail})`;
      this.hooks.authLost("sign_in_again", message);
      throw new SentryError("sign_in_again", message, 401);
    }
    return response;
  }

  /** The current bearer token, refreshed if due (sign-out revocation uses it). */
  async currentToken(): Promise<string | null> {
    const secret = await this.hooks.readSecret();
    if (!secret) return null;
    return secret.kind === "token" ? secret.token : secret.accessToken;
  }

  private async exchange(
    request: SentryHttpRequest,
    secret: ConnectionSecret,
  ): Promise<SentryHttpResponse> {
    const token = secret.kind === "token" ? secret.token : secret.accessToken;
    const baseUrl =
      request.baseUrl ?? (request.path.startsWith("/api/0/organizations/") ? this.regionUrl : null);
    try {
      const response = await sentryRequest(this.fetchImpl, this.baseUrl, {
        ...request,
        baseUrl: baseUrl ?? undefined,
        headers: { ...request.headers, Authorization: `Bearer ${token}` },
      });
      this.hooks.reachability(true, null);
      return response;
    } catch (error) {
      if (error instanceof SentryError && error.code === "unreachable")
        this.hooks.reachability(false, error.message);
      throw error;
    }
  }

  private refresh(current: Extract<ConnectionSecret, { kind: "oauth" }>) {
    if (!this.refreshing) {
      this.refreshing = this.doRefresh(current).finally(() => {
        this.refreshing = null;
      });
    }
    return this.refreshing;
  }

  private async doRefresh(
    current: Extract<ConnectionSecret, { kind: "oauth" }>,
  ): Promise<ConnectionSecret> {
    // A concurrent caller may already have stored a newer token.
    const latest = await this.hooks.readSecret();
    if (latest?.kind === "oauth" && latest.accessToken !== current.accessToken) {
      if (latest.expiresAt_ms === null || Date.now() < latest.expiresAt_ms - REFRESH_EARLY_MS)
        return latest;
      current = latest;
    }
    if (!current.refreshToken) {
      const message = "Sign in again: the Sentry token expired and has no refresh token";
      this.hooks.authLost("sign_in_again", message);
      throw new SentryError("sign_in_again", message);
    }
    const app = await this.hooks.readApp();
    const form: Record<string, string> = {
      grant_type: "refresh_token",
      refresh_token: current.refreshToken,
      client_id: current.clientId,
    };
    if (app?.clientId === current.clientId && app.clientSecret)
      form.client_secret = app.clientSecret;
    let response: SentryHttpResponse;
    try {
      response = await sentryRequest(this.fetchImpl, this.baseUrl, {
        method: "POST",
        path: "/oauth/token/",
        form,
      });
      this.hooks.reachability(true, null);
    } catch (error) {
      if (error instanceof SentryError && error.code === "unreachable")
        this.hooks.reachability(false, error.message);
      throw error;
    }
    const token =
      response.status >= 200 && response.status < 300 ? parseTokenResponse(response.body) : null;
    if (!token) {
      const detail = sentryErrorMessage(response.body) ?? `HTTP ${response.status}`;
      if (response.status === 400 || response.status === 401 || response.status === 403) {
        const message = `Sign in again: Sentry could not refresh the token (${detail})`;
        this.hooks.authLost("sign_in_again", message);
        throw new SentryError("sign_in_again", message, response.status);
      }
      throw new SentryError(
        "sentry_error",
        `Refreshing the Sentry token failed: ${detail}`,
        response.status,
      );
    }
    const next = oauthSecret(token, current.clientId);
    await this.hooks.writeSecret(next);
    return next;
  }
}
