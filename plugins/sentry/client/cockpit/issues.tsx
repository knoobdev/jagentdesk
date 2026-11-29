import { useCallback, useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import {
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  MessageSquare,
  Square,
  SquareCheck,
} from "lucide-react-native";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownTrigger,
  type Theme,
} from "../../../../packages/app/src/plugins/builtin/host-api";
import { MiniBars } from "./charts";
import type { CockpitContext } from "./context";
import { IssueDetails } from "./issue-details";
import {
  ISSUE_SORTS,
  ISSUE_TABS,
  ISSUE_TAB_QUERY,
  formatCount,
  type IssueSort,
  type IssueTab,
} from "./model";
import { useIssueCounts, useIssueMutation, useIssues, type IssueAction } from "./queries";
import { IssueSearchBar } from "./search";
import { useCockpitActions, useCockpitView } from "./store";
import type { SentryIssue } from "./types";
import {
  A11Y_CHECKED,
  A11Y_UNCHECKED,
  Avatar,
  CATEGORICAL,
  ColumnHeader,
  EmptyText,
  ErrorState,
  HeaderCell,
  LevelMarker,
  LoadingState,
  ProjectBadge,
  TableFrame,
  Tag,
  UnderlineTabs,
  useAgo,
  type TabItem,
} from "./ui";

const mutedIcon = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const foregroundIcon = (theme: Theme) => ({ color: theme.colors.foreground });
const ThemedSquare = withUnistyles(Square);
const ThemedSquareCheck = withUnistyles(SquareCheck);
const ThemedComment = withUnistyles(MessageSquare);
const ThemedBookmark = withUnistyles(Bookmark);
const ThemedPrev = withUnistyles(ChevronLeft);
const ThemedNext = withUnistyles(ChevronRight);
const ThemedCheck = withUnistyles(Check);

// Sentry's issue stream column widths (`groupColumns.tsx`).
const COL_LAST_SEEN = 96;
const COL_AGE = 72;
const COL_TREND = 176;
const COL_COUNT = 72;
const COL_ASSIGNEE = 72;

/** Sentry caps tab badges at "99+". */
function tabCount(count: number | undefined): string | null {
  if (count === undefined) return null;
  return count >= 100 ? "99+" : String(count);
}

/** Issues: the stream, or one issue's details when one is open (spec 44.3). */
export function IssuesSection({ ctx }: { ctx: CockpitContext }) {
  const view = useCockpitView(ctx.serverId);
  if (view.issue) return <IssueDetails ctx={ctx} issue={view.issue} />;
  return <IssueStream ctx={ctx} />;
}

