import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronRight, CircleAlert } from "lucide-react-native";
import type {
  SignozSpan,
  SignozTraceDetail,
  SignozTraceRow,
} from "@jagentdesk/protocol/signoz/rpc-schemas";
import {
  Button,
  SegmentedControl,
  type SegmentedControlOption,
  type Theme,
} from "../../../../packages/app/src/plugins/builtin/host-api";
import type { CockpitContext } from "./context";
import { useSignoz } from "./data";
import {
  formatClock,
  formatDateTime,
  formatDuration,
  keyed,
  layoutWaterfall,
  serviceColorIndex,
  traceLogsFilter,
  type WaterfallRow,
} from "./model";
import { useCockpitActions } from "./store";
import { LogRowView } from "./logs";
import {
  Card,
  Cell,
  ColumnHeader,
  DetailHeader,
  EmptyText,
  useEntityActionsNode,
  ErrorState,
  HeaderCell,
  KeyValueList,
  LoadingState,
  Picker,
  SearchField,
  TableRow,
  ToneChip,
  sortedEntries,
} from "./ui";

type StatusFilter = "all" | "error" | "ok";
const PAGE = 50;
const SERVICE_SLOTS = 8;

export function TracesSection({ ctx, traceId }: { ctx: CockpitContext; traceId: string | null }) {
  return traceId ? <TraceDetailView ctx={ctx} traceId={traceId} /> : <TracesSearch ctx={ctx} />;
}

// ── search ──────────────────────────────────────────────────────────────

