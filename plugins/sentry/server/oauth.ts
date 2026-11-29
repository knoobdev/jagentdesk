import { createHash, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { parseTokenResponse, type TokenResponse } from "./api.js";
import { SentryError } from "./errors.js";
import { buildUrl, type SentryFetch, sentryErrorMessage, sentryRequest } from "./http.js";

// "Sign in with browser" (spec 44.1, ADR-0070 §2). Verified against Sentry 26.11.0
// (`web/frontend/oauth_device_authorization.py`, `web/frontend/oauth_token.py`,
// `models/apiapplication.py`):
//
// - Device grant (RFC 8628): `POST /oauth/device/code/ {client_id, scope}` →
//   `{device_code, user_code, verification_uri_complete, expires_in, interval}`. The browser opens
//   `verification_uri_complete`; the user only approves. The daemon polls
//   `POST /oauth/token/ grant_type=urn:ietf:params:oauth:grant-type:device_code` and handles
//   `authorization_pending`, `slow_down`, `access_denied`, `expired_token`. Public clients need no
//   secret. No loopback port.
// - Authorization code + PKCE (S256), when the device route answers 404 (older Sentry): a one-shot
//   listener on 127.0.0.1:<ephemeral>/sentry/callback. Sentry accepts any loopback port when the
//   registered redirect URI has none (RFC 8252 §7.3).
//
// Either flow gives up after 5 minutes. Tokens never leave this module except to the service.

export const FLOW_TIMEOUT_MS = 5 * 60_000;
export const REDIRECT_URI = "http://127.0.0.1/sentry/callback";
export const OAUTH_SCOPES = [
  "org:read",
  "project:read",
  "team:read",
  "member:read",
  "event:read",
  "event:write",
  "alerts:read",
];

export const SUCCESS_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>JAgentDesk</title>
<style>body{font-family:-apple-system,system-ui,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;background:#f6f6f8;color:#1f1f24}</style>
</head><body><h1>Connected to JAgentDesk. You can close this tab.</h1></body></html>`;

function failurePage(message: string): string {
  const safe = message.replace(/[<>&"]/gu, (char) => `&#${char.charCodeAt(0)};`);
  return `<!doctype html><html><head><meta charset="utf-8"><title>JAgentDesk</title></head><body style="font-family:system-ui,sans-serif;text-align:center;padding-top:20vh"><h1>Sign-in did not finish</h1><p>${safe}</p><p>You can close this tab and try again in JAgentDesk.</p></body></html>`;
}

export interface OAuthClient {
  clientId: string;
  clientSecret: string | null;
}

export interface StartedFlow {
  mode: "device" | "loopback";
  openUrl: string;
  userCode: string | null;
  expiresAt_ms: number;
  /** Resolves with the token, or rejects with a SentryError (`cancelled`, `timeout`, `denied`, …). */
  result: Promise<TokenResponse>;
  cancel(): void;
}

export interface FlowOptions {
  baseUrl: string;
  client: OAuthClient;
  fetch: SentryFetch;
  timeoutMs?: number;
  scopes?: string[];
  /** Tests: shorten the device polling interval. */
  minPollIntervalMs?: number;
}

function clientForm(client: OAuthClient): Record<string, string> {
  return client.clientSecret
    ? { client_id: client.clientId, client_secret: client.clientSecret }
    : { client_id: client.clientId };
}

/** Device grant when Sentry has it, PKCE loopback otherwise. */
export async function startBrowserFlow(options: FlowOptions): Promise<StartedFlow> {
  const device = await startDeviceFlow(options);
  return device ?? startLoopbackFlow(options);
}

/** Null when this Sentry has no device authorization endpoint. */
export async function startDeviceFlow(options: FlowOptions): Promise<StartedFlow | null> {
  const scopes = options.scopes ?? OAUTH_SCOPES;
  const response = await sentryRequest(options.fetch, options.baseUrl, {
    method: "POST",
    path: "/oauth/device/code/",
    form: { client_id: options.client.clientId, scope: scopes.join(" ") },
  });
  if (response.status === 404 || response.status === 405) return null;
  const body = (response.body ?? {}) as Record<string, unknown>;
  if (response.status !== 200 || typeof body.device_code !== "string") {
    throw codeError(response.status, response.body, "Starting the Sentry sign-in");
  }
  const deviceCode = body.device_code;
  const userCode = typeof body.user_code === "string" ? body.user_code : null;
  const openUrl =
    typeof body.verification_uri_complete === "string"
      ? body.verification_uri_complete
      : String(body.verification_uri ?? "");
  const timeoutMs = Math.min(
    options.timeoutMs ?? FLOW_TIMEOUT_MS,
    typeof body.expires_in === "number" ? body.expires_in * 1000 : FLOW_TIMEOUT_MS,
  );
  const expiresAt_ms = Date.now() + timeoutMs;
  let intervalMs = Math.max(
    options.minPollIntervalMs ?? 1_000,
    (typeof body.interval === "number" ? body.interval : 5) * 1000,
  );
  let cancelled = false;
  let wake: () => void = () => undefined;
  const woken = new Promise<void>((resolve) => {
    wake = resolve;
  });
  const sleep = (ms: number) =>
    Promise.race([new Promise<void>((resolve) => setTimeout(resolve, ms).unref?.()), woken]);
  const result = (async () => {
    for (;;) {
      await sleep(intervalMs);
      if (cancelled) throw new SentryError("cancelled", "Sign-in was cancelled");
      if (Date.now() >= expiresAt_ms)
        throw new SentryError("timeout", "Sign-in was cancelled: it timed out after 5 minutes");
      const poll = await sentryRequest(options.fetch, options.baseUrl, {
        method: "POST",
        path: "/oauth/token/",
        form: {
          grant_type: "urn:ietf:params:oauth:grant-type:device_code",
          device_code: deviceCode,
          ...clientForm(options.client),
        },
      });
      if (poll.status === 200) {
        const token = parseTokenResponse(poll.body);
        if (!token) throw new SentryError("sentry_error", "Sentry returned no token");
        return token;
      }
      const code = (poll.body as { error?: unknown } | null)?.error;
      if (code === "authorization_pending") continue;
      if (code === "slow_down") {
        intervalMs += 5_000;
        continue;
      }
      if (code === "access_denied")
        throw new SentryError("denied", "Sign-in was cancelled: access was denied in Sentry");
      if (code === "expired_token")
        throw new SentryError("timeout", "Sign-in was cancelled: the code expired");
      throw codeError(poll.status, poll.body, "Finishing the Sentry sign-in");
    }
  })();
  return {
    mode: "device",
    openUrl,
    userCode,
    expiresAt_ms,
    result,
    cancel() {
      cancelled = true;
      wake();
    },
  };
}

function base64Url(buffer: Buffer): string {
  return buffer.toString("base64").replace(/\+/gu, "-").replace(/\//gu, "_").replace(/=+$/u, "");
}

export async function startLoopbackFlow(options: FlowOptions): Promise<StartedFlow> {
  const scopes = options.scopes ?? OAUTH_SCOPES;
  const state = base64Url(randomBytes(24));
  const verifier = base64Url(randomBytes(48));
  const challenge = base64Url(createHash("sha256").update(verifier).digest());
  const timeoutMs = options.timeoutMs ?? FLOW_TIMEOUT_MS;
  const expiresAt_ms = Date.now() + timeoutMs;
  let settle: { resolve(token: TokenResponse): void; reject(error: Error): void } | null = null;
  const result = new Promise<TokenResponse>((resolve, reject) => {
    settle = { resolve, reject };
  });
  let done = false;
  let redirectUri = "";
  const server: Server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== "/sentry/callback" || done) {
      response.writeHead(404).end();
      return;
    }
    const page = (status: number, html: string) => {
      response.writeHead(status, { "Content-Type": "text/html; charset=utf-8" }).end(html);
    };
    if (url.searchParams.get("state") !== state) {
      page(400, failurePage("The sign-in response did not match this request."));
      return;
    }
    const error = url.searchParams.get("error");
    const code = url.searchParams.get("code");
    if (error || !code) {
      page(
        400,
        failurePage(error === "access_denied" ? "Access was denied." : (error ?? "No code")),
      );
      finish(
        new SentryError(
          error === "access_denied" ? "denied" : "sentry_error",
          `Sign-in was cancelled: ${error ?? "Sentry sent no code"}`,
        ),
      );
      return;
    }
    done = true;
    void sentryRequest(options.fetch, options.baseUrl, {
      method: "POST",
      path: "/oauth/token/",
      form: {
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        code_verifier: verifier,
        ...clientForm(options.client),
      },
    })
      .then((exchange) => {
        const token = exchange.status === 200 ? parseTokenResponse(exchange.body) : null;
        if (!token) throw codeError(exchange.status, exchange.body, "Finishing the Sentry sign-in");
        page(200, SUCCESS_PAGE);
        finish(token);
        return undefined;
      })
      .catch((caught: unknown) => {
        const failure =
          caught instanceof SentryError ? caught : new SentryError("sentry_error", String(caught));
        page(502, failurePage(failure.message));
        finish(failure);
      });
  });
  const timer = setTimeout(
    () => finish(new SentryError("timeout", "Sign-in was cancelled: it timed out after 5 minutes")),
    timeoutMs,
  );
  function finish(outcome: TokenResponse | Error): void {
    done = true;
    clearTimeout(timer);
    server.close();
    server.closeAllConnections?.();
    if (outcome instanceof Error) settle?.reject(outcome);
    else settle?.resolve(outcome);
  }
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const port = (server.address() as AddressInfo).port;
  redirectUri = `http://127.0.0.1:${port}/sentry/callback`;
  const openUrl = buildUrl(options.baseUrl, {
    path: "/oauth/authorize/",
    query: {
      response_type: "code",
      client_id: options.client.clientId,
      redirect_uri: redirectUri,
      scope: scopes.join(" "),
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
    },
  });
  return {
    mode: "loopback",
    openUrl,
    userCode: null,
    expiresAt_ms,
    result,
    cancel() {
      finish(new SentryError("cancelled", "Sign-in was cancelled"));
    },
  };
}

function codeError(status: number, body: unknown, what: string): SentryError {
  const detail = sentryErrorMessage(body) ?? `HTTP ${status}`;
  const code = (body as { error?: unknown } | null)?.error;
  if (code === "invalid_client" || status === 401) {
    return new SentryError(
      "invalid_input",
      `${what}: Sentry did not accept the Client ID or Client Secret (${detail})`,
      status,
    );
  }
  if (code === "invalid_scope")
    return new SentryError("invalid_input", `${what}: ${detail}`, status);
  return new SentryError("sentry_error", `${what}: ${detail}`, status);
}
