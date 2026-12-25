import { useMemo, type ReactElement } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { Button } from "@/components/ui/button";
import { useHosts } from "@/runtime/host-runtime";
import { summarizeHostFilter, useSidebarViewStore } from "@/stores/sidebar-view-store";

/**
 * The line under "Projects" while the host filter hides a host (spec 39.3.1): how many hosts the
 * list shows, and a way back to all of them. Without it a filter set long ago reads as projects
 * that vanished.
 */
export function SidebarHostFilterNotice(): ReactElement | null {
  const { t } = useTranslation();
  const hosts = useHosts();
  const hostFilters = useSidebarViewStore((state) => state.hostFilters);
  const clearHostFilters = useSidebarViewStore((state) => state.clearHostFilters);
  const summary = useMemo(
    () =>
      summarizeHostFilter(
        hostFilters,
        hosts.map((host) => host.serverId),
      ),
    [hostFilters, hosts],
  );
  if (!summary) return null;
  return (
    <View style={styles.row} testID="sidebar-host-filter-notice">
      <Text style={styles.text} numberOfLines={1}>
        {t("connectedHosts.views.showingHosts", summary)}
      </Text>
      <Button
        variant="ghost"
        size="sm"
        onPress={clearHostFilters}
        testID="sidebar-host-filter-show-all"
      >
        {t("connectedHosts.views.showAll")}
      </Button>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingLeft: 10,
    minHeight: 32,
  },
  text: {
    flex: 1,
    fontSize: theme.fontSize.xs,
    color: theme.colors.foregroundMuted,
  },
}));
