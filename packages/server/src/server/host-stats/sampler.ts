import type pino from "pino";
import { HOST_STATS_INTERVAL_MS, type HostStatsSample } from "@jagentdesk/protocol/host-stats";
import {
  type CpuTimes,
  type NetworkTotals,
  cpuPercentBetween,
  networkRateBetween,
} from "./parse.js";
import type { HostStatsSource } from "./readers.js";

export type HostStatsListener = (sample: HostStatsSample) => void;

export interface HostStatsSubscription {
  /** The latest reading; on the first subscriber this is the baseline (no CPU or network yet). */
  sample: HostStatsSample | null;
  unsubscribe: () => void;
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
 */
export class HostStatsSampler {
  private readonly source: HostStatsSource;
  private readonly intervalMs: number;
  private readonly now: () => number;
  private readonly logger: pino.Logger | null;
  private readonly listeners = new Set<HostStatsListener>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private baseline: Baseline | null = null;
  private latest: HostStatsSample | null = null;
  private starting: Promise<void> | null = null;
  /** Bumped on stop so a reading still in flight from the previous run is dropped. */
  private generation = 0;

  constructor(input: {
    source: HostStatsSource;
    intervalMs?: number;
    now?: () => number;
    logger?: pino.Logger;
  }) {
    this.source = input.source;
    this.intervalMs = input.intervalMs ?? HOST_STATS_INTERVAL_MS;
    this.now = input.now ?? Date.now;
    this.logger = input.logger ?? null;
  }

  get subscriberCount(): number {
    return this.listeners.size;
  }

  get sampling(): boolean {
    return this.timer !== null || this.starting !== null;
  }

  async subscribe(listener: HostStatsListener): Promise<HostStatsSubscription> {
    this.listeners.add(listener);
    if (!this.sampling && this.baseline === null) this.starting = this.start();
    if (this.starting) await this.starting;
    let subscribed = true;
    return {
      sample: this.listeners.has(listener) ? this.latest : null,
      unsubscribe: () => {
        if (!subscribed) return;
        subscribed = false;
        this.listeners.delete(listener);
        if (this.listeners.size === 0) this.stop();
      },
    };
  }

  private async start(): Promise<void> {
    const generation = this.generation;
    try {
      await this.read(generation);
    } finally {
      if (generation === this.generation) {
        this.starting = null;
        if (this.listeners.size > 0) this.schedule(generation);
      }
    }
  }

  private stop(): void {
    this.generation += 1;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.starting = null;
    this.baseline = null;
    this.latest = null;
    this.source.close?.();
  }

  private schedule(generation: number): void {
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.tick(generation);
    }, this.intervalMs);
    this.timer.unref?.();
  }

  private async tick(generation: number): Promise<void> {
    const sample = await this.read(generation);
    if (generation !== this.generation) return;
    if (sample) {
      for (const listener of this.listeners) {
        try {
          listener(sample);
        } catch (error) {
          this.logger?.warn({ err: error }, "Host stats listener failed");
        }
      }
    }
    if (this.listeners.size > 0) this.schedule(generation);
  }

  /** One reading of every part; a part that fails reads as null without failing the rest. */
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
      return await read();
    } catch (error) {
      this.logger?.debug({ err: error, part }, "Host stats part unavailable");
      return null;
    }
  }
}
