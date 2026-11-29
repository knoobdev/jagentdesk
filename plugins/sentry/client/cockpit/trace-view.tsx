import { useCallback, useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronRight, X } from "lucide-react-native";
import {
  AdaptiveModalSheet,
  CODE_SURFACE_DATASET,
  inlineUnistylesStyle,
  type Theme,
} from "../../../../packages/app/src/plugins/builtin/host-api";
import { useWidth } from "./charts";
import type { CockpitContext } from "./context";
import {
  formatAge,
  formatDateTime,
  formatDuration,
  layoutWaterfall,
  opFamily,
  traceBounds,
  type AskSubject,
  type WaterfallRow,
} from "./model";
import { useSpanAttributes, useTrace } from "./queries";
import { useCockpitActions } from "./store";
import type { TraceSpan } from "./types";
import {
  A11Y_COLLAPSED,
  A11Y_EXPANDED,
  BackLink,
  EmptyText,
  ErrorState,
  HeaderStat,
  KeyValueTable,
  LEVEL_COLORS,
  LoadingState,
  ProjectBadge,
  Tag,
  categoricalColor,
  useEntityActionsNode,
} from "./ui";

const mutedIcon = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const ThemedDown = withUnistyles(ChevronDown);
const ThemedRight = withUnistyles(ChevronRight);
const ThemedClose = withUnistyles(X);

const ROW_H = 26;
const INDENT = 14;
const TICKS = 5;

/** Sentry's trace view (newTraceDetails): header, ruler, span tree + waterfall, span drawer. */
export function TraceView({ ctx, traceId }: { ctx: CockpitContext; traceId: string }) {
  const { t } = useTranslation();
  const { openTrace } = useCockpitActions(ctx.serverId);
  const load = useTrace(ctx, traceId);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const back = useCallback(() => openTrace(null), [openTrace]);
  const spans = useMemo(() => load.data?.spans ?? [], [load.data]);
  const rows = useMemo(() => layoutWaterfall(spans, collapsed), [collapsed, spans]);
  const bounds = useMemo(() => traceBounds(spans), [spans]);
  const root = rows[0]?.span ?? null;
  const issueCount = useMemo(
    () => new Set(spans.flatMap((span) => span.errors.map((error) => error.issueId))).size,
    [spans],
  );
  const projects = load.data?.projects ?? [];
  const webUrl = load.data?.webUrl ?? null;
  const toggle = useCallback((spanId: string) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(spanId)) next.delete(spanId);
      else next.add(spanId);
      return next;
    });
  }, []);
  const selected = spans.find((span) => span.spanId === selectedId) ?? null;
  const closeDrawer = useCallback(() => setSelectedId(null), []);
  return (
    <View style={styles.root} testID="sentry-trace-view">
      <BackLink label={t("sentryCockpit.sections.traces")} onPress={back} />
      <TraceHeader
        ctx={ctx}
        traceId={traceId}
        root={root}
        bounds={bounds}
        projects={projects}
        spanCount={spans.length}
        issueCount={issueCount}
        webUrl={webUrl}
      />
      {load.loading ? <LoadingState /> : null}
      {load.error ? (
        <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
      ) : null}
      {!load.loading && !load.error && spans.length === 0 ? (
        <EmptyText text={t("sentryCockpit.trace.empty")} />
      ) : null}
      {bounds && rows.length > 0 ? (
        <View style={styles.waterfallFrame}>
          <Ruler bounds={bounds} compact={ctx.compact} />
          <ScrollView style={styles.waterfallScroll} testID="sentry-waterfall">
            {rows.map((row) => (
              <SpanRow
                key={row.span.spanId}
                row={row}
                bounds={bounds}
                collapsed={collapsed.has(row.span.spanId)}
                selected={row.span.spanId === selectedId}
                onToggle={toggle}
                onSelect={setSelectedId}
                compact={ctx.compact}
              />
            ))}
          </ScrollView>
        </View>
      ) : null}
      {load.data?.truncated ? (
        <Text style={styles.meta}>{t("sentryCockpit.trace.truncated")}</Text>
      ) : null}
      {selected ? (
        <SpanPanel
          ctx={ctx}
          traceId={traceId}
          span={selected}
          bounds={bounds}
          onClose={closeDrawer}
        />
      ) : null}
    </View>
  );
}

