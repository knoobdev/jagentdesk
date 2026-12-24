import { setTimeout as pause } from "node:timers/promises";
import { ForegroundPromptStart } from "./agent-run-state.js";
import { isStaleProviderSessionError } from "./stale-provider-session-error.js";
import { withTimeout } from "../../utils/promise-timeout.js";
import type { Logger } from "pino";

import {
  createAgentMessageDelivery,
  createMemoryAgentMessageQueueStore,
  prepareAgentMessage,
  type AgentMessageQueueStore,
  type AgentMessage,
  type AgentMessageDelivery,
  type AgentMessageDeliveryDependencies,
  type AgentMessageReceipt,
  type AgentPromptSource,
} from "./agent-messages/index.js";

import {
  getAgentStreamEventTurnId,
  type AgentPermissionRequest,
  type AgentPromptInput,
  type AgentRunOptions,
  type AgentStreamEvent,
} from "./agent-sdk-types.js";
import type { AgentManager, AgentManagerEvent, ManagedAgent } from "./agent-manager.js";
import type { AgentStorage } from "./agent-storage.js";
import { ensureAgentLoaded } from "./agent-loading.js";
import {
  areFinishNotificationsSuspended,
  awaitsRemoteDelegates,
  getFinishFollowLimitMs,
  getFinishSubscriptionStore,
  getFinishSubscriptionSignal,
  recheckFinishFollowers,
  registerFinishFollower,
  type PendingWork,
} from "./finish-subscriptions/index.js";
import { getParentAgentIdFromLabels } from "@jagentdesk/protocol/agent-labels";
import type { ActiveTurnBehavior, AgentAttachment } from "@jagentdesk/protocol/messages";
import type { DirectSendResult } from "./agent-messages/delivery.js";
import { runQueuedProviderSwitch } from "./provider-switch-turn.js";
import { createReportTracker } from "./finish-subscriptions/report-tracker.js";

export type AgentUnarchiveController = Pick<AgentManager, "notifyAgentState" | "unarchiveSnapshot">;

export type AgentRunController = Pick<
  AgentManager,
  | "getAgent"
  | "tryRunOutOfBand"
  | "hasInFlightRun"
  | "reloadStalePluginSession"
  | "replaceAgentRun"
  | "steerOrReplaceActiveTurn"
  | "streamAgent"
> & {
  reloadAgentSession(agentId: string): Promise<unknown>;
  ensureJAgentDeskTools?(agentId: string): Promise<void>;
};

export class AgentTurnBusyError extends Error {}

/** The turn a steer targeted ended or changed before the provider took the steer. */
export class AgentTurnChangedError extends Error {}

/** The provider took a queued prompt and then refused to start a turn with it. */
export class AgentTurnStartRejectedError extends Error {}

export interface StartAgentRunOptions {
  idleOnly?: boolean;
  admit?: () => boolean;
  replaceRunning?: boolean;
  activeTurnBehavior?: ActiveTurnBehavior;
  runOptions?: AgentRunOptions;
  /** Ask the provider to deny permissions blocking this steer. */
  clearPendingPermissions?: boolean;
}

export type PromptDispatchDisposition = "out_of_band" | "steered" | "turn_started";
export type PromptDispatchResult =
  | { disposition: "turn_started"; started: Promise<void> }
  | { disposition: Exclude<PromptDispatchDisposition, "turn_started"> };

async function steerOrReplaceActiveRun(
  agentManager: AgentRunController,
  agentId: string,
  prompt: AgentPromptInput,
  options: StartAgentRunOptions | undefined,
  promptStart: ForegroundPromptStart,
): Promise<
  | { disposition: "steered" }
  | {
      disposition: "turn_started";
      iterator: AsyncGenerator<import("./agent-sdk-types.js").AgentStreamEvent>;
    }
  | null
> {
  if (options?.activeTurnBehavior !== "steer") {
    return null;
  }
  const steerOptions =
    options.runOptions || options.clearPendingPermissions || options.replaceRunning === false
      ? {
          ...options.runOptions,
          ...(options.clearPendingPermissions ? { clearPendingPermissions: true } : {}),
          ...(options.replaceRunning === false ? { allowReplace: false } : {}),
        }
      : undefined;
  const result = await agentManager.steerOrReplaceActiveTurn(
    agentId,
    prompt,
    steerOptions,
    promptStart,
  );
  if (result.status === "steered") {
    return { disposition: "steered" };
  }
  if (result.status === "busy") {
    throw new AgentTurnBusyError(`Agent ${agentId} is running`);
  }
  if (result.status === "replaced") {
    return { disposition: "turn_started", iterator: result.iterator };
  }
  return null;
}

async function startOrReplaceRun(
  agentManager: AgentRunController,
  agentId: string,
  prompt: AgentPromptInput,
  options: StartAgentRunOptions | undefined,
  promptStart: ForegroundPromptStart,
): Promise<{
  iterator: AsyncGenerator<import("./agent-sdk-types.js").AgentStreamEvent>;
  replaced: boolean;
}> {
  const replaced = Boolean(options?.replaceRunning && agentManager.hasInFlightRun(agentId));
  if (options?.idleOnly && agentManager.hasInFlightRun(agentId)) throw new AgentTurnBusyError();
  const iterator = replaced
    ? await agentManager.replaceAgentRun(agentId, prompt, options?.runOptions, promptStart)
    : agentManager.streamAgent(agentId, prompt, options?.runOptions, promptStart);
  return { iterator, replaced };
}

async function drainAgentRunIterator(
  iterator: AsyncGenerator<import("./agent-sdk-types.js").AgentStreamEvent>,
): Promise<void> {
  for await (const _ of iterator) {
    // Events are broadcast via AgentManager subscribers.
  }
}

