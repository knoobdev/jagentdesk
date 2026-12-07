// Q3 spike fixtures shared by the Electron proof (electron-proof.cjs) and the Playwright proof
// (web-proof.cjs). Not product code.
"use strict";
const http = require("node:http");

// 1x1 PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

// The header sets under test. `editor` applies only to the separate editor document (DIP mode).
const CONFIGS = {
  none: { top: {} },
  cl: {
    top: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "credentialless",
    },
  },
  rc: {
    top: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    },
  },
  dip: {
    top: {},
    editor: { "Document-Isolation-Policy": "isolate-and-credentialless" },
  },
};

// Runs inside the editor document: the same work wasm-bindgen-rayon does at start (a shared
// WebAssembly.Memory posted to a Worker built from a blob: URL, written with Atomics).
function editorCheck() {
  const out = {
    crossOriginIsolated: self.crossOriginIsolated,
    sab: typeof SharedArrayBuffer,
  };
  return (async () => {
    try {
      const mem = new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true });
      const src =
        'onmessage=e=>{const a=new Int32Array(e.data.buffer);Atomics.store(a,0,42);postMessage("done")}';
      const w = new Worker(URL.createObjectURL(new Blob([src], { type: "text/javascript" })));
      const done = new Promise((res, rej) => {
        w.onmessage = () => res();
        w.onerror = (e) => rej(new Error(`worker error ${e.message}`));
      });
      w.postMessage(mem);
      await Promise.race([
        done,
        new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 4000)),
      ]);
      out.wasmThreads = new Int32Array(mem.buffer)[0] === 42 ? "ok" : "wrong";
      w.terminate();
    } catch (e) {
      out.wasmThreads = `fail: ${e.name}: ${e.message}`;
    }
    return out;
  })();
}

const EDITOR_BODY = `<canvas id="figcraft_canvas"></canvas><script>(${editorCheck.toString()})().then(r=>{window.__editor=r;parent.postMessage({kind:"editor",r},"*")})</script>`;

function editorHtml() {
  return `<!doctype html><html><head><title>editor</title></head><body>${EDITOR_BODY}</body></html>`;
}

// JSON safe inside an inline <script>.
const js = (v) => JSON.stringify(v).replace(/</g, "\\u003c");

