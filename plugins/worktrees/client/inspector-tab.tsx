import { useCallback } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import {
  openHostRoute,
  type Href,
  type Theme,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { DeleteWorktreeSheet, useWorktreeActions } from "./delete-sheet";
import { WorktreeRow } from "./row";
import { useWorktrees, useWorktreesView } from "./use-worktrees";

/** Inspector → Worktrees (spec 03 §18): what this agent and its child agents created. */
export function WorktreesInspectorTab({
  serverId,
  agentId,
}: {
  serverId: string;
  agentId: string;
}) {
  const { t } = useTranslation();
  const list = useWorktrees(serverId, { agentId });
  const { actions, deleting, closeDelete } = useWorktreeActions(serverId);
  const filterByAgent = useWorktreesView((state) => state.filterByAgent);
  const selectProject = useWorktreesView((state) => state.selectProject);
  const openPage = useCallback(() => {
    filterByAgent(serverId, agentId);
    selectProject(serverId, null);
    openHostRoute(`/h/${encodeURIComponent(serverId)}/worktrees` as Href);
  }, [agentId, filterByAgent, selectProject, serverId]);
  const worktrees = list.status === "ready" ? list.worktrees : [];
  return (
    <ScrollView contentContainerStyle={styles.content} testID="worktrees-inspector">
      <View style={styles.heading}>
        <Text style={styles.title}>{t("worktrees.title")}</Text>
        <Pressable onPress={openPage} accessibilityRole="link" testID="worktrees-open-page">
          <Text style={styles.link}>{t("worktrees.inspector.openPage")}</Text>
        </Pressable>
      </View>
      {list.status === "error" ? <Text style={styles.empty}>{list.error}</Text> : null}
      {list.status === "ready" && worktrees.length === 0 ? (
        <Text style={styles.empty}>{t("worktrees.inspector.none")}</Text>
      ) : null}
      {worktrees.map((entry) => (
        <WorktreeRow key={entry.path} serverId={serverId} entry={entry} compact actions={actions} />
      ))}
      {deleting ? (
        <DeleteWorktreeSheet serverId={serverId} entry={deleting} onClose={closeDelete} />
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  content: { padding: theme.spacing[4], gap: 0 },
  heading: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: theme.spacing[2],
    marginBottom: theme.spacing[2],
  },
  title: { fontSize: 18, fontWeight: "500", color: theme.colors.foreground },
  link: { fontSize: 13, color: theme.colors.foreground, textDecorationLine: "underline" },
  empty: { fontSize: 14, color: theme.colors.foregroundMuted, paddingVertical: theme.spacing[3] },
}));
