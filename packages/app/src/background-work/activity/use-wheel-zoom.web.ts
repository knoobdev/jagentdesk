import { useEffect, useRef, type RefObject } from "react";
import type { View } from "react-native";

/** Web: the wheel (or a trackpad pinch, which arrives as ctrl+wheel) zooms around the pointer. */
export function useWheelZoom(input: {
  target: RefObject<View | null>;
  onZoom: (factor: number, focus: { x: number; y: number }) => void;
}): void {
  const onZoomRef = useRef(input.onZoom);
  onZoomRef.current = input.onZoom;
  const { target } = input;
  useEffect(() => {
    const element = target.current as unknown as HTMLElement | null;
    if (!element?.addEventListener) return undefined;
    function wheel(event: WheelEvent) {
      event.preventDefault();
      const bounds = (element as HTMLElement).getBoundingClientRect();
      const speed = event.ctrlKey ? 0.01 : 0.002;
      const factor = Math.min(1.25, Math.max(0.8, Math.exp(-event.deltaY * speed)));
      onZoomRef.current(factor, { x: event.clientX - bounds.left, y: event.clientY - bounds.top });
    }
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [target]);
}
