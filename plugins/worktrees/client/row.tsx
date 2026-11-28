import { memo, useCallback, useMemo, useState } from "react";
import { Pressable, Text, View, type LayoutChangeEvent } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import {
  Copy,
  FolderOpen,
  GitFork,
  LayoutGrid,
  MoreHorizontal,
  Scissors,
  Trash2,
} from "lucide-react-native";
import type { WorktreeEntry, WorktreeStatus } from "@jagentdesk/protocol/worktrees";
import {
  Clipboard,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  LoadingSpinner,
  buildHostWorkspaceRoute,
  formatTimeAgo,
  getIsElectron,
  navigateToAgent,
  openDesktopTarget,
  router,
  useDesktopOpenTargets,
  useToast,
  type Href,
  type Theme,
} from "../../../packages/app/src/plugins/builtin/host-api";
import {
  STATUS_TONES,
  formatBytes,
  knownStatuses,
  middleEllipsis,
  shortenPath,
  type ChipTone,
} from "./model";

/** Desktop column widths; the worktree column takes the rest. */
export const WORKTREE_COLUMNS = {
  branch: 140,
  createdBy: 150,
  status: 210,
  size: 130,
  lastUsed: 90,
  actions: 32,
} as const;

export interface WorktreeRowActions {
  onDelete: (entry: WorktreeEntry) => void;
  onPrune: (entry: WorktreeEntry) => void;
}

export function StatusChip({ status }: { status: WorktreeStatus }) {
  const { t } = useTranslation();
  const tone = STATUS_TONES[status];
  return (
    <View style={[styles.chip, chipBackground(tone)]} testID={`worktree-chip-${status}`}>
      <Text style={[styles.chipText, chipText(tone)]} numberOfLines={1}>
        {t(`worktrees.status.${status}`)}
      </Text>
    </View>
  );
}

