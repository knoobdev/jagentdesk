import { StatusRing } from "@/components/status-ring";
import type { SidebarSurfaceBackdrop } from "@/styles/surface-backdrop";
import { PluginWorkspaceRowBadgeItems } from "@/plugins/workspace-row-badge-items";
import { memo, useCallback, useId, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  Pressable,
  Text,
  View,
  type GestureResponderEvent,
  type PressableStateCallbackType,
  type ViewStyle,
} from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import Svg, { Defs, LinearGradient as SvgLinearGradient, Rect, Stop } from "react-native-svg";
import {
  Check,
  CircleAlert,
  Folder,
  FolderGit2,
  GitPullRequest,
  Globe,
  Monitor,
  SquareTerminal,
} from "lucide-react-native";
import { bySizing } from "@/components/ui/control-geometry";
import { HostBadge } from "@/components/sidebar/host-badge";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { ProjectStatusIndicator } from "@/components/sidebar/project-leading-visual";
import { WorkspaceHoverCard } from "@/components/workspace-hover-card";
import type { HostBadgeModel } from "@/hosts/appearance";
import type { SidebarWorkspaceEntry } from "@/hooks/use-sidebar-workspaces-list";
import { useAppSettings } from "@/hooks/use-settings";
import type { Theme } from "@/styles/theme";
import type { PrHint } from "@/git/use-pr-status-query";
import { getForgePresentation, normalizeForge } from "@/git/forge";
import type { SidebarStateBucket } from "@/utils/sidebar-agent-state";
import { getStatusDotColor, isEmphasizedStatusDotBucket } from "@/utils/status-dot-color";
import { shouldRenderSyncedStatusLoader } from "@/utils/status-loader";
import { openExternalUrl } from "@/utils/open-external-url";
import { resolveSidebarWorkspacePrimaryLabel } from "@/components/sidebar/sidebar-workspace-title";
import { useWorkspacePrimaryAgentTitle } from "@/hooks/use-workspace-primary-agent-title";
import { SidebarWorkspaceArchiveButton } from "@/components/sidebar/sidebar-workspace-menu";
import { BackgroundWorkLine } from "@/background-work/sidebar-line";
import { BackgroundWorkStatusTooltip } from "@/background-work/status-tooltip";
import { useWorkspaceBackgroundWork } from "@/background-work/use-workspace-background-work";

// The scrim spans more than the kebab so the fade starts left of the diff stat. Solid from
// SCRIM_SOLID_OFFSET rightward, which keeps the kebab itself off the gradient entirely.
const SCRIM_WIDTH = 48;
const SCRIM_SOLID_OFFSET = "55%";

const DEFAULT_STATUS_DOT_SIZE = 7;
const EMPHASIZED_STATUS_DOT_SIZE = 9;
const DEFAULT_STATUS_DOT_OFFSET = 0;
const EMPHASIZED_STATUS_DOT_OFFSET = -1;

const foregroundMutedColorMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const amberColorMapping = (theme: Theme) => ({ color: theme.colors.palette.amber[500] });
const blueColorMapping = (theme: Theme) => ({ color: theme.colors.palette.blue[500] });
const greenColorMapping = (theme: Theme) => ({ color: theme.colors.palette.green[500] });
const redColorMapping = (theme: Theme) => ({ color: theme.colors.palette.red[500] });
const purpleColorMapping = (theme: Theme) => ({ color: theme.colors.palette.purple[500] });

const ThemedGitPullRequest = withUnistyles(GitPullRequest);
const checkedIconMapping = (theme: Theme) => ({
  color: theme.colors.accentForeground,
});
const ThemedCheck = withUnistyles(Check);
const ThemedCircleAlert = withUnistyles(CircleAlert);
const ThemedMonitor = withUnistyles(Monitor);
const ThemedFolder = withUnistyles(Folder);
const ThemedFolderGit2 = withUnistyles(FolderGit2);
const ThemedGlobe = withUnistyles(Globe);
const ThemedSquareTerminal = withUnistyles(SquareTerminal);
const ThemedLoadingSpinner = withUnistyles(LoadingSpinner);

