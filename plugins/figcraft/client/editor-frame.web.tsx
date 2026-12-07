import { createElement, useCallback, useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import type { FigcraftWebFile } from "@jagentdesk/protocol/figcraft/rpc-schemas";
import {
  useDaemonHttpTarget,
  useHostRuntimeClient,
  type Theme,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { base64ToBytes, bytesToBase64, errorText } from "./data";
import {
  FIGCRAFT_EVENTS,
  bundleEntry,
  controlOf,
  currentPageName,
  editorDocument,
  readSave,
  rewriteImports,
  saveAsPath,
  waitForDocument,
  withControl,
} from "./editor-page";
import type { EditorFrameProps } from "./editor-frame";
import { figcraftHostTheme, type FigcraftHostColors, type FigcraftHostTheme } from "./editor-theme";
import {
  fetchBundledFile,
  fetchBundledManifest,
  probeWasmThreads,
  resolveEditorBuild,
  type EditorBuildFile,
} from "./editor-wasm";

// The embedded FigCraft editor on web and Electron (spec 48.2; mechanism in editor-page.ts). The
// build (threaded or single-thread) and where its bytes come from are chosen in editor-wasm.ts:
// the app bundle's copy, or the host's in slices kept in IndexedDB per version, so a 26 MB wasm
// crosses the connection once per host and version. The frame is created only while the editor
// is open (spec 47.1: nothing loads with the grid). The editor follows the app's theme live
// (editor-theme.ts).

const DB_NAME = "jagentdesk-figcraft-web";
const STORE = "assets";
const SLICE = 2 * 1024 * 1024;
/** A large design can take FigCraft a while to open; the cover waits this long at most. */
const OPEN_TIMEOUT_MS = 10 * 60_000;

// "Opening <file>… n%" (spec 48.2c): the web build loads (0–30 %), the design's bytes arrive
// (30–85 %), FigCraft opens it (85–100 %). FigCraft's home screen never shows: the cover stays
// until `document.inspect` answers with the document.
const ASSETS_SHARE = 30;
const BYTES_SHARE = 55;
/**
 * After a click or key press in the editor, when to look at FigCraft's current page (a Figma file
 * kept page by page). Only input can change it, so an idle editor costs nothing (spec 48.2a).
 */
const PAGE_CHECK_AFTER_INPUT_MS = 250;
/** A page switch first saves the page left; this long at most. */
const SWITCH_SAVE_TIMEOUT_MS = 60_000;

/**
 * The design's bytes from the daemon's HTTP download route, into an array of the frame's realm
 * (FigCraft checks `instanceof Uint8Array` there), reporting progress as they stream.
 */
async function streamDesign(input: {
  url: string;
  authHeader: string | null;
  size: number | null;
  win: Window & typeof globalThis;
  onProgress: (fraction: number) => void;
}): Promise<Uint8Array> {
  const response = await fetch(input.url, {
    credentials: "include",
    redirect: "error",
    headers: input.authHeader ? { Authorization: input.authHeader } : undefined,
  });
  if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
  const size = input.size ?? Number(response.headers.get("content-length") ?? 0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.byteLength;
    if (size > 0) input.onProgress(Math.min(received / size, 1));
  }
  const bytes = new input.win.Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.addEventListener("upgradeneeded", () => request.result.createObjectStore(STORE));
    request.addEventListener("success", () => resolve(request.result));
    request.addEventListener("error", () => resolve(null));
  });
}

function idb<T>(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
) {
  return new Promise<T | undefined>((resolve) => {
    const request = run(db.transaction(STORE, mode).objectStore(STORE));
    request.addEventListener("success", () => resolve(request.result));
    request.addEventListener("error", () => resolve(undefined));
  });
}

type FigcraftClient = NonNullable<ReturnType<typeof useHostRuntimeClient>>;

async function loadAsset(
  client: FigcraftClient,
  db: IDBDatabase | null,
  version: string,
  { file, hostName }: EditorBuildFile,
): Promise<Uint8Array> {
  const key = `${version}/${hostName}/${file.sha256}`;
  if (db) {
    const cached = await idb<Uint8Array>(db, "readonly", (store) => store.get(key));
    if (cached && cached.byteLength === file.size) return cached;
  }
  const bytes = new Uint8Array(file.size);
  for (let offset = 0; offset < file.size; offset += SLICE) {
    const payload = await client.figcraft(
      "figcraft.web.get_asset.request",
      { name: hostName, offset, length: SLICE },
      { timeout: 120_000 },
    );
    if (payload.error || !payload.bytesBase64) throw new Error(payload.error ?? "No bytes");
    bytes.set(base64ToBytes(payload.bytesBase64), offset);
  }
  if (db) await idb(db, "readwrite", (store) => store.put(bytes, key));
  return bytes;
}

