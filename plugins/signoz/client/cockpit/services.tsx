import { useCallback, useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import type {
  SignozOperationRow,
  SignozServiceRow,
  SignozTraceRow,
} from "@jagentdesk/protocol/signoz/rpc-schemas";
import type { Theme } from "../../../../packages/app/src/plugins/builtin/host-api";
import { TimeSeriesChart } from "./charts";
import type { CockpitContext } from "./context";
import { useSignoz } from "./data";
import {
  fixed2,
  formatCompact,
  formatDuration,
  formatPercent,
  formatPreciseTime,
  formatRate,
  quoteValue,
} from "./model";
import { useCockpitActions } from "./store";
import {
  Card,
  Cell,
  ColumnHeader,
  DetailHeader,
  EmptyText,
  ErrorState,
  HeaderCell,
  LoadingState,
  SearchField,
  TableFooter,
  TableFrame,
  TableRow,
  sortRows,
  useEntityActionsNode,
  useSort,
} from "./ui";

/** Services (spec 43.3), like SigNoz's Services page and its per-service page. */
export function ServicesSection({ ctx, service }: { ctx: CockpitContext; service: string | null }) {
  return (
    <ScrollView style={styles.flex} contentContainerStyle={styles.content}>
      {service ? <ServiceDetail ctx={ctx} service={service} /> : <ServicesList ctx={ctx} />}
    </ScrollView>
  );
}

function useServices(ctx: CockpitContext) {
  return useSignoz(ctx.serverId, "signoz.services.list.request", {
    connectionId: ctx.connectionId,
    start_ms: ctx.range.start_ms,
    end_ms: ctx.range.end_ms,
  });
}

function ServicesList({ ctx }: { ctx: CockpitContext }) {
  const { t } = useTranslation();
  const { openService } = useCockpitActions(ctx.serverId);
  const [search, setSearch] = useState("");
  const [sort, toggleSort] = useSort(null);
  const load = useServices(ctx);
  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const all = load.data?.services ?? [];
    const filtered = needle ? all.filter((row) => row.name.toLowerCase().includes(needle)) : all;
    return sortRows(filtered, sort, {
      name: (row) => row.name,
      p99: (row) => row.p99_ms,
      errorRate: (row) => row.errorRate,
      ops: (row) => row.callRate,
    });
  }, [load.data, search, sort]);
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
        <TableFrame testID="signoz-services-table">
          {ctx.compact ? null : (
            <ColumnHeader>
              <HeaderCell
                label={t("signozCockpit.services.columns.application")}
                flex={2}
                sortKey="name"
                sort={sort}
                onSort={toggleSort}
              />
              <HeaderCell
                label={t("signozCockpit.services.columns.p99Ms")}
                flex={1.4}
                sortKey="p99"
                sort={sort}
                onSort={toggleSort}
              />
              <HeaderCell
                label={t("signozCockpit.services.columns.errorRatePct")}
                flex={1.4}
                sortKey="errorRate"
                sort={sort}
                onSort={toggleSort}
              />
              <HeaderCell
                label={t("signozCockpit.services.columns.opsPerSecond")}
                flex={1.4}
                sortKey="ops"
                sort={sort}
                onSort={toggleSort}
              />
            </ColumnHeader>
          )}
          {rows.map((row) => (
            <ServiceRow key={row.name} row={row} compact={ctx.compact} onOpen={openService} />
          ))}
        </TableFrame>
      ) : null}
      {rows.length > 0 ? (
        <TableFooter text={t("signozCockpit.services.footer", { count: rows.length })} />
      ) : null}
    </View>
  );
}

