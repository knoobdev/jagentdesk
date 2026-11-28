import { memo, useCallback, useMemo, type ReactElement } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { SvgXml } from "react-native-svg";
import { Check, Cog, Pause, SquareTerminal, X } from "lucide-react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { mutedIconColorMapping } from "@/components/ui/icon-color";
import type { Theme } from "@/styles/theme";
import { hexColorWithAlpha } from "@/utils/color";
import type { MoreCardLayout, ProcessCardLayout, ProcessStatus } from "./layout";
import { PROCESS_ICON_SVGS } from "./process-icon-svgs";
import { processIconKind, statusChipLabel, usageLine } from "./present";

const ThemedTerminal = withUnistyles(SquareTerminal, mutedIconColorMapping);
const ThemedCog = withUnistyles(Cog, mutedIconColorMapping);
const ThemedCheck = withUnistyles(Check, (theme: Theme) => ({ color: theme.colors.statusSuccess }));
const ThemedX = withUnistyles(X, (theme: Theme) => ({ color: theme.colors.statusDanger }));
const ThemedPause = withUnistyles(Pause, mutedIconColorMapping);
const ThemedSpinner = withUnistyles(ActivityIndicator, (theme: Theme) => ({
  color: theme.colors.accent,
}));

const ICON_BOX = 28;
const ICON = 20;

/** Running, Done ✓, Waiting, Failed exit N (spec 04 §27c). */
export function StatusChip({
  status,
  exitCode,
}: {
  status: ProcessStatus;
  exitCode: number | null;
}): ReactElement {
  const { t } = useTranslation();
  return (
    <View style={styles.chip(status)} testID={`activity-chip-${status}`}>
      {status === "running" ? (
        <View style={styles.spinner}>
          <ThemedSpinner size="small" />
        </View>
      ) : null}
      {status === "done" ? <ThemedCheck size={12} strokeWidth={2.5} /> : null}
      {status === "failed" ? <ThemedX size={12} strokeWidth={2.5} /> : null}
      {status === "waiting" ? <ThemedPause size={11} /> : null}
      <Text style={styles.chipText(status)} numberOfLines={1}>
        {statusChipLabel(t, status, exitCode)}
      </Text>
    </View>
  );
}

function ProcessIcon({ name, executable }: { name: string; executable: string }): ReactElement {
  const kind = processIconKind({ name, executable });
  let icon: ReactElement;
  if (kind === "shell") icon = <ThemedTerminal size={ICON - 2} />;
  else if (kind === "other") icon = <ThemedCog size={ICON - 2} />;
  else icon = <SvgXml xml={PROCESS_ICON_SVGS[kind]} width={ICON} height={ICON} />;
  return (
    <View style={styles.iconBox} testID={`activity-icon-${kind}`}>
      {icon}
    </View>
  );
}

/**
 * One process (spec 04 §27c "Thẻ"): icon, name and status chip; the masked command on two
 * lines; CPU · memory · run time. The root is wider and carries the progress bar.
 */
export const ProcessCard = memo(function ProcessCard({
  card,
  now,
  progress,
  selected,
  onSelect,
}: {
  card: ProcessCardLayout;
  now: number;
  /** 0–1 on the root when the output shows a clear N/M or %. */
  progress: number | null;
  selected: boolean;
  onSelect: (pid: number) => void;
}): ReactElement {
  const { t } = useTranslation();
  const { process, status } = card;
  const press = useCallback(() => onSelect(process.pid), [onSelect, process.pid]);
  const position = useMemo(
    () => ({ left: card.x, top: card.y, width: card.width, height: card.height }),
    [card.x, card.y, card.width, card.height],
  );
  const exited = process.state !== "running";
  return (
    <Pressable
      onPress={press}
      accessibilityRole="button"
      accessibilityLabel={`${process.name} · ${statusChipLabel(t, status, process.exitCode)}`}
      style={[styles.card(status), selected && styles.cardSelected, position]}
      testID={`activity-card-${process.pid}`}
    >
      <View style={exited && status !== "failed" ? styles.exitedBody : styles.body}>
        <View style={styles.headRow}>
          <ProcessIcon name={process.name} executable={process.executable} />
          <Text style={styles.name} numberOfLines={1}>
            {process.name}
          </Text>
          <StatusChip status={status} exitCode={process.exitCode} />
        </View>
        <Text style={styles.command} numberOfLines={2}>
          {process.command}
        </Text>
        <Text style={styles.usage} numberOfLines={1}>
          {usageLine(t, process, now)}
        </Text>
        {card.isRoot && progress !== null ? (
          <View style={styles.progressTrack} testID="activity-root-progress">
            <View style={[styles.progressFill, { width: `${Math.round(progress * 100)}%` }]} />
          </View>
        ) : null}
      </View>
    </Pressable>
  );
});

