import type pino from "pino";
import {
  normalizeNotificationPreferences,
  shouldDeliverNotification,
  type NotificationKind,
  type NotificationPreferences,
  type NotificationPreferencesInput,
} from "@jagentdesk/protocol/notification-preferences";

import { PushService, type PushPayload } from "./push-service.js";
import { PushTokenStore } from "./token-store.js";

export type { PushPayload };

const PUSH_TOKEN_LEASE_MS = 48 * 60 * 60 * 1000;

// COMPAT(pushNotificationPreferences): added in v0.18.0, remove after 2027-06-01.
// Mobile apps predating notification preferences cannot opt back into finished pushes, so
// tokens registered without explicit preferences retain the pre-v0.18 push filter.
const LEGACY_PUSH_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  enabled: true,
  events: {
    agentPermission: true,
    agentError: false,
    agentFinished: true,
    terminalNeedsInput: true,
    terminalFinished: true,
  },
  plugins: {
    enabled: true,
    muted: [],
  },
};

export interface PushNotifications {
  renew(
    token: string,
    preferences?: NotificationPreferencesInput,
    capabilities?: readonly string[],
  ): void;
  revoke(token: string): void;
  send(payload: PushPayload, kind?: NotificationKind, options?: PushSendOptions): Promise<void>;
}

export interface PushSendOptions {
  /**
   * Tokens registered by an app without `capability` get `payload` instead. Used for additive
   * attention reasons that older apps do not parse (COMPAT(attentionFailover)).
   */
  fallback?: { capability: string; payload: PushPayload };
}

export type PushNotificationSender = Pick<PushNotifications, "send">;

export function createPushNotifications(options: {
  logger: pino.Logger;
  filePath: string;
  /** Expo push endpoint override; tests capture push requests with it. */
  endpoint?: string;
  now?: () => number;
  deliver?: (tokens: string[], payloadFor: (token: string) => PushPayload) => Promise<void>;
}): PushNotifications {
  const now = options.now ?? Date.now;
  const store = new PushTokenStore(options.logger, options.filePath, now, PUSH_TOKEN_LEASE_MS);
  const service = new PushService({
    logger: options.logger,
    revokeToken: (token) => store.revokeToken(token),
    ...(options.endpoint !== undefined ? { endpoint: options.endpoint } : {}),
  });
  const deliver =
    options.deliver ??
    ((tokens: string[], payloadFor: (token: string) => PushPayload) =>
      service.sendPush(tokens, payloadFor));

  return {
    renew(token, preferences, capabilities) {
      store.renewToken(token, preferences, capabilities);
    },
    revoke(token) {
      store.revokeToken(token);
    },
    async send(payload, kind, sendOptions) {
      const subscriptions = store.getActiveSubscriptions();
      const tokens = subscriptions
        .filter((entry) => {
          const preferences =
            entry.preferences !== undefined
              ? normalizeNotificationPreferences(entry.preferences)
              : LEGACY_PUSH_NOTIFICATION_PREFERENCES;
          return kind ? shouldDeliverNotification(preferences, kind) : preferences.enabled;
        })
        .map((entry) => entry.token);
      options.logger.info(
        { tokenCount: tokens.length, activeTokenCount: subscriptions.length, kind },
        "Sending push notification",
      );
      if (tokens.length === 0) return;
      // COMPAT(attentionFailover): tokens of apps without the capability get the fallback
      // payload, which they already parse.
      const fallback = sendOptions?.fallback;
      const pickPayload = fallback
        ? (token: string) =>
            store.hasCapability(token, fallback.capability) ? payload : fallback.payload
        : () => payload;
      await deliver(tokens, pickPayload);
    },
  };
}