function ServiceRow({
  row,
  compact,
  onOpen,
}: {
  row: SignozServiceRow;
  compact: boolean;
  onOpen: (service: string) => void;
}) {
  const { t } = useTranslation();
  const open = useCallback(() => onOpen(row.name), [onOpen, row.name]);
  if (compact) {
    return (
      <TableRow
        onPress={open}
        twoLine
        testID={`signoz-service-${row.name}`}
        accessibilityLabel={row.name}
      >
        <View style={styles.twoLine}>
          <Text style={styles.link} numberOfLines={1}>
            {row.name}
          </Text>
          <Text style={styles.secondLine} numberOfLines={1}>
            {t("signozCockpit.services.compactLine", {
              p99: fixed2(row.p99_ms),
              errorRate: fixed2(row.errorRate),
              ops: fixed2(row.callRate),
            })}
          </Text>
        </View>
      </TableRow>
    );
  }
  return (
    <TableRow onPress={open} testID={`signoz-service-${row.name}`} accessibilityLabel={row.name}>
      <Text style={[styles.link, styles.flex2]} numberOfLines={1}>
        {row.name}
      </Text>
      <Cell flex={1.4}>{fixed2(row.p99_ms)}</Cell>
      <Cell flex={1.4}>{fixed2(row.errorRate)}</Cell>
      <Cell flex={1.4}>{fixed2(row.callRate)}</Cell>
    </TableRow>
  );
}

type ServiceTab = "overview" | "db" | "external";

function TabLink({
  id,
  label,
  active,
  onPick,
}: {
  id: ServiceTab;
  label: string;
  active: boolean;
  onPick: (id: ServiceTab) => void;
}) {
  const pick = useCallback(() => onPick(id), [id, onPick]);
  return (
    <Pressable
      onPress={pick}
      style={[styles.tabLink, active ? styles.tabLinkActive : null]}
      accessibilityRole="tab"
      testID={`signoz-service-tab-${id}`}
    >
      <Text style={[styles.tabLinkText, active ? styles.tabLinkTextActive : null]}>{label}</Text>
    </Pressable>
  );
}

function ServiceDetail({ ctx, service }: { ctx: CockpitContext; service: string }) {
  const { t } = useTranslation();
  const { openService } = useCockpitActions(ctx.serverId);
  const [tab, setTab] = useState<ServiceTab>("overview");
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
  const actions = useEntityActionsNode({
    serverId: ctx.serverId,
    webUrl,
    subject,
    connectionName: ctx.connection.name,
    rangeLabel: ctx.rangeLabel,
    compact: ctx.compact,
  });
  return (
    <View style={styles.section} testID="signoz-service-detail">
      <DetailHeader
        backLabel={t("signozCockpit.sections.services")}
        onBack={back}
        title={service}
        subtitle={summary || null}
        actions={actions}
      />
      <View style={styles.tabLinks} accessibilityRole="tablist">
        <TabLink
          id="overview"
          label={t("signozCockpit.services.tabOverview")}
          active={tab === "overview"}
          onPick={setTab}
        />
        <TabLink
          id="db"
          label={t("signozCockpit.services.tabDb")}
          active={tab === "db"}
          onPick={setTab}
        />
        <TabLink
          id="external"
          label={t("signozCockpit.services.tabExternal")}
          active={tab === "external"}
          onPick={setTab}
        />
      </View>
      {tab === "overview" ? (
        <>
          <ServiceCharts ctx={ctx} service={service} />
          <ServiceOperations ctx={ctx} service={service} />
          <ServiceRecentErrors ctx={ctx} service={service} />
        </>
      ) : null}
      {tab === "db" ? (
        <CallMetrics
          ctx={ctx}
          filter={`service.name = ${quoteValue(service)} AND db.system EXISTS`}
          groupBy="db.system"
          emptyKey="signozCockpit.services.noDbCalls"
        />
      ) : null}
      {tab === "external" ? (
        <CallMetrics
          ctx={ctx}
          filter={`service.name = ${quoteValue(service)} AND kind_string = 'Client' AND db.system NOT EXISTS`}
          groupBy="name"
          emptyKey="signozCockpit.services.noExternalCalls"
        />
      ) : null}
    </View>
  );
}

function dangerTone() {
  return "danger" as const;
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
  const cardStyle = ctx.compact ? styles.chartCompact : styles.chart;
  if (overview.error)
    return <ErrorState serverId={ctx.serverId} error={overview.error} onRetry={overview.reload} />;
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
          <TimeSeriesChart series={overview.data?.latency ?? []} unit="ms" domain={ctx.range} />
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
          <TimeSeriesChart series={overview.data?.throughput ?? []} unit="ops" domain={ctx.range} />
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
            colorFor={dangerTone}
            domain={ctx.range}
          />
        )}
      </Card>
    </View>
  );
}

