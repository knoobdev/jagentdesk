import { spawn, execFile, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import pino from "pino";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { DaemonClient } from "../test-utils/daemon-client.js";
import {
  createTestJAgentDeskDaemon,
  type TestJAgentDeskDaemon,
} from "../test-utils/jagentdesk-daemon.js";

// Spec 45 A45.5 with the real Android device agent (packages/device-agent-android) on an Android
// emulator, paired through a real local relay (`wrangler dev --local`) with an isolated daemon whose
// agents are fake clients calling device_* tools over the real /mcp/agents path. The owner's side
// (setup code, comparing the code, Allow / Deny, Stop in the notification) is driven on the
// emulator's screen with adb (`input`, `uiautomator dump`).
//
//   (cd packages/device-agent-android && ./gradlew :app:assembleDebug)
//   emulator -avd jad_api35 -no-window -no-audio -no-snapshot -gpu swiftshader_indirect &
//   JAGENTDESK_ANDROID_SERIAL=emulator-5554 \
//   JAGENTDESK_ANDROID_APK=/abs/app-debug.apk npx vitest run <this file>
//
// The emulator reaches the host's loopback relay as 10.0.2.2 (the owner's relay setting).

const execFileAsync = promisify(execFile);
const SERIAL = process.env.JAGENTDESK_ANDROID_SERIAL;
const APK = process.env.JAGENTDESK_ANDROID_APK;
const SHOTS = process.env.JAGENTDESK_ANDROID_SHOTS;
const RELAY_PORT = Number(process.env.JAGENTDESK_ANDROID_RELAY_PORT ?? 8991);
const DAEMON_PORT = Number(process.env.JAGENTDESK_ANDROID_DAEMON_PORT ?? 6972);
/** Scales every wait budget for slow emulators / loaded hosts: JAGENTDESK_ANDROID_SLOW=3. */
const SLOW = Math.max(1, Number(process.env.JAGENTDESK_ANDROID_SLOW ?? 1));
function budget(ms: number): number {
  return Math.round(ms * SLOW);
}
const PKG = "dev.jagentdesk.deviceagent";
const A11Y = `${PKG}/${PKG}.ControlService`;
const FILES_ROOT = `/storage/emulated/0/Android/data/${PKG}/files`;
const DEVICE_NAME = `Emulator ${randomBytes(2).toString("hex")}`;
const relay = { endpoint: `127.0.0.1:${RELAY_PORT}`, useTls: false };

let root: string;
let daemon: TestJAgentDeskDaemon;
let client: DaemonClient;
let wrangler: ChildProcess | null = null;
let deviceId = "";
let api = 0;
const logLines: string[] = [];
const pushes: { type: string; payload: Record<string, unknown> }[] = [];

async function until<T>(
  check: () => T | Promise<T>,
  timeoutMs: number,
  what: string,
): Promise<NonNullable<T>> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value as NonNullable<T>;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
}

