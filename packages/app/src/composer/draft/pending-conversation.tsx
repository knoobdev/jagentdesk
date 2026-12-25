import { useMemo, type ReactNode } from "react";
import { View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { AgentStreamView } from "@/agent-stream/view";
import type { PendingMessageSubmission } from "@/composer/submission/model";
import type { Agent } from "@/stores/session-store";
import { resolveTurnPresentation, TURN_LIVENESS_IDLE } from "@/timeline/turn-liveness";
import type { StreamItem } from "@/types/stream";
import type { WorkspaceFileOpenRequest } from "@/workspace/file-open";

const EMPTY_PENDING_PERMISSIONS = new Map();

/**
 * The conversation area of a draft chat. Before the first send it shows `empty`; from the send
 * until the agent exists it shows the sent message, running, in the same stream view the agent's
 * pane uses, so the switch to the real agent keeps the message where it is (A45.19, B15).
 */
export function DraftPendingConversation({
  serverId,
  tabId,
  draftAgent,
  streamItems,
  pendingMessageSubmissions,
  empty,
  onOpenWorkspaceFile,
}: {
  serverId: string;
  tabId: string;
  draftAgent: Agent | null;
  streamItems: StreamItem[];
  pendingMessageSubmissions: readonly PendingMessageSubmission[];
  empty?: ReactNode;
  onOpenWorkspaceFile?: (request: WorkspaceFileOpenRequest) => void;
}) {
  const turnPresentation = useMemo(
    () => resolveTurnPresentation(TURN_LIVENESS_IDLE, pendingMessageSubmissions.length > 0),
    [pendingMessageSubmissions],
  );
  if (!draftAgent) {
    return <View style={styles.fill}>{empty ?? null}</View>;
  }
  return (
    <View style={styles.fill} testID="draft-pending-conversation">
      <AgentStreamView
        agentId={tabId}
        serverId={serverId}
        context={draftAgent}
        isAuthoritativeHistoryReady={false}
        streamItems={streamItems}
        pendingMessageSubmissions={pendingMessageSubmissions}
        turnPresentation={turnPresentation}
        pendingPermissions={EMPTY_PENDING_PERMISSIONS}
        onOpenWorkspaceFile={onOpenWorkspaceFile}
      />
    </View>
  );
}

const styles = StyleSheet.create(() => ({
  fill: { flex: 1 },
}));
