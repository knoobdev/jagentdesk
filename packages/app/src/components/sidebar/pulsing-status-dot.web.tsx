import { View, type StyleProp, type ViewStyle } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { useIndicatorLoop, type IndicatorLoop } from "@/components/indicator-motion/loop.web";
import { buildPulseKeyframes, PULSE_PERIOD_MS } from "./pulse-keyframes";

// Web variant of the busy dot: the same ease-in-out breath as the native file, run by the
// browser's animation engine on the compositor with no JS per frame (`pulse-keyframes.ts`).
// Every dot shares one clock (`phase: "shared"`), so a column of dots breathes in step, as on
// native.
const PULSE_LOOP: IndicatorLoop = {
  keyframes: buildPulseKeyframes(),
  durationMs: PULSE_PERIOD_MS,
  phase: "shared",
};

/** A status dot, breathing in step with every other one on screen. */
export function PulsingStatusDot({
  style,
  testID,
}: {
  style: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const active = useRetainedPanelActive();
  const reduceMotion = useReducedMotion();
  // Reduced motion leaves the dot fully opaque. It still carries the running color, and the
  // status is spelled out in the surrounding row's accessible label either way.
  const ref = useIndicatorLoop(active && !reduceMotion ? PULSE_LOOP : null);
  return <View ref={ref} testID={testID} style={style} />;
}
