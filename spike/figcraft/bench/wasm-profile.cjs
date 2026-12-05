// CPU profile of the threaded editor while zooming (fcwasm, ADR-0088): the page thread and every
// pool Worker, top self time by function. Needs a build with the wasm name section
// (CARGO_PROFILE_WEB_RELEASE_STRIP=false).
// usage: node wasm-profile.cjs <buildDir> <doc.figcraft> <bands> [seconds=6]
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const [buildDirArg, docPath, bandsArg, secondsArg] = process.argv.slice(2);
const buildDir = path.resolve(buildDirArg);
const bands = Number(bandsArg);
const seconds = Number(secondsArg ?? 6);
const MIME = { ".js": "text/javascript", ".wasm": "application/wasm" };
const page = `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;width:100%;height:100%;overflow:hidden}
#figcraft_canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
</style></head><body><canvas id="figcraft_canvas" data-host="page"></canvas>
<script type="module">
document.getElementById("figcraft_canvas").addEventListener("figcraft:ready", () => { window.__ready = true; });
import init, * as bindings from "./figcraft-web.js";
await init({ module_or_path: "./figcraft-web_bg.wasm" });
window.wasmBindings = bindings;
await bindings.initThreadPool(${bands + 2});
bindings.figcraftThreadsReady(${bands});
window.__loaded = true;
</script></body></html>`;

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  const headers = {
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Embedder-Policy": "require-corp",
  };
  if (url.pathname === "/")
    return res.writeHead(200, { ...headers, "Content-Type": "text/html" }).end(page);
  const file =
    url.pathname === "/doc.figcraft"
      ? docPath
      : path.join(buildDir, decodeURIComponent(url.pathname));
  if (file !== docPath && !file.startsWith(buildDir + path.sep)) return res.writeHead(403).end();
  fs.readFile(file, (err, data) => {
    if (err) return res.writeHead(404).end();
    res
      .writeHead(200, {
        ...headers,
        "Content-Type": MIME[path.extname(file)] ?? "application/octet-stream",
      })
      .end(data);
  });
});

function selfTimes(profile) {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const dt = new Map();
  for (let i = 0; i < profile.samples.length; i++) {
    const id = profile.samples[i];
    dt.set(id, (dt.get(id) ?? 0) + (profile.timeDeltas[i] ?? 0));
  }
  const byName = new Map();
  let total = 0;
  for (const [id, us] of dt) {
    const f = byId.get(id).callFrame;
    const name = f.functionName || `(${f.url.split("/").pop() || "program"})`;
    byName.set(name, (byName.get(name) ?? 0) + us);
    total += us;
  }
  const idle = (byName.get("(idle)") ?? 0) + (byName.get("(program)") ?? 0);
  const top = [...byName]
    .filter(([n]) => n !== "(idle)")
    .sort((a, b) => b[1] - a[1])
    .slice(0, 18)
    .map(([n, us]) => [
      n.length > 110 ? `${n.slice(0, 110)}…` : n,
      +(us / 1000).toFixed(0),
      +((100 * us) / total).toFixed(1),
    ]);
  return { totalMs: +(total / 1000).toFixed(0), idleMs: +(idle / 1000).toFixed(0), top };
}

(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({
    headless: true,
    args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"],
  });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const p = await ctx.newPage();
  await p.goto(`http://127.0.0.1:${server.address().port}/?control`);
  await p.waitForFunction(() => window.__ready === true && window.__loaded === true, null, {
    timeout: 180_000,
  });
  await p.evaluate(async () => {
    const bytes = new Uint8Array(await (await fetch("/doc.figcraft")).arrayBuffer());
    document
      .getElementById("figcraft_canvas")
      .dispatchEvent(new CustomEvent("figcraft:open", { detail: { name: "m1.figcraft", bytes } }));
  });
  await p.waitForFunction(
    async () => {
      try {
        return (
          ((await window.figcraft.request("document.inspect", { depth: 0 }))?.pages?.length ?? 0) >
          0
        );
      } catch {
        return false;
      }
    },
    null,
    { timeout: 600_000, polling: 500 },
  );
  await p.mouse.move(800, 520);
  await p.keyboard.press("Shift+1");
  await p.waitForTimeout(8000);
  // Workers through the page's session (Playwright opens CDP sessions on pages only): attach
  // non-flat and talk to each with Target.sendMessageToTarget.
  const ps = await ctx.newCDPSession(p);
  const workerSessions = [];
  let nextId = 1;
  const pending = new Map();
  ps.on("Target.attachedToTarget", (e) => {
    if (e.targetInfo.type === "worker") workerSessions.push(e.sessionId);
  });
  ps.on("Target.receivedMessageFromTarget", (e) => {
    const m = JSON.parse(e.message);
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m.result ?? m);
      pending.delete(m.id);
    }
  });
  await ps.send("Target.setAutoAttach", {
    autoAttach: true,
    waitForDebuggerOnStart: false,
    flatten: false,
  });
  await p.waitForTimeout(500);
  const viaWorker = (sessionId) => ({
    send: (method, params = {}) =>
      new Promise((resolve) => {
        const id = nextId++;
        pending.set(id, resolve);
        ps.send("Target.sendMessageToTarget", {
          sessionId,
          message: JSON.stringify({ id, method, params }),
        });
      }),
  });
  const targets = [{ name: "page", session: ps }];
  for (const [i, id] of workerSessions.entries())
    targets.push({ name: `worker${i}`, session: viaWorker(id) });
  for (const t of targets) {
    await t.session.send("Profiler.enable");
    await t.session.send("Profiler.setSamplingInterval", { interval: 500 });
    await t.session.send("Profiler.start");
  }
  const w0 = Date.now();
  while (Date.now() - w0 < seconds * 1000) {
    await p.keyboard.down("Control");
    for (const dir of [-1, -1, 1, 1]) await p.mouse.wheel(0, dir * 60);
    await p.keyboard.up("Control");
  }
  // And the image settling after the last step.
  await p.waitForTimeout(2500);
  const out = {};
  for (const t of targets) {
    const { profile } = await t.session.send("Profiler.stop");
    out[t.name] = selfTimes(profile);
  }
  console.log(JSON.stringify({ bands, workers: targets.length - 1, profiles: out }, null, 1));
  await browser.close();
  server.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