function IssueStream({ ctx }: { ctx: CockpitContext }) {
  const { t } = useTranslation();
  const view = useCockpitView(ctx.serverId);
  const { setIssueTab, setIssueQuery, setIssueSort, openIssue } = useCockpitActions(ctx.serverId);
  const [cursor, setCursor] = useState<string | null>(null);
  const [cursorTrail, setCursorTrail] = useState<(string | null)[]>([]);
  const [trend, setTrend] = useState<"24h" | "14d">("24h");
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const tabQuery = ISSUE_TAB_QUERY[view.issueTab];
  const query = view.issueQuery.trim() ? `${tabQuery} ${view.issueQuery.trim()}` : tabQuery;
  const load = useIssues(ctx, query, view.issueSort, cursor, trend);
  const tabQueries = useMemo(() => ISSUE_TABS.map((tab) => ISSUE_TAB_QUERY[tab]), []);
  const counts = useIssueCounts(ctx, tabQueries);
  const done = useCallback(() => {
    setSelected(new Set());
    load.reload();
    counts.reload();
  }, [counts, load]);
  const mutation = useIssueMutation(ctx, done);

  const tabs = useMemo<TabItem<IssueTab>[]>(
    () =>
      ISSUE_TABS.map((tab) => {
        const count = counts.data?.[ISSUE_TAB_QUERY[tab]];
        return {
          key: tab,
          label: t(`sentryCockpit.issues.tabs.${tab}`),
          count: tabCount(count),
        };
      }),
    [counts.data, t],
  );
  const changeTab = useCallback(
    (tab: IssueTab) => {
      setCursor(null);
      setCursorTrail([]);
      setSelected(new Set());
      setIssueTab(tab);
    },
    [setIssueTab],
  );
  const submitQuery = useCallback(
    (text: string) => {
      setCursor(null);
      setCursorTrail([]);
      setIssueQuery(text);
    },
    [setIssueQuery],
  );
  const changeSort = useCallback(
    (sort: IssueSort) => {
      setCursor(null);
      setCursorTrail([]);
      setIssueSort(sort);
    },
    [setIssueSort],
  );
  const issues = useMemo(() => load.data?.issues ?? [], [load.data]);
  const toggle = useCallback((id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const allSelected = issues.length > 0 && issues.every((issue) => selected.has(issue.id));
  const toggleAll = useCallback(() => {
    setSelected(allSelected ? new Set() : new Set(issues.map((issue) => issue.id)));
  }, [allSelected, issues]);
  const act = useCallback(
    (action: IssueAction) => void mutation.run([...selected], action),
    [mutation, selected],
  );
  const next = useCallback(() => {
    if (!load.data?.nextCursor) return;
    setCursorTrail((trail) => [...trail, cursor]);
    setCursor(load.data.nextCursor);
  }, [cursor, load.data?.nextCursor]);
  const previous = useCallback(() => {
    setCursorTrail((trail) => {
      const copy = [...trail];
      const back = copy.pop() ?? null;
      setCursor(back);
      return copy;
    });
  }, []);
  const open = useCallback(
    (issue: SentryIssue) => openIssue({ issueId: issue.id, eventId: null }),
    [openIssue],
  );
  const canSelect = ctx.connection.canTriage && !ctx.compact;

  return (
    <View style={styles.root} testID="sentry-issues">
      <StreamTabs tabs={tabs} value={view.issueTab} onChange={changeTab} compact={ctx.compact} />
      <View style={styles.searchRow}>
        <IssueSearchBar
          value={view.issueQuery}
          onSubmit={submitQuery}
          compact={ctx.compact}
          prefix={tabQuery}
        />
        <SortPicker value={view.issueSort} onChange={changeSort} />
      </View>
      {mutation.error ? <ErrorState serverId={ctx.serverId} error={mutation.error} /> : null}
      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
        <TableFrame testID="sentry-issue-table">
          {!ctx.compact && selected.size > 0 && canSelect ? (
            <BulkHeader
              count={selected.size}
              allSelected={allSelected}
              onToggleAll={toggleAll}
              onAction={act}
              pending={mutation.pending}
              archived={view.issueTab === "archived"}
            />
          ) : null}
          {!ctx.compact && (selected.size === 0 || !canSelect) ? (
            <StreamColumns
              canSelect={canSelect}
              onToggleAll={toggleAll}
              trend={trend}
              onTrend={setTrend}
            />
          ) : null}
          {load.loading ? <LoadingState /> : null}
          {load.error ? (
            <View style={styles.pad}>
              <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
            </View>
          ) : null}
          {!load.loading && !load.error && issues.length === 0 ? (
            <View style={styles.emptyBox} testID="sentry-issues-empty">
              <Text style={styles.emptyTitle}>{t("sentryCockpit.issues.emptyTitle")}</Text>
              <EmptyText text={t("sentryCockpit.issues.emptyBody")} />
            </View>
          ) : null}
          {issues.map((issue) => (
            <IssueRow
              key={issue.id}
              issue={issue}
              compact={ctx.compact}
              selectable={canSelect}
              selected={selected.has(issue.id)}
              onToggle={toggle}
              onOpen={open}
            />
          ))}
        </TableFrame>
        {issues.length > 0 ? (
          <Pager
            text={t("sentryCockpit.issues.showing", { count: issues.length, query })}
            canPrevious={cursorTrail.length > 0}
            canNext={Boolean(load.data?.nextCursor)}
            onPrevious={previous}
            onNext={next}
          />
        ) : null}
      </ScrollView>
    </View>
  );
}

function StreamTabs({
  tabs,
  value,
  onChange,
  compact,
}: {
  tabs: readonly TabItem<IssueTab>[];
  value: IssueTab;
  onChange: (tab: IssueTab) => void;
  compact: boolean;
}) {
  const bar = (
    <UnderlineTabs items={tabs} value={value} onChange={onChange} testPrefix="sentry-issue-tab" />
  );
  if (!compact) return bar;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.tabScroll}
    >
      {bar}
    </ScrollView>
  );
}

