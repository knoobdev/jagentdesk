import type pino from "pino";
import { HOST_STATS_INTERVAL_MS, type HostStatsSample } from "@jagentdesk/protocol/host-stats";
import {
  type CpuTimes,
  type NetworkTotals,
  cpuPercentBetween,
  networkRateBetween,
} from "./parse.js";
import { withDeadline } from "./deadline.js";
import { READ_DEADLINE_MS, type HostStatsSource } from "./readers.js";

export type HostStatsListener = (sample: HostStatsSample) => void;

export interface HostStatsSubscription {
  /** The latest reading; on the first subscriber this is the baseline (no CPU or network yet). */
  sample: HostStatsSample | null;
  /** The latest reading, whoever triggered it; null before the first one. */
  latest: () => HostStatsSample | null;
  /** How often this listener wants a reading; null is the sampler's own interval. */
  setIntervalMs: (intervalMs: number | null) => void;
  unsubscribe: () => void;
}

interface ListenerEntry {
  /** At least the sampler's own interval. */
  intervalMs: number;
  /** When this listener last got a reading (sampler clock). */
  sentAtMs: number;
}

interface Baseline {
  atMs: number;
  cpu: CpuTimes | null;
  network: NetworkTotals | null;
}

/**
 * One sampler per daemon, shared by every session (ADR-0066). It reads the host only while at
 * least one listener is subscribed: the first subscriber takes a baseline reading, then a reading
 * every interval goes to every listener; the last unsubscribe stops the timer and drops the
 * baseline. Nothing is logged per reading or kept as history.
 *
 * On a loaded host a part can stay pending for hours (a `statfs` behind a saturated libuv pool, a
 * helper that never answers). Each part therefore has a deadline and reads as null past it, and a
 * reading always schedules the next one, whatever it threw: a listener that stays subscribed
 * keeps getting a reading every interval, and a new one never joins a sampler that stopped.
 *
 * A listener can ask for a longer interval (a window on screen but not in use asks for 10 s).
 * The host is read at the shortest interval any listener wants, and each listener gets a reading
 * once its own interval has passed, so one slow listener alone costs a read every 10 s.
 */
export class HostStatsSampler {
  private readonly source: HostStatsSource;
  private readonly intervalMs: number;
  private readonly partDeadlineMs: number;
  private readonly now: () => number;
  private readonly logger: pino.Logger | null;
  private readonly listeners = new Map<HostStatsListener, ListenerEntry>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** When the pending timer fires (sampler clock); null while none is pending. */
  private dueAtMs: number | null = null;
  /** The reading in flight (the baseline or a tick), null between readings. */
  private reading: Promise<void> | null = null;
  /** The baseline reading in flight; new subscribers wait for it. */
  private starting: Promise<void> | null = null;
  private baseline: Baseline | null = null;
  private latest: HostStatsSample | null = null;
  /** Bumped on stop so a reading still in flight from the previous run is dropped. */
  private generation = 0;

  constructor(input: {
    source: HostStatsSource;
    intervalMs?: number;
    /** How long one part may take before it reads as null. */
    partDeadlineMs?: number;
    now?: () => number;
    logger?: pino.Logger;
  }) {
    this.source = input.source;
    this.intervalMs = input.intervalMs ?? HOST_STATS_INTERVAL_MS;
    this.partDeadlineMs = input.partDeadlineMs ?? READ_DEADLINE_MS;
    this.now = input.now ?? Date.now;
    this.logger = input.logger ?? null;
  }

  get subscriberCount(): number {
    return this.listeners.size;
  }

  get sampling(): boolean {
    return this.timer !== null || this.reading !== null;
  }

  async subscribe(
    listener: HostStatsListener,
    options?: { intervalMs?: number | null },
  ): Promise<HostStatsSubscription> {
    this.listeners.set(listener, {
      intervalMs: this.clampInterval(options?.intervalMs ?? null),
      sentAtMs: this.now(),
    });
    if (!this.sampling) {
      if (this.baseline === null) {
        this.starting = this.cycle(this.generation, { baseline: true });
      } else {
        // Defensive: listeners kept but nothing scheduled. Read now instead of trusting it.
        this.logger?.warn("Host stats sampler was idle with a baseline; reading again");
        void this.cycle(this.generation, { baseline: false });
      }
    }
    if (this.starting) await this.starting;
    let subscribed = true;
    return {
      sample: this.listeners.has(listener) ? this.latest : null,
      latest: () => this.latest,
      setIntervalMs: (intervalMs) => {
        const entry = this.listeners.get(listener);
        if (!subscribed || !entry) return;
        entry.intervalMs = this.clampInterval(intervalMs);
        this.reschedule();
      },
      unsubscribe: () => {
        if (!subscribed) return;
        subscribed = false;
        this.listeners.delete(listener);
        if (this.listeners.size === 0) this.stop();
      },
    };
  }

