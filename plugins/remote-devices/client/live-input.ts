import type { RefObject } from "react";
import type { View } from "react-native";

// Native has no wheel or right button on the live stage; touch goes through the responder
// handlers and typing through keyboard-sink. The web build (`live-input.web.ts`) adds them.

export interface LiveStageWebInput {
  enabled: boolean;
  /** The view types into the device: a press must not move focus away from its hidden field. */
  holdFocus: boolean;
  onWheel: (point: { x: number; y: number }, deltaX: number, deltaY: number) => void;
}

export interface LiveStageWebState {
  /** Mouse button of the press in progress. */
  button: RefObject<"left" | "right" | "middle">;
}

const LEFT: RefObject<"left" | "right" | "middle"> = { current: "left" };

export function useLiveStageWebInput(
  _ref: RefObject<View | null>,
  _input: LiveStageWebInput,
): LiveStageWebState {
  return { button: LEFT };
}
