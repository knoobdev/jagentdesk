import { spawn, execFile, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, mkdtemp, open, readFile, rm, writeFile } from "node:fs/promises";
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

// Spec 45 acceptance with the real desktop device agent (packages/device-agent, Go) on a Linux
// X11 desktop in Docker (Xvfb + openbox + mousepad), paired through a real local relay
// (`wrangler dev --local`, started and restarted by this test) with an isolated daemon whose
// agents are fake clients calling device_* tools over the real /mcp/agents path.
//
//   docker build -t jagentdesk-devdesktop-xvfb:test packages/device-agent/test/xvfb
//   (cd packages/device-agent && GOOS=linux GOARCH=arm64 CGO_ENABLED=0 go build -tags notray \
//      -o /abs/bin/jagentdesk-device-agent ./cmd/jagentdesk-device-agent)
//   JAGENTDESK_GO_AGENT_BIN_DIR=/abs/bin npx vitest run <this file>
//
// The container reaches the host's loopback relay as host.docker.internal; the agent's owner
// relay setting (`pair --relay http://host.docker.internal:<port>`) points it there.

const execFileAsync = promisify(execFile);
const BIN_DIR = process.env.JAGENTDESK_GO_AGENT_BIN_DIR;
const IMAGE = process.env.JAGENTDESK_GO_AGENT_IMAGE ?? "jagentdesk-devdesktop-xvfb:test";
const RELAY_PORT = Number(process.env.JAGENTDESK_GO_AGENT_RELAY_PORT ?? 8981);
const DAEMON_PORT = Number(process.env.JAGENTDESK_GO_AGENT_DAEMON_PORT ?? 6977);
const HOME_IN_BOX = "/home/owner/.config/jagentdesk-device-agent";
const AGENT_IN_BOX = "/opt/agent/jagentdesk-device-agent";
const DEVICE_NAME = "Xvfb desktop";
const relay = { endpoint: `127.0.0.1:${RELAY_PORT}`, useTls: false };

let root: string;
let daemon: TestJAgentDeskDaemon;
let client: DaemonClient;
let box: string;
let wrangler: ChildProcess | null = null;
let deviceId = "";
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
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

function logged(fragment: string): boolean {
  return logLines.some((line) => line.includes(fragment));
}

async function startRelay(persistTo: string): Promise<void> {
  const started = Date.now();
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
    60_000,
    `wrangler on :${RELAY_PORT} (${out.slice(-400)})`,
  );
  logLines.push(`relay up in ${Date.now() - started} ms`);
}

/** A network cut: the relay process dies, every socket through it drops, then it comes back. */
async function cutRelay(persistTo: string): Promise<void> {
  const child = wrangler;
  if (child) {
    const exited = new Promise((resolve) => child.once("exit", resolve));
    child.kill("SIGTERM");
    await exited;
  }
  await startRelay(persistTo);
}

async function docker(...args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("docker", args, { maxBuffer: 16 * 1024 * 1024 });
  return stdout;
}

async function owner(...args: string[]): Promise<string> {
  return docker("exec", box, AGENT_IN_BOX, "--home", HOME_IN_BOX, ...args);
}

async function pendingConsent(): Promise<string> {
  return until(
    async () => {
      const list = JSON.parse(await owner("consent", "list")) as { SessionID: string }[];
      return list[0]?.SessionID ?? "";
    },
    20_000,
    "a consent request on the device",
  );
}

async function withMcp<T>(agentId: string, run: (mcp: Client) => Promise<T>): Promise<T> {
  const mcp = new Client({ name: "go-agent-acceptance", version: "1" });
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
  timeout = 180_000,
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
    30_000,
    "a permission card",
  );
  await client.respondToPermission(agentId, card.id, { behavior: "allow" });
  return card;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** The device owner allows every pending consent prompt (CLI on the device). */
