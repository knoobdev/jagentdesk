import type { AgentMessage } from "@jagentdesk/protocol/agent-message";
import type {
  AgentMetric,
  AgentProvider,
  AgentTimelineItem,
  AutoRolloverNotice,
  ProviderSwitchNotice,
  RegroundingNotice,
  ToolCallDetail,
  UsageLimitNotice,
  UploadedImage,
} from "@jagentdesk/protocol/agent-types";
import { timelineItemIdentity } from "@jagentdesk/protocol/timeline-identity";
import type { AgentAttachment, AgentStreamEventPayload } from "@jagentdesk/protocol/messages";
import type { AttachmentMetadata } from "@/attachments/types";
import { stampCompletedTurnMetrics } from "@/timeline/turn-metrics";
import { extractTaskEntriesFromToolCall } from "../utils/tool-call-parsers";

/**
 * Simple hash function for deterministic ID generation
 */

function simpleHash(str: string): string {
  let hash = 0;
  for (let i = 0; i < str.length; i += 1) {
    const char = str.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash |= 0; // Convert to 32bit integer
  }
  return Math.abs(hash).toString(36);
}

/**
 * Generate a simple unique ID (timestamp + random)
 */
export function generateMessageId(): string {
  return `msg_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;
}

function createTimelineId(prefix: string, text: string, timestamp: Date): string {
  return `${prefix}_${timestamp.getTime()}_${simpleHash(text)}`;
}

function createUniqueTimelineId(
  state: StreamItem[],
  prefix: string,
  text: string,
  timestamp: Date,
): string {
  const base = createTimelineId(prefix, text, timestamp);
  // We only ever append new timeline items, and we incorporate the current
  // length as a monotonic suffix, so uniqueness is guaranteed without an O(n)
  // collision scan (important for large hydration snapshots).
  const suffixSeed = state.length;
  return `${base}_${suffixSeed.toString(36)}`;
}

function createAssistantItemId(
  state: StreamItem[],
  messageId: string | undefined,
  text: string,
  timestamp: Date,
  reservedItemIds?: ReadonlySet<string>,
): string {
  if (!messageId) {
    return createUniqueTimelineId(state, "assistant", text, timestamp);
  }

  const isOccupied = (id: string) =>
    reservedItemIds?.has(id) === true || state.some((item) => item.id === id);
  if (!isOccupied(messageId)) {
    return messageId;
  }

  const segmentId = `${messageId}:segment:${timestamp.getTime().toString(36)}`;
  if (!isOccupied(segmentId)) {
    return segmentId;
  }

  let suffix = 1;
  while (isOccupied(`${segmentId}:${suffix.toString(36)}`)) {
    suffix += 1;
  }
  return `${segmentId}:${suffix.toString(36)}`;
}

export type StreamItem =
  | UserMessageItem
  | AssistantMessageItem
  | ThoughtItem
  | ToolCallItem
  | TodoListItem
  | ActivityLogItem
  | CompactionItem
  | PluginTimelineStreamItem;

export interface DaemonUploadedImageAttachment extends UploadedImage {
  storageType: "daemon-upload";
}

export type UserMessageImageAttachment = AttachmentMetadata | DaemonUploadedImageAttachment;

export function toDaemonUploadedImageAttachments(
  images: readonly UploadedImage[] | undefined,
): DaemonUploadedImageAttachment[] | undefined {
  if (!images || images.length === 0) {
    return undefined;
  }
  return images.map((image) => ({
    ...image,
    storageType: "daemon-upload" as const,
  }));
}

export interface UserMessageItem {
  /** Attribution added by presentation for received agent messages. */
  sender?: AgentMessage["sender"];
  kind: "user_message";
  id: string;
  clientMessageId?: string;
  messageId?: string;
  turnId?: string;
  timelineCursor?: TimelinePosition;
  text: string;
  timestamp: Date;
  images?: UserMessageImageAttachment[];
  attachments?: AgentAttachment[];
}

export interface UserMessageInput {
  id?: string;
  clientMessageId?: string;
  messageId?: string;
  turnId?: string;
  timelineCursor?: TimelinePosition;
  text: string;
  timestamp: Date;
  images?: UserMessageImageAttachment[];
  attachments?: AgentAttachment[];
}

export function createUserMessage(input: UserMessageInput): UserMessageItem {
  const id = input.id ?? input.clientMessageId ?? input.messageId;
  if (!id) {
    throw new Error("User message identity is required");
  }
  return {
    kind: "user_message",
    id,
    ...(input.clientMessageId ? { clientMessageId: input.clientMessageId } : {}),
    ...(input.messageId ? { messageId: input.messageId } : {}),
    ...(input.turnId ? { turnId: input.turnId } : {}),
    ...(input.timelineCursor ? { timelineCursor: input.timelineCursor } : {}),
    text: input.text,
    timestamp: input.timestamp,
    ...(input.images && input.images.length > 0 ? { images: input.images } : {}),
    ...(input.attachments && input.attachments.length > 0
      ? { attachments: input.attachments }
      : {}),
  };
}

export function isUnreconciledLocalUserMessage(message: UserMessageItem): boolean {
  return (
    message.clientMessageId !== undefined &&
    message.messageId === undefined &&
    message.timelineCursor === undefined
  );
}

export function appendSubmittedUserMessage(input: {
  tail: StreamItem[];
  head: StreamItem[];
  message: UserMessageItem;
}): { tail: StreamItem[]; head: StreamItem[] } {
  const clientMessageId = input.message.clientMessageId;
  if (!clientMessageId) {
    throw new Error("Submitted user message requires client identity");
  }
  const alreadyExists = [...input.tail, ...input.head].some(
    (item) => item.kind === "user_message" && item.clientMessageId === clientMessageId,
  );
  if (alreadyExists) {
    throw new Error(`Submitted user message already exists: ${clientMessageId}`);
  }
  return input.head.length > 0
    ? { tail: input.tail, head: [...input.head, input.message] }
    : { tail: [...input.tail, input.message], head: input.head };
}

export function removeSubmittedUserMessage(input: {
  tail: StreamItem[];
  head: StreamItem[];
  clientMessageId: string;
}): { tail: StreamItem[]; head: StreamItem[] } {
  const remove = (items: StreamItem[]) => {
    const next = items.filter(
      (item) =>
        item.kind !== "user_message" ||
        item.clientMessageId !== input.clientMessageId ||
        !isUnreconciledLocalUserMessage(item),
    );
    return next.length === items.length ? items : next;
  };
  return { tail: remove(input.tail), head: remove(input.head) };
}

// COMPAT(userMessageClientId): added in v0.2.0, remove after 2027-01-20 once the
// supported daemon floor emits clientMessageId on submitted user messages. Until then a
// locally submitted row (clientMessageId, no messageId) and its canonical twin from an
// old daemon (messageId, no clientMessageId) share no identifier, so canonical ingestion
// may match an explicit local candidate by the id supplied over the wire or by text.
function matchesLegacyCanonicalUserMessage(
  submitted: UserMessageItem,
  canonical: UserMessageItem,
): boolean {
  if (submitted.clientMessageId === undefined || submitted.messageId !== undefined) return false;
  if (canonical.messageId === undefined) return false;
  return canonical.messageId === submitted.clientMessageId || canonical.text === submitted.text;
}

type UserMessageMatchPolicy = "canonical-incoming" | "handoff";

function matchesUserMessage(
  existing: UserMessageItem,
  incoming: UserMessageItem,
  policy: UserMessageMatchPolicy,
): boolean {
  if (existing.clientMessageId && incoming.clientMessageId) {
    return existing.clientMessageId === incoming.clientMessageId;
  }
  if (existing.messageId && incoming.messageId) {
    return existing.messageId === incoming.messageId;
  }
  if (matchesLegacyCanonicalUserMessage(existing, incoming)) return true;
  return policy === "handoff" && matchesLegacyCanonicalUserMessage(incoming, existing);
}

export function upsertUserMessage(
  items: StreamItem[],
  incoming: UserMessageItem,
  insertAt = items.length,
): StreamItem[] {
  return produceUserMessage(items, incoming, insertAt, "existing").items;
}

type UserMessagePresentationPolicy = "existing" | "incoming";

interface UserMessageProductionResult {
  items: StreamItem[];
  index: number;
  message: UserMessageItem;
  matched: boolean;
}

function produceUserMessage(
  items: StreamItem[],
  incoming: UserMessageItem,
  insertAt: number | null,
  presentationPolicy: UserMessagePresentationPolicy,
  matchPolicy: UserMessageMatchPolicy = "canonical-incoming",
): UserMessageProductionResult {
  const index = items.findIndex(
    (item) => item.kind === "user_message" && matchesUserMessage(item, incoming, matchPolicy),
  );
  if (index < 0) {
    if (insertAt === null) {
      return { items, index: -1, message: incoming, matched: false };
    }
    return {
      items: [...items.slice(0, insertAt), incoming, ...items.slice(insertAt)],
      index: insertAt,
      message: incoming,
      matched: false,
    };
  }

  const existing = items[index];
  if (!existing || existing.kind !== "user_message") {
    throw new Error("User message upsert matched a non-user row");
  }
  const presentation = presentationPolicy === "incoming" ? incoming : existing;
  const fallback = presentationPolicy === "incoming" ? existing : incoming;
  const merged = createUserMessage({
    ...presentation,
    images: presentation.images ?? fallback.images,
    clientMessageId: incoming.clientMessageId ?? existing.clientMessageId,
    messageId: incoming.messageId ?? existing.messageId,
    timelineCursor: incoming.timelineCursor ?? existing.timelineCursor,
  });
  if (
    existing.id === merged.id &&
    existing.clientMessageId === merged.clientMessageId &&
    existing.messageId === merged.messageId &&
    existing.timelineCursor === merged.timelineCursor &&
    existing.text === merged.text &&
    existing.timestamp === merged.timestamp &&
    existing.images === merged.images &&
    existing.attachments === merged.attachments
  ) {
    return { items, index, message: existing, matched: true };
  }
  const next = [...items];
  next[index] = merged;
  return { items: next, index, message: merged, matched: true };
}

export interface UserMessageStreamUpsertInput {
  tail: StreamItem[];
  head: StreamItem[];
  message: UserMessageItem;
  insert: "tail" | "head" | "prepend-tail" | "none";
  presentation: UserMessagePresentationPolicy;
  matchPolicy?: UserMessageMatchPolicy;
}

export interface UserMessageStreamUpsertResult extends ApplyStreamEventResult {
  location: {
    lane: "tail" | "head";
    index: number;
    message: UserMessageItem;
    matched: boolean;
  } | null;
}

export function upsertUserMessageAcrossStream(
  input: UserMessageStreamUpsertInput,
): UserMessageStreamUpsertResult {
  const tailResult = produceUserMessage(
    input.tail,
    input.message,
    null,
    input.presentation,
    input.matchPolicy,
  );
  if (tailResult.matched) {
    return {
      tail: tailResult.items,
      head: input.head,
      changedTail: tailResult.items !== input.tail,
      changedHead: false,
      location: {
        lane: "tail",
        index: tailResult.index,
        message: tailResult.message,
        matched: true,
      },
    };
  }
  const headResult = produceUserMessage(
    input.head,
    input.message,
    null,
    input.presentation,
    input.matchPolicy,
  );
  if (headResult.matched) {
    return {
      tail: input.tail,
      head: headResult.items,
      changedTail: false,
      changedHead: headResult.items !== input.head,
      location: {
        lane: "head",
        index: headResult.index,
        message: headResult.message,
        matched: true,
      },
    };
  }
  if (input.insert === "none") {
    return {
      tail: input.tail,
      head: input.head,
      changedTail: false,
      changedHead: false,
      location: null,
    };
  }
  if (input.insert === "head") {
    const inserted = produceUserMessage(
      input.head,
      input.message,
      input.head.length,
      input.presentation,
      input.matchPolicy,
    );
    return {
      tail: input.tail,
      head: inserted.items,
      changedTail: false,
      changedHead: true,
      location: {
        lane: "head",
        index: inserted.index,
        message: inserted.message,
        matched: false,
      },
    };
  }
  const inserted = produceUserMessage(
    input.tail,
    input.message,
    input.insert === "prepend-tail" ? 0 : input.tail.length,
    input.presentation,
    input.matchPolicy,
  );
  return {
    tail: inserted.items,
    head: input.head,
    changedTail: true,
    changedHead: false,
    location: {
      lane: "tail",
      index: inserted.index,
      message: inserted.message,
      matched: false,
    },
  };
}

function placeCanonicalUserMessageAtTail(
  tail: StreamItem[],
  message: UserMessageItem,
  insertWhenUnmatched: boolean,
): Pick<UserMessageProductionResult, "items" | "message" | "matched"> {
  const produced = produceUserMessage(tail, message, null, "existing");
  if (!produced.matched && !insertWhenUnmatched) {
    return produced;
  }
  const preceding = produced.matched
    ? [...produced.items.slice(0, produced.index), ...produced.items.slice(produced.index + 1)]
    : produced.items;
  return {
    items: [...preceding, produced.message],
    message: produced.message,
    matched: produced.matched,
  };
}

export interface CanonicalStreamReplacementInput {
  canonical: StreamItem[];
  previousTail: StreamItem[];
  previousHead: StreamItem[];
  sendingClientMessageIds: readonly string[];
  preserveContinuity: boolean;
  canonicalCoverage: { epoch: string; endSeq: number | null };
}

export interface CanonicalStreamReplacementResult {
  tail: StreamItem[];
  head: StreamItem[];
  acknowledgedClientMessageIds: string[];
}

function isAfterCanonicalCoverage(
  position: TimelinePosition,
  coverage: CanonicalStreamReplacementInput["canonicalCoverage"],
): boolean {
  return (
    position.epoch === coverage.epoch &&
    (coverage.endSeq === null || position.seq > coverage.endSeq)
  );
}

function removeUserMessageAt(items: UserMessageItem[], index: number): UserMessageItem[] {
  return [...items.slice(0, index), ...items.slice(index + 1)];
}

function mergeRetainedLifecycleItem(tail: StreamItem[], retained: StreamItem): StreamItem[] | null {
  if (!retained.timelineCursor) {
    return null;
  }
  if (isAgentToolCallItem(retained)) {
    const tailIndex = findExistingAgentToolCallIndex(
      tail,
      retained.payload.data.callId,
      retained.turnId,
    );
    const existing = tail[tailIndex];
    if (tailIndex < 0 || !existing || !isAgentToolCallItem(existing)) {
      return null;
    }
    const next = [...tail];
    next[tailIndex] = mergeAgentToolCallItem(
      existing,
      retained.payload.data,
      retained.timestamp,
      retained.timelineCursor,
    );
    return next;
  }
  if (retained.kind === "todo_list") {
    const tailIndex = tail.length - 1;
    const existing = tail[tailIndex];
    if (!existing || existing.kind !== "todo_list" || existing.provider !== retained.provider) {
      return null;
    }
    const next = [...tail];
    next[tailIndex] = {
      ...existing,
      timelineCursor: retained.timelineCursor,
      timestamp: retained.timestamp,
      items: retained.items,
    };
    return next;
  }
  if (retained.kind === "compaction" && retained.status === "completed") {
    const tailIndex = tail.findIndex(
      (item) => item.kind === "compaction" && item.status === "loading",
    );
    const existing = tail[tailIndex];
    if (tailIndex < 0 || !existing || existing.kind !== "compaction") {
      return null;
    }
    const next = [...tail];
    next[tailIndex] = {
      ...existing,
      timelineCursor: retained.timelineCursor,
      status: "completed",
      trigger: retained.trigger ?? existing.trigger,
      preTokens: retained.preTokens ?? existing.preTokens,
    };
    return next;
  }
  return null;
}

function reconcileReplacementHeadAgainstTail(
  tail: StreamItem[],
  retainedHead: StreamItem[],
): { tail: StreamItem[]; head: StreamItem[] } {
  let reconciledTail = tail;
  const reconciledHeadIndexes = new Set<number>();
  for (const [headIndex, item] of retainedHead.entries()) {
    const nextTail = mergeRetainedLifecycleItem(reconciledTail, item);
    if (!nextTail) {
      continue;
    }
    reconciledTail = nextTail;
    reconciledHeadIndexes.add(headIndex);
  }

  const tailIds = new Set(reconciledTail.map((item) => item.id));
  return {
    tail: reconciledTail,
    head: retainedHead.filter(
      (item, index) =>
        !reconciledHeadIndexes.has(index) &&
        (item.kind === "assistant_message" || !tailIds.has(item.id)),
    ),
  };
}

/**
 * A reply interrupted by another row continues under the same provider message id. When the snapshot
 * already holds its earlier part, the live part is a later segment and needs a row id of its own.
 */
function separateLiveAssistantSegments(tail: StreamItem[], head: StreamItem[]): StreamItem[] {
  const tailIds = new Set(tail.map((item) => item.id));
  if (!head.some((item) => tailIds.has(item.id))) {
    return head;
  }
  return head.map((item) =>
    item.kind === "assistant_message" && tailIds.has(item.id)
      ? {
          ...item,
          id: createAssistantItemId(
            head,
            item.messageId ?? item.id,
            item.text,
            item.timestamp,
            tailIds,
          ),
        }
      : item,
  );
}

/** How many characters at the end of `text` also start `continuation`. */
function overlapLength(text: string, continuation: string): number {
  const joined = `${continuation}\u0000${text.slice(-continuation.length)}`;
  const borders = new Int32Array(joined.length);
  for (let index = 1; index < joined.length; index += 1) {
    let border = borders[index - 1];
    while (border > 0 && joined[index] !== joined[border]) border = borders[border - 1];
    borders[index] = joined[index] === joined[border] ? border + 1 : border;
  }
  return borders[joined.length - 1];
}

/**
 * The history page ends inside a thought that kept streaming while the page was on its way. Both
 * rows are one thought, and the live one repeats the text from its first row up to the page's end.
 */
function continueCanonicalThought(
  canonical: StreamItem | undefined,
  live: StreamItem | undefined,
  canonicalEndSeq: number | null,
): ThoughtItem | null {
  if (canonical?.kind !== "thought" || live?.kind !== "thought") return null;
  if (canonical.turnId !== live.turnId) return null;
  const { streamedFromSeq, ...thought } = live;
  // A row missing between the two is fetched by the catch-up; joining would hide the hole.
  if (streamedFromSeq === undefined || canonicalEndSeq === null) return null;
  if (streamedFromSeq > canonicalEndSeq + 1) return null;
  const repeated =
    streamedFromSeq <= canonicalEndSeq ? overlapLength(canonical.text, live.text) : 0;
  return { ...thought, id: canonical.id, text: `${canonical.text}${live.text.slice(repeated)}` };
}

function preserveReplacementHead(
  tail: StreamItem[],
  currentHead: StreamItem[],
  preserveContinuity: boolean,
  sendingClientMessageIds: ReadonlySet<string>,
  canonicalCoverage: CanonicalStreamReplacementInput["canonicalCoverage"],
): CanonicalStreamReplacementResult {
  const canonicalTailAssistant = tail.at(-1);
  const retainedHead = preserveContinuity
    ? currentHead.filter(
        (item) =>
          !item.timelineCursor ||
          isAfterCanonicalCoverage(item.timelineCursor, canonicalCoverage) ||
          (item.kind === "assistant_message" &&
            canonicalTailAssistant?.kind === "assistant_message" &&
            item.text.startsWith(canonicalTailAssistant.text)),
      )
    : currentHead.filter(
        (item) =>
          item.kind === "user_message" &&
          item.clientMessageId !== undefined &&
          sendingClientMessageIds.has(item.clientMessageId),
      );
  const { tail: reconciledTail, head: unreconciledHead } = reconcileReplacementHeadAgainstTail(
    tail,
    retainedHead,
  );
  const continuedThought = continueCanonicalThought(
    reconciledTail.at(-1),
    unreconciledHead[0],
    canonicalCoverage.endSeq,
  );
  if (continuedThought) {
    return {
      tail: reconciledTail.slice(0, -1),
      head: [continuedThought, ...unreconciledHead.slice(1)],
      acknowledgedClientMessageIds: [],
    };
  }
  const liveAssistantIndex = unreconciledHead[0]?.kind === "assistant_message" ? 0 : -1;
  if (liveAssistantIndex < 0) {
    return { tail: reconciledTail, head: unreconciledHead, acknowledgedClientMessageIds: [] };
  }

  const liveAssistant = unreconciledHead[liveAssistantIndex];
  const tailAssistant = reconciledTail.at(-1);
  if (
    liveAssistant.kind !== "assistant_message" ||
    !tailAssistant ||
    tailAssistant.kind !== "assistant_message"
  ) {
    return { tail: reconciledTail, head: unreconciledHead, acknowledgedClientMessageIds: [] };
  }

  const hasNewerCursor =
    liveAssistant.timelineCursor !== undefined &&
    tailAssistant.timelineCursor !== undefined &&
    liveAssistant.timelineCursor.epoch === tailAssistant.timelineCursor.epoch &&
    liveAssistant.timelineCursor.seq > tailAssistant.timelineCursor.seq;
  const hasMatchingProviderMessageId =
    liveAssistant.messageId !== undefined && liveAssistant.messageId === tailAssistant.messageId;
  const hasIdlessTextContinuation =
    liveAssistant.messageId === undefined &&
    tailAssistant.messageId === undefined &&
    liveAssistant.text.startsWith(tailAssistant.text);
  const isNewerContinuation =
    hasNewerCursor && (hasMatchingProviderMessageId || hasIdlessTextContinuation);
  if (isNewerContinuation) {
    const text = liveAssistant.text.startsWith(tailAssistant.text)
      ? liveAssistant.text
      : `${tailAssistant.text}${liveAssistant.text}`;
    const head = [
      ...unreconciledHead.slice(0, liveAssistantIndex),
      { ...liveAssistant, text },
      ...unreconciledHead.slice(liveAssistantIndex + 1),
    ];
    return {
      tail: reconciledTail.slice(0, -1),
      head,
      acknowledgedClientMessageIds: [],
    };
  }
  if (!liveAssistant.text.startsWith(tailAssistant.text)) {
    return { tail: reconciledTail, head: unreconciledHead, acknowledgedClientMessageIds: [] };
  }

  const head = [
    ...unreconciledHead.slice(0, liveAssistantIndex),
    { ...liveAssistant, text: tailAssistant.text },
    ...unreconciledHead.slice(liveAssistantIndex + 1),
  ];
  return {
    tail: reconciledTail.slice(0, -1),
    head,
    acknowledgedClientMessageIds: [],
  };
}

export function replaceWithCanonicalStream(
  input: CanonicalStreamReplacementInput,
): CanonicalStreamReplacementResult {
  const sendingClientMessageIds = new Set(input.sendingClientMessageIds);
  let unmatchedTailMessages = input.previousTail.filter(
    (item): item is UserMessageItem =>
      item.kind === "user_message" && item.clientMessageId !== undefined,
  );
  let nextHead = input.previousHead;
  const nextTail: StreamItem[] = [];
  const acknowledgedClientMessageIds = new Set<string>();

  for (const item of input.canonical) {
    if (item.kind !== "user_message") {
      nextTail.push(item);
      continue;
    }

    const tailResult = produceUserMessage(unmatchedTailMessages, item, null, "existing");
    if (tailResult.matched) {
      unmatchedTailMessages = removeUserMessageAt(unmatchedTailMessages, tailResult.index);
      nextTail.push(tailResult.message);
      if (tailResult.message.clientMessageId) {
        acknowledgedClientMessageIds.add(tailResult.message.clientMessageId);
      }
      continue;
    }

    const headResult = produceUserMessage(nextHead, item, null, "existing");
    if (headResult.matched) {
      nextHead = [
        ...headResult.items.slice(0, headResult.index),
        ...headResult.items.slice(headResult.index + 1),
      ];
      nextTail.push(headResult.message);
      if (headResult.message.clientMessageId) {
        acknowledgedClientMessageIds.add(headResult.message.clientMessageId);
      }
      continue;
    }

    nextTail.push(item);
  }

  const retainedTailMessages: UserMessageItem[] = [];
  for (const local of unmatchedTailMessages) {
    const preserveLocal = input.preserveContinuity
      ? isUnreconciledLocalUserMessage(local)
      : local.clientMessageId !== undefined && sendingClientMessageIds.has(local.clientMessageId);
    if (preserveLocal) {
      nextTail.push(local);
    } else if (
      input.preserveContinuity &&
      local.timelineCursor &&
      isAfterCanonicalCoverage(local.timelineCursor, input.canonicalCoverage)
    ) {
      retainedTailMessages.push(local);
    }
  }
  nextHead = [...retainedTailMessages, ...nextHead];

  const replacement = preserveReplacementHead(
    nextTail,
    nextHead,
    input.preserveContinuity,
    sendingClientMessageIds,
    input.canonicalCoverage,
  );
  return {
    tail: replacement.tail,
    head: separateLiveAssistantSegments(replacement.tail, replacement.head),
    acknowledgedClientMessageIds: [...acknowledgedClientMessageIds],
  };
}

export interface AssistantMessageItem {
  kind: "assistant_message";
  id: string;
  messageId?: string;
  turnId?: string;
  timelineCursor?: TimelinePosition;
  text: string;
  timestamp: Date;
  /** Display-only fields, assigned after source-item plugin transforms. */
  blockGroupId?: string;
  blockIndex?: number;
  turnMetrics?: AgentMetric[];
}

export interface TimelinePosition {
  epoch: string;
  seq: number;
}

export type ThoughtStatus = "loading" | "ready";

export interface ThoughtItem {
  kind: "thought";
  id: string;
  turnId?: string;
  timelineCursor?: TimelinePosition;
  /** The first row of a thought that streamed before the history page was read. */
  streamedFromSeq?: number;
  text: string;
  timestamp: Date;
  status: ThoughtStatus;
}

export type OrchestratorToolCallStatus = "executing" | "completed" | "failed";
export type AgentToolCallStatus = "running" | "completed" | "failed" | "canceled";

interface OrchestratorToolCallData {
  toolCallId: string;
  toolName: string;
  arguments: unknown;
  result?: unknown;
  error?: unknown;
  status: OrchestratorToolCallStatus;
}

export interface AgentToolCallData {
  agentMessage?: AgentMessage;
  provider: AgentProvider;
  callId: string;
  name: string;
  status: AgentToolCallStatus;
  error: unknown;
  detail: ToolCallDetail;
  metadata?: Record<string, unknown>;
}

export type ToolCallPayload =
  | { source: "agent"; data: AgentToolCallData }
  | { source: "orchestrator"; data: OrchestratorToolCallData };

export interface ToolCallItem {
  kind: "tool_call";
  id: string;
  turnId?: string;
  timelineCursor?: TimelinePosition;
  timestamp: Date;
  payload: ToolCallPayload;
  /** Set when this call carries its turn's footer. */
  turnMetrics?: AgentMetric[];
}

export type AgentToolCallItem = ToolCallItem & {
  payload: { source: "agent"; data: AgentToolCallData };
};

/** Find and scrolling address a plugin row by the source it replaces. */
export function getStreamItemMessageId(item: StreamItem): string {
  if (item.kind === "plugin") return item.source?.id ?? item.id;
  return item.id;
}

export function isAgentToolCallItem(item: StreamItem): item is AgentToolCallItem {
  return item.kind === "tool_call" && item.payload.source === "agent";
}

/** The assistant reply a row shows: the row itself, or the reply a timeline plugin replaced. */
export function getAssistantReply(
  item: StreamItem | null | undefined,
): AssistantMessageItem | null {
  if (item?.kind === "assistant_message") return item;
  if (item?.kind === "plugin" && item.source?.kind === "assistant_message") return item.source;
  return null;
}

type ActivityLogType = "system" | "info" | "success" | "error";

export interface ActivityLogItem {
  sourceType?: "error" | "notification";
  level?: "info" | "warning" | "error";
  kind: "activity_log";
  id: string;
  turnId?: string;
  timelineCursor?: TimelinePosition;
  timestamp: Date;
  activityType: ActivityLogType;
  message: string;
  metadata?: Record<string, unknown>;
  /** Set on the row a provider switch appended (spec 40 §3). */
  providerSwitch?: ProviderSwitchNotice;
  /** Set on the "Auto-rolled over to save quota" row (spec 49 §5). */
  autoRollover?: AutoRolloverNotice;
  /** Set on the row a usage limit appended when no failover ran (spec 40 §4). */
  usageLimit?: UsageLimitNotice;
  /** Set on the "Re-grounded after compaction" row (spec 42 §2). */
  regrounding?: RegroundingNotice;
}

export interface CompactionItem {
  kind: "compaction";
  id: string;
  turnId?: string;
  timelineCursor?: TimelinePosition;
  timestamp: Date;
  status: "loading" | "completed";
  trigger?: "auto" | "manual";
  preTokens?: number;
}

export type TodoEntryStatus = "pending" | "in_progress" | "completed";

export interface TodoEntry {
  text: string;
  completed: boolean;
  // Spec 31.5: kept when the provider reports it (generic ACP does not; see todoEntryStatus).
  status?: TodoEntryStatus;
  id?: string;
  activeForm?: string;
}

// The provider's status when known; otherwise derived from `completed`.
export function todoEntryStatus(entry: TodoEntry): TodoEntryStatus {
  if (entry.status) return entry.status;
  return entry.completed ? "completed" : "pending";
}

export interface TodoListItem {
  kind: "todo_list";
  id: string;
  turnId?: string;
  timelineCursor?: TimelinePosition;
  timestamp: Date;
  provider: AgentProvider;
  items: TodoEntry[];
}

export type StreamUpdateSource = "live" | "canonical";

interface StreamUpdateOptions {
  source?: StreamUpdateSource;
  reservedItemIds?: ReadonlySet<string>;
  turnId?: string;
  timelineCursor?: TimelinePosition;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeChunk(text: string): { chunk: string; hasContent: boolean } {
  if (!text) {
    return { chunk: "", hasContent: false };
  }
  const chunk = text.replace(/\r/g, "");
  if (!chunk) {
    return { chunk: "", hasContent: false };
  }
  return { chunk, hasContent: /\S/.test(chunk) };
}

function markThoughtReady(item: ThoughtItem): ThoughtItem {
  if (item.status === "ready") {
    return item;
  }
  return {
    ...item,
    status: "ready",
  };
}

export function handoffCreatedAgentUserMessageToStream(params: {
  tail: StreamItem[];
  head: StreamItem[];
  message: UserMessageItem;
}): ApplyStreamEventResult {
  return upsertUserMessageAcrossStream({
    ...params,
    insert: "tail",
    presentation: "incoming",
    matchPolicy: "handoff",
  });
}

function appendUserMessage(
  state: StreamItem[],
  text: string,
  timestamp: Date,
  _source: StreamUpdateSource,
  messageId?: string,
  clientMessageId?: string,
  timelineCursor?: TimelinePosition,
  turnId?: string,
  images?: UserMessageImageAttachment[],
): StreamItem[] {
  const { chunk, hasContent } = normalizeChunk(text);
  const hasImages = Boolean(images && images.length > 0);
  if (!hasContent && !hasImages) {
    return state;
  }

  const chunkSeed = chunk.trim() || chunk || images?.[0]?.id || "image";
  const nextItem = createUserMessage({
    id: clientMessageId || messageId || createUniqueTimelineId(state, "user", chunkSeed, timestamp),
    clientMessageId,
    messageId,
    timelineCursor,
    turnId,
    text: chunk,
    images,
    timestamp,
  });
  return upsertUserMessage(state, nextItem);
}

function findSteeredAssistantIndex(
  items: StreamItem[],
  messageId: string,
  turnId: string | undefined,
): number {
  let index = items.length - 1;
  while (items[index]?.kind === "user_message") {
    index -= 1;
  }
  const candidate = items[index];
  return index < items.length - 1 &&
    candidate?.kind === "assistant_message" &&
    candidate.messageId === messageId &&
    candidate.turnId === turnId
    ? index
    : -1;
}

function appendAssistantMessage(
  state: StreamItem[],
  text: string,
  timestamp: Date,
  source: StreamUpdateSource,
  messageId?: string,
  reservedItemIds?: ReadonlySet<string>,
  timelineCursor?: TimelinePosition,
  turnId?: string,
): StreamItem[] {
  const { chunk, hasContent } = normalizeChunk(text);
  if (!chunk) {
    return state;
  }

  const lastIndex = state.length - 1;
  const last = state[lastIndex];
  let index = -1;
  if (
    last?.kind === "assistant_message" &&
    (messageId === undefined || last.messageId === messageId)
  ) {
    index = lastIndex;
  } else if (source === "live") {
    if (messageId !== undefined) {
      index = findSteeredAssistantIndex(state, messageId, turnId);
    } else if (
      last?.kind === "user_message" &&
      state[lastIndex - 1]?.kind === "assistant_message"
    ) {
      index = lastIndex - 1;
    }
  }

  const previous = state[index];
  if (previous?.kind === "assistant_message") {
    const updated: AssistantMessageItem = {
      ...previous,
      text: `${previous.text}${chunk}`,
      timestamp,
      ...(timelineCursor ? { timelineCursor } : {}),
    };
    return [...state.slice(0, index), updated, ...state.slice(index + 1)];
  }

  if (!hasContent) {
    return state;
  }

  const idSeed = chunk.trim() || chunk;
  const entryId = createAssistantItemId(state, messageId, idSeed, timestamp, reservedItemIds);
  const item: AssistantMessageItem = {
    kind: "assistant_message",
    id: entryId,
    ...(messageId ? { messageId } : {}),
    ...(timelineCursor ? { timelineCursor } : {}),
    text: chunk,
    timestamp,
  };
  return [...state, item];
}

function appendThought(
  state: StreamItem[],
  text: string,
  timestamp: Date,
  timelineCursor?: TimelinePosition,
  turnId?: string,
): StreamItem[] {
  const { chunk, hasContent } = normalizeChunk(text);
  if (!chunk) {
    return state;
  }

  const last = state[state.length - 1];
  if (last && last.kind === "thought" && last.turnId === turnId) {
    const updated: ThoughtItem = {
      ...last,
      ...(timelineCursor ? { timelineCursor } : {}),
      text: `${last.text}${chunk}`,
      timestamp,
      status: "loading",
    };
    return [...state.slice(0, -1), updated];
  }

  if (!hasContent) {
    return state;
  }

  const idSeed = chunk.trim() || chunk;
  const item: ThoughtItem = {
    kind: "thought",
    id: createUniqueTimelineId(state, "thought", idSeed, timestamp),
    ...(timelineCursor ? { timelineCursor } : {}),
    text: chunk,
    timestamp,
    status: "loading",
  };
  return [...state, item];
}

// Runs after nearly every stream event, so it must not copy the timeline when nothing is
// loading: a 5,000-row page hydrated event by event made opening a long agent spend most of
// its time copying arrays here (spec 47.2 B11).
function finalizeActiveThoughts(state: StreamItem[]): StreamItem[] {
  let nextState: StreamItem[] | null = null;
  for (let index = 0; index < state.length; index += 1) {
    const entry = state[index]!;
    if (entry.kind === "thought" && entry.status !== "ready") {
      nextState ??= state.slice();
      nextState[index] = markThoughtReady(entry);
    }
  }
  return nextState ?? state;
}

export function streamTimelineItemIdentity(item: StreamItem): string | null {
  if (isAgentToolCallItem(item)) {
    return agentToolCallIdentity({
      callId: item.payload.data.callId,
      turnId: item.turnId,
    });
  }
  if (item.kind === "plugin") return `${item.pluginId}/${item.pluginItemId}`;
  return null;
}

interface AgentToolCallIdentityInput {
  callId: string;
  turnId?: string;
}

function agentToolCallIdentity(input: AgentToolCallIdentityInput): string {
  if (!input.turnId) return input.callId;
  return `turn:${encodeURIComponent(input.turnId)}/${encodeURIComponent(input.callId)}`;
}

function findExistingTimelineIdentityIndex(state: StreamItem[], identity: string): number {
  return state.findIndex((entry) => streamTimelineItemIdentity(entry) === identity);
}

// Same answer as findExistingTimelineIdentityIndex(state, agentToolCallIdentity(...)), without
// building every row's identity string: hydrating a long agent looks up each of its tool calls
// in the rows before it, and the per-row strings made opening an 8,000-row agent spend half a
// second here (spec 47.2 B5). encodeURIComponent is injective, so two rows that both have (or
// both lack) a turn id match exactly when their fields do; any other row compares as a string.
function findExistingAgentToolCallIndex(
  state: StreamItem[],
  callId: string,
  turnId?: string,
): number {
  let identity: string | null = null;
  for (let index = 0; index < state.length; index += 1) {
    const entry = state[index]!;
    if (entry.kind === "tool_call" && entry.payload.source === "agent") {
      const entryTurnId = entry.turnId;
      if (entryTurnId && turnId) {
        if (entryTurnId === turnId && entry.payload.data.callId === callId) return index;
        continue;
      }
      if (!entryTurnId && !turnId) {
        if (entry.payload.data.callId === callId) return index;
        continue;
      }
    } else if (entry.kind !== "plugin") {
      continue;
    }
    identity ??= agentToolCallIdentity({ callId, turnId });
    if (streamTimelineItemIdentity(entry) === identity) return index;
  }
  return -1;
}

function hasNonEmptyObject(value: unknown): boolean {
  return isRecord(value) && Object.keys(value).length > 0;
}

function mergeUnknownValue(existing: unknown, incoming: unknown): unknown {
  if (incoming === null) {
    return existing;
  }

  if (!hasNonEmptyObject(incoming) && hasNonEmptyObject(existing)) {
    return existing;
  }

  return incoming;
}

function hasSameIncomingFields<T extends Record<string, unknown>>(
  existing: T,
  incoming: T,
): boolean {
  return Object.entries(incoming).every(([key, value]) => existing[key] === value);
}

function mergeToolCallMetadata(
  existing: Record<string, unknown> | undefined,
  incoming: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!incoming) {
    return existing;
  }

  if (!existing) {
    return incoming;
  }

  if (hasSameIncomingFields(existing, incoming)) {
    return existing;
  }

  return { ...existing, ...incoming };
}

export function mergeToolCallDetail(
  existing: ToolCallDetail,
  incoming: ToolCallDetail,
): ToolCallDetail {
  if (existing.type === "unknown" && incoming.type !== "unknown") {
    return incoming;
  }

  if (incoming.type === "unknown" && existing.type !== "unknown") {
    return existing;
  }

  if (existing.type === "unknown" && incoming.type === "unknown") {
    const input = mergeUnknownValue(existing.input, incoming.input);
    const output = mergeUnknownValue(existing.output, incoming.output);
    if (input === existing.input && output === existing.output) {
      return existing;
    }

    return {
      type: "unknown",
      input,
      output,
    };
  }

  if (existing.type === incoming.type) {
    if (hasSameIncomingFields(existing, incoming)) {
      return existing;
    }

    return { ...existing, ...incoming } as ToolCallDetail;
  }

  return incoming;
}

function inputFromUnknownDetail(detail: ToolCallDetail): unknown {
  return detail.type === "unknown" ? detail.input : null;
}

function mergeAgentToolCallStatus(
  existing: AgentToolCallStatus,
  incoming: AgentToolCallStatus,
): AgentToolCallStatus {
  if (existing === "failed" || incoming === "failed") {
    return "failed";
  }
  if (existing === "canceled") {
    return "canceled";
  }
  if (incoming === "canceled") {
    return existing === "completed" ? "completed" : "canceled";
  }
  if (existing === "completed" || incoming === "completed") {
    return "completed";
  }
  return "running";
}

export function mergeAgentToolCallItem(
  existing: AgentToolCallItem,
  data: AgentToolCallData,
  timestamp: Date,
  timelineCursor?: TimelinePosition,
): AgentToolCallItem {
  const mergedStatus = mergeAgentToolCallStatus(existing.payload.data.status, data.status);
  const mergedError =
    mergedStatus === "failed"
      ? (data.error ?? existing.payload.data.error ?? { message: "Tool call failed" })
      : null;
  const mergedMetadata = mergeToolCallMetadata(existing.payload.data.metadata, data.metadata);
  const mergedDetail = mergeToolCallDetail(existing.payload.data.detail, data.detail);

  return {
    ...existing,
    ...(timelineCursor ? { timelineCursor } : {}),
    timestamp,
    payload: {
      source: "agent",
      data: {
        ...existing.payload.data,
        ...data,
        status: mergedStatus,
        error: mergedError,
        detail: mergedDetail,
        metadata: mergedMetadata,
      },
    },
  };
}

function appendAgentToolCall(
  state: StreamItem[],
  data: AgentToolCallData,
  timestamp: Date,
  timelineCursor?: TimelinePosition,
  turnId?: string,
): StreamItem[] {
  const existingIndex = findExistingAgentToolCallIndex(state, data.callId, turnId);

  if (existingIndex >= 0) {
    const existing = state[existingIndex];
    if (!existing || !isAgentToolCallItem(existing)) {
      return state;
    }
    const merged = mergeAgentToolCallItem(existing, data, timestamp, timelineCursor);

    if (
      merged.payload.data.provider === existing.payload.data.provider &&
      merged.payload.data.callId === existing.payload.data.callId &&
      merged.payload.data.name === existing.payload.data.name &&
      merged.payload.data.status === existing.payload.data.status &&
      merged.payload.data.error === existing.payload.data.error &&
      merged.payload.data.detail === existing.payload.data.detail &&
      merged.payload.data.metadata === existing.payload.data.metadata &&
      merged.timelineCursor === existing.timelineCursor
    ) {
      return state;
    }

    const next = [...state];
    next[existingIndex] = merged;
    return next;
  }

  const item: ToolCallItem = {
    kind: "tool_call",
    id: `agent_tool_${agentToolCallIdentity({ callId: data.callId, turnId })}`,
    ...(timelineCursor ? { timelineCursor } : {}),
    ...(turnId ? { turnId } : {}),
    timestamp,
    payload: {
      source: "agent",
      data: {
        ...data,
        error: data.status === "failed" ? data.error : null,
      },
    },
  };

  return [...state, item];
}

function appendActivityLog(state: StreamItem[], entry: ActivityLogItem): StreamItem[] {
  const index = state.findIndex((existing) => existing.id === entry.id);
  if (index >= 0) {
    const next = [...state];
    next[index] = entry;
    return next;
  }
  return [...state, entry];
}

// Keeps the provider's id/status/activeForm (spec 31.5); status falls back to `completed`.
function normalizeTodoEntry(item: TodoEntry): TodoEntry {
  const entry: TodoEntry = {
    text: item.text,
    completed: item.completed,
    status: todoEntryStatus(item),
  };
  if (item.id) entry.id = item.id;
  if (item.activeForm) entry.activeForm = item.activeForm;
  return entry;
}

// Daemon-side plugin rows (built-in cards such as Memory's "Used N memories" and a fork's
// origin). Re-appending the same id updates the row in place. Ported from Paseo e34aea206.
function appendPluginTimelineItem(
  state: StreamItem[],
  item: Extract<AgentTimelineItem, { type: "plugin" }>,
  timestamp: Date,
  timelineCursor?: TimelinePosition,
): StreamItem[] {
  const identity = timelineItemIdentity(item);
  if (identity === null) return state;
  const nextItem: PluginTimelineStreamItem = {
    kind: "plugin",
    id: identity,
    pluginId: item.pluginId,
    pluginItemId: item.id,
    itemKind: item.kind,
    version: item.version,
    data: item.data,
    timestamp,
    ...(timelineCursor ? { timelineCursor } : {}),
  };
  const existingIndex = findExistingTimelineIdentityIndex(state, identity);
  if (existingIndex < 0) return [...state, nextItem];
  const existing = state[existingIndex];
  if (!existing || existing.kind !== "plugin") return state;
  const next = [...state];
  next[existingIndex] = { ...nextItem, id: existing.id };
  return next;
}

function appendTodoList(
  state: StreamItem[],
  provider: AgentProvider,
  items: TodoEntry[],
  timestamp: Date,
  timelineCursor?: TimelinePosition,
): StreamItem[] {
  const normalizedItems = items.map(normalizeTodoEntry);

  const lastItem = state[state.length - 1];
  if (lastItem && lastItem.kind === "todo_list" && lastItem.provider === provider) {
    const next = [...state];
    const updated: TodoListItem = {
      ...lastItem,
      ...(timelineCursor ? { timelineCursor } : {}),
      items: normalizedItems,
      timestamp,
    };
    next[next.length - 1] = updated;
    return next;
  }

  const idSeed = `${provider}:${JSON.stringify(normalizedItems)}`;
  const entryId = createUniqueTimelineId(state, "todo", idSeed, timestamp);

  const entry: TodoListItem = {
    kind: "todo_list",
    id: entryId,
    ...(timelineCursor ? { timelineCursor } : {}),
    timestamp,
    provider,
    items: normalizedItems,
  };

  return [...state, entry];
}

function reduceTimelineToolCall(
  state: StreamItem[],
  event: Extract<AgentStreamEventPayload, { type: "timeline" }>,
  item: Extract<
    Extract<AgentStreamEventPayload, { type: "timeline" }>["item"],
    { type: "tool_call" }
  >,
  timestamp: Date,
  timelineCursor?: TimelinePosition,
): StreamItem[] {
  const normalizedToolName = item.name
    .trim()
    .replace(/[.\s-]+/g, "_")
    .toLowerCase();
  if (event.provider === "claude" && normalizedToolName === "exitplanmode") {
    return state;
  }

  if (
    event.provider === "claude" &&
    (normalizedToolName === "todowrite" || normalizedToolName === "todo_write")
  ) {
    const tasks = extractTaskEntriesFromToolCall(item.name, inputFromUnknownDetail(item.detail));
    if (!tasks) {
      return state;
    }
    return appendTodoList(
      state,
      event.provider,
      tasks.map((entry) => ({
        text: entry.text,
        completed: entry.completed,
        status: entry.status,
      })),
      timestamp,
      timelineCursor,
    );
  }

  const tasks = extractTaskEntriesFromToolCall(item.name, inputFromUnknownDetail(item.detail));
  if (tasks) {
    return appendTodoList(
      state,
      event.provider,
      tasks.map((entry) => ({
        text: entry.text,
        completed: entry.completed,
        status: entry.status,
      })),
      timestamp,
      timelineCursor,
    );
  }

  return appendAgentToolCall(
    state,
    {
      provider: event.provider,
      callId: item.callId,
      name: item.name,
      status: item.status,
      error: item.error,
      detail: item.detail,
      metadata: item.metadata,
      ...(item.agentMessage ? { agentMessage: item.agentMessage } : {}),
    },
    timestamp,
    timelineCursor,
    event.turnId,
  );
}

function reduceTimelineCompaction(
  state: StreamItem[],
  item: Extract<
    Extract<AgentStreamEventPayload, { type: "timeline" }>["item"],
    { type: "compaction" }
  >,
  timestamp: Date,
  timelineCursor?: TimelinePosition,
): StreamItem[] {
  const loadingIdx = state.findIndex((s) => s.kind === "compaction" && s.status === "loading");
  // Timelines recorded before the Claude provider deduped its 30-second "compacting" heartbeat
  // hold one loading row per repeat. One compaction gets one row, so a repeat is dropped.
  if (item.status === "loading" && loadingIdx >= 0) {
    return state;
  }
  if (item.status === "completed") {
    const existing = loadingIdx >= 0 ? state[loadingIdx] : undefined;
    if (loadingIdx >= 0 && existing && existing.kind === "compaction") {
      const updated: CompactionItem = {
        ...existing,
        ...(timelineCursor ? { timelineCursor } : {}),
        status: "completed",
        trigger: item.trigger ?? existing.trigger,
        preTokens: item.preTokens ?? existing.preTokens,
      };
      // Any other loading row is a repeat of the compaction that just finished.
      return state.flatMap((entry, index) => {
        if (index === loadingIdx) return [updated];
        if (entry.kind === "compaction" && entry.status === "loading") return [];
        return [entry];
      });
    }
  }
  const compaction: CompactionItem = {
    kind: "compaction",
    id: createTimelineId("compaction", item.status, timestamp),
    ...(timelineCursor ? { timelineCursor } : {}),
    timestamp,
    status: item.status,
    trigger: item.trigger,
    preTokens: item.preTokens,
  };
  return [...state, compaction];
}

/** The activity-log row of a notification timeline item (spec 40 §3, spec 49 §5). */
function notificationActivity(
  state: StreamItem[],
  item: Extract<AgentTimelineItem, { type: "notification" }>,
  timestamp: Date,
  timelineCursor?: TimelinePosition,
): ActivityLogItem {
  return {
    kind: "activity_log",
    id: createUniqueTimelineId(state, "notification", item.message, timestamp),
    ...(timelineCursor ? { timelineCursor } : {}),
    timestamp,
    activityType: item.level === "error" ? "error" : "info",
    sourceType: "notification",
    level: item.level,
    message: item.message,
    ...(item.providerSwitch ? { providerSwitch: item.providerSwitch } : {}),
    ...(item.autoRollover ? { autoRollover: item.autoRollover } : {}),
    ...(item.usageLimit ? { usageLimit: item.usageLimit } : {}),
    ...(item.regrounding ? { regrounding: item.regrounding } : {}),
  };
}

function reduceTimelineEvent(
  state: StreamItem[],
  event: Extract<AgentStreamEventPayload, { type: "timeline" }>,
  timestamp: Date,
  source: StreamUpdateSource,
  reservedItemIds?: ReadonlySet<string>,
  timelineCursor?: TimelinePosition,
): StreamItem[] {
  const item = event.item;
  switch (item.type) {
    case "user_message":
      return appendUserMessage(
        state,
        item.text,
        timestamp,
        source,
        item.messageId,
        item.clientMessageId,
        timelineCursor,
        event.turnId,
        toDaemonUploadedImageAttachments(item.images),
      );
    case "assistant_message":
      return appendAssistantMessage(
        state,
        item.text,
        timestamp,
        source,
        item.messageId,
        reservedItemIds,
        timelineCursor,
        event.turnId,
      );
    case "reasoning":
      return appendThought(state, item.text, timestamp, timelineCursor, event.turnId);
    case "tool_call":
      return reduceTimelineToolCall(state, event, item, timestamp, timelineCursor);
    case "todo": {
      if (event.provider === "claude") return state;
      const items: TodoEntry[] = (item.items ?? []).map(normalizeTodoEntry);
      return appendTodoList(state, event.provider, items, timestamp, timelineCursor);
    }
    case "error": {
      const activity: ActivityLogItem = {
        kind: "activity_log",
        id: createTimelineId("error", item.message ?? "", timestamp),
        ...(timelineCursor ? { timelineCursor } : {}),
        timestamp,
        activityType: "error",
        message: item.message ?? "Unknown error",
      };
      return appendActivityLog(state, activity);
    }
    case "notification": {
      return appendActivityLog(state, notificationActivity(state, item, timestamp, timelineCursor));
    }
    case "compaction":
      return reduceTimelineCompaction(state, item, timestamp, timelineCursor);
    case "plugin":
      return appendPluginTimelineItem(state, item, timestamp, timelineCursor);
    default:
      return state;
  }
}

/**
 * Reduce a single AgentManager stream event into the UI timeline
 */
export function reduceStreamUpdate(
  state: StreamItem[],
  event: AgentStreamEventPayload,
  timestamp: Date,
  options?: StreamUpdateOptions,
): StreamItem[] {
  const source = options?.source ?? "live";
  switch (event.type) {
    case "timeline": {
      const updated = applyTimelineTurnId(
        state,
        reduceTimelineEvent(
          state,
          event,
          timestamp,
          source,
          options?.reservedItemIds,
          options?.timelineCursor,
        ),
        event,
      );
      return event.item.type === "reasoning" ? updated : finalizeActiveThoughts(updated);
    }
    case "turn_completed":
      return stampCompletedTurnMetrics(finalizeActiveThoughts(state), event.metrics, event.turnId);
    case "thread_started":
    case "turn_started":
    case "turn_failed":
    case "turn_canceled":
    case "permission_requested":
    case "permission_resolved":
    case "attention_required":
      return finalizeActiveThoughts(state);
    default:
      return state;
  }
}

function applyTimelineTurnId(
  previous: StreamItem[],
  items: StreamItem[],
  event: Extract<AgentStreamEventPayload, { type: "timeline" }>,
): StreamItem[] {
  const clientMessageId =
    event.item.type === "user_message" ? event.item.clientMessageId : undefined;
  if (clientMessageId) {
    return reconcileCanonicalUserTurnMembership(items, clientMessageId, event.turnId);
  }

  const turnId = event.turnId;
  if (!turnId || items === previous) return items;
  // Assign membership only to rows written by this event, before finalizing
  // unrelated reasoning rows. Late lifecycle updates can replace an earlier row.
  // `items` is already a new array, so it is copied only when a row needs the turn id.
  let next: StreamItem[] | null = null;
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]!;
    if (item === previous[index] || item.turnId === turnId) continue;
    next ??= items.slice();
    next[index] = { ...item, turnId } as StreamItem;
  }
  return next ?? items;
}

function reconcileCanonicalUserTurnMembership(
  items: StreamItem[],
  clientMessageId: string,
  turnId: string | undefined,
): StreamItem[] {
  const index = items.findIndex(
    (item) => item.kind === "user_message" && item.clientMessageId === clientMessageId,
  );
  const matched = items[index];
  if (!matched || matched.kind !== "user_message" || matched.turnId === turnId) {
    return items;
  }

  // A canonical user row is authoritative for membership. This replaces a
  // provisional optimistic turn and clears it for daemons that do not emit IDs.
  const next = turnId
    ? { ...matched, turnId }
    : (() => {
        const { turnId: _, ...withoutTurnId } = matched;
        return withoutTurnId;
      })();
  return [...items.slice(0, index), next, ...items.slice(index + 1)];
}

interface HydrateEvent {
  event: AgentStreamEventPayload;
  timestamp: Date;
  turnId?: string;
  timelineCursor?: TimelinePosition;
}
interface HydrateOptions {
  source?: StreamUpdateSource;
  reservedItemIds?: ReadonlySet<string>;
}

/**
 * Hydrate stream state from a batch of AgentManager stream events, one reducer call per event.
 * The reference for `hydrateStreamState`: every event copies or scans the rows so far, so a page
 * of n rows costs O(n²). The differential tests compare the two.
 */
export function hydrateStreamStateByEvents(
  events: HydrateEvent[],
  options?: HydrateOptions,
): StreamItem[] {
  const hydrated = events.reduce<StreamItem[]>((state, { event, timestamp, timelineCursor }) => {
    return reduceStreamUpdate(state, event, timestamp, { ...options, timelineCursor });
  }, []);

  return finalizeActiveThoughts(hydrated);
}

/**
 * The rows of a hydration in one mutable array, with the indexes the reducers would otherwise
 * rebuild by scanning: row ids, tool call and plugin identities, thoughts still loading.
 */
class HydrationRows {
  rows: StreamItem[] = [];
  private readonly idCounts = new Map<string, number>();
  private readonly indexesByIdentity = new Map<string, number[]>();
  private readonly unfinishedThoughts = new Set<number>();

  hasId(id: string): boolean {
    return this.idCounts.has(id);
  }

  firstIndexOfIdentity(identity: string): number {
    return this.indexesByIdentity.get(identity)?.[0] ?? -1;
  }

  /** Writes `item` at `index`; `index === rows.length` appends. */
  write(index: number, item: StreamItem): void {
    const previous = this.rows[index];
    if (previous) this.unindex(index, previous);
    this.rows[index] = item;
    this.index(index, item);
  }

  /**
   * Takes the rows a reducer returned for the current ones. The reducers copy the array and keep
   * every row they did not touch, so only rows that changed or were appended are re-indexed. A
   * shorter array or a row inserted in the middle moves the indexes of everything after it, so
   * those rebuild.
   */
  replaceByDifference(next: StreamItem[]): void {
    const previous = this.rows;
    if (next.length < previous.length) {
      this.replaceAll(next);
      return;
    }
    const changed: number[] = [];
    for (let index = 0; index < previous.length; index += 1) {
      if (next[index] === previous[index]) continue;
      if (next[index + 1] === previous[index]) {
        this.replaceAll(next);
        return;
      }
      changed.push(index);
    }
    this.rows = next;
    for (const index of changed) {
      this.unindex(index, previous[index]!);
      this.index(index, next[index]!);
    }
    for (let index = previous.length; index < next.length; index += 1) {
      this.index(index, next[index]!);
    }
  }

  replaceAll(rows: StreamItem[]): void {
    this.rows = rows;
    this.idCounts.clear();
    this.indexesByIdentity.clear();
    this.unfinishedThoughts.clear();
    for (let index = 0; index < rows.length; index += 1) this.index(index, rows[index]!);
  }

  /** finalizeActiveThoughts, without scanning every row. */
  finalizeThoughts(): void {
    if (this.unfinishedThoughts.size === 0) return;
    for (const index of Array.from(this.unfinishedThoughts)) {
      const entry = this.rows[index];
      if (entry?.kind === "thought") this.write(index, markThoughtReady(entry));
    }
  }

  private index(index: number, item: StreamItem): void {
    this.idCounts.set(item.id, (this.idCounts.get(item.id) ?? 0) + 1);
    const identity = streamTimelineItemIdentity(item);
    if (identity !== null) {
      const indexes = this.indexesByIdentity.get(identity);
      if (!indexes) this.indexesByIdentity.set(identity, [index]);
      else if (indexes[indexes.length - 1]! < index) indexes.push(index);
      else indexes.splice(lowerBound(indexes, index), 0, index);
    }
    if (item.kind === "thought" && item.status !== "ready") this.unfinishedThoughts.add(index);
  }

  private unindex(index: number, item: StreamItem): void {
    const count = this.idCounts.get(item.id) ?? 0;
    if (count <= 1) this.idCounts.delete(item.id);
    else this.idCounts.set(item.id, count - 1);
    const identity = streamTimelineItemIdentity(item);
    if (identity !== null) {
      const indexes = this.indexesByIdentity.get(identity);
      if (indexes) {
        const at = lowerBound(indexes, index);
        if (indexes[at] === index) indexes.splice(at, 1);
        if (indexes.length === 0) this.indexesByIdentity.delete(identity);
      }
    }
    this.unfinishedThoughts.delete(index);
  }
}

function lowerBound(sorted: readonly number[], value: number): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (sorted[middle]! < value) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** applyTimelineTurnId for the one row an event wrote. */
function stampEventTurnId(rows: HydrationRows, index: number, turnId: string | undefined): void {
  if (!turnId) return;
  const item = rows.rows[index]!;
  if (item.turnId !== turnId) rows.write(index, { ...item, turnId } as StreamItem);
}

/** appendThought on the indexed rows. */
function hydrateThought(
  rows: HydrationRows,
  text: string,
  timestamp: Date,
  timelineCursor: TimelinePosition | undefined,
  turnId: string | undefined,
): void {
  const { chunk, hasContent } = normalizeChunk(text);
  if (!chunk) return;
  const lastIndex = rows.rows.length - 1;
  const last = rows.rows[lastIndex];
  if (last && last.kind === "thought" && last.turnId === turnId) {
    rows.write(lastIndex, {
      ...last,
      ...(timelineCursor ? { timelineCursor } : {}),
      text: `${last.text}${chunk}`,
      timestamp,
      status: "loading",
    });
    stampEventTurnId(rows, lastIndex, turnId);
    return;
  }
  if (!hasContent) return;
  const idSeed = chunk.trim() || chunk;
  rows.write(rows.rows.length, {
    kind: "thought",
    id: createUniqueTimelineId(rows.rows, "thought", idSeed, timestamp),
    ...(timelineCursor ? { timelineCursor } : {}),
    text: chunk,
    timestamp,
    status: "loading",
  });
  stampEventTurnId(rows, rows.rows.length - 1, turnId);
}

/** The row appendAssistantMessage extends, or -1 for a new row. */
function assistantRowIndex(
  state: StreamItem[],
  source: StreamUpdateSource,
  messageId: string | undefined,
  turnId: string | undefined,
): number {
  const lastIndex = state.length - 1;
  const last = state[lastIndex];
  if (
    last?.kind === "assistant_message" &&
    (messageId === undefined || last.messageId === messageId)
  ) {
    return lastIndex;
  }
  if (source !== "live") return -1;
  if (messageId !== undefined) return findSteeredAssistantIndex(state, messageId, turnId);
  return last?.kind === "user_message" && state[lastIndex - 1]?.kind === "assistant_message"
    ? lastIndex - 1
    : -1;
}

/** createAssistantItemId with the row ids looked up in the index. */
function hydratedAssistantItemId(
  rows: HydrationRows,
  messageId: string | undefined,
  idSeed: string,
  timestamp: Date,
  reservedItemIds: ReadonlySet<string> | undefined,
): string {
  if (!messageId) return createUniqueTimelineId(rows.rows, "assistant", idSeed, timestamp);
  const isOccupied = (id: string) => reservedItemIds?.has(id) === true || rows.hasId(id);
  if (!isOccupied(messageId)) return messageId;
  const segmentId = `${messageId}:segment:${timestamp.getTime().toString(36)}`;
  if (!isOccupied(segmentId)) return segmentId;
  let suffix = 1;
  while (isOccupied(`${segmentId}:${suffix.toString(36)}`)) suffix += 1;
  return `${segmentId}:${suffix.toString(36)}`;
}

/** appendAssistantMessage on the indexed rows. */
function hydrateAssistantMessage(
  rows: HydrationRows,
  text: string,
  timestamp: Date,
  source: StreamUpdateSource,
  messageId: string | undefined,
  reservedItemIds: ReadonlySet<string> | undefined,
  timelineCursor: TimelinePosition | undefined,
  turnId: string | undefined,
): void {
  const { chunk, hasContent } = normalizeChunk(text);
  if (!chunk) return;
  const index = assistantRowIndex(rows.rows, source, messageId, turnId);
  const previous = rows.rows[index];
  if (previous?.kind === "assistant_message") {
    rows.write(index, {
      ...previous,
      text: `${previous.text}${chunk}`,
      timestamp,
      ...(timelineCursor ? { timelineCursor } : {}),
    });
    stampEventTurnId(rows, index, turnId);
    return;
  }
  if (!hasContent) return;
  const idSeed = chunk.trim() || chunk;
  rows.write(rows.rows.length, {
    kind: "assistant_message",
    id: hydratedAssistantItemId(rows, messageId, idSeed, timestamp, reservedItemIds),
    ...(messageId ? { messageId } : {}),
    ...(timelineCursor ? { timelineCursor } : {}),
    text: chunk,
    timestamp,
  });
  stampEventTurnId(rows, rows.rows.length - 1, turnId);
}

/** The tool calls reduceTimelineToolCall turns into a task list. */
function isTaskListToolCall(
  provider: AgentProvider,
  item: Extract<
    Extract<AgentStreamEventPayload, { type: "timeline" }>["item"],
    { type: "tool_call" }
  >,
  normalizedToolName: string,
): boolean {
  if (
    provider === "claude" &&
    (normalizedToolName === "todowrite" || normalizedToolName === "todo_write")
  ) {
    return true;
  }
  return extractTaskEntriesFromToolCall(item.name, inputFromUnknownDetail(item.detail)) !== null;
}

/** appendAgentToolCall's update of an existing row. */
function mergeHydratedToolCall(
  rows: HydrationRows,
  existingIndex: number,
  data: AgentToolCallData,
  timestamp: Date,
  timelineCursor: TimelinePosition | undefined,
  turnId: string | undefined,
): void {
  const existing = rows.rows[existingIndex];
  if (!existing || !isAgentToolCallItem(existing)) return;
  const merged = mergeAgentToolCallItem(existing, data, timestamp, timelineCursor);
  const before = existing.payload.data;
  const after = merged.payload.data;
  if (
    after.provider === before.provider &&
    after.callId === before.callId &&
    after.name === before.name &&
    after.status === before.status &&
    after.error === before.error &&
    after.detail === before.detail &&
    after.metadata === before.metadata &&
    merged.timelineCursor === existing.timelineCursor
  ) {
    return;
  }
  rows.write(existingIndex, merged);
  stampEventTurnId(rows, existingIndex, turnId);
}

/**
 * reduceTimelineToolCall on the indexed rows. Returns false for the calls it does not handle
 * (task lists), which take the reducer.
 */
function hydrateToolCall(
  rows: HydrationRows,
  event: Extract<AgentStreamEventPayload, { type: "timeline" }>,
  item: Extract<
    Extract<AgentStreamEventPayload, { type: "timeline" }>["item"],
    { type: "tool_call" }
  >,
  timestamp: Date,
  timelineCursor: TimelinePosition | undefined,
): boolean {
  const normalizedToolName = item.name
    .trim()
    .replace(/[.\s-]+/g, "_")
    .toLowerCase();
  if (event.provider === "claude" && normalizedToolName === "exitplanmode") return true;
  if (isTaskListToolCall(event.provider, item, normalizedToolName)) return false;
  const turnId = event.turnId;
  const data: AgentToolCallData = {
    provider: event.provider,
    callId: item.callId,
    name: item.name,
    status: item.status,
    error: item.error,
    detail: item.detail,
    metadata: item.metadata,
    ...(item.agentMessage ? { agentMessage: item.agentMessage } : {}),
  };
  const existingIndex = rows.firstIndexOfIdentity(
    agentToolCallIdentity({ callId: data.callId, turnId }),
  );
  if (existingIndex >= 0) {
    mergeHydratedToolCall(rows, existingIndex, data, timestamp, timelineCursor, turnId);
    return true;
  }
  rows.write(rows.rows.length, {
    kind: "tool_call",
    id: `agent_tool_${agentToolCallIdentity({ callId: data.callId, turnId })}`,
    ...(timelineCursor ? { timelineCursor } : {}),
    ...(turnId ? { turnId } : {}),
    timestamp,
    payload: {
      source: "agent",
      data: {
        ...data,
        error: data.status === "failed" ? data.error : null,
      },
    },
  });
  stampEventTurnId(rows, rows.rows.length - 1, turnId);
  return true;
}

/** One event on the indexed rows; false when it must take the reducer. */
function hydrateEvent(
  rows: HydrationRows,
  { event, timestamp, timelineCursor }: HydrateEvent,
  options: HydrateOptions | undefined,
): boolean {
  switch (event.type) {
    case "timeline": {
      const item = event.item;
      switch (item.type) {
        case "reasoning":
          hydrateThought(rows, item.text, timestamp, timelineCursor, event.turnId);
          return true;
        case "assistant_message":
          hydrateAssistantMessage(
            rows,
            item.text,
            timestamp,
            options?.source ?? "live",
            item.messageId,
            options?.reservedItemIds,
            timelineCursor,
            event.turnId,
          );
          rows.finalizeThoughts();
          return true;
        case "tool_call":
          if (!hydrateToolCall(rows, event, item, timestamp, timelineCursor)) return false;
          rows.finalizeThoughts();
          return true;
        default:
          return false;
      }
    }
    case "thread_started":
    case "turn_started":
    case "turn_failed":
    case "turn_canceled":
    case "permission_requested":
    case "permission_resolved":
    case "attention_required":
      rows.finalizeThoughts();
      return true;
    case "turn_completed":
      return false;
    default:
      return true;
  }
}

/**
 * Hydrate stream state from a batch of AgentManager stream events.
 *
 * Same rows as `hydrateStreamStateByEvents` in O(n): the frequent events (text, reasoning, tool
 * calls, lifecycle) write into one array through indexes, and any other event runs the reducer on
 * the rows so far and the indexes are rebuilt. A 5,000-row tail page took about 220 ms of one
 * main-thread task the old way (spec 47.2 B11).
 */
export function hydrateStreamState(events: HydrateEvent[], options?: HydrateOptions): StreamItem[] {
  const rows = new HydrationRows();
  for (const entry of events) {
    if (hydrateEvent(rows, entry, options)) continue;
    const next = reduceStreamUpdate(rows.rows, entry.event, entry.timestamp, {
      ...options,
      timelineCursor: entry.timelineCursor,
    });
    // The reducers never mutate their input, so the rows they return are ours to keep writing.
    if (next !== rows.rows) rows.replaceByDifference(next);
  }
  rows.finalizeThoughts();
  return rows.rows;
}

/**
 * Streamable item kinds - items that can be incrementally streamed
 * and should be buffered in the head before committing to tail.
 */
type StreamableKind = "assistant_message" | "thought";

const STREAMABLE_KINDS = new Set<StreamItem["kind"]>(["assistant_message", "thought"]);

function isStreamableKind(kind: StreamItem["kind"]): kind is StreamableKind {
  return STREAMABLE_KINDS.has(kind);
}

const STREAM_COMPLETION_EVENTS = new Set<AgentStreamEventPayload["type"]>([
  "turn_completed",
  "turn_failed",
  "turn_canceled",
]);

function applyCompletionToTail(
  tail: StreamItem[],
  event: AgentStreamEventPayload,
  timestamp: Date,
  source: StreamUpdateSource,
): StreamItem[] {
  const finalized = finalizeActiveThoughts(tail);
  return reduceStreamUpdate(finalized, event, timestamp, { source });
}

/**
 * Determine what kind of StreamItem an event would produce
 */
function getEventItemKind(event: AgentStreamEventPayload): StreamItem["kind"] | null {
  if (event.type !== "timeline") {
    return null;
  }
  switch (event.item.type) {
    case "user_message":
      return "user_message";
    case "assistant_message":
      return "assistant_message";
    case "reasoning":
      return "thought";
    case "tool_call":
      return "tool_call";
    case "todo":
      return "todo_list";
    case "error":
    case "notification":
      return "activity_log";
    case "plugin":
      return "plugin";
    default:
      return null;
  }
}

function getIncomingAssistantMessageId(event: AgentStreamEventPayload): string | undefined {
  if (event.type !== "timeline" || event.item.type !== "assistant_message") {
    return undefined;
  }
  return event.item.messageId;
}

/**
 * Finalize head items before flushing to tail.
 * Marks thoughts as "ready" since they're no longer being streamed.
 */
function finalizeHeadItems(head: StreamItem[]): StreamItem[] {
  return head.map((item) => {
    if (item.kind === "thought" && item.status !== "ready") {
      return markThoughtReady(item);
    }
    return item;
  });
}

function getActiveAssistantHeadIndex(head: StreamItem[]): number {
  for (let index = head.length - 1; index >= 0; index -= 1) {
    if (head[index]?.kind === "assistant_message") {
      return index;
    }
  }
  return -1;
}

function getTailAssistantResumeIndex(params: {
  incomingKind: StreamItem["kind"] | null;
  event: AgentStreamEventPayload;
  nextHead: StreamItem[];
  tail: StreamItem[];
  source: StreamUpdateSource;
}): number {
  const { incomingKind, event, nextHead, tail, source } = params;
  if (incomingKind !== "assistant_message" || nextHead.length !== 0) return -1;

  const messageId = getIncomingAssistantMessageId(event);
  const last = tail.at(-1);
  if (
    last?.kind === "assistant_message" &&
    (messageId === undefined || last.messageId === messageId)
  ) {
    return tail.length - 1;
  }
  return source === "live" && event.type === "timeline" && messageId !== undefined
    ? findSteeredAssistantIndex(tail, messageId, event.turnId)
    : -1;
}

/**
 * A history page can end inside a thought that is still streaming. The next chunk continues that
 * row when nothing sits between the two, which is how the daemon projects them as well.
 */
function getTailThoughtResumeIndex(params: {
  event: AgentStreamEventPayload;
  nextHead: StreamItem[];
  tail: StreamItem[];
  source: StreamUpdateSource;
  timelineCursor: TimelinePosition | undefined;
}): number {
  const { event, nextHead, tail, source, timelineCursor } = params;
  if (source !== "live" || nextHead.length !== 0 || !timelineCursor) return -1;
  if (event.type !== "timeline" || event.item.type !== "reasoning") return -1;
  const last = tail.at(-1);
  const continues =
    last?.kind === "thought" &&
    last.turnId === event.turnId &&
    last.timelineCursor?.epoch === timelineCursor.epoch &&
    last.timelineCursor.seq + 1 === timelineCursor.seq;
  return continues ? tail.length - 1 : -1;
}

/**
 * Flush head items to tail, avoiding duplicates.
 */
export function flushHeadToTail(tail: StreamItem[], head: StreamItem[]): StreamItem[] {
  if (head.length === 0) {
    return tail;
  }

  const finalized = finalizeHeadItems(head);
  const tailIds = new Set(tail.map((item) => item.id));
  const newItems = finalized.filter((item) => !tailIds.has(item.id));

  if (newItems.length === 0) {
    return tail;
  }
  return [...tail, ...newItems];
}

/**
 * Determine if the head should be flushed based on incoming event kind.
 * Flush when a different streamable lane starts, including a new identified assistant message.
 */
function shouldFlushHead(input: {
  head: StreamItem[];
  incomingKind: StreamItem["kind"] | null;
  event: AgentStreamEventPayload;
}): boolean {
  const { head, incomingKind, event } = input;
  if (head.length === 0) {
    return false;
  }

  // Non-timeline events don't trigger flush (except completion events handled separately)
  if (incomingKind === null) {
    return false;
  }

  // If incoming is not streamable, flush current head
  if (!isStreamableKind(incomingKind)) {
    return true;
  }

  // Find the last streamable item in head (skip trailing non-streamable items).
  let lastStreamable: StreamItem | undefined;
  for (let i = head.length - 1; i >= 0; i--) {
    if (isStreamableKind(head[i].kind)) {
      lastStreamable = head[i];
      break;
    }
  }

  if (!lastStreamable) {
    return true;
  }

  // If incoming kind is different from current head's streamable kind, flush
  if (lastStreamable.kind !== incomingKind) {
    return true;
  }

  if (incomingKind === "assistant_message" && lastStreamable.kind === "assistant_message") {
    const incomingMessageId = getIncomingAssistantMessageId(event);
    return incomingMessageId !== undefined && lastStreamable.messageId !== incomingMessageId;
  }

  return false;
}

export interface ApplyStreamEventResult {
  tail: StreamItem[];
  head: StreamItem[];
  changedTail: boolean;
  changedHead: boolean;
  acknowledgedClientMessageIds?: string[];
}

function buildCanonicalUserMessage(params: {
  tail: StreamItem[];
  head: StreamItem[];
  item: Extract<
    Extract<AgentStreamEventPayload, { type: "timeline" }>["item"],
    { type: "user_message" }
  >;
  turnId?: string;
  timestamp: Date;
  timelineCursor?: TimelinePosition;
}): { canonical: UserMessageItem; hasContent: boolean } {
  const { tail, head, item, turnId, timestamp, timelineCursor } = params;
  const normalized = normalizeChunk(item.text);
  const images = toDaemonUploadedImageAttachments(item.images);
  const hasContent = normalized.hasContent || Boolean(images?.length);
  const fallbackKey = normalized.chunk.trim() || images?.[0]?.id || "image";
  const canonical = createUserMessage({
    id:
      item.clientMessageId ||
      item.messageId ||
      createUniqueTimelineId([...tail, ...head], "user", fallbackKey, timestamp),
    messageId: item.messageId,
    clientMessageId: item.clientMessageId,
    turnId,
    timelineCursor,
    text: normalized.chunk,
    images,
    timestamp,
  });
  return { canonical, hasContent };
}

function reconcileUserTurnIfPresent(
  items: StreamItem[],
  clientMessageId: string | undefined,
  turnId: string | undefined,
): StreamItem[] {
  if (!clientMessageId) return items;
  return reconcileCanonicalUserTurnMembership(items, clientMessageId, turnId);
}

function applyCanonicalUserMessageEvent(params: {
  tail: StreamItem[];
  head: StreamItem[];
  event: AgentStreamEventPayload;
  timestamp: Date;
  turnId?: string;
  timelineCursor?: TimelinePosition;
  unmatchedInsert?: "tail" | "head";
}): ApplyStreamEventResult | null {
  const { tail, head, event, timestamp, timelineCursor, unmatchedInsert = "tail" } = params;
  if (event.type !== "timeline" || event.item.type !== "user_message") return null;

  const { canonical, hasContent } = buildCanonicalUserMessage({
    tail,
    head,
    item: event.item,
    turnId: event.turnId,
    timestamp,
    timelineCursor,
  });

  if (unmatchedInsert === "head") {
    const reconciled = upsertUserMessageAcrossStream({
      tail,
      head,
      message: canonical,
      insert: hasContent ? "head" : "none",
      presentation: "existing",
    });
    const reconciledTail = reconcileUserTurnIfPresent(
      reconciled.tail,
      canonical.clientMessageId,
      event.turnId,
    );
    const reconciledHead = reconcileUserTurnIfPresent(
      reconciled.head,
      canonical.clientMessageId,
      event.turnId,
    );
    const matchedClientMessageId = reconciled.location?.matched
      ? reconciled.location.message.clientMessageId
      : undefined;
    return {
      tail: reconciledTail,
      head: reconciledHead,
      changedTail: reconciled.changedTail || reconciledTail !== reconciled.tail,
      changedHead: reconciled.changedHead || reconciledHead !== reconciled.head,
      acknowledgedClientMessageIds: matchedClientMessageId ? [matchedClientMessageId] : [],
    };
  }

  const flushedTail = head.length > 0 ? flushHeadToTail(tail, head) : tail;
  const flushedHead = head.length > 0 ? [] : head;
  const reconciled = placeCanonicalUserMessageAtTail(flushedTail, canonical, hasContent);
  const reconciledTail = reconcileUserTurnIfPresent(
    reconciled.items,
    canonical.clientMessageId,
    event.turnId,
  );
  const matchedClientMessageId = reconciled.matched
    ? reconciled.message.clientMessageId
    : undefined;
  return {
    tail: reconciledTail,
    head: flushedHead,
    changedTail: flushedTail !== tail || reconciledTail !== flushedTail,
    changedHead: flushedHead !== head,
    acknowledgedClientMessageIds: matchedClientMessageId ? [matchedClientMessageId] : [],
  };
}

/**
 * Apply a stream event using head/tail model.
 *
 * - Tail: committed history (rarely changes during streaming)
 * - Head: active streaming items (frequently updated)
 *
 * Both use the same reduceStreamUpdate function. The difference is:
 * - Streamable items (assistant_message, thought) go to head
 * - Non-streamable items flush head to tail first, then go to tail
 * - Turn completion events flush head to tail
 */
export function applyStreamEvent(params: {
  tail: StreamItem[];
  head: StreamItem[];
  event: AgentStreamEventPayload;
  timestamp: Date;
  source?: StreamUpdateSource;
  turnId?: string;
  timelineCursor?: TimelinePosition;
  unmatchedUserMessageInsert?: "tail" | "head";
}): ApplyStreamEventResult {
  const { tail, head, event, timestamp } = params;
  const canonicalUserResult = applyCanonicalUserMessageEvent({
    tail,
    head,
    event,
    timestamp,
    timelineCursor: params.timelineCursor,
    unmatchedInsert: params.unmatchedUserMessageInsert,
  });
  if (canonicalUserResult) return canonicalUserResult;
  const source = params.source ?? "live";
  let nextTail = tail;
  let nextHead = head;
  let changedTail = false;
  let changedHead = false;
  const flushHead = () => {
    if (nextHead.length === 0) {
      return;
    }
    const flushed = flushHeadToTail(nextTail, nextHead);
    if (flushed !== nextTail) {
      nextTail = flushed;
      changedTail = true;
    }
    nextHead = [];
    changedHead = true;
  };

  // Handle turn completion events - flush everything
  if (STREAM_COMPLETION_EVENTS.has(event.type)) {
    flushHead();
    const finalized = applyCompletionToTail(nextTail, event, timestamp, source);
    if (finalized !== nextTail) {
      nextTail = finalized;
      changedTail = true;
    }
    return { tail: nextTail, head: nextHead, changedTail, changedHead };
  }

  const incomingKind = getEventItemKind(event);

  // Check if we need to flush head before processing this event
  if (
    shouldFlushHead({
      head: nextHead,
      incomingKind,
      event,
    })
  ) {
    flushHead();
  }

  const resumeIndex = Math.max(
    getTailAssistantResumeIndex({ incomingKind, event, nextHead, tail: nextTail, source }),
    getTailThoughtResumeIndex({
      event,
      nextHead,
      tail: nextTail,
      source,
      timelineCursor: params.timelineCursor,
    }),
  );
  if (resumeIndex >= 0) {
    // Move any steers with the reply so the reply stays above them as it streams.
    nextHead = nextTail.slice(resumeIndex);
    nextTail = nextTail.slice(0, resumeIndex);
    changedTail = true;
    changedHead = true;
  }

  // For streamable kinds, apply to head
  if (incomingKind !== null && isStreamableKind(incomingKind)) {
    const reservedItemIds =
      incomingKind === "assistant_message" && getActiveAssistantHeadIndex(nextHead) < 0
        ? new Set(nextTail.map((item) => item.id))
        : undefined;
    const reduced = reduceStreamUpdate(nextHead, event, timestamp, {
      source,
      reservedItemIds,
      timelineCursor: params.timelineCursor,
    });
    if (reduced !== nextHead) {
      nextHead = reduced;
      changedHead = true;
    }
    return { tail: nextTail, head: nextHead, changedTail, changedHead };
  }

  // For non-streamable kinds or non-timeline events, apply to tail
  const reduced = reduceStreamUpdate(nextTail, event, timestamp, {
    source,
    timelineCursor: params.timelineCursor,
  });
  if (reduced !== nextTail) {
    nextTail = reduced;
    changedTail = true;
  }

  return { tail: nextTail, head: nextHead, changedTail, changedHead };
}

/**
 * Applies a row that streamed before the history page was read. Such rows stay in the head until
 * the page replaces them, so the head's last thought is the one still streaming: a reasoning chunk
 * continues it, and any other row finishes it.
 */
export function applyStreamEventBeforeHistory(params: {
  head: StreamItem[];
  event: AgentStreamEventPayload;
  timestamp: Date;
  timelineCursor?: TimelinePosition;
}): { head: StreamItem[]; changedHead: boolean } {
  const { head, event, timestamp, timelineCursor } = params;
  const last = head.at(-1);
  const isThinking = last?.kind === "thought" && last.status === "loading";
  const applied = applyStreamEvent({
    tail: isThinking ? head.slice(0, -1) : finalizeActiveThoughts(head),
    head: isThinking ? [last] : [],
    event,
    timestamp,
    source: "live",
    timelineCursor,
  });
  const active = applied.head[0];
  if (!isThinking && active?.kind === "thought" && timelineCursor) {
    applied.head = [{ ...active, streamedFromSeq: timelineCursor.seq }];
  }
  return {
    head: [...applied.tail, ...applied.head],
    changedHead: applied.changedTail || applied.changedHead,
  };
}

export interface PluginTimelineStreamItem {
  kind: "plugin";
  id: string;
  /**
   * The row a timeline transformer replaced; set only by projection. Turn folding, timing, and the
   * turn footer read the replaced row through it, so a transformed reply keeps its copy, fork,
   * duration, and stats.
   */
  source?: StreamItem;
  timelineCursor?: TimelinePosition;
  turnId?: string;
  timestamp: Date;
  pluginId: string;
  pluginItemId: string;
  itemKind: string;
  version: number;
  data: import("@jagentdesk/plugin").PluginTimelineData;
}
