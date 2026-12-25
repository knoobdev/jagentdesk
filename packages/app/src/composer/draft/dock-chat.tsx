import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Keyboard, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import type { AgentSnapshotPayload } from "@jagentdesk/protocol/messages";
import type { CreateAgentRequestOptions } from "@jagentdesk/client/internal/daemon-client";
import { userAttachmentsOnly } from "@/attachments/workspace-attachment-utils";
import { Composer } from "@/composer";
import { ComposerDock } from "@/composer/dock";
import { useDraftAgentCreateFlow, type DraftCreateAttempt } from "@/composer/draft/create-flow";
import { useAgentInputDraft } from "@/composer/draft/input-draft";
import type { MessagePayload } from "@/composer/types";
import { buildPendingDraftAgent } from "@/composer/draft/pending-agent";
import { DraftPendingConversation } from "@/composer/draft/pending-conversation";
import { createDockWorkspace, isDockWorkspaceListed } from "@/components/dock-workspace";
import { COMPACT_CONTENT_WIDTH } from "@/constants/layout";
import { isWeb } from "@/constants/platform";
import { useContainerWidthBelow } from "@/hooks/use-container-width";
import {
  createPaneFocusContextValue,
  PaneFocusProvider,
  useEnclosingPaneFocus,
} from "@/panels/pane-context";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import { buildDraftStoreKey } from "@/stores/draft-keys";
import { encodeImages } from "@/utils/encode-images";
import { runDockChatCreate } from "./dock-chat-create";
import {
  dockChatWorkspace,
  getDockChatSession,
  inFlightDockChatRun,
  settleDockChatSession,
  startDockChatRun,
  type DockChatComposerContent,
  type DockChatRun,
} from "./dock-chat-session";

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
 *
 * The create belongs to the dock, not to this component (`dock-chat-session.ts`): leaving the
 * screen while it runs and coming back shows the same message, still running, and one agent; an
 * outcome that lands while the dock is off screen is shown when it comes back.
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
  const session = useMemo(() => getDockChatSession(serverId, tabId), [serverId, tabId]);
  const draftId = session.draftId;
  // The create this dock found running when it mounted; it continues it instead of sending again.
  const [resumed] = useState<DockChatRun | null>(() => inFlightDockChatRun(session));
  const mountedRef = useRef(false);
  const continuedRef = useRef(false);
  const sentContentRef = useRef<DockChatComposerContent | null>(null);
  // A failure this mount did not submit (it happened off screen, or before this mount): the
  // composer's own submit did not see it, so the dock puts the text back and shows the error.
  const [restore, setRestore] = useState<DockChatComposerContent | null>(null);
  const [restoredError, setRestoredError] = useState<string | null>(null);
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

  const runningFor = useCallback(
    (attempt: DraftCreateAttempt) => {
      const running = inFlightDockChatRun(session);
      return running?.attempt.clientMessageId === attempt.clientMessageId ? running : null;
    },
    [session],
  );

  const flow = useDraftAgentCreateFlow({
    draftId,
    initialAttempt: resumed?.attempt ?? null,
    getPendingServerId: () => serverId,
    onBeforeSubmit: ({ attempt }) => {
      // Resuming on mount is not a send: leave the focus where the user put it.
      if (runningFor(attempt)) return;
      if (isWeb) (document.activeElement as HTMLElement | null)?.blur?.();
      Keyboard.dismiss();
    },
    onCreateStart,
    buildDraftAgent,
    createRequest: async ({ attempt, text, images, attachments, cwd: submitCwd }) => {
      // A remounted dock continues the create already running; the composer's choices may not be
      // loaded yet and are not needed for it.
      const running = runningFor(attempt);
      if (running) {
        const result = await running.promise;
        return { agentId: result.id, result };
      }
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
      const result = await startDockChatRun(session, {
        attempt,
        cwd: submitCwd,
        composer: sentContentRef.current ?? { text, attachments: [] },
        create: () =>
          runDockChatCreate({
            options,
            persistPreferences: composerState.persistFormPreferences,
            encodeImages: () => encodeImages(images),
            createWorkspace: dockWorkspace
              ? (input) =>
                  dockChatWorkspace(
                    session,
                    input.cwd,
                    () => createDockWorkspace({ client, serverId, ...input }),
                    (workspaceId) => isDockWorkspaceListed(serverId, workspaceId),
                  )
              : null,
            createAgent: (createOptions) => client.createAgent(createOptions),
          }),
      });
      return { agentId: result.id, result };
    },
    // A dock that went off screen leaves the outcome to the one that comes back.
    onCreateSuccess: ({ result }) => {
      if (!mountedRef.current) return;
      settleDockChatSession(session, { status: "created", result });
      draftInput.clear("sent");
      onCreated(result);
    },
    onCreateError: (error) => {
      if (!mountedRef.current) return;
      settleDockChatSession(session, { status: "failed", error });
      onCreateFailed?.(error);
    },
  });

  // On mount: continue the create found running, or show the outcome of one that settled while
  // the dock was off screen.
  const latest = useRef({ flow, draftInput, onCreated, onCreateFailed });
  latest.current = { flow, draftInput, onCreated, onCreateFailed };
  useEffect(() => {
    mountedRef.current = true;
    const markUnmounted = () => {
      mountedRef.current = false;
    };
    const run = session.run;
    const giveBack = (failed: DockChatRun, error: Error) => {
      setRestore(failed.composer);
      setRestoredError(error.message);
    };
    if (run && run === resumed && !run.outcome) {
      if (continuedRef.current) return markUnmounted;
      continuedRef.current = true;
      latest.current.flow
        .continueCreateFromAttempt({ attempt: run.attempt, cwd: run.cwd })
        .catch((error: unknown) =>
          giveBack(run, error instanceof Error ? error : new Error(String(error))),
        );
    } else if (run?.outcome?.status === "failed") {
      settleDockChatSession(session, run.outcome);
      giveBack(run, run.outcome.error);
      latest.current.onCreateFailed?.(run.outcome.error);
    } else if (run?.outcome?.status === "created") {
      settleDockChatSession(session, run.outcome);
      latest.current.draftInput.clear("sent");
      latest.current.onCreated(run.outcome.result);
    }
    return markUnmounted;
  }, [resumed, session]);
  useEffect(() => {
    if (!restore || !draftInput.isHydrated) return;
    draftInput.replaceText(restore.text);
    draftInput.setAttachments(restore.attachments);
    setRestore(null);
  }, [draftInput, restore]);

  const { handleCreateFromInput } = flow;
  const submitMessage = useCallback(
    (payload: MessagePayload) => {
      setRestoredError(null);
      sentContentRef.current = {
        text: payload.text,
        attachments: userAttachmentsOnly(payload.attachments),
      };
      return handleCreateFromInput(payload);
    },
    [handleCreateFromInput],
  );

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
        onSubmitMessage={submitMessage}
        error={restoredError}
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
