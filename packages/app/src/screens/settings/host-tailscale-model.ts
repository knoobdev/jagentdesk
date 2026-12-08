import {
  isTailscaleHostState,
  type TailscaleHostState,
  type TailscaleHostStatus,
} from "@jagentdesk/protocol/host-tsnet";
import type { ConfirmDialogInput } from "@/utils/confirm-dialog";

export type TailscaleChipVariant = "muted" | "success" | "error";

/** The one button of the section (15.12.1): its label is decided by the state. */
export type TailscaleHostAction = "sign_in" | "cancel" | "sign_out" | "start";

export interface TailscaleInfoRow {
  id: "nodeName" | "magicDnsName" | "tailnetAddress" | "tailnet" | "account";
  value: string;
  /** The value is the "MagicDNS is off" line, not a name to copy. */
  magicDnsOff?: boolean;
  copyable: boolean;
}

export interface TailscaleSectionModel {
  state: TailscaleHostState;
  chipKey: string;
  chipVariant: TailscaleChipVariant;
  hintKey: string;
  action: TailscaleHostAction | null;
  /** "Remote access is unavailable…" under the status row, for every state but running. */
  showRemoteUnavailable: boolean;
  rows: TailscaleInfoRow[];
}

const CHIP_VARIANT: Record<TailscaleHostState, TailscaleChipVariant> = {
  signed_out: "muted",
  needs_login: "muted",
  starting: "muted",
  running: "success",
  // Waiting for an admin is not an error (15.12.2): muted chip, no alert.
  needs_machine_auth: "muted",
  stopped: "error",
};

const ACTION: Record<TailscaleHostState, TailscaleHostAction | null> = {
  signed_out: "sign_in",
  needs_login: "cancel",
  starting: null,
  running: "sign_out",
  needs_machine_auth: "sign_out",
  stopped: "start",
};

// 15.12.1: the five info rows have no value yet in these states; they are not rendered.
const ROWLESS_STATES: ReadonlySet<TailscaleHostState> = new Set([
  "signed_out",
  "needs_login",
  "starting",
]);

function buildRows(status: TailscaleHostStatus): TailscaleInfoRow[] {
  const rows: TailscaleInfoRow[] = [];
  const push = (
    id: TailscaleInfoRow["id"],
    value: string | null | undefined,
    copyable: boolean,
  ) => {
    if (value) rows.push({ id, value, copyable });
  };
  push("nodeName", status.nodeName, false);
  if (status.magicDnsEnabled === false) {
    rows.push({ id: "magicDnsName", value: "", magicDnsOff: true, copyable: false });
  } else {
    push("magicDnsName", status.magicDnsName, true);
  }
  const ip = status.tailnetIps?.find((address) => !address.includes(":")) ?? status.tailnetIps?.[0];
  if (ip) {
    const host = ip.includes(":") ? `[${ip}]` : ip;
    push("tailnetAddress", status.port ? `${host}:${status.port}` : ip, true);
  }
  push("tailnet", status.tailnetName, false);
  push("account", status.account, false);
  return rows;
}

/**
 * What Settings → Host → Tailscale shows for `server_info.tailscale` (spec 15.12.2): exactly one
 * chip, one hint and at most one button. Null for a state this app does not know.
 */
export function buildTailscaleSectionModel(
  status: TailscaleHostStatus,
): TailscaleSectionModel | null {
  if (!isTailscaleHostState(status.state)) return null;
  const state = status.state;
  // 15.12.5: a node removed in the admin console waits for a new sign-in, not a browser window.
  const removed = state === "needs_login" && status.nodeRemoved === true;
  return {
    state,
    chipKey: `hostTailscale.chips.${state}`,
    chipVariant: CHIP_VARIANT[state],
    hintKey: removed ? "hostTailscale.hints.nodeRemoved" : `hostTailscale.hints.${state}`,
    action: removed ? "sign_in" : ACTION[state],
    showRemoteUnavailable: state !== "running",
    rows: ROWLESS_STATES.has(state) ? [] : buildRows(status),
  };
}

export const TAILSCALE_ACTION_LABEL_KEYS: Record<TailscaleHostAction, string> = {
  sign_in: "hostTailscale.actions.signIn",
  cancel: "hostTailscale.actions.cancel",
  sign_out: "hostTailscale.actions.signOut",
  start: "hostTailscale.actions.start",
};

/** 15.12.1 gives a hint to the Sign in and Sign out configurations of the button row only. */
export const TAILSCALE_ACTION_HINT_KEYS: Partial<Record<TailscaleHostAction, string>> = {
  sign_in: "hostTailscale.actions.signInHint",
  sign_out: "hostTailscale.actions.signOutHint",
};

