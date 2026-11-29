// PII masking for agent results (ADR-0070 §4). Unless the connection has `showPiiToAgents`, every
// value that reaches a model has emails and IP addresses replaced, user identity fields masked,
// and request bodies, cookies and credential-bearing headers dropped. The cockpit is not masked.

export const MASK = "[masked]";

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/giu;
const IPV4 = /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/gu;
const IPV6 = /\b(?:[0-9a-f]{1,4}:){4,7}[0-9a-f]{1,4}\b/giu;
/** Card-like digit runs (13–19 digits, optional separators). */
const CARD = /\b(?:\d[ -]?){12,18}\d\b/gu;

const USER_KEYS = new Set(["email", "ip_address", "ip", "username", "name", "geo"]);
const SECRET_HEADER =
  /^(authorization|cookie|set-cookie|x-api-key|x-auth-token|proxy-authorization)$/iu;
const SECRET_KEY =
  /(password|passwd|secret|token|api[_-]?key|authorization|cookie|session|card|cvv)/iu;

export function maskText(value: string): string {
  return value.replace(EMAIL, MASK).replace(IPV4, MASK).replace(IPV6, MASK).replace(CARD, MASK);
}

/** Masks a JSON-like value in place-free fashion. `path` is the key chain from the root. */
export function maskValue(value: unknown, path: readonly string[] = []): unknown {
  if (typeof value === "string") return maskText(value);
  if (Array.isArray(value)) return value.map((entry) => maskValue(entry, path));
  if (!value || typeof value !== "object") return value;
  const parent = path.at(-1) ?? "";
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (parent === "user" && USER_KEYS.has(key) && entry !== null && entry !== "") {
      out[key] = MASK;
      continue;
    }
    if (parent === "request" && (key === "data" || key === "cookies") && entry) {
      out[key] = MASK;
      continue;
    }
    if (parent === "headers" && SECRET_HEADER.test(key)) {
      out[key] = MASK;
      continue;
    }
    if (parent === "vars" && SECRET_KEY.test(key)) {
      out[key] = MASK;
      continue;
    }
    out[key] = maskValue(entry, [...path, key]);
  }
  return out;
}

/** Tags whose value identifies a person (`user`, `user.email`, `user.ip`, …). */
export function isUserTag(key: string): boolean {
  return key === "user" || key.startsWith("user.") || key === "ip" || key === "client_ip";
}
