// Loaded into the desktop app's main process by the bench's Resources/app shim (bench.mjs).
// It keeps the bench window off the user's way and gives the bench a loopback control port.
//
// - The window never takes focus and cannot be seen or clicked: show() becomes showInactive()
//   of a fully transparent, click-through 1440×900 window; focus/moveTop are no-ops; the app
//   is an accessory app (no Dock icon, never the active app). Chromium still renders it as a
//   visible window (the bench passes --disable-backgrounding-occluded-windows).
// - The daemon supervisor the app spawns gets <PREFIX>_NODE_ENV=development instead of the
//   packaged app's forced "production", so the development `mock` provider is listed. That
//   flag only gates the provider list (provider-registry.ts); everything else about the spawn
//   (binary, runner, env, device key) stays the app's own.
// - GET /webcontents → [{ type, pid, url }]; GET /windows → [{ bounds, visible, focused }];
//   GET /hide and /show hide or reveal every window; GET /visibility → each window's
//   document.visibilityState, read from the main process (no CDP client attached); GET
//   /inspector opens the main process's V8 inspector on loopback for --profile.
//
// The PERFBENCH_* variables are removed from the environment right away so the daemon and the
// agents the app spawns never see them.
"use strict";

const http = require("node:http");

delete process.env.PERFBENCH_GUARD;
const controlPort = Number(process.env.PERFBENCH_CONTROL_PORT);
delete process.env.PERFBENCH_CONTROL_PORT;

const nodeEnvKey = process.env.PERFBENCH_DAEMON_NODE_ENV_KEY;
delete process.env.PERFBENCH_DAEMON_NODE_ENV_KEY;

const childProcess = require("node:child_process");
const { app, BrowserWindow, webContents } = require("electron");

const originalSpawn = childProcess.ChildProcess.prototype.spawn;
childProcess.ChildProcess.prototype.spawn = function benchSpawn(options) {
  const isSupervisor =
    Array.isArray(options?.args) && options.args.some((arg) => /supervisor-entrypoint/.test(arg));
  if (nodeEnvKey && isSupervisor && Array.isArray(options.envPairs)) {
    options.envPairs = options.envPairs.filter((pair) => !pair.startsWith(`${nodeEnvKey}=`));
    options.envPairs.push(`${nodeEnvKey}=development`);
  }
  return originalSpawn.call(this, options);
};

const guardState = { showCalls: 0 };

/** The page's own view of its visibility, read without a CDP client attached. */
function readVisibility(win) {
  return win.webContents
    .executeJavaScript("document.visibilityState")
    .catch((error) => String(error));
}
const proto = BrowserWindow.prototype;
// macOS moves a window placed off screen back into view, so the bench window stays at its
// normal size and place but fully transparent and click-through: nothing to see or hit.
proto.show = function benchShow() {
  guardState.showCalls += 1;
  this.setOpacity(0);
  this.setIgnoreMouseEvents(true);
  const { x, y } = this.getBounds();
  this.setBounds({ x, y, width: 1440, height: 900 });
  this.showInactive();
};
proto.focus = function benchFocus() {};
proto.moveTop = function benchMoveTop() {};
app.focus = function benchAppFocus() {};

app.once("ready", () => {
  if (process.platform === "darwin") {
    app.setActivationPolicy("accessory");
    if (app.dock) app.dock.show = async () => {};
  }
  if (!Number.isInteger(controlPort) || controlPort <= 0) return;
  const server = http.createServer((req, res) => {
    const reply = (body) => {
      res.writeHead(200, { "content-type": "application/json", connection: "close" });
      res.end(JSON.stringify(body));
    };
    if (req.url === "/webcontents") {
      reply(
        webContents.getAllWebContents().map((wc) => ({
          type: wc.getType(),
          pid: wc.getOSProcessId(),
          url: wc.getURL(),
        })),
      );
      return;
    }
    if (req.url === "/windows") {
      reply(
        BrowserWindow.getAllWindows().map((win) => ({
          bounds: win.getBounds(),
          visible: win.isVisible(),
          focused: win.isFocused(),
          opacity: win.getOpacity(),
        })),
      );
      return;
    }
    if (req.url === "/debug") {
      reply({ ...guardState, showPatched: BrowserWindow.prototype.show === proto.show });
      return;
    }
    if (req.url === "/inspector") {
      // Profiling only (--profile): the main process's own V8 inspector, loopback only.
      const inspector = require("node:inspector");
      if (!inspector.url()) inspector.open(0, "127.0.0.1", false);
      reply({ url: inspector.url() });
      return;
    }
    if (req.url === "/visibility") {
      Promise.all(BrowserWindow.getAllWindows().map(readVisibility)).then(reply);
      return;
    }
    if (req.url === "/hide") {
      for (const win of BrowserWindow.getAllWindows()) win.hide();
      reply({ ok: true });
      return;
    }
    if (req.url === "/show") {
      for (const win of BrowserWindow.getAllWindows()) win.show();
      reply({ ok: true });
      return;
    }
    res.writeHead(404);
    res.end();
  });
  server.listen(controlPort, "127.0.0.1");
});
