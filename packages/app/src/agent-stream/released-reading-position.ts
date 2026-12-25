import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { getStreamItemMessageId, type StreamItem } from "@/types/stream";
import type { StreamViewportHandle } from "./strategy";

// A hidden chat unmounts when its timeline leaves memory (ResidentChatGate) or when its pane keeps
// too many tabs. Showing it again mounts a new view, which would start at the bottom. The row the
// reader was on is kept here and the new view jumps back to it once authoritative history holds it.
// The jump is offered once: if the history the chat comes back with does not hold the row, only an
// older page the reader loads would, and jumping then would pull the reader away from where they
// are. A reader who scrolls or sends before the jump has moved on, so the row is dropped too.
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
 * the chat unmounts while hidden and away from the bottom (or still owes the jump), and on the
 * next mount jumps to it once authoritative history holds it.
 */
export function useReleasedReadingPosition(input: {
  serverId: string;
  agentId: string;
  isNearBottom: boolean;
  /** A message of the reader's is on its way to the host. */
  isSending: boolean;
  isHistoryReady: boolean;
  items: readonly StreamItem[];
  viewportRef: RefObject<StreamViewportHandle | null>;
  revealLoadedMessage: (messageId: string) => boolean;
}): (rowId: string | null) => void {
  const { serverId, agentId, isNearBottom, isSending, isHistoryReady, items, viewportRef } = input;
  const key = `${serverId}\u0000${agentId}`;
  const active = useRetainedPanelActive();
  const [pendingRowId, setPendingRowId] = useState<string | null>(() => take(key));
  const latest = useRef({
    key,
    active,
    isNearBottom,
    pendingRowId,
    readingRowId: null as string | null,
  });
  latest.current.key = key;
  latest.current.active = active;
  latest.current.isNearBottom = isNearBottom;
  latest.current.pendingRowId = pendingRowId;

  useEffect(
    () => () => {
      const {
        key: chatKey,
        active: shown,
        isNearBottom: nearBottom,
        pendingRowId: owedRowId,
        readingRowId,
      } = latest.current;
      if (shown) return;
      if (owedRowId) remember(chatKey, owedRowId);
      else if (!nearBottom && readingRowId) remember(chatKey, readingRowId);
    },
    [],
  );

  const revealLoadedMessage = useRef(input.revealLoadedMessage);
  revealLoadedMessage.current = input.revealLoadedMessage;
  const [reveals, setReveals] = useState(0);

  // The reader moved on before the jump: scrolled away from the bottom the chat opened at, or sent.
  const wasNearBottom = useRef(isNearBottom);
  useEffect(() => {
    const leftBottom = wasNearBottom.current && !isNearBottom;
    wasNearBottom.current = isNearBottom;
    if (!pendingRowId || !active || reveals > 0) return;
    if (leftBottom || isSending) setPendingRowId(null);
  }, [active, isNearBottom, isSending, pendingRowId, reveals]);

  useEffect(() => {
    if (!pendingRowId || !active || !isHistoryReady) return;
    // The reading row is a rendered row id; the jump targets that row's message.
    const row = items.find((item) => item.id === pendingRowId);
    if (!row) {
      setPendingRowId(null);
      return;
    }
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
