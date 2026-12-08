import type { ReactNode } from "react";
import { StyleSheet as RNStyleSheet, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";

/** The ring the reconnect spinner turns on. Matches the status ring's 12 px, in the muted text colour. */
export const CONNECTION_SPINNER_SIZE = 12;
const STROKE = 1.5;

/**
 * The static half of the reconnect spinner: the faint track. The platform entry points supply the
 * turning quarter and own how it is driven, the way `components/status-ring` does.
 *
 * It is not the status ring: that ring means an agent is running and reads its colour from the
 * running bucket. This one means the app is waiting for a host.
 */
export function ConnectionSpinnerFrame({ children }: { children: ReactNode }) {
  return (
    <View style={styles.frame} testID="composer-connection-spinner">
      <View style={styles.track} />
      {children}
    </View>
  );
}

// Plain React Native: on native this lands on an `Animated.View` the native driver writes to, and a
// theme-tracked style on the same node gives it two writers (docs/unistyles.md).
export const rotatorStyles = RNStyleSheet.create({
  rotator: {
    position: "absolute",
    width: CONNECTION_SPINNER_SIZE,
    height: CONNECTION_SPINNER_SIZE,
  },
});

export const styles = StyleSheet.create((theme) => {
  const circle = {
    width: CONNECTION_SPINNER_SIZE,
    height: CONNECTION_SPINNER_SIZE,
    borderRadius: theme.borderRadius.full,
    borderWidth: STROKE,
  } as const;
  return {
    frame: {
      width: CONNECTION_SPINNER_SIZE,
      height: CONNECTION_SPINNER_SIZE,
      alignItems: "center",
      justifyContent: "center",
    },
    track: {
      ...circle,
      position: "absolute",
      borderColor: theme.colors.foregroundMuted,
      opacity: 0.3,
    },
    arc: {
      ...circle,
      borderColor: "transparent",
      borderTopColor: theme.colors.foregroundMuted,
    },
  };
});
