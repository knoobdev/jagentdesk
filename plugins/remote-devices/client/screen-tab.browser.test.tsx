import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { PortalProvider } from "@gorhom/portal";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { i18n as testI18n } from "@/i18n/i18next";
import type { RemoteDevicesApi, RemoteDevicesPush } from "./api";
import type { RemoteDeviceView } from "./types";
import { TestActionRegistries } from "@/core-actions/test-utils/test-action-registries";

void testI18n;

beforeEach(() => vi.stubGlobal("React", React));

// The full host API loads every built-in (and their import cycle); the Screen tab gets the real
// implementations of just what its modules import from it.
vi.mock("../../../packages/app/src/plugins/builtin/host-api", async () => {
  const [
    alert,
    button,
    menu,
    trigger,
    platform,
    layout,
    toast,
    video,
    surface,
    badge,
    typing,
    features,
    surfaceInView,
  ] = await Promise.all([
    import("@/components/ui/alert"),
    import("@/components/ui/button"),
    import("@/components/ui/dropdown-menu"),
    import("@/components/ui/dropdown-trigger"),
    import("@/constants/platform"),
    import("@/constants/layout"),
    import("@/contexts/toast-context"),
    import("@/live-view/video"),
    import("@/live-view/video-surface"),
    import("@/live-view/live-badge"),
    import("@/live-view/live-typing"),
    import("@/runtime/host-features"),
    import("@/hooks/use-surface-in-view"),
  ]);
  return {
    Alert: alert.Alert,
    Button: button.Button,
    // expo-clipboard does not resolve from plugins/; the tab only reads and writes text.
    Clipboard: { getStringAsync: async () => "", setStringAsync: async () => true },
    DropdownMenu: menu.DropdownMenu,
    DropdownMenuContent: menu.DropdownMenuContent,
    DropdownMenuItem: menu.DropdownMenuItem,
    DropdownMenuSeparator: menu.DropdownMenuSeparator,
    DropdownTrigger: trigger.DropdownTrigger,
    isWeb: platform.isWeb,
    isNative: platform.isNative,
    useIsCompactFormFactor: layout.useIsCompactFormFactor,
    useToast: toast.useToast,
    useHostFeature: features.useHostFeature,
    useSurfaceInView: surfaceInView.useSurfaceInView,
    frameLatencyMs: video.frameLatencyMs,
    VideoStats: video.VideoStats,
    VideoSurface: surface.VideoSurface,
    videoDecodeSupport: surface.videoDecodeSupport,
    LiveRateBadge: badge.LiveRateBadge,
    LiveTyping: typing.LiveTyping,
  };
});

// The device agent's chat panel is its own feature; the Screen tab only opens it.
vi.mock("./device-chat", () => ({
  useDeviceChat: () => ({ open: true, setOpen: () => {} }),
}));

// ADR-0082 / A45.18 in a real browser: the Screen tab has no Take control, the person's clicks
// reach the device at once, "Display 1 ▾" shows only for a computer with two monitors, and in
// "All displays" a click on the second monitor's part of the picture goes out as `display: "all"`
// in the stitched picture's pixels (a click in the gap under the shorter monitor goes nowhere).

const SERVER = "host_multi_display";

function device(overrides: Partial<RemoteDeviceView> = {}): RemoteDeviceView {
  return {
    key: "dev_studio",
    deviceId: "dev_studio",
    childId: null,
    name: "Studio PC",
    platform: "linux",
    formFactor: "desktop",
    osVersion: "24.04",
    model: null,
    agentVersion: "0.12.8",
    online: true,
    state: "online",
    inUseBy: null,
    lastSeenMs: 0,
    pairedAtMs: 0,
    policy: { mode: "unattended", allowShell: false, allowFiles: false, paused: false },
    capabilities: ["screen", "live", "input"],
    fileRoots: [],
    screen: { width: 1920, height: 1080 },
    status: null,
    childState: null,
    resignDueInDays: null,
    features: { displays: true, allDisplays: true, videoEncoders: [] },
    ...overrides,
  };
}

const TWO_SCREENS = device({
  displays: [
    { id: "0", name: "DP-1", x: 0, y: 0, width: 1920, height: 1080, primary: true },
    { id: "1", name: "HDMI-1", x: 1920, y: 0, width: 1280, height: 1024 },
  ],
});

