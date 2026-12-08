import { useCallback, useMemo, useState, type ReactElement } from "react";
import { Pressable, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { ChevronRight } from "lucide-react-native";
import { withUnistyles } from "react-native-unistyles";
import { mutedIconColorMapping } from "@/components/ui/icon-color";
import { useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { SettingsSection } from "@/screens/settings/settings-section";
import { useSessionStore } from "@/stores/session-store";
import { settingsStyles } from "@/styles/settings";
import { ICON_SIZE } from "@/styles/theme";
import { DaemonPasswordSheet } from "./daemon-password-sheet";

const ThemedChevronRight = withUnistyles(ChevronRight);

/**
 * Settings → Host → Pair device → Access (Paseo #11892): set, change or remove the daemon
 * password without restarting the host. The password gates Direct connections only; paired
 * devices (relay, Tailscale) keep their own authentication. Needs the host's
 * `daemonPasswordManagement` feature and both `daemon.manage` and `access.manage`.
 */
export function DaemonPasswordSection({ serverId }: { serverId: string }): ReactElement | null {
  const { t } = useTranslation();
  const isOnline = useHostRuntimeIsConnected(serverId);
  const serverInfo = useSessionStore((state) => state.sessions[serverId]?.serverInfo ?? null);
  const [sheetMode, setSheetMode] = useState<"set" | "change" | null>(null);
  const passwordConfigured = serverInfo?.passwordConfigured === true;
  const passwordManagedByEnv = serverInfo?.passwordManagedByEnv === true;
  const handleOpen = useCallback(() => {
    setSheetMode(passwordConfigured ? "change" : "set");
  }, [passwordConfigured]);
  const handleClose = useCallback(() => {
    setSheetMode(null);
  }, []);
  const accessibilityState = useMemo(
    () => ({ disabled: passwordManagedByEnv }),
    [passwordManagedByEnv],
  );

  // COMPAT(daemonPasswordManagement): added in v0.12.14 (Paseo v0.20.0), remove gate after 2027-06-15.
  const supported = serverInfo?.features?.daemonPasswordManagement === true;
  const canManage =
    !serverInfo?.permissions ||
    (serverInfo.permissions.includes("daemon.manage") &&
      serverInfo.permissions.includes("access.manage"));
  if (!isOnline || !supported || !canManage) {
    return null;
  }

  let summary: string;
  let hint: string;
  if (passwordManagedByEnv) {
    summary = t("daemonPassword.access.passwordEnvSummary");
    hint = t("daemonPassword.access.passwordEnvHint");
  } else if (passwordConfigured) {
    summary = t("daemonPassword.access.passwordSetSummary");
    hint = t("daemonPassword.access.passwordSetHint");
  } else {
    summary = t("daemonPassword.access.passwordNotSetSummary");
    hint = t("daemonPassword.access.passwordNotSetHint");
  }

  return (
    <>
      <SettingsSection title={t("daemonPassword.access.title")} testID="daemon-password-section">
        <View style={settingsStyles.card}>
          <Pressable
            style={settingsStyles.row}
            onPress={handleOpen}
            disabled={passwordManagedByEnv}
            accessibilityRole="button"
            accessibilityState={accessibilityState}
            testID="daemon-password-row"
          >
            <View style={settingsStyles.rowContent}>
              <Text style={settingsStyles.rowTitle}>
                {t("daemonPassword.access.passwordLabel")}
              </Text>
              <Text style={settingsStyles.rowHint}>{hint}</Text>
            </View>
            <Text style={settingsStyles.rowHint} testID="daemon-password-summary">
              {summary}
            </Text>
            {passwordManagedByEnv ? null : (
              <ThemedChevronRight size={ICON_SIZE.sm} uniProps={mutedIconColorMapping} />
            )}
          </Pressable>
        </View>
      </SettingsSection>
      <DaemonPasswordSheet
        serverId={serverId}
        visible={sheetMode !== null}
        initialMode={sheetMode ?? "set"}
        onClose={handleClose}
      />
    </>
  );
}
