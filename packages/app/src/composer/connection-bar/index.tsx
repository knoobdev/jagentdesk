import { memo, type ReactElement } from "react";
import { Pressable, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { COMPOSER_PILL_MIN_HEIGHT } from "@/composer/pill-styles";
import { type HostConnectionNoticeState, useHostConnectionNotice } from "@/hosts/connection-notice";
import { STATUS_INDICATOR_FILLED_DOT_SIZE } from "@/utils/status-indicator-geometry";
import { ConnectionSpinner } from "./spinner";

/**
 * The line above the composer while the agent's host is not connected. It is shaped like the
 * composer's pills and stands where they stand, and it leaves in place when the host is back. The
 * spinner only exists while the bar does, so a connected composer animates nothing. Its state and
 * words are the chat strip's (`@/hosts/connection-notice`).
 */
export const ComposerConnectionBar = memo(function ComposerConnectionBar({
  serverId,
}: {
  serverId: string;
}): ReactElement | null {
  const notice = useHostConnectionNotice(serverId);
  if (notice.state === "hidden") return null;
  return (
    <ComposerConnectionBarView
      state={notice.state}
      label={notice.label}
      onRetry={notice.state === "stopped" ? notice.retry : undefined}
    />
  );
});

const RETRY_HIT_SLOP = 10;

const BAR_DATASET = {
  reconnecting: { state: "reconnecting" },
  offline: { state: "offline" },
  stopped: { state: "stopped" },
} as const;

/** The bar itself, for a state already resolved. */
export function ComposerConnectionBarView({
  state,
  label,
  onRetry,
}: {
  state: Exclude<HostConnectionNoticeState, "hidden">;
  label: string;
  onRetry?: () => void;
}): ReactElement {
  const { t } = useTranslation();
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
        {state !== "reconnecting" ? (
          <View style={styles.dot} testID="composer-connection-offline-dot" />
        ) : (
          <ConnectionSpinner />
        )}
        <Text style={styles.label} numberOfLines={1}>
          {label}
        </Text>
        {onRetry ? (
          <Pressable
            onPress={onRetry}
            accessibilityRole="button"
            hitSlop={RETRY_HIT_SLOP}
            testID="composer-connection-retry"
          >
            <Text style={styles.retry}>{t("composer.connection.retry")}</Text>
          </Pressable>
        ) : null}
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
  // A text action, so the bar keeps the pills' height; the hit slop gives it a finger's room.
  retry: {
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  label: {
    flexShrink: 1,
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },
}));
