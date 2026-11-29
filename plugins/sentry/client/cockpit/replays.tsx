import { useCallback, useMemo, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { ExternalLink, MousePointerClick } from "lucide-react-native";
import { openExternalUrl, type Theme } from "../../../../packages/app/src/plugins/builtin/host-api";
import type { CockpitContext } from "./context";
import { formatClockDuration, type AskSubject } from "./model";
import { useReplays } from "./queries";
import type { ReplayRow } from "./types";
import {
  Avatar,
  ColumnHeader,
  EntityActions,
  EmptyText,
  ErrorState,
  HeaderCell,
  LoadingState,
  ProjectBadge,
  SearchField,
  TableFrame,
  TableRow,
  useAgo,
} from "./ui";

const mutedIcon = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const ThemedExternal = withUnistyles(ExternalLink);
const ThemedClick = withUnistyles(MousePointerClick);

/** Replays: Sentry's replay list. Playback stays in Sentry ("Open in Sentry"). */
export function ReplaysSection({ ctx }: { ctx: CockpitContext }) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const submit = useCallback(() => setQuery(text.trim()), [text]);
  const load = useReplays(ctx, query);
  const rows = load.data ?? [];
  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.root} testID="sentry-replays">
      <SearchField
        value={text}
        onChangeText={setText}
        onSubmit={submit}
        placeholder={t("sentryCockpit.replays.searchPlaceholder")}
        compact={ctx.compact}
        mono
        testID="sentry-replay-search"
      />
      <TableFrame testID="sentry-replay-table">
        {ctx.compact ? null : (
          <ColumnHeader>
            <HeaderCell label={t("sentryCockpit.replays.columns.replay")} flex={2} />
            <HeaderCell label={t("sentryCockpit.replays.columns.os")} width={110} />
            <HeaderCell label={t("sentryCockpit.replays.columns.browser")} width={110} />
            <HeaderCell
              label={t("sentryCockpit.replays.columns.duration")}
              width={90}
              align="right"
            />
            <HeaderCell
              label={t("sentryCockpit.replays.columns.deadClicks")}
              width={90}
              align="right"
            />
            <HeaderCell
              label={t("sentryCockpit.replays.columns.rageClicks")}
              width={90}
              align="right"
            />
            <HeaderCell
              label={t("sentryCockpit.replays.columns.errors")}
              width={70}
              align="right"
            />
            <HeaderCell label="" width={92} />
          </ColumnHeader>
        )}
        {load.loading ? <LoadingState /> : null}
        {load.error ? (
          <View style={styles.pad}>
            <ErrorState serverId={ctx.serverId} error={load.error} onRetry={load.reload} />
          </View>
        ) : null}
        {!load.loading && !load.error && rows.length === 0 ? (
          <EmptyText text={t("sentryCockpit.replays.empty")} />
        ) : null}
        {rows.map((row) => (
          <ReplayRowView key={row.id} ctx={ctx} row={row} />
        ))}
      </TableFrame>
      <Text style={styles.footnote}>{t("sentryCockpit.replays.playbackNote")}</Text>
    </ScrollView>
  );
}

