import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import pino from "pino";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  decodeScreenFrame,
  decodeScreenVideoFrame,
  ScreenFrameOpcode,
  ScreenVideoOpcode,
  type ScreenFrame,
  type ScreenVideoFrame,
} from "@jagentdesk/protocol/binary-frames/index";
import type { SessionOutboundMessage } from "@jagentdesk/protocol/messages";
import { findExecutable } from "../../../../packages/server/src/executable-resolution/executable-resolution.js";
import { PhysicalDeviceSession, wantsH264 } from "../physical-device-session.js";
import { PhysicalDeviceHub } from "./hub.js";
import { ANDROID_KEY_CODES, IOS_KEY_TEXT } from "./keys.js";
import { PhysicalDeviceStore } from "./store.js";
import {
  FAKE_ANDROID_SERIAL,
  makeH264Sample,
  startFakeScrcpyDevice,
  writeFakeAdb,
  type FakeScrcpyDevice,
  type H264Sample,
} from "./test-utils/fake-android.js";
import { FAKE_IOS_UDID, installFakeWda, writeFakeGoIos } from "./test-utils/fake-go-ios.js";
import {
  FAKE_WDA_BUNDLE_ID,
  makeJpegFrames,
  startFakeUsbmuxd,
  startFakeWda,
  type FakeUsbmuxd,
  type FakeWda,
} from "./test-utils/fake-wda.js";
import { mjpegScalingFactor, wdaMjpegSettings, WDA_MJPEG_FPS } from "./wda.js";

// ADR-0080 through the real hub and the real per-client session, against stand-ins for the
// devices: an iPhone whose WebDriverAgent streams MJPEG, and an Android phone whose scrcpy-server
// sends a recorded H.264 clip (made by the host's ffmpeg). Frame rates are measured on the frames
// the client would receive.

const IOS_UDID = `ios:${FAKE_IOS_UDID}`;
const ANDROID_UDID = `android:serial:${FAKE_ANDROID_SERIAL}`;
const ffmpeg = await findExecutable("ffmpeg");

const saved: Record<string, string | undefined> = {};
function setEnv(name: string, value: string): void {
  if (!(name in saved)) saved[name] = process.env[name];
  process.env[name] = value;
}
function restoreEnv(): void {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
    delete saved[name];
  }
}

interface ClientFrames {
  jpeg: ScreenFrame[];
  video: ScreenVideoFrame[];
  messages: SessionOutboundMessage[];
  arrivals: number[];
}

function clientSession(
  hub: PhysicalDeviceHub,
  options: { buffered?: () => number | null } = {},
): { session: PhysicalDeviceSession; got: ClientFrames } {
  const got: ClientFrames = { jpeg: [], video: [], messages: [], arrivals: [] };
  const session = new PhysicalDeviceSession(
    hub,
    {
      emit: (message) => got.messages.push(message),
      emitBinary: (bytes) => {
        got.arrivals.push(Date.now());
        if (bytes[0] === ScreenFrameOpcode) got.jpeg.push(decodeScreenFrame(bytes)!);
        if (bytes[0] === ScreenVideoOpcode) got.video.push(decodeScreenVideoFrame(bytes)!);
      },
      supportsBinaryScreenFrames: () => true,
      transportBufferedAmount: options.buffered ?? (() => 0),
    },
    pino({ level: "silent" }),
  );
  return { session, got };
}

function response(got: ClientFrames, type: string): Record<string, unknown> | undefined {
  const found = got.messages.find((message) => message.type === type);
  return found ? (found as { payload: Record<string, unknown> }).payload : undefined;
}

// The stand-in WDA's scaled frames (ffmpeg rounds 585 to an even 584); screenshots are 390 wide.
function isWdaFrame(frame: ScreenFrame): boolean {
  return frame.width >= 584 && frame.width <= 586;
}

function controlCount(device: FakeScrcpyDevice, type: number): number {
  return device.control().filter((message) => message.type === type).length;
}

