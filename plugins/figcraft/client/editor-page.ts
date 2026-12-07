// The embedded FigCraft editor page (spec 48.2, ADR-0086 §4). The app runs the FigCraft web build
// in an `<iframe srcdoc>`: a srcdoc document has the app's own origin, so it is same-origin by
// construction on every web target (the browser build served by the daemon or Metro, and the
// Electron renderer) without a custom protocol, a static route or a service worker. The build's
// files (bytes from the daemon through `figcraft.web.get_asset`, cached in IndexedDB) are turned
// into `blob:` URLs created by the app, which the same-origin frame may load.
//
// The page runs FigCraft in its page-host mode (`data-host="page"` on the canvas, craft-web-host
// contract v1): the app talks to it with `figcraft:*` CustomEvents on the frame's canvas instead
// of `postMessage`, because a srcdoc page has no query string for `?host=parent`.
// `data-save="managed"` makes every Save wait for the app's `figcraft:saved`, so a design counts as
// saved only once the daemon wrote it.

import type { FigcraftHostTheme } from "./editor-theme";
import type { ThreadCounts } from "./editor-wasm";

export interface EditorBundle {
  /** `index.html` of the web build. */
  indexHtml: string;
  /** Name → blob URL of every file except index.html (`figcraft-web-<hash>.js`, the wasm, snippets). */
  urls: Record<string, string>;
  /** Name → text of each JavaScript file (the glue's relative imports are rewritten). */
  scripts: Record<string, string>;
}

/** The glue's JS, the wasm and the files the glue imports, read from index.html. */
export function bundleEntry(indexHtml: string): { glue: string; wasm: string } {
  const glue = /import init, \* as bindings from '\.\/([^']+\.js)'/.exec(indexHtml)?.[1];
  const wasm = /module_or_path: '\.\/([^']+\.wasm)'/.exec(indexHtml)?.[1];
  if (!glue || !wasm) throw new Error("This FigCraft web build has an unexpected index.html.");
  return { glue, wasm };
}

