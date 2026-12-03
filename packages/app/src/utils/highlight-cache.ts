import type { HighlightToken } from "@jagentdesk/highlight";
import { highlighter } from "./highlighter";

// Shared, theme-independent tokenization + cache for syntax highlighting.
// Used by markdown code blocks, file preview, and tool-call detail blocks
// (Edit diff / Write / Read). Colors are applied at render time, so the cache
// key is just (filename, code) and one entry serves both light and dark.

export interface KeyedToken {
  key: string;
  token: HighlightToken;
}

export interface KeyedLine {
  key: string;
  tokens: KeyedToken[];
}

// Above this, highlighting a whole document on the main thread risks a visible
// stall when a large Read/Write block is expanded. Callers fall back to plain
// monospace text. Generous enough to cover the vast majority of real blocks.
export const MAX_HIGHLIGHT_CHARS = 100_000;

// Bounded by entry count and by the total source length held (spec 47.1 "bounded data"): token
// arrays cost several times their source, so 200 blocks near MAX_HIGHLIGHT_CHARS would otherwise
// keep hundreds of megabytes alive.
const TOKENIZATION_CACHE_ENTRIES = 200;
const TOKENIZATION_CACHE_CHARS = 2_000_000;

class LRUCache<K, V> {
  private readonly map = new Map<K, { value: V; weight: number }>();
  private weight = 0;
  constructor(
    private readonly maxEntries: number,
    private readonly maxWeight: number,
  ) {}

  get(key: K): V | undefined {
    const entry = this.map.get(key);
    if (entry === undefined) return undefined;
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  set(key: K, value: V, weight: number): void {
    const existing = this.map.get(key);
    if (existing) {
      this.map.delete(key);
      this.weight -= existing.weight;
    }
    this.map.set(key, { value, weight });
    this.weight += weight;
    while (this.map.size > this.maxEntries || (this.weight > this.maxWeight && this.map.size > 1)) {
      const oldest = this.map.keys().next();
      if (oldest.done) break;
      const evicted = this.map.get(oldest.value);
      this.map.delete(oldest.value);
      this.weight -= evicted?.weight ?? 0;
    }
  }
}

const tokenizationCache = new LRUCache<string, HighlightToken[][]>(
  TOKENIZATION_CACHE_ENTRIES,
  TOKENIZATION_CACHE_CHARS,
);

// Tokenize `code` to per-line tokens, cached. Returns null when the filename is absent,
// the input exceeds the size cap, or parsing throws.
export function tokenizeToLines(code: string, filename: string | null): HighlightToken[][] | null {
  if (!filename) return null;
  if (code.length > MAX_HIGHLIGHT_CHARS) return null;
  const cacheKey = `${filename.length}:${filename}${code}`;
  const cached = tokenizationCache.get(cacheKey);
  if (cached) return cached;
  let lines: HighlightToken[][];
  try {
    lines = highlighter().highlightCode(code, filename);
  } catch {
    return null;
  }
  tokenizationCache.set(cacheKey, lines, cacheKey.length);
  return lines;
}

function toKeyedLine(tokens: HighlightToken[], lineIndex: number): KeyedLine {
  return {
    key: `line-${lineIndex}`,
    tokens: tokens.map((token, tokenIndex) => ({
      key: `${lineIndex}-${tokenIndex}`,
      token,
    })),
  };
}

export function highlightToKeyedLines(code: string, filename: string | null): KeyedLine[] | null {
  const lines = tokenizeToLines(code, filename);
  return lines ? lines.map(toKeyedLine) : null;
}