function TracesSearch({ ctx }: { ctx: CockpitContext }) {
  const { t } = useTranslation();
  const { openTrace } = useCockpitActions(ctx.serverId);
  const [service, setService] = useState<string | null>(null);
  const [status, setStatus] = useState<StatusFilter>("all");
  const [minDuration, setMinDuration] = useState("");
  const [filterDraft, setFilterDraft] = useState("");
  const [filter, setFilter] = useState("");
  const [offset, setOffset] = useState(0);
  const [pages, setPages] = useState<SignozTraceRow[]>([]);

  const services = useSignoz(ctx.serverId, "signoz.services.list.request", {
    connectionId: ctx.connectionId,
    start_ms: ctx.range.start_ms,
    end_ms: ctx.range.end_ms,
  });
  const serviceNames = useMemo(
    () => (services.data?.services ?? []).map((row) => row.name),
    [services.data],
  );
  const minMs = Number(minDuration);
  const params = useMemo(
    () => ({
      connectionId: ctx.connectionId,
      start_ms: ctx.range.start_ms,
      end_ms: ctx.range.end_ms,
      ...(service ? { service } : {}),
      ...(status === "all" ? {} : { status }),
      ...(minDuration && Number.isFinite(minMs) && minMs > 0 ? { minDuration_ms: minMs } : {}),
      ...(filter ? { filter } : {}),
      limit: PAGE,
      offset,
    }),
    [ctx.connectionId, ctx.range, filter, minDuration, minMs, offset, service, status],
  );
  const load = useSignoz(ctx.serverId, "signoz.traces.search.request", params);

  // A filter or window change starts over at the first page.
  useEffect(() => {
    setOffset(0);
    setPages([]);
  }, [ctx.connectionId, ctx.range, filter, minDuration, service, status]);
  useEffect(() => {
    const page = load.data?.traces;
    if (!page || offset === 0) return;
    setPages((previous) => {
      const seen = new Set(previous.map((row) => row.traceId));
      return [...previous, ...page.filter((row) => !seen.has(row.traceId))];
    });
  }, [load.data, offset]);
  const rows = offset === 0 ? (load.data?.traces ?? []) : pages;
  const loadMore = useCallback(() => {
    if (load.data?.nextOffset === null || load.data?.nextOffset === undefined) return;
    if (offset === 0) setPages(load.data.traces);
    setOffset(load.data.nextOffset);
  }, [load.data, offset]);
  const applyFilter = useCallback(() => setFilter(filterDraft.trim()), [filterDraft]);

  const statusOptions = useMemo<SegmentedControlOption<StatusFilter>[]>(
    () => [
      {
        value: "all",
        label: t("signozCockpit.traces.statusAll"),
        testID: "signoz-traces-status-all",
      },
      {
        value: "error",
        label: t("signozCockpit.traces.statusError"),
        testID: "signoz-traces-status-error",
      },
      { value: "ok", label: t("signozCockpit.traces.statusOk"), testID: "signoz-traces-status-ok" },
    ],
    [t],
  );

  return (
    <View style={styles.section} testID="signoz-traces">
      <View style={styles.filters}>
        <Picker
          label={t("signozCockpit.traces.service")}
          value={service}
          options={serviceNames}
          onPick={setService}
          noneLabel={t("signozCockpit.traces.allServices")}
          testID="signoz-traces-service"
        />
        <SegmentedControl
          options={statusOptions}
          value={status}
          onValueChange={setStatus}
          size="sm"
          testID="signoz-traces-status"
        />
        <View style={styles.durationBox}>
          <Text style={styles.durationLabel}>{t("signozCockpit.traces.minDuration")}</Text>
          <ThemedNumberInput
            value={minDuration}
            onChangeText={setMinDuration}
            keyboardType="numeric"
            placeholder="0"
            style={styles.durationInput}
            testID="signoz-traces-min-duration"
          />
          <Text style={styles.durationLabel}>ms</Text>
        </View>
      </View>
      <SearchField
        value={filterDraft}
        onChangeText={setFilterDraft}
        onSubmit={applyFilter}
        placeholder={t("signozCockpit.traces.filterPlaceholder")}
        compact={ctx.compact}
        mono
        testID="signoz-traces-filter"
      />
      {load.error ? (
        <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
      ) : null}
      {load.loading && rows.length === 0 ? <LoadingState /> : null}
      {!load.loading && !load.error && rows.length === 0 ? (
        <EmptyText text={t("signozCockpit.traces.empty")} testID="signoz-traces-empty" />
      ) : null}
      {rows.length > 0 ? (
        <View>
          {ctx.compact ? null : (
            <ColumnHeader>
              <HeaderCell label={t("signozCockpit.traces.columns.time")} width={84} />
              <HeaderCell label={t("signozCockpit.traces.columns.service")} width={140} />
              <HeaderCell label={t("signozCockpit.traces.columns.operation")} flex={1} />
              <HeaderCell
                label={t("signozCockpit.traces.columns.duration")}
                width={96}
                align="right"
              />
              <HeaderCell
                label={t("signozCockpit.traces.columns.spans")}
                width={64}
                align="right"
              />
              <HeaderCell
                label={t("signozCockpit.traces.columns.errors")}
                width={64}
                align="right"
              />
            </ColumnHeader>
          )}
          {rows.map((row) => (
            <TraceRowView key={row.traceId} row={row} compact={ctx.compact} onOpen={openTrace} />
          ))}
          {load.data?.nextOffset !== null && load.data?.nextOffset !== undefined ? (
            <View style={styles.more}>
              <Button
                size="sm"
                variant="secondary"
                onPress={loadMore}
                loading={load.fetching}
                testID="signoz-traces-more"
              >
                {t("signozCockpit.loadMore")}
              </Button>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const ThemedNumberInput = withUnistyles(TextInput, (theme: Theme) => ({
  placeholderTextColor: theme.colors.foregroundMuted,
}));

function TraceRowView({
  row,
  compact,
  onOpen,
}: {
  row: SignozTraceRow;
  compact: boolean;
  onOpen: (traceId: string) => void;
}) {
  const { t } = useTranslation();
  const open = useCallback(() => onOpen(row.traceId), [onOpen, row.traceId]);
  const failed = row.errorCount > 0;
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
              time: formatClock(row.timestamp_ms),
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
      <Cell width={84} muted>
        {formatClock(row.timestamp_ms)}
      </Cell>
      <Cell width={140}>{row.rootService}</Cell>
      <Cell flex={1}>{row.rootName}</Cell>
      <Cell width={96} align="right">
        {formatDuration(row.duration_ms)}
      </Cell>
      <Cell width={64} align="right" muted>
        {row.spanCount}
      </Cell>
      <Cell width={64} align="right" danger={failed} muted={!failed}>
        {row.errorCount}
      </Cell>
    </TableRow>
  );
}

// ── detail ──────────────────────────────────────────────────────────────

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
  const title = root ? `${root.service} · ${root.name}` : traceId;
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
      summary: `${title} — ${summary}`,
    }),
    [summary, title, trace?.webUrl, traceId],
  );

  const actionsNode = useEntityActionsNode({
    serverId: ctx.serverId,
    webUrl: trace?.webUrl ?? null,
    subject: subject,
    connectionName: ctx.connection.name,
    rangeLabel: ctx.rangeLabel,
    compact: ctx.compact,
  });
  return (
    <View style={styles.section} testID="signoz-trace-detail">
      <DetailHeader
        backLabel={t("signozCockpit.sections.traces")}
        onBack={back}
        title={title}
        subtitle={traceId}
        actions={actionsNode}
      />
      {load.error ? (
        <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
      ) : null}
      {load.loading ? <LoadingState /> : null}
      {!load.loading && !load.error && !trace ? (
        <EmptyText text={t("signozCockpit.traces.notFound")} />
      ) : null}
      {trace ? <TraceBody ctx={ctx} trace={trace} summary={summary} /> : null}
    </View>
  );
}

function TraceBody({
  ctx,
  trace,
  summary,
}: {
  ctx: CockpitContext;
  trace: SignozTraceDetail;
  summary: string;
}) {
  const { t } = useTranslation();
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [selectedId, setSelectedId] = useState<string | null>(
    () => trace.spans.find((span) => span.hasError)?.spanId ?? trace.spans[0]?.spanId ?? null,
  );
  const rows = useMemo(() => layoutWaterfall(trace.spans, trace, collapsed), [collapsed, trace]);
  const selected = trace.spans.find((span) => span.spanId === selectedId) ?? null;
  const toggle = useCallback((spanId: string) => {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (next.has(spanId)) next.delete(spanId);
      else next.add(spanId);
      return next;
    });
  }, []);

  const waterfall = (
    <Waterfall
      rows={rows}
      trace={trace}
      collapsed={collapsed}
      selectedId={selectedId}
      onSelect={setSelectedId}
      onToggle={toggle}
    />
  );
  return (
    <>
      <View style={styles.traceMeta}>
        <Text style={styles.metaText}>{formatDateTime(trace.start_ms)}</Text>
        <Text style={styles.metaText}>{summary}</Text>
        <Text style={styles.metaText} numberOfLines={1}>
          {trace.services.join(", ")}
        </Text>
        {trace.truncated ? (
          <ToneChip label={t("signozCockpit.traces.truncated")} tone="warning" />
        ) : null}
      </View>
      <View style={ctx.compact ? styles.traceStack : styles.traceSplit}>
        <Card style={ctx.compact ? null : styles.waterfallCard} testID="signoz-waterfall">
          {ctx.compact ? (
            <ScrollView horizontal showsHorizontalScrollIndicator testID="signoz-waterfall-scroll">
              <View style={styles.waterfallPhone}>{waterfall}</View>
            </ScrollView>
          ) : (
            waterfall
          )}
        </Card>
        {selected ? <SpanPanel ctx={ctx} trace={trace} span={selected} /> : null}
      </View>
      <RelatedLogs ctx={ctx} traceId={trace.traceId} />
    </>
  );
}

