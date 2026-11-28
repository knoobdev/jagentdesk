import { SignozError } from "./errors.js";
import {
  expectOk,
  type SignozFetch,
  type SignozHttpRequest,
  signozErrorMessage,
  signozRequest,
  unwrapData,
} from "./http.js";
import type { ConnectionSecret } from "./store.js";

// Authenticated access to one SigNoz connection.
//
// Browser sessions (spec 43.1): SigNoz issues an opaque access/refresh pair. After the rotation
// interval (30 min by default, `expiresIn` on every token response) the access token answers 401
// until it is rotated with `POST /api/v2/sessions/rotate` (Bearer access + {refreshToken}), which
// returns a new pair. A pair unused for the idle lifetime (7 days by default) or revoked cannot be
// rotated; the connection then shows "Sign in again". Rotation is single-flight per connection
// because each rotation invalidates the previous pair. SigNoz builds before the sessions API used
// JWTs refreshed with `POST /api/v1/login {refreshToken}`; that path is the fallback on 404.
//
// API keys (service accounts or legacy PATs) go in the `SIGNOZ-API-KEY` header and never expire
// here; a 401 means the key was revoked or is wrong ("Unauthorized").

/** Rotate this long before SigNoz would start rejecting the access token. */
const ROTATE_EARLY_MS = 30_000;
const FALLBACK_ROTATE_AFTER_MS = 25 * 60_000;

export interface SignozAuthHooks {
  readSecret(): Promise<ConnectionSecret | null>;
  writeSecret(secret: ConnectionSecret): Promise<void>;
  /** The session cannot be refreshed (browser) or the key was rejected (API key). */
  authLost(code: "sign_in_again" | "unauthorized", message: string): void;
  /** A request reached SigNoz (any HTTP status), or failed to reach it. */
  reachability(reachable: boolean, message: string | null): void;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  /** Seconds until SigNoz asks for a rotation. */
  expiresIn: number | null;
}

export function browserSecret(pair: TokenPair, now = Date.now()): ConnectionSecret {
  const after =
    pair.expiresIn && pair.expiresIn > 0 ? pair.expiresIn * 1000 : FALLBACK_ROTATE_AFTER_MS;
  return {
    kind: "browser",
    accessToken: pair.accessToken,
    refreshToken: pair.refreshToken,
    rotateAt_ms: now + after,
  };
}

/** Reads a token response of `/api/v2/sessions/*` or the legacy `/api/v1/login`. */
export function parseTokenResponse(body: unknown): TokenPair | null {
  const data = unwrapData(body);
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  if (typeof record.accessToken === "string" && typeof record.refreshToken === "string") {
    return {
      accessToken: record.accessToken,
      refreshToken: record.refreshToken,
      expiresIn: typeof record.expiresIn === "number" ? record.expiresIn : null,
    };
  }
  if (typeof record.accessJwt === "string" && typeof record.refreshJwt === "string") {
    const expiry = typeof record.accessJwtExpiry === "number" ? record.accessJwtExpiry : null;
    return {
      accessToken: record.accessJwt,
      refreshToken: record.refreshJwt,
      expiresIn: expiry ? Math.max(0, Math.round(expiry - Date.now() / 1000)) : null,
    };
  }
  return null;
}

export class SignozApi {
  private rotating: Promise<ConnectionSecret> | null = null;

  constructor(
    readonly baseUrl: string,
    readonly authMethod: "browser" | "api_key",
    private readonly fetchImpl: SignozFetch,
    private readonly hooks: SignozAuthHooks,
  ) {}

  /** One authenticated call; returns the unwrapped `data`. */
  async call(request: SignozHttpRequest, what: string): Promise<unknown> {
    const response = await this.send(request);
    return expectOk(response, what);
  }

