import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { FigcraftFigmaAccount } from "@jagentdesk/protocol/figcraft/rpc-schemas";
import {
  writeJsonFileAtomic,
  type SecretStore,
} from "../../../../packages/server/src/server/plugins/builtin/host-api.js";
import {
  FIGMA_API_BASE_URL,
  FIGMA_API_URL_ENV,
  FIGMA_AUTH_URL_ENV,
  FigmaError,
  type FigmaTokenSource,
} from "./rest.js";

// Figma accounts the FigCraft built-in owns (spec 48.2b, ADR-0086 §2). Two ways in: a Personal
// access token (default) or a private OAuth app the user created (client id + secret, PKCE S256,
// system browser, paste-URL fallback) — the OAuth part is ported from the removed Figma
// built-in (ADR-0055). Records (no secrets) live in `<root>/figma/accounts.json`; tokens, client
// ids and secrets only in the built-in secret store under `figcraft/figma/<accountId>/…`, and
// never travel outbound. Every connect is confirmed with `GET /v1/me`.

export const FIGMA_OAUTH_SCOPES = [
  "current_user:read",
  "file_content:read",
  "file_metadata:read",
  "file_versions:read",
  "file_comments:read",
  "file_comments:write",
];
export const FIGMA_OAUTH_REDIRECT_URI = "http://127.0.0.1:8766/figma/callback";
const ATTEMPT_TTL_MS = 10 * 60_000;
const REFRESH_MARGIN_MS = 5 * 60_000;
const DEFAULT_EXPIRES_IN_S = 90 * 24 * 60 * 60;

interface AccountRecord {
  id: string;
  method: "token" | "oauth";
  figmaUserId: string;
  handle: string;
  email: string | null;
  authState: "connected" | "needs_reauth";
  teams: { id: string; name: string }[];
  lastError: string | null;
  createdAt_ms: number;
  /** Live sync (spec 48.2b): absent means off. */
  liveSync?: LiveSyncRecord;
}

/**
 * `off` · `not_signed_in` (on, never signed in) · `sign_in_again` (Figma refused the stored
 * sign-in) · `on` · `unavailable` (failed; waits).
 */
export type LiveSyncState = "off" | "not_signed_in" | "sign_in_again" | "on" | "unavailable";

/** Records from before `not_signed_in` stored a fresh switch as `sign_in_again` with no error. */
function liveSyncState(record: LiveSyncRecord | undefined): LiveSyncState {
  if (!record) return "off";
  return record.state === "sign_in_again" && !record.error ? "not_signed_in" : record.state;
}

interface LiveSyncRecord {
  state: LiveSyncState;
  error: string | null;
  /** When the user accepted the risk dialog. */
  acceptedRisk_ms: number;
  /** After a failure, Live sync is not tried again before this (no retry storm). */
  retryAfter_ms: number | null;
}

interface OAuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt_ms: number;
}

interface PendingAttempt {
  state: string;
  codeVerifier: string;
  clientId: string;
  clientSecret: string;
  expiresAt_ms: number;
}

const key = (accountId: string, name: string) => `figcraft/figma/${accountId}/${name}`;

export function pkceChallengeS256(codeVerifier: string): string {
  return createHash("sha256").update(codeVerifier, "ascii").digest("base64url");
}

