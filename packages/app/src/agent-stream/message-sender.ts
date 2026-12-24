import type { AgentMessage } from "@jagentdesk/protocol/agent-message";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import type { ToastApi } from "@/components/toast-host";
import { useHosts, type HostRuntimeConnectionStatus } from "@/runtime/host-runtime";
import { hostConnectionStatus } from "@/subagents/host-connection";
import { canShowAgentsOf } from "@/subagents/remote-calls";
import { navigateToAgent } from "@/utils/navigate-to-agent";

type MessageSender = AgentMessage["sender"];

interface HostName {
  serverId: string;
  label: string;
}

export type SenderOpenDecision =
  | { kind: "open"; serverId: string }
  | { kind: "unavailable"; hostLabel: string }
  /** This app has never connected to the sender's host, so the row offers nothing to press. */
  | { kind: "unknown-host" };

/**
 * Where a message's sender opens. A sender on another host (spec 39.4) names it in `serverId`; one
 * without a `serverId` lives where the chat does.
 */
export function decideSenderOpen(input: {
  sender: MessageSender;
  chatServerId: string;
  hosts: readonly HostName[];
  hostStatus: (serverId: string) => HostRuntimeConnectionStatus | null;
}): SenderOpenDecision {
  const serverId = input.sender.serverId ?? input.chatServerId;
  if (serverId === input.chatServerId) return { kind: "open", serverId };
  const host = input.hosts.find((candidate) => candidate.serverId === serverId);
  if (!host) return { kind: "unknown-host" };
  if (!canShowAgentsOf(input.hostStatus(serverId)))
    return { kind: "unavailable", hostLabel: host.label };
  return { kind: "open", serverId };
}

export function useMessageSenderNavigation(chatServerId: string, toast?: ToastApi | null) {
  const { t } = useTranslation();
  const hosts = useHosts();
  const decide = useCallback(
    (sender: MessageSender) =>
      decideSenderOpen({ sender, chatServerId, hosts, hostStatus: hostConnectionStatus }),
    [chatServerId, hosts],
  );
  const canPressSender = useCallback(
    (sender: MessageSender | undefined) =>
      sender !== undefined && decide(sender).kind !== "unknown-host",
    [decide],
  );
  const openSender = useCallback(
    (sender: MessageSender) => {
      const decision = decide(sender);
      if (decision.kind === "open") {
        navigateToAgent({ serverId: decision.serverId, agentId: sender.id });
      } else if (decision.kind === "unavailable") {
        toast?.error(
          t("subagents.remoteCalls.hostUnavailableNotice", { host: decision.hostLabel }),
        );
      }
    },
    [decide, t, toast],
  );
  return { canPressSender, openSender };
}
