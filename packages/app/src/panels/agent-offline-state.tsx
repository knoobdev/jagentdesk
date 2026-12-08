import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { useHostConnectionNotice } from "@/hosts/connection-notice";
import type { HostRuntimeConnectionStatus } from "@/runtime/host-runtime";
import type { AgentLoadingWait } from "@/stores/session-store";

/** A host the app has stopped hearing from. "idle" has not tried yet; "online" is connected. */
export function isHostOffline(connectionStatus: HostRuntimeConnectionStatus): boolean {
  return connectionStatus !== "online" && connectionStatus !== "idle";
}

/**
 * What a loading agent pane shows. While the local cache can still answer, a short spinner. Once
 * it has answered and only the host can fill the pane, an offline host gets the placeholder:
 * nothing the user can wait on should look like a spinner that never ends.
 */
export function resolveAgentLoadingView(input: {
  connectionStatus: HostRuntimeConnectionStatus;
  wait: AgentLoadingWait;
}): "spinner" | "offline" {
  if (input.wait.source === "cache") return "spinner";
  return isHostOffline(input.connectionStatus) ? "offline" : "spinner";
}

/**
 * The strip above an agent's chat while its host is not connected. Its state and words are the
 * composer bar's (`@/hosts/connection-notice`): a host the app stopped retrying is never called
 * "Reconnecting…" here either.
 */
export function AgentOfflineStrip({ serverId }: { serverId: string }) {
  const notice = useHostConnectionNotice(serverId);
  if (notice.state === "hidden") return null;
  return (
    <View
      style={styles.strip}
      testID="agent-offline-strip"
      dataSet={STRIP_DATASET[notice.state]}
      accessibilityRole="alert"
    >
      <View style={notice.state === "reconnecting" ? styles.dot : styles.dotDanger} />
      <Text style={styles.stripText} numberOfLines={1}>
        {notice.label}
      </Text>
    </View>
  );
}

const STRIP_DATASET = {
  reconnecting: { state: "reconnecting" },
  offline: { state: "offline" },
  stopped: { state: "stopped" },
} as const;

const PLACEHOLDER_ROWS = [
  { id: "prompt", align: "flex-end", width: "62%" },
  { id: "reply", align: "flex-start", width: "86%" },
  { id: "reply-end", align: "flex-start", width: "70%" },
] as const;

/**
 * An agent whose history this device never loaded, while its host is offline: the strip, rows the
 * size of messages, and when they will fill in.
 */
export function AgentOfflinePlaceholder({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  return (
    <View style={styles.placeholder} testID="agent-offline-placeholder">
      <AgentOfflineStrip serverId={serverId} />
      <View style={styles.rows}>
        {PLACEHOLDER_ROWS.map((row) => (
          <View key={row.id} style={[styles.row, { alignSelf: row.align, width: row.width }]} />
        ))}
        <Text style={styles.caption}>{t("agentPanel.states.historyWhenHostBack")}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  strip: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: theme.spacing[2],
    paddingVertical: theme.spacing[1],
    paddingHorizontal: theme.spacing[4],
    backgroundColor: theme.colors.surface1,
    borderBottomWidth: theme.borderWidth[1],
    borderBottomColor: theme.colors.border,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: theme.colors.palette.amber[500],
  },
  dotDanger: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: theme.colors.statusDanger,
  },
  stripText: {
    flexShrink: 1,
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  placeholder: {
    flex: 1,
    backgroundColor: theme.colors.surface0,
  },
  rows: {
    flex: 1,
    justifyContent: "flex-end",
    gap: theme.spacing[3],
    padding: theme.spacing[4],
  },
  row: {
    height: 44,
    borderRadius: theme.borderRadius.lg,
    backgroundColor: theme.colors.surface3,
  },
  caption: {
    alignSelf: "center",
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    textAlign: "center",
  },
}));
