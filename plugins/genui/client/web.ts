import type { PluginTheme } from "@jagentdesk/plugin";
import { Platform } from "react-native";
import { createElement as h } from "react";
import {
  DEFAULT_CODE_FONT_SIZE,
  DEFAULT_CONTENT_FONT_SIZE,
  DEFAULT_WEB_MONO_FALLBACK,
  DEFAULT_WEB_UI_FALLBACK,
  sanitizeCssFontStack,
  type HostTypography,
} from "../shared/logic/font";
import type { Mark } from "../shared/logic/plot";

// Only geometry and theme colors reach SVG. Labels stay in React Native Text.
export function webPlot(marks: Mark[], width: number, height: number) {
  if (Platform.OS !== "web") return null;
  return h(
    "svg",
    { width, height, "aria-hidden": true, style: { overflow: "visible", pointerEvents: "none" } },
    marks.map(({ points, color, fill, stroke, dots }, key) => {
      const path = points.map(([x, y]) => `${x},${y}`).join(" ");
      return h(
        "g",
        { key },
        fill ? h("polygon", { points: path, fill: color, fillOpacity: fill, fillRule: "evenodd" }) : null,
        stroke
          ? h("polyline", { points: path, stroke: color, strokeWidth: stroke, strokeLinejoin: "round", fill: "none" })
          : null,
        dots
          ? h("path", {
              fill: color,
              d: points
                .map(
                  ([x, y]) =>
                    `M${x - dots},${y}a${dots},${dots} 0 1,0 ${dots * 2},0a${dots},${dots} 0 1,0 ${-dots * 2},0`,
                )
                .join(" "),
            })
          : null,
      );
    }),
  );
}

interface WebStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface WebIframeWindow {
  postMessage?(message: unknown, targetOrigin: string): void;
}

interface WebIframeElement {
  title: string;
  srcdoc: string;
  referrerPolicy: string;
  readonly contentWindow: WebIframeWindow | null;
  readonly style: {
    width: string;
    height: string;
    border: string;
    display: string;
    borderRadius: string;
    backgroundColor: string;
  };
  setAttribute(name: string, value: string): void;
  remove(): void;
}

interface WebContainerElement {
  innerHTML: string;
  appendChild(child: WebIframeElement): void;
}

interface WebMessageEvent {
  readonly source: unknown;
  readonly data: unknown;
}

interface WebGlobal {
  readonly localStorage?: WebStorage;
  readonly document?: {
    createElement(tag: "iframe"): WebIframeElement;
  };
  readonly window?: {
    addEventListener(type: "message", listener: (event: WebMessageEvent) => void): void;
    removeEventListener(type: "message", listener: (event: WebMessageEvent) => void): void;
    addEventListener(type: "storage" | "focus", listener: () => void): void;
    removeEventListener(type: "storage" | "focus", listener: () => void): void;
    readonly location?: { readonly pathname: string };
    readonly history?: { pushState(state: null, unused: string, url: string): void };
    dispatchEvent?(event: unknown): boolean;
  };
  readonly PopStateEvent?: new (type: "popstate") => unknown;
}

const memoryStore = new Map<string, string>();
// Keys whose last localStorage write failed (quota): their newest value lives
// only in memoryStore, so reads must take it from there, not the stale copy.
const unsavedKeys = new Set<string>();

function getWeb(): WebGlobal | null {
  if (Platform.OS !== "web") return null;
  return globalThis as unknown as WebGlobal;
}

export function readStorage(key: string): string | null {
  const web = getWeb();
  if (web?.localStorage && !unsavedKeys.has(key)) {
    try {
      return web.localStorage.getItem(key);
    } catch {
      // Fall back to memory store
    }
  }
  return memoryStore.get(key) ?? null;
}

export function writeStorage(key: string, value: string): void {
  memoryStore.set(key, value);
  const web = getWeb();
  if (web?.localStorage) {
    try {
      web.localStorage.setItem(key, value);
      unsavedKeys.delete(key);
    } catch {
      // Quota errors: keep the value in memory and read it from there
      unsavedKeys.add(key);
    }
  }
}

export function subscribeHostSettingsWeb(onChange: () => void): () => void {
  const web = getWeb();
  const win = web?.window;
  if (!win) return () => {};
  win.addEventListener("storage", onChange);
  win.addEventListener("focus", onChange);
  return () => {
    win.removeEventListener("storage", onChange);
    win.removeEventListener("focus", onChange);
  };
}

export function canRenderWebIframe(): boolean {
  const web = getWeb();
  return Platform.OS === "web" && Boolean(web?.document && web?.window);
}

const CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:";

