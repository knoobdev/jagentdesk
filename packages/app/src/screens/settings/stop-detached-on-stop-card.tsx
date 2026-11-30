import { useCallback } from "react";
import { Text, View } from "react-native";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { SettingsInfoTip } from "@/components/settings/headings/settings-info-tip";
import { Switch } from "@/components/ui/switch";
import { useDaemonConfig } from "@/hooks/use-daemon-config";
import { useHostFeature } from "@/runtime/host-features";
import { useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { settingsStyles } from "@/styles/settings";

// ADR-0075 §3: host-wide. On, stopping or archiving an agent asks to stop its detached processes.
export function StopDetachedOnStopCard({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const isConnected = useHostRuntimeIsConnected(serverId);
  const isSupported = useHostFeature(serverId, "agentDetachedStopAll");
  const { config, patchConfig } = useDaemonConfig(serverId);
  const mutation = useMutation({
    mutationFn: async (next: boolean) => {
      const result = await patchConfig({ stopDetachedOnStop: next });
      if (!result) {
        throw new Error(t("workspace.terminal.hostDisconnected"));
      }
      return result;
    },
  });

  const handleValueChange = useCallback(
    (next: boolean) => {
      mutation.mutate(next);
    },
    [mutation],
  );

  if (!isConnected || !isSupported || !config) return null;

  return (
    <View style={settingsStyles.card} testID="host-page-stop-detached-on-stop-card">
      <View style={settingsStyles.row}>
        <View style={settingsStyles.rowContent}>
          <View style={styles.titleRow}>
            <Text style={settingsStyles.rowTitle}>
              {t("settings.host.agents.stopDetachedOnStop.title")}
            </Text>
            <SettingsInfoTip
              title={t("settings.host.agents.stopDetachedOnStop.title")}
              info={t("settings.host.agents.stopDetachedOnStop.info")}
            />
          </View>
          <Text style={settingsStyles.rowHint}>
            {t("settings.host.agents.stopDetachedOnStop.hint")}
          </Text>
          {mutation.error ? (
            <Text style={settingsStyles.rowError} testID="host-page-stop-detached-on-stop-error">
              {mutation.error.message}
            </Text>
          ) : null}
        </View>
        <Switch
          value={config.stopDetachedOnStop !== false}
          onValueChange={handleValueChange}
          disabled={mutation.isPending}
          accessibilityLabel={t("settings.host.agents.stopDetachedOnStop.title")}
          testID="host-page-stop-detached-on-stop-switch"
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
}));
