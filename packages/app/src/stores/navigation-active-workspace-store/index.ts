import { usePanelStore } from "@/stores/panel-store";
import { revealWorkspaceTab } from "@/workspace-tabs/navigation";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { router, useLocalSearchParams, usePathname } from "expo-router";
import { useEffect, useSyncExternalStore } from "react";
import {
  createLastWorkspaceSelectionStore,
  LAST_WORKSPACE_SELECTION_STORAGE_KEY,
  type ActiveWorkspaceSelection,
  type LastWorkspaceSelectionStorage,
} from "@/stores/last-workspace-selection";
import {
  findLastWorkspaceOnHost,
  navigateToLastWorkspace as navigateToLastWorkspacePure,
  navigateToWorkspace as navigateToWorkspacePure,
  parseActiveWorkspaceSelection,
  type NavigateToWorkspaceDeps,
  type NavigateToWorkspaceInput,
} from "./navigation";
import { useSessionStore } from "@/stores/session-store";
import { useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
import { stripHostWorkspaceRouteEchoSearchFromBrowserUrlAfterCommit } from "@/utils/host-route-browser";
import { buildOpenProjectRoute } from "@/utils/host-routes";
import { navigateToHostWorkspaceRoute } from "@/navigation/workspace-route-navigation";
import { recordWorkspaceVisit, workspaceMruStore } from "@/workspace-switcher/mru";

export type { ActiveWorkspaceSelection } from "@/stores/last-workspace-selection";
export type { NavigateToWorkspaceInput } from "./navigation";

const lastWorkspaceSelectionStorage: LastWorkspaceSelectionStorage = {
  read: () => AsyncStorage.getItem(LAST_WORKSPACE_SELECTION_STORAGE_KEY),
  write: (value) => AsyncStorage.setItem(LAST_WORKSPACE_SELECTION_STORAGE_KEY, value),
};

const lastWorkspaceSelectionStore = createLastWorkspaceSelectionStore(
  lastWorkspaceSelectionStorage,
);

function navigateDeps(): NavigateToWorkspaceDeps {
  return {
    revealWorkspace: (workspaceKey) => {
      useWorkspaceLayoutStore.getState().focusWorkspace(workspaceKey);
    },
    getSessionWorkspaces: (serverId) => useSessionStore.getState().sessions[serverId]?.workspaces,
    getSessionAgents: (serverId) =>
      useSessionStore.getState().sessions[serverId]?.agents.values() ?? [],
    openTabFocused: (workspaceKey, target) =>
      revealWorkspaceTab(
        workspaceKey,
        useWorkspaceLayoutStore.getState().openTabFocused(workspaceKey, target),
      ),
    pinAgent: (workspaceKey, agentId) =>
      useWorkspaceLayoutStore.getState().pinAgent(workspaceKey, agentId),
    isWorkspaceLayoutHydrated: () => useWorkspaceLayoutStore.persist.hasHydrated(),
    deferOpenTab: (input) => useWorkspaceLayoutStore.getState().deferOpenTab(input),
    rememberLastWorkspace: (selection) => {
      lastWorkspaceSelectionStore.remember(selection);
      recordWorkspaceVisit(selection);
    },
    navigateToRoute: (route) => {
      navigateToHostWorkspaceRoute(route);
      stripHostWorkspaceRouteEchoSearchFromBrowserUrlAfterCommit();
    },
  };
}

export function hydrateLastWorkspaceSelection(): Promise<void> {
  return lastWorkspaceSelectionStore.hydrate();
}

export function getLastWorkspaceSelection(): ActiveWorkspaceSelection | null {
  return lastWorkspaceSelectionStore.getSelection();
}

export function getIsLastWorkspaceSelectionHydrated(): boolean {
  return lastWorkspaceSelectionStore.isHydrated();
}

export function navigateToWorkspace(input: NavigateToWorkspaceInput): string {
  const route = navigateToWorkspacePure(input, navigateDeps());
  if (input.surface === "sidebar") usePanelStore.getState().showMobileAgentList();
  return route;
}

export function navigateToLastWorkspace(): boolean {
  return navigateToLastWorkspacePure({
    ...navigateDeps(),
    getLastWorkspaceSelection: () => lastWorkspaceSelectionStore.getSelection(),
  });
}

/** The way out of a section of the sidebar: the last workspace, or Home when there is none. */
export function leaveSection(): void {
  if (!navigateToLastWorkspace()) router.push(buildOpenProjectRoute());
}

/**
 * Switches to a host: the workspace the user was last in there, or Home when there is none.
 * Returns the workspace's route, or null for Home.
 *
 * It goes to the page itself, never through the host's root route: from another host's page the
 * router would stack that route inside the host being left, which sends the user back to it.
 */
export function openHost(serverId: string): string | null {
  const last = lastWorkspaceSelectionStore.getSelection();
  const session = useSessionStore.getState().sessions[serverId];
  const target = findLastWorkspaceOnHost({
    serverId,
    visits: last ? [last, ...workspaceMruStore.getOrder()] : workspaceMruStore.getOrder(),
    workspaces: session?.workspaces,
    hasHydratedWorkspaces: session?.hasHydratedWorkspaces ?? false,
  });
  if (target) return navigateToWorkspace(target);
  router.navigate(buildOpenProjectRoute());
  return null;
}

export function useActiveWorkspaceSelection(): ActiveWorkspaceSelection | null {
  const params = useLocalSearchParams<{
    serverId?: string | string[];
    workspaceId?: string | string[];
  }>();
  const selection = parseActiveWorkspaceSelection({ pathname: usePathname(), params });
  const serverId = selection?.serverId ?? null;
  const workspaceId = selection?.workspaceId ?? null;
  useEffect(() => {
    if (!serverId || !workspaceId) {
      return;
    }
    lastWorkspaceSelectionStore.remember({ serverId, workspaceId });
    recordWorkspaceVisit({ serverId, workspaceId });
  }, [serverId, workspaceId]);
  return selection;
}

export function useLastWorkspaceSelection(): ActiveWorkspaceSelection | null {
  return useSyncExternalStore(
    lastWorkspaceSelectionStore.subscribe,
    getLastWorkspaceSelection,
    getLastWorkspaceSelection,
  );
}

export function useIsLastWorkspaceSelectionHydrated(): boolean {
  return useSyncExternalStore(
    lastWorkspaceSelectionStore.subscribe,
    getIsLastWorkspaceSelectionHydrated,
    getIsLastWorkspaceSelectionHydrated,
  );
}
