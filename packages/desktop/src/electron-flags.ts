// Chromium switches the desktop app sets before `app.whenReady()`.
//
// `SharedArrayBuffer` is always on: FigCraft's threaded editor (ADR-0088) needs a shared
// WebAssembly memory in its srcdoc frame, and Electron never makes a page `crossOriginIsolated`
// (COOP/COEP are enforced but the page stays NotIsolated; spike Q3). The switch is process-wide,
// so agent-browser `<webview>` guests get SharedArrayBuffer too (docs/figcraft.md).
//
// JAGENTDESK_ELECTRON_FLAGS adds switches for debugging rendering issues (e.g. "--disable-gpu
// --ozone-platform=x11"). The last `appendSwitch` of a key wins, so its `--enable-features` are
// merged into the app's instead of replacing them.

const APP_FEATURES = ["SharedArrayBuffer"];

export type ElectronSwitch = [key: string, value: string | undefined];

export function electronSwitches(flags: string | undefined): ElectronSwitch[] {
  const features = new Set(APP_FEATURES);
  const switches: ElectronSwitch[] = [];
  for (const token of flags?.trim().split(/\s+/).filter(Boolean) ?? []) {
    const [key, ...rest] = token.replace(/^--/, "").split("=");
    const value = rest.join("=");
    if (key === "enable-features") {
      for (const feature of value.split(",").filter(Boolean)) features.add(feature);
    } else {
      switches.push([key, value || undefined]);
    }
  }
  switches.push(["enable-features", [...features].join(",")]);
  return switches;
}
