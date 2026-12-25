// Open-cycle bench (spec 47.2 B11/B13): open each of 10 long agents (20,000 rows each), go back,
// repeat; record time to content, long tasks with their stacks, React commits, JS heap after GC and
// the renderer's memory. Runs the production web export in headless Chromium against an isolated
// daemon from this checkout, so no window ever reaches the user's screen. The desktop renderer runs
// the same bundle (plus the `.electron.*` modules, none of which sit on the chat path).
//
//   node scripts/perf/open-cycle.mjs --web /abs/web-export --data /abs/dataset-dir --out /abs/result.json
//        [--cycles 2] [--profile] [--snapshot /abs/end.heapsnapshot] [--label name]
//
// The first run seeds `--data` (≈ 10 × 20,000 rows through the mock provider) and keeps it; later
// runs restart a daemon on the same home, so every build is measured against the same timelines.
import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createWorkspaceDirs, LONG_AGENT_SET_TITLE, seedLongAgents } from "./dataset.mjs";
import { getProduct } from "./products.mjs";
import {
  analyzeHeapSnapshot,
  createSourceMapper,
  startCpuProfile,
  takeHeapSnapshot,
} from "./profile.mjs";
import { footprintMb, listProcesses, descendants } from "./sampler.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(path.join(repoRoot, "package.json"));
const { chromium } = require("playwright");

const { values: args } = parseArgs({
  options: {
    web: { type: "string" },
    data: { type: "string" },
    out: { type: "string" },
    label: { type: "string" },
    cycles: { type: "string", default: "2" },
    agents: { type: "string", default: "10" },
    rows: { type: "string", default: "20000" },
    profile: { type: "boolean", default: false },
    snapshot: { type: "string" },
    keep: { type: "boolean", default: false },
    "live-rows": { type: "string", default: "0" },
    "ws-log": { type: "boolean", default: false },
    "seed-only": { type: "boolean", default: false },
    // Profile every open, not only the first cycle (reopen stacks; slows every cycle alike).
    "profile-all": { type: "boolean", default: false },
    // Only the scroll-return check, no open cycles.
    "scroll-only": { type: "boolean", default: false },
    // First-open N long agents while each streams, then N more with the CPU throttled 4x.
    "stream-open": { type: "string", default: "0" },
    // Count the WebSocket requests the page sends during each open, by message type.
    requests: { type: "boolean", default: false },
    // After the run: scroll position and composer state of a chat whose tab was unmounted.
    "unmount-checks": { type: "boolean", default: false },
    nav: { type: "string", default: "click" },
  },
});

const SERVER_ID = "srv_rxbench";
// The first short agent of the dataset; `--nav click` goes "back" by opening it.
const NEUTRAL_AGENT_TITLE = "Refactor the config loader #001";
const product = getProduct("jagentdesk");
const log = (message) =>
  console.log(`[open-cycle ${new Date().toISOString().slice(11, 19)}] ${message}`);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function assertAbsolute(label, value) {
  if (!value || !path.isAbsolute(value)) throw new Error(`--${label} must be an absolute path`);
  if (value.includes("Application Support/JAgentDesk"))
    throw new Error(`--${label} points at user data`);
}

async function freePort() {
  for (;;) {
    const port = await new Promise((resolve, reject) => {
      const server = net.createServer();
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const { port: picked } = server.address();
        server.close(() => resolve(picked));
      });
    });
    if (![6767, 6768, 6790, 3000, 5174, 8081].includes(port)) return port;
  }
}

function listenerPid(port) {
  try {
    const out = execFileSync("lsof", ["-nP", "-t", `-iTCP:${port}`, "-sTCP:LISTEN"], {
      encoding: "utf8",
    }).trim();
    return out ? Number(out.split("\n")[0]) : null;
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

function daemonEnv({ home, listen, runDir, webOrigin }) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (/^(CLAUDE|JAGENTDESK_|PASEO_)/.test(key) || key === "ELECTRON_RUN_AS_NODE") continue;
    env[key] = value;
  }
  return {
    ...env,
    JAGENTDESK_HOME: home,
    JAGENTDESK_LISTEN: listen,
    JAGENTDESK_SERVER_ID: SERVER_ID,
    JAGENTDESK_CORS_ORIGINS: webOrigin,
    JAGENTDESK_NODE_ENV: "development",
    JAGENTDESK_TAILSCALE_ENABLED: "0",
    JAGENTDESK_RELAY_ENABLED: "0",
    JAGENTDESK_LOCAL_SPEECH_AUTO_DOWNLOAD: "0",
    JAGENTDESK_DICTATION_ENABLED: "0",
    JAGENTDESK_VOICE_MODE_ENABLED: "0",
    XDG_STATE_HOME: path.join(runDir, "xdg-state"),
    OPENCODE_CONFIG_DIR: path.join(runDir, "opencode-config"),
  };
}

