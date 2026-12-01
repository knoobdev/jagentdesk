import type { SecretStore } from "../../../packages/server/src/server/plugins/builtin/host-api.js";

// Tokens, refresh tokens, client registrations and API key/header/env values of one server, in
// the daemon secret store under `mcp-manager/<id>/…` (ADR-0078 §6). Nothing here reaches the
// wire, a log line, a timeline item or the model; known values are also scrubbed from logs.

const OAUTH_TOKENS = "oauth.tokens";
const OAUTH_CLIENT = "oauth.client";

function key(id: string, name: string): string {
  return `mcp-manager/${id}/${name}`;
}

export class McpSecrets {
  /** Values seen this run, for log redaction. */
  private readonly known = new Set<string>();

  constructor(private readonly store: SecretStore) {}

  private remember(value: string | null): string | null {
    if (value && value.length >= 4) this.known.add(value);
    return value;
  }

  async value(id: string, field: string): Promise<string | null> {
    return this.remember(await this.store.get(key(id, `value.${field}`)));
  }

  async setValue(id: string, field: string, value: string): Promise<void> {
    if (value) {
      this.remember(value);
      await this.store.set(key(id, `value.${field}`), value);
    } else await this.store.delete(key(id, `value.${field}`));
  }

  async json<T>(id: string, name: "oauth.tokens" | "oauth.client"): Promise<T | undefined> {
    const raw = await this.store.get(key(id, name));
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as T;
    this.rememberJson(parsed);
    return parsed;
  }

  async setJson(id: string, name: "oauth.tokens" | "oauth.client", value: unknown): Promise<void> {
    this.rememberJson(value);
    await this.store.set(key(id, name), JSON.stringify(value));
  }

  async deleteOAuth(id: string): Promise<void> {
    await this.store.delete(key(id, OAUTH_TOKENS));
  }

  /** Remove: every value of the server, including its client registration. */
  async deleteAll(id: string, fieldNames: readonly string[]): Promise<void> {
    await this.store.delete(key(id, OAUTH_TOKENS));
    await this.store.delete(key(id, OAUTH_CLIENT));
    for (const field of fieldNames) await this.store.delete(key(id, `value.${field}`));
  }

  private rememberJson(value: unknown): void {
    if (!value || typeof value !== "object") return;
    for (const [name, entry] of Object.entries(value as Record<string, unknown>)) {
      if (typeof entry !== "string") continue;
      if (/token|secret|code|password|key/iu.test(name)) this.remember(entry);
    }
  }

  /** Replaces every known secret value and common token shapes with `[redacted]`. */
  redact(text: string): string {
    let out = text;
    for (const value of this.known)
      if (out.includes(value)) out = out.split(value).join("[redacted]");
    return redactPatterns(out);
  }
}

const PATTERNS: readonly RegExp[] = [
  /(authorization\s*[:=]\s*)(bearer|basic)?\s*[^\s"',;]+/giu,
  /(bearer\s+)[A-Za-z0-9._~+/=-]{8,}/giu,
  /((?:access|refresh|id)_token["']?\s*[:=]\s*["']?)[^"'\s,&}]+/giu,
  /((?:api[_-]?key|client_secret|code_verifier|password|token)["']?\s*[:=]\s*["']?)[^"'\s,&}]+/giu,
  /([?&](?:code|access_token|token|key|api_key)=)[^&\s"']+/giu,
];

export function redactPatterns(text: string): string {
  let out = text;
  for (const pattern of PATTERNS)
    out = out.replace(pattern, (_match, prefix: string) => `${prefix}[redacted]`);
  return out;
}
