import { useEffect } from "react";
import { create } from "zustand";
import type { ComposerAttachment } from "@/attachments/types";
import { retainAttachmentForGarbageCollection } from "@/attachments/gc-retention";
import { collectManagedAttachmentIds } from "@/composer/submit";

/**
 * Messages written while the agent's host was not connected. The composer keeps them here, on
 * this device, and sends them in order once the host is back (spec 10 §18.4, 2026-12-07).
 *
 * The host's own queue (`@/agent-queue`) needs the host to accept the message. This one holds what
 * the host has not seen yet. It lives in memory: quitting the app while the host is away drops it.
 */
export interface OfflineQueuedMessage {
  id: string;
  text: string;
  attachments: ComposerAttachment[];
  /** What send would have done with the host connected: wait behind the running turn, or go now. */
  delivery: "queue" | "send";
  /** Set while the flush is handing this message to the host. */
  sending: boolean;
}

interface OfflineOutboxState {
  queues: Record<string, OfflineQueuedMessage[]>;
}

const EMPTY: readonly OfflineQueuedMessage[] = [];

const useOfflineOutboxStore = create<OfflineOutboxState>(() => ({ queues: {} }));

/** Attachment files a queued message points at stay off the garbage collector until it leaves. */
const attachmentReleases = new Map<string, Array<() => void>>();
const flushing = new Set<string>();
let nextId = 0;

function outboxKey(serverId: string, agentId: string): string {
  return `${serverId}\u0000${agentId}`;
}

function updateQueue(
  key: string,
  update: (queue: OfflineQueuedMessage[]) => OfflineQueuedMessage[],
): void {
  useOfflineOutboxStore.setState((state) => {
    const next = update(state.queues[key] ?? []);
    const queues = { ...state.queues };
    if (next.length === 0) delete queues[key];
    else queues[key] = next;
    return { queues };
  });
}

function releaseAttachments(messageId: string): void {
  for (const release of attachmentReleases.get(messageId) ?? []) release();
  attachmentReleases.delete(messageId);
}

/**
 * What a send would have done with the host connected, so the flush can do the same: wait behind
 * the running turn in the host's queue, or go now (interrupting or steering per the user's setting).
 */
export function resolveOfflineDelivery(input: {
  isAgentRunning: boolean;
  hostHasMessageQueue: boolean;
  forceSend: boolean | undefined;
}): OfflineQueuedMessage["delivery"] {
  return input.isAgentRunning && input.hostHasMessageQueue && !input.forceSend ? "queue" : "send";
}

export function enqueueOfflineMessage(input: {
  serverId: string;
  agentId: string;
  text: string;
  attachments: ComposerAttachment[];
  delivery: "queue" | "send";
}): OfflineQueuedMessage {
  nextId += 1;
  const message: OfflineQueuedMessage = {
    id: `offline-${Date.now().toString(36)}-${nextId}`,
    text: input.text,
    attachments: input.attachments,
    delivery: input.delivery,
    sending: false,
  };
  attachmentReleases.set(
    message.id,
    collectManagedAttachmentIds(input.attachments).map((id) =>
      retainAttachmentForGarbageCollection(id),
    ),
  );
  updateQueue(outboxKey(input.serverId, input.agentId), (queue) => [...queue, message]);
  return message;
}

/** Takes a message out of the outbox, for cancel and edit. Null when it is already sending or gone. */
export function takeOfflineMessage(
  serverId: string,
  agentId: string,
  messageId: string,
): OfflineQueuedMessage | null {
  const key = outboxKey(serverId, agentId);
  const message = useOfflineOutboxStore.getState().queues[key]?.find((m) => m.id === messageId);
  if (!message || message.sending) return null;
  updateQueue(key, (queue) => queue.filter((m) => m.id !== messageId));
  releaseAttachments(messageId);
  return message;
}

export function readOfflineOutbox(
  serverId: string,
  agentId: string,
): readonly OfflineQueuedMessage[] {
  return useOfflineOutboxStore.getState().queues[outboxKey(serverId, agentId)] ?? EMPTY;
}

export function useOfflineOutbox(
  serverId: string,
  agentId: string,
): readonly OfflineQueuedMessage[] {
  const key = outboxKey(serverId, agentId);
  return useOfflineOutboxStore((state) => state.queues[key] ?? EMPTY);
}

/**
 * Hands the agent's queued messages to the host, oldest first, one at a time. A message leaves the
 * outbox once the host has it. The first failure stops the flush and leaves that message and the
 * ones behind it queued, in order, for the next reconnect; the error is returned.
 *
 * One flush per agent at a time: a second call while one runs does nothing.
 */
export async function flushOfflineOutbox(input: {
  serverId: string;
  agentId: string;
  deliver: (message: OfflineQueuedMessage) => Promise<void>;
}): Promise<{ sent: number; error: unknown }> {
  const key = outboxKey(input.serverId, input.agentId);
  if (flushing.has(key)) return { sent: 0, error: null };
  flushing.add(key);
  let sent = 0;
  try {
    for (;;) {
      const head = useOfflineOutboxStore.getState().queues[key]?.[0];
      if (!head) return { sent, error: null };
      updateQueue(key, (queue) =>
        queue.map((m) => (m.id === head.id ? { ...m, sending: true } : m)),
      );
      try {
        await input.deliver(head);
      } catch (error) {
        updateQueue(key, (queue) =>
          queue.map((m) => (m.id === head.id ? { ...m, sending: false } : m)),
        );
        return { sent, error };
      }
      updateQueue(key, (queue) => queue.filter((m) => m.id !== head.id));
      releaseAttachments(head.id);
      sent += 1;
    }
  } finally {
    flushing.delete(key);
  }
}

/** Tests only: forget every queued message. */
export function resetOfflineOutboxForTests(): void {
  for (const id of attachmentReleases.keys()) releaseAttachments(id);
  flushing.clear();
  useOfflineOutboxStore.setState({ queues: {} });
}

/**
 * Flushes the agent's outbox each time the host comes back with messages waiting. A failed flush
 * reports through `onError` and leaves the rest queued for the next reconnect.
 */
export function useOfflineOutboxFlush(input: {
  serverId: string;
  agentId: string;
  connected: boolean;
  deliver: (message: OfflineQueuedMessage) => Promise<void>;
  onError: (error: unknown) => void;
}): void {
  const { serverId, agentId, connected, deliver, onError } = input;
  const hasMessages = useOfflineOutbox(serverId, agentId).length > 0;
  useEffect(() => {
    if (!connected || !hasMessages) return;
    void (async () => {
      const { error } = await flushOfflineOutbox({ serverId, agentId, deliver });
      if (error) onError(error);
    })();
  }, [agentId, connected, deliver, hasMessages, onError, serverId]);
}
