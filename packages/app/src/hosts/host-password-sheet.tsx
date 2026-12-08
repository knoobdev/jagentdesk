import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Eye, EyeOff, KeyRound } from "lucide-react-native";
import { StyleSheet } from "react-native-unistyles";
import { AdaptiveModalSheet, type SheetHeader } from "@/components/adaptive-modal-sheet";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FormTextInput } from "@/components/ui/form-field";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useHostMutations, useHostRuntimeSnapshot, useHosts } from "@/runtime/host-runtime";
import {
  nextHostPasswordSheetPhase,
  resolveHostPasswordRefusal,
  useHostPasswordSheetStore,
  type HostPasswordRefusal,
  type HostPasswordSheetPhase,
} from "./host-password-refusal";

function useHostLabel(serverId: string): string {
  const hosts = useHosts();
  return hosts.find((entry) => entry.serverId === serverId)?.label ?? serverId;
}

const FLEX_ONE_STYLE = { flex: 1 } as const;
const SNAP_POINTS: string[] = ["52%", "80%"];

/** The refusal of the host's current Direct connection, or null while it is not refused. */
export function useHostPasswordRefusal(serverId: string): HostPasswordRefusal | null {
  const snapshot = useHostRuntimeSnapshot(serverId);
  return resolveHostPasswordRefusal({
    connectionStatus: snapshot?.connectionStatus,
    lastError: snapshot?.lastError,
  });
}

function refusalTitle(refusal: HostPasswordRefusal | null, t: TFunction): string {
  return refusal === "incorrect_password"
    ? t("hostPasswordRefusal.incorrectTitle")
    : t("hostPasswordRefusal.requiredTitle");
}

/**
 * Shown where a host's refusal is visible (the workspace), so the user re-enters a rotated
 * password without leaving it. Renders nothing while the host is not refusing its password.
 */
