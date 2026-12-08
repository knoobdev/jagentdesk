#!/usr/bin/env node
// Idle scenario for the desktop bench (spec 47.3): what an open agent chat costs while nothing
// changes, and while one agent streams. One workspace with two agents (one with a long history,
// one idle); on JAgentDesk the long agent also has a running background task and a Progress
// board, the chips of the composer's track rail. Measures, per process role: CPU over 60 s
// windows, physical footprint, the renderer's JS heap and CDP Performance counters, a 10 s
// trace (frames, timers, style, layout, paint) and the running animations; then a 60 s stream.
//
//   node scripts/perf/idle.mjs --product jagentdesk --app /abs/JAgentDesk.app --label base --out /abs/dir
//
// Same isolation as bench.mjs: own userData, own daemon home and port, every real provider and
// usage source off, the window kept off the user's screen by electron-guard.cjs.
import { execFile, execFileSync, spawn } from "node:child_process";
import {
  closeSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  rmSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import asar from "@electron/asar";
import { chromium } from "playwright";
import { createWorkspaceDirs, LONG_AGENT_MARKER } from "./dataset.mjs";
import { appPaths, buildAppEnv, cliEnv, getProduct } from "./products.mjs";
import {
  connectInspector,
  createSourceMapper,
  webSocketTraffic,
  runningAnimations,
  startCpuProfile,
  stopCpuProfile,
  summarizeCpuProfile,
  traceIdle,
} from "./profile.mjs";
import { byRole, cpuBetween, listProcesses, takeSample } from "./sampler.mjs";

const execFileAsync = promisify(execFile);
const FORBIDDEN_PORTS = new Set([6767, 6768, 6790, 3000, 5174, 8081]);

const { values: args } = parseArgs({
  options: {
    product: { type: "string", default: "jagentdesk" },
    app: { type: "string" },
    out: { type: "string" },
    label: { type: "string" },
    "work-dir": { type: "string" },
    keep: { type: "boolean", default: false },
    windows: { type: "string", default: "3" },
    "window-seconds": { type: "string", default: "60" },
    "long-rows": { type: "string", default: "4000" },
    // Soak at idle after the stream phase: footprint/heap every minute.
    "soak-minutes": { type: "string", default: "0" },
    // Skip the background task and the progress board (the Paseo-comparable scenario).
    plain: { type: "boolean", default: false },
    trace: { type: "boolean", default: true },
    profile: { type: "boolean", default: false },
    // Daemon heap spike (two 5,000-row tool turns), then 3 min of daemon footprint samples.
    spike: { type: "boolean", default: false },
    // Renderer CPU profile over the stream window (perturbs that window's numbers).
    "stream-profile": { type: "boolean", default: false },
    // Number of 55 s stream windows (one 60 s mock stream each).
    "stream-windows": { type: "string", default: "1" },
    // One more stream after the measured ones: a 10 s trace of every process and the
    // WebSocket frames the renderer receives over 30 s (not part of any measured window).
    "stream-trace": { type: "boolean", default: false },
    // Idle states to measure, comma separated (unfocused,focused); empty skips idle windows.
    states: { type: "string", default: "unfocused,focused" },
    // Before each measured window, wait until the 1-min load average is at most this (0 = off).
    "max-load": { type: "string", default: "0" },
  },
});

const product = getProduct(args.product);
if (!args.app) throw new Error("--app </absolute/path/To.app> is required");
const appPath = path.resolve(args.app);
const { executable, cli } = appPaths(product, appPath);
for (const file of [executable, cli]) {
  if (!existsSync(file)) throw new Error(`Missing ${file}`);
}
const windowCount = Number(args.windows);
const windowMs = Number(args["window-seconds"]) * 1000;
const soakMs = Number(args["soak-minutes"]) * 60_000;
const withChips = product.id === "jagentdesk" && !args.plain;

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const runDir = path.resolve(
  args["work-dir"] ?? path.join(os.tmpdir(), `perfidle-${product.id}-${stamp}`),
);
const outDir = path.resolve(args.out ?? path.join(process.cwd(), "perf-results"));
const home = path.join(runDir, "home");
const userData = path.join(runDir, "user-data");

function assertIsolatedPath(label, value) {
  if (!path.isAbsolute(value)) throw new Error(`${label} must be absolute: ${value}`);
  if (value.includes(path.join("Library", "Application Support"))) {
    throw new Error(`${label} must not be under Application Support: ${value}`);
  }
  if (value === os.homedir() || value.startsWith(path.join(os.homedir(), `.${product.id}`))) {
    throw new Error(`${label} must not be the user's ${product.label} home: ${value}`);
  }
}

function log(message) {
  console.log(`[idle ${new Date().toISOString().slice(11, 19)}] ${message}`);
}

async function freePort() {
  for (;;) {
    const port = await new Promise((resolve, reject) => {
      const server = net.createServer();
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        server.close(() => resolve(address.port));
      });
    });
    if (!FORBIDDEN_PORTS.has(port)) return port;
  }
}

