import { execFileSync } from "node:child_process";
import http from "node:http";
import net from "node:net";
import { encodeUsbmuxMessage, parsePlist, usbmuxPort, type PlistValue } from "../usbmux.js";

// Self-contained apart from usbmux.ts (no server host API): the Sims e2e spec loads this file in
// Playwright's CommonJS runner, where the daemon's ESM-only modules do not load.
const WDA_DEVICE_PORT = 8100;
const WDA_MJPEG_DEVICE_PORT = 9100;

function splitJpegs(stream: Buffer): Buffer[] {
  const frames: Buffer[] = [];
  let offset = 0;
  for (;;) {
    const start = stream.indexOf(Buffer.from([0xff, 0xd8]), offset);
    if (start < 0) return frames;
    const end = stream.indexOf(Buffer.from([0xff, 0xd9]), start + 2);
    if (end < 0) return frames;
    frames.push(Buffer.from(stream.subarray(start, end + 2)));
    offset = end + 2;
  }
}

// Test-only stand-ins for an iPhone with WebDriverAgent running (ADR-0080 tests and the Sims
// e2e): WDA's HTTP routes the hub uses, its MJPEG server (WDA's default 10 fps until the session
// settings say otherwise, full pixel size until mjpegScalingFactor) and a usbmuxd that tunnels
// device ports 8100/9100 to them (JAGENTDESK_USBMUXD_SOCKET). No device.

export const FAKE_WDA_BUNDLE_ID = "dev.jagentdesk.test.WebDriverAgentRunner.xctrunner";
const WDA_DEFAULT_MJPEG_FPS = 10;

/** `count` JPEG frames of ffmpeg's moving test pattern at width × height. */
export function makeJpegFrames(
  ffmpeg: string,
  options: { width: number; height: number; count: number },
): Buffer[] {
  const out = execFileSync(
    ffmpeg,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      `testsrc2=size=${options.width}x${options.height}:rate=30`,
      "-frames:v",
      String(options.count),
      "-c:v",
      "mjpeg",
      "-q:v",
      "7",
      "-f",
      "image2pipe",
      "pipe:1",
    ],
    { stdio: ["ignore", "pipe", "pipe"], maxBuffer: 256 * 1024 * 1024 },
  );
  return splitJpegs(out);
}

export interface FakeWda {
  httpPort: number;
  mjpegPort: number;
  /** Every POST …/appium/settings body's `settings`. */
  settings(): Array<Record<string, unknown>>;
  /** Text typed through /wda/keys, one entry per call. */
  typed(): string[];
  taps(): Array<{ x: number; y: number }>;
  /** MJPEG frames written so far. */
  framesSent(): number;
  close(): Promise<void>;
}

function listen(server: net.Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") reject(new Error("did not bind"));
      else resolve(address.port);
    });
  });
}

