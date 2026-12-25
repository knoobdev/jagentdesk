import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import pino from "pino";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DeviceInbound, DeviceLink } from "./device-link.js";
import { DeviceRequestError } from "./device-link.js";
import { RemoteDevicesService, type RemoteDevicesDeps } from "./service.js";
import type { DeviceActor } from "./sessions.js";

// Spec A45.20. On 2026-12-25 a daemon stopped on "the session was not granted shell": an agent's
// command finished on the device hours after its lease ended, its output had a gap, and the
// catch-up read used the person's screen-only session with nobody handling the refusal.

const DEVICE = "dev_office";
const AGENT: DeviceActor = { kind: "agent", agentId: "agent-1", agentTitle: "Build agent" };
const USER: DeviceActor = { kind: "user" };

/** A device that checks scopes like the real agent and keeps each shell's whole output. */
class ScopedDevice {
  readonly sessions = new Map<string, string[]>();
  readonly output = new Map<string, Buffer>();
  readonly reads: string[] = [];
  holdReads: Promise<void> | null = null;
  constructor(private readonly service: () => RemoteDevicesService) {}

  readonly link = {
    isOpen: true,
    sendJson: async (message: { type: string; sessionId?: string; scopes?: string[] }) => {
      if (message.type !== "device.session.request") return;
      this.sessions.set(message.sessionId!, message.scopes!);
      queueMicrotask(() =>
        this.service().sessions.answer(message.sessionId!, {
          granted: true,
          scopes: message.scopes as never,
        }),
      );
    },
    request: async (message: {
      type: string;
      sessionId: string;
      shellId: string;
      offset: number;
    }) => {
      if (
        message.type.startsWith("device.shell.") &&
        !this.sessions.get(message.sessionId)?.includes("shell")
      )
        throw new DeviceRequestError("not_permitted", "the session was not granted shell");
      if (message.type === "device.shell.start.request")
        this.output.set(message.shellId, Buffer.alloc(0));
      if (message.type !== "device.shell.read.request") return { payload: {} };
      this.reads.push(message.shellId);
      await this.holdReads;
      const all = this.output.get(message.shellId)!;
      return {
        payload: {
          offset: message.offset,
          totalBytes: all.length,
          firstRetainedOffset: 0,
          running: true,
          exitCode: null,
        },
        bytes: all.subarray(message.offset),
      };
    },
    rejectSession: () => {},
    close: () => {},
  };

  /** Output the device produced; `delivered: false` is a frame lost with the connection. */
  write(shellId: string, data: string, delivered = true): void {
    const before = this.output.get(shellId)!;
    this.output.set(shellId, Buffer.concat([before, Buffer.from(data)]));
    if (delivered)
      this.emit({
        kind: "binary",
        header: { type: "device.shell.output", shellId, offset: before.length } as never,
        payload: Buffer.from(data),
      });
  }

  exit(shellId: string): void {
    this.emit({
      kind: "json",
      message: {
        type: "device.shell.exited",
        shellId,
        exitCode: 0,
        signal: null,
        outputBytes: this.output.get(shellId)!.length,
      } as never,
    });
  }

  private emit(inbound: DeviceInbound): void {
    const target = this.service() as unknown as {
      dispatch(deviceId: string, link: DeviceLink, inbound: DeviceInbound): void;
    };
    target.dispatch(DEVICE, this.link as unknown as DeviceLink, inbound);
  }
}

let home: string;
let service: RemoteDevicesService;
let device: ScopedDevice;
let unhandled: unknown[];
const recordUnhandled = (error: unknown) => unhandled.push(error);

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
}

const text = (shellId: string) => service.shells.tail(shellId, 64 * 1024)!.text;

beforeEach(async () => {
  unhandled = [];
  process.on("unhandledRejection", recordUnhandled);
  home = await mkdtemp(path.join(tmpdir(), "jad-shell-catch-up-"));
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
      platform: "linux",
      formFactor: "desktop",
      osVersion: "6",
      agentVersion: "0.15.0",
    },
    pairedAtMs: Date.now(),
    lastSeenMs: Date.now(),
    policy: { mode: "unattended", allowShell: true, allowFiles: true, paused: false },
    capabilities: ["screen", "live", "input", "shell"],
    fileRoots: [],
  } as never);
  device = new ScopedDevice(() => service);
  (service as unknown as { links: Map<string, DeviceLink> }).links.set(
    DEVICE,
    device.link as unknown as DeviceLink,
  );
});

afterEach(async () => {
  process.off("unhandledRejection", recordUnhandled);
  service.sessions.stop();
  await rm(home, { recursive: true, force: true });
});

/** An agent's command still running after its lease ended, with only the person's live view left. */
async function commandWithoutShellSession(): Promise<string> {
  const shellId = await service.shellStart(AGENT, DEVICE, { command: "make" });
  device.write(shellId, "one\n");
  service.release(DEVICE, AGENT);
  await service.withSession(DEVICE, USER, ["screen", "input"], async () => undefined);
  return shellId;
}

describe("missed shell output (A45.20)", () => {
  it("keeps the daemon up when the only session on the device has no shell", async () => {
    const shellId = await commandWithoutShellSession();
    device.write(shellId, "lost\n", false);
    device.write(shellId, "two\n");
    device.write(shellId, "three\n");
    device.exit(shellId);
    await settle();

    expect(unhandled).toEqual([]);
    expect(device.reads).toEqual([]);
    expect(service.shells.get(shellId)).toMatchObject({ running: false, exitCode: 0 });
    expect(text(shellId)).toBe("one\n");
  });

  it("reads what was missed as soon as a session with shell exists", async () => {
    const shellId = await commandWithoutShellSession();
    device.write(shellId, "lost\n", false);
    device.write(shellId, "two\n");
    device.exit(shellId);
    await settle();

    await service.withSession(DEVICE, AGENT, ["shell"], async () => undefined);
    await settle();
    expect(text(shellId)).toBe("one\nlost\ntwo\n");
    expect(unhandled).toEqual([]);
  });

  it("gives an agent the whole output when it asks for it", async () => {
    const shellId = await commandWithoutShellSession();
    device.write(shellId, "lost\n", false);
    device.write(shellId, "two\n");
    await settle();

    await service.refreshShell(AGENT, shellId);
    expect(text(shellId)).toBe("one\nlost\ntwo\n");
  });

  it("reads once for a burst of frames after a gap, and still gets the last bytes", async () => {
    const shellId = await service.shellStart(AGENT, DEVICE, { command: "make" });
    device.write(shellId, "one\n");
    device.write(shellId, "lost\n", false);
    let release!: () => void;
    device.holdReads = new Promise((resolve) => {
      release = resolve;
    });
    for (let i = 0; i < 5; i++) device.write(shellId, `line ${i}\n`);
    expect(device.reads).toHaveLength(1);
    device.exit(shellId);
    release();
    await settle();

    expect(text(shellId)).toBe("one\nlost\nline 0\nline 1\nline 2\nline 3\nline 4\n");
    expect(device.reads.length).toBeLessThanOrEqual(2);
    expect(unhandled).toEqual([]);
  });
});

describe("a device whose connection just broke", () => {
  it.each(["disconnect", "remove"] as const)(
    "%s closes it and keeps the daemon up",
    async (act) => {
      let closed = 0;
      Object.assign(device.link, {
        sendJson: async () => {
          throw new DeviceRequestError("offline", "Device offline");
        },
        close: () => closed++,
      });
      expect(service[act](DEVICE)).toBe(true);
      await settle();
      expect(closed).toBe(1);
      expect(unhandled).toEqual([]);
    },
  );
});
