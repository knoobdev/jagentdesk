import {
  DockDraftChat,
  PROXY_AGENT_LABEL,
  type DockDraftChatAgentInput,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { useCallback } from "react";
import { buildProxySystemPrompt, proxyChatTitle } from "./proxy-ask-agent";
import { type AgentSnapshotPayload } from "@jagentdesk/protocol/messages";
import { type CreateAgentRequestOptions } from "@jagentdesk/client/internal/daemon-client";

export { PROXY_AGENT_LABEL } from "../../../packages/app/src/plugins/builtin/host-api";

/** Assemble the flat createAgent options for a Workbench chat. */
function buildProxyCreateOptions(input: {
  provider: string;
  cwd: string;
  serverId: string;
  text: string;
  clientMessageId: string;
  modeId?: string;
  model?: string;
  thinkingOptionId?: string;
  featureValues?: Record<string, unknown>;
  images?: CreateAgentRequestOptions["images"];
  attachments?: CreateAgentRequestOptions["attachments"];
}): CreateAgentRequestOptions {
  const options: CreateAgentRequestOptions = {
    provider: input.provider,
    cwd: input.cwd,
    systemPrompt: buildProxySystemPrompt(),
    labels: { [PROXY_AGENT_LABEL]: input.serverId },
    clientMessageId: input.clientMessageId,
  };
  if (input.modeId) options.modeId = input.modeId;
  if (input.model) options.model = input.model;
  if (input.thinkingOptionId) options.thinkingOptionId = input.thinkingOptionId;
  if (input.featureValues) options.featureValues = input.featureValues;
  const title = proxyChatTitle(input.text);
  if (title) options.title = title;
  if (input.text) options.initialPrompt = input.text;
  if (input.images && input.images.length > 0) options.images = input.images;
  if (input.attachments && input.attachments.length > 0) options.attachments = input.attachments;
  return options;
}

/**
 * The pre-agent chat surface for the Workbench: the REAL agent composer with NO agent created yet.
 * The agent is created only when the user sends a message — seeded with the Workbench system prompt
 * + label and titled from that message. Mirrors SimDraftChat.
 */
export function ProxyDraftChat({
  serverId,
  cwd,
  isPaneFocused,
  onCreated,
}: {
  serverId: string;
  cwd: string;
  isPaneFocused: boolean;
  onCreated: (input: { serverId: string; agentId: string; workspaceId: string | null }) => void;
}) {
  const buildOptions = useCallback(
    (input: DockDraftChatAgentInput) => buildProxyCreateOptions({ ...input, serverId }),
    [serverId],
  );
  const handleCreated = useCallback(
    (result: AgentSnapshotPayload) =>
      onCreated({ serverId, agentId: result.id, workspaceId: result.workspaceId ?? null }),
    [onCreated, serverId],
  );
  return (
    <DockDraftChat
      serverId={serverId}
      tabId={`workbench-draft-${serverId}`}
      testID="workbench-draft-chat"
      cwd={cwd}
      isPaneFocused={isPaneFocused}
      dockWorkspace
      buildOptions={buildOptions}
      onCreated={handleCreated}
    />
  );
}
