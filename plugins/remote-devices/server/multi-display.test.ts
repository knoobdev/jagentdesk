import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import pino from "pino";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DeviceInputAction } from "@jagentdesk/protocol/remote-devices/wire";
import { SimDesktop } from "../../../packages/server/src/server/remote-devices/sim/desktop.js";
import { SimScreen } from "../../../packages/server/src/server/remote-devices/sim/screen.js";
import { createDeviceAgentTools } from "./agent-tools.js";
import type { DeviceLink } from "./device-link.js";
import { RemoteDevicesService, USER_ACTIVE_WINDOW_MS, type RemoteDevicesDeps } from "./service.js";
import type { DeviceActor } from "./sessions.js";

// ADR-0082 / A45.18 on the daemon: a simulated computer with two monitors (1920×1080 at 0,0 and
// 1280×1024 at 1920,0). Agents name a display by its device_list number or "all"; the person's
// input goes to the display their view shows; "In use by you" follows the person's last input.
// The engine and the simulated monitors are real; only the socket between them is in-process.

const DEVICE = "dev_two_screens";
const ONE = "dev_one_screen";
const USER: DeviceActor = { kind: "user" };

interface Sent {
  type: string;
  display?: string;
  action?: DeviceInputAction;
}

let home: string;
let service: RemoteDevicesService;
let desktop: SimDesktop;
let sent: Sent[];
let broadcasts: Array<{ type: string; payload: unknown }>;

function screen(width: number, height: number, name: string): SimScreen {
  return new SimScreen({ width, height, name, saveDir: home });
}

/** The device side of the socket: requests run on the simulated monitors. */
function linkFor(target: SimDesktop) {
  return {
    isOpen: true,
    sendJson: async (message: { type: string; sessionId?: string; scopes?: string[] }) => {
      if (message.type === "device.session.request")
        queueMicrotask(() =>
          service.sessions.answer(message.sessionId!, {
            granted: true,
            scopes: message.scopes as never,
          }),
        );
    },
    request: async (message: {
      type: string;
      display?: string;
      action?: DeviceInputAction;
      maxEdge?: number;
      quality?: number;
      filter?: string;
      maxNodes?: number;
    }) => {
      sent.push({
        type: message.type,
        ...(message.display ? { display: message.display } : {}),
        ...(message.action ? { action: message.action } : {}),
      });
      switch (message.type) {
        case "device.screenshot.request": {
          const shot = target.screenshot(message.display, {
            maxEdge: message.maxEdge!,
            quality: message.quality!,
          });
          return {
            payload: {
              width: shot.width,
              height: shot.height,
              sourceX: shot.region.x,
              sourceY: shot.region.y,
              sourceWidth: shot.region.width,
              sourceHeight: shot.region.height,
            },
            bytes: shot.jpeg,
          };
        }
        case "device.input.request":
          target.apply(message.display, message.action!);
          return { payload: {} };
        case "device.ui_tree.request":
          return {
            payload: target.uiTree(message.display, message.filter, message.maxNodes ?? 500),
          };
        default:
          return { payload: {} };
      }
    },
    rejectSession: () => {},
    close: () => {},
  };
}

function register(deviceId: string, displays: boolean): void {
  service.registry.put({
    deviceId,
    publicKey: "test-key",
    info: {
      name: displays ? "Studio PC" : "Laptop",
      platform: "linux",
      formFactor: "desktop",
      osVersion: "24.04",
      agentVersion: "0.12.8",
    },
    pairedAtMs: Date.now(),
    lastSeenMs: Date.now(),
    policy: { mode: "unattended", allowShell: false, allowFiles: false, paused: false },
    capabilities: ["screen", "live", "input", "a11y_tree", "open"],
    fileRoots: [],
    screen: { width: 1920, height: 1080, scale: 1 },
    ...(displays
      ? {
          features: { displays: true, allDisplays: true },
          displays: desktop.displays(),
        }
      : { features: { displays: true, allDisplays: true } }),
  } as never);
}

function tools(agentId = "agent-1", title = "Arrange windows") {
  const list = createDeviceAgentTools({
    service,
    callerAgentId: agentId,
    callerAgentTitle: () => title,
    callerCwd: () => null,
    requestPermission: async () => true,
  });
  return async (name: string, args: Record<string, unknown>, device = DEVICE) => {
    const tool = list.find((entry) => entry.name === name)!;
    const result = await tool.handler({ device, ...args }, {});
    return {
      isError: result.isError === true,
      text: result.content
        .filter((part) => part.type === "text")
        .map((part) => (part as { text: string }).text)
        .join("\n"),
    };
  };
}

