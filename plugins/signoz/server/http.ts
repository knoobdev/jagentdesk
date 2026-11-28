import { SignozError } from "./errors.js";

// One HTTP exchange with a SigNoz instance. Auth headers are passed in by the caller and never
// logged or copied into errors. SigNoz answers `{status:"success",data}` on most routes,
// `{status:"error",error:{type,code,message}}` on new ones, `{status:"error",errorType,error}` on
// the query-service ones, and a bare array on `/api/v1/listErrors`.

export const DEFAULT_TIMEOUT_MS = 30_000;

export interface SignozHttpRequest {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** Path after the base URL, starting with `/api/`. */
  path: string;
  query?: Record<string, string | number | boolean | undefined | null>;
  body?: unknown;
  headers?: Record<string, string>;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface SignozHttpResponse {
  status: number;
  body: unknown;
}

export type SignozFetch = typeof fetch;

export function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new SignozError("invalid_input", `Not a URL: ${trimmed}`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new SignozError("invalid_input", "The SigNoz URL must start with http:// or https://");
  }
  url.hash = "";
  url.search = "";
  // A link to a page inside SigNoz (…/login, …/services) keeps only the base.
  const path = url.pathname
    .replace(/\/+$/u, "")
    .replace(/\/(login|home|services|traces-explorer|logs.*|dashboard.*|alerts.*)$/u, "");
  return `${url.origin}${path.replace(/\/+$/u, "")}`;
}

function buildUrl(baseUrl: string, request: SignozHttpRequest): string {
  const url = new URL(`${baseUrl}${request.path}`);
  for (const [key, value] of Object.entries(request.query ?? {})) {
    if (value !== undefined && value !== null && value !== "")
      url.searchParams.set(key, String(value));
  }
  return url.toString();
}

/** SigNoz's own message for a failed response, if it sent one. */
export function signozErrorMessage(body: unknown): string | null {
  if (!body || typeof body !== "object") return typeof body === "string" && body ? body : null;
  const record = body as Record<string, unknown>;
  const error = record.error;
  if (error && typeof error === "object") {
    const nested = error as { message?: unknown; errors?: unknown };
    const details = Array.isArray(nested.errors)
      ? nested.errors
          .map((entry) =>
            entry && typeof entry === "object" ? (entry as { message?: unknown }).message : null,
          )
          .filter((message): message is string => typeof message === "string" && message !== "")
      : [];
    const head = typeof nested.message === "string" ? nested.message : null;
    return [head, ...details].filter(Boolean).join(": ") || null;
  }
  if (typeof error === "string" && error) return error;
  if (typeof record.message === "string" && record.message) return record.message;
  return null;
}

export async function signozRequest(
  fetchImpl: SignozFetch,
  baseUrl: string,
  request: SignozHttpRequest,
): Promise<SignozHttpResponse> {
  const controller = new AbortController();
  const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  request.signal?.addEventListener("abort", onAbort, { once: true });
  let response: Response;
  try {
    response = await fetchImpl(buildUrl(baseUrl, request), {
      method: request.method,
      headers: {
        Accept: "application/json",
        ...(request.body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...request.headers,
      },
      body: request.body !== undefined ? JSON.stringify(request.body) : undefined,
      signal: controller.signal,
      redirect: "manual",
    });
  } catch (error) {
    const reason =
      controller.signal.aborted && !request.signal?.aborted
        ? `timed out after ${Math.round(timeoutMs / 1000)} s`
        : describeNetworkError(error);
    throw new SignozError("unreachable", `Can't reach SigNoz at ${baseUrl}: ${reason}`);
  } finally {
    clearTimeout(timer);
    request.signal?.removeEventListener("abort", onAbort);
  }
  const text = await response.text();
  let body: unknown = text;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  } else {
    body = null;
  }
  return { status: response.status, body };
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

/** The `data` of a success envelope, or the body itself for routes without one. */
export function unwrapData(body: unknown): unknown {
  if (body && typeof body === "object" && !Array.isArray(body)) {
    const record = body as Record<string, unknown>;
    if (record.status === "success" && "data" in record) return record.data;
  }
  return body;
}

/** Throws a SignozError for a non-2xx response (401 is left to the auth layer). */
export function expectOk(response: SignozHttpResponse, what: string): unknown {
  const { status, body } = response;
  if (status >= 200 && status < 300) {
    if (body && typeof body === "object" && (body as { status?: unknown }).status === "error") {
      throw new SignozError(
        "signoz_error",
        `${what}: ${signozErrorMessage(body) ?? "SigNoz error"}`,
        status,
      );
    }
    return unwrapData(body);
  }
  const message = signozErrorMessage(body) ?? `HTTP ${status}`;
  if (status >= 300 && status < 400) {
    throw new SignozError(
      "unreachable",
      `${what}: SigNoz redirected (HTTP ${status}); check the URL (a proxy login page in front of SigNoz is not supported)`,
      status,
    );
  }
  if (status === 401) throw new SignozError("unauthorized", `${what}: ${message}`, status);
  if (status === 403) throw new SignozError("forbidden", `${what}: ${message}`, status);
  if (status === 404 || status === 405)
    throw new SignozError("not_found", `${what}: ${message}`, status);
  if (status === 501) throw new SignozError("unsupported", `${what}: ${message}`, status);
  if (status === 400 || status === 422)
    throw new SignozError("invalid_input", `${what}: ${message}`, status);
  if (status >= 500) throw new SignozError("signoz_error", `${what}: ${message}`, status);
  throw new SignozError("signoz_error", `${what}: ${message}`, status);
}