function StreamColumns({
  canSelect,
  onToggleAll,
  trend,
  onTrend,
}: {
  canSelect: boolean;
  onToggleAll: () => void;
  trend: "24h" | "14d";
  onTrend: (value: "24h" | "14d") => void;
}) {
  const { t } = useTranslation();
  return (
    <ColumnHeader>
      {canSelect ? (
        <SelectBox
          checked={false}
          onPress={onToggleAll}
          label={t("sentryCockpit.issues.selectAll")}
        />
      ) : null}
      <HeaderCell label={t("sentryCockpit.issues.columns.issue")} flex={1} />
      <HeaderCell
        label={t("sentryCockpit.issues.columns.lastSeen")}
        width={COL_LAST_SEEN}
        align="right"
      />
      <HeaderCell label={t("sentryCockpit.issues.columns.age")} width={COL_AGE} align="right" />
      <TrendHeader value={trend} onChange={onTrend} />
      <HeaderCell
        label={t("sentryCockpit.issues.columns.events")}
        width={COL_COUNT}
        align="right"
      />
      <HeaderCell label={t("sentryCockpit.issues.columns.users")} width={COL_COUNT} align="right" />
      <HeaderCell
        label={t("sentryCockpit.issues.columns.assignee")}
        width={COL_ASSIGNEE}
        align="center"
      />
    </ColumnHeader>
  );
}

function Pager({
  text,
  canPrevious,
  canNext,
  onPrevious,
  onNext,
}: {
  text: string;
  canPrevious: boolean;
  canNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.pager}>
      <Text style={styles.pagerText}>{text}</Text>
      <View style={styles.pagerButtons}>
        <Pressable
          onPress={onPrevious}
          disabled={!canPrevious}
          style={[styles.pagerButton, canPrevious ? null : styles.disabled]}
          accessibilityRole="button"
          accessibilityLabel={t("sentryCockpit.previous")}
          testID="sentry-issues-prev"
        >
          <ThemedPrev size={16} uniProps={foregroundIcon} />
        </Pressable>
        <Pressable
          onPress={onNext}
          disabled={!canNext}
          style={[styles.pagerButton, canNext ? null : styles.disabled]}
          accessibilityRole="button"
          accessibilityLabel={t("sentryCockpit.next")}
          testID="sentry-issues-next"
        >
          <ThemedNext size={16} uniProps={foregroundIcon} />
        </Pressable>
      </View>
    </View>
  );
}

function SelectBox({
  checked,
  onPress,
  label,
}: {
  checked: boolean;
  onPress: () => void;
  label: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={styles.selectBox}
      accessibilityRole="checkbox"
      accessibilityState={checked ? A11Y_CHECKED : A11Y_UNCHECKED}
      accessibilityLabel={label}
      hitSlop={6}
    >
      {checked ? (
        <ThemedSquareCheck size={16} uniProps={foregroundIcon} />
      ) : (
        <ThemedSquare size={16} uniProps={mutedIcon} />
      )}
    </Pressable>
  );
}

function TrendHeader({
  value,
  onChange,
}: {
  value: "24h" | "14d";
  onChange: (value: "24h" | "14d") => void;
}) {
  const { t } = useTranslation();
  const pick24 = useCallback(() => onChange("24h"), [onChange]);
  const pick14 = useCallback(() => onChange("14d"), [onChange]);
  return (
    <View style={styles.trendHead}>
      <Text style={styles.trendLabel}>{t("sentryCockpit.issues.columns.trend")}</Text>
      <Pressable onPress={pick24} accessibilityRole="button" testID="sentry-trend-24h">
        <Text style={[styles.trendOption, value === "24h" ? styles.trendOptionActive : null]}>
          24h
        </Text>
      </Pressable>
      <Pressable onPress={pick14} accessibilityRole="button" testID="sentry-trend-14d">
        <Text style={[styles.trendOption, value === "14d" ? styles.trendOptionActive : null]}>
          14d
        </Text>
      </Pressable>
    </View>
  );
}

