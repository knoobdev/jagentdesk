import type { RefObject } from "react";
import type { View } from "react-native";
import type { Size } from "./model";
import type { DeviceInputAction } from "./types";

// The live stage's pointer on web (`live-input.web.ts`): DOM pointer events drive the device like a
// remote desktop — held buttons and drag-select, hover moves, wheel/trackpad scrolling, pointer
// lock and phone-browser touch gestures. Native has none of that; its touch goes through the
// stage's responder handlers and typing through keyboard-sink.

export interface PictureBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface LiveStageInput {
  enabled: boolean;
  /** The view types into the device: a press must not move focus away from its hidden field. */
  holdFocus: boolean;
  /** A phone or tablet: taps, long presses and swipes instead of mouse buttons. */
  touchTarget: boolean;
  /** The device takes `button_down` / `button_up` (drag-select with a held button). */
  pointerButtons: boolean;
  /** Where the picture is drawn now (client coordinates) and the device pixels it shows. */
  picture: () => { box: PictureBox; source: Size } | null;
  /** Ordered input (buttons, clicks, keys, scrolls). */
  send: (action: DeviceInputAction) => void;
  /** A hover or drag position; coalesced by the caller. */
  move: (point: { x: number; y: number }) => void;
  /** Wheel / two-finger deltas in pixels at a device point; batched by the caller. */
  scroll: (point: { x: number; y: number }, dx: number, dy: number) => void;
  /** The person's pointer over the picture in device pixels (null when it left), for the overlay. */
  pointer: (point: { x: number; y: number } | null) => void;
  /** A press ended on the view: focus the hidden field inside the gesture (phone keyboards). */
  pressed: () => void;
  /** Two-finger pinch on a phone browser: multiply the view's zoom. */
  pinch: (factor: number) => void;
}

export interface LiveStageInputState {
  /** True when this module drives the pointer (web); the stage's responder stays off then. */
  handlesPointer: boolean;
  /** Pointer lock (web): relative mouse moves for continuous control; Esc leaves it. */
  lockPointer: (() => void) | null;
}

const NATIVE: LiveStageInputState = { handlesPointer: false, lockPointer: null };

export function useLiveStageInput(
  _ref: RefObject<View | null>,
  _input: LiveStageInput,
): LiveStageInputState {
  return NATIVE;
}
