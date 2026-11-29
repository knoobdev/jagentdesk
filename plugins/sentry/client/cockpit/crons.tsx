import { useCallback, useMemo, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import {
  inlineUnistylesStyle,
  type Theme,
} from "../../../../packages/app/src/plugins/builtin/host-api";
import { useWidth } from "./charts";
import type { CockpitContext } from "./context";
import {
  checkInTicks,
  crontabWords,
  formatAxisTime,
  formatDateTime,
  formatDuration,
  type AskSubject,
  type ResolvedRange,
} from "./model";
import { useCronCheckIns, useMonitors } from "./queries";
import { useCockpitActions, useCockpitView } from "./store";
import type { CheckIn, CheckInStatus, MonitorEnvironment, MonitorRow } from "./types";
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
  useAgo,
  useEntityActionsNode,
} from "./ui";

const TICK_PX = 10;
const AXIS_TICKS = 5;
const NAME_COL = 300;

function checkInColor(status: CheckInStatus): string {
  return STATUS_COLORS[status];
}

function envStatusColor(env: MonitorEnvironment): string {
  if (env.isMuted || env.status === "disabled") return STATUS_COLORS.disabled;
  if (env.status === "error") return STATUS_COLORS.error;
  if (env.status === "missed_checkin") return STATUS_COLORS.missed;
  if (env.status === "timeout") return STATUS_COLORS.timeout;
  if (env.status === "ok") return STATUS_COLORS.ok;
  return STATUS_COLORS.unknown;
}

/** "0 * * * *" → as written; "5 minute" → "Every 5 minutes". */
function useScheduleLabel(): (monitor: MonitorRow) => string {
  const { t } = useTranslation();
  return useCallback(
    (monitor: MonitorRow) => {
      if (!monitor.schedule) return "—";
      if (monitor.scheduleType === "interval") {
        const [count, unit] = monitor.schedule.split(" ");
        const known = ["minute", "hour", "day", "week", "month", "year"].includes(unit ?? "");
        return known
          ? t(`sentryCockpit.crons.every.${unit}`, { count: Number(count) || 1 })
          : monitor.schedule;
      }
      const words = crontabWords(monitor.schedule);
      if (words)
        return t(`sentryCockpit.crons.crontab.${words.key}`, { count: words.count, at: words.at });
      return monitor.timezone ? `${monitor.schedule} (${monitor.timezone})` : monitor.schedule;
    },
    [t],
  );
}

export function CronsSection({ ctx }: { ctx: CockpitContext }) {
  const view = useCockpitView(ctx.serverId);
  const load = useMonitors(ctx, "");
  if (view.monitorSlug) {
    if (load.loading) return <LoadingState />;
    const monitor = load.data?.find((entry) => entry.slug === view.monitorSlug);
    if (monitor) return <MonitorDetail ctx={ctx} monitor={monitor} />;
  }
  return <MonitorList ctx={ctx} load={load} />;
}

/** The time axis above the strips: Sentry's `GridLineTimeLabels`. */
function TimeAxis({ range }: { range: ResolvedRange }) {
  const [width, onLayout] = useWidth();
  const span = range.end_ms - range.start_ms;
  return (
    <View style={styles.axis} onLayout={onLayout}>
      {width > 0
        ? Array.from({ length: AXIS_TICKS }, (_, index) => {
            const fraction = index / (AXIS_TICKS - 1);
            const last = index === AXIS_TICKS - 1;
            return (
              <Text
                key={index}
                style={[
                  styles.axisLabel,
                  inlineUnistylesStyle(last ? { right: 0 } : { left: fraction * width }),
                ]}
              >
                {formatAxisTime(range.start_ms + fraction * span, span)}
              </Text>
            );
          })
        : null}
    </View>
  );
}