export async function startAgentRun(
  agentManager: AgentRunController,
  agentId: string,
  prompt: AgentPromptInput,
  logger: Logger,
  options?: StartAgentRunOptions,
): Promise<PromptDispatchResult> {
  const snapshot = agentManager.getAgent(agentId);
  logger.trace(
    {
      agentId,
      provider: snapshot?.provider,
      providerSessionId: snapshot?.persistence?.sessionId ?? undefined,
      turnId: snapshot?.activeForegroundTurnId ?? undefined,
      promptType: typeof prompt === "string" ? "string" : "structured",
      hasRunOptions: Boolean(options?.runOptions),
      replaceRunning: Boolean(options?.replaceRunning),
    },
    "agent.session.start_stream.request",
  );
  // Out-of-band commands (e.g. /goal pause) must run WITHOUT canceling an
  // in-flight turn — replaceAgentRun would interrupt the running turn. The
  // intercept lives at this layer so it covers every prompt entrypoint.
  if (
    await agentManager.tryRunOutOfBand(agentId, prompt, options?.runOptions, () => {
      if (options?.admit?.() === false) throw new Error("Queued agent message was withdrawn");
    })
  ) {
    return { disposition: "out_of_band" };
  }
  const promptStart = new ForegroundPromptStart(agentId, options?.admit);
  try {
    try {
      await agentManager.reloadStalePluginSession(agentId);
      await agentManager.ensureJAgentDeskTools?.(agentId);
      return await startAgentRunInner(agentManager, agentId, prompt, logger, options, promptStart);
    } catch (error) {
      if (!isStaleProviderSessionError(error)) throw error;
      logger.info(
        { agentId, err: error },
        "Provider session went stale; reopening from persistence",
      );
      // The live session belongs to a retired plugin runtime. Reload swaps in a
      // fresh session on the current runtime while preserving history and labels.
      await agentManager.reloadAgentSession(agentId);
      return await startAgentRunInner(agentManager, agentId, prompt, logger, options, promptStart);
    }
  } catch (error) {
    promptStart.end();
    throw error;
  }
}

async function startAgentRunInner(
  agentManager: AgentRunController,
  agentId: string,
  prompt: AgentPromptInput,
  logger: Logger,
  options: StartAgentRunOptions | undefined,
  promptStart: ForegroundPromptStart,
): Promise<PromptDispatchResult> {
  const snapshot = agentManager.getAgent(agentId);
  const steered = options?.idleOnly
    ? null
    : await steerOrReplaceActiveRun(agentManager, agentId, prompt, options, promptStart);
  if (steered?.disposition === "steered") {
    return steered;
  }
  const { iterator, replaced } = steered
    ? { iterator: steered.iterator, replaced: true }
    : await startOrReplaceRun(agentManager, agentId, prompt, options, promptStart);
  logger.trace(
    {
      agentId,
      provider: snapshot?.provider,
      providerSessionId: snapshot?.persistence?.sessionId ?? undefined,
      shouldReplace: replaced,
    },
    "agent.session.start_stream.iterator_returned",
  );
  void (async () => {
    try {
      try {
        await drainAgentRunIterator(iterator);
      } catch (error) {
        if (!isStaleProviderSessionError(error)) throw error;
        logger.info(
          { agentId, err: error },
          "Provider session went stale; reopening from persistence",
        );
        await agentManager.reloadAgentSession(agentId);
        const retry = await startOrReplaceRun(agentManager, agentId, prompt, options, promptStart);
        await drainAgentRunIterator(retry.iterator);
      }
      logger.trace(
        {
          agentId,
          provider: snapshot?.provider,
          providerSessionId: snapshot?.persistence?.sessionId ?? undefined,
        },
        "agent.session.iterator.drained",
      );
    } catch (error) {
      logger.trace(
        {
          agentId,
          provider: snapshot?.provider,
          providerSessionId: snapshot?.persistence?.sessionId ?? undefined,
          err: error,
        },
        "agent.session.iterator.error",
      );
      logger.error({ err: error, agentId }, "Agent stream failed");
    } finally {
      promptStart.end();
    }
  })();
  return { disposition: "turn_started", started: promptStart.started };
}

/**
 * Clear the archived flag from a stored agent record.
 * Shared across Session (app/WS), MCP, and CLI so every surface that acts on
 * an archived agent unarchives it the same way.
 */
export async function unarchiveAgentState(
  _agentStorage: AgentStorage,
  agentManager: AgentUnarchiveController,
  agentId: string,
  updates?: { workspaceId?: string; labels?: Record<string, string | null> },
): Promise<boolean> {
  const unarchived = await agentManager.unarchiveSnapshot(agentId, updates);
  if (!unarchived) return false;
  agentManager.notifyAgentState(agentId);
  return true;
}

// The legacy hidden envelope lives with the versioned agent-message envelope.
export {
  formatSystemNotificationPrompt,
  isSystemInjectedEnvelope,
} from "./agent-messages/index.js";

export interface SkillInvocationResolver {
  buildInvocationPrefix(
    skillIds: readonly string[],
    provider: string,
    cwd?: string | null,
  ): Promise<string>;
}

/** Put the skill invocation line in front of the user's text. */
export function prependInvocation(prompt: AgentPromptInput, line: string): AgentPromptInput {
  if (!line) return prompt;
  if (typeof prompt === "string") {
    return prompt.trim() ? `${line}\n\n${prompt}` : line;
  }
  const firstText = prompt.findIndex((block) => block.type === "text");
  if (firstText === -1) return [{ type: "text", text: line }, ...prompt];
  return prompt.map((block, index) =>
    index === firstText && block.type === "text"
      ? { ...block, text: block.text.trim() ? `${line}\n\n${block.text}` : line }
      : block,
  );
}

export async function withSkillInvocation(
  params: SendPromptToAgentParams,
): Promise<AgentPromptInput> {
  if (!params.skillIds?.length || !params.skillInvocation) return params.prompt;
  const agent = await ensureAgentLoaded(params.agentId, {
    agentManager: params.agentManager,
    agentStorage: params.agentStorage,
    logger: params.logger,
  });
  const provider = params.agentManager.getBaseProviderId(agent.provider);
  const line = await params.skillInvocation.buildInvocationPrefix(
    params.skillIds,
    provider,
    agent.cwd,
  );
  return prependInvocation(params.prompt, line);
}

