import { describe, expect, it } from "vitest";
import type { HostStatsSample } from "@jagentdesk/protocol/host-stats";
import {
  describeHostStats,
  formatGigabytes,
  formatHostPercent,
  formatRateLong,
  formatRateShort,
  hostStatTone,
  mergeHostStatsSample,
} from "./format";

const GIB = 1024 ** 3;

const SAMPLE: HostStatsSample = {
  sampledAtMs: 1,
  cpuPercent: 2.1,
  memory: { usedBytes: 13.4 * GIB, totalBytes: 32 * GIB },
  disk: {
    volume: "/System/Volumes/Data",
    usedBytes: 341 * GIB,
    availableBytes: 119 * GIB,
    totalBytes: 460 * GIB,
  },
  network: { rxBytesPerSec: 32 * 1024, txBytesPerSec: 45 * 1024 },
};

describe("host stats row", () => {
  it("shows the four cells of the reference row", () => {
    expect(describeHostStats(SAMPLE).map((cell) => cell.text)).toEqual([
      "2.1%",
      "42%",
      "74%",
      "32K / 45K",
    ]);
  });

  it("turns warning at 70 % and danger at 90 %", () => {
    expect(hostStatTone(69.9)).toBe("normal");
    expect(hostStatTone(70)).toBe("warning");
    expect(hostStatTone(89.9)).toBe("warning");
    expect(hostStatTone(90)).toBe("danger");
    const cells = describeHostStats({
      ...SAMPLE,
      cpuPercent: 95,
      memory: { usedBytes: 72, totalBytes: 100 },
    });
    expect(cells.map((cell) => cell.tone)).toEqual(["danger", "warning", "warning", "normal"]);
  });

  it("disk percent is used / (used + available), as df shows it", () => {
    const [, , disk] = describeHostStats({
      ...SAMPLE,
      disk: { volume: "/", usedBytes: 80, availableBytes: 20, totalBytes: 110 },
    });
    expect(disk.text).toBe("80%");
  });

  it("tooltip numbers carry the full values", () => {
    const details = describeHostStats(SAMPLE).map((cell) => cell.detail);
    expect(details).toEqual([
      { key: "cpu", percent: "2.1%" },
      { key: "memory", used: "13.4", total: "32" },
      { key: "disk", used: "341", total: "460", volume: "/System/Volumes/Data" },
      { key: "network", rx: "32 KB", tx: "45 KB" },
    ]);
  });

  it("parts the host has not reported read as a dash", () => {
    expect(describeHostStats(null).map((cell) => cell.text)).toEqual(["–", "–", "–", "–"]);
    const baseline = describeHostStats({ ...SAMPLE, cpuPercent: null, network: null });
    expect(baseline.map((cell) => cell.text)).toEqual(["–", "42%", "74%", "–"]);
    expect(baseline[0].detail).toBeNull();
  });

  it("formats percents, gigabytes and rates", () => {
    expect(formatHostPercent(0)).toBe("0%");
    expect(formatHostPercent(9.96)).toBe("10%");
    expect(formatHostPercent(9.94)).toBe("9.9%");
    expect(formatHostPercent(100.4)).toBe("100%");
    expect(formatGigabytes(32 * GIB)).toBe("32");
    expect(formatGigabytes(459.7 * GIB)).toBe("460");
    expect(formatRateShort(0)).toBe("0B");
    expect(formatRateShort(512)).toBe("512B");
    expect(formatRateShort(1536 * 1024)).toBe("1.5M");
    expect(formatRateShort(2.26 * GIB)).toBe("2.3G");
    expect(formatRateLong(45 * 1024)).toBe("45 KB");
  });

  it("a baseline reading keeps the rates the row last showed", () => {
    const merged = mergeHostStatsSample(SAMPLE, {
      ...SAMPLE,
      sampledAtMs: 2,
      cpuPercent: null,
      network: null,
      memory: { usedBytes: 1, totalBytes: 2 },
    });
    expect(merged.cpuPercent).toBe(2.1);
    expect(merged.network).toEqual(SAMPLE.network);
    expect(merged.memory).toEqual({ usedBytes: 1, totalBytes: 2 });
  });

  it("a part the host gave up on reads as a dash for that reading and the next push restores it", () => {
    const timedOut = mergeHostStatsSample(SAMPLE, { ...SAMPLE, sampledAtMs: 2, memory: null });
    expect(describeHostStats(timedOut).map((cell) => cell.text)).toEqual([
      "2.1%",
      "–",
      "74%",
      "32K / 45K",
    ]);
    const next = mergeHostStatsSample(timedOut, { ...SAMPLE, sampledAtMs: 3 });
    expect(describeHostStats(next)[1]?.text).toBe("42%");
  });
});
