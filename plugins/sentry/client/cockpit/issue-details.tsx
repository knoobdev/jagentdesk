import { useCallback, useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { Archive, Bookmark, Check, RotateCcw } from "lucide-react-native";
import {
  Button,
  CODE_SURFACE_DATASET,
  type Theme,
} from "../../../../packages/app/src/plugins/builtin/host-api";
import { DistributionBar, TimeSeriesChart, bucketsToSeries } from "./charts";
import type { CockpitContext } from "./context";
import { EventBody, EventNavigation } from "./event";
import { formatCount, formatDateTime, rankTags, type AskSubject } from "./model";
import {
  useIssue,
  useIssueEvent,
  useIssueEvents,
  useIssueMutation,
  useIssueTags,
  type IssueAction,
} from "./queries";
import { useCockpitActions, type IssueRef } from "./store";
import type { IssueDetailView } from "./adapt";
import type {
  IssueActivity,
  IssueEventRow,
  SentryIssue,
  StatBucket,
  TagDistribution,
} from "./types";
import {
  Avatar,
  BackLink,
  CATEGORICAL,
  Cell,
  ColumnHeader,
  EmptyText,
  ErrorState,
  HeaderCell,
  HeaderStat,
  LevelMarker,
  LoadingState,
  ProjectBadge,
  TableFrame,
  TableRow,
  Tag,
  UnderlineTabs,
  useAgo,
  useEntityActionsNode,
  type TabItem,
} from "./ui";

type DetailTab = "details" | "events" | "tags" | "activity";
const DETAIL_TABS: readonly DetailTab[] = ["details", "events", "tags", "activity"];
const TAG_PREVIEW = 5;
/** Sentry's tag value hues, most common first; the rest are "Other". */
const TAG_HUES = [CATEGORICAL[0], CATEGORICAL[7], CATEGORICAL[1], CATEGORICAL[8]];

export function IssueDetails({ ctx, issue: ref }: { ctx: CockpitContext; issue: IssueRef }) {
  const { t } = useTranslation();
  const { openIssue } = useCockpitActions(ctx.serverId);
  const [tab, setTab] = useState<DetailTab>("details");
  const load = useIssue(ctx, ref.issueId);
  const eventLoad = useIssueEvent(ctx, ref.issueId, ref.eventId);
  const tags = useIssueTags(ctx, ref.issueId);
  const back = useCallback(() => openIssue(null), [openIssue]);
  const navigate = useCallback(
    (eventId: string | null) => openIssue({ issueId: ref.issueId, eventId }),
    [openIssue, ref.issueId],
  );
  const reload = useCallback(() => {
    load.reload();
    eventLoad.reload();
  }, [eventLoad, load]);
  const mutation = useIssueMutation(ctx, reload);
  const showTags = useCallback(() => setTab("tags"), []);
  const tabs = useMemo<TabItem<DetailTab>[]>(
    () => DETAIL_TABS.map((key) => ({ key, label: t(`sentryCockpit.issue.tabs.${key}`) })),
    [t],
  );
  const detail = load.data;
  const issue = detail?.issue;
  if (load.loading) return <LoadingState />;
  if (load.error || !detail || !issue) {
    return (
      <View style={styles.root}>
        <BackLink label={t("sentryCockpit.sections.issues")} onPress={back} />
        {load.error ? (
          <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
        ) : null}
      </View>
    );
  }
  const event = eventLoad.data;
  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.root}
      testID="sentry-issue-details"
    >
      <BackLink label={t("sentryCockpit.sections.issues")} onPress={back} />
      <IssueHeader ctx={ctx} issue={issue} mutation={mutation} />
      {mutation.error ? <ErrorState serverId={ctx.serverId} error={mutation.error} /> : null}
      <View style={[styles.columns, ctx.compact ? styles.columnsCompact : null]}>
        <View style={styles.main}>
          <IssueOverview ctx={ctx} detail={detail} tags={tags.data} onShowTags={showTags} />
          <UnderlineTabs items={tabs} value={tab} onChange={setTab} testPrefix="sentry-issue-tab" />
          {tab === "details" ? (
            <View style={styles.tabBody}>
              <EventNavigation
                event={event}
                onNavigate={navigate}
                isLatest={ref.eventId === null}
              />
              {eventLoad.loading ? <LoadingState /> : null}
              {eventLoad.error ? (
                <ErrorState
                  serverId={ctx.serverId}
                  error={eventLoad.error}
                  onRetry={eventLoad.reload}
                />
              ) : null}
              {event ? <EventBody event={event} compact={ctx.compact} /> : null}
            </View>
          ) : null}
          {tab === "events" ? (
            <EventsTab ctx={ctx} issueId={issue.id} onOpen={navigate} onShowDetails={setTab} />
          ) : null}
          {tab === "tags" ? <TagsTab load={tags} serverId={ctx.serverId} /> : null}
          {tab === "activity" ? <ActivityTab items={detail.activity} /> : null}
        </View>
        <IssueSidebar issue={issue} participants={detail.participants} compact={ctx.compact} />
      </View>
    </ScrollView>
  );
}