function listenerPid(port) {
  try {
    const out = execFileSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"], {
      encoding: "utf8",
    });
    const pid = Number(out.trim().split("\n")[0]);
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

async function waitFor(check, { timeoutMs, intervalMs = 250, label }) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}`);
    await delay(intervalMs);
  }
}

function daemonIds(port) {
  const daemonPid = listenerPid(port);
  if (!daemonPid) return { daemonPid: null, supervisorPid: null };
  const processes = listProcesses();
  const proc = processes.get(daemonPid);
  const parent = proc ? processes.get(proc.ppid) : null;
  const supervisorPid =
    parent && parent.pid > 1 && /supervisor|node-entrypoint-runner/i.test(parent.command)
      ? parent.pid
      : null;
  return { daemonPid, supervisorPid };
}

const GUARD_PATH = fileURLToPath(new URL("./electron-guard.cjs", import.meta.url));
const SHIM_DIR = "pb";

/** Same in-place app.asar "main" swap as bench.mjs (unsigned bench builds only). */
function installShim() {
  const resources = path.join(appPath, "Contents", "Resources");
  const archive = path.join(resources, "app.asar");
  const { header, headerSize } = asar.getRawHeader(archive);
  const entry = header.files["package.json"];
  const start = 8 + headerSize + Number(entry.offset);
  const fd = openSync(archive, "r+");
  const original = Buffer.alloc(entry.size);
  readSync(fd, original, 0, entry.size, start);
  const text = original.toString("utf8");
  const match = /"main"\s*:\s*"([^"]+)"/.exec(text);
  if (!match) throw new Error(`No "main" in ${archive} package.json`);
  const shimDir = path.join(resources, SHIM_DIR);
  const markerFile = path.join(shimDir, "original-main");
  let realMain = match[1];
  if (realMain.startsWith(`../${SHIM_DIR}/`)) realMain = readFileSync(markerFile, "utf8");
  const shimName = `${"x".repeat(Math.max(1, realMain.length - SHIM_DIR.length - 8))}.cjs`;
  const shimMain = `../${SHIM_DIR}/${shimName}`;
  if (shimMain.length !== realMain.length) {
    throw new Error(`Cannot build a same-length shim path for main "${realMain}"`);
  }
  rmSync(shimDir, { recursive: true, force: true });
  mkdirSync(shimDir);
  writeFileSync(markerFile, realMain);
  writeFileSync(
    path.join(shimDir, shimName),
    [
      '"use strict";',
      'const path = require("node:path");',
      "if (process.env.PERFBENCH_GUARD) require(process.env.PERFBENCH_GUARD);",
      `require(path.join(process.resourcesPath, "app.asar", ${JSON.stringify(realMain)}));`,
      "",
    ].join("\n"),
  );
  const writeMain = (value) => {
    const next = Buffer.from(text.replace(match[0], match[0].replace(match[1], value)), "utf8");
    if (next.length !== original.length) throw new Error("package.json length changed");
    const handle = openSync(archive, "r+");
    writeSync(handle, next, 0, next.length, start);
    closeSync(handle);
  };
  closeSync(fd);
  writeMain(shimMain);
  return () => {
    writeMain(realMain);
    rmSync(shimDir, { recursive: true, force: true });
  };
}

async function launchApp(env, logName) {
  const cdpPort = await freePort();
  const controlPort = await freePort();
  const launchEnv = {
    ...env,
    [`${product.envPrefix}_ELECTRON_FLAGS`]: [
      "--remote-debugging-address=127.0.0.1",
      `--remote-debugging-port=${cdpPort}`,
      "--disable-backgrounding-occluded-windows",
    ].join(" "),
    PERFBENCH_GUARD: GUARD_PATH,
    PERFBENCH_CONTROL_PORT: String(controlPort),
    PERFBENCH_DAEMON_NODE_ENV_KEY: `${product.envPrefix}_NODE_ENV`,
  };
  const logStream = createWriteStream(path.join(runDir, `${logName}.log`));
  const child = spawn(executable, [], { env: launchEnv, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.pipe(logStream);
  child.stderr.pipe(logStream);
  const exited = new Promise((resolve) => child.once("exit", resolve));
  const browser = await waitFor(
    async () => {
      if (child.exitCode !== null) throw new Error(`${product.label} exited (${child.exitCode})`);
      try {
        return await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`, { timeout: 5_000 });
      } catch {
        return null;
      }
    },
    { timeoutMs: 180_000, intervalMs: 300, label: "the app's CDP endpoint" },
  );
  const page = await waitFor(
    () =>
      browser
        .contexts()
        .flatMap((c) => c.pages())
        .find((p) => p.url().startsWith(`${product.id}://`)),
    { timeoutMs: 180_000, intervalMs: 250, label: "the app window" },
  );
  const control = async (route) => {
    const res = await fetch(`http://127.0.0.1:${controlPort}${route}`);
    return await res.json();
  };
  return { child, exited, browser, page, control };
}