const ThemedChevronRight = withUnistyles(ChevronRight);
const ThemedChevronDown = withUnistyles(ChevronDown);
const ThemedAlert = withUnistyles(CircleAlert);
const mutedIcon = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const dangerIcon = (theme: Theme) => ({ color: theme.colors.statusDanger });

function Waterfall({
  rows,
  trace,
  collapsed,
  selectedId,
  onSelect,
  onToggle,
}: {
  rows: WaterfallRow[];
  trace: SignozTraceDetail;
  collapsed: ReadonlySet<string>;
  selectedId: string | null;
  onSelect: (spanId: string) => void;
  onToggle: (spanId: string) => void;
}) {
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  return (
    <View>
      <View style={styles.ruler}>
        <View style={styles.labelColumn} />
        <View style={styles.rulerTrack}>
          {ticks.map((tick) => (
            <Text
              key={tick}
              style={[
                styles.rulerTick,
                { left: `${tick * 100}%` },
                tick === 1 ? styles.rulerTickEnd : null,
              ]}
            >
              {formatDuration(trace.duration_ms * tick)}
            </Text>
          ))}
        </View>
      </View>
      {rows.map((row) => (
        <WaterfallLine
          key={row.span.spanId}
          row={row}
          collapsed={collapsed.has(row.span.spanId)}
          selected={row.span.spanId === selectedId}
          onSelect={onSelect}
          onToggle={onToggle}
        />
      ))}
    </View>
  );
}

