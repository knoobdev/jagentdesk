import type { HostAdd, HostSummary } from "@jagentdesk/protocol/hosts";
import { HOST_LINK_PAIRING_PURPOSE } from "@jagentdesk/protocol/host-pairing";
import type { SessionOutboundMessage } from "@jagentdesk/protocol/messages";
import { rpcErrorCode, rpcErrorMessage } from "./rpc-error";

/** The client of host B, the daemon being linked. It must be on a direct connection. */
export interface HostLinkTargetClient {
  beginSasPairing(options: {
    purpose?: string;
  }): Promise<{ link: string; pk: string; expiresAt: number }>;
  confirmSasPairing(pk: string, accepted: boolean): Promise<unknown>;
  subscribeRawMessages(handler: (message: SessionOutboundMessage) => void): () => void;
}

/** The client of host A, the daemon that saves the registration. */
export interface HostLinkManagerClient {
  beginHostPairing(
    input: HostAdd,
  ): Promise<{ transactionId: string; code: string; expiresAt: number }>;
  confirmHostPairing(transactionId: string, accepted: boolean): Promise<HostSummary>;
}

export type HostLinkResult =
  | { kind: "linked"; host: HostSummary }
  /** The two SAS codes differ, or something other than a daemon answered B's attempt. */
  | { kind: "mismatch" }
  /** An attempt expired, or another attempt replaced the one on B. */
  | { kind: "expired" }
  /** A could not open a pairing connection to B with the link. */
  | { kind: "unreachable" }
  /** This device may not open a pairing attempt on B. */
  | { kind: "forbidden" }
  /** The caller aborted (the user left the page). */
  | { kind: "cancelled" }
  | { kind: "failed"; message: string };

export interface LinkHostInput {
  manager: HostLinkManagerClient;
  target: HostLinkTargetClient;
  /** B's label in this app; A saves it as the registration label. */
  label: string;
  signal?: AbortSignal;
}

type SasChange = Extract<SessionOutboundMessage, { type: "pairing.sas.changed" }>["payload"];

class LinkStop extends Error {
  constructor(readonly result: HostLinkResult) {
    super(result.kind);
  }
}

function targetBeginFailure(error: unknown): HostLinkResult {
  const code = rpcErrorCode(error);
  // Daemons up to 0.14.1 refuse a device without `access.manage` with `pairing_failed` and this
  // message instead of `permission_denied`.
  if (
    code === "permission_denied" ||
    (code === "pairing_failed" && /access\.manage/.test(rpcErrorMessage(error)))
  )
    return { kind: "forbidden" };
  return { kind: "failed", message: rpcErrorMessage(error) };
}

function managerBeginFailure(error: unknown): HostLinkResult {
  const code = rpcErrorCode(error);
  if (code === "pairing_expired") return { kind: "expired" };
  // A turns every failure of its pairing connection to B into `host_error`.
  if (code === "host_error" || code === "host_offline" || code === "invalid_connection")
    return { kind: "unreachable" };
  return { kind: "failed", message: rpcErrorMessage(error) };
}

function confirmFailure(error: unknown): HostLinkResult {
  if (rpcErrorCode(error) === "pairing_expired") return { kind: "expired" };
  return { kind: "failed", message: rpcErrorMessage(error) };
}

/**
 * One-tap link (spec 39.2, ADR-0095 §7): the app opens a pairing attempt on B, hands its link to
 * A, and compares the SAS code A got with the one B reports. Only equal codes are confirmed, on B
 * first and then on A. Any other outcome, including `signal` aborting, cancels both attempts and
 * saves nothing.
 *
 * `beginSasPairing` replaces an attempt already open on B: call this only after the user
 * confirmed the Link dialog.
 */