const DAY_MS = 24 * 3_600_000;

/** The event graph over the page window: hourly buckets for a day or less, else daily ones. */
/**
 * Sentry's issue graph window: "Since First Seen" when the issue is younger than the page window,
 * else the page window. Hourly buckets for a day or less, daily ones beyond.
 */
function graphWindow(
  detail: IssueDetailView,
  ctx: CockpitContext,
): { domain: { start_ms: number; end_ms: number }; buckets: StatBucket[] } {
  const firstSeen = detail.issue.firstSeen_ms;
  const start =
    firstSeen > ctx.range.start_ms
      ? Math.max(ctx.range.start_ms, firstSeen - 30 * 60_000)
      : ctx.range.start_ms;
  const domain = { start_ms: start, end_ms: ctx.range.end_ms };
  const short = domain.end_ms - domain.start_ms <= DAY_MS;
  const step = short ? 3_600_000 : DAY_MS;
  const source = short ? detail.stats24h : detail.stats30d;
  return {
    domain,
    buckets: source.filter(([time]) => time >= start - step && time <= domain.end_ms),
  };
}

/** The event graph and the tag preview beside it (Sentry's issue details top). */
function IssueOverview({
  ctx,
  detail,
  tags,
  onShowTags,
}: {
  ctx: CockpitContext;
  detail: IssueDetailView;
  tags: TagDistribution[] | undefined;
  onShowTags: () => void;
}) {
  const { t } = useTranslation();
  const graph = graphWindow(detail, ctx);
  return (
    <View style={[styles.graphRow, ctx.compact ? styles.graphRowCompact : null]}>
      <View style={[styles.panel, styles.graphPanel]} testID="sentry-issue-graph">
        <View style={styles.graphHead}>
          <GraphStat
            label={t("sentryCockpit.issue.events")}
            value={formatCount(detail.issue.count)}
          />
          <GraphStat
            label={t("sentryCockpit.issue.users")}
            value={formatCount(detail.issue.userCount)}
          />
        </View>
        <TimeSeriesChart
          series={[bucketsToSeries(t("sentryCockpit.issue.events"), graph.buckets)]}
          variant="bar"
          height={ctx.compact ? 120 : 130}
          colors={[CATEGORICAL[0]]}
          legend={false}
          domain={graph.domain}
        />
      </View>
      {tags && tags.length > 0 ? (
        <View
          style={[styles.panel, ctx.compact ? null : styles.tagPanel]}
          testID="sentry-issue-tag-preview"
        >
          {rankTags(tags)
            .slice(0, TAG_PREVIEW)
            .map((tag) => (
              <TagDistributionRow key={tag.key} tag={tag} compact />
            ))}
          <Pressable onPress={onShowTags} accessibilityRole="button" testID="sentry-issue-all-tags">
            <Text style={styles.allTags}>{t("sentryCockpit.issue.allTags")}</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

function GraphStat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.graphStat}>
      <Text style={styles.graphStatLabel}>{label}</Text>
      <Text style={styles.graphStatValue}>{value}</Text>
    </View>
  );
}

function statusLabelKey(issue: SentryIssue): string {
  if (issue.status === "resolved") return "sentryCockpit.issue.status.resolved";
  if (issue.status === "ignored") return "sentryCockpit.issue.status.archived";
  if (issue.substatus === "regressed") return "sentryCockpit.issues.substatus.regressed";
  if (issue.substatus === "escalating") return "sentryCockpit.issues.substatus.escalating";
  if (issue.substatus === "new") return "sentryCockpit.issues.substatus.new";
  return "sentryCockpit.issue.status.unresolved";
}

function IssueHeader({
  ctx,
  issue,
  mutation,
}: {
  ctx: CockpitContext;
  issue: SentryIssue;
  mutation: ReturnType<typeof useIssueMutation>;
}) {
  const { t } = useTranslation();
  const subject = useMemo<AskSubject>(
    () => ({
      kind: "issue",
      shortId: issue.shortId,
      title: issue.title,
      culprit: issue.culprit,
      project: issue.project.slug,
      url: issue.permalink,
    }),
    [issue.culprit, issue.permalink, issue.project.slug, issue.shortId, issue.title],
  );
  const actions = useEntityActionsNode({
    serverId: ctx.serverId,
    webUrl: issue.permalink,
    subject,
    connectionName: ctx.connection.name,
    organization: ctx.organization,
    compact: ctx.compact,
  });
  const run = useCallback(
    (action: IssueAction) => void mutation.run([issue.id], action),
    [issue.id, mutation],
  );
  const resolve = useCallback(() => run({ kind: "resolve" }), [run]);
  const nextRelease = useCallback(() => run({ kind: "resolveInNextRelease" }), [run]);
  const archive = useCallback(() => run({ kind: "archive" }), [run]);
  const unresolve = useCallback(() => run({ kind: "unresolve" }), [run]);
  const bookmark = useCallback(
    () => run({ kind: "bookmark", value: !issue.isBookmarked }),
    [issue.isBookmarked, run],
  );
  const type = issue.metadata.type?.trim();
  const value = issue.metadata.value?.trim();
  const open = issue.status === "unresolved";
  const bookmarkLabel = issue.isBookmarked
    ? t("sentryCockpit.triage.unbookmark")
    : t("sentryCockpit.triage.bookmark");
  return (
    <View style={styles.header} testID="sentry-issue-header">
      <View style={styles.headerTop}>
        <View style={styles.headerTitleBlock}>
          <Text style={styles.headerTitle} selectable numberOfLines={2}>
            {type || issue.title}
          </Text>
          {value && value !== issue.title ? (
            <View style={styles.headerMessage}>
              <LevelMarker level={issue.level} height={15} />
              <Text style={styles.headerValue} selectable numberOfLines={2}>
                {value}
              </Text>
            </View>
          ) : null}
          <View style={styles.badges}>
            <Text style={styles.headerStatus} testID="sentry-issue-status">
              {t(statusLabelKey(issue))}
            </Text>
            {issue.culprit ? (
              <>
                <View style={styles.badgeDivider} />
                <Text
                  style={styles.culprit}
                  selectable
                  numberOfLines={1}
                  dataSet={CODE_SURFACE_DATASET}
                >
                  {issue.culprit}
                </Text>
              </>
            ) : null}
            <View style={styles.badgeDivider} />
            <ProjectBadge slug={issue.project.slug} size={14} />
            <Text style={styles.shortId} dataSet={CODE_SURFACE_DATASET}>
              {issue.shortId}
            </Text>
            {issue.isUnhandled ? (
              <Tag label={t("sentryCockpit.issues.unhandled")} color="#F55459" />
            ) : null}
            {issue.priority ? (
              <Tag label={t(`sentryCockpit.issue.priority.${issue.priority}`)} />
            ) : null}
          </View>
        </View>
        {ctx.compact ? null : (
          <View style={styles.headerStats}>
            <HeaderStat
              label={t("sentryCockpit.issue.events")}
              value={formatCount(issue.count)}
              testID="sentry-issue-events"
            />
            <HeaderStat
              label={t("sentryCockpit.issue.users")}
              value={formatCount(issue.userCount)}
              testID="sentry-issue-users"
            />
          </View>
        )}
      </View>
      <View style={styles.actionRow}>
        {ctx.connection.canTriage ? (
          <View style={styles.triage} testID="sentry-issue-triage">
            {open ? (
              <>
                <Button
                  size="sm"
                  variant="default"
                  leftIcon={Check}
                  onPress={resolve}
                  disabled={mutation.pending}
                  testID="sentry-issue-resolve"
                >
                  {t("sentryCockpit.triage.resolve")}
                </Button>
                {ctx.compact ? null : (
                  <Button
                    size="sm"
                    variant="secondary"
                    onPress={nextRelease}
                    disabled={mutation.pending}
                    testID="sentry-issue-next-release"
                  >
                    {t("sentryCockpit.triage.resolveInNextRelease")}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="secondary"
                  leftIcon={Archive}
                  onPress={archive}
                  disabled={mutation.pending}
                  testID="sentry-issue-archive"
                >
                  {t("sentryCockpit.triage.archive")}
                </Button>
              </>
            ) : (
              <Button
                size="sm"
                variant="secondary"
                leftIcon={RotateCcw}
                onPress={unresolve}
                disabled={mutation.pending}
                testID="sentry-issue-unresolve"
              >
                {t("sentryCockpit.triage.unresolve")}
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              leftIcon={Bookmark}
              onPress={bookmark}
              disabled={mutation.pending}
              accessibilityLabel={t("sentryCockpit.triage.bookmark")}
              testID="sentry-issue-bookmark"
            >
              {ctx.compact ? null : bookmarkLabel}
            </Button>
          </View>
        ) : null}
        <View style={styles.actionSpacer} />
        {actions}
      </View>
    </View>
  );
}

function IssueSidebar({
  issue,
  participants,
  compact,
}: {
  issue: SentryIssue;
  participants: readonly string[];
  compact: boolean;
}) {
  const { t } = useTranslation();
  const ago = useAgo();
  return (
    <View
      style={[styles.sidebar, compact ? styles.sidebarCompact : null]}
      testID="sentry-issue-sidebar"
    >
      <SidebarBlock title={t("sentryCockpit.issue.lastSeen")}>
        <Text style={styles.sideStrong}>{ago(issue.lastSeen_ms)}</Text>
        <Text style={styles.sideMuted}>{formatDateTime(issue.lastSeen_ms)}</Text>
        {issue.lastRelease ? (
          <Text style={styles.sideMuted} numberOfLines={1}>
            {t("sentryCockpit.issue.inRelease", { release: issue.lastRelease })}
          </Text>
        ) : null}
      </SidebarBlock>
      <SidebarBlock title={t("sentryCockpit.issue.firstSeen")}>
        <Text style={styles.sideStrong}>{ago(issue.firstSeen_ms)}</Text>
        <Text style={styles.sideMuted}>{formatDateTime(issue.firstSeen_ms)}</Text>
        {issue.firstRelease ? (
          <Text style={styles.sideMuted} numberOfLines={1}>
            {t("sentryCockpit.issue.inRelease", { release: issue.firstRelease })}
          </Text>
        ) : null}
      </SidebarBlock>
      <SidebarBlock title={t("sentryCockpit.issue.assignee")}>
        {issue.assignedTo ? (
          <View style={styles.sideRow}>
            <Avatar
              name={issue.assignedTo.name}
              team={issue.assignedTo.type === "team"}
              size={20}
            />
            <Text style={styles.sideStrong}>{issue.assignedTo.name}</Text>
          </View>
        ) : (
          <Text style={styles.sideMuted}>{t("sentryCockpit.issues.unassigned")}</Text>
        )}
      </SidebarBlock>
      {participants.length > 0 ? (
        <SidebarBlock title={t("sentryCockpit.issue.participants")}>
          <View style={styles.sideRow}>
            {participants.slice(0, 8).map((name) => (
              <Avatar key={name} name={name} size={20} />
            ))}
          </View>
        </SidebarBlock>
      ) : null}
    </View>
  );
}

function SidebarBlock({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.sideBlock}>
      <Text style={styles.sideTitle}>{title}</Text>
      {children}
    </View>
  );
}

/** One tag key as Sentry's preview: key, split bar of the top values, "33% value" of the top one. */
export function TagDistributionRow({ tag }: { tag: TagDistribution; compact?: boolean }) {
  const { t } = useTranslation();
  const total = Math.max(1, tag.totalValues);
  const top = tag.topValues.slice(0, 4);
  const covered = top.reduce((sum, value) => sum + value.count, 0);
  const segments = [
    ...top.map((value, index) => ({
      key: value.value,
      share: value.count / total,
      color: TAG_HUES[index] ?? null,
    })),
    ...(covered < total ? [{ key: "__other", share: (total - covered) / total, color: null }] : []),
  ];
  const lead = top[0];
  return (
    <View style={styles.tagRow} testID={`sentry-tag-${tag.key}`}>
      <Text style={styles.tagName} numberOfLines={1}>
        {tag.key}
      </Text>
      <View style={styles.tagBar}>
        <DistributionBar segments={segments} />
      </View>
      <Text style={styles.tagValueText} numberOfLines={1}>
        {lead
          ? `${Math.round((lead.count / total) * 100)}% ${lead.value || t("sentryCockpit.issue.emptyValue")}`
          : ""}
      </Text>
    </View>
  );
}

function TagsTab({ load, serverId }: { load: ReturnType<typeof useIssueTags>; serverId: string }) {
  const { t } = useTranslation();
  if (load.loading) return <LoadingState />;
  if (load.error)
    return <ErrorState serverId={serverId} error={load.error} onRetry={load.reload} />;
  const tags = load.data ?? [];
  if (tags.length === 0) return <EmptyText text={t("sentryCockpit.issue.noTags")} />;
  return (
    <View style={styles.tagCards} testID="sentry-issue-tags">
      {tags.map((tag) => (
        <View key={tag.key} style={styles.tagCard}>
          <Text style={styles.tagCardTitle}>{tag.name || tag.key}</Text>
          {tag.topValues.slice(0, 10).map((value) => {
            const share = value.count / Math.max(1, tag.totalValues);
            return (
              <View key={value.value} style={styles.tagValueRow}>
                <Text style={styles.tagValueName} numberOfLines={1}>
                  {value.value || t("sentryCockpit.issue.emptyValue")}
                </Text>
                <View style={styles.tagValueBar}>
                  <DistributionBar
                    segments={[{ key: value.value, share, color: CATEGORICAL[0] }]}
                    height={6}
                  />
                </View>
                <Text style={styles.tagValuePct}>{`${Math.round(share * 100)}%`}</Text>
                <Text style={styles.tagValueCount}>{formatCount(value.count)}</Text>
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
}

function EventsTab({
  ctx,
  issueId,
  onOpen,
  onShowDetails,
}: {
  ctx: CockpitContext;
  issueId: string;
  onOpen: (eventId: string) => void;
  onShowDetails: (tab: DetailTab) => void;
}) {
  const { t } = useTranslation();
  const load = useIssueEvents(ctx, issueId);
  const open = useCallback(
    (row: IssueEventRow) => {
      onOpen(row.id);
      onShowDetails("details");
    },
    [onOpen, onShowDetails],
  );
  if (load.loading) return <LoadingState />;
  if (load.error)
    return <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />;
  const rows = load.data ?? [];
  if (rows.length === 0) return <EmptyText text={t("sentryCockpit.issue.noEvents")} />;
  return (
    <TableFrame testID="sentry-issue-events">
      {ctx.compact ? null : (
        <ColumnHeader>
          <HeaderCell label={t("sentryCockpit.issue.columns.event")} width={110} />
          <HeaderCell label={t("sentryCockpit.issue.columns.timestamp")} flex={1} />
          <HeaderCell label={t("sentryCockpit.issue.columns.release")} flex={1} />
          <HeaderCell label={t("sentryCockpit.issue.columns.environment")} width={120} />
          <HeaderCell label={t("sentryCockpit.issue.columns.user")} flex={1} />
        </ColumnHeader>
      )}
      {rows.map((row) => (
        <EventRow key={row.id} row={row} onOpen={open} compact={ctx.compact} />
      ))}
    </TableFrame>
  );
}

function EventRow({
  row,
  onOpen,
  compact,
}: {
  row: IssueEventRow;
  onOpen: (row: IssueEventRow) => void;
  compact: boolean;
}) {
  const press = useCallback(() => onOpen(row), [onOpen, row]);
  if (compact) {
    return (
      <TableRow onPress={press} twoLine testID={`sentry-event-row-${row.id}`}>
        <View style={styles.phoneCell}>
          <Text style={styles.mono} numberOfLines={1}>
            {row.id.slice(0, 8)}
          </Text>
          <Text style={styles.sideMuted} numberOfLines={1}>
            {[formatDateTime(row.dateCreated_ms), row.release, row.environment]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        </View>
      </TableRow>
    );
  }
  return (
    <TableRow onPress={press} testID={`sentry-event-row-${row.id}`}>
      <Cell width={110} mono>
        {row.id.slice(0, 8)}
      </Cell>
      <Cell flex={1}>{formatDateTime(row.dateCreated_ms)}</Cell>
      <Cell flex={1} muted>
        {row.release ?? "—"}
      </Cell>
      <Cell width={120} muted>
        {row.environment ?? "—"}
      </Cell>
      <Cell flex={1} muted>
        {row.user ?? "—"}
      </Cell>
    </TableRow>
  );
}

function ActivityTab({ items }: { items: readonly IssueActivity[] }) {
  const { t } = useTranslation();
  const ago = useAgo();
  if (items.length === 0) return <EmptyText text={t("sentryCockpit.issue.noActivity")} />;
  return (
    <View style={styles.activity} testID="sentry-issue-activity">
      {items.map((item) => (
        <ActivityRow key={item.id} item={item} when={ago(item.dateCreated_ms)} />
      ))}
    </View>
  );
}

function ActivityRow({ item, when }: { item: IssueActivity; when: string }) {
  const { t } = useTranslation();
  const who = item.user ?? t("sentryCockpit.issue.sentryActor");
  const text =
    item.type === "note"
      ? (item.data.text ?? "")
      : t(`sentryCockpit.activity.${item.type}`, { defaultValue: item.type });
  return (
    <View style={styles.activityRow}>
      <Avatar name={who} size={22} />
      <View style={styles.activityBody}>
        <Text style={styles.activityHead}>
          <Text style={styles.sideStrong}>{who}</Text>
          <Text style={styles.sideMuted}>{` · ${when}`}</Text>
        </Text>
        <Text
          style={[styles.activityText, item.type === "note" ? styles.activityNote : null]}
          selectable
        >
          {text}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  scroll: { flex: 1 },
  root: { gap: theme.spacing[3], paddingBottom: theme.spacing[8] },
  header: { gap: theme.spacing[3] },
  headerTop: { flexDirection: "row", gap: theme.spacing[4], alignItems: "flex-start" },
  headerTitleBlock: { flex: 1, minWidth: 0, gap: 4 },
  headerTitle: {
    fontSize: 20,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  headerMessage: { flexDirection: "row", alignItems: "center", gap: 6 },
  headerStatus: { fontSize: 13, color: theme.colors.foregroundMuted },
  badgeDivider: { width: 1, height: 12, backgroundColor: theme.colors.border },
  headerValue: { flexShrink: 1, fontSize: 14, color: theme.colors.foreground },
  culprit: { fontSize: 13, color: theme.colors.foregroundMuted, fontFamily: theme.fontFamily.mono },
  badges: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    flexWrap: "wrap",
    marginTop: 2,
  },
  shortId: { fontSize: 13, fontFamily: theme.fontFamily.mono, color: theme.colors.foregroundMuted },
  headerStats: { flexDirection: "row", gap: theme.spacing[4] },
  actionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    flexWrap: "wrap",
    paddingBottom: theme.spacing[3],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  triage: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2], flexWrap: "wrap" },
  actionSpacer: { flex: 1 },
  columns: { flexDirection: "row", gap: theme.spacing[6], alignItems: "flex-start" },
  columnsCompact: { flexDirection: "column", gap: theme.spacing[3] },
  main: { flex: 1, minWidth: 0, gap: theme.spacing[3], alignSelf: "stretch" },
  panel: {
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 10,
    padding: theme.spacing[3],
    gap: theme.spacing[2],
    backgroundColor: theme.colors.surface1,
  },
  graphHead: { flexDirection: "row", gap: theme.spacing[6] },
  graphStat: { gap: 0 },
  graphStatLabel: {
    fontSize: 12,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foregroundMuted,
  },
  graphStatValue: { fontSize: 18, color: theme.colors.foreground, fontVariant: ["tabular-nums"] },
  tabBody: { gap: theme.spacing[3] },
  sidebar: {
    width: 280,
    gap: theme.spacing[4],
    paddingLeft: theme.spacing[4],
    borderLeftWidth: 1,
    borderLeftColor: theme.colors.border,
  },
  sidebarCompact: { width: "100%", paddingLeft: 0, borderLeftWidth: 0 },
  sideBlock: { gap: 2 },
  sideTitle: {
    fontSize: 13,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
    marginBottom: 2,
  },
  sideStrong: { fontSize: 13, color: theme.colors.foreground },
  sideMuted: { fontSize: 12, color: theme.colors.foregroundMuted },
  sideRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  tagRow: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2], minHeight: 22 },
  tagName: {
    width: 64,
    fontSize: 12,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  tagBar: { width: 64 },
  tagValueText: { flex: 1, fontSize: 12, color: theme.colors.foreground },
  allTags: { fontSize: 13, color: "#7553FF", marginTop: 2 },
  graphRow: { flexDirection: "row", gap: theme.spacing[3], alignItems: "stretch" },
  graphRowCompact: { flexDirection: "column" },
  graphPanel: { flex: 1, minWidth: 0 },
  tagPanel: { width: 260, gap: 4 },
  tagCards: { flexDirection: "row", flexWrap: "wrap", gap: theme.spacing[3] },
  tagCard: {
    width: "48%",
    minWidth: 260,
    flexGrow: 1,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 10,
    padding: theme.spacing[3],
    gap: 6,
    backgroundColor: theme.colors.surface1,
  },
  tagCardTitle: {
    fontSize: 14,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  tagValueRow: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2], minHeight: 22 },
  tagValueName: { flex: 1, fontSize: 12, color: theme.colors.foreground },
  tagValueBar: { width: 90 },
  tagValuePct: {
    width: 40,
    textAlign: "right",
    fontSize: 12,
    color: theme.colors.foregroundMuted,
    fontVariant: ["tabular-nums"],
  },
  tagValueCount: {
    width: 48,
    textAlign: "right",
    fontSize: 12,
    color: theme.colors.foreground,
    fontVariant: ["tabular-nums"],
  },
  phoneCell: { flex: 1, gap: 2 },
  mono: { fontSize: 13, fontFamily: theme.fontFamily.mono, color: theme.colors.foreground },
  activity: { gap: theme.spacing[3] },
  activityRow: { flexDirection: "row", gap: theme.spacing[2] },
  activityBody: { flex: 1, gap: 2 },
  activityHead: { fontSize: 13 },
  activityText: { fontSize: 13, color: theme.colors.foreground },
  activityNote: {
    padding: theme.spacing[2],
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
}));
