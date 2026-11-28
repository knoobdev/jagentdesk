import { useCallback, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import type {
  SignozOperationRow,
  SignozServiceRow,
  SignozTraceRow,
} from "@jagentdesk/protocol/signoz/rpc-schemas";
import type { Theme } from "../../../../packages/app/src/plugins/builtin/host-api";
import { Sparkline, TimeSeriesChart } from "./charts";
import type { CockpitContext } from "./context";
import { useSignoz } from "./data";
import { formatClock, formatCompact, formatDuration, formatPercent, formatRate } from "./model";
import { useCockpitActions } from "./store";
import {
  Card,
  Cell,
  ColumnHeader,
  DetailHeader,
  EmptyText,
  EntityActions,
  ErrorState,
  HeaderCell,
  LoadingState,
  SearchField,
  TableRow,
} from "./ui";

const COLUMN = { p99: 104, avg: 104, error: 96, ops: 96, calls: 96, trend: 96 } as const;

/** Services (spec 43.3): RED per service for the window, then a service's own page. */
export function ServicesSection({ ctx, service }: { ctx: CockpitContext; service: string | null }) {
  return service ? <ServiceDetail ctx={ctx} service={service} /> : <ServicesList ctx={ctx} />;
}

function useServices(ctx: CockpitContext) {
  return useSignoz(ctx.serverId, "signoz.services.list.request", {
    connectionId: ctx.connectionId,
    start_ms: ctx.range.start_ms,
    end_ms: ctx.range.end_ms,
  });
}

/** Entry-point span counts per service and step, for the trend column. */
function useServiceTrends(ctx: CockpitContext): Map<string, (number | null)[]> {
  const load = useSignoz(ctx.serverId, "signoz.query.aggregate.request", {
    connectionId: ctx.connectionId,
    start_ms: ctx.range.start_ms,
    end_ms: ctx.range.end_ms,
    signal: "traces",
    aggregations: ["count()"],
    groupBy: ["service.name"],
    filter: "isEntryPoint = true",
    requestType: "time_series",
    step_s: ctx.step_s,
  });
  return useMemo(() => {
    const map = new Map<string, (number | null)[]>();
    for (const series of load.data?.result?.series ?? []) {
      const name = series.labels["service.name"] ?? series.label;
      map.set(
        name,
        series.points.map((point) => point.v),
      );
    }
    return map;
  }, [load.data]);
}

function ServicesList({ ctx }: { ctx: CockpitContext }) {
  const { t } = useTranslation();
  const { openService } = useCockpitActions(ctx.serverId);
  const [search, setSearch] = useState("");
  const load = useServices(ctx);
  const trends = useServiceTrends(ctx);
  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const all = load.data?.services ?? [];
    return needle ? all.filter((row) => row.name.toLowerCase().includes(needle)) : all;
  }, [load.data, search]);

  return (
    <View style={styles.section} testID="signoz-services">
      <SearchField
        value={search}
        onChangeText={setSearch}
        placeholder={t("signozCockpit.services.search")}
        compact={ctx.compact}
        testID="signoz-services-search"
      />
      {load.error ? (
        <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
      ) : null}
      {load.loading ? <LoadingState /> : null}
      {!load.loading && !load.error && rows.length === 0 ? (
        <EmptyText
          text={search ? t("signozCockpit.services.noMatch") : t("signozCockpit.services.empty")}
          testID="signoz-services-empty"
        />
      ) : null}
      {rows.length > 0 ? (
        <View>
          {ctx.compact ? null : (
            <ColumnHeader>
              <HeaderCell label={t("signozCockpit.services.columns.service")} flex={1} />
              <HeaderCell
                label={t("signozCockpit.services.columns.p99")}
                width={COLUMN.p99}
                align="right"
              />
              <HeaderCell
                label={t("signozCockpit.services.columns.avg")}
                width={COLUMN.avg}
                align="right"
              />
              <HeaderCell
                label={t("signozCockpit.services.columns.errorRate")}
                width={COLUMN.error}
                align="right"
              />
              <HeaderCell
                label={t("signozCockpit.services.columns.opsPerSec")}
                width={COLUMN.ops}
                align="right"
              />
              <HeaderCell
                label={t("signozCockpit.services.columns.calls")}
                width={COLUMN.calls}
                align="right"
              />
              <HeaderCell
                label={t("signozCockpit.services.columns.trend")}
                width={COLUMN.trend}
                align="right"
              />
            </ColumnHeader>
          )}
          {rows.map((row) => (
            <ServiceRow
              key={row.name}
              row={row}
              compact={ctx.compact}
              trend={trends.get(row.name) ?? null}
              onOpen={openService}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

function ServiceRow({
  row,
  compact,
  trend,
  onOpen,
}: {
  row: SignozServiceRow;
  compact: boolean;
  trend: (number | null)[] | null;
  onOpen: (service: string) => void;
}) {
  const { t } = useTranslation();
  const open = useCallback(() => onOpen(row.name), [onOpen, row.name]);
  const hasErrors = row.errorRate > 0;
  if (compact) {
    return (
      <TableRow
        onPress={open}
        twoLine
        testID={`signoz-service-${row.name}`}
        accessibilityLabel={row.name}
      >
        <View style={styles.twoLine}>
          <Text style={styles.name} numberOfLines={1}>
            {row.name}
          </Text>
          <Text style={[styles.secondLine, hasErrors ? styles.danger : null]} numberOfLines={1}>
            {t("signozCockpit.services.compactLine", {
              p99: formatDuration(row.p99_ms),
              errorRate: formatPercent(row.errorRate),
              ops: formatRate(row.callRate),
            })}
          </Text>
        </View>
      </TableRow>
    );
  }
  return (
    <TableRow onPress={open} testID={`signoz-service-${row.name}`} accessibilityLabel={row.name}>
      <Cell flex={1}>{row.name}</Cell>
      <Cell width={COLUMN.p99} align="right">
        {formatDuration(row.p99_ms)}
      </Cell>
      <Cell width={COLUMN.avg} align="right" muted>
        {formatDuration(row.avg_ms)}
      </Cell>
      <Cell width={COLUMN.error} align="right" danger={hasErrors}>
        {formatPercent(row.errorRate)}
      </Cell>
      <Cell width={COLUMN.ops} align="right">
        {formatRate(row.callRate)}
      </Cell>
      <Cell width={COLUMN.calls} align="right" muted>
        {formatCompact(row.calls)}
      </Cell>
      <View style={styles.trend}>
        {trend ? (
          <Sparkline values={trend} width={COLUMN.trend - 8} height={24} danger={false} />
        ) : null}
      </View>
    </TableRow>
  );
}

function ServiceDetail({ ctx, service }: { ctx: CockpitContext; service: string }) {
  const { t } = useTranslation();
  const { openService } = useCockpitActions(ctx.serverId);
  const back = useCallback(() => openService(null), [openService]);
  const services = useServices(ctx);
  const row = services.data?.services.find((entry) => entry.name === service) ?? null;
  const summary = row
    ? t("signozCockpit.services.summary", {
        p99: formatDuration(row.p99_ms),
        errorRate: formatPercent(row.errorRate),
        ops: formatRate(row.callRate),
        calls: formatCompact(row.calls),
      })
    : "";
  const webUrl = row?.webUrl ?? null;
  const subject = useMemo(
    () => ({ kind: "service" as const, name: service, webUrl: webUrl ?? "", summary }),
    [service, summary, webUrl],
  );
  const actions = useMemo(
    () => (
      <EntityActions
        serverId={ctx.serverId}
        webUrl={webUrl}
        subject={subject}
        connectionName={ctx.connection.name}
        rangeLabel={ctx.rangeLabel}
        compact={ctx.compact}
      />
    ),
    [ctx.compact, ctx.connection.name, ctx.rangeLabel, ctx.serverId, subject, webUrl],
  );
  return (
    <View style={styles.section} testID="signoz-service-detail">
      <DetailHeader
        backLabel={t("signozCockpit.sections.services")}
        onBack={back}
        title={service}
        subtitle={summary || null}
        actions={actions}
      />
      {row && !ctx.compact ? <ServiceStats row={row} /> : null}
      <ServiceCharts ctx={ctx} service={service} />
      <ServiceOperations ctx={ctx} service={service} />
      <ServiceRecentErrors ctx={ctx} service={service} />
    </View>
  );
}

function ServiceStats({ row }: { row: SignozServiceRow }) {
  const { t } = useTranslation();
  return (
    <View style={styles.statRow} testID="signoz-service-stats">
      <Stat label={t("signozCockpit.services.columns.p99")} value={formatDuration(row.p99_ms)} />
      <Stat label={t("signozCockpit.services.columns.avg")} value={formatDuration(row.avg_ms)} />
      <Stat
        label={t("signozCockpit.services.columns.errorRate")}
        value={formatPercent(row.errorRate)}
        danger={row.errorRate > 0}
      />
      <Stat
        label={t("signozCockpit.services.columns.opsPerSec")}
        value={formatRate(row.callRate)}
      />
      <Stat label={t("signozCockpit.services.columns.calls")} value={formatCompact(row.calls)} />
    </View>
  );
}

function ServiceCharts({ ctx, service }: { ctx: CockpitContext; service: string }) {
  const { t } = useTranslation();
  const overview = useSignoz(ctx.serverId, "signoz.service.overview.request", {
    connectionId: ctx.connectionId,
    start_ms: ctx.range.start_ms,
    end_ms: ctx.range.end_ms,
    service,
    step_s: ctx.step_s,
  });
  const cardStyle = ctx.compact ? styles.chartCardCompact : styles.chartCard;
  if (overview.error) {
    return <ErrorState serverId={ctx.serverId} error={overview.error} onRetry={overview.reload} />;
  }
  return (
    <View style={styles.chartGrid}>
      <Card
        title={t("signozCockpit.services.latency")}
        style={cardStyle}
        testID="signoz-service-latency"
      >
        {overview.loading ? (
          <LoadingState />
        ) : (
          <TimeSeriesChart series={overview.data?.latency ?? []} unit="ms" />
        )}
      </Card>
      <Card
        title={t("signozCockpit.services.throughput")}
        style={cardStyle}
        testID="signoz-service-throughput"
      >
        {overview.loading ? (
          <LoadingState />
        ) : (
          <TimeSeriesChart series={overview.data?.throughput ?? []} unit="ops" />
        )}
      </Card>
      <Card
        title={t("signozCockpit.services.errorRate")}
        style={cardStyle}
        testID="signoz-service-errors"
      >
        {overview.loading ? (
          <LoadingState />
        ) : (
          <TimeSeriesChart
            series={overview.data?.errorRate ?? []}
            unit="percent"
            colorFor={dangerColor}
          />
        )}
      </Card>
    </View>
  );
}

function ServiceOperations({ ctx, service }: { ctx: CockpitContext; service: string }) {
  const { t } = useTranslation();
  const operations = useSignoz(ctx.serverId, "signoz.service.operations.request", {
    connectionId: ctx.connectionId,
    start_ms: ctx.range.start_ms,
    end_ms: ctx.range.end_ms,
    service,
  });
  const rows = operations.data?.operations ?? [];
  return (
    <Card title={t("signozCockpit.services.operations")} testID="signoz-service-operations">
      {operations.error ? <ErrorState serverId={ctx.serverId} error={operations.error} /> : null}
      {operations.loading ? <LoadingState /> : null}
      {operations.data && rows.length === 0 ? (
        <EmptyText text={t("signozCockpit.services.noOperations")} />
      ) : null}
      {rows.length > 0 && !ctx.compact ? (
        <ColumnHeader>
          <HeaderCell label={t("signozCockpit.services.columns.operation")} flex={1} />
          <HeaderCell label="P50" width={88} align="right" />
          <HeaderCell label="P95" width={88} align="right" />
          <HeaderCell label="P99" width={88} align="right" />
          <HeaderCell label={t("signozCockpit.services.columns.calls")} width={80} align="right" />
          <HeaderCell
            label={t("signozCockpit.services.columns.errorRate")}
            width={88}
            align="right"
          />
        </ColumnHeader>
      ) : null}
      {rows.map((operation) => (
        <OperationRow key={operation.name} operation={operation} compact={ctx.compact} />
      ))}
    </Card>
  );
}

function OperationRow({ operation, compact }: { operation: SignozOperationRow; compact: boolean }) {
  const rate = operation.calls > 0 ? (operation.errors / operation.calls) * 100 : 0;
  if (compact) {
    return (
      <TableRow twoLine>
        <View style={styles.twoLine}>
          <Text style={styles.name} numberOfLines={1}>
            {operation.name}
          </Text>
          <Text style={[styles.secondLine, rate > 0 ? styles.danger : null]} numberOfLines={1}>
            {`P99 ${formatDuration(operation.p99_ms)} · ${formatCompact(operation.calls)} · ${formatPercent(rate)}`}
          </Text>
        </View>
      </TableRow>
    );
  }
  return (
    <TableRow testID={`signoz-operation-${operation.name}`}>
      <Cell flex={1}>{operation.name}</Cell>
      <Cell width={88} align="right" muted>
        {formatDuration(operation.p50_ms)}
      </Cell>
      <Cell width={88} align="right" muted>
        {formatDuration(operation.p95_ms)}
      </Cell>
      <Cell width={88} align="right">
        {formatDuration(operation.p99_ms)}
      </Cell>
      <Cell width={80} align="right">
        {formatCompact(operation.calls)}
      </Cell>
      <Cell width={88} align="right" danger={rate > 0}>
        {formatPercent(rate)}
      </Cell>
    </TableRow>
  );
}

function ServiceRecentErrors({ ctx, service }: { ctx: CockpitContext; service: string }) {
  const { t } = useTranslation();
  const { openTrace } = useCockpitActions(ctx.serverId);
  const errors = useSignoz(ctx.serverId, "signoz.traces.search.request", {
    connectionId: ctx.connectionId,
    start_ms: ctx.range.start_ms,
    end_ms: ctx.range.end_ms,
    service,
    status: "error",
    limit: 10,
  });
  return (
    <Card title={t("signozCockpit.services.recentErrors")} testID="signoz-service-recent-errors">
      {errors.error ? <ErrorState serverId={ctx.serverId} error={errors.error} /> : null}
      {errors.loading ? <LoadingState /> : null}
      {errors.data && errors.data.traces.length === 0 ? (
        <EmptyText text={t("signozCockpit.services.noRecentErrors")} />
      ) : null}
      {(errors.data?.traces ?? []).map((trace) => (
        <ErrorTraceRow key={trace.traceId} trace={trace} onOpen={openTrace} />
      ))}
    </Card>
  );
}

function dangerColor() {
  return "danger" as const;
}

function ErrorTraceRow({
  trace,
  onOpen,
}: {
  trace: SignozTraceRow;
  onOpen: (traceId: string) => void;
}) {
  const open = useCallback(() => onOpen(trace.traceId), [onOpen, trace.traceId]);
  return (
    <TableRow
      onPress={open}
      testID={`signoz-error-trace-${trace.traceId}`}
      accessibilityLabel={trace.rootName}
    >
      <Cell width={76} muted>
        {formatClock(trace.timestamp_ms)}
      </Cell>
      <Cell flex={1}>{trace.rootName}</Cell>
      <Cell width={88} align="right">
        {formatDuration(trace.duration_ms)}
      </Cell>
      <Cell width={96} mono muted>
        {trace.traceId.slice(0, 10)}
      </Cell>
    </TableRow>
  );
}

function Stat({ label, value, danger }: { label: string; value: string; danger?: boolean }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={[styles.statValue, danger ? styles.danger : null]} selectable>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  section: { gap: theme.spacing[4] },
  twoLine: { flex: 1, gap: 2 },
  name: { fontSize: 14, fontWeight: theme.fontWeight.medium, color: theme.colors.foreground },
  secondLine: { fontSize: 12, color: theme.colors.foregroundMuted, fontVariant: ["tabular-nums"] },
  danger: { color: theme.colors.statusDanger },
  trend: { width: COLUMN.trend, alignItems: "flex-end" },
  chartGrid: { flexDirection: "row", flexWrap: "wrap", gap: theme.spacing[4] },
  chartCard: { flexGrow: 1, flexBasis: 360, minWidth: 320 },
  chartCardCompact: { width: "100%" },
  statRow: { flexDirection: "row", flexWrap: "wrap", gap: theme.spacing[3] },
  stat: {
    flexGrow: 1,
    flexBasis: 140,
    paddingVertical: theme.spacing[3],
    paddingHorizontal: theme.spacing[4],
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
    gap: 2,
  },
  statLabel: { fontSize: 12, color: theme.colors.foregroundMuted },
  statValue: {
    fontSize: 20,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
    fontVariant: ["tabular-nums"],
  },
}));
