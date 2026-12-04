import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import type { HostCapability, HostCapabilityId } from "@jagentdesk/protocol/host-capabilities";
import { InstallToolButton, ToolInstallPanel } from "@/components/host-tool-install";
import { Button } from "@/components/ui/button";
import { useHostRuntimeClient, useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { SettingsSection } from "@/screens/settings/settings-section";
import { useSessionStore } from "@/stores/session-store";
import { settingsStyles } from "@/styles/settings";
import type { Theme } from "@/styles/theme";

/** Display order and names of the host capabilities (spec 24.2). */
const CAPABILITY_ROWS: { id: HostCapabilityId; label: string }[] = [
  { id: "iosSimulators", label: "iOS simulators" },
  { id: "androidDevices", label: "Android devices" },
  { id: "docker", label: "Docker" },
  { id: "helm", label: "Helm" },
  { id: "proxySystemCapture", label: "System proxy capture" },
  { id: "frida", label: "Frida" },
  { id: "tunnel", label: "Cloudflare Tunnel (cloudflared)" },
  { id: "maestro", label: "Maestro" },
  { id: "java", label: "Java 17+" },
  { id: "forgeGh", label: "GitHub CLI (gh)" },
  { id: "forgeGlab", label: "GitLab CLI (glab)" },
  { id: "forgeTea", label: "Gitea CLI (tea)" },
  { id: "specKit", label: "Spec mode scripts (jq or python3)" },
  { id: "iosSideload", label: "iOS sideload (go-ios, zsign)" },
];

function CapabilityRow({
  serverId,
  id,
  label,
  capability,
  first,
}: {
  serverId: string;
  id: HostCapabilityId;
  label: string;
  capability: HostCapability;
  first: boolean;
}) {
  const { t } = useTranslation();
  const [installing, setInstalling] = useState<string | null>(null);
  const handleClose = useCallback(() => setInstalling(null), []);
  const available = capability.state === "available";
  const status = available
    ? t("settings.hostTools.state.available", { version: capability.version ?? "" }).trim()
    : t(`settings.hostTools.state.${capability.state}`);
  const offerInstall = !available && !installing;
  return (
    <View style={[settingsStyles.row, !first && settingsStyles.rowBorder]}>
      <View style={settingsStyles.rowContent}>
        <Text style={settingsStyles.rowTitle}>{label}</Text>
        <Text
          style={available ? settingsStyles.rowHint : styles.warning}
          testID={`host-tools-state-${id}`}
        >
          {status}
        </Text>
        {capability.reason ? <Text style={settingsStyles.rowHint}>{capability.reason}</Text> : null}
        {installing ? (
          <ToolInstallPanel serverId={serverId} tool={installing} onClose={handleClose} />
        ) : null}
      </View>
      {offerInstall
        ? capability.installable.map((tool) => (
            <InstallToolButton key={tool} tool={tool} onPress={setInstalling} />
          ))
        : null}
    </View>
  );
}

/** Settings → host → Tools: what this host can run and installing what is missing. */
export function HostToolsPage({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(serverId);
  const isConnected = useHostRuntimeIsConnected(serverId);
  const capabilities = useSessionStore(
    (state) => state.sessions[serverId]?.serverInfo?.capabilities?.host,
  );
  const [refreshing, setRefreshing] = useState(false);
  const handleRefresh = useCallback(() => {
    if (!client) return;
    setRefreshing(true);
    const run = async () => {
      try {
        await client.refreshHostCapabilities();
      } finally {
        setRefreshing(false);
      }
    };
    void run();
  }, [client]);

  if (!isConnected) {
    return (
      <View style={settingsStyles.card}>
        <Text style={settingsStyles.rowHint}>{t("settings.hostTools.offline")}</Text>
      </View>
    );
  }
  const rows = CAPABILITY_ROWS.filter((row) => capabilities?.[row.id]);
  return (
    <SettingsSection title={t("settings.hostTools.title")}>
      <Text style={styles.intro}>{t("settings.hostTools.intro")}</Text>
      <View style={styles.toolbar}>
        <Button
          size="sm"
          variant="outline"
          onPress={handleRefresh}
          loading={refreshing}
          testID="host-tools-refresh"
        >
          {t("settings.hostTools.refresh")}
        </Button>
      </View>
      <View style={settingsStyles.card} testID="host-tools-card">
        {rows.length === 0 ? (
          <Text style={settingsStyles.rowHint}>{t("settings.hostTools.unknown")}</Text>
        ) : (
          rows.map((row, index) => (
            <CapabilityRow
              key={row.id}
              serverId={serverId}
              id={row.id}
              label={row.label}
              capability={capabilities![row.id]!}
              first={index === 0}
            />
          ))
        )}
      </View>
    </SettingsSection>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  intro: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
    marginBottom: theme.spacing[3],
  },
  toolbar: { flexDirection: "row", marginBottom: theme.spacing[3] },
  warning: { fontSize: theme.fontSize.sm, color: theme.colors.statusWarning },
}));
