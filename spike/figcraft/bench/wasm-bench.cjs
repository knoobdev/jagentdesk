// FigCraft wasm editor bench (fcwasm, ADR-0088 §3): official single-thread vs JAgentDesk builds.
// Headless Chromium, page-local CDP input only (the host mouse never moves).
//
// usage: node wasm-bench.cjs <buildDir> <doc.figcraft> <label> [threads=auto|0] [seconds=6]
//   <buildDir>: a wasm-bindgen output (figcraft-web.js + _bg.wasm, or Trunk's hashed names).
//   threads: auto = the app loader's choice (editor-wasm.ts threadCounts); N = N band threads; 0 = no pool.
// env: BENCH_VIEW=fit|zoomed (default fit), BENCH_DPR (1), BENCH_OUT (shots dir), BENCH_GL.
//
// Metrics:
// - frame intervals from the page's own rAF clock (blocked frames show), p50/p95/fps
// - cores = Δ CPU seconds of the whole Chromium process tree / wall time
// - open = from `figcraft:open` until `document.inspect` answers (page command API), and until
//   the first sharp image (the view stops changing)
// - time-to-sharp after a zoom: from the last wheel event until the last refined image arrives
//   (FigCraft's own `ui.inspect` canvas state; renders off the page thread leave no long tasks).
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium } = require("playwright");

const [buildDirArg, docPath, label, threadsArg = "auto", secondsArg] = process.argv.slice(2);
const buildDir = path.resolve(buildDirArg);
const seconds = Number(secondsArg ?? 6);
const view = process.env.BENCH_VIEW ?? "fit";
const dpr = Number(process.env.BENCH_DPR ?? 1);
const shots = process.env.BENCH_OUT ?? "/Users/ngocchanh/.jad-plat/reports/fcwasm-shots";
const STABLE_MS = 500;
const MIME = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm" };

const glue = fs.readdirSync(buildDir).find((f) => /^figcraft-web.*\.js$/.test(f));
const wasm = fs.readdirSync(buildDir).find((f) => /^figcraft-web.*_bg\.wasm$/.test(f));
if (!glue || !wasm) throw new Error(`${buildDir}: no figcraft-web glue/wasm`);

// The app's thread choice (plugins/figcraft/client/editor-wasm.ts threadCounts).
function threadCounts(cores) {
  if (cores < 2) return null;
  const bands = Math.max(2, Math.min(4, Math.floor(cores / 3)));
  return { pool: bands + 2, bands };
}

function page(threads) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#f5f5f5}
#figcraft_canvas{position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none}
</style></head><body>
<canvas id="figcraft_canvas" data-host="page"></canvas>
<script type="module">
const canvas = document.getElementById("figcraft_canvas");
canvas.addEventListener("figcraft:ready", () => { window.__figcraftReady = true; });
import init, * as bindings from "./${glue}";
window.__wasm = await init({ module_or_path: "./${wasm}" });
window.wasmBindings = bindings;
const asked = ${JSON.stringify(threads)};
const counts = asked === "auto"
  ? (${threadCounts.toString()})(navigator.hardwareConcurrency)
  : Number(asked) > 0 ? { pool: Number(asked) + 2, bands: Number(asked) } : null;
