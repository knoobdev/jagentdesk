import { describe, expect, test } from "vitest";
import {
  DAEMON_PASSWORD_MAX_BYTES,
  DAEMON_PASSWORD_MIN_CHARS,
  openDaemonPasswordForm,
} from "./daemon-password-form-model";

describe("daemon password form model", () => {
  test("set mode validates min 8 chars, max 72 UTF-8 bytes, and confirmation match", () => {
    const form = openDaemonPasswordForm({
      mode: "set",
      isLocalCredential: false,
    });
    expect(form.getState()).toMatchObject({
      step: "set",
      isLocalCredential: false,
      submitting: false,
    });

    // 7 chars fails min length.
    form.setNewPassword("1234567");
    form.setConfirmPassword("1234567");
    expect(form.beginSubmit()).toEqual({ valid: false });
    expect(form.getState().fieldErrors.newPassword).toBe("too_short");

    // 8 chars with mismatch fails confirm.
    form.setNewPassword("12345678");
    form.setConfirmPassword("87654321");
    expect(form.beginSubmit()).toEqual({ valid: false });
    expect(form.getState().fieldErrors.newPassword).toBeNull();
    expect(form.getState().fieldErrors.confirmPassword).toBe("mismatch");

    // 73 UTF-8 bytes fails (including multibyte UTF-8 under 72 chars).
    const over72Bytes = "🔐".repeat(19); // 76 UTF-8 bytes
    expect(over72Bytes.length).toBeLessThan(DAEMON_PASSWORD_MAX_BYTES);
    form.setNewPassword(over72Bytes);
    form.setConfirmPassword(over72Bytes);
    expect(form.beginSubmit()).toEqual({ valid: false });
    expect(form.getState().fieldErrors.newPassword).toBe("too_long");

    // Exact 72 UTF-8 bytes succeeds.
    const exact72 = "a".repeat(DAEMON_PASSWORD_MAX_BYTES);
    form.setNewPassword(exact72);
    form.setConfirmPassword(exact72);
    expect(form.beginSubmit()).toEqual({
      valid: true,
      payload: { password: exact72 },
    });
    expect(form.getState().submitting).toBe(true);
    form.finishSubmitSuccess();
    expect(form.getState().submitting).toBe(false);

    // Exact 8 chars succeeds.
    const exact8 = "a".repeat(DAEMON_PASSWORD_MIN_CHARS);
    form.setNewPassword(exact8);
    form.setConfirmPassword(exact8);
    expect(form.beginSubmit()).toEqual({
      valid: true,
      payload: { password: exact8 },
    });
  });

  test("change mode requires current password on remote sessions and maps server incorrect_password to field error", () => {
    const form = openDaemonPasswordForm({
      mode: "change",
      isLocalCredential: false,
    });

    form.setNewPassword("new-secret-123");
    form.setConfirmPassword("new-secret-123");
    expect(form.beginSubmit()).toEqual({ valid: false });
    expect(form.getState().fieldErrors.currentPassword).toBe("current_password_required");

    form.setCurrentPassword("wrong-current");
    expect(form.beginSubmit()).toEqual({
      valid: true,
      payload: { password: "new-secret-123", currentPassword: "wrong-current" },
    });

    form.finishSubmitError({
      code: "incorrect_password",
      message: "Current password is incorrect",
    });
    expect(form.getState().submitting).toBe(false);
    expect(form.getState().fieldErrors.currentPassword).toBe("incorrect_password");
    expect(form.getState().submitError).toBeNull();
    // Preserves inputs so the user does not retype.
    expect(form.getState().newPassword).toBe("new-secret-123");
    expect(form.getState().confirmPassword).toBe("new-secret-123");

    // Network/generic error goes to submitError.
    form.finishSubmitError({ message: "Network timeout" });
    expect(form.getState().submitError).toBe("Network timeout");
  });

  test("change mode omits currentPassword on local-credential sessions", () => {
    const form = openDaemonPasswordForm({
      mode: "change",
      isLocalCredential: true,
    });

    form.setNewPassword("recovered-secret");
    form.setConfirmPassword("recovered-secret");
    expect(form.beginSubmit()).toEqual({
      valid: true,
      payload: { password: "recovered-secret" },
    });
  });

  test("remote remove step seeds currentPassword from change step and submits password=null", () => {
    const form = openDaemonPasswordForm({
      mode: "change",
      isLocalCredential: false,
    });
    form.setCurrentPassword("my-current-pw");
    form.enterRemoveStep();
    expect(form.getState().step).toBe("remove");
    expect(form.getState().currentPassword).toBe("my-current-pw");

    expect(form.beginSubmit()).toEqual({
      valid: true,
      payload: { password: null, currentPassword: "my-current-pw" },
    });

    form.finishSubmitError({
      code: "incorrect_password",
      message: "Current password is incorrect",
    });
    expect(form.getState().fieldErrors.currentPassword).toBe("incorrect_password");

    form.backToChangeStep();
    expect(form.getState().step).toBe("change");
  });
});
