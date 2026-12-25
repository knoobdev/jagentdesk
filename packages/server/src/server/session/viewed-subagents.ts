import type { SessionOutboundMessage } from "@jagentdesk/protocol/messages";

export interface ViewedSubagent {
  parentAgentId: string;
  subagentId: string;
}

function childKey(child: ViewedSubagent): string {
  return `${child.parentAgentId}\0${child.subagentId}`;
}

/** The subagent a transcript row belongs to; null for its name, status or removal. */
export function subagentOfTranscriptRow(message: SessionOutboundMessage): ViewedSubagent | null {
  return message.type === "agent.provider_subagents.update" && message.payload.kind === "timeline"
    ? message.payload
    : null;
}

/**
 * The subagents each connected client shows. A subagent streams a row per token, so a client that
 * says which ones it shows receives only their rows (spec 47.1).
 */
export class ViewedSubagents {
  private readonly keysBySource = new Map<object, ReadonlySet<string>>();

  replace(source: object, children: readonly ViewedSubagent[]): void {
    if (children.length === 0) this.keysBySource.delete(source);
    else this.keysBySource.set(source, new Set(children.map(childKey)));
  }

  release(source: object): void {
    this.keysBySource.delete(source);
  }

  has(source: object, child: ViewedSubagent): boolean {
    return this.keysBySource.get(source)?.has(childKey(child)) === true;
  }
}
