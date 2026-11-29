import { useCallback, useMemo, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import {
  inlineUnistylesStyle,
  type Theme,
} from "../../../../packages/app/src/plugins/builtin/host-api";
import { TimeSeriesChart, useWidth } from "./charts";
import type { CockpitContext } from "./context";
import { formatCount, formatDuration, intervalForRange, keyed } from "./model";
import { useSpanSeries, useTraces } from "./queries";
import { IssueSearchBar } from "./search";
import { useCockpitActions, useCockpitView } from "./store";
import { TraceView } from "./trace-view";
import type { TraceRow } from "./types";
import {
  CATEGORICAL,
  ColumnHeader,
  EmptyText,
  ErrorState,
  HeaderCell,
  InlinePicker,
  LoadingState,
  ProjectBadge,
  TableFrame,
  TableRow,
  categoricalColor,
  useAgo,
} from "./ui";

const SPAN_SEARCH_KEYS = [
  "span.op",
  "span.description",
  "span.duration",
  "span.status",
  "transaction",
  "project",
  "trace",
  "is_transaction",
  "release",
  "user.email",
  "browser.name",
];

const Y_AXES = [
  "count(span.duration)",
  "avg(span.duration)",
  "p75(span.duration)",
  "p95(span.duration)",
] as const;

/** Traces: Sentry's Explore → Traces, or one trace's waterfall when one is open. */
export function TracesSection({ ctx }: { ctx: CockpitContext }) {
  const view = useCockpitView(ctx.serverId);
  if (view.traceId) return <TraceView ctx={ctx} traceId={view.traceId} />;
  return <TraceExplorer ctx={ctx} />;
}

function TraceExplorer({ ctx }: { ctx: CockpitContext }) {
  const { t } = useTranslation();
  const { openTrace } = useCockpitActions(ctx.serverId);
  const [query, setQuery] = useState("");
  const [yAxis, setYAxis] = useState<string>(Y_AXES[0]);
  const interval = intervalForRange(ctx.range);
  const series = useSpanSeries(ctx, query, yAxis, interval);
  const traces = useTraces(ctx, query);
  const yOptions = useMemo(() => Y_AXES.map((value) => ({ value, label: value })), []);
  const isDuration = yAxis !== Y_AXES[0];
  const format = useCallback(
    (value: number) => (isDuration ? formatDuration(value) : formatCount(value)),
    [isDuration],
  );
  const open = useCallback((row: TraceRow) => openTrace(row.traceId), [openTrace]);
  const rows = traces.data ?? [];
  const maxDuration = rows.reduce((max, row) => Math.max(max, row.duration_ms), 0);
  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.root} testID="sentry-traces">
      <View style={styles.queryRow}>
        <IssueSearchBar
          value={query}
          onSubmit={setQuery}
          compact={ctx.compact}
          placeholder={t("sentryCockpit.traces.searchPlaceholder")}
          extraKeys={SPAN_SEARCH_KEYS}
          testID="sentry-span-search"
        />
      </View>
      <View style={styles.panel} testID="sentry-span-chart">
        <View style={styles.panelHead}>
          <Text style={styles.panelTitle}>{yAxis}</Text>
          <InlinePicker
            label={t("sentryCockpit.traces.visualize")}
            value={yAxis}
            options={yOptions}
            onPick={setYAxis}
            testID="sentry-span-yaxis"
          />
        </View>
        {series.loading ? <LoadingState /> : null}
        {series.error ? (
          <ErrorState serverId={ctx.serverId} error={series.error} onRetry={series.reload} />
        ) : null}
        {series.data ? (
          <TimeSeriesChart
            series={series.data}
            variant={isDuration ? "line" : "bar"}
            format={format}
            height={ctx.compact ? 140 : 180}
            domain={ctx.range}
            colors={[CATEGORICAL[0]]}
          />
        ) : null}
      </View>
      <Text style={styles.tableTitle}>{t("sentryCockpit.traces.traceSamples")}</Text>
      <TableFrame testID="sentry-trace-table">
        {ctx.compact ? null : (
          <ColumnHeader>
            <HeaderCell label={t("sentryCockpit.traces.columns.traceId")} width={96} />
            <HeaderCell label={t("sentryCockpit.traces.columns.root")} flex={2} />
            <HeaderCell label={t("sentryCockpit.traces.columns.spans")} width={80} align="right" />
            <HeaderCell label={t("sentryCockpit.traces.columns.timeline")} flex={1} />
            <HeaderCell
              label={t("sentryCockpit.traces.columns.duration")}
              width={96}
              align="right"
            />
            <HeaderCell
              label={t("sentryCockpit.traces.columns.timestamp")}
              width={110}
              align="right"
            />
          </ColumnHeader>
        )}
        {traces.loading ? <LoadingState /> : null}
        {traces.error ? (
          <View style={styles.pad}>
            <ErrorState serverId={ctx.serverId} error={traces.error} onRetry={traces.reload} />
          </View>
        ) : null}
        {!traces.loading && !traces.error && rows.length === 0 ? (
          <EmptyText text={t("sentryCockpit.traces.empty")} />
        ) : null}
        {rows.map((row) => (
          <TraceRowView
            key={row.traceId}
            row={row}
            onOpen={open}
            compact={ctx.compact}
            maxDuration={maxDuration}
          />
        ))}
      </TableFrame>
    </ScrollView>
  );
}

