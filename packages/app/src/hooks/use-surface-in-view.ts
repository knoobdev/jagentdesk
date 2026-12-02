import { useRetainedPanelActive } from "@/components/retained-panel";
import { useAppVisible } from "@/hooks/use-app-visible";

/**
 * Spec 47.1 "no polling when nobody watches": true while the surface is on screen — its retained
 * panel or host route is the active one and the window is visible (not hidden or minimised).
 * Gate polls, live views and UI-only timers on it; they stop when it turns false.
 */
export function useSurfaceInView(): boolean {
  const panelActive = useRetainedPanelActive();
  const appVisible = useAppVisible();
  return panelActive && appVisible;
}
