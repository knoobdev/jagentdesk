import { useCallback } from "react";
import { ScrollView, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import {
  Activity,
  Bell,
  Bug,
  LayoutDashboard,
  Package,
  PlayCircle,
  Timer,
  type LucideIcon,
} from "lucide-react-native";
import { GumloopRow, type Theme } from "../../../../packages/app/src/plugins/builtin/host-api";
import { ConnectionPicker } from "./controls";
import { SENTRY_SECTIONS, type SentrySection } from "./model";
import { useActiveConnection, useAlertRulesFor } from "./queries";
import { useCockpitActions, useCockpitView } from "./store";

export const SECTION_ICONS: Record<SentrySection, LucideIcon> = {
  issues: Bug,
  traces: Activity,
  releases: Package,
  alerts: Bell,
  crons: Timer,
  dashboards: LayoutDashboard,
  replays: PlayCircle,
};

function SectionRow({
  section,
  selected,
  onOpen,
  count,
}: {
  section: SentrySection;
  selected: boolean;
  onOpen: (section: SentrySection) => void;
  count?: number | null;
}) {
  const { t } = useTranslation();
  const open = useCallback(() => onOpen(section), [onOpen, section]);
  return (
    <GumloopRow
      icon={SECTION_ICONS[section]}
      label={t(`sentryCockpit.sections.${section}`)}
      selected={selected}
      onPress={open}
      testID={`sentry-section-${section}`}
    >
      {count ? <Text style={styles.count}>{count}</Text> : null}
    </GumloopRow>
  );
}

/**
 * The Sentry cockpit's own left column (spec 44.3, 38 §4.3): connection and organization, then
 * the seven sections. Page filters live in the page top bar only. On phones it is the drawer's
 * drill-in.
 */
export function SentryCockpitPanel({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const view = useCockpitView(serverId);
  const { openSection } = useCockpitActions(serverId);
  const { connections, connection } = useActiveConnection(serverId);
  const usable = connection && connection.status === "connected" ? connection : null;
  const rules = useAlertRulesFor(serverId, usable?.id ?? null);
  const triggered = rules.data
    ? rules.data.monitors.filter((rule) => rule.state === "triggered").length
    : null;
  return (
    <ScrollView contentContainerStyle={styles.content} testID="sentry-panel">
      {connection ? (
        <View style={styles.block}>
          <Text style={styles.heading}>{t("sentryCockpit.connection")}</Text>
          <ConnectionPicker serverId={serverId} connections={connections} connection={connection} />
        </View>
      ) : null}
      <View style={styles.rows}>
        {SENTRY_SECTIONS.map((section) => (
          <SectionRow
            key={section}
            section={section}
            selected={view.section === section}
            onOpen={openSection}
            count={section === "alerts" ? triggered : null}
          />
        ))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  content: { paddingHorizontal: 10, paddingBottom: 16, gap: theme.spacing[4] },
  rows: { gap: 3 },
  block: { gap: theme.spacing[2], paddingHorizontal: theme.spacing[2] },
  heading: {
    fontSize: 12,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foregroundMuted,
  },
  count: {
    marginLeft: "auto",
    fontSize: 13,
    color: theme.colors.statusDanger,
    fontVariant: ["tabular-nums"],
  },
}));