/** Rewrites `from './x.js'` imports to the blob URLs of those files. */
export function rewriteImports(source: string, urls: Record<string, string>): string {
  return source.replace(
    /(from\s*|import\s*\(\s*)(['"])\.\/([^'"]+)\2/g,
    (match, lead: string, quote: string, name: string) => {
      const url = urls[name];
      return url ? `${lead}${quote}${url}${quote}` : match;
    },
  );
}

/**
 * `?control` turns on `window.figcraft` (FigCraft's page command API, docs/control-protocol.md),
 * which the app uses to know when a sent design is open (until then FigCraft shows its home
 * screen, which the app covers) and to go to a clicked page without rewriting the file. A srcdoc
 * page has no query string and Chrome refuses `history.replaceState` on `about:srcdoc`, so the
 * glue's one `location.search` getter answers `?control` for the page's own empty query.
 */
export function withControl(glue: string): string {
  return glue.replace(
    /(__wbg_search_\w+:[\s\S]{0,160}?const ret = )getObject\((\w+)\)\.search;/,
    (_match, lead: string, arg: string) =>
      `${lead}((target) => target === globalThis.location && !target.search ? "?control" : target.search)(getObject(${arg}));`,
  );
}

/** The srcdoc HTML: FigCraft's own page, in page-host mode, loading from blob URLs. */
export function editorDocument(input: {
  indexHtml: string;
  glueUrl: string;
  wasmUrl: string;
  /** `?author=` equivalent is not available in page mode; the theme class follows the app. */
  dark: boolean;
  /** The threaded build's pool (editor-wasm.ts); null or absent for the single-thread build. */
  threads?: ThreadCounts | null;
  /** The app's theme for `figcraftSetTheme` (editor-theme.ts), applied before the first frame. */
  theme?: FigcraftHostTheme | null;
}): string {
  const literal = (value: unknown) => JSON.stringify(value ?? null).replace(/</g, "\\u003c");
  const loader = [
    `<script type="module">`,
    `import init, * as bindings from ${JSON.stringify(input.glueUrl)};`,
    `try {`,
    `  const wasm = await init({ module_or_path: ${JSON.stringify(input.wasmUrl)} });`,
    `  window.wasmBindings = bindings;`,
    `  const theme = ${literal(input.theme)};`,
    `  if (theme && bindings.figcraftSetTheme) bindings.figcraftSetTheme(JSON.stringify(theme));`,
    // The canvas renders inline until the pool is up, then moves to it (render_worker/threads.rs);
    // a pool that can't start leaves it inline.
    `  const threads = ${literal(input.threads)};`,
    `  if (threads && bindings.initThreadPool) {`,
    `    bindings.initThreadPool(threads.pool).then(() => {`,
    `      bindings.figcraftThreadsReady(threads.bands);`,
    `      window.__figcraftThreads = threads.bands;`,
    `    }, (error) => console.warn("FigCraft renders on the page thread:", error));`,
    `  }`,
    `  dispatchEvent(new CustomEvent("TrunkApplicationStarted", { detail: { wasm } }));`,
    `} catch (error) {`,
    `  document.getElementById("figcraft_canvas")?.dispatchEvent(new CustomEvent("figcraft:failed", { detail: { error: String(error && error.message || error) } }));`,
    `}`,
    `</script>`,
  ].join("\n");
  let html = input.indexHtml;
  // FigCraft's own loader and preloads point at relative files (with integrity hashes).
  html = html.replace(/<script type="module">[\s\S]*?<\/script>/, loader);
  html = html.replace(/<link rel="(?:modulepreload|preload)"[^>]*>/g, "");
  html = html.replace(
    /<canvas id="figcraft_canvas"><\/canvas>/,
    `<canvas id="figcraft_canvas" data-host="page" data-save="managed"></canvas>`,
  );
  if (!html.includes('data-host="page"'))
    throw new Error("This FigCraft web build has an unexpected index.html.");
  const scheme = input.dark ? "dark" : "light";
  return html.replace("<head>", `<head>\n  <meta name="color-scheme" content="${scheme}">`);
}

/** The `figcraft:*` message kinds (craft-web-host contract v1). */
export const FIGCRAFT_EVENTS = {
  ready: "figcraft:ready",
  open: "figcraft:open",
  save: "figcraft:save",
  saved: "figcraft:saved",
  dirty: "figcraft:dirty",
  failed: "figcraft:failed",
} as const;

/** A save the editor asked for: the document's own Save carries an `id`; exports do not. */
export interface EditorSave {
  name: string;
  bytes: Uint8Array;
  id: string | null;
  saveAs: boolean;
}

export function readSave(detail: unknown): EditorSave | null {
  if (typeof detail !== "object" || detail === null) return null;
  const record = detail as { name?: unknown; bytes?: unknown; id?: unknown; saveAs?: unknown };
  const bytes = record.bytes;
  let view: Uint8Array | null = null;
  if (bytes && typeof bytes === "object" && "byteLength" in bytes) {
    if (ArrayBuffer.isView(bytes))
      view = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    else view = new Uint8Array(bytes as ArrayBuffer);
  }
  if (!view || typeof record.name !== "string") return null;
  return {
    name: record.name,
    bytes: view,
    id: typeof record.id === "string" ? record.id : null,
    saveAs: record.saveAs === true,
  };
}

/** Where a Save As goes: beside the open design, keeping a design extension. */
export function saveAsPath(openPath: string, name: string): string | null {
  const clean = name.replace(/[\\/:*?"<>|]/g, "-").trim();
  if (!/\.(figcraft|json)$/i.test(clean)) return null;
  const slash = Math.max(openPath.lastIndexOf("/"), openPath.lastIndexOf("\\"));
  return `${openPath.slice(0, slash + 1)}${clean}`;
}

/** FigCraft's page command API (`window.figcraft`, `?control`), the calls the app makes. */
export interface FigcraftControl {
  request(method: string, params?: unknown): Promise<unknown>;
  execute(command: string, params?: unknown): Promise<unknown>;
}

export function controlOf(win: Window): FigcraftControl | null {
  const candidate = (win as unknown as { figcraft?: Partial<FigcraftControl> }).figcraft;
  return candidate &&
    typeof candidate.request === "function" &&
    typeof candidate.execute === "function"
    ? (candidate as FigcraftControl)
    : null;
}

interface InspectedDocument {
  name?: string;
  /** The current page's node id. */
  currentPage?: unknown;
  pages?: { id?: unknown; name?: string }[];
}

/** The name of the page FigCraft shows (`document.inspect`'s `currentPage`), or null. */
export function currentPageName(doc: InspectedDocument | null): string | null {
  if (!doc || !Array.isArray(doc.pages)) return null;
  return doc.pages.find((page) => page.id === doc.currentPage)?.name ?? null;
}

/**
 * Resolves with the open document's pages once FigCraft has a document (spec 48.2c: the app's
 * "Opening…" cover stays until then). `document.inspect` fails while the home screen shows.
 */
export async function waitForDocument(
  win: Window,
  options: { timeoutMs: number; isCancelled: () => boolean; intervalMs?: number },
): Promise<InspectedDocument | null> {
  const deadline = Date.now() + options.timeoutMs;
  while (!options.isCancelled() && Date.now() < deadline) {
    const control = controlOf(win);
    if (control) {
      try {
        const result = (await control.request("document.inspect", {
          depth: 0,
          fields: ["name"],
        })) as InspectedDocument | null;
        if (result && Array.isArray(result.pages) && result.pages.length > 0) return result;
      } catch {
        // No document yet.
      }
    }
    await new Promise((resolve) => setTimeout(resolve, options.intervalMs ?? 200));
  }
  return null;
}
