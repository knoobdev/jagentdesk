import type { DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import type { SentryConnection } from "@jagentdesk/protocol/sentry/rpc-schemas";
import {
  getDesktopHost,
  type DesktopSentryBridge,
} from "../../../packages/app/src/plugins/builtin/host-api";

// "Sign in with browser" (spec 44.1, ADR-0070 §2): the daemon starts the OAuth flow (device grant,
// or code + PKCE on a loopback port) and returns the Sentry page to open; the desktop opens it in
// the system browser, where the user only approves. The token goes from Sentry to the daemon and
// never through the app.

export function getSentrySignInBridge(): DesktopSentryBridge | null {
  return getDesktopHost()?.sentry ?? null;
}

export type SentrySignInOutcome =
  | { ok: true; connection: SentryConnection | null }
  | { ok: false; cancelled: boolean; message: string };

export interface SentrySignInHandle {
  flowId: string | null;
  /** Shown while waiting: the code on the Sentry page should match it. */
  userCode: string | null;
  result: Promise<SentrySignInOutcome>;
}

export async function startBrowserSignIn(
  client: DaemonClient,
  bridge: DesktopSentryBridge,
  connectionId: string,
): Promise<SentrySignInHandle> {
  const started = await client.sentry("sentry.auth.browser_start.request", { id: connectionId });
  if (started.error || !started.flowId || !started.openUrl) {
    return {
      flowId: null,
      userCode: null,
      result: Promise.resolve({
        ok: false,
        cancelled: false,
        message: started.error ?? "Sentry did not start the sign-in",
      }),
    };
  }
  const flowId = started.flowId;
  const result = new Promise<SentrySignInOutcome>((resolve) => {
    const off = client.on("sentry.auth.browser.finished", (message) => {
      if (message.payload.flowId !== flowId) return;
      off();
      resolve(
        message.payload.ok
          ? { ok: true, connection: message.payload.connection }
          : {
              ok: false,
              cancelled:
                message.payload.errorCode === "cancelled" ||
                message.payload.errorCode === "timeout",
              message: message.payload.error ?? "Sign-in failed",
            },
      );
    });
  });
  await bridge.openSignIn(started.openUrl);
  return { flowId, userCode: started.userCode, result };
}

export async function cancelBrowserSignIn(client: DaemonClient, flowId: string): Promise<void> {
  await client.sentry("sentry.auth.browser_cancel.request", { flowId });
}
