/**
 * Text the daemon adds around a turn's message (spec 40 handoff, spec 42 re-grounding, recitation
 * and ledger nudge). It lives here, without imports, so the agent-message parser can recognize it
 * in provider history without depending on the ledger modules.
 */

export const REGROUNDING_OPEN_TAG = "<jagentdesk-where-we-are>";
export const REGROUNDING_CLOSE_TAG = "</jagentdesk-where-we-are>";
export const HANDOFF_OPEN_TAG = "<jagentdesk-session-handoff>";
export const HANDOFF_CLOSE_TAG = "</jagentdesk-session-handoff>";

/** Spec 42 §2: marks the recitation line as context so the model never reads it as a request. */
export const RECITATION_PREFIX = "[JAgentDesk context, not a new request]";

export const LEDGER_NUDGE_TEXT =
  "(JAgentDesk) Your context window is over 80 % full and will be compacted soon. Before you go on " +
  "with this message, call update_session_ledger with the decisions made so far (one-line reason " +
  "each), the open items and the next step, so they survive the compaction.";

const PREFIX_BLOCKS: ReadonlyArray<readonly [string, string]> = [
  [HANDOFF_OPEN_TAG, HANDOFF_CLOSE_TAG],
  [REGROUNDING_OPEN_TAG, REGROUNDING_CLOSE_TAG],
];

function isSuffixParagraph(paragraph: string): boolean {
  if (paragraph === LEDGER_NUDGE_TEXT) return true;
  return paragraph.startsWith(`${RECITATION_PREFIX} `) && !paragraph.includes("\n");
}

/**
 * The message a provider recorded, without the handoff and re-grounding blocks the daemon put in
 * front of it and the nudge and recitation it put after it. Returns the text unchanged when none
 * of them is there.
 */
export function withoutDaemonTurnContext(text: string): string {
  let rest = text;
  for (;;) {
    const separator = rest.lastIndexOf("\n\n");
    if (separator < 0 || !isSuffixParagraph(rest.slice(separator + 2))) break;
    rest = rest.slice(0, separator);
  }
  for (let found = true; found; ) {
    found = false;
    for (const [open, close] of PREFIX_BLOCKS) {
      if (!rest.startsWith(`${open}\n`)) continue;
      const end = rest.indexOf(`\n${close}\n\n`);
      if (end < 0) continue;
      rest = rest.slice(end + close.length + 3);
      found = true;
    }
  }
  return rest;
}