async function killApp(app) {
  await app.browser.close().catch(() => {});
  try {
    app.child.kill("SIGKILL");
  } catch {}
  await Promise.race([app.exited, delay(10_000)]);
  await delay(1_000);
}

async function stopDaemon(port) {
  const { daemonPid, supervisorPid } = daemonIds(port);
  for (const pid of [supervisorPid, daemonPid]) {
    if (!pid) continue;
    try {
      process.kill(pid, "SIGTERM");
    } catch {}
  }
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline && listenerPid(port)) await delay(250);
  for (const pid of [supervisorPid, daemonPid]) {
    if (!pid) continue;
    try {
      process.kill(pid, "SIGKILL");
    } catch {}
  }
}

async function rendererPids(app) {
  const list = await app.control("/webcontents");
  const map = new Map();
  for (const entry of list) {
    if (entry.pid > 0 && !map.has(entry.pid)) map.set(entry.pid, entry.type);
  }
  return map;
}

async function navigate(page, route) {
  await page.evaluate((target) => {
    window.history.pushState({}, "", target);
    window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
  }, route);
}

function parseJson(stdout) {
  const text = stdout.trim();
  return JSON.parse(text.slice(text.search(/[[{]/)));
}

function findFile(root, name) {
  const stack = [root];
  while (stack.length > 0) {
    const dir = stack.pop();
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.name === name) return full;
    }
  }
  return null;
}

async function cdpMetrics(cdp) {
  const { metrics } = await cdp.send("Performance.getMetrics");
  const m = Object.fromEntries(metrics.map((x) => [x.name, x.value]));
  const heap = await cdp.send("Runtime.getHeapUsage");
  return {
    t: Date.now(),
    heapUsedMb: heap.usedSize / 1024 / 1024,
    heapTotalMb: heap.totalSize / 1024 / 1024,
    nodes: m.Nodes,
    listeners: m.JSEventListeners,
    layoutCount: m.LayoutCount,
    recalcStyleCount: m.RecalcStyleCount,
    taskDuration: m.TaskDuration,
    scriptDuration: m.ScriptDuration,
    layoutDuration: m.LayoutDuration,
    recalcStyleDuration: m.RecalcStyleDuration,
  };
}

function metricRates(a, b) {
  const s = (b.t - a.t) / 1000;
  return {
    layoutsPerSec: (b.layoutCount - a.layoutCount) / s,
    styleRecalcsPerSec: (b.recalcStyleCount - a.recalcStyleCount) / s,
    taskMsPerSec: ((b.taskDuration - a.taskDuration) * 1000) / s,
    scriptMsPerSec: ((b.scriptDuration - a.scriptDuration) * 1000) / s,
    layoutMsPerSec: ((b.layoutDuration - a.layoutDuration) * 1000) / s,
    styleMsPerSec: ((b.recalcStyleDuration - a.recalcStyleDuration) * 1000) / s,
    heapUsedMb: b.heapUsedMb,
    nodes: b.nodes,
    listeners: b.listeners,
  };
}

