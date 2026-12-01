import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import { getServerId } from "../support/helpers/server-id";
import {
  FAKE_ANDROID_SERIAL,
  makeH264Sample,
  startFakeScrcpyDevice,
  writeFakeAdb,
  type FakeScrcpyDevice,
} from "../../../../plugins/devices/server/devices/test-utils/fake-android";
import {
  FAKE_IOS_UDID,
  installFakeWda,
  writeFakeGoIos,
} from "../../../../plugins/devices/server/devices/test-utils/fake-go-ios";
import {
  FAKE_WDA_BUNDLE_ID,
  makeJpegFrames,
  startFakeUsbmuxd,
  startFakeWda,
  type FakeUsbmuxd,
  type FakeWda,
} from "../../../../plugins/devices/server/devices/test-utils/fake-wda";

// ADR-0080 / spec 27.8 criterion 2 against the e2e daemon, with stand-ins for the phones: an
// Android phone whose scrcpy-server sends a recorded H.264 clip (ffmpeg's test pattern, 30 fps)
// and an iPhone whose WebDriverAgent streams MJPEG (behind a fake usbmuxd). Measures the live
// view over 10 s on a 1440 × 900 desktop: frames on the WebSocket (by seq) and frames drawn (the
// corner badge). Screenshots go to JAD_SIMSMOOTH_SHOTS when set.
//
// The worker daemon inherits this process's environment, so the stand-ins are wired here, at
// module scope, before it starts. Run this spec on its own.

const ANDROID_UDID = `android:serial:${FAKE_ANDROID_SERIAL}`;
const IOS_UDID = `ios:${FAKE_IOS_UDID}`;
const SHOTS = process.env.JAD_SIMSMOOTH_SHOTS ?? null;
const MEASURE_MS = 10_000;
const inWorker = process.env.TEST_WORKER_INDEX !== undefined;

function ffmpegPath(): string {
  return execFileSync("which", ["ffmpeg"]).toString().trim();
}

// No usage sources, no real providers, no speech model download (the worker daemon would otherwise
// reach the host's own provider accounts).
const off = { enabled: false };
const ISOLATED_CONFIG = {
  builtinPlugins: Object.fromEntries(
    [
      "claude",
      "codex",
      "copilot",
      "cursor",
      "grok",
      "kimi",
      "minimax",
      "opencode-go",
      "openrouter-host",
      "zai",
    ].map((id) => [`${id}-usage-source`, off]),
  ),
  usage: off,
  features: { dictation: off, voiceMode: off },
  agents: {
    providers: Object.fromEntries(
      [
        "claude",
        "codex",
        "copilot",
        "opencode",
        "pi",
        "omp",
        "cursor",
        "kimi",
        "kiro",
        "gemini",
      ].map((id) => [id, off]),
    ),
  },
};

