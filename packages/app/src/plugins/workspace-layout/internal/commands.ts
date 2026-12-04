/** The handle's commands, each one a call into the store or screen that already owns it. */
import type {
  PluginOpenTabOptions,
  PluginTabLocation,
  PluginTabPlacement,
} from "@jagentdesk/plugin/client";
import { panelResourceKey } from "@/panels/panel-manifest";
import { usePanelStore } from "@/stores/panel-store";
import { collectAllPanes, findPaneById } from "@/stores/workspace-layout-actions";
import { useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
import { getWorkspaceTabCloser } from "@/workspace-tabs/close-registry";
import type { WorkspaceTabTarget } from "@/workspace-tabs/model";
import { describePanel, panelLocations, type ResolvedPanel } from "./panels";
import { isExplorerVisible } from "./state";
import {
  hasSplitPanes,
  isCompactLayout,
  isOnScreen,
  listOpenTabs,
  readExplorerPaneId,
  readLayout,
  readSheets,
  type Workspace,
} from "./workspace";

type OpenIntent = NonNullable<PluginOpenTabOptions["intent"]>;

/** Where a placement lands for one panel, after checking the panel and the layout allow it. */
type Destination =
  | { type: "explorer" }
  | { type: "focused" }
  | Extract<PluginTabPlacement, { type: "pane" | "beside" | "split" }>;

/** Kinds whose single instance never gets a second tab. */
const ONE_TAB_PER_INSTANCE = new Set<WorkspaceTabTarget["kind"]>([
  "agent",
  "terminal",
  "browser",
  "changes_tree",
  "files",
]);

export function openTab(
  workspace: Workspace,
  panel: ResolvedPanel,
  options: PluginOpenTabOptions = {},
): PluginTabLocation {
  const { target } = panel;
  const destination = resolveDestination(workspace, target, options.placement);
  const intent = resolveIntent(target, options.intent ?? "reveal");
  // An open tab stays where the user has it; placement only decides where a new one goes.
  const existing =
    intent === "new"
      ? null
      : listOpenTabs(workspace).find(
          (open) => panelResourceKey(open.tab.target) === panelResourceKey(target),
        );
  if (existing) {
    if (intent !== "background") focusTab(workspace, existing.tab.tabId);
    return locateTab(workspace, existing.tab.tabId);
  }

  const store = useWorkspaceLayoutStore.getState();
  const takeFocus = intent !== "background";
  let tabId: string | null;
  if (destination.type === "explorer") {
    tabId = store.openTabInExplorerPaneFocused(workspace.key, { target });
    if (takeFocus) showExplorer(workspace);
  } else {
    tabId = takeFocus
      ? store.openTabFocused(workspace.key, target)
      : store.openTabInBackground(workspace.key, target);
    if (tabId && destination.type !== "focused") {
      placeOpenTab(workspace, tabId, destination);
    }
  }
  if (!tabId) throw new Error(`Panel "${panel.panelId}" could not be opened`);
  if (takeFocus && destination.type !== "explorer") store.focusTab(workspace.key, tabId);
  return locateTab(workspace, tabId);
}

export function focusTab(workspace: Workspace, tabId: string): void {
  if (readSheets(workspace).some((sheet) => sheet.tab.tabId === tabId)) return;
  if (!listOpenTabs(workspace).some((open) => open.tab.tabId === tabId)) return;
  useWorkspaceLayoutStore.getState().focusTab(workspace.key, tabId);
}

/**
 * Asks what the tab's close button asks. Without the workspace's screen (it is not mounted), a
 * passive tab closes in the stored layout; an agent or terminal tab, whose close archives or kills
 * through that screen, stays open.
 */
export function closeTab(workspace: Workspace, tabId: string): void {
  const open = listOpenTabs(workspace).find((candidate) => candidate.tab.tabId === tabId);
  if (!open) return;
  const close = getWorkspaceTabCloser(workspace.key);
  if (close) {
    void Promise.resolve(close(tabId)).catch((error: unknown) =>
      console.warn("[Plugins] Workspace tab close failed", error),
    );
    return;
  }
  if (open.tab.target.kind === "agent" || open.tab.target.kind === "terminal") return;
  if (open.paneId === null) useWorkspaceLayoutStore.getState().closeSheet(workspace.key, tabId);
  else useWorkspaceLayoutStore.getState().closeTab(workspace.key, tabId);
}

export function moveTab(
  workspace: Workspace,
  tabId: string,
  placement: PluginTabPlacement,
): PluginTabLocation {
  const open = listOpenTabs(workspace).find((candidate) => candidate.tab.tabId === tabId);
  if (!open) throw new Error(`Tab "${tabId}" is not open`);
  const destination = resolveDestination(workspace, open.tab.target, placement);
  const store = useWorkspaceLayoutStore.getState();
  let movingTabId = tabId;
  if (open.paneId === null) {
    // A sheet becomes a tab before it can live in a pane.
    movingTabId = store.openSheetAsTab(workspace.key, tabId) ?? tabId;
  }
  if (destination.type === "explorer") {
    const explorer = store.ensureExplorerPane(workspace.key);
    if (explorer) moveTo(workspace, movingTabId, explorer.paneId);
  } else if (destination.type === "focused") {
    // Without splits, any main pane is already "the" main pane.
    if (hasSplitPanes() || open.paneId === readExplorerPaneId(workspace)) {
      moveTo(workspace, movingTabId, readLayout(workspace).focusedPaneId ?? null);
    }
  } else {
    placeOpenTab(workspace, movingTabId, destination);
  }
  return locateTab(workspace, movingTabId);
}

/** Closes an ordinary pane's tabs as the UI would; hides the Explorer. */
export function closePane(workspace: Workspace, paneId: string): void {
  const layout = readLayout(workspace);
  const pane = findPaneById(layout.root, paneId);
  if (!pane) return;
  if (paneId === readExplorerPaneId(workspace)) {
    hideExplorer(workspace);
    return;
  }
  const mainPanes = collectAllPanes(layout.root).filter(
    (candidate) => candidate.id !== readExplorerPaneId(workspace),
  );
  if (mainPanes.length <= 1) return;
  // The pane read above is a snapshot of immutable store state; closes do not change it.
  for (const tabId of pane.tabIds) closeTab(workspace, tabId);
}

/**
 * JAgentDesk's Explorer is one app panel, so it follows a command only for the workspace on
 * screen; for another workspace the command leaves what the user sees alone.
 */
export function showExplorer(workspace: Workspace): void {
  if (!isOnScreen(workspace) || !workspace.directory) return;
  usePanelStore.getState().openFileExplorerForCheckout({
    isCompact: isCompactLayout(),
    checkout: { serverId: workspace.serverId, cwd: workspace.directory, isGit: workspace.isGit },
  });
}

export function hideExplorer(workspace: Workspace): void {
  if (!isOnScreen(workspace) || !isExplorerVisible()) return;
  const panels = usePanelStore.getState();
  if (isCompactLayout()) panels.showMobileAgent();
  else panels.closeDesktopFileExplorer();
}

export function toggleExplorer(workspace: Workspace): void {
  if (isExplorerVisible()) hideExplorer(workspace);
  else showExplorer(workspace);
}

function resolveIntent(target: WorkspaceTabTarget, intent: OpenIntent): OpenIntent {
  if (intent === "new" && ONE_TAB_PER_INSTANCE.has(target.kind)) return "reveal";
  return intent;
}

function resolveDestination(
  workspace: Workspace,
  target: WorkspaceTabTarget,
  placement: PluginTabPlacement = { type: "focused" },
): Destination {
  const locations = panelLocations(workspace.serverId, target);
  const explorerPaneId = readExplorerPaneId(workspace);
  const { panelId } = describePanel(target);

  // The Explorer is never the focused pane, so a panel that cannot be in a main pane goes there.
  const wantsExplorer =
    placement.type === "explorer" ||
    (placement.type === "pane" && placement.paneId === explorerPaneId) ||
    (placement.type === "focused" && !locations.includes("workspace"));
  if (wantsExplorer) {
    if (!locations.includes("explorer")) {
      throw new Error(`Panel "${panelId}" does not allow the Explorer`);
    }
    return { type: "explorer" };
  }
  if (!locations.includes("workspace")) {
    throw new Error(`Panel "${panelId}" does not allow a main pane`);
  }
  if (placement.type === "split" && placement.paneId === explorerPaneId) {
    throw new Error("The Explorer cannot be split");
  }
  if (!hasSplitPanes()) return { type: "focused" };
  if (placement.type === "pane" || placement.type === "split") {
    const panes = collectAllPanes(readLayout(workspace).root);
    if (!panes.some((pane) => pane.id === placement.paneId)) {
      throw new Error(`Pane "${placement.paneId}" does not exist`);
    }
  }
  return placement;
}

function placeOpenTab(
  workspace: Workspace,
  tabId: string,
  destination: Extract<Destination, { type: "pane" | "beside" | "split" }>,
): void {
  const store = useWorkspaceLayoutStore.getState();
  switch (destination.type) {
    case "pane":
      moveTo(workspace, tabId, destination.paneId);
      return;
    case "beside":
      moveTo(workspace, tabId, ensureSidePane(workspace, tabId));
      return;
    case "split": {
      const paneId = store.splitPane(workspace.key, {
        tabId,
        targetPaneId: destination.paneId,
        position: destination.side,
      });
      if (!paneId) throw new Error(`Pane "${destination.paneId}" cannot be split any further`);
    }
  }
}

/** The main pane beside the tab's own; split one off to the right on first use. */
function ensureSidePane(workspace: Workspace, tabId: string): string | null {
  const layout = readLayout(workspace);
  const explorerPaneId = readExplorerPaneId(workspace);
  const current = listOpenTabs(workspace).find((open) => open.tab.tabId === tabId)?.paneId;
  const focused = layout.focusedPaneId ?? current ?? null;
  const other = collectAllPanes(layout.root).find(
    (pane) => pane.id !== explorerPaneId && pane.id !== focused && pane.id !== current,
  );
  if (other) return other.id;
  if (!focused) return null;
  return useWorkspaceLayoutStore
    .getState()
    .splitPaneEmpty(workspace.key, { targetPaneId: focused, position: "right" });
}

function moveTo(workspace: Workspace, tabId: string, paneId: string | null): void {
  const current = listOpenTabs(workspace).find((open) => open.tab.tabId === tabId)?.paneId;
  if (paneId && paneId !== current) {
    useWorkspaceLayoutStore.getState().moveTabToPane(workspace.key, tabId, paneId);
  }
}

function locateTab(workspace: Workspace, tabId: string): PluginTabLocation {
  const open = listOpenTabs(workspace).find((candidate) => candidate.tab.tabId === tabId);
  return { tabId, paneId: open?.paneId ?? null };
}
