import { setTimeout as pause } from "node:timers/promises";
import type { Logger } from "pino";
import type { HostDirectory, RemoteAgentCall } from "@jagentdesk/protocol/hosts";
import { HostObservationError, type HostObservation } from "../host-operations/index.js";
import { abortable, createTurnTracker, type TurnOutcome } from "./internal/turn.js";
export { createJsonRemoteAgentCallStore } from "./internal/json-store.js";

/**
 * Agents on other hosts that an agent of this daemon called (spec 39.4, ADR-0095 §2). The daemon
 * keeps one entry per (caller, host, target), observes the target until the call's turn ends,
 * and publishes the caller's list through `hosts.calls.list` / `hosts.calls.changed`.
 */
export interface RemoteAgentCallRecord extends RemoteAgentCall {
  callerAgentId: string;
}
export interface RemoteAgentCallStore {
  load(): Promise<RemoteAgentCallRecord[]>;
  save(records: RemoteAgentCallRecord[]): Promise<void>;
}
export interface RemoteAgentCallScope {
  use<T>(
    serverId: string,
    action: (host: HostObservation) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T>;
}
interface Dependencies {
  store: RemoteAgentCallStore;
  /** Routed observation of the destination; shared with finish subscriptions. */
  scope: RemoteAgentCallScope;
  directory(): Promise<HostDirectory>;
  /** Fires when a registration or its link status changes. */
  onHostsChanged(listener: () => void): () => void;
  /** The caller exists on this daemon, archived or not. */
  callerExists(agentId: string): Promise<boolean>;
  logger: Logger;
  retryDelayMs?: number;
  /** How long the event stream must stay quiet after a turn ends before its outcome is read. */
  settleQuietMs?: number;
  /**
   * How long a failed turn waits before the host is asked once more. A host that is stopping ends
   * its agents' turns first and drops the link a little later; that turn is not failed.
   */
  confirmFailureMs?: number;
  now?: () => number;
}
export interface RemoteCallInput {
  callerAgentId: string;
  serverId: string;
  agentId: string;
  kind: RemoteAgentCall["kind"];
  title: string | null;
}
export interface RemoteCallRegistration {
  /** The call reached the destination, or may have. The entry is shown and observed. */
  accept(): void;
  /** The call definitely did not reach the destination. The previous entry stays as it was. */
  reject(): Promise<void>;
}
export interface RemoteAgentCalls {
  start(): Promise<void>;
  /** Records the call before it is sent. */
  begin(input: RemoteCallInput): Promise<RemoteCallRegistration>;
  /** `null` when the caller does not exist on this daemon. */
  list(callerAgentId: string): Promise<RemoteAgentCall[] | null>;
  observe(callerAgentId: string, listener: (calls: RemoteAgentCall[]) => void): () => void;
  removeCaller(callerAgentId: string): Promise<void>;
  close(): Promise<void>;
}

export const MAX_REMOTE_CALLS_PER_CALLER = 64;
/** Observation failures (not counting a link that is still connecting) before the host counts as gone. */
const FAILED_OBSERVATIONS = 3;
type Status = RemoteAgentCall["status"];
type Outcome = TurnOutcome;
const UNRESOLVED = new Set<Status>(["running", "needs_permission", "idle"]);
const OBSERVED = new Set<Status>(["running", "needs_permission", "host_unavailable"]);

interface Watch {
  controller: AbortController;
  task: Promise<void>;
}
interface Slot {
  record: RemoteAgentCallRecord;
  watch?: Watch;
}
interface Entry {
  key: string;
  /** What the caller's list shows. */
  current?: Slot;
  /** A call being sent; it replaces `current` once accepted. */
  pending?: Slot;
}
function keyOf(input: { callerAgentId: string; serverId: string; agentId: string }): string {
  return JSON.stringify([input.callerAgentId, input.serverId, input.agentId]);
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}

export function createRemoteAgentCalls(deps: Dependencies): RemoteAgentCalls {
  const now = deps.now ?? Date.now;
  const quietMs = deps.settleQuietMs ?? 300;
  const confirmMs = deps.confirmFailureMs ?? 5000;
  const entries = new Map<string, Entry>();
  const listeners = new Map<string, Set<(calls: RemoteAgentCall[]) => void>>();
  const hostChangeWaiters = new Set<() => void>();
  const tasks = new Set<Promise<void>>();
  let closed = false;
  let writes = Promise.resolve();
  let publishing = Promise.resolve();
  let started: Promise<void> | undefined;
  let stopHosts = () => {};

  function persist(): Promise<void> {
    const records = [...entries.values()].flatMap((entry) => {
      const slot = entry.pending ?? entry.current;
      return slot ? [{ ...slot.record }] : [];
    });
    const write = writes.then(() => deps.store.save(records));
    writes = write.catch((error) =>
      deps.logger.error({ err: error }, "Failed to save remote agent calls"),
    );
    return write;
  }
  async function visible(callerAgentId: string): Promise<RemoteAgentCall[]> {
    const directory = await deps.directory().catch(() => null);
    return [...entries.values()]
      .flatMap((entry) =>
        entry.current?.record.callerAgentId === callerAgentId ? [entry.current.record] : [],
      )
      .sort((a, b) => a.calledAt_ms - b.calledAt_ms)
      .map((record): RemoteAgentCall => {
        const row = directory?.hosts.find((host) => host.serverId === record.serverId);
        return {
          serverId: record.serverId,
          hostLabel: row ? (row.label ?? null) : record.hostLabel,
          agentId: record.agentId,
          title: record.title,
          kind: record.kind,
          status: record.status,
          calledAt_ms: record.calledAt_ms,
          updatedAt_ms: record.updatedAt_ms,
        };
      });
  }
  function publish(callerAgentId: string): void {
    if (!listeners.get(callerAgentId)?.size) return;
    publishing = publishing
      .then(async () => {
        const calls = await visible(callerAgentId);
        for (const listener of listeners.get(callerAgentId) ?? []) listener(calls);
        return undefined;
      })
      .catch((error) => deps.logger.warn({ err: error }, "Failed to publish remote agent calls"));
  }
  function update(entry: Entry, slot: Slot, patch: Partial<RemoteAgentCallRecord>): void {
    const changed = Object.entries(patch).some(
      ([field, value]) => slot.record[field as keyof RemoteAgentCallRecord] !== value,
    );
    if (!changed || entries.get(entry.key) !== entry) return;
    if (entry.current !== slot && entry.pending !== slot) return;
    Object.assign(slot.record, patch, { updatedAt_ms: now() });
    void persist().catch(() => undefined);
    if (entry.current === slot) publish(slot.record.callerAgentId);
  }
  function stopWatch(slot: Slot | undefined): void {
    slot?.watch?.controller.abort();
    if (slot) slot.watch = undefined;
  }
  function hostChanged(): Promise<void> {
    const { promise, resolve } = deferred<void>();
    hostChangeWaiters.add(resolve);
    return promise;
  }
  async function delay(signal: AbortSignal, attempt: number): Promise<void> {
    try {
      await pause(
        Math.min((deps.retryDelayMs ?? 1000) * 2 ** Math.min(attempt, 3), 5000),
        undefined,
        { signal },
      );
    } catch (error) {
      if (!signal.aborted) throw error;
    }
  }

  /** The link is gone: entries without a result say so, results stay (spec 39.4). */
  function hostUnavailable(serverId: string): void {
    for (const entry of entries.values())
      for (const slot of [entry.current, entry.pending]) {
        if (!slot || slot.record.serverId !== serverId) continue;
        if (!UNRESOLVED.has(slot.record.status)) continue;
        stopWatch(slot);
        update(entry, slot, { status: "host_unavailable" });
      }
  }
  /** Observes one target until the call's turn ends. */
  async function observeTurn(
    entry: Entry,
    slot: Slot,
    decision: Promise<boolean>,
    signal: AbortSignal,
  ): Promise<Outcome | "rejected"> {
    const { serverId, agentId } = slot.record;
    const turn = createTurnTracker({
      now,
      quietMs,
      updates: {
        title: (title) => update(entry, slot, { title }),
        status: (status) => update(entry, slot, { status }),
      },
    });
    return deps.scope.use(
      serverId,
      async (host) => {
        const ask = () =>
          abortable(Promise.race([host.wait(agentId, signal), turn.failure]), signal);
        const release = await host.observe(
          agentId,
          (snapshot, event) => turn.handle(snapshot, event),
          signal,
          (error) => turn.fail(error),
        );
        try {
          if (!(await abortable(decision, signal))) return "rejected";
          turn.decide();
          let result = await ask();
          while (result.status === "timeout" || result.status === "permission") {
            if (result.status === "permission") {
              update(entry, slot, { status: "needs_permission" });
              // Asking again before the stream moves on would answer the same request.
              await turn.nextEvent(signal);
            }
            result = await ask();
          }
          const outcome = await turn.settle(result, signal);
          if (outcome === "failed") {
            // Stopping B mid-turn is "Host unavailable", not "Failed" (A39.10): its restart
            // resumes the turn. A host that still answers after the window really failed it.
            await abortable(Promise.race([pause(confirmMs), turn.failure]), signal);
            await ask();
          }
          return outcome;
        } finally {
          await release();
        }
      },
      signal,
    );
  }
  async function run(
    entry: Entry,
    slot: Slot,
    decision: Promise<boolean>,
    signal: AbortSignal,
  ): Promise<void> {
    const { serverId } = slot.record;
    let failures = 0;
    let retries = 0;
    let warned = false;
    while (!signal.aborted) {
      try {
        const outcome = await observeTurn(entry, slot, decision, signal);
        if (outcome === "rejected" || signal.aborted) return;
        slot.watch = undefined;
        update(entry, slot, { status: outcome });
        return;
      } catch (error) {
        if (signal.aborted) return;
        if (!(error instanceof HostObservationError)) {
          if (!warned) {
            deps.logger.warn({ err: error, serverId }, "Retrying remote agent call observation");
            warned = true;
          }
          await delay(signal, retries++);
          continue;
        }
        const row = (await deps.directory()).hosts.find((host) => host.serverId === serverId);
        if (error.reason === "removed" || !row || !row.enabled || row.status === "error") {
          hostUnavailable(serverId);
          return;
        }
        if (error.reason === "connecting") {
          await abortable(hostChanged(), signal).catch(() => undefined);
          continue;
        }
        if (++failures >= FAILED_OBSERVATIONS) {
          hostUnavailable(serverId);
          return;
        }
        await delay(signal, failures);
      }
    }
  }
  function watch(entry: Entry, slot: Slot, decision: Promise<boolean>): void {
    stopWatch(slot);
    const controller = new AbortController();
    const task = run(entry, slot, decision, controller.signal).catch((error) =>
      deps.logger.error({ err: error }, "Remote agent call observation failed"),
    );
    slot.watch = { controller, task };
    tasks.add(task);
    void task.then(() => tasks.delete(task));
  }
  async function hostsChanged(): Promise<void> {
    for (const resolve of hostChangeWaiters) resolve();
    hostChangeWaiters.clear();
    if (closed) return;
    const directory = await deps.directory();
    const servers = new Set<string>();
    for (const entry of entries.values())
      for (const slot of [entry.current, entry.pending])
        if (slot) servers.add(slot.record.serverId);
    for (const serverId of servers) {
      const row = directory.hosts.find((host) => host.serverId === serverId);
      if (!row || !row.enabled || row.status === "error") {
        hostUnavailable(serverId);
        continue;
      }
      if (row.status !== "connected") continue;
      // The host is back: look again at every entry the link loss left without a result.
      for (const entry of entries.values()) {
        const slot = entry.current;
        if (slot?.record.serverId !== serverId || slot.watch) continue;
        if (slot.record.status === "host_unavailable") watch(entry, slot, Promise.resolve(true));
      }
    }
  }
  function evictFor(callerAgentId: string, keep: string): void {
    const own = [...entries.values()].filter(
      (entry) => entry.key !== keep && entry.current?.record.callerAgentId === callerAgentId,
    );
    if (own.length < MAX_REMOTE_CALLS_PER_CALLER) return;
    const oldest = (list: Entry[]) =>
      list.sort((a, b) => a.current!.record.updatedAt_ms - b.current!.record.updatedAt_ms)[0];
    const settled = own.filter(
      (entry) =>
        entry.current!.record.status === "finished" || entry.current!.record.status === "failed",
    );
    const victim = oldest(settled.length ? settled : own)!;
    stopWatch(victim.current);
    stopWatch(victim.pending);
    entries.delete(victim.key);
  }

  return {
    start() {
      started ??= (async () => {
        const records = await deps.store.load();
        let dropped = false;
        for (const record of records) {
          if (!(await deps.callerExists(record.callerAgentId))) {
            dropped = true;
            continue;
          }
          const entry: Entry = { key: keyOf(record), current: { record } };
          entries.set(entry.key, entry);
        }
        if (dropped) await persist();
        stopHosts = deps.onHostsChanged(() => {
          void hostsChanged().catch((error) =>
            deps.logger.warn({ err: error }, "Failed to follow host changes for remote calls"),
          );
        });
        // A call whose result was not known when this daemon stopped is observed again.
        for (const entry of entries.values())
          if (OBSERVED.has(entry.current!.record.status))
            watch(entry, entry.current!, Promise.resolve(true));
      })();
      return started;
    },
    async begin(input) {
      await started;
      if (closed) throw new Error("Remote agent calls are closed");
      const key = keyOf(input);
      let entry = entries.get(key);
      if (!entry) {
        entry = { key };
        entries.set(key, entry);
      }
      const own = entry;
      stopWatch(own.pending);
      const directory = await deps.directory().catch(() => null);
      const at = now();
      const slot: Slot = {
        record: {
          callerAgentId: input.callerAgentId,
          serverId: input.serverId,
          agentId: input.agentId,
          hostLabel:
            directory?.hosts.find((host) => host.serverId === input.serverId)?.label ?? null,
          title: input.title ?? own.current?.record.title ?? null,
          kind: input.kind,
          status: "running",
          calledAt_ms: at,
          updatedAt_ms: at,
        },
      };
      own.pending = slot;
      const decision = deferred<boolean>();
      // Watching starts before the send so the turn's start is seen even when it is quick.
      watch(own, slot, decision.promise);
      try {
        await persist();
      } catch (error) {
        stopWatch(slot);
        decision.resolve(false);
        if (own.pending === slot) own.pending = undefined;
        if (!own.current && !own.pending) entries.delete(key);
        throw error;
      }
      return {
        accept() {
          if (own.pending !== slot || entries.get(key) !== own) return;
          evictFor(input.callerAgentId, key);
          stopWatch(own.current);
          own.current = slot;
          own.pending = undefined;
          decision.resolve(true);
          void persist().catch(() => undefined);
          publish(input.callerAgentId);
        },
        async reject() {
          decision.resolve(false);
          if (own.pending !== slot) return;
          stopWatch(slot);
          own.pending = undefined;
          if (!own.current && entries.get(key) === own) entries.delete(key);
          await persist();
        },
      };
    },
    async list(callerAgentId) {
      await started;
      if (!(await deps.callerExists(callerAgentId))) return null;
      return visible(callerAgentId);
    },
    observe(callerAgentId, listener) {
      const own = listeners.get(callerAgentId) ?? new Set();
      own.add(listener);
      listeners.set(callerAgentId, own);
      return () => {
        own.delete(listener);
        if (!own.size && listeners.get(callerAgentId) === own) listeners.delete(callerAgentId);
      };
    },
    async removeCaller(callerAgentId) {
      await started;
      let removed = false;
      for (const [key, entry] of entries) {
        const slot = entry.current ?? entry.pending;
        if (slot?.record.callerAgentId !== callerAgentId) continue;
        stopWatch(entry.current);
        stopWatch(entry.pending);
        entries.delete(key);
        removed = true;
      }
      if (!removed) return;
      await persist();
      publish(callerAgentId);
    },
    async close() {
      closed = true;
      await started?.catch(() => undefined);
      stopHosts();
      for (const resolve of hostChangeWaiters) resolve();
      hostChangeWaiters.clear();
      for (const entry of entries.values()) {
        entry.current?.watch?.controller.abort();
        entry.pending?.watch?.controller.abort();
      }
      await Promise.all(tasks);
      await writes;
      await publishing;
    },
  };
}
