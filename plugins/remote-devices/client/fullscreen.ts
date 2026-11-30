import type { RefObject } from "react";
import type { View } from "react-native";

// Full screen for the live view (ADR-0076 §2). Native has no element full screen; the web build
// (`fullscreen.web.ts`) uses the Fullscreen API on the stage.

export interface LiveFullscreen {
  /** Null when the platform cannot show one element full screen. */
  toggle: (() => void) | null;
  active: boolean;
}

const NONE: LiveFullscreen = { toggle: null, active: false };

export function useLiveFullscreen(_ref: RefObject<View | null>): LiveFullscreen {
  return NONE;
}
