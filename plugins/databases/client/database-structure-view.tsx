import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import type {
  DatabaseEngine,
  DbColumn,
  DbForeignKey,
} from "@jagentdesk/protocol/database/rpc-schemas";
import { useHostRuntimeClient } from "../../../packages/app/src/plugins/builtin/host-api";
import { useDatabaseViewStore } from "./database-view-store";
import { buildCreateTableDdl } from "./sql-ddl";
import { Skeleton, useSkeletonPulse } from "../../../packages/app/src/plugins/builtin/host-api";
import type { Theme } from "../../../packages/app/src/plugins/builtin/host-api";
import {
  gumloopListStyles,
  gumloopTabStyles,
} from "../../../packages/app/src/plugins/builtin/host-api";

type Tab = "columns" | "ddl" | "relationships";

function keyLabel(c: DbColumn): string {
  if (c.isPrimaryKey) return "PK";
  if (c.isForeignKey) return "FK";
  return "";
}

/** Columns / DDL / Relationships: underlined text tabs. */
function tabStyle(active: boolean) {
  return active ? gumloopTabStyles.tabActive : gumloopTabStyles.tab;
}

function tabTextStyle(active: boolean) {
  return active ? gumloopTabStyles.textActive : gumloopTabStyles.text;
}

/** Rows are separated by a hairline only. */
function gridRowStyle() {
  return [styles.gridRow, gumloopListStyles.row];
}

function relHeaderStyle() {
  return [styles.relHeader, styles.relHeaderGumloop];
}

function GridHeader() {
  const head = [styles.gridHeadText, gumloopListStyles.columnHeader];
  return (
    <View style={styles.gridHeaderGumloop}>
      <Text style={[head, styles.cIdx]}>#</Text>
      <Text style={[head, styles.cName]}>Name</Text>
      <Text style={[head, styles.cType]}>Type</Text>
      <Text style={[head, styles.cNull]}>Nullable</Text>
      <Text style={[head, styles.cKey]}>Key</Text>
      <Text style={[head, styles.cDefault]}>Default</Text>
    </View>
  );
}

/**
 * The structure view for a table — Columns (type / PK / FK / nullable / default),
 * DDL (reconstructed CREATE TABLE), and Relationships (outgoing + incoming
 * foreign keys — the list-form ER for a table). Works on desktop + mobile.
 */
export function DatabaseStructureView({
  serverId,
  databaseId,
  engine,
  schema,
  table,
}: {
  serverId: string;
  databaseId: string;
  engine: DatabaseEngine;
  schema: string;
  table: string;
}) {
  const client = useHostRuntimeClient(serverId);
  const listRefreshKey = useDatabaseViewStore((s) => s.listRefreshKey);
  const [columns, setColumns] = useState<DbColumn[]>([]);
  const [fks, setFks] = useState<DbForeignKey[]>([]);
  const [tab, setTab] = useState<Tab>("columns");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!client) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    // Clear stale columns/fks so switching tables shows the loading placeholder
    // rather than the previous table's structure until the new data arrives.
    setLoading(true);
    setColumns([]);
    setFks([]);
    void (async () => {
      const [cols, fkRes] = await Promise.all([
        client.databaseColumns({ id: databaseId, schema, table }).catch(() => null),
        client.databaseForeignKeys({ id: databaseId, schema }).catch(() => null),
      ]);
      if (cancelled) return;
      if (cols && !cols.error) setColumns(cols.columns);
      if (fkRes && !fkRes.error) setFks(fkRes.foreignKeys);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [client, databaseId, schema, table, listRefreshKey]);

  const outgoing = useMemo(() => fks.filter((f) => f.table === table), [fks, table]);
  const incoming = useMemo(() => fks.filter((f) => f.refTable === table), [fks, table]);
  const ddl = useMemo(
    () => buildCreateTableDdl(engine, schema, table, columns, outgoing),
    [engine, schema, table, columns, outgoing],
  );

  const showColumns = useCallback(() => setTab("columns"), []);
  const showDdl = useCallback(() => setTab("ddl"), []);
  const showRel = useCallback(() => setTab("relationships"), []);

  let body;
  if (loading) {
    body = <StructureSkeleton tab={tab} />;
  } else if (tab === "columns") {
    body = (
      <ScrollView style={styles.gridV}>
        <ScrollView horizontal contentContainerStyle={styles.gridVContent}>
          <View>
            <GridHeader />
            {columns.map((c, i) => (
              <View key={c.name} style={gridRowStyle()}>
                <Text style={[styles.cIdx, styles.gridMuted]}>{i + 1}</Text>
                <Text style={[styles.cName, styles.gridName]} numberOfLines={1}>
                  {c.name}
                </Text>
                <Text style={[styles.cType, styles.gridMono]} numberOfLines={1}>
                  {c.dataType}
                </Text>
                <Text style={[styles.cNull, styles.gridCell]}>{c.nullable ? "YES" : "NO"}</Text>
                <Text style={[styles.cKey, styles.gridKey]}>{keyLabel(c)}</Text>
                <Text style={[styles.cDefault, styles.gridMuted]} numberOfLines={1}>
                  {c.defaultValue ?? ""}
                </Text>
              </View>
            ))}
          </View>
        </ScrollView>
      </ScrollView>
    );
  } else if (tab === "ddl") {
    body = (
      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
        <Text style={styles.ddl} selectable>
          {ddl}
        </Text>
      </ScrollView>
    );
  } else {
    body = (
      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
        <Text style={relHeaderStyle()}>References (outgoing)</Text>
        {outgoing.length === 0 ? (
          <Text style={styles.relEmpty}>None.</Text>
        ) : (
          outgoing.map((f) => (
            <Text key={`o-${f.column}-${f.refTable}`} style={styles.relRow}>
              {f.column} → {f.refSchema}.{f.refTable}.{f.refColumn}
            </Text>
          ))
        )}
        <Text style={relHeaderStyle()}>Referenced by (incoming)</Text>
        {incoming.length === 0 ? (
          <Text style={styles.relEmpty}>None.</Text>
        ) : (
          incoming.map((f) => (
            <Text key={`i-${f.table}-${f.column}`} style={styles.relRow}>
              {f.refSchema}.{f.refTable}.{f.refColumn} ← {f.table}.{f.column}
            </Text>
          ))
        )}
      </ScrollView>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.tabsGumloop}>
        <Pressable style={tabStyle(tab === "columns")} onPress={showColumns}>
          <Text style={tabTextStyle(tab === "columns")}>Columns</Text>
        </Pressable>
        <Pressable style={tabStyle(tab === "ddl")} onPress={showDdl}>
          <Text style={tabTextStyle(tab === "ddl")}>DDL</Text>
        </Pressable>
        <Pressable style={tabStyle(tab === "relationships")} onPress={showRel}>
          <Text style={tabTextStyle(tab === "relationships")}>Relationships</Text>
        </Pressable>
      </View>
      {body}
    </View>
  );
}

