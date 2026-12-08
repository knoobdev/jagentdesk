import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StatusRing } from "@/components/status-ring";
import { LoadingSpinner } from "./loading-spinner";

// App sources compile against the classic JSX runtime, which expects React on the global.
beforeEach(() => vi.stubGlobal("React", React));

/**
 * In a real browser, because the spinner and the ring are Web Animations jsdom cannot report.
 * Spec 47.1: a running compositor animation keeps the renderer and the GPU process drawing at the
 * display's rate, so indicators move only while the window is focused.
 */

const mounted: { root: Root; container: HTMLDivElement }[] = [];

function mount(node: React.ReactNode): HTMLDivElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(node));
  mounted.push({ root, container });
  return container;
}

function runningAnimations(container: HTMLElement): Animation[] {
  return [...container.querySelectorAll("*")].flatMap((element) => element.getAnimations());
}

function setWindowFocused(focused: boolean): void {
  vi.spyOn(document, "hasFocus").mockReturnValue(focused);
  act(() => {
    window.dispatchEvent(new Event(focused ? "focus" : "blur"));
  });
}

afterEach(() => {
  for (const { root, container } of mounted.splice(0)) {
    act(() => root.unmount());
    container.remove();
  }
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("focus"));
});

describe("web loading spinner", () => {
  it("turns in steps through the Web Animations API, not a CSS animation", () => {
    setWindowFocused(true);
    const container = mount(<LoadingSpinner color="#123456" />);

    const [animation, ...rest] = runningAnimations(container);
    expect(rest).toHaveLength(0);
    if (!animation) throw new Error("the spinner does not turn");
    expect(animation).not.toBeInstanceOf(CSSAnimation);
    const keyframes = (animation.effect as KeyframeEffect).getKeyframes();
    expect(keyframes[0]?.easing).toMatch(/^steps\(\d+/);
    expect(container.querySelector('[role="progressbar"]')).not.toBeNull();
  });

  it("holds while the window is not focused and turns again when it is", () => {
    setWindowFocused(true);
    const container = mount(
      <>
        <LoadingSpinner color="#123456" size="large" />
        <StatusRing />
      </>,
    );
    expect(runningAnimations(container)).toHaveLength(2);
    const drawn = container.innerHTML;

    setWindowFocused(false);
    expect(runningAnimations(container)).toHaveLength(0);
    // Still drawn: the ring and the spinner stay on screen, they only stop moving.
    expect(container.innerHTML).toBe(drawn);

    setWindowFocused(true);
    expect(runningAnimations(container)).toHaveLength(2);
  });
});