function writeDaemonConfig(home, listen) {
  const config = product.config(listen);
  config.features = { dictation: { enabled: false }, voiceMode: { enabled: false } };
  writeFileSync(path.join(home, "config.json"), `${JSON.stringify(config, null, 2)}\n`);
}

async function startDaemon(env, port) {
  const child = spawn(
    process.execPath,
    [path.join(repoRoot, "packages/server/dist/scripts/supervisor-entrypoint.js")],
    { cwd: path.join(repoRoot, "packages/server"), env, stdio: "ignore", detached: true },
  );
  child.unref();
  await waitFor(() => listenerPid(port), { timeoutMs: 180_000, label: "the daemon" });
  return listenerPid(port);
}

/** Stops only the daemon this script started: the listener's parent is its supervisor. */
async function stopDaemon(port) {
  const pid = listenerPid(port);
  if (!pid) return;
  const ppid = Number(
    execFileSync("ps", ["-o", "ppid=", "-p", String(pid)], { encoding: "utf8" }).trim(),
  );
  const parentCommand = execFileSync("ps", ["-o", "command=", "-p", String(ppid)], {
    encoding: "utf8",
  }).trim();
  const target = /Supervisor|supervisor-entrypoint/.test(parentCommand) ? ppid : pid;
  process.kill(target, "SIGTERM");
  await waitFor(() => !listenerPid(port), { timeoutMs: 30_000, label: "the daemon to stop" }).catch(
    () => process.kill(pid, "SIGKILL"),
  );
}

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ttf": "font/ttf",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".ico": "image/x-icon",
};

async function serveExport(root) {
  const server = createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
    let file = path.join(root, name);
    if (!file.startsWith(root) || !existsSync(file) || statSync(file).isDirectory()) {
      if (path.extname(name)) {
        res.writeHead(404).end();
        return;
      }
      file = path.join(root, "index.html");
    }
    res
      .writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" })
      .end(readFileSync(file));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, port: server.address().port };
}

async function launchChromium(profileDir) {
  const port = await freePort();
  const child = spawn(
    chromium.executablePath(),
    [
      "--headless=new",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profileDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      "--disable-background-networking",
      "--disable-renderer-backgrounding",
      "--disable-backgrounding-occluded-windows",
      "--window-size=1440,900",
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  const browser = await waitFor(
    async () => {
      try {
        return await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
      } catch {
        return null;
      }
    },
    { timeoutMs: 30_000, label: "Chromium" },
  );
  return { child, browser };
}

/** The renderer of the app page: the one descendant renderer with the largest footprint. */
function rendererMemory(browserPid) {
  const processes = listProcesses();
  const renderers = descendants(processes, browserPid)
    .map((pid) => processes.get(pid))
    .filter((proc) => proc && proc.command.includes("--type=renderer"));
  if (renderers.length === 0) return null;
  const footprints = footprintMb(renderers.map((proc) => proc.pid));
  const ranked = renderers
    .map((proc) => ({
      pid: proc.pid,
      rssMb: proc.rssKb / 1024,
      footprintMb: footprints.get(proc.pid) ?? null,
    }))
    .sort((a, b) => (b.footprintMb ?? b.rssMb) - (a.footprintMb ?? a.rssMb));
  return ranked[0];
}

async function heapAfterGc(cdp) {
  await cdp.send("HeapProfiler.collectGarbage");
  await cdp.send("HeapProfiler.collectGarbage");
  const usage = await cdp.send("Runtime.getHeapUsage");
  return usage.usedSize / 1024 / 1024;
}

/** Runs in the page before any app script: React commit counter and long-task recorder. */
function pageInstruments({ daemon }) {
  localStorage.setItem("@jagentdesk:daemon-registry", JSON.stringify([daemon]));
  localStorage.setItem("@jagentdesk:e2e", "1");
  const bench = { commits: 0, longTasks: [] };
  window.__rxbench = bench;
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true,
    renderers: new Map(),
    inject() {
      return 1;
    },
    checkDCE() {},
    onScheduleFiberRoot() {},
    onCommitFiberRoot() {
      bench.commits += 1;
    },
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
  };
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      bench.longTasks.push({ start: entry.startTime, duration: entry.duration });
    }
  }).observe({ type: "longtask", buffered: true });
}

async function navigate(page, route) {
  await page.evaluate((target) => {
    window.history.pushState({}, "", target);
    window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
  }, route);
}

