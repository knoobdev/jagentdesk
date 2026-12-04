import { useEffect } from "react";

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

/**
 * Esc leaves a device page for its list (spec 45.2, A45.11) unless the user is typing: the live
 * view's keyboard sink is a text field, so keys typed into the device never reach here. A key
 * another handler already used, or one pressed while a dialog is open, is left alone.
 */
export function useBackToDeviceList(enabled: boolean, goBack: () => void): void {
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.repeat) return;
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (isTyping(event.target)) return;
      if (document.querySelector('[aria-modal="true"], [role="dialog"]')) return;
      event.preventDefault();
      goBack();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [enabled, goBack]);
}