export class FigmaAccounts implements FigmaTokenSource {
  private readonly file: string;
  private records: AccountRecord[];
  private readonly pending = new Map<string, PendingAttempt>();
  private readonly cache = new Map<string, OAuthTokens>();
  private readonly forceRefresh = new Set<string>();
  private readonly refreshing = new Map<string, Promise<string>>();
  private readonly listeners = new Set<() => void>();
  private readonly apiUrl: string;
  private readonly authUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(
    dir: string,
    private readonly secrets: SecretStore,
    options: {
      apiUrl?: string;
      authUrl?: string;
      fetchImpl?: typeof fetch;
      now?: () => number;
    } = {},
  ) {
    this.file = path.join(dir, "accounts.json");
    this.records = readRecords(this.file);
    this.apiUrl = (options.apiUrl ?? process.env[FIGMA_API_URL_ENV] ?? FIGMA_API_BASE_URL).replace(
      /\/+$/,
      "",
    );
    this.authUrl = (
      options.authUrl ??
      process.env[FIGMA_AUTH_URL_ENV] ??
      "https://www.figma.com"
    ).replace(/\/+$/, "");
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? Date.now;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  list(): FigcraftFigmaAccount[] {
    return this.records.map((record) => ({
      id: record.id,
      method: record.method,
      handle: record.handle,
      email: record.email,
      authState: record.authState,
      teams: record.teams,
      lastError: record.lastError,
      createdAt_ms: record.createdAt_ms,
      liveSync: liveSyncState(record.liveSync),
      liveSyncError: record.liveSync?.error ?? null,
    }));
  }

  // ── Live sync state (credentials live in the secret store, see live/credentials) ──

  liveSync(accountId: string): LiveSyncRecord | null {
    return this.records.find((entry) => entry.id === accountId)?.liveSync ?? null;
  }

  async setLiveSync(accountId: string, liveSync: LiveSyncRecord | null): Promise<void> {
    this.get(accountId);
    this.records = this.records.map((record) => {
      if (record.id !== accountId) return record;
      const { liveSync: _old, ...rest } = record;
      return liveSync ? { ...rest, liveSync } : rest;
    });
    await this.save();
  }

  get(accountId: string): FigcraftFigmaAccount {
    const account = this.list().find((entry) => entry.id === accountId);
    if (!account) throw new FigmaError("not_found", "No such Figma account.");
    return account;
  }

  private async save(): Promise<void> {
    await writeJsonFileAtomic(this.file, { version: 1, accounts: this.records });
    for (const listener of this.listeners) listener();
  }

  private async patch(accountId: string, patch: Partial<AccountRecord>): Promise<void> {
    this.records = this.records.map((record) =>
      record.id === accountId ? { ...record, ...patch } : record,
    );
    await this.save();
  }

  // ── Personal access token ──

  async connectToken(token: string): Promise<FigcraftFigmaAccount> {
    const trimmed = token.trim();
    if (!trimmed) throw new FigmaError("invalid_input", "Paste a Figma personal access token.");
    const me = await this.readMe({ "X-Figma-Token": trimmed });
    const id = `fga_${randomBytes(9).toString("base64url")}`;
    await this.secrets.set(key(id, "token"), trimmed);
    await this.add({ id, method: "token", ...me });
    return this.get(id);
  }

  // ── private OAuth app (PKCE) ──

  beginOAuth(input: { clientId: string; clientSecret: string }) {
    const clientId = input.clientId.trim();
    const clientSecret = input.clientSecret.trim();
    if (!clientId || !clientSecret)
      throw new FigmaError("invalid_input", "Client ID and secret are required.");
    for (const [id, attempt] of this.pending)
      if (attempt.expiresAt_ms < this.now()) this.pending.delete(id);
    const attemptId = `fgo_${randomBytes(9).toString("base64url")}`;
    const state = randomBytes(24).toString("base64url");
    const codeVerifier = randomBytes(48).toString("base64url");
    this.pending.set(attemptId, {
      state,
      codeVerifier,
      clientId,
      clientSecret,
      expiresAt_ms: this.now() + ATTEMPT_TTL_MS,
    });
    const url = new URL(`${this.authUrl}/oauth`);
    url.searchParams.set("client_id", clientId);
    url.searchParams.set("redirect_uri", FIGMA_OAUTH_REDIRECT_URI);
    url.searchParams.set("scope", FIGMA_OAUTH_SCOPES.join(" "));
    url.searchParams.set("state", state);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("code_challenge", pkceChallengeS256(codeVerifier));
    url.searchParams.set("code_challenge_method", "S256");
    return { attemptId, authorizeUrl: url.toString(), redirectUri: FIGMA_OAUTH_REDIRECT_URI };
  }

  async completeOAuth(input: {
    attemptId: string;
    code?: string;
    state?: string;
    pastedUrl?: string;
  }): Promise<FigcraftFigmaAccount> {
    const attempt = this.pending.get(input.attemptId);
    if (!attempt || attempt.expiresAt_ms < this.now())
      throw new FigmaError("invalid_input", "This sign-in expired. Start again.");
    let { code, state } = input;
    if (input.pastedUrl) ({ code, state } = parseCallbackUrl(input.pastedUrl));
    if (!code || !state)
      throw new FigmaError("invalid_input", "The sign-in returned no code. Paste the full URL.");
    if (state !== attempt.state)
      throw new FigmaError("invalid_input", "That sign-in belongs to another attempt.");
    this.pending.delete(input.attemptId);
    // Figma's codes live 30 seconds: exchange before anything else.
    const tokens = await this.tokenRequest(
      attempt.clientId,
      attempt.clientSecret,
      "/v1/oauth/token",
      {
        grant_type: "authorization_code",
        code,
        redirect_uri: FIGMA_OAUTH_REDIRECT_URI,
        code_verifier: attempt.codeVerifier,
      },
    );
    const me = await this.readMe({ Authorization: `Bearer ${tokens.accessToken}` });
    const id = `fga_${randomBytes(9).toString("base64url")}`;
    await this.secrets.set(key(id, "client_id"), attempt.clientId);
    await this.secrets.set(key(id, "client_secret"), attempt.clientSecret);
    await this.secrets.set(key(id, "tokens"), JSON.stringify(tokens));
    this.cache.set(id, tokens);
    await this.add({ id, method: "oauth", ...me });
    return this.get(id);
  }

  private async add(input: {
    id: string;
    method: "token" | "oauth";
    figmaUserId: string;
    handle: string;
    email: string | null;
  }): Promise<void> {
    this.records = [
      ...this.records,
      { ...input, authState: "connected", teams: [], lastError: null, createdAt_ms: this.now() },
    ];
    await this.save();
  }

  async remove(accountId: string): Promise<void> {
    this.get(accountId);
    for (const name of ["token", "client_id", "client_secret", "tokens", "live"])
      await this.secrets.delete(key(accountId, name));
    this.cache.delete(accountId);
    this.records = this.records.filter((record) => record.id !== accountId);
    await this.save();
  }

  async addTeam(accountId: string, team: { id: string; name: string }): Promise<void> {
    const record = this.records.find((entry) => entry.id === accountId);
    if (!record) throw new FigmaError("not_found", "No such Figma account.");
    const teams = [...record.teams.filter((entry) => entry.id !== team.id), team];
    await this.patch(accountId, { teams });
  }

  // ── FigmaTokenSource ──

  headerFor(accountId: string, token: string): Record<string, string> {
    const record = this.records.find((entry) => entry.id === accountId);
    return record?.method === "token"
      ? { "X-Figma-Token": token }
      : { Authorization: `Bearer ${token}` };
  }

  invalidate(accountId: string): void {
    this.cache.delete(accountId);
    this.forceRefresh.add(accountId);
  }

  async accessToken(accountId: string): Promise<string> {
    const record = this.records.find((entry) => entry.id === accountId);
    if (!record) throw new FigmaError("not_found", "No such Figma account.");
    if (record.method === "token") {
      if (this.forceRefresh.delete(accountId)) {
        // A rejected personal token cannot refresh: the user pastes a new one.
        await this.patch(accountId, {
          authState: "needs_reauth",
          lastError: "Figma rejected the token.",
        });
        throw new FigmaError("needs_reauth", "Figma rejected the token. Connect again.");
      }
      const token = await this.secrets.get(key(accountId, "token"));
      if (!token) throw new FigmaError("needs_reauth", "Connect Figma again.");
      return token;
    }
    const cached = this.cache.get(accountId) ?? (await this.loadTokens(accountId));
    if (
      cached &&
      !this.forceRefresh.has(accountId) &&
      cached.expiresAt_ms - REFRESH_MARGIN_MS > this.now()
    ) {
      this.cache.set(accountId, cached);
      return cached.accessToken;
    }
    let refresh = this.refreshing.get(accountId);
    if (!refresh) {
      refresh = this.refresh(accountId).finally(() => this.refreshing.delete(accountId));
      this.refreshing.set(accountId, refresh);
    }
    return refresh;
  }

  private async refresh(accountId: string): Promise<string> {
    const stored = await this.loadTokens(accountId);
    const clientId = await this.secrets.get(key(accountId, "client_id"));
    const clientSecret = await this.secrets.get(key(accountId, "client_secret"));
    if (!stored?.refreshToken || !clientId || !clientSecret) {
      await this.patch(accountId, {
        authState: "needs_reauth",
        lastError: "Sign in to Figma again.",
      });
      throw new FigmaError("needs_reauth", "Sign in to Figma again.");
    }
    try {
      const fresh = await this.tokenRequest(clientId, clientSecret, "/v1/oauth/refresh", {
        grant_type: "refresh_token",
        refresh_token: stored.refreshToken,
      });
      const tokens = { ...fresh, refreshToken: fresh.refreshToken || stored.refreshToken };
      // Persist before use: Figma kills the old access token once a refresh succeeds.
      await this.secrets.set(key(accountId, "tokens"), JSON.stringify(tokens));
      this.cache.set(accountId, tokens);
      this.forceRefresh.delete(accountId);
      return tokens.accessToken;
    } catch (error) {
      if (error instanceof FigmaError && error.code === "needs_reauth")
        await this.patch(accountId, { authState: "needs_reauth", lastError: error.message });
      throw error;
    }
  }

  private async loadTokens(accountId: string): Promise<OAuthTokens | null> {
    const raw = await this.secrets.get(key(accountId, "tokens"));
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as OAuthTokens;
      return typeof parsed.accessToken === "string" ? parsed : null;
    } catch {
      return null;
    }
  }

