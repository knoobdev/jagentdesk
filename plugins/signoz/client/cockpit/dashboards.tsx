import { useCallback, useMemo, useState, type ReactElement } from "react";
import { Pressable, ScrollView, Text, TextInput, View, type LayoutChangeEvent } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { Calendar, ExternalLink, LayoutDashboard, Lock } from "lucide-react-native";
import type {
  SignozDashboard,
  SignozDashboardSummary,
  SignozDashboardVariable,
  SignozPanel,
  SignozQueryResult,
} from "@jagentdesk/protocol/signoz/rpc-schemas";
import {
  Button,
  MarkdownRenderer,
  openExternalUrl,
  type Theme,
} from "../../../../packages/app/src/plugins/builtin/host-api";
import { BarList, PieChart, TimeSeriesChart } from "./charts";
import type { CockpitContext } from "./context";
import { useSignoz } from "./data";
import {
  epochDigitsToMs,
  formatDateTime,
  formatUnitValue,
  histogramBuckets,
  keyed,
  scalarEntries,
} from "./model";
import { useCockpitActions } from "./store";
import {
  Cell,
  ColumnHeader,
  TableFooter,
  TableFrame,
  DetailHeader,
  EmptyText,
  useEntityActionsNode,
  ErrorState,
  HeaderCell,
  LoadingState,
  Picker,
  SearchField,
  TableRow,
} from "./ui";

/** One grid row unit, as in SigNoz's dashboard grid (react-grid-layout rowHeight 45). */
const ROW_UNIT = 45;
const GRID_GAP = 12;
const PANEL_HEAD = 36;

export function DashboardsSection({
  ctx,
  dashboardId,
}: {
  ctx: CockpitContext;
  dashboardId: string | null;
}) {
  return (
    <ScrollView style={styles.flex} contentContainerStyle={styles.content}>
      {dashboardId ? <DashboardView ctx={ctx} id={dashboardId} /> : <DashboardList ctx={ctx} />}
    </ScrollView>
  );
}

function DashboardList({ ctx }: { ctx: CockpitContext }) {
  const { t } = useTranslation();
  const { openDashboard } = useCockpitActions(ctx.serverId);
  const [search, setSearch] = useState("");
  const load = useSignoz(ctx.serverId, "signoz.dashboards.list.request", {
    connectionId: ctx.connectionId,
    limit: 200,
  });
  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const all = load.data?.dashboards ?? [];
    return needle
      ? all.filter(
          (row) =>
            row.title.toLowerCase().includes(needle) ||
            row.tags.some((tag) => tag.toLowerCase().includes(needle)),
        )
      : all;
  }, [load.data, search]);
  return (
    <View style={styles.section} testID="signoz-dashboards">
      <View style={styles.titleRow}>
        <Text style={styles.title}>{t("signozCockpit.dashboards.allDashboards")}</Text>
        <Text style={styles.count}>{load.data?.total ?? rows.length}</Text>
      </View>
      <SearchField
        value={search}
        onChangeText={setSearch}
        placeholder={t("signozCockpit.dashboards.search")}
        compact
        testID="signoz-dashboards-search"
      />
      {load.error ? (
        <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
      ) : null}
      {load.loading ? <LoadingState /> : null}
      {!load.loading && !load.error && rows.length === 0 ? (
        <EmptyText text={t("signozCockpit.dashboards.empty")} />
      ) : null}
      {rows.length > 0 ? (
        <TableFrame>
          <View style={styles.resultsBar}>
            <Text style={styles.resultsText}>{t("signozCockpit.dashboards.results")}</Text>
          </View>
          {rows.map((row) => (
            <DashboardRow key={row.id} row={row} onOpen={openDashboard} />
          ))}
        </TableFrame>
      ) : null}
      {rows.length > 0 ? (
        <TableFooter
          text={t("signozCockpit.dashboards.footer", {
            shown: rows.length,
            count: load.data?.total ?? rows.length,
          })}
        />
      ) : null}
    </View>
  );
}