export interface SendPromptToAgentParams {
  idleOnly?: boolean;
  admit?: () => boolean;
  beforeDispatch?: () => Promise<void>;
  agentManager: AgentManager;
  agentStorage: AgentStorage;
  agentId: string;
  /** Prompt to dispatch to the provider (may include image blocks or wrapped text). */
  prompt: AgentPromptInput;
  messageId?: string;
  /**
   * Sender of an agent-originated prompt (ADR-0029, ADR-0081). When set, the prompt ends
   * with a `<jagentdesk-message …/>` marker so the recipient and the app know who sent it;
   * the text itself stays first and unescaped.
   */
  source?: AgentPromptSource;
  activeTurnBehavior?: ActiveTurnBehavior;
  /** Override whether an active turn that cannot steer may be interrupted/replaced. */
  replaceRunning?: boolean;
  runOptions?: AgentRunOptions;
  /** Optional mode to set on the agent before the run starts. */
  sessionMode?: string;
  /**
   * Native skills attached to this turn (spec 22.7). The daemon prefixes the
   * provider's invocation (`/name`, `$name`, `/skill:name`, …) — so the app,
   * the CLI and `send_agent_prompt` all get the same behavior.
   */
  skillIds?: readonly string[];
  skillInvocation?: SkillInvocationResolver | null;
  /**
   * Default true. When false, archived agents are skipped instead of being
   * unarchived. Use false for system-injected prompts (chat mentions,
   * schedule fires, notify-on-finish).
   */
  unarchive?: boolean;
  /** See {@link StartAgentRunOptions.clearPendingPermissions}. */
  clearPendingPermissions?: boolean;
  /** Resumes a turn the daemon's restart cut off, so queued messages stay behind it. */
  resumesTurn?: boolean;
  /** Raw message text when the caller has it, used if queueing behind a boundary. */
  text?: string;
  /** Raw message attachments when the caller has them, used if queueing behind a boundary. */
  attachments?: readonly AgentAttachment[];
  /** Lazy attachment persistence invoked only when a direct prompt is queued behind a boundary. */
  resolveAttachments?: () => Promise<AgentAttachment[]>;
  /** The sender's identity for retries of `messageId` when queued behind a boundary. */
  fingerprint?: string;
  onDispatch?: (disposition: PromptDispatchDisposition) => void;
  logger: Logger;
}

export type SendDirectPromptResult = DirectSendResult<PromptDispatchResult>;

export interface StartCreatedAgentInitialPromptParams {
  agentManager: AgentManager;
  agentStorage?: AgentStorage;
  source?: AgentPromptSource;
  agentId: string;
  snapshot?: ManagedAgent;
  prompt: AgentPromptInput | null;
  runOptions?: AgentRunOptions;
  logger: Logger;
}

/**
 * Outer bound on a run reaching "started" after dispatch.
 * Leave time for preparation and Codex's 90-second turn/start request.
 * DaemonClient.sendAgentMessage waits longer so it can receive this error.
 */
const AGENT_RUN_START_TIMEOUT_MS = 120_000;

export async function waitForAgentRunStartWithTimeout(
  agentManager: AgentManager,
  agentId: string,
  started?: Promise<void>,
): Promise<void> {
  const provider = agentManager.getAgent(agentId)?.provider ?? "provider";
  const abort = new AbortController();
  try {
    await withTimeout(
      started ?? agentManager.waitForAgentRunStart(agentId, { signal: abort.signal }),
      AGENT_RUN_START_TIMEOUT_MS,
      `${provider} run did not start within ${AGENT_RUN_START_TIMEOUT_MS / 1000} seconds (phase: run start)`,
    );
  } finally {
    abort.abort();
  }
}

/**
 * The start wait for a queued prompt. A refused start means the prompt was not delivered; a
 * timed out one stays an abort, since the provider may still run it.
 */
export async function waitForQueuedRunStart(
  agentManager: AgentManager,
  agentId: string,
  started: Promise<void>,
): Promise<void> {
  try {
    await waitForAgentRunStartWithTimeout(agentManager, agentId, started);
  } catch (error) {
    if (!(error instanceof Error) || error.name === "AbortError") throw error;
    throw new AgentTurnStartRejectedError(error.message, { cause: error });
  }
}

async function resolvePromptSource(
  source: AgentPromptSource | undefined,
  manager: Pick<AgentManager, "getAgent">,
  storage: AgentStorage | undefined,
): Promise<AgentPromptSource | undefined> {
  if (!source || source.kind === "change-request-update" || source.kind === "external-message")
    return source;
  if (source.title) return source;
  const title = await resolveAgentTitle(source.agentId, manager, storage);
  return title ? { ...source, title } : source;
}

/** The title an agent is called by, live or stored. */
export async function resolveAgentTitle(
  agentId: string,
  manager: Pick<AgentManager, "getAgent">,
  storage: Pick<AgentStorage, "get"> | undefined,
): Promise<string | undefined> {
  const title =
    manager.getAgent(agentId)?.config?.title ??
    (storage ? (await storage.get(agentId))?.title : undefined);
  return title?.trim() || undefined;
}

interface AgentMessageDeliveryContext {
  agentManager: AgentManager;
  agentStorage: AgentStorage;
  logger: Logger;
}

type AgentMessageDeliveryTiming = Pick<
  AgentMessageDeliveryDependencies,
  "schedule" | "quietMs" | "maxWaitMs"
>;

/** What the daemon gives the queue so it survives restarts (Paseo #11424). Tests run without it. */
export interface DurableAgentMessageOptions {
  store: AgentMessageQueueStore;
  jagentdeskHome?: string;
  recipientStatus?: AgentMessageDeliveryDependencies["recipientStatus"];
  readHistory?: AgentMessageDeliveryDependencies["readHistory"];
  onDelivered?: AgentMessageDeliveryDependencies["onDelivered"];
  prepareUserPrompt?: AgentMessageDeliveryDependencies["prepareUserPrompt"];
  /** Read when a message with skills is dispatched; plugins start after the queue. */
  skillInvocation?: () => SkillInvocationResolver | null;
}

// One recipient-owned delivery queue per daemon (keyed by its AgentManager), so
// every sender — the app, MCP, CLI, ORC, bots, chat mentions, finish
// notifications — shares the same queue per recipient (ADR-0029 decision 3).
const agentMessageDeliveries = new WeakMap<AgentManager, AgentMessageDelivery>();
const agentMessageDeliveryTimings = new WeakMap<AgentManager, AgentMessageDeliveryTiming>();
const durableAgentMessageOptions = new WeakMap<AgentManager, DurableAgentMessageOptions>();
type AgentMessageEnqueuedListener = Parameters<AgentMessageDelivery["onEnqueued"]>[0];
const agentMessageEnqueuedListeners = new WeakMap<
  AgentManager,
  Set<AgentMessageEnqueuedListener>
>();

/**
 * Hears every message admitted to a recipient's queue. It does not create the delivery, so a
 * finish subscription restored early in startup cannot start the queue before its store is set.
 */
export function onAgentMessageEnqueued(
  agentManager: AgentManager,
  listener: AgentMessageEnqueuedListener,
): () => void {
  const listeners = agentMessageEnqueuedListeners.get(agentManager) ?? new Set();
  agentMessageEnqueuedListeners.set(agentManager, listeners);
  listeners.add(listener);
  return () => listeners.delete(listener);
}

let defaultAgentMessageDeliveryTiming: AgentMessageDeliveryTiming = {};

