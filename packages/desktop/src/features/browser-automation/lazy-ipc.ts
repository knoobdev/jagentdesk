import { ipcMain } from "electron";

/**
 * Agentic-browser automation in the main process: the snapshot engine, CDP input, screencast and
 * the request schemas load on the first automation command, not at launch (spec 47.1). Most
 * sessions never drive a browser tab. `main-module-graph.test.ts` keeps `ipc.ts` out of the
 * eager graph.
 */
type BrowserAutomationRuntime = typeof import("./ipc.js");

const BROWSER_AUTOMATION_COMMAND_CHANNEL = "jagentdesk:browser:execute-automation-command";

let runtime: BrowserAutomationRuntime | null = null;
let loading: Promise<BrowserAutomationRuntime> | null = null;

function loadRuntime(): Promise<BrowserAutomationRuntime> {
  loading ??= import("./ipc.js").then((loaded) => {
    runtime = loaded;
    return loaded;
  });
  return loading;
}

/** A phone or the web app is watching this tab (spec 04 §27f); it must not sleep. */
export function isBrowserScreencastRunning(browserId: string): boolean {
  // A screencast starts through an automation command, so none runs before the runtime loads.
  return runtime?.isBrowserScreencastRunning(browserId) ?? false;
}

export function registerBrowserAutomationIpc(): void {
  ipcMain.handle(
    BROWSER_AUTOMATION_COMMAND_CHANNEL,
    async (event, rawRequest: unknown, rawContext: unknown) => {
      const { handleBrowserAutomationCommand } = await loadRuntime();
      return await handleBrowserAutomationCommand(event, rawRequest, rawContext);
    },
  );
}