/** One dashboard card: icon and title, last update and who made it, tags on the right. */
function DashboardRow({
  row,
  onOpen,
}: {
  row: SignozDashboardSummary;
  onOpen: (id: string) => void;
}) {
  const open = useCallback(() => onOpen(row.id), [onOpen, row.id]);
  return (
    <Pressable
      onPress={open}
      style={styles.card}
      accessibilityRole="button"
      accessibilityLabel={row.title}
      testID={`signoz-dashboard-${row.id}`}
    >
      <View style={styles.cardTop}>
        <ThemedDashboardIcon size={14} uniProps={mutedIcon} />
        <Text style={styles.cardTitle} numberOfLines={1}>
          {row.title}
        </Text>
        <View style={styles.tags}>
          {row.tags.map((tag) => (
            <Text key={tag} style={styles.tag} numberOfLines={1}>
              {tag}
            </Text>
          ))}
        </View>
      </View>
      <View style={styles.cardMeta}>
        <ThemedCalendarIcon size={13} uniProps={mutedIcon} />
        <Text style={styles.metaText}>{formatDateTime(row.updatedAt_ms)}</Text>
        {row.updatedBy ? <Text style={styles.metaText}>{row.updatedBy}</Text> : null}
        {row.locked ? <ThemedLockIcon size={13} uniProps={mutedIcon} /> : null}
      </View>
    </Pressable>
  );
}
const ThemedDashboardIcon = withUnistyles(LayoutDashboard);
const ThemedCalendarIcon = withUnistyles(Calendar);
const ThemedLockIcon = withUnistyles(Lock);
const mutedIcon = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

function initialVariables(dashboard: SignozDashboard): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const variable of dashboard.variables) out[variable.name] = variable.defaultValue;
  return out;
}

function DashboardView({ ctx, id }: { ctx: CockpitContext; id: string }) {
  const { t } = useTranslation();
  const { openDashboard } = useCockpitActions(ctx.serverId);
  const back = useCallback(() => openDashboard(null), [openDashboard]);
  const load = useSignoz(ctx.serverId, "signoz.dashboard.get.request", {
    connectionId: ctx.connectionId,
    id,
  });
  const dashboard = load.data?.dashboard ?? null;
  const subject = useMemo(
    () => ({
      kind: "dashboard" as const,
      id,
      title: dashboard?.title ?? id,
      webUrl: dashboard?.webUrl ?? "",
    }),
    [dashboard?.title, dashboard?.webUrl, id],
  );
  const actionsNode = useEntityActionsNode({
    serverId: ctx.serverId,
    webUrl: dashboard?.webUrl ?? null,
    subject,
    connectionName: ctx.connection.name,
    rangeLabel: ctx.rangeLabel,
    compact: ctx.compact,
  });
  return (
    <View style={styles.section} testID="signoz-dashboard-view">
      <DetailHeader
        backLabel={t("signozCockpit.sections.dashboards")}
        onBack={back}
        title={dashboard?.title ?? id}
        subtitle={dashboard?.description || null}
        actions={actionsNode}
      />
      {load.error ? (
        <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
      ) : null}
      {load.loading ? <LoadingState /> : null}
      {dashboard ? <DashboardBody key={dashboard.id} ctx={ctx} dashboard={dashboard} /> : null}
    </View>
  );
}

function DashboardBody({ ctx, dashboard }: { ctx: CockpitContext; dashboard: SignozDashboard }) {
  const { t } = useTranslation();
  const [variables, setVariables] = useState<Record<string, string[]>>(() =>
    initialVariables(dashboard),
  );
  const [width, setWidth] = useState(0);
  const onLayout = useCallback(
    (event: LayoutChangeEvent) => setWidth(Math.floor(event.nativeEvent.layout.width)),
    [],
  );
  const setVariable = useCallback(
    (name: string, value: string[]) => setVariables((previous) => ({ ...previous, [name]: value })),
    [],
  );
  const panels = useMemo(
    () => [...dashboard.panels].sort((a, b) => a.layout.y - b.layout.y || a.layout.x - b.layout.x),
    [dashboard.panels],
  );
  const gridHeight = panels.reduce(
    (max, panel) => Math.max(max, (panel.layout.y + panel.layout.h) * ROW_UNIT),
    0,
  );
  if (panels.length === 0) return <EmptyText text={t("signozCockpit.dashboards.noPanels")} />;
  return (
    <View style={styles.section}>
      {dashboard.variables.length > 0 ? (
        <View style={styles.variables} testID="signoz-dashboard-variables">
          {dashboard.variables.map((variable) => (
            <VariableControl
              key={variable.name}
              ctx={ctx}
              variable={variable}
              value={variables[variable.name] ?? []}
              onChange={setVariable}
            />
          ))}
        </View>
      ) : null}
      {ctx.compact ? (
        <View style={styles.stack}>
          {panels.map((panel) => (
            <PanelCard
              key={panel.id}
              ctx={ctx}
              dashboard={dashboard}
              panel={panel}
              variables={variables}
              height={
                panel.kind === "value"
                  ? 140
                  : Math.min(320, Math.max(220, panel.layout.h * ROW_UNIT))
              }
            />
          ))}
        </View>
      ) : (
        <View
          style={[styles.grid, { height: gridHeight }]}
          onLayout={onLayout}
          testID="signoz-dashboard-grid"
        >
          {width > 0
            ? panels.map((panel) => {
                const column = (width + GRID_GAP) / 12;
                return (
                  <View
                    key={panel.id}
                    style={[
                      styles.gridCell,
                      {
                        left: panel.layout.x * column,
                        top: panel.layout.y * ROW_UNIT,
                        width: panel.layout.w * column - GRID_GAP,
                        height: panel.layout.h * ROW_UNIT - GRID_GAP,
                      },
                    ]}
                  >
                    <PanelCard
                      ctx={ctx}
                      dashboard={dashboard}
                      panel={panel}
                      variables={variables}
                      height={panel.layout.h * ROW_UNIT - GRID_GAP}
                    />
                  </View>
                );
              })
            : null}
        </View>
      )}
    </View>
  );
}