/** What one press of the section's button needs from the app and the host. */
export interface TailscaleActionDeps {
  client: {
    loginTailscaleHost(): Promise<TailscaleHostStatus>;
    logoutTailscaleHost(): Promise<TailscaleHostStatus>;
  };
  /** The host is the desktop's own bundled daemon. */
  isLocalDesktopHost: boolean;
  hostLabel: string;
  t: (key: string, options?: Record<string, unknown>) => string;
  confirm: (input: ConfirmDialogInput) => Promise<boolean>;
  openSignInScreen: () => void;
  setTailnetMode: (mode: "tailnet" | "off") => Promise<void>;
  clearDesktopAuthKey: () => Promise<void>;
}

export type TailscaleActionOutcome = "done" | "cancelled" | "opened_sign_in";

/**
 * The button's behaviour by state (15.12.2-15.12.3). On the desktop's own daemon, sign-out (and
 * cancelling a sign-in) also turns the tailnet mode off and forgets a saved auth key, so the next
 * launch does not sign the host back in; Start turns it back on.
 */
export async function runTailscaleHostAction(
  action: TailscaleHostAction,
  deps: TailscaleActionDeps,
): Promise<TailscaleActionOutcome> {
  if (action === "sign_in" && deps.isLocalDesktopHost) {
    // The same sign-in screen as the first run (05.2.3).
    deps.openSignInScreen();
    return "opened_sign_in";
  }
  if (action === "sign_out") {
    const confirmed = await deps.confirm({
      title: deps.t("hostTailscale.signOutDialog.title"),
      message: deps.t("hostTailscale.signOutDialog.message", { hostLabel: deps.hostLabel }),
      confirmLabel: deps.t("hostTailscale.signOutDialog.confirm"),
      cancelLabel: deps.t("hostTailscale.signOutDialog.cancel"),
      destructive: true,
    });
    if (!confirmed) return "cancelled";
  }
  if (action === "sign_out" || action === "cancel") {
    await deps.client.logoutTailscaleHost();
    if (deps.isLocalDesktopHost) {
      await deps.setTailnetMode("off");
      await deps.clearDesktopAuthKey();
    }
    return "done";
  }
  await deps.client.loginTailscaleHost();
  if (deps.isLocalDesktopHost) await deps.setTailnetMode("tailnet");
  return "done";
}

/** What one flip of the host page's "Enable Tailscale" switch needs (spec 15.12, 2026-12-07). */
export interface TailscaleSwitchDeps {
  client: { setTailscaleHostEnabled(enabled: boolean): Promise<TailscaleHostStatus> };
  /** The node as the host last reported it. */
  status: TailscaleHostStatus;
  /** The host is the desktop's own bundled daemon. */
  isLocalDesktopHost: boolean;
  openSignInScreen: () => void;
  setTailnetMode: (mode: "tailnet" | "off") => Promise<void>;
  /**
   * Lets this client add the host's Tailscale connection again. A removed connection stays
   * removed until the user adds a connection or turns this switch back on.
   */
  allowTailnetConnections: () => Promise<void>;
}

export type TailscaleSwitchOutcome = "done" | "opened_sign_in";

/** The switch's position: on while the node runs, off once stopped or never signed in. */
export function isTailscaleSwitchOn(status: TailscaleHostStatus): boolean {
  if (status.enabled !== undefined) return status.enabled;
  return status.state !== "stopped" && status.state !== "signed_out";
}

/**
 * Off stops the node and keeps its login; on starts it (Settings "Start"). On the desktop's own
 * daemon the tailnet mode follows the switch, so the next launch neither asks for a sign-in nor
 * turns the node back on. A host with no login opens the sign-in screen there instead.
 */
export async function runTailscaleSwitch(
  enabled: boolean,
  deps: TailscaleSwitchDeps,
): Promise<TailscaleSwitchOutcome> {
  if (!enabled) {
    await deps.client.setTailscaleHostEnabled(false);
    if (deps.isLocalDesktopHost) await deps.setTailnetMode("off");
    return "done";
  }
  await deps.allowTailnetConnections();
  if (deps.isLocalDesktopHost && deps.status.state === "signed_out") {
    deps.openSignInScreen();
    return "opened_sign_in";
  }
  await deps.client.setTailscaleHostEnabled(true);
  if (deps.isLocalDesktopHost) await deps.setTailnetMode("tailnet");
  return "done";
}
