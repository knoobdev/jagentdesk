import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { View } from "react-native";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Eye, EyeOff } from "lucide-react-native";
import { StyleSheet } from "react-native-unistyles";
import { DaemonRpcError } from "@jagentdesk/client";
import { AdaptiveModalSheet, type SheetHeader } from "@/components/adaptive-modal-sheet";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FormTextInput } from "@/components/ui/form-field";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useToast } from "@/contexts/toast-context";
import { useHostMutations, useHostRuntimeClient } from "@/runtime/host-runtime";
import {
  openDaemonPasswordForm,
  type DaemonPasswordFieldErrorCode,
  type DaemonPasswordFormModel,
} from "./daemon-password-form-model";

const FLEX_ONE_STYLE = { flex: 1 } as const;
const SNAP_POINTS: string[] = ["72%", "92%"];

function translateFieldError(
  code: DaemonPasswordFieldErrorCode | null,
  t: TFunction,
): string | null {
  switch (code) {
    case "current_password_required":
      return t("daemonPassword.password.errors.currentRequired");
    case "incorrect_password":
      return t("daemonPassword.password.errors.currentIncorrect");
    case "too_short":
      return t("daemonPassword.password.errors.tooShort");
    case "too_long":
    case "invalid_password":
      return t("daemonPassword.password.errors.tooLong");
    case "mismatch":
      return t("daemonPassword.password.errors.mismatch");
    default:
      return null;
  }
}

function formatSuccessToast(
  action: "set" | "change" | "remove",
  disconnectedSessionCount: number,
  t: TFunction,
): string {
  if (action === "remove") {
    return t("daemonPassword.password.toast.removed");
  }
  if (action === "set") {
    if (disconnectedSessionCount === 1) {
      return t("daemonPassword.password.toast.setDisconnectedOne");
    }
    if (disconnectedSessionCount > 1) {
      return t("daemonPassword.password.toast.setDisconnectedOther", {
        count: disconnectedSessionCount,
      });
    }
    return t("daemonPassword.password.toast.set");
  }
  if (disconnectedSessionCount === 1) {
    return t("daemonPassword.password.toast.updatedDisconnectedOne");
  }
  if (disconnectedSessionCount > 1) {
    return t("daemonPassword.password.toast.updatedDisconnectedOther", {
      count: disconnectedSessionCount,
    });
  }
  return t("daemonPassword.password.toast.updated");
}

function extractRpcError(
  error: unknown,
  fallbackMessage: string,
): {
  code?: string;
  message: string;
} {
  if (error instanceof DaemonRpcError) {
    return { code: error.code, message: error.userMessage || error.message };
  }
  if (error instanceof Error) {
    return { message: error.message || fallbackMessage };
  }
  return { message: fallbackMessage };
}

function resolvePrimaryButtonLabel(
  step: "set" | "change" | "remove",
  submitting: boolean,
  t: TFunction,
): string {
  if (step === "set") {
    return submitting
      ? t("daemonPassword.password.setting")
      : t("daemonPassword.password.setAction");
  }
  if (step === "change") {
    return submitting
      ? t("daemonPassword.password.saving")
      : t("daemonPassword.password.saveAction");
  }
  return submitting
    ? t("daemonPassword.password.removing")
    : t("daemonPassword.password.removeAction");
}

function DaemonPasswordStepBanner({
  step,
  t,
}: {
  step: "set" | "change" | "remove";
  t: TFunction;
}) {
  if (step === "remove") {
    return (
      <Alert
        variant="warning"
        description={t("daemonPassword.password.removeWarning")}
        testID="daemon-password-remove-warning"
      />
    );
  }
  return (
    <Alert
      variant="info"
      description={
        step === "set"
          ? t("daemonPassword.password.setInfo")
          : t("daemonPassword.password.changeInfo")
      }
      testID="daemon-password-info"
    />
  );
}

interface PasswordInputFieldProps {
  label: string;
  initialValue: string;
  showPassword: boolean;
  onChangeText: (value: string) => void;
  onToggleShow: () => void;
  onSubmitEditing?: () => void;
  error: string | null;
  disabled: boolean;
  autoFocus?: boolean;
  size: "sm" | "md";
  returnKeyType?: "next" | "done";
  testID: string;
}