function SortItem({
  sort,
  selected,
  onPick,
}: {
  sort: IssueSort;
  selected: boolean;
  onPick: (sort: IssueSort) => void;
}) {
  const { t } = useTranslation();
  const pick = useCallback(() => onPick(sort), [onPick, sort]);
  return (
    <DropdownMenuItem onSelect={pick} selected={selected} testID={`sentry-sort-${sort}`}>
      {t(`sentryCockpit.issues.sort.${sort}`)}
    </DropdownMenuItem>
  );
}

function SortPicker({
  value,
  onChange,
}: {
  value: IssueSort;
  onChange: (sort: IssueSort) => void;
}) {
  const { t } = useTranslation();
  return (
    <DropdownMenu>
      <DropdownTrigger style={styles.sortTrigger} testID="sentry-issue-sort">
        <Text style={styles.sortLabel}>{t("sentryCockpit.issues.sort.label")}</Text>
        <Text style={styles.sortValue}>{t(`sentryCockpit.issues.sort.${value}`)}</Text>
      </DropdownTrigger>
      <DropdownMenuContent align="end" width={200}>
        {ISSUE_SORTS.map((sort) => (
          <SortItem key={sort} sort={sort} selected={sort === value} onPick={onChange} />
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function BulkHeader({
  count,
  allSelected,
  onToggleAll,
  onAction,
  pending,
  archived,
}: {
  count: number;
  allSelected: boolean;
  onToggleAll: () => void;
  onAction: (action: IssueAction) => void;
  pending: boolean;
  archived: boolean;
}) {
  const { t } = useTranslation();
  const resolve = useCallback(() => onAction({ kind: "resolve" }), [onAction]);
  const archive = useCallback(() => onAction({ kind: "archive" }), [onAction]);
  const unresolve = useCallback(() => onAction({ kind: "unresolve" }), [onAction]);
  const nextRelease = useCallback(() => onAction({ kind: "resolveInNextRelease" }), [onAction]);
  const bookmark = useCallback(() => onAction({ kind: "bookmark", value: true }), [onAction]);
  return (
    <View style={styles.bulk} testID="sentry-bulk-actions">
      <SelectBox
        checked={allSelected}
        onPress={onToggleAll}
        label={t("sentryCockpit.issues.selectAll")}
      />
      <Button
        size="sm"
        variant="secondary"
        leftIcon={Check}
        onPress={resolve}
        disabled={pending}
        testID="sentry-bulk-resolve"
      >
        {t("sentryCockpit.triage.resolve")}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        onPress={nextRelease}
        disabled={pending}
        testID="sentry-bulk-next-release"
      >
        {t("sentryCockpit.triage.resolveInNextRelease")}
      </Button>
      {archived ? (
        <Button
          size="sm"
          variant="secondary"
          onPress={unresolve}
          disabled={pending}
          testID="sentry-bulk-unresolve"
        >
          {t("sentryCockpit.triage.unresolve")}
        </Button>
      ) : (
        <Button
          size="sm"
          variant="secondary"
          onPress={archive}
          disabled={pending}
          testID="sentry-bulk-archive"
        >
          {t("sentryCockpit.triage.archive")}
        </Button>
      )}
      <Button
        size="sm"
        variant="ghost"
        leftIcon={Bookmark}
        onPress={bookmark}
        disabled={pending}
        testID="sentry-bulk-bookmark"
      >
        {t("sentryCockpit.triage.bookmark")}
      </Button>
      <Text style={styles.bulkCount}>{t("sentryCockpit.issues.selected", { count })}</Text>
    </View>
  );
}

function IssueTitle({ issue, lines }: { issue: SentryIssue; lines: number }) {
  const type = issue.metadata.type?.trim();
  const value = issue.metadata.value?.trim();
  if (type && value) {
    return (
      <Text style={styles.title} numberOfLines={lines}>
        <Text style={styles.titleType}>{type}</Text>
        <Text style={styles.titleValue}>{` ${value}`}</Text>
      </Text>
    );
  }
  return (
    <Text style={[styles.title, styles.titleType]} numberOfLines={lines}>
      {issue.title}
    </Text>
  );
}

function IssueMeta({ issue }: { issue: SentryIssue }) {
  const { t } = useTranslation();
  return (
    <View style={styles.meta}>
      <ProjectBadge slug={issue.project.slug} hideName size={14} />
      <Text style={styles.shortId} numberOfLines={1}>
        {issue.shortId}
      </Text>
      {issue.isUnhandled ? (
        <Tag label={t("sentryCockpit.issues.unhandled")} color="#F55459" />
      ) : null}
      {issue.substatus === "new" ? <Tag label={t("sentryCockpit.issues.substatus.new")} /> : null}
      {issue.substatus === "regressed" ? (
        <Tag label={t("sentryCockpit.issues.substatus.regressed")} />
      ) : null}
      {issue.substatus === "escalating" ? (
        <Tag label={t("sentryCockpit.issues.substatus.escalating")} color="#FF7738" />
      ) : null}
      {issue.numComments > 0 ? (
        <View style={styles.metaIcon}>
          <ThemedComment size={12} uniProps={mutedIcon} />
          <Text style={styles.metaText}>{issue.numComments}</Text>
        </View>
      ) : null}
      {issue.isBookmarked ? <ThemedBookmark size={12} uniProps={mutedIcon} /> : null}
      {issue.culprit ? (
        <Text style={styles.culprit} numberOfLines={1}>
          {issue.culprit}
        </Text>
      ) : null}
    </View>
  );
}

function IssueRow({
  issue,
  compact,
  selectable,
  selected,
  onToggle,
  onOpen,
}: {
  issue: SentryIssue;
  compact: boolean;
  selectable: boolean;
  selected: boolean;
  onToggle: (id: string) => void;
  onOpen: (issue: SentryIssue) => void;
}) {
  const { t } = useTranslation();
  const ago = useAgo();
  const press = useCallback(() => onOpen(issue), [issue, onOpen]);
  const toggle = useCallback(() => onToggle(issue.id), [issue.id, onToggle]);
  const resolved = issue.status === "resolved";
  if (compact) {
    return (
      <Pressable
        onPress={press}
        style={styles.phoneRow}
        accessibilityRole="button"
        testID={`sentry-issue-${issue.shortId}`}
      >
        <LevelMarker level={issue.level} height={34} />
        <View style={styles.phoneMain}>
          <IssueTitle issue={issue} lines={2} />
          <IssueMeta issue={issue} />
          <Text style={styles.phoneStats} numberOfLines={1}>
            {t("sentryCockpit.issues.phoneStats", {
              events: formatCount(issue.count),
              users: formatCount(issue.userCount),
              lastSeen: ago(issue.lastSeen_ms),
            })}
          </Text>
        </View>
      </Pressable>
    );
  }
  return (
    <View style={[styles.rowWrap, selected ? styles.rowSelected : null]}>
      {selectable ? <SelectBox checked={selected} onPress={toggle} label={issue.shortId} /> : null}
      <Pressable
        onPress={press}
        style={styles.row}
        accessibilityRole="button"
        accessibilityLabel={issue.title}
        testID={`sentry-issue-${issue.shortId}`}
      >
        <View style={styles.issueCell}>
          <LevelMarker level={issue.level} height={16} />
          <View style={styles.issueText}>
            <View style={styles.titleLine}>
              <IssueTitle issue={issue} lines={1} />
              {resolved ? <ThemedCheck size={14} uniProps={mutedIcon} /> : null}
            </View>
            <IssueMeta issue={issue} />
          </View>
        </View>
        <Text style={[styles.num, styles.colLastSeen]} numberOfLines={1}>
          {ago(issue.lastSeen_ms)}
        </Text>
        <Text style={[styles.num, styles.colAge]} numberOfLines={1}>
          {ago(issue.firstSeen_ms).replace(/ ago$/, "")}
        </Text>
        <View style={[styles.trendCell, styles.colTrend]}>
          <MiniBars
            stats={issue.stats}
            color={CATEGORICAL[0]}
            testID={`sentry-issue-trend-${issue.shortId}`}
          />
        </View>
        <Text style={[styles.num, styles.count, styles.colCount]} numberOfLines={1}>
          {formatCount(issue.count)}
        </Text>
        <Text style={[styles.num, styles.count, styles.colCount]} numberOfLines={1}>
          {formatCount(issue.userCount)}
        </Text>
        <View style={[styles.assignee, styles.colAssignee]}>
          {issue.assignedTo ? (
            <Avatar name={issue.assignedTo.name} team={issue.assignedTo.type === "team"} />
          ) : (
            <View
              style={styles.unassigned}
              accessibilityLabel={t("sentryCockpit.issues.unassigned")}
            />
          )}
        </View>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  root: { flex: 1, minHeight: 0, gap: theme.spacing[3] },
  tabScroll: { paddingRight: theme.spacing[4] },
  searchRow: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  scroll: { flex: 1 },
  scrollContent: { paddingBottom: theme.spacing[6] },
  pad: { padding: theme.spacing[3] },
  bulk: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    minHeight: 38,
    paddingHorizontal: theme.spacing[4],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    backgroundColor: theme.colors.surface2,
  },
  bulkCount: { marginLeft: "auto", fontSize: 13, color: theme.colors.foregroundMuted },
  selectBox: { width: 20, alignItems: "center", justifyContent: "center" },
  trendHead: { width: COL_TREND, flexDirection: "row", alignItems: "center", gap: 8 },
  trendLabel: {
    fontSize: 12,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foregroundMuted,
    textTransform: "uppercase",
    marginRight: "auto",
  },
  trendOption: { fontSize: 12, color: theme.colors.foregroundMuted },
  trendOptionActive: {
    color: theme.colors.foreground,
    fontWeight: theme.fontWeight.semibold,
    textDecorationLine: "underline",
  },
  sortTrigger: {
    height: 36,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  sortLabel: { fontSize: 13, color: theme.colors.foregroundMuted },
  sortValue: { fontSize: 13, fontWeight: theme.fontWeight.medium, color: theme.colors.foreground },
  rowWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    paddingLeft: theme.spacing[4],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  rowSelected: { backgroundColor: theme.colors.selectedRow },
  row: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    minHeight: 66,
    paddingVertical: theme.spacing[2],
    paddingRight: theme.spacing[4],
  },
  issueCell: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "flex-start", gap: 8 },
  issueText: { flex: 1, minWidth: 0, gap: 4 },
  titleLine: { flexDirection: "row", alignItems: "center", gap: 6 },
  title: { flexShrink: 1, fontSize: 14, color: theme.colors.foreground },
  titleType: { fontWeight: theme.fontWeight.semibold, color: theme.colors.foreground },
  titleValue: { color: theme.colors.foregroundMuted },
  meta: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "nowrap", minWidth: 0 },
  shortId: { fontSize: 12, color: theme.colors.foregroundMuted, fontFamily: theme.fontFamily.mono },
  metaIcon: { flexDirection: "row", alignItems: "center", gap: 2 },
  metaText: { fontSize: 12, color: theme.colors.foregroundMuted },
  culprit: { flexShrink: 1, fontSize: 12, color: theme.colors.foregroundMuted },
  num: {
    fontSize: 13,
    color: theme.colors.foregroundMuted,
    textAlign: "right",
    fontVariant: ["tabular-nums"],
  },
  count: { fontSize: 14, color: theme.colors.foreground },
  trendCell: { height: 32 },
  assignee: { alignItems: "center", justifyContent: "center" },
  unassigned: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: theme.colors.foregroundExtraMuted,
  },
  phoneRow: {
    flexDirection: "row",
    gap: 10,
    paddingVertical: theme.spacing[3],
    paddingHorizontal: theme.spacing[3],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  phoneMain: { flex: 1, minWidth: 0, gap: 4 },
  phoneStats: { fontSize: 12, color: theme.colors.foregroundMuted, fontVariant: ["tabular-nums"] },
  emptyBox: { alignItems: "center", paddingVertical: theme.spacing[8], gap: theme.spacing[1] },
  emptyTitle: {
    fontSize: 16,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  pager: {
    flexDirection: "row",
    alignItems: "center",
    paddingTop: theme.spacing[3],
    gap: theme.spacing[2],
  },
  pagerText: { flex: 1, fontSize: 13, color: theme.colors.foregroundMuted },
  pagerButtons: { flexDirection: "row", gap: 4 },
  pagerButton: {
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  disabled: { opacity: 0.4 },
  colLastSeen: { width: COL_LAST_SEEN },
  colAge: { width: COL_AGE },
  colTrend: { width: COL_TREND },
  colCount: { width: COL_COUNT },
  colAssignee: { width: COL_ASSIGNEE },
}));