function ReplayRowView({ ctx, row }: { ctx: CockpitContext; row: ReplayRow }) {
  const { t } = useTranslation();
  const ago = useAgo();
  const open = useCallback(() => {
    if (row.webUrl) void openExternalUrl(row.webUrl);
  }, [row.webUrl]);
  const subject = useMemo<AskSubject>(
    () => ({ kind: "replay", replayId: row.id, user: row.user, url: row.webUrl }),
    [row.id, row.user, row.webUrl],
  );
  const who = row.user ?? t("sentryCockpit.replays.anonymous");
  const identity = (
    <View style={styles.identity}>
      <Avatar name={who} size={28} />
      <View style={styles.identityText}>
        <Text style={styles.user} numberOfLines={1}>
          {who}
        </Text>
        <View style={styles.metaLine}>
          {row.project ? <ProjectBadge slug={row.project} size={12} /> : null}
          <Text style={styles.muted} numberOfLines={1}>
            {[row.id.slice(0, 8), ago(row.startedAt_ms)].join(" · ")}
          </Text>
        </View>
        {row.url ? (
          <Text style={styles.url} numberOfLines={1}>
            {row.urlCount > 1
              ? t("sentryCockpit.replays.urlMore", { url: row.url, count: row.urlCount - 1 })
              : row.url}
          </Text>
        ) : null}
      </View>
    </View>
  );
  if (ctx.compact) {
    return (
      <TableRow onPress={row.webUrl ? open : undefined} twoLine testID={`sentry-replay-${row.id}`}>
        <View style={styles.phoneCell}>
          {identity}
          <Text style={styles.muted}>
            {t("sentryCockpit.replays.phoneMeta", {
              duration: formatClockDuration(row.duration_ms ?? 0),
              errors: row.countErrors,
              rage: row.countRageClicks,
            })}
          </Text>
        </View>
        <ThemedExternal size={14} uniProps={mutedIcon} />
      </TableRow>
    );
  }
  return (
    <TableRow style={styles.replayRow} testID={`sentry-replay-${row.id}`}>
      <View style={styles.colReplay}>{identity}</View>
      <Text style={[styles.cell, styles.colOs]} numberOfLines={1}>
        {row.os ?? "—"}
      </Text>
      <Text style={[styles.cell, styles.colBrowser]} numberOfLines={1}>
        {row.browser ?? "—"}
      </Text>
      <Text style={[styles.num, styles.colDuration]}>
        {formatClockDuration(row.duration_ms ?? 0)}
      </Text>
      <View style={[styles.clicks, styles.colClicks]}>
        {row.countDeadClicks > 0 ? <ThemedClick size={12} uniProps={mutedIcon} /> : null}
        <Text style={styles.num}>{row.countDeadClicks}</Text>
      </View>
      <View style={[styles.clicks, styles.colClicks]}>
        <Text style={[styles.num, row.countRageClicks > 0 ? styles.rage : null]}>
          {row.countRageClicks}
        </Text>
      </View>
      <Text style={[styles.num, styles.colErrors, row.countErrors > 0 ? styles.errors : null]}>
        {row.countErrors}
      </Text>
      <View style={styles.colActions}>
        <EntityActions
          serverId={ctx.serverId}
          webUrl={row.webUrl}
          subject={subject}
          connectionName={ctx.connection.name}
          organization={ctx.organization}
          compact
        />
      </View>
    </TableRow>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  scroll: { flex: 1 },
  root: { gap: theme.spacing[3], paddingBottom: theme.spacing[8] },
  pad: { padding: theme.spacing[3] },
  replayRow: { minHeight: 64, paddingVertical: theme.spacing[2] },
  identity: { flexDirection: "row", gap: 10, alignItems: "center", minWidth: 0 },
  identityText: { flex: 1, minWidth: 0, gap: 2 },
  user: { fontSize: 14, fontWeight: theme.fontWeight.semibold, color: theme.colors.foreground },
  metaLine: { flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 },
  url: { fontSize: 12, color: theme.colors.foregroundMuted, fontFamily: theme.fontFamily.mono },
  muted: { fontSize: 12, color: theme.colors.foregroundMuted },
  phoneCell: { flex: 1, minWidth: 0, gap: 4 },
  cell: { fontSize: 13, color: theme.colors.foreground },
  num: {
    fontSize: 14,
    textAlign: "right",
    color: theme.colors.foreground,
    fontVariant: ["tabular-nums"],
  },
  rage: { color: "#F5B000" },
  errors: { color: "#F55459" },
  clicks: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 4 },
  colReplay: { flex: 2, minWidth: 0 },
  colOs: { width: 110 },
  colBrowser: { width: 110 },
  colDuration: { width: 90 },
  colClicks: { width: 90 },
  colErrors: { width: 70 },
  colActions: { width: 92, alignItems: "flex-end" },
  footnote: { fontSize: 12, color: theme.colors.foregroundMuted },
}));
