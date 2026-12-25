import { useCallback } from "react";
import {
  DockDraftChat,
  type DockDraftChatAgentInput,
} from "../../../../packages/app/src/plugins/builtin/host-api";
import { type AgentSnapshotPayload } from "@jagentdesk/protocol/messages";
import { type CreateAgentRequestOptions } from "@jagentdesk/client/internal/daemon-client";
import {
  buildJiraAssistantSystemPrompt,
  JIRA_ASSISTANT_LABEL,
  JIRA_ASSISTANT_SCOPE_LABEL,
  jiraAssistantScope,
  jiraAssistantTitle,
  type JiraAssistantContext,
} from "./context";

// The Jira assistant before its agent exists: the shared dock draft chat; the agent is created on
// the first message with the Jira system prompt and labels (same flow as the Forge assistant).

function buildJiraCreateOptions(
  context: JiraAssistantContext,
  input: DockDraftChatAgentInput,
): CreateAgentRequestOptions {
  const options: CreateAgentRequestOptions = {
    provider: input.provider,
    cwd: input.cwd,
    systemPrompt: buildJiraAssistantSystemPrompt(context),
    labels: {
      [JIRA_ASSISTANT_LABEL]: "true",
      [JIRA_ASSISTANT_SCOPE_LABEL]: jiraAssistantScope(context),
    },
    clientMessageId: input.clientMessageId,
    title: jiraAssistantTitle(context, input.text),
    ...(input.text ? { initialPrompt: input.text } : {}),
  };
  if (input.modeId) options.modeId = input.modeId;
  if (input.model) options.model = input.model;
  if (input.thinkingOptionId) options.thinkingOptionId = input.thinkingOptionId;
  if (input.featureValues) options.featureValues = input.featureValues;
  if (input.attachments && input.attachments.length > 0) options.attachments = input.attachments;
  return options;
}

export function JiraAssistantDraft({
  serverId,
  context,
  cwd,
  onCreated,
}: {
  serverId: string;
  context: JiraAssistantContext;
  cwd: string;
  onCreated: (input: { agentId: string; workspaceId: string | null }) => void;
}) {
  const buildOptions = useCallback(
    (input: DockDraftChatAgentInput) => buildJiraCreateOptions(context, input),
    [context],
  );
  const handleCreated = useCallback(
    (result: AgentSnapshotPayload) =>
      onCreated({ agentId: result.id, workspaceId: result.workspaceId ?? null }),
    [onCreated],
  );
  return (
    <DockDraftChat
      serverId={serverId}
      tabId="jira-assistant-draft"
      cwd={cwd}
      isPaneFocused
      autoFocus
      testID="jira-assistant-draft"
      dockWorkspace={false}
      buildOptions={buildOptions}
      onCreated={handleCreated}
    />
  );
}