window.__figcraftThreads = 0;
if (counts && bindings.initThreadPool) {
  await bindings.initThreadPool(counts.pool);
  bindings.figcraftThreadsReady(counts.bands);
  window.__figcraftThreads = counts.bands;
}
window.__figcraftLoaded = true;
</script></body></html>`;
}

function serve(threads) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const headers = {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Cache-Control": "no-store",
    };
    if (url.pathname === "/") {
      res.writeHead(200, { ...headers, "Content-Type": "text/html" }).end(page(threads));
      return;
    }
    const file =
      url.pathname === "/doc.figcraft"
        ? docPath
        : path.join(buildDir, decodeURIComponent(url.pathname));
    if (file !== docPath && !file.startsWith(buildDir + path.sep)) {
      res.writeHead(403).end();
      return;
    }
    fs.readFile(file, (err, data) => {
      if (err) {
        res.writeHead(404).end();
        return;
      }
      const type = MIME[path.extname(file)] ?? "application/octet-stream";
      res.writeHead(200, { ...headers, "Content-Type": type }).end(data);
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

// Total CPU seconds of a process tree (macOS `ps` cputime).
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
      if (!tree.has(k)) {
        tree.add(k);
        stack.push(k);
      }
    }
  }
  let total = 0;
  for (const [pid, , time] of rows) {
    if (tree.has(pid))
      total += time
        .split(":")
        .map(Number)
        .reduce((acc, v) => acc * 60 + v, 0);
  }
  return total;
}

function stats(xs) {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0;
  return {
    frames: s.length,
    p50Ms: +q(0.5).toFixed(1),
    p95Ms: +q(0.95).toFixed(1),
    maxMs: +q(1).toFixed(1),
  };
}

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? null;

(async () => {
  const server = await serve(threadsArg);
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
  const ctx = await browser.newContext({
    viewport: { width: 1600, height: 1000 },
    deviceScaleFactor: dpr,
  });
  const p = await ctx.newPage();
  const logs = [];
  p.on("console", (m) => logs.push(m.text()));
  p.on("pageerror", (e) => logs.push(`pageerror: ${e.message}`));
  p.on("crash", () => logs.push("page crashed"));
  await p.goto(`${base}?control`);
  await p.waitForFunction(() => window.__figcraftLoaded === true, null, { timeout: 180_000 });
  await p.waitForFunction(() => window.__figcraftReady === true, null, { timeout: 60_000 });
  const env = await p.evaluate(() => ({
    coi: self.crossOriginIsolated,
    cores: navigator.hardwareConcurrency,
    threads: window.__figcraftThreads,
  }));
  await p.evaluate(() => {
    window.__frames = [];
    window.__recording = false;
    const tick = (t) => {
      if (window.__recording) window.__frames.push(t);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  // The canvas as FigCraft reports it (`ui.inspect`, page command API): `refineLatencyMs` changes
  // with every refined (not preview) image the canvas shows.
  const canvasState = () =>
    p
      .evaluate(async () => {
        try {
          const s = await window.figcraft.request("ui.inspect", {});
          return { quality: s?.canvas?.quality, refined: s?.canvas?.refineLatencyMs ?? null };
        } catch {
          return null;
        }
      })
      .catch(() => null);
  // ms from `since` until the last refined image that arrived after it (no newer one for
  // STABLE_MS while the canvas shows a refined image), or null at the limit. `before`: the
  // canvas's refineLatencyMs before the input.
  const sharpAfter = async (since, limitMs, before) => {
    let seen = before;
    let arrived = null;
    while (Date.now() - since < limitMs) {
      const state = await canvasState();
      const now = Date.now();
      if (state && state.refined !== null && state.refined !== seen) {
        seen = state.refined;
        arrived = now;
      }
      if (arrived !== null && state?.quality === "refined" && now - arrived >= STABLE_MS) {
        return arrived - since;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return null;
  };
  const refinedNow = async () => (await canvasState())?.refined ?? null;
  const docBytes = fs.statSync(docPath).size;
  const t0 = Date.now();
  await p.evaluate(async () => {
    const bytes = new Uint8Array(await (await fetch("/doc.figcraft")).arrayBuffer());
    document
      .getElementById("figcraft_canvas")
      .dispatchEvent(new CustomEvent("figcraft:open", { detail: { name: "m1.figcraft", bytes } }));
  });
  let pages = 0;
  for (;;) {
    pages = await p
      .evaluate(async () => {
        try {
          const r = await window.figcraft?.request("document.inspect", {
            depth: 0,
            fields: ["name"],
          });
          return r?.pages?.length ?? 0;
        } catch {
          return 0;
        }
      })
      .catch(() => 0);
    if (pages > 0 || Date.now() - t0 > 600_000) break;
    await p.waitForTimeout(100);
  }
  const openDocMs = Date.now() - t0;
  // The wasm heap after the open (wasm32 stops at 4 GiB).
  const heapBytes = await p.evaluate(() => window.__wasm?.memory?.buffer?.byteLength ?? null);
  const openSharpMs = await sharpAfter(t0, 600_000, null);
  await p.screenshot({ path: `${shots}/${label}-${view}-open.png` });
  const cx = 800;
  const cy = 520;
  await p.mouse.move(cx, cy);
  const beforeView = await refinedNow();
  if (view === "fit") {
    await p.keyboard.press("Shift+1");
  } else {
    for (let i = 0; i < 6; i++) {
      await p.keyboard.down("Control");
      await p.mouse.wheel(0, -120);
      await p.keyboard.up("Control");
      await p.waitForTimeout(50);
    }
  }
  await sharpAfter(Date.now(), 120_000, beforeView);
  const scenario = async (name, drive) => {
    await p.evaluate(() => {
      window.__frames = [];
      window.__recording = true;
    });
    const before = await refinedNow();
    const c0 = cpuSeconds(rootPid);
    const w0 = Date.now();
    let events = 0;
    while (Date.now() - w0 < seconds * 1000) events += await drive(Date.now() - w0);
    const wall = (Date.now() - w0) / 1000;
    const c1 = cpuSeconds(rootPid);
    const frames = await p.evaluate(() => {
      window.__recording = false;
      return window.__frames;
    });
    const deltas = frames.slice(1).map((t, i) => t - frames[i]);
    const sharpMs = await sharpAfter(Date.now(), 60_000, before);
    return {
      name,
      ...stats(deltas),
      fps: +(frames.length / wall).toFixed(1),
      inputEvents: events,
      cores: +((c1 - c0) / wall).toFixed(2),
      sharpAfterMs: sharpMs,
    };
  };
  const pan = await scenario("pan", async (ms) => {
    await p.keyboard.down("Space");
    await p.mouse.down();
    for (let i = 0; i < 24; i++) {
      const a = (ms / 1000 + i / 24) * Math.PI * 2;
      await p.mouse.move(cx + Math.cos(a) * 400, cy + Math.sin(a) * 250);
    }
    await p.mouse.up();
    await p.keyboard.up("Space");
    return 24;
  });
  // Zoom: two wheel steps in, two out, so the zoom stays around the view however many events a
  // build gets through (a build that handles more must not drift to another zoom).
  const zoom = await scenario("zoom", async () => {
    await p.keyboard.down("Control");
    for (const dir of [-1, -1, 1, 1]) await p.mouse.wheel(0, dir * 60);
    await p.keyboard.up("Control");
    return 4;
  });
  // Time to sharp after one zoom gesture (4 wheel steps), in and out, 6 times.
  const sharp = [];
  for (let i = 0; i < 6; i++) {
    const before = await refinedNow();
    await p.keyboard.down("Control");
    for (let k = 0; k < 4; k++) await p.mouse.wheel(0, (i % 2 === 0 ? -1 : 1) * 60);
    await p.keyboard.up("Control");
    sharp.push(await sharpAfter(Date.now(), 60_000, before));
  }
  await p.screenshot({ path: `${shots}/${label}-${view}-end.png` });
  console.log(
    JSON.stringify({
      label,
      view,
      dpr,
      doc: { bytes: docBytes, pages },
      env,
      openDocMs,
      openSharpMs,
      heapMiB: heapBytes === null ? null : Math.round(heapBytes / 2 ** 20),
      pan,
      zoom,
      sharpAfterZoomMs: { median: median(sharp.filter((x) => x !== null)), all: sharp },
      load: execFileSync("sysctl", ["-n", "vm.loadavg"], { encoding: "utf8" }).trim(),
      logs: logs.filter((l) => /figcraft|error|panic|thread|crash/i.test(l)).slice(0, 12),
    }),
  );
  await browser.close();
  await browserServer.close();
  server.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
