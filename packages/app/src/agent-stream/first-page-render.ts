import { useDeferredValue, useEffect, useLayoutEffect, useState } from "react";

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
 * Renders a chat's first page in its own pass, after the task that received it.
 *
 * Opening a 20,000-row agent ran decode, hydrate and the first render of the page in one
 * main-thread task of 210–260 ms (spec 47 B11 allows none above 200 ms). The store takes the
 * page in the message task as before; only the chat's first render of it is deferred, which
 * React renders as a transition in a later task. Until that render lands the panel keeps its
 * loading overlay up through `onPendingChange`, so nothing that was not on screen before shows.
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
  const [holdOnMount] = useState(() => items.length > 0 && !shownChats.has(chatKey));
  const shownItems = useDeferredValue(items, holdOnMount ? EMPTY_ITEMS : items);
  const shownReady = useDeferredValue(ready, holdOnMount ? false : ready);
  const pending = !shownReady && shownItems.length === 0 && items.length > 0;
  const showsRows = !pending && items.length > 0;

  // Layout effect: the overlay must be back up before the browser paints the held render.
  useLayoutEffect(() => {
    if (!pending) return;
    onPendingChange(true);
    return () => onPendingChange(false);
  }, [pending, onPendingChange]);

  useEffect(() => {
    if (showsRows) rememberShownChat(chatKey);
  }, [chatKey, showsRows]);

  if (pending) return { items: EMPTY_ITEMS, ready: false, pending };
  return { items, ready, pending };
}
