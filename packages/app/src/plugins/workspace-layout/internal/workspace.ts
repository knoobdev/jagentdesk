import { PluginWorkspaceUnavailableError } from "@jagentdesk/plugin/client";
import { getFocusedWorkspaceSelection } from "@/navigation/workspace-route-navigation";
import { selectWorkspace } from "@/stores/session-store-hooks/selectors";
import { useSessionStore } from "@/stores/session-store";
import {
  collectAllTabs,
  createDefaultLayout,
  findPaneContainingTab,
} from "@/stores/workspace-layout-actions";
import {
  useWorkspaceLayoutStore,
  type SheetTab,
  type WorkspaceLayout,
} from "@/stores/workspace-layout-store";
import { buildWorkspaceTabPersistenceKey, type WorkspaceTab } from "@/workspace-tabs/model";

/** A workspace this client knows, ready to be read and arranged. */
export interface Workspace {
  serverId: string;
  workspaceId: string;
  key: string;
  directory: string | null;
  isGit: boolean;
}

/** Null until the session knows the workspace and the stored layouts have loaded. */
export function findWorkspace(serverId: string, workspaceId: string): Workspace | null {
  if (!useWorkspaceLayoutStore.persist.hasHydrated()) return null;
  const descriptor = selectWorkspace(useSessionStore.getState(), serverId, workspaceId);
  if (!descriptor) return null;
  const key = buildWorkspaceTabPersistenceKey({ serverId, workspaceId: descriptor.id });
  if (!key) return null;
  return {
    serverId,
    workspaceId: descriptor.id,
    key,
    directory: descriptor.workspaceDirectory || null,
    isGit: descriptor.projectKind === "git",
  };
}

export function requireWorkspace(serverId: string, workspaceId: string): Workspace {
  const workspace = findWorkspace(serverId, workspaceId);
  if (!workspace) throw new PluginWorkspaceUnavailableError();
  return workspace;
}

// One instance, so a workspace nobody has laid out yet reads the same ids every time.
const UNTOUCHED_LAYOUT = createDefaultLayout();

export function readLayout(workspace: Workspace): WorkspaceLayout {
  return useWorkspaceLayoutStore.getState().layoutByWorkspace[workspace.key] ?? UNTOUCHED_LAYOUT;
}

export function readExplorerPaneId(workspace: Workspace): string | null {
  return useWorkspaceLayoutStore.getState().explorerPaneIdByWorkspace[workspace.key] ?? null;
}

/** Tabs shown over the workspace instead of in a pane, bottom first. */
export function readSheets(workspace: Workspace): readonly SheetTab[] {
  return useWorkspaceLayoutStore.getState().sheetsByWorkspace[workspace.key] ?? [];
}

export interface OpenTab {
  tab: WorkspaceTab;
  /** Null for a tab in a sheet. */
  paneId: string | null;
}

export function listOpenTabs(workspace: Workspace): OpenTab[] {
  const layout = readLayout(workspace);
  const inPanes = collectAllTabs(layout.root).map((tab) => ({
    tab,
    paneId: findPaneContainingTab(layout.root, tab.tabId)?.id ?? null,
  }));
  const inSheets = readSheets(workspace).map((sheet) => ({ tab: sheet.tab, paneId: null }));
  return [...inPanes, ...inSheets];
}

/**
 * Whether the workspace is the one on screen. A command on another workspace arranges its stored
 * layout and never changes what the user sees.
 */
export function isOnScreen(workspace: Workspace): boolean {
  const shown = getFocusedWorkspaceSelection();
  return shown?.serverId === workspace.serverId && shown.workspaceId === workspace.workspaceId;
}

export function isCompactLayout(): boolean {
  return useWorkspaceLayoutStore.getState().layoutMode === "compact";
}

/** Phones and touch tablets render one pane, so placements that need splits mean that pane. */
export function hasSplitPanes(): boolean {
  return useWorkspaceLayoutStore.getState().layoutMode === "split-panes";
}