export async function linkHost({
  manager,
  target,
  label,
  signal,
}: LinkHostInput): Promise<HostLinkResult> {
  if (signal?.aborted) return { kind: "cancelled" };

  let targetPk: string | null = null;
  let transactionId: string | null = null;
  let targetSettled = false;
  let managerSettled = false;
  const changes: SasChange[] = [];
  let notify: (() => void) | null = null;
  // Subscribe before anything is sent: B reports the comparing state while A's begin is in
  // flight, and the event would be lost if the listener came later.
  const unsubscribe = target.subscribeRawMessages((message) => {
    if (message.type !== "pairing.sas.changed") return;
    changes.push(message.payload);
    notify?.();
  });
  let stop!: (result: HostLinkResult) => void;
  const stopped = new Promise<never>((_resolve, reject) => {
    stop = (result) => reject(new LinkStop(result));
  });
  void stopped.catch(() => undefined);
  const onAbort = () => stop({ kind: "cancelled" });
  signal?.addEventListener("abort", onAbort);
  let expiryTimer: ReturnType<typeof setTimeout> | null = null;
  const expireAt = (expiresAt: number) => {
    const delay = Math.max(0, expiresAt - Date.now());
    if (expiryTimer) clearTimeout(expiryTimer);
    expiryTimer = setTimeout(() => stop({ kind: "expired" }), delay);
  };
  let earliestExpiry = Number.POSITIVE_INFINITY;
  const race = <T>(promise: Promise<T>) => Promise.race([promise, stopped]);

  // A begin still in flight when the flow stops opens its attempt later; end it once it lands.
  let targetBegin: Promise<{ pk: string }> | null = null;
  let managerBegin: Promise<{ transactionId: string }> | null = null;
  const cancelAttempts = async () => {
    const pending: Promise<unknown>[] = [];
    if (!targetPk && targetBegin)
      void targetBegin
        .then((late) => target.confirmSasPairing(late.pk, false))
        .catch(() => undefined);
    if (!transactionId && managerBegin)
      void managerBegin
        .then((late) => manager.confirmHostPairing(late.transactionId, false))
        .catch(() => undefined);
    if (targetPk && !targetSettled)
      pending.push(target.confirmSasPairing(targetPk, false).catch(() => undefined));
    if (transactionId && !managerSettled)
      // Refusing a transaction answers `host_error`: that is the cancellation.
      pending.push(manager.confirmHostPairing(transactionId, false).catch(() => undefined));
    targetSettled = true;
    managerSettled = true;
    await Promise.all(pending);
  };

  const waitForComparing = (pk: string) =>
    new Promise<SasChange>((resolve) => {
      const check = () => {
        for (const change of changes) {
          if (change.pk !== pk) continue;
          if (change.state === "cancelled") {
            targetSettled = true;
            stop({ kind: "expired" });
            return;
          }
          if (change.state === "comparing" && change.code) {
            resolve(change);
            return;
          }
        }
      };
      notify = check;
      check();
    });

  try {
    let offer: { link: string; pk: string; expiresAt: number };
    try {
      const begin = target.beginSasPairing({ purpose: HOST_LINK_PAIRING_PURPOSE });
      targetBegin = begin;
      offer = await race(begin);
    } catch (error) {
      if (error instanceof LinkStop) throw error;
      throw new LinkStop(targetBeginFailure(error));
    }
    targetPk = offer.pk;
    earliestExpiry = offer.expiresAt;
    expireAt(earliestExpiry);

    const comparing = race(waitForComparing(offer.pk));
    void comparing.catch(() => undefined);
    let pairing: { transactionId: string; code: string; expiresAt: number };
    try {
      const begin = manager.beginHostPairing({ connection: offer.link, label });
      managerBegin = begin;
      pairing = await race(begin);
    } catch (error) {
      if (error instanceof LinkStop) throw error;
      throw new LinkStop(managerBeginFailure(error));
    }
    transactionId = pairing.transactionId;
    earliestExpiry = Math.min(earliestExpiry, pairing.expiresAt);
    expireAt(earliestExpiry);

    const change = await comparing;
    if (change.kind !== "daemon" || change.code !== pairing.code)
      throw new LinkStop({ kind: "mismatch" });

    try {
      await race(target.confirmSasPairing(offer.pk, true));
    } catch (error) {
      if (error instanceof LinkStop) throw error;
      throw new LinkStop(confirmFailure(error));
    }
    let host: HostSummary;
    try {
      // Once A's confirmation is on the wire it cannot be taken back; leaving the page no
      // longer cancels anything.
      managerSettled = true;
      host = await manager.confirmHostPairing(pairing.transactionId, true);
      targetSettled = true;
    } catch (error) {
      throw new LinkStop(confirmFailure(error));
    }
    return { kind: "linked", host };
  } catch (error) {
    await cancelAttempts();
    if (error instanceof LinkStop) return error.result;
    return { kind: "failed", message: rpcErrorMessage(error) };
  } finally {
    if (expiryTimer) clearTimeout(expiryTimer);
    signal?.removeEventListener("abort", onAbort);
    notify = null;
    unsubscribe();
  }
}
