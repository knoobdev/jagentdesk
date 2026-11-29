import { useCallback, useMemo, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import type { Theme } from "../../../../packages/app/src/plugins/builtin/host-api";
import type { CockpitContext } from "./context";
import { formatCount, formatDateTime, type AskSubject } from "./model";
import { useAlertHistory, useAlertRules, useIncidents } from "./queries";
import { useCockpitActions, useCockpitView } from "./store";
import type { AlertHistoryEntry, AlertIncident, AlertRuleRow, AlertState } from "./types";
import {
  BackLink,
  Cell,
  ColumnHeader,
  EmptyText,
  ErrorState,
  HeaderCell,
  LoadingState,
  ProjectBadge,
  STATUS_COLORS,
  SearchField,
  StatusDot,
  TableFrame,
  TableRow,
  Tag,
  UnderlineTabs,
  useAgo,
  useEntityActionsNode,
  type TabItem,
} from "./ui";

type AlertsTab = "monitor" | "alert";

function stateColor(state: AlertState): string {
  if (state === "triggered") return STATUS_COLORS.critical;
  if (state === "ok") return STATUS_COLORS.ok;
  return STATUS_COLORS.disabled;
}

export function AlertsSection({ ctx }: { ctx: CockpitContext }) {
  const view = useCockpitView(ctx.serverId);
  const load = useAlertRules(ctx);
  if (view.alertRuleId) {
    const rule = [...(load.data?.monitors ?? []), ...(load.data?.alerts ?? [])].find(
      (entry) => entry.id === view.alertRuleId,
    );
    if (load.loading) return <LoadingState />;
    if (rule) return <AlertDetail ctx={ctx} rule={rule} />;
  }
  return <AlertList ctx={ctx} load={load} />;
}

function AlertList({ ctx, load }: { ctx: CockpitContext; load: ReturnType<typeof useAlertRules> }) {
  const { t } = useTranslation();
  const { openAlertRule } = useCockpitActions(ctx.serverId);
  const [tab, setTab] = useState<AlertsTab>("monitor");
  const [filter, setFilter] = useState("");
  const monitors = load.data?.monitors ?? [];
  const alerts = load.data?.alerts ?? [];
  const tabs = useMemo<TabItem<AlertsTab>[]>(
    () => [
      {
        key: "monitor",
        label: t("sentryCockpit.alerts.tabs.monitors"),
        count: load.data ? String(monitors.length) : null,
      },
      {
        key: "alert",
        label: t("sentryCockpit.alerts.tabs.alerts"),
        count: load.data ? String(alerts.length) : null,
      },
    ],
    [alerts.length, load.data, monitors.length, t],
  );
  const needle = filter.trim().toLowerCase();
  const rows = (tab === "monitor" ? monitors : alerts)
    .filter((rule) => !needle || rule.name.toLowerCase().includes(needle))
    .sort(
      (a, b) =>
        Number(b.state === "triggered") - Number(a.state === "triggered") ||
        a.name.localeCompare(b.name),
    );
  const open = useCallback((rule: AlertRuleRow) => openAlertRule(rule.id), [openAlertRule]);
  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.root} testID="sentry-alerts">
      <UnderlineTabs items={tabs} value={tab} onChange={setTab} testPrefix="sentry-alerts-tab" />
      <SearchField
        value={filter}
        onChangeText={setFilter}
        placeholder={t("sentryCockpit.alerts.searchPlaceholder")}
        compact={ctx.compact}
        testID="sentry-alert-search"
      />
      <TableFrame testID="sentry-alert-table">
        {ctx.compact ? null : <RuleColumns tab={tab} />}
        {load.loading ? <LoadingState /> : null}
        {load.error ? (
          <View style={styles.pad}>
            <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
          </View>
        ) : null}
        {!load.loading && !load.error && rows.length === 0 ? (
          <EmptyText
            text={
              tab === "monitor"
                ? t("sentryCockpit.alerts.noMonitors")
                : t("sentryCockpit.alerts.noAlerts")
            }
          />
        ) : null}
        {rows.map((rule) => (
          <RuleRow
            key={`${rule.kind}-${rule.id}`}
            rule={rule}
            compact={ctx.compact}
            onOpen={open}
          />
        ))}
      </TableFrame>
    </ScrollView>
  );
}

