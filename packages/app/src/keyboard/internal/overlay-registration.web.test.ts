/** @vitest-environment jsdom */
import { afterEach, expect, it, vi } from "vitest";
import { focusFirstElement } from "./overlay-registration.web";

// Spec 48.2c: a dialog opened with the mouse must not paint the focus ring on its close button.
// Chromium paints :focus-visible on scripted focus after any earlier key press, so the overlay's
// first focus passes `focusVisible: false` when the last input was a pointer.

function scopeWithButton() {
  const scope = document.createElement("div");
  const button = document.createElement("button");
  button.textContent = "Close";
  scope.append(button);
  document.body.append(scope);
  // jsdom has no layout; the focusable filter needs a client rect.
  button.getClientRects = () => [{ width: 10, height: 10 }] as unknown as DOMRectList;
  return { scope, button };
}

afterEach(() => {
  document.body.innerHTML = "";
});

it("focuses without a ring after a click, with the ring after a key", () => {
  const { scope, button } = scopeWithButton();
  const focus = vi.spyOn(button, "focus");
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "x" }));
  document.dispatchEvent(new Event("pointerdown"));
  focusFirstElement(scope);
  expect(focus).toHaveBeenLastCalledWith({ focusVisible: false });
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab" }));
  focusFirstElement(scope);
  expect(focus).toHaveBeenLastCalledWith(undefined);
});
