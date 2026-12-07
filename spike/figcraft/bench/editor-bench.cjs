// FigCraft editor frame-time bench (spike Q2, ADR-0088). Headless Chromium, page-local input only
// (CDP events into the page; the host mouse never moves).
//
// usage: node editor-bench.cjs <webDir> <doc.figcraft> <label> [threads=0] [seconds=6]
// <webDir> holds index.html (a loader that puts the canvas in page-host mode) and the wasm build.
// Served with COOP same-origin + COEP require-corp so the page is crossOriginIsolated.
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium } = require("playwright");

const [webDir, docPath, label, threadsArg, secondsArg] = process.argv.slice(2);
const threads = Number(threadsArg ?? 0);
const seconds = Number(secondsArg ?? 6);
const MIME = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".wasm": "application/wasm",
  ".figcraft": "application/octet-stream",
};

function serve() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const file =
      url.pathname === "/doc.figcraft"
        ? docPath
        : path.join(webDir, url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname));
    if (!file.startsWith(webDir) && file !== docPath) return res.writeHead(403).end();
    fs.readFile(file, (err, data) => {
      if (err) return res.writeHead(404).end();
      res.writeHead(200, {
        "Content-Type": MIME[path.extname(file)] ?? "application/octet-stream",
        "Cross-Origin-Opener-Policy": "same-origin",
        "Cross-Origin-Embedder-Policy": "require-corp",
        "Cross-Origin-Resource-Policy": "same-origin",
        "Cache-Control": "no-store",
      });
      res.end(data);
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

// Total CPU seconds of the browser's process tree (macOS `ps` cputime).
function cpuSeconds(rootPid) {
  const rows = execFileSync("ps", ["-A", "-o", "pid=,ppid=,time="], { encoding: "utf8" })
    .trim()
    .split("\n")
    .map((l) => l.trim().split(/\s+/));
  const kids = new Map();
  for (const [pid, ppid] of rows) kids.set(ppid, [...(kids.get(ppid) ?? []), pid]);
  const tree = new Set([String(rootPid)]);
  const stack = [String(rootPid)];
  while (stack.length) {
    for (const k of kids.get(stack.pop()) ?? []) {
      if (tree.has(k)) continue;
      tree.add(k);
      stack.push(k);
    }
  }
  let total = 0;
  for (const [pid, , time] of rows) {
    if (!tree.has(pid)) continue;
    const parts = time.split(":").map(Number);
    total += parts.reduce((acc, v) => acc * 60 + v, 0);
  }
  return total;
}

const stats = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0;
  const mean = s.reduce((a, b) => a + b, 0) / Math.max(1, s.length);
  return {
    frames: s.length,
    meanMs: +mean.toFixed(2),
    p50Ms: +q(0.5).toFixed(2),
    p95Ms: +q(0.95).toFixed(2),
    p99Ms: +q(0.99).toFixed(2),
    maxMs: +q(1).toFixed(1),
  };
};

(async () => {
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browserServer = await chromium.launchServer({
    headless: true,
    args: [
      ...(process.env.BENCH_GL === "swiftshader"
        ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
        : ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"]),
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
    ],
  });
  const rootPid = browserServer.process().pid;
  const browser = await chromium.connect(browserServer.wsEndpoint());
  const page = await browser.newPage({
    viewport: { width: 1600, height: 1000 },
    deviceScaleFactor: 1,
  });
  const logs = [];
  page.on("console", (m) => logs.push(m.text()));
  page.on("pageerror", (e) => logs.push(`pageerror: ${e.message}`));
  await page.goto(`${base}?webgl&threads=${threads}`);
  try {
    await page.waitForFunction(() => window.__figcraftLoaded === true, null, {
      timeout: Number(process.env.BENCH_LOAD_MS ?? 120_000),
    });
  } catch (e) {
    console.error(logs.slice(0, 30).join("\n"));
    throw e;
  }
  const env = await page.evaluate(() => ({
    coi: self.crossOriginIsolated,
    sab: typeof SharedArrayBuffer,
    cores: navigator.hardwareConcurrency,
    threads: window.__figcraftThreads ?? 0,
  }));
  // Long tasks and our own rAF clock (independent of eframe's on-demand repaints).
  await page.evaluate(() => {
    window.__long = [];
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) window.__long.push({ start: e.startTime, dur: e.duration });
    }).observe({ type: "longtask", buffered: true });
    window.__frames = [];
    window.__recording = false;
    const tick = (t) => {
      if (window.__recording) window.__frames.push(t);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  // Wait for the app's `figcraft:ready`, then open the document through the host bridge.
  await page.waitForFunction(() => window.__figcraftReady === true, null, { timeout: 60_000 });
  const t0 = Date.now();
  await page.evaluate(async () => {
    const bytes = new Uint8Array(await (await fetch("/doc.figcraft")).arrayBuffer());
    document
      .getElementById("figcraft_canvas")
      .dispatchEvent(
        new CustomEvent("figcraft:open", { detail: { name: "large.figcraft", bytes } }),
      );
  });
  // Opened once the main thread has had no long task for 3 s.
  const quiet = async (limitMs) => {
    const start = Date.now();
    for (;;) {
      await page.waitForTimeout(500);
      const last = await page.evaluate(() => {
        const l = window.__long.at(-1);
        return l ? performance.now() - (l.start + l.dur) : Number.POSITIVE_INFINITY;
      });
      if (last > 3000 || Date.now() - start > limitMs) return Date.now() - start;
    }
  };
  await page.waitForTimeout(1000);
  await quiet(180_000);
  const openMs = Date.now() - t0 - 3000;
  await page.screenshot({
    path: `/Users/ngocchanh/.jad-plat/work/bench/shot-${label}-${process.env.BENCH_VIEW ?? "zoomed"}-open.png`,
  });
  const cx = 800;
  const cy = 520;
  await page.mouse.move(cx, cy);
  // Zoom in a few steps so a pan uncovers real content, then let it settle.
  // BENCH_VIEW=fit: the whole page in view (Shift+1), every frame drawn; otherwise zoomed in.
  if (process.env.BENCH_VIEW === "fit") {
    await page.keyboard.press("Shift+1");
  } else {
    for (let i = 0; i < 6; i++) {
      await page.keyboard.down("Control");
      await page.mouse.wheel(0, -120);
      await page.keyboard.up("Control");
      await page.waitForTimeout(50);
    }
  }
  await quiet(60_000);
  const scenario = async (name, drive) => {
    await page.evaluate(() => {
      window.__frames = [];
      window.__recording = true;
    });
    const c0 = rootPid ? cpuSeconds(rootPid) : 0;
    const w0 = Date.now();
    let events = 0;
    while (Date.now() - w0 < seconds * 1000) events += await drive(Date.now() - w0);
    const wall = (Date.now() - w0) / 1000;
    const c1 = rootPid ? cpuSeconds(rootPid) : 0;
    const frames = await page.evaluate(() => {
      window.__recording = false;
      return window.__frames;
    });
    const deltas = frames.slice(1).map((t, i) => t - frames[i]);
    // Settle: from the last input until the main thread has been free of long tasks (the sharp
    // image done) — `quiet` waits for 3 s without one.
    const settleMs = Math.max(0, (await quiet(30_000)) - 3000);
    return {
      name,
      ...stats(deltas),
      settleMs,
      fps: +(frames.length / wall).toFixed(1),
      inputEvents: events,
      cpuCores: +((c1 - c0) / wall).toFixed(2),
    };
  };
  // Pan: hand-tool drags (Space held), circles of 400 px.
  const pan = await scenario("pan-drag", async (ms) => {
    await page.keyboard.down("Space");
    await page.mouse.down();
    let n = 0;
    for (let i = 0; i < 24; i++) {
      const a = (ms / 1000 + i / 24) * Math.PI * 2;
      await page.mouse.move(cx + Math.cos(a) * 400, cy + Math.sin(a) * 250);
      n++;
    }
    await page.mouse.up();
    await page.keyboard.up("Space");
    return n;
  });
  // Zoom: Ctrl+wheel in and out around the cursor.
  const zoom = await scenario("zoom-wheel", async (ms) => {
    await page.keyboard.down("Control");
    const dir = Math.floor(ms / 700) % 2 === 0 ? -1 : 1;
    for (let i = 0; i < 4; i++) await page.mouse.wheel(0, dir * 60);
    await page.keyboard.up("Control");
    return 4;
  });
  await page.screenshot({
    path: `/Users/ngocchanh/.jad-plat/work/bench/shot-${label}-${process.env.BENCH_VIEW ?? "zoomed"}-end.png`,
  });
  const longTasks = await page.evaluate(() => window.__long.length);
  console.log(
    JSON.stringify({
      label,
      view: process.env.BENCH_VIEW ?? "zoomed",
      env,
      openMs,
      pan,
      zoom,
      longTasks,
      logs: logs.filter((l) => /figcraft-web|error|panic|thread/i.test(l)).slice(0, 12),
    }),
  );
  await browser.close();
  await browserServer.close();
  server.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
