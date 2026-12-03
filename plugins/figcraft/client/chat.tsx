import { useCallback, useEffect, useMemo, useRef } from "react";
import { Keyboard, Pressable, Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react-native";
import Animated, { runOnJS, useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { create } from "zustand";
import type { AgentSnapshotPayload } from "@jagentdesk/protocol/messages";
import type { CreateAgentRequestOptions } from "@jagentdesk/client/internal/daemon-client";
import {
  AgentConversationPanel,
  COMPACT_CONTENT_WIDTH,
  Composer,
  ComposerDock,
  EmbeddedAgentPaneProvider,
  Gesture,
  SidebarResizeHandle,
  buildDraftStoreKey,
  createDockWorkspace,
  encodeImages,
  generateDraftId,
  HEADER_INNER_HEIGHT,
  isWeb,
  navigateToAgent,
  useAgentInputDraft,
  useContainerWidthBelow,
  useDraftAgentCreateFlow,
  useHostRuntimeClient,
  useIsCompactFormFactor,
  useIsGumloopTheme,
  useProvidersSnapshot,
  useSessionStore,
  type Agent,
  type Theme,
  type WorkspaceDescriptor,
} from "../../../packages/app/src/plugins/builtin/host-api";
import {
  FIGCRAFT_AGENT_LABEL,
  FIGCRAFT_AGENT_TITLE,
  designContextAttachment,
  figcraftAgentSystemPrompt,
  findFigcraftAgent,
  type DesignContext,
} from "./chat-model";

// The FigCraft screen's agent chat (spec 48.2), built like the device page's chat (ADR-0074 §3):
// a full-height column on the right (desktop; closable and resizable) or a sheet (phone) holding
// the FigCraft agent as the app's agent pane. The agent is created on the first send as "FigCraft
// agent" in the user's first project (else home); every message carries the open design as a
// hidden text attachment, so the user's bubble shows only what they typed.

const ThemedX = withUnistyles(X);
const mutedTint = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

export const FIGCRAFT_CHAT_MIN_WIDTH = 320;
export const FIGCRAFT_CHAT_MAX_WIDTH = 720;
const FIGCRAFT_CHAT_DEFAULT_WIDTH = 400;

interface FigcraftChatState {
  /** Host → panel open; unset = open on desktop, closed on phones. */
  open: Record<string, boolean>;
  width: number;
  setOpen(key: string, open: boolean): void;
  setWidth(width: number): void;
}

const useFigcraftChatStore = create<FigcraftChatState>((set) => ({
  open: {},
  width: FIGCRAFT_CHAT_DEFAULT_WIDTH,
  setOpen: (key, open) => set((state) => ({ open: { ...state.open, [key]: open } })),
  setWidth: (width) =>
    set({ width: Math.max(FIGCRAFT_CHAT_MIN_WIDTH, Math.min(FIGCRAFT_CHAT_MAX_WIDTH, width)) }),
}));

/** The user's first project folder on this host, else home (`~`, expanded by the daemon). */
function useDefaultProjectDir(serverId: string): { dir: string; inProject: boolean } {
  const workspaces = useSessionStore((state) => state.sessions[serverId]?.workspaces);
  const projects = useSessionStore((state) => state.sessions[serverId]?.projects);
  return useMemo(() => {
    const fromWorkspace = [...(workspaces?.values() ?? [])]
      .map((ws: WorkspaceDescriptor) => ws.projectRootPath || ws.workspaceDirectory || "")
      .find(Boolean);
    if (fromWorkspace) return { dir: fromWorkspace, inProject: true };
    const fromProject = [...(projects?.values() ?? [])]
      .map((project) => project.projectRootPath)
      .find(Boolean);
    if (fromProject) return { dir: fromProject, inProject: true };
    return { dir: "~", inProject: false };
  }, [projects, workspaces]);
}

export interface FigcraftChat {
  /** The FigCraft agent, or null before the first send creates it. */
  agent: Agent | null;
  open: boolean;
  setOpen(open: boolean): void;
}

/** The FigCraft agent of this host and whether its chat panel shows. */
export function useFigcraftChat(serverId: string): FigcraftChat {
  const compact = useIsCompactFormFactor();
  const agentMap = useSessionStore((state) => state.sessions[serverId]?.agents);
  const agent = useMemo(() => findFigcraftAgent(agentMap?.values()), [agentMap]);
  const stored = useFigcraftChatStore((state) => state.open[serverId]);
  const storeSetOpen = useFigcraftChatStore((state) => state.setOpen);
  const setOpen = useCallback(
    (value: boolean) => storeSetOpen(serverId, value),
    [serverId, storeSetOpen],
  );
  return { agent, open: stored ?? !compact, setOpen };
}

function resolveModeId(modeIds: readonly string[], selected: string): string | undefined {
  if (modeIds.length === 0) return undefined;
  return modeIds.includes(selected) ? selected : modeIds[0];
}

interface ComposerChoices {
  modeOptions?: readonly { id: string }[];
  selectedMode?: string;
  effectiveModelId?: string | null;
  effectiveThinkingOptionId?: string | null;
  providerOptions?: CreateAgentRequestOptions["featureValues"];
}

/** `createAgent` options of the FigCraft agent from the composer's choices. */
function figcraftAgentOptions(input: {
  design: DesignContext | null;
  provider: string;
  cwd: string;
  text: string;
  clientMessageId: string;
  composer: ComposerChoices | null | undefined;
  images: CreateAgentRequestOptions["images"];
  attachments: CreateAgentRequestOptions["attachments"];
}): CreateAgentRequestOptions {
  const { design, composer } = input;
  const options: CreateAgentRequestOptions = {
    provider: input.provider,
    cwd: input.cwd,
    title: FIGCRAFT_AGENT_TITLE,
    systemPrompt: figcraftAgentSystemPrompt(),
    labels: { [FIGCRAFT_AGENT_LABEL]: "screen" },
    clientMessageId: input.clientMessageId,
    initialPrompt: input.text,
    attachments: [...(input.attachments ?? []), designContextAttachment(design)],
  };
  const modeId = resolveModeId(
    (composer?.modeOptions ?? []).map((mode) => mode.id),
    composer?.selectedMode ?? "",
  );
  if (modeId) options.modeId = modeId;
  if (composer?.effectiveModelId) options.model = composer.effectiveModelId;
  if (composer?.effectiveThinkingOptionId)
    options.thinkingOptionId = composer.effectiveThinkingOptionId;
  if (composer?.providerOptions) options.featureValues = composer.providerOptions;
  if (input.images && input.images.length > 0) options.images = input.images;
  return options;
}

/** Before the agent exists: the real composer with provider/model; sending creates it. */
function NewFigcraftAgentComposer({
  serverId,
  design,
  focused,
  isCompactLayout,
}: {
  serverId: string;
  design: DesignContext | null;
  focused: boolean;
  isCompactLayout: boolean;
}) {
  const client = useHostRuntimeClient(serverId);
  const project = useDefaultProjectDir(serverId);
  const draftId = useMemo(() => generateDraftId(), []);
  const tabId = `figcraft-draft-${serverId}`;
  const draftKey = useMemo(
    () => buildDraftStoreKey({ serverId, agentId: tabId, draftId }),
    [serverId, tabId, draftId],
  );
  const draftInput = useAgentInputDraft({
    draftKey,
    composer: {
      initialServerId: serverId,
      initialValues: { workingDir: project.dir },
      isVisible: true,
      lockedWorkingDir: project.dir,
    },
  });
  const composerState = draftInput.composerState;
  const { isSubmitting, handleCreateFromInput } = useDraftAgentCreateFlow<
    null,
    AgentSnapshotPayload
  >({
    draftId,
    getPendingServerId: () => serverId,
    onBeforeSubmit: async () => {
      await composerState?.persistFormPreferences?.();
      if (isWeb) (document.activeElement as HTMLElement | null)?.blur?.();
      Keyboard.dismiss();
    },
    buildDraftAgent: () => null,
    createRequest: async ({ attempt, text, images, attachments, cwd }) => {
      if (!client) throw new Error("Host disconnected");
      const provider = composerState?.selectedProvider;
      if (!provider) throw new Error("Select a model first");
      const options = figcraftAgentOptions({
        design,
        provider,
        cwd,
        text,
        clientMessageId: attempt.clientMessageId,
        composer: composerState,
        images: await encodeImages(images),
        attachments: Array.isArray(attachments) ? attachments : undefined,
      });
      // In a project the agent gets its own workspace there, so it is listed under the project.
      if (project.inProject) {
        const home = await createDockWorkspace({
          client,
          serverId,
          cwd,
          title: options.title ?? undefined,
        });
        options.workspaceId = home.workspaceId;
        options.cwd = home.cwd;
      }
      const result = await client.createAgent(options);
      return { agentId: result.id, result };
    },
    // The new agent carries the FigCraft label, so useFigcraftChat finds it and the panel switches.
    onCreateSuccess: () => {
      draftInput.clear("sent");
    },
  });
  const agentControls = useMemo(
    () => (composerState ? { ...composerState.agentControls, disabled: isSubmitting } : undefined),
    [composerState, isSubmitting],
  );
  if (!composerState) return null;
  return (
    <Composer
      agentId={tabId}
      serverId={serverId}
      isPaneFocused={focused}
      onSubmitMessage={handleCreateFromInput}
      isSubmitLoading={isSubmitting}
      blurOnSubmit
      textSource={draftInput.textSource}
      textReplacement={draftInput.textReplacement}
      onChangeText={draftInput.editText}
      attachments={draftInput.attachments}
      onChangeAttachments={draftInput.setAttachments}
      cwd={composerState.workingDir}
      clearDraft={draftInput.clear}
      autoFocus={false}
      autoFocusKey={String(draftInput.attachmentFocusRequestId)}
      commandDraft={composerState.commandDraft}
      agentControls={agentControls}
      isCompactLayout={isCompactLayout}
    />
  );
}

/** Keeps the shown agent's timeline synced while the panel is open (it is not a workspace tab). */
function useVisibleAgentTimeline(serverId: string, sourceKey: string, agentId: string | null) {
  const viewedTimelineSync = useSessionStore(
    (state) => state.sessions[serverId]?.viewedTimelineSync ?? null,
  );
  useEffect(() => {
    if (!viewedTimelineSync) return;
    const sourceId = `figcraft-chat:${sourceKey}`;
    viewedTimelineSync.replaceVisibleAgentIds(sourceId, agentId ? [agentId] : []);
    return () => viewedTimelineSync.replaceVisibleAgentIds(sourceId, []);
  }, [agentId, sourceKey, viewedTimelineSync]);
}

/** Drag the panel's left edge (desktop). */
function usePanelResize() {
  const width = useFigcraftChatStore((state) => state.width);
  const setWidth = useFigcraftChatStore((state) => state.setWidth);
  const live = useSharedValue(width);
  useEffect(() => {
    live.value = width;
  }, [live, width]);
  const startRef = useRef(width);
  const gesture = useMemo(
    () =>
      Gesture.Pan()
        .onStart(() => {
          startRef.current = width;
        })
        .onUpdate((event) => {
          const next = Math.max(
            FIGCRAFT_CHAT_MIN_WIDTH,
            Math.min(FIGCRAFT_CHAT_MAX_WIDTH, startRef.current - event.translationX),
          );
          live.value = next;
          runOnJS(setWidth)(next);
        }),
    [live, setWidth, width],
  );
  const style = useAnimatedStyle(() => ({ width: live.value }));
  return { gesture, style };
}

/** Before the first send: the app's composer dock with an empty conversation above it. */
function DraftFigcraftChat({
  serverId,
  design,
  focused,
}: {
  serverId: string;
  design: DesignContext | null;
  focused: boolean;
}) {
  const { t } = useTranslation();
  const { entries } = useProvidersSnapshot(serverId);
  const hasProvider = Boolean(entries?.some((entry) => entry.enabled));
  // The agent pane's rule: a narrow column gets the compact composer (agent-panel.tsx).
  const { onLayout, isBelow: isCompactLayout } = useContainerWidthBelow(COMPACT_CONTENT_WIDTH, {
    initialIsBelow: true,
  });
  const empty = (
    <View style={styles.empty}>
      <Text style={styles.emptyText}>
        {hasProvider ? t("figcraft.chat.empty") : t("figcraft.chat.needProvider")}
      </Text>
    </View>
  );
  const composer = hasProvider ? (
    <View style={styles.inputArea} onLayout={onLayout}>
      <NewFigcraftAgentComposer
        serverId={serverId}
        design={design}
        focused={focused}
        isCompactLayout={isCompactLayout}
      />
    </View>
  ) : null;
  return <ComposerDock>{[empty, composer]}</ComposerDock>;
}

/** The FigCraft agent's chat: header (name opens the full chat; close), conversation, composer. */
// oxlint-disable-next-line complexity -- ported from the device page chat panel
export function FigcraftChatPanel({
  serverId,
  design,
  chat,
  focused,
}: {
  serverId: string;
  design: DesignContext | null;
  chat: FigcraftChat;
  focused: boolean;
}) {
  const { t } = useTranslation();
  const compact = useIsCompactFormFactor();
  const gumloop = useIsGumloopTheme();
  const resize = usePanelResize();
  const { agent, open, setOpen } = chat;
  const close = useCallback(() => setOpen(false), [setOpen]);
  const openFull = useCallback(() => {
    if (agent) navigateToAgent({ serverId, agentId: agent.id });
  }, [agent, serverId]);
  const designPath = design?.path ?? null;
  const designName = design?.name ?? "";
  const figmaFileKey = design?.figmaFileKey ?? null;
  const hidden = useMemo(
    () => [
      designContextAttachment(
        designPath ? { path: designPath, name: designName, figmaFileKey } : null,
      ),
    ],
    [designName, designPath, figmaFileKey],
  );
  useVisibleAgentTimeline(serverId, serverId, open ? (agent?.id ?? null) : null);
  if (!open) return null;
  const title = agent?.title || FIGCRAFT_AGENT_TITLE;
  const body = (
    <>
      <View style={gumloop && !compact ? [styles.header, styles.gumloopHeader] : styles.header}>
        <Pressable
          style={styles.titleButton}
          onPress={openFull}
          disabled={!agent}
          accessibilityRole="button"
          accessibilityLabel={agent ? t("figcraft.chat.openFull", { agent: title }) : title}
          testID="figcraft-chat-title"
        >
          <Text
            style={gumloop && !compact ? [styles.title, styles.gumloopTitle] : styles.title}
            numberOfLines={1}
          >
            {title}
          </Text>
        </Pressable>
        <Pressable
          style={styles.closeButton}
          onPress={close}
          accessibilityRole="button"
          accessibilityLabel={t("figcraft.chat.close")}
          hitSlop={8}
          testID="figcraft-chat-close"
        >
          <ThemedX size={18} uniProps={mutedTint} />
        </Pressable>
      </View>
      <View style={styles.body} testID="figcraft-composer">
        {agent ? (
          <EmbeddedAgentPaneProvider
            serverId={serverId}
            workspaceId={agent.workspaceId ?? null}
            agentId={agent.id}
            tabId={`figcraft-chat-${agent.id}`}
            onClose={close}
            composerHiddenAttachments={hidden}
          >
            <AgentConversationPanel />
          </EmbeddedAgentPaneProvider>
        ) : (
          <DraftFigcraftChat serverId={serverId} design={design} focused={focused} />
        )}
      </View>
    </>
  );
  if (compact)
    return (
      <View style={styles.sheet} testID="figcraft-chat-sheet">
        {body}
      </View>
    );
  return (
    <Animated.View style={[styles.panel, resize.style]} testID="figcraft-chat-panel">
      <SidebarResizeHandle edge="left" gesture={resize.gesture} testID="figcraft-chat-resize" />
      {body}
    </Animated.View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  // The app's agent panel wraps its composer the same way (agent-panel.tsx inputAreaWrapper).
  inputArea: { width: "100%", flexShrink: 1, flexGrow: 1 },
  empty: { flex: 1, alignItems: "center", justifyContent: "center", padding: theme.spacing[6] },
  emptyText: {
    maxWidth: 320,
    textAlign: "center",
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },
  panel: {
    position: "relative",
    height: "100%",
    minHeight: 0,
    borderLeftWidth: 1,
    borderLeftColor: theme.colors.border,
    backgroundColor: theme.colors.surface0,
  },
  sheet: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    top: "12%",
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    // Top edge only: the composer keeps the phone agent chat's full width.
    borderTopWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface0,
    overflow: "hidden",
    zIndex: 20,
    elevation: 8,
  },
  // Same row as the workspace inspector's header (explorer-sidebar.tsx).
  header: {
    height: HEADER_INNER_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingHorizontal: theme.spacing[2],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  gumloopHeader: { height: 64, backgroundColor: theme.colors.surface0 },
  titleButton: {
    flex: 1,
    minWidth: 0,
    paddingVertical: theme.spacing[2],
    paddingHorizontal: theme.spacing[3],
  },
  title: {
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.normal,
    color: theme.colors.foreground,
  },
  gumloopTitle: { fontSize: 16 },
  closeButton: { padding: theme.spacing[2], borderRadius: theme.borderRadius.md },
  body: { flex: 1, minHeight: 0 },
}));