const SKELETON_ROW_KEYS = Array.from({ length: 8 }, (_, i) => `structure-skel-${i}`);
const SKELETON_LINE_WIDTHS = ["90%", "75%", "60%"] as const;

/** Loading placeholder that mirrors the eventual tab layout (grid rows vs. text). */
function StructureSkeleton({ tab }: { tab: Tab }) {
  const pulse = useSkeletonPulse();
  if (tab === "columns") {
    return (
      <ScrollView style={styles.gridV}>
        <GridHeader />
        {SKELETON_ROW_KEYS.map((key) => (
          <View key={key} style={gridRowStyle()}>
            <View style={[styles.cIdx, styles.skelCell]}>
              <Skeleton pulse={pulse} width={18} height={12} />
            </View>
            <View style={[styles.cName, styles.skelCell]}>
              <Skeleton pulse={pulse} width="80%" height={12} />
            </View>
            <View style={[styles.cType, styles.skelCell]}>
              <Skeleton pulse={pulse} width="70%" height={12} />
            </View>
            <View style={[styles.cNull, styles.skelCell]}>
              <Skeleton pulse={pulse} width={32} height={12} />
            </View>
            <View style={[styles.cKey, styles.skelCell]}>
              <Skeleton pulse={pulse} width={22} height={12} />
            </View>
            <View style={[styles.cDefault, styles.skelCell]}>
              <Skeleton pulse={pulse} width="55%" height={12} />
            </View>
          </View>
        ))}
      </ScrollView>
    );
  }
  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
      {SKELETON_ROW_KEYS.map((key, i) => (
        <View key={key} style={styles.skelLineRow}>
          <Skeleton
            pulse={pulse}
            width={SKELETON_LINE_WIDTHS[i % SKELETON_LINE_WIDTHS.length]}
            height={14}
          />
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  container: { flex: 1, minHeight: 0 },
  skelLineRow: { paddingVertical: theme.spacing[1] },
  skelCell: { paddingHorizontal: theme.spacing[2] },
  tabsGumloop: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: theme.spacing[6],
    paddingHorizontal: theme.spacing[4],
    paddingTop: theme.spacing[1.5],
    borderBottomWidth: 1,
    borderBottomColor: theme.chrome.cardBorder,
  },
  scroll: { flex: 1, minHeight: 0 },
  scrollContent: { padding: theme.spacing[3], gap: theme.spacing[1] },
  gridV: { flex: 1, minHeight: 0 },
  gridVContent: {},
  gridHeaderGumloop: {
    flexDirection: "row",
    paddingVertical: theme.spacing[1.5],
    borderBottomWidth: 1,
    borderBottomColor: theme.chrome.cardBorder,
  },
  gridHeadText: {
    fontSize: theme.fontSize.xs,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foregroundMuted,
    paddingHorizontal: theme.spacing[2],
  },
  gridRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: theme.spacing[1.5],
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colors.border,
  },
  gridCell: {
    fontSize: theme.fontSize.xs,
    color: theme.colors.foreground,
    paddingHorizontal: theme.spacing[2],
  },
  gridName: {
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
    paddingHorizontal: theme.spacing[2],
  },
  gridMono: {
    fontSize: theme.fontSize.xs,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foregroundMuted,
    paddingHorizontal: theme.spacing[2],
  },
  gridMuted: {
    fontSize: theme.fontSize.xs,
    color: theme.colors.foregroundExtraMuted,
    paddingHorizontal: theme.spacing[2],
  },
  gridKey: {
    fontSize: theme.fontSize.xs,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.accent,
    paddingHorizontal: theme.spacing[2],
  },
  cIdx: { width: 44 },
  cName: { width: 200 },
  cType: { width: 180 },
  cNull: { width: 90 },
  cKey: { width: 56 },
  cDefault: { width: 200 },
  ddl: {
    fontSize: theme.fontSize.xs,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foreground,
  },
  relHeader: {
    fontSize: theme.fontSize.xs,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foregroundMuted,
    textTransform: "uppercase" as const,
    letterSpacing: 0.5,
    marginTop: theme.spacing[2],
  },
  relHeaderGumloop: {
    fontSize: theme.fontSize.sm,
    color: theme.chrome.sectionTitleColor,
    textTransform: "none" as const,
    letterSpacing: 0,
  },
  relRow: {
    fontSize: theme.fontSize.sm,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foreground,
  },
  relEmpty: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
    fontStyle: "italic",
  },
}));