async function jpegBase64(width: number, height: number): Promise<string> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#468";
  context.fillRect(0, 0, width, height);
  const url = canvas.toDataURL("image/jpeg");
  return url.slice(url.indexOf(",") + 1);
}

interface Call {
  type: string;
  params: Record<string, unknown>;
}

/** The remote_devices RPCs the tab uses: a JPEG stream sized like the watched display. */
function fakeApi(target: RemoteDeviceView) {
  const calls: Call[] = [];
  const handlers = new Set<(message: RemoteDevicesPush) => void>();
  let seq = 0;
  const push = async (display: string | undefined) => {
    const monitors = target.displays ?? [];
    const shown =
      display === "all"
        ? { width: 3200, height: 1080 }
        : (monitors.find((entry) => entry.id === display) ?? target.screen!);
    const width = Math.round(shown.width / 4);
    const height = Math.round(shown.height / 4);
    const jpeg = await jpegBase64(width, height);
    seq += 1;
    for (const handler of handlers)
      handler({
        type: "remote_devices.live.frame",
        payload: {
          key: target.key,
          streamId: "lv_test",
          seq,
          width,
          height,
          sourceWidth: shown.width,
          sourceHeight: shown.height,
          jpegBase64: jpeg,
        },
      });
  };
  const api = {
    client: {
      getLastServerInfoMessage: () => ({
        features: { remoteDevicesLive15: true, remoteDevicesVideo: true },
      }),
    } as unknown as RemoteDevicesApi["client"],
    subscribe(handler: (message: RemoteDevicesPush) => void) {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    async call(type: string, params: Record<string, unknown>) {
      calls.push({ type, params });
      if (type === "remote_devices.live.start.request") {
        setTimeout(() => void push(params.display as string | undefined), 10);
        return { requestId: "r", error: null, streamId: "lv_test", codec: "jpeg" };
      }
      return { requestId: "r", error: null };
    },
  } as unknown as RemoteDevicesApi;
  return { api, calls };
}

const mounted: Array<{ root: Root; container: HTMLDivElement }> = [];

afterEach(() => {
  for (const entry of mounted.splice(0)) {
    act(() => entry.root.unmount());
    entry.container.remove();
  }
});

async function mount(target: RemoteDeviceView) {
  const { ScreenTab } = await import("./screen-tab");
  const { ToastProvider } = await import("@/contexts/toast-context");
  const fake = fakeApi(target);
  const container = document.createElement("div");
  container.style.width = "1200px";
  container.style.height = "700px";
  container.style.display = "flex";
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <TestActionRegistries>
        <QueryClientProvider client={new QueryClient()}>
          <PortalProvider>
            <ToastProvider>
              <ScreenTab api={fake.api} serverId={SERVER} device={target} active />
            </ToastProvider>
          </PortalProvider>
        </QueryClientProvider>
      </TestActionRegistries>,
    ),
  );
  mounted.push({ root, container });
  return { ...fake, container };
}

/** Clicks the live picture at a point of the device frame (its source pixels). */
async function clickPicture(source: { width: number; height: number }, x: number, y: number) {
  const picture = document.querySelector('[data-testid="remote-device-picture"]') as HTMLElement;
  const stage = document.querySelector('[data-testid="remote-device-live"]') as HTMLElement;
  const rect = picture.getBoundingClientRect();
  const clientX = rect.left + (x / source.width) * rect.width;
  const clientY = rect.top + (y / source.height) * rect.height;
  const init = { bubbles: true, pointerId: 1, pointerType: "mouse", button: 0, clientX, clientY };
  await act(async () => {
    stage.dispatchEvent(new PointerEvent("pointerdown", init));
    stage.dispatchEvent(new PointerEvent("pointerup", { ...init, detail: 1 }));
  });
}

/** The first frame of the watched display arrived: clicks map onto the picture now. */
async function waitForFrame(container: HTMLElement, size: string) {
  await vi.waitFor(
    () =>
      expect(container.querySelector('[data-testid="remote-device-frame-size"]')?.textContent).toBe(
        size,
      ),
    { timeout: 5_000 },
  );
}

