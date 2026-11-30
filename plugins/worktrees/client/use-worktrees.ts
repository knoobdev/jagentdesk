import { useCallback, useEffect, useRef, useState } from "react";
import { create } from "zustand";
import type { WorktreeEntry, WorktreeProjectSummary } from "@jagentdesk/protocol/worktrees";
import {
  useHostRuntimeClient,
  useHostRuntimeIsConnected,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { applyWorktreeSizes } from "./model";

export type WorktreesLoad =
  | { status: "loading" }
  | { status: "error"; error: string }
  | { status: "ready"; worktrees: WorktreeEntry[]; projects: WorktreeProjectSummary[] };

/**
 * The host's worktrees, filtered by project or by the creating agent. Re-reads on
 * `worktrees.changed` when the list changed and merges background sizes in place.
 */
export function useWorktrees(
  serverId: string,
  filter: { projectId?: string | null; agentId?: string | null },
): WorktreesLoad & { reload: () => void } {
  const client = useHostRuntimeClient(serverId);
  const connected = useHostRuntimeIsConnected(serverId);
  const [state, setState] = useState<WorktreesLoad>({ status: "loading" });
  const generation = useRef(0);
  const projectId = filter.projectId ?? null;
  const agentId = filter.agentId ?? null;
  const reload = useCallback(() => {
    if (!client || !connected) return;
    const current = ++generation.current;
    client
      .listWorktrees({
        ...(projectId ? { projectId } : {}),
        ...(agentId ? { agentId } : {}),
      })
      .then(
        (payload) => {
          if (current !== generation.current) return undefined;
          setState(
            payload.error
              ? { status: "error", error: payload.error }
              : { status: "ready", worktrees: payload.worktrees, projects: payload.projects },
          );
          return undefined;
        },
        (error: unknown) => {
          if (current === generation.current)
            setState({
              status: "error",
              error: error instanceof Error ? error.message : String(error),
            });
        },
      );
  }, [agentId, client, connected, projectId]);

  useEffect(() => {
    reload();
    if (!client || !connected) return undefined;
    const subscription = client.observeEvents(["worktrees.changed"]);
    const stop = subscription.subscribe({
      snapshot: () => {},
      update: (message) => {
        if (message.type !== "worktrees.changed") return;
        if (message.payload.listChanged) {
          reload();
          return;
        }
        setState((previous) => {
          if (previous.status !== "ready") return previous;
          const worktrees = applyWorktreeSizes(previous.worktrees, message.payload);
          return worktrees ? { ...previous, worktrees } : previous;
        });
      },
    });
    return () => {
      stop();
      void subscription.release().catch(() => {});
    };
  }, [client, connected, reload]);

  return { ...state, reload };
}

export type WorktreeFilter = "all" | "in_use" | "idle" | "attention";
export type WorktreeSort = "size" | "last_used";

interface WorktreesViewState {
  /** Selected project per host; null is "All projects". */
  projects: Record<string, string | null>;
  /** Selected repository of a non-git project folder per host; null is the whole project. */
  repos: Record<string, string | null>;
  /** "Open Worktrees page" from an agent pre-filters the page by that agent. */
  agents: Record<string, string | null>;
  selectProject: (serverId: string, projectId: string | null, repoRoot?: string | null) => void;
  filterByAgent: (serverId: string, agentId: string | null) => void;
}

export const useWorktreesView = create<WorktreesViewState>((set) => ({
  projects: {},
  repos: {},
  agents: {},
  selectProject: (serverId, projectId, repoRoot = null) =>
    set((state) => ({
      projects: { ...state.projects, [serverId]: projectId },
      repos: { ...state.repos, [serverId]: projectId ? repoRoot : null },
    })),
  filterByAgent: (serverId, agentId) =>
    set((state) => ({ agents: { ...state.agents, [serverId]: agentId } })),
}));
