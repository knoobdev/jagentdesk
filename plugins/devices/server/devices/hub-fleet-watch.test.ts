import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import pino from "pino";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PhysicalDeviceHub } from "./hub.js";
import { writeFakeAdb, type FakeAdb } from "./test-utils/fake-android.js";
import { writeFakeGoIos, type FakeGoIos } from "./test-utils/fake-go-ios.js";
import { encodeUsbmuxMessage, parsePlist } from "./usbmux.js";

// Spec 47.1: while a client watches the fleet, the hub re-lists physical devices when usbmuxd or
// `adb track-devices` reports a change, not on every 2.5 s sweep. Fake go-ios, adb and usbmuxd;
// no device, and never the host's real adb server.

const saved: Record<string, string | undefined> = {};
function setEnv(name: string, value: string): void {
  if (!(name in saved)) saved[name] = process.env[name];
  process.env[name] = value;
}

let home: string;
let clock: number;
let hub: PhysicalDeviceHub | null;
let goIos: FakeGoIos;
let adb: FakeAdb;
let usbmuxd: net.Server;
let listeners: net.Socket[];

function calls(log: string, command: string): number {
  if (!existsSync(log)) return 0;
  return readFileSync(log, "utf8")
    .split("\n")
    .filter((line) => line.split(" ")[0] === command).length;
}

function listCalls(): { ios: number; adb: number } {
  return { ios: calls(goIos.callsLog, "list"), adb: calls(adb.callsLog, "devices") };
}

beforeEach(async () => {
  home = await mkdtemp(path.join(tmpdir(), "jad-fleet-watch-"));
  clock = 1_000_000;
  hub = null;
  listeners = [];
  goIos = writeFakeGoIos(path.join(home, "go-ios"));
  adb = writeFakeAdb(path.join(home, "sdk"));
  setEnv("JAGENTDESK_GO_IOS_BIN", goIos.binary);
  setEnv("ANDROID_HOME", adb.sdkRoot);
  setEnv("ANDROID_SDK_ROOT", adb.sdkRoot);
  const socketPath = path.join(home, "usbmuxd");
  usbmuxd = net.createServer((socket) => {
    socket.on("error", () => {});
    socket.once("data", (chunk) => {
      const message = parsePlist(chunk.subarray(16).toString("utf8")) as {
        MessageType?: string;
      } | null;
      if (message?.MessageType === "Listen") {
        listeners.push(socket);
        socket.write(encodeUsbmuxMessage({ MessageType: "Result", Number: 0 }, 1));
        return;
      }
      // The hub asks nothing else of usbmuxd in this test.
      socket.write(encodeUsbmuxMessage({ DeviceList: [] }, 1));
    });
  });
  await new Promise<void>((resolve) => usbmuxd.listen(socketPath, resolve));
  setEnv("JAGENTDESK_USBMUXD_SOCKET", socketPath);
});

afterEach(async () => {
  hub?.dispose();
  for (const socket of listeners) socket.destroy();
  await new Promise<void>((resolve) => usbmuxd.close(() => resolve()));
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
    delete saved[name];
  }
  await rm(home, { recursive: true, force: true });
});

function createHub(): PhysicalDeviceHub {
  hub = new PhysicalDeviceHub({
    jagentdeskHome: home,
    logger: pino({ level: "silent" }),
    signer: null,
    now: () => clock,
  });
  return hub;
}

async function watching(target: PhysicalDeviceHub): Promise<() => void> {
  const release = target.watchFleet();
  await vi.waitFor(() => {
    expect(listeners).toHaveLength(1);
    expect(calls(adb.callsLog, "track-devices")).toBe(1);
  });
  return release;
}

describe("PhysicalDeviceHub.watchFleet (spec 47.1)", () => {
  it("re-lists on attach/detach events instead of every sweep", async () => {
    const target = createHub();
    const release = await watching(target);

    await target.list();
    expect(listCalls()).toEqual({ ios: 1, adb: 1 });

    // Sweeps 2.5 s apart, nothing plugged or unplugged: no go-ios or adb run.
    for (let sweep = 0; sweep < 4; sweep += 1) {
      clock += 2_500;
      await target.list();
    }
    expect(listCalls()).toEqual({ ios: 1, adb: 1 });

    // An iPhone is plugged in.
    listeners[0]!.write(
      encodeUsbmuxMessage(
        { MessageType: "Attached", DeviceID: 9, Properties: { SerialNumber: "x" } },
        0,
      ),
    );
    await vi.waitFor(async () => {
      clock += 2_500;
      await target.list();
      expect(listCalls().ios).toBe(2);
    });

    // An Android phone changes state.
    appendFileSync(path.join(adb.sdkRoot, "track-events"), "change\n");
    await vi.waitFor(async () => {
      clock += 2_500;
      await target.list();
      expect(listCalls().adb).toBeGreaterThanOrEqual(3);
    });

    // Readiness without an event (a phone unlocked) still shows within 15 s.
    const before = listCalls();
    clock += 15_000;
    await target.list();
    expect(listCalls().ios).toBe(before.ios + 1);

    release();
    await vi.waitFor(() => expect(listeners[0]!.destroyed || listeners[0]!.closed).toBe(true));
  });

  it("falls back to listing every sweep when usbmuxd goes away", async () => {
    const target = createHub();
    await watching(target);
    await target.list();
    listeners[0]!.destroy();
    await vi.waitFor(async () => {
      clock += 2_500;
      await target.list();
      expect(listCalls().ios).toBe(2);
    });
    clock += 2_500;
    await target.list();
    expect(listCalls().ios).toBe(3);
  });

  it("lists on the sweep as before when no client watches", async () => {
    const target = createHub();
    await target.list();
    clock += 2_500;
    await target.list();
    expect(listCalls()).toEqual({ ios: 2, adb: 2 });
    expect(listeners).toHaveLength(0);
    expect(calls(adb.callsLog, "track-devices")).toBe(0);
  });
});