const fakesDir = path.join(tmpdir(), `jad-e2e-simsmooth-${process.pid}`);
const usbmuxdSocket = path.join(tmpdir(), `jad-e2e-usbmuxd-${process.pid}.sock`);
let adbPortFile = "";
if (inWorker) {
  mkdirSync(fakesDir, { recursive: true });
  process.on("exit", () => {
    rmSync(fakesDir, { recursive: true, force: true });
    rmSync(usbmuxdSocket, { force: true });
  });
  const goIos = writeFakeGoIos(path.join(fakesDir, "go-ios"));
  installFakeWda(goIos, FAKE_WDA_BUNDLE_ID);
  const adb = writeFakeAdb(path.join(fakesDir, "android-sdk"));
  adbPortFile = adb.portFile;
  process.env.JAGENTDESK_GO_IOS_BIN = goIos.binary;
  process.env.ANDROID_HOME = adb.sdkRoot;
  process.env.JAGENTDESK_USBMUXD_SOCKET = usbmuxdSocket;
  // The worker's daemon home: isolated from the host's accounts before its first start (a new
  // worker after a failure gets a new home), and the iPhone's WebDriverAgent counts as prepared.
  const root = process.env.E2E_JAGENTDESK_HOME;
  if (!root) throw new Error("Set E2E_JAGENTDESK_HOME: this spec seeds the worker daemon's home");
  {
    const home = path.join(root, `worker-${process.env.TEST_WORKER_INDEX}`);
    mkdirSync(path.join(home, "devices"), { recursive: true });
    const config = path.join(home, "config.json");
    if (!existsSync(config)) writeFileSync(config, `${JSON.stringify(ISOLATED_CONFIG, null, 2)}\n`);
    const store = path.join(home, "devices", "physical.json");
    if (!existsSync(store)) {
      const now = Date.now();
      writeFileSync(
        store,
        JSON.stringify({
          version: 1,
          devices: {
            [IOS_UDID]: {
              controlEnabled: false,
              updatedAt_ms: now,
              wda: {
                bundleId: FAKE_WDA_BUNDLE_ID,
                accountId: "acc_e2e",
                expiresAt_ms: now + 6 * 86_400_000,
                installedAt_ms: now,
              },
            },
          },
        }),
      );
    }
  }
}

let scrcpy: FakeScrcpyDevice | null = null;
let wda: FakeWda | null = null;
let usbmuxd: FakeUsbmuxd | null = null;

test.beforeAll(async () => {
  const ffmpeg = ffmpegPath();
  const sample = makeH264Sample(ffmpeg, path.join(fakesDir, "media"), {
    width: 576,
    height: 1280,
    fps: 30,
    seconds: 4,
  });
  scrcpy = await startFakeScrcpyDevice(sample);
  writeFileSync(adbPortFile, String(scrcpy.port));
  wda = await startFakeWda({
    full: makeJpegFrames(ffmpeg, { width: 1170, height: 2532, count: 4 }),
    scaled: makeJpegFrames(ffmpeg, { width: 586, height: 1266, count: 30 }),
    window: { width: 390, height: 844 },
  });
  usbmuxd = await startFakeUsbmuxd({ socketPath: usbmuxdSocket, udid: FAKE_IOS_UDID, wda });
});

test.afterAll(async () => {
  await scrcpy?.close();
  await usbmuxd?.close();
  await wda?.close();
});

interface FrameLog {
  /** Arrival times per subscription, by frame opcode. */
  bySubscription: Map<string, { opcode: number; stamps: number[]; seqs: number[] }>;
}

// Live screen frames on the app's WebSocket (spec 27.7: binary, opcode 0x20 JPEG / 0x21 H.264).
function recordFrames(page: Page): FrameLog {
  const log: FrameLog = { bySubscription: new Map() };
  page.on("websocket", (socket) => {
    socket.on("framereceived", ({ payload }) => {
      if (typeof payload === "string") return;
      const bytes = payload as Buffer;
      if (bytes[0] !== 0x20 && bytes[0] !== 0x21) return;
      const idLength = bytes[1]!;
      const id = bytes.subarray(2, 2 + idLength).toString("utf8");
      const seq = bytes.readUInt32BE(2 + idLength);
      const entry = log.bySubscription.get(id) ?? { opcode: bytes[0]!, stamps: [], seqs: [] };
      entry.opcode = bytes[0]!;
      entry.stamps.push(Date.now());
      entry.seqs.push(seq);
      log.bySubscription.set(id, entry);
    });
  });
  return log;
}

/** The busiest subscription's frames per second over [from, to] (the open panel, not tiles). */
function wireFps(log: FrameLog, from: number, to: number): { fps: number; opcode: number } {
  let best = { fps: 0, opcode: 0 };
  for (const entry of log.bySubscription.values()) {
    const count = entry.stamps.filter((stamp) => stamp >= from && stamp <= to).length;
    const fps = (count * 1000) / (to - from);
    if (fps > best.fps) best = { fps, opcode: entry.opcode };
  }
  return best;
}

