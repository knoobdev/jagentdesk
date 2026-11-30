import { useCallback, useState, type ReactElement } from "react";
import { Pressable, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import type { AgentDetachedGroup } from "@jagentdesk/protocol/agent-detached";
import { Button } from "@/components/ui/button";
import { useHostFeature } from "@/runtime/host-features";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import { confirmDialog } from "@/utils/confirm-dialog";
import { formatTimeAgo } from "@/utils/time";
import { describeCoders, describeGroupUsage, formatBytes, formatPercent } from "./format";
import { useAgentDetached } from "./use-agent-detached";

/**
 * ADR-0073 §7: the processes the agent left running detached, one card per launcher — the
 * launcher's command, the coder CLI inside, runtime and CPU, the log's last line, the process
 * list on demand, and Stop (confirmed). Shown in the tracker pill's popover (desktop) and sheet
 * (phone).
 */
export function DetachedView({
  serverId,
  agentId,
}: {
  serverId: string;
  agentId: string;
}): ReactElement {
  const { t } = useTranslation();
  const state = useAgentDetached({ serverId, agentId });
  if (state.status !== "live") {
    let message = t("detached.loading");
    if (state.status === "update-host") message = t("detached.updateHost");
    else if (state.status === "error") message = state.message;
    return (
      <View style={styles.body} testID="detached-view">
        <Text style={styles.muted}>{message}</Text>
      </View>
    );
  }
  const { detached } = state;
  return (
    <View style={styles.body} testID="detached-view">
      <Text style={styles.muted}>{t("detached.intro")}</Text>
      {detached.status !== "available" ? (
        <Text style={styles.muted} testID="detached-unavailable">
          {detached.unavailableReason}
        </Text>
      ) : null}
      {detached.status === "available" && detached.groups.length === 0 ? (
        <Text style={styles.muted}>{t("detached.none")}</Text>
      ) : null}
      {detached.groups.length > 0 ? <StopAllRow serverId={serverId} agentId={agentId} /> : null}
      {detached.groups.map((group) => (
        <GroupCard key={group.id} serverId={serverId} agentId={agentId} group={group} />
      ))}
      {detached.sampledAt ? (
        <Text style={styles.meta}>
          {t("detached.sampled", { time: formatTimeAgo(new Date(detached.sampledAt)) })}
        </Text>
      ) : null}
    </View>
  );
}

/** ADR-0075 §3: one SIGTERM for every group the agent left running. */
function StopAllRow({
  serverId,
  agentId,
}: {
  serverId: string;
  agentId: string;
}): ReactElement | null {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(serverId);
  const supported = useHostFeature(serverId, "agentDetachedStopAll");
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stopAll = useCallback(async () => {
    if (!client) return;
    const confirmed = await confirmDialog({
      title: t("detached.stopAllTitle"),
      message: t("detached.stopAllMessage"),
      confirmLabel: t("detached.stopAll"),
      cancelLabel: t("detached.cancel"),
      destructive: true,
    });
    if (!confirmed) return;
    setStopping(true);
    setError(null);
    try {
      await client.stopAgentDetachedAll({ agentId });
    } catch (stopError) {
      setError(
        t("detached.stopFailed", {
          message: stopError instanceof Error ? stopError.message : String(stopError),
        }),
      );
    } finally {
      setStopping(false);
    }
  }, [agentId, client, t]);
  const handleStopAll = useCallback(() => void stopAll(), [stopAll]);
  if (!supported) return null;
  return (
    <View style={styles.stopAllRow}>
      {error ? <Text style={styles.error}>{error}</Text> : <View style={styles.titleColumn} />}
      <Button
        variant="destructive"
        size="sm"
        loading={stopping}
        disabled={stopping || !client}
        onPress={handleStopAll}
        testID="detached-stop-all"
      >
        {t("detached.stopAll")}
      </Button>
    </View>
  );
}

function GroupCard({
  serverId,
  agentId,
  group,
}: {
  serverId: string;
  agentId: string;
  group: AgentDetachedGroup;
}): ReactElement {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(serverId);
  const [expanded, setExpanded] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toggle = useCallback(() => setExpanded((value) => !value), []);
  const stop = useCallback(async () => {
    if (!client) return;
    const confirmed = await confirmDialog({
      title: t("detached.stopTitle", { label: group.label }),
      message:
        group.processCount === 1
          ? t("detached.stopMessageOne")
          : t("detached.stopMessage", { count: group.processCount }),
      confirmLabel: t("detached.stop"),
      cancelLabel: t("detached.cancel"),
      destructive: true,
    });
    if (!confirmed) return;
    setStopping(true);
    setError(null);
    try {
      await client.stopAgentDetachedGroup({ agentId, groupId: group.id });
    } catch (stopError) {
      setStopping(false);
      setError(
        t("detached.stopFailed", {
          message: stopError instanceof Error ? stopError.message : String(stopError),
        }),
      );
    }
  }, [agentId, client, group.id, group.label, group.processCount, t]);
  const handleStop = useCallback(() => void stop(), [stop]);

  return (
    <View style={styles.card} testID={`detached-group-${group.label}`}>
      <View style={styles.header}>
        <View style={styles.titleColumn}>
          <Text style={styles.label} numberOfLines={1}>
            {group.label}
          </Text>
          <Text style={styles.command} numberOfLines={2} testID="detached-group-command">
            {group.command}
          </Text>
        </View>
        <Button
          variant="destructive"
          size="sm"
          loading={stopping}
          disabled={stopping || !client}
          accessibilityLabel={`${t("detached.stop")} ${group.label}`}
          onPress={handleStop}
          testID="detached-group-stop"
        >
          {stopping ? t("detached.stopping") : t("detached.stop")}
        </Button>
      </View>
      <Text style={styles.coders} testID="detached-group-coders">
        {describeCoders(group)}
      </Text>
      {group.coders.map((coder) => (
        <Text key={coder.pid} style={styles.command} numberOfLines={1}>
          {coder.command}
        </Text>
      ))}
      <Text style={styles.meta} testID="detached-group-usage">
        {describeGroupUsage(group)}
      </Text>
      <View style={styles.logBox} testID="detached-group-log">
        <Text style={styles.fieldLabel}>
          {group.logFile ? `${t("detached.log")} · ${group.logFile}` : t("detached.noLog")}
        </Text>
        {group.lastLogLine ? (
          <Text style={styles.logLine} numberOfLines={3} testID="detached-group-last-line">
            {group.lastLogLine}
          </Text>
        ) : null}
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Pressable
        accessibilityRole="button"
        onPress={toggle}
        testID="detached-group-toggle"
        style={styles.toggle}
      >
        <Text style={styles.toggleText}>
          {expanded ? t("detached.hideProcesses") : t("detached.showProcesses")}
        </Text>
      </Pressable>
      {expanded ? (
        <View style={styles.processes} testID="detached-group-processes">
          {group.processes.map((process) => (
            <View key={process.pid} style={styles.processRow}>
              <Text style={styles.pid}>{process.pid}</Text>
              <Text style={styles.processCommand} numberOfLines={1}>
                {process.command}
              </Text>
              <Text style={styles.processUsage}>
                {`${formatPercent(process.cpuPercent)}% · ${formatBytes(process.memoryBytes)}`}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  body: { gap: theme.spacing[3], paddingVertical: theme.spacing[2] },
  muted: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm },
  meta: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.xs },
  card: {
    gap: theme.spacing[2],
    padding: theme.spacing[3],
    borderRadius: theme.borderRadius.lg,
    borderWidth: theme.borderWidth[1],
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  header: { flexDirection: "row", alignItems: "flex-start", gap: theme.spacing[2] },
  stopAllRow: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  titleColumn: { flex: 1, gap: 2 },
  label: { color: theme.colors.foreground, fontSize: theme.fontSize.sm, fontWeight: "600" },
  command: {
    color: theme.colors.foregroundMuted,
    fontFamily: theme.fontFamily.mono,
    fontSize: theme.fontSize.xs,
  },
  coders: { color: theme.colors.foreground, fontSize: theme.fontSize.sm },
  logBox: {
    gap: 2,
    padding: theme.spacing[2],
    borderRadius: theme.borderRadius.md,
    backgroundColor: theme.colors.surface2,
  },
  fieldLabel: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.xs },
  logLine: {
    color: theme.colors.foreground,
    fontFamily: theme.fontFamily.mono,
    fontSize: theme.fontSize.xs,
  },
  error: { color: theme.colors.palette.red[500], fontSize: theme.fontSize.xs },
  toggle: { alignSelf: "flex-start" },
  toggleText: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.xs },
  processes: { gap: 2 },
  processRow: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  pid: {
    minWidth: 48,
    color: theme.colors.foregroundMuted,
    fontFamily: theme.fontFamily.mono,
    fontSize: theme.fontSize.xs,
    fontVariant: ["tabular-nums"],
  },
  processCommand: {
    flex: 1,
    color: theme.colors.foreground,
    fontFamily: theme.fontFamily.mono,
    fontSize: theme.fontSize.xs,
  },
  processUsage: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.xs,
    fontVariant: ["tabular-nums"],
  },
}));