/** Sentry's trace breakdown bar: each project's slice of the trace, on the trace's own clock. */
function Breakdown({ row }: { row: TraceRow }) {
  const [width, onLayout] = useWidth();
  const total = Math.max(1, row.duration_ms);
  return (
    <View style={styles.breakdown} onLayout={onLayout}>
      {width > 0
        ? keyed(row.breakdown, (slice) => `${slice.project}-${slice.start_ms}`).map(
            ({ item: slice, key }) => (
              <View
                key={key}
                style={[
                  styles.breakdownSlice,
                  inlineUnistylesStyle({
                    left: ((slice.start_ms - row.start_ms) / total) * width,
                    width: Math.max(2, (slice.duration_ms / total) * width),
                    backgroundColor: categoricalColor(slice.project),
                  }),
                ]}
              />
            ),
          )
        : null}
    </View>
  );
}

function TraceRowView({
  row,
  onOpen,
  compact,
  maxDuration,
}: {
  row: TraceRow;
  onOpen: (row: TraceRow) => void;
  compact: boolean;
  maxDuration: number;
}) {
  const { t } = useTranslation();
  const ago = useAgo();
  const press = useCallback(() => onOpen(row), [onOpen, row]);
  if (compact) {
    return (
      <TableRow onPress={press} twoLine testID={`sentry-trace-${row.traceId}`}>
        <View style={styles.phoneCell}>
          <View style={styles.rootCell}>
            {row.project ? <ProjectBadge slug={row.project} hideName size={14} /> : null}
            <Text style={styles.rootName} numberOfLines={1}>
              {row.rootName}
            </Text>
          </View>
          <Text style={styles.muted} numberOfLines={1}>
            {t("sentryCockpit.traces.phoneMeta", {
              duration: formatDuration(row.duration_ms),
              spans: formatCount(row.spanCount),
              when: ago(row.start_ms),
            })}
          </Text>
        </View>
      </TableRow>
    );
  }
  return (
    <TableRow onPress={press} testID={`sentry-trace-${row.traceId}`}>
      <Text style={[styles.mono, styles.colId]} numberOfLines={1}>
        {row.traceId.slice(0, 8)}
      </Text>
      <View style={[styles.rootCell, styles.colRoot]}>
        {row.project ? <ProjectBadge slug={row.project} hideName size={16} /> : null}
        <Text style={styles.rootName} numberOfLines={1}>
          {row.rootOp ? <Text style={styles.muted}>{`${row.rootOp} — `}</Text> : null}
          {row.rootName}
        </Text>
        {row.errorCount > 0 ? (
          <Text style={styles.errors}>
            {t("sentryCockpit.traces.errors", { count: row.errorCount })}
          </Text>
        ) : null}
      </View>
      <Text style={[styles.num, styles.colSpans]}>{formatCount(row.spanCount)}</Text>
      <View style={styles.colTimeline}>
        <View
          style={[
            styles.durationTrack,
            inlineUnistylesStyle({
              width:
                `${Math.max(4, (row.duration_ms / Math.max(1, maxDuration)) * 100)}%` as `${number}%`,
            }),
          ]}
        >
          <Breakdown row={row} />
        </View>
      </View>
      <Text style={[styles.num, styles.colDuration]}>{formatDuration(row.duration_ms)}</Text>
      <Text style={[styles.numMuted, styles.colWhen]}>{ago(row.start_ms)}</Text>
    </TableRow>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  scroll: { flex: 1 },
  root: { gap: theme.spacing[3], paddingBottom: theme.spacing[8] },
  queryRow: { flexDirection: "row", gap: theme.spacing[2], zIndex: 10 },
  panel: {
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 10,
    padding: theme.spacing[3],
    gap: theme.spacing[2],
    backgroundColor: theme.colors.surface1,
  },
  panelHead: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  panelTitle: {
    flex: 1,
    fontSize: 14,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
    fontFamily: theme.fontFamily.mono,
  },
  tableTitle: {
    fontSize: 15,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
    marginTop: theme.spacing[2],
  },
  pad: { padding: theme.spacing[3] },
  phoneCell: { flex: 1, gap: 4, minWidth: 0 },
  rootCell: { flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 },
  rootName: { flexShrink: 1, fontSize: 14, color: theme.colors.foreground },
  errors: { fontSize: 12, color: "#F55459" },
  muted: { color: theme.colors.foregroundMuted, fontSize: 12 },
  mono: { fontSize: 13, fontFamily: theme.fontFamily.mono, color: theme.colors.foreground },
  num: {
    fontSize: 14,
    textAlign: "right",
    color: theme.colors.foreground,
    fontVariant: ["tabular-nums"],
  },
  numMuted: { fontSize: 13, textAlign: "right", color: theme.colors.foregroundMuted },
  colId: { width: 96 },
  colRoot: { flex: 2 },
  colSpans: { width: 80 },
  colTimeline: { flex: 1, justifyContent: "center" },
  colDuration: { width: 96 },
  colWhen: { width: 110 },
  durationTrack: {
    height: 12,
    borderRadius: 2,
    overflow: "hidden",
    backgroundColor: theme.colors.surface2,
  },
  breakdown: { flex: 1, height: 12 },
  breakdownSlice: { position: "absolute", top: 0, bottom: 0 },
}));
