import { usePathname } from "expo-router";
import { useIsCompactFormFactor } from "@/constants/layout";
import { gumloopListStyles } from "./list-styles";

/**
 * Whether the desktop window renders the single Gumloop sidebar. Every theme uses this shell
 * (ADR-0084); phones get the same sidebar as a drawer instead. Screens without app chrome
 * (onboarding) stay bare, settings get the shell.
 */
export function useGumloopDesktopShell(chromeEnabled: boolean): boolean {
  const isCompact = useIsCompactFormFactor();
  const pathname = usePathname();
  if (isCompact) return false;
  return chromeEnabled || pathname.startsWith("/settings");
}

/**
 * The page body's side gutter: the shared 32 px Gumloop page gutter, full width, in the desktop
 * shell (spec 38 §4.1, A38.4i); `null` on phones, which keep their own 16 px padding.
 * Put it after the body's own padding in a style array.
 */
export function useGumloopPageGutterStyle() {
  return useGumloopDesktopShell(true) ? gumloopListStyles.pageContent : null;
}