async function goBack(page) {
  if (args.nav === "click") {
    await page.getByText(NEUTRAL_AGENT_TITLE, { exact: true }).first().click();
    return;
  }
  await page.evaluate(() => window.history.back());
}

/**
 * `--nav click` opens an agent the way a user does, by clicking its row in the sidebar (a
 * synthetic click in the headless page). `--nav route` pushes the route and fires `popstate`,
 * which Expo Router follows by remounting the root layout, so every open also pays for the
 * whole app tree.
 */
async function showAgent(page, agent) {
  if (args.nav === "click") {
    await page.getByText(agent.title, { exact: true }).first().click();
    return;
  }
  await navigate(page, `/h/${SERVER_ID}/agent/${agent.agentId}`);
}

/**
 * Contiguous runs of busy samples (not idle/program/GC-only gaps) longer than 50 ms, each with the
 * functions that took most of its time (inclusive, mapped through the bundle's source map).
 */
function longTasksFromProfile(profile, mapper, { thresholdMs = 50, top = 8 } = {}) {
  const byId = new Map(profile.nodes.map((node) => [node.id, node]));
  const parent = new Map();
  for (const node of profile.nodes)
    for (const child of node.children ?? []) parent.set(child, node.id);
  const idleNames = new Set(["(idle)", "(program)", "(root)"]);
  const label = (frame) => sourceLabel(mapper, frame);
  const tasks = [];
  let current = null;
  let time = profile.startTime;
  for (let index = 0; index < profile.samples.length; index += 1) {
    time += profile.timeDeltas[index] ?? 0;
    const node = byId.get(profile.samples[index]);
    const busy = node && !idleNames.has(node.callFrame.functionName);
    if (busy) {
      if (!current) current = { start: time, end: time, samples: [] };
      current.end = time;
      current.samples.push(node.id);
    } else if (current) {
      if ((current.end - current.start) / 1000 >= thresholdMs) tasks.push(current);
      current = null;
    }
  }
  if (current && (current.end - current.start) / 1000 >= thresholdMs) tasks.push(current);
  return tasks.map((task) => {
    const inclusive = new Map();
    const self = new Map();
    for (const id of task.samples) {
      const leaf = byId.get(id).callFrame;
      const leafKey = leaf.url ? label(leaf) : leaf.functionName || "(native)";
      self.set(leafKey, (self.get(leafKey) ?? 0) + 1);
      const seen = new Set();
      for (let cursor = id; cursor !== undefined; cursor = parent.get(cursor)) {
        const frame = byId.get(cursor).callFrame;
        if (idleNames.has(frame.functionName) || !frame.url) continue;
        const key = label(frame);
        // App and workspace frames only: React's work loop and the transport sit on every stack.
        if (!/ (packages|plugins)\//.test(key)) continue;
        if (seen.has(key)) continue;
        seen.add(key);
        inclusive.set(key, (inclusive.get(key) ?? 0) + 1);
      }
    }
    const perSample = (task.end - task.start) / 1000 / Math.max(1, task.samples.length);
    const rank = (map) =>
      [...map.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, top)
        .map(([name, count]) => ({ name, ms: Math.round(count * perSample) }));
    return {
      durationMs: Math.round((task.end - task.start) / 1000),
      app: rank(inclusive),
      self: rank(self),
    };
  });
}

const wsFrames = [];
const sentRequests = new Map();
function countSentRequests(cdp) {
  cdp.on("Network.webSocketFrameSent", ({ response }) => {
    const head = (response.payloadData ?? "").slice(0, 300);
    const type =
      /"message":\{"type":"([^"]+)"/.exec(head)?.[1] ?? /"type":"([^"]+)"/.exec(head)?.[1] ?? "?";
    sentRequests.set(type, (sentRequests.get(type) ?? 0) + 1);
  });
}

function trackWebSocketFrames(cdp) {
  cdp.on("Network.webSocketFrameReceived", ({ response }) => {
    const data = response.payloadData ?? "";
    const type = /"type":"([^"]+)"/.exec(data.slice(0, 400))?.[0] ?? "?";
    const inner = /"message":\{"type":"([^"]+)"/.exec(data.slice(0, 400))?.[1];
    const direction = /"direction":"([^"]+)"/.exec(data.slice(0, 2000))?.[1];
    wsFrames.push({ type: inner ?? type, bytes: data.length, direction });
  });
  cdp.on("Network.webSocketFrameSent", ({ response }) => {
    const data = response.payloadData ?? "";
    if (/timeline|fetch_agent/.test(data))
      wsFrames.push({ sent: data.slice(0, 400), bytes: 99_999 });
  });
}

