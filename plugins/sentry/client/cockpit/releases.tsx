import { useCallback, useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import {
  CODE_SURFACE_DATASET,
  type Theme,
} from "../../../../packages/app/src/plugins/builtin/host-api";
import { Meter } from "./charts";
import type { CockpitContext } from "./context";
import { formatCount, formatDateTime, formatPercent, type AskSubject } from "./model";
import { useRelease, useReleases } from "./queries";
import { useCockpitActions, useCockpitView } from "./store";
import type { ReleaseRow, SentryIssue } from "./types";
import {
  Avatar,
  BackLink,
  CATEGORICAL,
  Cell,
  EmptyText,
  ErrorState,
  LevelMarker,
  LoadingState,
  ProjectBadge,
  STATUS_COLORS,
  SearchField,
  TableFrame,
  TableRow,
  useAgo,
  useEntityActionsNode,
} from "./ui";

/** Crash-free colour as Sentry shades it: green ≥ 99.5 %, yellow ≥ 98 %, red below. */
function crashFreeColor(value: number | null): string {
  if (value === null) return STATUS_COLORS.unknown;
  if (value >= 99.5) return STATUS_COLORS.ok;
  if (value >= 98) return STATUS_COLORS.warning;
  return STATUS_COLORS.error;
}

export function ReleasesSection({ ctx }: { ctx: CockpitContext }) {
  const view = useCockpitView(ctx.serverId);
  if (view.release) return <ReleaseDetail ctx={ctx} version={view.release} />;
  return <ReleaseList ctx={ctx} />;
}

function ReleaseList({ ctx }: { ctx: CockpitContext }) {
  const { t } = useTranslation();
  const { openRelease } = useCockpitActions(ctx.serverId);
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const submit = useCallback(() => setQuery(text.trim()), [text]);
  const load = useReleases(ctx, query);
  const open = useCallback((row: ReleaseRow) => openRelease(row.version), [openRelease]);
  const rows = load.data ?? [];
  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.root} testID="sentry-releases">
      <SearchField
        value={text}
        onChangeText={setText}
        onSubmit={submit}
        placeholder={t("sentryCockpit.releases.searchPlaceholder")}
        compact={ctx.compact}
        testID="sentry-release-search"
      />
      {load.loading ? <LoadingState /> : null}
      {load.error ? (
        <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
      ) : null}
      {!load.loading && !load.error && rows.length === 0 ? (
        <EmptyText text={t("sentryCockpit.releases.empty")} />
      ) : null}
      <View style={styles.cards} testID="sentry-release-table">
        {rows.map((row) => (
          <ReleaseRowView key={row.version} row={row} compact={ctx.compact} onOpen={open} />
        ))}
      </View>
    </ScrollView>
  );
}

