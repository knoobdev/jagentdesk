import type { MutableDaemonConfig } from "@jagentdesk/protocol/messages";
import { daemonConfigQueryKey } from "@/data/daemon-config";
import { queryClient } from "@/data/query-client";
import { i18n } from "@/i18n/i18next";
import { selectHostFeature } from "@/runtime/host-features";
import { useSessionStore } from "@/stores/session-store";
import { confirmDialog } from "@/utils/confirm-dialog";
import { detachedToOfferStop } from "./format";

async function readStopDetachedSetting(serverId: string): Promise<boolean | undefined> {
  const client = useSessionStore.getState().sessions[serverId]?.client;
  if (!client) return undefined;
  const config = await queryClient
    .ensureQueryData<MutableDaemonConfig>({
      queryKey: daemonConfigQueryKey(serverId),
      queryFn: async () => (await client.getDaemonConfig()).config,
    })
    .catch(() => null);
  return config?.stopDetachedOnStop;
}

/**
 * ADR-0075 §3: when the user stops or archives an agent that left detached processes running,
 * ask whether to stop them too, Stop them by default. Settings → host → Agents turns the question
 * off. Detached coders kept running after the user told agents to stop, and one of them started
 * the app after it was replaced.
 */
export async function offerToStopDetached(input: {
  serverId: string;
  agentId: string;
}): Promise<void> {
  const state = useSessionStore.getState();
  const session = state.sessions[input.serverId];
  const agent = session?.agents.get(input.agentId) ?? session?.agentDetails.get(input.agentId);
  const supported = selectHostFeature(state, input.serverId, "agentDetachedStopAll");
  const count = detachedToOfferStop({
    count: agent?.progress?.detached,
    supported,
    setting: supported ? await readStopDetachedSetting(input.serverId) : undefined,
  });
  const client = session?.client;
  if (!count || !client) return;
  const confirmed = await confirmDialog({
    title: i18n.t("detached.alsoStopTitle", { count }),
    message: i18n.t("detached.alsoStopMessage"),
    confirmLabel: i18n.t("detached.alsoStopConfirm"),
    cancelLabel: i18n.t("detached.alsoStopKeep"),
    destructive: true,
  });
  if (!confirmed) return;
  await client.stopAgentDetachedAll({ agentId: input.agentId });
}