async function openAgent({ page, cdp, agent, mapper, profile }) {
  wsFrames.length = 0;
  sentRequests.clear();
  await page.evaluate(() => {
    window.__rxbench.commits = 0;
    window.__rxbench.longTasks = [];
  });
  if (profile) await startCpuProfile(cdp, { intervalUs: 1000 });
  const startedAt = Date.now();
  await showAgent(page, agent);
  const marker = page.getByText(agent.marker, { exact: false }).first();
  await marker.waitFor({ state: "visible", timeout: 60_000 });
  const timeToContentMs = Date.now() - startedAt;
  const markerTopAtContent = (await marker.boundingBox())?.y ?? null;
  // Watch the settle period: does the last message move (layout jump) or disappear (blank)?
  let blankSamples = 0;
  let maxShift = 0;
  for (let sample = 0; sample < 15; sample += 1) {
    await delay(100);
    const box = await marker.boundingBox().catch(() => null);
    if (!box) blankSamples += 1;
    else if (markerTopAtContent !== null)
      maxShift = Math.max(maxShift, Math.abs(box.y - markerTopAtContent));
  }
  const counters = await page.evaluate(() => ({
    commits: window.__rxbench.commits,
    longTasks: window.__rxbench.longTasks,
  }));
  let profiledLongTasks;
  if (profile) {
    const { profile: cpu } = await cdp.send("Profiler.stop");
    await cdp.send("Profiler.disable");
    profiledLongTasks = longTasksFromProfile(cpu, mapper);
  }
  return {
    marker: agent.marker,
    timeToContentMs,
    commits: counters.commits,
    longTaskCount: counters.longTasks.length,
    longTaskMaxMs: Math.round(Math.max(0, ...counters.longTasks.map((task) => task.duration))),
    longTaskTotalMs: Math.round(counters.longTasks.reduce((sum, task) => sum + task.duration, 0)),
    lastMessageShiftPx: Math.round(maxShift),
    ...(args["ws-log"]
      ? { frames: wsFrames.filter((frame) => frame.bytes > 2_000).slice(0, 40) }
      : {}),
    blankSamples,
    ...(args.requests
      ? { requests: Object.fromEntries([...sentRequests].sort((a, b) => b[1] - a[1])) }
      : {}),
    ...(profiledLongTasks ? { profiledLongTasks } : {}),
  };
}

function sourceLabel(mapper, frame) {
  const mapped = mapper(frame.url, frame.lineNumber, frame.columnNumber);
  let where = "(native)";
  if (mapped) where = `${mapped.source}:${mapped.line}`;
  else if (frame.url) where = frame.url.split("/").at(-1);
  const name = mapped?.name || frame.functionName || "(anonymous)";
  return `${name} ${where}`;
}

async function prepareDataset({ env, listen }) {
  const datasetFile = path.join(args.data, "dataset.json");
  if (existsSync(datasetFile)) return JSON.parse(readFileSync(datasetFile, "utf8"));
  log("seeding the dataset");
  const workspaceDirs = createWorkspaceDirs(path.join(args.data, "workspaces"));
  const dataset = await seedLongAgents({
    cli: path.join(repoRoot, "packages/cli/bin/jagentdesk"),
    env: { ...env, JAGENTDESK_HOST: listen },
    workspaceDirs,
    count: Number(args.agents),
    rows: Number(args.rows),
    log,
  });
  writeFileSync(datasetFile, `${JSON.stringify(dataset, null, 2)}\n`);
  return dataset;
}

