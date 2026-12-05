// Which FigCraft web build the embedded editor runs, and where its bytes come from (ADR-0088 §3).
//
// JAgentDesk builds FigCraft's editor twice from vendor/figcraft (packages/figcraft-web): `threaded`
// (atomics, shared memory, the canvas rendering on rayon's pool of Web Workers) and `single` (the
// stock single-thread build). The threaded build needs a shared `WebAssembly.Memory` to reach a
// Worker. Electron gets that from the `SharedArrayBuffer` switch in packages/desktop/src/main.ts,
// the daemon's web UI from COOP/COEP on its index.html (packages/server/src/server/web-ui.ts). A
// plain-http LAN or Tailscale address, Safari and an older desktop build don't have it. So the
// loader probes for it; `crossOriginIsolated` stays false in Electron even when threads work.
//
// Bytes: the app bundle carries both builds under /figcraft-web/ (desktop: inside the app; web:
// the daemon serves the app's files), so opening the editor fetches nothing from the host. A
// bundle without them (Metro dev, an app older than its host) uses the host's copy through
// `figcraft.web.get_asset`, its names prefixed with the build (`threaded/figcraft-web_bg.wasm`).

import type { FigcraftWebFile } from "@jagentdesk/protocol/figcraft/rpc-schemas";

export type FigcraftWebBuild = "threaded" | "single";

/** Where the app bundle keeps the builds (packages/app/dist/figcraft-web, from packages/figcraft-web/dist). */
export const BUNDLED_WEB_ROOT = "/figcraft-web/";

export interface FigcraftWebManifest {
  version: string;
  builds: Partial<Record<FigcraftWebBuild, FigcraftWebFile[]>>;
}

/** One file of a build: its name in the build and the name to ask the host for. */
export interface EditorBuildFile {
  file: FigcraftWebFile;
  hostName: string;
}

export interface EditorBuild {
  build: FigcraftWebBuild;
  version: string;
  source: "bundle" | "host";
  files: EditorBuildFile[];
  /** Pool and band threads for the threaded build; null for the single-thread one. */
  threads: ThreadCounts | null;
}

export interface ThreadCounts {
  /** Web Workers in rayon's pool: the band threads plus the canvas's render and surround loops. */
  pool: number;
  /** Threads a render splits its bands over. */
  bands: number;
}

function isWebFile(value: unknown): value is FigcraftWebFile {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.name === "string" &&
    typeof record.size === "number" &&
    typeof record.sha256 === "string" &&
    !record.name.split("/").includes("..") &&
    !record.name.startsWith("/")
  );
}

/** packages/figcraft-web/dist/manifest.json, or null when it isn't one. */
export function parseManifest(value: unknown): FigcraftWebManifest | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as { version?: unknown; builds?: unknown };
  if (typeof record.version !== "string" || typeof record.builds !== "object" || !record.builds)
    return null;
  const builds: FigcraftWebManifest["builds"] = {};
  for (const build of ["threaded", "single"] as const) {
    const entry = (record.builds as Record<string, { files?: unknown } | undefined>)[build];
    if (!entry || !Array.isArray(entry.files)) continue;
    const files = entry.files.filter(isWebFile);
    if (files.length === entry.files.length && files.some((f) => f.name === "index.html"))
      builds[build] = files;
  }
  return Object.keys(builds).length > 0 ? { version: record.version, builds } : null;
}

/**
 * The host's files (`status().webFiles`) by build: `threaded/…` and `single/…`. A host that lists
 * unprefixed names has one build, the single-thread one.
 */
export function hostBuilds(
  files: FigcraftWebFile[],
): Partial<Record<FigcraftWebBuild, EditorBuildFile[]>> {
  const builds: Partial<Record<FigcraftWebBuild, EditorBuildFile[]>> = {};
  for (const file of files) {
    const match = /^(threaded|single)\/(.+)$/.exec(file.name);
    const build: FigcraftWebBuild = match ? (match[1] as FigcraftWebBuild) : "single";
    const name = match ? match[2] : file.name;
    (builds[build] ??= []).push({ file: { ...file, name }, hostName: file.name });
  }
  return builds;
}

