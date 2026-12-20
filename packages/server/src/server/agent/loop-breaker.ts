/**
 * Loop breaker. A model that gets an error back from a tool sometimes sends the very same call
 * again, and again, until the turn runs out (seen on a real turn: the same failing file edit five
 * times). Stronger models rarely do it; small ones do it often. The daemon sees every tool call of
 * every provider in the timeline, so this lives here, not in any one provider: when the same call
 * has failed twice in a row with the same input, the running turn is steered once with a short
 * note saying so and what to do instead. If the model still sends the same failing call twice more,
 * the turn is stopped and the person is told why, instead of letting it burn tokens to no end.
 *
 * Off with `JAGENTDESK_LOOP_BREAKER=0`.
 */

/** The parts of a tool call's detail that are its result, not its input. */
const RESULT_FIELDS = new Set(["output", "content", "exitCode", "error", "result", "stdout", "stderr"]);

export interface ToolCallLike {
  type: string;
  name?: string;
  status?: string;
  callId?: string;
  detail?: unknown;
}

export function loopBreakerEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.JAGENTDESK_LOOP_BREAKER !== "0";
}

/** What was asked of the tool, without what came back. */
export function toolCallSignature(item: ToolCallLike): string {
  const detail =
    item.detail && typeof item.detail === "object"
      ? Object.fromEntries(
          Object.entries(item.detail as Record<string, unknown>)
            .filter(([key]) => !RESULT_FIELDS.has(key))
            .toSorted(([a], [b]) => a.localeCompare(b)),
        )
      : item.detail;
  return `${item.name ?? ""}\u0000${JSON.stringify(detail ?? null)}`;
}

export const REPEATS_BEFORE_NOTE = 2;
export const REPEATS_BEFORE_STOP = 4;

export type LoopBreakerAction =
  | { kind: "note"; text: string }
  | { kind: "stop"; message: string };

export class LoopBreaker {
  private readonly agents = new Map<
    string,
    { signature: string; calls: Set<string>; noted: boolean; stopped: boolean }
  >();

  /**
   * Feed every live timeline item. Returns a note for the agent at the second failure in a row of
   * the same call, a stop at the fourth, otherwise null. One of each per run of repeats.
   */
  observe(agentId: string, item: ToolCallLike): LoopBreakerAction | null {
    if (item.type === "user_message") {
      this.agents.delete(agentId);
      return null;
    }
    if (item.type !== "tool_call") return null;
    if (item.status === "completed") {
      this.agents.delete(agentId);
      return null;
    }
    if (item.status !== "failed") return null;
    const signature = toolCallSignature(item);
    const callId = item.callId ?? `${signature}#${Date.now()}`;
    let state = this.agents.get(agentId);
    if (!state || state.signature !== signature) {
      state = { signature, calls: new Set(), noted: false, stopped: false };
      this.agents.set(agentId, state);
    }
    // The same call is recorded more than once as it progresses; count calls, not records.
    state.calls.add(callId);
    if (state.calls.size >= REPEATS_BEFORE_STOP && !state.stopped) {
      state.stopped = true;
      return {
        kind: "stop",
        message:
          `Stopped this turn: the agent sent the same failing call to "${item.name ?? "tool"}" ` +
          `${state.calls.size} times in a row and did not change course after being told. ` +
          `Send a new message to continue, or switch to another model.`,
      };
    }
    if (state.calls.size < REPEATS_BEFORE_NOTE || state.noted) return null;
    state.noted = true;
    return { kind: "note", text: repeatNote(item.name ?? "tool", state.calls.size) };
  }

  forget(agentId: string): void {
    this.agents.delete(agentId);
  }
}

export function repeatNote(toolName: string, times: number): string {
  return (
    `<jagentdesk-note>\nThe same call to "${toolName}" has failed ${times} times in a row with the same input. ` +
    `Do not send it again: the result will not change. First look at what is really there ` +
    `(for a file edit, read the file and copy the exact text you want to replace; for a command, ` +
    `read its error), then make a different call. If you cannot go on, say what is blocking you.\n</jagentdesk-note>`
  );
}