function CreatedBy({ serverId, entry }: { serverId: string; entry: WorktreeEntry }) {
  const { t } = useTranslation();
  const creator = entry.createdBy;
  const agentId = creator?.agentId ?? null;
  const open = useCallback(() => {
    if (agentId) navigateToAgent({ serverId, agentId });
  }, [agentId, serverId]);
  let label: string;
  if (!entry.createdByJAgentDesk || !creator) label = t("worktrees.creator.notJAgentDesk");
  else if (creator.kind === "bot") label = creator.botName ?? t("worktrees.creator.bot");
  else if (creator.kind === "schedule")
    label = creator.scheduleName ?? t("worktrees.creator.schedule");
  else if (creator.kind === "user") label = t("worktrees.creator.you");
  else label = creator.agentTitle?.trim() || t("worktrees.creator.agent");
  return (
    <Pressable
      onPress={open}
      disabled={!agentId}
      accessibilityRole={agentId ? "link" : undefined}
      testID="worktree-created-by"
    >
      <Text style={[styles.meta, agentId ? styles.link : null]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

/** Average width of a 13 px character; the cut leaves a little slack for wide glyphs. */
const META_CHAR_WIDTH = 7;

/**
 * One muted line cut in the middle to the width it gets, keeping the end of a path (spec 03 §18
 * "cắt giữa"). Web ignores `ellipsizeMode="middle"`, so the cut is computed from the layout width.
 */
function MiddlePath({ text }: { text: string }) {
  const [width, setWidth] = useState(0);
  const onLayout = useCallback(
    (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width),
    [],
  );
  const max = width > 0 ? Math.max(12, Math.floor(width / META_CHAR_WIDTH)) : text.length;
  return (
    <Text style={styles.meta} numberOfLines={1} onLayout={onLayout}>
      {middleEllipsis(text, max)}
    </Text>
  );
}

function SizeCell({ entry }: { entry: WorktreeEntry }) {
  const { t } = useTranslation();
  const { size } = entry;
  if (entry.statuses.includes("missing")) return <Text style={styles.meta}>—</Text>;
  if (size.bytes === null)
    return (
      <View testID="worktree-size-pending">
        <ThemedSpinner uniProps={spinnerColor} />
      </View>
    );
  const total = formatBytes(size.bytes);
  return (
    <View style={styles.sizeColumnInner} testID="worktree-size">
      <Text style={styles.metaStrong} numberOfLines={1}>
        {size.partial ? t("worktrees.partial", { size: total }) : total}
      </Text>
      {size.dependencyBytes ? (
        <Text style={styles.metaSmall} numberOfLines={1}>
          {t("worktrees.dependencies", { size: formatBytes(size.dependencyBytes) })}
        </Text>
      ) : null}
    </View>
  );
}

function RowMenu({
  serverId,
  entry,
  actions,
}: {
  serverId: string;
  entry: WorktreeEntry;
  actions: WorktreeRowActions;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const workspaceId = entry.workspaceIds[0] ?? null;
  const missing = entry.statuses.includes("missing");
  const electron = getIsElectron();
  const { targets } = useDesktopOpenTargets({ isLocalExecution: electron && !missing });
  const fileManager = targets.find((target) => target.kind === "file-manager");
  const openWorkspace = useCallback(() => {
    if (workspaceId) router.push(buildHostWorkspaceRoute(serverId, workspaceId) as Href);
  }, [serverId, workspaceId]);
  const reveal = useCallback(() => {
    if (!fileManager) return;
    void openDesktopTarget({ editorId: fileManager.id, workspacePath: entry.path }).catch(
      (error: unknown) => toast.error(error instanceof Error ? error.message : String(error)),
    );
  }, [entry.path, fileManager, toast]);
  const copy = useCallback(() => {
    void Clipboard.setStringAsync(entry.path).then(() => toast.show(t("worktrees.copied")));
  }, [entry.path, t, toast]);
  const remove = useCallback(() => actions.onDelete(entry), [actions, entry]);
  const prune = useCallback(() => actions.onPrune(entry), [actions, entry]);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        style={styles.menuButton}
        accessibilityLabel={t("worktrees.menu.actions")}
        testID="worktree-row-menu"
      >
        <ThemedMore size={16} uniProps={mutedColor} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" width={240}>
        {workspaceId ? (
          <DropdownMenuItem leading={gridIcon} onSelect={openWorkspace}>
            {t("worktrees.menu.openWorkspace")}
          </DropdownMenuItem>
        ) : null}
        {fileManager ? (
          <DropdownMenuItem leading={folderIcon} onSelect={reveal}>
            {t("worktrees.menu.reveal")}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem leading={copyIcon} onSelect={copy}>
          {t("worktrees.menu.copyPath")}
        </DropdownMenuItem>
        {missing ? (
          <DropdownMenuItem leading={scissorsIcon} onSelect={prune} testID="worktree-row-prune">
            {t("worktrees.menu.prune")}
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem
            leading={trashIcon}
            onSelect={remove}
            destructive
            testID="worktree-row-delete"
          >
            {t("worktrees.menu.delete")}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** One worktree: a two-line 56 px table row on desktop, a two-line list row on phones. */
export const WorktreeRow = memo(function WorktreeRow({
  serverId,
  entry,
  compact,
  actions,
}: {
  serverId: string;
  entry: WorktreeEntry;
  compact: boolean;
  actions: WorktreeRowActions;
}) {
  const { t } = useTranslation();
  const statuses = knownStatuses(entry);
  const lastUsed = entry.lastUsedAtMs
    ? formatTimeAgo(new Date(entry.lastUsedAtMs))
    : t("worktrees.never");
  const branch = entry.branch ?? t("worktrees.detached");
  const path = shortenPath(entry.path);
  const chips = useMemo(
    () => statuses.map((status) => <StatusChip key={status} status={status} />),
    [statuses],
  );
  if (compact) {
    return (
      <View style={styles.compactRow} testID="worktree-row">
        <View style={styles.compactMain}>
          <View style={styles.compactTitleLine}>
            <ThemedGitFork size={14} uniProps={mutedColor} />
            <Text style={styles.name} numberOfLines={1}>
              {entry.name}
            </Text>
            <View style={styles.compactSize}>
              <SizeCell entry={entry} />
            </View>
          </View>
          <MiddlePath text={`${branch} · ${path}`} />
          <View style={styles.compactChips}>{chips}</View>
          <View style={styles.compactMetaLine}>
            <CreatedBy serverId={serverId} entry={entry} />
            <Text style={styles.meta} numberOfLines={1}>{`· ${lastUsed}`}</Text>
          </View>
        </View>
        <RowMenu serverId={serverId} entry={entry} actions={actions} />
      </View>
    );
  }
  return (
    <View style={styles.row} testID="worktree-row">
      <View style={styles.worktreeColumn}>
        <View style={styles.iconCircle}>
          <ThemedGitFork size={16} uniProps={foregroundColor} />
        </View>
        <View style={styles.nameColumn}>
          <Text style={styles.name} numberOfLines={1}>
            {entry.name}
          </Text>
          <MiddlePath text={path} />
        </View>
      </View>
      <Text style={[styles.meta, styles.branchColumn]} numberOfLines={1} ellipsizeMode="middle">
        {branch}
      </Text>
      <View style={styles.createdByColumn}>
        <CreatedBy serverId={serverId} entry={entry} />
      </View>
      <View style={styles.statusColumn}>{chips}</View>
      <View style={styles.sizeColumn}>
        <SizeCell entry={entry} />
      </View>
      <Text style={[styles.meta, styles.lastUsedColumn]} numberOfLines={1}>
        {lastUsed}
      </Text>
      <RowMenu serverId={serverId} entry={entry} actions={actions} />
    </View>
  );
});

const ThemedGitFork = withUnistyles(GitFork);
const ThemedMore = withUnistyles(MoreHorizontal);
const ThemedGrid = withUnistyles(LayoutGrid);
const ThemedFolder = withUnistyles(FolderOpen);
const ThemedCopy = withUnistyles(Copy);
const ThemedScissors = withUnistyles(Scissors);
const ThemedTrash = withUnistyles(Trash2);
const ThemedSpinner = withUnistyles(LoadingSpinner);
const mutedColor = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const foregroundColor = (theme: Theme) => ({ color: theme.colors.foreground });
const spinnerColor = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const gridIcon = <ThemedGrid size={16} uniProps={mutedColor} />;
const folderIcon = <ThemedFolder size={16} uniProps={mutedColor} />;
const copyIcon = <ThemedCopy size={16} uniProps={mutedColor} />;
const scissorsIcon = <ThemedScissors size={16} uniProps={mutedColor} />;
const trashIcon = <ThemedTrash size={16} uniProps={mutedColor} />;

const styles = StyleSheet.create((theme: Theme) => ({
  row: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    paddingVertical: theme.spacing[2],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  worktreeColumn: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 10 },
  iconCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
  nameColumn: { flex: 1, minWidth: 0, gap: 2 },
  name: { fontSize: 14, fontWeight: "500", color: theme.colors.foreground, flexShrink: 1 },
  meta: { fontSize: 13, color: theme.colors.foregroundMuted },
  metaStrong: { fontSize: 13, color: theme.colors.foreground, fontVariant: ["tabular-nums"] },
  metaSmall: { fontSize: 11, color: theme.colors.foregroundMuted },
  link: { color: theme.colors.foreground, textDecorationLine: "underline" },
  branchColumn: { width: WORKTREE_COLUMNS.branch },
  createdByColumn: { width: WORKTREE_COLUMNS.createdBy },
  statusColumn: {
    width: WORKTREE_COLUMNS.status,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 4,
  },
  sizeColumn: { width: WORKTREE_COLUMNS.size, alignItems: "flex-start" },
  sizeColumnInner: { gap: 1, width: "100%" },
  lastUsedColumn: { width: WORKTREE_COLUMNS.lastUsed },
  menuButton: {
    width: WORKTREE_COLUMNS.actions,
    height: 32,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  // Spec 38 §4.6 chips: 14/500 text, 2 × 8 padding, 4 px radius, the §2.2 text/background pairs.
  chip: { paddingVertical: 2, paddingHorizontal: 8, borderRadius: 4 },
  chipText: { fontSize: 14, fontWeight: "500" },
  successBackground: { backgroundColor: theme.colors.statusSuccessBackground },
  warningBackground: { backgroundColor: theme.colors.statusWarningBackground },
  dangerBackground: { backgroundColor: theme.colors.statusDangerBackground },
  mutedBackground: { backgroundColor: theme.colors.surface2 },
  successText: { color: theme.colors.statusSuccess },
  warningText: { color: theme.colors.statusWarning },
  dangerText: { color: theme.colors.statusDanger },
  mutedText: { color: theme.colors.foregroundMuted },
  compactRow: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: theme.spacing[2],
    paddingVertical: theme.spacing[3],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  compactMain: { flex: 1, minWidth: 0, gap: 4 },
  compactTitleLine: { flexDirection: "row", alignItems: "center", gap: 6 },
  compactSize: { marginLeft: "auto" },
  compactChips: { flexDirection: "row", flexWrap: "wrap", gap: 4 },
  compactMetaLine: { flexDirection: "row", alignItems: "center", gap: 4 },
}));

function chipBackground(tone: ChipTone) {
  if (tone === "success") return styles.successBackground;
  if (tone === "warning") return styles.warningBackground;
  if (tone === "danger") return styles.dangerBackground;
  return styles.mutedBackground;
}
function chipText(tone: ChipTone) {
  if (tone === "success") return styles.successText;
  if (tone === "warning") return styles.warningText;
  if (tone === "danger") return styles.dangerText;
  return styles.mutedText;
}
