import { router, type Href } from "expo-router";
import { useDraftStore } from "@/stores/draft-store";
import {
  buildDraftStoreKey,
  buildNewWorkspaceDraftKey,
  generateDraftId,
} from "@/stores/draft-keys";
import { buildNewWorkspaceRoute } from "@/utils/host-routes";
import { navigateToAgent } from "@/utils/navigate-to-agent";

/**
 * Puts `text` in an agent composer as a draft and opens it, without sending ("Ask agent about
 * this", spec 43.3). With `agentId` the text goes below whatever that agent's draft already holds;
 * without it a new agent draft opens on the host.
 */
export function draftAgentMessage(input: {
  serverId: string;
  text: string;
  agentId?: string | null;
}): void {
  const store = useDraftStore.getState();
  if (input.agentId) {
    const draftKey = buildDraftStoreKey({ serverId: input.serverId, agentId: input.agentId });
    const current = store.getDraftInput(draftKey)?.text.trimEnd() ?? "";
    store.replaceDraftText({
      draftKey,
      text: current ? `${current}\n\n${input.text}` : input.text,
    });
    navigateToAgent({ serverId: input.serverId, agentId: input.agentId, asTab: true });
    return;
  }
  const draftId = generateDraftId();
  store.replaceDraftText({ draftKey: buildNewWorkspaceDraftKey(draftId), text: input.text });
  router.navigate(buildNewWorkspaceRoute({ serverId: input.serverId, draftId }) as Href);
}
