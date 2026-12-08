import React, {
  createContext,
  useContext,
  useMemo,
  type ReactElement,
  type ReactNode,
} from "react";
import { Text, View, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { normalizeDisplayChord } from "@/components/ui/normalize-display-chord";
import { formatShortcut, type ShortcutKey } from "@/utils/format-shortcut";
import { getShortcutOs } from "@/utils/shortcut-platform";

/**
 * What a shortcut badge sits on (Paseo #12122): a button that shows its own shortcut passes its
 * tone so the keys stay readable on an accent or destructive fill. JAgentDesk keeps its badge
 * background and only adjusts the key text.
 */
export type ShortcutTone = "neutral" | "accent" | "destructive";

const ShortcutToneContext = createContext<ShortcutTone>("neutral");

export function ShortcutToneProvider({
  tone,
  children,
}: {
  tone: ShortcutTone;
  children: ReactNode;
}) {
  return <ShortcutToneContext.Provider value={tone}>{children}</ShortcutToneContext.Provider>;
}

export function Shortcut({
  keys,
  chord,
  style,
  textStyle,
}: {
  keys?: ShortcutKey[];
  chord?: ShortcutKey[][];
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
}): ReactElement | null {
  const displayChord = normalizeDisplayChord(chord, keys);
  const shortcutOs = getShortcutOs();
  const singleCombo = displayChord?.[0];

  const badgeStyle = useMemo(() => [styles.badge, style], [style]);
  const tone = useContext(ShortcutToneContext);
  const textCombinedStyle = useMemo(
    () => [
      styles.text,
      tone === "accent" && styles.textOnAccent,
      tone === "destructive" && styles.textOnDestructive,
      textStyle,
    ],
    [tone, textStyle],
  );
  const sequenceStyle = useMemo(() => [styles.sequence, style], [style]);

  // Render nothing, literally: an empty <View> would still consume the parent's `gap` and leave a
  // phantom slot where the badge used to be (Paseo #2510).
  if (!displayChord || !singleCombo) {
    return null;
  }

  if (displayChord.length === 1) {
    return (
      <View style={badgeStyle}>
        <Text style={textCombinedStyle}>{formatShortcut(singleCombo, shortcutOs)}</Text>
      </View>
    );
  }

  return (
    <View style={sequenceStyle}>
      {displayChord.map(function (combo) {
        return (
          <View key={combo.join("+")} style={styles.badge}>
            <Text style={textCombinedStyle}>{formatShortcut(combo, shortcutOs)}</Text>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  // The default button's label colour: JAgentDesk's shell chrome, not `accentForeground`.
  textOnAccent: {
    color: theme.chrome.createForeground,
  },
  textOnDestructive: {
    color: theme.colors.destructiveForeground,
  },
  badge: {
    paddingHorizontal: theme.spacing[1],
    paddingVertical: 2,
    borderRadius: theme.borderRadius.md,
    backgroundColor: theme.colors.surface2,
    borderWidth: 0,
  },
  sequence: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: theme.spacing[1],
  },
  text: {
    fontSize: theme.fontSize.xs,
    fontWeight: theme.fontWeight.normal,
    color: theme.colors.foregroundMuted,
  },
}));
