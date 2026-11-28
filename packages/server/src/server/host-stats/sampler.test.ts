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

  async function advance(ms: number): Promise<void> {
    nowMs += ms;
    await vi.advanceTimersByTimeAsync(ms);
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