  /** An unauthenticated call (`/api/v1/version`). */
  async callPublic(request: SignozHttpRequest, what: string): Promise<unknown> {
    let response: { status: number; body: unknown };
    try {
      response = await signozRequest(this.fetchImpl, this.baseUrl, request);
    } catch (error) {
      if (error instanceof SignozError && error.code === "unreachable")
        this.hooks.reachability(false, error.message);
      throw error;
    }
    this.hooks.reachability(true, null);
    return expectOk(response, what);
  }

  /** As `call`, but `null` when SigNoz has no such route (older versions). */
  async callOptional(request: SignozHttpRequest, what: string): Promise<unknown | null> {
    try {
      return await this.call(request, what);
    } catch (error) {
      if (
        error instanceof SignozError &&
        (error.code === "not_found" || error.code === "unsupported")
      )
        return null;
      throw error;
    }
  }

  async send(request: SignozHttpRequest): Promise<{ status: number; body: unknown }> {
    let secret = await this.hooks.readSecret();
    if (!secret) {
      if (this.authMethod === "api_key") {
        const message = "No API key is stored for this connection";
        this.hooks.authLost("unauthorized", message);
        throw new SignozError("unauthorized", message);
      }
      const message = "Sign in again: this SigNoz connection has no session";
      this.hooks.authLost("sign_in_again", message);
      throw new SignozError("sign_in_again", message);
    }
    let rotated = false;
    if (secret.kind === "browser" && Date.now() >= secret.rotateAt_ms - ROTATE_EARLY_MS) {
      secret = await this.rotate(secret);
      rotated = true;
    }
    let response = await this.exchange(request, secret);
    if (response.status === 401 && secret.kind === "browser" && !rotated) {
      secret = await this.rotate(secret);
      response = await this.exchange(request, secret);
    }
    if (response.status === 401) {
      const detail = signozErrorMessage(response.body) ?? "unauthenticated";
      if (secret.kind === "api_key") {
        const message = `SigNoz rejected the API key (${detail})`;
        this.hooks.authLost("unauthorized", message);
        throw new SignozError("unauthorized", message, 401);
      }
      const message = `Sign in again: SigNoz rejected the session (${detail})`;
      this.hooks.authLost("sign_in_again", message);
      throw new SignozError("sign_in_again", message, 401);
    }
    return response;
  }

  /** Rotates the stored pair now (used by "Check" and before the first call after a restart). */
  async refreshSession(): Promise<void> {
    const secret = await this.hooks.readSecret();
    if (secret?.kind === "browser") await this.rotate(secret);
  }

  private async exchange(
    request: SignozHttpRequest,
    secret: ConnectionSecret,
  ): Promise<{ status: number; body: unknown }> {
    const headers: Record<string, string> =
      secret.kind === "browser"
        ? { Authorization: `Bearer ${secret.accessToken}` }
        : { "SIGNOZ-API-KEY": secret.apiKey };
    try {
      const response = await signozRequest(this.fetchImpl, this.baseUrl, {
        ...request,
        headers: { ...request.headers, ...headers },
      });
      this.hooks.reachability(true, null);
      return response;
    } catch (error) {
      if (error instanceof SignozError && error.code === "unreachable")
        this.hooks.reachability(false, error.message);
      throw error;
    }
  }

  private rotate(current: ConnectionSecret): Promise<ConnectionSecret> {
    if (current.kind !== "browser") return Promise.resolve(current);
    if (!this.rotating) {
      this.rotating = this.doRotate(current).finally(() => {
        this.rotating = null;
      });
    }
    return this.rotating;
  }