/**
 * Test-only: timing for deliveries created from now on (e.g. `{ quietMs: 0 }` so
 * notification-format tests do not wait two seconds per message).
 */
export function setDefaultAgentMessageDeliveryTimingForTests(
  timing: AgentMessageDeliveryTiming,
): void {
  defaultAgentMessageDeliveryTiming = timing;
}

/** Tests use this to run the quiet window on their own clock. */
export function configureAgentMessageDelivery(
  agentManager: AgentManager,
  timing: AgentMessageDeliveryTiming,
): void {
  agentMessageDeliveryTimings.set(agentManager, timing);
}

/** The daemon saves queues before anything prompts an agent. Call before the first delivery. */
export function configureDurableAgentMessages(
  agentManager: AgentManager,
  options: DurableAgentMessageOptions,
): void {
  if (agentMessageDeliveries.has(agentManager))
    throw new Error("Agent message delivery already started without its store");
  durableAgentMessageOptions.set(agentManager, options);
}

export function getAgentMessageDelivery(
  context: AgentMessageDeliveryContext,
): AgentMessageDelivery {
  const existing = agentMessageDeliveries.get(context.agentManager);
  if (existing) return existing;
  const durable = durableAgentMessageOptions.get(context.agentManager);
  const delivery = createAgentMessageDelivery({
    ...defaultAgentMessageDeliveryTiming,
    ...agentMessageDeliveryTimings.get(context.agentManager),
    store: durable?.store ?? createMemoryAgentMessageQueueStore(),
    jagentdeskHome: durable?.jagentdeskHome,
    recipientStatus: durable?.recipientStatus,
    readHistory: durable?.readHistory,
    onDelivered: durable?.onDelivered,
    prepareUserPrompt: durable?.prepareUserPrompt,
    isRunning: (agentId) => context.agentManager.hasInFlightRun(agentId),
    canSteer: (agentId) => context.agentManager.canSteer(agentId),
    hasPendingPermission: (agentId) => context.agentManager.hasPendingPermissions(agentId),
    onStop: (listener) => context.agentManager.onStop(listener),
    awaitStart: (agentId, started) =>
      waitForAgentRunStartWithTimeout(context.agentManager, agentId, started),
    tryRunOutOfBand: (request, onAccepted) =>
      context.agentManager.tryRunOutOfBand(
        request.recipientId,
        request.prompt,
        undefined,
        onAccepted,
      ),
    subscribe: (listener) =>
      context.agentManager.subscribe((event) => {
        if (event.type === "agent_state") listener(event.agent.id);
      }),
    resolveSource: async (source) =>
      (await resolvePromptSource(source, context.agentManager, context.agentStorage)) ?? source,
    withSkills: (agentId, skillIds, prompt) =>
      withSkillInvocation({
        agentManager: context.agentManager,
        agentStorage: context.agentStorage,
        agentId,
        prompt,
        skillIds,
        skillInvocation: durable?.skillInvocation?.() ?? null,
        logger: context.logger,
      }),
    dispatch: async (request) => {
      const send = {
        agentManager: context.agentManager,
        agentStorage: context.agentStorage,
        agentId: request.recipientId,
        prompt: request.prompt,
        messageId: request.messageIds[0],
        unarchive: request.unarchive,
        activeTurnBehavior: request.activeTurnBehavior,
        clearPendingPermissions: request.clearPendingPermissions,
        idleOnly: request.idleOnly,
        admit: request.admit,
        logger: context.logger,
      };
      const result = request.providerSwitch
        ? await runQueuedProviderSwitch({
            ...send,
            sessionMode: request.sessionMode,
            providerSwitch: request.providerSwitch,
          })
        : await sendPreparedPromptToAgent({
            ...send,
            replaceRunning: request.replaceRunning,
            sessionMode: request.sessionMode,
          });
      if (result.disposition === "turn_started") {
        await waitForQueuedRunStart(context.agentManager, request.recipientId, result.started);
      }
      return result.disposition;
    },
    onError: (error, request) =>
      context.logger.error(
        { err: error, agentId: request.recipientId, messageIds: request.messageIds },
        "Agent message delivery failed",
      ),
  });
  delivery.onEnqueued((message) => {
    for (const listener of agentMessageEnqueuedListeners.get(context.agentManager) ?? []) {
      listener(message);
    }
  });
  agentMessageDeliveries.set(context.agentManager, delivery);
  return delivery;
}

/** Admit a message for a recipient; resolves with a queued receipt once the message is saved. */
export function enqueueAgentMessage(
  context: AgentMessageDeliveryContext,
  message: AgentMessage,
): Promise<AgentMessageReceipt> {
  return getAgentMessageDelivery(context).enqueue(message);
}

/** Resolve once every agent message admitted for the recipient so far has been dispatched. */
export async function waitForAgentMessageDispatch(
  agentManager: AgentManager,
  recipientId: string,
  signal?: AbortSignal,
): Promise<void> {
  await agentMessageDeliveries.get(agentManager)?.waitForDispatch(recipientId, signal);
}

/** Shutdown: wait for the dispatches in flight. Queued messages stay saved for the next start. */
export async function closeAgentMessageDelivery(agentManager: AgentManager): Promise<void> {
  const delivery = agentMessageDeliveries.get(agentManager);
  if (!delivery) return;
  agentMessageDeliveries.delete(agentManager);
  await delivery.close();
}

/**
 * Full send-prompt orchestration: (optional unarchive) → load → (optional
 * mode change) → start run.
 *
 * Every surface that sends a prompt to an agent (Session/WS, MCP, CLI-through-MCP,
 * chat mentions, notify-on-finish) MUST go through this so behavior can never
 * drift between them.
 *
 * When `unarchive` is false and the agent is archived, the call is a silent
 * no-op (returns the out-of-band disposition) — the agent is not run.
 */
export async function sendPromptToAgent(
  params: SendPromptToAgentParams,
): Promise<SendDirectPromptResult> {
  return getAgentMessageDelivery(params).sendDirect(
    {
      recipientId: params.agentId,
      prompt: params.prompt,
      text: params.text,
      attachments: params.attachments,
      resolveAttachments: params.resolveAttachments,
      source: await resolvePromptSource(params.source, params.agentManager, params.agentStorage),
      messageId: params.messageId,
      sessionMode: params.sessionMode,
      activeTurnBehavior: params.activeTurnBehavior === "steer" ? "steer" : "interrupt",
      clearPendingPermissions: params.clearPendingPermissions,
      fingerprint: params.fingerprint,
      unarchive: params.unarchive,
      onDispatch: params.onDispatch,
      ...(params.skillIds?.length ? { skillIds: params.skillIds } : {}),
      resumesTurn: params.resumesTurn,
    },
    (joined) =>
      sendPreparedPromptToAgent({
        ...params,
        prompt: joined.prompt,
        messageId: joined.messageId,
        sessionMode: joined.sessionMode,
        unarchive: joined.unarchive,
      }),
  );
}

