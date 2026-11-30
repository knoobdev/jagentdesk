import { useCallback, useMemo } from "react";
import { ScrollView, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { Folder, FolderGit2, GitBranch, Layers } from "lucide-react-native";
import type { WorktreeProjectSummary, WorktreeRepoSummary } from "@jagentdesk/protocol/worktrees";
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
      icon={project.repos ? Folder : FolderGit2}
      label={project.name}
      selected={selected}
      onPress={onPress}
      testID={`worktrees-project-${project.name}`}
    >
      <Text style={styles.count}>{project.count}</Text>
    </GumloopRow>
  );
}

/** A repository inside a non-git project folder (spec 03 §18: project → repo). */
function RepoRow({
  serverId,
  projectKey: project,
  repo,
  selected,
}: {
  serverId: string;
  projectKey: string;
  repo: WorktreeRepoSummary;
  selected: boolean;
}) {
  const select = useWorktreesView((state) => state.selectProject);
  const onPress = useCallback(
    () => select(serverId, project, repo.repoRoot),
    [project, repo.repoRoot, select, serverId],
  );
  const indent = useMemo(() => <View style={styles.indent} />, []);
  return (
    <GumloopRow
      icon={GitBranch}
      label={repo.name}
      selected={selected}
      onPress={onPress}
      leading={indent}
      testID={`worktrees-repo-${repo.name}`}
    >
      <Text style={styles.count}>{repo.count}</Text>
    </GumloopRow>
  );
}

/** The Worktrees page's own left column: "All projects", then each project with its count. */
export function WorktreesProjectPanel({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const list = useWorktrees(serverId, {});
  const selected = useWorktreesView((state) => state.projects[serverId] ?? null);
  const selectedRepo = useWorktreesView((state) => state.repos[serverId] ?? null);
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
      {projects.map((project) => {
        const key = projectKey(project);
        return (
          <View key={key} style={styles.group}>
            <ProjectRow
              serverId={serverId}
              project={project}
              selected={selected === key && selectedRepo === null}
            />
            {project.repos?.map((repo) => (
              <RepoRow
                key={repo.repoRoot}
                serverId={serverId}
                projectKey={key}
                repo={repo}
                selected={selected === key && selectedRepo === repo.repoRoot}
              />
            ))}
          </View>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  content: { paddingHorizontal: 10, paddingBottom: 16, gap: 3 },
  group: { gap: 3 },
  // The repository icon sits under the project label (x = 44).
  indent: { width: 16 },
  count: {
    marginLeft: "auto",
    fontSize: 13,
    color: theme.colors.foregroundMuted,
    fontVariant: ["tabular-nums"],
  },
}));
