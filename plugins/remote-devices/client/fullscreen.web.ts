import { useCallback, useEffect, useMemo, useState, type RefObject } from "react";
import type { View } from "react-native";
import type { LiveFullscreen } from "./fullscreen";

export type { LiveFullscreen } from "./fullscreen";

// The stage (picture, pointer, typing field) goes full screen; Esc or the menu leaves it. On web a
// React Native View ref is its DOM element.
export function useLiveFullscreen(ref: RefObject<View | null>): LiveFullscreen {
  const [active, setActive] = useState(false);
  useEffect(() => {
    const onChange = () => {
      const element = ref.current as unknown as HTMLElement | null;
      setActive(element !== null && document.fullscreenElement === element);
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, [ref]);
  const toggle = useCallback(() => {
    const element = ref.current as unknown as HTMLElement | null;
    if (!element) return;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void element.requestFullscreen().catch(() => {});
  }, [ref]);
  const enabled = typeof document !== "undefined" && document.fullscreenEnabled === true;
  return useMemo(() => ({ toggle: enabled ? toggle : null, active }), [active, enabled, toggle]);
}
