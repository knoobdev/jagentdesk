import { retainAttachmentForGarbageCollection } from "@/attachments/gc-retention";
import { i18n } from "@/i18n/i18next";

export type AgentInputSubmitResult = "noop" | "queued" | "submitted" | "failed";

export function collectManagedAttachmentIds(attachments: readonly unknown[]): string[] {
  const ids: string[] = [];
  for (const attachment of attachments) {
    if (typeof attachment !== "object" || attachment === null || !("kind" in attachment)) {
      continue;
    }
    if (
      attachment.kind === "image" &&
      "metadata" in attachment &&
      typeof attachment.metadata === "object" &&
      attachment.metadata !== null &&
      "id" in attachment.metadata &&
      typeof attachment.metadata.id === "string"
    ) {
      ids.push(attachment.metadata.id);
      continue;
    }
    if (
      attachment.kind === "browser_element" &&
      "attachment" in attachment &&
      typeof attachment.attachment === "object" &&
      attachment.attachment !== null &&
      "screenshot" in attachment.attachment &&
      typeof attachment.attachment.screenshot === "object" &&
      attachment.attachment.screenshot !== null &&
      "id" in attachment.attachment.screenshot &&
      typeof attachment.attachment.screenshot.id === "string"
    ) {
      ids.push(attachment.attachment.screenshot.id);
    }
  }
  return ids;
}

export interface AgentInputSubmitActionInput<TAttachment> {
  message: string;
  attachments: TAttachment[];
  hasExternalContent?: boolean;
  allowEmptySubmit?: boolean;
  submitBehavior?: "clear" | "preserve-and-lock";
  forceSend?: boolean;
  isAgentRunning: boolean;
  canSubmit: boolean;
  /** Resolves once the host has the message in its queue. */
  queueMessage: (input: { message: string; attachments: TAttachment[] }) => Promise<void>;
  submitMessage: (input: { message: string; attachments: TAttachment[] }) => Promise<void>;
  /** Draft revision; text typed after the submit started survives the send settling. */
  getDraftRevision?: () => number;
  clearDraft: (lifecycle: "sent" | "abandoned") => void;
  setUserInput: (text: string) => void;
  setAttachments: (attachments: TAttachment[]) => void;
  setSendError: (message: string | null) => void;
  setIsProcessing: (isProcessing: boolean) => void;
  onSubmitError?: (error: unknown) => void;
  failedToSendMessage?: string;
}

function hasSubmittableContent<TAttachment>(
  input: AgentInputSubmitActionInput<TAttachment>,
  trimmedMessage: string,
): boolean {
  return Boolean(
    trimmedMessage ||
    input.attachments.length > 0 ||
    input.hasExternalContent ||
    input.allowEmptySubmit,
  );
}

export async function submitAgentInput<TAttachment>(
  input: AgentInputSubmitActionInput<TAttachment>,
): Promise<AgentInputSubmitResult> {
  const trimmedMessage = input.message.trim();
  const attachments = input.attachments;
  const shouldClearOnSubmit = input.submitBehavior !== "preserve-and-lock";

  if (!hasSubmittableContent(input, trimmedMessage) || !input.canSubmit) {
    return "noop";
  }

  const shouldQueue = input.isAgentRunning && !input.forceSend;

  // Retain local attachment files before clearing the draft so scheduled GC cannot
  // delete them while delivery is in flight (especially queued sends that add no
  // timeline row) or before a failed send restores them to the composer.
  const releaseAttachments = collectManagedAttachmentIds(attachments).map((id) =>
    retainAttachmentForGarbageCollection(id),
  );

  try {
    // Clear immediately so the submitted timeline row and composer state stay in sync.
    if (shouldClearOnSubmit) {
      input.setUserInput("");
      input.setAttachments([]);
    }
    input.setSendError(null);
    input.setIsProcessing(true);
    const readRevision = input.getDraftRevision;
    const submittedRevision = shouldClearOnSubmit && readRevision ? readRevision() : null;
    const draftUnchangedSinceSubmit = () =>
      !readRevision || submittedRevision === null || readRevision() === submittedRevision;

    try {
      const deliver = shouldQueue ? input.queueMessage : input.submitMessage;
      await deliver({ message: trimmedMessage, attachments });
      if (!shouldClearOnSubmit || draftUnchangedSinceSubmit()) {
        input.clearDraft("sent");
      }
      input.setIsProcessing(false);
      return shouldQueue ? "queued" : "submitted";
    } catch (error) {
      input.onSubmitError?.(error);
      if (shouldClearOnSubmit && draftUnchangedSinceSubmit()) {
        input.setUserInput(trimmedMessage);
        input.setAttachments(attachments);
      }
      input.setSendError(
        error instanceof Error
          ? error.message
          : (input.failedToSendMessage ?? i18n.t("composer.errors.failedToSend")),
      );
      input.setIsProcessing(false);
      return "failed";
    }
  } finally {
    for (const release of releaseAttachments) {
      release();
    }
  }
}