async function allowPendingConsents(): Promise<void> {
  const raw = await owner("consent", "list").catch(() => "[]");
  const list = JSON.parse(raw) as { SessionID: string }[];
  for (const pending of list) await owner("consent", "allow", pending.SessionID).catch(() => "");
}

interface OwnerWatch {
  active: boolean;
}

/** Keeps allowing prompts while `watch.active` stays true. */
async function ownerAllowsWhile(watch: OwnerWatch): Promise<void> {
  while (watch.active) {
    await allowPendingConsents();
    await sleep(300);
  }
}

/** Calls a tool while the device owner allows every consent prompt that appears meanwhile. */
async function callAllowing(
  agentId: string,
  name: string,
  args: Record<string, unknown>,
  timeout?: number,
): Promise<ToolOutcome> {
  const watch: OwnerWatch = { active: true };
  const answering = ownerAllowsWhile(watch);
  try {
    return await callTool(agentId, name, args, timeout);
  } finally {
    watch.active = false;
    await answering;
  }
}

/** The app's push saying both screens now show the code for `offerId`. */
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

interface PairRun {
  exit: Promise<number>;
  output: () => string;
}

/** Runs `pair --code` on the device, as the owner typing the setup code. */
function runPair(setupCode: string): PairRun {
  let out = "";
  const child = spawn("docker", [
    "exec",
    box,
    AGENT_IN_BOX,
    "--home",
    HOME_IN_BOX,
    "pair",
    "--code",
    setupCode,
    "--relay",
    `http://host.docker.internal:${RELAY_PORT}`,
    "--yes",
  ]);
  const collect = (chunk: Buffer) => {
    out += String(chunk);
  };
  child.stdout.on("data", collect);
  child.stderr.on("data", collect);
  const exit = new Promise<number>((resolve) => {
    child.on("exit", (code) => resolve(code ?? -1));
  });
  return { exit, output: () => out };
}

function boxOf(treeText: string, line: RegExp): { x: number; y: number } {
  const found = treeText.split("\n").find((l) => line.test(l));
  const match = found ? /\[(\d+),(\d+) (\d+)×(\d+)\]/.exec(found) : null;
  if (!match) throw new Error(`no ${line} in\n${treeText}`);
  const [x, y, w, h] = match.slice(1).map(Number) as [number, number, number, number];
  return { x: x + w / 2, y: y + h / 2 };
}

function sha256(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(file)
      .on("data", (chunk) => hash.update(chunk))
      .on("end", () => resolve(hash.digest("hex")))
      .on("error", reject);
  });
}

