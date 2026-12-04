import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { fireEvent, within } from "@testing-library/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import type { ScreenFrame } from "@jagentdesk/protocol/binary-frames/index";
import type { SimDevice } from "@jagentdesk/protocol/simulator/rpc-schemas";
import { i18n as testI18n } from "@/i18n/i18next";
import { useSessionStore } from "@/stores/session-store";
import type { SimDevicePanel as SimDevicePanelType } from "./sim-device-panel";

void testI18n;

beforeEach(() => vi.stubGlobal("React", React));

// The full host API loads every built-in (and their import cycle); the panel gets the real
// implementations of just what its modules import from it.
vi.mock("../../../packages/app/src/plugins/builtin/host-api", async () => {
  const [
    button,
    segmented,
    skeleton,
    confirm,
    platform,
    layout,
    sessionStore,
    base64,
    sheet,
    alert,
    toggle,
    query,
    video,
    surface,
    keys,
    badge,
    typing,
    surfaceInView,
  ] = await Promise.all([
    import("@/components/ui/button"),
    import("@/components/ui/segmented-control"),
    import("@/components/ui/skeleton"),
    import("@/utils/confirm-dialog"),
    import("@/constants/platform"),
    import("@/constants/layout"),
    import("@/stores/session-store"),
    import("@/utils/base64-bytes"),
    import("@/components/adaptive-modal-sheet"),
    import("@/components/ui/alert"),
    import("@/components/ui/switch"),
    import("@/data/query"),
    import("@/live-view/video"),
    import("@/live-view/video-surface"),
    import("@/live-view/keyboard-sink"),
    import("@/live-view/live-badge"),
    import("@/live-view/live-typing"),
    import("@/hooks/use-surface-in-view"),
  ]);
  return {
    Button: button.Button,
    SegmentedControl: segmented.SegmentedControl,
    Skeleton: skeleton.Skeleton,
    SkeletonLines: skeleton.SkeletonLines,
    confirmDialog: confirm.confirmDialog,
    isNative: platform.isNative,
    isWeb: platform.isWeb,
    useIsCompactFormFactor: layout.useIsCompactFormFactor,
    useSessionStore: sessionStore.useSessionStore,
    bytesToBase64: base64.bytesToBase64,
    AdaptiveModalSheet: sheet.AdaptiveModalSheet,
    AdaptiveTextInput: sheet.AdaptiveTextInput,
    Alert: alert.Alert,
    Switch: toggle.Switch,
    useFetchQuery: query.useFetchQuery,
    frameLatencyMs: video.frameLatencyMs,
    VideoStats: video.VideoStats,
    VideoSurface: surface.VideoSurface,
    videoDecodeSupport: surface.videoDecodeSupport,
    KeyboardSink: keys.KeyboardSink,
    LiveRateBadge: badge.LiveRateBadge,
    LiveTyping: typing.LiveTyping,
    useSurfaceInView: surfaceInView.useSurfaceInView,
    // Sideload's Apple ID sign-in slot (ADR-0085); these tests never reach touch setup.
    BuiltinAppleAccountSetup: () => null,
    AppleAccountSetupUnavailable: () => null,
    useAppleAccountSetupAvailable: () => true,
  };
});

// ADR-0080 in a real browser: the Sims device panel has no "Type into the focused field" box;
// clicking the live screen focuses the shared typing field (muted notice, no ring), typed text
// and named keys reach the device in order, and the corner badge reads "fps · ms · JPEG".

const SERVER = "host_sims_test";
const noop = () => {};
const DEVICE: SimDevice = {
  udid: "android:serial:R58M123ABC",
  name: "Pixel 8",
  state: "Connected",
  isBooted: true,
  runtime: "Android 14",
  deviceType: "Google Pixel 8",
  slimState: "unknown",
  platform: "android",
  kind: "physical",
  connection: "usb",
  controlEnabled: true,
  readiness: "ready",
  screenAvailable: true,
  osVersion: "14",
  model: "Google Pixel 8",
};

