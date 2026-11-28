import { useCallback, useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import type { SignozAlert, SignozAlertRule } from "@jagentdesk/protocol/signoz/rpc-schemas";
import {
  Switch,
  useHostRuntimeClient,
  useToast,
  type Theme,
} from "../../../../packages/app/src/plugins/builtin/host-api";
import type { CockpitContext } from "./context";
import { useSignoz } from "./data";
import { formatCompact, formatDateTime, keyed } from "./model";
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
  TableFooter,
  TableFrame,
  TableRow,
  ToneChip,
  sortRows,
  useSort,
  type ChipTone,
} from "./ui";

type AlertsTab = "triggered" | "rules";
/** Labels SigNoz adds to every alert; the row already shows what they say. */
const HIDDEN_LABELS = new Set(["alertname", "severity", "ruleId", "ruleSource"]);

export function severityToneOf(severity: string): ChipTone {
  const text = severity.toLowerCase();
  if (text === "critical" || text === "error" || text === "high") return "danger";
  if (text === "warning" || text === "medium") return "warning";
  if (text === "info" || text === "low") return "info";
  return "muted";
}

export function stateToneOf(state: string): ChipTone {
  const text = state.toLowerCase();
  if (text === "firing") return "danger";
  if (text === "pending") return "warning";
  if (text === "inactive" || text === "normal" || text === "resolved" || text === "ok")
    return "success";
  return "muted";
}

function visibleLabels(labels: Record<string, string>): [string, string][] {
  return Object.entries(labels).filter(([key]) => !HIDDEN_LABELS.has(key));
}

/** "severity: critical" pills, as SigNoz lists labels. */
function LabelPills({ labels }: { labels: [string, string][] }) {
  return (
    <View style={styles.pills}>
      {labels.map(([key, value]) => (
        <Text key={key} style={styles.pill} numberOfLines={1}>
          {`${key}: ${value}`}
        </Text>
      ))}
    </View>
  );
}

/** Alerts (spec 43.3), like SigNoz's Alerts: Triggered Alerts and Alert Rules. */
export function AlertsSection({ ctx, ruleId }: { ctx: CockpitContext; ruleId: string | null }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<AlertsTab>("rules");
  const showTriggered = useCallback(() => setTab("triggered"), []);
  const showRules = useCallback(() => setTab("rules"), []);
  if (ruleId) {
    return (
      <ScrollView style={styles.flex} contentContainerStyle={styles.content}>
        <RuleDetail ctx={ctx} ruleId={ruleId} />
      </ScrollView>
    );
  }
  return (
    <ScrollView style={styles.flex} contentContainerStyle={styles.content} testID="signoz-alerts">
      <View style={styles.tabs} accessibilityRole="tablist">
        <Pressable
          onPress={showTriggered}
          style={[styles.tab, tab === "triggered" ? styles.tabActive : null]}
          accessibilityRole="tab"
          testID="signoz-alerts-tab-triggered"
        >
          <Text style={[styles.tabText, tab === "triggered" ? styles.tabTextActive : null]}>
            {t("signozCockpit.alerts.triggered")}
          </Text>
        </Pressable>
        <Pressable
          onPress={showRules}
          style={[styles.tab, tab === "rules" ? styles.tabActive : null]}
          accessibilityRole="tab"
          testID="signoz-alerts-tab-rules"
        >
          <Text style={[styles.tabText, tab === "rules" ? styles.tabTextActive : null]}>
            {t("signozCockpit.alerts.rules")}
          </Text>
        </Pressable>
      </View>
      {tab === "triggered" ? <TriggeredAlerts ctx={ctx} /> : <AlertRules ctx={ctx} />}
    </ScrollView>
  );
}