function VariableControl({
  ctx,
  variable,
  value,
  onChange,
}: {
  ctx: CockpitContext;
  variable: SignozDashboardVariable;
  value: string[];
  onChange: (name: string, value: string[]) => void;
}) {
  const { t } = useTranslation();
  const dynamic = variable.kind === "dynamic" && variable.attribute;
  const values = useSignoz(
    ctx.serverId,
    "signoz.fields.values.request",
    dynamic
      ? {
          connectionId: ctx.connectionId,
          signal: variable.signal ?? "traces",
          name: variable.attribute ?? "",
          limit: 100,
        }
      : null,
  );
  const options = dynamic ? (values.data?.values ?? []) : variable.options;
  const label = variable.label || variable.name;
  const pick = useCallback(
    (picked: string | null) => onChange(variable.name, picked === null ? [] : [picked]),
    [onChange, variable.name],
  );
  const [text, setText] = useState(value.join(","));
  const commitText = useCallback(
    () => onChange(variable.name, text.trim() ? [text.trim()] : []),
    [onChange, text, variable.name],
  );
  if (variable.kind === "text" || variable.kind === "query" || options.length === 0) {
    return (
      <View style={styles.textVariable}>
        <Text style={styles.variableLabel}>{label}</Text>
        <ThemedTextInput
          value={text}
          onChangeText={setText}
          onSubmitEditing={commitText}
          onBlur={commitText}
          style={styles.variableInput}
          autoCapitalize="none"
          autoCorrect={false}
          testID={`signoz-variable-${variable.name}`}
        />
      </View>
    );
  }
  return (
    <Picker
      label={label}
      value={value.length > 1 ? value.join(", ") : (value[0] ?? null)}
      options={options}
      onPick={pick}
      noneLabel={t("signozCockpit.dashboards.allValues")}
      testID={`signoz-variable-${variable.name}`}
    />
  );
}
const ThemedTextInput = withUnistyles(TextInput, (theme: Theme) => ({
  placeholderTextColor: theme.colors.foregroundMuted,
}));

function PanelCard({
  ctx,
  dashboard,
  panel,
  variables,
  height,
}: {
  ctx: CockpitContext;
  dashboard: SignozDashboard;
  panel: SignozPanel;
  variables: Record<string, string[]>;
  height: number;
}) {
  const { t } = useTranslation();
  const runnable = panel.queryable && panel.kind !== "text" && panel.kind !== "unsupported";
  const load = useSignoz(
    ctx.serverId,
    "signoz.dashboard.panel.query.request",
    runnable
      ? {
          connectionId: ctx.connectionId,
          start_ms: ctx.range.start_ms,
          end_ms: ctx.range.end_ms,
          dashboardId: dashboard.id,
          panelId: panel.id,
          variables,
        }
      : null,
  );
  const openWeb = useCallback(() => void openExternalUrl(dashboard.webUrl), [dashboard.webUrl]);
  const bodyHeight = Math.max(80, height - PANEL_HEAD - 24);
  let body: ReactElement;
  if (panel.kind === "text") {
    body = (
      <ScrollView>
        <MarkdownRenderer text={panel.text ?? ""} compact />
      </ScrollView>
    );
  } else if (!runnable) {
    body = (
      <View style={styles.unsupported} testID={`signoz-panel-unsupported-${panel.id}`}>
        <Text style={styles.unsupportedText}>{t("signozCockpit.dashboards.unsupported")}</Text>
        <Button size="sm" variant="secondary" leftIcon={ExternalLink} onPress={openWeb}>
          {t("signozCockpit.openInSignoz")}
        </Button>
      </View>
    );
  } else if (load.error) {
    body = <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />;
  } else if (!load.data) {
    body = <LoadingState />;
  } else if (load.data.result) {
    body = <PanelResult panel={panel} result={load.data.result} height={bodyHeight} />;
  } else {
    body = <EmptyText text={t("signozCockpit.chart.noData")} />;
  }
  return (
    <View style={[styles.panel, { height }]} testID={`signoz-panel-${panel.id}`}>
      <View style={styles.panelHead}>
        <Text style={styles.panelTitle} numberOfLines={1}>
          {panel.title || t("signozCockpit.dashboards.untitledPanel")}
        </Text>
      </View>
      <View style={styles.panelBody}>{body}</View>
    </View>
  );
}

