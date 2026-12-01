// Ids and agent-facing tool names (spec 46.2, ADR-0078 §3).

const MAX_ID_LENGTH = 24;
const MAX_TOOL_NAME_LENGTH = 64;

/** `[a-z0-9_]`, starts with a letter, at most 24 characters. */
export function slugifyServerId(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "_")
    .replace(/^_+|_+$/gu, "")
    .slice(0, MAX_ID_LENGTH)
    .replace(/_+$/u, "");
  if (!slug) return "mcp";
  return /^[a-z]/u.test(slug) ? slug : `m_${slug}`.slice(0, MAX_ID_LENGTH);
}

/** A free id derived from `name`; `taken` holds installed ids. */
export function uniqueServerId(name: string, taken: ReadonlySet<string>): string {
  const base = slugifyServerId(name);
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = `_${n}`;
    const candidate = `${base.slice(0, MAX_ID_LENGTH - suffix.length)}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}

export function isValidServerId(id: string): boolean {
  return /^[a-z][a-z0-9_]{0,23}$/u.test(id);
}

/**
 * `mcp__<id>__<tool>`: characters outside `[A-Za-z0-9_-]` become `_`; a name over 64 characters
 * keeps its head and a short hash so two long names stay distinct.
 */
export function agentToolName(serverId: string, tool: string): string {
  const safeTool = tool.replace(/[^A-Za-z0-9_-]/gu, "_");
  const full = `mcp__${serverId}__${safeTool}`;
  if (full.length <= MAX_TOOL_NAME_LENGTH) return full;
  const hash = shortHash(tool);
  return `${full.slice(0, MAX_TOOL_NAME_LENGTH - hash.length - 1)}_${hash}`;
}

function shortHash(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).slice(0, 6);
}

const RISKY_NAME =
  /(^|[^a-z])(delete|remove|destroy|drop|send|post|publish|pay|purchase|transfer)([^a-z]|$)/iu;

/**
 * Spec 46.5: `destructiveHint: true`, or no annotations at all and a risky verb in the name, asks
 * through the permission card. `readOnlyHint: true` never asks.
 */
export function toolNeedsApproval(
  name: string,
  annotations: { readOnlyHint?: boolean; destructiveHint?: boolean } | undefined,
): boolean {
  if (annotations?.readOnlyHint === true) return false;
  if (annotations?.destructiveHint === true) return true;
  const hasHints =
    annotations !== undefined &&
    (annotations.readOnlyHint !== undefined || annotations.destructiveHint !== undefined);
  if (hasHints) return false;
  // camelCase and kebab-case: split words before matching.
  const words = name.replace(/([a-z0-9])([A-Z])/gu, "$1_$2");
  return RISKY_NAME.test(words);
}
