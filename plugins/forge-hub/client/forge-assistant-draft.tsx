import { useCallback } from "react";
import {
  DockDraftChat,
  type DockDraftChatAgentInput,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { type AgentSnapshotPayload, type ForgeRepoRef } from "@jagentdesk/protocol/messages";
import { type CreateAgentRequestOptions } from "@jagentdesk/client/internal/daemon-client";

// A dedicated Forge assistant per host + repo scope; reused across opens (see
// forge-assistant-panel.tsx). FORGE_ASSISTANT_LABEL marks the agent as a Forge
// assistant; FORGE_ASSISTANT_REPO_LABEL records the repo whose context is baked
// into its system prompt, so switching repos reuses that repo's OWN assistant
// (correct context) instead of answering about the previously selected repo.
export const FORGE_ASSISTANT_LABEL = "jagentdesk.forge.assistant";
export const FORGE_ASSISTANT_REPO_LABEL = "jagentdesk.forge.assistant.repo";

/** Stable key for the repo baked into an assistant's context — `null` (no repo
 *  in context) maps to "__all__" so that case reuses its own dedicated agent. */
export function repoScopeKey(repo: ForgeRepoRef | null): string {
  return repo ? `${repo.forge}/${repo.owner}/${repo.name}` : "__all__";
}

/**
 * The Forge assistant's provider-agnostic instructions. It drives the shared
 * `forge_*` MCP tools (injected into every agent) to manage the user's
 * GitHub / GitLab / Bitbucket from afar. Product strings stay in English.
 */
export function buildForgeAssistantSystemPrompt(repo: ForgeRepoRef | null): string {
  const lines = [
    "You are the Forge assistant inside JAgentDesk.",
    "You manage the user's GitHub, GitLab, and Bitbucket repositories from afar using the forge_* tools: forge_list_repos, forge_list_change_requests, forge_get_change_request_files, forge_list_pipelines, forge_list_issues, forge_read_file, forge_list_commits, and the write tools forge_comment_issue, forge_create_issue, forge_rerun_pipeline, forge_merge_change_request, and forge_create_change_request.",
    "Prefer the forge_* tools over shell or git commands.",
    "Every write tool asks the user to approve through a permission prompt, so tell the user what you are about to do before you call one.",
  ];
  if (repo) {
    lines.push(
      `The repository currently in context is ${repo.forge}/${repo.owner}/${repo.name}. Operate on it by default unless the user names another repository.`,
    );
  } else {
    lines.push(
      "No repository is in context yet. Call forge_list_repos first to discover the user's repositories before acting.",
    );
  }
  return lines.join("\n");
}

function forgeChatTitle(repo: ForgeRepoRef | null, text: string): string {
  const trimmed = text.trim().replace(/\s+/g, " ");
  const scope = repo ? `${repo.owner}/${repo.name}` : "Forge";
  if (!trimmed) return `${scope} · assistant`;
  const snippet = trimmed.length > 48 ? `${trimmed.slice(0, 48)}…` : trimmed;
  return `${scope} · ${snippet}`;
}

/** Assemble the flat createAgent options for the Forge assistant (kept out of
 *  the create-flow callback so its cyclomatic complexity stays readable). */
function buildForgeCreateOptions(input: {
  provider: string;
  cwd: string;
  repo: ForgeRepoRef | null;
  text: string;
  clientMessageId: string;
  modeId?: string;
  model?: string;
  thinkingOptionId?: string;
  featureValues?: Record<string, unknown>;
  images?: CreateAgentRequestOptions["images"];
  attachments?: CreateAgentRequestOptions["attachments"];
}): CreateAgentRequestOptions {
  const { provider, cwd, repo, text } = input;
  const options: CreateAgentRequestOptions = {
    provider,
    cwd,
    systemPrompt: buildForgeAssistantSystemPrompt(repo),
    labels: {
      [FORGE_ASSISTANT_LABEL]: "true",
      [FORGE_ASSISTANT_REPO_LABEL]: repoScopeKey(repo),
    },
    clientMessageId: input.clientMessageId,
  };
  if (input.modeId) options.modeId = input.modeId;
  if (input.model) options.model = input.model;
  if (input.thinkingOptionId) options.thinkingOptionId = input.thinkingOptionId;
  if (input.featureValues) options.featureValues = input.featureValues;
  const title = forgeChatTitle(repo, text);
  if (title) options.title = title;
  if (text) options.initialPrompt = text;
  if (input.images && input.images.length > 0) options.images = input.images;
  if (input.attachments && input.attachments.length > 0) options.attachments = input.attachments;
  return options;
}

/**
 * The pre-agent chat surface for the Forge assistant: the REAL agent composer
 * (model / thinking / permission / @files / commands) with NO agent created
 * yet. The assistant agent is created only when the user actually sends a
 * message — seeded with the Forge system prompt + label and titled from that
 * message. Mirrors ClusterDraftChat / DatabaseDraftChat. Shared desktop +
 * mobile.
 */
export function ForgeAssistantDraft({
  serverId,
  repo,
  cwd,
  isPaneFocused,
  onCreated,
}: {
  serverId: string;
  repo: ForgeRepoRef | null;
  cwd: string;
  isPaneFocused: boolean;
  onCreated: (input: { agentId: string; workspaceId: string | null }) => void;
}) {
  const buildOptions = useCallback(
    (input: DockDraftChatAgentInput) => buildForgeCreateOptions({ ...input, repo }),
    [repo],
  );
  const handleCreated = useCallback(
    (result: AgentSnapshotPayload) =>
      onCreated({ agentId: result.id, workspaceId: result.workspaceId ?? null }),
    [onCreated],
  );
  return (
    <DockDraftChat
      serverId={serverId}
      tabId="forge-assistant-draft"
      cwd={cwd}
      isPaneFocused={isPaneFocused}
      testID="forge-assistant-draft"
      dockWorkspace={false}
      buildOptions={buildOptions}
      onCreated={handleCreated}
    />
  );
}
