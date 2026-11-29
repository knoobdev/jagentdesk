// Failure reasons the app and agent tools branch on (documented in packages/protocol
// src/sentry/rpc-schemas.ts). `message` is shown to people and agents, so it never carries a
// token, client secret or request header.

export type SentryErrorCode =
  | "no_connection"
  | "no_organization"
  | "not_found"
  | "invalid_input"
  | "sign_in_again"
  | "unauthorized"
  | "forbidden"
  | "read_only"
  | "unreachable"
  | "unsupported"
  | "rate_limited"
  | "sentry_error"
  | "cancelled"
  | "timeout"
  | "denied";

export class SentryError extends Error {
  constructor(
    readonly code: SentryErrorCode,
    message: string,
    /** HTTP status of the Sentry response, when there was one. */
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = "SentryError";
  }
}

export function errorPayload(error: unknown): { error: string; errorCode: string } {
  if (error instanceof SentryError) return { error: error.message, errorCode: error.code };
  return {
    error: error instanceof Error ? error.message : String(error),
    errorCode: "sentry_error",
  };
}