/** Later tests need the paired device; fail them at once when pairing did not happen. */
function requirePaired(): void {
  if (!deviceId) throw new Error("Not run: pairing failed earlier in this file");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function logged(fragment: string): boolean {
  return logLines.some((line) => line.includes(fragment));
}

async function startRelay(persistTo: string): Promise<void> {
  wrangler = spawn(
    "npx",
    [
      "wrangler",
      "dev",
      "--local",
      "--ip",
      "127.0.0.1",
      "--port",
      String(RELAY_PORT),
      "--persist-to",
      persistTo,
    ],
    {
      cwd: fileURLToPath(new URL("../../../../relay/", import.meta.url)),
      env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let out = "";
  wrangler.stdout?.on("data", (chunk) => (out += String(chunk)));
  wrangler.stderr?.on("data", (chunk) => (out += String(chunk)));
  await until(
    async () => {
      try {
        const response = await fetch(`http://127.0.0.1:${RELAY_PORT}/device-pair/ABCDEFGH`);
        return response.status === 404 || response.status === 200;
      } catch {
        return false;
      }
    },
    budget(90_000),
    `wrangler on :${RELAY_PORT} (${out.slice(-400)})`,
  );
}

class EmulatorUnresponsiveError extends Error {
  constructor(command: string, waitedMs: number) {
    super(
      `adb ${command} got no answer in ${waitedMs} ms: the emulator ${SERIAL} is unresponsive ` +
        "(host overloaded?). Retry with a larger JAGENTDESK_ANDROID_SLOW or a quieter machine.",
    );
    this.name = "EmulatorUnresponsiveError";
  }
}

async function adb(...args: string[]): Promise<string> {
  const limit = budget(args[0] === "install" ? 180_000 : 45_000);
  try {
    const { stdout } = await execFileAsync("adb", ["-s", SERIAL!, ...args], {
      maxBuffer: 32 * 1024 * 1024,
      timeout: limit,
    });
    return stdout;
  } catch (error) {
    if ((error as { killed?: boolean }).killed) {
      throw new EmulatorUnresponsiveError(args.join(" ").slice(0, 80), limit);
    }
    throw error;
  }
}

async function shell(command: string): Promise<string> {
  return adb("shell", command);
}

interface UiNode {
  text: string;
  desc: string;
  cls: string;
  x: number;
  y: number;
}

function decodeXml(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#10;/g, "\n")
    .replace(/&amp;/g, "&");
}

/**
 * The emulator's screen as uiautomator sees it. uiautomator suspends other accessibility services
 * while it runs; the agent waits for its service to come back.
 */
async function dumpUi(): Promise<UiNode[]> {
  let xml = "";
  for (let attempt = 0; attempt < 5 && !xml.includes("<hierarchy"); attempt++) {
    try {
      await shell("uiautomator dump /data/local/tmp/jad-ui.xml >/dev/null 2>&1");
      xml = await shell("cat /data/local/tmp/jad-ui.xml");
    } catch {
      await sleep(500);
    }
  }
  const nodes: UiNode[] = [];
  for (const match of xml.matchAll(/<node [^>]*>/g)) {
    const tag = match[0];
    const attr = (name: string) => decodeXml(new RegExp(`${name}="([^"]*)"`).exec(tag)?.[1] ?? "");
    const bounds = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(tag);
    if (!bounds) continue;
    const [x1, y1, x2, y2] = bounds.slice(1).map(Number) as [number, number, number, number];
    nodes.push({
      text: attr("text"),
      desc: attr("content-desc"),
      cls: attr("class"),
      x: Math.round((x1 + x2) / 2),
      y: Math.round((y1 + y2) / 2),
    });
  }
  return nodes;
}

async function findUi(match: (node: UiNode) => boolean, what: string, timeoutMs = budget(30_000)) {
  return until(
    async () => {
      const nodes = await dumpUi();
      return nodes.find(match) ?? null;
    },
    timeoutMs,
    what,
  );
}

/** Like findUi, scrolling the page down when the node is below the fold. */
async function findScrolling(match: (node: UiNode) => boolean, what: string): Promise<UiNode> {
  for (let i = 0; i < 6; i++) {
    const hit = (await dumpUi()).find(match);
    if (hit) return hit;
    // Above the keyboard, which may cover the lower half.
    await shell("input swipe 540 1150 540 550 400");
    await sleep(800);
  }
  await screenshotTo(`not-found-${Date.now()}`);
  throw new Error(`Not found on the device screen: ${what}`);
}

/**
 * Types into the EditText found by `match`, then checks the screen shows exactly `value`
 * (`input text` drops characters on a loaded emulator), clearing and retyping when it does not.
 */
async function typeInto(
  match: (node: UiNode) => boolean,
  value: string,
  what: string,
): Promise<void> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const field = await findScrolling(match, what);
    await tap(field);
    await sleep(400);
    if (
      field.text.length > 0 &&
      !field.text.startsWith("ABCD") &&
      !field.text.startsWith("desk-relay")
    ) {
      // Select all, then typing replaces it.
      await shell("input keycombination KEYCODE_CTRL_LEFT KEYCODE_A");
    }
    await shell(`input text '${value.replace(/ /g, "%s")}'`);
    await sleep(500);
    const nodes = await dumpUi();
    if (nodes.some((n) => n.cls.endsWith("EditText") && n.text === value)) return;
  }
  throw new Error(`Could not type ${what}`);
}

async function tap(node: { x: number; y: number }): Promise<void> {
  await shell(`input tap ${node.x} ${node.y}`);
}

async function tapText(text: string, timeoutMs = budget(30_000)): Promise<void> {
  await tap(await findUi((n) => n.text === text, `"${text}" on the device screen`, timeoutMs));
}

async function screenshotTo(name: string): Promise<void> {
  if (!SHOTS) return;
  const { stdout } = await execFileAsync("adb", ["-s", SERIAL!, "exec-out", "screencap", "-p"], {
    encoding: "buffer",
    maxBuffer: 64 * 1024 * 1024,
  });
  await mkdir(SHOTS, { recursive: true });
  await writeFile(path.join(SHOTS, `api${api}-${name}.png`), stdout);
}

async function topActivity(): Promise<string> {
  const out = await shell(
    "dumpsys activity activities | grep -E 'topResumedActivity|ResumedActivity:' || true",
  );
  return out;
}

async function consentShowing(): Promise<boolean> {
  return (await topActivity()).includes("ConsentActivity");
}

/** The owner answers the consent screen that names `agentId` (the agent's title) on the device. */
async function answerConsent(
  agentId: string,
  button: "Allow" | "Deny",
  shotName?: string,
): Promise<void> {
  await until(consentShowing, budget(60_000), "the consent screen on the device");
  await findUi(
    (n) => n.text.includes(agentId),
    `the consent screen for ${agentId}`,
    budget(60_000),
  );
  if (shotName) await screenshotTo(shotName);
  await tapText(button);
}

interface OwnerWatch {
  active: boolean;
  answered: number;
}

/** Allows every consent screen that shows up while `watch.active`. */
async function ownerAllowsWhile(watch: OwnerWatch): Promise<void> {
  while (watch.active) {
    if (await consentShowing().catch(() => false)) {
      await tapText("Allow", budget(10_000)).catch(() => undefined);
      watch.answered++;
      await sleep(800);
    }
    await sleep(400);
  }
}

async function withMcp<T>(agentId: string, run: (mcp: Client) => Promise<T>): Promise<T> {
  const mcp = new Client({ name: "android-agent-acceptance", version: "1" });
  await mcp.connect(
    new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${daemon.port}/mcp/agents?callerAgentId=${agentId}`),
    ),
  );
  try {
    return await run(mcp);
  } finally {
    await mcp.close();
  }
}

interface ToolOutcome {
  text: string;
  images: { data: string; mimeType: string }[];
  isError: boolean;
  ms: number;
}

async function callTool(
  agentId: string,
  name: string,
  args: Record<string, unknown>,
  timeout = budget(180_000),
): Promise<ToolOutcome> {
  return withMcp(agentId, async (mcp) => {
    const started = Date.now();
    const result = (await mcp.callTool({ name, arguments: args }, undefined, { timeout })) as {
      content: { type: string; text?: string; data?: string; mimeType?: string }[];
      isError?: boolean;
    };
    return {
      text: result.content
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("\n"),
      images: result.content
        .filter((part) => part.type === "image")
        .map((part) => ({ data: part.data!, mimeType: part.mimeType! })),
      isError: result.isError === true,
      ms: Date.now() - started,
    };
  });
}

/** Calls a tool while the device owner allows any consent screen that appears meanwhile. */
async function callAllowing(
  agentId: string,
  name: string,
  args: Record<string, unknown>,
  timeout?: number,
): Promise<ToolOutcome> {
  const watch: OwnerWatch = { active: true, answered: 0 };
  const answering = ownerAllowsWhile(watch);
  try {
    return await callTool(agentId, name, args, timeout);
  } finally {
    watch.active = false;
    await answering;
  }
}

async function newAgent(cwd: string) {
  await mkdir(cwd, { recursive: true });
  return daemon.daemon.agentManager.createAgent({ provider: "codex", cwd }, undefined, {});
}

async function answerNextCard(agentId: string) {
  const card = await until(
    () => {
      const agent = daemon.daemon.agentManager.getAgent(agentId);
      return agent ? [...agent.pendingPermissions.values()][0] : undefined;
    },
    budget(60_000),
    "a permission card",
  );
  await client.respondToPermission(agentId, card.id, { behavior: "allow" });
  return card;
}

function comparingPush(offerId: string) {
  return pushes.find((push) => {
    const view = push.payload.offer as { offerId: string; state: string } | undefined;
    return (
      push.type === "remote_devices.pairing.changed" &&
      view?.offerId === offerId &&
      view.state === "comparing"
    );
  });
}

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

describe.skipIf(!SERIAL || !APK)(
  "Remote devices with the Android agent (emulator, local relay)",
  () => {
    beforeAll(async () => {
      // Fail fast when the emulator cannot answer at all, instead of timing out step by step.
      const probeStarted = Date.now();
      if ((await shell("getprop sys.boot_completed")).trim() !== "1") {
        throw new Error(`Emulator ${SERIAL} has not finished booting`);
      }
      const probeMs = Date.now() - probeStarted;
      if (probeMs > budget(10_000)) throw new EmulatorUnresponsiveError("shell getprop", probeMs);
      api = Number((await shell("getprop ro.build.version.sdk")).trim());
      root = await mkdtemp(path.join(tmpdir(), "jad-devandroid-e2e-"));
      const home = path.join(root, ".jagentdesk");
      await mkdir(home, { recursive: true });
      const usageSources = [
        "claude-usage-source",
        "codex-usage-source",
        "copilot-usage-source",
        "cursor-usage-source",
        "grok-usage-source",
        "kimi-usage-source",
        "minimax-usage-source",
        "omp-usage-source",
        "opencode-go-usage-source",
        "openrouter-host-usage-source",
        "zai-usage-source",
      ];
      await writeFile(
        path.join(home, "config.json"),
        JSON.stringify({
          builtinPlugins: Object.fromEntries(usageSources.map((id) => [id, { enabled: false }])),
          usage: { enabled: false },
          agents: {
            providers: Object.fromEntries(
              ["claude", "copilot", "opencode", "pi", "omp"].map((id) => [id, { enabled: false }]),
            ),
          },
        }),
      );
      const hookStarted = Date.now();
      await startRelay(path.join(root, "wrangler"));
      console.log(`relay up after ${Date.now() - hookStarted} ms`);
      daemon = await createTestJAgentDeskDaemon({
        jagentdeskHomeRoot: root,
        cleanup: false,
        listenPort: DAEMON_PORT,
        relay,
        logger: pino({ level: "debug" }, { write: (line: string) => logLines.push(line) }),
      });
      await until(() => logged("relay_control_connected"), budget(30_000), "relay control socket");
      client = new DaemonClient({ url: `ws://127.0.0.1:${daemon.port}/ws`, appVersion: "0.12.5" });
      await client.connect();
      client.subscribeRawMessages((message) => {
        if (message.type.startsWith("remote_devices.")) pushes.push(message as never);
      });
      await until(
        () => client.getLastServerInfoMessage()?.features?.remoteDevices === true,
        budget(10_000),
        "remoteDevices feature",
      );
      // The device: a fresh install; notifications allowed, background use allowed, relay reachable.
      await adb("uninstall", PKG).catch(() => "");
      console.log(`daemon up after ${Date.now() - hookStarted} ms`);
      await adb("install", "-r", "-g", APK!);
      console.log(`APK installed after ${Date.now() - hookStarted} ms`);
      if (api >= 33) await shell(`pm grant ${PKG} android.permission.POST_NOTIFICATIONS`);
      await shell(`dumpsys deviceidle whitelist +${PKG}`);
      await shell("settings put secure enabled_accessibility_services null");
      await shell(
        "input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard; input keyevent KEYCODE_HOME",
      );
    }, budget(600_000));

    afterAll(async () => {
      if (process.env.JAGENTDESK_ANDROID_LOG) {
        await writeFile(process.env.JAGENTDESK_ANDROID_LOG, logLines.join("\n"));
        try {
          await writeFile(
            `${process.env.JAGENTDESK_ANDROID_LOG}.device-activity.jsonl`,
            await adb("exec-out", "run-as", PKG, "cat", "files/activity.jsonl"),
          );
        } catch {
          // no activity yet
        }
      }
      await client?.close();
      await daemon?.close();
      wrangler?.kill("SIGTERM");
      if (root && process.env.JAGENTDESK_ANDROID_KEEP !== "1")
        await rm(root, { recursive: true, force: true });
    }, budget(60_000));

    test(
      "pairs with a setup code typed on the phone; same 6 digits; Online",
      async () => {
        await shell(`am start -W -n ${PKG}/.PairActivity`);
        // The owner sets the relay (local here), allows shell (files are on by default), keeps "Ask me
        // each time", names the device and types the setup code. Fields are filled bottom-up so the
        // one being tapped is never under the keyboard.
        // 10.0.2.2 is the emulator's alias for the host's loopback; the owner's relay setting wins
        // over the 127.0.0.1 address in the offer.
        const relayUrl = `http://10.0.2.2:${RELAY_PORT}`;
        await typeInto(
          (n) => n.text === "desk-relay.jagents.workers.dev" || n.text.startsWith("http"),
          relayUrl,
          "the relay server",
        );
        await tapText("Allow shell (inside this app's storage)");
        await typeInto(
          (n) => n.cls.endsWith("EditText") && n.y < 900 && n.text.length > 0,
          DEVICE_NAME,
          "the device name",
        );
        // The offer lives 10 minutes: make it once the rest of the form is filled.
        const begun = await client.remoteDevices("remote_devices.pairing.begin.request", {});
        expect(begun.error).toBeNull();
        const offer = begun.offer!;
        const code = offer.setupCode!.replace("-", "");
        await typeInto(
          (n) => n.text === "ABCD-EFGH" || /^[0-9A-Z]{1,8}$/.test(n.text),
          code,
          "the setup code",
        );
        await screenshotTo("01-pair-form");
        // The keyboard's Go key connects (the same as the Connect button below the fold).
        await shell("input keyevent KEYCODE_ENTER");
        const comparing = await until(
          () => comparingPush(offer.offerId),
          budget(60_000),
          "pairing comparing",
        ).catch(async (error: unknown) => {
          await screenshotTo("pair-timeout");
          throw error;
        });
        const appCode = (comparing.payload.offer as { code: string }).code;
        const shown = await findUi((n) => /^\d{3} \d{3}$/.test(n.text), "the code on the phone");
        const deviceCode = shown.text.replace(" ", "");
        await screenshotTo("02-pair-code");
        expect(deviceCode).toBe(appCode);
        await tapText("Codes match");
        const approved = await client.remoteDevices("remote_devices.pairing.approve.request", {
          offerId: offer.offerId,
          accepted: true,
        });
        expect(approved.error).toBeNull();
        await findUi((n) => n.text === "Paired", "Paired on the phone", budget(60_000));
        await screenshotTo("03-paired");
        // Setup step the owner does in Settings → Accessibility (adb stands in for the toggle).
        await shell(`settings put secure enabled_accessibility_services ${A11Y}`);
        await shell("settings put secure accessibility_enabled 1");
        await tapText("Done");
        const agent = await newAgent(path.join(root, "workspace-list"));
        const listed = await until(
          async () => {
            const result = await callTool(agent.id, "device_list", {});
            return result.text.includes(DEVICE_NAME) && /online/i.test(result.text) ? result : null;
          },
          budget(60_000),
          "device online in device_list",
        );
        deviceId = /(dvc_[A-Za-z0-9_-]+)/.exec(listed.text)?.[1] ?? DEVICE_NAME;
        expect(listed.text).toMatch(/android/i);
        console.log(`API ${api}: code ${appCode} on both screens; ${listed.text.split("\n")[0]}`);
      },
      budget(600_000),
    );

    test(
      "consent declined on the phone → no screenshot",
      async () => {
        requirePaired();
        const agent = await newAgent(path.join(root, "workspace-decline"));
        const shot = callTool(agent.id, "device_screenshot", { device: deviceId });
        await answerConsent(agent.id, "Deny", "04-consent").catch(async (error: unknown) => {
          await screenshotTo("consent-timeout");
          throw error;
        });
        const declined = await shot;
        expect(declined.isError).toBe(true);
        expect(declined.text).toBe("The device owner declined");
        expect(declined.images).toHaveLength(0);
      },
      budget(120_000),
    );

    test(
      "A45.5: screenshot, ui_tree, tap_element, swipe, type, file push/pull",
      async () => {
        requirePaired();
        const workspace = path.join(root, "workspace-a455");
        const agent = await newAgent(workspace);
        // Settings reopens on the page an earlier run left it on; start it fresh.
        await shell(
          "am force-stop com.android.settings; am force-stop com.google.android.settings.intelligence; input keyevent KEYCODE_HOME",
        );
        try {
          await a455(agent.id, workspace);
        } finally {
          await callTool(agent.id, "device_release", { device: deviceId }).catch(() => undefined);
        }
      },
      budget(600_000),
    );

    async function a455(agentId: string, workspace: string): Promise<void> {
      const agent = { id: agentId };
      const first = callTool(agent.id, "device_screenshot", { device: deviceId });
      await answerConsent(agent.id, "Allow");
      const shot = await first;
      expect(shot.isError, shot.text).toBe(false);
      expect(shot.images[0]?.mimeType).toBe("image/jpeg");
      const size = /(\d+)×(\d+)/.exec(shot.text);
      expect(Math.max(Number(size?.[1]), Number(size?.[2]))).toBeLessThanOrEqual(1280);
      if (SHOTS)
        await writeFile(
          path.join(SHOTS, `api${api}-05-device_screenshot.jpg`),
          Buffer.from(shot.images[0]!.data, "base64"),
        );

      // Open Settings and tap "Network & internet" by its text.
      expect(
        (await callAllowing(agent.id, "device_open", { device: deviceId, app: "Settings" }))
          .isError,
      ).toBe(false);
      let lastTree = "";
      const tree = await until(
        async () => {
          const result = await callAllowing(agent.id, "device_ui_tree", { device: deviceId });
          lastTree = result.text;
          return result.text.includes("Network & internet") ? result : null;
        },
        budget(60_000),
        "Settings in device_ui_tree",
      ).catch((error: unknown) => {
        throw new Error(`${String(error)}; last tree:\n${lastTree.slice(0, 3000)}`);
      });
      expect(tree.text).toMatch(/clickable/);
      const tapped = await callAllowing(agent.id, "device_tap_element", {
        device: deviceId,
        text: "Network & internet",
      });
      expect(tapped.isError, tapped.text).toBe(false);
      const inside = await callAllowing(agent.id, "device_wait_for", {
        device: deviceId,
        text: "Internet",
        timeout_s: 15 * SLOW,
      });
      expect(inside.text, inside.text).toContain('Found "Internet"');
      await screenshotTo("06-tap-element");
      expect(
        (await callAllowing(agent.id, "device_button", { device: deviceId, button: "back" }))
          .isError,
      ).toBe(false);

      // Swipe the Settings list up: items further down come into view.
      await callAllowing(agent.id, "device_screenshot", { device: deviceId });
      const before = (await callAllowing(agent.id, "device_ui_tree", { device: deviceId })).text;
      const height = Number(size?.[2]);
      const width = Number(size?.[1]);
      const swiped = await callAllowing(agent.id, "device_swipe", {
        device: deviceId,
        from: { x: Math.round(width / 2), y: Math.round(height * 0.8) },
        to: { x: Math.round(width / 2), y: Math.round(height * 0.25) },
        duration_ms: 400,
      });
      expect(swiped.isError, swiped.text).toBe(false);
      // "Network & internet" (near the top of Settings) moves up or leaves the screen.
      const topY = (text: string) => {
        const line = text.split("\n").find((l) => l.includes('"Network & internet"'));
        const match = line ? /\[(\d+),(\d+) /.exec(line) : null;
        return match ? Number(match[2]) : null;
      };
      const yBefore = topY(before);
      expect(yBefore).not.toBeNull();
      let afterText = "";
      await until(
        async () => {
          afterText = (await callAllowing(agent.id, "device_ui_tree", { device: deviceId })).text;
          const y = topY(afterText);
          return y === null || y < yBefore! - 50;
        },
        budget(20_000),
        "the Settings list scrolled",
      ).catch(async (error: unknown) => {
        await screenshotTo("swipe-timeout");
        throw new Error(`${String(error)}; before y=${yBefore}; after:\n${afterText.slice(-2500)}`);
      });
      await screenshotTo("07-swiped");

      // Type into a text field: the Settings search box.
      await callAllowing(agent.id, "device_button", { device: deviceId, button: "home" });
      expect(
        (await callAllowing(agent.id, "device_open", { device: deviceId, app: "Settings" }))
          .isError,
      ).toBe(false);
      await until(
        async () =>
          (
            await callAllowing(agent.id, "device_ui_tree", { device: deviceId, filter: "Search" })
          ).text.includes("Search"),
        budget(20_000),
        "the Settings search box",
      );
      const searchBox = await callAllowing(agent.id, "device_tap_element", {
        device: deviceId,
        text: "Search settings",
      });
      expect(searchBox.isError, searchBox.text).toBe(false);
      // The search field opens with the keyboard: wait until it has focus.
      await until(
        async () =>
          /EditText.*focused/.test(
            (await callAllowing(agent.id, "device_ui_tree", { device: deviceId })).text,
          ),
        budget(20_000),
        "a focused search field",
      );
      const line = `Xin chào ${randomBytes(2).toString("hex")}`;
      const typed = await callAllowing(agent.id, "device_type", { device: deviceId, text: line });
      expect(typed.isError, typed.text).toBe(false);
      const field = await callAllowing(agent.id, "device_ui_tree", {
        device: deviceId,
        filter: line,
      });
      expect(field.text).toContain(line);
      await screenshotTo("08-typed");
      await callAllowing(agent.id, "device_button", { device: deviceId, button: "home" });

      // Files in the app's allowed folder: push 3 MiB + a line, check on the phone, pull back.
      const payload = Buffer.concat([randomBytes(3 * 1024 * 1024), Buffer.from(`\n${line}\n`)]);
      await writeFile(path.join(workspace, "payload.bin"), payload);
      const target = `${FILES_ROOT}/agent/payload.bin`;
      const push = callAllowing(agent.id, "device_file_push", {
        device: deviceId,
        from: "payload.bin",
        to: target,
      });
      await answerNextCard(agent.id);
      const pushed = await push;
      expect(pushed.isError, pushed.text).toBe(false);
      expect(JSON.parse(pushed.text)).toMatchObject({ bytes: payload.length });
      const onPhone = (await shell(`sha256sum ${target}`)).split(/\s+/)[0];
      expect(onPhone).toBe(sha256(payload));
      const listing = await callAllowing(agent.id, "device_file_list", {
        device: deviceId,
        path: `${FILES_ROOT}/agent`,
      });
      expect(listing.text).toContain("payload.bin");
      const outside = await callAllowing(agent.id, "device_file_list", {
        device: deviceId,
        path: "/data/data",
      });
      expect(outside.isError).toBe(true);
      const pulled = await callAllowing(agent.id, "device_file_pull", {
        device: deviceId,
        from: target,
        to: "pulled/payload.bin",
      });
      expect(pulled.isError, pulled.text).toBe(false);
      expect(sha256(await readFile(path.join(workspace, "pulled", "payload.bin")))).toBe(
        sha256(payload),
      );
      console.log(
        `API ${api}: screenshot ${size?.[0]}, tap_element/wait_for/swipe/type ok, push+pull ${payload.length} bytes sha256 match`,
      );
    }

    test(
      "Stop in the notification mid-session → refused within 1 s",
      async () => {
        requirePaired();
        const agent = await newAgent(path.join(root, "workspace-stop"));
        const first = callTool(agent.id, "device_screenshot", { device: deviceId });
        await answerConsent(agent.id, "Allow");
        expect((await first).isError).toBe(false);
        // The red "being controlled" notification with Stop.
        await shell("cmd statusbar expand-notifications");
        const stop = await findUi(
          (n) => n.text === "Stop" || n.desc === "Stop",
          "Stop in the notification",
        );
        await screenshotTo("09-controlled-notification");
        const waiting = callTool(agent.id, "device_wait_for", {
          device: deviceId,
          text: "never appears anywhere",
          timeout_s: 60,
        });
        // Give the wait_for time to reach the phone (no observable start event: the device audits
        // a command when it finishes).
        await sleep(budget(2_500));
        const stopAt = Date.now();
        await tap(stop);
        const interrupted = await waiting;
        const interruptMs = Date.now() - stopAt;
        expect(interrupted.isError).toBe(true);
        expect(interrupted.text).toBe("The device owner stopped control");
        expect(interruptMs).toBeLessThanOrEqual(1_000);
        const next = await callTool(agent.id, "device_screenshot", { device: deviceId });
        expect(next.isError).toBe(true);
        expect(next.text).toBe("The device owner stopped control");
        expect(next.ms).toBeLessThanOrEqual(1_000);
        await shell("cmd statusbar collapse");
        console.log(
          `API ${api}: Stop (incl. adb input tap) → in-flight refused after ${interruptMs} ms, next call in ${next.ms} ms`,
        );
      },
      budget(120_000),
    );
  },
);