async function badgeSamples(page: Page, durationMs: number): Promise<number[]> {
  const samples: number[] = [];
  const badge = page.getByTestId("device-live-rate");
  for (let elapsed = 0; elapsed < durationMs; elapsed += 1_000) {
    await page.waitForTimeout(1_000);
    const text = (await badge.textContent()) ?? "";
    const match = /^(\d+) fps/.exec(text);
    samples.push(match ? Number(match[1]) : 0);
  }
  return samples;
}

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: false });
}

async function openDevice(page: Page, udid: string): Promise<void> {
  await page.goto(`/h/${encodeURIComponent(getServerId())}/simulator`);
  const tile = page.getByTestId(`sim-tile-${udid}`);
  await expect(tile).toBeVisible({ timeout: 90_000 });
  await tile.click();
  const enable = page.getByTestId("device-enable-control");
  if (await enable.isVisible().catch(() => false)) await enable.click();
}

async function measure(
  page: Page,
  log: FrameLog,
  label: string,
): Promise<{ wire: number; drawn: number; opcode: number }> {
  const from = Date.now();
  const drawnSamples = await badgeSamples(page, MEASURE_MS);
  const wire = wireFps(log, from, Date.now());
  const drawn = drawnSamples.reduce((sum, value) => sum + value, 0) / drawnSamples.length;
  console.log(
    `[simsmooth] ${label}: wire ${wire.fps.toFixed(1)} fps (opcode 0x${wire.opcode.toString(16)}), drawn ${drawn.toFixed(1)} fps avg over ${MEASURE_MS / 1000} s, samples ${drawnSamples.join(",")}`,
  );
  return { wire: wire.fps, drawn, opcode: wire.opcode };
}

function controlEntry(message: { type: number; text?: string; keycode?: number; action?: number }) {
  if (message.type === 1) return message.text ?? "";
  if (message.type === 0) return `<${message.keycode}:${message.action}>`;
  return "";
}

// The app's theme setting (gumloop is the default light theme); the page reloads to apply it.
async function setTheme(page: Page, scheme: "light" | "dark"): Promise<void> {
  await page.evaluate(
    (theme) => {
      localStorage.setItem("@jagentdesk:app-settings", JSON.stringify({ theme }));
    },
    scheme === "dark" ? "gumloopDark" : "gumloop",
  );
}

/** Light and dark shots of the open device at a viewport, typing notice showing. */
async function captureThemes(
  page: Page,
  options: { udid: string; codec: "H.264" | "JPEG"; name: string; width: number; height: number },
): Promise<void> {
  for (const scheme of ["light", "dark"] as const) {
    await page.setViewportSize({ width: options.width, height: options.height });
    await setTheme(page, scheme);
    await openDevice(page, options.udid);
    await expect(page.getByTestId("device-live-rate")).toContainText(options.codec, {
      timeout: 60_000,
    });
    await page.getByTestId("device-live-screen").click();
    await expect(page.getByTestId("device-typing")).toBeVisible();
    await page.waitForTimeout(1_200);
    await shot(page, `${options.name}-${scheme}`);
  }
  await setTheme(page, "light");
}