function PasswordInputField({
  label,
  initialValue,
  showPassword,
  onChangeText,
  onToggleShow,
  onSubmitEditing,
  error,
  disabled,
  autoFocus,
  size,
  returnKeyType = "next",
  testID,
}: PasswordInputFieldProps) {
  const { t } = useTranslation();

  return (
    <Field label={label} error={error} testID={`${testID}-field`}>
      <View style={styles.passwordRow}>
        <View style={styles.passwordInputWrap}>
          <FormTextInput
            defaultValue={initialValue}
            onChangeText={onChangeText}
            onSubmitEditing={onSubmitEditing}
            secureTextEntry={!showPassword}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            autoFocus={autoFocus}
            editable={!disabled}
            invalid={Boolean(error)}
            size={size}
            returnKeyType={returnKeyType}
            testID={testID}
          />
        </View>
        <Button
          variant="outline"
          size={size}
          leftIcon={showPassword ? EyeOff : Eye}
          onPress={onToggleShow}
          disabled={disabled}
          accessibilityLabel={
            showPassword ? t("daemonPassword.password.hide") : t("daemonPassword.password.show")
          }
          testID={`${testID}-toggle`}
        />
      </View>
    </Field>
  );
}

export interface DaemonPasswordFormContentProps {
  serverId: string;
  initialMode: "set" | "change";
  model?: DaemonPasswordFormModel;
  onCancel: () => void;
  onCompleted: () => void;
}

export function DaemonPasswordFormContent({
  serverId,
  initialMode,
  model: externalModel,
  onCancel,
  onCompleted,
}: DaemonPasswordFormContentProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const isCompact = useIsCompactFormFactor();
  const fieldSize = isCompact ? "md" : "sm";
  const client = useHostRuntimeClient(serverId);
  const { setHostDirectPassword } = useHostMutations();

  // JAgentDesk has no local credential: changing or removing a password always proves the
  // current one.
  const [internalModel] = useState(() =>
    openDaemonPasswordForm({
      mode: initialMode,
      isLocalCredential: false,
    }),
  );
  const model = externalModel ?? internalModel;
  const state = useSyncExternalStore(model.subscribe, model.getState, model.getState);

  const executeMutation = useCallback(
    async (
      action: "set" | "change" | "remove",
      payload: {
        password: string | null;
        currentPassword?: string;
      },
    ) => {
      if (!client) {
        model.finishSubmitError({ message: t("workspace.terminal.hostDisconnected") });
        return;
      }
      try {
        const result = await client.setDaemonPassword(payload);
        // This device keeps its session; its Direct routes reconnect with the new password.
        await setHostDirectPassword(serverId, payload.password);
        model.finishSubmitSuccess();
        toast.show(formatSuccessToast(action, result.disconnectedSessionCount, t), {
          variant: "success",
        });
        onCompleted();
      } catch (error) {
        model.finishSubmitError(extractRpcError(error, t("common.errors.unableToSave")));
      }
    },
    [client, model, onCompleted, serverId, setHostDirectPassword, t, toast],
  );

  const handleSubmit = useCallback(() => {
    const attempt = model.beginSubmit();
    if (!attempt.valid) return;
    void executeMutation(state.step, attempt.payload);
  }, [executeMutation, model, state.step]);

  const handleRequestRemove = useCallback(() => {
    if (state.submitting) return;
    model.enterRemoveStep();
  }, [model, state.submitting]);

  const showCurrentPassword =
    (state.step === "change" || state.step === "remove") && !state.isLocalCredential;
  const primaryLabel = resolvePrimaryButtonLabel(state.step, state.submitting, t);

  return (
    <View style={styles.form} testID={`daemon-password-form-${state.step}`}>
      <DaemonPasswordStepBanner step={state.step} t={t} />

      {showCurrentPassword ? (
        <PasswordInputField
          key={`current-${state.step}`}
          label={t("daemonPassword.password.fields.current")}
          initialValue={state.currentPassword}
          showPassword={state.showCurrentPassword}
          onChangeText={model.setCurrentPassword}
          onToggleShow={model.toggleShowCurrentPassword}
          onSubmitEditing={state.step === "remove" ? handleSubmit : undefined}
          error={translateFieldError(state.fieldErrors.currentPassword, t)}
          disabled={state.submitting}
          autoFocus
          size={fieldSize}
          returnKeyType={state.step === "remove" ? "done" : "next"}
          testID="daemon-password-current-input"
        />
      ) : null}

      {state.step !== "remove" ? (
        <>
          <PasswordInputField
            key={`new-${state.step}`}
            label={t("daemonPassword.password.fields.new")}
            initialValue={state.newPassword}
            showPassword={state.showNewPassword}
            onChangeText={model.setNewPassword}
            onToggleShow={model.toggleShowNewPassword}
            error={translateFieldError(state.fieldErrors.newPassword, t)}
            disabled={state.submitting}
            autoFocus={!showCurrentPassword}
            size={fieldSize}
            testID="daemon-password-new-input"
          />
          <PasswordInputField
            key={`confirm-${state.step}`}
            label={
              state.step === "set"
                ? t("daemonPassword.password.fields.confirm")
                : t("daemonPassword.password.fields.confirmNew")
            }
            initialValue={state.confirmPassword}
            showPassword={state.showConfirmPassword}
            onChangeText={model.setConfirmPassword}
            onToggleShow={model.toggleShowConfirmPassword}
            onSubmitEditing={handleSubmit}
            error={translateFieldError(state.fieldErrors.confirmPassword, t)}
            disabled={state.submitting}
            size={fieldSize}
            returnKeyType="done"
            testID="daemon-password-confirm-input"
          />
        </>
      ) : null}

      {state.submitError ? (
        <Alert
          variant="error"
          description={state.submitError}
          testID="daemon-password-submit-error"
        />
      ) : null}

      <View style={styles.actions}>
        <Button
          variant="secondary"
          style={FLEX_ONE_STYLE}
          onPress={state.step === "remove" ? model.backToChangeStep : onCancel}
          disabled={state.submitting}
          testID="daemon-password-cancel-button"
        >
          {t("common.actions.cancel")}
        </Button>
        <Button
          variant={state.step === "remove" ? "destructive" : "default"}
          style={FLEX_ONE_STYLE}
          loading={state.submitting}
          disabled={state.submitting}
          onPress={handleSubmit}
          testID="daemon-password-submit-button"
        >
          {primaryLabel}
        </Button>
      </View>

      {state.step === "change" ? (
        <View style={styles.removeSection}>
          <View style={styles.divider} />
          <Button
            variant="ghost"
            onPress={handleRequestRemove}
            disabled={state.submitting}
            textStyle={styles.removeButtonText}
            testID="daemon-password-remove-trigger"
          >
            {t("daemonPassword.password.removeAction")}
          </Button>
        </View>
      ) : null}
    </View>
  );
}

