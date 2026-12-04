// Every call to api.figma.com goes through here (spec 48.2b). Ported from the removed Figma
// built-in's REST client (ADR-0055 removed the feature, not this need): fixed base URL, overridden
// only for a local test double with JAGENTDESK_FIGCRAFT_FIGMA_API_URL; a 401 retries once with a
// fresh token; a 429 blocks the account until Figma's Retry-After passes and is never retried
// automatically. No header, token or body is ever logged.

export const FIGMA_API_BASE_URL = "https://api.figma.com";
export const FIGMA_API_URL_ENV = "JAGENTDESK_FIGCRAFT_FIGMA_API_URL";
export const FIGMA_AUTH_URL_ENV = "JAGENTDESK_FIGCRAFT_FIGMA_AUTH_URL";

const REQUEST_TIMEOUT_MS = 30_000;
const DEFAULT_RETRY_AFTER_S = 60;

const STATUS_CODES: Record<number, string> = {
  400: "invalid_input",
  401: "auth_failed",
  403: "forbidden",
  404: "not_found",
  413: "too_large",
  422: "invalid_input",
};

export class FigmaError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryAt_ms?: number,
  ) {
    super(message);
    this.name = "FigmaError";
  }
}

export interface FigmaTokenSource {
  accessToken(accountId: string): Promise<string>;
  /** Called after a 401: the next `accessToken` must not return the cached one. */
  invalidate(accountId: string): void;
  /** `Authorization` header for the token kind (PATs use `X-Figma-Token`). */
  headerFor(accountId: string, token: string): Record<string, string>;
}

export type FigmaQuery = Record<string, string | number | boolean | undefined>;

export class FigmaRestClient {
  readonly baseUrl: string;
  private readonly blockedUntil = new Map<string, number>();
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(
    private readonly tokens: FigmaTokenSource,
    options: { baseUrl?: string; fetchImpl?: typeof fetch; now?: () => number } = {},
  ) {
    this.baseUrl = (
      options.baseUrl ??
      process.env[FIGMA_API_URL_ENV] ??
      FIGMA_API_BASE_URL
    ).replace(/\/+$/, "");
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? Date.now;
  }

  /** `signal` cancels the request (an import the user cancelled): `FigmaError("cancelled")`. */
  getJson<T>(
    accountId: string,
    path: string,
    query?: FigmaQuery,
    signal?: AbortSignal,
  ): Promise<T> {
    return this.request<T>(accountId, "GET", path, query, undefined, signal);
  }

  postJson<T>(accountId: string, path: string, body: unknown): Promise<T> {
    return this.request<T>(accountId, "POST", path, undefined, body);
  }

  /** Downloads a Figma-returned URL (image fill, render). Never authenticated. */
  async getBytes(url: string, signal?: AbortSignal): Promise<Buffer> {
    let response: Response;
    try {
      response = await this.fetchImpl(url, { signal: withTimeout(signal) });
    } catch (error) {
      throw signal?.aborted ? cancelledError() : networkError(error);
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new FigmaError("network", `Figma storage answered ${response.status}.`);
    }
    return Buffer.from(await response.arrayBuffer());
  }

  private async request<T>(
    accountId: string,
    method: "GET" | "POST",
    path: string,
    query: FigmaQuery | undefined,
    body: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    if (signal?.aborted) throw cancelledError();
    const blocked = this.blockedUntil.get(accountId);
    if (blocked && blocked > this.now())
      throw new FigmaError("rate_limited", "Figma limited requests for this account.", blocked);
    const url = new URL(`${this.baseUrl}${path}`);
    for (const [key, value] of Object.entries(query ?? {}))
      if (value !== undefined) url.searchParams.set(key, String(value));
    let response = await this.send(accountId, method, url.toString(), body, signal);
    if (response.status === 401) {
      await response.body?.cancel();
      this.tokens.invalidate(accountId);
      response = await this.send(accountId, method, url.toString(), body, signal);
    }
    if (response.status === 429) {
      const seconds = Number(response.headers.get("retry-after"));
      const retryAt =
        this.now() +
        (Number.isFinite(seconds) && seconds > 0 ? seconds : DEFAULT_RETRY_AFTER_S) * 1000;
      this.blockedUntil.set(accountId, retryAt);
      await response.body?.cancel();
      throw new FigmaError("rate_limited", "Figma limited requests for this account.", retryAt);
    }
    if (!response.ok) {
      const detail = await errorDetail(response);
      const code =
        STATUS_CODES[response.status] ?? (response.status >= 500 ? "network" : "figma_error");
      throw new FigmaError(
        code,
        detail ?? `Figma answered ${response.status} for ${method} ${path}.`,
      );
    }
    const text = await response.text();
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new FigmaError("figma_error", `Figma returned a non-JSON body for ${path}.`);
    }
  }

  private async send(
    accountId: string,
    method: string,
    url: string,
    body: unknown,
    signal?: AbortSignal,
  ) {
    const token = await this.tokens.accessToken(accountId);
    const headers: Record<string, string> = {
      Accept: "application/json",
      ...this.tokens.headerFor(accountId, token),
    };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    try {
      return await this.fetchImpl(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: withTimeout(signal),
      });
    } catch (error) {
      throw signal?.aborted ? cancelledError() : networkError(error);
    }
  }
}

async function errorDetail(response: Response): Promise<string | null> {
  try {
    const parsed = JSON.parse(await response.text()) as { err?: unknown; message?: unknown };
    for (const value of [parsed.err, parsed.message])
      if (typeof value === "string" && value) return value;
  } catch {
    // Non-JSON error pages carry no usable detail.
  }
  return null;
}

function withTimeout(signal: AbortSignal | undefined): AbortSignal {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

export function cancelledError(): FigmaError {
  return new FigmaError("cancelled", "Import cancelled.");
}

function networkError(error: unknown): FigmaError {
  return new FigmaError(
    "network",
    `Could not reach Figma: ${error instanceof Error ? error.message : String(error)}`,
  );
}

/** A file key from a key or any figma.com file URL (`/file/`, `/design/`, branch URLs). */
export function parseFigmaFileKey(input: string): string | null {
  const text = input.trim();
  if (/^[A-Za-z0-9]{10,64}$/.test(text)) return text;
  try {
    const url = new URL(text);
    if (!/(^|\.)figma\.com$/.test(url.hostname)) return null;
    const parts = url.pathname.split("/").filter(Boolean);
    const branch = parts.indexOf("branch");
    if (branch !== -1 && parts[branch + 1]) return parts[branch + 1];
    const index = parts.findIndex((part) => part === "file" || part === "design");
    return index !== -1 && parts[index + 1] ? parts[index + 1] : null;
  } catch {
    return null;
  }
}

/** A team id from an id or a `figma.com/files/team/<id>/…` URL. */
export function parseFigmaTeamId(input: string): string | null {
  const text = input.trim();
  if (/^\d{5,30}$/.test(text)) return text;
  const match = /\/team\/(\d+)/.exec(text);
  return match ? match[1] : null;
}
