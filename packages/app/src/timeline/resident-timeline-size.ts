import type { StreamItem } from "@/types/stream";

// Rows are immutable and shared between the store, the replica and the render caches, so each
// row is measured once. A row is anything from a 20-character status line to a 64K-character
// tool output, which is why the resident bound counts text, not rows.
const rowTextCache = new WeakMap<StreamItem, number>();
const MAX_DEPTH = 8;

function measureValue(value: unknown, depth: number): number {
  if (typeof value === "string") return value.length;
  if (depth >= MAX_DEPTH || value === null || typeof value !== "object") return 0;
  if (value instanceof Date) return 0;
  let total = 0;
  if (Array.isArray(value)) {
    for (const entry of value) total += measureValue(entry, depth + 1);
    return total;
  }
  for (const key in value) {
    total += measureValue((value as Record<string, unknown>)[key], depth + 1);
  }
  return total;
}

/** Characters of text a timeline row holds (strings anywhere in it, UTF-16 units). */
export function estimateTimelineRowText(item: StreamItem): number {
  const cached = rowTextCache.get(item);
  if (cached !== undefined) return cached;
  const measured = measureValue(item, 0);
  rowTextCache.set(item, measured);
  return measured;
}

export function estimateTimelineText(rows: readonly StreamItem[] | undefined): number {
  if (!rows) return 0;
  let total = 0;
  for (const row of rows) total += estimateTimelineRowText(row);
  return total;
}
