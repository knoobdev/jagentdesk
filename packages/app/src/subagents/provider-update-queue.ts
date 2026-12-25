import type { SessionOutboundMessage } from "@jagentdesk/protocol/messages";
import { AGENT_STREAM_REDUCER_FLUSH_DELAY_MS } from "@/timeline/session-stream-reducers";
import { type ProviderSubagentTimelineUpdate, useProviderSubagentStore } from "./provider-store";

type ProviderSubagentUpdate = Extract<
  SessionOutboundMessage,
  { type: "agent.provider_subagents.update" }
>["payload"];

export interface ProviderSubagentUpdateQueue {
  enqueue(update: ProviderSubagentUpdate): void;
  dispose(): void;
}

/**
 * A subagent streams a row per token. Rows are applied in batches, on the beat a chat's own stream
 * uses, so an open subagent redraws once per batch and not once per token.
 */
export function createProviderSubagentUpdateQueue(serverId: string): ProviderSubagentUpdateQueue {
  let rows: ProviderSubagentTimelineUpdate[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flush = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (rows.length === 0) return;
    const batch = rows;
    rows = [];
    useProviderSubagentStore.getState().applyTimelineUpdates(serverId, batch);
  };

  return {
    enqueue(update) {
      if (update.kind === "timeline") {
        rows.push(update);
        timer ??= setTimeout(flush, AGENT_STREAM_REDUCER_FLUSH_DELAY_MS);
        return;
      }
      // A finished or removed child must not receive its last rows afterwards.
      flush();
      useProviderSubagentStore.getState().applyUpdate(serverId, update);
    },
    dispose: flush,
  };
}
