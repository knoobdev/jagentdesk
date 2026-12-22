import { create } from "zustand";
import type { WorkspaceTabTarget } from "@/workspace-tabs/model";

export interface ClosedWorkspaceTab {
  target: WorkspaceTabTarget;
  closedAt: number;
}

/** A reopen stack this deep reads as "recent tabs", not an archive; older entries drop off. */
const MAX_CLOSED_TABS_PER_WORKSPACE = 10;

interface WorkspaceClosedTabsState {
  /** Per workspace key (`<serverId>:<workspaceId>`), most recently closed last. */
  closed: Record<string, ClosedWorkspaceTab[]>;
  pushClosedTab: (workspaceKey: string, target: WorkspaceTabTarget) => void;
  /** Removes and returns the most recently closed tab, or null when the stack is empty. */
  popClosedTab: (workspaceKey: string) => ClosedWorkspaceTab | null;
  clearClosedTabs: (workspaceKey: string) => void;
}

export const useWorkspaceClosedTabsStore = create<WorkspaceClosedTabsState>((set, get) => ({
  closed: {},
  pushClosedTab: (workspaceKey, target) => {
    const normalized = workspaceKey.trim();
    if (!normalized) return;
    set((state) => {
      const stack = [...(state.closed[normalized] ?? []), { target, closedAt: Date.now() }];
      while (stack.length > MAX_CLOSED_TABS_PER_WORKSPACE) stack.shift();
      return { closed: { ...state.closed, [normalized]: stack } };
    });
  },
  popClosedTab: (workspaceKey) => {
    const normalized = workspaceKey.trim();
    const stack = normalized ? get().closed[normalized] : undefined;
    const entry = stack?.[stack.length - 1];
    if (!entry) return null;
    set((state) => {
      const rest = (state.closed[normalized] ?? []).slice(0, -1);
      const closed = { ...state.closed };
      if (rest.length > 0) {
        closed[normalized] = rest;
      } else {
        delete closed[normalized];
      }
      return { closed };
    });
    return entry;
  },
  clearClosedTabs: (workspaceKey) => {
    const normalized = workspaceKey.trim();
    if (!normalized || !get().closed[normalized]?.length) return;
    set((state) => {
      const closed = { ...state.closed };
      delete closed[normalized];
      return { closed };
    });
  },
}));

/** Whether this workspace has at least one closed tab on its reopen stack. */
export function selectCanReopenClosedTab(
  closed: Record<string, ClosedWorkspaceTab[]>,
  workspaceKey: string | null,
): boolean {
  return Boolean(workspaceKey && (closed[workspaceKey]?.length ?? 0) > 0);
}