  /** Client secret over HTTP Basic, never in the body. */
  private async tokenRequest(
    clientId: string,
    clientSecret: string,
    pathname: string,
    form: Record<string, string>,
  ): Promise<OAuthTokens> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.apiUrl}${pathname}`, {
        method: "POST",
        headers: {
          Accept: "application/json",
          Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams(form).toString(),
        signal: AbortSignal.timeout(30_000),
      });
    } catch (error) {
      throw new FigmaError("network", `Could not reach Figma: ${String(error)}`);
    }
    const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok) throw tokenFailure(response.status, body);
    const accessToken = typeof body?.access_token === "string" ? body.access_token : "";
    if (!accessToken) throw new FigmaError("figma_error", "Figma did not return an access token.");
    const expiresIn =
      typeof body?.expires_in === "number" && body.expires_in > 0
        ? body.expires_in
        : DEFAULT_EXPIRES_IN_S;
    return {
      accessToken,
      refreshToken: typeof body?.refresh_token === "string" ? body.refresh_token : "",
      expiresAt_ms: this.now() + expiresIn * 1000,
    };
  }

  /** `GET /v1/me` confirms the account (name + email, no avatar). */
  private async readMe(headers: Record<string, string>) {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.apiUrl}/v1/me`, {
        headers: { Accept: "application/json", ...headers },
        signal: AbortSignal.timeout(30_000),
      });
    } catch (error) {
      throw new FigmaError("network", `Could not reach Figma: ${String(error)}`);
    }
    if (response.status === 401 || response.status === 403)
      throw new FigmaError("auth_failed", "Figma rejected this sign-in.");
    if (!response.ok) throw new FigmaError("figma_error", `Figma answered ${response.status}.`);
    const me = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    const figmaUserId = readId(me?.id);
    const handle = typeof me?.handle === "string" ? me.handle : "";
    if (!figmaUserId || !handle)
      throw new FigmaError("figma_error", "Figma did not return your account.");
    return { figmaUserId, handle, email: typeof me?.email === "string" ? me.email : null };
  }
}

/** Accepts a string or numeric id, so a /v1/me shape change cannot break sign-in. */
function readId(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return "";
}

/** The failure a token endpoint answered with. */
function tokenFailure(status: number, body: Record<string, unknown> | null): FigmaError {
  const description =
    (typeof body?.error_description === "string" && body.error_description) ||
    (typeof body?.message === "string" && body.message) ||
    `Figma token endpoint responded ${status}.`;
  if (body?.error === "invalid_grant" || status === 403)
    return new FigmaError("needs_reauth", description);
  return new FigmaError(status === 401 ? "auth_failed" : "figma_error", description);
}

function parseCallbackUrl(text: string): { code: string; state: string } {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    throw new FigmaError("invalid_input", "That is not a URL.");
  }
  const error = url.searchParams.get("error");
  if (error) throw new FigmaError("auth_failed", `Figma sign-in was refused: ${error}`);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state) throw new FigmaError("invalid_input", "The URL has no code and state.");
  return { code, state };
}

function readRecords(file: string): AccountRecord[] {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as { accounts?: AccountRecord[] };
    return Array.isArray(parsed.accounts) ? parsed.accounts : [];
  } catch {
    return [];
  }
}
