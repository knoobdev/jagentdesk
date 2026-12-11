import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useFetchQuery } from "@/data/query";
import { Button } from "@/components/ui/button";
import { useToast } from "@/contexts/toast-context";
import { useHostRuntimeClient } from "@/runtime/host-runtime";

/**
 * Spec 49 A49.11: the daemon says the warm-cache ledger nudge went out and the ledger is
 * still stale while the agent sits idle on a large context — it will NOT roll over on its
 * own, so the composer offers the manual rollover instead.
 */
export function useAutoRolloverChip(input: {
  serverId: string;
  agentId: string | null;
  enabled: boolean;
}): boolean {
  const client = useHostRuntimeClient(input.serverId);
  const enabled = input.enabled && Boolean(client) && Boolean(input.agentId);
  const query = useFetchQuery<boolean>({
    queryKey: ["autoRolloverChip", input.serverId, input.agentId],
    dataShape: "value",
    staleTimeMs: 0,
    enabled,
    refetchInterval: 30_000,
    queryFn: async () => {
      if (!client || !input.agentId) return false;
      const payload = await client.getAgentLedger(input.agentId);
      return payload.autoRolloverChip ?? false;
    },
  });
  return query.data ?? false;
}

/** The composer chip; hidden unless the daemon reports the manual-rollover state. */
export function AutoRolloverComposerChip({
  serverId,
  agentId,
}: {
  serverId: string;
  agentId: string | undefined;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const client = useHostRuntimeClient(serverId);
  const show = useAutoRolloverChip({ serverId, agentId: agentId ?? null, enabled: true });
  const [rolling, setRolling] = useState(false);
  const rollOver = useCallback(async () => {
    if (!client || !agentId || rolling) return;
    setRolling(true);
    try {
      await client.rolloverAgent(agentId);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setRolling(false);
    }
  }, [agentId, client, rolling, toast]);
  if (!show || !agentId) return null;
  return (
    <View style={styles.row} testID="auto-rollover-chip">
      <Text style={styles.label}>{t("continuity.autoRollover.chipLabel")}</Text>
      <Button
        size="sm"
        variant="ghost"
        onPress={rollOver}
        disabled={rolling}
        testID="auto-rollover-chip-action"
      >
        {t("continuity.autoRollover.chipAction")}
      </Button>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: theme.spacing[2],
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[1],
  },
  label: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.xs,
    flexShrink: 1,
  },
}));
