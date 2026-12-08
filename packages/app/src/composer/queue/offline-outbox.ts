import AsyncStorage from "@react-native-async-storage/async-storage";
import type { AgentAttachment } from "@jagentdesk/protocol/messages";
import { useShallow } from "zustand/shallow";
import { create } from "zustand";
import { createJSONStorage, persist, type PersistStorage } from "zustand/middleware";
import type { ComposerAttachment } from "@/attachments/types";
import { collectManagedAttachmentIds } from "@/composer/submit";
import {
  createDraftPersistStorage,
  type DraftPersistStorage,
} from "@/stores/draft-store/persistence";

/**
 * Messages written while the agent's host was not connected. They wait on this device, survive an
 * app restart, and go to the host in order once it is back (spec 10 §18.4, 2026-12-07).
 *
 * The host's own queue (`@/agent-queue`) needs the host to accept the message; this one holds what
 * the host has not seen yet. It is stored beside the drafts, through the same AsyncStorage layer
 * and write throttle (`stores/draft-store/persistence.ts`), and is bounded: at most
 * `OFFLINE_OUTBOX_MAX_PER_AGENT` messages per agent and `OFFLINE_OUTBOX_MAX_BYTES` of JSON in all.
 * A send past either bound is refused, never dropped silently.
 */
export interface OfflineQueuedMessage {
  id: string;
  text: string;
  attachments: ComposerAttachment[];
  /** Mode attachments the composer adds to every send (`hiddenAttachments`), as they were then. */
  hiddenAttachments: AgentAttachment[];
  /** What send would have done with the host connected: wait behind the running turn, or go now. */
  delivery: "queue" | "send";
  /** How a direct send treats a running turn, from the send-behavior setting at the time. */
  activeTurnBehavior: "interrupt" | "steer";
  queuedAt: number;
  /** Set while a flush is handing this message to the host. Not stored. */
  sending: boolean;
  /** Why the last attempt failed, until the next one. Not stored. */
  lastError: string | null;
}

type StoredMessage = Omit<OfflineQueuedMessage, "sending" | "lastError">;
/** serverId → agentId → messages, oldest first. */
type Queues = Record<string, Record<string, OfflineQueuedMessage[]>>;
interface OutboxState {
  queues: Queues;
}
interface StoredOutboxState {
  queues: Record<string, Record<string, StoredMessage[]>>;
}

export const OFFLINE_OUTBOX_STORAGE_KEY = "jagentdesk-offline-outbox";
export const OFFLINE_OUTBOX_MAX_PER_AGENT = 20;
export const OFFLINE_OUTBOX_MAX_BYTES = 256 * 1024;
const OUTBOX_VERSION = 1;
const EMPTY: readonly OfflineQueuedMessage[] = [];