function ServiceOperations({ ctx, service }: { ctx: CockpitContext; service: string }) {
  const { t } = useTranslation();
  const [sort, toggleSort] = useSort(null);
  const operations = useSignoz(ctx.serverId, "signoz.service.operations.request", {
    connectionId: ctx.connectionId,
    start_ms: ctx.range.start_ms,
    end_ms: ctx.range.end_ms,
    service,
  });
  const rows = useMemo(
    () =>
      sortRows(operations.data?.operations ?? [], sort, {
        name: (row) => row.name,
        p50: (row) => row.p50_ms,
        p95: (row) => row.p95_ms,
        p99: (row) => row.p99_ms,
        calls: (row) => row.calls,
        errorRate: (row) => (row.calls > 0 ? row.errors / row.calls : 0),
      }),
    [operations.data, sort],
  );
  return (
    <Card title={t("signozCockpit.services.operations")} testID="signoz-service-operations">
      {operations.error ? <ErrorState serverId={ctx.serverId} error={operations.error} /> : null}
      {operations.loading ? <LoadingState /> : null}
      {operations.data && rows.length === 0 ? (
        <EmptyText text={t("signozCockpit.services.noOperations")} />
      ) : null}
      {rows.length > 0 ? (
        <TableFrame>
          {ctx.compact ? null : (
            <ColumnHeader>
              <HeaderCell
                label={t("signozCockpit.services.columns.name")}
                flex={2}
                sortKey="name"
                sort={sort}
                onSort={toggleSort}
              />
              <HeaderCell
                label={t("signozCockpit.services.columns.p50Ms")}
                flex={1}
                sortKey="p50"
                sort={sort}
                onSort={toggleSort}
              />
              <HeaderCell
                label={t("signozCockpit.services.columns.p95Ms")}
                flex={1}
                sortKey="p95"
                sort={sort}
                onSort={toggleSort}
              />
              <HeaderCell
                label={t("signozCockpit.services.columns.p99OpMs")}
                flex={1}
                sortKey="p99"
                sort={sort}
                onSort={toggleSort}
              />
              <HeaderCell
                label={t("signozCockpit.services.columns.numberOfCalls")}
                flex={1}
                sortKey="calls"
                sort={sort}
                onSort={toggleSort}
              />
              <HeaderCell
                label={t("signozCockpit.services.columns.errorRate")}
                flex={1}
                sortKey="errorRate"
                sort={sort}
                onSort={toggleSort}
              />
            </ColumnHeader>
          )}
          {rows.map((operation) => (
            <OperationRow key={operation.name} operation={operation} compact={ctx.compact} />
          ))}
        </TableFrame>
      ) : null}
    </Card>
  );
}

function OperationRow({ operation, compact }: { operation: SignozOperationRow; compact: boolean }) {
  const rate = operation.calls > 0 ? (operation.errors / operation.calls) * 100 : 0;
  if (compact) {
    return (
      <TableRow twoLine>
        <View style={styles.twoLine}>
          <Text style={styles.link} numberOfLines={1}>
            {operation.name}
          </Text>
          <Text style={[styles.secondLine, rate > 0 ? styles.danger : null]} numberOfLines={1}>
            {`P99 ${fixed2(operation.p99_ms)} ms · ${formatCompact(operation.calls)} · ${fixed2(rate)} %`}
          </Text>
        </View>
      </TableRow>
    );
  }
  return (
    <TableRow testID={`signoz-operation-${operation.name}`}>
      <Text style={[styles.link, styles.flex2]} numberOfLines={1}>
        {operation.name}
      </Text>
      <Cell flex={1}>{fixed2(operation.p50_ms)}</Cell>
      <Cell flex={1}>{fixed2(operation.p95_ms)}</Cell>
      <Cell flex={1}>{fixed2(operation.p99_ms)}</Cell>
      <Cell flex={1}>{String(operation.calls)}</Cell>
      <Cell flex={1} danger={rate > 0}>
        {`${fixed2(rate)} %`}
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
      {(errors.data?.traces.length ?? 0) > 0 ? (
        <TableFrame>
          {(errors.data?.traces ?? []).map((trace) => (
            <ErrorTraceRow key={trace.traceId} trace={trace} onOpen={openTrace} />
          ))}
        </TableFrame>
      ) : null}
    </Card>
  );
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
      <Cell width={190} mono muted>
        {formatPreciseTime(trace.timestamp_ms)}
      </Cell>
      <Cell flex={1}>{trace.rootName}</Cell>
      <Cell width={96} align="right">
        {formatDuration(trace.duration_ms)}
      </Cell>
      <Cell width={110} mono muted>
        {trace.traceId.slice(0, 12)}
      </Cell>
    </TableRow>
  );
}

