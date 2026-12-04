#!/usr/bin/env node
// Desktop performance bench (spec 47.3, ADR-0083). Launches a packaged desktop app
// (JAgentDesk or Paseo) with its own userData and an isolated daemon, seeds the standard
// dataset, runs the scenario and writes JSON + a Markdown B1–B10 table.
//
//   node scripts/perf/bench.mjs --product jagentdesk --app /abs/JAgentDesk.app --quick
//
// See docs/perf/README.md.
import { execFile, execFileSync, spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  rmSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import asar from "@electron/asar";
import { chromium } from "playwright";
import {
  createWorkspaceDirs,
  LONG_AGENT_MARKER,
  seedDataset,
  WORKSPACE_NAMES,
} from "./dataset.mjs";
import { appPaths, buildAppEnv, cliEnv, getProduct } from "./products.mjs";
import { renderMarkdown, summarize } from "./report.mjs";
import { byRole, cpuBetween, listProcesses, takeSample } from "./sampler.mjs";

const FORBIDDEN_PORTS = new Set([6767, 6768, 6790, 3000, 5174, 8081]);

const { values: args } = parseArgs({
  options: {
    product: { type: "string", default: "jagentdesk" },
    app: { type: "string" },
    quick: { type: "boolean", default: false },
    out: { type: "string" },
    label: { type: "string" },
    "work-dir": { type: "string" },
    keep: { type: "boolean", default: false },
    agents: { type: "string", default: "200" },
    "long-rows": { type: "string", default: "8000" },
    "loop-minutes": { type: "string" },
    profile: { type: "boolean", default: false },
    probe: { type: "boolean", default: false },
    // With --probe: keep the app running N seconds after the check (vmmap, heap snapshots).
    hold: { type: "string" },
    "extra-launches": { type: "string" },
    // CPU profile of the renderer over the stream phase plus a 10 s trace inside it.
    "stream-profile": { type: "boolean", default: false },
    // "stream": end the scenario after the stream phase (B6 iteration).
    "stop-after": { type: "string" },
    // Idle length in seconds (B3 then covers the whole idle); for B6 iteration only.
    "idle-seconds": { type: "string" },
  },
});

const product = getProduct(args.product);
if (!args.app) throw new Error("--app </absolute/path/To.app> is required");
const appPath = path.resolve(args.app);
const { executable, cli } = appPaths(product, appPath);
for (const file of [executable, cli]) {
  if (!existsSync(file)) throw new Error(`Missing ${file}`);
}

const quick = args.quick;
const idleOverrideMs = args["idle-seconds"] ? Number(args["idle-seconds"]) * 1000 : null;
const plan = {
  idleMs: idleOverrideMs ?? (quick ? 60_000 : 120_000),
  idleCpuWindowMs: idleOverrideMs ?? 60_000,
  streamMs: 60_000,
  backgroundAgentMs: 40_000,
  switchCount: 10,
  switchGapMs: 3_000,
  hiddenMs: quick ? 30_000 : 60_000,
  loopMs: Number(args["loop-minutes"] ?? (quick ? 1 : 30)) * 60_000,
  sampleEveryMs: 2_000,
  footprintEveryMs: 10_000,
};

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const runDir = path.resolve(
  args["work-dir"] ?? path.join(os.tmpdir(), `perfbench-${product.id}-${stamp}`),
);
const outDir = path.resolve(args.out ?? path.join(process.cwd(), "perf-results"));
const home = path.join(runDir, "home");
const userData = path.join(runDir, "user-data");
const workspacesRoot = path.join(runDir, "workspaces");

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
  console.log(`[bench ${new Date().toISOString().slice(11, 19)}] ${message}`);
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

/** The listener and its ancestors, for the report (shows which process is the supervisor). */
function daemonChain(port) {
  const processes = listProcesses();
  const chain = [];
  let pid = listenerPid(port);
  while (pid && pid > 1 && chain.length < 4) {
    const proc = processes.get(pid);
    if (!proc) break;
    chain.push({ pid, ppid: proc.ppid, command: proc.command.slice(0, 300) });
    pid = proc.ppid;
  }
  return chain;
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

/** The daemon worker owns the listen port; its parent is the supervisor when one runs. */
function daemonIds(port) {
  const daemonPid = listenerPid(port);
  if (!daemonPid) return { daemonPid: null, supervisorPid: null };
  const proc = listProcesses().get(daemonPid);
  const parent = proc ? listProcesses().get(proc.ppid) : null;
  const supervisorPid =
    parent && parent.pid > 1 && /supervisor|node-entrypoint-runner/i.test(parent.command)
      ? parent.pid
      : null;
  return { daemonPid, supervisorPid };
}

const GUARD_PATH = fileURLToPath(new URL("./electron-guard.cjs", import.meta.url));
const SHIM_DIR = "pb";

/**
 * Loads electron-guard.cjs into the app's main process. Packaged Electron ignores
 * NODE_OPTIONS=--require and only loads app.asar, so for the run the bench rewrites the root
 * package.json "main" inside app.asar, in place and with the same byte length, to a shim next
 * to the archive (Resources/pb/…). The shim requires the guard, then the real main.
 * Name, version, app path and isPackaged are unchanged. Only valid for the unsigned bench
 * builds (asar integrity validation is off); the archive is restored when the run ends and
 * a leftover patch from a crashed run is undone on the next start.
 */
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
  if (realMain.startsWith(`../${SHIM_DIR}/`)) {
    // A crashed run left the archive patched; the shim directory remembers the real main.
    realMain = readFileSync(markerFile, "utf8");
  }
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
    writeSync(fd, next, 0, next.length, start);
  };
  writeMain(shimMain);
  closeSync(fd);
  return () => {
    const restoreFd = openSync(archive, "r+");
    const next = Buffer.from(text.replace(match[0], match[0].replace(match[1], realMain)), "utf8");
    writeSync(restoreFd, next, 0, next.length, start);
    closeSync(restoreFd);
    rmSync(shimDir, { recursive: true, force: true });
  };
}