/** "+N more" under a parent with more than six children; opens them all. */
export const MoreCard = memo(function MoreCard({
  card,
  onExpand,
}: {
  card: MoreCardLayout;
  onExpand: (parentPid: number) => void;
}): ReactElement {
  const { t } = useTranslation();
  const press = useCallback(() => onExpand(card.parentPid), [card.parentPid, onExpand]);
  return (
    <Pressable
      onPress={press}
      accessibilityRole="button"
      style={[styles.more, { left: card.x, top: card.y, width: card.width, height: card.height }]}
      testID={`activity-more-${card.parentPid}`}
    >
      <Text style={styles.moreText}>
        {t("message.backgroundWork.activity.more", { count: card.hidden })}
      </Text>
    </Pressable>
  );
});

const styles = StyleSheet.create((theme) => {
  const dark = theme.colorScheme === "dark";
  const cardSurface = dark ? theme.colors.surface2 : theme.colors.surface1;
  const cardBorder: Record<ProcessStatus, string> = {
    running: theme.colors.accent,
    failed: hexColorWithAlpha(theme.colors.statusDanger, 0.6),
    done: theme.colors.border,
    waiting: theme.colors.border,
  };
  const statusColor: Record<ProcessStatus, string> = {
    running: theme.colors.accent,
    done: theme.colors.statusSuccess,
    failed: theme.colors.statusDanger,
    waiting: theme.colors.foregroundMuted,
  };
  return {
    card: (status: ProcessStatus) => ({
      position: "absolute",
      borderRadius: theme.borderRadius.xl,
      borderWidth: 1,
      borderColor: cardBorder[status],
      backgroundColor: cardSurface,
      padding: theme.spacing[3],
      // Spec 04 §27c: a running card glows with the accent at 8 %, radius 24.
      ...(status === "running"
        ? {
            shadowColor: hexColorWithAlpha(theme.colors.accent, 0.08),
            shadowOffset: { width: 0, height: 0 },
            shadowOpacity: 1,
            shadowRadius: 24,
          }
        : {}),
    }),
    cardSelected: {
      borderColor: theme.colors.foreground,
    },
    body: { flex: 1, gap: theme.spacing[2] },
    exitedBody: { flex: 1, gap: theme.spacing[2], opacity: 0.62 },
    headRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: theme.spacing[2],
      height: ICON_BOX,
    },
    iconBox: {
      width: ICON_BOX,
      height: ICON_BOX,
      borderRadius: theme.borderRadius.lg,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: dark ? theme.colors.surface3 : theme.colors.surface0,
      borderWidth: 1,
      borderColor: theme.colors.border,
    },
    name: {
      flex: 1,
      minWidth: 0,
      fontSize: theme.fontSize.sm,
      fontWeight: theme.fontWeight.medium,
      color: theme.colors.foreground,
    },
    chip: (status: ProcessStatus) => ({
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      height: 22,
      paddingHorizontal: theme.spacing[2],
      borderRadius: theme.borderRadius.md,
      backgroundColor:
        status === "waiting"
          ? theme.colors.surface3
          : hexColorWithAlpha(statusColor[status], dark ? 0.2 : 0.12),
    }),
    chipText: (status: ProcessStatus) => ({
      fontSize: theme.fontSize.xs,
      fontWeight: theme.fontWeight.medium,
      color: statusColor[status],
    }),
    spinner: {
      width: 12,
      height: 12,
      alignItems: "center",
      justifyContent: "center",
      transform: [{ scale: 0.55 }],
    },
    command: {
      fontSize: 13,
      lineHeight: 18,
      height: 36,
      color: theme.colors.foregroundMuted,
    },
    usage: {
      fontSize: theme.fontSize.xs,
      lineHeight: 16,
      color: theme.colors.foregroundMuted,
      fontVariant: ["tabular-nums"],
    },
    progressTrack: {
      height: 6,
      borderRadius: 3,
      overflow: "hidden",
      backgroundColor: theme.colors.surface3,
    },
    progressFill: {
      height: 6,
      borderRadius: 3,
      backgroundColor: theme.colors.accent,
    },
    more: {
      position: "absolute",
      borderRadius: theme.borderRadius.xl,
      borderWidth: 1,
      borderStyle: "dashed",
      borderColor: theme.colors.border,
      backgroundColor: cardSurface,
      alignItems: "center",
      justifyContent: "center",
    },
    moreText: {
      fontSize: theme.fontSize.xs,
      fontWeight: theme.fontWeight.medium,
      color: theme.colors.foregroundMuted,
    },
  };
});