  private clampInterval(intervalMs: number | null): number {
    return Math.max(this.intervalMs, intervalMs ?? this.intervalMs);
  }

  /** The shortest interval any listener wants. */
  private nextIntervalMs(): number {
    let shortest = Number.POSITIVE_INFINITY;
    for (const entry of this.listeners.values()) shortest = Math.min(shortest, entry.intervalMs);
    return Number.isFinite(shortest) ? shortest : this.intervalMs;
  }

  /** A listener now wants readings sooner than the pending timer: bring the timer forward. */
  private reschedule(): void {
    if (this.timer === null || this.dueAtMs === null) return;
    const wanted = this.now() + this.nextIntervalMs();
    if (wanted >= this.dueAtMs) return;
    this.schedule(this.generation, wanted - this.now());
  }

  private stop(): void {
    this.generation += 1;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.dueAtMs = null;
    this.reading = null;
    this.starting = null;
    this.baseline = null;
    this.latest = null;
    this.source.close?.();
  }

  private schedule(generation: number, delayMs = this.nextIntervalMs()): void {
    if (this.timer) clearTimeout(this.timer);
    this.dueAtMs = this.now() + delayMs;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.dueAtMs = null;
      void this.cycle(generation, { baseline: false });
    }, delayMs);
    this.timer.unref?.();
  }

  /**
   * One reading, pushed to the listeners unless it is the baseline, then the next one scheduled.
   * Never rejects.
   */
  private cycle(generation: number, input: { baseline: boolean }): Promise<void> {
    const run = async (): Promise<void> => {
      let sample: HostStatsSample | null = null;
      try {
        sample = await this.read(generation);
      } catch (error) {
        this.logger?.warn({ err: error }, "Host stats reading failed");
      }
      if (generation !== this.generation) return;
      this.reading = null;
      if (input.baseline) this.starting = null;
      if (sample && !input.baseline) this.deliver(sample);
      if (this.listeners.size > 0) this.schedule(generation);
    };
    const reading = run();
    this.reading = reading;
    return reading;
  }

  private deliver(sample: HostStatsSample): void {
    // A reading lands up to half the shortest interval early for a slower listener rather than a
    // whole interval late.
    const slack = this.nextIntervalMs() / 2;
    for (const [listener, entry] of this.listeners) {
      if (sample.sampledAtMs - entry.sentAtMs < entry.intervalMs - slack) continue;
      entry.sentAtMs = sample.sampledAtMs;
      try {
        listener(sample);
      } catch (error) {
        this.logger?.warn({ err: error }, "Host stats listener failed");
      }
    }
  }

  /** One reading of every part; a part that fails or hangs reads as null without failing the rest. */
  private async read(generation: number): Promise<HostStatsSample | null> {
    const cpu = this.attempt("cpu", () => this.source.cpuTimes());
    const [memory, network, disk] = await Promise.all([
      this.attemptAsync("memory", () => this.source.memory()),
      this.attemptAsync("network", () => this.source.network()),
      this.attemptAsync("disk", () => this.source.disk()),
    ]);
    if (generation !== this.generation) return null;
    const atMs = this.now();
    const previous = this.baseline;
    const rate =
      previous?.network && network
        ? networkRateBetween(previous.network, network, atMs - previous.atMs)
        : null;
    const sample: HostStatsSample = {
      sampledAtMs: atMs,
      cpuPercent: previous?.cpu && cpu ? cpuPercentBetween(previous.cpu, cpu) : null,
      memory,
      disk,
      network: rate,
    };
    this.baseline = { atMs, cpu, network };
    this.latest = sample;
    return sample;
  }

  private attempt<T>(part: string, read: () => T): T | null {
    try {
      return read();
    } catch (error) {
      this.logger?.debug({ err: error, part }, "Host stats part unavailable");
      return null;
    }
  }

  private async attemptAsync<T>(part: string, read: () => Promise<T | null>): Promise<T | null> {
    try {
      return await withDeadline(read(), this.partDeadlineMs, `Host stats ${part}`);
    } catch (error) {
      this.logger?.debug({ err: error, part }, "Host stats part unavailable");
      return null;
    }
  }
}