/** A value panel's number: plain counts grouped like SigNoz ("2,418"), units as usual. */
function formatPanelValue(value: number | null, unit: string): string {
  if (
    value !== null &&
    Number.isInteger(value) &&
    (unit === "" || unit === "none") &&
    Math.abs(value) < 1e9
  ) {
    return value.toLocaleString("en-US");
  }
  return formatUnitValue(value, unit);
}

function PanelResult({
  panel,
  result,
  height,
}: {
  panel: SignozPanel;
  result: SignozQueryResult;
  height: number;
}) {
  const { t } = useTranslation();
  const unit = panel.unit;
  switch (panel.kind) {
    case "time_series":
      return (
        <TimeSeriesChart
          series={result.series}
          unit={unit}
          height={Math.max(80, height - 30)}
          legend="inline"
        />
      );
    case "bar":
      return result.kind === "time_series" ? (
        <TimeSeriesChart
          series={result.series}
          unit={unit}
          variant="bar"
          height={Math.max(80, height - 30)}
          legend="inline"
        />
      ) : (
        <ScrollView>
          <BarList entries={scalarEntries(result)} unit={unit} />
        </ScrollView>
      );
    case "value": {
      const entry = scalarEntries(result)[0];
      return (
        <View style={styles.value} testID={`signoz-panel-value-${panel.id}`}>
          <Text style={styles.valueText} numberOfLines={1} adjustsFontSizeToFit selectable>
            {formatPanelValue(entry?.value ?? null, unit)}
          </Text>
        </View>
      );
    }
    case "pie":
      return (
        <ScrollView>
          <PieChart entries={scalarEntries(result)} unit={unit} />
        </ScrollView>
      );
    case "histogram": {
      const buckets = histogramBuckets(result.series);
      return (
        <ScrollView>
          <BarList
            entries={buckets.map((bucket) => ({
              label: `${formatUnitValue(bucket.from, unit)} – ${formatUnitValue(bucket.to, unit)}`,
              value: bucket.count,
            }))}
            unit=""
          />
        </ScrollView>
      );
    }
    case "table":
      return <ResultTable result={result} unit={unit} />;
    case "list":
      return <RecordsTable result={result} />;
    default:
      return <EmptyText text={t("signozCockpit.dashboards.unsupported")} />;
  }
}

function ResultTable({ result, unit }: { result: SignozQueryResult; unit: string }) {
  const { t } = useTranslation();
  if (result.kind === "time_series") {
    return (
      <ScrollView>
        {keyed(scalarEntries(result), (entry) => entry.label).map(({ item: entry, key }) => (
          <TableRow key={key}>
            <Cell flex={1}>{entry.label || "–"}</Cell>
            <Cell width={120} align="right">
              {formatUnitValue(entry.value, unit)}
            </Cell>
          </TableRow>
        ))}
      </ScrollView>
    );
  }
  if (result.rows.length === 0) return <EmptyText text={t("signozCockpit.chart.noData")} />;
  return (
    <ScrollView>
      <ColumnHeader>
        {result.columns.map((column) => (
          <HeaderCell
            key={column.name}
            label={column.name}
            flex={1}
            align={column.kind === "aggregation" ? "right" : "left"}
          />
        ))}
      </ColumnHeader>
      {keyed(result.rows.slice(0, 200), (row) => row.join("\u0000")).map(({ item: row, key }) => (
        <TableRow key={key}>
          {keyed(row, (cell) => String(cell)).map(({ item: cell, key: cellKey, index }) => (
            <Cell
              key={cellKey}
              flex={1}
              align={result.columns[index]?.kind === "aggregation" ? "right" : "left"}
            >
              {typeof cell === "number" ? formatUnitValue(cell, unit) : (cell ?? "–")}
            </Cell>
          ))}
        </TableRow>
      ))}
    </ScrollView>
  );
}

