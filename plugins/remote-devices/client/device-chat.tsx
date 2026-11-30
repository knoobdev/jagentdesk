import { useCallback, useEffect, useMemo, useRef } from "react";
import { Keyboard, Pressable, Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { MessageSquare, X } from "lucide-react-native";
import Animated, { runOnJS, useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { create } from "zustand";
import type { AgentSnapshotPayload } from "@jagentdesk/protocol/messages";
import type { CreateAgentRequestOptions } from "@jagentdesk/client/internal/daemon-client";
import {
  AgentConversationPanel,
  Composer,
  EmbeddedAgentPaneProvider,
  Gesture,
  SidebarResizeHandle,
  buildDraftStoreKey,
  createDockWorkspace,
  createMessageSubmissionWriter,
  dispatchComposerAgentMessage,
  encodeImages,
  generateDraftId,
  isWeb,
  navigateToAgent,
  prepareBuiltinTurn,
  useAgentInputDraft,
  useDraftAgentCreateFlow,
  useHostRuntimeClient,
  useIsCompactFormFactor,
  useProvidersSnapshot,
  useSessionStore,
  type Agent,
  type Theme,
  type WorkspaceDescriptor,
} from "../../../packages/app/src/plugins/builtin/host-api";
import {
  DEVICE_AGENT_LABEL,
  deviceAgentSystemPrompt,
  deviceAgentTitle,
  deviceContextAttachment,
  findDeviceAgent,
} from "./chat-model";
import type { RemoteDeviceView } from "./types";

// The device page's agent chat (ADR-0074 §3, spec 45.2 / A45.13). A panel next to the live view
// (desktop; closable and resizable) or a sheet over it (phone) holds the device's own agent: its
// name in the header (opens the full chat), the conversation, and the app's real agent composer at
// the bottom. There is no agent picker: the page belongs to one device, and its agent is created on
// the first send as "{{device}} agent" in the user's first project (else home) with the device in
// its system prompt. Every message carries the device context as a hidden text attachment, so the
// user's bubble shows only what they typed. Model and provider come from the composer's controls.

const ThemedMessage = withUnistyles(MessageSquare);
const ThemedX = withUnistyles(X);
const mutedTint = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

export const DEVICE_CHAT_MIN_WIDTH = 320;
export const DEVICE_CHAT_MAX_WIDTH = 720;
const DEVICE_CHAT_DEFAULT_WIDTH = 400;

interface DeviceChatState {
  /** Device key → panel open; unset = open on desktop, closed on phones. */
  open: Record<string, boolean>;
  /** Panel width on desktop, shared by every device page. */
  width: number;
  setOpen(key: string, open: boolean): void;
  setWidth(width: number): void;
}

const useDeviceChatStore = create<DeviceChatState>((set) => ({
  open: {},
  width: DEVICE_CHAT_DEFAULT_WIDTH,
  setOpen: (key, open) => set((state) => ({ open: { ...state.open, [key]: open } })),
  setWidth: (width) =>
    set({ width: Math.max(DEVICE_CHAT_MIN_WIDTH, Math.min(DEVICE_CHAT_MAX_WIDTH, width)) }),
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

export interface DeviceChat {
  /** The device's own agent, or null before the first send creates it. */
  agent: Agent | null;
  open: boolean;
  setOpen(open: boolean): void;
}

/** The device's agent and whether its chat panel shows. */
export function useDeviceChat(serverId: string, device: RemoteDeviceView): DeviceChat {
  const compact = useIsCompactFormFactor();
  const agentMap = useSessionStore((state) => state.sessions[serverId]?.agents);
  const agent = useMemo(
    () => findDeviceAgent(agentMap?.values(), device.key),
    [agentMap, device.key],
  );
  const stored = useDeviceChatStore((state) => state.open[device.key]);
  const storeSetOpen = useDeviceChatStore((state) => state.setOpen);
  const setOpen = useCallback(
    (value: boolean) => storeSetOpen(device.key, value),
    [device.key, storeSetOpen],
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

/** `createAgent` options of the device's own agent from the composer's choices. */
function deviceAgentOptions(input: {
  device: RemoteDeviceView;
  provider: string;
  cwd: string;
  text: string;
  clientMessageId: string;
  composer: ComposerChoices | null | undefined;
  images: CreateAgentRequestOptions["images"];
  attachments: CreateAgentRequestOptions["attachments"];
}): CreateAgentRequestOptions {
  const { device, composer } = input;
  const options: CreateAgentRequestOptions = {
    provider: input.provider,
    cwd: input.cwd,
    title: deviceAgentTitle(device),
    systemPrompt: deviceAgentSystemPrompt(device),
    labels: { [DEVICE_AGENT_LABEL]: device.key },
    clientMessageId: input.clientMessageId,
    initialPrompt: input.text,
    attachments: [...(input.attachments ?? []), deviceContextAttachment(device)],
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

/** Before the device has an agent: the real composer with provider/model; sending creates it. */
function NewDeviceAgentComposer({
  serverId,
  device,
  focused,
}: {
  serverId: string;
  device: RemoteDeviceView;
  focused: boolean;
}) {
  const client = useHostRuntimeClient(serverId);
  const project = useDefaultProjectDir(serverId);
  const draftId = useMemo(() => generateDraftId(), []);
  const tabId = `remote-device-draft-${device.key}`;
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
      const options = deviceAgentOptions({
        device,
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
    // The new agent carries the device label, so useDeviceChat finds it and the panel switches.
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
    />
  );
}

/** The device's agent: the real composer for it; each message carries the hidden device context. */
function AgentComposer({
  serverId,
  device,
  agent,
  focused,
}: {
  serverId: string;
  device: RemoteDeviceView;
  agent: Agent;
  focused: boolean;
}) {
  const client = useHostRuntimeClient(serverId);
  const draftInput = useAgentInputDraft({
    draftKey: buildDraftStoreKey({ serverId, agentId: agent.id }),
  });
  const submit = useCallback(
    async ({
      text,
      attachments,
    }: {
      text: string;
      attachments: Parameters<typeof dispatchComposerAgentMessage>[0]["attachments"];
    }) => {
      if (!client) throw new Error("Host disconnected");
      const turn = prepareBuiltinTurn({ serverId, agentId: agent.id, text });
      await dispatchComposerAgentMessage({
        client,
        agentId: agent.id,
        text,
        attachments,
        hiddenAttachments: [deviceContextAttachment(device)],
        encodeImages,
        submission: createMessageSubmissionWriter(serverId),
        skillIds: turn.skillIds,
      });
      turn.commit();
    },
    [agent.id, client, device, serverId],
  );
  return (
    <Composer
      agentId={agent.id}
      serverId={serverId}
      workspaceId={agent.workspaceId}
      isPaneFocused={focused}
      onSubmitMessage={submit}
      textSource={draftInput.textSource}
      textReplacement={draftInput.textReplacement}
      onChangeText={draftInput.editText}
      attachments={draftInput.attachments}
      onChangeAttachments={draftInput.setAttachments}
      cwd={agent.cwd}
      clearDraft={draftInput.clear}
      autoFocus={false}
      autoFocusKey={String(draftInput.attachmentFocusRequestId)}
    />
  );
}

/** The panel's composer: the device's agent, or the draft composer whose send creates it. */
function DeviceChatComposer({
  serverId,
  device,
  agent,
  focused,
}: {
  serverId: string;
  device: RemoteDeviceView;
  agent: Agent | null;
  focused: boolean;
}) {
  const { t } = useTranslation();
  const { entries } = useProvidersSnapshot(serverId);
  const hasProvider = Boolean(entries?.some((entry) => entry.enabled));
  if (agent)
    return (
      <AgentComposer
        key={agent.id}
        serverId={serverId}
        device={device}
        agent={agent}
        focused={focused}
      />
    );
  if (hasProvider)
    return (
      <NewDeviceAgentComposer
        key={device.key}
        serverId={serverId}
        device={device}
        focused={focused}
      />
    );
  return <Text style={styles.hint}>{t("remoteDevices.chat.needProvider")}</Text>;
}

/** Keeps the shown agent's timeline synced while the panel is open (it is not a workspace tab). */
function useVisibleAgentTimeline(serverId: string, sourceKey: string, agentId: string | null) {
  const viewedTimelineSync = useSessionStore(
    (state) => state.sessions[serverId]?.viewedTimelineSync ?? null,
  );
  useEffect(() => {
    if (!viewedTimelineSync) return;
    const sourceId = `remote-device-chat:${sourceKey}`;
    viewedTimelineSync.replaceVisibleAgentIds(sourceId, agentId ? [agentId] : []);
    return () => viewedTimelineSync.replaceVisibleAgentIds(sourceId, []);
  }, [agentId, sourceKey, viewedTimelineSync]);
}

/** Drag the panel's left edge (desktop). */
function usePanelResize() {
  const width = useDeviceChatStore((state) => state.width);
  const setWidth = useDeviceChatStore((state) => state.setWidth);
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
            DEVICE_CHAT_MIN_WIDTH,
            Math.min(DEVICE_CHAT_MAX_WIDTH, startRef.current - event.translationX),
          );
          live.value = next;
          runOnJS(setWidth)(next);
        }),
    [live, setWidth, width],
  );
  const style = useAnimatedStyle(() => ({ width: live.value }));
  return { gesture, style };
}

/**
 * The device's agent chat: header (agent name, close), conversation, composer at the bottom. A
 * resizable column next to the live view on desktop, a sheet over it on phones.
 */
export function DeviceChatPanel({
  serverId,
  device,
  chat,
  focused,
}: {
  serverId: string;
  device: RemoteDeviceView;
  chat: DeviceChat;
  focused: boolean;
}) {
  const { t } = useTranslation();
  const compact = useIsCompactFormFactor();
  const resize = usePanelResize();
  const { agent, open, setOpen } = chat;
  const close = useCallback(() => setOpen(false), [setOpen]);
  const openFull = useCallback(() => {
    if (agent) navigateToAgent({ serverId, agentId: agent.id });
  }, [agent, serverId]);
  useVisibleAgentTimeline(serverId, device.key, open ? (agent?.id ?? null) : null);
  if (!open) return null;
  const title = agent?.title || deviceAgentTitle(device);
  const body = (
    <>
      <View style={styles.panelHeader}>
        <ThemedMessage size={15} uniProps={mutedTint} />
        <Pressable
          style={styles.titleButton}
          onPress={openFull}
          disabled={!agent}
          accessibilityRole="button"
          accessibilityLabel={agent ? t("remoteDevices.chat.openFull", { agent: title }) : title}
          testID="remote-device-chat-title"
        >
          <Text style={agent ? styles.panelTitleLink : styles.panelTitle} numberOfLines={1}>
            {title}
          </Text>
        </Pressable>
        <Pressable
          style={styles.iconButton}
          onPress={close}
          accessibilityRole="button"
          accessibilityLabel={t("remoteDevices.chat.close")}
          hitSlop={8}
          testID="remote-device-chat-close"
        >
          <ThemedX size={16} uniProps={mutedTint} />
        </Pressable>
      </View>
      <View style={styles.panelBody}>
        {agent ? (
          <EmbeddedAgentPaneProvider
            serverId={serverId}
            workspaceId={agent.workspaceId ?? null}
            agentId={agent.id}
            tabId={`remote-device-chat-${device.key}-${agent.id}`}
            onClose={close}
            hideComposer
          >
            <AgentConversationPanel />
          </EmbeddedAgentPaneProvider>
        ) : (
          <Text style={styles.empty}>{t("remoteDevices.chat.empty", { agent: title })}</Text>
        )}
      </View>
      <View style={styles.panelComposer} testID="remote-device-composer">
        <DeviceChatComposer serverId={serverId} device={device} agent={agent} focused={focused} />
      </View>
    </>
  );
  if (compact)
    return (
      <View style={styles.sheet} testID="remote-device-chat-sheet">
        {body}
      </View>
    );
  return (
    <Animated.View style={[styles.panel, resize.style]} testID="remote-device-chat-panel">
      <SidebarResizeHandle
        edge="left"
        gesture={resize.gesture}
        testID="remote-device-chat-resize"
      />
      {body}
    </Animated.View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  hint: { fontSize: 13, color: theme.colors.foregroundMuted, padding: theme.spacing[2] },
  empty: {
    fontSize: 13,
    color: theme.colors.foregroundMuted,
    padding: theme.spacing[4],
    textAlign: "center",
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
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface0,
    overflow: "hidden",
    zIndex: 20,
    elevation: 8,
  },
  panelHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[2],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  titleButton: { flex: 1, minWidth: 0 },
  panelTitle: {
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  panelTitleLink: {
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.accent,
  },
  iconButton: {
    width: 28,
    height: 28,
    borderRadius: theme.borderRadius.md,
    alignItems: "center",
    justifyContent: "center",
  },
  panelBody: { flex: 1, minHeight: 0 },
  panelComposer: {
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
    paddingTop: theme.spacing[1],
  },
}));