function TriggeredAlerts({ ctx }: { ctx: CockpitContext }) {
  const { t } = useTranslation();
  const load = useSignoz(ctx.serverId, "signoz.alerts.list.request", {
    connectionId: ctx.connectionId,
  });
  const alerts = load.data?.alerts ?? [];
  return (
    <View style={styles.section}>
      <View style={styles.titleRow}>
        <Text style={styles.title}>{t("signozCockpit.alerts.triggeredTitle")}</Text>
        <Text style={styles.count}>{alerts.length}</Text>
      </View>
      {load.error ? (
        <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
      ) : null}
      {load.loading ? <LoadingState /> : null}
      {load.data && alerts.length === 0 ? (
        <EmptyText text={t("signozCockpit.alerts.noneFiring")} testID="signoz-alerts-none-firing" />
      ) : null}
      {alerts.length > 0 ? (
        <TableFrame>
          {ctx.compact ? null : (
            <ColumnHeader>
              <HeaderCell label={t("signozCockpit.alerts.columns.status")} width={100} />
              <HeaderCell label={t("signozCockpit.alerts.columns.name")} flex={1.4} />
              <HeaderCell label={t("signozCockpit.alerts.columns.severity")} width={100} />
              <HeaderCell label={t("signozCockpit.alerts.columns.firingSince")} width={170} />
              <HeaderCell label={t("signozCockpit.alerts.columns.labels")} flex={1.4} />
              <HeaderCell label="" width={92} />
            </ColumnHeader>
          )}
          {alerts.map((alert) => (
            <TriggeredRow key={alert.fingerprint} ctx={ctx} alert={alert} />
          ))}
        </TableFrame>
      ) : null}
    </View>
  );
}

function TriggeredRow({ ctx, alert }: { ctx: CockpitContext; alert: SignozAlert }) {
  const { openAlertRule } = useCockpitActions(ctx.serverId);
  const open = useCallback(() => {
    if (alert.ruleId) openAlertRule(alert.ruleId);
  }, [alert.ruleId, openAlertRule]);
  const labels = visibleLabels(alert.labels);
  const subject = useMemo(
    () => ({
      kind: "alert" as const,
      name: alert.name,
      webUrl: alert.webUrl,
      summary: `${alert.severity} ${alert.state} since ${formatDateTime(alert.startsAt_ms)}${alert.summary ? ` — ${alert.summary}` : ""}${
        labels.length ? ` (${labels.map(([key, value]) => `${key}=${value}`).join(" ")})` : ""
      }`,
    }),
    [alert, labels],
  );
  return (
    <TableRow twoLine={ctx.compact} testID={`signoz-alert-${alert.fingerprint}`}>
      <View style={styles.statusCell}>
        <ToneChip label={alert.state.toUpperCase()} tone={stateToneOf(alert.state)} />
      </View>
      <Pressable
        onPress={open}
        disabled={!alert.ruleId}
        style={styles.nameCell}
        accessibilityRole="button"
        accessibilityLabel={alert.name}
        testID={`signoz-alert-open-${alert.fingerprint}`}
      >
        <Text style={styles.link} numberOfLines={1}>
          {alert.name}
        </Text>
        {alert.summary ? (
          <Text style={styles.secondLine} numberOfLines={1}>
            {alert.summary}
          </Text>
        ) : null}
      </Pressable>
      {ctx.compact ? null : (
        <>
          <View style={styles.chipCell}>
            <ToneChip label={alert.severity || "–"} tone={severityToneOf(alert.severity)} />
          </View>
          <Cell width={170} muted>
            {formatDateTime(alert.startsAt_ms)}
          </Cell>
          <View style={styles.labelsCell}>
            <LabelPills labels={labels} />
          </View>
        </>
      )}
      <EntityActions
        serverId={ctx.serverId}
        webUrl={alert.webUrl}
        subject={subject}
        connectionName={ctx.connection.name}
        rangeLabel={ctx.rangeLabel}
        compact
      />
    </TableRow>
  );
}

function useRules(ctx: CockpitContext) {
  return useSignoz(ctx.serverId, "signoz.alert_rules.list.request", {
    connectionId: ctx.connectionId,
  });
}

