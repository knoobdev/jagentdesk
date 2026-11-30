/**
 * Per-agent cache of the tool catalog behind the stateless `/mcp/agents` endpoint. Every HTTP
 * request needs a fresh MCP server, but building the catalog (every built-in's tools, schemas,
 * plugin tools) per request made each tool call pay for it; 50 agents calling at once queued on
 * it (spec 45 A45.7).
 *
 * An entry is reused while its fingerprint is unchanged: the parts the caller passes (the agent's
 * built-in snapshot, tool policy, labels, plugin tools) compared by identity, plus a generation the
 * caller bumps on any config change. `ttlMs` bounds how long state outside the fingerprint (a
 * paired device, an SSH server opting into remote tasks) can lag in the tool list; tool handlers
 * read live state when they run.
 */
export interface AgentToolCatalogCacheOptions {
  ttlMs: number;
  maxEntries: number;
  now?: () => number;
}

interface Entry<T> {
  parts: readonly unknown[];
  generation: number;
  expiresAtMs: number;
  value: T;
}

export class AgentToolCatalogCache<T> {
  private readonly entries = new Map<string, Entry<T>>();
  private generation = 0;

  constructor(private readonly options: AgentToolCatalogCacheOptions) {}

  get(agentId: string | null, parts: readonly unknown[], build: () => T): T {
    const key = agentId ?? "";
    const now = this.options.now?.() ?? Date.now();
    const entry = this.entries.get(key);
    if (
      entry &&
      entry.generation === this.generation &&
      entry.expiresAtMs > now &&
      sameParts(entry.parts, parts)
    ) {
      // Map order doubles as recency for eviction.
      this.entries.delete(key);
      this.entries.set(key, entry);
      return entry.value;
    }
    const value = build();
    this.entries.delete(key);
    this.entries.set(key, {
      parts,
      generation: this.generation,
      expiresAtMs: now + this.options.ttlMs,
      value,
    });
    while (this.entries.size > this.options.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
    return value;
  }

  /** Drops one agent's catalog (its plugin tools changed, it closed). */
  invalidate(agentId: string): void {
    this.entries.delete(agentId);
  }

  /** Drops every catalog (config or built-in switches changed). */
  invalidateAll(): void {
    this.generation += 1;
    this.entries.clear();
  }
}

function sameParts(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((part, index) => Object.is(part, b[index]));
}
