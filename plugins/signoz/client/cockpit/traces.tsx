import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import {
  ArrowLeft,
  ChartColumn,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Clock,
  Calendar,
  Server,
  Table,
  Waypoints,
} from "lucide-react-native";
import type {
  SignozSpan,
  SignozTraceDetail,
  SignozTraceRow,
} from "@jagentdesk/protocol/signoz/rpc-schemas";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownTrigger,
  Switch,
  type Theme,
  CODE_SURFACE_DATASET,
} from "../../../../packages/app/src/plugins/builtin/host-api";
import { TimeSeriesChart } from "./charts";
import type { CockpitContext } from "./context";
import { useSignoz } from "./data";
import {
  ExplorerLayout,
  FacetPanel,
  FacetsButton,
  QueryBar,
  RunQueryButton,
  ToolbarSpacer,
  ViewTabs,
  useFacetExclusions,
  type FacetField,
  type ViewTab,
} from "./explorer";
import { LogLine } from "./logs";
import {
  combineFilter,
  flameRows,
  formatCompact,
  formatDateTime,
  formatDuration,
  formatPreciseTime,
  keyed,
  layoutWaterfall,
  serviceColorIndex,
  subtreeSizes,
  traceLogsFilter,
  type WaterfallRow,
} from "./model";
import { useCockpitActions } from "./store";
import {
  Card,
  Cell,
  ColumnHeader,
  EmptyText,
  ErrorState,
  HeaderCell,
  KeyValueList,
  LoadingState,
  TableFrame,
  TableRow,
  ToneChip,
  sortRows,
  sortedEntries,
  useEntityActionsNode,
  useSort,
} from "./ui";

type TracesView = "traces" | "timeseries" | "table";
const PAGE = 50;
const SERVICE_SLOTS = 8;
/** Waterfall tree column; the timeline takes the rest. */
const TREE_WIDTH = 340;

/** SigNoz's Traces Explorer facets (Duration is its own group above these). */
const TRACE_FACETS: readonly FacetField[] = [
  { key: "deployment.environment", label: "Deployment Environment", open: true },
  { key: "has_error", label: "Has Error (Status)", open: true },
  { key: "service.name", label: "Service Name", open: true },
  { key: "name", label: "Name" },
  { key: "rpc.method", label: "Rpc Method" },
  { key: "http.response.status_code", label: "Response Status Code" },
  { key: "http.request.method", label: "Http Method" },
  { key: "http.route", label: "Http Route" },
];

const EXPANDED = { expanded: true } as const;
const COLLAPSED = { expanded: false } as const;

/** On phones a wide view scrolls sideways; on desktop it fits the card. */
function SideScroll({
  compact,
  children,
  testID,
}: {
  compact: boolean;
  children: React.ReactElement;
  testID?: string;
}) {
  if (!compact) return children;
  return (
    <ScrollView horizontal testID={testID}>
      <View style={styles.phoneWide}>{children}</View>
    </ScrollView>
  );
}

const mutedIcon = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const dangerIcon = (theme: Theme) => ({ color: theme.colors.statusDanger });
const ThemedChevronRight = withUnistyles(ChevronRight);
const ThemedChevronDown = withUnistyles(ChevronDown);
const ThemedAlert = withUnistyles(CircleAlert);
const ThemedClock = withUnistyles(Clock);
const ThemedCalendar = withUnistyles(Calendar);
const ThemedServer = withUnistyles(Server);
const ThemedBack = withUnistyles(ArrowLeft);

export function TracesSection({ ctx, traceId }: { ctx: CockpitContext; traceId: string | null }) {
  return traceId ? <TraceDetailView ctx={ctx} traceId={traceId} /> : <TracesExplorer ctx={ctx} />;
}

// ── explorer ────────────────────────────────────────────────────────────

function DurationFacet({
  min,
  max,
  onMin,
  onMax,
}: {
  min: string;
  max: string;
  onMin: (value: string) => void;
  onMax: (value: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.duration}>
      <Text style={styles.durationTitle}>{t("signozCockpit.traces.duration")}</Text>
      <View style={styles.durationRow}>
        <Text style={styles.durationTag}>MIN</Text>
        <ThemedInput
          value={min}
          onChangeText={onMin}
          placeholder="0"
          keyboardType="numeric"
          style={styles.durationInput}
          testID="signoz-traces-min-duration"
        />
        <Text style={styles.durationTag}>ms</Text>
      </View>
      <View style={styles.durationRow}>
        <Text style={styles.durationTag}>MAX</Text>
        <ThemedInput
          value={max}
          onChangeText={onMax}
          placeholder="100000000"
          keyboardType="numeric"
          style={styles.durationInput}
          testID="signoz-traces-max-duration"
        />
        <Text style={styles.durationTag}>ms</Text>
      </View>
    </View>
  );
}
const ThemedInput = withUnistyles(TextInput, (theme: Theme) => ({
  placeholderTextColor: theme.colors.foregroundExtraMuted,
}));

