import { useEffect, useRef, type RefObject } from "react";
import type { View } from "react-native";

/**
 * Left and right arrows move between the panel's host tabs while focus is anywhere on the menu
 * surface that holds them. The menu's own navigation only takes up/down/Home/End/Enter, so the
 * two never compete for a key.
 */
export function useTrackTabKeys({
  containerRef,
  enabled,
  onStep,
}: {
  containerRef: RefObject<View | null>;
  enabled: boolean;
  onStep: (direction: 1 | -1) => void;
}): void {
  const stepRef = useRef(onStep);
  stepRef.current = onStep;
  useEffect(() => {
    if (!enabled || typeof document === "undefined") return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const container = containerRef.current as unknown as HTMLElement | null;
      const surface = container?.closest('[data-menu-surface="true"]') ?? container;
      const target = event.target;
      const insideSurface = target instanceof Node && surface?.contains(target) === true;
      if (!insideSurface && target !== document.body) return;
      event.preventDefault();
      stepRef.current(event.key === "ArrowRight" ? 1 : -1);
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [containerRef, enabled]);
}