async function jpegBytes(): Promise<Uint8Array> {
  const canvas = document.createElement("canvas");
  canvas.width = 72;
  canvas.height = 160;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#3a6";
  context.fillRect(0, 0, 72, 160);
  const blob = await new Promise<Blob>((resolve) =>
    canvas.toBlob((b) => resolve(b!), "image/jpeg"),
  );
  return new Uint8Array(await blob.arrayBuffer());
}

interface Scripted {
  client: DaemonClient;
  typed: string[];
  stop: () => void;
}

// The DaemonClient surface the panel uses, scripted: a JPEG stream and recorded input.
function scriptedClient(
  jpeg: Uint8Array,
  stream: { fps: number; source: "scrcpy" | "screencap" | "wda-mjpeg" } = {
    fps: 30,
    source: "scrcpy",
  },
): Scripted {
  const typed: string[] = [];
  let timer: ReturnType<typeof setInterval> | null = null;
  const handlers = new Map<string, (frame: ScreenFrame) => void>();
  const ok = async () => ({ requestId: "r", error: null });
  const client = {
    onSimulatorScreenFrame: (id: string, handler: (frame: ScreenFrame) => void) => {
      handlers.set(id, handler);
      return () => handlers.delete(id);
    },
    onSimulatorScreenVideo: () => () => {},
    simulatorScreenSubscribe: async (options: { subscriptionId: string }) => {
      let seq = 0;
      timer = setInterval(() => {
        seq += 1;
        handlers.get(options.subscriptionId)?.({
          subscriptionId: options.subscriptionId,
          seq,
          width: 72,
          height: 160,
          timestamp_ms: Date.now(),
          jpeg,
        });
      }, 1000 / stream.fps);
      return {
        requestId: "r",
        error: null,
        subscriptionId: options.subscriptionId,
        source: stream.source,
        codec: "jpeg",
      };
    },
    simulatorScreenUnsubscribe: () => {
      if (timer) clearInterval(timer);
    },
    simulatorScreenRequestKeyframe: ok,
    simulatorInputText: async (options: { text: string }) => {
      typed.push(options.text);
      return { requestId: "r", error: null };
    },
    simulatorPressKey: async (options: { key: string }) => {
      typed.push(`<${options.key}>`);
      return { requestId: "r", error: null, udid: DEVICE.udid };
    },
    simulatorTap: async () => {
      typed.push("<tap>");
      return { requestId: "r", error: null };
    },
    simulatorSwipe: ok,
    simulatorLogsSubscribe: ok,
    simulatorLogsUnsubscribe: () => {},
    onSimulatorLogChunk: () => () => {},
  } as unknown as DaemonClient;
  return {
    client,
    typed,
    stop: () => {
      if (timer) clearInterval(timer);
    },
  };
}

const mounted: Array<{ root: Root; container: HTMLDivElement; stop: () => void }> = [];

afterEach(() => {
  for (const entry of mounted.splice(0)) {
    act(() => entry.root.unmount());
    entry.stop();
    entry.container.remove();
  }
});

function mountPanel(
  SimDevicePanel: typeof SimDevicePanelType,
  device: SimDevice,
  scripted: Scripted,
) {
  const container = document.createElement("div");
  container.style.width = "420px";
  container.style.height = "860px";
  container.style.display = "flex";
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <SimDevicePanel
          serverId={SERVER}
          device={device}
          client={scripted.client}
          onClose={noop}
          onChanged={noop}
        />
      </QueryClientProvider>,
    ),
  );
  mounted.push({ root, container, stop: scripted.stop });
  return within(container);
}

async function settle(ms = 50): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

async function loadPanel(): Promise<typeof SimDevicePanelType> {
  return (await import("./sim-device-panel")).SimDevicePanel;
}

