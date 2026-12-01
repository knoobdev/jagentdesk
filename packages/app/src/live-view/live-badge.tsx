import { Text } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import type { Theme } from "@/styles/theme";
import { liveBadgeParts, type LiveBadge } from "./video";

// The live view's corner badge (ADR-0076 §3, ADR-0080): "{fps} fps · {ms} ms · {Mbit/s} · H.264|JPEG",
// or "Idle" while nothing arrives. Positioned by the parent stage (absolute, top right).

export function LiveRateBadge({ badge, testID }: { badge: LiveBadge; testID?: string }) {
  const { t } = useTranslation();
  const parts = liveBadgeParts(badge);
  const text = parts
    ? parts.map((part) => t(`remoteDevices.screen.badge.${part.key}`, part.values)).join(" · ")
    : t("remoteDevices.screen.idle");
  return (
    <Text style={styles.rateBadge} testID={testID}>
      {text}
    </Text>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  rateBadge: {
    position: "absolute",
    top: theme.spacing[2],
    right: theme.spacing[2],
    paddingHorizontal: theme.spacing[2],
    paddingVertical: 2,
    borderRadius: 6,
    fontSize: 11,
    fontVariant: ["tabular-nums"],
    color: theme.colors.foregroundMuted,
    backgroundColor: theme.colors.surface1,
    pointerEvents: "none",
  },
}));
