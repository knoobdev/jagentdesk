import { memo, type ReactElement } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { COMPOSER_PILL_MIN_HEIGHT } from "@/composer/pill-styles";
import {
  type HostRuntimeConnectionStatus,
  useHostRuntimeConnectionStatus,
  useHosts,
} from "@/runtime/host-runtime";
import { STATUS_INDICATOR_FILLED_DOT_SIZE } from "@/utils/status-indicator-geometry";
import { ConnectionSpinner } from "./spinner";

export type ComposerConnectionBarState = "hidden" | "reconnecting" | "offline";

/**
 * Every status but `online` shows the bar (spec 10 §18.4, 2026-12-07). A host still trying, or
 * not tried yet, is reconnecting; one that reported itself gone or failed is offline, and the app
 * keeps retrying it.
 */
export function resolveComposerConnectionBar(
  status: HostRuntimeConnectionStatus,
): ComposerConnectionBarState {
  switch (status) {
    case "online":
      return "hidden";
    case "offline":
    case "error":
      return "offline";
    case "connecting":
    case "idle":
      return "reconnecting";
  }
}

/**
 * The line above the composer while the agent's host is not connected. It is shaped like the
 * composer's pills and stands where they stand, and it leaves in place when the host is back. The
 * spinner only exists while the bar does, so a connected composer animates nothing.
 */
export const ComposerConnectionBar = memo(function ComposerConnectionBar({
  serverId,
}: {
  serverId: string;
}): ReactElement | null {
  const status = useHostRuntimeConnectionStatus(serverId);
  const hosts = useHosts();
  const { t } = useTranslation();
  const state = resolveComposerConnectionBar(status);
  if (!serverId || state === "hidden") return null;
  const hostName = hosts.find((host) => host.serverId === serverId)?.label || serverId;
  return (
    <ComposerConnectionBarView
      state={state}
      label={
        state === "offline"
          ? t("composer.connection.offlineReconnecting", { hostName })
          : t("composer.connection.reconnectingTo", { hostName })
      }
    />
  );
});

const BAR_DATASET = {
  reconnecting: { state: "reconnecting" },
  offline: { state: "offline" },
} as const;

/** The bar itself, for a state already resolved. */
export function ComposerConnectionBarView({
  state,
  label,
}: {
  state: Exclude<ComposerConnectionBarState, "hidden">;
  label: string;
}): ReactElement {
  return (
    <View style={styles.row}>
      <View
        style={styles.bar}
        testID="composer-connection-bar"
        dataSet={BAR_DATASET[state]}
        accessibilityRole="text"
        accessibilityLiveRegion="polite"
        aria-live="polite"
      >
        {state === "offline" ? (
          <View style={styles.dot} testID="composer-connection-offline-dot" />
        ) : (
          <ConnectionSpinner />
        )}
        <Text style={styles.label} numberOfLines={1}>
          {label}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  // The row keeps the bar to its own width, like a pill, so it never reads as a banner.
  row: {
    flexDirection: "row",
  },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 1,
    gap: theme.spacing[2],
    minHeight: COMPOSER_PILL_MIN_HEIGHT,
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[1],
    borderRadius: theme.borderRadius["2xl"],
    borderWidth: theme.borderWidth[1],
    borderColor: theme.colors.borderAccent,
    backgroundColor: theme.colors.surface2,
  },
  dot: {
    width: STATUS_INDICATOR_FILLED_DOT_SIZE,
    height: STATUS_INDICATOR_FILLED_DOT_SIZE,
    borderRadius: theme.borderRadius.full,
    backgroundColor: theme.colors.statusDanger,
  },
  label: {
    flexShrink: 1,
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },
}));