function AlertRules({ ctx }: { ctx: CockpitContext }) {
  const { t } = useTranslation();
  const load = useRules(ctx);
  const [search, setSearch] = useState("");
  const [sort, toggleSort] = useSort(null);
  const all = useMemo(() => load.data?.rules ?? [], [load.data]);
  const rules = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const visible = needle
      ? all.filter((rule) =>
          [rule.name, ...Object.values(rule.labels)].some((value) =>
            value.toLowerCase().includes(needle),
          ),
        )
      : all;
    return sortRows(visible, sort, {
      status: (rule) => (rule.disabled ? "disabled" : rule.state),
      name: (rule) => rule.name,
      severity: (rule) => rule.severity,
    });
  }, [all, search, sort]);
  return (
    <View style={styles.section}>
      <View style={styles.titleRow}>
        <Text style={styles.title}>{t("signozCockpit.alerts.allRules")}</Text>
        <Text style={styles.count}>{all.length}</Text>
      </View>
      <SearchField
        value={search}
        onChangeText={setSearch}
        placeholder={t("signozCockpit.alerts.search")}
        compact
        testID="signoz-rules-search"
      />
      {load.error ? (
        <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
      ) : null}
      {load.loading ? <LoadingState /> : null}
      {load.data && all.length === 0 ? (
        <EmptyText text={t("signozCockpit.alerts.noRules")} />
      ) : null}
      {rules.length > 0 ? (
        <TableFrame>
          {ctx.compact ? null : (
            <ColumnHeader>
              <HeaderCell
                label={t("signozCockpit.alerts.columns.status")}
                width={110}
                sortKey="status"
                sort={sort}
                onSort={toggleSort}
              />
              <HeaderCell
                label={t("signozCockpit.alerts.columns.name")}
                flex={1.4}
                sortKey="name"
                sort={sort}
                onSort={toggleSort}
              />
              <HeaderCell
                label={t("signozCockpit.alerts.columns.thresholds")}
                width={120}
                sortKey="severity"
                sort={sort}
                onSort={toggleSort}
              />
              <HeaderCell label={t("signozCockpit.alerts.columns.labels")} flex={1.4} />
              {ctx.connection.canWrite ? (
                <HeaderCell label={t("signozCockpit.alerts.columns.enabled")} width={64} />
              ) : null}
            </ColumnHeader>
          )}
          {rules.map((rule) => (
            <RuleRow key={rule.id} ctx={ctx} rule={rule} onChanged={load.reload} />
          ))}
        </TableFrame>
      ) : null}
      {all.length > 0 ? (
        <TableFooter
          text={t("signozCockpit.alerts.footer", { shown: rules.length, count: all.length })}
        />
      ) : null}
    </View>
  );
}