function TraceHeader({
  ctx,
  traceId,
  root,
  bounds,
  projects,
  spanCount,
  issueCount,
  webUrl,
}: {
  ctx: CockpitContext;
  traceId: string;
  root: TraceSpan | null;
  bounds: { start_ms: number; end_ms: number } | null;
  projects: readonly string[];
  spanCount: number;
  issueCount: number;
  webUrl: string | null;
}) {
  const { t } = useTranslation();
  const subject = useMemo<AskSubject>(
    () => ({
      kind: "trace",
      traceId,
      rootName: root?.transaction ?? root?.description ?? root?.op ?? traceId,
      url: webUrl,
    }),
    [root, traceId, webUrl],
  );
  const actions = useEntityActionsNode({
    serverId: ctx.serverId,
    webUrl,
    subject,
    connectionName: ctx.connection.name,
    organization: ctx.organization,
    compact: ctx.compact,
  });
  return (
    <>
      <View style={styles.header}>
        <View style={styles.headerMain}>
          <Text style={styles.title} numberOfLines={1} selectable>
            {root ? root.op : t("sentryCockpit.trace.title")}
          </Text>
          {root ? (
            <Text style={styles.subtitle} numberOfLines={1} selectable>
              {root.transaction ?? root.description ?? ""}
            </Text>
          ) : null}
          <View style={styles.metaRow}>
            <Text style={styles.traceId} dataSet={CODE_SURFACE_DATASET} selectable>
              {traceId}
            </Text>
            {bounds ? <Text style={styles.meta}>{formatDateTime(bounds.start_ms)}</Text> : null}
            {projects.map((project) => (
              <ProjectBadge key={project} slug={project} size={14} />
            ))}
          </View>
        </View>
        {ctx.compact ? null : (
          <View style={styles.stats}>
            <HeaderStat label={t("sentryCockpit.trace.issues")} value={String(issueCount)} />
            <HeaderStat label={t("sentryCockpit.trace.spans")} value={String(spanCount)} />
            <HeaderStat
              label={t("sentryCockpit.trace.age")}
              value={bounds ? (formatAge(bounds.start_ms, Date.now()) ?? "0min") : "—"}
            />
            <HeaderStat
              label={t("sentryCockpit.trace.rootDuration")}
              value={root ? formatDuration(root.duration_ms) : "—"}
            />
          </View>
        )}
      </View>
      <View style={styles.actions}>{actions}</View>
    </>
  );
}

/** Desktop: Sentry's span drawer under the waterfall. Phone: the same details in a sheet. */
function SpanPanel(props: {
  ctx: CockpitContext;
  traceId: string;
  span: TraceSpan;
  bounds: { start_ms: number; end_ms: number } | null;
  onClose: () => void;
}) {
  return props.ctx.compact ? <SpanSheet {...props} /> : <SpanDrawer {...props} />;
}

function SpanSheet({
  ctx,
  traceId,
  span,
  bounds,
  onClose,
}: {
  ctx: CockpitContext;
  traceId: string;
  span: TraceSpan;
  bounds: { start_ms: number; end_ms: number } | null;
  onClose: () => void;
}) {
  const header = useMemo(() => ({ title: span.op }), [span.op]);
  return (
    <AdaptiveModalSheet header={header} visible onClose={onClose} testID="sentry-span-sheet">
      <SpanDetails ctx={ctx} traceId={traceId} span={span} bounds={bounds} />
    </AdaptiveModalSheet>
  );
}

function Ruler({
  bounds,
  compact,
}: {
  bounds: { start_ms: number; end_ms: number };
  compact: boolean;
}) {
  const [width, onLayout] = useWidth();
  const span = bounds.end_ms - bounds.start_ms;
  return (
    <View style={styles.rulerRow}>
      {compact ? null : <View style={styles.treeCol} />}
      <View style={styles.rulerTrack} onLayout={onLayout}>
        {width > 0
          ? Array.from({ length: TICKS }, (_, index) => {
              const fraction = index / (TICKS - 1);
              return (
                <Text
                  key={index}
                  style={[
                    styles.tick,
                    inlineUnistylesStyle(
                      index === TICKS - 1 ? { right: 0 } : { left: fraction * width },
                    ),
                  ]}
                >
                  {formatDuration(fraction * span)}
                </Text>
              );
            })
          : null}
      </View>
    </View>
  );
}

