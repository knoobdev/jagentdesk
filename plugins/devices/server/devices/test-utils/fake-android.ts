import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";

// Test-only stand-ins for a cabled Android phone (ADR-0080 tests and the Sims e2e): a recorded
// H.264 stream made by the host's ffmpeg, the device side of scrcpy-server (video + control
// sockets in the v5.0.1 framing) and an `adb` that answers what the hub sends. No device.

export const FAKE_ANDROID_SERIAL = "R58M123ABC";

export interface H264AccessUnit {
  /** Annex-B (start code + one slice NAL). */
  data: Buffer;
  keyframe: boolean;
}

export interface H264Sample {
  width: number;
  height: number;
  fps: number;
  /** SPS + PPS, Annex-B: what MediaCodec hands scrcpy as its config buffer. */
  config: Buffer;
  units: H264AccessUnit[];
}

const START = Buffer.from([0, 0, 0, 1]);

function nalUnits(stream: Buffer): Buffer[] {
  const units: Buffer[] = [];
  let start = -1;
  let i = 0;
  while (i + 2 < stream.length) {
    if (stream[i] === 0 && stream[i + 1] === 0 && stream[i + 2] === 1) {
      if (start >= 0) {
        let end = i;
        while (end > start && stream[end - 1] === 0) end -= 1;
        units.push(stream.subarray(start, end));
      }
      i += 3;
      start = i;
      continue;
    }
    i += 1;
  }
  if (start >= 0) units.push(stream.subarray(start));
  return units.filter((unit) => unit.length > 0);
}

/**
 * A baseline H.264 clip from ffmpeg's test pattern, cut into what scrcpy sends: one config
 * buffer and one slice per frame (a keyframe every two seconds).
 */
export function makeH264Sample(
  ffmpeg: string,
  dir: string,
  options: { width: number; height: number; fps: number; seconds: number },
): H264Sample {
  mkdirSync(dir, { recursive: true });
  const out = path.join(dir, `sample-${options.width}x${options.height}.h264`);
  const keyint = options.fps * 2;
  execFileSync(
    ffmpeg,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      `testsrc2=size=${options.width}x${options.height}:rate=${options.fps}`,
      "-t",
      String(options.seconds),
      "-c:v",
      "libx264",
      "-profile:v",
      "baseline",
      "-pix_fmt",
      "yuv420p",
      "-threads",
      "1",
      "-x264-params",
      `keyint=${keyint}:min-keyint=${keyint}:scenecut=0:sliced-threads=0:bframes=0`,
      "-f",
      "h264",
      out,
    ],
    { stdio: "pipe" },
  );
  const config: Buffer[] = [];
  const units: H264AccessUnit[] = [];
  for (const nal of nalUnits(readFileSync(out))) {
    const type = nal[0]! & 0x1f;
    if (type === 7 || type === 8) {
      if (units.length === 0) config.push(Buffer.concat([START, nal]));
      continue;
    }
    if (type === 1 || type === 5)
      units.push({ data: Buffer.concat([START, nal]), keyframe: type === 5 });
  }
  return { ...options, config: Buffer.concat(config), units };
}

export interface ControlMessage {
  type: number;
  /** INJECT_KEYCODE: action + keycode; INJECT_TEXT: the text. */
  keycode?: number;
  action?: number;
  text?: string;
}

export interface FakeScrcpyDevice {
  port: number;
  /** Video sessions accepted (one per ScrcpySession.start). */
  sessions(): number;
  /** Media packets written to video sockets. */
  packetsSent(): number;
  control(): ControlMessage[];
  close(): Promise<void>;
}

const CODEC_H264 = 0x68323634;
const FLAG_CONFIG = 1n << 62n;
const FLAG_KEY_FRAME = 1n << 61n;

function mediaPacket(flags: bigint, ptsUs: number, data: Buffer): Buffer {
  const header = Buffer.alloc(12);
  header.writeBigUInt64BE(flags | BigInt(Math.round(ptsUs)), 0);
  header.writeUInt32BE(data.length, 8);
  return Buffer.concat([header, data]);
}

// Control messages the daemon writes (ControlMessageReader @ v5.0.1, only the types it sends).
function parseControl(buffer: Buffer): { messages: ControlMessage[]; rest: Buffer } {
  const messages: ControlMessage[] = [];
  let offset = 0;
  while (offset < buffer.length) {
    const type = buffer[offset]!;
    let size = 1;
    if (type === 0) size = 14;
    else if (type === 2) size = 32;
    else if (type === 1) {
      if (buffer.length - offset < 5) break;
      size = 5 + buffer.readUInt32BE(offset + 1);
    }
    if (buffer.length - offset < size) break;
    const message: ControlMessage = { type };
    if (type === 0) {
      message.action = buffer[offset + 1]!;
      message.keycode = buffer.readInt32BE(offset + 2);
    }
    if (type === 1) message.text = buffer.subarray(offset + 5, offset + size).toString("utf8");
    messages.push(message);
    offset += size;
  }
  return { messages, rest: buffer.subarray(offset) };
}

/**
 * The device end of scrcpy's adb forward: the first connection of a pair is video (dummy byte,
 * codec id, session header, config, then one slice per frame at `sample.fps`, looping), the
 * second is control. RESET_VIDEO (17) re-sends the config and restarts at the first IDR.
 */
