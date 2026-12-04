import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useFileExplorerCloseGestureRef, usePanelAwareHorizontalScrollGesture } from "./gestures";
import { MobilePanelsProvider, useMobilePanelCloseGestureRefOptional } from "./provider";

// App sources compile against the classic JSX runtime, which expects React on the global.
beforeEach(() => vi.stubGlobal("React", React));

const roots: Root[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  document.body.innerHTML = "";
});

function mount(node: React.ReactNode) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  act(() => root.render(node));
}

/**
 * v0.12.11 crashed on the phone with "useMobilePanelsRuntime must be used within MobilePanelsProvider":
 * a horizontal scroller (Paseo #11841) can mount outside the panels — a sheet, a modal, a screen above
 * MobilePanelsProvider — and its gesture asked the panels for the explorer's close pan.
 */
it("builds a horizontal scroller's gesture outside the panels", () => {
  const seen: { closeRef: unknown; gesture: unknown } = { closeRef: undefined, gesture: undefined };
  function Scroller() {
    seen.closeRef = useFileExplorerCloseGestureRef();
    seen.gesture = usePanelAwareHorizontalScrollGesture();
    return null;
  }
  expect(() => mount(<Scroller />)).not.toThrow();
  expect(seen.closeRef).toBeNull();
  expect(seen.gesture).toBeTruthy();
});

it("still gives the explorer's close pan inside the panels", () => {
  let closeRef: unknown;
  function Probe() {
    closeRef = useMobilePanelCloseGestureRefOptional();
    return null;
  }
  mount(
    <MobilePanelsProvider>
      <Probe />
    </MobilePanelsProvider>,
  );
  expect(closeRef).not.toBeNull();
});
