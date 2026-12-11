import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import type { AutoRolloverNotice, ProviderSwitchNotice } from "@jagentdesk/protocol/agent-types";
import { ActivityLog } from "@/components/message";
import { useTimelineRowSheet, type TimelineRowSheetProps } from "@/components/timeline-row-sheet";
import { Button } from "@/components/ui/button";
import { useToast } from "@/contexts/toast-context";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import { HandoffSheet } from "./handoff-sheet";
import { useAgentLedger } from "./use-agent-ledger";

/** Failover rows already announced in this app session. */
const announcedFailovers = new Set<string>();
const FRESH_FAILOVER_MS = 30_000;

/** The timeline row a provider switch appends, with a button that shows what was handed over. */
export function ProviderSwitchRow({
  serverId,
  agentId,
  message,
  timestamp,
  notice,
  autoRollover,
}: {
  serverId: string;
  agentId: string;
  message: string;
  timestamp: number;
  notice: ProviderSwitchNotice;
  /** Spec 49 §5: set on the "Auto-rolled over to save quota" row. */
  autoRollover?: AutoRolloverNotice;
}) {
  const { t } = useTranslation();
  const { openRowSheet } = useTimelineRowSheet();
  const toast = useToast();
  const client = useHostRuntimeClient(serverId);
  const [reopening, setReopening] = useState(false);
  // Spec 40 §4: a failover is announced once, when its row arrives live.
  useEffect(() => {
    const key = `${agentId}:${timestamp}`;
    if (notice.reason !== "failover" || announcedFailovers.has(key)) return;
    if (Date.now() - timestamp > FRESH_FAILOVER_MS) return;
    announcedFailovers.add(key);
    toast.show(message);
  }, [agentId, message, notice.reason, timestamp, toast]);
  const show = useCallback(
    () =>
      openRowSheet(`handoff:${agentId}:${notice.handoffId}`, (sheet) => (
        <ProviderSwitchHandoffSheet
          serverId={serverId}
          agentId={agentId}
          handoffId={notice.handoffId}
          {...sheet}
        />
      )),
    [agentId, notice.handoffId, openRowSheet, serverId],
  );
  // Spec 49 A49.12: resume the session the agent rolled over away from — deliberate, never
  // automatic, and it costs the old (large) context again.
  const reopen = useCallback(async () => {
    const sessionId = autoRollover?.previousSessionId;
    if (!client || !sessionId || reopening) return;
    setReopening(true);
    try {
      await client.rolloverAgent(agentId, { reopenSessionId: sessionId });
    } catch (error) {
      toast.show(error instanceof Error ? error.message : String(error));
    } finally {
      setReopening(false);
    }
  }, [agentId, client, autoRollover?.previousSessionId, reopening, toast]);
  return (
    <View testID="provider-switch-row">
      <ActivityLog type="info" message={message} timestamp={timestamp} />
      {autoRollover ? (
        <Text style={styles.subtitle}>
          {t(
            autoRollover.reason === "usage_limit"
              ? "continuity.autoRollover.subtitleUsageLimit"
              : "continuity.autoRollover.subtitleIdleContext",
          )}
        </Text>
      ) : null}
      {notice.handoffId || autoRollover?.previousSessionId ? (
        <View style={styles.actions}>
          {notice.handoffId ? (
            <Button size="sm" variant="ghost" onPress={show} testID="provider-switch-view-handoff">
              {t(notice.mode === "resume" ? "continuity.viewDelta" : "continuity.viewHandoff")}
            </Button>
          ) : null}
          {autoRollover?.previousSessionId ? (
            <Button
              size="sm"
              variant="ghost"
              onPress={reopen}
              disabled={reopening}
              testID="provider-switch-reopen-previous"
            >
              {t("continuity.autoRollover.reopenPrevious")}
            </Button>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** Hosted by the stream's `TimelineRowSheetProvider`, so it outlives the row (see there). */
function ProviderSwitchHandoffSheet({
  serverId,
  agentId,
  handoffId,
  visible,
  onClose,
  onDismiss,
}: TimelineRowSheetProps & {
  serverId: string;
  agentId: string;
  handoffId: ProviderSwitchNotice["handoffId"];
}) {
  // A handoff is recorded before its row is appended and never changes: one fetch per open.
  const ledger = useAgentLedger({ serverId, agentId, enabled: true, follow: false });
  const handoff = ledger.data?.handoffs.find((entry) => entry.id === handoffId) ?? null;
  return (
    <HandoffSheet
      visible={visible}
      onClose={onClose}
      onDismiss={onDismiss}
      handoff={handoff}
      isLoading={ledger.isLoading}
      error={ledger.error ? ledger.error.message : null}
    />
  );
}

const styles = StyleSheet.create((theme) => ({
  actions: {
    flexDirection: "row",
    paddingLeft: theme.spacing[6],
    marginTop: -theme.spacing[1],
  },
  subtitle: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.xs,
    paddingLeft: theme.spacing[6],
    marginTop: -theme.spacing[2],
  },
}));
