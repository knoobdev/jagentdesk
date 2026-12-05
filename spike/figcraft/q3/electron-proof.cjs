// Q3 spike: is the FigCraft editor frame crossOriginIsolated inside the JAgentDesk Electron
// window, and what else breaks? Mirrors packages/desktop/src/main.ts: the privileged
// `jagentdesk` scheme (registerSchemesAsPrivileged ~1175), protocol.handle (~1643) and the main
// window's webPreferences (~1298). Headless: show:false, accessory activation policy.
//
//   electron electron-proof.cjs --user-data-dir=<abs> --q3-mode=headers|switch|dip-flag
"use strict";
const path = require("node:path");
const { app, BrowserWindow, protocol } = require("electron");
const { CONFIGS, topHtml, editorHtml, startXoServer } = require("./fixtures.cjs");

const APP_SCHEME = "jagentdesk";
const arg = (name) =>
  process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;
const mode = arg("q3-mode") ?? "headers";
const userData = arg("user-data-dir");
if (!userData || !path.isAbsolute(userData)) throw new Error("--user-data-dir=<abs> required");
app.setPath("userData", userData);
app.setPath("sessionData", userData);

if (mode === "switch") {
  // The pre-COOP/COEP escape hatch some Electron apps still use.
  app.commandLine.appendSwitch("enable-features", "SharedArrayBuffer");
}
const extraFeatures = arg("q3-features");
for (const sw of (arg("q3-switches") ?? "").split(",").filter(Boolean))
  app.commandLine.appendSwitch(sw);
if (extraFeatures) app.commandLine.appendSwitch("enable-features", extraFeatures);

// Same registration as main.ts (default), or with extra privileges (--q3-priv=extra).
const privileges =
  arg("q3-priv") === "extra"
    ? {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        allowServiceWorkers: true,
        stream: true,
        codeCache: true,
      }
    : { standard: true, secure: true, supportFetchAPI: true };
protocol.registerSchemesAsPrivileged([{ scheme: APP_SCHEME, privileges }]);
// --q3-serve=http loads the same documents from http://localhost:<port> instead of the scheme.
const serveHttp = arg("q3-serve") === "http";

const only = arg("q3-only");
const configsFor = only
  ? only.split(",")
  : mode === "headers"
    ? ["none", "cl", "rc", "dip"]
    : ["none"];

async function main() {
  if (process.platform === "darwin") app.setActivationPolicy("accessory");
  await app.whenReady();
  const { server, port } = await startXoServer();
  const xo = `http://127.0.0.1:${port}`;

  // Route → document; the response headers are what we vary.
  const respond = (pathname, search = "") => {
    const [, config, file] = pathname.split("/");
    const cfg = CONFIGS[config];
    if (!cfg) return { status: 404, headers: {}, body: "Not found" };
    if (file === "editor.html") {
      return {
        status: 200,
        headers: {
          "Content-Type": "text/html",
          ...(search.includes("iso=1") ? CONFIGS.cl.top : (cfg.editor ?? {})),
        },
        body: editorHtml(),
      };
    }
    return {
      status: 200,
      headers: {
        "Content-Type": "text/html",
        "Cache-Control": "no-store, must-revalidate",
        ...cfg.top,
      },
      body: topHtml(config, xo),
    };
  };
  // Shape of main.ts's protocol.handle.
  protocol.handle(APP_SCHEME, async (request) => {
    const u = new URL(request.url);
    const r = respond(u.pathname, u.search);
    return new Response(r.body, { status: r.status, headers: r.headers });
  });
  let base = `${APP_SCHEME}://app`;
  let appServer = null;
  if (serveHttp) {
    appServer = require("node:http").createServer((req, res) => {
      const u = new URL(req.url, "http://x");
      const r = respond(u.pathname, u.search);
      res.writeHead(r.status, r.headers);
      res.end(r.body);
    });
    await new Promise((res) => appServer.listen(0, "127.0.0.1", res));
    base = `http://localhost:${appServer.address().port}`;
  }

  const results = [];
  for (const config of configsFor) {
    const win = new BrowserWindow({
      show: false,
      width: 800,
      height: 600,
      // main.ts: contextIsolation true, nodeIntegration false, webviewTag true (+ a preload).
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: arg("q3-webview") !== "off",
        ...(arg("q3-sandbox") === "on" ? { sandbox: true } : {}),
        ...(arg("q3-offscreen") === "on" ? { offscreen: true } : {}),
        // Scoped variant: the feature only on this window's renderer.
        ...(mode === "scoped"
          ? { additionalArguments: ["--enable-features=SharedArrayBuffer"] }
          : {}),
      },
    });
    win.webContents.setWindowOpenHandler(() => ({
      action: "allow",
      overrideBrowserWindowOptions: { show: false },
    }));
    let r;
    try {
      if (arg("q3-prenav") === "on") await win.loadURL(`${base}/none/`);
      await win.loadURL(`${base}/${config}/`);
      r = await win.webContents.executeJavaScript("window.__result", true);
      // CDP's view of the main frame: crossOriginIsolatedContextType / gatedAPIFeatures.
      try {
        win.webContents.debugger.attach("1.3");
        const { frameTree } = await win.webContents.debugger.sendCommand("Page.getFrameTree");
        const f = frameTree.frame;
        r.cdp = {
          crossOriginIsolatedContextType: f.crossOriginIsolatedContextType,
          gatedAPIFeatures: f.gatedAPIFeatures,
          secureContextType: f.secureContextType,
        };
        win.webContents.debugger.detach();
        if (arg("q3-ps") === "on") {
          const pid = win.webContents.getOSProcessId();
          const args = require("node:child_process")
            .execFileSync("ps", ["-o", "args=", "-p", String(pid)])
            .toString();
          r.rendererFlags = args
            .split(" ")
            .filter((a) =>
              /features|isolation|site-per|process-per|single-process|renderer-process-limit/.test(
                a,
              ),
            );
        }
      } catch (error) {
        r.cdp = `error ${error.message}`;
      }
    } catch (error) {
      r = { mode: config, loadError: String(error.message ?? error) };
    }
    const row = {
      electron: process.versions.electron,
      base: base.replace(/:\d+$/, ":<port>"),
      priv: arg("q3-priv") ?? "main.ts",
      features: extraFeatures,
      switch: mode === "switch" ? "global" : mode === "scoped" ? "additionalArguments" : false,
      webviewTag: arg("q3-webview") !== "off",
      sandbox: arg("q3-sandbox") ?? "default",
      ...r,
    };
    console.log(`Q3RESULT ${JSON.stringify(row)}`);
    results.push(row);
    for (const w of BrowserWindow.getAllWindows()) w.destroy();
  }
  server.close();
  appServer?.close();
  app.quit();
}

main().catch((error) => {
  console.error("Q3ERROR", error);
  app.exit(1);
});
setTimeout(() => {
  console.error("Q3ERROR global timeout");
  app.exit(2);
}, 90_000).unref();
