import { type ReactNode, useCallback, useEffect, useSyncExternalStore } from "react";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { useSessionStore } from "@/stores/session-store";

// Work that lives only in a mounted composer: a file still uploading, a dictation recording or
// waiting for its transcript, a send the host has not answered yet. Unmounting would drop it, so
// a chat holding any of it stays mounted until the work ends (spec 06.5.3).
const holdsByChat = new Map<string, number>();
const holdListeners = new Set<() => void>();
const chatKey = (serverId: string, agentId: string) => `${serverId}\u0000${agentId}`;

function changeHold(key: string, delta: number) {
  const next = (holdsByChat.get(key) ?? 0) + delta;
  if (next > 0) holdsByChat.set(key, next);
  else holdsByChat.delete(key);
  for (const listener of holdListeners) listener();
}

/** Keeps the chat mounted while `held` is true, even after its timeline left memory. */
export function useHoldChatMounted(
  serverId: string | undefined,
  agentId: string | undefined,
  held: boolean,
): void {
  useEffect(() => {
    if (!held || !serverId || !agentId) return;
    const key = chatKey(serverId, agentId);
    changeHold(key, 1);
    return () => changeHold(key, -1);
  }, [agentId, held, serverId]);
}

function useIsChatMountHeld(serverId: string, agentId: string): boolean {
  const subscribe = useCallback((listener: () => void) => {
    holdListeners.add(listener);
    return () => holdListeners.delete(listener);
  }, []);
  const key = chatKey(serverId, agentId);
  const read = () => holdsByChat.has(key);
  return useSyncExternalStore(subscribe, read, read);
}

/**
 * Unmounts a hidden chat once its timeline has left memory.
 *
 * A hidden chat keeps drawing the transcript it last showed (AgentStreamView freezes it, and on
 * web the whole subtree is suspended), so its rows stay reachable from the mounted tab even after
 * the viewed-timeline owner released them. Desktop panes keep up to eight tabs mounted in each of
 * three workspaces, which kept every long chat ever opened in memory (spec 47.2 B13). The
 * released transcript is never shown again: showing the chat repaints it from the replica cache,
 * as a tab past the mounted-tab cap does, and `useReleasedReadingPosition` brings the reader back
 * to the row they were on.
 */
export function ResidentChatGate({
  serverId,
  agentId,
  children,
}: {
  serverId: string;
  agentId: string;
  children: ReactNode;
}) {
  const active = useRetainedPanelActive();
  const resident = useSessionStore(
    (state) => state.sessions[serverId]?.agentStreamTail.has(agentId) ?? false,
  );
  const held = useIsChatMountHeld(serverId, agentId);
  if (!active && !resident && !held) return null;
  return children;
}
