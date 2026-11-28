import { useCallback, useMemo, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import type { SignozExceptionGroup } from "@jagentdesk/protocol/signoz/rpc-schemas";
import { Button, type Theme } from "../../../../packages/app/src/plugins/builtin/host-api";
import type { CockpitContext } from "./context";
import { useSignoz } from "./data";
import { formatCompact, formatDateTime, traceLogsFilter } from "./model";
import { useCockpitActions, type ExceptionRef } from "./store";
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
  SearchField,
  TableRow,
  ToneChip,
} from "./ui";

/** Exceptions (spec 43.3): exception groups by type and service, then one with its stack trace. */
export function ExceptionsSection({
  ctx,
  exception,
}: {
  ctx: CockpitContext;
  exception: ExceptionRef | null;
}) {
  return exception ? <ExceptionDetail ctx={ctx} target={exception} /> : <ExceptionList ctx={ctx} />;
}

function ExceptionList({ ctx }: { ctx: CockpitContext }) {
  const { t } = useTranslation();
  const { openException } = useCockpitActions(ctx.serverId);
  const [search, setSearch] = useState("");
  const load = useSignoz(ctx.serverId, "signoz.exceptions.list.request", {
    connectionId: ctx.connectionId,
    start_ms: ctx.range.start_ms,
    end_ms: ctx.range.end_ms,
    limit: 100,
  });
  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const all = load.data?.groups ?? [];
    return needle
      ? all.filter((row) =>
          [row.type, row.message, row.service].some((value) =>
            value.toLowerCase().includes(needle),
          ),
        )
      : all;
  }, [load.data, search]);
  return (
    <View style={styles.section} testID="signoz-exceptions">
      <SearchField
        value={search}
        onChangeText={setSearch}
        placeholder={t("signozCockpit.exceptions.search")}
        compact={ctx.compact}
        testID="signoz-exceptions-search"
      />
      {load.data?.total !== null && load.data?.total !== undefined ? (
        <Text style={styles.total}>
          {t("signozCockpit.exceptions.total", { count: load.data.total })}
        </Text>
      ) : null}
      {load.error ? (
        <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
      ) : null}
      {load.loading ? <LoadingState /> : null}
      {!load.loading && !load.error && rows.length === 0 ? (
        <EmptyText text={t("signozCockpit.exceptions.empty")} testID="signoz-exceptions-empty" />
      ) : null}
      {rows.length > 0 ? (
        <View>
          {ctx.compact ? null : (
            <ColumnHeader>
              <HeaderCell label={t("signozCockpit.exceptions.columns.type")} width={220} />
              <HeaderCell label={t("signozCockpit.exceptions.columns.message")} flex={1} />
              <HeaderCell label={t("signozCockpit.exceptions.columns.service")} width={140} />
              <HeaderCell
                label={t("signozCockpit.exceptions.columns.count")}
                width={72}
                align="right"
              />
              <HeaderCell label={t("signozCockpit.exceptions.columns.lastSeen")} width={170} />
            </ColumnHeader>
          )}
          {rows.map((row) => (
            <ExceptionRow
              key={row.groupId}
              row={row}
              compact={ctx.compact}
              onOpen={openException}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

function ExceptionRow({
  row,
  compact,
  onOpen,
}: {
  row: SignozExceptionGroup;
  compact: boolean;
  onOpen: (exception: ExceptionRef) => void;
}) {
  const open = useCallback(
    () => onOpen({ groupId: row.groupId, timestampNs: row.lastSeenNs }),
    [onOpen, row.groupId, row.lastSeenNs],
  );
  if (compact) {
    return (
      <TableRow
        onPress={open}
        twoLine
        testID={`signoz-exception-${row.groupId}`}
        accessibilityLabel={row.type}
      >
        <View style={styles.twoLine}>
          <Text style={styles.typeText} numberOfLines={1}>
            {row.type}
          </Text>
          <Text style={styles.secondLine} numberOfLines={1}>
            {`${row.service} · ${formatCompact(row.count)} · ${formatDateTime(row.lastSeen_ms)}`}
          </Text>
        </View>
      </TableRow>
    );
  }
  return (
    <TableRow
      onPress={open}
      testID={`signoz-exception-${row.groupId}`}
      accessibilityLabel={row.type}
    >
      <Cell width={220} danger>
        {row.type}
      </Cell>
      <Cell flex={1}>{row.message}</Cell>
      <Cell width={140} muted>
        {row.service}
      </Cell>
      <Cell width={72} align="right">
        {formatCompact(row.count)}
      </Cell>
      <Cell width={170} muted>
        {formatDateTime(row.lastSeen_ms)}
      </Cell>
    </TableRow>
  );
}

function ExceptionDetail({ ctx, target }: { ctx: CockpitContext; target: ExceptionRef }) {
  const { t } = useTranslation();
  const { openException, openTrace, openLogs } = useCockpitActions(ctx.serverId);
  const back = useCallback(() => openException(null), [openException]);
  const load = useSignoz(ctx.serverId, "signoz.exception.get.request", {
    connectionId: ctx.connectionId,
    groupId: target.groupId,
    timestampNs: target.timestampNs,
  });
  const exception = load.data?.exception ?? null;
  const traceId = exception?.traceId ?? "";
  const openLinkedTrace = useCallback(() => {
    if (traceId) openTrace(traceId);
  }, [openTrace, traceId]);
  const openLinkedLogs = useCallback(() => {
    if (traceId) openLogs(traceLogsFilter(traceId));
  }, [openLogs, traceId]);
  const subject = useMemo(
    () => ({
      kind: "exception" as const,
      groupId: target.groupId,
      traceId,
      webUrl: exception?.webUrl ?? "",
      summary: exception
        ? `${exception.type} in ${exception.service}: ${exception.message}\n${exception.stacktrace
            .split("\n")
            .slice(0, 12)
            .join("\n")}`
        : target.groupId,
    }),
    [exception, target.groupId, traceId],
  );
  const actionsNode = useEntityActionsNode({
    serverId: ctx.serverId,
    webUrl: exception?.webUrl ?? null,
    subject: subject,
    connectionName: ctx.connection.name,
    rangeLabel: ctx.rangeLabel,
    compact: ctx.compact,
  });
  return (
    <View style={styles.section} testID="signoz-exception-detail">
      <DetailHeader
        backLabel={t("signozCockpit.sections.exceptions")}
        onBack={back}
        title={exception?.type ?? target.groupId}
        subtitle={exception?.message ?? null}
        actions={actionsNode}
      />
      {load.error ? (
        <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
      ) : null}
      {load.loading ? <LoadingState /> : null}
      {exception ? (
        <>
          <View style={styles.actions}>
            {exception.escaped ? (
              <ToneChip label={t("signozCockpit.exceptions.escaped")} tone="danger" />
            ) : null}
            {traceId ? (
              <Button
                size="sm"
                variant="secondary"
                onPress={openLinkedTrace}
                testID="signoz-exception-open-trace"
              >
                {t("signozCockpit.exceptions.openTrace")}
              </Button>
            ) : null}
            {traceId ? (
              <Button
                size="sm"
                variant="ghost"
                onPress={openLinkedLogs}
                testID="signoz-exception-open-logs"
              >
                {t("signozCockpit.traces.openInLogs")}
              </Button>
            ) : null}
          </View>
          <KeyValueList
            entries={[
              [t("signozCockpit.exceptions.columns.service"), exception.service],
              [t("signozCockpit.exceptions.time"), formatDateTime(exception.timestamp_ms)],
              ...(traceId
                ? ([[t("signozCockpit.logs.traceId"), traceId]] as [string, string][])
                : []),
              ...(exception.spanId
                ? ([[t("signozCockpit.logs.spanId"), exception.spanId]] as [string, string][])
                : []),
            ]}
            emptyText=""
          />
          <Card title={t("signozCockpit.exceptions.stackTrace")} testID="signoz-exception-stack">
            {exception.stacktrace ? (
              <ScrollView horizontal>
                <Text style={styles.stack} selectable>
                  {exception.stacktrace}
                </Text>
              </ScrollView>
            ) : (
              <EmptyText text={t("signozCockpit.exceptions.noStack")} />
            )}
          </Card>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  section: { gap: theme.spacing[4] },
  total: { fontSize: 14, fontWeight: theme.fontWeight.semibold, color: theme.colors.foreground },
  twoLine: { flex: 1, gap: 2 },
  typeText: { fontSize: 14, fontWeight: theme.fontWeight.medium, color: theme.colors.statusDanger },
  secondLine: { fontSize: 12, color: theme.colors.foregroundMuted },
  actions: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2], flexWrap: "wrap" },
  stack: {
    fontSize: 12,
    lineHeight: 18,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foreground,
  },
}));