const inputs = (calls: Call[]) =>
  calls.filter((call) => call.type === "remote_devices.input.request").map((call) => call.params);

describe("Screen tab on a multi-display computer (ADR-0082)", () => {
  it("has no Take control and takes a click at once on a one-screen computer", async () => {
    const { calls, container } = await mount(device());
    await waitForFrame(container, "1920 × 1080");
    expect(container.textContent).not.toContain("Take control");
    expect(container.textContent).not.toContain("Give back to agent");
    expect(container.querySelector('[data-testid="remote-device-control"]')).toBeNull();
    // One screen: no display picker.
    expect(container.querySelector('[data-testid="remote-device-display"]')).toBeNull();
    await clickPicture({ width: 1920, height: 1080 }, 400, 300);
    await vi.waitFor(() => expect(inputs(calls)).toHaveLength(1));
    expect(inputs(calls)[0]).toMatchObject({
      key: "dev_studio",
      action: { kind: "click", x: 400, y: 300, button: "left" },
    });
    expect(inputs(calls)[0]!.display).toBeUndefined();
  });

  it('shows "Display 1 ▾", watches display 2 and "All displays", routing clicks there', async () => {
    const { calls, container } = await mount(TWO_SCREENS);
    const trigger = () =>
      container.querySelector('[data-testid="remote-device-display"]') as HTMLElement;
    await vi.waitFor(() => expect(trigger()).toBeTruthy());
    expect(trigger().textContent).toContain("Display 1");
    const starts = () => calls.filter((call) => call.type === "remote_devices.live.start.request");
    await vi.waitFor(() => expect(starts().at(-1)?.params.display).toBe("0"));

    // The View menu no longer lists displays.
    await page.getByRole("button", { name: "View", exact: true }).click();
    await expect.element(page.getByRole("menuitem", { name: "Fit to window" })).toBeVisible();
    expect(document.querySelector('[data-testid="remote-device-display-1"]')).toBeNull();
    await page.getByRole("menuitem", { name: "Fit to window" }).click();

    // Display 2.
    await page.getByRole("button", { name: /Choose display/ }).click();
    await expect
      .element(page.getByRole("menuitem", { name: /Display 2/ }))
      .toHaveTextContent(/HDMI-1 · 1280 × 1024/);
    await expect
      .element(page.getByRole("menuitem", { name: /All displays/ }))
      .toHaveTextContent(/2 displays side by side · 3200 × 1080/);
    await page.getByRole("menuitem", { name: /Display 2/ }).click();
    await vi.waitFor(() => expect(starts().at(-1)?.params.display).toBe("1"));
    await vi.waitFor(() => expect(trigger().textContent).toContain("Display 2"));
    await waitForFrame(container, "1280 × 1024");
    await clickPicture({ width: 1280, height: 1024 }, 100, 100);
    await vi.waitFor(() => expect(inputs(calls)).toHaveLength(1));
    expect(inputs(calls)[0]).toMatchObject({
      display: "1",
      action: { kind: "click", x: 100, y: 100 },
    });

    // All displays: one 3200 × 1080 picture.
    await page.getByRole("button", { name: /Choose display/ }).click();
    await page.getByRole("menuitem", { name: /All displays/ }).click();
    await vi.waitFor(() => expect(starts().at(-1)?.params.display).toBe("all"));
    await waitForFrame(container, "3200 × 1080");
    await clickPicture({ width: 3200, height: 1080 }, 2020, 100);
    await vi.waitFor(() => expect(inputs(calls)).toHaveLength(2));
    expect(inputs(calls)[1]).toMatchObject({
      display: "all",
      action: { kind: "click", x: 2020, y: 100 },
    });
    // Under the 1024-px-high second monitor there is no screen: nothing is sent.
    await clickPicture({ width: 3200, height: 1080 }, 2020, 1060);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(inputs(calls)).toHaveLength(2);

    // The choice is kept for this device (the persisted store; AsyncStorage is a stub in tests).
    const { useDisplayChoiceStore } = await import("./display-store");
    expect(useDisplayChoiceStore.getState().chosen).toEqual({ [`${SERVER}|dev_studio`]: "all" });
  });
});