/**
 * Like {@link sendPromptToAgent}, but the prompt is already in its final form and
 * is not wrapped again. Hidden schedule envelopes go through here so they stay
 * hidden instead of being quoted as user text.
 */
export async function sendPreparedPromptToAgent(
  params: Omit<SendPromptToAgentParams, "source">,
): Promise<PromptDispatchResult> {
  return await dispatchPrompt(params, { prepared: true });
}

async function loadPromptRecipient(params: SendPromptToAgentParams): Promise<boolean> {
  const unarchive = params.unarchive ?? true;

  const record = await params.agentStorage.get(params.agentId);
  let archivedAtToRestore: string | null = null;
  if (record?.archivedAt) {
    if (!unarchive) {
      return false;
    }
    if (await unarchiveAgentState(params.agentStorage, params.agentManager, params.agentId)) {
      archivedAtToRestore = record.archivedAt;
    }
  }

  try {
    await ensureAgentLoaded(params.agentId, {
      agentManager: params.agentManager,
      agentStorage: params.agentStorage,
      logger: params.logger,
    });
  } catch (error) {
    // A send that could not load the agent leaves it where it was: still archived.
    // Concurrent sends share this load, so none of them holds a live session.
    if (archivedAtToRestore) {
      await params.agentManager.archiveSnapshot(params.agentId, archivedAtToRestore);
    }
    throw error;
  }

  return true;
}

async function dispatchPrompt(
  params: SendPromptToAgentParams,
  options: { prepared: boolean },
): Promise<PromptDispatchResult> {
  if (!(await loadPromptRecipient(params))) return { disposition: "out_of_band" };

  if (params.idleOnly && params.agentManager.hasInFlightRun(params.agentId))
    throw new AgentTurnBusyError();
  if (params.sessionMode) {
    await params.agentManager.setAgentMode(params.agentId, params.sessionMode);
  }

  await params.beforeDispatch?.();
  if (!params.idleOnly && params.admit?.() === false)
    throw new Error("Queued agent message was withdrawn");

  let prompt: AgentPromptInput;
  let messageId = params.messageId;
  if (options.prepared) {
    prompt = await withSkillInvocation(params);
  } else {
    const source = await resolvePromptSource(
      params.source,
      params.agentManager,
      params.agentStorage,
    );
    const delivery = prepareAgentMessage(params.prompt, source, params.messageId);
    messageId = delivery.messageId;
    // The skill invocation line must stay first for the provider, so it goes in
    // front of the envelope rather than inside it.
    prompt = await withSkillInvocation({ ...params, prompt: delivery.prompt });
  }

  const runOptions = messageId
    ? { ...params.runOptions, clientMessageId: messageId }
    : params.runOptions;

  return await startAgentRun(params.agentManager, params.agentId, prompt, params.logger, {
    replaceRunning: params.replaceRunning ?? !params.idleOnly,
    idleOnly: params.idleOnly,
    admit: params.admit,
    activeTurnBehavior: params.activeTurnBehavior,
    clearPendingPermissions: params.clearPendingPermissions,
    runOptions,
  });
}

export async function startCreatedAgentInitialPrompt(
  params: StartCreatedAgentInitialPromptParams,
): Promise<ManagedAgent> {
  const currentSnapshot = params.agentManager.getAgent(params.agentId) ?? params.snapshot ?? null;
  if (!currentSnapshot) {
    throw new Error(`Agent ${params.agentId} not found`);
  }

  if (params.prompt === null) {
    return currentSnapshot;
  }

  const delivery = prepareAgentMessage(
    params.prompt,
    await resolvePromptSource(params.source, params.agentManager, params.agentStorage),
    params.runOptions?.clientMessageId,
  );
  const dispatchResult = await startAgentRun(
    params.agentManager,
    params.agentId,
    delivery.prompt,
    params.logger,
    {
      runOptions: delivery.messageId
        ? { ...params.runOptions, clientMessageId: delivery.messageId }
        : params.runOptions,
    },
  );

  if (dispatchResult.disposition === "turn_started") {
    await waitForAgentRunStartWithTimeout(
      params.agentManager,
      params.agentId,
      dispatchResult.started,
    );
  }

  const refreshedSnapshot = params.agentManager.getAgent(params.agentId) ?? params.snapshot ?? null;
  if (!refreshedSnapshot) {
    throw new Error(`Agent ${params.agentId} not found`);
  }
  return refreshedSnapshot;
}

export interface SetupFinishNotificationParams {
  agentManager: AgentManager;
  agentStorage: AgentStorage;
  childAgentId: string;
  callerAgentId: string;
  requireParentOwnership?: boolean;
  waitForTurnStart?: boolean;
  /** Reattach durable local intent instead of creating a new subscription. */
  restoredSubscriptionId?: string;
  restoredSubscriptionIds?: readonly string[];
  /** The restored subscription was already following a child that ended a turn with work pending. */
  restoredFollowingSince?: string;
  logger: Logger;
}

type FinishNotificationReason =
  | "finished"
  | "errored"
  | "needs permission"
  | "was closed"
  | "was canceled";

const FINISH_NOTIFICATION_MESSAGE_LIMIT = 4000;

const finishNotificationEvents = {
  finished: "finished",
  errored: "errored",
  "needs permission": "permission-required",
  "was closed": "closed",
  // Use the existing failure event so older clients still parse agent-message metadata.
  "was canceled": "errored",
} as const;

const PENDING_WORK_DESCRIPTIONS: Record<PendingWork, string> = {
  turn: "a turn in progress",
  "background work": "background work that will wake it",
  "queued messages": "queued messages",
  "delegated agents": "agents it is waiting on",
};

/**
 * The child's own work that will start its next turn by itself (Paseo #10864). Queued finish
 * notices and turns started only by them are not pending work (Paseo #11969): two agents that
 * wait on each other would otherwise wake each other forever.
 */
