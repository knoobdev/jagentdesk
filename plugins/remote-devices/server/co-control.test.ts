import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import pino from "pino";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDeviceAgentTools } from "./agent-tools.js";
import type { DeviceLink } from "./device-link.js";
import { DeviceRequestError } from "./device-link.js";
import { INPUT_STALL_MS, RemoteDevicesService, type RemoteDevicesDeps } from "./service.js";
import type { DeviceActor } from "./sessions.js";

// ADR-0074 §1 / spec A45.11: the person's Take control shares the device with the agent, both
// input streams run through one ordered queue, the agent hears when the person is active, and
// Pause agent refuses agent calls. The engine is real; only the device socket is a fake.

const DEVICE = "dev_office";
const USER: DeviceActor = { kind: "user" };

interface SentRequest {
  type: string;
  sessionId: string;
  action?: { kind: string };
  finish(): void;
}

/** A device that grants every session and answers each request when the test says so. */
class FakeDevice {
  readonly requests: SentRequest[] = [];
  autoAnswer = true;
  /** Report each request as written to the socket (the real link does). */
  reportWrites = false;
  /** Answer the next live.start with no_session (the device restarted and lost the session). */
  loseSessionOnce = false;
  constructor(private readonly service: () => RemoteDevicesService) {}

  readonly link = {
    isOpen: true,
    sendJson: async (message: { type: string; sessionId?: string; scopes?: string[] }) => {
      if (message.type === "device.session.request")
        queueMicrotask(() =>
          this.service().sessions.answer(message.sessionId!, {
            granted: true,
            scopes: message.scopes as never,
          }),
        );
    },
    request: (
      message: { type: string; sessionId: string; action?: { kind: string } },
      _timeoutMs?: number,
      options?: { onWritten?: () => void },
    ) =>
      new Promise((resolve, reject) => {
        const finish = () => resolve({ payload: {}, bytes: undefined });
        this.requests.push({ ...message, finish });
        if (message.type === "device.live.start.request" && this.loseSessionOnce) {
          this.loseSessionOnce = false;
          reject(new DeviceRequestError("no_session", "no active control session"));
          return;
        }
        if (this.reportWrites) queueMicrotask(() => options?.onWritten?.());
        if (this.autoAnswer) finish();
      }),
    rejectSession: () => {},
    close: () => {},
  };

  inputs(): string[] {
    return this.requests
      .filter((request) => request.type === "device.input.request")
      .map((request) => request.action!.kind);
  }
}

let home: string;
let service: RemoteDevicesService;
let device: FakeDevice;

function agentTools(agentId: string, title: string) {
  const tools = createDeviceAgentTools({
    service,
    callerAgentId: agentId,
    callerAgentTitle: () => title,
    callerCwd: () => null,
    requestPermission: async () => true,
  });
  return async (name: string, args: Record<string, unknown>) => {
    const tool = tools.find((entry) => entry.name === name)!;
    const result = await tool.handler({ device: DEVICE, ...args }, {});
    return {
      isError: result.isError === true,
      text: result.content
        .filter((part) => part.type === "text")
        .map((part) => (part as { text: string }).text)
        .join("\n"),
    };
  };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
}

beforeEach(async () => {
  home = await mkdtemp(path.join(tmpdir(), "jad-co-control-"));
  service = new RemoteDevicesService({
    home,
    logger: pino({ level: "silent" }),
    host: {
      offerContext: () => ({ hostName: "Test host", serverId: "srv_test" }),
      ingress: { setHandler: () => () => {} },
    } as unknown as RemoteDevicesDeps["host"],
    broadcast: () => {},
    requestPermission: async () => true,
  });
  service.registry.put({
    deviceId: DEVICE,
    publicKey: "test-key",
    info: {
      name: "Office PC",
      platform: "windows",
      formFactor: "desktop",
      osVersion: "11",
      agentVersion: "0.12.6",
    },
    pairedAtMs: Date.now(),
    lastSeenMs: Date.now(),
    policy: { mode: "unattended", allowShell: false, allowFiles: false, paused: false },
    capabilities: ["screen", "live", "input", "open"],
    fileRoots: [],
    screen: { width: 1920, height: 1080, scale: 1 },
  } as never);
  device = new FakeDevice(() => service);
  (service as unknown as { links: Map<string, DeviceLink> }).links.set(
    DEVICE,
    device.link as unknown as DeviceLink,
  );
});

afterEach(async () => {
  service.sessions.stop();
  await rm(home, { recursive: true, force: true });
});