function prepareRunDir() {
  for (const [label, value] of [
    ["run dir", runDir],
    ["home", home],
    ["userData", userData],
  ]) {
    assertIsolatedPath(label, value);
  }
  for (const dir of [
    home,
    userData,
    outDir,
    path.join(runDir, "xdg-state"),
    path.join(runDir, "opencode-config"),
  ]) {
    mkdirSync(dir, { recursive: true });
  }
}

function createRunner(cliProcessEnv) {
  return async (cliArgs, timeoutMs = 330_000) =>
    (
      await execFileAsync(cli, cliArgs, {
        env: cliProcessEnv,
        timeout: timeoutMs,
        maxBuffer: 64 << 20,
      })
    ).stdout;
}

/** One workspace: an agent with a long history and an idle one. */
async function seedAgents(run) {
  const [cwd] = createWorkspaceDirs(path.join(runDir, "workspaces"));
  const mock = (model, title, placement, prompt) =>
    run([
      "run",
      "--json",
      "--provider",
      "mock",
      "--model",
      model,
      "--title",
      title,
      ...placement,
      "--background",
      prompt,
    ]);
  const long = parseJson(
    await mock(
      "one-minute-stream",
      "Fixture long history",
      ["--cwd", cwd],
      "Fixture turn 1: emit 2000 tool agent stream updates",
    ),
  );
  await run(["wait", long.agentId, "--timeout", "300"]);
  const turns = Math.ceil(Number(args["long-rows"]) / 2000);
  for (let turn = 2; turn <= turns; turn += 1) {
    await run(["send", long.agentId, `Fixture turn ${turn}: emit 2000 tool agent stream updates`]);
  }
  await run([
    "send",
    long.agentId,
    `${LONG_AGENT_MARKER}: emit 40 coalesced agent stream updates and summarise the fixture work`,
  ]);
  const workspaces = parseJson(await run(["workspace", "ls", "--json"]));
  const workspace = workspaces.find((w) => w.cwd === cwd);
  const idleAgent = parseJson(
    await mock(
      "ten-second-stream",
      "Fixture idle agent",
      ["--workspace", workspace.workspaceId ?? workspace.id],
      "Fixture idle agent: emit 12 tool agent stream updates",
    ),
  );
  await run(["wait", idleAgent.agentId, "--timeout", "300"]);
  log(`seeded long ${long.agentId}, idle ${idleAgent.agentId}`);
  return { longAgentId: long.agentId, idleAgentId: idleAgent.agentId };
}

/** Progress 0/3: the board the agent writes with report_progress, next to its record. */
function writeProgressBoard(agentId) {
  const record = findFile(home, `${agentId}.json`);
  if (!record) throw new Error(`No record file for ${agentId} under ${home}`);
  writeFileSync(
    record.replace(/\.json$/, ".progress.json"),
    JSON.stringify({
      version: 1,
      agentId,
      board: {
        title: "Fixture plan",
        items: [
          { id: "a", label: "Read the fixture", status: "in_progress", doing: "Reading" },
          { id: "b", label: "Change the fixture", status: "todo" },
          { id: "c", label: "Check the fixture", status: "todo" },
        ],
        next: ["Change the fixture"],
        updatedAt: new Date().toISOString(),
        revision: 1,
      },
      history: [],
    }),
  );
}

async function openAgent(page, serverId, agentId) {
  await navigate(page, `/h/${serverId}/agent/${agentId}`);
  // The chat opens at its last turn: the background-task prompt when there is one.
  const lastTurn = withChips ? "emit synthetic background wake" : LONG_AGENT_MARKER;
  try {
    await page
      .getByText(lastTurn, { exact: false })
      .first()
      .waitFor({ state: "visible", timeout: 120_000 });
  } catch (error) {
    await page.screenshot({ path: path.join(runDir, "open-agent-failed.png") }).catch(() => {});
    writeFileSync(
      path.join(runDir, "open-agent-failed.txt"),
      `${page.url()}\n${await page.evaluate(() => document.body.innerText).catch(String)}`,
    );
    throw error;
  }
}

/**
 * The bench window is never focused (electron-guard.cjs). "focused" emulates a focused page, the
 * window you are working in; "unfocused" is a window on screen while you work in another app.
 */
async function setFocus(cdp, page, focused) {
  await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: focused });
  await page.evaluate((f) => window.dispatchEvent(new Event(f ? "focus" : "blur")), focused);
  await delay(2_000);
  return await page.evaluate(() => document.hasFocus());
}

