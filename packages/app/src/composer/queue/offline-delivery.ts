import type { DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import { dispatchComposerAgentMessage, enqueueComposerAgentMessage } from "@/composer/actions";
import { resolveComposerAttachmentSubmitFormat } from "@/composer/attachments/submit";
import { createMessageSubmissionWriter } from "@/composer/submission/writer";
import { prepareBuiltinTurn } from "@/plugins/builtin/surfaces";
import { useSessionStore } from "@/stores/session-store";
import type { OfflineQueuedMessage } from "./offline-outbox";

/**
 * Sends one queued message the way the composer would have sent it with the host connected: the
 * same attachment format, builtin turn preparation, and submission writer, so the user's bubble
 * appears in the timeline as the host takes it.
 */
export async function deliverOfflineQueuedMessage(input: {
  client: DaemonClient;
  serverId: string;
  agentId: string;
  message: OfflineQueuedMessage;
}): Promise<void> {
  const { client, serverId, agentId, message } = input;
  const features = useSessionStore.getState().sessions[serverId]?.serverInfo?.features;
  const attachmentSubmitFormat = resolveComposerAttachmentSubmitFormat({
    supportsForgeAttachments: features?.forgeSearch === true,
  });
  const turnSkills = prepareBuiltinTurn({ serverId, agentId, text: message.text });
  // COMPAT(agentMessageQueue): a host without the queue takes the message as a steer.
  if (message.delivery === "queue" && features?.agentMessageQueue === true) {
    await enqueueComposerAgentMessage({
      client,
      agentId,
      text: message.text,
      attachments: message.attachments,
      attachmentSubmitFormat,
      skillIds: turnSkills.skillIds,
      hiddenAttachments: message.hiddenAttachments,
    });
  } else {
    await dispatchComposerAgentMessage({
      client,
      agentId,
      text: message.text,
      attachments: message.attachments,
      attachmentSubmitFormat,
      submission: createMessageSubmissionWriter(serverId),
      skillIds: turnSkills.skillIds,
      activeTurnBehavior: message.delivery === "queue" ? "steer" : message.activeTurnBehavior,
      hiddenAttachments: message.hiddenAttachments,
    });
  }
  turnSkills.commit();
}
