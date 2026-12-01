import { ChevronRight } from "lucide-react-native";
import { useCallback, useMemo, type ReactNode } from "react";
import { Pressable, Text, View, type PressableStateCallbackType } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { mutedIconColorMapping } from "@/components/ui/icon-color";
import { settingsStyles } from "@/styles/settings";
import { ICON_SIZE } from "@/styles/theme";

const ThemedChevronRight = withUnistyles(ChevronRight);

type HoverState = PressableStateCallbackType & { hovered?: boolean };

interface SettingsDetailRowProps {
  label: string;
  /** An icon before the label, such as the thing the row opens. */
  leading?: ReactNode;
  /** What the detail is set to, so the row says it without being opened. */
  summary?: string;
  /** An icon drawn directly before the summary text. */
  summaryLeading?: ReactNode;
  onPress: () => void;
  /** A row that cannot be opened keeps its summary and drops the chevron. */
  disabled?: boolean;
  /** Names the row for assistive tech when the label alone does not say where it leads. */
  accessibilityLabel?: string;
  testID?: string;
}

/**
 * A settings row that opens a detail, such as a page of the agent settings drawer, for one
 * setting: the label, a one-line summary of the current value and a chevron pointing right. Sits
 * inside a `SettingsCard`, drawn like `SettingsCollapsibleRow`'s header.
 */
export function SettingsDetailRow({
  label,
  leading,
  summary,
  summaryLeading,
  onPress,
  disabled = false,
  accessibilityLabel,
  testID,
}: SettingsDetailRowProps) {
  const accessibilityState = useMemo(() => ({ disabled }), [disabled]);
  const rowStyle = useCallback(
    ({ hovered }: HoverState) => [
      settingsStyles.row,
      hovered && !disabled && styles.hovered,
      disabled && styles.disabled,
    ],
    [disabled],
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={accessibilityState}
      disabled={disabled}
      onPress={onPress}
      style={rowStyle}
      testID={testID}
    >
      <View style={styles.labelRow}>
        {leading ? <View style={styles.leading}>{leading}</View> : null}
        <Text style={[settingsStyles.rowTitle, styles.label]} numberOfLines={1}>
          {label}
        </Text>
      </View>
      <View style={styles.trailing}>
        {summaryLeading}
        {summary ? (
          <Text style={styles.summary} numberOfLines={1}>
            {summary}
          </Text>
        ) : null}
        {disabled ? null : (
          <ThemedChevronRight size={ICON_SIZE.sm} uniProps={mutedIconColorMapping} />
        )}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create((theme) => ({
  labelRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    flexShrink: 1,
    minWidth: 0,
  },
  leading: { flexShrink: 0 },
  label: { flexShrink: 1 },
  trailing: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    flexShrink: 1,
    minWidth: 0,
  },
  summary: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
    flexShrink: 1,
  },
  hovered: { backgroundColor: theme.colors.surface2 },
  disabled: { opacity: 0.5 },
}));