function RuleColumns({ tab }: { tab: AlertsTab }) {
  const { t } = useTranslation();
  if (tab === "monitor") {
    return (
      <ColumnHeader>
            <HeaderCell label={t("sentryCockpit.alerts.columns.name")} flex={2} />
            <HeaderCell label={t("sentryCockpit.alerts.columns.type")} width={150} />
            <HeaderCell label={t("sentryCockpit.alerts.columns.lastIssue")} flex={1} />
            <HeaderCell label={t("sentryCockpit.alerts.columns.alerts")} width={80} align="right" />
          </ColumnHeader>);
  }
  return (
    <ColumnHeader>
            <HeaderCell label={t("sentryCockpit.alerts.columns.name")} flex={2} />
            <HeaderCell label={t("sentryCockpit.alerts.columns.lastTriggered")} width={130} />
            <HeaderCell label={t("sentryCockpit.alerts.columns.action")} flex={1} />
            <HeaderCell
              label={t("sentryCockpit.alerts.columns.monitors")}
              width={90}
              align="right"
            />
          </ColumnHeader>);
}

function typeKey(type: string | null): string {
  switch (type) {
    case "metric_issue":
    case "uptime_domain_failure":
    case "monitor_check_in_failure":
    case "error":
      return `sentryCockpit.alerts.types.${type}`;
    default:
      return "sentryCockpit.alerts.types.other";
  }
}