async function openApp({ chrome, listen, webOrigin, dataset, errors }) {
  const context = chrome.browser.contexts()[0];
  const page = context.pages()[0] ?? (await context.newPage());
  await page.setViewportSize({ width: 1440, height: 900 });
  const nowIso = new Date().toISOString();
  await page.addInitScript(pageInstruments, {
    daemon: {
      serverId: SERVER_ID,
      label: "rxbench",
      connections: [{ id: `direct:${listen}`, type: "directTcp", endpoint: listen }],
      preferredConnectionId: `direct:${listen}`,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  });
  page.on("pageerror", (error) => errors.push(String(error).slice(0, 300)));
  const cdp = await context.newCDPSession(page);
  if (args["ws-log"] || args.requests) await cdp.send("Network.enable");
  if (args["ws-log"]) trackWebSocketFrames(cdp);
  if (args.requests) countSentRequests(cdp);
  const homeRoute = `/h/${SERVER_ID}/workspace/${dataset.workspaces[0].workspaceId}`;
  const launchedAt = Date.now();
  await page.goto(`${webOrigin}${homeRoute}`, { waitUntil: "load" });
  await page
    .getByText(LONG_AGENT_SET_TITLE, { exact: false })
    .first()
    .waitFor({ timeout: 120_000 });
  return { page, cdp, usableMs: Date.now() - launchedAt };
}

async function runCycles({ page, cdp, mapper, chrome, dataset, result }) {
  for (let cycle = 1; cycle <= Number(args.cycles); cycle += 1) {
    const opens = [];
    for (const agent of dataset.longAgents) {
      const profile = args["profile-all"] || (args.profile && cycle === 1);
      const open = await openAgent({ page, cdp, agent, mapper, profile });
      opens.push(open);
      log(
        `cycle ${cycle} ${agent.marker}: ${open.timeToContentMs} ms, ${open.commits} commits, ` +
          `${open.longTaskCount} long tasks (max ${open.longTaskMaxMs} ms), shift ${open.lastMessageShiftPx}px`,
      );
      await goBack(page);
      await delay(1_000);
    }
    const heapMb = await heapAfterGc(cdp);
    await delay(1_000);
    const renderer = rendererMemory(chrome.child.pid);
    result.cycles.push({ cycle, opens, heapMb, renderer });
    log(
      `cycle ${cycle} done: heap ${heapMb.toFixed(1)} MB, renderer footprint ` +
        `${renderer?.footprintMb?.toFixed(0)} MB, rss ${renderer?.rssMb.toFixed(0)} MB`,
    );
  }
  // B13: back to the first agent after the cycles.
  const first = await openAgent({
    page,
    cdp,
    agent: dataset.longAgents[0],
    mapper,
    profile: false,
  });
  result.returnToFirst = {
    ...first,
    heapMb: await heapAfterGc(cdp),
    renderer: rendererMemory(chrome.child.pid),
  };
  await goBack(page);
  await delay(1_000);
}

async function streamWhileOpen({ page, agent, liveMarker, liveRows, cliEnvironment }) {
  await showAgent(page, agent);
  await page.getByText(agent.marker, { exact: false }).first().waitFor({ timeout: 60_000 });
  await page.evaluate(() => {
    window.__rxbench.commits = 0;
    window.__rxbench.longTasks = [];
  });
  const startedAt = Date.now();
  execFileSync(
    path.join(repoRoot, "packages/cli/bin/jagentdesk"),
    ["send", agent.agentId, `${liveMarker}: emit ${liveRows} mixed agent stream updates`],
    { env: cliEnvironment, timeout: 600_000, maxBuffer: 64 * 1024 * 1024 },
  );
  await page.getByText(liveMarker, { exact: false }).first().waitFor({ timeout: 120_000 });
  await delay(3_000);
  const counters = await page.evaluate(() => ({
    commits: window.__rxbench.commits,
    longTasks: window.__rxbench.longTasks,
  }));
  await goBack(page);
  await delay(1_000);
  return {
    marker: liveMarker,
    streamMs: Date.now() - startedAt,
    commits: counters.commits,
    longTaskCount: counters.longTasks.length,
    longTaskMaxMs: Math.round(Math.max(0, ...counters.longTasks.map((task) => task.duration))),
  };
}

/**
 * Live phase: each agent streams `--live-rows` more rows while it is open, as agents do over a
 * long day with the app open. Streamed rows land in the resident timeline, not in a fetched page.
 */
async function runLivePhase({ page, cdp, mapper, chrome, dataset, result, cliEnvironment }) {
  const liveRows = Number(args["live-rows"]);
  const opens = [];
  const liveRound = Number(dataset.liveRounds ?? 0) + 1;
  for (const [index, agent] of dataset.longAgents.entries()) {
    const liveMarker = `LIVE-${liveRound}-${String(index).padStart(2, "0")}-END`;
    opens.push(await streamWhileOpen({ page, agent, liveMarker, liveRows, cliEnvironment }));
    agent.marker = liveMarker;
    log(
      `live ${liveMarker}: ${opens.at(-1).streamMs} ms, max long task ${opens.at(-1).longTaskMaxMs} ms`,
    );
  }
  dataset.liveRounds = liveRound;
  writeFileSync(path.join(args.data, "dataset.json"), `${JSON.stringify(dataset, null, 2)}\n`);
  result.live = {
    rowsPerAgent: liveRows,
    opens,
    heapMb: await heapAfterGc(cdp),
    renderer: rendererMemory(chrome.child.pid),
  };
  log(
    `live done: heap ${result.live.heapMb.toFixed(1)} MB, footprint ${result.live.renderer?.footprintMb?.toFixed(0)} MB`,
  );
  const reopened = [];
  for (const agent of dataset.longAgents) {
    reopened.push(await openAgent({ page, cdp, agent, mapper, profile: args.profile }));
    log(
      `after live ${agent.marker}: ${reopened.at(-1).timeToContentMs} ms, max long task ${reopened.at(-1).longTaskMaxMs} ms`,
    );
    await goBack(page);
    await delay(1_000);
  }
  result.afterLive = {
    opens: reopened,
    heapMb: await heapAfterGc(cdp),
    renderer: rendererMemory(chrome.child.pid),
  };
  log(
    `after-live cycle: heap ${result.afterLive.heapMb.toFixed(1)} MB, footprint ${result.afterLive.renderer?.footprintMb?.toFixed(0)} MB`,
  );
}

/**
 * Brief item 4: scroll a long chat up with the mouse wheel (the chat stops following output only on
 * user input such as a wheel, so setting scrollTop would not count), open another chat, come back,
 * and compare the distance from the bottom of the chat's scroller before and after.
 */
async function checkScrollReturn({ page, dataset }) {
  const agent = dataset.longAgents.at(-1);
  const scroller = () =>
    page
      .getByText(agent.marker, { exact: false })
      .first()
      .evaluate((marker) => {
        let node = marker.parentElement;
        while (node) {
          const style = getComputedStyle(node);
          if (/(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 10)
            break;
          node = node.parentElement;
        }
        if (!node) return null;
        const rect = node.getBoundingClientRect();
        return {
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
          fromBottom: Math.round(node.scrollHeight - node.scrollTop - node.clientHeight),
        };
      });
  await showAgent(page, agent);
  await page.getByText(agent.marker, { exact: false }).first().waitFor({ timeout: 60_000 });
  await delay(1_000);
  const box = await scroller();
  if (!box) return { agent: agent.marker, error: "no scroller" };
  // Synthetic input inside the headless page; nothing reaches the host's pointer.
  await page.mouse.move(box.x, box.y);
  for (let step = 0; step < 5; step += 1) {
    await page.mouse.wheel(0, -300);
    await delay(100);
  }
  await delay(1_000);
  const before = (await scroller())?.fromBottom ?? null;
  await goBack(page);
  await delay(1_000);
  await showAgent(page, agent);
  await delay(1_500);
  const after = (await scroller())?.fromBottom ?? null;
  log(`scroll return: ${before} px from the bottom before, ${after} px after`);
  return { agent: agent.marker, distanceFromBottomBefore: before, distanceFromBottomAfter: after };
}

// 1×1 PNG pasted into the composer.
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const isInDocument = (page, text) =>
  page.evaluate((needle) => document.body.textContent.includes(needle), text);

/** Desktop panes keep eight tabs mounted: opening the nine other long agents unmounts `keep`. */
async function unmountByOpeningOthers(page, dataset, keep) {
  for (const agent of dataset.longAgents.filter((candidate) => candidate !== keep)) {
    await showAgent(page, agent);
    await page.getByText(agent.marker, { exact: false }).first().waitFor({ timeout: 60_000 });
    await delay(300);
  }
}

async function wheelUp(page, box) {
  await page.mouse.move(box.x, box.y);
  for (let step = 0; step < 5; step += 1) {
    await page.mouse.wheel(0, -300);
    await delay(100);
  }
}

const scrollerOf = (page, marker) =>
  page
    .getByText(marker, { exact: false })
    .first()
    .evaluate((element) => {
      let node = element.parentElement;
      while (node) {
        const style = getComputedStyle(node);
        if (/(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 10)
          break;
        node = node.parentElement;
      }
      if (!node) return null;
      const rect = node.getBoundingClientRect();
      return {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
        fromBottom: Math.round(node.scrollHeight - node.scrollTop - node.clientHeight),
      };
    });

/** Review item 1: a chat scrolled up, unmounted while hidden, comes back to its reading row. */
async function checkScrollAfterUnmount({ page, dataset }) {
  const agent = dataset.longAgents[1];
  await showAgent(page, agent);
  await page.getByText(agent.marker, { exact: false }).first().waitFor({ timeout: 60_000 });
  await delay(1_000);
  const box = await scrollerOf(page, agent.marker);
  if (!box) return { error: "no scroller" };
  await wheelUp(page, box);
  await delay(1_000);
  const before = (await scrollerOf(page, agent.marker))?.fromBottom ?? null;
  await unmountByOpeningOthers(page, dataset, agent);
  const unmounted = !(await isInDocument(page, agent.marker));
  await showAgent(page, agent);
  await page.getByText(agent.marker, { exact: false }).first().waitFor({ timeout: 60_000 });
  await delay(3_000);
  const after = (await scrollerOf(page, agent.marker))?.fromBottom ?? null;
  log(
    `scroll after unmount (${unmounted ? "unmounted" : "STILL MOUNTED"}): ${before} px -> ${after} px`,
  );
  return { unmounted, distanceFromBottomBefore: before, distanceFromBottomAfter: after };
}

/**
 * Review item 2: unsent text, a pasted image and a queued message survive the chat's tab being
 * unmounted and shown again. The agent runs a held tool call so the message waits in the queue.
 */
async function checkComposerAfterUnmount({ page, dataset, cliEnvironment }) {
  const agent = dataset.longAgents[0];
  const cli = (prompt, behavior) =>
    execFileSync(
      path.join(repoRoot, "packages/cli/bin/jagentdesk"),
      ["send", agent.agentId, prompt, "--behavior", behavior, "--no-wait"],
      { env: cliEnvironment, timeout: 120_000 },
    );
  cli("hold a running shell tool call for 180000ms", "interrupt");
  await delay(2_000);
  cli("RXQUEUED waiting message", "queue");
  await showAgent(page, agent);
  const draft = "RXDRAFT unsent text";
  const textarea = page.locator("textarea:visible").first();
  await textarea.waitFor({ timeout: 60_000 });
  await textarea.click();
  await page.keyboard.type(draft);
  await textarea.evaluate((element, base64) => {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], "rx.png", { type: "image/png" }));
    element.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }),
    );
  }, PNG_BASE64);
  await delay(2_000);
  const state = async () => ({
    text: await page
      .locator("textarea:visible")
      .first()
      .inputValue()
      .catch(() => null),
    images: await page.locator('[data-testid="composer-image-attachment-pill"]:visible').count(),
    queued: await page
      .getByText("RXQUEUED waiting message")
      .first()
      .isVisible()
      .catch(() => false),
  });
  const before = await state();
  await unmountByOpeningOthers(page, dataset, agent);
  const unmounted = !(await page.evaluate(
    (needle) => [...document.querySelectorAll("textarea")].some((t) => t.value.includes(needle)),
    "RXDRAFT",
  ));
  await showAgent(page, agent);
  await delay(4_000);
  const after = await state();
  log(
    `composer after unmount (${unmounted ? "unmounted" : "STILL MOUNTED"}): before ${JSON.stringify(before)}, after ${JSON.stringify(after)}`,
  );
  return { unmounted, before, after };
}

