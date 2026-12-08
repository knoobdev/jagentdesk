import { useCallback, useId } from "react";
import { View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { AgentConversationPanel } from "@/panels/agent-panel";
import { EmbeddedAgentPaneProvider } from "@/panels/embedded-agent-pane";
import { useSessionStore } from "@/stores/session-store";
import { useViewedAgent } from "@/timeline/use-viewed-agent";
import { useClaimFocusProps } from "./claim-focus";
import { useEmbedFocus, useEmbedSurfaceActive } from "./focus";

export interface EmbeddedComposer {
  /** `message`: a text box and Send, no attachments, voice, autocomplete or agent controls. */
  inputMode: "chat" | "message";
  placeholder?: string;
}

export interface AgentEmbedProps {
  serverId: string;
  agentId: string;
  /** `null` shows the conversation without a composer. */
  composer: EmbeddedComposer | null;
  testID?: string;
}

const noop = () => {};

/**
 * An agent's conversation outside the workspace (Paseo #9602): the agent tab's own chain through
 * `AgentConversationPanel`, with its loading, catch-up, error and archived states, and no tab
 * chrome. JAgentDesk builds it on `EmbeddedAgentPaneProvider`, the embedding the built-in plugin
 * chat docks already use, instead of Paseo's agent-panel refactor.
 *
 * The embed is a viewer like the workspace sheet, so the agent's timeline stays live while it is
 * mounted. Several embeds can share a screen: like workspace panes, the one the user last pressed
 * owns the composer's key handlers, and only while its pane or screen is the one in front.
 */
export function AgentEmbed({ serverId, agentId, composer, testID }: AgentEmbedProps) {
  const viewerId = `embed:${useId()}`;
  useViewedAgent({ sourceId: viewerId, serverId, agentId });
  const isSurfaceActive = useEmbedSurfaceActive();
  const { isFocused, claim } = useEmbedFocus(viewerId);
  const claimProps = useClaimFocusProps(claim);
  const isPaneFocused = composer !== null && isSurfaceActive && isFocused;
  const workspaceId = useSessionStore((state) => {
    const session = state.sessions[serverId];
    return (
      session?.agents.get(agentId)?.workspaceId ??
      session?.agentDetails.get(agentId)?.workspaceId ??
      null
    );
  });
  const onClose = useCallback(noop, []);

  return (
    <View {...claimProps} style={styles.root} testID={testID}>
      <EmbeddedAgentPaneProvider
        serverId={serverId}
        workspaceId={workspaceId}
        agentId={agentId}
        tabId={viewerId}
        onClose={onClose}
        composerMode={composer ? composer.inputMode : "hidden"}
        composerPlaceholder={composer?.placeholder}
        isPaneFocused={isPaneFocused}
        isWorkspaceFocused={isSurfaceActive}
      >
        <AgentConversationPanel />
      </EmbeddedAgentPaneProvider>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, minHeight: 0 },
});
