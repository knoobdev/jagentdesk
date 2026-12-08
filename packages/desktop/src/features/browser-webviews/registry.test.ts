import { describe, expect, it } from "vitest";
import { JAgentDeskBrowserWebviewRegistry } from "./registry.js";

const SERVER_A = "server-a";
const SERVER_B = "server-b";

describe("JAgentDeskBrowserWebviewRegistry", () => {
  it("notifies subscribers when registrations or workspaces change", () => {
    const registry = new JAgentDeskBrowserWebviewRegistry();
    let changes = 0;
    const unsubscribe = registry.subscribe(() => {
      changes += 1;
    });

    registry.registerWebContents({
      webContentsId: 11,
      browserId: "browser-a",
      hostWebContentsId: 1,
    });
    registry.registerWebContents({
      webContentsId: 11,
      browserId: "browser-a",
      hostWebContentsId: 1,
    });
    registry.registerWorkspace({
      browserId: "browser-a",
      serverId: SERVER_A,
      workspaceId: "workspace-a",
    });
    registry.registerWorkspace({
      browserId: "browser-a",
      serverId: SERVER_A,
      workspaceId: "workspace-a",
    });
    expect(changes).toBe(2);
    expect(registry.listRegistrations()).toEqual([
      { webContentsId: 11, browserId: "browser-a", hostWebContentsId: 1 },
    ]);

    registry.unregisterWebContents(11);
    expect(changes).toBe(3);
    unsubscribe();
    registry.registerWebContents({
      webContentsId: 12,
      browserId: "browser-b",
      hostWebContentsId: 1,
    });
    expect(changes).toBe(3);
  });

  it("keeps one authoritative webContents target per host and browser", () => {
    const registry = new JAgentDeskBrowserWebviewRegistry();

    registry.registerWebContents({
      webContentsId: 1,
      browserId: "browser-a",
      hostWebContentsId: 101,
    });
    registry.registerWorkspace({
      browserId: "browser-a",
      serverId: SERVER_A,
      workspaceId: "workspace-a",
    });
    registry.setWorkspaceActiveBrowser({
      hostWebContentsId: 101,
      serverId: SERVER_A,
      workspaceId: "workspace-a",
      browserId: "browser-a",
    });
    registry.registerWebContents({
      webContentsId: 2,
      browserId: "browser-a",
      hostWebContentsId: 101,
    });

    expect(registry.getBrowserIdForWebContents(1)).toBeNull();
    expect(registry.getBrowserIdForWebContents(2)).toBe("browser-a");
    expect(registry.getRegistrationForWebContents(2)).toEqual({
      browserId: "browser-a",
      hostWebContentsId: 101,
    });
    expect(registry.getWebContentsIdForBrowserInHostWindow(101, "browser-a")).toBe(2);
    expect(registry.getScope("browser-a")).toEqual({
      serverId: SERVER_A,
      workspaceId: "workspace-a",
    });
    expect(registry.getActiveBrowserIdForHostWindow(101)).toBe("browser-a");
  });

  it("keeps the active browser when the same guest registers again", () => {
    const registry = new JAgentDeskBrowserWebviewRegistry();

    registry.registerWebContents({
      webContentsId: 1,
      browserId: "browser-a",
      hostWebContentsId: 101,
    });
    registry.setWorkspaceActiveBrowser({
      hostWebContentsId: 101,
      serverId: SERVER_A,
      workspaceId: "workspace-a",
      browserId: "browser-a",
    });

    registry.registerWebContents({
      webContentsId: 1,
      browserId: "browser-a",
      hostWebContentsId: 101,
    });

    expect(
      registry.getActiveBrowserIdForWorkspaceInHostWindow(101, {
        serverId: SERVER_A,
        workspaceId: "workspace-a",
      }),
    ).toBe("browser-a");
    expect(registry.getWebContentsIdForBrowserInHostWindow(101, "browser-a")).toBe(1);
  });

  it("ignores stale destroy events after a duplicate browserId moved", () => {
    const registry = new JAgentDeskBrowserWebviewRegistry();

    registry.registerWebContents({
      webContentsId: 1,
      browserId: "browser-a",
      hostWebContentsId: 101,
    });
    registry.registerWebContents({
      webContentsId: 2,
      browserId: "browser-a",
      hostWebContentsId: 101,
    });
    registry.unregisterWebContents(1);

    expect(registry.getWebContentsIdForBrowserInHostWindow(101, "browser-a")).toBe(2);
  });

  it("returns the active browser only from the requested host window", () => {
    const registry = new JAgentDeskBrowserWebviewRegistry();

    registry.registerWebContents({
      webContentsId: 11,
      browserId: "browser-first-window",
      hostWebContentsId: 101,
    });
    registry.registerWebContents({
      webContentsId: 22,
      browserId: "browser-second-window",
      hostWebContentsId: 202,
    });
    registry.setWorkspaceActiveBrowser({
      hostWebContentsId: 101,
      serverId: SERVER_A,
      workspaceId: "workspace-a",
      browserId: "browser-first-window",
    });
    registry.setWorkspaceActiveBrowser({
      hostWebContentsId: 202,
      serverId: SERVER_A,
      workspaceId: "workspace-a",
      browserId: "browser-second-window",
    });

    expect(registry.getActiveBrowserIdForHostWindow(101)).toBe("browser-first-window");
    expect(registry.getActiveBrowserIdForHostWindow(202)).toBe("browser-second-window");
    expect(
      registry.getActiveBrowserIdForWorkspaceInHostWindow(101, {
        serverId: SERVER_A,
        workspaceId: "workspace-a",
      }),
    ).toBe("browser-first-window");
    expect(
      registry.getActiveBrowserIdForWorkspaceInHostWindow(202, {
        serverId: SERVER_A,
        workspaceId: "workspace-a",
      }),
    ).toBe("browser-second-window");
  });

  it("keeps active updates and clears inside their owning host window", () => {
    const registry = new JAgentDeskBrowserWebviewRegistry();

    registry.registerWebContents({
      webContentsId: 11,
      browserId: "browser-first-window",
      hostWebContentsId: 101,
    });
    registry.registerWebContents({
      webContentsId: 22,
      browserId: "browser-second-window",
      hostWebContentsId: 202,
    });
    registry.setWorkspaceActiveBrowser({
      hostWebContentsId: 101,
      serverId: SERVER_A,
      workspaceId: "workspace-a",
      browserId: "browser-first-window",
    });
    registry.setWorkspaceActiveBrowser({
      hostWebContentsId: 202,
      serverId: SERVER_A,
      workspaceId: "workspace-a",
      browserId: "browser-second-window",
    });

    registry.setWorkspaceActiveBrowser({
      hostWebContentsId: 101,
      serverId: SERVER_A,
      workspaceId: "workspace-a",
      browserId: "browser-second-window",
    });
    registry.setWorkspaceActiveBrowser({
      hostWebContentsId: 101,
      serverId: SERVER_A,
      workspaceId: "workspace-a",
      browserId: null,
    });

    expect(registry.getActiveBrowserIdForHostWindow(101)).toBeNull();
    expect(registry.getActiveBrowserIdForHostWindow(202)).toBe("browser-second-window");
  });

  it("keeps same-browser active references in separate host windows", () => {
    const registry = new JAgentDeskBrowserWebviewRegistry();

    registry.registerWebContents({
      webContentsId: 11,
      browserId: "browser-a",
      hostWebContentsId: 101,
    });
    registry.setWorkspaceActiveBrowser({
      hostWebContentsId: 101,
      serverId: SERVER_A,
      workspaceId: "workspace-a",
      browserId: "browser-a",
    });
    registry.registerWebContents({
      webContentsId: 22,
      browserId: "browser-a",
      hostWebContentsId: 202,
    });
    registry.setWorkspaceActiveBrowser({
      hostWebContentsId: 202,
      serverId: SERVER_A,
      workspaceId: "workspace-a",
      browserId: "browser-a",
    });

    expect(registry.getActiveBrowserIdForHostWindow(101)).toBe("browser-a");
    expect(registry.getActiveBrowserIdForHostWindow(202)).toBe("browser-a");
    expect(registry.getWebContentsIdForBrowserInHostWindow(101, "browser-a")).toBe(11);
    expect(registry.getWebContentsIdForBrowserInHostWindow(202, "browser-a")).toBe(22);
  });

  it("removes only the closing host's same-browser guest", () => {
    const registry = new JAgentDeskBrowserWebviewRegistry();

    registry.registerWebContents({
      webContentsId: 11,
      browserId: "browser-a",
      hostWebContentsId: 101,
    });
    registry.registerWebContents({
      webContentsId: 22,
      browserId: "browser-a",
      hostWebContentsId: 202,
    });

    registry.unregisterHostWebContents(101);

    expect(registry.getRegistrationForWebContents(11)).toBeNull();
    expect(registry.getWebContentsIdForBrowserInHostWindow(101, "browser-a")).toBeNull();
    expect(registry.getRegistrationForWebContents(22)).toEqual({
      browserId: "browser-a",
      hostWebContentsId: 202,
    });
    expect(registry.getWebContentsIdForBrowserInHostWindow(202, "browser-a")).toBe(22);
  });

  it("unregisters a browser only from the requesting host", () => {
    const registry = new JAgentDeskBrowserWebviewRegistry();
    registry.registerWebContents({
      webContentsId: 11,
      browserId: "browser-a",
      hostWebContentsId: 101,
    });
    registry.registerWebContents({
      webContentsId: 22,
      browserId: "browser-a",
      hostWebContentsId: 202,
    });
    registry.registerWorkspace({
      browserId: "browser-a",
      serverId: SERVER_A,
      workspaceId: "workspace-a",
    });

    registry.unregisterBrowserFromHost(101, "browser-a");

    expect(registry.getWebContentsIdForBrowserInHostWindow(101, "browser-a")).toBeNull();
    expect(registry.getWebContentsIdForBrowserInHostWindow(202, "browser-a")).toBe(22);
    expect(registry.getScope("browser-a")).toEqual({
      serverId: SERVER_A,
      workspaceId: "workspace-a",
    });
  });

  it("keeps another host's active browser when one guest is destroyed", () => {
    const registry = new JAgentDeskBrowserWebviewRegistry();

    registry.registerWebContents({
      webContentsId: 11,
      browserId: "browser-a",
      hostWebContentsId: 101,
    });
    registry.registerWebContents({
      webContentsId: 22,
      browserId: "browser-a",
      hostWebContentsId: 202,
    });
    registry.setWorkspaceActiveBrowser({
      hostWebContentsId: 101,
      serverId: SERVER_A,
      workspaceId: "workspace-a",
      browserId: "browser-a",
    });
    registry.setWorkspaceActiveBrowser({
      hostWebContentsId: 202,
      serverId: SERVER_A,
      workspaceId: "workspace-a",
      browserId: "browser-a",
    });

    registry.unregisterWebContents(11);

    expect(registry.getActiveBrowserIdForHostWindow(101)).toBeNull();
    expect(registry.getActiveBrowserIdForHostWindow(202)).toBe("browser-a");
    expect(registry.getWebContentsIdForBrowserInHostWindow(202, "browser-a")).toBe(22);
  });

  it("keeps the same-window active selection made before the guest attaches", () => {
    const registry = new JAgentDeskBrowserWebviewRegistry();

    registry.setWorkspaceActiveBrowser({
      hostWebContentsId: 101,
      serverId: SERVER_A,
      workspaceId: "workspace-a",
      browserId: "browser-a",
    });
    registry.registerWebContents({
      webContentsId: 11,
      browserId: "browser-a",
      hostWebContentsId: 101,
    });

    expect(registry.getActiveBrowserIdForHostWindow(101)).toBe("browser-a");
  });

  it("keeps a pre-attach selection when another host attaches the same browser", () => {
    const registry = new JAgentDeskBrowserWebviewRegistry();

    registry.setWorkspaceActiveBrowser({
      hostWebContentsId: 101,
      serverId: SERVER_A,
      workspaceId: "workspace-a",
      browserId: "browser-a",
    });
    registry.registerWebContents({
      webContentsId: 11,
      browserId: "browser-a",
      hostWebContentsId: 202,
    });

    expect(registry.getActiveBrowserIdForHostWindow(101)).toBe("browser-a");
    expect(registry.getActiveBrowserIdForHostWindow(202)).toBeNull();
  });

  it("keeps a pre-attach selection when another host tears down the same browser", () => {
    const registry = new JAgentDeskBrowserWebviewRegistry();

    registry.setWorkspaceActiveBrowser({
      hostWebContentsId: 101,
      serverId: SERVER_A,
      workspaceId: "workspace-a",
      browserId: "browser-a",
    });
    registry.registerWebContents({
      webContentsId: 22,
      browserId: "browser-a",
      hostWebContentsId: 202,
    });
    registry.unregisterWebContents(22);
    registry.registerWebContents({
      webContentsId: 11,
      browserId: "browser-a",
      hostWebContentsId: 101,
    });

    expect(registry.getActiveBrowserIdForHostWindow(101)).toBe("browser-a");
  });

  it("reports when another host still owns the same browser", () => {
    const registry = new JAgentDeskBrowserWebviewRegistry();
    registry.registerWebContents({
      webContentsId: 11,
      browserId: "browser-a",
      hostWebContentsId: 101,
    });
    registry.registerWebContents({
      webContentsId: 22,
      browserId: "browser-a",
      hostWebContentsId: 202,
    });

    expect(registry.hasBrowserInOtherHostWindow(101, "browser-a")).toBe(true);
    expect(registry.hasBrowserInOtherHostWindow(202, "browser-a")).toBe(true);
    expect(registry.hasBrowserInOtherHostWindow(101, "browser-b")).toBe(false);

    registry.unregisterWebContents(22);

    expect(registry.hasBrowserInOtherHostWindow(101, "browser-a")).toBe(false);
  });
  it("isolates tabs and active browser selections that share a workspaceId on different servers", () => {
    const registry = new JAgentDeskBrowserWebviewRegistry();

    registry.registerWebContents({
      webContentsId: 11,
      browserId: "browser-a",
      hostWebContentsId: 101,
    });
    registry.registerWorkspace({ browserId: "browser-a", serverId: SERVER_A, workspaceId: "ws-1" });
    registry.setWorkspaceActiveBrowser({
      hostWebContentsId: 101,
      serverId: SERVER_A,
      workspaceId: "ws-1",
      browserId: "browser-a",
    });

    registry.registerWebContents({
      webContentsId: 22,
      browserId: "browser-b",
      hostWebContentsId: 101,
    });
    registry.registerWorkspace({ browserId: "browser-b", serverId: SERVER_B, workspaceId: "ws-1" });
    registry.setWorkspaceActiveBrowser({
      hostWebContentsId: 101,
      serverId: SERVER_B,
      workspaceId: "ws-1",
      browserId: "browser-b",
    });

    expect(
      registry.listBrowserIdsForWorkspace({ serverId: SERVER_A, workspaceId: "ws-1" }),
    ).toEqual(["browser-a"]);
    expect(
      registry.listBrowserIdsForWorkspace({ serverId: SERVER_B, workspaceId: "ws-1" }),
    ).toEqual(["browser-b"]);
    expect(
      registry.getActiveBrowserIdForWorkspaceInHostWindow(101, {
        serverId: SERVER_A,
        workspaceId: "ws-1",
      }),
    ).toBe("browser-a");
    expect(
      registry.getActiveBrowserIdForWorkspaceInHostWindow(101, {
        serverId: SERVER_B,
        workspaceId: "ws-1",
      }),
    ).toBe("browser-b");
  });

  it("does not allow setWorkspaceActiveBrowser to reassign a tab to a different scope", () => {
    const registry = new JAgentDeskBrowserWebviewRegistry();

    registry.registerWebContents({
      webContentsId: 11,
      browserId: "browser-a",
      hostWebContentsId: 101,
    });
    registry.registerWorkspace({ browserId: "browser-a", serverId: SERVER_A, workspaceId: "ws-1" });

    registry.setWorkspaceActiveBrowser({
      hostWebContentsId: 101,
      serverId: SERVER_B,
      workspaceId: "ws-1",
      browserId: "browser-a",
    });

    expect(registry.getScope("browser-a")).toEqual({
      serverId: SERVER_A,
      workspaceId: "ws-1",
    });
    expect(
      registry.getActiveBrowserIdForWorkspaceInHostWindow(101, {
        serverId: SERVER_B,
        workspaceId: "ws-1",
      }),
    ).toBeNull();
  });
});