/**
 * Spawns the packaged app directly. Its argv must stay empty: the desktop app treats unknown
 * arguments as CLI passthrough, so Chromium flags go through the product's
 * *_ELECTRON_FLAGS env; the shim finds electron-guard.cjs through PERFBENCH_GUARD.
 */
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
  const startedAt = Date.now();
  const child = spawn(executable, [], { env: launchEnv, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.pipe(logStream);
  child.stderr.pipe(logStream);
  const exited = new Promise((resolve) => child.once("exit", resolve));
  const { browser, page } = await connectPage(cdpPort, child);
  const control = async (route) => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        const res = await fetch(`http://127.0.0.1:${controlPort}${route}`);
        return await res.json();
      } catch (error) {
        if (attempt >= 3) throw error;
        await delay(200);
      }
    }
  };
  return { child, exited, browser, page, startedAt, control, cdpPort };
}

/** Attaches Playwright to the app window over CDP (again after the hidden phase). */
async function connectPage(cdpPort, child) {
  const browser = await waitFor(
    async () => {
      if (child.exitCode !== null) throw new Error(`${product.label} exited (${child.exitCode})`);
      try {
        return await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`, { timeout: 5_000 });
      } catch {
        return null;
      }
    },
    { timeoutMs: 120_000, intervalMs: 300, label: "the app's CDP endpoint" },
  );
  const scheme = `${product.id}://`;
  const page = await waitFor(
    () =>
      browser
        .contexts()
        .flatMap((c) => c.pages())
        .find((p) => p.url().startsWith(scheme)),
    { timeoutMs: 120_000, intervalMs: 250, label: "the app window" },
  );
  return { browser, page };
}

async function rendererPids(app) {
  const list = await app.control("/webcontents");
  const map = new Map();
  for (const entry of list) {
    if (entry.pid > 0 && !map.has(entry.pid)) map.set(entry.pid, entry.type);
  }
  return map;
}

/**
 * Client-side navigation: pushState + popstate, which Expo Router's web linking follows
 * without reloading the document. The marker set after launch proves no reload happened.
 */
async function navigate(page, route) {
  const kept = await page.evaluate((target) => {
    const marked = window.__perfbenchMarker === true;
    window.history.pushState({}, "", target);
    window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
    return marked;
  }, route);
  if (!kept) throw new Error(`The page reloaded before navigating to ${route}`);
}

async function markPage(page) {
  await page.evaluate(() => {
    window.__perfbenchMarker = true;
  });
}

async function assertNoReload(page, step) {
  const kept = await page.evaluate(() => window.__perfbenchMarker === true);
  if (!kept) throw new Error(`The page reloaded during ${step}; navigation must stay client-side`);
}

class Recorder {
  constructor({ app, page, port, mainPid }) {
    this.app = app;
    this.page = page;
    this.port = port;
    this.mainPid = mainPid;
    this.samples = [];
    this.heap = [];
    this.lastFootprintAt = 0;
    this.cdp = null;
  }

  async init() {
    this.cdp = await this.page.context().newCDPSession(this.page);
    await this.cdp.send("Performance.enable");
  }

  /** The page after Playwright reattached (hidden phase). */
  async attach(page) {
    this.page = page;
    await this.init();
  }

  async ids() {
    return {
      mainPid: this.mainPid,
      ...daemonIds(this.port),
      rendererPids: await rendererPids(this.app),
    };
  }

  async sample(phase, { footprint } = {}) {
    const withFootprint = footprint ?? Date.now() - this.lastFootprintAt >= plan.footprintEveryMs;
    const sample = takeSample({ ids: await this.ids(), withFootprint });
    if (withFootprint) this.lastFootprintAt = Date.now();
    sample.phase = phase;
    this.samples.push(sample);
    return sample;
  }

  async heapSample(phase) {
    const usage = await this.cdp.send("Runtime.getHeapUsage");
    const { metrics } = await this.cdp.send("Performance.getMetrics");
    const m = Object.fromEntries(metrics.map((x) => [x.name, x.value]));
    const entry = {
      t: Date.now(),
      phase,
      usedMb: usage.usedSize / 1024 / 1024,
      totalMb: usage.totalSize / 1024 / 1024,
      nodes: m.Nodes,
      jsListeners: m.JSEventListeners,
      layoutCount: m.LayoutCount,
      recalcStyleCount: m.RecalcStyleCount,
      taskDuration: m.TaskDuration,
      scriptDuration: m.ScriptDuration,
    };
    this.heap.push(entry);
    return entry;
  }

  /** Samples for `durationMs`; returns the phase window. */
  async phase(name, durationMs, during, { heap = true } = {}) {
    const start = await this.sample(name, { footprint: true });
    if (heap) await this.heapSample(name);
    const startedAt = Date.now();
    const work = during ? during() : null;
    while (Date.now() - startedAt < durationMs) {
      await delay(Math.min(plan.sampleEveryMs, durationMs - (Date.now() - startedAt)));
      await this.sample(name);
    }
    if (work) await work;
    const end = await this.sample(name, { footprint: true });
    if (heap) await this.heapSample(name);
    return { name, start, end };
  }
}

function phaseStats(window) {
  const cpu = cpuBetween(window.start, window.end);
  return {
    seconds: (window.end.t - window.start.t) / 1000,
    roles: byRole(window.end, cpu),
  };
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

async function killApp(app) {
  await app.browser.close().catch(() => {});
  try {
    app.child.kill("SIGKILL");
  } catch {}
  await Promise.race([app.exited, delay(10_000)]);
  await delay(1_000);
}

// One launch against the running daemon, until the first fixture workspace is in the sidebar (B7),
// with where the time went in ms from spawn: navigation, DOM ready, first paint.
async function measuredLaunch(env, name, onLaunch) {
  const launched = await launchApp(env, name);
  // Tracked before the wait, so a launch that never becomes usable is still killed.
  onLaunch(launched);
  const wsTrace = [];
  if (process.env.BENCH_WS_TRACE) {
    launched.page.on("websocket", (ws) => {
      wsTrace.push({ t: Date.now() - launched.startedAt, open: ws.url() });
      const rec = (dir) => (f) => {
        const text = typeof f.payload === "string" ? f.payload : `<bin ${f.payload.length}>`;
        wsTrace.push({
          t: Date.now() - launched.startedAt,
          dir,
          len: text.length,
          head: text.slice(0, 140),
        });
      };
      ws.on("framesent", rec(">"));
      ws.on("framereceived", rec("<"));
    });
  }
  await launched.page
    .getByText(WORKSPACE_NAMES[0], { exact: false })
    .first()
    .waitFor({ state: "visible", timeout: 180_000 });
  launched.startupMs = Date.now() - launched.startedAt;
  launched.startupBreakdown = await launched.page
    .evaluate(() => {
      const nav = performance.getEntriesByType("navigation")[0];
      const paint = performance.getEntriesByName("first-contentful-paint")[0];
      return {
        timeOrigin: performance.timeOrigin,
        domContentLoaded: nav?.domContentLoadedEventEnd ?? null,
        firstContentfulPaint: paint?.startTime ?? null,
      };
    })
    .then((t) => {
      const origin = t.timeOrigin - launched.startedAt;
      const at = (value) => (value === null ? null : Math.round(origin + value));
      return {
        navigationStart: Math.round(origin),
        domContentLoaded: at(t.domContentLoaded),
        firstContentfulPaint: at(t.firstContentfulPaint),
      };
    })
    .catch((error) => ({ error: String(error) }));
  log(`usable after ${launched.startupMs} ms ${JSON.stringify(launched.startupBreakdown)}`);
  if (process.env.BENCH_WS_TRACE) {
    for (const e of wsTrace) log(`ws ${JSON.stringify(e)}`);
  }
  return launched;
}

async function repeatLaunches(env, first, count, onLaunch) {
  const repeats = [{ startupMs: first.startupMs, ...first.startupBreakdown }];
  let launched = first;
  for (let i = 1; i <= count; i += 1) {
    await killApp(launched);
    onLaunch(null);
    await delay(5_000);
    launched = await measuredLaunch(env, `app-measured-${i}`, onLaunch);
    repeats.push({ startupMs: launched.startupMs, ...launched.startupBreakdown });
  }
  const sorted = repeats.map((r) => r.startupMs).sort((a, b) => a - b);
  const medianMs = sorted[Math.floor(sorted.length / 2)];
  if (count > 0) log(`launch median ${medianMs} ms over ${sorted.length}`);
  return { launched, repeats, medianMs };
}

async function main() {
  for (const [label, value] of [
    ["run dir", runDir],
    ["home", home],
    ["userData", userData],
  ]) {
    assertIsolatedPath(label, value);
  }
  mkdirSync(home, { recursive: true });
  mkdirSync(userData, { recursive: true });
  mkdirSync(path.join(runDir, "xdg-state"), { recursive: true });
  mkdirSync(path.join(runDir, "opencode-config"), { recursive: true });
  mkdirSync(outDir, { recursive: true });

  const removeShim = installShim();
  const port = await freePort();
  const listen = `127.0.0.1:${port}`;
  writeFileSync(
    path.join(home, "config.json"),
    `${JSON.stringify(product.config(listen), null, 2)}\n`,
  );
  const env = buildAppEnv({ product, home, userData, listen, runDir, baseEnv: process.env });
  const cliProcessEnv = cliEnv({ product, home, listen, runDir, baseEnv: process.env });
  log(`${product.label} ${appPath}`);
  log(`run dir ${runDir}, daemon ${listen}${quick ? ", quick" : ""}`);

  if (args.probe) {
    // Launch only: check the guard and the window placement, then quit.
    const probe = await launchApp(env, "app-probe");
    try {
      await delay(8_000);
      const page = await probe.page.evaluate(async () => {
        let frames = 0;
        let counting = true;
        const tick = () => {
          frames += 1;
          if (counting) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        await new Promise((resolve) => {
          setTimeout(resolve, 1000);
        });
        counting = false;
        return { visibility: document.visibilityState, framesPerSecond: frames };
      });
      console.log(
        JSON.stringify(
          { windows: await probe.control("/windows"), guard: await probe.control("/debug"), page },
          null,
          1,
        ),
      );
      if (args.hold) {
        log(
          `holding ${args.hold} s: main pid ${probe.child.pid}, control http://127.0.0.1:${probe.controlPort}`,
        );
        await delay(Number(args.hold) * 1000);
      }
    } finally {
      await killApp(probe);
      await stopDaemon(port);
      removeShim();
      if (!args.keep) rmSync(runDir, { recursive: true, force: true });
    }
    return;
  }

  const workspaceDirs = createWorkspaceDirs(workspacesRoot);
  const result = {
    product: product.id,
    label: args.label ?? null,
    app: appPath,
    quick,
    plan,
    machine: {
      model: execFileSync("sysctl", ["-n", "hw.model"], { encoding: "utf8" }).trim(),
      cpus: os.cpus().length,
      memGb: Math.round(os.totalmem() / 1024 ** 3),
      macos: execFileSync("sw_vers", ["-productVersion"], { encoding: "utf8" }).trim(),
      loadAtStart: os.loadavg(),
    },
    startedAt: new Date().toISOString(),
    timings: {},
    phases: {},
    events: [],
  };

  let running = null;
  try {
    // Launch 1 starts the app's own daemon, which the generator then fills.
    log("seed launch");
    running = await launchApp(env, "app-seed");
    await waitFor(() => listenerPid(port), {
      timeoutMs: 180_000,
      label: "the app's daemon to listen",
    });
    const dataset = await seedDataset({
      cli,
      env: cliProcessEnv,
      workspaceDirs,
      agentCount: Number(args.agents),
      longRows: Number(args["long-rows"]),
      log,
    });
    result.dataset = {
      agents: dataset.agents.length + 1,
      workspaces: dataset.workspaces.length ?? null,
      longAgentId: dataset.longAgentId,
      seedSeconds: dataset.seedSeconds,
    };
    writeFileSync(path.join(runDir, "dataset.json"), JSON.stringify(dataset, null, 2));
    await killApp(running);
    running = null;
    // Let the daemon settle (timeline snapshots, agent records) before the measured launch.
    await delay(15_000);

    // Launch 2 is measured. The daemon keeps running, as it does when a user reopens the app.
    log("measured launch");
    let launched = await measuredLaunch(env, "app-measured", (app) => {
      running = app;
    });
    result.timings.startupMs = launched.startupMs;
    result.timings.startupBreakdown = launched.startupBreakdown;
    // --extra-launches N: quit and reopen N more times against the same daemon. B7 of one launch
    // moves by hundreds of ms with the machine's load; the median of several is comparable.
    const repeated = await repeatLaunches(
      env,
      launched,
      Number(args["extra-launches"] ?? 0),
      (app) => {
        running = app;
      },
    );
    launched = repeated.launched;
    result.timings.startupRepeats = repeated.repeats;
    result.timings.startupMedianMs = repeated.medianMs;
    let { page } = launched;
    await markPage(page);
    result.windowsAtStart = await launched.control("/windows");
    result.daemonChain = daemonChain(port);

    const recorder = new Recorder({ app: launched, page, port, mainPid: launched.child.pid });
    await recorder.init();
    const serverId = readFileSync(path.join(home, "server-id"), "utf8").trim();

    // Idle 2 min (1 min quick); B3 uses the last 60 s.
    log("idle");
    const idleLead = plan.idleMs - plan.idleCpuWindowMs;
    if (idleLead > 0) await recorder.phase("idle-lead", idleLead);
    const idle = await recorder.phase("idle", plan.idleCpuWindowMs);
    result.phases.idle = phaseStats(idle);
    result.phases.idle.heap = recorder.heap.at(-1);

    // --profile: numbers after this point are perturbed by the snapshot's forced GC and the
    // sampling profiler; use a plain run for the budget table.
    const appDistDir = path.join(appPath, "Contents", "Resources", "app-dist");
    const profiler = await startProfiling({ page, launched, appDistDir, result });

    // Open the 8,000-row agent: time until its last user message is on screen.
    log("open long agent");
    const openStartedAt = Date.now();
    await navigate(page, `/h/${serverId}/agent/${dataset.longAgentId}`);
    await page
      .getByText(LONG_AGENT_MARKER, { exact: false })
      .first()
      .waitFor({ state: "visible", timeout: 60_000 });
    result.timings.openLongAgentMs = Date.now() - openStartedAt;
    await assertNoReload(page, "opening the long agent");
    log(`long agent visible after ${result.timings.openLongAgentMs} ms`);
    await delay(3_000);

    // One streamed turn while the agent is open.
    log("stream");
    await runStreamPhase({ page, recorder, cliProcessEnv, dataset, appDistDir, result });
    await delay(5_000);
    const stopAfterStream = args["stop-after"] === "stream";
    if (!stopAfterStream) {
      // Switch through 10 workspaces.
      log("switch workspaces");
      const workspaceIds = workspaceIdList(dataset.workspaces);
      const switchStartedAt = Date.now();
      const switchWindow = await recorder.phase(
        "switch",
        plan.switchCount * plan.switchGapMs,
        async () => {
          for (let i = 0; i < plan.switchCount; i += 1) {
            await navigate(
              page,
              `/h/${serverId}/workspace/${workspaceIds[i % workspaceIds.length]}`,
            );
            await delay(plan.switchGapMs);
          }
        },
      );
      result.phases.switch = phaseStats(switchWindow);
      result.timings.switchTotalMs = Date.now() - switchStartedAt;

      // Hidden window. While Playwright is attached the page stays "visible" after hide(), so the
      // app would never learn it is hidden; the bench detaches for the phase (CPU comes from ps,
      // not CDP) and reattaches to the same page after /show.
      log("hidden");
      if (profiler) {
        const mapper = await profiler.prof.createSourceMapper(appDistDir);
        result.profile.allocationsBeforeHidden = await profiler.prof.stopAllocationSampling(
          profiler.cdp,
          mapper,
        );
      }
      await launched.browser.close();
      await launched.control("/hide");
      await delay(5_000);
      const hidden = await recorder.phase("hidden", plan.hiddenMs, null, { heap: false });
      result.phases.hidden = phaseStats(hidden);
      result.phases.hidden.visibility = await launched.control("/visibility");
      await launched.control("/show");
      Object.assign(launched, await connectPage(launched.cdpPort, launched.child));
      page = launched.page;
      await recorder.attach(page);
      await assertNoReload(page, "the hidden phase");
      if (profiler) {
        profiler.cdp = await page.context().newCDPSession(page);
        await profiler.prof.startAllocationSampling(profiler.cdp);
      }
      await delay(5_000);

      // An agent streams in another workspace while the window stays visible: what users see
      // most of the day (sidebar status dots, unread markers), and where idle GPU time goes.
      log("agent running in another workspace");
      await navigate(page, `/h/${serverId}/workspace/${workspaceIds[1]}`);
      await delay(3_000);
      const background = await recorder.phase(
        "background-agent",
        plan.backgroundAgentMs,
        async () => {
          await sendNoWait(
            cli,
            cliProcessEnv,
            dataset.longAgentId,
            "Fixture: stream another reply",
          );
          if (!profiler) return;
          await delay(10_000);
          const mapper = await profiler.prof.createSourceMapper(appDistDir);
          result.profile.backgroundAgent = {
            trace: await profiler.prof.traceIdle(profiler.cdp, mapper, { seconds: 10 }),
            animations: await profiler.prof.runningAnimations(page),
          };
        },
      );
      result.phases.backgroundAgent = phaseStats(background);
      await delay(plan.streamMs - plan.backgroundAgentMs + 5_000);

      // Continuous use: switch workspaces, open and leave agents.
      log(`loop ${plan.loopMs / 60_000} min`);
      const loopStart = await recorder.sample("loop", { footprint: true });
      const loopHeapStart = await recorder.heapSample("loop");
      const loopStartedAt = Date.now();
      let step = 0;
      let lastSampleAt = Date.now();
      while (Date.now() - loopStartedAt < plan.loopMs) {
        const workspaceId = workspaceIds[step % workspaceIds.length];
        await navigate(page, `/h/${serverId}/workspace/${workspaceId}`);
        await delay(2_000);
        const agent = dataset.agents[(step * 7) % dataset.agents.length];
        await navigate(page, `/h/${serverId}/agent/${agent.agentId}`);
        await delay(3_000);
        step += 1;
        if (Date.now() - lastSampleAt >= 30_000) {
          await recorder.sample("loop", { footprint: true });
          await recorder.heapSample("loop");
          lastSampleAt = Date.now();
        }
      }
      await navigate(page, `/h/${serverId}/workspace/${workspaceIds[0]}`);
      await delay(10_000);
      const loopEnd = await recorder.sample("loop", { footprint: true });
      const loopHeapEnd = await recorder.heapSample("loop");
      result.phases.loop = {
        seconds: (loopEnd.t - loopStart.t) / 1000,
        steps: step,
        start: byRole(loopStart, null),
        end: byRole(loopEnd, cpuBetween(loopStart, loopEnd)),
        heapStart: loopHeapStart,
        heapEnd: loopHeapEnd,
      };

      if (profiler) {
        log("profile after scenario");
        const mapper = await profiler.prof.createSourceMapper(appDistDir);
        result.profile.allocations = await profiler.prof.stopAllocationSampling(
          profiler.cdp,
          mapper,
        );
        result.profile.end = await profiler.prof.profileRenderer({
          page,
          outDir,
          label: `${product.id}-${stamp}`,
          appDistDir,
          phase: "end",
        });
        result.profile.mainEnd = await profiler.prof.profileMainProcess({
          inspectorUrl: profiler.inspectorUrl,
          outDir,
          label: `${product.id}-${stamp}`,
          phase: "end",
        });
        // Last: SIGUSR1 opens the daemon's inspector on 127.0.0.1:9229. If the runtime did not
        // handle the signal the daemon would exit, so nothing is measured after this.
        result.profile.daemonEnd = await profileDaemon({ port, prof: profiler.prof });
      }
    }
    result.windowsAtEnd = await launched.control("/windows");
    result.samples = recorder.samples.map((s) => ({
      t: s.t,
      phase: s.phase,
      procs: s.procs.map((p) => [p.pid, p.role, +p.rssMb.toFixed(1), p.footprintMb, p.cpuSeconds]),
    }));
    result.heap = recorder.heap;
  } finally {
    result.machine.loadAtEnd = os.loadavg();
    result.finishedAt = new Date().toISOString();
    if (running) await killApp(running);
    await stopDaemon(port);
    removeShim();
    if (!args.keep) rmSync(runDir, { recursive: true, force: true });
    else log(`kept ${runDir}`);
  }

  result.summary = summarize(result);
  const base = `${product.id}-${args.label ?? stamp}${quick ? "-quick" : ""}`;
  const jsonPath = path.join(outDir, `${base}.json`);
  const mdPath = path.join(outDir, `${base}.md`);
  writeFileSync(jsonPath, `${JSON.stringify(result, null, 1)}\n`);
  writeFileSync(mdPath, renderMarkdown(result));
  log(`wrote ${jsonPath}`);
  log(`wrote ${mdPath}`);
  console.log(readFileSync(mdPath, "utf8"));
}

async function profileDaemon({ port, prof }) {
  const { daemonPid } = daemonIds(port);
  if (!daemonPid) return { error: "daemon not found" };
  if (listenerPid(9229)) return { error: "port 9229 is taken; skipped" };
  process.kill(daemonPid, "SIGUSR1");
  try {
    await waitFor(() => listenerPid(9229) === daemonPid, {
      timeoutMs: 10_000,
      label: "the daemon inspector",
    });
  } catch (error) {
    return { error: String(error) };
  }
  const [target] = await (await fetch("http://127.0.0.1:9229/json/list")).json();
  return await prof.profileMainProcess({
    inspectorUrl: target.webSocketDebuggerUrl,
    outDir,
    label: `${product.id}-${stamp}`,
    phase: "end",
    process: "daemon",
  });
}

/** --profile: idle snapshots of the renderer and main process, then allocation sampling. */
async function startProfiling({ page, launched, appDistDir, result }) {
  if (!args.profile) return null;
  log("profile at idle");
  const prof = await import("./profile.mjs");
  result.profile = {
    idle: await prof.profileRenderer({
      page,
      outDir,
      label: `${product.id}-${stamp}`,
      appDistDir,
      phase: "idle",
    }),
  };
  const { url: inspectorUrl } = await launched.control("/inspector");
  result.profile.mainIdle = await prof.profileMainProcess({
    inspectorUrl,
    outDir,
    label: `${product.id}-${stamp}`,
    phase: "idle",
  });
  const profiler = { prof, inspectorUrl, cdp: await page.context().newCDPSession(page) };
  await prof.startAllocationSampling(profiler.cdp);
  return profiler;
}

/** One streamed turn while the long agent is open (B6); optionally CPU-profiled. */
async function runStreamPhase({ page, recorder, cliProcessEnv, dataset, appDistDir, result }) {
  // --stream-profile perturbs B6 (sampling profiler + trace); use plain runs for the table.
  const streamProfiler = args["stream-profile"]
    ? {
        prof: await import("./profile.mjs"),
        cdp: await page.context().newCDPSession(page),
      }
    : null;
  if (streamProfiler) await streamProfiler.prof.startCpuProfile(streamProfiler.cdp);
  const stream = await recorder.phase("stream", plan.streamMs, async () => {
    await sendNoWait(
      cli,
      cliProcessEnv,
      dataset.longAgentId,
      "Fixture: stream a long synthetic reply for the bench",
    );
    if (!streamProfiler) return;
    await delay(20_000);
    const mapper = await streamProfiler.prof.createSourceMapper(appDistDir);
    streamProfiler.trace = await streamProfiler.prof.traceIdle(streamProfiler.cdp, mapper, {
      seconds: 10,
    });
  });
  result.phases.stream = phaseStats(stream);
  if (streamProfiler) {
    const mapper = await streamProfiler.prof.createSourceMapper(appDistDir);
    result.streamProfile = {
      cpu: await streamProfiler.prof.stopCpuProfile(
        streamProfiler.cdp,
        mapper,
        path.join(outDir, `${product.id}-${args.label ?? stamp}-stream.cpuprofile`),
      ),
      trace: streamProfiler.trace,
    };
    await streamProfiler.cdp.detach();
  }
}

function sendNoWait(cliPath, env, agentId, prompt) {
  return new Promise((resolve) => {
    execFile(cliPath, ["send", "--no-wait", agentId, prompt], { env }, () => resolve());
  });
}

function workspaceIdList(workspaces) {
  return workspaces.map((w) => w.workspaceId ?? w.id);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
