import { type Logger } from "pino";
import { type AgentProvider } from "./agent-sdk-types.js";
import { type AgentManager, type ManagedAgent } from "./agent-manager.js";
import { type AgentStorage, type StoredAgentRecord } from "./agent-storage.js";
import {
  buildConfigOverrides,
  extractAttention,
  extractTimestamps,
  isStoredAgentProviderAvailable,
  toAgentPersistenceHandle,
} from "../persistence-hooks.js";

export class AgentNotFoundError extends Error {
  constructor(agentId: string) {
    super(`Agent not found: ${agentId}`);
    this.name = "AgentNotFoundError";
  }
}

interface PendingAgentInitialization {
  promise: Promise<ManagedAgent>;
  options: { broadcastTimeline: boolean };
}

const pendingAgentInitializations = new Map<string, PendingAgentInitialization>();

export type AgentLoaderManager = Pick<
  AgentManager,
  | "createAgentFromRecord"
  | "getAgent"
  | "getRegisteredProviderIds"
  | "hydrateTimelineFromProvider"
  | "resumeAgentFromPersistence"
> &
  Partial<Pick<AgentManager, "waitForAgentClose">>;

export interface EnsureAgentLoadedDeps {
  agentManager: AgentLoaderManager;
  agentStorage: AgentStorage;
  validProviders?: Iterable<AgentProvider>;
  broadcastTimeline?: boolean;
  purpose?: "history" | "interactive";
  /** Keep the resumed session's history replay for a Reload agent read (Paseo #11410). */
  keepHistoryReplay?: boolean;
  logger: Logger;
}

/**
 * The agent's history to read: from its runtime, or stored when the provider session could not be
 * opened in time. `providerError` is why the session failed to open, null while it is still
 * opening; the read succeeds either way.
 */
export type AgentHistorySource =
  | { kind: "live"; agent: ManagedAgent }
  | { kind: "stored"; record: StoredAgentRecord; providerError: string | null };

export interface LoadAgentHistoryDeps extends EnsureAgentLoadedDeps {
  agentManager: AgentLoaderManager & Pick<AgentManager, "hasStoredHistory">;
  /** How long a read waits for the provider session before it answers from the stored history. */
  resumeDeadlineMs?: number;
}

/** A resume still running when the read answers keeps going and loads the agent when it ends. */
export const HISTORY_RESUME_DEADLINE_MS = 5_000;

/**
 * Resolves an agent for reading its history (Paseo #11410's `loadAgentHistory`). A loaded agent
 * is read live. Otherwise the provider session is resumed, as opening a chat always did. When the
 * daemon already holds the history, a resume that fails (an OpenCode server that 404s a child
 * session, a provider that is down) or outlasts the deadline does not fail the read: it answers
 * from the stored history. Without a stored history the resume is what imports it, so its error
 * is the read's.
 */
export async function loadAgentHistory(
  agentId: string,
  deps: LoadAgentHistoryDeps,
): Promise<AgentHistorySource> {
  const live = deps.agentManager.getAgent(agentId);
  if (live) return { kind: "live", agent: live };
  if (!deps.agentManager.hasStoredHistory(agentId)) {
    return { kind: "live", agent: await ensureAgentLoaded(agentId, deps) };
  }
  const loading = ensureAgentLoaded(agentId, deps);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<"slow">((resolve) => {
    timer = setTimeout(() => resolve("slow"), deps.resumeDeadlineMs ?? HISTORY_RESUME_DEADLINE_MS);
    timer.unref?.();
  });
  let providerError: string | null;
  try {
    const outcome = await Promise.race([loading, deadline]);
    if (outcome !== "slow") return { kind: "live", agent: outcome };
    providerError = null;
    loading.catch((error: unknown) => {
      deps.logger.warn({ err: error, agentId }, "Agent resume failed after its history was read");
    });
  } catch (error) {
    deps.logger.warn({ err: error, agentId }, "Agent resume failed; reading its stored history");
    providerError = error instanceof Error ? error.message : String(error);
  } finally {
    clearTimeout(timer);
  }
  const record = await deps.agentStorage.get(agentId);
  if (!record) throw new AgentNotFoundError(agentId);
  return { kind: "stored", record, providerError };
}

