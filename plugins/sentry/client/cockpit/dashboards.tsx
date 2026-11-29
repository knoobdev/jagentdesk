import { useCallback, useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { ExternalLink, LayoutDashboard } from "lucide-react-native";
import {
  Button,
  inlineUnistylesStyle,
  openExternalUrl,
  type Theme,
} from "../../../../packages/app/src/plugins/builtin/host-api";
import { TimeSeriesChart, useWidth, type TimeSeriesVariant } from "./charts";
import type { CockpitContext } from "./context";
import { formatCount, formatDuration, formatPercent, keyed } from "./model";
import { useDashboard, useDashboards, useWidgetResult } from "./queries";
import { useCockpitActions, useCockpitView } from "./store";
import type { DashboardRow, DashboardWidget, WidgetResult } from "./types";
import { BackLink, EmptyText, ErrorState, LoadingState, SearchField, useAgo } from "./ui";

const mutedIcon = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const ThemedDashboardIcon = withUnistyles(LayoutDashboard);

const GRID_COLUMNS = 6;
const ROW_PX = 64;
const GAP = 12;

export function DashboardsSection({ ctx }: { ctx: CockpitContext }) {
  const view = useCockpitView(ctx.serverId);
  if (view.dashboardId) return <DashboardView ctx={ctx} dashboardId={view.dashboardId} />;
  return <DashboardList ctx={ctx} />;
}

function DashboardList({ ctx }: { ctx: CockpitContext }) {
  const { t } = useTranslation();
  const { openDashboard } = useCockpitActions(ctx.serverId);
  const load = useDashboards(ctx);
  const [filter, setFilter] = useState("");
  const needle = filter.trim().toLowerCase();
  const rows = (load.data ?? []).filter(
    (row) => !needle || row.title.toLowerCase().includes(needle),
  );
  const open = useCallback((row: DashboardRow) => openDashboard(row.id), [openDashboard]);
  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.root}
      testID="sentry-dashboards"
    >
      <SearchField
        value={filter}
        onChangeText={setFilter}
        placeholder={t("sentryCockpit.dashboards.searchPlaceholder")}
        compact={ctx.compact}
        testID="sentry-dashboard-search"
      />
      {load.loading ? <LoadingState /> : null}
      {load.error ? (
        <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
      ) : null}
      {!load.loading && !load.error && rows.length === 0 ? (
        <EmptyText text={t("sentryCockpit.dashboards.empty")} />
      ) : null}
      <View style={styles.cardGrid}>
        {rows.map((row) => (
          <DashboardCard key={row.id} row={row} compact={ctx.compact} onOpen={open} />
        ))}
      </View>
    </ScrollView>
  );
}