describe("device co-control (ADR-0074 §1, A45.11)", () => {
  it("lets the agent act while the person has taken control", async () => {
    const call = agentTools("agent-1", "Fix the login form");
    service.takeControl(DEVICE);
    const click = await call("device_click", { x: 10, y: 20 });
    expect(click.isError).toBe(false);
    expect(click.text).not.toContain("in use");
    const typed = await call("device_type", { text: "hello" });
    expect(typed.isError).toBe(false);
    expect(device.inputs()).toEqual(["click", "type"]);
    const view = service.get(DEVICE)!;
    expect(view.userControl).toBe(true);
    expect(view.inUseBy).toMatchObject({ kind: "agent", agentTitle: "Fix the login form" });
  });

  it("runs the person's and the agent's input in one queue, in arrival order", async () => {
    const call = agentTools("agent-1", "Agent");
    service.takeControl(DEVICE);
    // Both sessions exist before the race (the person is already typing), so only the queue
    // decides the order.
    await service.input(USER, DEVICE, { kind: "key", keys: ["shift"] }, { space: "device" });
    expect((await call("device_click", { x: 1, y: 1 })).isError).toBe(false);
    device.autoAnswer = false;
    device.requests.length = 0;

    const userKeys = service.input(USER, DEVICE, { kind: "type", text: "ab" }, { space: "device" });
    const agentClick = call("device_click", { x: 5, y: 5 });
    const userEnter = service.input(
      USER,
      DEVICE,
      { kind: "key", keys: ["enter"] },
      {
        space: "device",
      },
    );
    await settle();
    // Only the first step is on the wire; the rest wait their turn.
    expect(device.inputs()).toEqual(["type"]);
    device.requests[0]!.finish();
    await settle();
    expect(device.inputs()).toEqual(["type", "click"]);
    device.requests[1]!.finish();
    await settle();
    expect(device.inputs()).toEqual(["type", "click", "key"]);
    device.requests[2]!.finish();
    await Promise.all([userKeys, userEnter]);
    const result = await agentClick;
    expect(result.isError).toBe(false);
    expect(result.text).toContain("The user is also controlling this device.");
  });

  it("an unanswered step holds the next one for INPUT_STALL_MS only, order kept", async () => {
    service.takeControl(DEVICE);
    await service.input(USER, DEVICE, { kind: "key", keys: ["shift"] }, { space: "device" });
    vi.useFakeTimers();
    try {
      device.autoAnswer = false;
      device.reportWrites = true;
      device.requests.length = 0;
      const lost = service.input(USER, DEVICE, { kind: "move", x: 1, y: 1 }, { space: "device" });
      const click = service.input(USER, DEVICE, { kind: "click", x: 2, y: 2 }, { space: "device" });
      const key = service.input(USER, DEVICE, { kind: "key", keys: ["a"] }, { space: "device" });
      await vi.advanceTimersByTimeAsync(INPUT_STALL_MS - 10);
      expect(device.inputs()).toEqual(["move"]);
      await vi.advanceTimersByTimeAsync(10);
      expect(device.inputs()).toEqual(["move", "click"]);
      // An answered step lets the next one go at once.
      device.requests[1]!.finish();
      await vi.advanceTimersByTimeAsync(0);
      expect(device.inputs()).toEqual(["move", "click", "key"]);
      device.requests[2]!.finish();
      await Promise.all([click, key]);
      device.requests[0]!.finish();
      await lost;
    } finally {
      vi.useRealTimers();
    }
  });

  it("a live start the device answers no_session leaves exactly one stream", async () => {
    device.loseSessionOnce = true;
    const viewer = { frame: () => {}, video: () => {}, cursor: () => {}, clipboard: () => {} };
    const started = await service.liveSubscribe(DEVICE, "viewer-1", viewer, { maxFps: 15 });
    const live = (service as unknown as { live: Map<string, { streamId: string }> }).live;
    expect([...live.keys()]).toEqual([started.streamId]);
    expect(device.requests.filter((r) => r.type === "device.live.start.request")).toHaveLength(2);
  });

  it("adds the note only while the person sent input in the last 5 s", async () => {
    const call = agentTools("agent-1", "Agent");
    const quiet = await call("device_click", { x: 1, y: 1 });
    expect(quiet.text).not.toContain("The user is also controlling this device.");
    await service.input(USER, DEVICE, { kind: "key", keys: ["a"] }, { space: "device" });
    const busy = await call("device_type", { text: "x" });
    expect(busy.text).toContain("The user is also controlling this device.");
    expect(service.userActiveRecently(DEVICE, Date.now() + 5_001)).toBe(false);
  });

  it("Pause agent refuses device tools until Resume agent", async () => {
    const call = agentTools("agent-1", "Agent");
    expect((await call("device_click", { x: 1, y: 1 })).isError).toBe(false);
    service.pauseAgents(DEVICE);
    expect(service.get(DEVICE)!.agentPaused).toBe(true);
    const paused = await call("device_click", { x: 2, y: 2 });
    expect(paused).toEqual({ isError: true, text: "Paused by the user" });
    expect((await call("device_screenshot", {})).text).toBe("Paused by the user");
    // The person keeps driving while agents are paused.
    await service.input(USER, DEVICE, { kind: "key", keys: ["a"] }, { space: "device" });
    service.resumeAgents(DEVICE);
    expect(service.get(DEVICE)!.agentPaused).toBe(false);
    expect((await call("device_click", { x: 3, y: 3 })).isError).toBe(false);
  });

  it("refuses an agent step that was queued when Pause agent was pressed", async () => {
    const call = agentTools("agent-1", "Agent");
    await service.input(USER, DEVICE, { kind: "key", keys: ["shift"] }, { space: "device" });
    expect((await call("device_click", { x: 1, y: 1 })).isError).toBe(false);
    device.autoAnswer = false;
    device.requests.length = 0;
    const userStep = service.input(USER, DEVICE, { kind: "type", text: "a" }, { space: "device" });
    const agentStep = call("device_type", { text: "b" });
    await settle();
    service.pauseAgents(DEVICE);
    device.requests[0]!.finish();
    await userStep;
    expect(await agentStep).toEqual({ isError: true, text: "Paused by the user" });
    expect(device.inputs()).toEqual(["type"]);
  });

  it("keeps the lease between agents", async () => {
    const first = agentTools("agent-1", "First agent");
    const second = agentTools("agent-2", "Second agent");
    expect((await first("device_click", { x: 1, y: 1 })).isError).toBe(false);
    expect(await second("device_click", { x: 1, y: 1 })).toEqual({
      isError: true,
      text: "Device in use by First agent",
    });
  });
});
