import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import {
  Alert,
  useIsCompactFormFactor,
  useSessionStore,
  type Theme,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { errorMessage, type RemoteDevicesApi } from "./api";
import { activityActionLabel, activityAgents } from "./model";
import { storeActivity, useHostDevices } from "./store";
import type { RemoteDeviceActivity, RemoteDeviceView } from "./types";

// Activity tab (spec 45.2, ADR-0072 §7): the device's audit log — time, agent, action, result —
// filterable by agent. New entries arrive through `remote_devices.activity.appended`.

const TIME_FORMAT: Intl.DateTimeFormatOptions = {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
};

/** Entries are deduplicated on these fields (`mergeActivity`), so they make a stable key. */
function activityKey(entry: RemoteDeviceActivity): string {
  return `${entry.ts_ms}|${entry.device_id}|${entry.action}|${entry.agent_id ?? ""}|${entry.actor}`;
}

function belongsTo(entry: RemoteDeviceActivity, device: RemoteDeviceView): boolean {
  return entry.device_id === device.key || (!device.childId && entry.device_id === device.deviceId);
}

const ActivityRow = memo(function ActivityRow({
  entry,
  agentLabel,
  compact,
}: {
  entry: RemoteDeviceActivity;
  agentLabel: string;
  compact: boolean;
}) {
  const { t } = useTranslation();
  const date = new Date(entry.ts_ms);
  // Phones show the time only; the column is too narrow for the date.
  const time = compact ? date.toLocaleTimeString() : date.toLocaleString(undefined, TIME_FORMAT);
  return (
    <View style={styles.row} testID="remote-activity-row">
      <Text style={[styles.cell, styles.time]} numberOfLines={1}>
        {time}
      </Text>
      <Text style={[styles.cell, styles.agent]} numberOfLines={1}>
        {agentLabel}
      </Text>
      <View style={[styles.actionCell]}>
        <Text style={styles.cell} numberOfLines={1}>
          {activityActionLabel(entry.action)}
        </Text>
        {entry.detail && !compact ? (
          <Text style={styles.detail} numberOfLines={1}>
            {entry.detail}
          </Text>
        ) : null}
      </View>
      <View style={styles.result}>
        <View style={[styles.chip, entry.ok ? styles.chipOk : styles.chipFailed]}>
          <Text style={entry.ok ? styles.chipTextOk : styles.chipTextFailed}>
            {entry.ok ? t("remoteDevices.activity.ok") : t("remoteDevices.activity.failed")}
          </Text>
        </View>
      </View>
    </View>
  );
});

function AgentChip({
  id,
  label,
  active,
  onPick,
}: {
  id: string | null;
  label: string;
  active: boolean;
  onPick: (id: string | null) => void;
}) {
  const press = useCallback(() => onPick(id), [id, onPick]);
  return (
    <Pressable
      style={active ? styles.filterActive : styles.filter}
      onPress={press}
      testID={`remote-activity-agent-${id ?? "all"}`}
    >
      <Text style={active ? styles.filterTextActive : styles.filterText} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

export function ActivityTab({
  api,
  serverId,
  device,
}: {
  api: RemoteDevicesApi | null;
  serverId: string;
  device: RemoteDeviceView;
}) {
  const { t } = useTranslation();
  const compact = useIsCompactFormFactor();
  const [agentId, setAgentId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const all = useHostDevices(serverId, (state) => state.activity);
  const agents = useSessionStore((state) => state.sessions[serverId]?.agents);

  useEffect(() => {
    if (!api) return;
    setError(null);
    void api
      .call("remote_devices.activity.list.request", {
        key: device.key,
        limit: 500,
      })
      .then(({ entries }) => storeActivity(serverId, entries))
      .catch((cause: unknown) => setError(errorMessage(cause)));
  }, [api, device.key, serverId]);

  const mine = useMemo(() => all.filter((entry) => belongsTo(entry, device)), [all, device]);
  const agentIds = useMemo(() => activityAgents(mine), [mine]);
  const rows = useMemo(
    () => (agentId ? mine.filter((entry) => entry.agent_id === agentId) : mine),
    [agentId, mine],
  );
  const agentName = useCallback(
    (id: string) => {
      const title = agents?.get(id)?.title;
      return title || id.slice(0, 8);
    },
    [agents],
  );
  const actorLabel = useCallback(
    (entry: RemoteDeviceActivity) => {
      if (entry.agent_id) return agentName(entry.agent_id);
      const known = ["user", "owner", "daemon", "agent"].includes(entry.actor);
      return known ? t(`remoteDevices.activity.actor.${entry.actor}`) : entry.actor;
    },
    [agentName, t],
  );

  return (
    <View style={styles.root} testID="remote-device-activity-tab">
      {agentIds.length > 0 ? (
        <ScrollView
          style={styles.filterBar}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filters}
        >
          <AgentChip
            id={null}
            label={t("remoteDevices.activity.allAgents")}
            active={agentId === null}
            onPick={setAgentId}
          />
          {agentIds.map((id) => (
            <AgentChip
              key={id}
              id={id}
              label={agentName(id)}
              active={agentId === id}
              onPick={setAgentId}
            />
          ))}
        </ScrollView>
      ) : null}
      {error ? <Alert variant="error" title={error} /> : null}
      <View style={styles.headerRow}>
        <Text style={[styles.column, styles.time]}>{t("remoteDevices.activity.columns.time")}</Text>
        <Text style={[styles.column, styles.agent]}>
          {t("remoteDevices.activity.columns.agent")}
        </Text>
        <Text style={[styles.column, styles.actionCell]}>
          {t("remoteDevices.activity.columns.action")}
        </Text>
        <Text style={[styles.column, styles.result]}>
          {t("remoteDevices.activity.columns.result")}
        </Text>
      </View>
      <ScrollView style={styles.list}>
        {rows.map((entry) => (
          <ActivityRow
            key={activityKey(entry)}
            entry={entry}
            agentLabel={actorLabel(entry)}
            compact={compact}
          />
        ))}
        {rows.length === 0 ? (
          <Text style={styles.empty}>{t("remoteDevices.activity.empty")}</Text>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  root: { flex: 1, minHeight: 0, gap: theme.spacing[2] },
  // A horizontal ScrollView grows to fill a column unless told not to.
  filterBar: { flexGrow: 0, flexShrink: 0 },
  filters: {
    flexDirection: "row",
    gap: 4,
    padding: 4,
    borderRadius: 12,
    backgroundColor: theme.colors.surface2,
  },
  filter: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  filterActive: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: theme.colors.surface1,
    ...theme.shadow.sm,
  },
  filterText: { fontSize: 14, color: theme.colors.foregroundMuted, maxWidth: 200 },
  filterTextActive: {
    fontSize: 14,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
    maxWidth: 200,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    height: 32,
    paddingHorizontal: theme.spacing[2],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  column: { fontSize: 14, color: theme.colors.foregroundMuted },
  list: { flex: 1, minHeight: 0 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    minHeight: 44,
    paddingHorizontal: theme.spacing[2],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  cell: { fontSize: 14, color: theme.colors.foreground },
  time: {
    width: { xs: 96, md: 150 },
    fontVariant: ["tabular-nums"],
    color: theme.colors.foregroundMuted,
  },
  agent: { width: { xs: 80, md: 180 } },
  actionCell: { flex: 1, minWidth: 0 },
  detail: { fontSize: 12, color: theme.colors.foregroundMuted },
  result: { width: 72, alignItems: "flex-start" },
  chip: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 4 },
  chipOk: { backgroundColor: theme.colors.statusSuccessBackground },
  chipFailed: { backgroundColor: theme.colors.statusDangerBackground },
  chipTextOk: {
    fontSize: 13,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.statusSuccess,
  },
  chipTextFailed: {
    fontSize: 13,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.statusDanger,
  },
  empty: { padding: theme.spacing[4], fontSize: 14, color: theme.colors.foregroundMuted },
}));
