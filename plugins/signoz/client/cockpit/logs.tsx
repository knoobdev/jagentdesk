import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { Pause, Play, Radio } from "lucide-react-native";
import type { SignozLogRow } from "@jagentdesk/protocol/signoz/rpc-schemas";
import {
  Button,
  useHostRuntimeClient,
  type Theme,
} from "../../../../packages/app/src/plugins/builtin/host-api";
import type { CockpitContext } from "./context";
import { SignozRequestError, useSignoz } from "./data";
import { formatClock, formatDateTime, mergeTailBatch, severityTone } from "./model";
import { patchView, useCockpitActions, useCockpitView } from "./store";
import {
  EmptyText,
  EntityActions,
  ErrorState,
  KeyValueList,
  LoadingState,
  SearchField,
  ToneChip,
  sortedEntries,
} from "./ui";

const PAGE = 100;
const TAIL_CAP = 1000;

/** Logs (spec 43.3): filter search over the window, or a live tail of new lines. */
export function LogsSection({ ctx }: { ctx: CockpitContext }) {
  const { t } = useTranslation();
  const view = useCockpitView(ctx.serverId);
  const [filterDraft, setFilterDraft] = useState(view.logsFilter ?? "");
  const [filter, setFilter] = useState(view.logsFilter ?? "");
  const [live, setLive] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);

  // A trace or exception opens Logs with its filter; take it once, then the field owns it.
  useEffect(() => {
    if (view.logsFilter === null) return;
    setFilterDraft(view.logsFilter);
    setFilter(view.logsFilter);
    setLive(false);
    patchView(ctx.serverId, { logsFilter: null });
  }, [ctx.serverId, view.logsFilter]);

  const apply = useCallback(() => setFilter(filterDraft.trim()), [filterDraft]);
  const toggleLive = useCallback(() => setLive((value) => !value), []);
  const toggleRow = useCallback(
    (id: string) => setExpanded((value) => (value === id ? null : id)),
    [],
  );

  return (
    <View style={styles.section} testID="signoz-logs">
      <View style={styles.toolbar}>
        <SearchField
          value={filterDraft}
          onChangeText={setFilterDraft}
          onSubmit={apply}
          placeholder={t("signozCockpit.logs.filterPlaceholder")}
          compact={ctx.compact}
          mono
          testID="signoz-logs-filter"
        />
        <Button
          size="sm"
          variant={live ? "default" : "secondary"}
          leftIcon={Radio}
          onPress={toggleLive}
          testID="signoz-logs-live"
        >
          {live ? t("signozCockpit.logs.stopTail") : t("signozCockpit.logs.liveTail")}
        </Button>
      </View>
      {live ? (
        <LiveTail ctx={ctx} filter={filter} expanded={expanded} onToggle={toggleRow} />
      ) : (
        <LogSearch ctx={ctx} filter={filter} expanded={expanded} onToggle={toggleRow} />
      )}
    </View>
  );
}

function LogSearch({
  ctx,
  filter,
  expanded,
  onToggle,
}: {
  ctx: CockpitContext;
  filter: string;
  expanded: string | null;
  onToggle: (id: string) => void;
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
  });
  useEffect(() => {
    setOffset(0);
    setEarlier([]);
  }, [ctx.connectionId, ctx.range, filter]);
  const rows = useMemo(() => {
    const page = load.data?.logs ?? [];
    if (offset === 0) return page;
    const seen = new Set(earlier.map((row) => row.id));
    return [...earlier, ...page.filter((row) => !seen.has(row.id))];
  }, [earlier, load.data, offset]);
  const more = useCallback(() => {
    const next = load.data?.nextOffset;
    if (next === null || next === undefined) return;
    setEarlier(rows);
    setOffset(next);
  }, [load.data, rows]);

  return (
    <View>
      {load.error ? (
        <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
      ) : null}
      {load.loading && rows.length === 0 ? <LoadingState /> : null}
      {!load.loading && !load.error && rows.length === 0 ? (
        <EmptyText text={t("signozCockpit.logs.empty")} testID="signoz-logs-empty" />
      ) : null}
      {rows.map((row) => (
        <LogRowView
          key={row.id}
          row={row}
          compact={ctx.compact}
          expanded={expanded === row.id}
          onToggle={onToggle}
          ctx={ctx}
        />
      ))}
      {load.data?.nextOffset !== null && load.data?.nextOffset !== undefined ? (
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
      ) : null}
    </View>
  );
}

/**
 * Live tail: one daemon subscription per filter; batches arrive oldest first every 2 s. Pausing
 * keeps the subscription and holds new lines until Resume, so nothing scrolls under the reader.
 */