/**
 * Review point 10: the first open of a long agent while it streams. Every stream flush is a store
 * update while the chat renders its first page. Content is the first streamed step on screen: the
 * short agent the run goes back to has none, and hidden panes do not count as visible.
 */
async function runStreamingOpens({ page, cdp, dataset, result, cliEnvironment }) {
  const perSetting = Number(args["stream-open"]);
  const agents = dataset.longAgents.slice(1, 1 + perSetting * 2);
  const opens = [];
  for (const [index, agent] of agents.entries()) {
    const throttle = index < perSetting ? 1 : 4;
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: throttle });
    execFileSync(
      path.join(repoRoot, "packages/cli/bin/jagentdesk"),
      [
        "send",
        agent.agentId,
        `STREAM-OPEN-${index}: emit 3000 mixed agent stream updates`,
        "--no-wait",
      ],
      { env: cliEnvironment, timeout: 120_000 },
    );
    await delay(1_000);
    await page.evaluate(() => {
      window.__rxbench.commits = 0;
      window.__rxbench.longTasks = [];
    });
    const startedAt = Date.now();
    await showAgent(page, agent);
    await page
      .getByText(/Step \d+: review the module/)
      .filter({ visible: true })
      .first()
      .waitFor({ timeout: 120_000 });
    const timeToContentMs = Date.now() - startedAt;
    await delay(1_500);
    const longTasks = await page.evaluate(() => window.__rxbench.longTasks);
    opens.push({
      marker: agent.marker,
      cpuThrottle: throttle,
      timeToContentMs,
      longTaskCount: longTasks.length,
      longTaskMaxMs: Math.round(Math.max(0, ...longTasks.map((task) => task.duration))),
    });
    log(
      `streaming open x${throttle} ${agent.marker}: ${timeToContentMs} ms, max long task ${opens.at(-1).longTaskMaxMs} ms`,
    );
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    await goBack(page);
    await delay(8_000);
  }
  result.streamingOpens = opens;
}

