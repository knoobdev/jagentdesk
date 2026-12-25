import { ProviderSwitchRow } from "@/continuity/provider-switch-row";
import { RegroundingRow } from "@/continuity/regrounding-row";
import { buildProviderSegments } from "@/continuity/provider-segments";
import { UsageLimitRow } from "@/continuity/usage-limit-row";
import { useChatOutlineRail } from "@/chat-rail";
import { MessageActionsAgentContext } from "./message-actions-context";
import { isGuestShareMode } from "@/screens/share/guest-share-mode";
import { SubagentLaunchMarker } from "@/subagents/launch-marker";
import { useRevealedText } from "@/hooks/use-revealed-text";
import { useMessageSenderNavigation } from "./message-sender";
import { createStreamPresentation } from "./presentation";
import { useInstalledTimelineTransform, PluginTimelineItemView } from "@/plugins/timeline";
import { botPermissionCardText } from "@/bots/permission-card-text";
import { renderStreamRow, type RenderStreamItem } from "./stream-row";
import { GumloopAgentHeader } from "@/components/gumloop-shell/chat-headers";
import { GUMLOOP_MESSAGE_INDENT } from "@/components/gumloop-shell/chat-layout";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { indexBackgroundStarts, readBackgroundTimelineEvent } from "@/background-work/timeline";
import { BackgroundTaskTimelineRow } from "@/background-work/timeline-row";
import { requestBackgroundWorkTrackOpen } from "@/background-work/shared";
import React, {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import {
  View,
  Text,
  Pressable,
  Platform,
  type PressableStateCallbackType,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useIsCompactFormFactor } from "@/constants/layout";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { Check, ChevronDown, X } from "lucide-react-native";
import { usePanelStore } from "@/stores/panel-store";
import {
  AssistantMessage,
  SpeakMessage,
  UserMessage,
  ActivityLog,
  ToolCall,
  TodoListCard,
  CompactionMarker,
  MessageOuterSpacingProvider,
  type InlinePathTarget,
} from "@/components/message";
import { PlanCard } from "@/components/plan-card";
import { getStreamItemMessageId, type StreamItem } from "@/types/stream";
import type { PendingMessageSubmission } from "@/composer/submission/model";
import type { TurnPresentation } from "@/timeline/turn-liveness";
import type { PendingPermission } from "@/types/shared";
import type {
  AgentCapabilityFlags,
  AgentPermissionAction,
  AgentPermissionRequest,
  AgentPermissionResponse,
} from "@jagentdesk/protocol/agent-types";
import { visiblePermissionActions } from "./remote-approval-actions";
import { type AgentScreenAgent } from "@/hooks/use-agent-screen-state-machine";
import { useSessionStore } from "@/stores/session-store";
import {
  isBotKickoffWake,
  isBotRestartWake,
  stripBotEnvelope,
  stripBotQuietMarker,
} from "@/bots/envelope";
import { BotCreatedNotice } from "@/bots/created-notice";
import { BotRestartNotice } from "@/bots/restart-notice";
import { useFileExplorerActions } from "@/hooks/use-file-explorer-actions";
import { useLoadOlderAgentHistory } from "@/hooks/use-load-older-agent-history";
import { useSettings, resolveContentMaxWidth } from "@/hooks/use-settings";
import { type ToastApi } from "@/components/toast-host";
import { useOptionalToast } from "@/contexts/toast-api-context";
import { Alert } from "@/components/ui/alert";
import { usePermissionResponse } from "./use-permission-response";
import { matchBuiltinPermissionCard } from "@/plugins/builtin/permission-cards";
import { permissionRequestDetail } from "./permission-detail";
import { returnToTimelineTail } from "./timeline-tail-navigation";
import { type DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import { ToolCallDetailsContent } from "@/components/tool-call-details";
import { QuestionFormCard } from "@/components/question-form-card";
import {
  ToolCallExpansionContext,
  useAgentToolCallExpansion,
  useExpandedToolCallGroups,
} from "@/tool-calls/expansion-context";
import { TimelineRowSheetProvider } from "@/components/timeline-row-sheet";
import { ToolCallSheetProvider, type FindToolCall } from "@/components/tool-call-sheet";
import { findOpenToolCall, toolCallSourceOf, type ToolCallContext } from "./open-tool-call";
import { OverviewToolCallGroupView } from "@/tool-calls/detail-level/overview/view";
import { IndentRail } from "@/components/indent-rail";
import { TurnSummaryLine } from "./turn-collapse/summary-line";
import { type AgentStreamRenderModel, buildAgentStreamRenderModel } from "./model";
import { resolveStreamRenderStrategy } from "./strategy-resolver";
import { type StreamSegmentRenderers, type StreamViewportHandle } from "./strategy";
import { ChatOutlineRail } from "@/agent-stream/chat-outline/rail";
import { useChatOutline } from "@/agent-stream/chat-outline/use-chat-outline";
import { ChatFind } from "@/agent-stream/chat-find";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { planTimelineTailFetch } from "@/timeline/timeline-sync-plan";
import {
  CompletedTurnFooterRow,
  TURN_FOOTER_BOTTOM_SPACING,
  TurnFooter,
  type AssistantTurnForkHandler,
  type InFlightTurnForkHandler,
  type TurnContentStrategy,
} from "./turn-footer";
import { resolveBottomOverlayTailInset } from "./bottom-overlay-inset";
import { layoutStream, type StreamLayoutItem } from "./layout";
import {
  type BottomAnchorLocalRequest,
  type BottomAnchorRouteRequest,
} from "./bottom-anchor-controller";
import { createAssistantImageOccurrenceKey } from "@/assistant-image/acquisition-cache";
import { AssistantSelectionCopySurface } from "@/assistant-selection-copy/surface";
import { openUrlInWorkspaceBrowserTab } from "@/desktop/browser/open-in-workspace-tab";
import { AssistantFileLinkResolverProvider, createInlinePathOpener } from "@/assistant-file-links";
import { useOpenOutsideWorkspaceFolder } from "@/workspace/open-in-file-manager/outside-folder";
import {
  createWorkspaceFileTabTarget,
  type WorkspaceFileLocation,
  type OpenFileDisposition,
  type WorkspaceFileOpenRequest,
} from "@/workspace/file-open";
import { navigateToWorkspace } from "@/stores/navigation-active-workspace-store";
import { useStableEvent } from "@/hooks/use-stable-event";
import {
  useWindowedHistoryPagination,
  type RemoteHistoryPagination,
} from "./use-stream-history-window";
import { useForkAgent } from "@/hooks/use-fork-agent";
import { isWeb } from "@/constants/platform";
import { type Theme } from "@/styles/theme";
import { recordRenderProfileReasons } from "@/utils/render-profiler";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { useReleasedReadingPosition } from "./released-reading-position";

function renderLiveAuxiliaryNode(input: {
  pendingPermissions: ReactNode;
  turnFooter: ReactNode;
  bottomOverlayInset: number;
}): ReactNode {
  if (!input.pendingPermissions && !input.turnFooter && input.bottomOverlayInset === 0) {
    return null;
  }
  return (
    <>
      {input.turnFooter}
      {input.pendingPermissions ? (
        <View style={stylesheet.contentWrapper}>
          <View style={stylesheet.listHeaderContent}>{input.pendingPermissions}</View>
        </View>
      ) : null}
      {input.bottomOverlayInset > 0 ? (
        <BottomOverlayInset height={input.bottomOverlayInset} />
      ) : null}
    </>
  );
}

/** Sheets opened from rows live above the list, so a row that unmounts does not close them. */
function StreamSheetProviders({
  findToolCall,
  children,
}: {
  findToolCall: FindToolCall;
  children: ReactNode;
}) {
  return (
    <ToolCallSheetProvider findToolCall={findToolCall}>
      <TimelineRowSheetProvider>{children}</TimelineRowSheetProvider>
    </ToolCallSheetProvider>
  );
}

function BottomOverlayInset({ height }: { height: number }) {
  const style = useMemo(() => ({ height }), [height]);
  return <View style={style} />;
}

function resolveBottomOverlayControlOffset(clearance: number | undefined): number {
  return Math.max(16, clearance ?? 0);
}

function renderPendingPermissionsNode(input: {
  pendingPermissions: PendingPermission[];
  client: DaemonClient | null;
}): ReactNode {
  if (input.pendingPermissions.length === 0) {
    return null;
  }
  return (
    <View style={stylesheet.permissionsContainer}>
      {input.pendingPermissions.map((permission) => (
        <PermissionRequestCard key={permission.key} permission={permission} client={input.client} />
      ))}
    </View>
  );
}

/**
 * Where a row sits in an opened turn: its summary line's row, a row inside the turn, or the
 * turn's last row. The rail runs through the gaps between them so the turn reads as one block.
 */
type TurnIndent = "none" | "openedHost" | "nested" | "lastNested";

function renderStreamItemWithTurnFooter(input: {
  content: ReactNode;
  layoutItem: StreamLayoutItem;
  turnIndent: TurnIndent;
  strategy: TurnContentStrategy;
  supportsTimelineCursor: boolean;
  onForkAssistantTurn?: AssistantTurnForkHandler;
}): ReactNode {
  if (!input.content) {
    return null;
  }

  const footerHost = input.layoutItem.completedFooter;
  const footer = footerHost ? (
    <CompletedTurnFooterRow
      strategy={input.strategy}
      items={footerHost.items}
      timing={footerHost.timing}
      startIndex={footerHost.startIndex}
      turnMetrics={footerHost.turnMetrics}
      supportsTimelineCursor={input.supportsTimelineCursor}
      onForkAssistantTurn={input.onForkAssistantTurn}
    />
  ) : null;
  const content = (
    <StreamItemWrapper gapBelow={input.layoutItem.gapBelow} turnIndent={input.turnIndent}>
      {input.content}
    </StreamItemWrapper>
  );

  if (input.layoutItem.frameOrder === "footer-then-content") {
    return (
      <>
        {footer}
        {content}
      </>
    );
  }

  return (
    <>
      {content}
      {footer}
    </>
  );
}

function renderListEmptyComponent(input: {
  renderModel: AgentStreamRenderModel;
  emptyStateStyle: StyleProp<ViewStyle>;
  emptyText: string;
}): ReactNode {
  if (
    input.renderModel.boundary.hasVirtualizedHistory ||
    input.renderModel.boundary.hasMountedHistory ||
    input.renderModel.boundary.hasLiveHead ||
    input.renderModel.auxiliary.pendingPermissions ||
    input.renderModel.auxiliary.turnFooter
  ) {
    return null;
  }

  return (
    <View style={input.emptyStateStyle}>
      <Text style={stylesheet.emptyStateText}>{input.emptyText}</Text>
    </View>
  );
}

export interface AgentStreamViewHandle {
  scrollToBottom(reason?: BottomAnchorLocalRequest["reason"]): void;
  prepareForViewportChange(): void;
}

/**
 * Gumloop chat: an agent turn opens with an avatar + provider + model header, and its items sit
 * indented under the name. A turn starts at the first non-user item after a user message.
 */
function wrapGumloopAgentItem(input: {
  layoutItem: StreamLayoutItem;
  content: ReactNode;
  provider?: string;
  model: string | null;
}): ReactNode {
  const { item, aboveItem } = input.layoutItem;
  if (item.kind === "user_message") return input.content;
  const startsTurn = aboveItem === null || aboveItem.kind === "user_message";
  return (
    <View style={gumloopStreamStyles.agentItem}>
      {startsTurn ? (
        <View style={gumloopStreamStyles.agentHeader}>
          <GumloopAgentHeader provider={input.provider} model={input.model} />
        </View>
      ) : null}
      <View style={gumloopStreamStyles.agentBody}>{input.content}</View>
    </View>
  );
}

/** Model label for an agent turn header: the running model, else the configured one. */
function agentModelLabel(agent: AgentScreenAgent): string | null {
  return agent.runtimeInfo?.model ?? agent.model ?? null;
}

const gumloopStreamStyles = StyleSheet.create((theme) => ({
  agentItem: { width: "100%" },
  agentHeader: { marginTop: theme.spacing[3] },
  agentBody: { paddingLeft: GUMLOOP_MESSAGE_INDENT },
}));

function canShowChatOutline(historyReady: boolean, supported: boolean, enabled: boolean): boolean {
  return historyReady && supported && enabled;
}

export interface AgentStreamViewProps {
  agentId: string;
  serverId?: string;
  context: AgentScreenAgent;
  streamItems: StreamItem[];
  streamHead?: StreamItem[];
  pendingPermissions: Map<string, PendingPermission>;
  pendingMessageSubmissions?: readonly PendingMessageSubmission[];
  turnPresentation: TurnPresentation;
  routeBottomAnchorRequest?: BottomAnchorRouteRequest | null;
  isAuthoritativeHistoryReady?: boolean;
  /** Tail space required by a transparent overlay rendered at the bottom edge. */
  bottomOverlayTailClearance?: number;
  /** Bottom offset required for controls floating above that overlay. */
  bottomOverlayControlClearance?: number;
  toast?: ToastApi | null;
  onOpenWorkspaceFile?: (request: WorkspaceFileOpenRequest) => void;
  readOnly?: boolean;
  historyPagination?: {
    hasOlder: boolean;
    isLoadingOlder: boolean;
    progressKey: string | null;
    onLoadOlder: () => boolean | Promise<boolean>;
  };
}

function resolveRemoteHistoryPagination(
  historyPagination: AgentStreamViewProps["historyPagination"],
  agentHistoryPagination: RemoteHistoryPagination,
): RemoteHistoryPagination {
  if (!historyPagination) {
    return agentHistoryPagination;
  }
  return {
    isLoadingOlder: historyPagination.isLoadingOlder,
    hasOlder: historyPagination.hasOlder,
    progressKey: historyPagination.progressKey,
    loadOlder: historyPagination.onLoadOlder,
  };
}

const AGENT_CAPABILITY_FLAG_KEYS: (keyof AgentCapabilityFlags)[] = [
  "supportsStreaming",
  "supportsSessionPersistence",
  "supportsDynamicModes",
  "supportsMcpServers",
  "supportsReasoningStream",
  "supportsToolInvocations",
  "supportsRewindConversation",
  "supportsRewindFiles",
  "supportsRewindBoth",
];

const EMPTY_STREAM_HEAD: StreamItem[] = [];

const EMPTY_PENDING_MESSAGE_SUBMISSIONS: readonly PendingMessageSubmission[] = [];

const GROUPED_TOOL_CALL_DETAIL_MAX_HEIGHT = 200;

const AgentStreamViewComponent = forwardRef<AgentStreamViewHandle, AgentStreamViewProps>(
  function AgentStreamView(
    {
      agentId,
      serverId,
      context,
      streamItems,
      streamHead: providedStreamHead,
      pendingPermissions,
      pendingMessageSubmissions = EMPTY_PENDING_MESSAGE_SUBMISSIONS,
      turnPresentation,
      routeBottomAnchorRequest = null,
      isAuthoritativeHistoryReady = true,
      bottomOverlayTailClearance = 0,
      bottomOverlayControlClearance,
      toast,
      onOpenWorkspaceFile,
      readOnly = false,
      historyPagination,
    },
    ref,
  ) {
    const { t } = useTranslation();
    const autoExpandReasoning = useSettings((settings) => settings.autoExpandReasoning);
    const chatDisplay = useSettings((settings) => settings.chatDisplay);
    const contentMaxWidth = useSettings(resolveContentMaxWidth);
    const viewportRef = useRef<StreamViewportHandle | null>(null);
    const pendingClientMessageIds = useMemo(
      () => new Set(pendingMessageSubmissions.map((submission) => submission.clientMessageId)),
      [pendingMessageSubmissions],
    );
    const isMobile = useIsCompactFormFactor();
    const streamRenderStrategy = useMemo(
      () =>
        resolveStreamRenderStrategy({
          platform: Platform.OS,
          isMobileBreakpoint: isMobile,
        }),
      [isMobile],
    );
    const [isNearBottom, setIsNearBottom] = useState(true);
    const [expandedInlineToolCallIds, setExpandedInlineToolCallIds] = useState<Set<string>>(
      new Set(),
    );
    const toolCallExpansion = useAgentToolCallExpansion(agentId);
    const expandedToolCallGroups = useExpandedToolCallGroups(toolCallExpansion);
    const openFileExplorerForCheckout = usePanelStore((state) => state.openFileExplorerForCheckout);
    const setExplorerTabForCheckout = usePanelStore((state) => state.setExplorerTabForCheckout);
    const [expandedTurnHostIds, setExpandedTurnHostIds] = useState<ReadonlySet<string>>(new Set());

    // Get serverId (fallback to agent's serverId if not provided)
    const resolvedServerId = serverId ?? context.serverId ?? "";

    const client = useSessionStore((state) => state.sessions[resolvedServerId]?.client ?? null);
    const sessionStreamHead = useSessionStore((state) =>
      state.sessions[resolvedServerId]?.agentStreamHead?.get(agentId),
    );
    const streamHead = providedStreamHead ?? sessionStreamHead;
    const forkAgent = useForkAgent({ serverId: resolvedServerId, toast, readOnly });
    const messageActionsAgent = useMemo(
      () => (readOnly || isGuestShareMode() ? null : { serverId: resolvedServerId, agentId }),
      [readOnly, resolvedServerId, agentId],
    );
    const supportsAgentForkContextCursor = useSessionStore(
      (state) =>
        state.sessions[resolvedServerId]?.serverInfo?.features?.agentForkContextCursor === true,
    );
    const timelineEpoch = useSessionStore(
      (state) => state.sessions[resolvedServerId]?.agentTimelineCursor.get(agentId)?.epoch ?? null,
    );
    const isTimelineDetached = useSessionStore(
      (state) => state.sessions[resolvedServerId]?.agentTimelineHasNewer.get(agentId) === true,
    );

    const workspaceRoot = context.cwd?.trim() || "";
    const { revealDirectory } = useFileExplorerActions({
      serverId: resolvedServerId,
      workspaceId: context.workspaceId,
      workspaceRoot,
    });
    const agentHistoryPagination = useLoadOlderAgentHistory({
      serverId: resolvedServerId,
      agentId,
      toast,
    });
    const remoteHistoryPagination = resolveRemoteHistoryPagination(
      historyPagination,
      agentHistoryPagination,
    );
    // Keep entry/exit animations off on Android due to RN dispatchDraw crashes
    // tracked in react-native-reanimated#8422.
    const shouldDisableEntryExitAnimations = Platform.OS === "android";
    const scrollIndicatorFadeIn = shouldDisableEntryExitAnimations
      ? undefined
      : FadeIn.duration(200);
    const scrollIndicatorFadeOut = shouldDisableEntryExitAnimations
      ? undefined
      : FadeOut.duration(200);

    useEffect(() => {
      setIsNearBottom(true);
      setExpandedInlineToolCallIds(new Set());
      setExpandedTurnHostIds(new Set());
    }, [agentId]);

    const isActive = useRetainedPanelActive();
    const openInlineFile = useStableEvent(
      (location: WorkspaceFileLocation, disposition: OpenFileDisposition) => {
        if (onOpenWorkspaceFile) {
          onOpenWorkspaceFile({ location, disposition });
        } else if (context.workspaceId) {
          navigateToWorkspace({
            serverId: resolvedServerId,
            workspaceId: context.workspaceId,
            target: createWorkspaceFileTabTarget(location),
          });
        }
      },
    );
    const openInlineDirectory = useStableEvent((directoryPath: string) => {
      void revealDirectory(directoryPath);
      const checkout = {
        serverId: resolvedServerId,
        cwd: context.cwd,
        isGit: context.projectPlacement?.checkout?.isGit ?? true,
      };
      setExplorerTabForCheckout({ ...checkout, tab: "files" });
      openFileExplorerForCheckout({ isCompact: isMobile, checkout });
    });
    const openInlineOutsideDirectory = useOpenOutsideWorkspaceFolder(resolvedServerId);
    const inlinePathOpener = useMemo(
      () =>
        createInlinePathOpener({
          workspaceRoot,
          client,
          openFile: openInlineFile,
          openDirectory: openInlineDirectory,
          openOutsideDirectory: openInlineOutsideDirectory,
        }),
      [workspaceRoot, client, openInlineFile, openInlineDirectory, openInlineOutsideDirectory],
    );
    useEffect(() => {
      if (!isActive) inlinePathOpener.cancel();
      return () => inlinePathOpener.cancel();
    }, [inlinePathOpener, isActive, agentId]);
    const handleInlinePathPress = useStableEvent(
      (target: InlinePathTarget, disposition: OpenFileDisposition) => {
        if (isActive) void inlinePathOpener.open(target, disposition);
      },
    );

    // A loopback link in a chat of a workspace on another host opens in an in-app tab that loads
    // from that host (ADR-0065).
    const handleOpenBrowserUrl = useStableEvent((url: string) => {
      if (isActive) {
        openUrlInWorkspaceBrowserTab({
          serverId: resolvedServerId,
          workspaceId: context.workspaceId,
          url,
        });
      }
    });

    const handleToolCallOpenFile = useStableEvent((filePath: string) => {
      handleInlinePathPress({ raw: filePath, path: filePath }, "main");
    });

    const handleForkAssistantTurn: AssistantTurnForkHandler = useStableEvent(
      async ({ target, boundary }) => {
        await forkAgent({
          agentId,
          agent: context,
          workspaceId: context.workspaceId,
          target,
          boundary,
        });
      },
    );

    // The in-flight turn forks with no boundary at all: `selectForkContextRows`
    // projects the whole timeline when neither boundary field is given, so the
    // fork carries everything up to now, including the response still streaming
    // in front of the user.
    const handleForkInFlightTurn: InFlightTurnForkHandler = useStableEvent(async (target) => {
      await forkAgent({
        agentId,
        agent: context,
        workspaceId: context.workspaceId,
        target,
      });
    });

    // Freeze stream data while this tab slot is hidden to prevent offscreen FlatList
    // cell-window renders on every 48ms flush from background agents.
    // When isActive flips back to true, the context change triggers a re-render and
    // the component reads the current (fresh) streamItems/streamHead from props.
    const frozenStreamItemsRef = useRef(streamItems);
    const frozenStreamHeadRef = useRef(streamHead);
    if (isActive) {
      frozenStreamItemsRef.current = streamItems;
      frozenStreamHeadRef.current = streamHead;
    }
    const effectiveStreamItems = isActive ? streamItems : frozenStreamItemsRef.current;
    const effectiveStreamHead = isActive ? streamHead : frozenStreamHeadRef.current;
    const isTurnActive = turnPresentation.isActive;
    const transformTimelineItem = useInstalledTimelineTransform(resolvedServerId);
    const presentStream = useMemo(() => createStreamPresentation(), []);
    const projectedToolCalls = useMemo(
      () =>
        presentStream({
          tail: effectiveStreamItems,
          head: effectiveStreamHead ?? EMPTY_STREAM_HEAD,
          transform: transformTimelineItem,
          display: chatDisplay,
          autoExpandReasoning,
          expandedTurnHostIds,
          isTurnActive,
          activeTurnId: turnPresentation.turnId,
        }),
      [
        presentStream,
        effectiveStreamItems,
        effectiveStreamHead,
        transformTimelineItem,
        chatDisplay,
        autoExpandReasoning,
        expandedTurnHostIds,
        isTurnActive,
        turnPresentation.turnId,
      ],
    );

    // Mount only the recent turns; older loaded rows are revealed locally before asking the
    // daemon for more, so a long chat opens and switches without mounting its whole history.
    const {
      historyStart: historyWindowStart,
      revealLoadedHistory,
      loadOlder,
      isLoadingOlder,
      hasOlder,
      progressKey,
    } = useWindowedHistoryPagination({
      agentId,
      items: projectedToolCalls.tail,
      remote: remoteHistoryPagination,
    });

    const baseRenderModel = useMemo(() => {
      return buildAgentStreamRenderModel({
        isTurnActive,
        activeTurnStartedAt: turnPresentation.startedAt,
        tail: projectedToolCalls.tail,
        head: projectedToolCalls.head,
        platform: isWeb ? "web" : "native",
        isMobileBreakpoint: isMobile,
        historyStart: historyWindowStart,
      });
    }, [
      historyWindowStart,
      isMobile,
      isTurnActive,
      projectedToolCalls.head,
      projectedToolCalls.tail,
      turnPresentation.startedAt,
    ]);
    const streamLayout = useMemo(
      () =>
        layoutStream({
          strategy: streamRenderStrategy,
          isTurnActive,
          history: baseRenderModel.history,
          liveHead: baseRenderModel.segments.liveHead,
          timingByItemId: baseRenderModel.turnTiming.byItemId,
        }),
      [
        baseRenderModel.history,
        baseRenderModel.segments.liveHead,
        baseRenderModel.turnTiming.byItemId,
        isTurnActive,
        streamRenderStrategy,
      ],
    );
    const handleTimelineHistoryLoadError = useCallback(() => {
      toast?.error(t("agentStream.historyLoadFailed"));
    }, [t, toast]);
    const mountedHistoryMessageIds = useMemo(
      () => new Set(baseRenderModel.history.map(getStreamItemMessageId)),
      [baseRenderModel.history],
    );
    const chatFindVisibleMessageIds = useMemo(
      () => ({
        has: (id: string) =>
          mountedHistoryMessageIds.has(id) ||
          baseRenderModel.segments.liveHead.some((item) => getStreamItemMessageId(item) === id),
      }),
      [mountedHistoryMessageIds, baseRenderModel.segments.liveHead],
    );
    const { enabled: railEnabled, inset: outlineInset } = useChatOutlineRail();
    const outlineEnabled = canShowChatOutline(isAuthoritativeHistoryReady, railEnabled, true);
    const revealOutlineMessage = useStableEvent((messageId: string) =>
      revealLoadedMessage(messageId),
    );
    const scrollableItems = useMemo(
      () =>
        projectedToolCalls.head.length > 0
          ? [...projectedToolCalls.tail, ...projectedToolCalls.head]
          : projectedToolCalls.tail,
      [projectedToolCalls.tail, projectedToolCalls.head],
    );
    const rememberReadingPosition = useReleasedReadingPosition({
      serverId: resolvedServerId,
      agentId,
      isNearBottom,
      isSending: pendingMessageSubmissions.length > 0,
      isHistoryReady: isAuthoritativeHistoryReady,
      items: scrollableItems,
      viewportRef,
      revealLoadedMessage: revealOutlineMessage,
    });
    const chatOutline = useChatOutline({
      agentId,
      serverId: resolvedServerId,
      timelineEpoch,
      tail: effectiveStreamItems,
      head: effectiveStreamHead,
      enabled: outlineEnabled,
      viewportRef,
      onJumpError: handleTimelineHistoryLoadError,
      mountedHistoryMessageIds,
      revealLoadedMessage: revealOutlineMessage,
    });
    const handleReadingPositionChange = useStableEvent((rowId: string | null) => {
      rememberReadingPosition(rowId);
      chatOutline.reportReadingPosition(rowId);
    });

    // Chat find addresses a message by id; a message is one loaded row here. Loaded rows above
    // the history window are revealed before the viewport scrolls to them.
    const chatFindItems = useMemo(
      () => [...effectiveStreamItems, ...(effectiveStreamHead ?? EMPTY_STREAM_HEAD)],
      [effectiveStreamItems, effectiveStreamHead],
    );

    useImperativeHandle(
      ref,
      () => ({
        scrollToBottom(reason = "jump-to-bottom") {
          viewportRef.current?.scrollToBottom(reason);
        },
        prepareForViewportChange() {
          viewportRef.current?.prepareForViewportChange();
        },
      }),
      [],
    );

    const scrollToBottom = useCallback(() => {
      if (!isTimelineDetached) {
        viewportRef.current?.scrollToBottom("jump-to-bottom");
        return;
      }
      void returnToTimelineTail({
        fetchTail: () =>
          getHostRuntimeStore().fetchAgentTimeline(resolvedServerId, agentId, {
            ...planTimelineTailFetch(),
          }),
        scrollToBottom: () => viewportRef.current?.scrollToBottom("jump-to-bottom"),
        onError: handleTimelineHistoryLoadError,
      });
    }, [agentId, handleTimelineHistoryLoadError, isTimelineDetached, resolvedServerId]);

    const setInlineDetailsExpanded = useCallback(
      (itemId: string, expanded: boolean) => {
        if (!streamRenderStrategy.shouldDisableParentScrollOnInlineDetailsExpansion()) {
          return;
        }
        setExpandedInlineToolCallIds((previous) => {
          const next = new Set(previous);
          if (expanded) {
            next.add(itemId);
          } else {
            next.delete(itemId);
          }
          return next;
        });
      },
      [streamRenderStrategy],
    );

    const setTurnExpanded = useCallback((hostId: string, expanded: boolean) => {
      // A turn opens below its summary line; keep that line under the reader's pointer.
      const apply = () =>
        setExpandedTurnHostIds((previous) => {
          if (previous.has(hostId) === expanded) return previous;
          const next = new Set(previous);
          if (expanded) {
            next.add(hostId);
          } else {
            next.delete(hostId);
          }
          return next;
        });
      const viewport = viewportRef.current;
      if (viewport?.holdRow) viewport.holdRow(hostId, apply, "top");
      else {
        viewport?.holdReadingPosition?.();
        apply();
      }
    }, []);
    // Chat find reveals a match inside a collapsed turn by opening the turn first.
    const revealLoadedMessage = useStableEvent((messageId: string): boolean => {
      const hostId = projectedToolCalls.turns.hostIdByFoldedMessageId.get(messageId);
      if (hostId && !expandedTurnHostIds.has(hostId)) {
        setTurnExpanded(hostId, true);
        return true;
      }
      return revealLoadedHistory(messageId);
    });
    // Read through stable events so a collapse rerun does not change the renderer identity;
    // rows whose turn state changed are revised through `historyRowRevision`.
    const getCollapsedTurn = useStableEvent((hostId: string) =>
      projectedToolCalls.turns.turnsByHostId.get(hostId),
    );
    const getTurnIndent = useStableEvent((layoutItem: StreamLayoutItem): TurnIndent => {
      const { nestedItemIds } = projectedToolCalls.turns;
      if (nestedItemIds.has(layoutItem.item.id)) {
        const below = layoutItem.belowItem;
        return below && nestedItemIds.has(below.id) ? "nested" : "lastNested";
      }
      return getCollapsedTurn(layoutItem.item.id)?.expanded ? "openedHost" : "none";
    });

    const setToolCallGroupExpanded = toolCallExpansion.setGroupExpanded;

    // The first kickoff a bot's chat holds; a later one is the owner's Try again.
    const firstKickoffId = useMemo(() => {
      if (!context.botId) return null;
      const first = effectiveStreamItems.find(
        (item) => item.kind === "user_message" && isBotKickoffWake(item.text),
      );
      return first?.id ?? null;
    }, [context.botId, effectiveStreamItems]);

    const renderUserMessageItem = useCallback(
      (layoutItem: StreamLayoutItem, item: Extract<StreamItem, { kind: "user_message" }>) => {
        const collapsedTurn = getCollapsedTurn(item.id);
        const botId = context.botId;
        let message: ReactElement;
        if (botId && isBotRestartWake(item.text)) message = <BotRestartNotice />;
        else if (botId && isBotKickoffWake(item.text))
          message = (
            <BotCreatedNotice
              serverId={resolvedServerId}
              botId={botId}
              timestamp={item.timestamp.getTime()}
              again={firstKickoffId !== null && firstKickoffId !== item.id}
            />
          );
        else
          message = (
            <UserMessage
              serverId={resolvedServerId}
              agentId={agentId}
              messageId={item.messageId}
              message={context.botId ? stripBotEnvelope(item.text) : item.text}
              images={item.images}
              attachments={item.attachments}
              timestamp={item.timestamp.getTime()}
              capabilities={context.capabilities}
              client={client}
              isFirstInGroup={layoutItem.isFirstInUserGroup}
              isLastInGroup={layoutItem.isLastInUserGroup}
              isPending={
                item.clientMessageId !== undefined &&
                pendingClientMessageIds.has(item.clientMessageId)
              }
            />
          );
        if (!collapsedTurn) {
          return message;
        }
        return (
          <>
            {message}
            <TurnSummaryLine turn={collapsedTurn} onExpandedChange={setTurnExpanded} />
          </>
        );
      },
      [
        context.capabilities,
        context.botId,
        agentId,
        client,
        firstKickoffId,
        getCollapsedTurn,
        pendingClientMessageIds,
        resolvedServerId,
        setTurnExpanded,
      ],
    );

    const renderAssistantMessageItem = useCallback(
      (layoutItem: StreamLayoutItem, item: Extract<StreamItem, { kind: "assistant_message" }>) => {
        // A bot's quiet reply ("[[quiet]]") posts nothing (spec 37.2.6).
        const text = context.botId ? stripBotQuietMarker(item.text) : item.text;
        if (!text) return null;
        return (
          <AssistantFileLinkResolverProvider
            client={client}
            serverId={resolvedServerId}
            workspaceRoot={workspaceRoot}
            onOpenWorkspaceFile={handleInlinePathPress}
            onOpenBrowserUrl={handleOpenBrowserUrl}
            toast={toast}
          >
            <AssistantMessage
              occurrenceKey={createAssistantImageOccurrenceKey({ agentId, itemId: item.id })}
              message={text}
              timestamp={item.timestamp.getTime()}
              workspaceRoot={workspaceRoot}
              serverId={resolvedServerId}
              client={client}
              spacing={layoutItem.assistantSpacing}
              phase={layoutItem.phase}
            />
          </AssistantFileLinkResolverProvider>
        );
      },
      [
        agentId,
        client,
        context.botId,
        handleInlinePathPress,
        handleOpenBrowserUrl,
        resolvedServerId,
        toast,
        workspaceRoot,
      ],
    );

    const toolCallContext = useMemo<ToolCallContext>(
      () => ({ serverId: resolvedServerId, cwd: context.cwd, client }),
      [resolvedServerId, context.cwd, client],
    );
    const renderThoughtItem = useCallback(
      (layoutItem: StreamLayoutItem, item: Extract<StreamItem, { kind: "thought" }>) => {
        return (
          <ToolCallSlot
            itemId={item.id}
            onInlineDetailsExpandedChangeByItemId={setInlineDetailsExpanded}
            {...toolCallSourceOf(item, toolCallContext)}
            isLastInSequence={layoutItem.isLastInToolSequence}
            defaultExpanded={autoExpandReasoning}
            forceInline={autoExpandReasoning}
          />
        );
      },
      [autoExpandReasoning, setInlineDetailsExpanded, toolCallContext],
    );

    const { canPressSender, openSender } = useMessageSenderNavigation(resolvedServerId, toast);

    const backgroundStarts = useMemo(
      () => indexBackgroundStarts(effectiveStreamItems, effectiveStreamHead),
      [effectiveStreamItems, effectiveStreamHead],
    );
    const lookupBackgroundStart = useStableEvent((callId: string) => backgroundStarts.get(callId));
    const openBackgroundWork = useStableEvent(() => {
      if (resolvedServerId) requestBackgroundWorkTrackOpen(resolvedServerId, agentId);
    });
    const findToolCall = useCallback<FindToolCall>(
      (itemId, shown) =>
        findOpenToolCall({
          itemId,
          shown,
          tail: effectiveStreamItems,
          head: effectiveStreamHead ?? EMPTY_STREAM_HEAD,
          context: toolCallContext,
        }),
      [effectiveStreamItems, effectiveStreamHead, toolCallContext],
    );
    const renderSingleToolCallItem = useCallback(
      (
        item: Extract<StreamItem, { kind: "tool_call" }>,
        isLastInSequence: boolean,
        options: { maxDetailHeight?: number; standalone?: boolean } = {},
      ) => {
        const { payload } = item;

        if (payload.source === "agent") {
          const data = payload.data;

          const backgroundEvent = readBackgroundTimelineEvent(item, lookupBackgroundStart);
          if (backgroundEvent)
            return (
              <BackgroundTaskTimelineRow
                event={backgroundEvent}
                onOpen={readOnly ? undefined : openBackgroundWork}
              />
            );

          if (
            data.name === "speak" &&
            data.detail.type === "unknown" &&
            typeof data.detail.input === "string" &&
            data.detail.input.trim()
          ) {
            return (
              <SpeakMessage message={data.detail.input} timestamp={item.timestamp.getTime()} />
            );
          }

          if (data.detail.type === "sub_agent") {
            return (
              <SubagentLaunchMarker
                serverId={resolvedServerId}
                parentAgentId={agentId}
                callId={data.callId}
                itemId={item.id}
                toolName={data.name}
                status={data.status}
                error={data.error}
                detail={data.detail}
                isLastInSequence={isLastInSequence}
              />
            );
          }

          return (
            <ToolCallSlot
              itemId={item.id}
              onInlineDetailsExpandedChangeByItemId={setInlineDetailsExpanded}
              {...toolCallSourceOf(item, toolCallContext)}
              onOpenAgent={canPressSender(data.agentMessage?.sender) ? openSender : undefined}
              isLastInSequence={isLastInSequence}
              onOpenFilePath={handleToolCallOpenFile}
              standalone={options.standalone}
              maxDetailHeight={options.maxDetailHeight}
            />
          );
        }

        return (
          <ToolCallSlot
            itemId={item.id}
            onInlineDetailsExpandedChangeByItemId={setInlineDetailsExpanded}
            {...toolCallSourceOf(item, toolCallContext)}
            isLastInSequence={isLastInSequence}
            onOpenFilePath={handleToolCallOpenFile}
            standalone={options.standalone}
            maxDetailHeight={options.maxDetailHeight}
          />
        );
      },
      [
        toolCallContext,
        resolvedServerId,
        agentId,
        setInlineDetailsExpanded,
        handleToolCallOpenFile,
        canPressSender,
        openSender,
        lookupBackgroundStart,
        openBackgroundWork,
        readOnly,
      ],
    );

    // Read through a stable event so live group updates do not change the renderer identity on
    // every tick; history hosts whose group changed are revised through historyRowRevision.
    const getToolCallGroup = useStableEvent((hostId: string) =>
      projectedToolCalls.groupsByHostId.get(hostId),
    );
    const renderToolCallItem = useCallback(
      (
        layoutItem: StreamLayoutItem,
        item: Extract<StreamItem, { kind: "tool_call" | "thought" }>,
      ) => {
        const group = getToolCallGroup(item.id);
        if (!group) {
          return item.kind === "thought"
            ? renderThoughtItem(layoutItem, item)
            : renderSingleToolCallItem(item, layoutItem.isLastInToolSequence);
        }
        const expanded = expandedToolCallGroups.has(group.run.id);
        return (
          <OverviewToolCallGroupView
            group={group}
            expanded={expanded}
            isLastInSequence={layoutItem.isLastInToolSequence}
            onExpandedChange={setToolCallGroupExpanded}
          >
            {expanded
              ? group.run.calls.map((call, index) => (
                  <React.Fragment key={call.id}>
                    {call.kind === "thought" ? (
                      // Reasoning is grouped only while Expand thinking is off, so an opened
                      // group shows each thought as a closed row like any other call.
                      <ThoughtSlot
                        itemId={call.id}
                        text={call.text}
                        status={call.status}
                        isLastInSequence={index === group.run.calls.length - 1}
                        defaultExpanded={false}
                        maxDetailHeight={GROUPED_TOOL_CALL_DETAIL_MAX_HEIGHT}
                        standalone={false}
                        onInlineDetailsExpandedChangeByItemId={setInlineDetailsExpanded}
                      />
                    ) : (
                      renderSingleToolCallItem(call, index === group.run.calls.length - 1, {
                        maxDetailHeight: GROUPED_TOOL_CALL_DETAIL_MAX_HEIGHT,
                        standalone: false,
                      })
                    )}
                  </React.Fragment>
                ))
              : null}
          </OverviewToolCallGroupView>
        );
      },
      [
        expandedToolCallGroups,
        renderThoughtItem,
        setInlineDetailsExpanded,
        getToolCallGroup,
        renderSingleToolCallItem,
        setToolCallGroupExpanded,
      ],
    );

    const renderStreamItemContent = useCallback(
      (layoutItem: StreamLayoutItem) => {
        const item = layoutItem.item;
        switch (item.kind) {
          case "user_message":
            return renderUserMessageItem(layoutItem, item);

          case "assistant_message":
            return renderAssistantMessageItem(layoutItem, item);

          case "thought":
            return renderToolCallItem(layoutItem, item);

          case "tool_call":
            return (
              <>
                {renderToolCallItem(layoutItem, item)}
                {getCollapsedTurn(item.id) ? (
                  <TurnSummaryLine
                    turn={getCollapsedTurn(item.id)!}
                    onExpandedChange={setTurnExpanded}
                  />
                ) : null}
              </>
            );

          case "plugin":
            return (
              <PluginTimelineItemView agentId={agentId} serverId={resolvedServerId} item={item} />
            );

          case "activity_log":
            if (item.usageLimit) {
              return (
                <UsageLimitRow
                  serverId={resolvedServerId}
                  agentId={agentId}
                  message={item.message}
                  notice={item.usageLimit}
                />
              );
            }
            if (item.regrounding) {
              return (
                <RegroundingRow
                  serverId={resolvedServerId}
                  agentId={agentId}
                  message={item.message}
                  timestamp={item.timestamp.getTime()}
                  notice={item.regrounding}
                />
              );
            }
            if (item.providerSwitch) {
              return (
                <ProviderSwitchRow
                  serverId={resolvedServerId}
                  agentId={agentId}
                  message={item.message}
                  timestamp={item.timestamp.getTime()}
                  notice={item.providerSwitch}
                  autoRollover={item.autoRollover}
                />
              );
            }
            return (
              <ActivityLog
                type={item.activityType}
                message={item.message}
                timestamp={item.timestamp.getTime()}
                metadata={item.metadata}
              />
            );

          case "todo_list":
            return <TodoListCard items={item.items} />;

          case "compaction":
            return (
              <CompactionMarker
                status={item.status}
                trigger={item.trigger}
                preTokens={item.preTokens}
              />
            );

          default:
            return null;
        }
      },
      [
        agentId,
        resolvedServerId,
        renderUserMessageItem,
        renderAssistantMessageItem,
        renderToolCallItem,
        getCollapsedTurn,
        setTurnExpanded,
      ],
    );

    const bottomTurnFooterHost = streamLayout.auxiliaryTurnFooter;

    // Rows written before a provider switch keep the provider that wrote them.
    const providerSegments = useMemo(
      () => buildProviderSegments(effectiveStreamItems),
      [effectiveStreamItems],
    );
    const renderStreamItem = useCallback<RenderStreamItem>(
      (item, originalLayoutItem) => {
        const layoutItem =
          originalLayoutItem.item === item ? originalLayoutItem : { ...originalLayoutItem, item };
        const rawContent = renderStreamItemContent(layoutItem);
        // Nothing drawn (a bot's quiet reply) gets no turn header either.
        if (!rawContent) return null;
        const segment = providerSegments.get(item.id);
        const content = wrapGumloopAgentItem({
          layoutItem,
          content: rawContent,
          provider: segment?.provider ?? context.provider,
          model: segment ? segment.model : agentModelLabel(context),
        });
        return renderStreamItemWithTurnFooter({
          content,
          layoutItem,
          turnIndent: getTurnIndent(layoutItem),
          strategy: streamRenderStrategy,
          supportsTimelineCursor: supportsAgentForkContextCursor,
          onForkAssistantTurn: readOnly ? undefined : handleForkAssistantTurn,
        });
      },
      [
        context,
        getTurnIndent,
        handleForkAssistantTurn,
        providerSegments,
        readOnly,
        renderStreamItemContent,
        streamRenderStrategy,
        supportsAgentForkContextCursor,
      ],
    );

    const pendingPermissionItems = useMemo(
      () => Array.from(pendingPermissions.values()).filter((perm) => perm.agentId === agentId),
      [pendingPermissions, agentId],
    );

    const pendingPermissionsNode = useMemo(
      () =>
        renderPendingPermissionsNode({
          pendingPermissions: pendingPermissionItems,
          client,
        }),
      [client, pendingPermissionItems],
    );
    const turnFooterNode = useMemo(
      () =>
        isTurnActive || bottomTurnFooterHost ? (
          <TurnFooter
            isRunning={isTurnActive}
            inFlightTurnStartedAt={baseRenderModel.turnTiming.runningStartedAt}
            host={bottomTurnFooterHost}
            strategy={streamRenderStrategy}
            supportsTimelineCursor={supportsAgentForkContextCursor}
            onForkAssistantTurn={readOnly ? undefined : handleForkAssistantTurn}
            onForkInFlightTurn={readOnly ? undefined : handleForkInFlightTurn}
          />
        ) : null,
      [
        handleForkAssistantTurn,
        handleForkInFlightTurn,
        readOnly,
        isTurnActive,
        baseRenderModel.turnTiming.runningStartedAt,
        bottomTurnFooterHost,
        streamRenderStrategy,
        supportsAgentForkContextCursor,
      ],
    );
    const renderModel = useMemo<AgentStreamRenderModel>(() => {
      return {
        ...baseRenderModel,
        boundary: baseRenderModel.boundary,
        auxiliary: {
          pendingPermissions: pendingPermissionsNode,
          turnFooter: turnFooterNode,
        },
      };
    }, [baseRenderModel, pendingPermissionsNode, turnFooterNode]);

    const emptyStateStyle = useMemo(() => [stylesheet.emptyState, stylesheet.contentWrapper], []);
    const listEmptyComponent = useMemo(
      () =>
        renderListEmptyComponent({
          renderModel,
          emptyStateStyle,
          emptyText: t("agentStream.empty"),
        }),
      [renderModel, emptyStateStyle, t],
    );

    const { boundary, auxiliary } = renderModel;

    const layoutHistoryItemById = useMemo(() => {
      const itemById = new Map<string, StreamLayoutItem>();
      for (const item of streamLayout.history) {
        itemById.set(item.item.id, item);
      }
      return itemById;
    }, [streamLayout.history]);

    const layoutLiveHeadItemById = useMemo(() => {
      const itemById = new Map<string, StreamLayoutItem>();
      for (const item of streamLayout.liveHead) {
        itemById.set(item.item.id, item);
      }
      return itemById;
    }, [streamLayout.liveHead]);

    const renderHistoryRow = useCallback(
      (item: StreamItem) =>
        renderStreamRow({
          item,
          layoutItemById: layoutHistoryItemById,
          viewportRef,
          renderStreamItem,
        }),
      [layoutHistoryItemById, renderStreamItem],
    );

    const renderHistoryVirtualizedRow = useCallback<
      StreamSegmentRenderers["renderHistoryVirtualizedRow"]
    >((item) => renderHistoryRow(item), [renderHistoryRow]);
    const renderHistoryMountedRow = useCallback<StreamSegmentRenderers["renderHistoryMountedRow"]>(
      (item) => renderHistoryRow(item),
      [renderHistoryRow],
    );
    // useStableEvent keeps the function reference stable across flushes.
    // layoutLiveHeadItemById and renderStreamItem are read from the ref at call time,
    // so the live-head render always uses the latest layout without causing renderers
    // to be a new object on every text-chunk flush.
    const renderLiveHeadRow: StreamSegmentRenderers["renderLiveHeadRow"] = useStableEvent(
      (item: StreamItem) =>
        renderStreamRow({
          item,
          layoutItemById: layoutLiveHeadItemById,
          viewportRef,
          renderStreamItem,
        }),
    );
    const renderLiveAuxiliary = useCallback<StreamSegmentRenderers["renderLiveAuxiliary"]>(() => {
      const existingTailSpacing =
        auxiliary.turnFooter && !auxiliary.pendingPermissions ? TURN_FOOTER_BOTTOM_SPACING : 0;
      const bottomOverlayInset = resolveBottomOverlayTailInset({
        requiredTailClearance: bottomOverlayTailClearance,
        existingTailSpacing,
      });
      return renderLiveAuxiliaryNode({
        pendingPermissions: auxiliary.pendingPermissions,
        turnFooter: auxiliary.turnFooter,
        bottomOverlayInset,
      });
    }, [auxiliary.pendingPermissions, auxiliary.turnFooter, bottomOverlayTailClearance]);
    const scrollToBottomOffset = resolveBottomOverlayControlOffset(bottomOverlayControlClearance);
    const scrollToBottomContainerStyle = useMemo(
      () => [stylesheet.scrollToBottomContainer, { bottom: scrollToBottomOffset }],
      [scrollToBottomOffset],
    );

    const renderers = useMemo<StreamSegmentRenderers>(
      () => ({
        renderHistoryVirtualizedRow,
        renderHistoryMountedRow,
        renderLiveHeadRow,
        renderLiveAuxiliary,
      }),
      [
        renderHistoryVirtualizedRow,
        renderHistoryMountedRow,
        renderLiveHeadRow,
        renderLiveAuxiliary,
      ],
    );

    const streamScrollEnabled =
      !streamRenderStrategy.shouldDisableParentScrollOnInlineDetailsExpansion() ||
      expandedInlineToolCallIds.size === 0;
    const { nestedItemIds } = projectedToolCalls.turns;
    const historyRowRevision = useMemo(
      () => ({
        contentById: {
          has: (id: string) =>
            projectedToolCalls.historyGroupUpdatesByHostId.has(id) ||
            projectedToolCalls.turns.updatedHostIds.has(id),
        },
        displayStateById: {
          // An opened lone call also marks its future group open; that row stays unrevised
          // until a group actually forms there.
          has: (id: string) =>
            (expandedToolCallGroups.has(id) && getToolCallGroup(id) !== undefined) ||
            expandedTurnHostIds.has(id) ||
            nestedItemIds.has(id),
        },
        globalDisplayState: isMobile,
      }),
      [
        expandedToolCallGroups,
        getToolCallGroup,
        expandedTurnHostIds,
        isMobile,
        nestedItemIds,
        projectedToolCalls.historyGroupUpdatesByHostId,
        projectedToolCalls.turns.updatedHostIds,
      ],
    );

    return (
      <MessageActionsAgentContext.Provider value={messageActionsAgent}>
        <StreamSheetProviders findToolCall={findToolCall}>
          <AssistantSelectionCopySurface style={stylesheet.container}>
            <MessageOuterSpacingProvider disableOuterSpacing>
              <ChatFind
                agentId={agentId}
                serverId={resolvedServerId}
                epoch={timelineEpoch}
                items={chatFindItems}
                viewportRef={viewportRef}
                revealLoadedMessage={revealLoadedMessage}
                visibleMessageIds={chatFindVisibleMessageIds}
              >
                <ToolCallExpansionContext.Provider value={toolCallExpansion}>
                  {streamRenderStrategy.render({
                    readingRowReplacements: projectedToolCalls.readingRowReplacements,
                    agentId,
                    segments: renderModel.segments,
                    historyRowRevision,
                    liveHeadRowRevision: expandedToolCallGroups,
                    boundary,
                    renderers,
                    listEmptyComponent,
                    viewportRef,
                    routeBottomAnchorRequest,
                    isAuthoritativeHistoryReady,
                    onNearBottomChange: setIsNearBottom,
                    onReadingPositionChange: handleReadingPositionChange,
                    onNearHistoryStart: loadOlder,
                    isLoadingOlderHistory: isLoadingOlder,
                    hasOlderHistory: hasOlder,
                    olderHistoryProgressKey: progressKey,
                    scrollEnabled: streamScrollEnabled,
                    contentMaxWidth,
                    outlineInset: outlineInset,
                    listStyle: stylesheet.list,
                    baseListContentContainerStyle: stylesheet.listContentContainer,
                    forwardListContentContainerStyle: stylesheet.forwardListContentContainer,
                  })}
                </ToolCallExpansionContext.Provider>
              </ChatFind>
            </MessageOuterSpacingProvider>
            {outlineInset > 0 ? (
              <ChatOutlineRail
                prompts={chatOutline.prompts}
                activePrompt={chatOutline.activePrompt}
                onJumpToPrompt={chatOutline.jumpToPrompt}
              />
            ) : null}
            {(!isNearBottom || isTimelineDetached) && (
              <View style={scrollToBottomContainerStyle} pointerEvents="box-none">
                <Animated.View entering={scrollIndicatorFadeIn} exiting={scrollIndicatorFadeOut}>
                  <Pressable
                    style={stylesheet.scrollToBottomButton}
                    onPress={scrollToBottom}
                    accessibilityRole="button"
                    accessibilityLabel={t("agentStream.scrollToBottom")}
                    testID="scroll-to-bottom-button"
                  >
                    <ChevronDown size={24} color={stylesheet.scrollToBottomIcon.color} />
                  </Pressable>
                </Animated.View>
              </View>
            )}
          </AssistantSelectionCopySurface>
        </StreamSheetProviders>
      </MessageActionsAgentContext.Provider>
    );
  },
);

function agentCapabilityFlagsEqual(
  left: AgentCapabilityFlags | undefined,
  right: AgentCapabilityFlags | undefined,
): boolean {
  return AGENT_CAPABILITY_FLAG_KEYS.every((key) => left?.[key] === right?.[key]);
}

function collectAgentProjectPlacementDiffs(
  left: AgentScreenAgent["projectPlacement"],
  right: AgentScreenAgent["projectPlacement"],
): string[] {
  const reasons: string[] = [];
  if (left?.checkout?.cwd !== right?.checkout?.cwd) {
    reasons.push("agent.projectPlacement.checkout.cwd");
  }
  if (left?.checkout?.isGit !== right?.checkout?.isGit) {
    reasons.push("agent.projectPlacement.checkout.isGit");
  }
  if (left?.projectName !== right?.projectName) {
    reasons.push("agent.projectPlacement.projectName");
  }
  if (left?.projectKey !== right?.projectKey) {
    reasons.push("agent.projectPlacement.projectKey");
  }
  return reasons;
}

function collectAgentSetupDiffs(left: AgentScreenAgent, right: AgentScreenAgent): string[] {
  const reasons: string[] = [];
  if (left.provider !== right.provider) reasons.push("agent.provider");
  if (left.currentModeId !== right.currentModeId) reasons.push("agent.currentModeId");
  if (left.model !== right.model) reasons.push("agent.model");
  if (left.thinkingOptionId !== right.thinkingOptionId) {
    reasons.push("agent.thinkingOptionId");
  }
  if (left.runtimeInfo?.modeId !== right.runtimeInfo?.modeId) {
    reasons.push("agent.runtimeInfo.modeId");
  }
  if (left.runtimeInfo?.model !== right.runtimeInfo?.model) {
    reasons.push("agent.runtimeInfo.model");
  }
  if (left.runtimeInfo?.thinkingOptionId !== right.runtimeInfo?.thinkingOptionId) {
    reasons.push("agent.runtimeInfo.thinkingOptionId");
  }
  if (left.options !== right.options) reasons.push("agent.options");
  if (left.controls !== right.controls) reasons.push("agent.controls");
  return reasons;
}

function collectAgentScreenAgentDiffs(left: AgentScreenAgent, right: AgentScreenAgent): string[] {
  const reasons: string[] = [];
  if (left.serverId !== right.serverId) reasons.push("agent.serverId");
  if (left.id !== right.id) reasons.push("agent.id");
  if (left.workspaceId !== right.workspaceId) reasons.push("agent.workspaceId");
  if (left.status !== right.status) reasons.push("agent.status");
  if (left.cwd !== right.cwd) reasons.push("agent.cwd");
  if (!agentCapabilityFlagsEqual(left.capabilities, right.capabilities)) {
    reasons.push("agent.capabilities");
  }
  if (left.lastError !== right.lastError) reasons.push("agent.lastError");
  reasons.push(...collectAgentSetupDiffs(left, right));
  reasons.push(...collectAgentProjectPlacementDiffs(left.projectPlacement, right.projectPlacement));
  return reasons;
}

function bottomAnchorRouteRequestsEqual(
  left: BottomAnchorRouteRequest | null | undefined,
  right: BottomAnchorRouteRequest | null | undefined,
): boolean {
  return (
    left?.agentId === right?.agentId &&
    left?.reason === right?.reason &&
    left?.requestKey === right?.requestKey
  );
}

function historyPaginationPropsEqual(
  left: AgentStreamViewProps["historyPagination"],
  right: AgentStreamViewProps["historyPagination"],
): boolean {
  return (
    left?.hasOlder === right?.hasOlder &&
    left?.isLoadingOlder === right?.isLoadingOlder &&
    left?.progressKey === right?.progressKey &&
    left?.onLoadOlder === right?.onLoadOlder
  );
}

function agentStreamViewPropsEqual(
  left: AgentStreamViewProps,
  right: AgentStreamViewProps,
): boolean {
  const reasons: string[] = [];
  if (left.agentId !== right.agentId) reasons.push("agentId");
  if (left.serverId !== right.serverId) reasons.push("serverId");
  reasons.push(...collectAgentScreenAgentDiffs(left.context, right.context));
  if (left.streamItems !== right.streamItems) reasons.push("streamItems");
  if (left.streamHead !== right.streamHead) reasons.push("streamHead");
  if (left.pendingPermissions !== right.pendingPermissions) reasons.push("pendingPermissions");
  if (left.pendingMessageSubmissions !== right.pendingMessageSubmissions) {
    reasons.push("pendingMessageSubmissions");
  }
  if (left.turnPresentation !== right.turnPresentation) reasons.push("turnPresentation");
  if (
    !bottomAnchorRouteRequestsEqual(left.routeBottomAnchorRequest, right.routeBottomAnchorRequest)
  ) {
    reasons.push("routeBottomAnchorRequest");
  }
  if (left.isAuthoritativeHistoryReady !== right.isAuthoritativeHistoryReady) {
    reasons.push("isAuthoritativeHistoryReady");
  }
  if (left.bottomOverlayTailClearance !== right.bottomOverlayTailClearance) {
    reasons.push("bottomOverlayTailClearance");
  }
  if (left.bottomOverlayControlClearance !== right.bottomOverlayControlClearance) {
    reasons.push("bottomOverlayControlClearance");
  }
  if (left.toast !== right.toast) reasons.push("toast");
  if (left.onOpenWorkspaceFile !== right.onOpenWorkspaceFile) reasons.push("onOpenWorkspaceFile");
  if (left.readOnly !== right.readOnly) reasons.push("readOnly");
  if (!historyPaginationPropsEqual(left.historyPagination, right.historyPagination)) {
    reasons.push("historyPagination");
  }
  recordRenderProfileReasons(`AgentStreamView:${right.agentId}`, reasons);
  return reasons.length === 0;
}

export const AgentStreamView = memo(AgentStreamViewComponent, agentStreamViewPropsEqual);

AgentStreamView.displayName = "AgentStreamView";

interface ToolCallSlotProps extends Omit<
  ComponentProps<typeof ToolCall>,
  "onInlineDetailsExpandedChange"
> {
  itemId: string;
  onInlineDetailsExpandedChangeByItemId: (itemId: string, expanded: boolean) => void;
}

interface ThoughtSlotProps {
  itemId: string;
  onInlineDetailsExpandedChangeByItemId: (itemId: string, expanded: boolean) => void;
  text: string;
  status: Extract<StreamItem, { kind: "thought" }>["status"];
  isLastInSequence: boolean;
  defaultExpanded: boolean;
  standalone?: boolean;
  maxDetailHeight?: number;
}

// Reasoning text is paced the same way assistant text is; see @/hooks/use-revealed-text.
function ThoughtSlot({
  itemId,
  onInlineDetailsExpandedChangeByItemId,
  text,
  status,
  isLastInSequence,
  defaultExpanded,
  standalone,
  maxDetailHeight,
}: ThoughtSlotProps) {
  const revealedText = useRevealedText(text, status === "ready" ? "complete" : "streaming");
  return (
    <ToolCallSlot
      itemId={itemId}
      onInlineDetailsExpandedChangeByItemId={onInlineDetailsExpandedChangeByItemId}
      toolName="thinking"
      args={revealedText.trimEnd()}
      status={status === "ready" ? "completed" : "executing"}
      isLastInSequence={isLastInSequence}
      defaultExpanded={defaultExpanded}
      standalone={standalone}
      maxDetailHeight={maxDetailHeight}
      forceInline={defaultExpanded}
    />
  );
}

function ToolCallSlot({
  itemId,
  onInlineDetailsExpandedChangeByItemId,
  ...rest
}: ToolCallSlotProps) {
  const handleExpandedChange = useCallback(
    (expanded: boolean) => onInlineDetailsExpandedChangeByItemId(itemId, expanded),
    [onInlineDetailsExpandedChangeByItemId, itemId],
  );
  return (
    <ToolCall {...rest} itemId={itemId} onInlineDetailsExpandedChange={handleExpandedChange} />
  );
}

const ThemedLoadingSpinner = withUnistyles(LoadingSpinner);

const ThemedCheckIcon = withUnistyles(Check);

const ThemedXIcon = withUnistyles(X);

const primaryColorMapping = (theme: Theme) => ({
  color: theme.colors.foreground,
});

const mutedColorMapping = (theme: Theme) => ({
  color: theme.colors.foregroundMuted,
});

const pressableStyle = ({
  pressed,
  hovered = false,
}: PressableStateCallbackType & { hovered?: boolean }) => [
  permissionStyles.optionButton,
  hovered ? permissionStyles.optionButtonHovered : null,
  pressed ? permissionStyles.optionButtonPressed : null,
];

interface PermissionActionButtonProps {
  action: AgentPermissionAction;
  isRespondingAction: boolean;
  isResponding: boolean;
  isPrimary: boolean;
  Icon: typeof ThemedCheckIcon;
  testID: string;
  onPress: (action: AgentPermissionAction) => void;
}

function PermissionActionButton({
  action,
  isRespondingAction,
  isResponding,
  isPrimary,
  Icon,
  testID,
  onPress,
}: PermissionActionButtonProps) {
  const handlePress = useCallback(() => onPress(action), [onPress, action]);
  const optionTextStyle = isPrimary
    ? [permissionStyles.optionText, permissionStyles.optionTextPrimary]
    : permissionStyles.optionText;
  const colorMapping = isPrimary ? primaryColorMapping : mutedColorMapping;
  return (
    <Pressable
      accessibilityRole="button"
      testID={testID}
      style={pressableStyle}
      onPress={handlePress}
      disabled={isResponding}
    >
      {isRespondingAction ? (
        <ThemedLoadingSpinner size="small" uniProps={colorMapping} />
      ) : (
        <View style={permissionStyles.optionContent}>
          <Icon size={14} uniProps={colorMapping} style={permissionStyles.optionIcon} />
          <Text style={optionTextStyle}>{action.label}</Text>
        </View>
      )}
    </Pressable>
  );
}

/** A feature card body replaces the plain-text description older apps read. */
function permissionCardDescription(
  hasFeatureCard: boolean,
  botCard: { description: string } | null,
  request: AgentPermissionRequest,
): string {
  if (hasFeatureCard) return "";
  return botCard?.description ?? request.description ?? "";
}

export function PermissionRequestCard({
  permission,
  client,
}: {
  permission: PendingPermission;
  client: DaemonClient | null;
}) {
  const { t } = useTranslation();
  const isMobile = useIsCompactFormFactor();

  const { request } = permission;
  const featureCard = useMemo(() => matchBuiltinPermissionCard(request), [request]);
  const isPlanRequest = request.kind === "plan";
  const botCard = useMemo(() => botPermissionCardText(request, t), [request, t]);
  let title: string;
  if (isPlanRequest) title = t("agentStream.permission.plan");
  else
    title = botCard?.title ?? request.title ?? request.name ?? t("agentStream.permission.required");
  const description = permissionCardDescription(featureCard !== null, botCard, request);
  const resolvedToolCallDetail = useMemo(
    () =>
      permissionRequestDetail({ detail: botCard?.detail ?? request.detail, input: request.input }),
    [botCard, request.detail, request.input],
  );
  const resolvedActions = useMemo((): AgentPermissionAction[] => {
    if (request.kind === "question") {
      return [];
    }
    if (Array.isArray(request.actions) && request.actions.length > 0) {
      return visiblePermissionActions(request, client);
    }
    return [
      {
        id: "reject",
        label: t("agentStream.permission.deny"),
        behavior: "deny",
        variant: "danger",
        intent: "dismiss",
      },
      {
        id: "accept",
        label: isPlanRequest
          ? t("agentStream.permission.implement")
          : t("agentStream.permission.accept"),
        behavior: "allow",
        variant: "primary",
      },
    ];
  }, [client, isPlanRequest, request, t]);

  const planMarkdown = useMemo(() => {
    if (!request) {
      return undefined;
    }
    const planFromMetadata =
      typeof request.metadata?.planText === "string" ? request.metadata.planText : undefined;
    if (planFromMetadata) {
      return planFromMetadata;
    }
    const candidate = request.input?.["plan"];
    if (typeof candidate === "string") {
      return candidate;
    }
    return undefined;
  }, [request]);

  const toast = useOptionalToast();
  const handleExpired = useCallback(() => {
    toast?.show(t("agentStream.permission.notPending"), { testID: "permission-not-pending-toast" });
  }, [t, toast]);
  const {
    respond,
    isResponding,
    respondingActionId,
    error: responseError,
  } = usePermissionResponse({
    client,
    agentId: permission.agentId,
    requestId: permission.request.id,
    unavailableMessage: t("common.errors.daemonClientUnavailable"),
    onExpired: handleExpired,
  });
  const handleResponse = useCallback(
    (response: AgentPermissionResponse) => respond(response),
    [respond],
  );
  const handleActionPress = useCallback(
    (action: AgentPermissionAction) => {
      if (action.behavior === "allow") {
        respond({ behavior: "allow", selectedActionId: action.id }, action.id);
        return;
      }
      respond(
        { behavior: "deny", selectedActionId: action.id, message: "Denied by user" },
        action.id,
      );
    },
    [respond],
  );

  const optionsContainerStyle = useMemo(
    () => [
      permissionStyles.optionsContainer,
      !isMobile && permissionStyles.optionsContainerDesktop,
    ],
    [isMobile],
  );

  if (request.kind === "question") {
    return (
      <QuestionFormCard
        permission={permission}
        onRespond={handleResponse}
        isResponding={isResponding}
        responseError={responseError ? t("message.question.responseFailed") : null}
      />
    );
  }

  const footer = (
    <>
      <Text testID="permission-request-question" style={permissionStyles.question}>
        {t("agentStream.permission.question")}
      </Text>

      {responseError ? (
        <Alert
          variant="error"
          title={t("message.question.responseFailed")}
          description={responseError}
          testID="permission-request-error"
        />
      ) : null}

      <View style={optionsContainerStyle}>
        {resolvedActions.map((action) => {
          const isPrimary = action.variant === "primary";
          const isRespondingAction = respondingActionId === action.id;
          const Icon = action.behavior === "allow" ? ThemedCheckIcon : ThemedXIcon;
          let testID: string;
          if (action.behavior === "deny") testID = "permission-request-deny";
          else if (action.id === "accept" || action.id === "implement")
            testID = "permission-request-accept";
          else testID = `permission-request-action-${action.id}`;

          return (
            <PermissionActionButton
              key={action.id}
              action={action}
              isRespondingAction={isRespondingAction}
              isResponding={isResponding}
              isPrimary={isPrimary}
              Icon={Icon}
              testID={testID}
              onPress={handleActionPress}
            />
          );
        })}
      </View>
    </>
  );

  if (isPlanRequest && planMarkdown) {
    return (
      <PlanCard
        title={title}
        description={description}
        text={planMarkdown}
        footer={footer}
        testID="permission-plan-card"
        disableOuterSpacing
      />
    );
  }

  return (
    <View style={permissionStyles.container}>
      <Text style={permissionStyles.title}>{title}</Text>

      {description ? <Text style={permissionStyles.description}>{description}</Text> : null}

      {planMarkdown ? (
        <PlanCard
          title={t("agentStream.permission.proposedPlan")}
          text={planMarkdown}
          testID="permission-plan-card"
          disableOuterSpacing
        />
      ) : null}

      {featureCard ? <featureCard.Body match={featureCard.match} request={request} /> : null}

      {!featureCard && !isPlanRequest && resolvedToolCallDetail ? (
        <ToolCallDetailsContent detail={resolvedToolCallDetail} maxHeight={200} />
      ) : null}

      {footer}
    </View>
  );
}

/**
 * The permission card's frame and buttons for feature cards that answer through their own RPCs
 * rather than a permission request (spec 46.4 Connect, Settings → "Add MCP server"), so they keep
 * the same padding, type and buttons as the cards next to them.
 */
export function ChatActionCard({
  title,
  description,
  children,
  actions,
  testID,
}: {
  title: string;
  description?: string | null;
  children?: ReactNode;
  actions?: ReactNode;
  testID?: string;
}) {
  const isMobile = useIsCompactFormFactor();
  const optionsContainerStyle = useMemo(
    () => [
      permissionStyles.optionsContainer,
      !isMobile && permissionStyles.optionsContainerDesktop,
    ],
    [isMobile],
  );
  return (
    <View style={permissionStyles.container} testID={testID}>
      <Text style={permissionStyles.title}>{title}</Text>
      {description ? <Text style={permissionStyles.description}>{description}</Text> : null}
      {children}
      {actions ? <View style={optionsContainerStyle}>{actions}</View> : null}
    </View>
  );
}

export function ChatCardButton({
  label,
  primary = false,
  icon = null,
  loading = false,
  disabled = false,
  onPress,
  testID,
}: {
  label: string;
  primary?: boolean;
  icon?: "check" | "x" | null;
  loading?: boolean;
  disabled?: boolean;
  onPress: () => void;
  testID?: string;
}) {
  const colorMapping = primary ? primaryColorMapping : mutedColorMapping;
  const textStyle = primary
    ? [permissionStyles.optionText, permissionStyles.optionTextPrimary]
    : permissionStyles.optionText;
  let Icon: typeof ThemedCheckIcon | null = null;
  if (icon === "check") Icon = ThemedCheckIcon;
  else if (icon === "x") Icon = ThemedXIcon;
  return (
    <Pressable
      accessibilityRole="button"
      testID={testID}
      style={pressableStyle}
      onPress={onPress}
      disabled={disabled || loading}
    >
      {loading ? (
        <ThemedLoadingSpinner size="small" uniProps={colorMapping} />
      ) : (
        <View style={permissionStyles.optionContent}>
          {Icon ? (
            <Icon size={14} uniProps={colorMapping} style={permissionStyles.optionIcon} />
          ) : null}
          <Text style={textStyle}>{label}</Text>
        </View>
      )}
    </Pressable>
  );
}

const stylesheet = StyleSheet.create((theme) => ({
  container: {
    flex: 1,
    backgroundColor: theme.colors.surface0,
  },
  contentWrapper: {
    width: "100%",
    maxWidth: theme.contentMaxWidth,
    alignSelf: "center",
    paddingHorizontal: theme.spacing[2],
  },
  listContentContainer: {
    paddingVertical: 0,
    flexGrow: 1,
    paddingHorizontal: {
      xs: theme.spacing[3],
      md: theme.spacing[4],
    },
  },
  forwardListContentContainer: {
    paddingTop: theme.spacing[4],
    paddingBottom: theme.spacing[4],
  },
  list: {
    flex: 1,
  },
  streamItemWrapper: {
    width: "100%",
    maxWidth: theme.contentMaxWidth,
    alignSelf: "center",
    paddingHorizontal: theme.spacing[2],
  },
  emptyState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: theme.spacing[12],
  },
  permissionsContainer: {
    gap: theme.spacing[2],
  },
  listHeaderContent: {
    gap: theme.spacing[3],
  },
  syncingIndicator: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingVertical: theme.spacing[1],
    paddingLeft: theme.spacing[2],
  },
  syncingIndicatorText: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  invertedWrapper: {
    transform: [{ scaleY: -1 }],
    width: "100%",
  },
  emptyStateText: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    textAlign: "center",
  },
  scrollToBottomContainer: {
    position: "absolute",
    bottom: 16,
    left: 0,
    right: 0,
    alignItems: "center",
  },
  scrollToBottomButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: theme.colors.surface2,
    alignItems: "center",
    justifyContent: "center",
    ...theme.shadow.sm,
  },
  scrollToBottomIcon: {
    color: theme.colors.foreground,
  },
}));

