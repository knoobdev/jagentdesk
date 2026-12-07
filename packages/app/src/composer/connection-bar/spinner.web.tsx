import { memo } from "react";
import { View } from "react-native";
import { useIndicatorMotion } from "@/components/indicator-motion";
import { type IndicatorLoop, useIndicatorLoop } from "@/components/indicator-motion/loop.web";
import { STATUS_RING_PERIOD_MS, STATUS_RING_STEPS } from "@/components/status-ring/geometry";
import { ConnectionSpinnerFrame, rotatorStyles, styles } from "./spinner-frame";

// Stepped like the status ring and on the shared phase, so the compositor draws both on the same
// frames (docs/running-indicators.md).
const TURNING: IndicatorLoop = {
  keyframes: [
    { transform: "rotate(0deg)", easing: `steps(${STATUS_RING_STEPS})` },
    { transform: "rotate(360deg)" },
  ],
  durationMs: STATUS_RING_PERIOD_MS,
  phase: "shared",
};

/** Web reconnect spinner. The compositor turns the quarter; see `loop.web.ts`. */
export const ConnectionSpinner = memo(function ConnectionSpinner() {
  const moving = useIndicatorMotion() === "moving";
  const rotatorRef = useIndicatorLoop(moving ? TURNING : null);
  return (
    <ConnectionSpinnerFrame>
      <View ref={rotatorRef} style={rotatorStyles.rotator}>
        <View style={styles.arc} />
      </View>
    </ConnectionSpinnerFrame>
  );
});