/** Waits (polling every 30 s) until the 1-min load average is at most --max-load. */
async function waitForQuiet(name) {
  const maxLoad = Number(args["max-load"]);
  if (!(maxLoad > 0)) return;
  let logged = false;
  while (os.loadavg()[0] > maxLoad) {
    if (!logged) log(`${name}: load ${os.loadavg()[0].toFixed(1)} > ${maxLoad}, waiting`);
    logged = true;
    await delay(30_000);
  }
}

function createWindowMeter({ cdp, ids }) {
  return async (name, ms, { wait = true } = {}) => {
    if (wait) await waitForQuiet(name);
    const loadBefore = os.loadavg()[0];
    const a = takeSample({ ids: await ids(), withFootprint: true });
    const ma = await cdpMetrics(cdp);
    await delay(ms);
    const b = takeSample({ ids: await ids(), withFootprint: true });
    const mb = await cdpMetrics(cdp);
    const roles = byRole(b, cpuBetween(a, b));
    const entry = {
      name,
      seconds: (b.t - a.t) / 1000,
      loadBefore,
      load: os.loadavg()[0],
      roles,
      renderer: metricRates(ma, mb),
    };
    const brief = Object.fromEntries(
      Object.entries(roles).map(([role, v]) => [
        role,
        `${(v.cpuPct ?? 0).toFixed(2)}% ${v.footprintMb?.toFixed(0) ?? "?"}MB`,
      ]),
    );
    log(`${name}: ${JSON.stringify(brief)} renderer ${JSON.stringify(entry.renderer)}`);
    return entry;
  };
}

async function traceState(page, cdp) {
  const appDistDir = path.join(appPath, "Contents", "Resources", "app-dist");
  const mapper = (await createSourceMapper(appDistDir).catch(() => null)) ?? (() => null);
  const animations = await runningAnimations(page);
  const trace = await traceIdle(cdp, mapper, { seconds: 10 });
  log(
    `animations ${animations.length}; trace top ${JSON.stringify(trace?.busiest?.slice(0, 6) ?? null)}`,
  );
  return { animations, trace };
}

/** Starts a CPU profile of the daemon (SIGUSR1 leaves its inspector open); null if it can't. */
async function startDaemonProfile(port) {
  const { daemonPid } = daemonIds(port);
  if (!daemonPid) return null;
  const inspector = listenerPid(9229);
  if (inspector && inspector !== daemonPid) return null;
  if (!inspector) process.kill(daemonPid, "SIGUSR1");
  await waitFor(() => listenerPid(9229) === daemonPid, {
    timeoutMs: 10_000,
    label: "daemon inspector",
  });
  const [target] = await (await fetch("http://127.0.0.1:9229/json/list")).json();
  const daemonCdp = await connectInspector(target.webSocketDebuggerUrl);
  await daemonCdp.send("Profiler.enable");
  await daemonCdp.send("Profiler.setSamplingInterval", { interval: 1000 });
  await daemonCdp.send("Profiler.start");
  // Where the daemon allocates (sampled every 32 KB), to compare GC pressure.
  await daemonCdp.send("HeapProfiler.enable");
  await daemonCdp.send("HeapProfiler.startSampling", { samplingInterval: 32_768 });
  return daemonCdp;
}

/** Bytes allocated per function (self), from a sampling heap profile. */
function summarizeAllocations(profile, top = 40) {
  const sites = new Map();
  let total = 0;
  const walk = (node, stack) => {
    const f = node.callFrame;
    const name = `${f.functionName || "(anonymous)"} @ ${(f.url || "").split("/").slice(-2).join("/")}:${f.lineNumber + 1}`;
    if (node.selfSize > 0) {
      total += node.selfSize;
      const caller = stack.at(-1) ?? "";
      const key = `${name} < ${caller}`;
      sites.set(key, (sites.get(key) ?? 0) + node.selfSize);
    }
    for (const child of node.children ?? []) walk(child, [...stack.slice(-3), name]);
  };
  walk(profile.head, []);
  return {
    totalMb: total / 1048576,
    top: [...sites]
      .sort((a, b) => b[1] - a[1])
      .slice(0, top)
      .map(([site, bytes]) => ({ site, mb: bytes / 1048576 })),
  };
}