const permissionStyles = StyleSheet.create((theme) => ({
  container: {
    marginVertical: theme.spacing[3],
    padding: theme.spacing[3],
    borderRadius: theme.spacing[2],
    borderWidth: 1,
    gap: theme.spacing[2],
    backgroundColor: theme.colors.surface1,
    borderColor: theme.colors.border,
  },
  title: {
    fontSize: theme.fontSize.base,
    lineHeight: 22,
    color: theme.colors.foreground,
  },
  description: {
    fontSize: theme.fontSize.sm,
    lineHeight: 20,
    color: theme.colors.foregroundMuted,
  },
  section: {
    gap: theme.spacing[2],
  },
  sectionTitle: {
    fontSize: theme.fontSize.xs,
  },
  question: {
    fontSize: theme.fontSize.sm,
    marginTop: theme.spacing[1],
    marginBottom: theme.spacing[1],
    color: theme.colors.foregroundMuted,
  },
  optionsContainer: {
    gap: theme.spacing[2],
  },
  optionsContainerDesktop: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-start",
    alignItems: "center",
    width: "100%",
  },
  optionButton: {
    paddingVertical: theme.spacing[2],
    paddingHorizontal: theme.spacing[3],
    borderRadius: theme.borderRadius.md,
    alignItems: "center",
    borderWidth: theme.borderWidth[1],
    backgroundColor: theme.colors.surface1,
    borderColor: theme.colors.borderAccent,
  },
  optionButtonHovered: {
    backgroundColor: theme.colors.surface2,
  },
  optionButtonPressed: {
    opacity: 0.9,
  },
  optionContent: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  // A long label (a remote machine's name) wraps; the icon keeps its size next to it.
  optionIcon: {
    flexShrink: 0,
  },
  optionText: {
    flexShrink: 1,
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.normal,
    color: theme.colors.foregroundMuted,
  },
  optionTextPrimary: {
    color: theme.colors.foreground,
  },
}));

interface StreamItemWrapperProps {
  gapBelow: number;
  turnIndent: TurnIndent;
  children: ReactNode;
}

function StreamItemWrapper({ gapBelow, turnIndent, children }: StreamItemWrapperProps) {
  const wrapperStyle = useMemo(
    () => [
      stylesheet.streamItemWrapper,
      { marginBottom: turnIndent === "nested" || turnIndent === "openedHost" ? 0 : gapBelow },
    ],
    [gapBelow, turnIndent],
  );
  const gapStyle = useMemo(() => ({ paddingBottom: gapBelow }), [gapBelow]);
  switch (turnIndent) {
    case "none":
    case "openedHost":
      return (
        <View style={wrapperStyle}>
          {children}
          {turnIndent === "openedHost" ? <IndentRail style={gapStyle} /> : null}
        </View>
      );
    case "nested":
      return (
        <View style={wrapperStyle}>
          <IndentRail style={gapStyle}>{children}</IndentRail>
        </View>
      );
    case "lastNested":
      return (
        <View style={wrapperStyle}>
          <IndentRail>{children}</IndentRail>
        </View>
      );
  }
}