export class OfflineOutboxFullError extends Error {
  constructor(readonly limit: "count" | "bytes") {
    super(`Offline outbox is full (${limit})`);
    this.name = "OfflineOutboxFullError";
  }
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

function toStored(queues: Queues): StoredOutboxState["queues"] {
  const stored: StoredOutboxState["queues"] = {};
  for (const [serverId, agents] of Object.entries(queues)) {
    stored[serverId] = {};
    for (const [agentId, messages] of Object.entries(agents)) {
      stored[serverId][agentId] = messages.map(({ sending: _s, lastError: _e, ...rest }) => rest);
    }
  }
  return stored;
}

function fromStored(value: unknown): Queues {
  const queues: Queues = {};
  if (typeof value !== "object" || value === null) return queues;
  for (const [serverId, agents] of Object.entries(value as Record<string, unknown>)) {
    if (typeof agents !== "object" || agents === null) continue;
    for (const [agentId, messages] of Object.entries(agents as Record<string, unknown>)) {
      if (!Array.isArray(messages)) continue;
      const restored = messages
        .filter(
          (m): m is StoredMessage =>
            typeof m === "object" &&
            m !== null &&
            typeof m.id === "string" &&
            typeof m.text === "string" &&
            Array.isArray(m.attachments),
        )
        .map((m) => ({
          id: m.id,
          text: m.text,
          attachments: m.attachments,
          hiddenAttachments: Array.isArray(m.hiddenAttachments) ? m.hiddenAttachments : [],
          delivery: m.delivery === "queue" ? ("queue" as const) : ("send" as const),
          activeTurnBehavior:
            m.activeTurnBehavior === "steer" ? ("steer" as const) : ("interrupt" as const),
          queuedAt: typeof m.queuedAt === "number" ? m.queuedAt : 0,
          sending: false,
          lastError: null,
        }));
      if (restored.length === 0) continue;
      queues[serverId] ??= {};
      queues[serverId][agentId] = restored;
    }
  }
  return queues;
}

function withQueue(
  queues: Queues,
  serverId: string,
  agentId: string,
  update: (queue: OfflineQueuedMessage[]) => OfflineQueuedMessage[],
): Queues {
  const next = update(queues[serverId]?.[agentId] ?? []);
  const agents = { ...queues[serverId] };
  if (next.length === 0) delete agents[agentId];
  else agents[agentId] = next;
  const result = { ...queues };
  if (Object.keys(agents).length === 0) delete result[serverId];
  else result[serverId] = agents;
  return result;
}

export function createOfflineOutbox(storage: DraftPersistStorage<StoredOutboxState> | undefined) {
  const useStore = create<OutboxState>()(
    persist(() => ({ queues: {} as Queues }), {
      name: OFFLINE_OUTBOX_STORAGE_KEY,
      version: OUTBOX_VERSION,
      storage: storage as PersistStorage<OutboxState> | undefined,
      partialize: (state) => ({ queues: toStored(state.queues) }) as unknown as OutboxState,
      merge: (persisted, current) => ({
        ...current,
        queues: fromStored((persisted as StoredOutboxState | undefined)?.queues),
      }),
    }),
  );
  const flushing = new Set<string>();
  let nextId = 0;

  const update = (
    serverId: string,
    agentId: string,
    fn: (queue: OfflineQueuedMessage[]) => OfflineQueuedMessage[],
  ) => {
    useStore.setState((state) => ({ queues: withQueue(state.queues, serverId, agentId, fn) }));
  };
  const read = (serverId: string, agentId: string): readonly OfflineQueuedMessage[] =>
    useStore.getState().queues[serverId]?.[agentId] ?? EMPTY;

  function enqueue(input: {
    serverId: string;
    agentId: string;
    text: string;
    attachments: ComposerAttachment[];
    hiddenAttachments: AgentAttachment[];
    delivery: OfflineQueuedMessage["delivery"];
    activeTurnBehavior: OfflineQueuedMessage["activeTurnBehavior"];
  }): OfflineQueuedMessage {
    if (read(input.serverId, input.agentId).length >= OFFLINE_OUTBOX_MAX_PER_AGENT) {
      throw new OfflineOutboxFullError("count");
    }
    nextId += 1;
    const message: OfflineQueuedMessage = {
      id: `offline-${Date.now().toString(36)}-${nextId}`,
      text: input.text,
      attachments: input.attachments,
      hiddenAttachments: input.hiddenAttachments,
      delivery: input.delivery,
      activeTurnBehavior: input.activeTurnBehavior,
      queuedAt: Date.now(),
      sending: false,
      lastError: null,
    };
    const next = withQueue(useStore.getState().queues, input.serverId, input.agentId, (queue) => [
      ...queue,
      message,
    ]);
    if (JSON.stringify(toStored(next)).length > OFFLINE_OUTBOX_MAX_BYTES) {
      throw new OfflineOutboxFullError("bytes");
    }
    useStore.setState({ queues: next });
    // A message the user was told is queued should be on disk before the app can be closed.
    void storage?.flush();
    return message;
  }

  /** Takes a message out, for cancel and edit. Null when it is already sending or gone. */
  function take(serverId: string, agentId: string, messageId: string): OfflineQueuedMessage | null {
    const message = read(serverId, agentId).find((m) => m.id === messageId);
    if (!message || message.sending) return null;
    update(serverId, agentId, (queue) => queue.filter((m) => m.id !== messageId));
    void storage?.flush();
    return message;
  }

  /**
   * Hands the agent's queued messages to the host, oldest first, one at a time. A message leaves
   * the outbox once the host has it. The first failure stops the flush and leaves that message and
   * the ones behind it queued, in order, for the next reconnect; the error is returned and shown on
   * the row. One flush per agent at a time: a second call while one runs does nothing.
   */
  async function flush(input: {
    serverId: string;
    agentId: string;
    deliver: (message: OfflineQueuedMessage) => Promise<void>;
  }): Promise<{ sent: number; error: unknown }> {
    const { serverId, agentId } = input;
    const key = `${serverId}\n${agentId}`;
    if (flushing.has(key)) return { sent: 0, error: null };
    flushing.add(key);
    let sent = 0;
    try {
      for (;;) {
        const head = read(serverId, agentId)[0];
        if (!head) return { sent, error: null };
        update(serverId, agentId, (queue) =>
          queue.map((m) => (m.id === head.id ? { ...m, sending: true, lastError: null } : m)),
        );
        try {
          await input.deliver(head);
        } catch (error) {
          const lastError = error instanceof Error ? error.message : String(error);
          update(serverId, agentId, (queue) =>
            queue.map((m) => (m.id === head.id ? { ...m, sending: false, lastError } : m)),
          );
          return { sent, error };
        }
        update(serverId, agentId, (queue) => queue.filter((m) => m.id !== head.id));
        void storage?.flush();
        sent += 1;
      }
    } finally {
      flushing.delete(key);
    }
  }

  function whenHydrated(): Promise<void> {
    // Without storage, zustand's persist adds no API and there is nothing to load.
    if (!useStore.persist || useStore.persist.hasHydrated()) return Promise.resolve();
    return new Promise((resolve) => {
      const unsubscribe = useStore.persist.onFinishHydration(() => {
        unsubscribe();
        resolve();
      });
    });
  }

  /** Attachment files queued messages point at; the draft store's GC keeps them. */
  function collectAttachmentIds(): string[] {
    const ids: string[] = [];
    for (const agents of Object.values(useStore.getState().queues)) {
      for (const messages of Object.values(agents)) {
        for (const message of messages)
          ids.push(...collectManagedAttachmentIds(message.attachments));
      }
    }
    return ids;
  }

  return {
    enqueue,
    take,
    read,
    flush,
    whenHydrated,
    collectAttachmentIds,
    useQueue: (serverId: string, agentId: string): readonly OfflineQueuedMessage[] =>
      useStore((state) => state.queues[serverId]?.[agentId] ?? EMPTY),
    /** Agents of this host with messages waiting, sorted. */
    useAgentIds: (serverId: string): string[] =>
      useStore(useShallow((state) => Object.keys(state.queues[serverId] ?? {}).sort())),
    /** Tests only. */
    reset: () => {
      flushing.clear();
      useStore.setState({ queues: {} });
    },
  };
}

export type OfflineOutbox = ReturnType<typeof createOfflineOutbox>;

export const offlineOutbox = createOfflineOutbox(
  createDraftPersistStorage(createJSONStorage<StoredOutboxState>(() => AsyncStorage)),
);
