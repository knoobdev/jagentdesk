import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "@/i18n/i18next";
import type { HostRuntimeConnectionStatus } from "@/runtime/host-runtime";
import { ComposerConnectionBar } from "./index";

// App sources compile against the classic JSX runtime, which expects React on the global.
beforeEach(() => vi.stubGlobal("React", React));

/** Indicators move only in a focused window (spec 47.1); the test page may not have focus. */
function setWindowFocused(focused: boolean): void {
  vi.spyOn(document, "hasFocus").mockReturnValue(focused);
  act(() => {
    window.dispatchEvent(new Event(focused ? "focus" : "blur"));
  });
}
beforeEach(() => setWindowFocused(true));

const runtime = vi.hoisted(() => ({
  status: "connecting" as HostRuntimeConnectionStatus,
  listeners: new Set<() => void>(),
  reducedMotion: false,
}));

vi.mock("@/runtime/host-runtime", async () => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    runtime.listeners.add(listener);
    return () => runtime.listeners.delete(listener);
  };
  return {
    useHostRuntimeConnectionStatus: () => useSyncExternalStore(subscribe, () => runtime.status),
    useHostRuntimeSnapshot: () => ({ localRetriesExhausted: false }),
    useHosts: () => [{ serverId: "host-1", label: "Studio Mac" }],
    getHostRuntimeStore: () => ({ resetLocalRetries() {}, runProbeCycleNow: async () => {} }),
  };
});

// Reduced motion is the one input to the motion policy a test has to set; the rest is real.
vi.mock("react-native-reanimated", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-native-reanimated")>()),
  useReducedMotion: () => runtime.reducedMotion,
}));

/**
 * The spinner is a Web Animations loop the compositor runs, which only a real browser reports. It
 * runs while the bar shows, never once the host is back, and not at all under reduced motion.
 */
const mounted: Array<{ root: Root; container: HTMLElement }> = [];

function mount(): HTMLElement {
  const container = document.createElement("div");
  container.style.width = "358px";
  container.style.padding = "16px";
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() =>
    root.render(
      <I18nextProvider i18n={i18n}>
        <ComposerConnectionBar serverId="host-1" />
      </I18nextProvider>,
    ),
  );
  mounted.push({ root, container });
  return container;
}

function setStatus(status: HostRuntimeConnectionStatus): void {
  act(() => {
    runtime.status = status;
    for (const listener of runtime.listeners) listener();
  });
}

function runningAnimations(): number {
  return document.getAnimations().filter((animation) => animation.playState === "running").length;
}

afterEach(() => {
  for (const entry of mounted.splice(0)) {
    act(() => entry.root.unmount());
    entry.container.remove();
  }
  runtime.status = "connecting";
  runtime.reducedMotion = false;
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("focus"));
});

describe("composer connection bar in a browser", () => {
  it("turns its spinner while reconnecting and stops it when the host is back", () => {
    const container = mount();
    expect(container.textContent).toBe("Reconnecting to Studio Mac…");
    expect(runningAnimations()).toBe(1);

    setStatus("offline");
    expect(container.textContent).toBe("Studio Mac is offline · Reconnecting…");
    expect(runningAnimations()).toBe(0);

    setStatus("connecting");
    expect(runningAnimations()).toBe(1);
    setStatus("online");
    expect(container.textContent).toBe("");
    expect(runningAnimations()).toBe(0);
  });

  it("holds its spinner while the window is not focused", () => {
    const container = mount();
    expect(runningAnimations()).toBe(1);
    setWindowFocused(false);
    expect(container.textContent).toBe("Reconnecting to Studio Mac…");
    expect(runningAnimations()).toBe(0);
    setWindowFocused(true);
    expect(runningAnimations()).toBe(1);
  });

  it("draws the spinner still under reduced motion", () => {
    runtime.reducedMotion = true;
    const container = mount();
    expect(container.querySelector('[data-testid="composer-connection-spinner"]')).not.toBeNull();
    expect(runningAnimations()).toBe(0);
  });
});