/** Sentry's waterfall hues for the common op families; others take a stable categorical slot. */
const OP_COLORS: Record<string, string> = {
  http: "#E9626E",
  db: "#3A1873",
  cache: "#2BA185",
  ui: "#3C74DD",
  resource: "#F5B000",
  browser: "#7553FF",
  function: "#FF7738",
  task: "#E1567C",
};

function barColor(span: TraceSpan): string {
  if (span.errors.length > 0 || (span.status && span.status !== "ok" && span.status !== "unknown"))
    return "#D21D2D";
  const family = opFamily(span.op);
  return OP_COLORS[family] ?? categoricalColor(family);
}

function SpanRow({
  row,
  bounds,
  collapsed,
  selected,
  onToggle,
  onSelect,
  compact,
}: {
  row: WaterfallRow;
  bounds: { start_ms: number; end_ms: number };
  collapsed: boolean;
  selected: boolean;
  onToggle: (spanId: string) => void;
  onSelect: (spanId: string) => void;
  compact: boolean;
}) {
  const { span } = row;
  const [width, onLayout] = useWidth();
  const toggle = useCallback(() => onToggle(span.spanId), [onToggle, span.spanId]);
  const select = useCallback(() => onSelect(span.spanId), [onSelect, span.spanId]);
  const total = bounds.end_ms - bounds.start_ms;
  const left = ((span.start_ms - bounds.start_ms) / total) * width;
  const barW = Math.max(2, (span.duration_ms / total) * width);
  const labelOnLeft = left + barW > width * 0.75;
  const color = barColor(span);
  const indent = inlineUnistylesStyle({ paddingLeft: 6 + row.depth * INDENT });
  const tree = (
    <View style={[styles.treeCell, compact ? styles.treeCellCompact : styles.treeCol, indent]}>
      {row.childCount > 0 ? (
        <Pressable
          onPress={toggle}
          style={styles.toggle}
          accessibilityRole="button"
          accessibilityState={collapsed ? A11Y_COLLAPSED : A11Y_EXPANDED}
          testID={`sentry-span-toggle-${span.spanId}`}
        >
          {collapsed ? (
            <ThemedRight size={12} uniProps={mutedIcon} />
          ) : (
            <ThemedDown size={12} uniProps={mutedIcon} />
          )}
          <Text style={styles.childCount}>{row.childCount}</Text>
        </Pressable>
      ) : (
        <View style={styles.toggleSpacer} />
      )}
      {span.project && span.isTransaction ? (
        <ProjectBadge slug={span.project} hideName size={14} />
      ) : null}
      <Text style={styles.spanLabel} numberOfLines={1}>
        <Text style={styles.spanOp}>{span.op}</Text>
        {span.description ? <Text style={styles.spanDesc}>{` — ${span.description}`}</Text> : null}
      </Text>
      {span.errors.length > 0 ? <View style={styles.errorDot} /> : null}
    </View>
  );
  return (
    <Pressable
      onPress={select}
      style={[
        styles.spanRow,
        compact ? styles.spanRowCompact : null,
        selected ? styles.spanRowSelected : null,
      ]}
      testID={`sentry-span-${span.spanId}`}
    >
      {tree}
      <View style={[styles.barTrack, compact ? styles.barTrackCompact : null]} onLayout={onLayout}>
        {width > 0 ? (
          <>
            <View
              style={[
                styles.bar,
                inlineUnistylesStyle({ left, width: barW, backgroundColor: color }),
              ]}
            />
            <Text
              style={[
                styles.barLabel,
                inlineUnistylesStyle(
                  labelOnLeft ? { right: width - left + 4 } : { left: left + barW + 4 },
                ),
              ]}
              numberOfLines={1}
            >
              {formatDuration(span.duration_ms)}
            </Text>
          </>
        ) : null}
      </View>
    </Pressable>
  );
}

