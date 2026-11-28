import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import {
  ChartColumn,
  Download,
  ExternalLink,
  List,
  Minus,
  Pause,
  Play,
  Plus,
  Radio,
  SlidersHorizontal,
  Table,
  Waypoints,
  X,
} from "lucide-react-native";
import type { SignozLogRow, SignozSeries } from "@jagentdesk/protocol/signoz/rpc-schemas";
import {
  AdaptiveModalSheet,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownTrigger,
  Switch,
  isWeb,
  openExternalUrl,
  useHostRuntimeClient,
  type Theme,
  CODE_SURFACE_DATASET,
} from "../../../../packages/app/src/plugins/builtin/host-api";
import { TimeSeriesChart, type SeriesTone } from "./charts";
import type { CockpitContext } from "./context";
import { SignozRequestError, useSignoz } from "./data";
import {
  ExplorerLayout,
  FacetPanel,
  FacetsButton,
  QueryBar,
  RunQueryButton,
  Toolbar,
  ToolbarSpacer,
  ViewTabs,
  useFacetExclusions,
  type FacetField,
  type ViewTab,
} from "./explorer";
import {
  appendCondition,
  combineFilter,
  formatCompact,
  formatPreciseTime,
  mergeTailBatch,
  severityTone,
  type SeverityTone,
} from "./model";
import { patchView, useCockpitActions, useCockpitView } from "./store";
import { EmptyText, ErrorState, LoadingState, useEntityActionsNode } from "./ui";

const PAGE = 100;
const TAIL_CAP = 1000;

type LogsView = "list" | "timeseries" | "table";
type LogFormat = "raw" | "default" | "column";
type DetailTab = "overview" | "json" | "context";

/** SigNoz's Logs Explorer facet groups, in its order. */
const LOG_FACETS: readonly FacetField[] = [
  { key: "severity_text", label: "Severity Text", open: true },
  { key: "deployment.environment", label: "Deployment Environment", open: true },
  { key: "service.name", label: "Service Name" },
  { key: "host.name", label: "Host Name" },
  { key: "k8s.cluster.name", label: "K8s Cluster Name" },
  { key: "k8s.deployment.name", label: "K8s Deployment Name" },
  { key: "k8s.namespace.name", label: "K8s Namespace Name" },
  { key: "k8s.pod.name", label: "K8s Pod Name" },
  { key: "scope_name", label: "Scope Name" },
];

const mutedIcon = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const ThemedX = withUnistyles(X);
const ThemedPlus = withUnistyles(Plus);
const ThemedMinus = withUnistyles(Minus);

/** Severity → chart tone, SigNoz's meaning colours. */
function severityChartTone(series: SignozSeries): SeriesTone {
  const tone = severityTone(series.labels.severity_text ?? series.label, 0);
  if (tone === "danger" || tone === "warning" || tone === "info") return tone;
  return "muted";
}

function sevBarStyle(tone: SeverityTone) {
  if (tone === "danger") return styles.sevDanger;
  if (tone === "warning") return styles.sevWarning;
  if (tone === "info") return styles.sevInfo;
  return styles.sevMuted;
}

/** Logs (spec 43.3), laid out like SigNoz's Logs Explorer. */
export function LogsSection({ ctx }: { ctx: CockpitContext }) {
  const { t } = useTranslation();
  const view = useCockpitView(ctx.serverId);
  const [tab, setTab] = useState<LogsView>("list");
  const [draft, setDraft] = useState(view.logsFilter ?? "");
  const [query, setQuery] = useState(view.logsFilter ?? "");
  const [live, setLive] = useState(false);
  const [facetsOpen, setFacetsOpen] = useState(false);
  const facets = useFacetExclusions();
  const filter = combineFilter(query, facets.exclusions);

  // A trace or exception opens Logs with its filter; take it once, then the bar owns it.
  useEffect(() => {
    if (view.logsFilter === null) return;
    setDraft(view.logsFilter);
    setQuery(view.logsFilter);
    setLive(false);
    patchView(ctx.serverId, { logsFilter: null });
  }, [ctx.serverId, view.logsFilter]);

  const run = useCallback(() => setQuery(draft.trim()), [draft]);
  const addCondition = useCallback(
    (field: string, op: "=" | "!=", value: string) => {
      const next = appendCondition(query, field, op, value);
      setDraft(next);
      setQuery(next);
    },
    [query],
  );
  const toggleLive = useCallback(() => setLive((value) => !value), []);
  const openFacets = useCallback(() => setFacetsOpen(true), []);
  const closeFacets = useCallback(() => setFacetsOpen(false), []);
  const tabs = useMemo<ViewTab<LogsView>[]>(
    () => [
      { id: "list", label: t("signozCockpit.explorer.listView"), icon: List },
      { id: "timeseries", label: t("signozCockpit.explorer.timeSeries"), icon: ChartColumn },
      { id: "table", label: t("signozCockpit.explorer.table"), icon: Table },
    ],
    [t],
  );
  const facetPanel = useMemo(
    () => (
      <FacetPanel
        ctx={ctx}
        signal="logs"
        fields={LOG_FACETS}
        expression={query}
        exclusions={facets.exclusions}
        onToggle={facets.toggle}
        onReset={facets.reset}
        inSheet={ctx.compact}
      />
    ),
    [ctx, facets.exclusions, facets.reset, facets.toggle, query],
  );

  return (
    <ExplorerLayout
      ctx={ctx}
      facets={facetPanel}
      facetsOpen={facetsOpen}
      onCloseFacets={closeFacets}
      testID="signoz-logs"
    >
      <View style={styles.head}>
        <View style={styles.headRow}>
          <ViewTabs tabs={tabs} value={tab} onChange={setTab} />
          <ToolbarSpacer />
          {ctx.compact ? <FacetsButton onPress={openFacets} count={facets.count} /> : null}
          <Button
            size="sm"
            variant={live ? "default" : "secondary"}
            leftIcon={Radio}
            onPress={toggleLive}
            testID="signoz-logs-live"
          >
            {live ? t("signozCockpit.logs.stopTail") : t("signozCockpit.logs.liveTail")}
          </Button>
          <RunQueryButton onPress={run} compact={ctx.compact} />
        </View>
        <QueryBar
          ctx={ctx}
          signal="logs"
          value={draft}
          onChange={setDraft}
          onRun={run}
          placeholder={t("signozCockpit.logs.filterPlaceholder")}
          testID="signoz-logs-filter"
        />
      </View>
      {tab === "list" ? (
        <LogList ctx={ctx} filter={filter} live={live} onCondition={addCondition} />
      ) : null}
      {tab === "timeseries" ? <LogsTimeSeries ctx={ctx} filter={filter} /> : null}
      {tab === "table" ? <LogsTable ctx={ctx} filter={filter} /> : null}
    </ExplorerLayout>
  );
}