function DashboardCard({
  row,
  compact,
  onOpen,
}: {
  row: DashboardRow;
  compact: boolean;
  onOpen: (row: DashboardRow) => void;
}) {
  const { t } = useTranslation();
  const ago = useAgo();
  const press = useCallback(() => onOpen(row), [onOpen, row]);
  return (
    <Pressable
      onPress={press}
      style={[styles.card, compact ? styles.cardCompact : null]}
      accessibilityRole="button"
      testID={`sentry-dashboard-${row.id}`}
    >
      <View style={styles.thumb}>
        <ThemedDashboardIcon size={28} uniProps={mutedIcon} />
      </View>
      <View style={styles.cardBody}>
        <Text style={styles.cardTitle} numberOfLines={1}>
          {row.title}
        </Text>
        <Text style={styles.muted} numberOfLines={1}>
          {[
            t("sentryCockpit.dashboards.widgets", { count: row.widgetCount }),
            row.prebuilt ? t("sentryCockpit.dashboards.prebuilt") : row.createdBy,
            row.dateCreated_ms ? ago(row.dateCreated_ms) : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </Text>
      </View>
    </Pressable>
  );
}

function DashboardView({ ctx, dashboardId }: { ctx: CockpitContext; dashboardId: string }) {
  const { t } = useTranslation();
  const { openDashboard } = useCockpitActions(ctx.serverId);
  const load = useDashboard(ctx, dashboardId);
  const back = useCallback(() => openDashboard(null), [openDashboard]);
  const [width, onLayout] = useWidth();
  const dashboard = load.data;
  const openInSentry = useCallback(() => {
    if (dashboard?.webUrl) void openExternalUrl(dashboard.webUrl);
  }, [dashboard?.webUrl]);
  const widgets = useMemo(
    () =>
      [...(dashboard?.widgets ?? [])].sort(
        (a, b) =>
          (a.layout?.y ?? 0) - (b.layout?.y ?? 0) || (a.layout?.x ?? 0) - (b.layout?.x ?? 0),
      ),
    [dashboard?.widgets],
  );
  const grid = !ctx.compact && widgets.every((widget) => widget.layout);
  const colW = (width - GAP * (GRID_COLUMNS - 1)) / GRID_COLUMNS;
  const gridHeight = widgets.reduce(
    (max, widget) =>
      Math.max(max, ((widget.layout?.y ?? 0) + (widget.layout?.h ?? 2)) * (ROW_PX + GAP)),
    0,
  );
  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.root}
      testID="sentry-dashboard-view"
    >
      <BackLink label={t("sentryCockpit.sections.dashboards")} onPress={back} />
      <View style={styles.detailHead}>
        <Text style={styles.detailTitle} numberOfLines={2}>
          {dashboard?.title ?? ""}
        </Text>
        {dashboard?.webUrl ? (
          <Button
            size="sm"
            variant="secondary"
            leftIcon={ExternalLink}
            onPress={openInSentry}
            testID="sentry-open-in-sentry"
          >
            {ctx.compact ? null : t("sentryCockpit.openInSentry")}
          </Button>
        ) : null}
      </View>
      {load.loading ? <LoadingState /> : null}
      {load.error ? (
        <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
      ) : null}
      {dashboard && widgets.length === 0 ? (
        <EmptyText text={t("sentryCockpit.dashboards.noWidgets")} />
      ) : null}
      <View
        onLayout={onLayout}
        style={grid ? inlineUnistylesStyle({ height: gridHeight }) : styles.stack}
      >
        {width > 0
          ? widgets.map((widget) => {
              const layout = widget.layout;
              const placement =
                grid && layout
                  ? inlineUnistylesStyle({
                      position: "absolute",
                      left: layout.x * (colW + GAP),
                      top: layout.y * (ROW_PX + GAP),
                      width: layout.w * colW + (layout.w - 1) * GAP,
                      height: layout.h * ROW_PX + (layout.h - 1) * GAP,
                    })
                  : inlineUnistylesStyle({ height: widget.display === "big_number" ? 140 : 280 });
              return (
                <View key={widget.id} style={placement}>
                  <WidgetCard
                    ctx={ctx}
                    dashboardId={dashboardId}
                    widget={widget}
                    webUrl={dashboard?.webUrl ?? null}
                  />
                </View>
              );
            })
          : null}
      </View>
    </ScrollView>
  );
}

function formatValue(value: number, type: string | null, unit: string | null): string {
  if (type === "duration" || unit === "millisecond") return formatDuration(value);
  if (type === "percentage") return formatPercent(value * 100, 2);
  return formatCount(value);
}

function WidgetCard({
  ctx,
  dashboardId,
  widget,
  webUrl,
}: {
  ctx: CockpitContext;
  dashboardId: string;
  widget: DashboardWidget;
  webUrl: string | null;
}) {
  const { t } = useTranslation();
  const load = useWidgetResult(ctx, dashboardId, widget.id, widget.supported);
  const open = useCallback(() => {
    if (webUrl) void openExternalUrl(webUrl);
  }, [webUrl]);
  const result = load.data;
  const unsupported = !widget.supported || result?.kind === "unsupported";
  return (
    <View style={styles.widget} testID={`sentry-widget-${widget.id}`}>
      <Text style={styles.widgetTitle} numberOfLines={1}>
        {widget.title}
      </Text>
      {widget.description && widget.display !== "big_number" ? (
        <Text style={styles.muted} numberOfLines={1}>
          {widget.description}
        </Text>
      ) : null}
      <View style={styles.widgetBody}>
        {unsupported ? (
          <View style={styles.unsupported} testID="sentry-widget-unsupported">
            <Text style={styles.muted}>{t("sentryCockpit.dashboards.unsupported")}</Text>
            {webUrl ? (
              <Button size="sm" variant="secondary" leftIcon={ExternalLink} onPress={open}>
                {t("sentryCockpit.openInSentry")}
              </Button>
            ) : null}
          </View>
        ) : null}
        {!unsupported && load.loading ? <LoadingState /> : null}
        {!unsupported && load.error ? (
          <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
        ) : null}
        {!unsupported && result ? (
          <WidgetContent widget={widget} result={result} ctx={ctx} />
        ) : null}
      </View>
    </View>
  );
}