function TracesExplorer({ ctx }: { ctx: CockpitContext }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<TracesView>("traces");
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [minDuration, setMinDuration] = useState("");
  const [maxDuration, setMaxDuration] = useState("");
  const [facetsOpen, setFacetsOpen] = useState(false);
  const facets = useFacetExclusions();
  const filter = combineFilter(query, facets.exclusions);
  const run = useCallback(() => setQuery(draft.trim()), [draft]);
  const openFacets = useCallback(() => setFacetsOpen(true), []);
  const closeFacets = useCallback(() => setFacetsOpen(false), []);
  const reset = useCallback(() => {
    facets.reset();
    setMinDuration("");
    setMaxDuration("");
  }, [facets]);
  const tabs = useMemo<ViewTab<TracesView>[]>(
    () => [
      { id: "traces", label: t("signozCockpit.explorer.traceView"), icon: Waypoints },
      { id: "timeseries", label: t("signozCockpit.explorer.timeSeries"), icon: ChartColumn },
      { id: "table", label: t("signozCockpit.explorer.table"), icon: Table },
    ],
    [t],
  );
  const minMs = Number(minDuration);
  const maxMs = Number(maxDuration);
  const durations = useMemo(
    () => ({
      ...(minDuration && Number.isFinite(minMs) && minMs > 0 ? { minDuration_ms: minMs } : {}),
      ...(maxDuration && Number.isFinite(maxMs) && maxMs > 0 ? { maxDuration_ms: maxMs } : {}),
    }),
    [maxDuration, maxMs, minDuration, minMs],
  );
  const facetPanel = useMemo(
    () => (
      <View>
        <FacetPanel
          ctx={ctx}
          signal="traces"
          fields={TRACE_FACETS}
          expression={query}
          exclusions={facets.exclusions}
          onToggle={facets.toggle}
          onReset={reset}
          inSheet={ctx.compact}
        />
        <DurationFacet
          min={minDuration}
          max={maxDuration}
          onMin={setMinDuration}
          onMax={setMaxDuration}
        />
      </View>
    ),
    [ctx, facets.exclusions, facets.toggle, maxDuration, minDuration, query, reset],
  );
  return (
    <ExplorerLayout
      ctx={ctx}
      facets={facetPanel}
      facetsOpen={facetsOpen}
      onCloseFacets={closeFacets}
      testID="signoz-traces"
    >
      <View style={styles.head}>
        <View style={styles.headRow}>
          <ViewTabs tabs={tabs} value={tab} onChange={setTab} />
          <ToolbarSpacer />
          {ctx.compact ? <FacetsButton onPress={openFacets} count={facets.count} /> : null}
          <RunQueryButton onPress={run} compact={ctx.compact} />
        </View>
        <QueryBar
          ctx={ctx}
          signal="traces"
          value={draft}
          onChange={setDraft}
          onRun={run}
          placeholder={t("signozCockpit.traces.filterPlaceholder")}
          testID="signoz-traces-filter"
        />
      </View>
      {tab === "traces" ? <TraceList ctx={ctx} filter={filter} durations={durations} /> : null}
      {tab === "timeseries" ? <TracesTimeSeries ctx={ctx} filter={filter} /> : null}
      {tab === "table" ? <TracesTable ctx={ctx} filter={filter} /> : null}
    </ExplorerLayout>
  );
}

function TraceList({
  ctx,
  filter,
  durations,
}: {
  ctx: CockpitContext;
  filter: string;
  durations: { minDuration_ms?: number; maxDuration_ms?: number };
}) {
  const { t } = useTranslation();
  const { openTrace } = useCockpitActions(ctx.serverId);
  const [offset, setOffset] = useState(0);
  const [earlier, setEarlier] = useState<SignozTraceRow[]>([]);
  // Newest first within the page, as SigNoz lists traces.
  const [sort, toggleSort] = useSort({ key: "timestamp", dir: "desc" });
  const load = useSignoz(ctx.serverId, "signoz.traces.search.request", {
    connectionId: ctx.connectionId,
    start_ms: ctx.range.start_ms,
    end_ms: ctx.range.end_ms,
    ...durations,
    ...(filter ? { filter } : {}),
    limit: PAGE,
    offset,
  });
  const durationKey = `${durations.minDuration_ms ?? ""}-${durations.maxDuration_ms ?? ""}`;
  useEffect(() => {
    setOffset(0);
    setEarlier([]);
  }, [ctx.connectionId, ctx.range, filter, durationKey]);
  const rows = useMemo(() => {
    const page = load.data?.traces ?? [];
    if (offset === 0) return page;
    const seen = new Set(earlier.map((row) => row.traceId));
    return [...earlier, ...page.filter((row) => !seen.has(row.traceId))];
  }, [earlier, load.data, offset]);
  const sorted = useMemo(
    () =>
      sortRows(rows, sort, {
        timestamp: (row) => row.timestamp_ms ?? 0,
        service: (row) => row.rootService,
        name: (row) => row.rootName,
        duration: (row) => row.duration_ms,
        spans: (row) => row.spanCount,
        errors: (row) => row.errorCount,
      }),
    [rows, sort],
  );
  const longest = Math.max(1, ...rows.map((row) => row.duration_ms));
  const more = useCallback(() => {
    const next = load.data?.nextOffset;
    if (next === null || next === undefined) return;
    setEarlier(rows);
    setOffset(next);
  }, [load.data, rows]);
  return (
    <ScrollView style={styles.flex} contentContainerStyle={styles.listContent}>
      {load.error ? (
        <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
      ) : null}
      {load.loading && rows.length === 0 ? <LoadingState /> : null}
      {!load.loading && !load.error && rows.length === 0 ? (
        <EmptyText text={t("signozCockpit.traces.empty")} testID="signoz-traces-empty" />
      ) : null}
      {rows.length > 0 && !ctx.compact ? (
        <ColumnHeader>
          <HeaderCell
            label={t("signozCockpit.traces.columns.time")}
            width={196}
            sortKey="timestamp"
            sort={sort}
            onSort={toggleSort}
          />
          <HeaderCell
            label={t("signozCockpit.traces.columns.service")}
            width={104}
            sortKey="service"
            sort={sort}
            onSort={toggleSort}
          />
          <HeaderCell
            label={t("signozCockpit.traces.columns.operation")}
            flex={1}
            sortKey="name"
            sort={sort}
            onSort={toggleSort}
          />
          <HeaderCell
            label={t("signozCockpit.traces.columns.duration")}
            width={156}
            sortKey="duration"
            sort={sort}
            onSort={toggleSort}
          />
          <HeaderCell
            label={t("signozCockpit.traces.columns.spans")}
            width={64}
            align="right"
            sortKey="spans"
            sort={sort}
            onSort={toggleSort}
          />
          <HeaderCell
            label={t("signozCockpit.traces.columns.errors")}
            width={64}
            align="right"
            sortKey="errors"
            sort={sort}
            onSort={toggleSort}
          />
        </ColumnHeader>
      ) : null}
      {sorted.map((row) => (
        <TraceRowView
          key={row.traceId}
          row={row}
          compact={ctx.compact}
          longest={longest}
          onOpen={openTrace}
        />
      ))}
      {load.data?.nextOffset !== null && load.data?.nextOffset !== undefined ? (
        <View style={styles.more}>
          <Button
            size="sm"
            variant="secondary"
            onPress={more}
            loading={load.fetching}
            testID="signoz-traces-more"
          >
            {t("signozCockpit.loadMore")}
          </Button>
        </View>
      ) : null}
    </ScrollView>
  );
}

