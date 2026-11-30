import { useCallback, useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { ChevronDown, GitFork, RefreshCw, Sparkles, X } from "lucide-react-native";
import type { WorktreeEntry, WorktreeProjectSummary } from "@jagentdesk/protocol/worktrees";
import {
  Alert,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  PageHeader,
  SegmentedControl,
  useGumloopPageGutterStyle,
  useHostRuntimeClient,
  useHostRuntimeIsConnected,
  useIsCompactFormFactor,
  useSessionStore,
  useToast,
  type SegmentedControlOption,
  type Theme,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { DeleteWorktreeSheet, useWorktreeActions } from "./delete-sheet";
import {
  folderName,
  formatBytes,
  groupByRepo,
  inScope,
  isCleanupCandidate,
  projectKey,
  matchesFilter,
  sortWorktrees,
  totalBytes,
} from "./model";
import { WORKTREE_COLUMNS, WorktreeRow } from "./row";
import {
  useWorktrees,
  useWorktreesView,
  type WorktreeFilter,
  type WorktreeSort,
} from "./use-worktrees";

const NO_PROJECTS: WorktreeProjectSummary[] = [];
const NO_WORKTREES: WorktreeEntry[] = [];

function ProjectPickerItem({
  serverId,
  projectId,
  repoRoot = null,
  label,
}: {
  serverId: string;
  projectId: string | null;
  repoRoot?: string | null;
  label: string;
}) {
  const selectProject = useWorktreesView((state) => state.selectProject);
  const select = useCallback(
    () => selectProject(serverId, projectId, repoRoot),
    [projectId, repoRoot, selectProject, serverId],
  );
  const testID = repoRoot
    ? `worktrees-picker-repo-${folderName(repoRoot)}`
    : `worktrees-picker-${projectId ?? "all"}`;
  return (
    <DropdownMenuItem onSelect={select} testID={testID}>
      {label}
    </DropdownMenuItem>
  );
}

/** A repository's heading inside a non-git project folder (spec 03 §18). */
function SectionHeader({ title, count }: { title: string; count: number }) {
  return (
    <View style={styles.sectionHeader} testID={`worktrees-section-${title}`}>
      <Text style={styles.sectionTitle} numberOfLines={1}>
        {title}
      </Text>
      <Text style={styles.sectionCount}>{count}</Text>
    </View>
  );
}

/** Worktrees (spec 03 §18): every worktree of the host's projects, with status and size. */
export function WorktreesScreen({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const compact = useIsCompactFormFactor();
  const gutter = useGumloopPageGutterStyle();
  const connected = useHostRuntimeIsConnected(serverId);
  const client = useHostRuntimeClient(serverId);
  const toast = useToast();
  const selectedProject = useWorktreesView((state) => state.projects[serverId] ?? null);
  const selectedRepo = useWorktreesView((state) => state.repos[serverId] ?? null);
  const agentId = useWorktreesView((state) => state.agents[serverId] ?? null);
  const filterByAgent = useWorktreesView((state) => state.filterByAgent);
  const [filter, setFilter] = useState<WorktreeFilter>("all");
  const [sort, setSort] = useState<WorktreeSort>("size");
  const list = useWorktrees(serverId, { agentId });
  const { actions, deleting, closeDelete, cleanupIdle } = useWorktreeActions(serverId);
  const agentTitle = useSessionStore((state) => {
    if (!agentId) return null;
    const session = state.sessions[serverId];
    const agent = session?.agents.get(agentId) ?? session?.agentDetails.get(agentId);
    return agent?.title?.trim() || null;
  });

  const all = list.status === "ready" ? list.worktrees : NO_WORKTREES;
  const projects = list.status === "ready" ? list.projects : NO_PROJECTS;
  const inProject = useMemo(
    () =>
      all.filter((entry) => inScope(entry, { project: selectedProject, repoRoot: selectedRepo })),
    [all, selectedProject, selectedRepo],
  );
  const shown = useMemo(
    () =>
      sortWorktrees(
        inProject.filter((entry) => matchesFilter(entry, filter)),
        sort,
      ),
    [filter, inProject, sort],
  );
  // Spec 03 §18: a project folder's rows are grouped by repository.
  const sections = useMemo(
    () =>
      selectedRepo ? null : groupByRepo(shown, projects, { withProject: selectedProject === null }),
    [projects, selectedProject, selectedRepo, shown],
  );
  const cleanupCount = inProject.filter(isCleanupCandidate).length;
  const selectedSummary = projects.find((project) => projectKey(project) === selectedProject);
  let projectName = selectedSummary?.name ?? t("worktrees.allProjects");
  if (selectedSummary && selectedRepo) projectName += ` / ${folderName(selectedRepo)}`;

  const refresh = useCallback(() => {
    client
      ?.refreshWorktreeSizes(selectedProject ? { paths: inProject.map((entry) => entry.path) } : {})
      .then(() => list.reload())
      .catch((error: unknown) =>
        toast.error(error instanceof Error ? error.message : String(error)),
      );
  }, [client, inProject, list, selectedProject, toast]);
  const cleanup = useCallback(() => {
    const project = projects.find((entry) => projectKey(entry) === selectedProject);
    cleanupIdle(cleanupCount, { projectId: project?.projectId ?? null, repoRoot: selectedRepo });
  }, [cleanupCount, cleanupIdle, projects, selectedProject, selectedRepo]);
  const clearAgent = useCallback(() => filterByAgent(serverId, null), [filterByAgent, serverId]);

  const filterOptions = useMemo<SegmentedControlOption<WorktreeFilter>[]>(
    () => [
      { value: "all", label: t("worktrees.filters.all"), testID: "worktrees-filter-all" },
      { value: "in_use", label: t("worktrees.filters.inUse"), testID: "worktrees-filter-in-use" },
      { value: "idle", label: t("worktrees.filters.idle"), testID: "worktrees-filter-idle" },
      {
        value: "attention",
        label: t("worktrees.filters.attention"),
        testID: "worktrees-filter-attention",
      },
    ],
    [t],
  );
  const sortOptions = useMemo<SegmentedControlOption<WorktreeSort>[]>(
    () => [
      { value: "size", label: t("worktrees.sort.size") },
      { value: "last_used", label: t("worktrees.sort.lastUsed") },
    ],
    [t],
  );
  const headerActions = useMemo(
    () => (
      <>
        <Button
          size="sm"
          variant="secondary"
          leftIcon={RefreshCw}
          onPress={refresh}
          disabled={!connected}
          testID="worktrees-refresh-sizes"
        >
          {t("worktrees.refreshSizes")}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          leftIcon={Sparkles}
          onPress={cleanup}
          disabled={!connected || cleanupCount === 0}
          testID="worktrees-cleanup-idle"
        >
          {t("worktrees.cleanup", { count: cleanupCount })}
        </Button>
      </>
    ),
    [cleanup, cleanupCount, connected, refresh, t],
  );
  const tabs = useMemo(
    () => (
      <View style={styles.tabs}>
        {compact ? (
          <DropdownMenu>
            <DropdownMenuTrigger style={styles.projectPicker} testID="worktrees-project-picker">
              <Text style={styles.projectPickerText} numberOfLines={1}>
                {projectName}
              </Text>
              <ThemedChevron size={14} uniProps={mutedColor} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" width={280}>
              <ProjectPickerItem
                serverId={serverId}
                projectId={null}
                label={`${t("worktrees.allProjects")} · ${all.length}`}
              />
              {projects.flatMap((project) => [
                <ProjectPickerItem
                  key={projectKey(project)}
                  serverId={serverId}
                  projectId={projectKey(project)}
                  label={`${project.name} · ${project.count}`}
                />,
                ...(project.repos ?? []).map((repo) => (
                  <ProjectPickerItem
                    key={`${projectKey(project)}:${repo.repoRoot}`}
                    serverId={serverId}
                    projectId={projectKey(project)}
                    repoRoot={repo.repoRoot}
                    label={`${project.name} / ${repo.name} · ${repo.count}`}
                  />
                )),
              ])}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        <SegmentedControl
          options={filterOptions}
          value={filter}
          onValueChange={setFilter}
          size={compact ? "sm" : "md"}
          testID="worktrees-filter"
        />
        <View style={styles.sort}>
          <Text style={styles.sortLabel}>{t("worktrees.sort.label")}</Text>
          <SegmentedControl
            options={sortOptions}
            value={sort}
            onValueChange={setSort}
            size="sm"
            testID="worktrees-sort"
          />
        </View>
      </View>
    ),
    [
      all.length,
      compact,
      filter,
      filterOptions,
      projectName,
      projects,
      serverId,
      sort,
      sortOptions,
      t,
    ],
  );

  return (
    <View style={styles.root} testID="worktrees-screen">
      <PageHeader
        icon={GitFork}
        title={t("worktrees.title")}
        description={t("worktrees.description")}
        actions={headerActions}
        tabs={tabs}
      />
      <ScrollView contentContainerStyle={[styles.content, gutter]}>
        {connected ? null : <Alert variant="warning" title={t("worktrees.offline")} />}
        <View style={styles.summaryRow}>
          <Text style={styles.summary} testID="worktrees-summary">
            {t("worktrees.summary", {
              count: inProject.length,
              size: formatBytes(totalBytes(inProject)),
            })}
          </Text>
          {agentId ? (
            <Pressable
              style={styles.agentChip}
              onPress={clearAgent}
              accessibilityRole="button"
              accessibilityLabel={t("worktrees.clearAgentFilter")}
              testID="worktrees-agent-filter"
            >
              <Text style={styles.agentChipText} numberOfLines={1}>
                {t("worktrees.agentFilter", { agent: agentTitle ?? agentId })}
              </Text>
              <ThemedX size={14} uniProps={mutedColor} />
            </Pressable>
          ) : null}
        </View>
        {list.status === "error" ? <Alert variant="error" title={list.error} /> : null}
        {compact || shown.length === 0 ? null : (
          <View style={styles.headerRow}>
            <Text style={[styles.columnHeader, styles.flexColumn]}>
              {t("worktrees.columns.worktree")}
            </Text>
            <Text style={[styles.columnHeader, styles.branchColumn]}>
              {t("worktrees.columns.branch")}
            </Text>
            <Text style={[styles.columnHeader, styles.createdByColumn]}>
              {t("worktrees.columns.createdBy")}
            </Text>
            <Text style={[styles.columnHeader, styles.statusColumn]}>
              {t("worktrees.columns.status")}
            </Text>
            <Text style={[styles.columnHeader, styles.sizeColumn]}>
              {t("worktrees.columns.size")}
            </Text>
            <Text style={[styles.columnHeader, styles.lastUsedColumn]}>
              {t("worktrees.columns.lastUsed")}
            </Text>
            <View style={styles.actionsColumn} />
          </View>
        )}
        {sections
          ? sections.map((section) => (
              <View key={section.key}>
                <SectionHeader title={section.title} count={section.entries.length} />
                {section.entries.map((entry) => (
                  <WorktreeRow
                    key={entry.path}
                    serverId={serverId}
                    entry={entry}
                    compact={compact}
                    actions={actions}
                  />
                ))}
              </View>
            ))
          : shown.map((entry) => (
              <WorktreeRow
                key={entry.path}
                serverId={serverId}
                entry={entry}
                compact={compact}
                actions={actions}
              />
            ))}
        {list.status === "ready" && shown.length === 0 ? (
          <Text style={styles.empty} testID="worktrees-empty">
            {inProject.length === 0 ? t("worktrees.empty") : t("worktrees.emptyFilter")}
          </Text>
        ) : null}
      </ScrollView>
      {deleting ? (
        <DeleteWorktreeSheet serverId={serverId} entry={deleting} onClose={closeDelete} />
      ) : null}
    </View>
  );
}

const ThemedChevron = withUnistyles(ChevronDown);
const ThemedX = withUnistyles(X);
const mutedColor = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

const styles = StyleSheet.create((theme: Theme) => ({
  root: { flex: 1, backgroundColor: theme.colors.surface0 },
  content: {
    paddingTop: theme.spacing[4],
    paddingBottom: theme.spacing[8],
    paddingHorizontal: theme.spacing[4],
  },
  tabs: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: theme.spacing[3] },
  sort: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  sortLabel: { fontSize: 13, color: theme.colors.foregroundMuted },
  projectPicker: {
    height: 32,
    maxWidth: 200,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  projectPickerText: {
    fontSize: 14,
    fontWeight: "500",
    color: theme.colors.foreground,
    flexShrink: 1,
  },
  summaryRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: theme.spacing[3],
    marginBottom: theme.spacing[3],
  },
  summary: { fontSize: 14, fontWeight: "600", color: theme.colors.foreground },
  agentChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: theme.colors.surface2,
    maxWidth: 360,
  },
  agentChipText: { fontSize: 13, color: theme.colors.foreground, flexShrink: 1 },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    paddingBottom: theme.spacing[2],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  columnHeader: { fontSize: 14, color: theme.colors.foregroundMuted },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingTop: theme.spacing[4],
    paddingBottom: theme.spacing[1],
  },
  sectionTitle: { fontSize: 13, fontWeight: "600", color: theme.colors.foreground, flexShrink: 1 },
  sectionCount: {
    fontSize: 13,
    color: theme.colors.foregroundMuted,
    fontVariant: ["tabular-nums"],
  },
  flexColumn: { flex: 1 },
  branchColumn: { width: WORKTREE_COLUMNS.branch },
  createdByColumn: { width: WORKTREE_COLUMNS.createdBy },
  statusColumn: { width: WORKTREE_COLUMNS.status },
  sizeColumn: { width: WORKTREE_COLUMNS.size },
  lastUsedColumn: { width: WORKTREE_COLUMNS.lastUsed },
  actionsColumn: { width: WORKTREE_COLUMNS.actions },
  empty: {
    fontSize: 14,
    color: theme.colors.foregroundMuted,
    paddingVertical: theme.spacing[6],
    textAlign: "center",
  },
}));