function SpanDetails({
  ctx,
  traceId,
  span,
  bounds,
}: {
  ctx: CockpitContext;
  traceId: string;
  span: TraceSpan;
  bounds: { start_ms: number; end_ms: number } | null;
}) {
  const { t } = useTranslation();
  const { openIssue } = useCockpitActions(ctx.serverId);
  const attributes = useSpanAttributes(ctx, traceId, span.spanId, span.project);
  const entries = useMemo<[string, string][]>(() => {
    const rows: [string, string][] = [
      [t("sentryCockpit.trace.fields.op"), span.op],
      [t("sentryCockpit.trace.fields.duration"), formatDuration(span.duration_ms)],
      [t("sentryCockpit.trace.fields.start"), formatDateTime(span.start_ms)],
    ];
    if (bounds)
      rows.push([
        t("sentryCockpit.trace.fields.offset"),
        formatDuration(span.start_ms - bounds.start_ms),
      ]);
    if (span.status) rows.push([t("sentryCockpit.trace.fields.status"), span.status]);
    if (span.project) rows.push([t("sentryCockpit.trace.fields.project"), span.project]);
    if (span.transaction)
      rows.push([t("sentryCockpit.trace.fields.transaction"), span.transaction]);
    rows.push([t("sentryCockpit.trace.fields.spanId"), span.spanId]);
    return [...rows, ...span.data];
  }, [bounds, span, t]);
  const openError = useCallback(
    (issueId: string, eventId: string) => openIssue({ issueId, eventId }),
    [openIssue],
  );
  return (
    <View style={styles.details} testID="sentry-span-details">
      {span.description ? (
        <Text style={styles.detailDesc} selectable dataSet={CODE_SURFACE_DATASET}>
          {span.description}
        </Text>
      ) : null}
      {span.errors.length > 0 ? (
        <View style={styles.detailErrors}>
          <Text style={styles.detailHeading}>{t("sentryCockpit.trace.spanErrors")}</Text>
          {span.errors.map((error) => (
            <SpanErrorRow key={error.id} error={error} onOpen={openError} />
          ))}
        </View>
      ) : null}
      <KeyValueTable entries={entries} />
      {attributes.data && attributes.data.length > 0 ? (
        <>
          <Text style={styles.detailHeading}>{t("sentryCockpit.trace.attributes")}</Text>
          <KeyValueTable entries={attributes.data} testID="sentry-span-attributes" />
        </>
      ) : null}
      {attributes.loading ? <LoadingState /> : null}
    </View>
  );
}

function SpanErrorRow({
  error,
  onOpen,
}: {
  error: TraceSpan["errors"][number];
  onOpen: (issueId: string, eventId: string) => void;
}) {
  const press = useCallback(
    () => onOpen(error.issueId, error.id),
    [error.id, error.issueId, onOpen],
  );
  return (
    <Pressable
      onPress={press}
      style={styles.detailError}
      accessibilityRole="button"
      testID={`sentry-span-error-${error.id}`}
    >
      <View
        style={[
          styles.levelLine,
          inlineUnistylesStyle({ backgroundColor: LEVEL_COLORS[error.level] }),
        ]}
      />
      <Text style={styles.detailErrorText} numberOfLines={2}>
        {error.title}
      </Text>
      {error.issueShortId ? <Tag label={error.issueShortId} /> : null}
    </Pressable>
  );
}

