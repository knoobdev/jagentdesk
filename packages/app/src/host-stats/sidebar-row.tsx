import { useMemo } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { ArrowDownUp, Cpu, HardDrive, MemoryStick } from "lucide-react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { useAppActivelyVisible, useAppVisible } from "@/hooks/use-app-visible";
import type { Theme } from "@/styles/theme";
import { describeHostStats, type HostStatCell, type HostStatDetail } from "./format";
import { useHostStatsSample } from "./use-host-stats";

const muted = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

const ICONS = {
  cpu: withUnistyles(Cpu),
  memory: withUnistyles(MemoryStick),
  disk: withUnistyles(HardDrive),
  network: withUnistyles(ArrowDownUp),
} satisfies Record<HostStatCell["key"], unknown>;

/**
 * The sidebar footer's machine stats row under the Usage summary (spec 38 §4.2, ADR-0066): CPU,
 * memory, disk and network of the selected host. It subscribes only while the sidebar (or phone
 * drawer) is on screen and the app is in the foreground. Render it only when
 * `useHostStatsAvailable` says so: a host without the feature has no row.
 */
export function HostStatsSidebarRow({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const active = useRetainedPanelActive();
  const appVisible = useAppVisible();
  const appActive = useAppActivelyVisible();
  const sample = useHostStatsSample(serverId, active && appVisible, appActive);
  const cells = useMemo(() => describeHostStats(sample), [sample]);
  const labels = cells.map((cell) => tooltipText(cell, t));
  return (
    <View
      style={styles.row}
      accessible
      accessibilityLabel={`${t("hostStats.title")}: ${labels.join(", ")}`}
      testID="sidebar-host-stats"
    >
      {cells.map((cell, index) => (
        <StatCell key={cell.key} cell={cell} label={labels[index]} />
      ))}
    </View>
  );
}

type Translate = ReturnType<typeof useTranslation>["t"];

function tooltipText(cell: HostStatCell, t: Translate): string {
  const detail: HostStatDetail | null = cell.detail;
  if (!detail) return t(`hostStats.pending.${cell.key}`);
  switch (detail.key) {
    case "cpu":
      return t("hostStats.cpu", { percent: detail.percent });
    case "memory":
      return t("hostStats.memory", { used: detail.used, total: detail.total });
    case "disk":
      return t("hostStats.disk", { used: detail.used, total: detail.total, volume: detail.volume });
    case "network":
      return t("hostStats.network", { rx: detail.rx, tx: detail.tx });
  }
}

function StatCell({ cell, label }: { cell: HostStatCell; label: string }) {
  const Icon = ICONS[cell.key];
  return (
    <Tooltip delayDuration={300} enabledOnMobile>
      <TooltipTrigger
        style={styles.cell}
        accessibilityLabel={label}
        testID={`sidebar-host-stats-${cell.key}`}
      >
        <Icon size={14} uniProps={muted} />
        <Text
          style={[
            styles.value,
            cell.tone === "warning" && styles.warning,
            cell.tone === "danger" && styles.danger,
          ]}
          numberOfLines={1}
        >
          {cell.text}
        </Text>
      </TooltipTrigger>
      <TooltipContent side="top" align="center" offset={8}>
        <Text style={styles.tooltip}>{label}</Text>
      </TooltipContent>
    </Tooltip>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  // Same height and leading rail as the Usage row above it.
  row: {
    height: 28,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: theme.spacing[2],
    gap: theme.spacing[2],
  },
  cell: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1.5],
    minWidth: 0,
  },
  value: {
    fontSize: 13,
    color: theme.colors.foreground,
    fontVariant: ["tabular-nums"],
  },
  warning: { color: theme.colors.statusWarning },
  danger: { color: theme.colors.statusDanger },
  tooltip: { fontSize: theme.fontSize.sm, color: theme.colors.popoverForeground },
}));
