import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { AdaptiveModalSheet, type SheetHeader } from "@/components/adaptive-modal-sheet";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { settingsStyles } from "@/styles/settings";
import {
  pluginExecutionApprovals,
  usePluginExecutionApprovalBypass,
  usePluginExecutionBypassDisableUnsaved,
} from "./index";

// Ported from Paseo #11717 (settings-screen.tsx `PluginExecutionBypassRow`): Settings → General
// can turn off the once-per-host prompt before an installed plugin's client code runs. Plugins
// that ship with JAgentDesk never ask, so this only affects plugins installed on a host.
export function PluginExecutionBypassRow() {
  const { t } = useTranslation();
  const bypass = usePluginExecutionApprovalBypass();
  const disableUnsaved = usePluginExecutionBypassDisableUnsaved();
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const persistBypass = useCallback(
    async (enabled: boolean) => {
      setSaving(true);
      setSaveError(null);
      try {
        await pluginExecutionApprovals.setBypassEnabled(enabled);
      } catch {
        if (!mountedRef.current) return;
        setSaveError(t("common.errors.unableToSave"));
      } finally {
        if (mountedRef.current) {
          setSaving(false);
        }
      }
    },
    [t],
  );

  const handleChange = useCallback(
    (enabled: boolean) => {
      if (enabled) {
        setConfirming(true);
        return;
      }
      void persistBypass(false);
    },
    [persistBypass],
  );

  const handleCancel = useCallback(() => {
    setConfirming(false);
  }, []);

  const handleConfirm = useCallback(() => {
    setConfirming(false);
    void persistBypass(true);
  }, [persistBypass]);

  const handleRetryDisable = useCallback(() => {
    void persistBypass(false);
  }, [persistBypass]);

  const confirmHeader = useMemo<SheetHeader>(
    () => ({ title: t("settings.general.pluginExecutionBypass.confirmTitle") }),
    [t],
  );

  const label = t("settings.general.pluginExecutionBypass.label");
  const visibleError = saveError ?? (disableUnsaved ? t("common.errors.unableToSave") : null);

  return (
    <>
      <View style={rowStyle} testID="settings-plugin-execution-bypass-row">
        <View style={settingsStyles.rowContent}>
          <Text style={settingsStyles.rowTitle}>{label}</Text>
          <Text style={settingsStyles.rowHint}>
            {t("settings.general.pluginExecutionBypass.description")}
          </Text>
          {visibleError ? <Text style={settingsStyles.rowError}>{visibleError}</Text> : null}
        </View>
        <View style={styles.controls}>
          {disableUnsaved ? (
            <Button variant="outline" size="sm" onPress={handleRetryDisable} disabled={saving}>
              {t("common.actions.retry")}
            </Button>
          ) : null}
          <Switch
            value={bypass === true}
            onValueChange={handleChange}
            disabled={saving || bypass === null}
            accessibilityLabel={label}
          />
        </View>
      </View>
      {confirming ? (
        <AdaptiveModalSheet
          header={confirmHeader}
          visible
          onClose={handleCancel}
          testID="plugin-execution-bypass-confirm-modal"
        >
          <Text style={styles.confirmText}>
            {t("settings.general.pluginExecutionBypass.confirmMessage")}
          </Text>
          <View style={styles.confirmActions}>
            <Button variant="secondary" style={FLEX_1_STYLE} onPress={handleCancel}>
              {t("common.actions.cancel")}
            </Button>
            <Button
              variant="destructive"
              style={FLEX_1_STYLE}
              onPress={handleConfirm}
              testID="plugin-execution-bypass-confirm"
            >
              {t("settings.general.pluginExecutionBypass.confirmAction")}
            </Button>
          </View>
        </AdaptiveModalSheet>
      ) : null}
    </>
  );
}

const rowStyle = [settingsStyles.row, settingsStyles.rowBorder];

const FLEX_1_STYLE = { flex: 1 } as const;

const styles = StyleSheet.create((theme) => ({
  controls: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  confirmText: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
  },
  confirmActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    marginTop: theme.spacing[4],
  },
}));
