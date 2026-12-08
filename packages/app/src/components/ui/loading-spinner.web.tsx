import { useMemo } from "react";
import { StyleSheet, View, type ActivityIndicatorProps } from "react-native";
import Svg, { Circle } from "react-native-svg";
import { useIndicatorMotion } from "@/components/indicator-motion";
import { type IndicatorLoop, useIndicatorLoop } from "@/components/indicator-motion/loop.web";
import { getIndicatorSteps, INDICATOR_STEP_MS } from "@/components/indicator-motion/steps";

interface LoadingSpinnerProps {
  color: string;
  size?: ActivityIndicatorProps["size"];
  style?: ActivityIndicatorProps["style"];
}

// React Native Web's ActivityIndicator turns by a CSS @keyframes animation: the window is drawn
// again at the display's rate (120 a second on the reference machine) for as long as a spinner is
// mounted, and React's root animationiteration listener wakes the main thread every turn. This one
// draws the same ring and turns it through the indicator step grid with the Web Animations API, so
// the compositor draws 30 frames a second and the page runs nothing (docs/running-indicators.md).
const TURN_MS = 750;
const STEPS = getIndicatorSteps(TURN_MS);
const SPINNING: IndicatorLoop = {
  keyframes: [
    { transform: "rotate(0deg)", easing: `steps(${STEPS})` },
    { transform: "rotate(360deg)" },
  ],
  durationMs: STEPS * INDICATOR_STEP_MS,
  phase: "shared",
};

const SIZES = { small: 20, large: 36 } as const;

const styles = StyleSheet.create({
  container: { alignItems: "center", justifyContent: "center" },
});

/** Web spinner, the look of React Native Web's ActivityIndicator. */
export function LoadingSpinner({ color, size = "small", style }: LoadingSpinnerProps) {
  const moving = useIndicatorMotion() === "moving";
  const rotatorRef = useIndicatorLoop(moving ? SPINNING : null);
  const side = typeof size === "number" ? size : SIZES[size];
  const sizeStyle = useMemo(() => ({ width: side, height: side }), [side]);
  return (
    <View role="progressbar" aria-valuemin={0} aria-valuemax={1} style={[styles.container, style]}>
      <View ref={rotatorRef} style={sizeStyle}>
        <Svg width="100%" height="100%" viewBox="0 0 32 32">
          <Circle cx={16} cy={16} r={14} fill="none" strokeWidth={4} stroke={color} opacity={0.2} />
          <Circle
            cx={16}
            cy={16}
            r={14}
            fill="none"
            strokeWidth={4}
            stroke={color}
            strokeDasharray={80}
            strokeDashoffset={60}
          />
        </Svg>
      </View>
    </View>
  );
}