// ── list view ───────────────────────────────────────────────────────────

function OptionItem<T extends string | number>({
  value,
  selected,
  onPick,
  label,
}: {
  value: T;
  selected: boolean;
  onPick: (value: T) => void;
  label: string;
}) {
  const pick = useCallback(() => onPick(value), [onPick, value]);
  return (
    <DropdownMenuItem onSelect={pick} selected={selected} testID={`signoz-option-${value}`}>
      {label}
    </DropdownMenuItem>
  );
}

function downloadRows(rows: readonly SignozLogRow[], format: "json" | "csv"): void {
  if (!isWeb) return;
  const body =
    format === "json"
      ? JSON.stringify(rows, null, 2)
      : [
          "timestamp,severity_text,service.name,trace_id,body",
          ...rows.map((row) =>
            [formatPreciseTime(row.timestamp_ms), row.severity, row.service, row.traceId, row.body]
              .map((cell) => `"${String(cell).replace(/"/g, '""')}"`)
              .join(","),
          ),
        ].join("\n");
  const blob = new Blob([body], { type: format === "json" ? "application/json" : "text/csv" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `signoz-logs.${format}`;
  anchor.click();
  URL.revokeObjectURL(url);
}

function LogList({
  ctx,
  filter,
  live,
  onCondition,
}: {
  ctx: CockpitContext;
  filter: string;
  live: boolean;
  onCondition: (field: string, op: "=" | "!=", value: string) => void;
}) {
  const { t } = useTranslation();
  const [frequency, setFrequency] = useState(!ctx.compact);
  const [order, setOrder] = useState<"desc" | "asc">("desc");
  const [format, setFormat] = useState<LogFormat>("raw");
  const [maxLines, setMaxLines] = useState(1);
  const [selected, setSelected] = useState<SignozLogRow | null>(null);
  const [rows, setRows] = useState<SignozLogRow[]>([]);
  const closeDetail = useCallback(() => setSelected(null), []);
  const download = useCallback((kind: "json" | "csv") => downloadRows(rows, kind), [rows]);
  const downloadJson = useCallback(() => download("json"), [download]);
  const downloadCsv = useCallback(() => download("csv"), [download]);
  const orderLabel =
    order === "desc" ? t("signozCockpit.logs.orderDesc") : t("signozCockpit.logs.orderAsc");
  const formats = useMemo(
    () =>
      [
        ["raw", t("signozCockpit.logs.formatRaw")],
        ["default", t("signozCockpit.logs.formatDefault")],
        ["column", t("signozCockpit.logs.formatColumn")],
      ] as const,
    [t],
  );

  return (
    <View style={styles.listRoot}>
      <Toolbar>
        <Text style={styles.toolbarLabel}>{t("signozCockpit.logs.frequency")}</Text>
        <Switch
          value={frequency}
          onValueChange={setFrequency}
          accessibilityLabel={t("signozCockpit.logs.frequency")}
          testID="signoz-logs-frequency"
        />
        <ToolbarSpacer />
        <Text style={styles.toolbarLabel}>{t("signozCockpit.logs.orderBy")}</Text>
        <DropdownMenu>
          <DropdownTrigger style={styles.select} testID="signoz-logs-order">
            <Text style={styles.selectText}>{orderLabel}</Text>
          </DropdownTrigger>
          <DropdownMenuContent align="end" width={220}>
            <OptionItem
              value="desc"
              selected={order === "desc"}
              onPick={setOrder}
              label={t("signozCockpit.logs.orderDesc")}
            />
            <OptionItem
              value="asc"
              selected={order === "asc"}
              onPick={setOrder}
              label={t("signozCockpit.logs.orderAsc")}
            />
          </DropdownMenuContent>
        </DropdownMenu>
        {isWeb ? (
          <DropdownMenu>
            <DropdownTrigger
              style={styles.iconSelect}
              testID="signoz-logs-download"
              accessibilityLabel={t("signozCockpit.logs.download")}
              chevron={null}
            >
              <ThemedDownload size={15} uniProps={mutedIcon} />
            </DropdownTrigger>
            <DropdownMenuContent align="end" width={200}>
              <DropdownMenuItem onSelect={downloadJson}>
                {t("signozCockpit.logs.downloadJson")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={downloadCsv}>
                {t("signozCockpit.logs.downloadCsv")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        <DropdownMenu>
          <DropdownTrigger
            style={styles.iconSelect}
            testID="signoz-logs-options"
            accessibilityLabel={t("signozCockpit.logs.options")}
            chevron={null}
          >
            <ThemedSliders size={15} uniProps={mutedIcon} />
          </DropdownTrigger>
          <DropdownMenuContent align="end" width={220}>
            {formats.map(([id, label]) => (
              <OptionItem
                key={id}
                value={id}
                selected={format === id}
                onPick={setFormat}
                label={label}
              />
            ))}
            <DropdownMenuSeparator />
            {[1, 2, 3, 5].map((lines) => (
              <OptionItem
                key={lines}
                value={lines}
                selected={maxLines === lines}
                onPick={setMaxLines}
                label={t("signozCockpit.logs.maxLines", { count: lines })}
              />
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </Toolbar>
      {frequency ? <FrequencyChart ctx={ctx} filter={filter} /> : null}
      {live ? (
        <LiveRows
          ctx={ctx}
          filter={filter}
          format={format}
          maxLines={maxLines}
          onSelect={setSelected}
          selectedId={selected?.id ?? null}
          onRows={setRows}
        />
      ) : (
        <SearchRows
          ctx={ctx}
          filter={filter}
          order={order}
          format={format}
          maxLines={maxLines}
          onSelect={setSelected}
          selectedId={selected?.id ?? null}
          onRows={setRows}
        />
      )}
      {selected ? (
        <LogDetail ctx={ctx} row={selected} onClose={closeDetail} onCondition={onCondition} />
      ) : null}
    </View>
  );
}
const ThemedDownload = withUnistyles(Download);
const ThemedSliders = withUnistyles(SlidersHorizontal);

/** Stacked bars of log counts per severity over the window, SigNoz's "Frequency chart". */
function FrequencyChart({ ctx, filter }: { ctx: CockpitContext; filter: string }) {
  const load = useSignoz(ctx.serverId, "signoz.query.aggregate.request", {
    connectionId: ctx.connectionId,
    start_ms: ctx.range.start_ms,
    end_ms: ctx.range.end_ms,
    signal: "logs",
    aggregations: ["count()"],
    groupBy: ["severity_text"],
    filter,
    requestType: "time_series",
    step_s: ctx.step_s,
  });
  return (
    <View style={styles.frequency} testID="signoz-logs-frequency-chart">
      {load.error ? <ErrorState serverId={ctx.serverId} error={load.error} /> : null}
      {load.loading ? <LoadingState /> : null}
      {load.data?.result ? (
        <TimeSeriesChart
          series={load.data.result.series}
          unit=""
          variant="stacked"
          height={140}
          colorFor={severityChartTone}
          domain={ctx.range}
        />
      ) : null}
    </View>
  );
}

function ColumnHead({ format }: { format: LogFormat }) {
  const { t } = useTranslation();
  return (
    <View style={styles.columnHead}>
      <View style={styles.sevSpacer} />
      <Text style={[styles.headCell, styles.timeCell]}>{t("signozCockpit.logs.timestamp")}</Text>
      {format !== "raw" ? (
        <Text style={[styles.headCell, styles.sevCell]}>{t("signozCockpit.logs.severity")}</Text>
      ) : null}
      {format === "column" ? (
        <Text style={[styles.headCell, styles.serviceCell]}>{t("signozCockpit.logs.service")}</Text>
      ) : null}
      <Text style={[styles.headCell, styles.bodyCell]}>{t("signozCockpit.logs.body")}</Text>
    </View>
  );
}

function SearchRows({
  ctx,
  filter,
  order,
  format,
  maxLines,
  onSelect,
  selectedId,
  onRows,
}: {
  ctx: CockpitContext;
  filter: string;
  order: "desc" | "asc";
  format: LogFormat;
  maxLines: number;
  onSelect: (row: SignozLogRow) => void;
  selectedId: string | null;
  onRows: (rows: SignozLogRow[]) => void;
}) {
  const { t } = useTranslation();
  const [offset, setOffset] = useState(0);
  const [earlier, setEarlier] = useState<SignozLogRow[]>([]);
  const load = useSignoz(ctx.serverId, "signoz.logs.search.request", {
    connectionId: ctx.connectionId,
    start_ms: ctx.range.start_ms,
    end_ms: ctx.range.end_ms,
    ...(filter ? { filter } : {}),
    limit: PAGE,
    offset,
    order,
  });
  useEffect(() => {
    setOffset(0);
    setEarlier([]);
  }, [ctx.connectionId, ctx.range, filter, order]);
  const rows = useMemo(() => {
    const page = load.data?.logs ?? [];
    if (offset === 0) return page;
    const seen = new Set(earlier.map((row) => row.id));
    return [...earlier, ...page.filter((row) => !seen.has(row.id))];
  }, [earlier, load.data, offset]);
  useEffect(() => onRows(rows), [onRows, rows]);
  const more = useCallback(() => {
    const next = load.data?.nextOffset;
    if (next === null || next === undefined) return;
    setEarlier(rows);
    setOffset(next);
  }, [load.data, rows]);
  const hasMore = load.data?.nextOffset !== null && load.data?.nextOffset !== undefined;
  const status = useMemo(
    () => (
      <>
        {load.error ? (
          <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
        ) : null}
        {load.loading && rows.length === 0 ? <LoadingState /> : null}
        {!load.loading && !load.error && rows.length === 0 ? (
          <EmptyText text={t("signozCockpit.logs.empty")} testID="signoz-logs-empty" />
        ) : null}
      </>
    ),
    [ctx.serverId, load.error, load.loading, load.reload, rows.length, t],
  );
  const moreButton = useMemo(
    () =>
      hasMore ? (
        <View style={styles.more}>
          <Button
            size="sm"
            variant="secondary"
            onPress={more}
            loading={load.fetching}
            testID="signoz-logs-more"
          >
            {t("signozCockpit.loadMore")}
          </Button>
        </View>
      ) : null,
    [hasMore, load.fetching, more, t],
  );
  return (
    <LogRows
      rows={rows}
      format={format}
      maxLines={maxLines}
      onSelect={onSelect}
      selectedId={selectedId}
      compact={ctx.compact}
      top={status}
      bottom={moreButton}
    />
  );
}

/**
 * Live tail: one daemon subscription per filter; batches arrive oldest first every 2 s. Pausing
 * keeps the subscription and holds new lines until Resume, so nothing scrolls under the reader.
 */
function LiveRows({
  ctx,
  filter,
  format,
  maxLines,
  onSelect,
  selectedId,
  onRows,
}: {
  ctx: CockpitContext;
  filter: string;
  format: LogFormat;
  maxLines: number;
  onSelect: (row: SignozLogRow) => void;
  selectedId: string | null;
  onRows: (rows: SignozLogRow[]) => void;
}) {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(ctx.serverId);
  const [rows, setRows] = useState<SignozLogRow[]>([]);
  const [held, setHeld] = useState<SignozLogRow[]>([]);
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState<SignozRequestError | null>(null);
  const [starting, setStarting] = useState(true);
  const pausedRef = useRef(paused);
  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);
  useEffect(() => onRows(rows), [onRows, rows]);

  useEffect(() => {
    if (!client || !ctx.focused) return undefined;
    let cancelled = false;
    let subscriptionId: string | null = null;
    setRows([]);
    setHeld([]);
    setError(null);
    setStarting(true);
    const off = client.on("signoz.logs.tail.batch", (message) => {
      const payload = message.payload;
      if (cancelled || payload.subscriptionId !== subscriptionId) return;
      if (payload.error) {
        setError(new SignozRequestError(payload.error, payload.errorCode));
        return;
      }
      setError(null);
      if (pausedRef.current) setHeld((previous) => [...previous, ...payload.logs].slice(-TAIL_CAP));
      else setRows((previous) => mergeTailBatch(previous, payload.logs, TAIL_CAP));
    });
    client
      .signoz("signoz.logs.tail.subscribe.request", {
        connectionId: ctx.connectionId,
        ...(filter ? { filter } : {}),
      })
      .then((payload) => {
        if (cancelled) {
          if (payload.subscriptionId) {
            void client
              .signoz("signoz.logs.tail.unsubscribe.request", {
                subscriptionId: payload.subscriptionId,
              })
              .catch(() => undefined);
          }
          return undefined;
        }
        setStarting(false);
        if (payload.error || !payload.subscriptionId) {
          setError(
            new SignozRequestError(payload.error ?? "Live tail did not start", payload.errorCode),
          );
          return undefined;
        }
        subscriptionId = payload.subscriptionId;
        return undefined;
      })
      .catch((caught: unknown) => {
        if (cancelled) return;
        setStarting(false);
        setError(
          new SignozRequestError(caught instanceof Error ? caught.message : String(caught), null),
        );
      });
    return () => {
      cancelled = true;
      off();
      if (subscriptionId) {
        void client
          .signoz("signoz.logs.tail.unsubscribe.request", { subscriptionId })
          .catch(() => undefined);
      }
    };
  }, [client, ctx.connectionId, ctx.focused, filter]);

  const togglePause = useCallback(() => {
    if (paused) {
      setRows((previous) => mergeTailBatch(previous, held, TAIL_CAP));
      setHeld([]);
    }
    setPaused(!paused);
  }, [held, paused]);
  const status = (
    <>
      <View style={styles.tailBar} testID="signoz-logs-tail">
        <View style={[styles.liveDot, paused ? styles.liveDotPaused : null]} />
        <Text style={styles.tailText} testID="signoz-logs-tail-status">
          {paused
            ? t("signozCockpit.logs.paused", { count: held.length })
            : t("signozCockpit.logs.tailing", { count: rows.length })}
        </Text>
        <Button
          size="sm"
          variant="secondary"
          leftIcon={paused ? Play : Pause}
          onPress={togglePause}
          testID="signoz-logs-pause"
        >
          {paused ? t("signozCockpit.logs.resume") : t("signozCockpit.logs.pause")}
        </Button>
      </View>
      {error ? <ErrorState serverId={ctx.serverId} error={error} /> : null}
      {starting ? <LoadingState /> : null}
      {!starting && !error && rows.length === 0 ? (
        <EmptyText text={t("signozCockpit.logs.waiting")} />
      ) : null}
    </>
  );

  return (
    <LogRows
      rows={rows}
      format={format}
      maxLines={maxLines}
      onSelect={onSelect}
      selectedId={selectedId}
      compact={ctx.compact}
      top={status}
    />
  );
}

function LogRows({
  rows,
  format,
  maxLines,
  onSelect,
  selectedId,
  compact,
  top,
  bottom,
}: {
  rows: readonly SignozLogRow[];
  format: LogFormat;
  maxLines: number;
  onSelect: (row: SignozLogRow) => void;
  selectedId: string | null;
  compact: boolean;
  /** Status rows above the lines (tail bar, errors, empty). */
  top: ReactNode;
  /** "Load more" under the lines. */
  bottom?: ReactNode;
}) {
  return (
    <>
      {compact ? null : <ColumnHead format={format} />}
      <ScrollView
        style={styles.rows}
        contentContainerStyle={styles.rowsContent}
        testID="signoz-log-rows"
      >
        {top}
        {rows.map((row) => (
          <LogLine
            key={row.id}
            row={row}
            format={format}
            maxLines={maxLines}
            onSelect={onSelect}
            selected={row.id === selectedId}
            compact={compact}
          />
        ))}
        {bottom}
      </ScrollView>
    </>
  );
}

/** One dense log line: severity bar, `YYYY-MM-DD HH:mm:ss.SSS`, the body on `maxLines` lines. */
export function LogLine({
  row,
  format = "raw",
  maxLines = 1,
  onSelect,
  selected = false,
  compact,
}: {
  row: SignozLogRow;
  format?: LogFormat;
  maxLines?: number;
  onSelect?: (row: SignozLogRow) => void;
  selected?: boolean;
  compact: boolean;
}) {
  const select = useCallback(() => onSelect?.(row), [onSelect, row]);
  const tone = severityTone(row.severity, row.severityNumber);
  return (
    <Pressable
      onPress={select}
      disabled={!onSelect}
      style={[
        styles.line,
        compact ? styles.lineCompact : null,
        selected ? styles.lineSelected : null,
      ]}
      dataSet={CODE_SURFACE_DATASET}
      accessibilityRole="button"
      accessibilityLabel={row.body.slice(0, 80)}
      testID={`signoz-log-${row.id}`}
    >
      <View style={[styles.sevBar, sevBarStyle(tone)]} />
      {compact ? (
        <View style={styles.lineStack}>
          <Text
            style={styles.time}
          >{`${formatPreciseTime(row.timestamp_ms)}  ${row.severity}  ${row.service}`}</Text>
          <Text style={styles.body} numberOfLines={Math.max(2, maxLines)}>
            {row.body}
          </Text>
        </View>
      ) : (
        <>
          <Text style={[styles.time, styles.timeCell]}>{formatPreciseTime(row.timestamp_ms)}</Text>
          {format !== "raw" ? (
            <Text style={[styles.sevText, styles.sevCell, sevTextStyle(tone)]} numberOfLines={1}>
              {row.severity}
            </Text>
          ) : null}
          {format === "column" ? (
            <Text style={[styles.body, styles.serviceCell]} numberOfLines={1}>
              {row.service}
            </Text>
          ) : null}
          <Text style={[styles.body, styles.bodyCell]} numberOfLines={maxLines}>
            {row.body}
          </Text>
        </>
      )}
    </Pressable>
  );
}

function sevTextStyle(tone: SeverityTone) {
  if (tone === "danger") return styles.sevTextDanger;
  if (tone === "warning") return styles.sevTextWarning;
  if (tone === "info") return styles.sevTextInfo;
  return styles.sevTextMuted;
}

// ── detail drawer ───────────────────────────────────────────────────────

/** SigNoz's log page for a line; SigNoz has no API link for logs, so it is built from the URL. */
function logWebUrl(baseUrl: string, row: SignozLogRow): string {
  return `${baseUrl.replace(/\/+$/, "")}/logs/logs-explorer?activeLogId=${encodeURIComponent(row.id)}`;
}

function DetailTabButton({
  id,
  label,
  active,
  onPick,
}: {
  id: DetailTab;
  label: string;
  active: boolean;
  onPick: (id: DetailTab) => void;
}) {
  const pick = useCallback(() => onPick(id), [id, onPick]);
  return (
    <Pressable
      onPress={pick}
      style={[styles.detailTab, active ? styles.detailTabActive : null]}
      accessibilityRole="tab"
      testID={`signoz-log-tab-${id}`}
    >
      <Text style={[styles.detailTabText, active ? styles.detailTabTextActive : null]}>
        {label}
      </Text>
    </Pressable>
  );
}

function FieldRow({
  field,
  value,
  onCondition,
}: {
  field: string;
  value: string;
  onCondition: (field: string, op: "=" | "!=", value: string) => void;
}) {
  const { t } = useTranslation();
  const include = useCallback(() => onCondition(field, "=", value), [field, onCondition, value]);
  const exclude = useCallback(() => onCondition(field, "!=", value), [field, onCondition, value]);
  return (
    <View style={styles.fieldRow} dataSet={CODE_SURFACE_DATASET}>
      <Text style={styles.fieldKey} numberOfLines={2} selectable>
        {field}
      </Text>
      <Text style={styles.fieldValue} selectable>
        {value}
      </Text>
      <Pressable
        onPress={include}
        style={styles.fieldAction}
        accessibilityRole="button"
        accessibilityLabel={t("signozCockpit.logs.filterFor", { field })}
        testID={`signoz-field-in-${field}`}
      >
        <ThemedPlus size={13} uniProps={mutedIcon} />
      </Pressable>
      <Pressable
        onPress={exclude}
        style={styles.fieldAction}
        accessibilityRole="button"
        accessibilityLabel={t("signozCockpit.logs.filterOut", { field })}
        testID={`signoz-field-out-${field}`}
      >
        <ThemedMinus size={13} uniProps={mutedIcon} />
      </Pressable>
    </View>
  );
}

function LogDetail({
  ctx,
  row,
  onClose,
  onCondition,
}: {
  ctx: CockpitContext;
  row: SignozLogRow;
  onClose: () => void;
  onCondition: (field: string, op: "=" | "!=", value: string) => void;
}) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<DetailTab>("overview");
  const { openTrace } = useCockpitActions(ctx.serverId);
  const viewTrace = useCallback(() => openTrace(row.traceId), [openTrace, row.traceId]);
  const webUrl = logWebUrl(ctx.connection.url, row);
  const openWeb = useCallback(() => void openExternalUrl(webUrl), [webUrl]);
  const subject = useMemo(
    () => ({
      kind: "log" as const,
      id: row.id,
      traceId: row.traceId,
      webUrl,
      summary: `${formatPreciseTime(row.timestamp_ms)} ${row.severity} ${row.service}: ${row.body.slice(0, 400)}`,
    }),
    [row, webUrl],
  );
  const ask = useEntityActionsNode({
    serverId: ctx.serverId,
    webUrl: null,
    subject,
    connectionName: ctx.connection.name,
    rangeLabel: ctx.rangeLabel,
    compact: true,
  });
  const fields = useMemo(() => {
    const base: [string, string][] = [
      ["timestamp", formatPreciseTime(row.timestamp_ms)],
      ["severity_text", row.severity],
      ["service.name", row.service],
    ];
    if (row.traceId) base.push(["trace_id", row.traceId]);
    if (row.spanId) base.push(["span_id", row.spanId]);
    const sorted = (map: Record<string, string>) =>
      Object.entries(map).sort(([a], [b]) => a.localeCompare(b));
    return { base, attributes: sorted(row.attributes), resources: sorted(row.resources) };
  }, [row]);
  const header = useMemo(() => ({ title: t("signozCockpit.logs.detailTitle") }), [t]);

  const body = (
    <View style={styles.detailBody} testID="signoz-log-detail">
      <View style={styles.detailActions}>
        {row.traceId ? (
          <Button
            size="sm"
            variant="secondary"
            leftIcon={Waypoints}
            onPress={viewTrace}
            testID="signoz-log-open-trace"
          >
            {t("signozCockpit.logs.viewTrace")}
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="secondary"
          leftIcon={ExternalLink}
          onPress={openWeb}
          testID="signoz-open-in-signoz"
        >
          {t("signozCockpit.openInSignoz")}
        </Button>
        {ask}
      </View>
      <View style={styles.detailTabs} accessibilityRole="tablist">
        <DetailTabButton
          id="overview"
          label={t("signozCockpit.logs.tabOverview")}
          active={tab === "overview"}
          onPick={setTab}
        />
        <DetailTabButton
          id="json"
          label={t("signozCockpit.logs.tabJson")}
          active={tab === "json"}
          onPick={setTab}
        />
        <DetailTabButton
          id="context"
          label={t("signozCockpit.logs.tabContext")}
          active={tab === "context"}
          onPick={setTab}
        />
      </View>
      <ScrollView style={styles.detailScroll} contentContainerStyle={styles.detailScrollContent}>
        {tab === "overview" ? (
          <>
            <Text style={styles.detailHeading}>{t("signozCockpit.logs.body")}</Text>
            <Text style={styles.detailBodyText} selectable dataSet={CODE_SURFACE_DATASET}>
              {row.body}
            </Text>
            <Text style={styles.detailHeading}>{t("signozCockpit.logs.fields")}</Text>
            {fields.base.map(([key, value]) => (
              <FieldRow key={key} field={key} value={value} onCondition={onCondition} />
            ))}
            <Text style={styles.detailHeading}>{t("signozCockpit.logs.attributes")}</Text>
            {fields.attributes.length === 0 ? (
              <Text style={styles.muted}>{t("signozCockpit.traces.span.none")}</Text>
            ) : null}
            {fields.attributes.map(([key, value]) => (
              <FieldRow key={key} field={key} value={value} onCondition={onCondition} />
            ))}
            <Text style={styles.detailHeading}>{t("signozCockpit.logs.resources")}</Text>
            {fields.resources.map(([key, value]) => (
              <FieldRow key={key} field={key} value={value} onCondition={onCondition} />
            ))}
          </>
        ) : null}
        {tab === "json" ? (
          <ScrollView horizontal>
            <Text style={styles.json} selectable dataSet={CODE_SURFACE_DATASET}>
              {JSON.stringify(row, null, 2)}
            </Text>
          </ScrollView>
        ) : null}
        {tab === "context" ? <LogContext ctx={ctx} row={row} /> : null}
      </ScrollView>
    </View>
  );

  if (ctx.compact) {
    return (
      <AdaptiveModalSheet
        header={header}
        visible
        onClose={onClose}
        scrollable={false}
        testID="signoz-log-detail-sheet"
      >
        {body}
      </AdaptiveModalSheet>
    );
  }
  return (
    <View style={styles.drawer} testID="signoz-log-drawer">
      <View style={styles.drawerHead}>
        <Text style={styles.drawerTitle}>{t("signozCockpit.logs.detailTitle")}</Text>
        <Pressable
          onPress={onClose}
          style={styles.fieldAction}
          accessibilityRole="button"
          accessibilityLabel={t("signozCockpit.close")}
          testID="signoz-log-detail-close"
        >
          <ThemedX size={16} uniProps={mutedIcon} />
        </Pressable>
      </View>
      {body}
    </View>
  );
}

/** The lines around one log from the same service, the selected one highlighted. */
function LogContext({ ctx, row }: { ctx: CockpitContext; row: SignozLogRow }) {
  const { t } = useTranslation();
  const load = useSignoz(ctx.serverId, "signoz.logs.search.request", {
    connectionId: ctx.connectionId,
    start_ms: row.timestamp_ms - 30_000,
    end_ms: row.timestamp_ms + 30_000,
    filter: `service.name = '${row.service.replace(/'/g, "")}'`,
    limit: 40,
    order: "asc",
  });
  return (
    <View testID="signoz-log-context">
      {load.error ? <ErrorState serverId={ctx.serverId} error={load.error} /> : null}
      {load.loading ? <LoadingState /> : null}
      {load.data && load.data.logs.length === 0 ? (
        <EmptyText text={t("signozCockpit.logs.empty")} />
      ) : null}
      {(load.data?.logs ?? []).map((entry) => (
        <LogLine key={entry.id} row={entry} selected={entry.id === row.id} compact={false} />
      ))}
    </View>
  );
}

// ── time series & table ─────────────────────────────────────────────────

function LogsTimeSeries({ ctx, filter }: { ctx: CockpitContext; filter: string }) {
  const load = useSignoz(ctx.serverId, "signoz.query.aggregate.request", {
    connectionId: ctx.connectionId,
    start_ms: ctx.range.start_ms,
    end_ms: ctx.range.end_ms,
    signal: "logs",
    aggregations: ["count()"],
    groupBy: ["severity_text"],
    filter,
    requestType: "time_series",
    step_s: ctx.step_s,
  });
  return (
    <ScrollView contentContainerStyle={styles.pad} testID="signoz-logs-timeseries">
      {load.error ? (
        <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
      ) : null}
      {load.loading ? <LoadingState /> : null}
      {load.data?.result ? (
        <TimeSeriesChart
          series={load.data.result.series}
          unit=""
          height={320}
          colorFor={severityChartTone}
          legend="stats"
          domain={ctx.range}
        />
      ) : null}
    </ScrollView>
  );
}

const TABLE_GROUPS = [
  "service.name",
  "severity_text",
  "host.name",
  "deployment.environment",
] as const;

function LogsTable({ ctx, filter }: { ctx: CockpitContext; filter: string }) {
  const { t } = useTranslation();
  const [group, setGroup] = useState<(typeof TABLE_GROUPS)[number]>("service.name");
  const load = useSignoz(ctx.serverId, "signoz.query.aggregate.request", {
    connectionId: ctx.connectionId,
    start_ms: ctx.range.start_ms,
    end_ms: ctx.range.end_ms,
    signal: "logs",
    aggregations: ["count()"],
    groupBy: [group],
    filter,
    requestType: "scalar",
    limit: 100,
  });
  const result = load.data?.result ?? null;
  return (
    <ScrollView contentContainerStyle={styles.pad} testID="signoz-logs-table">
      <View style={styles.tableControls}>
        <Text style={styles.toolbarLabel}>{t("signozCockpit.metrics.groupBy")}</Text>
        <DropdownMenu>
          <DropdownTrigger style={styles.select} testID="signoz-logs-table-group">
            <Text style={styles.selectText}>{group}</Text>
          </DropdownTrigger>
          <DropdownMenuContent align="start" width={240}>
            {TABLE_GROUPS.map((entry) => (
              <OptionItem
                key={entry}
                value={entry}
                selected={group === entry}
                onPick={setGroup}
                label={entry}
              />
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </View>
      {load.error ? (
        <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
      ) : null}
      {load.loading ? <LoadingState /> : null}
      {result && result.rows.length === 0 ? (
        <EmptyText text={t("signozCockpit.logs.empty")} />
      ) : null}
      {result && result.rows.length > 0 ? (
        <View style={styles.aggTable}>
          <View style={styles.aggHead}>
            <Text style={[styles.headCell, styles.aggKey]}>{group}</Text>
            <Text style={[styles.headCell, styles.aggValue]}>count()</Text>
          </View>
          {result.rows.map((row) => (
            <View key={String(row[0])} style={styles.aggRow}>
              <Text style={[styles.body, styles.aggKey]}>{String(row[0] ?? "–")}</Text>
              <Text style={[styles.body, styles.aggValue]}>
                {formatCompact(Number(row[1] ?? 0))}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  head: {
    gap: theme.spacing[2],
    padding: theme.spacing[3],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    zIndex: 5,
  },
  headRow: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2], flexWrap: "wrap" },
  listRoot: { flex: 1, minHeight: 0 },
  toolbarLabel: { fontSize: 13, color: theme.colors.foregroundMuted },
  select: {
    height: 30,
    minWidth: 150,
    paddingHorizontal: 10,
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  selectText: { flex: 1, fontSize: 13, color: theme.colors.foreground },
  iconSelect: {
    width: 30,
    height: 30,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  frequency: {
    paddingHorizontal: theme.spacing[3],
    paddingTop: theme.spacing[2],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  rows: { flex: 1 },
  rowsContent: { paddingBottom: theme.spacing[6] },
  columnHead: {
    flexDirection: "row",
    alignItems: "center",
    height: 32,
    paddingHorizontal: theme.spacing[3],
    gap: theme.spacing[3],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    backgroundColor: theme.colors.surface2,
  },
  headCell: {
    fontSize: 12,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foregroundMuted,
  },
  sevSpacer: { width: 3 },
  timeCell: { width: 176 },
  sevCell: { width: 64 },
  serviceCell: { width: 110 },
  bodyCell: { flex: 1 },
  line: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: theme.spacing[3],
    minHeight: 30,
    paddingVertical: 6,
    paddingHorizontal: theme.spacing[3],
  },
  lineCompact: {
    paddingVertical: theme.spacing[2],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  lineSelected: { backgroundColor: theme.colors.selectedRow },
  lineStack: { flex: 1, gap: 2 },
  sevBar: { width: 3, alignSelf: "stretch", minHeight: 18, borderRadius: 2 },
  sevDanger: { backgroundColor: theme.colors.statusDanger },
  sevWarning: { backgroundColor: theme.colors.statusWarning },
  sevInfo: { backgroundColor: theme.colors.terminal.blue },
  sevMuted: { backgroundColor: theme.colors.foregroundExtraMuted },
  sevText: { fontSize: 12, fontFamily: theme.fontFamily.mono },
  sevTextDanger: { color: theme.colors.statusDanger },
  sevTextWarning: { color: theme.colors.statusWarning },
  sevTextInfo: { color: theme.colors.terminal.blue },
  sevTextMuted: { color: theme.colors.foregroundMuted },
  time: {
    fontSize: 12,
    lineHeight: 18,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foregroundMuted,
  },
  body: {
    fontSize: 12,
    lineHeight: 18,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foreground,
  },
  more: { alignItems: "center", paddingVertical: theme.spacing[3] },
  tailBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[2],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: theme.colors.statusSuccess },
  liveDotPaused: { backgroundColor: theme.colors.statusWarning },
  tailText: { flex: 1, fontSize: 13, color: theme.colors.foregroundMuted },
  drawer: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    width: 520,
    maxWidth: "70%",
    borderLeftWidth: 1,
    borderLeftColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
    ...theme.shadow.lg,
  },
  drawerHead: {
    flexDirection: "row",
    alignItems: "center",
    height: 44,
    paddingHorizontal: theme.spacing[3],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  drawerTitle: {
    flex: 1,
    fontSize: 14,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  detailBody: { flex: 1, minHeight: 0 },
  detailActions: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: theme.spacing[2],
    padding: theme.spacing[3],
  },
  detailTabs: {
    flexDirection: "row",
    gap: theme.spacing[4],
    paddingHorizontal: theme.spacing[3],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  detailTab: {
    paddingVertical: theme.spacing[2],
    borderBottomWidth: 2,
    borderBottomColor: "transparent",
  },
  detailTabActive: { borderBottomColor: theme.colors.foreground },
  detailTabText: { fontSize: 13, color: theme.colors.foregroundMuted },
  detailTabTextActive: { color: theme.colors.foreground, fontWeight: theme.fontWeight.medium },
  detailScroll: { flex: 1 },
  detailScrollContent: { padding: theme.spacing[3], gap: 4 },
  detailHeading: {
    fontSize: 12,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foregroundMuted,
    marginTop: theme.spacing[3],
  },
  detailBodyText: {
    fontSize: 12,
    lineHeight: 18,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foreground,
    padding: theme.spacing[2],
    borderRadius: 8,
    backgroundColor: theme.colors.surface2,
  },
  fieldRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    minHeight: 30,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  fieldKey: {
    width: "36%",
    fontSize: 12,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foregroundMuted,
  },
  fieldValue: {
    flex: 1,
    fontSize: 12,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foreground,
  },
  fieldAction: {
    width: 24,
    height: 24,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 6,
  },
  muted: { fontSize: 12, color: theme.colors.foregroundMuted },
  json: {
    fontSize: 12,
    lineHeight: 18,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foreground,
  },
  pad: { padding: theme.spacing[3], gap: theme.spacing[3] },
  tableControls: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  aggTable: {
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 8,
    overflow: "hidden",
  },
  aggHead: {
    flexDirection: "row",
    height: 34,
    alignItems: "center",
    paddingHorizontal: theme.spacing[3],
    backgroundColor: theme.colors.surface2,
  },
  aggRow: {
    flexDirection: "row",
    minHeight: 36,
    alignItems: "center",
    paddingHorizontal: theme.spacing[3],
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  aggKey: { flex: 1 },
  aggValue: { width: 120, textAlign: "right" },
}));
