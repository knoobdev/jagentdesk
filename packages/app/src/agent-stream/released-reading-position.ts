import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { getStreamItemMessageId, type StreamItem } from "@/types/stream";
import type { StreamViewportHandle } from "./strategy";

// A hidden chat unmounts when its timeline leaves memory (ResidentChatGate) or when its pane keeps
// too many tabs. Showing it again mounts a new view, which would start at the bottom. The row the
// reader was on is kept here and the new view jumps back to it once that row is loaded again.
const MAX_REMEMBERED = 64;
const MAX_REVEALS = 3;
const rowIdByChat = new Map<string, string>();

function remember(key: string, rowId: string) {
  rowIdByChat.delete(key);
  rowIdByChat.set(key, rowId);
  if (rowIdByChat.size > MAX_REMEMBERED) {
    const oldest = rowIdByChat.keys().next().value;
    if (oldest !== undefined) rowIdByChat.delete(oldest);
  }
}

function take(key: string): string | null {
  const rowId = rowIdByChat.get(key) ?? null;
  rowIdByChat.delete(key);
  return rowId;
}

/**
 * Returns the reading-position listener for the chat's viewport. Remembers the reading row when
 * the chat unmounts while hidden and away from the bottom, and on the next mount jumps to it once
 * authoritative history holds it.
 */
export function useReleasedReadingPosition(input: {
  serverId: string;
  agentId: string;
  isNearBottom: boolean;
  isHistoryReady: boolean;
  items: readonly StreamItem[];
  viewportRef: RefObject<StreamViewportHandle | null>;
  revealLoadedMessage: (messageId: string) => boolean;
}): (rowId: string | null) => void {
  const { serverId, agentId, isNearBottom, isHistoryReady, items, viewportRef } = input;
  const key = `${serverId}\u0000${agentId}`;
  const active = useRetainedPanelActive();
  const [pendingRowId, setPendingRowId] = useState<string | null>(() => take(key));
  const latest = useRef({ key, active, isNearBottom, readingRowId: null as string | null });
  latest.current.key = key;
  latest.current.active = active;
  latest.current.isNearBottom = isNearBottom;

  useEffect(
    () => () => {
      const {
        key: chatKey,
        active: shown,
        isNearBottom: nearBottom,
        readingRowId,
      } = latest.current;
      if (!shown && !nearBottom && readingRowId) remember(chatKey, readingRowId);
    },
    [],
  );

  const revealLoadedMessage = useRef(input.revealLoadedMessage);
  revealLoadedMessage.current = input.revealLoadedMessage;
  const [reveals, setReveals] = useState(0);
  useEffect(() => {
    if (!pendingRowId || !active || !isHistoryReady) return;
    // The reading row is a rendered row id; the jump targets that row's message.
    const row = items.find((item) => item.id === pendingRowId);
    if (!row) return;
    const messageId = getStreamItemMessageId(row);
    // A row folded into a collapsed turn or the unmounted history is revealed first; the jump
    // runs after the render that mounts it.
    if (reveals < MAX_REVEALS && revealLoadedMessage.current(messageId)) {
      setReveals((count) => count + 1);
      return;
    }
    viewportRef.current?.scrollToMessage?.(messageId);
    setPendingRowId(null);
  }, [active, isHistoryReady, items, pendingRowId, reveals, viewportRef]);

  return useCallback((rowId: string | null) => {
    latest.current.readingRowId = rowId;
  }, []);
}
