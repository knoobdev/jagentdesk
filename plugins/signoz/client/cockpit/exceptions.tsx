import { useCallback, useMemo, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { ScrollText, Waypoints } from "lucide-react-native";
import type { SignozExceptionGroup } from "@jagentdesk/protocol/signoz/rpc-schemas";
import {
  Button,
  CODE_SURFACE_DATASET,
  type Theme,
} from "../../../../packages/app/src/plugins/builtin/host-api";
import type { CockpitContext } from "./context";
import { useSignoz } from "./data";
import {
  ExplorerLayout,
  FacetsButton,
  LocalFacetPanel,
  ToolbarSpacer,
  useFacetExclusions,
  type FacetField,
} from "./explorer";
import { formatDateTime, traceLogsFilter } from "./model";
import { useCockpitActions, type ExceptionRef } from "./store";
import {
  Card,
  Cell,
  ColumnHeader,
  DetailHeader,
  EmptyText,
  ErrorState,
  HeaderCell,
  KeyValueList,
  LoadingState,
  SearchField,
  TableFooter,
  TableRow,
  ToneChip,
  sortRows,
  useEntityActionsNode,
  useSort,
} from "./ui";

const EXCEPTION_FACETS: readonly FacetField[] = [
  { key: "service", label: "Service Name", open: true },
  { key: "type", label: "Exception Type", open: true },
];

/** Exceptions (spec 43.3), like SigNoz's Exceptions page and its error detail. */
export function ExceptionsSection({
  ctx,
  exception,
}: {
  ctx: CockpitContext;
  exception: ExceptionRef | null;
}) {
  return exception ? (
    <ScrollView style={styles.flex} contentContainerStyle={styles.content}>
      <ExceptionDetail ctx={ctx} target={exception} />
    </ScrollView>
  ) : (
    <ExceptionList ctx={ctx} />
  );
}

function countBy(
  groups: readonly SignozExceptionGroup[],
  pick: (group: SignozExceptionGroup) => string,
) {
  const counts = new Map<string, number>();
  for (const group of groups) counts.set(pick(group), (counts.get(pick(group)) ?? 0) + group.count);
  return [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count);
}

function ExceptionList({ ctx }: { ctx: CockpitContext }) {
  const { t } = useTranslation();
  const { openException } = useCockpitActions(ctx.serverId);
  const [search, setSearch] = useState("");
  const [facetsOpen, setFacetsOpen] = useState(false);
  const facets = useFacetExclusions();
  const [sort, toggleSort] = useSort(null);
  const load = useSignoz(ctx.serverId, "signoz.exceptions.list.request", {
    connectionId: ctx.connectionId,
    start_ms: ctx.range.start_ms,
    end_ms: ctx.range.end_ms,
    limit: 100,
  });
  const groups = useMemo(() => load.data?.groups ?? [], [load.data]);
  const facetValues = useMemo(
    () => ({
      service: countBy(groups, (group) => group.service),
      type: countBy(groups, (group) => group.type),
    }),
    [groups],
  );
  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const hiddenServices = facets.exclusions.service ?? [];
    const hiddenTypes = facets.exclusions.type ?? [];
    const visible = groups.filter(
      (row) =>
        !hiddenServices.includes(row.service) &&
        !hiddenTypes.includes(row.type) &&
        (!needle ||
          [row.type, row.message, row.service].some((value) =>
            value.toLowerCase().includes(needle),
          )),
    );
    return sortRows(visible, sort, {
      type: (row) => row.type,
      count: (row) => row.count,
      lastSeen: (row) => row.lastSeen_ms ?? 0,
      firstSeen: (row) => row.firstSeen_ms ?? 0,
      service: (row) => row.service,
    });
  }, [facets.exclusions, groups, search, sort]);
  const openFacets = useCallback(() => setFacetsOpen(true), []);
  const closeFacets = useCallback(() => setFacetsOpen(false), []);
  const facetPanel = useMemo(
    () => (
      <LocalFacetPanel
        fields={EXCEPTION_FACETS}
        values={facetValues}
        exclusions={facets.exclusions}
        onToggle={facets.toggle}
        onReset={facets.reset}
        inSheet={ctx.compact}
      />
    ),
    [ctx.compact, facetValues, facets.exclusions, facets.reset, facets.toggle],
  );
  return (
    <ExplorerLayout
      ctx={ctx}
      facets={facetPanel}
      facetsOpen={facetsOpen}
      onCloseFacets={closeFacets}
      testID="signoz-exceptions"
    >
      <View style={styles.head}>
        <View style={styles.headRow}>
          <Text style={styles.tabTitle}>{t("signozCockpit.exceptions.allExceptions")}</Text>
          <ToolbarSpacer />
          {ctx.compact ? <FacetsButton onPress={openFacets} count={facets.count} /> : null}
        </View>
        <SearchField
          value={search}
          onChangeText={setSearch}
          placeholder={t("signozCockpit.exceptions.search")}
          compact
          testID="signoz-exceptions-search"
        />
      </View>
      <ScrollView style={styles.flex} contentContainerStyle={styles.listContent}>
        {load.error ? (
          <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
        ) : null}
        {load.loading ? <LoadingState /> : null}
        {!load.loading && !load.error && rows.length === 0 ? (
          <EmptyText text={t("signozCockpit.exceptions.empty")} testID="signoz-exceptions-empty" />
        ) : null}
        {rows.length > 0 && !ctx.compact ? (
          <ColumnHeader>
            <HeaderCell
              label={t("signozCockpit.exceptions.columns.type")}
              flex={1.6}
              sortKey="type"
              sort={sort}
              onSort={toggleSort}
            />
            <HeaderCell label={t("signozCockpit.exceptions.columns.message")} flex={2} />
            <HeaderCell
              label={t("signozCockpit.exceptions.columns.count")}
              width={70}
              sortKey="count"
              sort={sort}
              onSort={toggleSort}
            />
            <HeaderCell
              label={t("signozCockpit.exceptions.columns.lastSeen")}
              width={150}
              sortKey="lastSeen"
              sort={sort}
              onSort={toggleSort}
            />
            <HeaderCell
              label={t("signozCockpit.exceptions.columns.firstSeen")}
              width={150}
              sortKey="firstSeen"
              sort={sort}
              onSort={toggleSort}
            />
            <HeaderCell
              label={t("signozCockpit.exceptions.columns.application")}
              width={110}
              sortKey="service"
              sort={sort}
              onSort={toggleSort}
            />
          </ColumnHeader>
        ) : null}
        {rows.map((row) => (
          <ExceptionRow key={row.groupId} row={row} compact={ctx.compact} onOpen={openException} />
        ))}
        {groups.length > 0 ? (
          <View style={styles.footer}>
            <TableFooter
              text={t("signozCockpit.exceptions.footer", {
                shown: rows.length,
                count: load.data?.total ?? groups.length,
              })}
            />
          </View>
        ) : null}
      </ScrollView>
    </ExplorerLayout>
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
          <Text style={styles.link} numberOfLines={1}>
            {row.type}
          </Text>
          <Text style={styles.secondLine} numberOfLines={2}>
            {`${row.message} · ${row.service} · ${row.count} · ${formatDateTime(row.lastSeen_ms)}`}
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
      <Text style={[styles.link, styles.typeCell]} numberOfLines={1}>
        {row.type}
      </Text>
      <Text style={styles.messageCell} numberOfLines={2}>
        {row.message}
      </Text>
      <Cell width={70}>{String(row.count)}</Cell>
      <Cell width={150} muted>
        {formatDateTime(row.lastSeen_ms)}
      </Cell>
      <Cell width={150} muted>
        {formatDateTime(row.firstSeen_ms)}
      </Cell>
      <Cell width={110}>{row.service}</Cell>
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
        ? `${exception.type} in ${exception.service}: ${exception.message}\n${exception.stacktrace.split("\n").slice(0, 12).join("\n")}`
        : target.groupId,
    }),
    [exception, target.groupId, traceId],
  );
  const actions = useEntityActionsNode({
    serverId: ctx.serverId,
    webUrl: exception?.webUrl ?? null,
    subject,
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
        actions={actions}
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
                variant="default"
                leftIcon={Waypoints}
                onPress={openLinkedTrace}
                testID="signoz-exception-open-trace"
              >
                {t("signozCockpit.exceptions.openTrace")}
              </Button>
            ) : null}
            {traceId ? (
              <Button
                size="sm"
                variant="secondary"
                leftIcon={ScrollText}
                onPress={openLinkedLogs}
                testID="signoz-exception-open-logs"
              >
                {t("signozCockpit.traces.openInLogs")}
              </Button>
            ) : null}
          </View>
          <Card>
            <KeyValueList
              entries={[
                [t("signozCockpit.exceptions.eventId"), exception.errorId],
                [t("signozCockpit.exceptions.time"), formatDateTime(exception.timestamp_ms)],
                [t("signozCockpit.exceptions.columns.application"), exception.service],
                ...(traceId
                  ? ([[t("signozCockpit.logs.traceId"), traceId]] as [string, string][])
                  : []),
                ...(exception.spanId
                  ? ([[t("signozCockpit.logs.spanId"), exception.spanId]] as [string, string][])
                  : []),
              ]}
              emptyText=""
            />
          </Card>
          <Card title={t("signozCockpit.exceptions.stackTrace")} testID="signoz-exception-stack">
            {exception.stacktrace ? (
              <ScrollView horizontal style={styles.stackBox}>
                <Text style={styles.stack} selectable dataSet={CODE_SURFACE_DATASET}>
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
  flex: { flex: 1 },
  content: { paddingBottom: theme.spacing[8] },
  listContent: { paddingBottom: theme.spacing[6] },
  head: {
    gap: theme.spacing[2],
    padding: theme.spacing[3],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  headRow: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  tabTitle: {
    fontSize: 14,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.accent,
    paddingBottom: 6,
    borderBottomWidth: 2,
    borderBottomColor: theme.colors.accent,
  },
  section: { gap: theme.spacing[3] },
  twoLine: { flex: 1, gap: 2 },
  link: { fontSize: 14, color: theme.colors.accent },
  typeCell: { flex: 1.6 },
  messageCell: { flex: 2, fontSize: 14, color: theme.colors.foreground },
  secondLine: { fontSize: 12, color: theme.colors.foregroundMuted },
  footer: { paddingHorizontal: theme.spacing[3] },
  actions: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2], flexWrap: "wrap" },
  stackBox: { borderRadius: 8, backgroundColor: theme.colors.surface2, padding: theme.spacing[3] },
  stack: {
    fontSize: 12,
    lineHeight: 20,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foreground,
  },
}));
