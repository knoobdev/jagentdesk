// Spec 47.1 (B4): a connector's 1 s timer runs its queue SQL only when a queue may hold work.
// Without a gate every connector (GitHub, GitLab, Telegram, Slack) compiled and ran three
// statements a second on an idle daemon, bots or not. The tables stay the source of truth: the
// gate only remembers when the next look is due.

/** How often delivered and expired replies are swept when nothing else touches the table. */
export const CONNECTOR_REPLY_SWEEP_MS = 60_000;

export class ConnectorQueueGate {
  private eventsDue = true;
  private repliesDueAt = 0;
  private lastSweepAt = Number.NEGATIVE_INFINITY;

  constructor(private readonly now: () => number) {}

  /** Start, restart: look at both queues on the next tick. */
  reset(): void {
    this.eventsDue = true;
    this.repliesDueAt = 0;
  }

  /** An event was stored, or a job that may leave one behind settled. */
  eventQueued(): void {
    this.eventsDue = true;
  }

  /** Called by drain before it reads the table; false when nothing can be waiting. */
  takeEvents(): boolean {
    const due = this.eventsDue;
    this.eventsDue = false;
    return due;
  }

  /** A row was skipped (its bot is busy): look again on the next tick. */
  eventSkipped(): void {
    this.eventsDue = true;
  }

  replyQueued(): void {
    this.repliesDueAt = 0;
  }

  repliesDue(): boolean {
    return this.now() >= this.repliesDueAt;
  }

  /** After a flush: the earliest retry of a reply still waiting, or none. */
  repliesFlushed(nextRetryAt: number | null): void {
    this.repliesDueAt = nextRetryAt ?? Number.POSITIVE_INFINITY;
  }

  sweepDue(): boolean {
    const now = this.now();
    if (now - this.lastSweepAt < CONNECTOR_REPLY_SWEEP_MS) return false;
    this.lastSweepAt = now;
    return true;
  }
}
