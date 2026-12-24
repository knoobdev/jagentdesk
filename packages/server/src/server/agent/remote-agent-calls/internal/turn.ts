import { setTimeout as pause } from "node:timers/promises";
import type { WaitForFinishResult } from "@jagentdesk/client/internal/daemon-client";
import type { AgentSnapshotPayload } from "@jagentdesk/protocol/messages";
import type { AgentStreamEvent } from "../../agent-sdk-types.js";

export type TurnOutcome = "finished" | "failed" | "idle";
interface TurnUpdates {
  title(title: string): void;
  status(status: "running" | "needs_permission"): void;
}
interface TurnTrackerInput {
  now(): number;
  quietMs: number;
  updates: TurnUpdates;
}

export function abortable<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  let abort!: () => void;
  const cancelled = new Promise<never>((_resolve, reject) => {
    abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
  });
  return Promise.race([operation, cancelled]).finally(() =>
    signal.removeEventListener("abort", abort),
  );
}

function isActive(snapshot: AgentSnapshotPayload | null, event?: AgentStreamEvent): boolean {
  return (
    event?.type === "turn_started" ||
    snapshot?.status === "running" ||
    snapshot?.status === "initializing"
  );
}

/**
 * What one observation of a target learned about the call's turn: whether it was seen running,
 * how its last turn ended, and when the stream last spoke. `wait` says when the turn is over;
 * the stream says how.
 */
export function createTurnTracker(input: TurnTrackerInput) {
  let decided = false;
  let sawActive = false;
  let ending: "finished" | "failed" | undefined;
  let lastEventAt = 0;
  let events = 0;
  let wake: (() => void) | undefined;
  let rejectFailure!: (error: unknown) => void;
  const failure = new Promise<never>((_resolve, reject) => {
    rejectFailure = reject;
  });
  failure.catch(() => {});

  function followStatus(snapshot: AgentSnapshotPayload, event?: AgentStreamEvent): void {
    if (event?.type === "permission_requested" || snapshot.pendingPermissions.length)
      input.updates.status("needs_permission");
    else if (event?.type === "permission_resolved" || snapshot.status === "running")
      input.updates.status("running");
  }
  return {
    failure,
    fail: (error: unknown) => rejectFailure(error),
    /** The call was accepted: from now on the stream moves the entry's status. */
    decide(): void {
      decided = true;
    },
    handle(snapshot: AgentSnapshotPayload | null, event?: AgentStreamEvent): void {
      lastEventAt = input.now();
      events++;
      if (snapshot?.title) input.updates.title(snapshot.title);
      if (isActive(snapshot, event)) sawActive = true;
      if (event?.type === "turn_started") ending = undefined;
      else if (event?.type === "turn_failed" || event?.type === "turn_canceled") ending = "failed";
      else if (event?.type === "turn_completed") ending = "finished";
      if (decided && snapshot && snapshot.status !== "closed") followStatus(snapshot, event);
      wake?.();
    },
    /** Resolves once the stream says anything after this call. */
    async nextEvent(signal: AbortSignal): Promise<void> {
      const mark = events;
      const moved = () => events !== mark;
      try {
        while (!moved())
          await abortable(
            Promise.race([
              new Promise<void>((resolve) => {
                wake = resolve;
              }),
              failure,
            ]),
            signal,
          );
      } finally {
        wake = undefined;
      }
    },
    /** The outcome of a turn `wait` said is over. */
    async settle(result: WaitForFinishResult, signal: AbortSignal): Promise<TurnOutcome> {
      if (result.final?.title) input.updates.title(result.final.title);
      if (!result.final || result.final.status === "closed" || result.status === "error")
        return "failed";
      // The wait answers before the turn's last events have been read; let them arrive.
      const answeredAt = input.now();
      const step = Math.max(10, input.quietMs / 5);
      while (
        input.now() - Math.max(lastEventAt, answeredAt) < input.quietMs &&
        input.now() - answeredAt <= input.quietMs * 8
      )
        await abortable(pause(step), signal);
      await Promise.race([failure, Promise.resolve()]);
      if (ending === "failed") return "failed";
      // Never `finished` without having seen the turn run (spec 39.4, A39.4).
      return sawActive ? "finished" : "idle";
    },
  };
}