// The top document: the app window. `xo` is the cross-origin http server.
function topHtml(mode, xo) {
  const sandboxProbe = `<script>const i=new Image();i.onload=()=>parent.postMessage({kind:"SLOT",img:"loaded"},"*");i.onerror=()=>parent.postMessage({kind:"SLOT",img:"error"},"*");i.src=${js(`${xo}/img.png`)};</script>`;
  return `<!doctype html><html><head><title>top-${mode}</title></head><body>
<script>
const XO = ${js(xo)};
const MODE = ${js(mode)};
const SANDBOX_SRCDOC = ${js(sandboxProbe.replace("SLOT", "sandboxSrcdoc").replace("SLOT", "sandboxSrcdoc"))};
const DATA_URL = "data:text/html;charset=utf-8," + encodeURIComponent(${js(sandboxProbe.replace("SLOT", "dataUrl").replace("SLOT", "dataUrl"))});
const EDITOR_BODY = ${js(EDITOR_BODY)};
const msgs = {};
const waiters = {};
addEventListener("message", (e) => {
  const k = e.data && e.data.kind;
  if (!k) return;
  msgs[k] = e.data;
  if (waiters[k]) waiters[k](e.data);
});
const waitMsg = (k, ms) => msgs[k] ? Promise.resolve(msgs[k]) : Promise.race([
  new Promise((res) => { waiters[k] = res; }),
  new Promise((res) => setTimeout(() => res("timeout"), ms)),
]);
const timeout = (p, ms, v) => Promise.race([p, new Promise((res) => setTimeout(() => res(v), ms))]);
const img = (src) => new Promise((res) => {
  const i = document.createElement("img");
  i.onload = () => res("loaded"); i.onerror = () => res("error");
  i.src = src; document.body.appendChild(i);
});
window.__result = (async () => {
  const r = { mode: MODE, top: { crossOriginIsolated: self.crossOriginIsolated, sab: typeof SharedArrayBuffer, isSecureContext } };
  r.imgNoCorp = await timeout(img(XO + "/img.png"), 5000, "timeout");
  r.imgCorp = await timeout(img(XO + "/img-corp.png"), 5000, "timeout");
  r.fetchCors = await timeout(fetch(XO + "/cors.json").then((x) => x.status).catch((e) => "error " + e.message), 5000, "timeout");

  // Editor frame: srcdoc like editor-frame.web.tsx, or its own URL (DIP).
  const ed = document.createElement("iframe");
  if (MODE === "dip") ed.src = "./editor.html"; else ed.srcdoc = EDITOR_BODY;
  document.body.appendChild(ed);
  const em = await waitMsg("editor", 8000);
  r.editor = em === "timeout" ? "timeout" : em.r;
  try {
    r.editorSyncCanvasAccess = !!ed.contentDocument && !!ed.contentDocument.getElementById("figcraft_canvas");
  } catch (e) { r.editorSyncCanvasAccess = "throws " + e.name; }

  // Mermaid / artifact preview shape: sandbox="allow-scripts" srcdoc.
  const sb = document.createElement("iframe");
  sb.setAttribute("sandbox", "allow-scripts"); sb.srcdoc = SANDBOX_SRCDOC;
  document.body.appendChild(sb);
  const sbm = await waitMsg("sandboxSrcdoc", 5000);
  r.sandboxSrcdoc = sbm === "timeout" ? "no-run" : "ran, xo img " + sbm.img;

  // HTML file preview shape: sandbox="allow-scripts" data: URL.
  const du = document.createElement("iframe");
  du.setAttribute("sandbox", "allow-scripts"); du.src = DATA_URL;
  document.body.appendChild(du);
  const dum = await waitMsg("dataUrl", 5000);
  r.dataUrlFrame = dum === "timeout" ? "no-run" : "ran, xo img " + dum.img;

  // A cross-origin iframe without COEP/CORP (nothing in the app today; for completeness).
  const xf = document.createElement("iframe");
  xf.src = XO + "/page.html";
  document.body.appendChild(xf);
  const xfm = await waitMsg("xoFrame", 5000);
  r.xoIframe = xfm === "timeout" ? "blocked" : "loaded";

  // Electron <webview> (agentic browser shape).
  if (navigator.userAgent.includes("Electron")) {
    const wv = document.createElement("webview");
    wv.setAttribute("src", XO + "/page.html");
    wv.setAttribute("partition", "q3-guest");
    wv.style.width = "300px"; wv.style.height = "200px";
    const loaded = new Promise((res) => {
      wv.addEventListener("did-finish-load", () => res("did-finish-load"));
      wv.addEventListener("did-fail-load", (e) => res("did-fail-load " + e.errorCode));
    });
    document.body.appendChild(wv);
    const st = await timeout(loaded, 8000, "timeout");
    let title = null;
    try { title = await timeout(wv.executeJavaScript("document.title + ' / guestCOI=' + self.crossOriginIsolated"), 3000, "timeout"); } catch (e) { title = "err " + e.message; }
    r.webview = st + " title=" + title;
    try { r.webviewGuestSab = await timeout(wv.executeJavaScript("typeof SharedArrayBuffer"), 3000, "timeout"); } catch (e) { r.webviewGuestSab = "err " + e.message; }

    // The editor in its own <webview> (default session), served with COOP + COEP credentialless.
    const ev = document.createElement("webview");
    ev.setAttribute("src", new URL("./editor.html?iso=1", location.href).href);
    ev.style.width = "300px"; ev.style.height = "200px";
    const evLoaded = new Promise((res) => {
      ev.addEventListener("did-finish-load", () => res("did-finish-load"));
      ev.addEventListener("did-fail-load", (e) => res("did-fail-load " + e.errorCode));
    });
    document.body.appendChild(ev);
    const evSt = await timeout(evLoaded, 8000, "timeout");
    await new Promise((res) => setTimeout(res, 1500));
    try { r.editorInWebview = evSt + " " + await timeout(ev.executeJavaScript("JSON.stringify(window.__editor)"), 3000, "timeout"); } catch (e) { r.editorInWebview = evSt + " err " + e.message; }
  }

  // Popup to a cross-origin page: does it see window.opener?
  const w = window.open(XO + "/popup.html", "_blank");
  const pm = await waitMsg("popup", 5000);
  r.popupOpener = pm === "timeout" ? "no opener message (opener cut)" : "opener present";
  r.popupHandleClosed = w ? w.closed : "null handle";
  try { w && w.close(); } catch {}
  return r;
})();
</script></body></html>`;
}

// Cross-origin server: images with/without CORP, a CORS JSON, a plain page, a popup.
function startXoServer(host = "127.0.0.1") {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    if (url.pathname === "/img.png") {
      res.writeHead(200, { "Content-Type": "image/png" });
      return res.end(PNG);
    }
    if (url.pathname === "/img-corp.png") {
      res.writeHead(200, {
        "Content-Type": "image/png",
        "Cross-Origin-Resource-Policy": "cross-origin",
      });
      return res.end(PNG);
    }
    if (url.pathname === "/cors.json") {
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
      });
      return res.end("{}");
    }
    if (url.pathname === "/page.html") {
      res.writeHead(200, { "Content-Type": "text/html" });
      return res.end(
        `<!doctype html><title>xo-page</title><script>try{parent!==self&&parent.postMessage({kind:"xoFrame"},"*")}catch(e){}</script>`,
      );
    }
    if (url.pathname === "/popup.html") {
      res.writeHead(200, { "Content-Type": "text/html" });
      return res.end(
        `<!doctype html><title>popup</title><script>if(window.opener)window.opener.postMessage({kind:"popup"},"*")</script>`,
      );
    }
    res.writeHead(404);
    res.end();
  });
  return new Promise((resolve) => {
    server.listen(0, host, () => resolve({ server, port: server.address().port }));
  });
}

module.exports = { CONFIGS, topHtml, editorHtml, startXoServer };
