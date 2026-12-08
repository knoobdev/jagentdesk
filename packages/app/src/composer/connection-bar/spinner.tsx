import { memo } from "react";
import { Animated, View } from "react-native";
import { useIndicatorMotion } from "@/components/indicator-motion";
import { sharedIndicatorClock, useRunningClock } from "@/components/indicator-motion/clock";
import { STATUS_RING_PERIOD_MS, STATUS_RING_STEPS } from "@/components/status-ring/geometry";
import { ConnectionSpinnerFrame, rotatorStyles, styles } from "./spinner-frame";

// The status ring's period and steps on the shared clock, so a reconnect spinner beside a running
// ring turns over on the same frames (docs/running-indicators.md).
const rotation = sharedIndicatorClock
  .cycle(STATUS_RING_PERIOD_MS, { steps: STATUS_RING_STEPS })
  .interpolate({
    inputRange: [0, STATUS_RING_PERIOD_MS],
    outputRange: ["0deg", "360deg"],
  });
const turning = { transform: [{ rotate: rotation }] };

/**
 * Native reconnect spinner. It exists only while the connection bar shows, so a connected host
 * never runs the clock for it. Reduced motion draws the resting quarter.
 */
export const ConnectionSpinner = memo(function ConnectionSpinner() {
  const motion = useIndicatorMotion();
  useRunningClock(sharedIndicatorClock, motion === "moving");
  return (
    <ConnectionSpinnerFrame>
      <Animated.View style={[rotatorStyles.rotator, motion !== "resting" && turning]}>
        <View style={styles.arc} />
      </Animated.View>
    </ConnectionSpinnerFrame>
  );
});
