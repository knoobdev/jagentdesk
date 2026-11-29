import { SentryError } from "./errors.js";

// One HTTP exchange with a Sentry instance. Auth headers are passed in by the caller and never
// logged or copied into errors. Sentry answers JSON; failures carry `{detail}` (a string or
// `{message, code}`), field errors as `{field: [messages]}`, OAuth errors as
// `{error, error_description}`. Pagination is the `Link` header, totals `X-Hits`.

export const DEFAULT_TIMEOUT_MS = 30_000;

export type QueryValue =
  | string
  | number
  | boolean
  | undefined
  | null
  | readonly (string | number)[];

export interface SentryHttpRequest {
  method: "GET" | "POST" | "PUT" | "DELETE";
  /** Path after the base URL, starting with `/api/0/` or `/oauth/`. */
  path: string;
  query?: Record<string, QueryValue>;
  /** JSON body. */
  body?: unknown;
  /** `application/x-www-form-urlencoded` body (OAuth endpoints). */
  form?: Record<string, string>;
  headers?: Record<string, string>;
  timeoutMs?: number;
  /** Use this origin instead of the connection's (organization region URL on sentry.io). */
  baseUrl?: string;
}

export interface SentryHttpResponse {
  status: number;
  body: unknown;
  headers: Headers;
}

export type SentryFetch = typeof fetch;

export function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new SentryError("invalid_input", `Not a URL: ${trimmed}`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new SentryError("invalid_input", "The Sentry URL must start with http:// or https://");
  }
  url.hash = "";
  url.search = "";
  // A link to a page inside Sentry (…/organizations/acme/issues/) keeps only the base.
  const path = url.pathname
    .replace(/\/+$/u, "")
    .replace(/\/(organizations|settings|issues|auth|api)(\/.*)?$/u, "");
  // `acme.sentry.io` (customer domain) and `us.sentry.io` (region) share one API host.
  if (/(^|\.)sentry\.io$/u.test(url.hostname) && url.protocol === "https:") {
    return "https://sentry.io";
  }
  return `${url.origin}${path.replace(/\/+$/u, "")}`;
}

export function buildUrl(baseUrl: string, request: Pick<SentryHttpRequest, "path" | "query">) {
  const url = new URL(`${baseUrl}${request.path}`);
  for (const [key, value] of Object.entries(request.query ?? {})) {
    if (value === undefined || value === null || value === "") continue;
    if (Array.isArray(value)) {
      for (const entry of value) url.searchParams.append(key, String(entry));
    } else {
      url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
}

/** Sentry's own message for a failed response, if it sent one. */
export function sentryErrorMessage(body: unknown): string | null {
  if (typeof body === "string") return body.trim() ? body.trim().slice(0, 300) : null;
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  const detail = record.detail;
  if (typeof detail === "string" && detail) return detail;
  if (detail && typeof detail === "object") {
    const message = (detail as { message?: unknown }).message;
    if (typeof message === "string" && message) return message;
  }
  if (typeof record.error_description === "string" && record.error_description)
    return record.error_description;
  if (typeof record.error === "string" && record.error) return record.error;
  const fields = Object.entries(record)
    .filter(([, value]) => Array.isArray(value) && value.every((item) => typeof item === "string"))
    .map(([key, value]) => `${key}: ${(value as string[]).join(" ")}`);
  return fields.length > 0 ? fields.join("; ") : null;
}

export async function sentryRequest(
  fetchImpl: SentryFetch,
  baseUrl: string,
  request: SentryHttpRequest,
): Promise<SentryHttpResponse> {
  const controller = new AbortController();
  const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const origin = request.baseUrl ?? baseUrl;
  let response: Response;
  try {
    const headers: Record<string, string> = { Accept: "application/json", ...request.headers };
    let body: string | undefined;
    if (request.form) {
      headers["Content-Type"] = "application/x-www-form-urlencoded";
      body = new URLSearchParams(request.form).toString();
    } else if (request.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(request.body);
    }
    response = await fetchImpl(buildUrl(origin, request), {
      method: request.method,
      headers,
      body,
      signal: controller.signal,
      redirect: "manual",
    });
  } catch (error) {
    const reason = controller.signal.aborted
      ? `timed out after ${Math.round(timeoutMs / 1000)} s`
      : describeNetworkError(error);
    throw new SentryError("unreachable", `Can't reach Sentry at ${origin}: ${reason}`);
  } finally {
    clearTimeout(timer);
  }
  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  return { status: response.status, body, headers: response.headers };
}

function describeNetworkError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = (error as { cause?: unknown }).cause;
  if (cause && typeof cause === "object") {
    const code = (cause as { code?: unknown }).code;
    const message = (cause as { message?: unknown }).message;
    if (typeof code === "string" && typeof message === "string") return `${code} ${message}`;
    if (typeof message === "string") return message;
  }
  return error.message;
}

/** Throws a SentryError for a non-2xx response (401 is mapped by the auth layer first). */
export function expectOk(response: SentryHttpResponse, what: string): unknown {
  const { status, body } = response;
  if (status >= 200 && status < 300) return body;
  const message = sentryErrorMessage(body) ?? `HTTP ${status}`;
  if (status >= 300 && status < 400) {
    throw new SentryError(
      "unreachable",
      `${what}: Sentry redirected (HTTP ${status}); check the URL (a proxy login page in front of Sentry is not supported)`,
      status,
    );
  }
  if (status === 401) throw new SentryError("unauthorized", `${what}: ${message}`, status);
  if (status === 403) throw new SentryError("forbidden", `${what}: ${message}`, status);
  if (status === 404) throw new SentryError("not_found", `${what}: ${message}`, status);
  if (status === 405 || status === 501)
    throw new SentryError("unsupported", `${what}: ${message}`, status);
  if (status === 429)
    throw new SentryError("rate_limited", `${what}: Sentry rate limit (${message})`, status);
  if (status === 400 || status === 409 || status === 422)
    throw new SentryError("invalid_input", `${what}: ${message}`, status);
  throw new SentryError("sentry_error", `${what}: ${message}`, status);
}

/** `cursor` of the `rel="next"` link when Sentry says more results exist. */
export function nextCursor(headers: Headers): string | null {
  const link = headers.get("link");
  if (!link) return null;
  for (const part of link.split(/,(?=\s*<)/u)) {
    if (!/rel="next"/u.test(part)) continue;
    if (!/results="true"/u.test(part)) return null;
    const match = /cursor="([^"]+)"/u.exec(part);
    return match ? match[1] : null;
  }
  return null;
}

export function hits(headers: Headers): number | null {
  const raw = headers.get("x-hits");
  if (!raw) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}
