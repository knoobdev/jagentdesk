import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HostStatsSample } from "@jagentdesk/protocol/host-stats";
import type { CpuTimes, NetworkTotals } from "./parse.js";
import { createPlatformHostStatsSource, type HostStatsSource } from "./readers.js";
import { HostStatsSampler } from "./sampler.js";

/** A host whose counters advance by fixed steps on every read, and that counts its reads. */
function steppingSource(): HostStatsSource & { reads: () => number } {
  let reads = 0;
  let cpu: CpuTimes = { total: 0, idle: 0 };
  let network: NetworkTotals = { rxBytes: 0, txBytes: 0 };
  return {
    reads: () => reads,
    cpuTimes: () => {
      reads += 1;
      cpu = { total: cpu.total + 400, idle: cpu.idle + 300 };
      return cpu;
    },
    memory: async () => ({ usedBytes: 42, totalBytes: 100 }),
    network: async () => {
      network = { rxBytes: network.rxBytes + 64_000, txBytes: network.txBytes + 90_000 };
      return network;
    },
    disk: async () => ({ usedBytes: 72, availableBytes: 28, totalBytes: 100, volume: "/" }),
  };
}

describe("HostStatsSampler", () => {
  let nowMs = 0;
  beforeEach(() => {
    vi.useFakeTimers();
    nowMs = 1_000_000;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function createSampler(source: HostStatsSource) {
    return new HostStatsSampler({ source, intervalMs: 2000, now: () => nowMs });
  }

  /** Moves the sampler's clock with the timers, so each reading carries its own time. */
  async function advance(ms: number): Promise<void> {
    for (let left = ms; left > 0; left -= 100) {
      const step = Math.min(100, left);
      nowMs += step;
      await vi.advanceTimersByTimeAsync(step);
    }
  }

  it("does not read the host while nobody is subscribed", async () => {
    const source = steppingSource();
    const sampler = createSampler(source);
    await advance(10_000);
    expect(source.reads()).toBe(0);
    expect(sampler.sampling).toBe(false);
  });

  it("first subscriber gets a baseline, then a rated reading every interval", async () => {
    const source = steppingSource();
    const sampler = createSampler(source);
    const samples: HostStatsSample[] = [];
    const subscription = await sampler.subscribe((sample) => samples.push(sample));

    expect(subscription.sample).toMatchObject({
      cpuPercent: null,
      network: null,
      memory: { usedBytes: 42, totalBytes: 100 },
      disk: { usedBytes: 72, volume: "/" },
    });
    expect(source.reads()).toBe(1);

    await advance(2000);
    expect(samples).toHaveLength(1);
    expect(samples[0]?.cpuPercent).toBeCloseTo(25, 5);
    expect(samples[0]?.network).toEqual({ rxBytesPerSec: 32_000, txBytesPerSec: 45_000 });

    await advance(4000);
    expect(samples).toHaveLength(3);
    subscription.unsubscribe();
  });

  it("stops reading once the last subscriber leaves, and starts fresh on the next", async () => {
    const source = steppingSource();
    const sampler = createSampler(source);
    const first = await sampler.subscribe(() => {});
    const second = await sampler.subscribe(() => {});
    expect(source.reads()).toBe(1);
    expect(second.sample).toBe(first.sample);

    first.unsubscribe();
    await advance(2000);
    expect(source.reads()).toBe(2);

    second.unsubscribe();
    expect(sampler.sampling).toBe(false);
    expect(sampler.subscriberCount).toBe(0);
    await advance(20_000);
    expect(source.reads()).toBe(2);

    const again = await sampler.subscribe(() => {});
    expect(again.sample?.cpuPercent).toBeNull();
    expect(source.reads()).toBe(3);
    again.unsubscribe();
  });

  it("unsubscribing twice does not drop another subscriber", async () => {
    const source = steppingSource();
    const sampler = createSampler(source);
    const samples: HostStatsSample[] = [];
    const first = await sampler.subscribe(() => {});
    const second = await sampler.subscribe((sample) => samples.push(sample));
    first.unsubscribe();
    first.unsubscribe();
    expect(sampler.subscriberCount).toBe(1);
    await advance(2000);
    expect(samples).toHaveLength(1);
    second.unsubscribe();
  });

  it("a lone slow listener makes the host be read only at its interval", async () => {
    const source = steppingSource();
    const sampler = createSampler(source);
    const samples: HostStatsSample[] = [];
    const subscription = await sampler.subscribe((sample) => samples.push(sample), {
      intervalMs: 10_000,
    });
    expect(source.reads()).toBe(1);
    await advance(9_000);
    expect(source.reads()).toBe(1);
    expect(samples).toHaveLength(0);
    await advance(1_000);
    expect(source.reads()).toBe(2);
    expect(samples).toHaveLength(1);
    await advance(30_000);
    expect(source.reads()).toBe(5);
    expect(samples).toHaveLength(4);
    subscription.unsubscribe();
  });

  it("reads at the shortest interval and gives each listener its own pace", async () => {
    const source = steppingSource();
    const sampler = createSampler(source);
    const fast: HostStatsSample[] = [];
    const slow: HostStatsSample[] = [];
    const a = await sampler.subscribe((sample) => fast.push(sample));
    const b = await sampler.subscribe((sample) => slow.push(sample), { intervalMs: 10_000 });
    await advance(20_000);
    expect(source.reads()).toBe(11);
    expect(fast).toHaveLength(10);
    expect(slow).toHaveLength(2);
    a.unsubscribe();
    b.unsubscribe();
  });

  it("asking for a shorter interval brings the next reading forward, keeping the baseline", async () => {
    const source = steppingSource();
    const sampler = createSampler(source);
    const samples: HostStatsSample[] = [];
    const subscription = await sampler.subscribe((sample) => samples.push(sample), {
      intervalMs: 10_000,
    });
    await advance(1_000);
    subscription.setIntervalMs(null);
    await advance(2_000);
    expect(source.reads()).toBe(2);
    expect(samples).toHaveLength(1);
    expect(samples[0]?.cpuPercent).toBeCloseTo(25, 5);
    subscription.setIntervalMs(10_000);
    await advance(2_000);
    expect(source.reads()).toBe(3);
    expect(samples).toHaveLength(1);
    await advance(10_000);
    expect(source.reads()).toBe(4);
    expect(samples).toHaveLength(2);
    expect(subscription.latest()).toBe(samples[1]);
    subscription.unsubscribe();
  });

  it("an interval below the sampler's own is read at the sampler's interval", async () => {
    const source = steppingSource();
    const sampler = createSampler(source);
    const subscription = await sampler.subscribe(() => {}, { intervalMs: 100 });
    await advance(1_000);
    expect(source.reads()).toBe(1);
    await advance(1_000);
    expect(source.reads()).toBe(2);
    subscription.unsubscribe();
  });

  it("a part that fails reads as null and the rest still arrive", async () => {
    const source = steppingSource();
    source.memory = async () => {
      throw new Error("vm_stat missing");
    };
    const sampler = createSampler(source);
    const subscription = await sampler.subscribe(() => {});
    expect(subscription.sample?.memory).toBeNull();
    expect(subscription.sample?.disk).not.toBeNull();
    subscription.unsubscribe();
  });
});

describe("HostStatsSampler on a loaded host", () => {
  let nowMs = 0;
  beforeEach(() => {
    vi.useFakeTimers();
    nowMs = 1_000_000;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function advance(ms: number): Promise<void> {
    nowMs += ms;
    await vi.advanceTimersByTimeAsync(ms);
  }

  const never = <T>() => new Promise<T>(() => {});

  it("a part that never settles reads as null and later readings keep coming", async () => {
    const source = steppingSource();
    const network = source.network;
    let calls = 0;
    source.network = () => {
      calls += 1;
      return calls === 2 ? never() : network();
    };
    const sampler = new HostStatsSampler({
      source,
      intervalMs: 2000,
      partDeadlineMs: 3000,
      now: () => nowMs,
    });
    const samples: HostStatsSample[] = [];
    const subscription = await sampler.subscribe((sample) => samples.push(sample));

    await advance(2000 + 3000);
    expect(samples).toHaveLength(1);
    expect(samples[0]?.network).toBeNull();
    expect(samples[0]?.memory).toEqual({ usedBytes: 42, totalBytes: 100 });

    for (let i = 0; i < 3; i += 1) await advance(2000);
    expect(samples.length).toBeGreaterThanOrEqual(3);
    expect(samples.at(-1)?.network).not.toBeNull();
    expect(sampler.sampling).toBe(true);
    subscription.unsubscribe();
  });

  it("a reading that throws outside a part still schedules the next one", async () => {
    const source = steppingSource();
    // The first tick's reading throws once (the clock fails while it stamps the sample).
    let thrown = false;
    const sampler = new HostStatsSampler({
      source,
      intervalMs: 2000,
      now: () => {
        if (!thrown && nowMs >= 1_002_000) {
          thrown = true;
          throw new Error("clock failed");
        }
        return nowMs;
      },
    });
    const samples: HostStatsSample[] = [];
    const subscription = await sampler.subscribe((sample) => samples.push(sample));
    await advance(2000);
    expect(samples).toHaveLength(0);
    await advance(2000);
    expect(samples).toHaveLength(1);
    expect(sampler.sampling).toBe(true);
    subscription.unsubscribe();
  });

  it("a subscriber that arrives while a reading hangs gets live readings", async () => {
    const source = steppingSource();
    const disk = source.disk;
    let calls = 0;
    source.disk = () => {
      calls += 1;
      return calls === 2 ? never() : disk();
    };
    const sampler = new HostStatsSampler({
      source,
      intervalMs: 2000,
      partDeadlineMs: 3000,
      now: () => nowMs,
    });
    const first = await sampler.subscribe(() => {});
    await advance(2500);
    const late: HostStatsSample[] = [];
    const second = await sampler.subscribe((sample) => late.push(sample));
    // Move the clock with the timers so each reading carries its own time (listeners are paced).
    for (let i = 0; i < 5; i += 1) await advance(2000);
    expect(late.length).toBeGreaterThanOrEqual(2);
    expect(late.at(-1)?.disk).not.toBeNull();
    first.unsubscribe();
    second.unsubscribe();
  });

  it("a first reading that hangs still answers the subscriber after the deadline", async () => {
    const source = steppingSource();
    source.memory = () => never();
    const sampler = new HostStatsSampler({
      source,
      intervalMs: 2000,
      partDeadlineMs: 3000,
      now: () => nowMs,
    });
    let subscription: Awaited<ReturnType<HostStatsSampler["subscribe"]>> | null = null;
    void sampler
      .subscribe(() => {})
      .then((value) => {
        subscription = value;
        return value;
      });
    await advance(3000);
    expect(subscription).not.toBeNull();
    expect(subscription!.sample?.memory).toBeNull();
    expect(subscription!.sample?.disk).not.toBeNull();
    subscription!.unsubscribe();
  });
});

describe("platform source", () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(path.join(tmpdir(), "host-stats-"));
  });
  afterEach(() => {
    rmSync(home, { recursive: true, force: true });
  });

  it("reads the disk of the volume that holds the daemon home on this machine", async () => {
    const source = createPlatformHostStatsSource({ diskPath: home });
    const disk = await source.disk();
    expect(disk).not.toBeNull();
    expect(disk!.totalBytes).toBeGreaterThan(0);
    expect(disk!.usedBytes + disk!.availableBytes).toBeLessThanOrEqual(disk!.totalBytes);
    expect(disk!.volume.length).toBeGreaterThan(0);
    const memory = await source.memory();
    expect(memory!.usedBytes).toBeGreaterThan(0);
    expect(memory!.usedBytes).toBeLessThanOrEqual(memory!.totalBytes);
  });
});