function chartVariant(display: DashboardWidget["display"], seriesCount: number): TimeSeriesVariant {
  if (display === "bar") return seriesCount > 1 ? "stacked" : "bar";
  return display === "area" ? "area" : "line";
}

function WidgetContent({
  widget,
  result,
  ctx,
}: {
  widget: DashboardWidget;
  result: WidgetResult;
  ctx: CockpitContext;
}) {
  const [height, setHeight] = useState(0);
  const measure = useCallback(
    (event: { nativeEvent: { layout: { height: number } } }) =>
      setHeight(Math.floor(event.nativeEvent.layout.height)),
    [],
  );
  if (result.kind === "big_number") {
    return (
      <View style={styles.bigBox}>
        <Text style={styles.bigNumber} numberOfLines={1} testID="sentry-widget-big-number">
          {result.value === null
            ? "—"
            : formatValue(result.value, result.valueType, result.valueUnit)}
        </Text>
      </View>
    );
  }
  if (result.kind === "table" && result.table) {
    const columns = result.table.columns;
    return (
      <ScrollView style={styles.widgetTable}>
        <View style={styles.tableHead}>
          {columns.map((column, index) => (
            <Text
              key={column.name}
              style={[styles.tableHeadText, index === 0 ? styles.tableFirst : styles.tableNum]}
              numberOfLines={1}
            >
              {column.name}
            </Text>
          ))}
        </View>
        {keyed(result.table.rows, (row) => String(row[columns[0]?.name ?? ""] ?? "")).map(
          ({ item: row, key }) => (
            <View key={key} style={styles.tableRow}>
              {columns.map((column, index) => {
                const value = row[column.name];
                const text =
                  typeof value === "number"
                    ? formatValue(value, column.type, column.unit)
                    : (value ?? "—");
                return (
                  <Text
                    key={column.name}
                    style={[styles.tableCell, index === 0 ? styles.tableFirst : styles.tableNum]}
                    numberOfLines={1}
                  >
                    {text}
                  </Text>
                );
              })}
            </View>
          ),
        )}
      </ScrollView>
    );
  }
  const variant = chartVariant(widget.display, result.series.length);
  return (
    <View style={styles.chartBox} onLayout={measure}>
      {height > 0 ? (
        <TimeSeriesChart
          series={result.series}
          variant={variant}
          height={Math.max(80, height - (result.series.length > 0 ? 26 : 0))}
          domain={ctx.range}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  scroll: { flex: 1 },
  root: { gap: theme.spacing[3], paddingBottom: theme.spacing[8] },
  cardGrid: { flexDirection: "row", flexWrap: "wrap", gap: theme.spacing[3] },
  card: {
    width: "31.5%",
    minWidth: 240,
    flexGrow: 1,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 10,
    overflow: "hidden",
    backgroundColor: theme.colors.surface1,
  },
  cardCompact: { width: "100%" },
  thumb: {
    height: 120,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.colors.surface2,
  },
  cardBody: { padding: theme.spacing[3], gap: 2 },
  cardTitle: {
    fontSize: 14,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  muted: { fontSize: 12, color: theme.colors.foregroundMuted },
  detailHead: { flexDirection: "row", alignItems: "center", gap: theme.spacing[3] },
  detailTitle: {
    flex: 1,
    fontSize: 20,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  stack: { gap: GAP },
  widget: {
    flex: 1,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 10,
    padding: theme.spacing[3],
    gap: 4,
    backgroundColor: theme.colors.surface1,
    overflow: "hidden",
  },
  widgetTitle: {
    fontSize: 14,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  widgetBody: { flex: 1, minHeight: 0 },
  unsupported: { flex: 1, alignItems: "center", justifyContent: "center", gap: theme.spacing[2] },
  bigBox: { flex: 1, justifyContent: "center" },
  bigNumber: { fontSize: 40, color: theme.colors.foreground, fontVariant: ["tabular-nums"] },
  chartBox: { flex: 1 },
  widgetTable: { flex: 1 },
  tableHead: {
    flexDirection: "row",
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    gap: 8,
  },
  tableHeadText: {
    fontSize: 11,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foregroundMuted,
    textTransform: "uppercase",
  },
  tableRow: {
    flexDirection: "row",
    paddingVertical: 5,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    gap: 8,
  },
  tableCell: { fontSize: 12, color: theme.colors.foreground, fontVariant: ["tabular-nums"] },
  tableFirst: { flex: 2 },
  tableNum: { flex: 1, textAlign: "right" },
}));