function ownPendingWork(agentManager: AgentManager, agentId: string): PendingWork[] {
  const work: PendingWork[] = [];
  if (agentManager.hasPendingTurnWork(agentId)) work.push("turn");
  if (agentManager.hasPendingWakeup(agentId)) work.push("background work");
  if (
    agentMessageDeliveries.get(agentManager)?.hasPending(agentId, { includeNotifications: false })
  )
    work.push("queued messages");
  return work;
}

/**
 * Whether one of the agent's delegations can still bring it a notice. A delegate that has
 * settled is about to report; a delegate that only waits on agents in `chain` never will, so
 * agents that wait on each other settle together.
 */
function awaitsDelegates(agentManager: AgentManager, agentId: string, chain: Set<string>): boolean {
  // A remote delegate's work is known only to its host.
  if (awaitsRemoteDelegates(agentManager, agentId)) return true;
  const store = getFinishSubscriptionStore(agentManager);
  if (!store) return false;
  chain.add(agentId);
  return store.delegatesOf(agentId).some((delegate) => {
    if (chain.has(delegate)) return false;
    if (
      ownPendingWork(agentManager, delegate).length > 0 ||
      (store.delegatesOf(delegate).length === 0 && !awaitsRemoteDelegates(agentManager, delegate))
    )
      return true;
    return awaitsDelegates(agentManager, delegate, chain);
  });
}

/** Everything that will start the child's next turn by itself. */
function pendingWorkOf(agentManager: AgentManager, agentId: string): PendingWork[] {
  const work = ownPendingWork(agentManager, agentId);
  if (awaitsDelegates(agentManager, agentId, new Set())) work.push("delegated agents");
  return work;
}

interface FinishNotificationBodyInput {
  childAgentId: string;
  title: string;
  reason: FinishNotificationReason;
  lastAssistantMessage: string | null;
  permissionRequest?: AgentPermissionRequest;
  /** The turn ended with this work pending; the subscription stays. */
  pendingWork?: readonly PendingWork[];
  /** The follow limit ended the subscription while the child still had pending work. */
  followLimit?: true;
}

function formatFinishNotificationBody(params: FinishNotificationBodyInput): string {
  const statusLine = `Agent ${params.childAgentId} (${params.title}) ${params.reason}.`;
  const sections = [statusLine];
  // ADR-0081 (Paseo #11175): every turn end is a finished notice; pending work is a note in it.
  if (params.pendingWork?.length)
    sections.push(
      `It still has ${params.pendingWork.map((work) => PENDING_WORK_DESCRIPTIONS[work]).join(", ")}. You will be notified again when it settles, errors, or needs permission.`,
    );
  if (params.followLimit)
    sections.push(
      "JAgentDesk stopped following it while it still had pending work. Check the agent with `get_agent_status`.",
    );
  if (params.reason === "needs permission" && params.permissionRequest) {
    sections.push(
      "Respond with `respond_to_permission` using the `agentId` and `requestId` below.",
      `<permission-request>\n${JSON.stringify(
        {
          agentId: params.childAgentId,
          requestId: params.permissionRequest.id,
          request: params.permissionRequest,
        },
        null,
        2,
      )}\n</permission-request>`,
    );
  }
  let lastAssistantMessage = params.lastAssistantMessage?.trim();
  if (lastAssistantMessage) {
    if (lastAssistantMessage.length > FINISH_NOTIFICATION_MESSAGE_LIMIT) {
      const omitted = lastAssistantMessage.length - FINISH_NOTIFICATION_MESSAGE_LIMIT;
      lastAssistantMessage = `${lastAssistantMessage.slice(0, FINISH_NOTIFICATION_MESSAGE_LIMIT)}\n[truncated ${omitted} chars; use get_agent_activity for the full response]`;
    }
    sections.push(`<agent-response>\n${lastAssistantMessage}\n</agent-response>`);
  }
  return sections.join("\n\n");
}

interface NotifySafelyOptions {
  terminal?: boolean;
  permissionRequest?: AgentPermissionRequest;
  pendingWork?: readonly PendingWork[];
  followLimit?: true;
  /** Runs before the notice is admitted, in the notification order. */
  beforeNotify?: () => Promise<void>;
}

// A caller waits on a child through one armed notification. Arming again, such as a
// follow-up prompt while the child still runs, replaces the earlier one so the child's
// next finish reaches the caller once.
const armedFinishNotifications = new WeakMap<AgentManager, Map<string, () => void>>();