export function startFakeScrcpyDevice(sample: H264Sample): Promise<FakeScrcpyDevice> {
  let sessions = 0;
  let packets = 0;
  let expectVideo = true;
  const control: ControlMessage[] = [];
  const sockets = new Set<net.Socket>();
  const restarts = new Set<() => void>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    if (expectVideo) {
      expectVideo = false;
      sessions += 1;
      let index = 0;
      let frame = 0;
      const intervalMs = 1000 / sample.fps;
      const header = Buffer.alloc(4 + 12);
      header.writeUInt32BE(CODEC_H264, 0);
      header.writeUInt32BE(0x80000000, 4);
      header.writeUInt32BE(sample.width, 8);
      header.writeUInt32BE(sample.height, 12);
      socket.write(
        Buffer.concat([Buffer.from([0]), header, mediaPacket(FLAG_CONFIG, 0, sample.config)]),
      );
      const restart = () => {
        index = 0;
        socket.write(mediaPacket(FLAG_CONFIG, 0, sample.config));
      };
      restarts.add(restart);
      const started = Date.now();
      const tick = () => {
        if (socket.destroyed) return;
        const unit = sample.units[index]!;
        index = (index + 1) % sample.units.length;
        const ptsUs = (frame * 1_000_000) / sample.fps;
        frame += 1;
        socket.write(mediaPacket(unit.keyframe ? FLAG_KEY_FRAME : 0n, ptsUs, unit.data));
        packets += 1;
        timer = setTimeout(tick, Math.max(0, started + frame * intervalMs - Date.now()));
      };
      let timer = setTimeout(tick, intervalMs);
      socket.on("close", () => {
        clearTimeout(timer);
        restarts.delete(restart);
      });
      return;
    }
    expectVideo = true;
    let pending = Buffer.alloc(0);
    socket.on("data", (chunk: Buffer) => {
      const { messages, rest } = parseControl(Buffer.concat([pending, chunk]));
      pending = Buffer.from(rest);
      for (const message of messages) {
        control.push(message);
        if (message.type === 17) for (const restart of restarts) restart();
      }
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("fake scrcpy did not bind"));
        return;
      }
      resolve({
        port: address.port,
        sessions: () => sessions,
        packetsSent: () => packets,
        control: () => control,
        close: () =>
          new Promise<void>((done) => {
            for (const socket of sockets) socket.destroy();
            server.close(() => done());
          }),
      });
    });
  });
}

export interface FakeAdb {
  /** An Android SDK root: point ANDROID_HOME here (adb is in platform-tools/). */
  sdkRoot: string;
  binary: string;
  callsLog: string;
  /** Write the fake scrcpy device's port here before a screen starts. */
  portFile: string;
}

const ADB_SCRIPT = String.raw`
const fs = require("node:fs");
const path = require("node:path");
const dir = __DIR__;
const SERIAL = __SERIAL__;
const args = process.argv.slice(2);
fs.appendFileSync(path.join(dir, "calls.log"), args.join(" ") + "\n");
const rest = args[0] === "-s" ? args.slice(2) : args;
const shellLine = rest[0] === "shell" ? rest.slice(1).join(" ") : "";
if (rest[0] === "version") {
  console.log("Android Debug Bridge version 1.0.41");
} else if (rest[0] === "start-server" || rest[0] === "kill-server") {
  // nothing to do
} else if (rest[0] === "devices") {
  console.log("List of devices attached");
  console.log(SERIAL + "         device usb:1-1 product:shiba model:Pixel_8 device:shiba transport_id:1");
} else if (rest[0] === "track-devices") {
  // The current list, then one more list per line the test appends to track-events.
  const block = () => {
    const list = SERIAL + "\tdevice\n";
    process.stdout.write(list.length.toString(16).padStart(4, "0") + list);
  };
  block();
  const events = path.join(dir, "track-events");
  let seen = 0;
  setInterval(() => {
    const count = fs.existsSync(events) ? fs.readFileSync(events, "utf8").split("\n").filter(Boolean).length : 0;
    for (; seen < count; seen += 1) block();
  }, 25);
  process.on("SIGTERM", () => process.exit(0));
} else if (rest[0] === "push") {
  console.log("1 file pushed");
} else if (rest[0] === "forward" && rest[1] === "--remove") {
  // removed
} else if (rest[0] === "forward") {
  process.stdout.write(fs.readFileSync(path.join(dir, "scrcpy-port"), "utf8").trim() + "\n");
} else if (shellLine.startsWith("getprop")) {
  console.log("[ro.product.manufacturer]: [Google]");
  console.log("[ro.product.model]: [Pixel 8]");
  console.log("[ro.build.version.release]: [14]");
} else if (shellLine.includes("device_name")) {
  console.log("Pixel 8");
} else if (shellLine.startsWith("'wm' 'size'") || shellLine.startsWith("wm size")) {
  console.log("Physical size: 1080x2400");
} else if (shellLine.startsWith("CLASSPATH=") || rest[0] === "logcat") {
  // scrcpy-server / logcat: run until killed.
  setInterval(() => {}, 1 << 30);
  process.on("SIGTERM", () => process.exit(0));
} else if (rest[0] === "shell") {
  // input keyevent / input text / input tap …
} else {
  console.error("unsupported in the test adb: " + args.join(" "));
  process.exit(1);
}
`;

// Synchronous so an e2e spec can set ANDROID_HOME before its worker daemon starts.
export function writeFakeAdb(dir: string): FakeAdb {
  const tools = path.join(dir, "platform-tools");
  mkdirSync(tools, { recursive: true });
  const binary = path.join(tools, "adb");
  const source = ADB_SCRIPT.replace("__DIR__", JSON.stringify(dir)).replace(
    "__SERIAL__",
    JSON.stringify(FAKE_ANDROID_SERIAL),
  );
  writeFileSync(binary, `#!${process.execPath}\n${source}`);
  chmodSync(binary, 0o755);
  return {
    sdkRoot: dir,
    binary,
    callsLog: path.join(dir, "calls.log"),
    portFile: path.join(dir, "scrcpy-port"),
  };
}
