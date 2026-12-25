import type { WorkspaceSort } from "@/projects/workspace-structure";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";

export type SidebarGroupMode = "project" | "status";

const SIDEBAR_VIEW_STORAGE_KEY = "sidebar-view";
const LEGACY_SIDEBAR_GROUP_MODE_STORAGE_KEY = "sidebar-group-mode";
/**
 * v5 (spec 39.3.1): navigation stopped narrowing the host filter, and older versions narrowed it
 * on their own, so a stored filter says nothing about what the user chose. v5 clears it once.
 */
const SIDEBAR_VIEW_STORE_VERSION = 5;
const FIRST_VERSION_WITH_USER_ONLY_HOST_FILTER = 5;

interface SidebarViewStoreState {
  workspaceSort: WorkspaceSort;
  setWorkspaceSort: (workspaceSort: WorkspaceSort) => void;
  groupMode: SidebarGroupMode;
  showBackground: boolean;
  // Empty means "all hosts". A non-empty list pins the sidebar to those hosts. Only the user
  // changes it, from the display menu (spec 39.3.1).
  hostFilters: string[];
  /** The host the sidebar footer shows, kept apart from the filter. Null until one is chosen. */
  currentHost: string | null;
  toggleBackground: () => void;
  setGroupMode: (mode: SidebarGroupMode) => void;
  toggleHostFilter: (serverId: string) => void;
  clearHostFilters: () => void;
  /**
   * Navigation arrived on a host (a notification, the footer's host picker, a plugin, a link).
   * Makes it the footer's host and, when a filter is on that leaves it out, adds it to the filter.
   * Never narrows the filter.
   */
  focusHost: (serverId: string) => void;
  /** A filter that is on and leaves this host out gets it added; otherwise nothing changes. */
  includeHostInFilter: (serverId: string) => void;
  reconcileHostFilters: (serverIds: readonly string[]) => void;
}

interface SidebarViewPersistedState {
  workspaceSort?: WorkspaceSort;
  groupMode: SidebarGroupMode;
  showBackground: boolean;
  hostFilters: string[];
  currentHost?: string | null;
}

function isSidebarGroupMode(value: unknown): value is SidebarGroupMode {
  return value === "project" || value === "status";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readLegacyGroupMode(persistedState: Record<string, unknown>): SidebarGroupMode | null {
  const groupModeByServerId = persistedState.groupModeByServerId;
  if (!isRecord(groupModeByServerId)) {
    return null;
  }

  const modes = Object.values(groupModeByServerId).filter(isSidebarGroupMode);
  if (modes.length === 0) return null;
  return modes.includes("status") ? "status" : "project";
}

function readHostFilters(persistedState: Record<string, unknown>): string[] {
  const hostFilters = persistedState.hostFilters;
  if (!Array.isArray(hostFilters)) return [];
  return hostFilters.filter((value): value is string => typeof value === "string");
}

/** `version` is the stored state's; omitted means it is already current. */
export function migrateSidebarViewState(
  persistedState: unknown,
  version: number = SIDEBAR_VIEW_STORE_VERSION,
): SidebarViewPersistedState {
  if (!isRecord(persistedState)) {
    return { groupMode: "project", hostFilters: [], showBackground: false };
  }

  const legacyGroupMode = readLegacyGroupMode(persistedState);
  if (legacyGroupMode) {
    return {
      workspaceSort: "created",
      groupMode: legacyGroupMode,
      hostFilters: [],
      showBackground: false,
    };
  }

  return {
    workspaceSort:
      persistedState.workspaceSort === "manual" || persistedState.workspaceSort === "lastPrompt"
        ? persistedState.workspaceSort
        : "created",
    showBackground: persistedState.showBackground === true,
    groupMode: isSidebarGroupMode(persistedState.groupMode) ? persistedState.groupMode : "project",
    hostFilters:
      version < FIRST_VERSION_WITH_USER_ONLY_HOST_FILTER ? [] : readHostFilters(persistedState),
    currentHost: typeof persistedState.currentHost === "string" ? persistedState.currentHost : null,
  };
}

function withHost(hostFilters: string[], serverId: string): string[] {
  if (hostFilters.length === 0 || hostFilters.includes(serverId)) return hostFilters;
  return [...hostFilters, serverId];
}

/** What the "Showing … of … hosts" line reports, or null when the filter hides no known host. */
export function summarizeHostFilter(
  hostFilters: readonly string[],
  knownHostIds: readonly string[],
): { shown: number; total: number } | null {
  if (hostFilters.length === 0) return null;
  const shown = knownHostIds.filter((id) => hostFilters.includes(id)).length;
  if (shown >= knownHostIds.length) return null;
  return { shown, total: knownHostIds.length };
}

export function createSidebarViewStorage(
  backingStorage: StateStorage = AsyncStorage,
): StateStorage {
  return {
    getItem: async (name) => {
      const value = await backingStorage.getItem(name);
      if (value !== null || name !== SIDEBAR_VIEW_STORAGE_KEY) {
        return value;
      }
      return backingStorage.getItem(LEGACY_SIDEBAR_GROUP_MODE_STORAGE_KEY);
    },
    setItem: (name, value) => backingStorage.setItem(name, value),
    removeItem: (name) => backingStorage.removeItem(name),
  };
}

export const useSidebarViewStore = create<SidebarViewStoreState>()(
  persist(
    (set) => ({
      workspaceSort: "created",
      setWorkspaceSort: (workspaceSort) => set({ workspaceSort }),
      groupMode: "project",
      showBackground: false,
      toggleBackground: () => set((state) => ({ showBackground: !state.showBackground })),
      hostFilters: [],
      currentHost: null,
      setGroupMode: (mode) => set({ groupMode: mode }),
      toggleHostFilter: (serverId) =>
        set((state) => ({
          hostFilters: state.hostFilters.includes(serverId)
            ? state.hostFilters.filter((id) => id !== serverId)
            : [...state.hostFilters, serverId],
        })),
      clearHostFilters: () => set({ hostFilters: [] }),
      focusHost: (serverId) =>
        set((state) => ({
          currentHost: serverId,
          hostFilters: withHost(state.hostFilters, serverId),
        })),
      includeHostInFilter: (serverId) =>
        set((state) => {
          const hostFilters = withHost(state.hostFilters, serverId);
          return hostFilters === state.hostFilters ? state : { hostFilters };
        }),
      reconcileHostFilters: (serverIds) =>
        set((state) => {
          if (state.hostFilters.length === 0) {
            return state;
          }
          const allowed = new Set(serverIds);
          const next = state.hostFilters.filter((id) => allowed.has(id));
          if (next.length === state.hostFilters.length) {
            return state;
          }
          return { hostFilters: next };
        }),
    }),
    {
      name: SIDEBAR_VIEW_STORAGE_KEY,
      version: SIDEBAR_VIEW_STORE_VERSION,
      storage: createJSONStorage(createSidebarViewStorage),
      partialize: (state) => ({
        workspaceSort: state.workspaceSort,
        groupMode: state.groupMode,
        showBackground: state.showBackground,
        hostFilters: state.hostFilters,
        currentHost: state.currentHost,
      }),
      migrate: migrateSidebarViewState,
    },
  ),
);