const PREFERRED_FIELDS = [
  "timestamp",
  "service.name",
  "name",
  "severity_text",
  "body",
  "duration_nano",
  "trace_id",
];

/** Raw timestamps arrive as epoch ns/µs/ms digits; show them as local date-time. */
function recordCell(name: string, value: string | undefined): string {
  if (value === undefined || value === "") return "–";
  if (name === "timestamp" && /^\d{12,19}$/.test(value))
    return formatDateTime(epochDigitsToMs(value));
  return value;
}

function RecordsTable({ result }: { result: SignozQueryResult }) {
  const { t } = useTranslation();
  const columns = useMemo(() => {
    const names = result.columns.map((column) => column.name);
    const preferred = PREFERRED_FIELDS.filter((name) => names.includes(name));
    return (preferred.length > 0 ? preferred : names).slice(0, 5);
  }, [result.columns]);
  if (result.records.length === 0) return <EmptyText text={t("signozCockpit.chart.noData")} />;
  return (
    <ScrollView>
      <ColumnHeader>
        {columns.map((name) => (
          <HeaderCell key={name} label={name} flex={name === "body" ? 3 : 1} />
        ))}
      </ColumnHeader>
      {keyed(result.records.slice(0, 100), (record) => JSON.stringify(record)).map(
        ({ item: record, key }) => (
          <TableRow key={key}>
            {columns.map((name) => (
              <Cell key={name} flex={name === "body" ? 3 : 1} mono={name !== "body"}>
                {recordCell(name, record[name])}
              </Cell>
            ))}
          </TableRow>
        ),
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  flex: { flex: 1 },
  content: { paddingBottom: theme.spacing[8] },
  section: { gap: theme.spacing[3] },
  titleRow: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  title: { fontSize: 18, fontWeight: theme.fontWeight.medium, color: theme.colors.foreground },
  count: {
    fontSize: 12,
    color: theme.colors.foregroundMuted,
    paddingHorizontal: 7,
    paddingVertical: 1,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  resultsBar: {
    height: 40,
    justifyContent: "center",
    paddingHorizontal: theme.spacing[3],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    backgroundColor: theme.colors.surface2,
  },
  resultsText: { fontSize: 13, color: theme.colors.foregroundMuted },
  card: {
    gap: theme.spacing[2],
    paddingVertical: theme.spacing[3],
    paddingHorizontal: theme.spacing[3],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  cardTop: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  cardTitle: {
    flex: 1,
    fontSize: 14,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  cardMeta: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  metaText: { fontSize: 12, color: theme.colors.foregroundMuted },
  tags: { flexDirection: "row", gap: 6 },
  tag: {
    fontSize: 12,
    color: theme.colors.statusWarning,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: theme.colors.statusWarningBackground,
  },
  stack: { gap: theme.spacing[3] },
  twoLine: { flex: 1, gap: 2 },
  name: { fontSize: 14, fontWeight: theme.fontWeight.medium, color: theme.colors.foreground },
  secondLine: { fontSize: 12, color: theme.colors.foregroundMuted },
  variables: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing[3],
    alignItems: "flex-end",
  },
  textVariable: { gap: 4 },
  variableLabel: { fontSize: 12, color: theme.colors.foregroundMuted },
  variableInput: {
    height: 32,
    minWidth: 140,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
    fontSize: 14,
    color: theme.colors.foreground,
  },
  grid: { position: "relative" },
  gridCell: { position: "absolute" },
  panel: {
    backgroundColor: theme.colors.surface1,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 14,
    overflow: "hidden",
  },
  panelHead: {
    height: PANEL_HEAD,
    justifyContent: "center",
    paddingHorizontal: theme.spacing[3],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  panelTitle: {
    fontSize: 14,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  panelBody: { flex: 1, padding: theme.spacing[3] },
  unsupported: { flex: 1, alignItems: "center", justifyContent: "center", gap: theme.spacing[2] },
  unsupportedText: { fontSize: 13, color: theme.colors.foregroundMuted, textAlign: "center" },
  value: { flex: 1, alignItems: "center", justifyContent: "center" },
  valueText: {
    fontSize: 34,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
    fontVariant: ["tabular-nums"],
  },
}));