async function stopDaemonProfile(daemonCdp, file) {
  if (!daemonCdp) return null;
  const { profile } = await daemonCdp.send("Profiler.stop");
  writeFileSync(file, JSON.stringify(profile));
  const { profile: heap } = await daemonCdp.send("HeapProfiler.stopSampling");
  writeFileSync(file.replace(/\.cpuprofile$/, ".heapprofile"), JSON.stringify(heap));
  daemonCdp.detach();
  return {
    ...summarizeCpuProfile(profile, () => null, { top: 60 }),
    allocations: summarizeAllocations(heap),
  };
}

/** 60 s CPU profiles of the renderer and the daemon. */
async function profileIdle({ cdp, port }) {
  const appDistDir = path.join(appPath, "Contents", "Resources", "app-dist");
  const mapper = (await createSourceMapper(appDistDir).catch(() => null)) ?? (() => null);
  await startCpuProfile(cdp, { intervalUs: 1000 });
  const daemonCdp = await startDaemonProfile(port);
  await delay(60_000);
  const label = `${product.id}-${args.label ?? stamp}`;
  const renderer = await stopCpuProfile(
    cdp,
    mapper,
    path.join(outDir, `${label}-renderer-idle.cpuprofile`),
  );
  const daemon = await stopDaemonProfile(
    daemonCdp,
    path.join(outDir, `${label}-daemon-idle.cpuprofile`),
  );
  log(`renderer busy ${renderer.busyMs} ms/60 s; daemon busy ${daemon?.busyMs} ms/60 s`);
  return { renderer, daemon };
}

async function soak({ result, cdp, ids }) {
  log(`soak ${soakMs / 60_000} min`);
  result.soak = [];
  const soakStart = Date.now();
  let previous = takeSample({ ids: await ids(), withFootprint: true });
  while (Date.now() - soakStart < soakMs) {
    await delay(60_000);
    const next = takeSample({ ids: await ids(), withFootprint: true });
    const m = await cdpMetrics(cdp);
    const roles = byRole(next, cpuBetween(previous, next));
    const pick = (role) => ({
      cpuPct: roles[role]?.cpuPct ?? null,
      footprintMb: roles[role]?.footprintMb ?? null,
    });
    const entry = {
      minute: Math.round((Date.now() - soakStart) / 60_000),
      load: os.loadavg()[0],
      heapUsedMb: m.heapUsedMb,
      nodes: m.nodes,
      roles: Object.fromEntries(Object.keys(roles).map((role) => [role, pick(role)])),
    };
    result.soak.push(entry);
    previous = next;
    const r = pick("renderer-main");
    const d = pick("daemon");
    log(
      `soak ${entry.minute} min: heap ${m.heapUsedMb.toFixed(1)} MB, renderer ${r.footprintMb?.toFixed(0)} MB ${r.cpuPct?.toFixed(2)}%, daemon ${d.footprintMb?.toFixed(0)} MB ${d.cpuPct?.toFixed(2)}%`,
    );
    writeFileSync(
      path.join(outDir, `${product.id}-${args.label ?? stamp}-idle.partial.json`),
      JSON.stringify(result, null, 1),
    );
  }
}

/** Does the daemon give the pages of a heap spike back once it is idle again? */
async function daemonSpike({ run, idleAgentId, port }) {
  const footprint = () => {
    const { daemonPid } = daemonIds(port);
    const out = execFileSync("footprint", ["-p", String(daemonPid)], { encoding: "utf8" });
    return /Footprint:\s+([\d.]+ \w+)/.exec(out)?.[1] ?? null;
  };
  const { daemonPid } = daemonIds(port);
  const command = execFileSync("ps", ["-o", "args=", "-p", String(daemonPid)], {
    encoding: "utf8",
  }).trim();
  log(`spike: daemon ${daemonPid} ${command.slice(0, 200)}`);
  const samples = [{ t: 0, phase: "before", footprint: footprint() }];
  log(`spike: daemon footprint before ${samples[0].footprint}`);
  const startedAt = Date.now();
  for (let turn = 1; turn <= 2; turn += 1) {
    await run(["send", idleAgentId, `Fixture spike ${turn}: emit 5000 tool agent stream updates`]);
    samples.push({ t: Date.now() - startedAt, phase: `turn-${turn}`, footprint: footprint() });
  }
  for (let i = 1; i <= 6; i += 1) {
    await delay(30_000);
    samples.push({ t: Date.now() - startedAt, phase: "idle", footprint: footprint() });
  }
  log(`spike: ${samples.map((x) => `${x.phase} ${x.footprint}`).join(", ")}`);
  return samples;
}

