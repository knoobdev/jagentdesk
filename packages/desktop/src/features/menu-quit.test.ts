import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { name: "JAgentDesk", on: vi.fn() },
  BrowserWindow: { getFocusedWindow: vi.fn(), fromWebContents: vi.fn() },
  ipcMain: { handle: vi.fn() },
  Menu: { buildFromTemplate: vi.fn(), setApplicationMenu: vi.fn() },
}));
vi.mock("./browser-webviews/index.js", () => ({
  getActiveJAgentDeskBrowserWebContentsForHostWindow: vi.fn(),
}));

const { buildApplicationMenuTemplate, QUIT_AND_STOP_DAEMON_LABEL } = await import("./menu.js");

describe("Quit and stop the daemon (ADR-0075 §4)", () => {
  it("sits next to Quit and runs its own handler", () => {
    const onQuitAndStopDaemon = vi.fn();
    const template = buildApplicationMenuTemplate(
      { onNewWindow: vi.fn(), onQuitAndStopDaemon },
      false,
    );
    const items = template.flatMap((menu) =>
      Array.isArray(menu.submenu) ? (menu.submenu as Electron.MenuItemConstructorOptions[]) : [],
    );
    const quitIndex = items.findIndex((item) => item.role === "quit");
    const item = items[quitIndex + 1];
    if (!item) throw new Error("No item after Quit");
    expect(item.label).toBe(QUIT_AND_STOP_DAEMON_LABEL);
    (item.click as () => void)();
    expect(onQuitAndStopDaemon).toHaveBeenCalledTimes(1);
  });
});
