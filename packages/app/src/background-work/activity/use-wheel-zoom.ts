import type { RefObject } from "react";
import type { View } from "react-native";

/** Native has no wheel; pinch goes through the canvas's responder. */
export function useWheelZoom(_input: {
  target: RefObject<View | null>;
  onZoom: (factor: number, focus: { x: number; y: number }) => void;
}): void {}
