import { useEffect, useRef, type RefObject } from "react";
import type { View } from "react-native";
import type { LiveStageWebInput, LiveStageWebState } from "./live-input";

export type { LiveStageWebInput, LiveStageWebState } from "./live-input";

const BUTTONS = ["left", "middle", "right"] as const;

/**
 * Browser extras of the live stage: the wheel scrolls the device, the right button and middle
 * button reach it instead of the browser menu, and while keyboard capture is on every key press
 * goes to the device (spec 45.2). On web a React Native View ref is its DOM element.
 */
export function useLiveStageWebInput(
  ref: RefObject<View | null>,
  input: LiveStageWebInput,
): LiveStageWebState {
  const button = useRef<"left" | "right" | "middle">("left");
  const latest = useRef(input);
  latest.current = input;

  useEffect(() => {
    const element = ref.current as unknown as HTMLElement | null;
    if (!element) return undefined;
    const onMouseDown = (event: MouseEvent) => {
      button.current = BUTTONS[event.button] ?? "left";
    };
    const onContextMenu = (event: MouseEvent) => {
      if (latest.current.enabled) event.preventDefault();
    };
    const onWheel = (event: WheelEvent) => {
      if (!latest.current.enabled) return;
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      latest.current.onWheel(
        { x: event.clientX - rect.left, y: event.clientY - rect.top },
        event.deltaX,
        event.deltaY,
      );
    };
    element.addEventListener("mousedown", onMouseDown);
    element.addEventListener("contextmenu", onContextMenu);
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      element.removeEventListener("mousedown", onMouseDown);
      element.removeEventListener("contextmenu", onContextMenu);
      element.removeEventListener("wheel", onWheel);
    };
  }, [ref]);

  useEffect(() => {
    if (!input.keyboard || !input.enabled) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      const target = event.target as HTMLElement | null;
      // Text fields on the page (the "Type text" box, search) keep their keys.
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      event.preventDefault();
      event.stopPropagation();
      latest.current.onKey(event);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [input.enabled, input.keyboard]);

  return { button };
}