function SpanDrawer({
  ctx,
  traceId,
  span,
  bounds,
  onClose,
}: {
  ctx: CockpitContext;
  traceId: string;
  span: TraceSpan;
  bounds: { start_ms: number; end_ms: number } | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.drawer} testID="sentry-span-drawer">
      <View style={styles.drawerHead}>
        <Text style={styles.drawerTitle} numberOfLines={1}>
          {t("sentryCockpit.trace.spanTitle", { op: span.op })}
        </Text>
        <Pressable
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel={t("sentryCockpit.close")}
          testID="sentry-span-close"
        >
          <ThemedClose size={16} uniProps={mutedIcon} />
        </Pressable>
      </View>
      <ScrollView style={styles.drawerScroll}>
        <SpanDetails ctx={ctx} traceId={traceId} span={span} bounds={bounds} />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  root: { flex: 1, minHeight: 0, gap: theme.spacing[3] },
  header: { flexDirection: "row", gap: theme.spacing[4], alignItems: "flex-start" },
  headerMain: { flex: 1, minWidth: 0, gap: 4 },
  subtitle: { fontSize: 14, color: theme.colors.foregroundMuted },
  kicker: {
    fontSize: 12,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foregroundMuted,
    textTransform: "uppercase",
  },
  title: { fontSize: 18, fontWeight: theme.fontWeight.semibold, color: theme.colors.foreground },
  metaRow: { flexDirection: "row", alignItems: "center", gap: theme.spacing[3], flexWrap: "wrap" },
  traceId: { fontSize: 12, fontFamily: theme.fontFamily.mono, color: theme.colors.foregroundMuted },
  meta: { fontSize: 12, color: theme.colors.foregroundMuted },
  stats: { flexDirection: "row", gap: theme.spacing[4] },
  actions: { flexDirection: "row", justifyContent: "flex-end" },
  waterfallFrame: {
    flex: 1,
    minHeight: 200,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 10,
    overflow: "hidden",
    backgroundColor: theme.colors.surface1,
  },
  waterfallScroll: { flex: 1 },
  rulerRow: {
    flexDirection: "row",
    height: 26,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    backgroundColor: theme.colors.surface2,
  },
  treeCol: { width: "40%", borderRightWidth: 1, borderRightColor: theme.colors.border },
  rulerTrack: { flex: 1, marginHorizontal: 8 },
  tick: {
    position: "absolute",
    top: 5,
    fontSize: 11,
    color: theme.colors.foregroundMuted,
    fontVariant: ["tabular-nums"],
  },
  spanRow: { flexDirection: "row", height: ROW_H, alignItems: "stretch" },
  spanRowCompact: { flexDirection: "column", height: ROW_H * 2 },
  spanRowSelected: { backgroundColor: theme.colors.selectedRow },
  treeCell: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingRight: 8,
    overflow: "hidden",
  },
  treeCellCompact: { height: ROW_H },
  toggle: {
    flexDirection: "row",
    alignItems: "center",
    gap: 1,
    paddingHorizontal: 3,
    height: 18,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  toggleSpacer: { width: 12 },
  childCount: { fontSize: 10, color: theme.colors.foregroundMuted, fontVariant: ["tabular-nums"] },
  spanLabel: { flex: 1, fontSize: 12, color: theme.colors.foreground },
  spanOp: { fontWeight: theme.fontWeight.semibold },
  spanDesc: { color: theme.colors.foregroundMuted },
  errorDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: "#F55459" },
  barTrack: { flex: 1, marginHorizontal: 8 },
  barTrackCompact: { height: ROW_H },
  bar: { position: "absolute", top: 7, height: 12, borderRadius: 2 },
  barLabel: {
    position: "absolute",
    top: 5,
    fontSize: 11,
    color: theme.colors.foregroundMuted,
    fontVariant: ["tabular-nums"],
  },
  drawer: {
    height: 300,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 10,
    backgroundColor: theme.colors.surface1,
    overflow: "hidden",
  },
  drawerHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingHorizontal: theme.spacing[3],
    height: 40,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    backgroundColor: theme.colors.surface2,
  },
  drawerTitle: {
    flex: 1,
    fontSize: 14,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  drawerScroll: { flex: 1 },
  details: { padding: theme.spacing[3], gap: theme.spacing[3] },
  detailDesc: { fontSize: 13, fontFamily: theme.fontFamily.mono, color: theme.colors.foreground },
  detailHeading: {
    fontSize: 13,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  detailErrors: { gap: 6 },
  detailError: { flexDirection: "row", alignItems: "center", gap: 8 },
  levelLine: { width: 3, height: 14, borderRadius: 3 },
  detailErrorText: { flex: 1, fontSize: 13, color: theme.colors.foreground },
}));