/** One environment's check-ins as Sentry's tick strip over the page window. */
export function CheckInStrip({
  checkIns,
  range,
  height = 14,
}: {
  checkIns: readonly CheckIn[];
  range: ResolvedRange;
  height?: number;
}) {
  const [width, onLayout] = useWidth();
  const ticks = useMemo(
    () =>
      width > 0 ? checkInTicks(checkIns, range, Math.max(1, Math.floor(width / TICK_PX))) : [],
    [checkIns, range, width],
  );
  const span = range.end_ms - range.start_ms;
  return (
    <View
      style={[styles.strip, inlineUnistylesStyle({ height })]}
      onLayout={onLayout}
      testID="sentry-checkin-strip"
    >
      {ticks.map((tick) => (
        <View
          key={tick.start_ms}
          style={[
            styles.tick,
            inlineUnistylesStyle({
              left: ((tick.start_ms - range.start_ms) / span) * width + 1,
              width: Math.max(4, ((tick.end_ms - tick.start_ms) / span) * width - 2),
              backgroundColor: checkInColor(tick.status),
            }),
          ]}
          accessibilityLabel={`${tick.status} ${formatDateTime(tick.start_ms, false)}`}
        />
      ))}
    </View>
  );
}

function MonitorList({ ctx, load }: { ctx: CockpitContext; load: ReturnType<typeof useMonitors> }) {
  const { t } = useTranslation();
  const { openMonitor } = useCockpitActions(ctx.serverId);
  const [filter, setFilter] = useState("");
  const needle = filter.trim().toLowerCase();
  const monitors = (load.data ?? []).filter(
    (monitor) =>
      !needle || monitor.name.toLowerCase().includes(needle) || monitor.slug.includes(needle),
  );
  const open = useCallback((monitor: MonitorRow) => openMonitor(monitor.slug), [openMonitor]);
  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.root} testID="sentry-crons">
      <SearchField
        value={filter}
        onChangeText={setFilter}
        placeholder={t("sentryCockpit.crons.searchPlaceholder")}
        compact={ctx.compact}
        testID="sentry-cron-search"
      />
      <TableFrame testID="sentry-cron-table">
        {ctx.compact ? null : (
          <View style={styles.listHead}>
            <Text style={[styles.headText, styles.nameCol]}>
              {t("sentryCockpit.crons.columns.monitor")}
            </Text>
            <Text style={[styles.headText, styles.envCol]}>
              {t("sentryCockpit.crons.columns.environment")}
            </Text>
            <View style={styles.timelineCol}>
              <TimeAxis range={ctx.range} />
            </View>
          </View>
        )}
        {load.loading ? <LoadingState /> : null}
        {load.error ? (
          <View style={styles.pad}>
            <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
          </View>
        ) : null}
        {!load.loading && !load.error && monitors.length === 0 ? (
          <EmptyText text={t("sentryCockpit.crons.empty")} />
        ) : null}
        {monitors.map((monitor) => (
          <MonitorRowView key={monitor.id} ctx={ctx} monitor={monitor} onOpen={open} />
        ))}
      </TableFrame>
      <Legend />
    </ScrollView>
  );
}

function Legend() {
  const { t } = useTranslation();
  const statuses: CheckInStatus[] = ["ok", "missed", "timeout", "error", "in_progress"];
  return (
    <View style={styles.legend}>
      {statuses.map((status) => (
        <StatusDot
          key={status}
          color={checkInColor(status)}
          label={t(`sentryCockpit.crons.status.${status}`)}
        />
      ))}
    </View>
  );
}

