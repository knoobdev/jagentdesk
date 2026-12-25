import {
  DATABASE_AGENT_LABEL,
  DockDraftChat,
  type DockDraftChatAgentInput,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { useCallback } from "react";
import { buildDatabaseSystemPrompt } from "./database-ask-agent";
import { databaseChatTitle } from "./database-chat-title";
import { type AgentSnapshotPayload } from "@jagentdesk/protocol/messages";
import { type CreateAgentRequestOptions } from "@jagentdesk/client/internal/daemon-client";

export interface DatabaseComposerContext {
  engine: string;
  schema?: string;
  table?: string;
}

/** Assemble the flat createAgent options for a database chat (kept out of the
 *  create-flow callback so its cyclomatic complexity stays readable). */
function buildDatabaseCreateOptions(input: {
  provider: string;
  cwd: string;
  databaseId: string;
  databaseName: string;
  context: DatabaseComposerContext;
  text: string;
  clientMessageId: string;
  modeId?: string;
  model?: string;
  thinkingOptionId?: string;
  featureValues?: Record<string, unknown>;
  images?: CreateAgentRequestOptions["images"];
  attachments?: CreateAgentRequestOptions["attachments"];
}): CreateAgentRequestOptions {
  const { provider, cwd, databaseId, databaseName, context, text } = input;
  const options: CreateAgentRequestOptions = {
    provider,
    cwd,
    systemPrompt: buildDatabaseSystemPrompt({
      databaseId,
      engine: context.engine,
      databaseName,
      schema: context.schema,
      table: context.table,
    }),
    labels: { [DATABASE_AGENT_LABEL]: databaseId },
    clientMessageId: input.clientMessageId,
  };
  if (input.modeId) options.modeId = input.modeId;
  if (input.model) options.model = input.model;
  if (input.thinkingOptionId) options.thinkingOptionId = input.thinkingOptionId;
  if (input.featureValues) options.featureValues = input.featureValues;
  const title = databaseChatTitle(databaseName, text);
  if (title) options.title = title;
  if (text) options.initialPrompt = text;
  if (input.images && input.images.length > 0) options.images = input.images;
  if (input.attachments && input.attachments.length > 0) options.attachments = input.attachments;
  return options;
}

/**
 * The pre-agent chat surface for a database: the REAL agent composer with NO
 * agent created yet. The database agent is created only when the user actually
 * sends a message — seeded with the database system prompt + label and titled
 * from that message. Mirrors ClusterDraftChat. Shared desktop + mobile.
 */
export function DatabaseDraftChat({
  serverId,
  databaseId,
  databaseName,
  context,
  cwd,
  isPaneFocused,
  onCreated,
}: {
  serverId: string;
  databaseId: string;
  databaseName: string;
  context: DatabaseComposerContext;
  cwd: string;
  isPaneFocused: boolean;
  onCreated: (input: { databaseId: string; agentId: string; workspaceId: string | null }) => void;
}) {
  const buildOptions = useCallback(
    (input: DockDraftChatAgentInput) =>
      buildDatabaseCreateOptions({ ...input, databaseId, databaseName, context }),
    [context, databaseId, databaseName],
  );
  const handleCreated = useCallback(
    (result: AgentSnapshotPayload) =>
      onCreated({ databaseId, agentId: result.id, workspaceId: result.workspaceId ?? null }),
    [databaseId, onCreated],
  );
  return (
    <DockDraftChat
      serverId={serverId}
      tabId={`database-draft-${databaseId}`}
      cwd={cwd}
      isPaneFocused={isPaneFocused}
      dockWorkspace
      buildOptions={buildOptions}
      onCreated={handleCreated}
    />
  );
}