/** Frames per second over the last `windowMs` of `stamps`. */
function rate(stamps: number[], windowMs: number): number {
  const end = stamps[stamps.length - 1] ?? 0;
  return (stamps.filter((stamp) => stamp > end - windowMs).length * 1000) / windowMs;
}

describe("ADR-0080 settings", () => {
  it("asks WDA for 30 fps MJPEG at quality 70, long edge ≤ 1280", () => {
    expect(WDA_MJPEG_FPS).toBe(30);
    expect(wdaMjpegSettings()).toEqual({
      mjpegServerFramerate: 30,
      mjpegServerScreenshotQuality: 70,
      mjpegScalingFactor: 100,
    });
    // iPhone 13: 1170 × 2532 → 50 % → 585 × 1266.
    expect(mjpegScalingFactor(1170, 2532)).toBe(50);
    expect(mjpegScalingFactor(585, 1266)).toBeNull();
  });

  it("maps named keys for both platforms and reads the client's codecs", () => {
    expect(IOS_KEY_TEXT.enter).toBe("\n");
    expect(IOS_KEY_TEXT.backspace).toBe("\b");
    expect(ANDROID_KEY_CODES.backspace).toBe(67);
    expect(ANDROID_KEY_CODES.enter).toBe(66);
    expect(ANDROID_KEY_CODES.tab).toBe(61);
    expect(wantsH264(["h264", "jpeg"])).toBe(true);
    expect(wantsH264(["jpeg"])).toBe(false);
    expect(wantsH264(undefined)).toBe(false);
  });
});

let home: string;
let hub: PhysicalDeviceHub | null = null;

beforeEach(async () => {
  home = await mkdtemp(path.join(tmpdir(), "jad-smooth-"));
});

afterEach(async () => {
  hub?.dispose();
  hub = null;
  restoreEnv();
  await rm(home, { recursive: true, force: true });
});

function createHub(): PhysicalDeviceHub {
  const level = process.env.JAD_SMOOTH_DEBUG ? "debug" : "silent";
  hub = new PhysicalDeviceHub({ jagentdeskHome: home, logger: pino({ level }), signer: null });
  return hub;
}

