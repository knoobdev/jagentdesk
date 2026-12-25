import { Fragment, useCallback, useMemo, type ReactNode } from "react";
import { Keyboard, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import type { AgentSnapshotPayload } from "@jagentdesk/protocol/messages";
import type { CreateAgentRequestOptions } from "@jagentdesk/client/internal/daemon-client";
import { Composer } from "@/composer";
import { ComposerDock } from "@/composer/dock";
import { useDraftAgentCreateFlow, type DraftCreateAttempt } from "@/composer/draft/create-flow";
import { useAgentInputDraft } from "@/composer/draft/input-draft";
import { buildPendingDraftAgent } from "@/composer/draft/pending-agent";
import { DraftPendingConversation } from "@/composer/draft/pending-conversation";
import { createDockWorkspace } from "@/components/dock-workspace";
import { COMPACT_CONTENT_WIDTH } from "@/constants/layout";
import { isWeb } from "@/constants/platform";
import { useContainerWidthBelow } from "@/hooks/use-container-width";
import {
  createPaneFocusContextValue,
  PaneFocusProvider,
  useEnclosingPaneFocus,
} from "@/panels/pane-context";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import { buildDraftStoreKey, generateDraftId } from "@/stores/draft-keys";
import { encodeImages } from "@/utils/encode-images";
import { runDockChatCreate } from "./dock-chat-create";

/** What a dock chat's own `buildOptions` gets: the composer's choices and the message. */
export interface DockDraftChatAgentInput {
  provider: string;
  cwd: string;
  text: string;
  clientMessageId: string;
  modeId?: string;
  model?: string;
  thinkingOptionId?: string;
  featureValues?: Record<string, unknown>;
  attachments?: CreateAgentRequestOptions["attachments"];
}

export interface DockDraftChatProps {
  serverId: string;
  /** Stable per dock surface; keys the draft's text and the pending conversation. */
  tabId: string;
  /** The project folder the agent runs in. */
  cwd: string;
  isPaneFocused: boolean;
  autoFocus?: boolean;
  testID?: string;
  /** What the conversation area shows before the first send. */
  empty?: ReactNode;
  /** Create the chat's own workspace in the project, so the chat is listed under it. */
  dockWorkspace: boolean;
  /** The dock's `createAgent` options: system prompt, labels, title. Images are added after. */
  buildOptions: (input: DockDraftChatAgentInput) => CreateAgentRequestOptions;
  /** Called on send, before the agent exists. */
  onCreateStart?: () => void;
  onCreateFailed?: (error: Error) => void;
  onCreated: (result: AgentSnapshotPayload) => void;
}

function resolveModeId(modeIds: readonly string[], selected: string): string | undefined {
  if (modeIds.length === 0) return undefined;
  return modeIds.includes(selected) ? selected : modeIds[0];
}

/**
 * The chat of a screen dock (Devices, Sims, Databases, Clusters, Jira, Forge, Proxy) before its
 * agent exists: the app's composer, and above it the conversation. On send the message shows at
 * once, running, while the workspace and the agent are created; on failure the composer gets the
 * text and attachments back and shows the error (A45.19, B15).
 */
export function DockDraftChat({
  serverId,
  tabId,
  cwd,
  isPaneFocused,
  autoFocus,
  testID,
  empty,
  dockWorkspace,
  buildOptions,
  onCreateStart,
  onCreateFailed,
  onCreated,
}: DockDraftChatProps) {
  const client = useHostRuntimeClient(serverId);
  const draftId = useMemo(() => generateDraftId(), []);
  const draftKey = useMemo(
    () => buildDraftStoreKey({ serverId, agentId: tabId, draftId }),
    [serverId, tabId, draftId],
  );
  const draftInput = useAgentInputDraft({
    draftKey,
    composer: {
      initialServerId: serverId,
      initialValues: { workingDir: cwd },
      isVisible: true,
      lockedWorkingDir: cwd,
    },
  });
  const composerState = draftInput.composerState;
  // The agent pane's rule: a narrow column gets the compact composer (agent-panel.tsx), so the
  // composer keeps its shape when the real agent's pane replaces this one.
  const { onLayout, isBelow: isCompactLayout } = useContainerWidthBelow(COMPACT_CONTENT_WIDTH, {
    initialIsBelow: true,
  });

  const buildDraftAgent = useCallback(
    (attempt: DraftCreateAttempt) => {
      const provider = composerState?.selectedProvider;
      if (!composerState || !provider) return null;
      return buildPendingDraftAgent({
        serverId,
        tabId,
        cwd,
        timestamp: attempt.timestamp,
        provider,
        model: composerState.effectiveModelId || null,
        thinkingOptionId: composerState.effectiveThinkingOptionId || null,
        modeId:
          resolveModeId(
            composerState.modeOptions.map((mode) => mode.id),
            composerState.selectedMode,
          ) ?? null,
        agentControls: composerState.agentControls,
      });
    },
    [composerState, cwd, serverId, tabId],
  );

  const flow = useDraftAgentCreateFlow({
    draftId,
    getPendingServerId: () => serverId,
    onBeforeSubmit: () => {
      if (isWeb) (document.activeElement as HTMLElement | null)?.blur?.();
      Keyboard.dismiss();
    },
    onCreateStart,
    buildDraftAgent,
    createRequest: async ({ attempt, text, images, attachments, cwd: submitCwd }) => {
      if (!client) throw new Error("Host disconnected");
      const provider = composerState?.selectedProvider;
      if (!composerState || !provider) throw new Error("Select a model first");
      const options = buildOptions({
        provider,
        cwd: submitCwd,
        text,
        clientMessageId: attempt.clientMessageId,
        modeId: resolveModeId(
          composerState.modeOptions.map((mode) => mode.id),
          composerState.selectedMode,
        ),
        model: composerState.effectiveModelId || undefined,
        thinkingOptionId: composerState.effectiveThinkingOptionId || undefined,
        featureValues: composerState.providerOptions,
        attachments: Array.isArray(attachments) ? attachments : undefined,
      });
      const result = await runDockChatCreate({
        options,
        persistPreferences: composerState.persistFormPreferences,
        encodeImages: () => encodeImages(images),
        createWorkspace: dockWorkspace
          ? (input) => createDockWorkspace({ client, serverId, ...input })
          : null,
        createAgent: (createOptions) => client.createAgent(createOptions),
      });
      return { agentId: result.id, result };
    },
    onCreateSuccess: ({ result }) => {
      draftInput.clear("sent");
      onCreated(result);
    },
    onCreateError: onCreateFailed,
  });

  const agentControls = useMemo(
    () =>
      composerState ? { ...composerState.agentControls, disabled: flow.isSubmitting } : undefined,
    [composerState, flow.isSubmitting],
  );
  // Feature pages are not panes, but the pending view's stream (chat find on web) reads the
  // pane's focus. Outside a pane the dock chat stands in as its own pane.
  const enclosingFocus = useEnclosingPaneFocus();
  const ownFocus = useMemo(
    () => createPaneFocusContextValue({ isWorkspaceFocused: true, isPaneFocused }),
    [isPaneFocused],
  );
  const pendingConversation = (
    <DraftPendingConversation
      serverId={serverId}
      tabId={tabId}
      draftAgent={flow.draftAgent}
      streamItems={flow.submittedStreamItems}
      pendingMessageSubmissions={flow.pendingMessageSubmissions}
      empty={empty}
    />
  );
  const conversation = enclosingFocus ? (
    <Fragment key="conversation">{pendingConversation}</Fragment>
  ) : (
    <PaneFocusProvider key="conversation" value={ownFocus}>
      {pendingConversation}
    </PaneFocusProvider>
  );
  const composer = composerState ? (
    <View key="composer" style={styles.inputArea} onLayout={onLayout} testID={testID}>
      <Composer
        agentId={tabId}
        serverId={serverId}
        isPaneFocused={isPaneFocused}
        onSubmitMessage={flow.handleCreateFromInput}
        isSubmitLoading={flow.isSubmitting}
        blurOnSubmit
        textSource={draftInput.textSource}
        textReplacement={draftInput.textReplacement}
        onChangeText={draftInput.editText}
        attachments={draftInput.attachments}
        onChangeAttachments={draftInput.setAttachments}
        cwd={composerState.workingDir}
        clearDraft={draftInput.clear}
        getDraftRevision={draftInput.getRevision}
        autoFocus={autoFocus ?? isPaneFocused}
        autoFocusKey={String(draftInput.attachmentFocusRequestId)}
        commandDraft={composerState.commandDraft}
        agentControls={agentControls}
        isCompactLayout={isCompactLayout}
      />
    </View>
  ) : null;
  return <ComposerDock>{[conversation, composer]}</ComposerDock>;
}

const styles = StyleSheet.create(() => ({
  // The app's agent panel wraps its composer the same way (agent-panel.tsx inputAreaWrapper).
  inputArea: { width: "100%", flexShrink: 1, flexGrow: 1 },
}));
