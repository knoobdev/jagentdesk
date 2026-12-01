# Notifications

Use `notification-open` for OS notification taps. It owns delivery, parsing,
process-local deduplication, startup readiness, and native acknowledgement.
Keep agent and workspace navigation in their existing navigation modules.
Import the pure API from `@/notification-open` and the app-shell component from
`@/notification-open/react`; senders must not load the React routing runtime.

Agent payloads name a host and agent. Ignore their workspace hint when opening:
the agent can move after a notification is sent. Use `navigateToAgent`, which
uses the current store record or the agent route to resolve the workspace from
the host. Terminal payloads name their workspace and use `navigateToWorkspace`.
Plugin payloads carry `kind: "plugin"`, `serverId`, `pluginId`, `notificationId`,
and optional `open` and `data`; `openPluginNotification` in
`packages/app/src/plugins/notification-open.ts` waits up to 8 seconds for the
target host's plugin catalog to settle on cold launch, runs registered
`client.onNotificationOpen` handlers with caught error isolation, and falls back
to declarative `open` (`agent`, `workspace`, `screen`) or the host root route.

See [agent targets and deferred opens](expo-router.md#agent-targets) for route
ownership and workspace recovery. Per-device two-knob notification preferences
(`@jagentdesk/protocol/notification-preferences`) sync with mobile push tokens via
`register_push_token` (gated on `server_info.features.pushNotificationPreferences`)
so the daemon filters Expo pushes per token, while desktop and web clients filter
in-app OS notifications locally before calling `sendOsNotification`. Notification
generation and presence remain daemon concerns.

## Notification list (the bell)

The bell in the sidebar host row lists what the host notified about (ADR-0063). The daemon owns the
list so every device sees the same rows and the same read state, including what happened while the
app was closed. `NotificationFeed` (`packages/server/src/server/notification-feed/feed.ts`) keeps
500 rows or 30 days in `$JAGENTDESK_HOME/notification-feed.json`.

- Sources append whether or not anyone was told: agent attention in `broadcastAgentAttention`, bot
  owner notices through `BotsService`'s `recordNotice`, and `sendPluginNotification`. A new source
  appends through the WebSocket server, which also broadcasts the change.
- An agent gets one unread row per reason. Repeat finishes while that row is unread add nothing,
  like the push.
- A row is read when a client marks it, when any client shows its agent (presence focus or
  `clear_agent_attention`), or when it opens the bot item (`bots.items.show`).
- `notifications.feed.changed` goes only to sessions that subscribed to it. Subscribe only when
  `server_info.features.notificationFeed` is on: an older daemon rejects the whole
  `session.events.set_subscription` request over the unknown event name, and `DaemonClient.on()`
  subscribes automatically to any event name it knows.
- Agent rows store the fixed strings of spec 14 §7.1. The app puts the agent's name in front of the
  body when it knows the agent, otherwise every row reads "Agent finished".
- A plugin muted on this device hides its rows here only. The badge subtracts the host's
  `unreadPlugins` counts for those plugins.

A host without the feature keeps the bell as a shortcut to Settings → This device →
Notifications.

## Expo push sending

`PushService` (`packages/server/src/server/push/push-service.ts`) posts to Expo's push API.

- Expo rejects a whole request with 400 `PUSH_TOO_MANY_EXPERIENCE_IDS` when its tokens come from
  more than one Expo project. One host collects tokens from every build that ever connected, and
  the app's project id changed once (`app.config.js`, `EAS_PROJECT_ID`). The sender resends one
  request per project from the error's `details`.
- A token not in `ExponentPushToken[…]` form is dropped and revoked before sending, so it cannot
  fail the other devices' request.
- Request errors log Expo's `errors[].code`; ticket errors log `details.error`. Logs carry a
  token fingerprint, never the token.
- A token only proves the device registered. Delivery still needs Expo-side credentials for the
  build: an FCM V1 key for an Android build made with `google-services.json`, and an APNs key for
  the bundle id an iOS build was signed with. The CI APK has no `google-services.json` and the CI
  IPA is unsigned.
- Android pushes go at `priority: "high"`; Expo's default is held back by FCM during Doze.

## Native delivery

Keep the router instance at module scope. Android's `singleTask` Activity can
finish on Back while its JS context remains alive. A React ref is lost when the
root remounts; process-local handled IDs must survive that remount.

Clear `lastNotificationResponse` after dispatch. Reading a launch response does
not acknowledge it. Without clearing it, a later Activity launch can reopen the
old agent.

With expo-notifications 57, Android also replays its pending response list to
new native listeners. Clearing the last response does not drain that list.
Deduplication covers listener registration within one JS context. A development
JS reload creates another context and can replay a cold-launch response; do not
add persisted handled IDs to compensate. Recheck this limitation when upgrading
expo-notifications.

iOS drains pending responses when its delegate first handles them. Push data
read by Expo arrives under `userInfo.body`; simulator payloads must match:

```json
{
  "aps": { "alert": { "title": "Agent finished", "body": "Open the agent" }, "sound": "default" },
  "body": {
    "serverId": "host",
    "workspaceId": "workspace",
    "agentId": "agent",
    "reason": "finished"
  }
}
```

An Android FCM launch intent needs `google.message_id` and a JSON `body` extra.
An arbitrary Activity launch with data extras does not exercise Expo's FCM path.

Foreground pushes remain in Notification Center without a banner or sound.
This preserves notifications sent with stale presence information.

Native clients have no DOM events, so presence comes from `@/hooks/native-user-activity`: touches on the root `GestureHandlerRootView` and edits in the native `EditingTextInput` refresh `lastActivityAt`. Touches inside a native `Modal` open a separate window and do not reach the root.

## Startup and verification

Wait for the root navigator, host registry, remembered selection, and startup
redirects before handing off a tap. A compact agent route must demand the host's
directory itself; its sidebar can be closed for the entire cold launch.

Verify warm and cold taps, stale and missing workspace hints, two distinct taps,
and Android Back followed by launcher reopen or a different notification tap. Check the focused tab and every
workspace's saved layout, since a foreign pinned tab survives navigation.
Use the daemon's payload shape on both iOS and Android; a browser event alone
does not test native replay or acknowledgement.
