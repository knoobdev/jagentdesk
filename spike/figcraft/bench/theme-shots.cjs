// The editor in every JAgentDesk theme, switched live (fcwasm, ADR-0088 §3): one page session, a
// design open, `figcraftSetTheme` called per theme as the app does on a theme change, a screenshot
// each, then FigCraft's own theme again (null). Headless; page-local input only.
// usage: node theme-shots.cjs <buildDir> <doc.figcraft> <themes.json> <outDir>
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const [buildDirArg, docPath, themesPath, outDir] = process.argv.slice(2);
const buildDir = path.resolve(buildDirArg);
const themes = JSON.parse(fs.readFileSync(themesPath, "utf8"));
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

(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({
    headless: true,
    args: ["--use-angle=metal", "--enable-gpu"],
  });
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await p.goto(`http://127.0.0.1:${server.address().port}/?control`);
  await p.waitForFunction(() => window.__ready === true, null, { timeout: 120_000 });
  await p.evaluate(async () => {
    const bytes = new Uint8Array(await (await fetch("/doc.figcraft")).arrayBuffer());
    document
      .getElementById("figcraft_canvas")
      .dispatchEvent(
        new CustomEvent("figcraft:open", { detail: { name: "themes.figcraft", bytes } }),
      );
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
    { timeout: 300_000, polling: 500 },
  );
  await p.waitForTimeout(3000);
  const results = {};
  for (const [name, theme] of [...Object.entries(themes), ["figcraft-default", null]]) {
    const skipped = await p.evaluate(
      (json) => window.wasmBindings.figcraftSetTheme(json),
      JSON.stringify(theme),
    );
    await p.waitForTimeout(600);
    await p.screenshot({ path: path.join(outDir, `theme-${name}.png`) });
    results[name] = JSON.parse(skipped);
  }
  console.log(JSON.stringify({ skipped: results }));
  await browser.close();
  server.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