function TraceRowView({
  row,
  compact,
  longest,
  onOpen,
}: {
  row: SignozTraceRow;
  compact: boolean;
  longest: number;
  onOpen: (traceId: string) => void;
}) {
  const { t } = useTranslation();
  const open = useCallback(() => onOpen(row.traceId), [onOpen, row.traceId]);
  const failed = row.errorCount > 0;
  const barWidth = useMemo(
    () => ({ width: `${Math.max(2, (row.duration_ms / longest) * 100)}%` as const }),
    [longest, row.duration_ms],
  );
  if (compact) {
    return (
      <TableRow
        onPress={open}
        twoLine
        testID={`signoz-trace-${row.traceId}`}
        accessibilityLabel={row.rootName}
      >
        <View style={styles.twoLine}>
          <Text style={styles.name} numberOfLines={1}>
            {`${row.rootService} · ${row.rootName}`}
          </Text>
          <Text style={[styles.secondLine, failed ? styles.danger : null]} numberOfLines={1}>
            {t("signozCockpit.traces.compactLine", {
              time: formatPreciseTime(row.timestamp_ms).slice(11, 19),
              duration: formatDuration(row.duration_ms),
              spans: row.spanCount,
              errors: row.errorCount,
            })}
          </Text>
        </View>
      </TableRow>
    );
  }
  return (
    <TableRow
      onPress={open}
      testID={`signoz-trace-${row.traceId}`}
      accessibilityLabel={row.rootName}
    >
      <Cell width={196} mono muted>
        {formatPreciseTime(row.timestamp_ms)}
      </Cell>
      <Cell width={104}>{row.rootService}</Cell>
      <Cell flex={1}>{row.rootName}</Cell>
      <View style={styles.durationCell}>
        <View style={styles.durationTrack}>
          <View style={[styles.durationBar, failed ? styles.durationBarError : null, barWidth]} />
        </View>
        <Text style={styles.durationText}>{formatDuration(row.duration_ms)}</Text>
      </View>
      <Cell width={64} align="right" muted>
        {row.spanCount}
      </Cell>
      <Cell width={64} align="right" danger={failed} muted={!failed}>
        {row.errorCount}
      </Cell>
    </TableRow>
  );
}

const TRACE_AGGREGATIONS = [
  "count()",
  "p99(duration_nano)",
  "avg(duration_nano)",
  "countIf(has_error = true)",
] as const;

function AggregationItem({
  value,
  selected,
  onPick,
}: {
  value: string;
  selected: boolean;
  onPick: (value: string) => void;
}) {
  const pick = useCallback(() => onPick(value), [onPick, value]);
  return (
    <DropdownMenuItem onSelect={pick} selected={selected}>
      {value}
    </DropdownMenuItem>
  );
}

