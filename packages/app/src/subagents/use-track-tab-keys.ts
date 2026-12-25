import type { RefObject } from "react";
import type { View } from "react-native";

/** Arrow keys switch host tabs on web only; phones have no hardware arrows to listen for here. */
export function useTrackTabKeys(_input: {
  containerRef: RefObject<View | null>;
  enabled: boolean;
  onStep: (direction: 1 | -1) => void;
}): void {}