describe.skipIf(!ffmpeg)("iPhone with WebDriverAgent: MJPEG at 30 fps", () => {
  let full: Buffer[];
  let scaled: Buffer[];
  let wda: FakeWda;
  let usbmuxd: FakeUsbmuxd;

  beforeAll(() => {
    full = makeJpegFrames(ffmpeg!, { width: 1170, height: 2532, count: 6 });
    scaled = makeJpegFrames(ffmpeg!, { width: 585, height: 1266, count: 30 });
  });

  beforeEach(async () => {
    const fake = writeFakeGoIos(path.join(home, "fake-go-ios"));
    installFakeWda(fake, FAKE_WDA_BUNDLE_ID);
    setEnv("JAGENTDESK_GO_IOS_BIN", fake.binary);
    // No Android stand-in in this block: an empty SDK so the host's own adb is never used.
    await mkdir(path.join(home, "no-sdk", "platform-tools"), { recursive: true });
    setEnv("ANDROID_HOME", path.join(home, "no-sdk"));
    const store = new PhysicalDeviceStore(home);
    await store.load();
    await store.setWda(
      IOS_UDID,
      {
        bundleId: FAKE_WDA_BUNDLE_ID,
        accountId: "acc_test",
        expiresAt_ms: Date.now() + 6 * 86_400_000,
        installedAt_ms: Date.now(),
      },
      Date.now(),
    );
    wda = await startFakeWda({ full, scaled, window: { width: 390, height: 844 } });
    // A short path: Unix socket paths are limited to ~104 bytes on macOS.
    const socketPath = path.join(tmpdir(), `jad-usbmuxd-${process.pid}-${Date.now() % 1e6}.sock`);
    usbmuxd = await startFakeUsbmuxd({ socketPath, udid: FAKE_IOS_UDID, wda });
    setEnv("JAGENTDESK_USBMUXD_SOCKET", socketPath);
  });

  afterEach(async () => {
    await usbmuxd.close();
    await wda.close();
    await rm(usbmuxd.socketPath, { force: true });
  });

  it("streams ≥ 27 fps to a single-device view, fitted to ≤ 1280 px, and types named keys", async () => {
    const devices = createHub();
    const iphone = (await devices.list()).find((device) => device.udid === IOS_UDID);
    expect(iphone?.readiness).toBe("ready");
    await devices.enable(IOS_UDID);
    const { session, got } = clientSession(devices);
    await session.handle({
      type: "simulator/screen/subscribe",
      requestId: "r1",
      subscriptionId: "s1",
      udid: IOS_UDID,
      maxFps: 30,
      codecs: ["h264", "jpeg"],
    });
    // The screen shows at once from the screenshot service; WDA starts alongside and the
    // stream switches to its MJPEG without a new subscription (spec 27.5).
    expect(response(got, "simulator/screen/subscribe/response")).toMatchObject({
      error: null,
      source: "screencap",
      codec: "jpeg",
    });
    await vi.waitFor(() => expect(got.jpeg.some(isWdaFrame)).toBe(true), {
      timeout: 20_000,
    });
    // The session settings go out before the stream opens: 30 fps from the first frame.
    expect(wda.settings()[0]).toMatchObject({ mjpegServerFramerate: 30 });
    await new Promise((resolve) => setTimeout(resolve, 300));
    const start = got.jpeg.length;
    const startedAt = Date.now();
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    const fps = ((got.jpeg.length - start) * 1000) / (Date.now() - startedAt);
    expect(fps).toBeGreaterThanOrEqual(27);
    expect(got.video).toHaveLength(0);
    // Full-size frames are never sent; the stream is scaled to 50 % after the first one.
    expect(wda.settings().some((settings) => settings.mjpegScalingFactor === 50)).toBe(true);
    for (const frame of got.jpeg)
      expect(Math.max(frame.width, frame.height)).toBeLessThanOrEqual(1280);
    // seq has no gaps from the client's point of view.
    expect(got.jpeg.map((frame) => frame.seq)).toEqual(got.jpeg.map((_, index) => index + 1));

    await session.handle({
      type: "simulator.input.press_key.request",
      requestId: "k1",
      udid: IOS_UDID,
      key: "enter",
    });
    await session.handle({
      type: "simulator.input.press_key.request",
      requestId: "k2",
      udid: IOS_UDID,
      key: "backspace",
    });
    await session.handle({
      type: "simulator.input.press_key.request",
      requestId: "k3",
      udid: IOS_UDID,
      key: "ctrl+alt+delete",
    });
    await session.handle({
      type: "simulator/input-text",
      requestId: "t1",
      udid: IOS_UDID,
      text: "Xin chào",
    });
    expect(wda.typed()).toEqual(["\n", "\b", "Xin chào"]);
    const answers = got.messages.filter(
      (message) => message.type === "simulator.input.press_key.response",
    );
    expect(
      answers.map((message) => (message as { payload: { error: string | null } }).payload.error),
    ).toEqual([null, null, "unsupported_key"]);
    session.dispose();
  }, 40_000);

  it("drops frames instead of queueing while the client is behind, and paces grid tiles at 2 fps", async () => {
    const devices = createHub();
    await devices.list();
    await devices.enable(IOS_UDID);
    let buffered = 0;
    const slow = clientSession(devices, { buffered: () => buffered });
    const tile = clientSession(devices);
    await slow.session.handle({
      type: "simulator/screen/subscribe",
      requestId: "r1",
      subscriptionId: "slow",
      udid: IOS_UDID,
      maxFps: 30,
    });
    await vi.waitFor(() => expect(slow.got.jpeg.some(isWdaFrame)).toBe(true), {
      timeout: 20_000,
    });
    await tile.session.handle({
      type: "simulator/screen/subscribe",
      requestId: "r2",
      subscriptionId: "tile",
      udid: IOS_UDID,
      maxFps: 2,
    });
    await vi.waitFor(() => expect(slow.got.jpeg.length).toBeGreaterThan(10), { timeout: 10_000 });
    buffered = 10 * 1024 * 1024;
    const before = slow.got.jpeg.length;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    expect(slow.got.jpeg.length).toBe(before);
    buffered = 0;
    await vi.waitFor(() => expect(slow.got.jpeg.length).toBeGreaterThan(before + 10), {
      timeout: 5_000,
    });
    const tileStart = tile.got.jpeg.length;
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    const tileFrames = tile.got.jpeg.length - tileStart;
    expect(tileFrames).toBeGreaterThanOrEqual(5);
    expect(tileFrames).toBeLessThanOrEqual(7);
    slow.session.dispose();
    tile.session.dispose();
  }, 40_000);
});