function TracesTimeSeries({ ctx, filter }: { ctx: CockpitContext; filter: string }) {
  const { t } = useTranslation();
  const [aggregation, setAggregation] = useState<string>("count()");
  const load = useSignoz(ctx.serverId, "signoz.query.aggregate.request", {
    connectionId: ctx.connectionId,
    start_ms: ctx.range.start_ms,
    end_ms: ctx.range.end_ms,
    signal: "traces",
    aggregations: [aggregation],
    groupBy: ["service.name"],
    filter,
    requestType: "time_series",
    step_s: ctx.step_s,
  });
  const unit = aggregation.includes("duration_nano") ? "ns" : "";
  return (
    <ScrollView contentContainerStyle={styles.pad} testID="signoz-traces-timeseries">
      <View style={styles.controls}>
        <Text style={styles.label}>{t("signozCockpit.traces.aggregate")}</Text>
        <DropdownMenu>
          <DropdownTrigger style={styles.select} testID="signoz-traces-aggregation">
            <Text style={styles.selectText}>{aggregation}</Text>
          </DropdownTrigger>
          <DropdownMenuContent align="start" width={260}>
            {TRACE_AGGREGATIONS.map((entry) => (
              <AggregationItem
                key={entry}
                value={entry}
                selected={aggregation === entry}
                onPick={setAggregation}
              />
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <Text style={styles.label}>{t("signozCockpit.traces.byService")}</Text>
      </View>
      {load.error ? (
        <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
      ) : null}
      {load.loading ? <LoadingState /> : null}
      {load.data?.result ? (
        <TimeSeriesChart
          series={load.data.result.series}
          unit={unit}
          height={320}
          legend="stats"
          domain={ctx.range}
        />
      ) : null}
    </ScrollView>
  );
}

function TracesTable({ ctx, filter }: { ctx: CockpitContext; filter: string }) {
  const { t } = useTranslation();
  const [sort, toggleSort] = useSort({ key: "count", dir: "desc" });
  const load = useSignoz(ctx.serverId, "signoz.query.aggregate.request", {
    connectionId: ctx.connectionId,
    start_ms: ctx.range.start_ms,
    end_ms: ctx.range.end_ms,
    signal: "traces",
    aggregations: [
      "count()",
      "p50(duration_nano)",
      "p90(duration_nano)",
      "p99(duration_nano)",
      "countIf(has_error = true)",
    ],
    groupBy: ["service.name", "name"],
    filter,
    requestType: "scalar",
    limit: 200,
  });
  const rows = useMemo(() => {
    const result = load.data?.result;
    if (!result || result.kind !== "scalar") return [];
    return result.rows.map((row) => ({
      service: String(row[0] ?? ""),
      name: String(row[1] ?? ""),
      count: Number(row[2] ?? 0),
      p50: Number(row[3] ?? 0) / 1e6,
      p90: Number(row[4] ?? 0) / 1e6,
      p99: Number(row[5] ?? 0) / 1e6,
      errors: Number(row[6] ?? 0),
    }));
  }, [load.data]);
  const sorted = useMemo(
    () =>
      sortRows(rows, sort, {
        service: (row) => row.service,
        name: (row) => row.name,
        count: (row) => row.count,
        p50: (row) => row.p50,
        p90: (row) => row.p90,
        p99: (row) => row.p99,
        errors: (row) => row.errors,
      }),
    [rows, sort],
  );
  return (
    <ScrollView contentContainerStyle={styles.listContent} testID="signoz-traces-table">
      {load.error ? (
        <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
      ) : null}
      {load.loading ? <LoadingState /> : null}
      {load.data && rows.length === 0 ? <EmptyText text={t("signozCockpit.traces.empty")} /> : null}
      {rows.length > 0 ? (
        <ColumnHeader>
          <HeaderCell
            label="service.name"
            width={140}
            sortKey="service"
            sort={sort}
            onSort={toggleSort}
          />
          <HeaderCell label="name" flex={1} sortKey="name" sort={sort} onSort={toggleSort} />
          <HeaderCell
            label="count()"
            width={90}
            align="right"
            sortKey="count"
            sort={sort}
            onSort={toggleSort}
          />
          <HeaderCell
            label="p50"
            width={90}
            align="right"
            sortKey="p50"
            sort={sort}
            onSort={toggleSort}
          />
          <HeaderCell
            label="p90"
            width={90}
            align="right"
            sortKey="p90"
            sort={sort}
            onSort={toggleSort}
          />
          <HeaderCell
            label="p99"
            width={90}
            align="right"
            sortKey="p99"
            sort={sort}
            onSort={toggleSort}
          />
          <HeaderCell
            label={t("signozCockpit.traces.columns.errors")}
            width={80}
            align="right"
            sortKey="errors"
            sort={sort}
            onSort={toggleSort}
          />
        </ColumnHeader>
      ) : null}
      {sorted.map((row) => (
        <TableRow key={`${row.service}\u0000${row.name}`}>
          <Cell width={140}>{row.service}</Cell>
          <Cell flex={1}>{row.name}</Cell>
          <Cell width={90} align="right">
            {formatCompact(row.count)}
          </Cell>
          <Cell width={90} align="right" muted>
            {formatDuration(row.p50)}
          </Cell>
          <Cell width={90} align="right" muted>
            {formatDuration(row.p90)}
          </Cell>
          <Cell width={90} align="right">
            {formatDuration(row.p99)}
          </Cell>
          <Cell width={80} align="right" danger={row.errors > 0} muted={row.errors === 0}>
            {formatCompact(row.errors)}
          </Cell>
        </TableRow>
      ))}
    </ScrollView>
  );
}

// ── detail ──────────────────────────────────────────────────────────────

function serviceStyle(service: string) {
  const slot = serviceColorIndex(service, SERVICE_SLOTS);
  return [styles.c0, styles.c1, styles.c2, styles.c3, styles.c4, styles.c5, styles.c6, styles.c7][
    slot
  ];
}

function TraceDetailView({ ctx, traceId }: { ctx: CockpitContext; traceId: string }) {
  const { t } = useTranslation();
  const { openTrace } = useCockpitActions(ctx.serverId);
  const back = useCallback(() => openTrace(null), [openTrace]);
  const load = useSignoz(ctx.serverId, "signoz.trace.get.request", {
    connectionId: ctx.connectionId,
    traceId,
  });
  const trace = load.data?.trace ?? null;
  const root = trace?.spans[0] ?? null;
  const summary = trace
    ? t("signozCockpit.traces.summary", {
        duration: formatDuration(trace.duration_ms),
        spans: trace.spanCount,
        errors: trace.errorCount,
        services: trace.services.length,
      })
    : "";
  const subject = useMemo(
    () => ({
      kind: "trace" as const,
      traceId,
      webUrl: trace?.webUrl ?? "",
      summary: `${root ? `${root.service} · ${root.name}` : traceId} — ${summary}`,
    }),
    [root, summary, trace?.webUrl, traceId],
  );
  const actions = useEntityActionsNode({
    serverId: ctx.serverId,
    webUrl: trace?.webUrl ?? null,
    subject,
    connectionName: ctx.connection.name,
    rangeLabel: ctx.rangeLabel,
    compact: ctx.compact,
  });
  return (
    <ScrollView
      style={styles.flex}
      contentContainerStyle={styles.detailContent}
      testID="signoz-trace-detail"
    >
      <View style={styles.traceHeader}>
        <Pressable
          onPress={back}
          style={styles.backButton}
          accessibilityRole="button"
          accessibilityLabel={t("signozCockpit.sections.traces")}
          testID="signoz-detail-back"
        >
          <ThemedBack size={16} uniProps={mutedIcon} />
        </Pressable>
        <View style={styles.traceIdBox}>
          <Text style={styles.traceIdLabel}>{t("signozCockpit.traces.traceId")}</Text>
          <Text
            style={styles.traceIdValue}
            selectable
            numberOfLines={1}
            dataSet={CODE_SURFACE_DATASET}
          >
            {traceId}
          </Text>
        </View>
        <ToolbarSpacer />
        {actions}
      </View>
      {root && trace ? <TraceMeta root={root} trace={trace} /> : null}
      {load.error ? (
        <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
      ) : null}
      {load.loading ? <LoadingState /> : null}
      {!load.loading && !load.error && !trace ? (
        <EmptyText text={t("signozCockpit.traces.notFound")} />
      ) : null}
      {trace ? <TraceBody ctx={ctx} trace={trace} /> : null}
    </ScrollView>
  );
}

/** Root service and operation, duration, start, HTTP status — SigNoz's trace header line. */
function TraceMeta({ root, trace }: { root: SignozSpan; trace: SignozTraceDetail }) {
  const { t } = useTranslation();
  const statusCode =
    root.attributes["http.response.status_code"] ?? root.attributes["http.status_code"] ?? null;
  return (
    <View style={styles.traceMeta}>
      <ThemedServer size={14} uniProps={mutedIcon} />
      <Text style={styles.metaText}>{root.service}</Text>
      <Text style={styles.metaPill}>{root.name}</Text>
      <ThemedClock size={14} uniProps={mutedIcon} />
      <Text style={styles.metaText}>{formatDuration(trace.duration_ms)}</Text>
      <ThemedCalendar size={14} uniProps={mutedIcon} />
      <Text style={styles.metaText}>{formatDateTime(trace.start_ms)}</Text>
      {statusCode ? (
        <ToneChip label={statusCode} tone={Number(statusCode) >= 400 ? "danger" : "success"} />
      ) : null}
      {trace.truncated ? (
        <ToneChip label={t("signozCockpit.traces.truncated")} tone="warning" />
      ) : null}
    </View>
  );
}

function CollapsibleHeader({
  title,
  open,
  onToggle,
  right,
}: {
  title: string;
  open: boolean;
  onToggle: () => void;
  right?: React.ReactNode;
}) {
  return (
    <View style={styles.collapsibleHead}>
      <Pressable
        onPress={onToggle}
        style={styles.collapsibleToggle}
        accessibilityRole="button"
        accessibilityState={open ? EXPANDED : COLLAPSED}
      >
        {open ? (
          <ThemedChevronDown size={14} uniProps={mutedIcon} />
        ) : (
          <ThemedChevronRight size={14} uniProps={mutedIcon} />
        )}
        <Text style={styles.collapsibleTitle}>{title}</Text>
      </Pressable>
      <ToolbarSpacer />
      {right}
    </View>
  );
}

function TraceBody({ ctx, trace }: { ctx: CockpitContext; trace: SignozTraceDetail }) {
  const { t } = useTranslation();
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [flameOpen, setFlameOpen] = useState(true);
  const [waterOpen, setWaterOpen] = useState(true);
  const [highlightErrors, setHighlightErrors] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(
    () => trace.spans.find((span) => span.hasError)?.spanId ?? trace.spans[0]?.spanId ?? null,
  );
  const rows = useMemo(() => layoutWaterfall(trace.spans, trace, collapsed), [collapsed, trace]);
  const flame = useMemo(() => flameRows(trace.spans, trace), [trace]);
  const sizes = useMemo(() => subtreeSizes(trace.spans), [trace.spans]);
  const selected = trace.spans.find((span) => span.spanId === selectedId) ?? null;
  const toggle = useCallback((spanId: string) => {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (next.has(spanId)) next.delete(spanId);
      else next.add(spanId);
      return next;
    });
  }, []);
  const toggleFlame = useCallback(() => setFlameOpen((value) => !value), []);
  const toggleWater = useCallback(() => setWaterOpen((value) => !value), []);
  const counts = useMemo(
    () => (
      <View style={styles.counts}>
        <Text style={styles.metaText}>
          {t("signozCockpit.traces.spanCount", { count: trace.spanCount })}
        </Text>
        <Text style={[styles.metaText, trace.errorCount > 0 ? styles.danger : null]}>
          {t("signozCockpit.traces.errorCount", { count: trace.errorCount })}
        </Text>
      </View>
    ),
    [t, trace.errorCount, trace.spanCount],
  );
  const highlight = useMemo(
    () => (
      <View style={styles.counts}>
        <Text style={styles.metaText}>{t("signozCockpit.traces.highlightErrors")}</Text>
        <Switch
          value={highlightErrors}
          onValueChange={setHighlightErrors}
          accessibilityLabel={t("signozCockpit.traces.highlightErrors")}
          testID="signoz-highlight-errors"
        />
      </View>
    ),
    [highlightErrors, t],
  );
  const waterfall = (
    <Waterfall
      rows={rows}
      trace={trace}
      sizes={sizes}
      collapsed={collapsed}
      selectedId={selectedId}
      dimOk={highlightErrors}
      onSelect={setSelectedId}
      onToggle={toggle}
    />
  );
  return (
    <>
      <View style={styles.section}>
        <CollapsibleHeader
          title={t("signozCockpit.traces.flameGraph")}
          open={flameOpen}
          onToggle={toggleFlame}
          right={counts}
        />
        {flameOpen ? (
          <SideScroll compact={ctx.compact}>
            <FlameGraph
              rows={flame}
              trace={trace}
              selectedId={selectedId}
              dimOk={highlightErrors}
              onSelect={setSelectedId}
            />
          </SideScroll>
        ) : null}
      </View>
      <View style={ctx.compact ? styles.stack : styles.split}>
        <View style={[styles.section, styles.flex]}>
          <CollapsibleHeader
            title={t("signozCockpit.traces.waterfall")}
            open={waterOpen}
            onToggle={toggleWater}
            right={highlight}
          />
          {waterOpen ? (
            <SideScroll compact={ctx.compact} testID="signoz-waterfall-scroll">
              {waterfall}
            </SideScroll>
          ) : null}
        </View>
        {selected ? <SpanPanel ctx={ctx} trace={trace} span={selected} /> : null}
      </View>
      <RelatedLogs ctx={ctx} traceId={trace.traceId} />
    </>
  );
}

function Ruler({
  duration,
  offsetLeft,
  ticks,
}: {
  duration: number;
  offsetLeft: number;
  ticks: number;
}) {
  const marks = useMemo(() => Array.from({ length: ticks }, (_, index) => index / ticks), [ticks]);
  const leftPad = useMemo(() => ({ width: offsetLeft }), [offsetLeft]);
  return (
    <View style={styles.ruler}>
      <View style={leftPad} />
      <View style={styles.rulerTrack}>
        {marks.map((tick) => (
          <View key={tick} style={[styles.rulerTick, { left: `${tick * 100}%` }]}>
            <View style={styles.rulerMark} />
            <Text style={styles.rulerText}>{formatDuration(duration * tick)}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function FlameBarView({
  span,
  offset,
  width,
  selected,
  dim,
  onSelect,
}: {
  span: SignozSpan;
  offset: number;
  width: number;
  selected: boolean;
  dim: boolean;
  onSelect: (spanId: string) => void;
}) {
  const select = useCallback(() => onSelect(span.spanId), [onSelect, span.spanId]);
  const place = useMemo(
    () => ({ left: `${offset * 100}%` as const, width: `${width * 100}%` as const }),
    [offset, width],
  );
  return (
    <Pressable
      onPress={select}
      style={[
        styles.flameBar,
        span.hasError ? styles.barError : serviceStyle(span.service),
        place,
        selected ? styles.flameSelected : null,
        dim ? styles.dim : null,
      ]}
      accessibilityRole="button"
      accessibilityLabel={`${span.service} ${span.name}`}
      testID={`signoz-flame-${span.spanId}`}
    >
      <Text style={styles.flameText} numberOfLines={1}>
        {span.name}
      </Text>
      <Text style={styles.flameDuration} numberOfLines={1}>
        {formatDuration(span.duration_ms)}
      </Text>
    </Pressable>
  );
}

/** SigNoz's flame graph: one row per depth, bars by start and duration, coloured by service. */
function FlameGraph({
  rows,
  trace,
  selectedId,
  dimOk,
  onSelect,
}: {
  rows: ReturnType<typeof flameRows>;
  trace: SignozTraceDetail;
  selectedId: string | null;
  dimOk: boolean;
  onSelect: (spanId: string) => void;
}) {
  return (
    <View style={styles.flame} testID="signoz-flame-graph">
      <Ruler duration={trace.duration_ms} offsetLeft={0} ticks={6} />
      {keyed(rows, (row) => String(row[0]?.span.depth ?? 0)).map(({ item: row, key }) => (
        <View key={key} style={styles.flameRow}>
          {row.map((bar) => (
            <FlameBarView
              key={bar.span.spanId}
              span={bar.span}
              offset={bar.offset}
              width={bar.width}
              selected={bar.span.spanId === selectedId}
              dim={dimOk && !bar.span.hasError}
              onSelect={onSelect}
            />
          ))}
        </View>
      ))}
    </View>
  );
}

function Waterfall({
  rows,
  trace,
  sizes,
  collapsed,
  selectedId,
  dimOk,
  onSelect,
  onToggle,
}: {
  rows: WaterfallRow[];
  trace: SignozTraceDetail;
  sizes: Map<string, number>;
  collapsed: ReadonlySet<string>;
  selectedId: string | null;
  dimOk: boolean;
  onSelect: (spanId: string) => void;
  onToggle: (spanId: string) => void;
}) {
  return (
    <View testID="signoz-waterfall">
      <Ruler duration={trace.duration_ms} offsetLeft={TREE_WIDTH} ticks={4} />
      {rows.map((row) => (
        <WaterfallLine
          key={row.span.spanId}
          row={row}
          size={sizes.get(row.span.spanId) ?? 1}
          collapsed={collapsed.has(row.span.spanId)}
          selected={row.span.spanId === selectedId}
          dim={dimOk && !row.span.hasError}
          onSelect={onSelect}
          onToggle={onToggle}
        />
      ))}
    </View>
  );
}

function WaterfallLine({
  row,
  size,
  collapsed,
  selected,
  dim,
  onSelect,
  onToggle,
}: {
  row: WaterfallRow;
  size: number;
  collapsed: boolean;
  selected: boolean;
  dim: boolean;
  onSelect: (spanId: string) => void;
  onToggle: (spanId: string) => void;
}) {
  const { t } = useTranslation();
  const { span } = row;
  const select = useCallback(() => onSelect(span.spanId), [onSelect, span.spanId]);
  const toggle = useCallback(() => onToggle(span.spanId), [onToggle, span.spanId]);
  const indent = Math.min(span.depth, 14) * 14;
  const indentStyle = useMemo(() => ({ width: indent }), [indent]);
  const labelAfter = row.offset + row.width < 0.75;
  const place = useMemo(
    () => ({ left: `${row.offset * 100}%` as const, width: `${row.width * 100}%` as const }),
    [row.offset, row.width],
  );
  const textPlace = useMemo(
    () =>
      labelAfter
        ? { left: `${(row.offset + row.width) * 100}%` as const, marginLeft: 6 }
        : { right: `${(1 - row.offset - row.width) * 100}%` as const, marginRight: 6 },
    [labelAfter, row.offset, row.width],
  );
  return (
    <View
      style={[styles.waterRow, selected ? styles.waterRowSelected : null, dim ? styles.dim : null]}
    >
      <View style={styles.treeCell}>
        <View style={indentStyle} />
        {row.hasChildren ? (
          <Pressable
            onPress={toggle}
            hitSlop={6}
            style={styles.chevron}
            accessibilityRole="button"
            accessibilityLabel={
              collapsed ? t("signozCockpit.traces.expand") : t("signozCockpit.traces.collapse")
            }
            testID={`signoz-span-toggle-${span.spanId}`}
          >
            {collapsed ? (
              <ThemedChevronRight size={14} uniProps={mutedIcon} />
            ) : (
              <ThemedChevronDown size={14} uniProps={mutedIcon} />
            )}
          </Pressable>
        ) : (
          <View style={styles.chevron} />
        )}
        <Pressable
          onPress={select}
          style={styles.treeLabel}
          accessibilityRole="button"
          accessibilityLabel={`${span.service} ${span.name}`}
          testID={`signoz-span-${span.spanId}`}
        >
          {row.hasChildren ? <Text style={styles.countBadge}>{size}</Text> : null}
          <View
            style={[styles.dot, span.hasError ? styles.barError : serviceStyle(span.service)]}
          />
          <Text style={styles.spanName} numberOfLines={1}>
            {span.name}
          </Text>
          <Text style={styles.spanService} numberOfLines={1}>
            {span.service}
          </Text>
          {span.hasError ? <ThemedAlert size={13} uniProps={dangerIcon} /> : null}
        </Pressable>
      </View>
      <Pressable
        onPress={select}
        style={styles.timeline}
        accessibilityRole="button"
        accessibilityLabel={formatDuration(span.duration_ms)}
      >
        <View
          style={[
            styles.waterBar,
            span.hasError ? styles.barError : serviceStyle(span.service),
            place,
          ]}
        />
        <Text
          style={[styles.waterText, labelAfter ? null : styles.waterTextInside, textPlace]}
          numberOfLines={1}
        >
          {formatDuration(span.duration_ms)}
        </Text>
      </Pressable>
    </View>
  );
}

type SpanTab = "attributes" | "events" | "exceptions";

function SpanTabButton({
  id,
  label,
  active,
  onPick,
}: {
  id: SpanTab;
  label: string;
  active: boolean;
  onPick: (id: SpanTab) => void;
}) {
  const pick = useCallback(() => onPick(id), [id, onPick]);
  return (
    <Pressable
      onPress={pick}
      style={[styles.spanTab, active ? styles.spanTabActive : null]}
      accessibilityRole="tab"
      testID={`signoz-span-tab-${id}`}
    >
      <Text style={[styles.spanTabText, active ? styles.spanTabTextActive : null]}>{label}</Text>
    </Pressable>
  );
}

function SpanPanel({
  ctx,
  trace,
  span,
}: {
  ctx: CockpitContext;
  trace: SignozTraceDetail;
  span: SignozSpan;
}) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<SpanTab>("attributes");
  const exceptions = span.events.filter((event) => event.name === "exception");
  const subject = useMemo(
    () => ({
      kind: "span" as const,
      traceId: trace.traceId,
      spanId: span.spanId,
      webUrl: trace.webUrl,
      summary: `${span.service} · ${span.name} · ${formatDuration(span.duration_ms)}${
        span.hasError ? ` · error${span.statusMessage ? `: ${span.statusMessage}` : ""}` : ""
      }`,
    }),
    [span, trace.traceId, trace.webUrl],
  );
  const actions = useEntityActionsNode({
    serverId: ctx.serverId,
    webUrl: null,
    subject,
    connectionName: ctx.connection.name,
    rangeLabel: ctx.rangeLabel,
    compact: true,
  });
  const details: [string, string][] = [
    [t("signozCockpit.traces.span.service"), span.service],
    [t("signozCockpit.traces.span.kind"), span.kind],
    [t("signozCockpit.traces.span.start"), `+${formatDuration(span.start_ms - trace.start_ms)}`],
    [t("signozCockpit.traces.span.duration"), formatDuration(span.duration_ms)],
    [t("signozCockpit.traces.span.status"), span.statusCode || "–"],
    ...(span.statusMessage
      ? ([[t("signozCockpit.traces.span.statusMessage"), span.statusMessage]] as [string, string][])
      : []),
    [t("signozCockpit.traces.span.spanId"), span.spanId],
  ];
  return (
    <Card
      title={span.name}
      style={ctx.compact ? null : styles.spanPanel}
      testID="signoz-span-panel"
      actions={actions}
    >
      {span.hasError ? (
        <ToneChip
          label={t("signozCockpit.traces.span.error")}
          tone="danger"
          testID="signoz-span-error"
        />
      ) : null}
      <KeyValueList entries={details} emptyText="" />
      <View style={styles.spanTabs} accessibilityRole="tablist">
        <SpanTabButton
          id="attributes"
          label={t("signozCockpit.traces.span.attributes")}
          active={tab === "attributes"}
          onPick={setTab}
        />
        <SpanTabButton
          id="events"
          label={t("signozCockpit.traces.span.events", { count: span.events.length })}
          active={tab === "events"}
          onPick={setTab}
        />
        <SpanTabButton
          id="exceptions"
          label={t("signozCockpit.traces.span.exceptions", { count: exceptions.length })}
          active={tab === "exceptions"}
          onPick={setTab}
        />
      </View>
      {tab === "attributes" ? (
        <>
          <KeyValueList
            entries={sortedEntries(span.attributes)}
            emptyText={t("signozCockpit.traces.span.none")}
            testID="signoz-span-attributes"
          />
          <Text style={styles.panelHeading}>{t("signozCockpit.traces.span.resource")}</Text>
          <KeyValueList
            entries={sortedEntries(span.resource)}
            emptyText={t("signozCockpit.traces.span.none")}
          />
        </>
      ) : null}
      {tab === "events" ? <SpanEvents events={span.events} traceStart={trace.start_ms} /> : null}
      {tab === "exceptions" ? <SpanEvents events={exceptions} traceStart={trace.start_ms} /> : null}
    </Card>
  );
}

function SpanEvents({ events, traceStart }: { events: SignozSpan["events"]; traceStart: number }) {
  const { t } = useTranslation();
  if (events.length === 0)
    return <Text style={styles.metaText}>{t("signozCockpit.traces.span.none")}</Text>;
  return (
    <>
      {keyed(events, (event) => `${event.name}-${event.t_ms}`).map(
        ({ item: event, key: eventKey }) => (
          <View key={eventKey} style={styles.event} testID="signoz-span-event">
            <Text style={[styles.eventTitle, event.name === "exception" ? styles.danger : null]}>
              {`${event.name} · +${formatDuration(event.t_ms - traceStart)}`}
            </Text>
            {event.attributes["exception.stacktrace"] ? (
              <ScrollView horizontal>
                <Text style={styles.stackText} selectable dataSet={CODE_SURFACE_DATASET}>
                  {event.attributes["exception.stacktrace"]}
                </Text>
              </ScrollView>
            ) : null}
            <KeyValueList
              entries={sortedEntries(event.attributes).filter(
                ([name]) => name !== "exception.stacktrace",
              )}
              emptyText=""
            />
          </View>
        ),
      )}
    </>
  );
}

function RelatedLogs({ ctx, traceId }: { ctx: CockpitContext; traceId: string }) {
  const { t } = useTranslation();
  const { openLogs } = useCockpitActions(ctx.serverId);
  const filter = traceLogsFilter(traceId);
  // Logs of a trace can sit outside the picked window; look a day around now.
  const load = useSignoz(ctx.serverId, "signoz.logs.search.request", {
    connectionId: ctx.connectionId,
    start_ms: Math.min(ctx.range.start_ms, ctx.range.end_ms - 24 * 60 * 60_000),
    end_ms: ctx.range.end_ms,
    filter,
    limit: 50,
  });
  const openAll = useCallback(() => openLogs(filter), [filter, openLogs]);
  const openButton = useMemo(
    () => (
      <Button size="sm" variant="ghost" onPress={openAll} testID="signoz-trace-open-logs">
        {t("signozCockpit.traces.openInLogs")}
      </Button>
    ),
    [openAll, t],
  );
  return (
    <Card
      title={t("signozCockpit.traces.relatedLogs")}
      testID="signoz-trace-logs"
      actions={openButton}
    >
      {load.error ? <ErrorState serverId={ctx.serverId} error={load.error} /> : null}
      {load.loading ? <LoadingState /> : null}
      {load.data && load.data.logs.length === 0 ? (
        <EmptyText text={t("signozCockpit.traces.noLogs")} />
      ) : null}
      <TableFrame>
        {(load.data?.logs ?? []).map((row) => (
          <LogLine key={row.id} row={row} compact={ctx.compact} />
        ))}
      </TableFrame>
    </Card>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  flex: { flex: 1, minWidth: 0 },
  head: {
    gap: theme.spacing[2],
    padding: theme.spacing[3],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    zIndex: 5,
  },
  headRow: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2], flexWrap: "wrap" },
  listContent: { paddingBottom: theme.spacing[6] },
  pad: { padding: theme.spacing[3], gap: theme.spacing[3] },
  controls: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  label: { fontSize: 13, color: theme.colors.foregroundMuted },
  select: {
    height: 30,
    minWidth: 180,
    paddingHorizontal: 10,
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  selectText: {
    flex: 1,
    fontSize: 13,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foreground,
  },
  duration: { padding: theme.spacing[3], gap: theme.spacing[2] },
  durationTitle: { fontSize: 13, color: theme.colors.foreground },
  durationRow: {
    flexDirection: "row",
    alignItems: "center",
    height: 30,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 6,
    overflow: "hidden",
  },
  durationTag: {
    fontSize: 11,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foregroundMuted,
    paddingHorizontal: 8,
    backgroundColor: theme.colors.surface2,
    lineHeight: 28,
  },
  durationInput: {
    flex: 1,
    height: 28,
    paddingHorizontal: 8,
    fontSize: 12,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foreground,
  },
  more: { alignItems: "center", paddingVertical: theme.spacing[3] },
  twoLine: { flex: 1, gap: 2 },
  name: { fontSize: 14, fontWeight: theme.fontWeight.medium, color: theme.colors.foreground },
  secondLine: { fontSize: 12, color: theme.colors.foregroundMuted, fontVariant: ["tabular-nums"] },
  danger: { color: theme.colors.statusDanger },
  durationCell: { width: 156, flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  durationTrack: {
    flex: 1,
    height: 6,
    borderRadius: 3,
    backgroundColor: theme.colors.surface2,
    overflow: "hidden",
  },
  durationBar: { height: 6, borderRadius: 3, backgroundColor: theme.colors.terminal.blue },
  durationBarError: { backgroundColor: theme.colors.statusDanger },
  durationText: {
    width: 70,
    textAlign: "right",
    fontSize: 13,
    color: theme.colors.foreground,
    fontVariant: ["tabular-nums"],
  },
  detailContent: { gap: theme.spacing[3], paddingBottom: theme.spacing[6] },
  traceHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    flexWrap: "wrap",
  },
  backButton: {
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  traceIdBox: {
    flexDirection: "row",
    alignItems: "center",
    height: 32,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    overflow: "hidden",
    flexShrink: 1,
  },
  traceIdLabel: {
    fontSize: 13,
    color: theme.colors.foregroundMuted,
    paddingHorizontal: 10,
    lineHeight: 30,
    backgroundColor: theme.colors.surface1,
  },
  traceIdValue: {
    fontSize: 13,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foreground,
    paddingHorizontal: 10,
    lineHeight: 30,
    backgroundColor: theme.colors.surface2,
    flexShrink: 1,
  },
  traceMeta: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    flexWrap: "wrap",
  },
  metaText: { fontSize: 13, color: theme.colors.foregroundMuted },
  metaPill: {
    fontSize: 12,
    color: theme.colors.foreground,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.colors.border,
    marginRight: theme.spacing[2],
  },
  section: {
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 12,
    backgroundColor: theme.colors.surface1,
    overflow: "hidden",
  },
  collapsibleHead: {
    flexDirection: "row",
    alignItems: "center",
    height: 40,
    paddingHorizontal: theme.spacing[3],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  collapsibleToggle: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  collapsibleTitle: {
    fontSize: 14,
    color: theme.colors.foreground,
    fontWeight: theme.fontWeight.medium,
  },
  counts: { flexDirection: "row", alignItems: "center", gap: theme.spacing[3] },
  split: { flexDirection: "row", alignItems: "flex-start", gap: theme.spacing[3] },
  stack: { gap: theme.spacing[3] },
  phoneWide: { width: 820 },
  flame: { paddingHorizontal: theme.spacing[3], paddingBottom: theme.spacing[3] },
  flameRow: { height: 24, position: "relative", marginTop: 2 },
  flameBar: {
    position: "absolute",
    top: 0,
    height: 22,
    borderRadius: 3,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 6,
    overflow: "hidden",
  },
  flameSelected: { borderWidth: 2, borderColor: theme.colors.foreground },
  flameText: { flex: 1, fontSize: 11, color: "#FFFFFF" },
  flameDuration: { fontSize: 11, color: "#FFFFFF", marginLeft: 6 },
  dim: { opacity: 0.35 },
  ruler: { flexDirection: "row", height: 28 },
  rulerTrack: { flex: 1, position: "relative", marginRight: theme.spacing[3] },
  rulerTick: { position: "absolute", top: 4, alignItems: "flex-start" },
  rulerMark: { width: 1, height: 6, backgroundColor: theme.colors.borderAccent },
  rulerText: {
    fontSize: 10,
    color: theme.colors.foregroundMuted,
    fontVariant: ["tabular-nums"],
    marginTop: 2,
    marginLeft: -2,
  },
  waterRow: { flexDirection: "row", alignItems: "center", height: 30 },
  waterRowSelected: { backgroundColor: theme.colors.selectedRow },
  treeCell: {
    width: TREE_WIDTH,
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "stretch",
    paddingLeft: theme.spacing[2],
    borderRightWidth: 1,
    borderRightColor: theme.colors.border,
  },
  chevron: { width: 18, alignItems: "center" },
  treeLabel: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    alignSelf: "stretch",
    paddingRight: theme.spacing[2],
  },
  countBadge: {
    minWidth: 18,
    textAlign: "center",
    fontSize: 10,
    color: theme.colors.foregroundMuted,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 9,
    paddingHorizontal: 4,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  spanName: { flexShrink: 1, fontSize: 13, color: theme.colors.foreground },
  spanService: { flexShrink: 1, fontSize: 12, color: theme.colors.foregroundMuted },
  timeline: {
    flex: 1,
    alignSelf: "stretch",
    position: "relative",
    justifyContent: "center",
    marginRight: theme.spacing[3],
  },
  waterBar: { position: "absolute", height: 16, top: 7, borderRadius: 3 },
  waterText: {
    position: "absolute",
    top: 7,
    fontSize: 11,
    color: theme.colors.foregroundMuted,
    fontVariant: ["tabular-nums"],
  },
  waterTextInside: { color: "#FFFFFF" },
  c0: { backgroundColor: theme.colors.terminal.blue },
  c1: { backgroundColor: theme.colors.terminal.magenta },
  c2: { backgroundColor: theme.colors.terminal.cyan },
  c3: { backgroundColor: theme.colors.terminal.green },
  c4: { backgroundColor: theme.colors.terminal.yellow },
  c5: { backgroundColor: theme.colors.terminal.brightBlue },
  c6: { backgroundColor: theme.colors.terminal.brightMagenta },
  c7: { backgroundColor: theme.colors.terminal.brightCyan },
  barError: { backgroundColor: theme.colors.statusDanger },
  spanPanel: { width: 380 },
  spanTabs: {
    flexDirection: "row",
    gap: theme.spacing[4],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  spanTab: {
    paddingVertical: theme.spacing[2],
    borderBottomWidth: 2,
    borderBottomColor: "transparent",
  },
  spanTabActive: { borderBottomColor: theme.colors.foreground },
  spanTabText: { fontSize: 13, color: theme.colors.foregroundMuted },
  spanTabTextActive: { color: theme.colors.foreground, fontWeight: theme.fontWeight.medium },
  panelHeading: {
    fontSize: 12,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foregroundMuted,
    marginTop: theme.spacing[2],
  },
  event: { gap: 4, paddingVertical: 4 },
  eventTitle: { fontSize: 13, fontWeight: theme.fontWeight.medium, color: theme.colors.foreground },
  stackText: {
    fontSize: 12,
    lineHeight: 18,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foreground,
  },
}));