/** The open page of a Figma file kept page by page (see `pagedRef`). */
interface Paged {
  page: string;
  pages: string[];
  part: number | null;
}

const TYPES: Record<string, string> = {
  js: "text/javascript",
  wasm: "application/wasm",
  html: "text/html",
};

async function buildSrcdoc(
  client: FigcraftClient,
  hostVersion: string,
  hostFiles: FigcraftWebFile[],
  dark: boolean,
  theme: FigcraftHostTheme | null,
  urls: string[],
  onProgress: (fraction: number) => void,
): Promise<string> {
  const origin = window.location.origin;
  const [manifest, threads] = await Promise.all([
    fetchBundledManifest(origin),
    probeWasmThreads(window),
  ]);
  const build = resolveEditorBuild({
    manifest,
    hostFiles,
    hostVersion,
    threads,
    cores: navigator.hardwareConcurrency,
  });
  if (!build) throw new Error("This host has no FigCraft editor build for this browser.");
  const db = build.source === "host" ? await openDb() : null;
  const files = build.files;
  const total = files.reduce((sum, entry) => sum + entry.file.size, 0) || 1;
  let loaded = 0;
  const load = async (entry: EditorBuildFile) => {
    const bytes =
      build.source === "bundle"
        ? await fetchBundledFile(origin, build.build, entry.file)
        : await loadAsset(client, db, build.version, entry);
    loaded += entry.file.size;
    onProgress(loaded / total);
    return bytes;
  };
  const index = files.find((entry) => entry.file.name === "index.html");
  if (!index) throw new Error("The FigCraft web build has no index.html.");
  const decoder = new TextDecoder();
  const indexHtml = decoder.decode(await load(index));
  const entry = bundleEntry(indexHtml);
  const blobUrls: Record<string, string> = {};
  const blobFor = (bytes: Uint8Array | string, name: string) => {
    const type = TYPES[name.split(".").pop() ?? ""] ?? "application/octet-stream";
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
    urls.push(url);
    return url;
  };
  // Leaf scripts first (snippets), then the glue with its imports pointed at their blob URLs.
  const scripts = files.filter((script) => script.file.name.endsWith(".js"));
  for (const script of scripts.filter((one) => one.file.name !== entry.glue)) {
    const text = decoder.decode(await load(script));
    blobUrls[script.file.name] = blobFor(text, script.file.name);
  }
  const glueFile = files.find((one) => one.file.name === entry.glue);
  const wasmFile = files.find((one) => one.file.name === entry.wasm);
  if (!glueFile || !wasmFile) throw new Error("The FigCraft web build is incomplete.");
  const glue = withControl(rewriteImports(decoder.decode(await load(glueFile)), blobUrls));
  const glueUrl = blobFor(glue, glueFile.file.name);
  const wasmUrl = blobFor(await load(wasmFile), wasmFile.file.name);
  return editorDocument({ indexHtml, glueUrl, wasmUrl, dark, threads: build.threads, theme });
}

/** The editor's window, where the build put its exports (`window.wasmBindings`). */
interface EditorWindow {
  wasmBindings?: { figcraftSetTheme?: (json: string) => string };
}

/** Hands the app's theme to `onTheme` whenever it changes (`withUnistyles`, not the banned hook). */
function ThemeSink(props: {
  colors: FigcraftHostColors;
  colorScheme: "light" | "dark";
  onTheme: (theme: FigcraftHostTheme) => void;
}) {
  const { colors, colorScheme, onTheme } = props;
  useEffect(() => {
    onTheme(figcraftHostTheme(colors, colorScheme));
  }, [colors, colorScheme, onTheme]);
  return null;
}

const EditorTheme = withUnistyles(ThemeSink, (theme: Theme) => ({
  colors: theme.colors,
  colorScheme: theme.colorScheme,
}));

