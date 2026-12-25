import { useFetchQuery } from "@/data/query";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import { useSessionStore } from "@/stores/session-store";

/**
 * Spec 49 A49.11: the daemon says the warm-cache ledger nudge went out and the ledger is
 * still stale while the agent sits idle on a large context — it will NOT roll over on its
 * own, so the composer offers the manual rollover instead.
 *
 * Asked again only when the agent's record changes, never on a timer: the chip's inputs (turn
 * end, usage, ledger notes) all arrive with an agent update. A 30 s poll per open chat made the
 * daemon rebuild a long agent's ledger every 30 s (spec 47 B12). A running agent is never idle,
 * so the daemon is not asked while it runs.
 */
export function useAutoRolloverChip(input: {
  serverId: string;
  agentId: string | null;
  enabled: boolean;
}): boolean {
  const client = useHostRuntimeClient(input.serverId);
  const agentState = useSessionStore((state) => {
    if (!input.agentId) return null;
    const session = state.sessions[input.serverId];
    const agent = session?.agents.get(input.agentId) ?? session?.agentDetails.get(input.agentId);
    if (!agent) return null;
    return agent.status === "running" ? RUNNING : `${agent.status}:${agent.updatedAt.getTime()}`;
  });
  const enabled =
    input.enabled && Boolean(client) && Boolean(input.agentId) && agentState !== RUNNING;
  const query = useFetchQuery<boolean>({
    queryKey: ["autoRolloverChip", input.serverId, input.agentId, agentState],
    dataShape: "value",
    // One answer per agent state; a new state is a new key.
    staleTimeMs: AGENT_STATE_ANSWER_MS,
    enabled,
    queryFn: async () => {
      if (!client || !input.agentId) return false;
      const payload = await client.getAgentLedger(input.agentId);
      return payload.autoRolloverChip ?? false;
    },
  });
  return enabled ? (query.data ?? false) : false;
}

const RUNNING = "running";
const AGENT_STATE_ANSWER_MS = 24 * 60 * 60 * 1000;
