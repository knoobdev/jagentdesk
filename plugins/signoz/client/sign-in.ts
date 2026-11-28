import type { DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import type { SignozConnection } from "@jagentdesk/protocol/signoz/rpc-schemas";
import {
  getDesktopHost,
  type DesktopSignozBridge,
} from "../../../packages/app/src/plugins/builtin/host-api";

// "Sign in with browser" (spec 43.1): the desktop opens the SigNoz login page in a throwaway
// window and returns the session pair; this hands it straight to the daemon, which verifies and
// stores it. The pair is not kept anywhere in the app.

export function getSignozSignInBridge(): DesktopSignozBridge | null {
  return getDesktopHost()?.signoz ?? null;
}

export type SignozSignInOutcome =
  | { ok: true; connection: SignozConnection | null }
  | { ok: false; cancelled: boolean; message: string };

export async function runBrowserSignIn(
  client: DaemonClient,
  bridge: DesktopSignozBridge,
  connection: { id: string; url: string },
): Promise<SignozSignInOutcome> {
  const result = await bridge.browserSignIn({ url: connection.url });
  if (!result.ok) {
    return { ok: false, cancelled: result.errorCode === "cancelled", message: result.message };
  }
  const complete = await client.signoz("signoz.auth.browser_complete.request", {
    id: connection.id,
    accessToken: result.accessToken,
    refreshToken: result.refreshToken,
  });
  if (complete.error) return { ok: false, cancelled: false, message: complete.error };
  return { ok: true, connection: complete.connection };
}