function RuleRow({
  rule,
  compact,
  onOpen,
}: {
  rule: AlertRuleRow;
  compact: boolean;
  onOpen: (rule: AlertRuleRow) => void;
}) {
  const { t } = useTranslation();
  const ago = useAgo();
  const press = useCallback(() => onOpen(rule), [onOpen, rule]);
  const status = (
    <StatusDot
      color={stateColor(rule.state)}
      label={rule.name}
      testID={`sentry-alert-state-${rule.state}`}
    />
  );
  if (compact) {
    return (
      <TableRow onPress={press} twoLine testID={`sentry-alert-${rule.id}`}>
        <View style={styles.phoneCell}>
          {status}
          <Text style={styles.muted} numberOfLines={1}>
            {[
              t(`sentryCockpit.alerts.state.${rule.state}`),
              rule.group === "monitor" ? t(typeKey(rule.type)) : rule.summary,
              rule.lastTriggered_ms ? ago(rule.lastTriggered_ms) : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        </View>
      </TableRow>
    );
  }
  return (
    <TableRow onPress={press} style={styles.ruleRow} testID={`sentry-alert-${rule.id}`}>
      <View style={styles.colName}>
        {status}
        <View style={styles.projects}>
          {rule.projects.slice(0, 3).map((project) => (
            <ProjectBadge key={project} slug={project} size={12} />
          ))}
          {!rule.enabled ? <Tag label={t("sentryCockpit.alerts.state.disabled")} /> : null}
        </View>
      </View>
      {rule.group === "monitor" ? (
        <>
          <Cell width={150} muted>
            {t(typeKey(rule.type))}
          </Cell>
          <View style={styles.colIssue}>
            {rule.openIssue ? (
              <>
                <Text style={styles.issueTitle} numberOfLines={1}>
                  {rule.openIssue.title}
                </Text>
                <Text style={styles.muted} numberOfLines={1}>
                  {[
                    rule.openIssue.shortId,
                    rule.openIssue.lastSeen_ms ? ago(rule.openIssue.lastSeen_ms) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
              </>
            ) : (
              <Text style={styles.muted}>—</Text>
            )}
          </View>
          <Cell width={80} align="right">
            {rule.linkedCount}
          </Cell>
        </>
      ) : (
        <>
          <Cell width={130} muted>
            {rule.lastTriggered_ms ? ago(rule.lastTriggered_ms) : "—"}
          </Cell>
          <Cell flex={1} muted>
            {rule.summary || "—"}
          </Cell>
          <Cell width={90} align="right">
            {rule.linkedCount}
          </Cell>
        </>
      )}
    </TableRow>
  );
}

function AlertDetail({ ctx, rule }: { ctx: CockpitContext; rule: AlertRuleRow }) {
  const { t } = useTranslation();
  const { openAlertRule, openIssue } = useCockpitActions(ctx.serverId);
  const back = useCallback(() => openAlertRule(null), [openAlertRule]);
  const subject = useMemo<AskSubject>(
    () => ({ kind: "alert", name: rule.name, status: rule.state, url: rule.webUrl }),
    [rule.name, rule.state, rule.webUrl],
  );
  const actions = useEntityActionsNode({
    serverId: ctx.serverId,
    webUrl: rule.webUrl,
    subject,
    connectionName: ctx.connection.name,
    organization: ctx.organization,
    compact: ctx.compact,
  });
  const openEntry = useCallback(
    (issueId: string) => openIssue({ issueId, eventId: null }),
    [openIssue],
  );
  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.root}
      testID="sentry-alert-detail"
    >
      <BackLink label={t("sentryCockpit.sections.alerts")} onPress={back} />
      <View style={styles.detailHead}>
        <View style={styles.detailTitleBlock}>
          <Text style={styles.detailTitle} numberOfLines={2}>
            {rule.name}
          </Text>
          <View style={styles.badges}>
            <StatusDot
              color={stateColor(rule.state)}
              label={t(`sentryCockpit.alerts.state.${rule.state}`)}
            />
            {rule.group === "monitor" ? <Tag label={t(typeKey(rule.type))} /> : null}
            {rule.projects.map((project) => (
              <ProjectBadge key={project} slug={project} size={14} />
            ))}
            {rule.environment ? <Tag label={rule.environment} /> : null}
          </View>
        </View>
        {actions}
      </View>
      <View style={styles.facts}>
        <Fact label={t("sentryCockpit.alerts.fields.summary")} value={rule.summary || "—"} />
        <Fact label={t("sentryCockpit.alerts.fields.owner")} value={rule.owner ?? "—"} />
        <Fact
          label={t("sentryCockpit.alerts.fields.created")}
          value={formatDateTime(rule.dateCreated_ms)}
        />
        <Fact
          label={t("sentryCockpit.alerts.columns.lastTriggered")}
          value={formatDateTime(rule.lastTriggered_ms)}
        />
      </View>
      {rule.group === "monitor" ? (
        <IncidentsTable ctx={ctx} monitorId={rule.id} onOpenIssue={openEntry} />
      ) : (
        <HistoryTable ctx={ctx} rule={rule} onOpenIssue={openEntry} />
      )}
    </ScrollView>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.fact}>
      <Text style={styles.factLabel}>{label}</Text>
      <Text style={styles.factValue} selectable>
        {value}
      </Text>
    </View>
  );
}

function HistoryTable({
  ctx,
  rule,
  onOpenIssue,
}: {
  ctx: CockpitContext;
  rule: AlertRuleRow;
  onOpenIssue: (issueId: string) => void;
}) {
  const { t } = useTranslation();
  const load = useAlertHistory(ctx, rule.id, rule.kind);
  const rows = load.data ?? [];
  return (
    <>
      <Text style={styles.sectionTitle}>{t("sentryCockpit.alerts.history")}</Text>
      <TableFrame testID="sentry-alert-history">
        {ctx.compact ? null : (
          <ColumnHeader>
            <HeaderCell label={t("sentryCockpit.alerts.columns.issue")} flex={1} />
            <HeaderCell
              label={t("sentryCockpit.alerts.columns.alertsFired")}
              width={110}
              align="right"
            />
            <HeaderCell
              label={t("sentryCockpit.alerts.columns.lastTriggered")}
              width={130}
              align="right"
            />
          </ColumnHeader>
        )}
        {load.loading ? <LoadingState /> : null}
        {load.error ? (
          <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
        ) : null}
        {!load.loading && !load.error && rows.length === 0 ? (
          <EmptyText text={t("sentryCockpit.alerts.noHistory")} />
        ) : null}
        {rows.map((entry) => (
          <HistoryRow key={entry.issueId} entry={entry} onOpen={onOpenIssue} />
        ))}
      </TableFrame>
    </>
  );
}

function HistoryRow({
  entry,
  onOpen,
}: {
  entry: AlertHistoryEntry;
  onOpen: (issueId: string) => void;
}) {
  const ago = useAgo();
  const press = useCallback(() => onOpen(entry.issueId), [entry.issueId, onOpen]);
  return (
    <TableRow onPress={press} testID={`sentry-alert-history-${entry.issueId}`}>
      <View style={styles.colIssue}>
        <Text style={styles.issueTitle} numberOfLines={1}>
          {entry.title}
        </Text>
        {entry.shortId ? <Text style={styles.muted}>{entry.shortId}</Text> : null}
      </View>
      <Cell width={110} align="right">
        {formatCount(entry.count)}
      </Cell>
      <Cell width={130} align="right" muted>
        {ago(entry.lastTriggered_ms)}
      </Cell>
    </TableRow>
  );
}

function IncidentsTable({
  ctx,
  monitorId,
  onOpenIssue,
}: {
  ctx: CockpitContext;
  monitorId: string;
  onOpenIssue: (issueId: string) => void;
}) {
  const { t } = useTranslation();
  const load = useIncidents(ctx, monitorId);
  const rows = load.data ?? [];
  return (
    <>
      <Text style={styles.sectionTitle}>{t("sentryCockpit.alerts.openPeriods")}</Text>
      <TableFrame testID="sentry-alert-incidents">
        {ctx.compact ? null : (
          <ColumnHeader>
            <HeaderCell label={t("sentryCockpit.alerts.columns.status")} width={110} />
            <HeaderCell label={t("sentryCockpit.alerts.columns.issue")} flex={1} />
            <HeaderCell label={t("sentryCockpit.alerts.columns.started")} width={190} />
            <HeaderCell label={t("sentryCockpit.alerts.columns.ended")} width={190} />
          </ColumnHeader>
        )}
        {load.loading ? <LoadingState /> : null}
        {load.error ? (
          <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
        ) : null}
        {!load.loading && !load.error && rows.length === 0 ? (
          <EmptyText text={t("sentryCockpit.alerts.noIncidents")} />
        ) : null}
        {rows.map((incident) => (
          <IncidentRow key={incident.id} incident={incident} onOpen={onOpenIssue} />
        ))}
      </TableFrame>
    </>
  );
}

function IncidentRow({
  incident,
  onOpen,
}: {
  incident: AlertIncident;
  onOpen: (issueId: string) => void;
}) {
  const { t } = useTranslation();
  const press = useCallback(() => {
    if (incident.issueId) onOpen(incident.issueId);
  }, [incident.issueId, onOpen]);
  const open =
    incident.status === "open" || incident.status === "critical" || incident.status === "warning";
  return (
    <TableRow
      onPress={incident.issueId ? press : undefined}
      testID={`sentry-incident-${incident.id}`}
    >
      <View style={styles.colStatus}>
        <StatusDot
          color={open ? STATUS_COLORS.critical : STATUS_COLORS.ok}
          label={
            open
              ? t("sentryCockpit.alerts.state.triggered")
              : t("sentryCockpit.alerts.state.resolved")
          }
        />
      </View>
      <Cell flex={1}>{incident.title}</Cell>
      <Cell width={190} muted>
        {formatDateTime(incident.start_ms)}
      </Cell>
      <Cell width={190} muted>
        {incident.end_ms ? formatDateTime(incident.end_ms) : "—"}
      </Cell>
    </TableRow>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  scroll: { flex: 1 },
  root: { gap: theme.spacing[3], paddingBottom: theme.spacing[8] },
  pad: { padding: theme.spacing[3] },
  phoneCell: { flex: 1, minWidth: 0, gap: 4 },
  ruleRow: { minHeight: 56 },
  colName: { flex: 2, minWidth: 0, gap: 4 },
  projects: { flexDirection: "row", gap: 8, alignItems: "center" },
  colIssue: { flex: 1, minWidth: 0, gap: 2 },
  colStatus: { width: 110 },
  issueTitle: { fontSize: 13, color: theme.colors.foreground },
  muted: { fontSize: 12, color: theme.colors.foregroundMuted },
  detailHead: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: theme.spacing[3],
    flexWrap: "wrap",
  },
  detailTitleBlock: { flex: 1, minWidth: 200, gap: 6 },
  detailTitle: {
    fontSize: 20,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  badges: { flexDirection: "row", gap: theme.spacing[3], alignItems: "center", flexWrap: "wrap" },
  facts: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing[4],
    padding: theme.spacing[3],
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 10,
    backgroundColor: theme.colors.surface1,
  },
  fact: { minWidth: 180, flexGrow: 1, flexBasis: 180, gap: 2 },
  factLabel: {
    fontSize: 12,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foregroundMuted,
  },
  factValue: { fontSize: 13, color: theme.colors.foreground },
  sectionTitle: {
    fontSize: 15,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
    marginTop: theme.spacing[2],
  },
}));