export async function ensureUnarchivedAgentLoaded(
  agentId: string,
  deps: EnsureAgentLoadedDeps & {
    agentManager: AgentLoaderManager & Pick<AgentManager, "closeAgent">;
  },
): Promise<ManagedAgent> {
  const record = await deps.agentStorage.get(agentId);
  if (record?.archivedAt) {
    throw new Error(`Agent is archived: ${agentId}`);
  }

  const agent = await ensureAgentLoaded(agentId, deps);
  const latestRecord = await deps.agentStorage.get(agentId);
  if (latestRecord?.archivedAt) {
    await deps.agentManager.closeAgent(agentId).catch((error: unknown) => {
      deps.logger.warn({ err: error, agentId }, "Failed to close concurrently archived agent");
    });
    throw new Error(`Agent is archived: ${agentId}`);
  }

  return agent;
}

export async function ensureAgentLoaded(
  agentId: string,
  deps: EnsureAgentLoadedDeps,
): Promise<ManagedAgent> {
  await deps.agentManager.waitForAgentClose?.(agentId);

  const inflight = pendingAgentInitializations.get(agentId);
  if (inflight) {
    inflight.options.broadcastTimeline ||= deps.broadcastTimeline === true;
    return inflight.promise;
  }

  const existing = deps.agentManager.getAgent(agentId);
  if (existing) {
    return existing;
  }

  // A close may have started after the first barrier observed no in-flight
  // work. Once the live lookup is empty, this second barrier closes that gap
  // before storage-backed resume begins.
  await deps.agentManager.waitForAgentClose?.(agentId);

  const laterInflight = pendingAgentInitializations.get(agentId);
  if (laterInflight) {
    laterInflight.options.broadcastTimeline ||= deps.broadcastTimeline === true;
    return laterInflight.promise;
  }

  const pendingOptions = {
    broadcastTimeline: deps.broadcastTimeline === true,
  };
  const initPromise = (async () => {
    const record = await deps.agentStorage.get(agentId);
    if (!record) {
      throw new AgentNotFoundError(agentId);
    }

    const validProviders = deps.validProviders ?? deps.agentManager.getRegisteredProviderIds();
    if (!isStoredAgentProviderAvailable(record, validProviders)) {
      throw new Error(`Agent ${agentId} references unavailable provider '${record.provider}'`);
    }

    const handle = toAgentPersistenceHandle(validProviders, record.persistence);

    let snapshot: ManagedAgent;
    if (handle) {
      snapshot = await deps.agentManager.resumeAgentFromPersistence(
        handle,
        buildConfigOverrides(record),
        agentId,
        {
          ...extractTimestamps(record),
          attention: extractAttention(record),
          approveProjectResources: !record.archivedAt,
          ...(deps.keepHistoryReplay ? { keepHistoryReplay: true } : {}),
        },
        deps.purpose ? { purpose: deps.purpose } : undefined,
      );
      deps.logger.info({ agentId, provider: record.provider }, "Agent resumed from persistence");
    } else {
      // No provider handle to resume: this starts the agent's first session rather than
      // bringing one back, so it stamps activity and carries no stored attention. Records
      // without a handle never got far enough to accumulate either. The manager rereads the
      // record inside the agent's lane, so a write that lands after this read is not lost.
      snapshot = await deps.agentManager.createAgentFromRecord(agentId);
      deps.logger.info({ agentId, provider: record.provider }, "Agent created from stored config");
    }

    await deps.agentManager.hydrateTimelineFromProvider(agentId, {
      broadcast: () => pendingOptions.broadcastTimeline,
    });
    return deps.agentManager.getAgent(agentId) ?? snapshot;
  })();

  const pending: PendingAgentInitialization = { promise: initPromise, options: pendingOptions };
  pendingAgentInitializations.set(agentId, pending);

  try {
    return await initPromise;
  } finally {
    const current = pendingAgentInitializations.get(agentId);
    if (current === pending) {
      pendingAgentInitializations.delete(agentId);
    }
  }
}