function WaterfallLine({
  row,
  collapsed,
  selected,
  onSelect,
  onToggle,
}: {
  row: WaterfallRow;
  collapsed: boolean;
  selected: boolean;
  onSelect: (spanId: string) => void;
  onToggle: (spanId: string) => void;
}) {
  const { t } = useTranslation();
  const { span } = row;
  const select = useCallback(() => onSelect(span.spanId), [onSelect, span.spanId]);
  const toggle = useCallback(() => onToggle(span.spanId), [onToggle, span.spanId]);
  const slot = serviceColorIndex(span.service, SERVICE_SLOTS);
  const barColor = span.hasError
    ? styles.barError
    : [
        styles.bar0,
        styles.bar1,
        styles.bar2,
        styles.bar3,
        styles.bar4,
        styles.bar5,
        styles.bar6,
        styles.bar7,
      ][slot];
  const dot = [
    styles.bar0,
    styles.bar1,
    styles.bar2,
    styles.bar3,
    styles.bar4,
    styles.bar5,
    styles.bar6,
    styles.bar7,
  ][slot];
  const labelAfter = row.offset + row.width < 0.8;
  return (
    <Pressable
      onPress={select}
      style={[styles.waterRow, selected ? styles.waterRowSelected : null]}
      accessibilityRole="button"
      accessibilityLabel={`${span.service} ${span.name}`}
      testID={`signoz-span-${span.spanId}`}
    >
      <View style={[styles.labelColumn, { paddingLeft: Math.min(span.depth, 12) * 12 }]}>
        {row.hasChildren ? (
          <Pressable
            onPress={toggle}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={
              collapsed ? t("signozCockpit.traces.expand") : t("signozCockpit.traces.collapse")
            }
            style={styles.chevron}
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
        <View style={[styles.serviceDot, dot]} />
        {span.hasError ? <ThemedAlert size={13} uniProps={dangerIcon} /> : null}
        <Text style={[styles.spanLabel, span.hasError ? styles.danger : null]} numberOfLines={1}>
          <Text style={styles.spanService}>{`${span.service} `}</Text>
          {span.name}
        </Text>
      </View>
      <View style={styles.barTrack}>
        <View
          style={[
            styles.bar,
            barColor,
            { left: `${row.offset * 100}%`, width: `${row.width * 100}%` },
          ]}
        />
        <Text
          style={[
            styles.barText,
            labelAfter
              ? { left: `${(row.offset + row.width) * 100}%`, marginLeft: 4 }
              : { right: `${(1 - row.offset) * 100}%`, marginRight: 4 },
          ]}
          numberOfLines={1}
        >
          {formatDuration(span.duration_ms)}
        </Text>
      </View>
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
  const actionsNode = useEntityActionsNode({
    serverId: ctx.serverId,
    webUrl: null,
    subject: subject,
    connectionName: ctx.connection.name,
    rangeLabel: ctx.rangeLabel,
    compact: true,
  });
  return (
    <Card
      title={span.name}
      style={ctx.compact ? null : styles.spanPanel}
      testID="signoz-span-panel"
      actions={actionsNode}
    >
      {span.hasError ? (
        <ToneChip
          label={t("signozCockpit.traces.span.error")}
          tone="danger"
          testID="signoz-span-error"
        />
      ) : null}
      <KeyValueList entries={details} emptyText="" />
      <Text style={styles.panelHeading}>{t("signozCockpit.traces.span.attributes")}</Text>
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
      <Text style={styles.panelHeading}>
        {t("signozCockpit.traces.span.events", { count: span.events.length })}
      </Text>
      {span.events.length === 0 ? (
        <Text style={styles.metaText}>{t("signozCockpit.traces.span.none")}</Text>
      ) : (
        keyed(span.events, (event) => `${event.name}-${event.t_ms}`).map(({ item: event, key }) => (
          <View key={key} style={styles.event} testID="signoz-span-event">
            <Text style={[styles.eventTitle, event.name === "exception" ? styles.danger : null]}>
              {`${event.name} · +${formatDuration(event.t_ms - trace.start_ms)}`}
            </Text>
            <KeyValueList entries={sortedEntries(event.attributes)} emptyText="" />
          </View>
        ))
      )}
    </Card>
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
  const openLogsButton = useMemo(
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
      actions={openLogsButton}
    >
      {load.error ? <ErrorState serverId={ctx.serverId} error={load.error} /> : null}
      {load.loading ? <LoadingState /> : null}
      {load.data && load.data.logs.length === 0 ? (
        <EmptyText text={t("signozCockpit.traces.noLogs")} />
      ) : null}
      {(load.data?.logs ?? []).map((row) => (
        <LogRowView key={row.id} row={row} compact={ctx.compact} />
      ))}
    </Card>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  section: { gap: theme.spacing[4] },
  filters: {
    flexDirection: "row",
    alignItems: "flex-end",
    flexWrap: "wrap",
    gap: theme.spacing[3],
  },
  picker: {
    height: 32,
    maxWidth: 220,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
    justifyContent: "center",
  },
  pickerText: {
    fontSize: 14,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
    flexShrink: 1,
  },
  durationBox: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  durationLabel: { fontSize: 13, color: theme.colors.foregroundMuted },
  durationInput: {
    width: 72,
    height: 32,
    paddingHorizontal: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
    fontSize: 14,
    color: theme.colors.foreground,
  },
  more: { alignItems: "center", paddingVertical: theme.spacing[3] },
  twoLine: { flex: 1, gap: 2 },
  name: { fontSize: 14, fontWeight: theme.fontWeight.medium, color: theme.colors.foreground },
  secondLine: { fontSize: 12, color: theme.colors.foregroundMuted, fontVariant: ["tabular-nums"] },
  danger: { color: theme.colors.statusDanger },
  traceMeta: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: theme.spacing[3],
  },
  metaText: { fontSize: 13, color: theme.colors.foregroundMuted },
  traceSplit: { flexDirection: "row", alignItems: "flex-start", gap: theme.spacing[4] },
  traceStack: { gap: theme.spacing[4] },
  waterfallCard: { flex: 1, minWidth: 0 },
  waterfallPhone: { width: 760 },
  spanPanel: { width: 380 },
  ruler: {
    flexDirection: "row",
    height: 20,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  rulerTrack: { flex: 1, position: "relative" },
  rulerTick: {
    position: "absolute",
    top: 2,
    fontSize: 11,
    color: theme.colors.foregroundMuted,
    fontVariant: ["tabular-nums"],
  },
  rulerTickEnd: { transform: [{ translateX: -48 }], width: 48, textAlign: "right" },
  labelColumn: {
    width: 300,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingRight: theme.spacing[2],
  },
  waterRow: {
    flexDirection: "row",
    alignItems: "center",
    height: 28,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  waterRowSelected: { backgroundColor: theme.colors.selectedRow },
  chevron: { width: 16, alignItems: "center" },
  serviceDot: { width: 8, height: 8, borderRadius: 4 },
  spanLabel: { flex: 1, fontSize: 12, color: theme.colors.foreground },
  spanService: { color: theme.colors.foregroundMuted },
  barTrack: { flex: 1, height: 28, position: "relative", justifyContent: "center" },
  bar: { position: "absolute", height: 12, top: 8, borderRadius: 3 },
  barText: {
    position: "absolute",
    top: 7,
    fontSize: 11,
    color: theme.colors.foregroundMuted,
    fontVariant: ["tabular-nums"],
  },
  bar0: { backgroundColor: theme.colors.terminal.blue },
  bar1: { backgroundColor: theme.colors.terminal.magenta },
  bar2: { backgroundColor: theme.colors.terminal.cyan },
  bar3: { backgroundColor: theme.colors.terminal.green },
  bar4: { backgroundColor: theme.colors.terminal.yellow },
  bar5: { backgroundColor: theme.colors.terminal.brightBlue },
  bar6: { backgroundColor: theme.colors.terminal.brightMagenta },
  bar7: { backgroundColor: theme.colors.terminal.brightCyan },
  barError: { backgroundColor: theme.colors.statusDanger },
  panelHeading: {
    fontSize: 12,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foregroundMuted,
    marginTop: theme.spacing[2],
  },
  event: { gap: 4, paddingVertical: 4 },
  eventTitle: {
    fontSize: 13,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
}));
