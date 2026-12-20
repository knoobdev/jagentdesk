import type { JAgentDeskToolCatalog, JAgentDeskToolResult } from "./types.js";

/**
 * Stops an agent from polling. Claude Code's harness does this by behaviour, not by reading the
 * user's words: it refuses chained sleeps and tells the model to end its turn while a background
 * job runs. Here, when the same status call comes back unchanged for the third time in a row, the
 * result carries a note that says so and what to do instead. Strong models rarely need it; small
 * ones otherwise re-read the same output until their context or the user's quota runs out.
 */

/** Tools that only read the state of something that is still running. */
export const STATUS_TOOL_NAMES: ReadonlySet<string> = new Set([
  "capture_terminal",
  "remote_job_output",
  "remote_jobs",
  "device_shell_output",
  "get_agent_status",
  "get_agent_activity",
  "schedule_logs",
  "docker_logs",
  "ssh_terminal_capture",
]);

export const POLL_NOTE_AFTER = 3;
const POLL_WINDOW_MS = 120_000;

interface Seen {
  fingerprint: string;
  count: number;
  at: number;
}

const seenByCatalog = new WeakMap<JAgentDeskToolCatalog, Map<string, Seen>>();

function textOf(result: JAgentDeskToolResult): string {
  const parts = (result.content ?? []) as Array<{ type?: string; text?: string }>;
  const text = parts.map((part) => (part.type === "text" ? (part.text ?? "") : `[${part.type}]`)).join("\n");
  return text + (result.structuredContent === undefined ? "" : JSON.stringify(result.structuredContent));
}

export function pollNote(toolName: string, count: number): string {
  const instead =
    toolName === "remote_job_output" || toolName === "remote_jobs"
      ? "Call remote_job_wait once instead; it returns when the job ends."
      : "End your turn and tell the user what is still running; check again only when they ask or something else changed.";
  return (
    `<jagentdesk-note>This is check number ${count} of ${toolName} with the same input and nothing ` +
    `has changed. Checking again costs tokens and will show the same thing. ${instead}</jagentdesk-note>`
  );
}

/** Adds the note to an unchanged repeat of a status call; every other result passes through. */
export function guardPolling(
  catalog: JAgentDeskToolCatalog,
  toolName: string,
  input: unknown,
  result: JAgentDeskToolResult,
  now: number = Date.now(),
): JAgentDeskToolResult {
  if (!STATUS_TOOL_NAMES.has(toolName) || result.isError) return result;
  let seen = seenByCatalog.get(catalog);
  if (!seen) {
    seen = new Map();
    seenByCatalog.set(catalog, seen);
  }
  const key = `${toolName}\u0000${JSON.stringify(input ?? {})}`;
  const fingerprint = textOf(result);
  const previous = seen.get(key);
  const repeated =
    previous !== undefined && previous.fingerprint === fingerprint && now - previous.at <= POLL_WINDOW_MS;
  const count = repeated ? previous.count + 1 : 1;
  seen.set(key, { fingerprint, count, at: now });
  if (count < POLL_NOTE_AFTER) return result;
  return {
    ...result,
    content: [...(result.content ?? []), { type: "text", text: pollNote(toolName, count) }],
  } as JAgentDeskToolResult;
}
