import { createElement, useCallback, useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import type { FigcraftWebFile } from "@jagentdesk/protocol/figcraft/rpc-schemas";
import {
  useHostRuntimeClient,
  type Theme,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { base64ToBytes, bytesToBase64, errorText } from "./data";
import {
  FIGCRAFT_EVENTS,
  bundleEntry,
  editorDocument,
  readSave,
  rewriteImports,
  saveAsPath,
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
  const load = (entry: EditorBuildFile) =>
    build.source === "bundle"
      ? fetchBundledFile(origin, build.build, entry.file)
      : loadAsset(client, db, build.version, entry);
  const files = build.files;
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
  const glue = rewriteImports(decoder.decode(await load(glueFile)), blobUrls);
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
  reloadToken,
  onDirty,
  onSaved,
  onSaveFailed,
  onReady,
}: EditorFrameProps) {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(serverId);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const [srcdoc, setSrcdoc] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const mtimeRef = useRef<number | null>(file.mtime_ms);
  // The clicked page applies to the first open; Reload opens the file as it is on disk.
  const pageRef = useRef<string | null>(page);
  const readyRef = useRef(false);
  const callbacks = useRef({ onDirty, onSaved, onSaveFailed, onReady });
  callbacks.current = { onDirty, onSaved, onSaveFailed, onReady };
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
    buildSrcdoc(client, version, webFiles, darkRef.current, themeRef.current, urls)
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
    const sendFile = async (canvas: HTMLCanvasElement, win: Window & typeof globalThis) => {
      const payload = await client.figcraft(
        "figcraft.files.read.request",
        { path: file.path, page: pageRef.current },
        { timeout: 120_000 },
      );
      pageRef.current = null;
      if (cancelled) return;
      if (payload.error || !payload.bytesBase64) {
        setFailure(payload.error ?? t("figcraft.editor.readFailed"));
        return;
      }
      mtimeRef.current = payload.mtime_ms;
      // Built in the frame's realm, so FigCraft's `instanceof Uint8Array` check passes.
      const bytes = new win.Uint8Array(base64ToBytes(payload.bytesBase64));
      canvas.dispatchEvent(
        new win.CustomEvent(FIGCRAFT_EVENTS.open, { detail: { name: payload.name, bytes } }),
      );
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
        void client
          .figcraft("figcraft.files.write.request", {
            path: target,
            bytesBase64: bytesToBase64(save.bytes),
            expectedMtime_ms: save.saveAs ? null : mtimeRef.current,
          })
          .then((payload) => {
            if (payload.error) {
              // No `figcraft:saved`: FigCraft keeps the changes unsaved and says so after 30 s.
              callbacks.current.onSaveFailed(save.name, payload.error);
              return payload;
            }
            mtimeRef.current = payload.mtime_ms;
            canvas.dispatchEvent(
              new win.CustomEvent(FIGCRAFT_EVENTS.saved, { detail: { id: save.id } }),
            );
            callbacks.current.onSaved(payload.mtime_ms, target);
            return payload;
          })
          .catch((error: unknown) => callbacks.current.onSaveFailed(save.name, errorText(error)));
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
      frame.removeEventListener("load", onLoad);
      detach?.();
    };
  }, [client, file.path, reloadToken, srcdoc, t]);

  const themeSink = <EditorTheme onTheme={onTheme} />;
  if (failure)
    return (
      <View style={styles.center} testID="figcraft-editor-failed">
        {themeSink}
        <Text style={styles.error}>{t("figcraft.editor.failed", { reason: failure })}</Text>
      </View>
    );
  if (!srcdoc)
    return (
      <View style={styles.center} testID="figcraft-editor-loading">
        {themeSink}
        <Text style={styles.muted}>{t("figcraft.editor.loading")}</Text>
      </View>
    );
  // No sandbox: the frame must keep the app's origin so the app reaches its canvas (spec 48.2),
  // and a sandbox with allow-scripts plus allow-same-origin would protect nothing.
  return (
    <>
      {themeSink}
      {/* oxlint-disable-next-line react/iframe-missing-sandbox */}
      {createElement("iframe", {
        ref: frameRef,
        srcDoc: srcdoc,
        title: file.name,
        "data-testid": "figcraft-editor-frame",
        style: { border: 0, width: "100%", height: "100%", display: "block", flex: 1 },
      })}
    </>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: theme.spacing[6] },
  muted: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm },
  error: { color: theme.colors.destructive, fontSize: theme.fontSize.sm, textAlign: "center" },
}));
