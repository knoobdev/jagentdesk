export function rpcErrorCode(error: unknown): string | null {
  if (error && typeof error === "object" && "code" in error && typeof error.code === "string")
    return error.code;
  return null;
}

/** The daemon's own text: `DaemonRpcError.message` also carries `requestType=… code=…`. */
export function rpcErrorMessage(error: unknown): string {
  if (error && typeof error === "object" && "userMessage" in error) {
    const message = (error as { userMessage: unknown }).userMessage;
    if (typeof message === "string" && message) return message;
  }
  return error instanceof Error ? error.message : String(error);
}

/**
 * The session lacks the permission the RPC needs. The daemon's session gate answers
 * `access_denied` (spec 07.11.2); a routed or link-level refusal answers `permission_denied`.
 */
export function isAccessDenied(error: unknown): boolean {
  const code = rpcErrorCode(error);
  return code === "access_denied" || code === "permission_denied";
}
