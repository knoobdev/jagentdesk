import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import type { SignozMetric } from "@jagentdesk/protocol/signoz/rpc-schemas";
import type { Theme } from "../../../../packages/app/src/plugins/builtin/host-api";
import { TimeSeriesChart } from "./charts";
import type { CockpitContext } from "./context";
import { useSignoz } from "./data";
import { seriesStats, formatUnitValue } from "./model";
import {
  Card,
  EmptyText,
  ErrorState,
  LoadingState,
  Picker,
  SearchField,
  useEntityActionsNode,
} from "./ui";

// The SigNoz v5 metric aggregations the query builder offers for each metric type.
const TIME_AGGREGATIONS: Record<string, readonly string[]> = {
  sum: ["rate", "increase", "sum", "avg", "min", "max", "count", "latest"],
  gauge: ["avg", "sum", "min", "max", "count", "latest", "count_distinct"],
  histogram: [],
  exponentialhistogram: [],
};
const SPACE_AGGREGATIONS: Record<string, readonly string[]> = {
  sum: ["sum", "avg", "min", "max"],
  gauge: ["avg", "sum", "min", "max"],
  histogram: ["p50", "p75", "p90", "p95", "p99"],
  exponentialhistogram: ["p50", "p75", "p90", "p95", "p99"],
};

function metricKind(metric: SignozMetric | null): string {
  return (metric?.type ?? "gauge").toLowerCase().replace(/[^a-z]/g, "");
}

/** Metrics (spec 43.3): find a metric, pick its aggregation and group by, chart it. */
export function MetricsSection({ ctx }: { ctx: CockpitContext }) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [metric, setMetric] = useState<SignozMetric | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  const list = useSignoz(ctx.serverId, "signoz.metrics.list.request", {
    connectionId: ctx.connectionId,
    start_ms: ctx.range.start_ms,
    end_ms: ctx.range.end_ms,
    ...(query ? { search: query } : {}),
    limit: 100,
  });
  const metrics = list.data?.metrics ?? [];
  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
      <View style={ctx.compact ? styles.stack : styles.split} testID="signoz-metrics">
        <View style={ctx.compact ? styles.listCompact : styles.list}>
          <SearchField
            value={search}
            onChangeText={setSearch}
            placeholder={t("signozCockpit.metrics.search")}
            compact={ctx.compact}
            testID="signoz-metrics-search"
          />
          {list.error ? (
            <ErrorState serverId={ctx.serverId} error={list.error} onRetry={list.reload} />
          ) : null}
          {list.loading ? <LoadingState /> : null}
          {list.data && metrics.length === 0 ? (
            <EmptyText text={t("signozCockpit.metrics.empty")} />
          ) : null}
          <View style={ctx.compact ? styles.metricScrollCompact : null}>
            {metrics.map((entry) => (
              <MetricRow
                key={entry.name}
                metric={entry}
                selected={entry.name === metric?.name}
                onPick={setMetric}
              />
            ))}
          </View>
        </View>
        <View style={styles.chartColumn}>
          {metric ? (
            // Keyed by name: a new metric starts from the daemon's default aggregations.
            <MetricChart key={metric.name} ctx={ctx} metric={metric} />
          ) : (
            <EmptyText text={t("signozCockpit.metrics.pick")} testID="signoz-metrics-pick" />
          )}
        </View>
      </View>
    </ScrollView>
  );
}

function describeQuery(input: {
  timeAggregation: string | null;
  spaceAggregation: string | null;
  groupBy: string | null;
  filter: string;
}): string {
  const parts = [[input.timeAggregation, input.spaceAggregation].filter(Boolean).join(" / ")];
  if (input.groupBy) parts.push(`by ${input.groupBy}`);
  if (input.filter) parts.push(`where ${input.filter}`);
  return parts.filter(Boolean).join(" ");
}

