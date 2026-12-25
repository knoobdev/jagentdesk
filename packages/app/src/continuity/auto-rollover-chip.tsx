import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { Button } from "@/components/ui/button";
import { useToast } from "@/contexts/toast-context";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import { useAutoRolloverChip } from "./use-auto-rollover-chip";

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
