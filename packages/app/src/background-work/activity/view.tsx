import { useCallback, useEffect, useMemo, useState, type ReactElement } from "react";
import { Pressable, ScrollView, Text, View, type LayoutChangeEvent } from "react-native";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import type {
  JAgentDeskAgentBackgroundWorkActivity,
  JAgentDeskAgentBackgroundWorkActivityMilestone,
} from "@jagentdesk/client";
import { mutedIconColorMapping } from "@/components/ui/icon-color";
import { ICON_SIZE } from "@/styles/theme";
import { CommandFence } from "../command-fence";
import { OutputSourceTabs } from "../sources-view";
import type { OutputTab } from "../sources";
import { ActivityCanvas } from "./canvas";
import { StatusChip } from "./card";
import { processStatus, type ActivityProcess } from "./layout";
import {
  isMilestoneProblem,
  milestoneText,
  milestoneTime,
  progressFraction,
  progressLabel,
  usageLine,
} from "./present";
import { useBackgroundWorkActivity, type BackgroundWorkActivityState } from "./use-activity";
import { useAppVisible } from "@/hooks/use-app-visible";

const ThemedX = withUnistyles(X, mutedIconColorMapping);

/** At this width and up the milestones sit beside the canvas; below it, under it. */
const SIDE_LIST_MIN_WIDTH = 500;
const SIDE_LIST_WIDTH = 200;
/** The canvas's height when the page lays it out (phone sheet, narrow tab). */
const STACKED_CANVAS_HEIGHT = 360;
const MIN_CANVAS_HEIGHT = 240;
/** The progress line (18) and the gap under it (8). */
const PROGRESS_ROW_SPACE = 26;
const MIN_FIXED_BODY = 160;

function hasProgressLine(activity: JAgentDeskAgentBackgroundWorkActivity): boolean {
  return activity.progress !== undefined || activity.milestones.length > 0;
}

/**
 * The "Activity" tab (ADR-0068, spec 04 §27c): progress on top, the live process tree as a
 * canvas, and the milestones beside it (wide) or under it (narrow).
 */
export function BackgroundWorkActivityView({
  serverId,
  agentId,
  itemId,
  tabs,
  selectedTab,
  onSelectTab,
  height,
}: {
  serverId: string;
  agentId: string;
  itemId: string;
  tabs: readonly OutputTab[];
  selectedTab: string;
  onSelectTab: (id: string) => void;
  /** Fixed height of the box (popover); omitted, it fills its parent. */
  height?: number;
}): ReactElement {
  const state = useBackgroundWorkActivity({ serverId, agentId, itemId });
  const [width, setWidth] = useState(0);
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    setWidth(event.nativeEvent.layout.width);
  }, []);
  const activity = state.status === "live" ? state.activity : null;
  // In the popover the box keeps the output's height: the progress line comes out of it.
  const progressSpace = activity && hasProgressLine(activity) ? PROGRESS_ROW_SPACE : 0;
  const side = width >= SIDE_LIST_MIN_WIDTH;

  return (
    <View
      style={height === undefined ? styles.sectionFill : styles.section}
      onLayout={onLayout}
      testID="background-work-activity"
    >
      <View style={styles.header}>
        <OutputSourceTabs tabs={tabs} selected={selectedTab} onSelect={onSelectTab} />
      </View>
      {activity ? <ProgressLine activity={activity} /> : null}
      <View
        style={[
          side ? styles.bodySide : styles.bodyStacked,
          // A fixed box must not also flex: `flex: 1` sets a zero basis that wins over the height.
          height === undefined
            ? styles.bodyFill
            : { height: Math.max(MIN_FIXED_BODY, height - progressSpace) },
        ]}
      >
        <TreeArea state={state} stacked={!side && height === undefined} />
        {activity ? (
          <MilestoneList
            milestones={activity.milestones}
            side={side}
            fixedHeight={height !== undefined}
          />
        ) : null}
      </View>
    </View>
  );
}

