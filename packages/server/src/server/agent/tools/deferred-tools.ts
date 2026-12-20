import { serializeJAgentDeskToolInputParameters } from "./jagentdesk-tool-serialization.js";
import type { JAgentDeskToolCatalog, JAgentDeskToolDefinition } from "./types.js";

/**
 * Deferred tools: the agent is given a small fixed set of tools plus `find_tools` and `call_tool`,
 * instead of every tool the host has. The full catalog is 26k to 39k tokens of names and schemas
 * on every request; small models cannot even hold it, and larger ones pick worse from two hundred
 * tools than from twenty. The model searches for a tool when it needs one, in its own words, and
 * runs it through `call_tool`, which goes down the same path (and the same permission cards) as a
 * direct call. The listed set never changes during a conversation, so the provider's prompt cache
 * is not disturbed. On when `JAGENTDESK_DEFER_TOOLS=1`.
 */

export const FIND_TOOLS_TOOL = "find_tools";
export const CALL_TOOL_TOOL = "call_tool";

/** Always listed: what an agent needs in almost every session. */
export const CORE_TOOL_NAMES: ReadonlySet<string> = new Set([
  "update_session_ledger",
  "report_progress",
  "project_map",
  "find_symbol",
  "file_outline",
  "create_terminal",
  "send_terminal_keys",
  "capture_terminal",
  "list_terminals",
  "create_agent",
  "get_agent_status",
  "export_handoff",
  "remote_run",
  "remote_job_output",
  "turn_on_host_tools",
  "search_memory",
  "remember",
]);

export function deferredToolsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.JAGENTDESK_DEFER_TOOLS === "1";
}

/** Lowercased word stems: "containers" and "container", "running" and "run" meet. */
function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length >= 2)
    .map((word) => word.replace(/(ing|ed|es|s)$/, (suffix) => (word.length - suffix.length >= 3 ? "" : suffix)))
    .map((word) => word.replace(/(.)\1$/, "$1"));
}

function firstSentence(text: string): string {
  const end = text.search(/[.!?](\s|$)/);
  return end < 0 ? text : text.slice(0, end);
}

/** "browser (32), jira (31), device (21), …": what exists behind find_tools. */
export function describeDeferredGroups(tools: Iterable<JAgentDeskToolDefinition>): string {
  const groups = new Map<string, number>();
  for (const tool of tools) {
    if (CORE_TOOL_NAMES.has(tool.name)) continue;
    const group = tool.name.split("_")[0]!;
    groups.set(group, (groups.get(group) ?? 0) + 1);
  }
  return [...groups]
    .toSorted((a, b) => b[1] - a[1])
    .map(([group, count]) => `${group} (${count})`)
    .join(", ");
}

/**
 * Tools ranked for a query. A word counts more the fewer tools mention it (so "page" or "issue"
 * outweighs "browser" or "run"), and more in the name or the first sentence than further down.
 */
export function findTools(
  catalog: JAgentDeskToolCatalog,
  query: string,
  limit = 5,
): JAgentDeskToolDefinition[] {
  const exact = catalog.getTool(query.trim());
  const wanted = [...new Set(words(query))];
  const indexed = [...catalog.tools.values()].map((tool) => ({
    tool,
    name: new Set(words(tool.name)),
    lead: new Set(words(firstSentence(tool.description))),
    rest: new Set(words(tool.description)),
  }));
  const weight = new Map<string, number>();
  for (const word of wanted) {
    const mentions = indexed.filter((row) => row.name.has(word) || row.rest.has(word)).length;
    weight.set(word, mentions === 0 ? 0 : Math.log(1 + indexed.length / mentions));
  }
  const scored: Array<{ tool: JAgentDeskToolDefinition; score: number }> = [];
  for (const row of indexed) {
    if (row.tool === exact) continue;
    let score = 0;
    for (const word of wanted) {
      const place = row.name.has(word) ? 3 : row.lead.has(word) ? 2 : row.rest.has(word) ? 1 : 0;
      score += place * (weight.get(word) ?? 0);
    }
    if (score > 0) scored.push({ tool: row.tool, score });
  }
  scored.sort((a, b) => b.score - a.score || a.tool.name.localeCompare(b.tool.name));
  return [...(exact ? [exact] : []), ...scored.map((row) => row.tool)].slice(0, limit);
}

/** One tool as the model reads it: name, what it is for, and the input it takes. */
export function renderToolCard(tool: JAgentDeskToolDefinition): string {
  const schema = JSON.stringify(serializeJAgentDeskToolInputParameters(tool));
  const input = schema.length > 1500 ? `${schema.slice(0, 1500)}…` : schema;
  return `${tool.name}: ${tool.description.slice(0, 400)}\n  input: ${input}`;
}
