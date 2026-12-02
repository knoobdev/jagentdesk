// Spec 47.1 / B9: a sleeping agentic tab gives its renderer process back. Real Electron: a parked
// <webview> (the production 1 x 1 surface) on a page that holds memory is put to sleep the way
// the app does it — main's BrowserTabSleepState.prepare (compiled dist), then the window removes
// the element — and woken again. Measures the guest's renderer memory before, the whole app's
// memory before and after, and checks the woken tab keeps its cookies and scroll position.
const http = require("node:http");
const path = require("node:path");
const { app, BrowserWindow, session, webContents: allWebContents } = require("electron");

const PARTITION = "persist:jagentdesk-tab-sleep-harness";
const SCROLL_Y = 1_200;
const HEAP_MB = Number(process.env.JAGENTDESK_TAB_SLEEP_HEAP_MB || 80);
const MIN_RELEASED_SHARE = 0.9;
const TIMEOUT_MS = 30_000;
const TAB_SLEEP_MODULE = path.join(
  __dirname,
  "..",
  "dist",
  "features",
  "browser-webviews",
  "tab-sleep.js",
);

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withTimeout(promise, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out`)), TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
}

// A page like a busy web app: a large JS heap, a long DOM and a cookie.
function heavyPage() {
  return `<!doctype html><html><head><title>Tab sleep fixture</title></head><body>
<script>
  document.cookie = "jagentdesk-tab-sleep=kept; Max-Age=3600; SameSite=Lax";
  window.retained = [];
  for (let i = 0; i < ${HEAP_MB}; i += 1) {
    const chunk = new Array(131072);
    for (let j = 0; j < chunk.length; j += 1) chunk[j] = { i, j, s: "x" + j };
    window.retained.push(chunk);
  }
  const rows = [];
  for (let i = 0; i < 4000; i += 1) rows.push("<p>Row " + i + "</p>");
  document.body.insertAdjacentHTML("beforeend", rows.join(""));
</script></body></html>`;
}

async function startServer() {
  const server = http.createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(heavyPage());
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}/page` };
}

function metricsByPid() {
  return new Map(app.getAppMetrics().map((metric) => [metric.pid, metric]));
}

function totalWorkingSetKb() {
  return app.getAppMetrics().reduce((sum, metric) => sum + metric.memory.workingSetSize, 0);
}

function waitForGuest(win) {
  return new Promise((resolve) => {
    win.webContents.once("did-attach-webview", (_event, contents) => resolve(contents));
  });
}

function waitForLoad(guest) {
  return new Promise((resolve) => {
    if (!guest.isLoading()) {
      resolve();
      return;
    }
    guest.once("did-stop-loading", resolve);
  });
}

// The production parking geometry (packages/app/src/desktop/browser/resident-webviews.ts).
function addParkedWebviewScript(url) {
  return `(() => {
    const surface = document.createElement("div");
    surface.id = "surface";
    Object.assign(surface.style, {
      position: "fixed", left: "0", top: "0", width: "1px", height: "1px", overflow: "hidden",
    });
    const webview = document.createElement("webview");
    webview.setAttribute("partition", ${JSON.stringify(PARTITION)});
    webview.setAttribute("webpreferences", "backgroundThrottling=false");
    webview.setAttribute("src", ${JSON.stringify(url)});
    Object.assign(webview.style, {
      position: "absolute", left: "0", top: "0", width: "1280px", height: "800px",
    });
    surface.appendChild(webview);
    document.body.appendChild(surface);
    return true;
  })()`;
}

