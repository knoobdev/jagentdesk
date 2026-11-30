import { useCallback, useMemo } from "react";
import { Keyboard, Pressable, Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { Bot, ChevronDown, MessageSquare, X } from "lucide-react-native";
import { create } from "zustand";
import type { AgentSnapshotPayload } from "@jagentdesk/protocol/messages";
import type { CreateAgentRequestOptions } from "@jagentdesk/client/internal/daemon-client";
import {
  AgentConversationPanel,
  Composer,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmbeddedAgentPaneProvider,
  buildDraftStoreKey,
  createDockWorkspace,
  createMessageSubmissionWriter,
  dispatchComposerAgentMessage,
  encodeImages,
  generateDraftId,
  isWeb,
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
  pickableAgents,
  resolveChatTarget,
  withDeviceContext,
} from "./chat-model";
import type { RemoteDeviceView } from "./types";

// The device page's agent composer and chat (ADR-0074 §3, spec 45.2 / A45.13). Under the live view
// sits the app's real agent composer. It talks to the device's own agent by default — created on
// the first send as "{{device}} agent" in the user's first project (else home) with the device in
// its system prompt — or to another agent picked from the menu. Every message carries the device
// context line. The chosen agent's conversation shows next to the live view (desktop) or in a
// sheet over it (phone); its own composer is hidden there so there is one place to type.

const ThemedBot = withUnistyles(Bot);
const ThemedChevron = withUnistyles(ChevronDown);
const ThemedMessage = withUnistyles(MessageSquare);
const ThemedX = withUnistyles(X);
const mutedTint = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

interface DeviceChatState {
  /** Device key → the agent picked in the menu (null: the device's own agent). */
  picked: Record<string, string | null>;
  /** Device key → chat panel open. Opens when a message is sent. */
  open: Record<string, boolean>;
  pick(key: string, agentId: string | null): void;
  setOpen(key: string, open: boolean): void;
}

const useDeviceChatStore = create<DeviceChatState>((set) => ({
  picked: {},
  open: {},
  pick: (key, agentId) => set((state) => ({ picked: { ...state.picked, [key]: agentId } })),
  setOpen: (key, open) => set((state) => ({ open: { ...state.open, [key]: open } })),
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
  agent: Agent | null;
  isDeviceAgent: boolean;
  others: Agent[];
  open: boolean;
  setOpen(open: boolean): void;
  pick(agentId: string | null): void;
}

/** Which agent the device page talks to, and whether its chat is showing. */
export function useDeviceChat(serverId: string, device: RemoteDeviceView): DeviceChat {
  const agentMap = useSessionStore((state) => state.sessions[serverId]?.agents);
  const agents = useMemo(() => [...(agentMap?.values() ?? [])], [agentMap]);
  const pickedAgentId = useDeviceChatStore((state) => state.picked[device.key] ?? null);
  const open = useDeviceChatStore((state) => state.open[device.key] ?? false);
  const storePick = useDeviceChatStore((state) => state.pick);
  const storeSetOpen = useDeviceChatStore((state) => state.setOpen);
  const target = useMemo(
    () => resolveChatTarget({ agents, deviceKey: device.key, pickedAgentId }),
    [agents, device.key, pickedAgentId],
  );
  const deviceAgentId = target.isDeviceAgent ? (target.agent?.id ?? null) : null;
  const others = useMemo(() => pickableAgents(agents, deviceAgentId), [agents, deviceAgentId]);
  const setOpen = useCallback(
    (value: boolean) => storeSetOpen(device.key, value),
    [device.key, storeSetOpen],
  );
  const pick = useCallback(
    (agentId: string | null) => storePick(device.key, agentId),
    [device.key, storePick],
  );
  return { ...target, others, open: open && target.agent !== null, setOpen, pick };
}

function TargetItem({
  label,
  selected,
  onSelect,
  agentId,
  testID,
}: {
  label: string;
  selected: boolean;
  onSelect: (agentId: string | null) => void;
  agentId: string | null;
  testID: string;
}) {
  const select = useCallback(() => onSelect(agentId), [agentId, onSelect]);
  return (
    <DropdownMenuItem onSelect={select} selected={selected} showSelectedCheck testID={testID}>
      {label}
    </DropdownMenuItem>
  );
}

/** "Send to …": the device's agent (default) or another existing agent. */
function TargetPicker({ device, chat }: { device: RemoteDeviceView; chat: DeviceChat }) {
  const { t } = useTranslation();
  const deviceLabel =
    chat.isDeviceAgent && chat.agent
      ? t("remoteDevices.chat.deviceAgent", { device: device.name })
      : t("remoteDevices.chat.newDeviceAgent", { device: device.name });
  const current = chat.isDeviceAgent
    ? deviceLabel
    : (chat.agent?.title ?? t("remoteDevices.chat.untitled"));
  const toggleChat = useCallback(() => chat.setOpen(!chat.open), [chat]);
  return (
    <View style={styles.targetRow}>
      <Text style={styles.targetLabel}>{t("remoteDevices.chat.sendTo")}</Text>
      <DropdownMenu>
        <DropdownMenuTrigger
          style={styles.targetTrigger}
          accessibilityLabel={t("remoteDevices.chat.sendTo")}
          testID="remote-device-chat-target"
        >
          <ThemedBot size={14} uniProps={mutedTint} />
          <Text style={styles.targetName} numberOfLines={1}>
            {current}
          </Text>
          <ThemedChevron size={14} uniProps={mutedTint} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" width={280}>
          <TargetItem
            label={deviceLabel}
            agentId={null}
            selected={chat.isDeviceAgent}
            onSelect={chat.pick}
            testID="remote-device-chat-target-device"
          />
          {chat.others.map((agent) => (
            <TargetItem
              key={agent.id}
              label={agent.title || t("remoteDevices.chat.untitled")}
              agentId={agent.id}
              selected={!chat.isDeviceAgent && chat.agent?.id === agent.id}
              onSelect={chat.pick}
              testID={`remote-device-chat-target-${agent.id}`}
            />
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {chat.agent ? (
        <Pressable
          style={chat.open ? [styles.chatToggle, styles.chatToggleOn] : styles.chatToggle}
          onPress={toggleChat}
          accessibilityRole="button"
          accessibilityLabel={
            chat.open ? t("remoteDevices.chat.close") : t("remoteDevices.chat.open")
          }
          testID="remote-device-chat-toggle"
        >
          <ThemedMessage size={14} uniProps={mutedTint} />
          <Text style={styles.chatToggleText}>{t("remoteDevices.chat.open")}</Text>
        </Pressable>
      ) : null}
    </View>
  );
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
    initialPrompt: withDeviceContext(device, input.text),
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
  if (input.attachments && input.attachments.length > 0) options.attachments = input.attachments;
  return options;
}

/** Before the device has an agent: the real composer with provider/model; sending creates it. */
function NewDeviceAgentComposer({
  serverId,
  device,
  focused,
  onCreated,
}: {
  serverId: string;
  device: RemoteDeviceView;
  focused: boolean;
  onCreated: (agentId: string) => void;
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
    onCreateSuccess: ({ result }) => {
      draftInput.clear("sent");
      onCreated(result.id);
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

/** An existing agent: the real composer for it; each message gets the device context line. */
function AgentComposer({
  serverId,
  device,
  agent,
  focused,
  onSent,
}: {
  serverId: string;
  device: RemoteDeviceView;
  agent: Agent;
  focused: boolean;
  onSent: () => void;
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
        text: withDeviceContext(device, text),
        attachments,
        encodeImages,
        submission: createMessageSubmissionWriter(serverId),
        skillIds: turn.skillIds,
      });
      turn.commit();
      onSent();
    },
    [agent.id, client, device, onSent, serverId],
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

/** Under the live view: "Send to …" and the composer. */
export function DeviceComposer({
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
  const { entries } = useProvidersSnapshot(serverId);
  const hasProvider = Boolean(entries?.some((entry) => entry.enabled));
  const { pick, setOpen } = chat;
  const opened = useCallback(() => setOpen(true), [setOpen]);
  const created = useCallback(
    (agentId: string) => {
      pick(agentId);
      setOpen(true);
    },
    [pick, setOpen],
  );
  let body;
  if (chat.agent)
    body = (
      <AgentComposer
        key={chat.agent.id}
        serverId={serverId}
        device={device}
        agent={chat.agent}
        focused={focused}
        onSent={opened}
      />
    );
  else if (hasProvider)
    body = (
      <NewDeviceAgentComposer
        key={device.key}
        serverId={serverId}
        device={device}
        focused={focused}
        onCreated={created}
      />
    );
  else body = <Text style={styles.hint}>{t("remoteDevices.chat.needProvider")}</Text>;
  return (
    <View style={styles.composer} testID="remote-device-composer">
      <TargetPicker device={device} chat={chat} />
      {body}
    </View>
  );
}

/** The chosen agent's conversation: a column next to the live view, or a sheet on phones. */
export function DeviceChatPanel({
  serverId,
  device,
  chat,
}: {
  serverId: string;
  device: RemoteDeviceView;
  chat: DeviceChat;
}) {
  const { t } = useTranslation();
  const compact = useIsCompactFormFactor();
  const { setOpen } = chat;
  const close = useCallback(() => setOpen(false), [setOpen]);
  const agent = chat.agent;
  if (!chat.open || !agent) return null;
  const title = agent.title || t("remoteDevices.chat.untitled");
  return (
    <View
      style={compact ? styles.sheet : styles.panel}
      testID={compact ? "remote-device-chat-sheet" : "remote-device-chat-panel"}
    >
      <View style={styles.panelHeader}>
        <ThemedMessage size={15} uniProps={mutedTint} />
        <Text style={styles.panelTitle} numberOfLines={1}>
          {t("remoteDevices.chat.title", { agent: title })}
        </Text>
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
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  composer: { gap: theme.spacing[1] },
  targetRow: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  targetLabel: { fontSize: 13, color: theme.colors.foregroundMuted },
  targetTrigger: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1],
    maxWidth: 320,
    minWidth: 0,
    paddingHorizontal: theme.spacing[2],
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  targetName: {
    flexShrink: 1,
    minWidth: 0,
    fontSize: 13,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  chatToggle: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1],
    marginLeft: "auto",
    paddingHorizontal: theme.spacing[2],
    paddingVertical: 4,
    borderRadius: 8,
  },
  chatToggleOn: { backgroundColor: theme.colors.surface2 },
  chatToggleText: { fontSize: 13, color: theme.colors.foregroundMuted },
  hint: { fontSize: 13, color: theme.colors.foregroundMuted, paddingVertical: theme.spacing[2] },
  panel: {
    width: 380,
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
  panelTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  iconButton: {
    width: 28,
    height: 28,
    borderRadius: theme.borderRadius.md,
    alignItems: "center",
    justifyContent: "center",
  },
  panelBody: { flex: 1, minHeight: 0 },
}));