const BASE_STYLES = `*,*::before,*::after{box-sizing:border-box}
html,body{margin:0;padding:0;background:transparent}
html{color:var(--foreground);font-family:var(--font-ui,${DEFAULT_WEB_UI_FALLBACK});font-size:var(--font-size,14px);line-height:1.5}
code,kbd,pre,samp{font-family:var(--font-mono,${DEFAULT_WEB_MONO_FALLBACK});font-size:var(--code-font-size,12px)}
img,video,canvas{max-width:100%}
button,input,select,textarea{font:inherit;color:inherit;margin:0}
button{cursor:pointer;padding:6px 12px;border:1px solid var(--border);border-radius:8px;background:var(--background);line-height:1.25}
input,select,textarea{padding:6px 10px;border:1px solid var(--border);border-radius:8px;background:var(--background)}`;

const BOOTSTRAP = `(function(){
var host=window.parent,last=-1;
var ALLOWED={"--font-ui":1,"--font-mono":1,"--font-size":1,"--code-font-size":1};
function post(m){m.source="genui-app";host.postMessage(m,"*");}
function measure(){
var b=document.body,h=Math.ceil(Math.max(document.documentElement.getBoundingClientRect().height,b?b.scrollHeight:0));
if(h!==last){last=h;post({type:"height",height:h});}
}
var ro=new ResizeObserver(measure);
ro.observe(document.documentElement);
addEventListener("message",function(e){
if(e.source!==host||!e.data||e.data.source!=="genui-host"||e.data.type!=="typography"||!e.data.vars)return;
var root=document.documentElement.style,vars=e.data.vars;
for(var k in vars){if(ALLOWED[k]&&typeof vars[k]==="string")root.setProperty(k,vars[k]);}
measure();
});
document.addEventListener("DOMContentLoaded",function(){if(document.body)ro.observe(document.body);post({type:"ready"});measure();});
addEventListener("load",measure);
addEventListener("error",function(e){post({type:"error",message:String(e.message||"Script error")});});
})();`;

function buildTypographyVars(typography?: HostTypography): Record<string, string> {
  return {
    "--font-ui": sanitizeCssFontStack(typography?.uiFont, DEFAULT_WEB_UI_FALLBACK),
    "--font-mono": sanitizeCssFontStack(typography?.monoFont, DEFAULT_WEB_MONO_FALLBACK),
    "--font-size": `${typography?.contentFontSize ?? DEFAULT_CONTENT_FONT_SIZE}px`,
    "--code-font-size": `${typography?.codeFontSize ?? DEFAULT_CODE_FONT_SIZE}px`,
  };
}

function buildSrcdoc(html: string, theme: PluginTheme, typography?: HostTypography): string {
  const c = theme.colors;
  const typoVars = buildTypographyVars(typography);
  const vars = [
    `--background:${c.surface0}`,
    `--card:${c.surface1}`,
    `--muted:${c.surface2}`,
    `--border:${c.border}`,
    `--foreground:${c.foreground}`,
    `--muted-foreground:${c.foregroundMuted}`,
    `--subtle-foreground:${c.foregroundMuted}`,
    `--primary:${c.accent}`,
    `--primary-foreground:${c.accentForeground}`,
    `--accent:${c.accent}`,
    `--success:${c.statusSuccess}`,
    `--warning:${c.statusWarning}`,
    `--destructive:${c.statusDanger}`,
    ...Object.entries(typoVars).map(([k, v]) => `${k}:${v}`),
  ].join(";");
  const doctype = "<!doctype html>";
  const metaCsp = '<meta http-equiv="Content-Security-Policy" content="' + CSP + '">';
  const metaVp = '<meta name="viewport" content="width=device-width,initial-scale=1">';
  const styleBase = "<style>" + BASE_STYLES + "</style>";
  const styleTheme = '<style id="genui-theme">:root{' + vars + "}</style>";
  const scriptBoot = "<script>" + BOOTSTRAP + "</script>";
  return [doctype, metaCsp, metaVp, styleBase, styleTheme, scriptBoot, html].join("\n");
}

export interface SandboxedAppHandle {
  updateTypography(typography: HostTypography): void;
  unmount(): void;
}

