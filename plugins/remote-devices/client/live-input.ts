import type { RefObject } from "react";
import type { View } from "react-native";

// Native has no wheel, right button or hardware keyboard capture on the live stage; touch goes
// through the responder handlers. The web build (`live-input.web.ts`) adds them.

export interface LiveStageWebInput {
  enabled: boolean;
  keyboard: boolean;
  onWheel: (point: { x: number; y: number }, deltaX: number, deltaY: number) => void;
  onKey: (event: {
    key: string;
    ctrlKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
    metaKey: boolean;
  }) => void;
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