export function FigcraftEditorFrame({
  serverId,
  file,
  webFiles,
  version,
  dark,
  page = null,
  part = null,
  reloadToken,
  onDirty,
  onSaved,
  onSaveFailed,
  onReady,
  onEditor,
}: EditorFrameProps) {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(serverId);
  const httpTarget = useDaemonHttpTarget(serverId);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const [srcdoc, setSrcdoc] = useState<string | null>(null);
  /** The "Opening…" cover's percentage; null once FigCraft has the design. */
  const [opening, setOpening] = useState<number | null>(0);
  const [failure, setFailure] = useState<string | null>(null);
  const mtimeRef = useRef<number | null>(file.mtime_ms);
  // The clicked page applies to the first open; Reload opens the file as it is on disk.
  const pageRef = useRef<{ page: string | null; part: number | null }>({ page, part });
  /**
   * A Figma file kept page by page (spec 48.2c): the page whose document is open (and its part,
   * for a page kept in parts, spec 48.2a) and every page's name. FigCraft opens one page's
   * document at a time; picking another page in its page list opens that page's document.
   */
  const pagedRef = useRef<Paged | null>(null);
  const dirtyRef = useRef(false);
  const readyRef = useRef(false);
  const callbacks = useRef({ onDirty, onSaved, onSaveFailed, onReady, onEditor });
  callbacks.current = { onDirty, onSaved, onSaveFailed, onReady, onEditor };
  // The theme applies live (figcraftSetTheme); the page is built with the one current then.
  const themeRef = useRef<FigcraftHostTheme | null>(null);
  const darkRef = useRef(dark);
  darkRef.current = dark;
  const onTheme = useCallback((next: FigcraftHostTheme) => {
    themeRef.current = next;
    const win = frameRef.current?.contentWindow as EditorWindow | null | undefined;
    win?.wasmBindings?.figcraftSetTheme?.(JSON.stringify(next));
  }, []);

  // Build the page once per host and version (the theme changes live, see onTheme).
  useEffect(() => {
    if (!client) return undefined;
    let cancelled = false;
    const urls: string[] = [];
    setSrcdoc(null);
    setFailure(null);
    setOpening(0);
    buildSrcdoc(client, version, webFiles, darkRef.current, themeRef.current, urls, (fraction) => {
      if (!cancelled) setOpening(Math.round(fraction * ASSETS_SHARE));
    })
      .then((html) => {
        if (!cancelled) setSrcdoc(html);
        return html;
      })
      .catch((error: unknown) => {
        if (!cancelled) setFailure(errorText(error));
      });
    return () => {
      cancelled = true;
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, [client, version, webFiles]);

  // Send the design whenever the frame is ready, the file changes, or Reload is pressed.
  useEffect(() => {
    if (!client || !srcdoc) return undefined;
    const frame = frameRef.current;
    if (!frame) return undefined;
    let cancelled = false;
    let detach: (() => void) | null = null;
    let watchTimer: ReturnType<typeof setTimeout> | null = null;
    let unwatchPages: (() => void) | null = null;
    let switching = false;
    const savedWaiters = new Set<(ok: boolean) => void>();
    const sendFile = async (
      canvas: HTMLCanvasElement,
      win: Window & typeof globalThis,
      pageOverride: string | null = null,
    ) => {
      setOpening((current) => Math.max(current ?? 0, ASSETS_SHARE));
      const clicked = pageOverride ? { page: pageOverride, part: null } : pageRef.current;
      pageRef.current = { page: null, part: null };
      const control = controlOf(win);
      const read = await readDesign({
        win,
        page: clicked.page,
        part: clicked.part,
        control: control !== null,
      });
      if (cancelled) return;
      if (!read) return;
      mtimeRef.current = read.mtime_ms;
      pagedRef.current = read.paged;
      setOpening(ASSETS_SHARE + BYTES_SHARE);
      canvas.dispatchEvent(
        new win.CustomEvent(FIGCRAFT_EVENTS.open, {
          detail: { name: read.name, bytes: read.bytes },
        }),
      );
      if (control) {
        const opened = await waitForDocument(win, {
          timeoutMs: OPEN_TIMEOUT_MS,
          isCancelled: () => cancelled,
        });
        if (cancelled) return;
        // The clicked page, chosen in the editor (the file is never rewritten for it).
        const index = read.pageInEditor
          ? (opened?.pages ?? []).findIndex((entry) => entry.name === read.pageInEditor)
          : -1;
        if (index > 0) await control.execute("page.select", { index }).catch(() => undefined);
      }
      if (!cancelled) setOpening(null);
      if (control && read.paged) watchPages(canvas, win);
      if (control && !cancelled)
        callbacks.current.onEditor?.({
          execute: (command, params) => control.execute(command, params ?? {}),
          page: read.paged?.page ?? null,
          openPage: async (name) => {
            const paged = pagedRef.current;
            if (cancelled || switching || !paged?.pages.includes(name)) return false;
            if (paged.page === name) return true;
            await switchPage(canvas, win, name);
            return pagedRef.current?.page === name;
          },
          onInput: (listener) => {
            // Wheel too: panning and zooming are how following stops (spec 48.2e).
            const events = ["pointerup", "keyup", "wheel"] as const;
            for (const name of events)
              win.addEventListener(name, listener, { capture: true, passive: true });
            return () => {
              for (const name of events) win.removeEventListener(name, listener, { capture: true });
            };
          },
        });
    };
    /**
     * Follows FigCraft's page list: another page picked there opens that page's document. Checked
     * once after each click or key press in the editor, never on a timer.
     */
    const watchPages = (canvas: HTMLCanvasElement, win: Window & typeof globalThis) => {
      unwatchPages?.();
      const check = async () => {
        watchTimer = null;
        const control = controlOf(win);
        const paged = pagedRef.current;
        if (cancelled || switching || !control || !paged) return;
        const inspected = await control
          .request("document.inspect", { depth: 0, fields: ["name"] })
          .catch(() => null);
        const wanted = currentPageName(inspected as Parameters<typeof currentPageName>[0]);
        if (!cancelled && wanted && wanted !== paged.page && paged.pages.includes(wanted))
          await switchPage(canvas, win, wanted);
      };
      const onInput = () => {
        if (watchTimer) clearTimeout(watchTimer);
        watchTimer = setTimeout(() => void check(), PAGE_CHECK_AFTER_INPUT_MS);
      };
      win.addEventListener("pointerup", onInput, true);
      win.addEventListener("keyup", onInput, true);
      unwatchPages = () => {
        win.removeEventListener("pointerup", onInput, true);
        win.removeEventListener("keyup", onInput, true);
        unwatchPages = null;
      };
    };
    /** Saves the page left (when changed), closes its tab and opens `next`'s document. */
    const switchPage = async (
      canvas: HTMLCanvasElement,
      win: Window & typeof globalThis,
      next: string,
    ) => {
      const control = controlOf(win);
      if (!control) return;
      switching = true;
      try {
        if (dirtyRef.current) {
          const saved = new Promise<boolean>((resolve) => {
            savedWaiters.add(resolve);
            setTimeout(() => resolve(false), SWITCH_SAVE_TIMEOUT_MS);
          });
          await control.execute("file.save").catch(() => undefined);
          if (!(await saved) || cancelled) {
            // Not saved: stay on the page, FigCraft keeps the changes.
            const left = pagedRef.current?.page;
            const doc = (await control
              .request("document.inspect", { depth: 0, fields: ["name"] })
              .catch(() => null)) as { pages?: { id?: unknown; name?: string }[] } | null;
            const index = (doc?.pages ?? []).findIndex((entry) => entry.name === left);
            if (index >= 0) await control.execute("page.select", { index }).catch(() => undefined);
            return;
          }
        }
        setOpening(ASSETS_SHARE);
        callbacks.current.onEditor?.(null);
        await control.execute("file.close", { force: true }).catch(() => undefined);
        if (!cancelled) await sendFile(canvas, win, next);
      } finally {
        switching = false;
      }
    };
    /**
     * The design's bytes: streamed over HTTP on a direct connection (spec 48.2c; the page is then
     * picked in the editor), else base64 over the session (relay, SSH; the daemon prepares the
     * page). A stream that fails falls back to the session.
     */
    const readDesign = async (input: {
      win: Window & typeof globalThis;
      page: string | null;
      part: number | null;
      control: boolean;
    }): Promise<{
      name: string;
      bytes: Uint8Array;
      mtime_ms: number | null;
      pageInEditor: string | null;
      paged: Paged | null;
    } | null> => {
      const target = httpTarget();
      const pagedOf = (payload: {
        page?: string | null;
        pages?: string[] | null;
        part?: number | null;
      }): Paged | null =>
        payload.page && payload.pages
          ? { page: payload.page, pages: payload.pages, part: payload.part ?? null }
          : null;
      if (target?.baseUrl && (input.control || !input.page)) {
        // A paged Figma copy streams the page's own document (made on its first open, which can
        // take a while for a big page); any other design streams whole.
        const payload = await client.figcraft(
          "figcraft.files.read.request",
          { path: file.path, stream: true, page: input.page, part: input.part },
          { timeout: 600_000 },
        );
        if (!payload.error && payload.downloadToken) {
          const url = new URL("/api/files/download", target.baseUrl);
          url.searchParams.set("token", payload.downloadToken);
          try {
            const bytes = await streamDesign({
              url: url.toString(),
              authHeader: target.authHeader,
              size: payload.size ?? null,
              win: input.win,
              onProgress: (fraction) => {
                if (!cancelled) setOpening(ASSETS_SHARE + Math.round(fraction * BYTES_SHARE));
              },
            });
            const paged = pagedOf(payload);
            return {
              name: payload.name,
              bytes,
              mtime_ms: payload.mtime_ms,
              pageInEditor: paged ? paged.page : input.page,
              paged,
            };
          } catch {
            // The session path below.
          }
        } else if (!payload.error && payload.bytesBase64) {
          // A daemon from before streaming answers with the bytes.
          const bytes = new input.win.Uint8Array(base64ToBytes(payload.bytesBase64));
          const paged = pagedOf(payload);
          return {
            name: payload.name,
            bytes,
            mtime_ms: payload.mtime_ms,
            pageInEditor: paged ? paged.page : input.page,
            paged,
          };
        }
      }
      const payload = await client.figcraft(
        "figcraft.files.read.request",
        { path: file.path, page: input.page, part: input.part },
        { timeout: 600_000 },
      );
      if (payload.error || !payload.bytesBase64) {
        setFailure(payload.error ?? t("figcraft.editor.readFailed"));
        return null;
      }
      // Built in the frame's realm, so FigCraft's `instanceof Uint8Array` check passes.
      const bytes = new input.win.Uint8Array(base64ToBytes(payload.bytesBase64));
      const paged = pagedOf(payload);
      return {
        name: payload.name,
        bytes,
        mtime_ms: payload.mtime_ms,
        pageInEditor: paged?.page ?? null,
        paged,
      };
    };
    const attach = () => {
      const win = frame.contentWindow as (Window & typeof globalThis) | null;
      const canvas = frame.contentDocument?.getElementById(
        "figcraft_canvas",
      ) as HTMLCanvasElement | null;
      if (!win || !canvas) return;
      const onReadyEvent = () => {
        readyRef.current = true;
        callbacks.current.onReady?.();
        void sendFile(canvas, win);
      };
      const onDirtyEvent = (event: Event) => {
        const detail = (event as CustomEvent<{ dirty?: boolean }>).detail;
        dirtyRef.current = detail?.dirty === true;
        callbacks.current.onDirty(detail?.dirty === true);
      };
      const onFailedEvent = (event: Event) => {
        const detail = (event as CustomEvent<{ error?: string; id?: string }>).detail;
        // A save FigCraft gave up on was already reported when the write failed.
        if (!detail?.id) setFailure(detail?.error ?? t("figcraft.editor.startFailed"));
      };
      const onSaveEvent = (event: Event) => {
        const save = readSave((event as CustomEvent).detail);
        if (!save) return;
        if (!save.id) {
          // Copies and exports (PNG, SVG, .fig): hand them to the browser as a download.
          const url = URL.createObjectURL(new Blob([save.bytes as BlobPart]));
          const link = document.createElement("a");
          link.href = url;
          link.download = save.name;
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 10_000);
          return;
        }
        const target = save.saveAs ? saveAsPath(file.path, save.name) : file.path;
        if (!target) {
          callbacks.current.onSaveFailed(save.name, t("figcraft.editor.saveAsExtension"));
          return;
        }
        const settle = (ok: boolean) => {
          for (const waiter of savedWaiters) waiter(ok);
          savedWaiters.clear();
        };
        const paged = save.saveAs ? null : pagedRef.current;
        void client
          .figcraft("figcraft.files.write.request", {
            path: target,
            bytesBase64: bytesToBase64(save.bytes),
            expectedMtime_ms: save.saveAs ? null : mtimeRef.current,
            ...(paged ? { page: paged.page, part: paged.part } : {}),
          })
          .then((payload) => {
            if (payload.error) {
              // No `figcraft:saved`: FigCraft keeps the changes unsaved and says so after 30 s.
              callbacks.current.onSaveFailed(save.name, payload.error);
              settle(false);
              return payload;
            }
            mtimeRef.current = payload.mtime_ms;
            dirtyRef.current = false;
            settle(true);
            canvas.dispatchEvent(
              new win.CustomEvent(FIGCRAFT_EVENTS.saved, { detail: { id: save.id } }),
            );
            callbacks.current.onSaved(payload.mtime_ms, target);
            return payload;
          })
          .catch((error: unknown) => {
            callbacks.current.onSaveFailed(save.name, errorText(error));
            settle(false);
          });
      };
      canvas.addEventListener(FIGCRAFT_EVENTS.ready, onReadyEvent);
      canvas.addEventListener(FIGCRAFT_EVENTS.dirty, onDirtyEvent);
      canvas.addEventListener(FIGCRAFT_EVENTS.failed, onFailedEvent);
      canvas.addEventListener(FIGCRAFT_EVENTS.save, onSaveEvent);
      if (readyRef.current) void sendFile(canvas, win);
      detach = () => {
        canvas.removeEventListener(FIGCRAFT_EVENTS.ready, onReadyEvent);
        canvas.removeEventListener(FIGCRAFT_EVENTS.dirty, onDirtyEvent);
        canvas.removeEventListener(FIGCRAFT_EVENTS.failed, onFailedEvent);
        canvas.removeEventListener(FIGCRAFT_EVENTS.save, onSaveEvent);
      };
    };
    if (frame.contentDocument?.getElementById("figcraft_canvas")) attach();
    const onLoad = () => {
      readyRef.current = false;
      detach?.();
      attach();
    };
    frame.addEventListener("load", onLoad);
    return () => {
      cancelled = true;
      callbacks.current.onEditor?.(null);
      if (watchTimer) clearTimeout(watchTimer);
      unwatchPages?.();
      frame.removeEventListener("load", onLoad);
      detach?.();
    };
  }, [client, file.path, httpTarget, reloadToken, srcdoc, t]);

  const themeSink = <EditorTheme onTheme={onTheme} />;
  if (failure)
    return (
      <View style={styles.center} testID="figcraft-editor-failed">
        {themeSink}
        <Text style={styles.error}>{t("figcraft.editor.failed", { reason: failure })}</Text>
      </View>
    );
  const cover =
    opening === null ? null : (
      <View style={styles.cover} testID="figcraft-editor-opening">
        <Text style={styles.coverText} numberOfLines={1}>
          {t("figcraft.editor.opening", { file: file.name, percent: `${opening}%` })}
        </Text>
        <View style={styles.track}>
          <View style={[styles.fill, { width: `${opening}%` }]} />
        </View>
      </View>
    );
  if (!srcdoc)
    return (
      <View style={styles.center} testID="figcraft-editor-loading">
        {themeSink}
        {cover}
      </View>
    );
  // No sandbox: the frame must keep the app's origin so the app reaches its canvas (spec 48.2),
  // and a sandbox with allow-scripts plus allow-same-origin would protect nothing.
  return (
    <View style={styles.frameHost}>
      {themeSink}
      {/* oxlint-disable-next-line react/iframe-missing-sandbox */}
      {createElement("iframe", {
        ref: frameRef,
        srcDoc: srcdoc,
        title: file.name,
        "data-testid": "figcraft-editor-frame",
        style: { border: 0, width: "100%", height: "100%", display: "block", flex: 1 },
      })}
      {cover}
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: theme.spacing[6] },
  frameHost: { flex: 1, position: "relative" },
  cover: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
    gap: theme.spacing[3],
    padding: theme.spacing[6],
    backgroundColor: theme.colors.surface0,
  },
  coverText: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm },
  track: {
    width: 240,
    height: 4,
    borderRadius: 2,
    overflow: "hidden",
    backgroundColor: theme.colors.surface2,
  },
  fill: { height: 4, backgroundColor: theme.colors.accent },
  muted: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm },
  error: { color: theme.colors.destructive, fontSize: theme.fontSize.sm, textAlign: "center" },
}));
