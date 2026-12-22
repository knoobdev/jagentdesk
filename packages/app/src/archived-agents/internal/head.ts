import { useFetchQuery } from "@/data/query";
import { toErrorMessage } from "@/utils/error-messages";
import { useHostRuntimeClient, useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { fetchArchivedAgentsPage, isBackgroundWorkspace, type ArchivedAgent } from "./fetch";
import { useCanListArchivedAgents, type WorkspaceRef } from "./use-archived-agents";

export interface LatestArchivedAgents {
  /** Latest archive first. */
  agents: readonly ArchivedAgent[];
  /** The host has not answered for this workspace yet. */
  pending: boolean;
  /** Why the host did not answer. */
  error: string | null;
}

const NO_AGENTS: readonly ArchivedAgent[] = [];

/**
 * The workspace's latest `limit` archived agents, from one request to the host. The fork's
 * daemon keeps no archive head, so there is no sync store to prefer over the fetch.
 */
export function useLatestArchivedAgents(
  workspace: WorkspaceRef | null,
  limit: number,
): LatestArchivedAgents {
  const serverId = workspace?.serverId ?? "";
  const workspaceId = workspace?.workspaceId ?? "";
  const client = useHostRuntimeClient(serverId);
  const connected = useHostRuntimeIsConnected(serverId);
  const supported = useCanListArchivedAgents(workspace?.serverId ?? null);
  const enabled = workspace !== null && supported && connected && client !== null;
  const query = useFetchQuery({
    queryKey: ["latestArchivedAgents", serverId, workspaceId, limit],
    queryFn: async () => {
      if (!client) throw new Error("The host is not connected.");
      const page = await fetchArchivedAgentsPage({
        client,
        serverId,
        workspaceId,
        inBackgroundWorkspace: isBackgroundWorkspace(serverId, workspaceId),
        search: "",
        limit,
        cursor: null,
      });
      return page.agents;
    },
    dataShape: "list",
    staleTimeMs: 0,
    enabled,
  });
  return {
    agents: enabled ? (query.data ?? NO_AGENTS) : NO_AGENTS,
    pending: enabled && query.isLoading,
    error: enabled && query.error ? toErrorMessage(query.error) : null,
  };
}
