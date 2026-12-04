import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@react-native-async-storage/async-storage", () => {
  const storage = new Map<string, string>();
  return {
    default: {
      getItem: vi.fn(async (key: string) => storage.get(key) ?? null),
      setItem: vi.fn(async (key: string, value: string) => {
        storage.set(key, value);
      }),
      removeItem: vi.fn(async (key: string) => {
        storage.delete(key);
      }),
    },
  };
});
// The plugin registry's module graph reaches expo-router, whose CommonJS build requires React
// Native's Flow source. Nothing here navigates.
vi.mock("expo-router", () => ({ router: { push: vi.fn(), navigate: vi.fn() } }));
vi.mock("expo-router/react-navigation", () => ({ useIsFocused: () => true }));

import { PluginWorkspaceUnavailableError } from "@jagentdesk/plugin/client";
import type { DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import { useSessionStore, type WorkspaceDescriptor } from "@/stores/session-store";
import { collectAllPanes } from "@/stores/workspace-layout-actions";
import { useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
import { seedSessionWorkspaces } from "@/test/seed-session";
import { registerWorkspaceTabCloser } from "@/workspace-tabs/close-registry";
import type { InstalledPlugin } from "../types";
import { pluginWorkspaceLayoutSource } from "./index";

const SERVER_ID = "layout-host";
const WORKSPACE_ID = "ws-layout";
const KEY = `${SERVER_ID}:${WORKSPACE_ID}`;

function workspace(): WorkspaceDescriptor {
  return {
    id: WORKSPACE_ID,
    projectId: "project-layout",
    projectDisplayName: "Layout",
    projectRootPath: "/repo/layout",
    workspaceDirectory: "/repo/layout",
    projectKind: "git",
    workspaceKind: "local_checkout",
    name: "main",
    status: "done",
    archivingAt: null,
    statusEnteredAt: null,
    diffStat: null,
    scripts: [],
  } as WorkspaceDescriptor;
}

function installation(lifetime = new AbortController()): InstalledPlugin {
  return { id: "acme", serverId: SERVER_ID, lifetime } as unknown as InstalledPlugin;
}

beforeEach(async () => {
  await useWorkspaceLayoutStore.persist.rehydrate();
  useWorkspaceLayoutStore.getState().setLayoutMode("split-panes");
  useSessionStore.getState().initializeSession(SERVER_ID, null as unknown as DaemonClient);
  seedSessionWorkspaces(SERVER_ID, new Map([[WORKSPACE_ID, workspace()]]));
});

afterEach(() => {
  useWorkspaceLayoutStore.getState().purgeWorkspace(KEY);
  useSessionStore.getState().clearSession(SERVER_ID);
});

describe("plugin workspace layout (Paseo #11328)", () => {
  it("throws PluginWorkspaceUnavailableError for a workspace the client does not know", () => {
    const layout = pluginWorkspaceLayoutSource(installation()).layout("ws-unknown");
    expect(layout.get()).toMatchObject({ panes: [], tabs: [], focusedTabId: null });
    expect(() => layout.open({ panelId: "jagentdesk/files" })).toThrow(
      PluginWorkspaceUnavailableError,
    );
  });

  it("returns one handle per workspace and keeps get() stable until the layout changes", () => {
    const source = pluginWorkspaceLayoutSource(installation());
    const layout = source.layout(WORKSPACE_ID);
    expect(source.layout(WORKSPACE_ID)).toBe(layout);
    expect(layout.get()).toBe(layout.get());
  });

  it("opens JAgentDesk's file panel, reads it back, and reveals instead of duplicating", () => {
    const layout = pluginWorkspaceLayoutSource(installation()).layout(WORKSPACE_ID);
    const first = layout.open({ panelId: "jagentdesk/file", params: { path: "src/app.ts" } });
    const again = layout.open({ panelId: "jagentdesk/file", params: { path: "src/app.ts" } });
    expect(again.tabId).toBe(first.tabId);
    const state = layout.get();
    expect(state.focusedTabId).toBe(first.tabId);
    expect(state.tabs).toContainEqual(
      expect.objectContaining({
        id: first.tabId,
        paneId: first.paneId,
        panelId: "jagentdesk/file",
        params: { path: "src/app.ts" },
        title: "app.ts",
        modified: false,
      }),
    );
    expect(state.panes.find((pane) => pane.id === first.paneId)?.kind).toBe("main");
  });

  it("rejects an unknown panel and params the panel does not accept", () => {
    const layout = pluginWorkspaceLayoutSource(installation()).layout(WORKSPACE_ID);
    expect(() => layout.open({ panelId: "jagentdesk/nope" })).toThrow(/not registered/);
    expect(() => layout.open({ panelId: "jagentdesk/terminal", params: {} })).toThrow(
      /does not accept these params/,
    );
    expect(() => layout.open({ panelId: "review" })).toThrow(/"acme\/review" is not registered/);
  });

  it("splits a pane for a tab and moves it back", () => {
    const layout = pluginWorkspaceLayoutSource(installation()).layout(WORKSPACE_ID);
    const left = layout.open({ panelId: "jagentdesk/file", params: { path: "a.ts" } });
    const right = layout.open(
      { panelId: "jagentdesk/file", params: { path: "b.ts" } },
      { placement: { type: "split", paneId: left.paneId!, side: "right" } },
    );
    expect(right.paneId).not.toBe(left.paneId);
    const mainPanes = () =>
      collectAllPanes(useWorkspaceLayoutStore.getState().layoutByWorkspace[KEY]!.root);
    expect(mainPanes().map((pane) => pane.id)).toEqual(
      expect.arrayContaining([left.paneId, right.paneId]),
    );
    expect(layout.move(right.tabId, { type: "pane", paneId: left.paneId! }).paneId).toBe(
      left.paneId,
    );
  });

  it("closes through the workspace screen when it is mounted, else in the stored layout", async () => {
    const layout = pluginWorkspaceLayoutSource(installation()).layout(WORKSPACE_ID);
    const tab = layout.open({ panelId: "jagentdesk/file", params: { path: "c.ts" } });
    const closed: string[] = [];
    const release = registerWorkspaceTabCloser(KEY, (tabId) => {
      closed.push(tabId);
    });
    layout.close(tab.tabId);
    await Promise.resolve();
    expect(closed).toEqual([tab.tabId]);
    expect(layout.get().tabs.some((entry) => entry.id === tab.tabId)).toBe(true);
    release();

    layout.close(tab.tabId);
    expect(layout.get().tabs.some((entry) => entry.id === tab.tabId)).toBe(false);
    expect(() => layout.close("no-such-tab")).not.toThrow();
  });

  it("tells subscribers about changes and stops when the plugin stops", () => {
    const lifetime = new AbortController();
    const layout = pluginWorkspaceLayoutSource(installation(lifetime)).layout(WORKSPACE_ID);
    const events: string[] = [];
    layout.subscribe((event) => events.push(event.type));
    layout.open({ panelId: "jagentdesk/file", params: { path: "d.ts" } });
    expect(events.length).toBeGreaterThan(0);
    const seen = events.length;
    lifetime.abort();
    layout.open({ panelId: "jagentdesk/file", params: { path: "e.ts" } });
    expect(events).toHaveLength(seen);
  });
});
