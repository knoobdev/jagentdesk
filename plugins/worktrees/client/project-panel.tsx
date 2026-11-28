import { useCallback } from "react";
import { ScrollView, Text } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { FolderGit2, Layers } from "lucide-react-native";
import type { WorktreeProjectSummary } from "@jagentdesk/protocol/worktrees";
import { GumloopRow, type Theme } from "../../../packages/app/src/plugins/builtin/host-api";
import { projectKey } from "./model";
import { useWorktrees, useWorktreesView } from "./use-worktrees";

function ProjectRow({
  serverId,
  project,
  selected,
}: {
  serverId: string;
  project: WorktreeProjectSummary;
  selected: boolean;
}) {
  const select = useWorktreesView((state) => state.selectProject);
  const key = projectKey(project);
  const onPress = useCallback(() => select(serverId, key), [key, select, serverId]);
  return (
    <GumloopRow
      icon={FolderGit2}
      label={project.name}
      selected={selected}
      onPress={onPress}
      testID={`worktrees-project-${project.name}`}
    >
      <Text style={styles.count}>{project.count}</Text>
    </GumloopRow>
  );
}

/** The Worktrees page's own left column: "All projects", then each project with its count. */
export function WorktreesProjectPanel({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const list = useWorktrees(serverId, {});
  const selected = useWorktreesView((state) => state.projects[serverId] ?? null);
  const select = useWorktreesView((state) => state.selectProject);
  const selectAll = useCallback(() => select(serverId, null), [select, serverId]);
  const projects = list.status === "ready" ? list.projects : [];
  const total = projects.reduce((sum, project) => sum + project.count, 0);
  return (
    <ScrollView contentContainerStyle={styles.content} testID="worktrees-project-panel">
      <GumloopRow
        icon={Layers}
        label={t("worktrees.allProjects")}
        selected={selected === null}
        onPress={selectAll}
        testID="worktrees-project-all"
      >
        <Text style={styles.count}>{total}</Text>
      </GumloopRow>
      {projects.map((project) => (
        <ProjectRow
          key={projectKey(project)}
          serverId={serverId}
          project={project}
          selected={selected === projectKey(project)}
        />
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  content: { paddingHorizontal: 10, paddingBottom: 16, gap: 3 },
  count: {
    marginLeft: "auto",
    fontSize: 13,
    color: theme.colors.foregroundMuted,
    fontVariant: ["tabular-nums"],
  },
}));
