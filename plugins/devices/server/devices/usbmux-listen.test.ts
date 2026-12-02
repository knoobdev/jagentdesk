import { mkdtempSync, rmSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encodeUsbmuxMessage, listenUsbmuxDeviceChanges, parsePlist } from "./usbmux.js";

// A stand-in usbmuxd on a Unix socket: answers Listen with a Result, then pushes what the test
// tells it to.
let dir: string;
let server: net.Server;
let clients: net.Socket[];
let requests: unknown[];

beforeEach(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), "usbmux-listen-"));
  const socketPath = path.join(dir, "usbmuxd");
  clients = [];
  requests = [];
  server = net.createServer((socket) => {
    clients.push(socket);
    socket.on("data", (chunk) => {
      requests.push(parsePlist(chunk.subarray(16).toString("utf8")));
      socket.write(encodeUsbmuxMessage({ MessageType: "Result", Number: 0 }, 1));
    });
  });
  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  vi.stubEnv("JAGENTDESK_USBMUXD_SOCKET", socketPath);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  for (const socket of clients) socket.destroy();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(dir, { recursive: true, force: true });
});

describe("listenUsbmuxDeviceChanges (spec 47.1)", () => {
  it("sends Listen and reports attach, detach and pairing, in split frames too", async () => {
    const onChange = vi.fn();
    const onEnd = vi.fn();
    const watch = listenUsbmuxDeviceChanges({ onChange, onEnd });
    await vi.waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toMatchObject({ MessageType: "Listen" });

    const attached = encodeUsbmuxMessage(
      { MessageType: "Attached", DeviceID: 3, Properties: { SerialNumber: "abc" } },
      0,
    );
    // One frame split across two writes, then two frames in one write.
    clients[0]!.write(attached.subarray(0, 10));
    await new Promise((resolve) => setTimeout(resolve, 20));
    clients[0]!.write(attached.subarray(10));
    clients[0]!.write(
      Buffer.concat([
        encodeUsbmuxMessage({ MessageType: "Detached", DeviceID: 3 }, 0),
        encodeUsbmuxMessage({ MessageType: "Paired", DeviceID: 4 }, 0),
      ]),
    );
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(3));
    expect(onEnd).not.toHaveBeenCalled();

    watch.stop();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(onEnd).not.toHaveBeenCalled();
  });

  it("ends when usbmuxd closes, so the hub falls back to listing every sweep", async () => {
    const onEnd = vi.fn();
    listenUsbmuxDeviceChanges({ onChange: () => {}, onEnd });
    await vi.waitFor(() => expect(clients).toHaveLength(1));
    clients[0]!.destroy();
    await vi.waitFor(() => expect(onEnd).toHaveBeenCalledTimes(1));
  });

  it("ends when no usbmuxd is listening", async () => {
    vi.stubEnv("JAGENTDESK_USBMUXD_SOCKET", path.join(dir, "missing"));
    const onEnd = vi.fn();
    listenUsbmuxDeviceChanges({ onChange: () => {}, onEnd });
    await vi.waitFor(() => expect(onEnd).toHaveBeenCalledTimes(1));
  });
});