function MonitorRowView({
  ctx,
  monitor,
  onOpen,
}: {
  ctx: CockpitContext;
  monitor: MonitorRow;
  onOpen: (monitor: MonitorRow) => void;
}) {
  const { t } = useTranslation();
  const schedule = useScheduleLabel();
  const load = useCronCheckIns(ctx, monitor);
  const press = useCallback(() => onOpen(monitor), [monitor, onOpen]);
  const envs = monitor.environments.length > 0 ? monitor.environments : [];
  const byEnv = useMemo(() => {
    const map = new Map<string, CheckIn[]>();
    for (const checkIn of load.data ?? []) {
      const list = map.get(checkIn.environment) ?? [];
      list.push(checkIn);
      map.set(checkIn.environment, list);
    }
    return map;
  }, [load.data]);
  const name = (
    <View style={styles.nameBlock}>
      <View style={styles.nameLine}>
        <Text style={styles.monitorName} numberOfLines={1}>
          {monitor.name}
        </Text>
        {monitor.status === "disabled" ? <Tag label={t("sentryCockpit.crons.disabled")} /> : null}
        {monitor.isMuted ? <Tag label={t("sentryCockpit.crons.muted")} /> : null}
      </View>
      <View style={styles.nameLine}>
        {monitor.project ? <ProjectBadge slug={monitor.project.slug} size={12} /> : null}
        <Text style={styles.muted} numberOfLines={1}>
          {schedule(monitor)}
        </Text>
      </View>
    </View>
  );
  if (ctx.compact) {
    return (
      <TableRow onPress={press} twoLine testID={`sentry-monitor-${monitor.slug}`}>
        <View style={styles.phoneCell}>
          {name}
          {envs.map((env) => (
            <View key={env.name} style={styles.phoneEnv}>
              <StatusDot color={envStatusColor(env)} label={env.name} />
              <CheckInStrip checkIns={byEnv.get(env.name) ?? []} range={ctx.range} height={10} />
            </View>
          ))}
        </View>
      </TableRow>
    );
  }
  return (
    <TableRow onPress={press} style={styles.monitorRow} testID={`sentry-monitor-${monitor.slug}`}>
      <View style={styles.nameCol}>{name}</View>
      <View style={styles.envAndStrips}>
        {envs.length === 0 ? (
          <Text style={styles.muted}>{t("sentryCockpit.crons.noCheckIns")}</Text>
        ) : null}
        {envs.map((env) => (
          <View key={env.name} style={styles.envLine}>
            <View style={styles.envCol}>
              <StatusDot
                color={envStatusColor(env)}
                label={env.name}
                testID={`sentry-monitor-env-${env.status}`}
              />
            </View>
            <View style={styles.timelineCol}>
              <CheckInStrip checkIns={byEnv.get(env.name) ?? []} range={ctx.range} />
            </View>
          </View>
        ))}
      </View>
    </TableRow>
  );
}

