import type { DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import type { SessionOutboundMessage } from "@jagentdesk/protocol/messages";
import type { ToolHosts } from "./index.js";

/** The part of `DaemonClient.observeEvents(["agent_stream"])` that host observation uses. */
export interface AgentStreamObservation {
  ready: Promise<unknown>;
  subscribe(listener: {
    snapshot: () => void;
    update: (message: SessionOutboundMessage) => void;
    error: (error: unknown) => void;
  }): () => void;
  release(): Promise<void>;
}

/** Clients leased by `shareToolHosts` carry one `agent_stream` subscription for every observer. */
const sharedStreams = new WeakMap<DaemonClient, (signal: AbortSignal) => AgentStreamObservation>();

export function observeAgentStream(
  client: DaemonClient,
  signal: AbortSignal,
): AgentStreamObservation {
  return sharedStreams.get(client)?.(signal) ?? client.observeEvents(["agent_stream"], { signal });
}

function createStreamHub(client: DaemonClient, lifetime: AbortSignal, failed: () => void) {
  const listeners = new Set<Parameters<AgentStreamObservation["subscribe"]>[0]>();
  let source: ReturnType<DaemonClient["observeEvents"]> | undefined;
  let failure: unknown;
  function open() {
    if (source) return source;
    source = client.observeEvents(["agent_stream"], { signal: lifetime });
    source.subscribe({
      snapshot: () => {},
      update: (message) => {
        for (const listener of Array.from(listeners)) listener.update(message);
      },
      error: (error) => {
        failure = error;
        failed();
        for (const listener of Array.from(listeners)) listener.error(error);
      },
    });
    // A failed subscription stays failed; observers see it through `ready` or `error`.
    source.ready.catch((error: unknown) => {
      failure ??= error;
      failed();
    });
    return source;
  }
  return (signal: AbortSignal): AgentStreamObservation => {
    const shared = open();
    const added = new Set<Parameters<AgentStreamObservation["subscribe"]>[0]>();
    const forget = () => {
      for (const listener of added) listeners.delete(listener);
      added.clear();
    };
    signal.addEventListener("abort", forget, { once: true });
    return {
      ready: shared.ready,
      subscribe(listener) {
        if (failure !== undefined) {
          listener.error(failure);
          return () => {};
        }
        listeners.add(listener);
        added.add(listener);
        return () => {
          listeners.delete(listener);
          added.delete(listener);
        };
      },
      async release() {
        signal.removeEventListener("abort", forget);
        forget();
      },
    };
  };
}

interface Lease {
  client: Promise<DaemonClient>;
  users: number;
  end(): void;
}

/**
 * Daemon services that watch agents on another host (finish notices, remote agent calls) share
 * one routed session per host and one `agent_stream` subscription on it, instead of one routed
 * session per watched agent. The session closes when its last user leaves or the link drops; the
 * next user opens a new one.
 */
export function shareToolHosts(hosts: () => ToolHosts): ToolHosts {
  const leases = new Map<string, Lease>();
  function retire(serverId: string, lease: Lease): void {
    if (leases.get(serverId) === lease) leases.delete(serverId);
  }
  function open(serverId: string): Lease {
    const holder = new AbortController();
    let resolve!: (client: DaemonClient) => void;
    let reject!: (error: unknown) => void;
    const client = new Promise<DaemonClient>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    client.catch(() => {});
    const lease: Lease = { client, users: 0, end: () => holder.abort() };
    void (async () => {
      try {
        await hosts().use(
          serverId,
          async (leased) => {
            const stopStatus = leased.subscribeConnectionStatus((state) => {
              if (state.status !== "connected") retire(serverId, lease);
            });
            sharedStreams.set(
              leased,
              createStreamHub(leased, holder.signal, () => retire(serverId, lease)),
            );
            resolve(leased);
            try {
              if (!holder.signal.aborted)
                await new Promise<void>((done) =>
                  holder.signal.addEventListener("abort", () => done(), { once: true }),
                );
            } finally {
              stopStatus();
              sharedStreams.delete(leased);
            }
          },
          holder.signal,
        );
      } catch (error) {
        reject(error);
      } finally {
        retire(serverId, lease);
      }
    })();
    return lease;
  }
  return {
    directory: () => hosts().directory(),
    async use(serverId, action, signal) {
      signal?.throwIfAborted();
      let lease = leases.get(serverId);
      if (!lease) {
        lease = open(serverId);
        leases.set(serverId, lease);
      }
      const held = lease;
      held.users++;
      try {
        let abort!: () => void;
        const cancelled = new Promise<never>((_resolve, reject) => {
          abort = () => reject(signal!.reason);
          signal?.addEventListener("abort", abort, { once: true });
        });
        cancelled.catch(() => {});
        let client: DaemonClient;
        try {
          client = await Promise.race([held.client, cancelled]);
        } finally {
          signal?.removeEventListener("abort", abort);
        }
        return await action(client);
      } finally {
        if (--held.users === 0) {
          retire(serverId, held);
          held.end();
        }
      }
    },
  };
}