function LiveTail({
  ctx,
  filter,
  expanded,
  onToggle,
}: {
  ctx: CockpitContext;
  filter: string;
  expanded: string | null;
  onToggle: (id: string) => void;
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

  return (
    <View testID="signoz-logs-tail">
      <View style={styles.tailBar}>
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
      {rows.map((row) => (
        <LogRowView
          key={row.id}
          row={row}
          compact={ctx.compact}
          expanded={expanded === row.id}
          onToggle={onToggle}
          ctx={ctx}
        />
      ))}
    </View>
  );
}

/** One log line: time, severity chip, service, one-line body; expands into its detail. */
export function LogRowView({
  row,
  compact,
  expanded = false,
  onToggle,
  ctx,
}: {
  row: SignozLogRow;
  compact: boolean;
  expanded?: boolean;
  onToggle?: (id: string) => void;
  ctx?: CockpitContext;
}) {
  const toggle = useCallback(() => onToggle?.(row.id), [onToggle, row.id]);
  const tone = severityTone(row.severity, row.severityNumber);
  const line = (
    <View style={compact ? styles.logRowCompact : styles.logRow}>
      <View style={styles.logMeta}>
        <Text style={styles.logTime}>{formatClock(row.timestamp_ms)}</Text>
        <ToneChip label={row.severity || "–"} tone={tone} />
        {row.service ? (
          <Text style={styles.logService} numberOfLines={1}>
            {row.service}
          </Text>
        ) : null}
      </View>
      <Text style={styles.logBody} numberOfLines={expanded ? undefined : 1} selectable={expanded}>
        {row.body}
      </Text>
    </View>
  );
  return (
    <View style={styles.logItem} testID={`signoz-log-${row.id}`}>
      {onToggle ? (
        <Pressable
          onPress={toggle}
          accessibilityRole="button"
          accessibilityLabel={row.body.slice(0, 80)}
        >
          {line}
        </Pressable>
      ) : (
        line
      )}
      {expanded && ctx ? <LogDetail ctx={ctx} row={row} /> : null}
    </View>
  );
}

function LogDetail({ ctx, row }: { ctx: CockpitContext; row: SignozLogRow }) {
  const { t } = useTranslation();
  const { openTrace } = useCockpitActions(ctx.serverId);
  const openLinked = useCallback(() => openTrace(row.traceId), [openTrace, row.traceId]);
  const subject = useMemo(
    () => ({
      kind: "log" as const,
      id: row.id,
      traceId: row.traceId,
      webUrl: null,
      summary: `${formatDateTime(row.timestamp_ms)} ${row.severity} ${row.service}: ${row.body.slice(0, 400)}`,
    }),
    [row],
  );
  return (
    <View style={styles.logDetail} testID="signoz-log-detail">
      <View style={styles.logDetailActions}>
        {row.traceId ? (
          <Button size="sm" variant="secondary" onPress={openLinked} testID="signoz-log-open-trace">
            {t("signozCockpit.logs.openTrace")}
          </Button>
        ) : null}
        <EntityActions
          serverId={ctx.serverId}
          webUrl={null}
          subject={subject}
          connectionName={ctx.connection.name}
          rangeLabel={ctx.rangeLabel}
          compact={ctx.compact}
        />
      </View>
      <KeyValueList
        entries={[
          [t("signozCockpit.logs.time"), formatDateTime(row.timestamp_ms)],
          ...(row.traceId
            ? ([[t("signozCockpit.logs.traceId"), row.traceId]] as [string, string][])
            : []),
          ...(row.spanId
            ? ([[t("signozCockpit.logs.spanId"), row.spanId]] as [string, string][])
            : []),
        ]}
        emptyText=""
      />
      <Text style={styles.heading}>{t("signozCockpit.logs.attributes")}</Text>
      <KeyValueList
        entries={sortedEntries(row.attributes)}
        emptyText={t("signozCockpit.traces.span.none")}
      />
      <Text style={styles.heading}>{t("signozCockpit.logs.resources")}</Text>
      <KeyValueList
        entries={sortedEntries(row.resources)}
        emptyText={t("signozCockpit.traces.span.none")}
      />
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  section: { gap: theme.spacing[4] },
  toolbar: { flexDirection: "row", alignItems: "center", gap: theme.spacing[3], flexWrap: "wrap" },
  more: { alignItems: "center", paddingVertical: theme.spacing[3] },
  tailBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingBottom: theme.spacing[2],
  },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: theme.colors.statusSuccess },
  liveDotPaused: { backgroundColor: theme.colors.statusWarning },
  tailText: { flex: 1, fontSize: 13, color: theme.colors.foregroundMuted },
  logItem: { borderBottomWidth: 1, borderBottomColor: theme.colors.border },
  logRow: { flexDirection: "row", alignItems: "center", gap: theme.spacing[3], minHeight: 44 },
  logRowCompact: { gap: 4, paddingVertical: theme.spacing[2], minHeight: 56 },
  logMeta: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  logTime: {
    width: 64,
    fontSize: 13,
    color: theme.colors.foregroundMuted,
    fontVariant: ["tabular-nums"],
  },
  logService: { maxWidth: 140, fontSize: 13, color: theme.colors.foregroundMuted },
  logBody: {
    flex: 1,
    fontSize: 13,
    color: theme.colors.foreground,
    fontFamily: theme.fontFamily.mono,
  },
  logDetail: { paddingBottom: theme.spacing[3], gap: theme.spacing[2] },
  logDetailActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    flexWrap: "wrap",
  },
  heading: {
    fontSize: 12,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foregroundMuted,
    marginTop: theme.spacing[2],
  },
}));
