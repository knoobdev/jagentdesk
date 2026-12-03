/** @vitest-environment jsdom */
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useBackToDeviceList } from "./back-keys.web";

// Spec 45.2 / A45.11: Esc on a device page goes back to the Devices list, unless the user is
// typing (the live view's keyboard sink is a text field) or a dialog is open.

function press(target: EventTarget, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", {
    key: "Escape",
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

it("goes back on Esc", () => {
  const goBack = vi.fn();
  renderHook(() => useBackToDeviceList(true, goBack));
  const event = press(document.body);
  expect(goBack).toHaveBeenCalledTimes(1);
  expect(event.defaultPrevented).toBe(true);
});

it("leaves Esc alone while typing into the live view or a field", () => {
  const goBack = vi.fn();
  renderHook(() => useBackToDeviceList(true, goBack));
  const sink = document.createElement("textarea");
  document.body.append(sink);
  press(sink);
  const input = document.createElement("input");
  document.body.append(input);
  press(input);
  expect(goBack).not.toHaveBeenCalled();
});

it("leaves Esc to an open dialog, other keys, and a blurred page", () => {
  const goBack = vi.fn();
  const { rerender } = renderHook(({ enabled }) => useBackToDeviceList(enabled, goBack), {
    initialProps: { enabled: true },
  });
  press(document.body, { key: "Enter" });
  press(document.body, { metaKey: true });
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  document.body.append(dialog);
  press(document.body);
  dialog.remove();
  rerender({ enabled: false });
  press(document.body);
  expect(goBack).not.toHaveBeenCalled();
});
