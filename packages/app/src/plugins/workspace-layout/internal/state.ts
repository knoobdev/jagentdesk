/** The layout as a plugin reads it, and when to read it again. */
import type {
  PluginLayoutTab,
  PluginPane,
  PluginWorkspaceLayoutState,
} from "@jagentdesk/plugin/client";
import {
  getWorkspacePanelAttributes,
  subscribeAllPanelInstanceAttributes,
} from "@/panels/panel-instance-attributes";
import { selectIsFileExplorerOpen, usePanelStore } from "@/stores/panel-store";
import { useSessionStore } from "@/stores/session-store";
import { collectAllPanes, findPaneById } from "@/stores/workspace-layout-actions";
import { useWorkspaceLayoutStore, type SplitPane } from "@/stores/workspace-layout-store";
import type { WorkspaceTabTarget } from "@/workspace-tabs/model";
import { describePanel, findPluginPanel, panelLocations } from "./panels";
import {
  isCompactLayout,
  listOpenTabs,
  readExplorerPaneId,
  readLayout,
  readSheets,
  type OpenTab,
  type Workspace,
} from "./workspace";

export const UNAVAILABLE_STATE: PluginWorkspaceLayoutState = Object.freeze({
  panes: Object.freeze([]),
  tabs: Object.freeze([]),
  focusedPaneId: null,
  focusedTabId: null,
  explorer: Object.freeze({ visible: false }),
});

/** JAgentDesk's Explorer is one panel for the app, shown or hidden for every workspace. */
export function isExplorerVisible(): boolean {
  return selectIsFileExplorerOpen(usePanelStore.getState(), { isCompact: isCompactLayout() });
}

export function readState(workspace: Workspace): PluginWorkspaceLayoutState {
  const layout = readLayout(workspace);
  const explorerPaneId = readExplorerPaneId(workspace);
  const explorerVisible = isExplorerVisible();

  const panes = collectAllPanes(layout.root)
    .filter((pane) => pane.id !== explorerPaneId)
    .map((pane) => toPane(pane, "main"));
  const explorerPane = findPaneById(layout.root, explorerPaneId);
  if (explorerVisible && explorerPane) panes.push(toPane(explorerPane, "explorer"));

  const focusedPane = findPaneById(layout.root, layout.focusedPaneId);
  const topSheet = readSheets(workspace).at(-1);

  return {
    panes,
    tabs: listOpenTabs(workspace).map((open) => toTab(workspace, open)),
    focusedPaneId: layout.focusedPaneId ?? null,
    focusedTabId: topSheet?.tab.tabId ?? focusedPane?.focusedTabId ?? null,
    explorer: { visible: explorerVisible },
  };
}

/** Calls back whenever anything `readState` reads may have changed. */
export function subscribeStateSources(listener: () => void): () => void {
  const releases = [
    useWorkspaceLayoutStore.subscribe(listener),
    useWorkspaceLayoutStore.persist.onFinishHydration(listener),
    usePanelStore.subscribe(listener),
    subscribeAllPanelInstanceAttributes(listener),
    // Agent titles and the workspace list come from the session.
    useSessionStore.subscribe(listener),
  ];
  return () => {
    for (const release of releases) release();
  };
}

function toPane(pane: SplitPane, kind: PluginPane["kind"]): PluginPane {
  return { id: pane.id, kind, tabIds: [...pane.tabIds], activeTabId: pane.focusedTabId ?? null };
}

function toTab(workspace: Workspace, { tab, paneId }: OpenTab): PluginLayoutTab {
  return {
    id: tab.tabId,
    paneId,
    ...describePanel(tab.target),
    locations: panelLocations(workspace.serverId, tab.target),
    title: readTabTitle(workspace, tab.target),
    modified: getWorkspacePanelAttributes(workspace.key, tab.tabId).modified,
  };
}

/**
 * A tab's title outside React. The tab strip's descriptors are hooks; this reads the same sources
 * where it can (agent titles, file names, plugin panel titles) and names the other kinds.
 */
function readTabTitle(workspace: Workspace, target: WorkspaceTabTarget): string {
  switch (target.kind) {
    case "agent":
      return (
        useSessionStore.getState().sessions[workspace.serverId]?.agents?.get(target.agentId)
          ?.title ?? "Agent"
      );
    case "file":
      return target.path.split("/").findLast(Boolean) ?? target.path;
    case "plugin": {
      const title = findPluginPanel(workspace.serverId, target.pluginId, target.panelId)?.title;
      return typeof title === "string" ? title : target.panelId;
    }
    case "terminal":
      return "Terminal";
    case "commit_diff":
      return target.sha.slice(0, 7);
    default:
      return target.kind.replace(/_/g, " ").replace(/^./, (first) => first.toUpperCase());
  }
}