const monitor = (index: number) => desktop.monitors[index]!.screen;
const inputs = () => sent.filter((entry) => entry.type === "device.input.request");

beforeEach(async () => {
  home = await mkdtemp(path.join(tmpdir(), "jad-multi-display-"));
  sent = [];
  broadcasts = [];
  desktop = new SimDesktop([
    {
      id: "0",
      spec: { width: 1920, height: 1080, x: 0, y: 0, name: "DP-1" },
      screen: screen(1920, 1080, "one"),
    },
    {
      id: "1",
      spec: { width: 1280, height: 1024, x: 1920, y: 0, name: "HDMI-1" },
      screen: screen(1280, 1024, "two"),
    },
  ]);
  service = new RemoteDevicesService({
    home,
    logger: pino({ level: "silent" }),
    host: {
      offerContext: () => ({ hostName: "Test host", serverId: "srv_test" }),
      ingress: { setHandler: () => () => {} },
    } as unknown as RemoteDevicesDeps["host"],
    broadcast: (message) => broadcasts.push(message),
    requestPermission: async () => true,
  });
  register(DEVICE, true);
  register(ONE, false);
  const links = (service as unknown as { links: Map<string, DeviceLink> }).links;
  links.set(DEVICE, linkFor(desktop) as unknown as DeviceLink);
  const single = new SimDesktop([
    {
      id: "0",
      spec: { width: 1920, height: 1080, x: 0, y: 0 },
      screen: screen(1920, 1080, "solo"),
    },
  ]);
  links.set(ONE, linkFor(single) as unknown as DeviceLink);
});

afterEach(async () => {
  vi.useRealTimers();
  service.stop();
  await rm(home, { recursive: true, force: true });
});

describe("agent tools on a two-monitor computer (ADR-0082 §3)", () => {
  it("device_list numbers the displays with their names, sizes and positions", async () => {
    const list = JSON.parse((await tools()("device_list", {})).text) as {
      devices: Array<{ id: string; displays?: unknown }>;
    };
    expect(list.devices.find((entry) => entry.id === DEVICE)!.displays).toEqual([
      { display: "1", name: "DP-1", width: 1920, height: 1080, x: 0, y: 0, primary: true },
      { display: "2", name: "HDMI-1", width: 1280, height: 1024, x: 1920, y: 0 },
    ]);
    expect(list.devices.find((entry) => entry.id === ONE)!.displays).toBeUndefined();
  });

  it('device_screenshot { display: "2" } then device_click lands on display 2', async () => {
    const call = tools();
    const shot = await call("device_screenshot", { display: "2" });
    expect(shot.isError).toBe(false);
    expect(shot.text).toContain("display 2 (HDMI-1, 1280×1024)");
    expect(shot.text).toContain('pass display "2"');
    expect(sent.at(-1)).toMatchObject({ type: "device.screenshot.request", display: "1" });
    const click = await call("device_click", { display: "2", x: 100, y: 100 });
    expect(click.text).toBe("Clicked at 100,100 on display 2 (HDMI-1, 1280×1024)");
    expect(monitor(1).pointer).toEqual({ x: 100, y: 100 });
    expect(monitor(0).pointer).toEqual({ x: 0, y: 0 });
  });

  it("without display everything stays on the primary display", async () => {
    const call = tools();
    await call("device_screenshot", {});
    // 1920 wide screenshots come back 1280 wide: image 100,100 is device 150,150.
    expect((await call("device_click", { x: 100, y: 100 })).text).toBe("Clicked at 100,100");
    expect(monitor(0).pointer).toEqual({ x: 150, y: 150 });
    expect(inputs().at(-1)!.display).toBeUndefined();
  });

  it('"all" is one 3200×1080 picture whose points reach the monitor under them', async () => {
    const call = tools();
    const shot = await call("device_screenshot", { display: "all" });
    expect(shot.text).toContain("Screenshot 1280×432 px");
    expect(shot.text).toContain("all displays (3200×1080)");
    expect(shot.text).toContain("covers device pixels 3200×1080 at 0,0");
    // Image 808,40 × 2.5 = 2020,100: display 2's own 100,100.
    await call("device_click", { display: "all", x: 808, y: 40 });
    expect(inputs().at(-1)).toMatchObject({ display: "all", action: { x: 2020, y: 100 } });
    expect(monitor(1).pointer).toEqual({ x: 100, y: 100 });
    // Typing goes to the monitor with focus (the one just clicked).
    expect((await call("device_type", { display: "all", text: "hi" })).text).toBe(
      "Typed 2 characters on all displays (3200×1080)",
    );
  });

  it("drag and scroll take display too", async () => {
    const call = tools();
    await call("device_screenshot", { display: "2" });
    await call("device_drag", { display: "2", from: { x: 10, y: 10 }, to: { x: 50, y: 60 } });
    await call("device_scroll", { display: "2", x: 30, y: 40, dy: 2 });
    expect(inputs().map((entry) => [entry.display, entry.action!.kind])).toEqual([
      ["1", "drag"],
      ["1", "scroll"],
    ]);
    expect(monitor(1).pointer).toEqual({ x: 30, y: 40 });
  });

  it("refuses an unknown display and says what to pass", async () => {
    const result = await tools()("device_screenshot", { display: "3" });
    expect(result).toEqual({
      isError: true,
      text: 'No display "3" on this device. Use "1", "2" or "all" (see device_list).',
    });
    expect(sent.filter((entry) => entry.type === "device.screenshot.request")).toHaveLength(0);
  });

  it("a one-screen computer takes no display beyond 1", async () => {
    const call = tools();
    expect((await call("device_screenshot", { display: "1" }, ONE)).isError).toBe(false);
    expect(await call("device_click", { display: "2", x: 1, y: 1 }, ONE)).toEqual({
      isError: true,
      text: "This device has one display; omit `display`.",
    });
  });

  it("an agent without allDisplays is told to update it", async () => {
    const record = service.registry.get(DEVICE)!;
    service.registry.put({ ...record, features: { displays: true } });
    const result = await tools()("device_screenshot", { display: "all" });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("update the device agent");
  });
});