function ReleaseRowView({
  row,
  compact,
  onOpen,
}: {
  row: ReleaseRow;
  compact: boolean;
  onOpen: (row: ReleaseRow) => void;
}) {
  const { t } = useTranslation();
  const ago = useAgo();
  const press = useCallback(() => onOpen(row), [onOpen, row]);
  if (compact) {
    return (
      <TableRow onPress={press} twoLine testID={`sentry-release-${row.shortVersion}`}>
        <View style={styles.phoneCell}>
          <Text style={styles.version} numberOfLines={1} dataSet={CODE_SURFACE_DATASET}>
            {row.shortVersion}
          </Text>
          <Text style={styles.muted} numberOfLines={1}>
            {t("sentryCockpit.releases.phoneMeta", {
              crashFree: formatPercent(row.crashFreeSessions),
              issues: row.newGroups,
              when: ago(row.dateCreated_ms),
            })}
          </Text>
        </View>
      </TableRow>
    );
  }
  return (
    <View style={styles.card} testID={`sentry-release-${row.shortVersion}`}>
      <Pressable onPress={press} style={styles.cardSide} accessibilityRole="button">
        <Text style={styles.cardVersion} numberOfLines={1} dataSet={CODE_SURFACE_DATASET}>
          {shortRelease(row.shortVersion)}
        </Text>
        <Text style={styles.cardProject} numberOfLines={1}>
          {row.projects.map((project) => project.slug).join(", ")}
        </Text>
        <Text style={styles.muted} numberOfLines={1}>
          {[ago(row.dateCreated_ms), row.lastDeploy?.environment ?? null]
            .filter(Boolean)
            .join(" | ")}
        </Text>
        {row.commitCount > 0 ? (
          <Text style={styles.muted} numberOfLines={1}>
            {t("sentryCockpit.releases.commits", { count: row.commitCount })}
          </Text>
        ) : null}
      </Pressable>
      <View style={styles.cardTable}>
        <View style={styles.cardHead}>
          <Text style={[styles.headText, styles.colProjectSlug]}>
            {t("sentryCockpit.releases.columns.projectSlug")}
          </Text>
          <Text style={[styles.headText, styles.colAdoption]}>
            {t("sentryCockpit.releases.columns.adoption")}
          </Text>
          <Text style={[styles.headText, styles.colRate]}>
            {t("sentryCockpit.releases.columns.crashFreeRate")}
          </Text>
          <Text style={[styles.headText, styles.colRate]}>
            {t("sentryCockpit.releases.columns.crashFreeUsers")}
          </Text>
          <Text style={[styles.headText, styles.colIssues]}>
            {t("sentryCockpit.releases.columns.newIssues")}
          </Text>
        </View>
        {row.projectHealth.map((health) => (
          <Pressable
            key={health.id}
            onPress={press}
            style={styles.cardRow}
            accessibilityRole="button"
          >
            <View style={styles.colProjectSlug}>
              <ProjectBadge slug={health.slug} size={14} />
            </View>
            <View style={[styles.colAdoption, styles.adoptionCell]}>
              <Text style={styles.meterText}>
                {health.adoption === null ? "—" : formatPercent(health.adoption, 1)}
              </Text>
              <Meter value={health.adoption} color={CATEGORICAL[0]} />
            </View>
            <Text
              style={[
                styles.pct,
                styles.colRate,
                { color: crashFreeColor(health.crashFreeSessions) },
              ]}
            >
              {formatPercent(health.crashFreeSessions)}
            </Text>
            <Text
              style={[styles.pct, styles.colRate, { color: crashFreeColor(health.crashFreeUsers) }]}
            >
              {formatPercent(health.crashFreeUsers)}
            </Text>
            <Text style={[styles.count, styles.colIssues]}>{formatCount(health.newGroups)}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

/** "api-python@2.3.0" → "2.3.0", like Sentry's release link. */
function shortRelease(version: string): string {
  const at = version.lastIndexOf("@");
  return at > 0 ? version.slice(at + 1) : version;
}

function ReleaseDetail({ ctx, version }: { ctx: CockpitContext; version: string }) {
  const { t } = useTranslation();
  const ago = useAgo();
  const { openRelease, openIssue } = useCockpitActions(ctx.serverId);
  const load = useRelease(ctx, version);
  const back = useCallback(() => openRelease(null), [openRelease]);
  const release = load.data?.release;
  const subject = useMemo<AskSubject>(
    () => ({
      kind: "release",
      version,
      projects: release?.projects.map((project) => project.slug).join(", ") ?? "",
      url: release?.webUrl ?? null,
    }),
    [release, version],
  );
  const actions = useEntityActionsNode({
    serverId: ctx.serverId,
    webUrl: release?.webUrl ?? null,
    subject,
    connectionName: ctx.connection.name,
    organization: ctx.organization,
    compact: ctx.compact,
  });
  const openNewIssue = useCallback(
    (issue: SentryIssue) => openIssue({ issueId: issue.id, eventId: null }),
    [openIssue],
  );
  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.root}
      testID="sentry-release-detail"
    >
      <BackLink label={t("sentryCockpit.sections.releases")} onPress={back} />
      <View style={styles.detailHead}>
        <View style={styles.detailTitleBlock}>
          <Text
            style={styles.detailTitle}
            numberOfLines={2}
            selectable
            dataSet={CODE_SURFACE_DATASET}
          >
            {release?.shortVersion ?? version}
          </Text>
          {release ? (
            <View style={styles.badges}>
              {release.projects.map((project) => (
                <ProjectBadge key={project.id} slug={project.slug} size={14} />
              ))}
              <Text style={styles.muted}>{formatDateTime(release.dateCreated_ms)}</Text>
            </View>
          ) : null}
        </View>
        {actions}
      </View>
      {load.loading ? <LoadingState /> : null}
      {load.error ? (
        <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
      ) : null}
      {release && load.data ? (
        <>
          <View style={styles.statCards}>
            <StatCard
              label={t("sentryCockpit.releases.columns.crashFreeSessions")}
              value={formatPercent(release.crashFreeSessions)}
              color={crashFreeColor(release.crashFreeSessions)}
            />
            <StatCard
              label={t("sentryCockpit.releases.columns.crashFreeUsers")}
              value={formatPercent(release.crashFreeUsers)}
              color={crashFreeColor(release.crashFreeUsers)}
            />
            <StatCard
              label={t("sentryCockpit.releases.columns.adoption")}
              value={release.adoption === null ? "—" : formatPercent(release.adoption, 1)}
            />
            <StatCard
              label={t("sentryCockpit.releases.columns.newIssues")}
              value={formatCount(release.newGroups)}
            />
            <StatCard
              label={t("sentryCockpit.releases.commitsTitle")}
              value={formatCount(release.commitCount)}
            />
          </View>
          {load.data.deploys.length > 0 ? (
            <View style={styles.panel} testID="sentry-release-deploys">
              <Text style={styles.panelTitle}>{t("sentryCockpit.releases.deploys")}</Text>
              {load.data.deploys.map((deploy) => (
                <View key={deploy.id} style={styles.deployRow}>
                  <Text style={styles.deployEnv}>{deploy.environment}</Text>
                  <Text style={styles.muted}>
                    {deploy.finished_ms ? formatDateTime(deploy.finished_ms) : "—"}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
          <Text style={styles.sectionTitle}>{t("sentryCockpit.releases.newIssuesTitle")}</Text>
          <TableFrame testID="sentry-release-issues">
            {load.data.newIssues.length === 0 ? (
              <EmptyText text={t("sentryCockpit.releases.noNewIssues")} />
            ) : null}
            {load.data.newIssues.map((issue) => (
              <NewIssueRow key={issue.id} issue={issue} onOpen={openNewIssue} />
            ))}
          </TableFrame>
          <Text style={styles.sectionTitle}>{t("sentryCockpit.releases.commitsTitle")}</Text>
          <TableFrame testID="sentry-release-commits">
            {load.data.commits.length === 0 ? (
              <EmptyText text={t("sentryCockpit.releases.noCommits")} />
            ) : null}
            {load.data.commits.map((commit) => (
              <TableRow key={commit.id} twoLine>
                <Avatar name={commit.author ?? "?"} size={22} />
                <View style={styles.phoneCell}>
                  <Text style={styles.commitMessage} numberOfLines={2}>
                    {commit.message}
                  </Text>
                  <Text style={styles.muted} numberOfLines={1} dataSet={CODE_SURFACE_DATASET}>
                    {[
                      commit.id.slice(0, 7),
                      commit.author,
                      commit.dateCreated_ms ? ago(commit.dateCreated_ms) : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                </View>
              </TableRow>
            ))}
          </TableFrame>
        </>
      ) : null}
    </ScrollView>
  );
}

function NewIssueRow({
  issue,
  onOpen,
}: {
  issue: SentryIssue;
  onOpen: (issue: SentryIssue) => void;
}) {
  const press = useCallback(() => onOpen(issue), [issue, onOpen]);
  return (
    <TableRow onPress={press} testID={`sentry-release-issue-${issue.shortId}`}>
      <LevelMarker level={issue.level} />
      <Cell flex={1} strong>
        {issue.title}
      </Cell>
      <Cell width={140} muted mono>
        {issue.shortId}
      </Cell>
      <Cell width={70} align="right">
        {formatCount(issue.count)}
      </Cell>
    </TableRow>
  );
}

function StatCard({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <View style={styles.statCard}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={[styles.statValue, color ? { color } : null]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  scroll: { flex: 1 },
  root: { gap: theme.spacing[3], paddingBottom: theme.spacing[8] },
  pad: { padding: theme.spacing[3] },
  cards: { gap: theme.spacing[4] },
  card: {
    flexDirection: "row",
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 10,
    overflow: "hidden",
    backgroundColor: theme.colors.surface1,
  },
  cardSide: {
    width: 260,
    padding: theme.spacing[4],
    gap: 3,
    borderRightWidth: 1,
    borderRightColor: theme.colors.border,
  },
  cardVersion: { fontSize: 18, color: "#7553FF", fontFamily: theme.fontFamily.mono },
  cardProject: { fontSize: 14, color: theme.colors.foreground },
  cardTable: { flex: 1, minWidth: 0 },
  cardHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    minHeight: 40,
    paddingHorizontal: theme.spacing[4],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    backgroundColor: theme.colors.surface2,
  },
  headText: {
    fontSize: 13,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foregroundMuted,
  },
  cardRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    minHeight: 52,
    paddingHorizontal: theme.spacing[4],
  },
  colProjectSlug: { flex: 1, minWidth: 0 },
  colRate: { width: 130, textAlign: "right" },
  adoptionCell: { flexDirection: "row", alignItems: "center", gap: 8 },
  phoneCell: { flex: 1, minWidth: 0, gap: 2 },
  version: {
    fontSize: 14,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
    fontFamily: theme.fontFamily.mono,
  },
  muted: { fontSize: 12, color: theme.colors.foregroundMuted },
  colRelease: { flex: 2, minWidth: 0, gap: 2 },
  colProject: { flex: 1, minWidth: 0, gap: 4 },
  colAdoption: { width: 180 },
  meterText: { fontSize: 12, color: theme.colors.foregroundMuted, fontVariant: ["tabular-nums"] },
  colCrash: { width: 130 },
  colUsers: { width: 120 },
  colSessions: { width: 120, height: 24 },
  colIssues: { width: 90 },
  pct: { fontSize: 14, textAlign: "right", fontVariant: ["tabular-nums"] },
  count: {
    fontSize: 14,
    textAlign: "right",
    color: theme.colors.foreground,
    fontVariant: ["tabular-nums"],
  },
  detailHead: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: theme.spacing[3],
    flexWrap: "wrap",
  },
  detailTitleBlock: { flex: 1, minWidth: 200, gap: 4 },
  detailTitle: {
    fontSize: 20,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  badges: { flexDirection: "row", gap: theme.spacing[3], alignItems: "center", flexWrap: "wrap" },
  statCards: { flexDirection: "row", gap: theme.spacing[3], flexWrap: "wrap" },
  statCard: {
    flexGrow: 1,
    minWidth: 150,
    padding: theme.spacing[3],
    gap: 4,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 10,
    backgroundColor: theme.colors.surface1,
  },
  statLabel: {
    fontSize: 12,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foregroundMuted,
  },
  statValue: { fontSize: 22, color: theme.colors.foreground, fontVariant: ["tabular-nums"] },
  panel: {
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 10,
    padding: theme.spacing[3],
    gap: theme.spacing[2],
    backgroundColor: theme.colors.surface1,
  },
  panelTitle: {
    fontSize: 14,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
    marginTop: theme.spacing[2],
  },
  commitMessage: { fontSize: 13, color: theme.colors.foreground },
  deployRow: { flexDirection: "row", gap: theme.spacing[3], alignItems: "center" },
  deployEnv: {
    fontSize: 13,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
    minWidth: 120,
  },
}));
