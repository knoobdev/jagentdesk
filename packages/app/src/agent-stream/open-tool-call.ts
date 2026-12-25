import type { ToolCallSource } from "@/tool-calls/call";
import type { GroupableItem } from "@/tool-calls/detail-level/grouping";
import type { StreamItem } from "@/types/stream";

export type ToolCallContext = Pick<ToolCallSource, "serverId" | "cwd" | "client">;

function isCall(item: StreamItem | undefined): item is GroupableItem {
  return item?.kind === "tool_call" || item?.kind === "thought";
}

/** What a tool call or thought shows in its row, and in the sheet the row opens. */
export function toolCallSourceOf(item: GroupableItem, context: ToolCallContext): ToolCallSource {
  if (item.kind === "thought") {
    return {
      toolName: "thinking",
      args: item.text,
      status: item.status === "ready" ? "completed" : "executing",
    };
  }
  if (item.payload.source === "agent") {
    const { name, error, status, detail, metadata, agentMessage } = item.payload.data;
    return { ...context, toolName: name, error, status, detail, metadata, agentMessage };
  }
  const { toolName, arguments: args, result, status } = item.payload.data;
  return { toolName, args, result, status };
}

function findLast(
  tail: readonly StreamItem[],
  head: readonly StreamItem[],
  matches: (item: StreamItem) => boolean,
): StreamItem | undefined {
  return head.findLast(matches) ?? tail.findLast(matches);
}

/**
 * The call an open sheet shows, as the chat has it now. The chat's rows cannot tell: the list
 * unmounts the ones out of view, and a finished thought folds into the group around it.
 *
 * Null when the chat no longer has the call; the sheet then keeps what it last showed.
 */
export function findOpenToolCall({
  itemId,
  shown,
  tail,
  head,
  context,
}: {
  itemId: string;
  /** What the sheet shows so far. */
  shown: ToolCallSource;
  tail: readonly StreamItem[];
  head: readonly StreamItem[];
  context: ToolCallContext;
}): ToolCallSource | null {
  const byId = findLast(tail, head, (item) => item.id === itemId && isCall(item));
  // A history page that arrives while a thought streams gives that thought the page's own id.
  const shownText = shown.toolName === "thinking" ? shown.args : null;
  const item =
    byId ??
    (typeof shownText === "string" && shownText
      ? findLast(tail, head, (row) => row.kind === "thought" && row.text.startsWith(shownText))
      : undefined);
  return isCall(item) ? toolCallSourceOf(item, context) : null;
}