describe("the person's input (ADR-0082 §1–2)", () => {
  it("goes to the display the app names, or the stitched picture's monitor", async () => {
    await service.input(
      USER,
      DEVICE,
      { kind: "click", x: 100, y: 100, button: "left", count: 1 },
      {
        space: "device",
        liveDisplay: "1",
      },
    );
    expect(monitor(1).pointer).toEqual({ x: 100, y: 100 });
    await service.input(
      USER,
      DEVICE,
      { kind: "click", x: 2020, y: 200, button: "left", count: 1 },
      {
        space: "device",
        liveDisplay: "all",
      },
    );
    expect(inputs().at(-1)!.display).toBe("all");
    expect(monitor(1).pointer).toEqual({ x: 100, y: 200 });
    await service.input(
      USER,
      DEVICE,
      { kind: "click", x: 300, y: 300, button: "left", count: 1 },
      {
        space: "device",
        liveDisplay: "all",
      },
    );
    expect(monitor(0).pointer).toEqual({ x: 300, y: 300 });
  });

  it('shows "In use by you" from the first input until 5 s after the last', async () => {
    vi.useFakeTimers();
    expect(service.get(DEVICE)!.userControl).toBe(false);
    await service.input(USER, DEVICE, { kind: "key", keys: ["a"] }, { space: "device" });
    const view = service.get(DEVICE)!;
    expect(view.userControl).toBe(true);
    expect(view.inUseBy).toEqual({ kind: "user" });
    const changes = () =>
      broadcasts.filter((message) => message.type === "remote_devices.device.changed").length;
    const afterFirst = changes();
    expect(afterFirst).toBeGreaterThan(0);
    // More input inside the window does not announce the device again.
    await service.input(USER, DEVICE, { kind: "move", x: 5, y: 5 }, { space: "device" });
    expect(changes()).toBe(afterFirst);
    await vi.advanceTimersByTimeAsync(USER_ACTIVE_WINDOW_MS + 100);
    expect(service.get(DEVICE)!.userControl).toBe(false);
    expect(changes()).toBe(afterFirst + 1);
  });

  it("with an agent at work the device shows both", async () => {
    await tools()("device_click", { x: 1, y: 1 });
    await service.input(USER, DEVICE, { kind: "key", keys: ["a"] }, { space: "device" });
    const view = service.get(DEVICE)!;
    expect(view.inUseBy).toMatchObject({ kind: "agent", agentTitle: "Arrange windows" });
    expect(view.userControl).toBe(true);
  });
});
