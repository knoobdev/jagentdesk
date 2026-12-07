/** @vitest-environment jsdom */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HostRuntimeConnectionStatus } from "@/runtime/host-runtime";
import { i18n } from "@/i18n/i18next";
import { resolveHostConnectionNotice as resolveComposerConnectionBar } from "@/hosts/connection-notice";
import { AgentOfflineStrip } from "@/panels/agent-offline-state";
import { ComposerConnectionBar } from "./index";

const runtime = vi.hoisted(() => ({
  status: "online" as HostRuntimeConnectionStatus,
  listeners: new Set<() => void>(),
  motion: "moving" as "moving" | "held" | "resting",
  retriesExhausted: false,
  resetLocalRetries: vi.fn(),
  runProbeCycleNow: vi.fn(async () => {}),
}));

vi.mock("@/runtime/host-runtime", async () => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    runtime.listeners.add(listener);
    return () => runtime.listeners.delete(listener);
  };
  return {
    useHostRuntimeConnectionStatus: () => useSyncExternalStore(subscribe, () => runtime.status),
    useHostRuntimeSnapshot: () =>
      useSyncExternalStore(subscribe, () => runtime.retriesExhausted)
        ? { localRetriesExhausted: true }
        : { localRetriesExhausted: false },
    useHosts: () => [{ serverId: "host-1", label: "Studio Mac" }],
    getHostRuntimeStore: () => ({
      resetLocalRetries: runtime.resetLocalRetries,
      runProbeCycleNow: runtime.runProbeCycleNow,
    }),
  };
});

// The bar's spinner follows the indicator motion policy; the loop itself is the browser's.
const loops = vi.hoisted(() => ({ calls: [] as Array<unknown> }));
vi.mock("@/components/indicator-motion", () => ({
  useIndicatorMotion: () => runtime.motion,
}));
vi.mock("@/components/indicator-motion/loop.web", () => ({
  useIndicatorLoop: (loop: unknown) => {
    loops.calls.push(loop);
    return { current: null };
  },
}));

function setStatus(status: HostRuntimeConnectionStatus): void {
  act(() => {
    runtime.status = status;
    for (const listener of runtime.listeners) listener();
  });
}

function renderBar() {
  return render(
    <I18nextProvider i18n={i18n}>
      <ComposerConnectionBar serverId="host-1" />
    </I18nextProvider>,
  );
}

beforeEach(() => {
  runtime.status = "online";
  runtime.motion = "moving";
  runtime.retriesExhausted = false;
  runtime.resetLocalRetries.mockClear();
  runtime.runProbeCycleNow.mockClear();
  loops.calls = [];
});
afterEach(cleanup);

describe("resolveComposerConnectionBar", () => {
  it("hides only for a connected host", () => {
    expect(resolveComposerConnectionBar("online")).toBe("hidden");
    expect(resolveComposerConnectionBar("connecting")).toBe("reconnecting");
    expect(resolveComposerConnectionBar("idle")).toBe("reconnecting");
    expect(resolveComposerConnectionBar("offline")).toBe("offline");
    expect(resolveComposerConnectionBar("error")).toBe("offline");
  });

  it("stops promising a reconnect once a local host used up its retries", () => {
    expect(resolveComposerConnectionBar("offline", true)).toBe("stopped");
    expect(resolveComposerConnectionBar("connecting", true)).toBe("stopped");
    expect(resolveComposerConnectionBar("online", true)).toBe("hidden");
  });
});

