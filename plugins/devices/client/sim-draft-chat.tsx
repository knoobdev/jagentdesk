import {
  DockDraftChat,
  SIM_AGENT_LABEL,
  type DockDraftChatAgentInput,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { buildSimSystemPrompt, simChatTitle } from "./sim-ask-agent";
import { useCallback } from "react";
import { type AgentSnapshotPayload } from "@jagentdesk/protocol/messages";
import { type SimDevice } from "@jagentdesk/protocol/simulator/rpc-schemas";
import { type CreateAgentRequestOptions } from "@jagentdesk/client/internal/daemon-client";

export { SIM_AGENT_LABEL } from "../../../packages/app/src/plugins/builtin/host-api";

/** Assemble the flat createAgent options for a fleet chat. */
function buildSimCreateOptions(input: {
  provider: string;
  cwd: string;
  serverId: string;
  devices: readonly SimDevice[];
  selected: SimDevice | null;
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
    systemPrompt: buildSimSystemPrompt({ devices: input.devices, selected: input.selected }),
    labels: { [SIM_AGENT_LABEL]: input.serverId },
    clientMessageId: input.clientMessageId,
  };
  if (input.modeId) options.modeId = input.modeId;
  if (input.model) options.model = input.model;
  if (input.thinkingOptionId) options.thinkingOptionId = input.thinkingOptionId;
  if (input.featureValues) options.featureValues = input.featureValues;
  const title = simChatTitle(input.text);
  if (title) options.title = title;
  if (input.text) options.initialPrompt = input.text;
  if (input.images && input.images.length > 0) options.images = input.images;
  if (input.attachments && input.attachments.length > 0) options.attachments = input.attachments;
  return options;
}

/**
 * The pre-agent chat surface for the simulator fleet: the REAL agent composer with NO agent
 * created yet. The agent is created only when the user sends a message — seeded with the fleet
 * system prompt + label and titled from that message. Mirrors DatabaseDraftChat.
 */
export function SimDraftChat({
  serverId,
  devices,
  selected,
  cwd,
  isPaneFocused,
  onCreated,
}: {
  serverId: string;
  devices: readonly SimDevice[];
  selected: SimDevice | null;
  cwd: string;
  isPaneFocused: boolean;
  onCreated: (input: { serverId: string; agentId: string; workspaceId: string | null }) => void;
}) {
  const buildOptions = useCallback(
    (input: DockDraftChatAgentInput) =>
      buildSimCreateOptions({ ...input, serverId, devices, selected }),
    [devices, selected, serverId],
  );
  const handleCreated = useCallback(
    (result: AgentSnapshotPayload) =>
      onCreated({ serverId, agentId: result.id, workspaceId: result.workspaceId ?? null }),
    [onCreated, serverId],
  );
  return (
    <DockDraftChat
      serverId={serverId}
      tabId={`simfleet-draft-${serverId}`}
      cwd={cwd}
      isPaneFocused={isPaneFocused}
      dockWorkspace
      buildOptions={buildOptions}
      onCreated={handleCreated}
    />
  );
}
