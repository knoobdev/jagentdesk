import { useEffect, useLayoutEffect, useState } from "react";
import { renderInNextTask } from "./first-page-task";

const EMPTY_ITEMS: never[] = [];
const MAX_REMEMBERED_CHATS = 512;

/** Chats whose transcript has rendered rows in this app session. */
const shownChats = new Set<string>();

function rememberShownChat(chatKey: string): void {
  shownChats.delete(chatKey);
  shownChats.add(chatKey);
  if (shownChats.size <= MAX_REMEMBERED_CHATS) return;
  const oldest = shownChats.values().next().value;
  if (oldest !== undefined) shownChats.delete(oldest);
}

/**
 * Renders a chat's first page in the task after the one that received it.
 *
 * Opening a 20,000-row agent ran decode, hydrate and the first render of the page in one
 * main-thread task of 210–260 ms (spec 47 B11 allows none above 200 ms). The store takes the
 * page in the message task as before; the chat renders it in the next task (`renderInNextTask`).
 * Until then the panel keeps its loading overlay up through `onPendingChange`, so nothing that
 * was not on screen before shows.
 *
 * The render is a plain update, not a transition. An agent streaming while it opens changes the
 * rows every flush (48 ms), and each change restarts a transition; measured on a 20,000-row agent
 * streaming while it opened, CPU throttled 4x, a transition made time to content worse than no
 * hold at all. A plain update renders once, whatever the stream does meanwhile.
 *
 * The panel mounts the transcript when the first page arrives, so a chat that has never shown
 * rows in this session is held on mount too. A chat shown before mounts with its rows at once,
 * and a chat that showed itself empty and ready renders its first message at once.
 */
export function useFirstPageInItsOwnTask<T>(input: {
  chatKey: string;
  items: T[];
  ready: boolean;
  onPendingChange: (pending: boolean) => void;
}): { items: T[]; ready: boolean; pending: boolean } {
  const { chatKey, items, ready, onPendingChange } = input;
  const hasItems = items.length > 0;
  const [holding, setHolding] = useState(() => (hasItems ? !shownChats.has(chatKey) : !ready));
  const pending = holding && hasItems;

  // Layout effect: the overlay must be back up before the browser paints the held render.
  useLayoutEffect(() => {
    if (!pending) return;
    onPendingChange(true);
    return () => onPendingChange(false);
  }, [pending, onPendingChange]);

  useEffect(() => {
    if (!holding) return;
    if (!hasItems) {
      if (ready) setHolding(false);
      return;
    }
    return renderInNextTask(() => setHolding(false));
  }, [hasItems, holding, ready]);

  useEffect(() => {
    if (!pending && hasItems) rememberShownChat(chatKey);
  }, [chatKey, hasItems, pending]);

  if (pending) return { items: EMPTY_ITEMS, ready: false, pending };
  return { items, ready, pending };
}