describe("ComposerConnectionBar", () => {
  it("shows nothing, and runs no spinner, while the host is connected", () => {
    renderBar();
    expect(screen.queryByTestId("composer-connection-bar")).toBeNull();
    expect(screen.queryByTestId("composer-connection-spinner")).toBeNull();
    expect(loops.calls).toEqual([]);
  });

  it("names the host with a turning spinner while it reconnects", () => {
    runtime.status = "connecting";
    renderBar();
    const bar = screen.getByTestId("composer-connection-bar");
    expect(bar.textContent).toBe("Reconnecting to Studio Mac…");
    expect(screen.getByTestId("composer-connection-spinner")).toBeTruthy();
    expect(screen.queryByTestId("composer-connection-offline-dot")).toBeNull();
    expect(loops.calls.at(-1)).not.toBeNull();
  });

  it("draws the spinner still when the system asks for reduced motion", () => {
    runtime.status = "connecting";
    runtime.motion = "resting";
    renderBar();
    expect(screen.getByTestId("composer-connection-spinner")).toBeTruthy();
    expect(loops.calls.length).toBeGreaterThan(0);
    expect(loops.calls.every((loop) => loop === null)).toBe(true);
  });

  it("says the host is offline with a danger dot once it reports itself gone", () => {
    runtime.status = "offline";
    renderBar();
    expect(screen.getByTestId("composer-connection-bar").textContent).toBe(
      "Studio Mac is offline · Reconnecting…",
    );
    expect(screen.getByTestId("composer-connection-offline-dot")).toBeTruthy();
    expect(screen.queryByTestId("composer-connection-spinner")).toBeNull();
  });

  it("offers Retry instead of a spinner when the app stopped retrying", () => {
    runtime.status = "offline";
    runtime.retriesExhausted = true;
    renderBar();
    const bar = screen.getByTestId("composer-connection-bar");
    expect(bar.textContent).toContain("Can't reach Studio Mac");
    expect(bar.textContent).not.toContain("Reconnecting");
    expect(screen.queryByTestId("composer-connection-spinner")).toBeNull();
    fireEvent.click(screen.getByTestId("composer-connection-retry"));
    expect(runtime.resetLocalRetries).toHaveBeenCalledWith("host-1");
    expect(runtime.runProbeCycleNow).toHaveBeenCalledWith("host-1");
  });

  it("leaves in place when the host comes back", () => {
    runtime.status = "offline";
    renderBar();
    setStatus("connecting");
    expect(screen.getByTestId("composer-connection-bar").textContent).toBe(
      "Reconnecting to Studio Mac…",
    );
    setStatus("online");
    expect(screen.queryByTestId("composer-connection-bar")).toBeNull();
    expect(screen.queryByTestId("composer-connection-spinner")).toBeNull();
  });
});

describe("the chat strip and the composer bar", () => {
  it("say the same thing in every state, and neither promises a reconnect that stopped", () => {
    const cases: Array<[HostRuntimeConnectionStatus, boolean, string]> = [
      ["connecting", false, "Reconnecting to Studio Mac…"],
      ["offline", false, "Studio Mac is offline · Reconnecting…"],
      ["error", false, "Studio Mac is offline · Reconnecting…"],
      ["offline", true, "Can't reach Studio Mac"],
    ];
    for (const [status, exhausted, label] of cases) {
      runtime.status = status;
      runtime.retriesExhausted = exhausted;
      const view = render(
        <I18nextProvider i18n={i18n}>
          <AgentOfflineStrip serverId="host-1" />
          <ComposerConnectionBar serverId="host-1" />
        </I18nextProvider>,
      );
      const strip = screen.getByTestId("agent-offline-strip");
      const bar = screen.getByTestId("composer-connection-bar");
      expect(strip.textContent).toBe(label);
      expect(bar.textContent?.startsWith(label)).toBe(true);
      expect(strip.getAttribute("data-state")).toBe(bar.getAttribute("data-state"));
      view.unmount();
    }
  });

  it("both leave when the host is online", () => {
    runtime.status = "online";
    render(
      <I18nextProvider i18n={i18n}>
        <AgentOfflineStrip serverId="host-1" />
        <ComposerConnectionBar serverId="host-1" />
      </I18nextProvider>,
    );
    expect(screen.queryByTestId("agent-offline-strip")).toBeNull();
    expect(screen.queryByTestId("composer-connection-bar")).toBeNull();
  });
});