/** "45 / 120 tests" with a bar, or the newest milestone when there is no clear progress. */
function ProgressLine({
  activity,
}: {
  activity: JAgentDeskAgentBackgroundWorkActivity;
}): ReactElement | null {
  const { t } = useTranslation();
  const fraction = progressFraction(activity.progress);
  if (activity.progress && fraction !== null) {
    return (
      <View style={styles.progressRow} testID="activity-progress">
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${Math.round(fraction * 100)}%` }]} />
        </View>
        <Text style={styles.progressLabel} numberOfLines={1}>
          {progressLabel(t, activity.progress)}
        </Text>
      </View>
    );
  }
  const latest = activity.milestones
    .toReversed()
    .map((milestone) => milestoneText(t, milestone))
    .find((text) => text !== null);
  if (!latest) return null;
  return (
    <Text style={styles.latest} numberOfLines={1} testID="activity-latest">
      {latest}
    </Text>
  );
}

function TreeArea({
  state,
  stacked,
}: {
  state: BackgroundWorkActivityState;
  stacked: boolean;
}): ReactElement {
  const { t } = useTranslation();
  const [selectedPid, setSelectedPid] = useState<number | null>(null);
  const now = useNow(state);
  const processes = state.status === "live" ? state.activity.tree.processes : [];
  const progress = state.status === "live" ? progressFraction(state.activity.progress) : null;
  const selected = processes.find((process) => process.pid === selectedPid) ?? null;
  const close = useCallback(() => setSelectedPid(null), []);

  let message: string | null = null;
  if (state.status === "live") {
    const tree = state.activity.tree;
    if (tree.status === "searching") message = t("message.backgroundWork.activity.searching");
    else if (tree.status !== "available" || processes.length === 0) {
      message = t("message.backgroundWork.activity.unavailable");
    }
  } else if (state.status === "connecting") {
    message = t("message.backgroundWork.activity.loading");
  } else if (state.status === "update-host") {
    message = t("message.backgroundWork.activity.updateHost");
  } else if (state.status === "disconnected") {
    message = t("message.backgroundWork.detail.disconnected");
  } else {
    message = t("message.backgroundWork.activity.error");
  }

  return (
    <View style={stacked ? styles.treeStacked : styles.tree}>
      {message === null ? (
        <ActivityCanvas
          processes={processes}
          progress={progress}
          now={now}
          selectedPid={selectedPid}
          onSelect={setSelectedPid}
        />
      ) : (
        <View style={styles.empty} testID="activity-tree-message">
          <Text style={styles.emptyText}>{message}</Text>
        </View>
      )}
      {selected ? <ProcessDetail process={selected} now={now} onClose={close} /> : null}
    </View>
  );
}

/** Run times tick between pushes while something runs. */
function useNow(state: BackgroundWorkActivityState): number {
  const [now, setNow] = useState(() => Date.now());
  const appVisible = useAppVisible();
  const running =
    appVisible &&
    state.status === "live" &&
    state.activity.tree.processes.some((process) => process.state === "running");
  useEffect(() => {
    setNow(Date.now());
    if (!running) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running, state]);
  return now;
}

/** A card opened: its whole command with Copy, pid and usage. */
function ProcessDetail({
  process,
  now,
  onClose,
}: {
  process: ActivityProcess;
  now: number;
  onClose: () => void;
}): ReactElement {
  const { t } = useTranslation();
  return (
    <View style={styles.detail} testID="activity-process-detail">
      <View style={styles.detailHead}>
        <Text style={styles.detailName} numberOfLines={1}>
          {process.name}
        </Text>
        <StatusChip status={processStatus(process)} exitCode={process.exitCode} />
        <Pressable
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel={t("message.backgroundWork.activity.close")}
          style={styles.detailClose}
          testID="activity-process-detail-close"
        >
          <ThemedX size={ICON_SIZE.sm} />
        </Pressable>
      </View>
      <Text style={styles.detailMeta} numberOfLines={1}>
        {t("message.backgroundWork.activity.pid", { pid: process.pid })}
        {" · "}
        {usageLine(t, process, now)}
      </Text>
      <CommandFence command={process.command} />
    </View>
  );
}

function listStyle(side: boolean, fixedHeight: boolean) {
  if (side) return styles.listSide;
  return fixedHeight ? styles.listStackedFixed : styles.listStacked;
}

function MilestoneList({
  milestones,
  side,
  fixedHeight,
}: {
  milestones: readonly JAgentDeskAgentBackgroundWorkActivityMilestone[];
  side: boolean;
  fixedHeight: boolean;
}): ReactElement {
  const { t } = useTranslation();
  const rows = useMemo(
    () =>
      milestones
        .map((milestone, index) => ({ milestone, index, text: milestoneText(t, milestone) }))
        .filter((row): row is typeof row & { text: string } => row.text !== null)
        .reverse(),
    [milestones, t],
  );
  return (
    <View style={listStyle(side, fixedHeight)} testID="activity-milestones">
      <Text style={styles.listTitle}>{t("message.backgroundWork.activity.milestones")}</Text>
      {rows.length === 0 ? (
        <Text style={styles.listEmpty}>{t("message.backgroundWork.activity.noMilestones")}</Text>
      ) : (
        <ScrollView style={styles.listScroll} contentContainerStyle={styles.listContent}>
          {rows.map(({ milestone, index, text }) => (
            <View key={`${index}-${milestone.at}`} style={styles.listRow}>
              <View style={styles.listDot(isMilestoneProblem(milestone))} />
              <Text style={styles.listText} selectable testID="activity-milestone">
                <Text style={styles.listTime}>{milestoneTime(milestone.at)}</Text>
                {" · "}
                {text}
              </Text>
            </View>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  section: { gap: theme.spacing[2] },
  sectionFill: { flex: 1, minHeight: 0, gap: theme.spacing[2] },
  header: { flexDirection: "row", alignItems: "center", minHeight: 28 },
  progressRow: { flexDirection: "row", alignItems: "center", gap: theme.spacing[3], height: 18 },
  progressTrack: {
    flex: 1,
    height: 6,
    borderRadius: 3,
    overflow: "hidden",
    backgroundColor: theme.colors.surface3,
  },
  progressFill: { height: 6, borderRadius: 3, backgroundColor: theme.colors.accent },
  progressLabel: {
    fontSize: theme.fontSize.xs,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
    fontVariant: ["tabular-nums"],
  },
  latest: { fontSize: 13, lineHeight: 18, color: theme.colors.foregroundMuted },
  bodySide: { flexDirection: "row", gap: theme.spacing[3] },
  bodyStacked: { gap: theme.spacing[3] },
  bodyFill: { flex: 1, minHeight: MIN_CANVAS_HEIGHT },
  tree: { flex: 1, minWidth: 0, minHeight: 0, position: "relative" },
  treeStacked: { height: STACKED_CANVAS_HEIGHT, position: "relative" },
  empty: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: theme.spacing[4],
    borderRadius: theme.borderRadius.xl,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface2,
  },
  emptyText: { fontSize: 13, color: theme.colors.foregroundMuted, textAlign: "center" },
  detail: {
    position: "absolute",
    left: theme.spacing[2],
    right: theme.spacing[2],
    bottom: theme.spacing[2] + 24,
    gap: theme.spacing[2],
    padding: theme.spacing[3],
    borderRadius: theme.borderRadius.xl,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
    ...theme.shadow.md,
  },
  detailHead: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  detailName: {
    flex: 1,
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  detailClose: {
    width: 28,
    height: 28,
    borderRadius: theme.borderRadius.md,
    alignItems: "center",
    justifyContent: "center",
  },
  detailMeta: {
    fontSize: theme.fontSize.xs,
    color: theme.colors.foregroundMuted,
    fontVariant: ["tabular-nums"],
  },
  listSide: { width: SIDE_LIST_WIDTH, gap: theme.spacing[2], minHeight: 0 },
  listStacked: { gap: theme.spacing[2] },
  listStackedFixed: { gap: theme.spacing[2], maxHeight: 120 },
  listTitle: {
    fontSize: theme.fontSize.xs,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foregroundMuted,
  },
  listEmpty: { fontSize: 13, color: theme.colors.foregroundMuted },
  listScroll: { flexGrow: 0, minHeight: 0 },
  listContent: { gap: theme.spacing[2] },
  listRow: { flexDirection: "row", alignItems: "flex-start", gap: theme.spacing[2] },
  listDot: (problem: boolean) => ({
    width: 6,
    height: 6,
    marginTop: 6,
    borderRadius: 3,
    backgroundColor: problem ? theme.colors.statusDanger : theme.colors.accent,
  }),
  listText: { flex: 1, fontSize: 13, lineHeight: 18, color: theme.colors.foreground },
  listTime: { color: theme.colors.foregroundMuted, fontVariant: ["tabular-nums"] },
}));