export function setupFinishNotification(
  params: SetupFinishNotificationParams,
): (() => void) & { ready: Promise<void> } {
  const {
    agentManager,
    agentStorage,
    childAgentId,
    callerAgentId,
    requireParentOwnership = false,
    waitForTurnStart = false,
    logger,
  } = params;
  let hasSeenRunning = false;
  let hasSeenTurn = false;
  let stopped = false;
  const notifiedPermissionRequestIds = new Set<string>();
  let unsubscribe: (() => void) | null = null;
  let notificationQueue = Promise.resolve();
  // Paseo #10864/#11175: set once the child ended a turn with work pending and the caller was told.
  let followingSince: string | null = params.restoredFollowingSince ?? null;
  let followLimitTimer: ReturnType<typeof setTimeout> | null = null;
  let unregisterFollower: (() => void) | null = null;
  // Paseo #11583: a child that already messaged its caller this turn, and started no tool work
  // after, gets no redundant `finished` notice when the turn ends.
  const reportTracker = createReportTracker({ remote: false });
  const unsubscribeReports = onAgentMessageEnqueued(agentManager, ({ recipientId, source }) => {
    if (
      recipientId === callerAgentId &&
      source?.kind === "agent-message" &&
      source.agentId === childAgentId &&
      !source.serverId
    )
      reportTracker.markReported();
  });

  const armedByManager = armedFinishNotifications.get(agentManager) ?? new Map();
  armedFinishNotifications.set(agentManager, armedByManager);
  const armedKey = JSON.stringify([childAgentId, callerAgentId]);
  armedByManager.get(armedKey)?.();
  armedByManager.set(armedKey, stop);

  // Durable record (ADR-0029 decision 4): written now, so a subscription armed
  // before the child's first prompt survives a restart; removed only once the
  // notification has been dispatched or the subscription is dropped on purpose.
  const store = getFinishSubscriptionStore(agentManager);
  let subscriptionId: Promise<string | null> = Promise.resolve(
    params.restoredSubscriptionId ?? null,
  );
  if (!params.restoredSubscriptionId && store)
    subscriptionId = store.add({ childAgentId, callerAgentId, requireParentOwnership });
  const registration = Object.assign(stop, { ready: subscriptionId.then(() => undefined) });
  void registration.ready.catch((error: unknown) => {
    logger.error({ err: error, childAgentId, callerAgentId }, "Failed to save finish subscription");
    stopObserving();
  });

  async function settle(): Promise<void> {
    const id = await subscriptionId;
    if (id && store) {
      for (const ownedId of params.restoredSubscriptionIds ?? [id]) await store.remove(ownedId);
    }
    // The caller may have nothing left to wait on now; its own followed watches decide again.
    recheckFinishFollowers(agentManager, callerAgentId);
  }

  function stopObserving(): void {
    if (stopped) return;
    stopped = true;
    unsubscribe?.();
    unsubscribeReports();
    unregisterFollower?.();
    if (followLimitTimer) clearTimeout(followLimitTimer);
    if (armedByManager.get(armedKey) === stop) {
      armedByManager.delete(armedKey);
    }
  }

  function stop(): void {
    if (stopped) return;
    stopObserving();
    void settle().catch((error: unknown) =>
      logger.warn(
        { err: error, childAgentId, callerAgentId },
        "Failed to remove finish subscription",
      ),
    );
  }

  async function notify(
    reason: FinishNotificationReason,
    options: Pick<NotifySafelyOptions, "permissionRequest" | "pendingWork" | "followLimit">,
  ): Promise<boolean> {
    if (areFinishNotificationsSuspended(agentManager)) return false;
    const callerRecord = await agentStorage.get(callerAgentId);
    if (callerRecord?.archivedAt) {
      return true;
    }

    const record = await agentStorage.get(childAgentId);
    if (requireParentOwnership && getParentAgentIdFromLabels(record?.labels) !== callerAgentId) {
      return true;
    }
    const title = record?.title ?? childAgentId;
    const lastAssistantMessage = await agentManager.getLastAssistantMessage(childAgentId);
    const report = formatFinishNotificationBody({
      childAgentId,
      title,
      reason,
      lastAssistantMessage,
      ...options,
    });
    // ADR-0073 §2: a due progress reminder rides on this notice; it starts no turn of its own.
    const nudge = agentManager.takeProgressNudge(callerAgentId);
    const body = nudge ? `${report}\n\n${nudge}` : report;

    // The report and its completion share the recipient's ordered queue.
    const receipt = await enqueueAgentMessage(
      { agentManager, agentStorage, logger },
      {
        recipientId: callerAgentId,
        text: body,
        source: {
          kind: "agent-notification",
          agentId: childAgentId,
          ...(record?.title ? { title: record.title } : {}),
          event: finishNotificationEvents[reason],
        },
        // A finish report steers when the provider supports it and queues until turn end otherwise.
        activeTurnBehavior: "steer",
        unarchive: false,
      },
    );
    await receipt.dispatched;
    return true;
  }

  async function notifyUntilAcknowledged(
    reason: FinishNotificationReason,
    terminal: boolean,
    options: NotifySafelyOptions,
  ): Promise<void> {
    let delivered = false;
    let prepared = false;
    let warned = false;
    let retries = 0;
    while (!areFinishNotificationsSuspended(agentManager)) {
      try {
        if (!prepared) await options.beforeNotify?.();
        prepared = true;
        if (!delivered) delivered = await notify(reason, options);
        if (terminal && delivered) await settle();
        return;
      } catch (error) {
        if (!warned) {
          logger.error(
            { err: error, childAgentId, callerAgentId, reason },
            "Failed to notify caller agent",
          );
          warned = true;
        }
        // Paseo #7683: retry the captured outcome; a storage failure after admission retries
        // only removal, so an accepted notification is never sent a second time.
        const signal = getFinishSubscriptionSignal(agentManager);
        if (!store || !signal) return;
        try {
          await pause(Math.min(1000 * 2 ** Math.min(retries++, 3), 5000), undefined, {
            signal,
            ref: false,
          });
        } catch (pauseError) {
          if (!signal.aborted) throw pauseError;
          return;
        }
      }
    }
  }

  function notifySafely(reason: FinishNotificationReason, options: NotifySafelyOptions = {}): void {
    if (stopped) return;
    const terminal = options.terminal ?? true;
    if (terminal) stopObserving();
    notificationQueue = notificationQueue.then(() =>
      notifyUntilAcknowledged(reason, terminal, options),
    );
    void notificationQueue.catch((error: unknown) =>
      logger.error({ err: error, childAgentId, callerAgentId }, "Finish notification retry failed"),
    );
  }

  function armFollowLimit(since: string): void {
    if (followLimitTimer || stopped) return;
    const remainingMs = Math.max(
      0,
      Date.parse(since) + getFinishFollowLimitMs(agentManager) - Date.now(),
    );
    followLimitTimer = setTimeout(() => {
      followLimitTimer = null;
      notifySafely("finished", { followLimit: true });
    }, remainingMs);
    followLimitTimer.unref?.();
  }

  function follow(since: string): void {
    followingSince = since;
    unregisterFollower ??= registerFinishFollower(agentManager, childAgentId, recheck);
    armFollowLimit(since);
  }

  /**
   * Separates "the turn ended" from "the child has stopped" (Paseo #10864, #11175). Each turn end
   * reports `finished` at once. When work that will start the child's next turn is still pending,
   * the notice names it and the watch follows the child: later turn ends report again, and the
   * child settling with nothing pending, even without another turn, sends the final `finished`.
   * `workChanged` is a recheck without a turn end: it reports only that final settle.
   */
  function settleTurnEnd(workChanged = false, notificationOnly = false): void {
    if (stopped) return;
    // A turn can end while the message that started it is still being dispatched. Like the
    // observed outcome in Paseo, the turn end is judged once the child's admitted messages
    // have been dispatched; a message that starts another turn makes this one silent.
    const delivery = agentMessageDeliveries.get(agentManager);
    if (delivery?.hasPending(childAgentId)) {
      void (async () => {
        try {
          await delivery.waitForDispatch(childAgentId, getFinishSubscriptionSignal(agentManager));
        } catch {
          return;
        }
        const agent = agentManager.getAgent(childAgentId);
        if (agent?.lifecycle === "idle" && agent.pendingPermissions.size === 0)
          decideTurnEnd(workChanged, notificationOnly);
      })();
      return;
    }
    decideTurnEnd(workChanged, notificationOnly);
  }

  /** `notificationOnly`: the ended turn was started only by finish notices (Paseo #11969). */
  function decideTurnEnd(workChanged: boolean, notificationOnly: boolean): void {
    if (stopped) return;
    // Before the prompt's turn ends, a work change says nothing about its outcome.
    if (workChanged && !followingSince) return;
    const work = pendingWorkOf(agentManager, childAgentId);
    // The child's own message already carried its reply: end, or keep following, silently.
    if (reportTracker.isReported()) {
      if (!work.length) {
        stop();
        return;
      }
      if (!followingSince) follow(new Date().toISOString());
      return;
    }
    if (!work.length) {
      notifySafely("finished");
      return;
    }
    // Work that changed but is still pending brings no new reply, and neither does a turn that
    // finish notices alone started while the caller already follows the child (Paseo #11969).
    if (workChanged || (followingSince && notificationOnly)) return;
    let beforeNotify: (() => Promise<void>) | undefined;
    if (!followingSince) {
      const since = new Date().toISOString();
      follow(since);
      // A restart keeps following instead of waiting for another turn end.
      beforeNotify = async () => {
        const id = await subscriptionId;
        if (id && store) await store.markFollowing(params.restoredSubscriptionIds ?? [id], since);
      };
    }
    notifySafely("finished", { terminal: false, pendingWork: work, beforeNotify });
  }

  /** Decides a followed idle child's state again without an event from it. */
  function recheck(): void {
    // A turn in flight, including one still starting, decides at its own end (Paseo #11969).
    if (stopped || !followingSince || agentManager.hasInFlightRun(childAgentId)) return;
    const agent = agentManager.getAgent(childAgentId);
    if (agent?.lifecycle !== "idle" || agent.pendingPermissions.size > 0) return;
    settleTurnEnd(true);
  }

  function observeState(agent: ManagedAgent): void {
    for (const requestId of notifiedPermissionRequestIds) {
      if (!agent.pendingPermissions.has(requestId)) {
        notifiedPermissionRequestIds.delete(requestId);
      }
    }
    if (agent.lifecycle === "running") {
      if (waitForTurnStart && !hasSeenTurn) return;
      hasSeenTurn = true;
      if (agent.pendingPermissions.size === 0) {
        hasSeenRunning = true;
      }
      return;
    }
    // Prior terminal state is not this task's outcome. A failure before turn start
    // is reported by the dispatch acknowledgement instead of a finish callback.
    if (agent.lifecycle === "error" && hasSeenTurn) {
      notifySafely("errored");
      return;
    }
    // Idle is published before the terminal stream event for both completion
    // and cancellation. Let that event identify the outcome instead.
    if (agent.lifecycle === "closed") {
      notifySafely("was closed");
      return;
    }
    return;
  }

  /** The child's turn that just ended was started only by finish notices (Paseo #11969). */
  function startedByNoticesOnly(event: AgentStreamEvent): boolean {
    const turnId = getAgentStreamEventTurnId(event);
    return turnId !== undefined && agentManager.wasTurnNotificationOnly(childAgentId, turnId);
  }

  /** The child's turns and tool calls decide whether its report to the caller still stands. */
  function trackReportActivity(managerEvent: AgentManagerEvent): void {
    if (managerEvent.type !== "agent_stream" || managerEvent.agentId !== childAgentId) return;
    const event: AgentStreamEvent = managerEvent.event;
    if (event.type === "turn_started") {
      reportTracker.onActivity({ type: "turn_started" });
      return;
    }
    if (event.type !== "timeline" || !("item" in event) || event.item.type !== "tool_call") return;
    const { callId, name, status } = event.item;
    reportTracker.onActivity({ type: "tool_call", callId, name, status });
  }

  unsubscribe = agentManager.subscribe(
    (event) => {
      if (stopped) {
        return;
      }

      if (event.type === "agent_state") {
        observeState(event.agent);
        return;
      }

      if (event.type === "background_work") {
        // An idle child's work can settle without another turn.
        recheck();
        return;
      }

      if (event.type !== "agent_stream" && event.type !== "provider_subagent") {
        return;
      }

      trackReportActivity(event);
      if (event.event.type === "turn_started") {
        hasSeenTurn = true;
        hasSeenRunning = true;
        return;
      }

      if (event.event.type === "turn_completed" || event.event.type === "turn_canceled") {
        // Replacing a turn keeps the child running through the displaced turn's
        // cancellation. The task settles only when the child becomes idle.
        if (agentManager.getAgent(childAgentId)?.lifecycle !== "idle") return;
        if (event.event.type === "turn_completed" && hasSeenRunning) {
          reportTracker.onActivity({ type: "turn_completed" });
          settleTurnEnd(false, startedByNoticesOnly(event.event));
        } else if (event.event.type === "turn_canceled" && hasSeenTurn) {
          notifySafely("was canceled");
        }
        return;
      }

      if (event.event.type === "permission_requested") {
        // A permission pause is an intermediate checkpoint. Forget the run
        // observed before it so an idle state during follow-up startup cannot
        // masquerade as the final completion.
        hasSeenRunning = false;
        if (!notifiedPermissionRequestIds.has(event.event.request.id)) {
          notifiedPermissionRequestIds.add(event.event.request.id);
          notifySafely("needs permission", {
            terminal: false,
            permissionRequest: event.event.request,
          });
        }
        return;
      }

      if (event.event.type === "permission_resolved") {
        notifiedPermissionRequestIds.delete(event.event.requestId);
        const childAgent = agentManager.getAgent(childAgentId);
        if (childAgent?.pendingPermissions.size === 0) {
          hasSeenRunning = childAgent.lifecycle === "running";
        }
      }
    },
    { agentId: childAgentId, replayState: false },
  );

  // Check if the child is already running (catches the case where
  // the lifecycle flipped before our subscribe call was processed).
  // Do NOT treat an immediate "idle" as "finished" — the agent may
  // not have started yet (streamAgent sets a pending run before
  // transitioning to "running").
  const childSnapshot = agentManager.getAgent(childAgentId);
  if (!childSnapshot || childSnapshot.lifecycle === "closed") {
    if (params.restoredSubscriptionId) notifySafely("was closed");
    else stop();
    return registration;
  }
  if (followingSince) follow(followingSince);
  if (params.restoredSubscriptionId && !agentManager.hasInFlightRun(childAgentId)) {
    if (childSnapshot.lifecycle === "error") notifySafely("errored");
    // A restored watch that was already following reported that turn end before the restart.
    else settleTurnEnd(Boolean(followingSince));
    return registration;
  }
  if (childSnapshot.lifecycle === "running" && !waitForTurnStart) {
    hasSeenTurn = true;
    hasSeenRunning = true;
  }
  return registration;
}