/** "DB Call Metrics" / "External Metrics": call rate and duration of matching client spans. */
function CallMetrics({
  ctx,
  filter,
  groupBy,
  emptyKey,
}: {
  ctx: CockpitContext;
  filter: string;
  groupBy: string;
  emptyKey: string;
}) {
  const { t } = useTranslation();
  const base = {
    connectionId: ctx.connectionId,
    start_ms: ctx.range.start_ms,
    end_ms: ctx.range.end_ms,
    signal: "traces",
    filter,
    groupBy: [groupBy],
    requestType: "time_series",
    step_s: ctx.step_s,
  };
  const rate = useSignoz(ctx.serverId, "signoz.query.aggregate.request", {
    ...base,
    aggregations: ["rate()"],
  });
  const duration = useSignoz(ctx.serverId, "signoz.query.aggregate.request", {
    ...base,
    aggregations: ["avg(duration_nano)"],
  });
  const cardStyle = ctx.compact ? styles.chartCompact : styles.chartHalf;
  const empty = rate.data?.result && rate.data.result.series.length === 0;
  if (empty) return <EmptyText text={t(emptyKey)} />;
  return (
    <View style={styles.chartGrid}>
      <Card title={t("signozCockpit.services.callsRate")} style={cardStyle}>
        {rate.error ? <ErrorState serverId={ctx.serverId} error={rate.error} /> : null}
        {rate.loading ? <LoadingState /> : null}
        {rate.data?.result ? (
          <TimeSeriesChart series={rate.data.result.series} unit="ops" domain={ctx.range} />
        ) : null}
      </Card>
      <Card title={t("signozCockpit.services.callsDuration")} style={cardStyle}>
        {duration.error ? <ErrorState serverId={ctx.serverId} error={duration.error} /> : null}
        {duration.loading ? <LoadingState /> : null}
        {duration.data?.result ? (
          <TimeSeriesChart series={duration.data.result.series} unit="ns" domain={ctx.range} />
        ) : null}
      </Card>
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  flex: { flex: 1 },
  flex2: { flex: 2 },
  content: { paddingBottom: theme.spacing[8] },
  section: { gap: theme.spacing[3] },
  twoLine: { flex: 1, gap: 2 },
  link: { fontSize: 14, fontWeight: theme.fontWeight.medium, color: theme.colors.accent },
  secondLine: { fontSize: 12, color: theme.colors.foregroundMuted, fontVariant: ["tabular-nums"] },
  danger: { color: theme.colors.statusDanger },
  tabLinks: {
    flexDirection: "row",
    gap: theme.spacing[6],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  tabLink: {
    paddingVertical: theme.spacing[2],
    borderBottomWidth: 2,
    borderBottomColor: "transparent",
  },
  tabLinkActive: { borderBottomColor: theme.colors.accent },
  tabLinkText: { fontSize: 14, color: theme.colors.foreground },
  tabLinkTextActive: { color: theme.colors.accent, fontWeight: theme.fontWeight.medium },
  chartGrid: { flexDirection: "row", flexWrap: "wrap", gap: theme.spacing[3] },
  chart: { flexGrow: 1, flexBasis: 300, minWidth: 280 },
  chartHalf: { flexGrow: 1, flexBasis: 420, minWidth: 320 },
  chartCompact: { width: "100%" },
}));