test.describe("Sims: smooth screen and direct typing (ADR-0080)", () => {
  test.describe.configure({ timeout: 420_000 });

  test("Android over the cable: H.264 straight to the WebCodecs viewer, ≥ 24 fps, typing", async ({
    page,
  }) => {
    page.on("dialog", (dialog) => void dialog.accept());
    await page.setViewportSize({ width: 1440, height: 900 });
    const log = recordFrames(page);
    await openDevice(page, ANDROID_UDID);
    const badge = page.getByTestId("device-live-rate");
    await expect(badge).toContainText("H.264", { timeout: 60_000 });
    await expect(page.getByPlaceholder("Type into the focused field")).toHaveCount(0);

    const result = await measure(page, log, "Android H.264 desktop");
    expect(result.opcode).toBe(0x21);
    expect(result.wire).toBeGreaterThanOrEqual(24);
    expect(result.drawn).toBeGreaterThanOrEqual(24);
    // The canvas shows the device's picture, not a blank surface.
    const lit = await page.getByTestId("device-live-video").evaluate((canvas) => {
      const element = canvas as HTMLCanvasElement;
      const context = element.getContext("2d");
      if (!context || element.width === 0) return 0;
      const { data } = context.getImageData(0, 0, element.width, element.height);
      let sum = 0;
      for (let i = 0; i < data.length; i += 4 * 97) sum += data[i]! + data[i + 1]! + data[i + 2]!;
      return sum;
    });
    expect(lit).toBeGreaterThan(0);

    // Click the screen, type: text through scrcpy's text injection, Backspace/Enter as keys.
    await page.getByTestId("device-live-screen").click();
    await expect(page.getByTestId("device-typing")).toHaveText(
      "Typing goes to Pixel 8 — click outside to stop",
    );
    await page.keyboard.type("hi");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Enter");
    // scrcpy control: text messages and key down/up (KEYCODE_DEL 67, KEYCODE_ENTER 66).
    await expect
      .poll(() => (scrcpy?.control() ?? []).map(controlEntry).join(""))
      .toContain("hi<67:0><67:1><66:0><66:1>");

    // Click outside the screen: the notice goes, the keyboard is the app's again.
    await page.getByText("Simulators and connected phones", { exact: false }).first().click();
    await expect(page.getByTestId("device-typing")).toHaveCount(0);

    await captureThemes(page, {
      udid: ANDROID_UDID,
      codec: "H.264",
      name: "sims-android-desktop",
      width: 1440,
      height: 900,
    });
    // Phone layout: the same viewer and the corner keyboard toggle.
    await captureThemes(page, {
      udid: ANDROID_UDID,
      codec: "H.264",
      name: "sims-android-phone",
      width: 390,
      height: 844,
    });
    await expect(page.getByTestId("device-keyboard-toggle")).toBeVisible();
  });

  test("iPhone with WebDriverAgent: 30 fps MJPEG, ≥ 24 fps, typing", async ({ page }) => {
    page.on("dialog", (dialog) => void dialog.accept());
    await page.setViewportSize({ width: 1440, height: 900 });
    const log = recordFrames(page);
    await openDevice(page, IOS_UDID);
    const badge = page.getByTestId("device-live-rate");
    await expect(badge).toContainText("JPEG", { timeout: 60_000 });
    // WDA comes up behind the screenshots; the stream switches in place.
    await expect
      .poll(async () => (await badge.textContent()) ?? "", { timeout: 60_000 })
      .toMatch(/^(2\d|3\d) fps/);
    await expect(page.getByTestId("device-screen-preview")).toHaveCount(0);

    const result = await measure(page, log, "iPhone WDA MJPEG desktop");
    expect(result.opcode).toBe(0x20);
    expect(result.wire).toBeGreaterThanOrEqual(24);
    expect(result.drawn).toBeGreaterThanOrEqual(24);
    expect(wda?.settings()[0]).toMatchObject({ mjpegServerFramerate: 30 });

    await page.getByTestId("device-live-screen").click();
    await expect(page.getByTestId("device-typing")).toBeVisible();
    await page.keyboard.type("ok");
    await page.keyboard.press("Enter");
    await expect.poll(() => (wda?.typed() ?? []).join("")).toContain("ok\n");
    await captureThemes(page, {
      udid: IOS_UDID,
      codec: "JPEG",
      name: "sims-iphone-desktop",
      width: 1440,
      height: 900,
    });
    await captureThemes(page, {
      udid: IOS_UDID,
      codec: "JPEG",
      name: "sims-iphone-phone",
      width: 390,
      height: 844,
    });
  });
});