function closeServer(server: net.Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

export async function startFakeWda(options: {
  /** Frames at the screen's pixel size (served until a scaling factor is set). */
  full: Buffer[];
  /** Frames at mjpegScalingFactor (served once it is set). */
  scaled: Buffer[];
  window: { width: number; height: number };
}): Promise<FakeWda> {
  const SESSION = "fake-wda-session";
  const settings: Array<Record<string, unknown>> = [];
  const typed: string[] = [];
  const taps: Array<{ x: number; y: number }> = [];
  let fps = WDA_DEFAULT_MJPEG_FPS;
  let scaled = false;
  let frames = 0;
  const sockets = new Set<net.Socket>();
  const json = (res: http.ServerResponse, status: number, value: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify({ value, sessionId: SESSION }));
  };
  const api = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const body = chunks.length
        ? (JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>)
        : {};
      const route = req.url ?? "/";
      if (route === "/status") return json(res, 200, { ready: true });
      if (route === "/session" && req.method === "POST")
        return json(res, 200, { sessionId: SESSION, capabilities: {} });
      if (route === "/wda/locked") return json(res, 200, false);
      if (route.endsWith("/appium/settings")) {
        const next = (body.settings ?? {}) as Record<string, unknown>;
        settings.push(next);
        if (typeof next.mjpegServerFramerate === "number") fps = next.mjpegServerFramerate;
        if (typeof next.mjpegScalingFactor === "number") scaled = next.mjpegScalingFactor < 100;
        return json(res, 200, {});
      }
      if (route.endsWith("/window/size")) return json(res, 200, options.window);
      if (route.endsWith("/wda/keys")) {
        typed.push(((body.value as string[] | undefined) ?? []).join(""));
        return json(res, 200, null);
      }
      if (route.endsWith("/wda/tap")) {
        taps.push({ x: Number(body.x), y: Number(body.y) });
        return json(res, 200, null);
      }
      return json(res, 404, { error: "unknown command", message: `Unhandled endpoint: ${route}` });
    });
  });
  const mjpeg = http.createServer((_req, res) => {
    res.writeHead(200, {
      "content-type": "multipart/x-mixed-replace; boundary=--BoundaryString",
      connection: "close",
    });
    let index = 0;
    let timer: ReturnType<typeof setTimeout>;
    // WDA's MJPEG server schedules on a fixed clock; a frame rate change restarts the schedule.
    let rate = fps;
    let origin = Date.now();
    const tick = () => {
      if (res.destroyed) return;
      const set = scaled ? options.scaled : options.full;
      const jpeg = set[index % set.length]!;
      index += 1;
      res.write(
        `--BoundaryString\r\nContent-type: image/jpg\r\nContent-Length: ${jpeg.length}\r\n\r\n`,
      );
      res.write(jpeg);
      res.write("\r\n\r\n");
      frames += 1;
      if (rate !== fps) {
        rate = fps;
        origin = Date.now();
        index = 1;
      }
      timer = setTimeout(tick, Math.max(0, origin + (index * 1000) / rate - Date.now()));
    };
    timer = setTimeout(tick, 0);
    res.on("close", () => clearTimeout(timer));
  });
  for (const server of [api, mjpeg]) {
    server.on("connection", (socket) => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
    });
  }
  const [httpPort, mjpegPort] = await Promise.all([listen(api), listen(mjpeg)]);
  return {
    httpPort,
    mjpegPort,
    settings: () => settings,
    typed: () => typed,
    taps: () => taps,
    framesSent: () => frames,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await Promise.all([closeServer(api), closeServer(mjpeg)]);
    },
  };
}

export interface FakeUsbmuxd {
  socketPath: string;
  close(): Promise<void>;
}

/**
 * usbmuxd on a Unix socket: ListDevices answers one USB device; Connect to WDA's device ports
 * replies Result 0 and then pipes the socket to the fake WDA (the real one tunnels to the phone).
 */
export function startFakeUsbmuxd(options: {
  socketPath: string;
  udid: string;
  wda: { httpPort: number; mjpegPort: number };
}): Promise<FakeUsbmuxd> {
  const DEVICE_ID = 7;
  const sockets = new Set<net.Socket>();
  const reply = (socket: net.Socket, payload: PlistValue, tag: number) =>
    socket.write(encodeUsbmuxMessage(payload, tag));
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    let buffer = Buffer.alloc(0);
    const onData = (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length < 16) return;
      const length = buffer.readUInt32LE(0);
      if (buffer.length < length) return;
      socket.removeListener("data", onData);
      const tag = buffer.readUInt32LE(12);
      const message = parsePlist(buffer.subarray(16, length).toString("utf8")) as Record<
        string,
        PlistValue
      > | null;
      if (message?.MessageType === "ListDevices") {
        reply(
          socket,
          {
            DeviceList: [
              {
                DeviceID: DEVICE_ID,
                MessageType: "Attached",
                Properties: {
                  ConnectionType: "USB",
                  DeviceID: DEVICE_ID,
                  SerialNumber: options.udid,
                },
              },
            ],
          },
          tag,
        );
        return;
      }
      if (message?.MessageType === "Connect") {
        const port = Number(message.PortNumber);
        const targets = new Map([
          [usbmuxPort(WDA_DEVICE_PORT), options.wda.httpPort],
          [usbmuxPort(WDA_MJPEG_DEVICE_PORT), options.wda.mjpegPort],
        ]);
        const target = targets.get(port) ?? null;
        if (message.DeviceID !== DEVICE_ID || target === null) {
          reply(socket, { MessageType: "Result", Number: 3 }, tag);
          socket.end();
          return;
        }
        const upstream = net.connect({ host: "127.0.0.1", port: target }, () => {
          reply(socket, { MessageType: "Result", Number: 0 }, tag);
          socket.pipe(upstream).pipe(socket);
        });
        upstream.on("error", () => socket.destroy());
        socket.on("close", () => upstream.destroy());
        return;
      }
      reply(socket, { MessageType: "Result", Number: 1 }, tag);
    };
    socket.on("data", onData);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.socketPath, () =>
      resolve({
        socketPath: options.socketPath,
        close: () => {
          for (const socket of sockets) socket.destroy();
          return closeServer(server);
        },
      }),
    );
  });
}