export function HostPasswordRefusalBanner({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const refusal = useHostPasswordRefusal(serverId);
  const hostName = useHostLabel(serverId);
  const openSheet = useHostPasswordSheetStore((state) => state.open);
  const handleOpen = useCallback(() => openSheet(serverId), [openSheet, serverId]);
  if (!refusal) return null;
  return (
    <View style={styles.banner}>
      <Alert
        variant="error"
        title={refusalTitle(refusal, t)}
        description={t("hostPasswordRefusal.description", { hostName })}
        testID="host-password-refusal-banner"
      >
        <Button
          size="sm"
          variant="default"
          leftIcon={KeyRound}
          onPress={handleOpen}
          testID="host-password-refusal-enter"
        >
          {t("hostPasswordRefusal.enterAction")}
        </Button>
      </Alert>
    </View>
  );
}

/** Mounted once at the app root; opens for the host in `useHostPasswordSheetStore`. */
export function HostPasswordSheetHost() {
  const serverId = useHostPasswordSheetStore((state) => state.serverId);
  const close = useHostPasswordSheetStore((state) => state.close);
  if (!serverId) return null;
  return <HostPasswordSheet key={serverId} serverId={serverId} onClose={close} />;
}

function HostPasswordSheet({ serverId, onClose }: { serverId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const isCompact = useIsCompactFormFactor();
  const fieldSize = isCompact ? "md" : "sm";
  const snapshot = useHostRuntimeSnapshot(serverId);
  const hostName = useHostLabel(serverId);
  const { setHostDirectPassword } = useHostMutations();
  const refusal = resolveHostPasswordRefusal({
    connectionStatus: snapshot?.connectionStatus,
    lastError: snapshot?.lastError,
  });
  const openedWithRefusal = useRef(refusal);
  const passwordRef = useRef("");
  const [showPassword, setShowPassword] = useState(false);
  const [emptyError, setEmptyError] = useState(false);
  const [phase, setPhase] = useState<HostPasswordSheetPhase>({ kind: "editing", error: null });
  const clientGeneration = snapshot?.clientGeneration ?? 0;
  const connectionStatus = snapshot?.connectionStatus;

  useEffect(() => {
    const next = nextHostPasswordSheetPhase({
      phase,
      connectionStatus,
      clientGeneration,
      refusal,
    });
    if (next === "connected") {
      onClose();
      return;
    }
    if (next !== phase) setPhase(next);
  }, [clientGeneration, connectionStatus, onClose, phase, refusal]);

  const handleChangeText = useCallback((value: string) => {
    passwordRef.current = value;
    setEmptyError(false);
  }, []);
  const handleToggleShow = useCallback(() => setShowPassword((value) => !value), []);
  const handleSubmit = useCallback(() => {
    if (phase.kind === "submitted") return;
    const password = passwordRef.current;
    if (password.length === 0) {
      setEmptyError(true);
      return;
    }
    setPhase({ kind: "submitted", clientGeneration });
    void setHostDirectPassword(serverId, password).catch(() => {
      setPhase({ kind: "editing", error: null });
    });
  }, [clientGeneration, phase.kind, serverId, setHostDirectPassword]);

  const header = useMemo<SheetHeader>(
    () => ({ title: refusalTitle(openedWithRefusal.current, t) }),
    [t],
  );
  const submitting = phase.kind === "submitted";
  let fieldError: string | null = null;
  if (emptyError) fieldError = t("hostPasswordRefusal.errors.required");
  else if (phase.kind === "editing" && phase.error === "incorrect_password")
    fieldError = t("hostPasswordRefusal.errors.incorrect");
  else if (phase.kind === "editing" && phase.error === "password_required")
    fieldError = t("hostPasswordRefusal.errors.required");

  return (
    <AdaptiveModalSheet
      header={header}
      visible
      onClose={onClose}
      snapPoints={SNAP_POINTS}
      desktopMaxWidth={420}
      testID="host-password-sheet"
    >
      <View style={styles.form}>
        <Alert variant="info" description={t("hostPasswordRefusal.description", { hostName })} />
        <Field label={t("hostPasswordRefusal.fieldLabel")} error={fieldError}>
          <View style={styles.passwordRow}>
            <View style={styles.passwordInputWrap}>
              <FormTextInput
                onChangeText={handleChangeText}
                onSubmitEditing={handleSubmit}
                secureTextEntry={!showPassword}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
                autoFocus
                editable={!submitting}
                invalid={fieldError !== null}
                size={fieldSize}
                returnKeyType="done"
                testID="host-password-input"
              />
            </View>
            <Button
              variant="outline"
              size={fieldSize}
              leftIcon={showPassword ? EyeOff : Eye}
              onPress={handleToggleShow}
              disabled={submitting}
              accessibilityLabel={
                showPassword ? t("daemonPassword.password.hide") : t("daemonPassword.password.show")
              }
            />
          </View>
        </Field>
        <View style={styles.actions}>
          <Button
            variant="secondary"
            style={FLEX_ONE_STYLE}
            onPress={onClose}
            testID="host-password-cancel"
          >
            {t("common.actions.cancel")}
          </Button>
          <Button
            variant="default"
            style={FLEX_ONE_STYLE}
            loading={submitting}
            disabled={submitting}
            onPress={handleSubmit}
            testID="host-password-submit"
          >
            {submitting
              ? t("hostPasswordRefusal.connecting")
              : t("hostPasswordRefusal.connectAction")}
          </Button>
        </View>
      </View>
    </AdaptiveModalSheet>
  );
}

const styles = StyleSheet.create((theme) => ({
  banner: {
    paddingHorizontal: theme.spacing[3],
    paddingTop: theme.spacing[2],
  },
  form: {
    gap: theme.spacing[4],
  },
  passwordRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  passwordInputWrap: {
    flex: 1,
    minWidth: 0,
  },
  actions: {
    flexDirection: "row",
    gap: theme.spacing[3],
    marginTop: theme.spacing[1],
  },
}));