function MonitorDetail({ ctx, monitor }: { ctx: CockpitContext; monitor: MonitorRow }) {
  const { t } = useTranslation();
  const ago = useAgo();
  const schedule = useScheduleLabel();
  const { openMonitor } = useCockpitActions(ctx.serverId);
  const load = useCronCheckIns(ctx, monitor);
  const back = useCallback(() => openMonitor(null), [openMonitor]);
  const subject = useMemo<AskSubject>(
    () => ({ kind: "monitor", slug: monitor.slug, name: monitor.name, url: monitor.webUrl }),
    [monitor.name, monitor.slug, monitor.webUrl],
  );
  const actions = useEntityActionsNode({
    serverId: ctx.serverId,
    webUrl: monitor.webUrl,
    subject,
    connectionName: ctx.connection.name,
    organization: ctx.organization,
    compact: ctx.compact,
  });
  const checkIns = load.data ?? [];
  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.root}
      testID="sentry-monitor-detail"
    >
      <BackLink label={t("sentryCockpit.sections.crons")} onPress={back} />
      <View style={styles.detailHead}>
        <View style={styles.detailTitleBlock}>
          <Text style={styles.detailTitle} numberOfLines={2}>
            {monitor.name}
          </Text>
          <View style={styles.nameLine}>
            {monitor.project ? <ProjectBadge slug={monitor.project.slug} size={14} /> : null}
            <Text style={styles.muted}>{monitor.slug}</Text>
          </View>
        </View>
        {actions}
      </View>
      <View style={styles.facts}>
        <Fact label={t("sentryCockpit.crons.fields.schedule")} value={schedule(monitor)} />
        <Fact
          label={t("sentryCockpit.crons.fields.margin")}
          value={
            monitor.checkinMargin_min === null
              ? "—"
              : t("sentryCockpit.crons.minutes", { count: monitor.checkinMargin_min })
          }
        />
        <Fact
          label={t("sentryCockpit.crons.fields.maxRuntime")}
          value={
            monitor.maxRuntime_min === null
              ? "—"
              : t("sentryCockpit.crons.minutes", { count: monitor.maxRuntime_min })
          }
        />
        <Fact
          label={t("sentryCockpit.crons.fields.next")}
          value={formatDateTime(monitor.environments[0]?.nextCheckIn_ms ?? null)}
        />
      </View>
      <View style={styles.panel}>
        {ctx.compact ? null : (
          <View style={styles.envLine}>
            <View style={styles.envCol} />
            <View style={styles.timelineCol}>
              <TimeAxis range={ctx.range} />
            </View>
          </View>
        )}
        {monitor.environments.map((env) => (
          <View key={env.name} style={styles.envLine}>
            <View style={styles.envCol}>
              <StatusDot color={envStatusColor(env)} label={env.name} />
            </View>
            <View style={styles.timelineCol}>
              <CheckInStrip
                checkIns={checkIns.filter((checkIn) => checkIn.environment === env.name)}
                range={ctx.range}
                height={18}
              />
            </View>
          </View>
        ))}
      </View>
      <Text style={styles.sectionTitle}>{t("sentryCockpit.crons.recent")}</Text>
      <TableFrame testID="sentry-checkin-table">
        {ctx.compact ? null : (
          <ColumnHeader>
            <HeaderCell label={t("sentryCockpit.crons.columns.status")} width={130} />
            <HeaderCell label={t("sentryCockpit.crons.columns.started")} flex={1} />
            <HeaderCell
              label={t("sentryCockpit.crons.columns.duration")}
              width={110}
              align="right"
            />
            <HeaderCell label={t("sentryCockpit.crons.columns.environment")} width={140} />
          </ColumnHeader>
        )}
        {load.loading ? <LoadingState /> : null}
        {load.error ? (
          <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
        ) : null}
        {!load.loading && !load.error && checkIns.length === 0 ? (
          <EmptyText text={t("sentryCockpit.crons.noCheckIns")} />
        ) : null}
        {checkIns.slice(0, 50).map((checkIn) => (
          <TableRow key={checkIn.id}>
            <View style={styles.statusCol}>
              <StatusDot
                color={checkInColor(checkIn.status)}
                label={t(`sentryCockpit.crons.status.${checkIn.status}`)}
              />
            </View>
            <Cell flex={1}>
              {ctx.compact ? ago(checkIn.dateCreated_ms) : formatDateTime(checkIn.dateCreated_ms)}
            </Cell>
            <Cell width={110} align="right" muted>
              {formatDuration(checkIn.duration_ms)}
            </Cell>
            {ctx.compact ? null : (
              <Cell width={140} muted>
                {checkIn.environment}
              </Cell>
            )}
          </TableRow>
        ))}
      </TableFrame>
    </ScrollView>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.fact}>
      <Text style={styles.factLabel}>{label}</Text>
      <Text style={styles.factValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  scroll: { flex: 1 },
  root: { gap: theme.spacing[3], paddingBottom: theme.spacing[8] },
  pad: { padding: theme.spacing[3] },
  listHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    minHeight: 38,
    paddingHorizontal: theme.spacing[4],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    backgroundColor: theme.colors.surface2,
  },
  headText: {
    fontSize: 12,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foregroundMuted,
  },
  nameCol: { width: NAME_COL },
  envCol: { width: 140 },
  timelineCol: { flex: 1, minWidth: 0 },
  envAndStrips: { flex: 1, gap: 6, paddingVertical: 4 },
  envLine: { flexDirection: "row", alignItems: "center", gap: theme.spacing[3], minHeight: 22 },
  monitorRow: { minHeight: 60, alignItems: "flex-start", paddingVertical: theme.spacing[2] },
  nameBlock: { gap: 3, minWidth: 0 },
  nameLine: { flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 },
  monitorName: {
    fontSize: 14,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
    flexShrink: 1,
  },
  muted: { fontSize: 12, color: theme.colors.foregroundMuted },
  axis: { height: 16 },
  axisLabel: {
    position: "absolute",
    top: 0,
    fontSize: 11,
    color: theme.colors.foregroundMuted,
    fontVariant: ["tabular-nums"],
  },
  strip: { borderRadius: 2, backgroundColor: theme.colors.surface2 },
  tick: { position: "absolute", top: 0, bottom: 0, borderRadius: 2 },
  legend: { flexDirection: "row", gap: theme.spacing[4], flexWrap: "wrap" },
  phoneCell: { flex: 1, minWidth: 0, gap: 6 },
  phoneEnv: { gap: 4 },
  statusCol: { width: 130 },
  detailHead: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: theme.spacing[3],
    flexWrap: "wrap",
  },
  detailTitleBlock: { flex: 1, minWidth: 200, gap: 4 },
  detailTitle: {
    fontSize: 20,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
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
  fact: { minWidth: 150, flexGrow: 1, flexBasis: 150, gap: 2 },
  factLabel: {
    fontSize: 12,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foregroundMuted,
  },
  factValue: { fontSize: 13, color: theme.colors.foreground },
  panel: {
    padding: theme.spacing[3],
    gap: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 10,
    backgroundColor: theme.colors.surface1,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
    marginTop: theme.spacing[2],
  },
}));