function MetricChart({ ctx, metric }: { ctx: CockpitContext; metric: SignozMetric }) {
  const { t } = useTranslation();
  // Unset aggregations take the daemon's per-type defaults (monotonic sums → rate + sum, …).
  const [timeAggregation, setTimeAggregation] = useState<string | null>(null);
  const [spaceAggregation, setSpaceAggregation] = useState<string | null>(null);
  const [groupBy, setGroupBy] = useState<string | null>(null);
  const [filterDraft, setFilterDraft] = useState("");
  const [filter, setFilter] = useState("");
  const kind = metricKind(metric);
  const timeOptions = TIME_AGGREGATIONS[kind] ?? TIME_AGGREGATIONS.gauge;
  const spaceOptions = SPACE_AGGREGATIONS[kind] ?? SPACE_AGGREGATIONS.gauge;
  const keys = useSignoz(ctx.serverId, "signoz.fields.keys.request", {
    connectionId: ctx.connectionId,
    signal: "metrics",
    metricName: metric.name,
    limit: 50,
  });
  const keyNames = useMemo(() => (keys.data?.keys ?? []).map((key) => key.name), [keys.data]);
  const result = useSignoz(ctx.serverId, "signoz.metrics.query.request", {
    connectionId: ctx.connectionId,
    start_ms: ctx.range.start_ms,
    end_ms: ctx.range.end_ms,
    metricName: metric.name,
    ...(timeAggregation ? { timeAggregation } : {}),
    ...(spaceAggregation ? { spaceAggregation } : {}),
    ...(groupBy ? { groupBy: [groupBy] } : {}),
    ...(filter ? { filter } : {}),
    step_s: ctx.step_s,
    requestType: "time_series",
  });
  const unit = metric.unit;
  const series = result.data?.result?.series;
  const subject = useMemo(() => {
    const values = (series ?? [])
      .slice(0, 5)
      .map(
        (entry) =>
          `${entry.label || metric.name}: avg ${formatUnitValue(seriesStats(entry).avg, unit)}`,
      )
      .join("; ");
    const query = describeQuery({ timeAggregation, spaceAggregation, groupBy, filter });
    return { kind: "metric" as const, name: metric.name, summary: `${query} — ${values}` };
  }, [filter, groupBy, metric.name, series, spaceAggregation, timeAggregation, unit]);
  const applyFilter = useCallback(() => setFilter(filterDraft.trim()), [filterDraft]);
  const actionsNode = useEntityActionsNode({
    serverId: ctx.serverId,
    webUrl: null,
    subject,
    connectionName: ctx.connection.name,
    rangeLabel: ctx.rangeLabel,
    compact: true,
  });
  return (
    <Card title={metric.name} testID="signoz-metric-chart" actions={actionsNode}>
      {metric.description ? <Text style={styles.description}>{metric.description}</Text> : null}
      <Text style={styles.meta}>
        {[metric.type, metric.unit, metric.temporality].filter(Boolean).join(" · ")}
      </Text>
      <View style={styles.controls}>
        {timeOptions.length > 0 ? (
          <Picker
            label={t("signozCockpit.metrics.timeAggregation")}
            value={timeAggregation}
            options={timeOptions}
            onPick={setTimeAggregation}
            noneLabel={t("signozCockpit.metrics.defaultAggregation")}
            testID="signoz-metrics-time-agg"
          />
        ) : null}
        <Picker
          label={t("signozCockpit.metrics.spaceAggregation")}
          value={spaceAggregation}
          options={spaceOptions}
          onPick={setSpaceAggregation}
          noneLabel={t("signozCockpit.metrics.defaultAggregation")}
          testID="signoz-metrics-space-agg"
        />
        <Picker
          label={t("signozCockpit.metrics.groupBy")}
          value={groupBy}
          options={keyNames}
          onPick={setGroupBy}
          noneLabel={t("signozCockpit.metrics.noGrouping")}
          testID="signoz-metrics-group-by"
        />
      </View>
      <SearchField
        value={filterDraft}
        onChangeText={setFilterDraft}
        onSubmit={applyFilter}
        placeholder={t("signozCockpit.metrics.filterPlaceholder")}
        compact
        mono
        testID="signoz-metrics-filter"
      />
      {result.error ? (
        <ErrorState serverId={ctx.serverId} error={result.error} onRetry={result.reload} />
      ) : null}
      {result.loading ? <LoadingState /> : null}
      {series ? <TimeSeriesChart series={series} unit={unit} height={240} /> : null}
    </Card>
  );
}

function MetricRow({
  metric,
  selected,
  onPick,
}: {
  metric: SignozMetric;
  selected: boolean;
  onPick: (metric: SignozMetric) => void;
}) {
  const pick = useCallback(() => onPick(metric), [metric, onPick]);
  return (
    <Pressable
      onPress={pick}
      style={[styles.metricRow, selected ? styles.metricRowSelected : null]}
      accessibilityRole="button"
      accessibilityLabel={metric.name}
      testID={`signoz-metric-${metric.name}`}
    >
      <Text style={styles.metricName} numberOfLines={1}>
        {metric.name}
      </Text>
      <Text style={styles.metricType} numberOfLines={1}>
        {metric.type}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  scroll: { flex: 1 },
  scrollContent: { paddingBottom: theme.spacing[8] },
  split: { flexDirection: "row", alignItems: "flex-start", gap: theme.spacing[4] },
  stack: { gap: theme.spacing[4] },
  list: { width: 320, gap: theme.spacing[2] },
  listCompact: { gap: theme.spacing[2] },
  metricScrollCompact: { maxHeight: 280, overflow: "hidden" },
  chartColumn: { flex: 1, minWidth: 0 },
  metricRow: {
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: theme.spacing[2],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  metricRowSelected: { backgroundColor: theme.colors.selectedRow, borderRadius: 8 },
  metricName: { fontSize: 13, color: theme.colors.foreground, fontFamily: theme.fontFamily.mono },
  metricType: { fontSize: 12, color: theme.colors.foregroundMuted },
  description: { fontSize: 13, color: theme.colors.foreground },
  meta: { fontSize: 12, color: theme.colors.foregroundMuted },
  controls: { flexDirection: "row", flexWrap: "wrap", gap: theme.spacing[3] },
}));
