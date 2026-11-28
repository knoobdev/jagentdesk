// Failure reasons the app and agent tools branch on (documented in packages/protocol
// src/signoz/rpc-schemas.ts). `message` is shown to people and agents, so it never carries a
// token, key or request header.

export type SignozErrorCode =
  | "no_connection"
  | "not_found"
  | "invalid_input"
  | "sign_in_again"
  | "unauthorized"
  | "forbidden"
  | "read_only"
  | "unreachable"
  | "unsupported"
  | "signoz_error";

export class SignozError extends Error {
  constructor(
    readonly code: SignozErrorCode,
    message: string,
    /** HTTP status of the SigNoz response, when there was one. */
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = "SignozError";
  }
}

export function errorPayload(error: unknown): { error: string; errorCode: string } {
  if (error instanceof SignozError) return { error: error.message, errorCode: error.code };
  return {
    error: error instanceof Error ? error.message : String(error),
    errorCode: "signoz_error",
  };
}