function daemonVmmap(port) {
  const { daemonPid } = daemonIds(port);
  if (!daemonPid) return null;
  return execFileSync("vmmap", ["--summary", String(daemonPid)], {
    encoding: "utf8",
    maxBuffer: 16 << 20,
  })
    .split("\n")
    .filter((line) => /Physical footprint|MALLOC|TOTAL|Memory Tag|VM_ALLOCATE/.test(line))
    .slice(0, 24);
}

/** Measured streams (one 60 s mock reply each), then the optional diagnostic stream. */
async function streamPhase({
  result,
  cdp,
  page,
  states,
  measure,
  run,
  cliProcessEnv,
  longAgentId,
  port,
}) {
  // One agent streams for a minute while its chat is on screen, in the window you work in.
  if (states.at(-1) !== "focused") await setFocus(cdp, page, true);
  const streamOnce = () =>
    execFile(
      cli,
      ["send", "--no-wait", longAgentId, "Fixture: stream a long synthetic reply for the bench"],
      { env: cliProcessEnv },
    );
  const waitIdle = () => run(["wait", longAgentId, "--timeout", "120"]).catch(() => null);
  const streamWindows = Number(args["stream-windows"]);
  for (let i = 1; i <= streamWindows; i += 1) {
    // The gate runs before the stream starts, or the stream would end while it waits.
    await waitForQuiet(`stream-${i}`);
    log(`stream ${i}`);
    streamOnce();
    await delay(2_000);
    const profiling = args["stream-profile"] && i === 1;
    if (profiling) await startCpuProfile(cdp, { intervalUs: 500 });
    result.windows.push(
      await measure(streamWindows === 1 ? "stream" : `stream-${i}`, 55_000, { wait: false }),
    );
    if (profiling) {
      const appDistDir = path.join(appPath, "Contents", "Resources", "app-dist");
      const mapper = (await createSourceMapper(appDistDir).catch(() => null)) ?? (() => null);
      const file = path.join(outDir, `${product.id}-${args.label ?? stamp}-stream.cpuprofile`);
      result.streamProfile = await stopCpuProfile(cdp, mapper, file);
      log(`stream profile busy ${result.streamProfile.busyMs} ms`);
    }
    await waitIdle();
    await delay(3_000);
  }
  if (args["stream-trace"]) {
    log("stream trace");
    streamOnce();
    await delay(5_000);
    const appDistDir = path.join(appPath, "Contents", "Resources", "app-dist");
    const mapper = (await createSourceMapper(appDistDir).catch(() => null)) ?? (() => null);
    const daemonCdp = await startDaemonProfile(port);
    const traffic = webSocketTraffic(cdp, { seconds: 30 });
    result.streamTrace = await traceIdle(cdp, mapper, { seconds: 10 });
    result.streamTraffic = await traffic;
    result.streamDaemonProfile = await stopDaemonProfile(
      daemonCdp,
      path.join(outDir, `${product.id}-${args.label ?? stamp}-daemon-stream.cpuprofile`),
    );
    log(`stream daemon busy ${result.streamDaemonProfile?.busyMs} ms/30 s`);
    log(`stream trace top ${JSON.stringify(result.streamTrace?.busiest?.slice(0, 12) ?? null)}`);
    log(`stream traffic ${JSON.stringify(result.streamTraffic)}`);
    await waitIdle();
  }
}