/** Threads for a machine with `cores` logical cores; null when one core leaves nothing to share. */
export function threadCounts(cores: number | undefined): ThreadCounts | null {
  const n = Math.floor(cores ?? 1);
  if (!Number.isFinite(n) || n < 2) return null;
  // Few band threads: renders on the pool stop scaling past two or three (on 8 cores, 2, 3, 4 and
  // 7 bands brought a zoom's image in 1.25, 1.29, 1.31 and 1.74 s), because every allocation takes
  // the wasm allocator's one lock, and more threads only take frames from the page thread.
  const bands = Math.max(2, Math.min(4, Math.floor(n / 3)));
  return { pool: bands + 2, bands };
}

/** The build to run: threaded where threads work and it is there, else the single-thread one. */
export function pickBuild(
  available: Partial<Record<FigcraftWebBuild, unknown>>,
  threads: boolean,
): FigcraftWebBuild | null {
  if (threads && available.threaded) return "threaded";
  if (available.single) return "single";
  return null;
}

/** Choose the build and its source: the app bundle's builds first, the host's otherwise. */
export function resolveEditorBuild(input: {
  manifest: FigcraftWebManifest | null;
  hostFiles: FigcraftWebFile[];
  hostVersion: string;
  threads: boolean;
  cores: number | undefined;
}): EditorBuild | null {
  const counts = input.threads ? threadCounts(input.cores) : null;
  const canThread = counts !== null;
  if (input.manifest) {
    const build = pickBuild(input.manifest.builds, canThread);
    const files = build ? input.manifest.builds[build] : undefined;
    if (build && files)
      return {
        build,
        version: input.manifest.version,
        source: "bundle",
        files: files.map((file) => ({ file, hostName: `${build}/${file.name}` })),
        threads: build === "threaded" ? counts : null,
      };
  }
  const builds = hostBuilds(input.hostFiles);
  const build = pickBuild(builds, canThread);
  const files = build ? builds[build] : undefined;
  if (!build || !files) return null;
  return {
    build,
    version: input.hostVersion,
    source: "host",
    files,
    threads: build === "threaded" ? counts : null,
  };
}

/** The bundle's manifest, or null without one (a dev server answers unknown paths with the app). */
export async function fetchBundledManifest(origin: string): Promise<FigcraftWebManifest | null> {
  try {
    const response = await fetch(new URL(`${BUNDLED_WEB_ROOT}manifest.json`, origin), {
      cache: "no-cache",
    });
    if (!response.ok) return null;
    return parseManifest(await response.json());
  } catch {
    return null;
  }
}

/** A file of the bundled build `build`. */
export async function fetchBundledFile(
  origin: string,
  build: FigcraftWebBuild,
  file: FigcraftWebFile,
): Promise<Uint8Array> {
  const response = await fetch(new URL(`${BUNDLED_WEB_ROOT}${build}/${file.name}`, origin));
  if (!response.ok) throw new Error(`${file.name}: HTTP ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength !== file.size) throw new Error(`${file.name} is incomplete.`);
  return bytes;
}

// A shared memory posted to a Worker: what wasm-bindgen-rayon does to start the pool.
const PROBE_WORKER =
  "onmessage = (e) => postMessage(e.data instanceof WebAssembly.Memory && e.data.buffer instanceof SharedArrayBuffer);";

/** Whether a shared `WebAssembly.Memory` reaches a Worker here (spike Q3); false on any doubt. */
export async function probeWasmThreads(
  win: Window & typeof globalThis,
  timeoutMs = 2000,
): Promise<boolean> {
  if (typeof win.SharedArrayBuffer !== "function" || typeof win.Worker !== "function") return false;
  let memory: WebAssembly.Memory;
  try {
    memory = new win.WebAssembly.Memory({ initial: 1, maximum: 1, shared: true });
  } catch {
    return false;
  }
  const url = win.URL.createObjectURL(new win.Blob([PROBE_WORKER], { type: "text/javascript" }));
  let worker: Worker | null = null;
  try {
    const probe = new win.Worker(url);
    worker = probe;
    return await new Promise<boolean>((resolve) => {
      const timer = win.setTimeout(() => resolve(false), timeoutMs);
      const finish = (ok: boolean) => {
        win.clearTimeout(timer);
        resolve(ok);
      };
      probe.addEventListener("message", (event: MessageEvent) => finish(event.data === true));
      probe.addEventListener("error", () => finish(false));
      try {
        // A Worker, not a window: no target origin; the shared memory is cloned, not transferred.
        probe.postMessage(memory, []);
      } catch {
        finish(false);
      }
    });
  } catch {
    return false;
  } finally {
    worker?.terminate();
    win.URL.revokeObjectURL(url);
  }
}
