import {
  CLUSTER_AGENT_LABEL,
  DockDraftChat,
  type DockDraftChatAgentInput,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { useCallback } from "react";
import { buildClusterSystemPrompt } from "./cluster-ask-agent";
import { clusterChatTitle } from "./cluster-chat-title";
import { type ClusterComposerResource } from "./cluster-composer";
import { type AgentSnapshotPayload } from "@jagentdesk/protocol/messages";
import { type CreateAgentRequestOptions } from "@jagentdesk/client/internal/daemon-client";

/** Assemble the flat createAgent options for a cluster chat (kept out of the
 *  create-flow callback so its cyclomatic complexity stays readable). */
function buildClusterCreateOptions(input: {
  provider: string;
  cwd: string;
  clusterId: string;
  clusterName: string;
  resource?: ClusterComposerResource;
  text: string;
  clientMessageId: string;
  modeId?: string;
  model?: string;
  thinkingOptionId?: string;
  featureValues?: Record<string, unknown>;
  images?: CreateAgentRequestOptions["images"];
  attachments?: CreateAgentRequestOptions["attachments"];
}): CreateAgentRequestOptions {
  const { provider, cwd, clusterId, clusterName, resource, text } = input;
  const options: CreateAgentRequestOptions = {
    provider,
    cwd,
    systemPrompt: buildClusterSystemPrompt({
      clusterId,
      kind: resource?.kind ?? "cluster",
      namespace: resource?.namespace,
      name: resource?.name,
      yaml: resource?.yaml ?? undefined,
      logs: resource?.logs ?? undefined,
    }),
    labels: { [CLUSTER_AGENT_LABEL]: clusterId },
    clientMessageId: input.clientMessageId,
  };
  if (input.modeId) options.modeId = input.modeId;
  if (input.model) options.model = input.model;
  if (input.thinkingOptionId) options.thinkingOptionId = input.thinkingOptionId;
  if (input.featureValues) options.featureValues = input.featureValues;
  const title = clusterChatTitle(clusterName, text);
  if (title) options.title = title;
  if (text) options.initialPrompt = text;
  if (input.images && input.images.length > 0) options.images = input.images;
  if (input.attachments && input.attachments.length > 0) options.attachments = input.attachments;
  return options;
}

/**
 * The pre-agent chat surface for a cluster: the REAL agent composer (model /
 * thinking / permission / @files / commands / subagents) with NO agent created
 * yet. The cluster agent is created only when the user actually sends a message —
 * seeded with the cluster's system prompt + labels and titled from that message
 * (like a normal chat agent, but prefixed with the cluster to stay distinct).
 * Shared by desktop + mobile.
 */
export function ClusterDraftChat({
  serverId,
  clusterId,
  clusterName,
  resource,
  cwd,
  isPaneFocused,
  onCreated,
}: {
  serverId: string;
  clusterId: string;
  clusterName: string;
  resource?: ClusterComposerResource;
  cwd: string;
  isPaneFocused: boolean;
  onCreated: (input: { clusterId: string; agentId: string; workspaceId: string | null }) => void;
}) {
  const buildOptions = useCallback(
    (input: DockDraftChatAgentInput) =>
      buildClusterCreateOptions({ ...input, clusterId, clusterName, resource }),
    [clusterId, clusterName, resource],
  );
  const handleCreated = useCallback(
    (result: AgentSnapshotPayload) =>
      onCreated({ clusterId, agentId: result.id, workspaceId: result.workspaceId ?? null }),
    [clusterId, onCreated],
  );
  return (
    <DockDraftChat
      serverId={serverId}
      tabId={`cluster-draft-${clusterId}`}
      cwd={cwd}
      isPaneFocused={isPaneFocused}
      dockWorkspace
      buildOptions={buildOptions}
      onCreated={handleCreated}
    />
  );
}