export function mountSandboxedAppIframe(
  hostRef: unknown,
  options: {
    html: string;
    theme: PluginTheme;
    typography?: HostTypography;
    height: number;
    onHeight(height: number): void;
    onError(message: string): void;
  },
): SandboxedAppHandle {
  const noop: SandboxedAppHandle = { updateTypography() {}, unmount() {} };
  const web = getWeb();
  if (!web?.document || !web.window || !hostRef || typeof hostRef !== "object") {
    return noop;
  }
  const container = hostRef as WebContainerElement;
  if (typeof container.appendChild !== "function") return noop;

  const iframe = web.document.createElement("iframe");
  iframe.title = "Interactive App";
  iframe.setAttribute("sandbox", "allow-scripts");
  iframe.referrerPolicy = "no-referrer";
  iframe.style.width = "100%";
  iframe.style.height = `${options.height}px`;
  iframe.style.border = "0";
  iframe.style.display = "block";
  iframe.style.borderRadius = "8px";
  iframe.style.backgroundColor = "transparent";
  iframe.srcdoc = buildSrcdoc(options.html, options.theme, options.typography);

  container.innerHTML = "";
  container.appendChild(iframe);

  let latestTypography = options.typography;
  let typographyDirty = false;

  const sendTypography = (next?: HostTypography) => {
    if (!next) return;
    iframe.contentWindow?.postMessage?.(
      { source: "genui-host", type: "typography", vars: buildTypographyVars(next) },
      "*",
    );
  };

  const onMessage = (event: WebMessageEvent) => {
    if (event.source !== iframe.contentWindow) return;
    if (typeof event.data !== "object" || event.data === null) return;
    const data = event.data as Record<string, unknown>;
    if (data.source !== "genui-app") return;
    if (data.type === "ready") {
      if (typographyDirty) {
        typographyDirty = false;
        sendTypography(latestTypography);
      }
    } else if (data.type === "height" && typeof data.height === "number" && Number.isFinite(data.height)) {
      const clamped = Math.min(1400, Math.max(80, Math.ceil(data.height)));
      iframe.style.height = `${clamped}px`;
      options.onHeight(clamped);
    } else if (data.type === "error" && typeof data.message === "string") {
      options.onError(data.message.slice(0, 500));
    }
  };

  web.window.addEventListener("message", onMessage);
  return {
    updateTypography(next: HostTypography) {
      latestTypography = next;
      typographyDirty = true;
      sendTypography(next);
    },
    unmount() {
      web.window?.removeEventListener("message", onMessage);
      iframe.remove();
    },
  };
}

// workspaceLayout was added in Paseo 0.19. Keep the plugin compatible with the 0.14 SDK.
export type WorkspaceLayout = (workspaceId: string) => {
  open(target: { panelId: "jagentdesk/file"; params: { path: string; lineStart?: number } }): unknown;
};

const windowsRoot = /^(?:[a-z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/i;

// Paths belong to the agent's host, which may use a different OS than the client.
function filePath(path: string, cwd?: string): string | null {
  if (!path.trim() || path.includes("\0")) return null;
  if (path.startsWith("/") || windowsRoot.test(path)) return path;
  if (!cwd || /^[a-z][\w+.-]*:/i.test(path)) return null;
  const windows = windowsRoot.test(cwd);
  if (!windows && !cwd.startsWith("/")) return null;
  if (windows && path.startsWith("\\")) return null; // Drive-relative paths need host context.
  const separator = windows && cwd.includes("\\") ? "\\" : "/";
  const parts = path.split(windows ? /[\\/]/ : "/").filter((part) => part && part !== ".");
  if (!parts.length || parts.includes("..")) return null;
  const root = cwd.endsWith(separator) || cwd.endsWith("/") ? cwd : cwd + separator;
  return root + parts.join(separator);
}

export function openWorkspaceFile(
  requested: string,
  line?: number,
  agent?: { cwd: string; workspaceId: string } | null,
  workspaceLayout?: WorkspaceLayout,
): boolean {
  const path = filePath(requested, agent?.cwd);
  if (!path) return false;
  if (workspaceLayout) {
    if (!agent?.workspaceId) return false;
    // A repeated URL can be ignored after the user closes the tab. Send a fresh open each time.
    const start = Math.round(line ?? 0);
    const params = Number.isSafeInteger(start) && start > 0 ? { path, lineStart: start } : { path };
    workspaceLayout(agent.workspaceId).open({ panelId: "jagentdesk/file", params });
    return true;
  }

  // Older web and desktop clients only understand the absolute-path route.
  const web = getWeb();
  const win = web?.window;
  if (!win?.location || !win.history || !win.dispatchEvent || !web?.PopStateEvent) return false;
  if (!path.startsWith("/")) return false;
  const match = /^\/h\/[^/]+\/workspace\/[^/]+/.exec(win.location.pathname);
  if (match === null) return false;
  const token = btoa(unescape(encodeURIComponent(path))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  win.history.pushState(null, "", `${match[0]}?open=${encodeURIComponent(`file:${token}`)}`);
  win.dispatchEvent(new web.PopStateEvent("popstate"));
  return true;
}