describe("Sims device panel (ADR-0080)", () => {
  it("types straight into the device from the live screen, with no separate text box", async () => {
    const SimDevicePanel = await loadPanel();
    useSessionStore.setState((state) => ({
      sessions: {
        ...state.sessions,
        [SERVER]: { serverInfo: { features: { simsSmoothScreen: true } } },
      } as typeof state.sessions,
    }));
    const scripted = scriptedClient(await jpegBytes());
    const view = mountPanel(SimDevicePanel, DEVICE, scripted);

    // No "Type into the focused field" box and no Send button.
    expect(view.queryByPlaceholderText("Type into the focused field")).toBeNull();
    expect(view.queryByTestId("device-type-input")).toBeNull();
    expect(view.queryByTestId("device-type-send")).toBeNull();

    await vi.waitFor(() => expect(view.getByTestId("device-live-jpeg")).toBeTruthy(), {
      timeout: 5_000,
    });
    await settle(1_300);
    // fps · ms · JPEG, the Remote devices badge.
    expect(view.getByTestId("device-live-rate").textContent).toMatch(/^\d+ fps · \d+ ms · JPEG$/);
    const fps = Number(
      /^(\d+) fps/.exec(view.getByTestId("device-live-rate").textContent ?? "")?.[1],
    );
    expect(fps).toBeGreaterThanOrEqual(24);

    // Click the screen: the hidden field takes the keyboard and the muted notice shows.
    expect(view.queryByTestId("device-typing")).toBeNull();
    const screen = view.getByTestId("device-live-screen");
    await act(async () => {
      fireEvent.mouseDown(screen, { button: 0, clientX: 50, clientY: 50 });
      fireEvent.mouseUp(screen, { button: 0, clientX: 50, clientY: 50 });
      fireEvent.click(screen, { clientX: 50, clientY: 50 });
    });
    const field = view.getByTestId("device-keyboard-sink") as HTMLTextAreaElement;
    await vi.waitFor(() => expect(document.activeElement).toBe(field));
    expect(view.getByTestId("device-typing").textContent).toBe(
      "Typing goes to Pixel 8 — click outside to stop",
    );

    // Text (as the browser commits it), then Backspace and Enter as named keys.
    await act(async () => {
      field.value = "hi";
      field.dispatchEvent(new InputEvent("input", { bubbles: true, data: "hi" }));
      fireEvent.keyDown(field, { key: "Backspace" });
      fireEvent.keyDown(field, { key: "Enter" });
    });
    // The click was a tap on the device too; the typing follows in order.
    await vi.waitFor(() =>
      expect(scripted.typed).toEqual(["<tap>", "hi", "<backspace>", "<enter>"]),
    );

    // Click outside: the keyboard goes back to the app and the notice hides.
    await act(async () => {
      field.blur();
    });
    await settle();
    expect(view.queryByTestId("device-typing")).toBeNull();
  }, 180_000);

  it("labels an iPhone on screenshots as a preview, and types only once touch is on", async () => {
    const SimDevicePanel = await loadPanel();
    const iphone: SimDevice = {
      ...DEVICE,
      udid: "ios:00008110-001A2B3C4D5E6F70",
      name: "iPhone 13",
      platform: "ios",
      runtime: "iOS 18.5",
      deviceType: "iPhone 13",
      model: "iPhone 13",
      readiness: "needs_wda",
    };
    const scripted = scriptedClient(await jpegBytes(), { fps: 2, source: "screencap" });
    const view = mountPanel(SimDevicePanel, iphone, scripted);
    await vi.waitFor(() => expect(view.getByTestId("device-live-jpeg")).toBeTruthy(), {
      timeout: 5_000,
    });
    expect(view.getByTestId("device-screen-preview").textContent).toBe(
      "Preview — touch to enable smooth view",
    );
    // No typing before Enable touch: the first tap opens the setup instead.
    expect(view.queryByTestId("device-keyboard-sink")).toBeNull();
    expect(view.getByTestId("device-screen-status").textContent).toContain(
      "Tap the screen to turn on touch",
    );
  }, 180_000);
});