export interface DaemonPasswordSheetProps {
  serverId: string;
  visible: boolean;
  initialMode: "set" | "change";
  onClose: () => void;
}

export function DaemonPasswordSheet({
  serverId,
  visible,
  initialMode,
  onClose,
}: DaemonPasswordSheetProps) {
  if (!visible) return null;
  return (
    <DaemonPasswordSheetOpen
      key={`${serverId}:${initialMode}`}
      serverId={serverId}
      initialMode={initialMode}
      onClose={onClose}
    />
  );
}

function DaemonPasswordSheetOpen({
  serverId,
  initialMode,
  onClose,
}: Omit<DaemonPasswordSheetProps, "visible">) {
  const { t } = useTranslation();
  const [model] = useState(() =>
    openDaemonPasswordForm({
      mode: initialMode,
      isLocalCredential: false,
    }),
  );
  const state = useSyncExternalStore(model.subscribe, model.getState, model.getState);

  const handleClose = useCallback(() => {
    if (state.submitting) return;
    onClose();
  }, [onClose, state.submitting]);

  const header = useMemo<SheetHeader>(() => {
    if (state.step === "remove") {
      return {
        title: t("daemonPassword.password.removeTitle"),
        back: {
          onPress: model.backToChangeStep,
          label: t("common.actions.back"),
        },
      };
    }
    return {
      title:
        state.step === "set"
          ? t("daemonPassword.password.setTitle")
          : t("daemonPassword.password.changeTitle"),
    };
  }, [model.backToChangeStep, state.step, t]);

  return (
    <AdaptiveModalSheet
      header={header}
      visible
      onClose={handleClose}
      snapPoints={SNAP_POINTS}
      desktopMaxWidth={440}
      testID="daemon-password-sheet"
    >
      <DaemonPasswordFormContent
        serverId={serverId}
        initialMode={initialMode}
        model={model}
        onCancel={handleClose}
        onCompleted={onClose}
      />
    </AdaptiveModalSheet>
  );
}

const styles = StyleSheet.create((theme) => ({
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
  removeSection: {
    gap: theme.spacing[3],
    marginTop: theme.spacing[1],
  },
  divider: {
    height: theme.borderWidth[1],
    backgroundColor: theme.colors.border,
  },
  removeButtonText: {
    color: theme.colors.destructive,
  },
}));