async function runTabSleepGroup({ pass, fail, createWindow }) {
  const { BrowserTabSleepState } = require(TAB_SLEEP_MODULE);
  const sleepState = new BrowserTabSleepState();
  const tabSession = session.fromPartition(PARTITION);
  await tabSession.clearStorageData();
  const { server, url } = await startServer();
  const win = await createWindow();
  try {
    const attached = waitForGuest(win);
    await win.webContents.executeJavaScript(addParkedWebviewScript(url));
    const guest = await withTimeout(attached, "guest attach");
    await withTimeout(waitForLoad(guest), "guest load");
    await guest.executeJavaScript(`window.scrollTo(0, ${SCROLL_Y}); window.scrollY`);
    await delay(3_000);

    const guestPid = guest.getOSProcessId();
    const guestKb = metricsByPid().get(guestPid)?.memory.workingSetSize ?? 0;
    const beforeKb = totalWorkingSetKb();
    if (guestKb <= 0) fail("tab sleep: guest renderer process not found in app metrics");

    const prepared = await sleepState.prepare("harness-tab", guest, {
      pendingDialog: false,
      downloading: false,
      screencast: false,
    });
    if (!prepared.ok) fail(`tab sleep: main refused ${JSON.stringify(prepared)}`);
    const destroyed = new Promise((resolve) => guest.once("destroyed", resolve));
    await win.webContents.executeJavaScript(
      `document.querySelector("webview").remove(); document.getElementById("surface").remove(); true`,
    );
    await withTimeout(destroyed, "guest destroyed");
    let processGone = false;
    for (let attempt = 0; attempt < 50 && !processGone; attempt += 1) {
      await delay(200);
      processGone = !metricsByPid().has(guestPid);
    }
    await delay(1_000);
    const afterKb = totalWorkingSetKb();
    const releasedKb = beforeKb - afterKb;
    const share = releasedKb / guestKb;
    const measurement = {
      heapMb: HEAP_MB,
      guestRendererMb: Math.round(guestKb / 1024),
      appTotalBeforeMb: Math.round(beforeKb / 1024),
      appTotalAfterMb: Math.round(afterKb / 1024),
      releasedMb: Math.round(releasedKb / 1024),
      releasedShareOfTab: Number(share.toFixed(3)),
      guestProcessExited: processGone,
    };
    console.log(`B9 ${JSON.stringify(measurement)}`);
    if (!processGone) fail("tab sleep: the guest renderer process is still running");
    if (share < MIN_RELEASED_SHARE) {
      fail(`tab sleep released ${share.toFixed(2)} of the tab's memory (budget ≥ 0.90)`);
    }
    pass(`tab sleep released ${Math.round(share * 100)}% of the tab's renderer memory (B9)`);

    // Wake: a new guest at the URL main reported, in the same partition.
    const reattached = waitForGuest(win);
    await win.webContents.executeJavaScript(addParkedWebviewScript(prepared.url));
    const woken = await withTimeout(reattached, "woken guest attach");
    await withTimeout(waitForLoad(woken), "woken guest load");
    const restored = await sleepState.restore("harness-tab", woken);
    const state = await woken.executeJavaScript(`({ y: window.scrollY, cookie: document.cookie })`);
    if (!restored || state.y !== SCROLL_Y) {
      fail(`tab sleep: woken tab scrolled to ${state.y}, expected ${SCROLL_Y}`);
    }
    if (!state.cookie.includes("jagentdesk-tab-sleep=kept")) {
      fail(`tab sleep: woken tab lost its cookie ${JSON.stringify(state.cookie)}`);
    }
    if (allWebContents.fromId(guest.id)) fail("tab sleep: the old guest still exists");
    pass("woken tab keeps its URL, cookies (partition) and scroll position");
    return [{ group: "tab-sleep", check: "b9-release", pass: true, measurement }];
  } finally {
    if (!win.isDestroyed()) win.close();
    await new Promise((resolve) => server.close(resolve));
    await tabSession.clearStorageData();
  }
}

// Never shown: memory does not need paint, and the run must not take the user's screen.
async function createTabSleepWindow() {
  const win = new BrowserWindow({
    width: 320,
    height: 240,
    show: false,
    skipTaskbar: true,
    webPreferences: { webviewTag: true, contextIsolation: true, nodeIntegration: false },
  });
  await win.loadURL("data:text/html,<!doctype html><title>tab sleep</title><body></body>");
  return win;
}

module.exports = { runTabSleepGroup, createTabSleepWindow };