async function measure({ chrome, env, listen, webOrigin, dataset }) {
  const errors = [];
  const { page, cdp, usableMs } = await openApp({ chrome, listen, webOrigin, dataset, errors });
  const mapper = await createSourceMapper(args.web);
  await delay(5_000);
  const result = {
    label: args.label ?? null,
    web: args.web,
    startedAt: new Date().toISOString(),
    loadAverage: os.loadavg(),
    agents: dataset.longAgents.length,
    rowsPerAgent: Number(args.rows),
    usableMs,
    baseline: { heapMb: await heapAfterGc(cdp), renderer: rendererMemory(chrome.child.pid) },
    cycles: [],
  };
  log(`usable after ${usableMs} ms, heap ${result.baseline.heapMb.toFixed(1)} MB`);
  const streamingOpens = Number(args["stream-open"]) > 0;
  if (streamingOpens) {
    const cliEnvironment = { ...env, JAGENTDESK_HOST: listen };
    await runStreamingOpens({ page, cdp, dataset, result, cliEnvironment });
  } else if (!args["scroll-only"]) {
    await runCycles({ page, cdp, mapper, chrome, dataset, result });
  }
  if (Number(args["live-rows"]) > 0 && !args["scroll-only"] && !streamingOpens) {
    const cliEnvironment = { ...env, JAGENTDESK_HOST: listen };
    await runLivePhase({ page, cdp, mapper, chrome, dataset, result, cliEnvironment });
  }
  try {
    result.scrollReturn = await checkScrollReturn({ page, dataset });
  } catch (error) {
    result.scrollReturn = { error: String(error) };
  }
  if (args["unmount-checks"]) {
    const cliEnvironment = { ...env, JAGENTDESK_HOST: listen };
    for (const [key, check] of [
      ["scrollAfterUnmount", () => checkScrollAfterUnmount({ page, dataset })],
      ["composerAfterUnmount", () => checkComposerAfterUnmount({ page, dataset, cliEnvironment })],
    ]) {
      try {
        result[key] = await check();
      } catch (error) {
        result[key] = { error: String(error).slice(0, 500) };
      }
    }
  }
  result.loadAverageEnd = os.loadavg();
  result.pageErrors = errors.slice(0, 20);
  if (args.snapshot) {
    assertAbsolute("snapshot", args.snapshot);
    log("heap snapshot");
    await takeHeapSnapshot(cdp, args.snapshot);
    result.snapshot = args.snapshot;
  }
  writeFileSync(args.out, `${JSON.stringify(result, null, 2)}\n`);
  log(`wrote ${args.out}`);
}

