import type { ReactElement } from "react";
import { ScrollView, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { ProgressView } from "@/progress/progress-view";
import { OutputSourceTabs } from "./sources-view";
import type { OutputTab } from "./sources";

/**
 * ADR-0073 §5: a waiting task's Progress tab — what its loop waits for, how often it checks and
 * how many checks so far, then the agent's progress board.
 */
export function BackgroundWorkProgressTab({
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
  return (
    <View
      style={height === undefined ? styles.sectionFill : styles.section}
      testID="background-work-progress"
    >
      <View style={styles.header}>
        <OutputSourceTabs tabs={tabs} selected={selectedTab} onSelect={onSelectTab} />
      </View>
      <ScrollView style={height === undefined ? styles.bodyFill : styles.bodyFixed(height)}>
        <ProgressView serverId={serverId} agentId={agentId} waitItemId={itemId} scroll={false} />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  section: { gap: theme.spacing[2] },
  sectionFill: { flex: 1, minHeight: 0, gap: theme.spacing[2] },
  header: { flexDirection: "row", alignItems: "center", minHeight: 28 },
  bodyFill: { flex: 1, minHeight: 0 },
  bodyFixed: (height: number) => ({ height }),
}));
