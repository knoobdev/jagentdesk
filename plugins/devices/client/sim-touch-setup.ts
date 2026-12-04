import type { SimSignerAccount } from "@jagentdesk/protocol/simulator/rpc-schemas";
import { deviceErrorCopy } from "./sim-device-errors";

// Spec 27.4 / ADR-0033 decision 8: an iPhone's screen shows without WebDriverAgent; the first
// touch (or "Enable touch") sets WDA up in place, in one dialog: the saved Apple account is used,
// several are offered to choose from, none opens Add Apple ID right there. Pure steps, so the
// dialog is layout only.

export type TouchSetupStep =
  | { kind: "working"; message: string }
  | { kind: "choose_account"; accounts: SimSignerAccount[] }
  | { kind: "add_apple_id" }
  // ADR-0085: Sideload, which signs WebDriverAgent, is turned off on the host.
  | { kind: "sideload_off" }
  | { kind: "failed"; message: string }
  | { kind: "done" };

export const TOUCH_SETUP_STARTING: TouchSetupStep = {
  kind: "working",
  message: "Checking the Apple accounts saved on this host",
};

// What the dialog shows after one simulator/physical/prepare answer.
export function stepAfterPrepare(response: {
  error: string | null;
  accounts: SimSignerAccount[];
}): TouchSetupStep {
  if (!response.error) return { kind: "done" };
  if (response.error === "account_required" && response.accounts.length > 0) {
    return { kind: "choose_account", accounts: response.accounts };
  }
  if (response.error === "sideload_unavailable") return { kind: "sideload_off" };
  if (response.error === "no_apple_account" || response.error === "apple_account_required") {
    return { kind: "add_apple_id" };
  }
  return { kind: "failed", message: deviceErrorCopy(response.error) };
}

// A touch RPC answered this: the device needs touch set up first (the daemon checked, not the
// possibly stale readiness the app holds).
export function opensTouchSetup(error: string | null): boolean {
  return error === "wda_required";
}
