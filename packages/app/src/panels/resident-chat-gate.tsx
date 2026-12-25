import type { ReactNode } from "react";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { useSessionStore } from "@/stores/session-store";

/**
 * Unmounts a hidden chat once its timeline has left memory.
 *
 * A hidden chat keeps drawing the transcript it last showed (AgentStreamView freezes it, and on
 * web the whole subtree is suspended), so its rows stay reachable from the mounted tab even after
 * the viewed-timeline owner released them. Desktop panes keep up to eight tabs mounted in each of
 * three workspaces, which kept every long chat ever opened in memory (spec 47.2 B13). The
 * released transcript is never shown again: showing the chat repaints it from the replica cache,
 * as a tab past the mounted-tab cap does, so unmounting it changes nothing on screen.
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
  if (!active && !resident) return null;
  return children;
}