async function scenario({ result, env, run, cliProcessEnv, port, setRunning }) {
  // Seed: the app starts its own daemon; the CLI fills it.
  log("seed launch");
  const seedApp = await launchApp(env, "app-seed");
  setRunning(seedApp);
  await waitFor(() => listenerPid(port), { timeoutMs: 180_000, label: "the daemon to listen" });
  const { longAgentId, idleAgentId } = await seedAgents(run);
  await killApp(seedApp);
  setRunning(null);
  if (withChips) writeProgressBoard(longAgentId);
  // Fresh daemon for the measured launch (both products), as after a restart of the machine.
  await stopDaemon(port);
  await delay(2_000);

  log("measured launch");
  const launched = await launchApp(env, "app-measured");
  setRunning(launched);
  await waitFor(() => listenerPid(port), { timeoutMs: 180_000, label: "the daemon to listen" });
  const serverId = readFileSync(path.join(home, "server-id"), "utf8").trim();
  if (withChips) {
    // A background task that runs for 10 minutes; `chain` keeps one running for the soak.
    const chain = Math.max(1, Math.ceil((soakMs + 30 * 60_000) / 600_000));
    await run([
      "send",
      longAgentId,
      `Fixture: emit synthetic background wake after 600000 ms reply after 2000 ms chain ${chain}`,
    ]);
  }
  const { page } = launched;
  await openAgent(page, serverId, longAgentId);
  log("long agent visible; settling 30 s");
  await delay(30_000);

  const ids = async () => ({
    mainPid: launched.child.pid,
    ...daemonIds(port),
    rendererPids: await rendererPids(launched),
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  result.chips = await page.evaluate(() => ({
    backgroundWork: Boolean(document.querySelector('[data-testid="background-work"]')),
    text: document.body.innerText.match(/(\d+ background tasks?|Progress \d+\/\d+)/g) ?? [],
  }));
  log(`chips ${JSON.stringify(result.chips)}`);
  const measure = createWindowMeter({ cdp, ids });

  result.states = {};
  const states = args.states.split(",").filter(Boolean);
  for (const state of states) {
    const hasFocus = await setFocus(cdp, page, state === "focused");
    log(`${state}: document.hasFocus() ${hasFocus}`);
    for (let i = 1; i <= windowCount; i += 1) {
      result.windows.push(await measure(`${state}-${i}`, windowMs));
    }
    if (args.trace) result.states[state] = await traceState(page, cdp);
  }
  // Last state is "focused": the profile and the stream run in the window you work in.
  if (args.profile) {
    const profiles = await profileIdle({ cdp, port });
    result.rendererProfile = profiles.renderer;
    result.daemonProfile = profiles.daemon;
  }

  await streamPhase({ result, cdp, page, states, measure, run, cliProcessEnv, longAgentId, port });
  await delay(10_000);
  result.windows.push(await measure("after-stream", windowMs));
  if (args.spike) result.spike = await daemonSpike({ run, idleAgentId, port });
  // The soak sits in the state users leave the window in most of the day: on screen, not used.
  if (soakMs > 0) {
    await setFocus(cdp, page, false);
    await soak({ result, cdp, ids });
  }
  result.daemonVmmap = daemonVmmap(port);
}

async function main() {
  prepareRunDir();
  const removeShim = installShim();
  const port = await freePort();
  const listen = `127.0.0.1:${port}`;
  writeFileSync(
    path.join(home, "config.json"),
    `${JSON.stringify(product.config(listen), null, 2)}\n`,
  );
  const env = buildAppEnv({ product, home, userData, listen, runDir, baseEnv: process.env });
  const cliProcessEnv = cliEnv({ product, home, listen, runDir, baseEnv: process.env });
  const run = createRunner(cliProcessEnv);
  log(`${product.label} ${appPath}; run dir ${runDir}; daemon ${listen}; chips ${withChips}`);
  const result = {
    product: product.id,
    label: args.label ?? null,
    app: appPath,
    scenario: {
      withChips,
      windowCount,
      windowSeconds: windowMs / 1000,
      longRows: Number(args["long-rows"]),
    },
    loadAtStart: os.loadavg(),
    startedAt: new Date().toISOString(),
    windows: [],
  };
  let running = null;
  const setRunning = (app) => {
    running = app;
  };
  const cleanup = async () => {
    if (running) await killApp(running).catch(() => {});
    await stopDaemon(port);
    removeShim();
  };
  // Ctrl-C / kill: still stop the app and daemon and restore app.asar.
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => void cleanup().finally(() => process.exit(130)));
  }
  try {
    await scenario({ result, env, run, cliProcessEnv, port, setRunning });
  } finally {
    result.loadAtEnd = os.loadavg();
    await cleanup();
    if (!args.keep) rmSync(runDir, { recursive: true, force: true });
    else log(`kept ${runDir}`);
  }
  const file = path.join(outDir, `${product.id}-${args.label ?? stamp}-idle.json`);
  writeFileSync(file, `${JSON.stringify(result, null, 1)}\n`);
  log(`wrote ${file}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
