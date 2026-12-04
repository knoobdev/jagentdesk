import { useCallback } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { X } from "lucide-react-native";
import { useClusterNavStore } from "../../../packages/app/src/plugins/builtin/host-api";
import { useClusterViewStore } from "../../../packages/app/src/plugins/builtin/host-api";
import type { Theme } from "../../../packages/app/src/plugins/builtin/host-api";
import { gumloopTabStyles } from "../../../packages/app/src/plugins/builtin/host-api";

const ThemedX = withUnistyles(X);
const mutedColor = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

function Tab({
  label,
  active,
  onPress,
  onClose,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
  onClose?: () => void;
}) {
  return (
    <Pressable style={tabStyle(active)} onPress={onPress}>
      <Text style={tabLabelStyle(active)} numberOfLines={1}>
        {label}
      </Text>
      {onClose ? (
        <Pressable
          style={styles.tabClose}
          onPress={onClose}
          accessibilityLabel="Close tab"
          hitSlop={6}
        >
          <ThemedX size={12} uniProps={mutedColor} />
        </Pressable>
      ) : null}
    </Pressable>
  );
}

/** Underlined text tabs. */
function tabStyle(active: boolean) {
  return [styles.tabGumloop, active ? gumloopTabStyles.tabActive : gumloopTabStyles.tab];
}

function tabLabelStyle(active: boolean) {
  return [styles.tabLabel, active ? gumloopTabStyles.textActive : gumloopTabStyles.text];
}

/**
 * Tab strip for the cluster content area. Shown only once at least one resource
 * detail is open: the first tab returns to the resource list, the rest are open
 * detail views. Mirrors k8slens — details open as tabs, never as modal popups.
 */
export function ClusterTabBar() {
  const tabs = useClusterViewStore((s) => s.tabs);
  const activeTabId = useClusterViewStore((s) => s.activeTabId);
  const setActive = useClusterViewStore((s) => s.setActive);
  const closeTab = useClusterViewStore((s) => s.closeTab);
  const selectedKind = useClusterNavStore((s) => s.selectedKind);
  const showingHelm = useClusterNavStore((s) => s.showingHelm);

  const showList = useCallback(() => setActive(null), [setActive]);

  if (tabs.length === 0) return null;

  const listLabel = showingHelm ? "Releases" : (selectedKind ?? "Resources");

  return (
    <View style={styles.barGumloop}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.barContentGumloop}
      >
        <Tab label={listLabel} active={activeTabId === null} onPress={showList} />
        {tabs.map((tab) => (
          <TabItem
            key={tab.id}
            id={tab.id}
            label={tab.name}
            active={activeTabId === tab.id}
            setActive={setActive}
            closeTab={closeTab}
          />
        ))}
      </ScrollView>
    </View>
  );
}

function TabItem({
  id,
  label,
  active,
  setActive,
  closeTab,
}: {
  id: string;
  label: string;
  active: boolean;
  setActive: (id: string | null) => void;
  closeTab: (id: string) => void;
}) {
  const onPress = useCallback(() => setActive(id), [setActive, id]);
  const onClose = useCallback(() => closeTab(id), [closeTab, id]);
  return <Tab label={label} active={active} onPress={onPress} onClose={onClose} />;
}

const styles = StyleSheet.create((theme: Theme) => ({
  barGumloop: {
    borderBottomWidth: 1,
    borderBottomColor: theme.chrome.cardBorder,
    backgroundColor: theme.chrome.cardBackground,
  },
  barContentGumloop: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: theme.spacing[4],
    paddingHorizontal: theme.spacing[4],
    paddingTop: theme.spacing[1.5],
  },
  tabGumloop: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1.5],
    maxWidth: 200,
  },
  tabLabel: {
    flexShrink: 1,
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },
  tabClose: {
    width: 16,
    height: 16,
    alignItems: "center",
    justifyContent: "center",
  },
}));