  private async doRotate(
    current: Extract<ConnectionSecret, { kind: "browser" }>,
  ): Promise<ConnectionSecret> {
    // A concurrent caller may already have stored a newer pair.
    const latest = await this.hooks.readSecret();
    if (latest?.kind === "browser" && latest.accessToken !== current.accessToken) {
      if (Date.now() < latest.rotateAt_ms - ROTATE_EARLY_MS) return latest;
      current = latest;
    }
    let response = await this.rawPost("/api/v2/sessions/rotate", current.accessToken, {
      refreshToken: current.refreshToken,
    });
    if (response.status === 404) {
      response = await this.rawPost("/api/v1/login", null, { refreshToken: current.refreshToken });
    }
    const pair =
      response.status >= 200 && response.status < 300 ? parseTokenResponse(response.body) : null;
    if (!pair) {
      const detail = signozErrorMessage(response.body) ?? `HTTP ${response.status}`;
      if (response.status === 401 || response.status === 403 || response.status === 400) {
        const message = `Sign in again: SigNoz could not refresh the session (${detail})`;
        this.hooks.authLost("sign_in_again", message);
        throw new SignozError("sign_in_again", message, response.status);
      }
      throw new SignozError(
        "signoz_error",
        `Refreshing the SigNoz session failed: ${detail}`,
        response.status,
      );
    }
    const next = browserSecret(pair);
    await this.hooks.writeSecret(next);
    return next;
  }

  private async rawPost(
    path: string,
    accessToken: string | null,
    body: unknown,
  ): Promise<{ status: number; body: unknown }> {
    try {
      const response = await signozRequest(this.fetchImpl, this.baseUrl, {
        method: "POST",
        path,
        body,
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
      });
      this.hooks.reachability(true, null);
      return response;
    } catch (error) {
      if (error instanceof SignozError && error.code === "unreachable")
        this.hooks.reachability(false, error.message);
      throw error;
    }
  }
}

export type SignozRole = "viewer" | "editor" | "admin";

/** Highest managed role in a list of SigNoz role names (`signoz-admin`, legacy `ADMIN`, …). */
export function roleFromNames(names: readonly string[]): SignozRole {
  const lower = names.map((name) => name.toLowerCase());
  if (lower.some((name) => name === "signoz-admin" || name === "admin")) return "admin";
  if (lower.some((name) => name === "signoz-editor" || name === "editor")) return "editor";
  // Viewer, anonymous and custom roles stay read-only here.
  return "viewer";
}

export interface SignozIdentity {
  identity: string | null;
  role: SignozRole;
}

function roleNames(entries: unknown): string[] {
  if (!Array.isArray(entries)) return [];
  return entries
    .map((entry) => {
      const role = entry && typeof entry === "object" ? (entry as { role?: unknown }).role : null;
      const name = role && typeof role === "object" ? (role as { name?: unknown }).name : null;
      return typeof name === "string" ? name : null;
    })
    .filter((name): name is string => name !== null);
}

/**
 * Who the credentials belong to and their role: `/api/v2/users/me` for sessions,
 * `/api/v1/service_accounts/me` for API keys, `/api/v1/user/me` (legacy `role`) on older SigNoz.
 */
export async function readIdentity(api: SignozApi): Promise<SignozIdentity> {
  const paths =
    api.authMethod === "api_key"
      ? ["/api/v1/service_accounts/me", "/api/v2/users/me", "/api/v1/user/me"]
      : ["/api/v2/users/me", "/api/v1/user/me"];
  let lastError: unknown = null;
  for (const path of paths) {
    try {
      const data = await api.call({ method: "GET", path }, "Reading the SigNoz user");
      const record = (data ?? {}) as Record<string, unknown>;
      const names = [
        ...roleNames(record.userRoles),
        ...roleNames(record.serviceAccountRoles),
        ...(typeof record.role === "string" ? [record.role] : []),
      ];
      const identity =
        (typeof record.email === "string" && record.email) ||
        (typeof record.name === "string" && record.name) ||
        null;
      return { identity, role: roleFromNames(names) };
    } catch (error) {
      lastError = error;
      if (
        error instanceof SignozError &&
        (error.code === "not_found" ||
          error.code === "unsupported" ||
          (error.code === "signoz_error" && error.status !== null && error.status < 500))
      )
        continue;
      throw error;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new SignozError("signoz_error", "No user endpoint");
}