describe.skipIf(!BIN_DIR)("Remote devices with the Go desktop agent (Xvfb, local relay)", () => {
  let persist: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), "jad-devdesktop-e2e-"));
    persist = path.join(root, "wrangler");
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
    await startRelay(persist);
    daemon = await createTestJAgentDeskDaemon({
      jagentdeskHomeRoot: root,
      cleanup: false,
      listenPort: DAEMON_PORT,
      relay,
      logger: pino({ level: "debug" }, { write: (line: string) => logLines.push(line) }),
    });
    await until(() => logged("relay_control_connected"), 30_000, "relay control socket");
    client = new DaemonClient({ url: `ws://127.0.0.1:${daemon.port}/ws`, appVersion: "0.12.5" });
    await client.connect();
    client.subscribeRawMessages((message) => {
      if (message.type.startsWith("remote_devices.")) pushes.push(message as never);
    });
    await until(
      () => client.getLastServerInfoMessage()?.features?.remoteDevices === true,
      10_000,
      "remoteDevices feature",
    );
    // The device: the agent is the X session's own process ("Ask me each time", shell and files on).
    box = `jad-devdesktop-real-${randomBytes(3).toString("hex")}`;
    const script =
      `mkdir -p ${HOME_IN_BOX} && ${AGENT_IN_BOX} --home ${HOME_IN_BOX} settings --name '${DEVICE_NAME}'` +
      ` --mode ask --shell on --files on --folder /home/owner --auto-update off >/dev/null &&` +
      ` exec ${AGENT_IN_BOX} --home ${HOME_IN_BOX} run --headless --backend x11 >/tmp/agent.out 2>&1`;
    await docker(
      "run",
      "-d",
      "--rm",
      "--name",
      box,
      "--add-host",
      "host.docker.internal:host-gateway",
      "-v",
      `${BIN_DIR}:/opt/agent:ro`,
      IMAGE,
      "/usr/local/bin/session.sh",
      "sh",
      "-c",
      script,
    );
    await until(
      async () => {
        try {
          await owner("status");
          return true;
        } catch {
          return false;
        }
      },
      30_000,
      "device agent owner API",
    );
  }, 180_000);

  afterAll(async () => {
    if (process.env.JAGENTDESK_GO_AGENT_LOG) {
      await writeFile(process.env.JAGENTDESK_GO_AGENT_LOG, logLines.join("\n"));
      try {
        await writeFile(
          `${process.env.JAGENTDESK_GO_AGENT_LOG}.device-activity.jsonl`,
          await docker("exec", box, "cat", `${HOME_IN_BOX}/activity.jsonl`),
        );
      } catch {
        // no activity yet
      }
    }
    if (box) await docker("rm", "-f", box).catch(() => undefined);
    await client?.close();
    await daemon?.close();
    wrangler?.kill("SIGTERM");
    if (root && process.env.JAGENTDESK_GO_AGENT_KEEP !== "1")
      await rm(root, { recursive: true, force: true });
  }, 60_000);

  test("A45.1: pairs with a setup code through the relay; same 6 digits; Online", async () => {
    const begun = await client.remoteDevices("remote_devices.pairing.begin.request", {});
    expect(begun.error).toBeNull();
    const offer = begun.offer!;
    expect(offer.setupCode).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    const pair = runPair(offer.setupCode!);
    const comparing = await until(() => comparingPush(offer.offerId), 30_000, "pairing comparing");
    const appCode = (comparing.payload.offer as { code: string }).code;
    const deviceCode = await until(
      () => /Code: (\d{6})/.exec(pair.output())?.[1],
      15_000,
      "device code",
    );
    expect(deviceCode).toBe(appCode);
    const approved = await client.remoteDevices("remote_devices.pairing.approve.request", {
      offerId: offer.offerId,
      accepted: true,
    });
    expect(approved.error).toBeNull();
    expect(await pair.exit, pair.output()).toBe(0);
    const agent = await newAgent(path.join(root, "workspace-list"));
    const listed = await until(
      async () => {
        const result = await callTool(agent.id, "device_list", {});
        return result.text.includes(DEVICE_NAME) && /online/i.test(result.text) ? result : null;
      },
      30_000,
      "device online in device_list",
    );
    deviceId = /(dvc_[A-Za-z0-9_-]+)/.exec(listed.text)?.[1] ?? DEVICE_NAME;
    const listeners = await docker(
      "exec",
      box,
      "sh",
      "-c",
      "cat /proc/net/tcp /proc/net/tcp6 | awk 'NR>1 && $4==\"0A\" {print $2}'",
    );
    for (const l of listeners.split(/\s+/).filter(Boolean)) {
      expect(["0100007F", "00000000000000000000000001000000"]).toContain(l.split(":")[0]);
    }
    console.log(`A45.1 code ${appCode} on both screens; ${listed.text.split("\n")[0]}`);
  }, 120_000);

  test("A45.4 (decline): the owner declines on the device → no screenshot", async () => {
    const agent = await newAgent(path.join(root, "workspace-decline"));
    const shot = callTool(agent.id, "device_screenshot", { device: deviceId });
    const sessionId = await pendingConsent();
    // The native dialog (zenity) is on the device's screen.
    const dialog = await until(
      async () => {
        const names = await docker(
          "exec",
          box,
          "sh",
          "-c",
          "DISPLAY=:99 xdotool search --name 'allow remote control' getwindowname %@ 2>/dev/null || true",
        );
        return names.includes("allow remote control") ? names.trim() : "";
      },
      10_000,
      "the consent dialog on the device",
    );
    console.log(`A45.4 consent dialog on the device: ${dialog}`);
    await owner("consent", "deny", sessionId);
    const declined = await shot;
    expect(declined.isError).toBe(true);
    expect(declined.text).toBe("The device owner declined");
    expect(declined.images).toHaveLength(0);
  }, 120_000);

  test("A45.2: screenshot → open editor → click → type → save → device_file_pull matches", async () => {
    const workspace = path.join(root, "workspace-a452");
    const agent = await newAgent(workspace);
    const first = callTool(agent.id, "device_screenshot", { device: deviceId });
    await owner("consent", "allow", await pendingConsent());
    const shot = await first;
    expect(shot.isError, shot.text).toBe(false);
    expect(shot.images[0]?.mimeType).toBe("image/jpeg");
    expect(shot.text).toContain("1280×800");

    expect(
      (await callAllowing(agent.id, "device_open", { device: deviceId, app: "mousepad" })).isError,
    ).toBe(false);
    const tree = await until(
      async () => {
        const result = await callAllowing(agent.id, "device_ui_tree", { device: deviceId });
        return /^\s*text .*\[\d+,\d+ \d+×\d+\]/m.test(result.text) ? result : null;
      },
      30_000,
      "the editor's text view in device_ui_tree",
    );
    const editor = boxOf(tree.text, /^\s*text .*\[\d+,\d+ \d+×\d+\]/);
    expect(
      (await callAllowing(agent.id, "device_click", { device: deviceId, ...editor })).isError,
    ).toBe(false);
    const line = `Xin chào từ JAgentDesk ${randomBytes(3).toString("hex")} — ữ ỹ`;
    expect(
      (await callAllowing(agent.id, "device_type", { device: deviceId, text: line })).isError,
    ).toBe(false);
    expect(
      (await callAllowing(agent.id, "device_key", { device: deviceId, keys: "ctrl+s" })).isError,
    ).toBe(false);
    await until(
      async () =>
        (
          await callAllowing(agent.id, "device_ui_tree", { device: deviceId, filter: "Save" })
        ).text.includes('"Save"'),
      15_000,
      "the save dialog",
    );
    expect(
      (await callAllowing(agent.id, "device_key", { device: deviceId, keys: "ctrl+a" })).isError,
    ).toBe(false);
    expect(
      (
        await callAllowing(agent.id, "device_type", {
          device: deviceId,
          text: "/home/owner/note.txt",
        })
      ).isError,
    ).toBe(false);
    const saved = await callAllowing(agent.id, "device_tap_element", {
      device: deviceId,
      text: "Save",
    });
    expect(saved.isError, saved.text).toBe(false);
    await until(
      async () =>
        (await docker("exec", box, "sh", "-c", "cat /home/owner/note.txt 2>/dev/null || true"))
          .length > 0,
      10_000,
      "note.txt on the device",
    );
    const pulled = await callAllowing(agent.id, "device_file_pull", {
      device: deviceId,
      from: "/home/owner/note.txt",
      to: "pulled/note.txt",
    });
    expect(pulled.isError, pulled.text).toBe(false);
    expect((await readFile(path.join(workspace, "pulled", "note.txt"), "utf8")).trimEnd()).toBe(
      line,
    );
    console.log(`A45.2 typed, saved and pulled ${JSON.stringify(line)}`);
    expect((await callTool(agent.id, "device_release", { device: deviceId })).isError).toBe(false);
  }, 240_000);

  test("A45.3: 200 MB push with 2 relay cuts resumes and matches; download likewise", async () => {
    const workspace = path.join(root, "workspace-a453");
    const agent = await newAgent(workspace);
    const source = path.join(workspace, "big.bin");
    const handle = await open(source, "w");
    for (let i = 0; i < 200; i++) await handle.write(randomBytes(1024 * 1024));
    await handle.close();
    const expected = await sha256(source);
    const progress = (direction: string) =>
      pushes
        .toReversed()
        .find(
          (push) =>
            push.type === "remote_devices.transfer.changed" &&
            (push.payload.transfer as { direction: string }).direction === direction,
        )?.payload.transfer as { bytesDone: number; state: string; resumes: number } | undefined;
    const drops = async (direction: string) => {
      await until(() => (progress(direction)?.bytesDone ?? 0) > 60 * 1024 * 1024, 300_000, "60 MB");
      await cutRelay(persist);
      await until(
        () => (progress(direction)?.bytesDone ?? 0) > 130 * 1024 * 1024,
        300_000,
        "130 MB",
      );
      await cutRelay(persist);
    };
    const started = Date.now();
    // The push raises the permission card, then the device asks its owner for the files scope.
    const push = callAllowing(
      agent.id,
      "device_file_push",
      { device: deviceId, from: "big.bin", to: "/home/owner/big.bin" },
      900_000,
    );
    await answerNextCard(agent.id);
    await drops("push");
    const pushed = await push;
    expect(pushed.isError, pushed.text).toBe(false);
    expect(JSON.parse(pushed.text)).toMatchObject({ bytes: 200 * 1024 * 1024, resumes: 2 });
    const onDevice = (await docker("exec", box, "sha256sum", "/home/owner/big.bin")).split(
      /\s+/,
    )[0];
    expect(onDevice).toBe(expected);
    console.log(`A45.3 push 200 MB with 2 relay cuts: ${Date.now() - started} ms`);

    // The app's download is the person's own session: the device asks its owner, who allows.
    const downloadWatch: OwnerWatch = { active: true };
    const ownerAllows = ownerAllowsWhile(downloadWatch);
    const downloadStarted = Date.now();
    const download = await client.remoteDevices("remote_devices.files.download.request", {
      key: deviceId,
      remotePath: "/home/owner/big.bin",
    });
    expect(download.error).toBeNull();
    await drops("pull");
    const done = await until(
      () => {
        const view = progress("pull");
        return view && (view.state === "done" || view.state === "failed") ? view : null;
      },
      600_000,
      "download done",
    );
    downloadWatch.active = false;
    await ownerAllows;
    expect(done).toMatchObject({ state: "done", resumes: 2 });
    expect(await sha256(download.transfer!.localPath)).toBe(expected);
    console.log(`A45.3 download 200 MB with 2 relay cuts: ${Date.now() - downloadStarted} ms`);
    expect((await callTool(agent.id, "device_release", { device: deviceId })).isError).toBe(false);
  }, 1_800_000);

  test("A45.4 (Stop): Stop on the device mid-session → refused within 1 s", async () => {
    const agent = await newAgent(path.join(root, "workspace-stop"));
    const first = callTool(agent.id, "device_screenshot", { device: deviceId });
    await owner("consent", "allow", await pendingConsent());
    expect((await first).isError).toBe(false);
    const waiting = callTool(agent.id, "device_wait_for", {
      device: deviceId,
      text: "never appears anywhere",
      timeout_s: 60,
    });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const stopAt = Date.now();
    await owner("stop");
    const interrupted = await waiting;
    const interruptMs = Date.now() - stopAt;
    expect(interrupted.isError).toBe(true);
    expect(interrupted.text).toBe("The device owner stopped control");
    expect(interruptMs).toBeLessThanOrEqual(1_000);
    const next = await callTool(agent.id, "device_screenshot", { device: deviceId });
    expect(next.isError).toBe(true);
    expect(next.text).toBe("The device owner stopped control");
    expect(next.ms).toBeLessThanOrEqual(1_000);
    console.log(
      `A45.4 stop (incl. docker exec): in-flight refused after ${interruptMs} ms, next call in ${next.ms} ms`,
    );
  }, 120_000);
});