describe.skipIf(!ffmpeg)("Android: scrcpy H.264 passes through to the app", () => {
  let sample: H264Sample;
  let device: FakeScrcpyDevice;
  let sampleDir: string;

  beforeAll(async () => {
    sampleDir = await mkdtemp(path.join(tmpdir(), "jad-h264-"));
    sample = makeH264Sample(ffmpeg!, sampleDir, { width: 576, height: 1280, fps: 30, seconds: 4 });
  });

  afterAll(async () => {
    await rm(sampleDir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    const adb = writeFakeAdb(path.join(home, "fake-sdk"));
    setEnv("ANDROID_HOME", adb.sdkRoot);
    // The test go-ios lists one iPhone; harmless here, and never the host's own.
    setEnv("JAGENTDESK_GO_IOS_BIN", writeFakeGoIos(path.join(home, "fake-go-ios")).binary);
    device = await startFakeScrcpyDevice(sample);
    await writeFile(adb.portFile, String(device.port));
  });

  afterEach(async () => {
    await device.close();
  });

  it("negotiates H.264, forwards every access unit untouched at 30 fps, JPEG for old clients", async () => {
    expect(sample.units.length).toBe(120);
    expect(sample.units[0]?.keyframe).toBe(true);
    const devices = createHub();
    const phone = (await devices.list()).find((entry) => entry.udid === ANDROID_UDID);
    expect(phone).toMatchObject({ kind: "physical", readiness: "ready" });
    await devices.enable(ANDROID_UDID);

    const viewer = clientSession(devices);
    await viewer.session.handle({
      type: "simulator/screen/subscribe",
      requestId: "r1",
      subscriptionId: "v1",
      udid: ANDROID_UDID,
      maxFps: 30,
      codecs: ["h264", "jpeg"],
    });
    expect(response(viewer.got, "simulator/screen/subscribe/response")).toMatchObject({
      error: null,
      source: "scrcpy",
      codec: "h264",
    });
    // The new viewer's decoder needs an IDR: the encoder was reset.
    await vi.waitFor(() => expect(controlCount(device, 17) > 0).toBe(true));
    await vi.waitFor(() => expect(viewer.got.video.length).toBeGreaterThan(30), {
      timeout: 10_000,
    });
    // The stand-in restarts at its first IDR on RESET_VIDEO: take a keyframe a delta follows.
    const firstKey = viewer.got.video.findIndex(
      (frame, index) => frame.keyframe && viewer.got.video[index + 1]?.keyframe === false,
    );
    expect(firstKey).toBeGreaterThanOrEqual(0);
    const key = viewer.got.video[firstKey]!;
    // A keyframe carries SPS + PPS in front of the IDR: Annex-B as the WebCodecs viewer takes it.
    expect(Buffer.from(key.data.subarray(0, sample.config.length))).toEqual(sample.config);
    expect(Buffer.from(key.data.subarray(sample.config.length))).toEqual(sample.units[0]!.data);
    expect(key).toMatchObject({ width: 576, height: 1280 });
    // Delta frames are the device's bytes, not a re-encode.
    const delta = viewer.got.video[firstKey + 1]!;
    expect(delta.keyframe).toBe(false);
    expect(Buffer.from(delta.data)).toEqual(sample.units[1]!.data);
    expect(delta.pts_us).toBeGreaterThan(key.pts_us);
    // No JPEG to an H.264 viewer.
    expect(viewer.got.jpeg).toHaveLength(0);

    const start = viewer.got.video.length;
    const startedAt = Date.now();
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    const fps = ((viewer.got.video.length - start) * 1000) / (Date.now() - startedAt);
    expect(fps).toBeGreaterThanOrEqual(27);
    const seqs = viewer.got.video.map((frame) => frame.seq);
    expect(seqs).toEqual(seqs.map((_, index) => index + 1));

    // An older client (no `codecs`): JPEG decoded by ffmpeg, while the H.264 viewer keeps video.
    const old = clientSession(devices);
    await old.session.handle({
      type: "simulator/screen/subscribe",
      requestId: "r2",
      subscriptionId: "old",
      udid: ANDROID_UDID,
      maxFps: 15,
    });
    expect(response(old.got, "simulator/screen/subscribe/response")).toMatchObject({
      error: null,
      source: "scrcpy",
      codec: "jpeg",
    });
    await vi.waitFor(() => expect(old.got.jpeg.length).toBeGreaterThan(10), { timeout: 15_000 });
    const jpeg = old.got.jpeg[old.got.jpeg.length - 1]!;
    expect(jpeg).toMatchObject({ width: 576, height: 1280 });
    expect(Buffer.from(jpeg.jpeg.subarray(0, 2))).toEqual(Buffer.from([0xff, 0xd8]));
    expect(old.got.video).toHaveLength(0);
    expect(rate(old.got.arrivals, 2_000)).toBeLessThanOrEqual(16);

    // Keyframe request from the viewer → RESET_VIDEO on the control socket (rate-limited).
    const resets = controlCount(device, 17);
    await new Promise((resolve) => setTimeout(resolve, 600));
    await viewer.session.handle({
      type: "simulator.screen.request_keyframe.request",
      requestId: "k1",
      subscriptionId: "v1",
      reason: "decode_error",
    });
    expect(response(viewer.got, "simulator.screen.request_keyframe.response")).toMatchObject({
      error: null,
    });
    await vi.waitFor(() => expect(controlCount(device, 17)).toBe(resets + 1));

    // Named keys go through scrcpy's control socket as key down + up.
    await viewer.session.handle({
      type: "simulator.input.press_key.request",
      requestId: "p1",
      udid: ANDROID_UDID,
      key: "backspace",
    });
    await vi.waitFor(() => expect(controlCount(device, 0)).toBeGreaterThanOrEqual(2));
    const keys = device.control().filter((message) => message.type === 0);
    expect(keys.slice(-2)).toEqual([
      { type: 0, action: 0, keycode: 67 },
      { type: 0, action: 1, keycode: 67 },
    ]);
    old.session.dispose();
    viewer.session.dispose();
  }, 60_000);

  it("a slow client skips to the next keyframe instead of queueing video", async () => {
    const devices = createHub();
    await devices.list();
    await devices.enable(ANDROID_UDID);
    let buffered = 0;
    const viewer = clientSession(devices, { buffered: () => buffered });
    await viewer.session.handle({
      type: "simulator/screen/subscribe",
      requestId: "r1",
      subscriptionId: "v1",
      udid: ANDROID_UDID,
      maxFps: 30,
      codecs: ["h264"],
    });
    await vi.waitFor(() => expect(viewer.got.video.length).toBeGreaterThan(10), {
      timeout: 10_000,
    });
    const resets = controlCount(device, 17);
    buffered = 10 * 1024 * 1024;
    await new Promise((resolve) => setTimeout(resolve, 700));
    const stalledAt = viewer.got.video.length;
    // Backpressure asked the encoder for a keyframe to resume from.
    expect(controlCount(device, 17)).toBeGreaterThan(resets);
    buffered = 0;
    await vi.waitFor(() => expect(viewer.got.video.length).toBeGreaterThan(stalledAt + 5), {
      timeout: 5_000,
    });
    // The first packet after the stall is a keyframe: the decoder never sees a broken chain.
    expect(viewer.got.video[stalledAt]?.keyframe).toBe(true);
    viewer.session.dispose();
  }, 40_000);
});
