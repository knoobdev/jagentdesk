import { useCallback } from "react";
import { ScrollView, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import {
  Bell,
  Bug,
  LayoutDashboard,
  LineChart,
  ScrollText,
  Server,
  Waypoints,
  type LucideIcon,
} from "lucide-react-native";
import { GumloopRow, type Theme } from "../../../../packages/app/src/plugins/builtin/host-api";
import { ConnectionPicker, TimeRangePicker } from "./controls";
import { useActiveConnection, useSignoz } from "./data";
import { SIGNOZ_SECTIONS, type SignozSection } from "./model";
import { useCockpitActions, useCockpitView } from "./store";

export const SECTION_ICONS: Record<SignozSection, LucideIcon> = {
  services: Server,
  traces: Waypoints,
  logs: ScrollText,
  metrics: LineChart,
  dashboards: LayoutDashboard,
  alerts: Bell,
  exceptions: Bug,
};

function SectionRow({
  section,
  selected,
  onOpen,
  count,
}: {
  section: SignozSection;
  selected: boolean;
  onOpen: (section: SignozSection) => void;
  count?: number | null;
}) {
  const { t } = useTranslation();
  const open = useCallback(() => onOpen(section), [onOpen, section]);
  return (
    <GumloopRow
      icon={SECTION_ICONS[section]}
      label={t(`signozCockpit.sections.${section}`)}
      selected={selected}
      onPress={open}
      testID={`signoz-section-${section}`}
    >
      {count ? <Text style={styles.count}>{count}</Text> : null}
    </GumloopRow>
  );
}

/** Firing alerts beside "Alerts", read only while a connection is usable. */
function useFiringCount(serverId: string, connectionId: string | null): number | null {
  const load = useSignoz(
    serverId,
    "signoz.alerts.list.request",
    connectionId ? { connectionId } : null,
  );
  return load.data ? load.data.alerts.filter((alert) => alert.state === "firing").length : null;
}

/**
 * The SigNoz cockpit's own left column (spec 43.3, 38 §4.3): connection, the seven sections,
 * and the time range. On phones it is the drawer's drill-in.
 */
export function SignozCockpitPanel({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const view = useCockpitView(serverId);
  const { openSection } = useCockpitActions(serverId);
  const { connections, connection } = useActiveConnection(serverId);
  const firing = useFiringCount(
    serverId,
    connection && connection.status === "connected" ? connection.id : null,
  );
  return (
    <ScrollView contentContainerStyle={styles.content} testID="signoz-panel">
      {connection ? (
        <View style={styles.block}>
          <Text style={styles.heading}>{t("signozCockpit.connection")}</Text>
          <ConnectionPicker serverId={serverId} connections={connections} connection={connection} />
        </View>
      ) : null}
      <View style={styles.rows}>
        {SIGNOZ_SECTIONS.map((section) => (
          <SectionRow
            key={section}
            section={section}
            selected={view.section === section}
            onOpen={openSection}
            count={section === "alerts" ? firing : null}
          />
        ))}
      </View>
      <View style={styles.block}>
        <Text style={styles.heading}>{t("signozCockpit.range.label")}</Text>
        <TimeRangePicker serverId={serverId} fullWidth />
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