/**
 * react-native-svg's extractGradient reads stopColor off the child elements structurally,
 * without rendering them, so wrapping Stop itself in withUnistyles hides the color from it and
 * the native gradient silently falls back to black. Theme the whole SVG instead and keep real
 * Stop elements as direct children of the gradient.
 */
function TrailingActionScrimSvg({ gradientId, color }: { gradientId: string; color: string }) {
  return (
    <Svg width="100%" height="100%" preserveAspectRatio="none">
      <Defs>
        <SvgLinearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="0%">
          {/* Same color at both ends, varying only stopOpacity. Interpolating a hex toward
              `transparent` goes through black in some engines and leaves a grey fringe. */}
          <Stop offset="0%" stopColor={color} stopOpacity={0} />
          <Stop offset={SCRIM_SOLID_OFFSET} stopColor={color} stopOpacity={1} />
          <Stop offset="100%" stopColor={color} stopOpacity={1} />
        </SvgLinearGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${gradientId})`} />
    </Svg>
  );
}

const ThemedTrailingActionScrimSvg = withUnistyles(TrailingActionScrimSvg);

const scrimColorMapping = (theme: Theme) => ({ color: theme.colors.surfaceSidebarHover });

function pullRequestIconStyle({
  hovered,
  pressed,
}: PressableStateCallbackType & { hovered?: boolean }) {
  return [
    pullRequestIconStyles.pressable,
    (Boolean(hovered) || pressed) && pullRequestIconStyles.pressableActive,
  ];
}

type SidebarWorkspaceScriptIconKind = "service" | "command";

export function SidebarWorkspaceRowFrame({
  workspace,
  isDragging = false,
  isEditingTitle = false,
  isSelectionMode = false,
  showArchiveIndicator = false,
  children,
}: {
  workspace: SidebarWorkspaceEntry;
  isDragging?: boolean;
  isEditingTitle?: boolean;
  /** Hover cards would cover neighbouring rows while the user clicks through a selection. */
  isSelectionMode?: boolean;
  /** An archiving row shows no hover card. */
  showArchiveIndicator?: boolean;
  children: (input: {
    isHovered: boolean;
    contextMenuOpen: boolean;
    onContextMenuOpenChange: (open: boolean) => void;
    hoverHandlers: { onPointerEnter: () => void; onPointerLeave: () => void };
  }) => ReactNode;
}) {
  const [isHovered, setIsHovered] = useState(false);
  const [contextMenuOpen, setContextMenuOpen] = useState(false);
  const handlePointerEnter = useCallback(() => {
    if (!contextMenuOpen && !isEditingTitle) setIsHovered(true);
  }, [contextMenuOpen, isEditingTitle]);
  const handlePointerLeave = useCallback(() => setIsHovered(false), []);
  const handleContextMenuOpenChange = useCallback((open: boolean) => {
    setContextMenuOpen(open);
    if (open) setIsHovered(false);
  }, []);
  const hoverHandlers = useMemo(
    () => ({ onPointerEnter: handlePointerEnter, onPointerLeave: handlePointerLeave }),
    [handlePointerEnter, handlePointerLeave],
  );

  return (
    <WorkspaceHoverCard
      workspace={workspace}
      prHint={workspace.prHint}
      isDragging={isDragging}
      disabled={contextMenuOpen || isSelectionMode || showArchiveIndicator}
    >
      {children({
        isHovered: isHovered && !contextMenuOpen,
        contextMenuOpen,
        onContextMenuOpenChange: handleContextMenuOpenChange,
        hoverHandlers,
      })}
    </WorkspaceHoverCard>
  );
}

export const SidebarWorkspaceRowContent = memo(function SidebarWorkspaceRowContent({
  workspace,
  backdrop = "surfaceSidebar",
  hostBadge,
  leadingProjectName = null,
  leadingProjectIconDataUri = null,
  scriptIconKind = null,
  isHovered,
  isLoading,
  isCreating = false,
  showArchiveIndicator,
  isSelectionMode = false,
  isBulkSelected = false,
  shortcutNumber = null,
  showShortcutBadge = false,
  reserveIdleStatusIndicatorSpace = true,
  titleEditor = null,
  children,
}: {
  workspace: SidebarWorkspaceEntry;
  backdrop?: SidebarSurfaceBackdrop;
  hostBadge?: HostBadgeModel | null;
  /** Hoisted rows use their project icon as the leading visual because no project row contains them. */
  leadingProjectName?: string | null;
  leadingProjectIconDataUri?: string | null;
  scriptIconKind?: SidebarWorkspaceScriptIconKind | null;
  isHovered: boolean;
  isLoading: boolean;
  isCreating?: boolean;
  /** Dims the row's status, title, and metadata while keeping the trailing spinner crisp. */
  showArchiveIndicator?: boolean;
  isSelectionMode?: boolean;
  isBulkSelected?: boolean;
  shortcutNumber?: number | null;
  showShortcutBadge?: boolean;
  /** Keep the empty leading slot when the workspace has no active status. */
  reserveIdleStatusIndicatorSpace?: boolean;
  titleEditor?: ReactNode;
  children?: ReactNode;
}) {
  const {
    settings: { workspaceTitleSource },
  } = useAppSettings();
  const primaryAgentTitle = useWorkspacePrimaryAgentTitle(
    workspace.serverId,
    workspace.workspaceId,
  );
  const workspaceLabel = resolveSidebarWorkspacePrimaryLabel({
    workspace,
    workspaceTitleSource,
    fallbackTitle: primaryAgentTitle,
  });
  const hasTitleAccessory = Boolean(scriptIconKind || workspace.prHint || hostBadge);
  const workspaceBranchTextStyle = useMemo(
    // A checked row reads as hovered so the selection stands out.
    () =>
      workspaceBranchTextStyles(
        hasTitleAccessory,
        isHovered || isBulkSelected,
        isCreating,
        showArchiveIndicator === true,
      ),
    [hasTitleAccessory, isHovered, isBulkSelected, isCreating, showArchiveIndicator],
  );
  const dimmedWhileArchiving = archivingDimStyle(showArchiveIndicator === true);

  return (
    <View style={styles.workspaceRowContent}>
      <View style={styles.workspaceRowMain}>
        <View style={dimmedWhileArchiving}>
          <WorkspaceLeadingVisual
            workspace={workspace}
            backdrop={backdrop}
            leadingProjectName={leadingProjectName}
            leadingProjectIconDataUri={leadingProjectIconDataUri}
            isLoading={isLoading}
            isSelectionMode={isSelectionMode}
            isBulkSelected={isBulkSelected}
            reserveIdleStatusIndicatorSpace={reserveIdleStatusIndicatorSpace}
          />
        </View>
        <View style={styles.workspaceContentColumn}>
          <View style={styles.workspaceTitleRow}>
            <View style={styles.workspaceTitleLeft}>
              {workspace.prHint ? <PullRequestIcon hint={workspace.prHint} /> : null}
              {hostBadge ? (
                <HostBadge
                  serverId={hostBadge.serverId}
                  label={hostBadge.label}
                  color={hostBadge.color}
                  icon={hostBadge.icon}
                  showLabel={hostBadge.showLabel}
                />
              ) : null}
              {titleEditor ? (
                <View style={styles.titleEditor}>{titleEditor}</View>
              ) : (
                <Text
                  style={workspaceBranchTextStyle}
                  numberOfLines={1}
                  testID={`sidebar-workspace-title-${workspace.workspaceKey}`}
                >
                  {workspaceLabel}
                </Text>
              )}
              {scriptIconKind ? <WorkspaceScriptIcon kind={scriptIconKind} /> : null}
            </View>
            <View style={sidebarWorkspaceRowStyles.rowRight}>{children}</View>
          </View>
          <View style={dimmedWhileArchiving}>
            <WorkspaceBackgroundLine workspace={workspace} />
            <View style={styles.pluginBadges}>
              <PluginWorkspaceRowBadgeItems
                serverId={workspace.serverId}
                workspaceId={workspace.workspaceId}
              />
            </View>
          </View>
        </View>
      </View>
      <ShortcutBadgeOverlay
        number={isSelectionMode || !showShortcutBadge ? null : shortcutNumber}
      />
    </View>
  );
});

/** Spec 38 §4.4b: the busy dot explains itself when only background work keeps it busy. */
function WorkspaceBackgroundStatusTooltip({
  workspace,
  children,
}: {
  workspace: SidebarWorkspaceEntry;
  children: ReactNode;
}) {
  const background = useWorkspaceBackgroundWork(workspace.serverId, workspace.workspaceId);
  return (
    <BackgroundWorkStatusTooltip active={Boolean(background?.onlyBackground)}>
      {children}
    </BackgroundWorkStatusTooltip>
  );
}

function WorkspaceBackgroundLine({ workspace }: { workspace: SidebarWorkspaceEntry }) {
  const background = useWorkspaceBackgroundWork(workspace.serverId, workspace.workspaceId);
  if (!background) return null;
  return (
    <BackgroundWorkLine
      serverId={workspace.serverId}
      agentId={background.agentId}
      totalCount={background.totalCount}
      testID={`sidebar-workspace-background-${workspace.workspaceKey}`}
    />
  );
}

function WorkspaceScriptIcon({ kind }: { kind: SidebarWorkspaceScriptIconKind }) {
  return (
    <View
      style={styles.workspaceTitleAccessory}
      accessibilityLabel="Scripts available"
      testID={kind === "service" ? "workspace-globe-icon" : "workspace-terminal-icon"}
    >
      {kind === "service" ? (
        <ThemedGlobe size={12} uniProps={blueColorMapping} />
      ) : (
        <ThemedSquareTerminal size={12} uniProps={blueColorMapping} />
      )}
    </View>
  );
}

/** Select mode hides the shortcut numbers: a number key would open a row, not select it. */
function ShortcutBadgeOverlay({ number }: { number: number | null }) {
  if (number === null) return null;
  return (
    <View style={styles.shortcutBadgeOverlay} pointerEvents="none">
      <SidebarWorkspaceShortcutBadge number={number} />
    </View>
  );
}

function workspaceBranchTextStyles(
  hasTitleAccessory: boolean,
  emphasized: boolean,
  isCreating: boolean,
  isArchiving: boolean,
) {
  return [
    styles.workspaceBranchText,
    hasTitleAccessory
      ? styles.workspaceBranchTextWithAccessory
      : styles.workspaceBranchTextFlexible,
    emphasized && styles.workspaceBranchTextHovered,
    isCreating && styles.workspaceBranchTextCreating,
    isArchiving && styles.workspaceBranchTextArchiving,
  ];
}

function archivingDimStyle(isArchiving: boolean) {
  return isArchiving ? styles.archivingDimmed : undefined;
}

/** The row's leading slot: a checkbox in select mode, else the project icon or the status dot. */
function WorkspaceLeadingVisual({
  workspace,
  backdrop,
  leadingProjectName,
  leadingProjectIconDataUri,
  isLoading,
  isSelectionMode,
  isBulkSelected,
  reserveIdleStatusIndicatorSpace,
}: {
  workspace: SidebarWorkspaceEntry;
  backdrop: SidebarSurfaceBackdrop;
  leadingProjectName: string | null;
  leadingProjectIconDataUri: string | null;
  isLoading: boolean;
  isSelectionMode: boolean;
  isBulkSelected: boolean;
  reserveIdleStatusIndicatorSpace: boolean;
}) {
  if (isSelectionMode) {
    return (
      <WorkspaceSelectionCheckbox checked={isBulkSelected} workspaceKey={workspace.workspaceKey} />
    );
  }
  if (leadingProjectName) {
    return (
      <ProjectStatusIndicator
        backdrop={backdrop}
        iconDataUri={leadingProjectIconDataUri}
        displayName={leadingProjectName}
        projectViewKey={workspace.projectViewKey}
        statusBucket={workspace.statusBucket}
        loading={isLoading}
        testID={`sidebar-row-project-icon-${workspace.workspaceKey}`}
      />
    );
  }
  return (
    <WorkspaceBackgroundStatusTooltip workspace={workspace}>
      <WorkspaceStatusIndicator
        bucket={workspace.statusBucket}
        workspaceKind={workspace.workspaceKind}
        loading={isLoading}
        reserveIdleSpace={reserveIdleStatusIndicatorSpace}
      />
    </WorkspaceBackgroundStatusTooltip>
  );
}

function WorkspaceSelectionCheckbox({
  checked,
  workspaceKey,
}: {
  checked: boolean;
  workspaceKey: string;
}) {
  return (
    <View style={styles.workspaceStatusDot} testID={`sidebar-workspace-checkbox-${workspaceKey}`}>
      <View style={checked ? styles.selectionCheckboxChecked : styles.selectionCheckbox}>
        {checked ? <ThemedCheck size={11} strokeWidth={2.5} uniProps={checkedIconMapping} /> : null}
      </View>
    </View>
  );
}

function WorkspaceStatusIndicator({
  bucket,
  workspaceKind,
  loading = false,
  reserveIdleSpace = true,
}: {
  bucket: SidebarWorkspaceEntry["statusBucket"];
  workspaceKind: SidebarWorkspaceEntry["workspaceKind"];
  loading?: boolean;
  reserveIdleSpace?: boolean;
}) {
  // Busy is a pulsing dot here for the same reason it is on a project icon: every status in
  // the sidebar is a dot, and a row with a project icon simply moves that dot onto the icon.
  // A row starting up and a row working are both busy, so they share the dot and differ only
  // in testID.
  if (loading) {
    return (
      <View style={styles.workspaceStatusDot} testID="workspace-status-indicator-loading">
        <StatusRing />
      </View>
    );
  }

  if (shouldRenderSyncedStatusLoader({ bucket })) {
    return (
      <View style={styles.workspaceStatusDot} testID="workspace-status-indicator-running">
        <StatusRing />
      </View>
    );
  }

  if (bucket === "needs_input") {
    return (
      <View style={styles.workspaceStatusDot} testID="workspace-status-indicator-needs_input">
        <ThemedCircleAlert size={14} uniProps={amberColorMapping} />
      </View>
    );
  }

  if (bucket === "attention") {
    return (
      <View style={styles.workspaceStatusDot} testID="workspace-status-indicator-attention">
        <View style={styles.standaloneStatusDot} />
      </View>
    );
  }

  if (bucket === "done") {
    // An idle row still gets a dot rather than an empty slot. Nested rows are marked as
    // workspaces by indentation alone, and with nothing in the leading slot the rail has no
    // edge to read against — a workspace carrying its own glyph starts looking like a project
    // header. The dot is muted to half opacity so it holds the rail without reporting status.
    return reserveIdleSpace ? (
      <View style={styles.workspaceStatusDot} testID="workspace-status-indicator-done">
        <View style={styles.idleStatusDot} />
      </View>
    ) : null;
  }

  let KindIcon: typeof ThemedMonitor;
  if (workspaceKind === "local_checkout") KindIcon = ThemedMonitor;
  else if (workspaceKind === "worktree") KindIcon = ThemedFolderGit2;
  else KindIcon = ThemedFolder;

  const dotColorStyle = getStatusDotColorStyle(bucket);
  const statusDotSize = isEmphasizedStatusDotBucket(bucket)
    ? EMPHASIZED_STATUS_DOT_SIZE
    : DEFAULT_STATUS_DOT_SIZE;
  const statusDotOffset =
    statusDotSize === EMPHASIZED_STATUS_DOT_SIZE
      ? EMPHASIZED_STATUS_DOT_OFFSET
      : DEFAULT_STATUS_DOT_OFFSET;
  return (
    <View style={styles.workspaceStatusDot} testID={`workspace-status-indicator-${bucket}`}>
      <KindIcon size={14} uniProps={foregroundMutedColorMapping} />
      {dotColorStyle ? (
        <StatusDotOverlay
          dotColorStyle={dotColorStyle}
          size={statusDotSize}
          offset={statusDotOffset}
        />
      ) : null}
    </View>
  );
}

function StatusDotOverlay({
  dotColorStyle,
  size,
  offset,
}: {
  dotColorStyle: ViewStyle;
  size: number;
  offset: number;
}) {
  const overlayStyle = useMemo(
    () => [
      styles.statusDotOverlay,
      dotColorStyle,
      {
        width: size,
        height: size,
        right: offset,
        bottom: offset,
      },
    ],
    [dotColorStyle, offset, size],
  );
  return <View style={overlayStyle} />;
}

function PullRequestIcon({ hint }: { hint: PrHint }) {
  const { t } = useTranslation();
  const handlePress = useCallback(
    (event: GestureResponderEvent) => {
      event.stopPropagation();
      void openExternalUrl(hint.url);
    },
    [hint.url],
  );
  const presentation = getForgePresentation(normalizeForge(hint.forge));

  const handlePressIn = useCallback((event: GestureResponderEvent) => event.stopPropagation(), []);

  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={t("workspace.git.pr.accessibility.pullRequest", {
        number: hint.number,
        context: presentation.changeRequestContext,
      })}
      hitSlop={4}
      onPressIn={handlePressIn}
      onPress={handlePress}
      style={pullRequestIconStyle}
    >
      <ThemedGitPullRequest size={12} uniProps={getPrIconUniMapping(hint.state)} />
    </Pressable>
  );
}

function getPrIconUniMapping(state: PrHint["state"]) {
  switch (state) {
    case "merged":
      return purpleColorMapping;
    case "open":
      return greenColorMapping;
    case "closed":
      return redColorMapping;
  }
}

function getStatusDotColorStyle(bucket: SidebarStateBucket) {
  switch (bucket) {
    case "needs_input":
      return styles.statusDotNeedsInput;
    case "failed":
      return styles.statusDotFailed;
    case "running":
      return styles.statusDotRunning;
    case "attention":
      return styles.statusDotAttention;
    case "done":
      return null;
  }
}

const pullRequestIconStyles = StyleSheet.create(() => ({
  pressable: {
    height: 20,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  pressableActive: {
    opacity: 0.82,
  },
}));

export const sidebarWorkspaceRowStyles = StyleSheet.create((theme) => ({
  rowRight: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: theme.spacing[2],
    flexShrink: 0,
  },
  shortcutBadge: {
    minWidth: 18,
    height: 18,
    paddingHorizontal: theme.spacing[1],
    alignItems: "center",
    justifyContent: "center",
    borderRadius: theme.borderRadius.sm,
    borderWidth: 1,
    borderColor: theme.colors.surface2,
    backgroundColor: theme.colors.surface0,
    flexShrink: 0,
  },
  shortcutBadgeText: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.xs,
    fontWeight: theme.fontWeight.medium,
    lineHeight: 14,
  },
  hidden: { opacity: 0 },
  trailingActionSlot: {
    position: "relative",
    minWidth: 18,
    minHeight: 20,
    flexShrink: 0,
    alignItems: "flex-end",
    justifyContent: "flex-start",
  },
  trailingActionOverlay: {
    position: "absolute",
    top: 0,
    right: 0,
    flexDirection: "row",
    alignItems: "flex-start",
  },
  trailingActionScrim: {
    position: "absolute",
    top: 0,
    bottom: 0,
    right: 0,
    width: SCRIM_WIDTH,
  },
}));

export function SidebarWorkspaceShortcutBadge({ number }: { number: number }) {
  return (
    <View style={sidebarWorkspaceRowStyles.shortcutBadge}>
      <Text style={sidebarWorkspaceRowStyles.shortcutBadgeText}>{number}</Text>
    </View>
  );
}

/**
 * What the trailing slot shows for a row. Derived in one place because three row renderers
 * share it: the two project-mode rows and the status-mode row. The rule used to be copied
 * into each of them and immediately drifted — one call site kept hiding the diff after the
 * others stopped.
 *
 * The diff survives the kebab on hover and fades under the scrim instead of blinking out.
 * Touch has no hover, so its permanent kebab still hides the diff outright rather than
 * scrimming an unhovered row whose background doesn't match the gradient.
 */
export function resolveTrailingActionVisibility({
  hasDiffStat,
  hasArchiveAction,
  isHovered,
  isTouchPlatform,
  showShortcut,
  isSelectionMode = false,
  showArchiveIndicator = false,
}: {
  hasDiffStat: boolean;
  hasArchiveAction: boolean;
  isHovered: boolean;
  isTouchPlatform: boolean;
  showShortcut: boolean;
  isSelectionMode?: boolean;
  showArchiveIndicator?: boolean;
}): {
  showDiffStat: boolean;
  showKebab: boolean;
  showArchiveButton: boolean;
  showArchivingSpinner: boolean;
  showScrim: boolean;
} {
  // Paseo #11574: while archiving, a neutral spinner takes the trailing slot. The diff stat stays
  // rendered but hidden so the slot keeps its width and the title never reflows.
  if (showArchiveIndicator) {
    return {
      showDiffStat: false,
      showKebab: false,
      showArchiveButton: false,
      showArchivingSpinner: true,
      showScrim: false,
    };
  }
  const allowRowActions = hasArchiveAction && !isSelectionMode;
  const showKebab = Boolean(allowRowActions && (isHovered || isTouchPlatform)) && !showShortcut;
  const showDiffStat = hasDiffStat && !showShortcut && (isHovered || !showKebab);
  return {
    showDiffStat,
    showKebab,
    showArchiveButton: showKebab && isHovered && !isTouchPlatform,
    showArchivingSpinner: false,
    showScrim: showDiffStat && showKebab,
  };
}

export function SidebarWorkspaceTrailingActionSlot({ children }: { children: ReactNode }) {
  return <View style={sidebarWorkspaceRowStyles.trailingActionSlot}>{children}</View>;
}

export function SidebarWorkspaceTrailingActionBase({
  visible,
  children,
}: {
  visible: boolean;
  children: ReactNode;
}) {
  if (!children) return null;
  return <View style={visible ? undefined : sidebarWorkspaceRowStyles.hidden}>{children}</View>;
}

// The archive button plus the kebab's marginLeft, which is the gap between them.

export function SidebarWorkspaceTrailingActionOverlay({
  visible,
  scrim = false,
  workspaceKey,
  onArchiveButtonPress,
  showArchiveIndicator = false,
  children,
}: {
  visible: boolean;
  /** Fade the row into the kebab when something (the diff stat) is still rendered behind it. */
  scrim?: boolean;
  workspaceKey: string;
  onArchiveButtonPress?: () => void;
  /** Replaces hover actions with a neutral spinner in the same trailing slot. */
  showArchiveIndicator?: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  if (showArchiveIndicator) {
    return (
      <View
        style={sidebarWorkspaceRowStyles.trailingActionOverlay}
        testID="workspace-archive-pending-indicator"
        accessibilityRole="progressbar"
        accessibilityLabel={t("sidebar.workspace.actions.archiving")}
      >
        <View style={styles.archivingSpinnerSlot}>
          <ThemedLoadingSpinner size={14} uniProps={foregroundMutedColorMapping} />
        </View>
      </View>
    );
  }
  if (!visible || !children) return null;
  return (
    <>
      {scrim ? <TrailingActionScrim /> : null}
      <View style={sidebarWorkspaceRowStyles.trailingActionOverlay}>
        {onArchiveButtonPress ? (
          <SidebarWorkspaceArchiveButton
            workspaceKey={workspaceKey}
            onArchive={onArchiveButtonPress}
          />
        ) : null}
        {children}
      </View>
    </>
  );
}

/**
 * The row's own background, faded in from the right, sitting between the diff stat and the
 * kebab. The kebab lands on fully opaque background while the diff dissolves underneath it
 * rather than blinking out — hiding the diff outright was the old behavior and it cost a
 * visible flicker on every hover.
 *
 * Anchored to the trailing slot, which is position:relative. Wider than the slot on purpose:
 * the fade has to start before the diff stat does or the diff's left edge cuts off hard.
 */
function TrailingActionScrim() {
  // useId's output contains characters that are not legal inside url(#...) — React 19 wraps
  // ids in guillemets, React 18 in colons — and an unresolvable fill paints nothing at all.
  // Keep the per-instance uniqueness, drop everything a fragment reference can't carry.
  const gradientId = `sidebar-scrim-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return (
    <View
      testID="sidebar-workspace-trailing-scrim"
      style={sidebarWorkspaceRowStyles.trailingActionScrim}
      pointerEvents="none"
    >
      <ThemedTrailingActionScrimSvg gradientId={gradientId} uniProps={scrimColorMapping} />
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  pluginBadges: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  workspaceRowContent: {
    position: "relative",
  },
  workspaceRowMain: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: theme.spacing[2],
    width: "100%",
  },
  workspaceContentColumn: {
    flex: 1,
    minWidth: 0,
  },
  workspaceTitleRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: theme.spacing[2],
  },
  workspaceTitleLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1],
    flex: 1,
    minWidth: 0,
  },
  shortcutBadgeOverlay: {
    position: "absolute",
    top: 1,
    right: 0,
  },
  workspaceStatusDot: {
    position: "relative",
    width: theme.iconSize.md,
    height: 20,
    borderRadius: theme.borderRadius.full,
    flexShrink: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  selectionCheckbox: {
    width: bySizing({ touch: 18, pointer: 15 }),
    height: bySizing({ touch: 18, pointer: 15 }),
    borderRadius: theme.borderRadius.sm,
    borderWidth: 1.5,
    borderColor: theme.colors.borderAccent,
    alignItems: "center",
    justifyContent: "center",
  },
  selectionCheckboxChecked: {
    width: bySizing({ touch: 18, pointer: 15 }),
    height: bySizing({ touch: 18, pointer: 15 }),
    borderRadius: theme.borderRadius.sm,
    borderWidth: 1.5,
    borderColor: theme.colors.accent,
    backgroundColor: theme.colors.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  statusDotOverlay: {
    position: "absolute",
    borderRadius: theme.borderRadius.full,
    borderWidth: 1,
  },
  standaloneStatusDot: {
    width: 8,
    height: 8,
    borderRadius: theme.borderRadius.full,
    backgroundColor: theme.colors.palette.green[500],
  },
  standaloneRunningDot: {
    width: 8,
    height: 8,
    borderRadius: theme.borderRadius.full,
    backgroundColor: getStatusDotColor({ theme, bucket: "running" }) ?? undefined,
  },
  idleStatusDot: {
    width: 8,
    height: 8,
    borderRadius: theme.borderRadius.full,
    backgroundColor: theme.colors.foregroundExtraMuted,
    opacity: 0.3,
  },
  workspaceBranchText: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.sm,
    fontWeight: "400",
    lineHeight: 20,
    opacity: 0.76,
    minWidth: 0,
  },
  workspaceBranchTextFlexible: {
    flex: 1,
  },
  workspaceBranchTextWithAccessory: {
    flexShrink: 1,
  },
  titleEditor: { flex: 1, height: 20, minWidth: 0 },
  workspaceTitleAccessory: {
    height: 20,
    flexShrink: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  workspaceBranchTextCreating: {
    opacity: 0.92,
  },
  workspaceBranchTextArchiving: {
    opacity: 0.45,
  },
  archivingDimmed: {
    opacity: 0.55,
  },
  archivingSpinnerSlot: {
    width: 18,
    height: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  workspaceBranchTextHovered: {
    opacity: 1,
  },
  statusDotNeedsInput: {
    backgroundColor: theme.colors.palette.amber[500],
    borderColor: theme.colors.surface0,
  },
  statusDotFailed: {
    backgroundColor: theme.colors.palette.red[500],
    borderColor: theme.colors.surface0,
  },
  statusDotRunning: {
    backgroundColor: getStatusDotColor({ theme, bucket: "running" }) ?? undefined,
    borderColor: theme.colors.surface0,
  },
  statusDotAttention: {
    backgroundColor: theme.colors.palette.green[500],
    borderColor: theme.colors.surface0,
  },
}));
