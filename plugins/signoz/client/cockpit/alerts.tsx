import { useCallback, useMemo, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import type { SignozAlert, SignozAlertRule } from "@jagentdesk/protocol/signoz/rpc-schemas";
import {
  SegmentedControl,
  Switch,
  useHostRuntimeClient,
  useToast,
  type SegmentedControlOption,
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
  Picker,
  TableRow,
  ToneChip,
  type ChipTone,
} from "./ui";

type AlertsTab = "firing" | "rules" | "history";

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

/** Alerts (spec 43.3): firing alerts, the rules, and a rule's history. */
export function AlertsSection({ ctx, ruleId }: { ctx: CockpitContext; ruleId: string | null }) {
  return ruleId ? <RuleDetail ctx={ctx} ruleId={ruleId} /> : <AlertsHome ctx={ctx} />;
}

function AlertsHome({ ctx }: { ctx: CockpitContext }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<AlertsTab>("firing");
  const options = useMemo<SegmentedControlOption<AlertsTab>[]>(
    () => [
      {
        value: "firing",
        label: t("signozCockpit.alerts.firing"),
        testID: "signoz-alerts-tab-firing",
      },
      { value: "rules", label: t("signozCockpit.alerts.rules"), testID: "signoz-alerts-tab-rules" },
      {
        value: "history",
        label: t("signozCockpit.alerts.history"),
        testID: "signoz-alerts-tab-history",
      },
    ],
    [t],
  );
  return (
    <View style={styles.section} testID="signoz-alerts">
      <SegmentedControl
        options={options}
        value={tab}
        onValueChange={setTab}
        size="sm"
        testID="signoz-alerts-tabs"
      />
      {tab === "firing" ? <FiringList ctx={ctx} /> : null}
      {tab === "rules" ? <RuleList ctx={ctx} /> : null}
      {tab === "history" ? <HistoryPicker ctx={ctx} /> : null}
    </View>
  );
}

function FiringList({ ctx }: { ctx: CockpitContext }) {
  const { t } = useTranslation();
  const load = useSignoz(ctx.serverId, "signoz.alerts.list.request", {
    connectionId: ctx.connectionId,
  });
  const alerts = load.data?.alerts ?? [];
  return (
    <View>
      {load.error ? (
        <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
      ) : null}
      {load.loading ? <LoadingState /> : null}
      {load.data && alerts.length === 0 ? (
        <EmptyText text={t("signozCockpit.alerts.noneFiring")} testID="signoz-alerts-none-firing" />
      ) : null}
      {alerts.map((alert) => (
        <FiringRow key={alert.fingerprint} ctx={ctx} alert={alert} />
      ))}
    </View>
  );
}

function FiringRow({ ctx, alert }: { ctx: CockpitContext; alert: SignozAlert }) {
  const { t } = useTranslation();
  const { openAlertRule } = useCockpitActions(ctx.serverId);
  const open = useCallback(() => {
    if (alert.ruleId) openAlertRule(alert.ruleId);
  }, [alert.ruleId, openAlertRule]);
  const labels = Object.entries(alert.labels)
    .filter(([key]) => key !== "alertname" && key !== "severity" && key !== "ruleId")
    .map(([key, value]) => `${key}=${value}`)
    .join(" ");
  const subject = useMemo(
    () => ({
      kind: "alert" as const,
      name: alert.name,
      webUrl: alert.webUrl,
      summary: `${alert.severity} ${alert.state} since ${formatDateTime(alert.startsAt_ms)}${
        alert.summary ? ` — ${alert.summary}` : ""
      }${labels ? ` (${labels})` : ""}`,
    }),
    [alert, labels],
  );
  return (
    <TableRow
      onPress={alert.ruleId ? open : undefined}
      twoLine
      testID={`signoz-alert-${alert.fingerprint}`}
    >
      <View style={styles.alertMain}>
        <View style={styles.alertTitleRow}>
          <ToneChip label={alert.severity || "–"} tone={severityToneOf(alert.severity)} />
          <Text style={styles.name} numberOfLines={1}>
            {alert.name}
          </Text>
        </View>
        <Text style={styles.secondLine} numberOfLines={ctx.compact ? 2 : 1}>
          {t("signozCockpit.alerts.since", { time: formatDateTime(alert.startsAt_ms) })}
          {alert.summary ? ` · ${alert.summary}` : ""}
          {labels ? ` · ${labels}` : ""}
        </Text>
      </View>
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

function RuleList({ ctx }: { ctx: CockpitContext }) {
  const { t } = useTranslation();
  const load = useRules(ctx);
  const rules = load.data?.rules ?? [];
  return (
    <View>
      {load.error ? (
        <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
      ) : null}
      {load.loading ? <LoadingState /> : null}
      {load.data && rules.length === 0 ? (
        <EmptyText text={t("signozCockpit.alerts.noRules")} />
      ) : null}
      {rules.length > 0 && !ctx.compact ? (
        <ColumnHeader>
          <HeaderCell label={t("signozCockpit.alerts.columns.name")} flex={1} />
          <HeaderCell label={t("signozCockpit.alerts.columns.type")} width={140} />
          <HeaderCell label={t("signozCockpit.alerts.columns.severity")} width={100} />
          <HeaderCell label={t("signozCockpit.alerts.columns.state")} width={100} />
          {ctx.connection.canWrite ? (
            <HeaderCell label={t("signozCockpit.alerts.columns.enabled")} width={72} />
          ) : null}
        </ColumnHeader>
      ) : null}
      {rules.map((rule) => (
        <RuleRow key={rule.id} ctx={ctx} rule={rule} onChanged={load.reload} />
      ))}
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
  const state = rule.disabled ? t("signozCockpit.alerts.disabled") : rule.state;
  if (ctx.compact) {
    return (
      <TableRow
        onPress={open}
        twoLine
        testID={`signoz-rule-${rule.id}`}
        accessibilityLabel={rule.name}
      >
        <View style={styles.alertMain}>
          <Text style={styles.name} numberOfLines={1}>
            {rule.name}
          </Text>
          <Text style={styles.secondLine} numberOfLines={1}>
            {[rule.alertType, rule.severity, state].filter(Boolean).join(" · ")}
          </Text>
        </View>
        {ctx.connection.canWrite ? (
          <RuleSwitch ctx={ctx} rule={rule} onChanged={onChanged} />
        ) : null}
      </TableRow>
    );
  }
  return (
    <TableRow onPress={open} testID={`signoz-rule-${rule.id}`} accessibilityLabel={rule.name}>
      <Cell flex={1}>{rule.name}</Cell>
      <Cell width={140} muted>
        {rule.alertType}
      </Cell>
      <View style={styles.chipCell}>
        <ToneChip label={rule.severity || "–"} tone={severityToneOf(rule.severity)} />
      </View>
      <View style={styles.chipCell}>
        <ToneChip label={state} tone={rule.disabled ? "muted" : stateToneOf(rule.state)} />
      </View>
      {ctx.connection.canWrite ? (
        <View style={styles.switchCell}>
          <RuleSwitch ctx={ctx} rule={rule} onChanged={onChanged} />
        </View>
      ) : null}
    </TableRow>
  );
}

/** Enable/disable a rule. Rendered only when the connection's role can write (Editor/Admin). */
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

function HistoryPicker({ ctx }: { ctx: CockpitContext }) {
  const { t } = useTranslation();
  const rules = useRules(ctx);
  const [ruleName, setRuleName] = useState<string | null>(null);
  const rule =
    rules.data?.rules.find((entry) => entry.name === ruleName) ?? rules.data?.rules[0] ?? null;
  return (
    <View style={styles.section}>
      {rules.error ? (
        <ErrorState serverId={ctx.serverId} error={rules.error} onRetry={rules.reload} />
      ) : null}
      {rules.loading ? <LoadingState /> : null}
      {rules.data && rules.data.rules.length === 0 ? (
        <EmptyText text={t("signozCockpit.alerts.noRules")} />
      ) : null}
      {rule ? (
        <>
          <Picker
            label={t("signozCockpit.alerts.rule")}
            value={rule.name}
            options={(rules.data?.rules ?? []).map((entry) => entry.name)}
            onPick={setRuleName}
            testID="signoz-history-rule"
          />
          <HistoryList ctx={ctx} ruleId={rule.id} />
        </>
      ) : null}
    </View>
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
    <View testID="signoz-alert-history">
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
    </View>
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
  section: { gap: theme.spacing[4] },
  alertMain: { flex: 1, gap: 2 },
  alertTitleRow: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  name: {
    flexShrink: 1,
    fontSize: 14,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  secondLine: { fontSize: 12, color: theme.colors.foregroundMuted },
  chipCell: { width: 100 },
  switchCell: { width: 72 },
  detailActions: { flexDirection: "row", alignItems: "center", gap: theme.spacing[3] },
  ruleChips: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    flexWrap: "wrap",
  },
  code: { fontSize: 12, fontFamily: theme.fontFamily.mono, color: theme.colors.foreground },
}));