async function main() {
  for (const [label, value] of [
    ["web", args.web],
    ["data", args.data],
    ["out", args.out],
  ]) {
    assertAbsolute(label, value);
  }
  if (!existsSync(path.join(args.web, "index.html"))) {
    throw new Error(`No web export at ${args.web}`);
  }
  const home = path.join(args.data, "home");
  const runDir = path.join(args.data, "run");
  for (const dir of [home, path.join(runDir, "xdg-state"), path.join(runDir, "opencode-config")]) {
    mkdirSync(dir, { recursive: true });
  }
  mkdirSync(path.dirname(args.out), { recursive: true });

  const { server: webServer, port: webPort } = await serveExport(args.web);
  const webOrigin = `http://127.0.0.1:${webPort}`;
  const port = await freePort();
  const listen = `127.0.0.1:${port}`;
  writeDaemonConfig(home, listen);
  const env = daemonEnv({ home, listen, runDir, webOrigin });
  const profileDir = mkdtempSync(path.join(os.tmpdir(), "rxbench-chromium-"));
  let chrome = null;
  try {
    log(`daemon ${listen}, web ${webOrigin}, data ${args.data}`);
    await startDaemon(env, port);
    const dataset = await prepareDataset({ env, listen });
    for (const [index, agent] of dataset.longAgents.entries()) {
      agent.title = `${LONG_AGENT_SET_TITLE} ${String(index).padStart(2, "0")}`;
    }
    if (args["seed-only"]) return;
    chrome = await launchChromium(profileDir);
    await measure({ chrome, env, listen, webOrigin, dataset });
  } catch (error) {
    const page = chrome?.browser.contexts()[0]?.pages()[0];
    if (page) {
      await page.screenshot({ path: `${args.out}.failure.png` }).catch(() => undefined);
      const text = await page.evaluate(() => document.body.innerText).catch(() => "");
      log(`page at ${page.url()}: ${text.replace(/\s+/g, " ").slice(0, 1200)}`);
    }
    throw error;
  } finally {
    if (chrome) {
      await chrome.browser.close().catch(() => undefined);
      chrome.child.kill("SIGTERM");
    }
    await stopDaemon(port).catch((error) => log(`stop daemon: ${error.message}`));
    webServer.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
  if (args.snapshot) {
    const analysis = analyzeHeapSnapshot(args.snapshot, { top: 40 });
    writeFileSync(`${args.snapshot}.json`, `${JSON.stringify(analysis, null, 2)}\n`);
    log(`snapshot analysis ${args.snapshot}.json`);
  }
}

await main();
