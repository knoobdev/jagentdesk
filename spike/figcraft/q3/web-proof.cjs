// Q3 spike, daemon-served web app case: a static server with the header sets from fixtures.cjs,
// loaded in the repo's Playwright headless Chromium. `lan.test` is mapped to 127.0.0.1 with
// --host-resolver-rules so it acts as a plain-http LAN origin (not a secure context) without
// binding anything outside loopback.
//
//   node web-proof.cjs
"use strict";
const http = require("node:http");
const { chromium } = require("playwright");
const { CONFIGS, topHtml, editorHtml, startXoServer } = require("./fixtures.cjs");

async function main() {
  const { server: xoServer, port: xoPort } = await startXoServer();
  const xo = `http://127.0.0.1:${xoPort}`;
  const app = http.createServer((req, res) => {
    const [, config, file] = new URL(req.url, "http://x").pathname.split("/");
    const cfg = CONFIGS[config];
    if (!cfg) {
      res.writeHead(404);
      return res.end();
    }
    if (file === "editor.html") {
      res.writeHead(200, { "Content-Type": "text/html", ...(cfg.editor ?? {}) });
      return res.end(editorHtml());
    }
    res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store", ...cfg.top });
    return res.end(topHtml(config, xo));
  });
  await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve));
  const port = app.address().port;

  const browser = await chromium.launch({
    headless: true,
    args: ["--host-resolver-rules=MAP lan.test 127.0.0.1"],
  });
  console.log(`Q3INFO chromium ${browser.version()}`);
  const cases = [
    ...["none", "cl", "rc", "dip"].map((c) => [c, `http://localhost:${port}/${c}/`]),
    ["cl@lan", `http://lan.test:${port}/cl/`],
    ["dip@lan", `http://lan.test:${port}/dip/`],
  ];
  for (const [label, url] of cases) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(url);
    const r = await page.evaluate(() => window.__result);
    console.log(`Q3RESULT ${JSON.stringify({ case: label, ...r })}`);
    await context.close();
  }
  await browser.close();
  app.close();
  xoServer.close();
}

main().catch((error) => {
  console.error("Q3ERROR", error);
  process.exit(1);
});