function RuleRow({
  ctx,
  rule,
  onChanged,
}: {
  ctx: CockpitContext;
  rule: SignozAlertRule;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const { openAlertRule } = useCockpitActions(ctx.serverId);
  const open = useCallback(() => openAlertRule(rule.id), [openAlertRule, rule.id]);
  const status = rule.disabled ? t("signozCockpit.alerts.disabled") : rule.state;
  return (
    <TableRow twoLine={ctx.compact} testID={`signoz-rule-${rule.id}`}>
      <View style={styles.statusCellWide}>
        <ToneChip
          label={status.toUpperCase()}
          tone={rule.disabled ? "muted" : stateToneOf(rule.state)}
        />
      </View>
      <Pressable
        onPress={open}
        style={styles.nameCell}
        accessibilityRole="button"
        accessibilityLabel={rule.name}
        testID={`signoz-rule-open-${rule.id}`}
      >
        <Text style={styles.ruleName} numberOfLines={1}>
          {rule.name}
        </Text>
        {ctx.compact ? (
          <Text style={styles.secondLine} numberOfLines={1}>
            {[rule.alertType, rule.severity].filter(Boolean).join(" · ")}
          </Text>
        ) : null}
      </Pressable>
      {ctx.compact ? null : (
        <>
          <View style={styles.thresholdCell}>
            <ToneChip label={rule.severity || "–"} tone={severityToneOf(rule.severity)} />
          </View>
          <View style={styles.labelsCell}>
            <LabelPills labels={visibleLabels(rule.labels)} />
          </View>
        </>
      )}
      {ctx.connection.canWrite ? (
        <View style={styles.switchCell}>
          <RuleSwitch ctx={ctx} rule={rule} onChanged={onChanged} />
        </View>
      ) : null}
    </TableRow>
  );
}

function RuleSwitch({
  ctx,
  rule,
  onChanged,
}: {
  ctx: CockpitContext;
  rule: SignozAlertRule;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(ctx.serverId);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const toggle = useCallback(
    (enabled: boolean) => {
      if (!client) return;
      setBusy(true);
      client
        .signoz("signoz.alert_rule.set_disabled.request", {
          connectionId: ctx.connectionId,
          id: rule.id,
          disabled: !enabled,
        })
        .then((payload) => {
          if (payload.error) toast.error(payload.error);
          onChanged();
          return undefined;
        })
        .catch((caught: unknown) =>
          toast.error(caught instanceof Error ? caught.message : String(caught)),
        )
        .finally(() => setBusy(false));
    },
    [client, ctx.connectionId, onChanged, rule.id, toast],
  );
  return (
    <Switch
      value={!rule.disabled}
      onValueChange={toggle}
      disabled={busy}
      accessibilityLabel={
        rule.disabled ? t("signozCockpit.alerts.enable") : t("signozCockpit.alerts.disable")
      }
      testID={`signoz-rule-switch-${rule.id}`}
    />
  );
}

function HistoryList({ ctx, ruleId }: { ctx: CockpitContext; ruleId: string }) {
  const { t } = useTranslation();
  const load = useSignoz(ctx.serverId, "signoz.alert.history.request", {
    connectionId: ctx.connectionId,
    start_ms: ctx.range.start_ms,
    end_ms: ctx.range.end_ms,
    ruleId,
    limit: 100,
  });
  const entries = load.data?.entries ?? [];
  return (
    <TableFrame testID="signoz-alert-history">
      {load.error ? (
        <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
      ) : null}
      {load.loading ? <LoadingState /> : null}
      {load.data && entries.length === 0 ? (
        <EmptyText text={t("signozCockpit.alerts.noHistory")} />
      ) : null}
      {keyed(entries, (entry) => `${entry.t_ms}-${entry.state}`).map(
        ({ item: entry, key: rowKey }) => {
          const labels = Object.entries(entry.labels)
            .filter(([key]) => key !== "alertname" && key !== "ruleId")
            .map(([key, value]) => `${key}=${value}`)
            .join(" ");
          return (
            <TableRow key={rowKey} twoLine={ctx.compact}>
              <Cell width={170} muted>
                {formatDateTime(entry.t_ms)}
              </Cell>
              <View style={styles.chipCell}>
                <ToneChip label={entry.state} tone={stateToneOf(entry.state)} />
              </View>
              <Cell width={96} align="right">
                {formatCompact(entry.value)}
              </Cell>
              <Cell flex={1} muted mono>
                {labels}
              </Cell>
            </TableRow>
          );
        },
      )}
    </TableFrame>
  );
}

function RuleDetail({ ctx, ruleId }: { ctx: CockpitContext; ruleId: string }) {
  const { t } = useTranslation();
  const { openAlertRule } = useCockpitActions(ctx.serverId);
  const back = useCallback(() => openAlertRule(null), [openAlertRule]);
  const load = useSignoz(ctx.serverId, "signoz.alert_rule.get.request", {
    connectionId: ctx.connectionId,
    id: ruleId,
  });
  const rule = load.data?.rule ?? null;
  const subject = useMemo(
    () => ({
      kind: "alert" as const,
      name: rule?.name ?? ruleId,
      webUrl: rule?.webUrl ?? "",
      summary: rule
        ? `rule ${rule.id} (${rule.alertType}, ${rule.severity}, ${rule.disabled ? "disabled" : rule.state})`
        : `rule ${ruleId}`,
    }),
    [rule, ruleId],
  );
  const actions = useMemo(
    () => (
      <View style={styles.detailActions}>
        {rule && ctx.connection.canWrite ? (
          <RuleSwitch ctx={ctx} rule={rule} onChanged={load.reload} />
        ) : null}
        <EntityActions
          serverId={ctx.serverId}
          webUrl={rule?.webUrl ?? null}
          subject={subject}
          connectionName={ctx.connection.name}
          rangeLabel={ctx.rangeLabel}
          compact={ctx.compact}
        />
      </View>
    ),
    [ctx, load.reload, rule, subject],
  );
  return (
    <View style={styles.section} testID="signoz-rule-detail">
      <DetailHeader
        backLabel={t("signozCockpit.sections.alerts")}
        onBack={back}
        title={rule?.name ?? ruleId}
        subtitle={rule?.description || null}
        actions={actions}
      />
      {load.error ? (
        <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
      ) : null}
      {load.loading ? <LoadingState /> : null}
      {rule ? (
        <View style={styles.ruleChips}>
          <ToneChip label={rule.severity || "–"} tone={severityToneOf(rule.severity)} />
          <ToneChip
            label={rule.disabled ? t("signozCockpit.alerts.disabled") : rule.state}
            tone={rule.disabled ? "muted" : stateToneOf(rule.state)}
          />
          <Text style={styles.secondLine}>
            {[rule.alertType, rule.ruleType].filter(Boolean).join(" · ")}
          </Text>
        </View>
      ) : null}
      <Card title={t("signozCockpit.alerts.history")}>
        <HistoryList ctx={ctx} ruleId={ruleId} />
      </Card>
      {load.data?.definitionJson ? (
        <Card title={t("signozCockpit.alerts.definition")}>
          <ScrollView horizontal>
            <Text style={styles.code} selectable>
              {prettyJson(load.data.definitionJson)}
            </Text>
          </ScrollView>
        </Card>
      ) : null}
    </View>
  );
}

function prettyJson(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

const styles = StyleSheet.create((theme: Theme) => ({
  flex: { flex: 1 },
  content: { gap: theme.spacing[3], paddingBottom: theme.spacing[8] },
  section: { gap: theme.spacing[3] },
  tabs: {
    flexDirection: "row",
    gap: theme.spacing[6],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  tab: {
    paddingVertical: theme.spacing[2],
    borderBottomWidth: 2,
    borderBottomColor: "transparent",
  },
  tabActive: { borderBottomColor: theme.colors.accent },
  tabText: { fontSize: 14, color: theme.colors.foreground },
  tabTextActive: { color: theme.colors.accent, fontWeight: theme.fontWeight.medium },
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
  statusCell: { width: 100 },
  statusCellWide: { width: 110 },
  nameCell: { flex: 1.4, gap: 2, justifyContent: "center", alignSelf: "stretch" },
  link: { fontSize: 14, color: theme.colors.accent },
  ruleName: { fontSize: 14, color: theme.colors.foreground },
  chipCell: { width: 100 },
  thresholdCell: { width: 120 },
  labelsCell: { flex: 1.4 },
  switchCell: { width: 64 },
  pills: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  pill: {
    fontSize: 12,
    color: theme.colors.foreground,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  secondLine: { fontSize: 12, color: theme.colors.foregroundMuted },
  detailActions: { flexDirection: "row", alignItems: "center", gap: theme.spacing[3] },
  ruleChips: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    flexWrap: "wrap",
  },
  code: { fontSize: 12, fontFamily: theme.fontFamily.mono, color: theme.colors.foreground },
}));
