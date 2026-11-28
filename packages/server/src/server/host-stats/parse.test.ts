import { describe, expect, it } from "vitest";
import {
  cpuPercentBetween,
  diskFromStatfs,
  memoryFromTotals,
  networkRateBetween,
  parseDfMountPoint,
  parseNetstatE,
  parseNetstatIb,
  parseProcMeminfo,
  parseProcNetDev,
  parseVmStat,
  sumCpuTimes,
} from "./parse.js";

const VM_STAT = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                               18101.
Pages active:                            365794.
Pages inactive:                          363152.
Pages speculative:                          962.
Pages throttled:                              0.
Pages wired down:                        292781.
Pages purgeable:                              2.
"Translation faults":               16450097945.
Pages copy-on-write:                  621413539.
File-backed pages:                       203138.
Anonymous pages:                         526770.
Pages stored in compressor:             3475904.
Pages occupied by compressor:           1016902.
Decompressions:                      4197200921.
`;

const PROC_MEMINFO = `MemTotal:       16303428 kB
MemFree:          612340 kB
MemAvailable:    9876544 kB
Buffers:          204800 kB
Cached:          8123456 kB
SwapCached:            0 kB
`;

const PROC_NET_DEV = `Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 9999999   12345    0    0    0     0          0         0  9999999   12345    0    0    0     0       0          0
  eth0: 1000000    2000    0    0    0     0          0         0   300000    1500    0    0    0     0       0          0
 wlan0:   50000     100    0    0    0     0          0         0     7000      80    0    0    0     0       0          0
`;

const NETSTAT_IB = `Name       Mtu   Network       Address            Ipkts Ierrs     Ibytes    Opkts Oerrs     Obytes  Coll
lo0        16384 <Link#1>                      67979904     0 100478268651 67979904     0 100478268651     0
lo0        16384 127           127.0.0.1       67979904     - 100478268651 67979904     - 100478268651     -
gif0*      1280  <Link#2>                             0     0          0        0     0          0     0
en0        1500  <Link#11>   aa:bb:cc:dd:ee:ff  1234567     0 5000000000   234567     0  700000000     0
en0        1500  192.168.1     192.168.1.20     1234567     - 5000000000   234567     -  700000000     -
en0        1500  fe80::1%en0 fe80:b::1          1234567     - 5000000000   234567     -  700000000     -
utun3      1380  <Link#20>                          100     0      40000       90     0      30000     0
`;

const NETSTAT_E = `Interface Statistics

                           Received            Sent

Bytes                    1234567890      987654321
Unicast packets             1234567         987654
Non-unicast packets            1234            987
`;

const NETSTAT_E_FR = `Statistiques de l'interface

                           Reçus            Envoyés

Octets                    5550000         4440000
Paquets unicast             1234567         987654
`;

describe("cpu", () => {
  it("sums every core and computes the busy share between two readings", () => {
    const before = sumCpuTimes([
      { times: { user: 100, nice: 0, sys: 50, idle: 850, irq: 0 } },
      { times: { user: 200, nice: 0, sys: 100, idle: 700, irq: 0 } },
    ]);
    const after = sumCpuTimes([
      { times: { user: 130, nice: 0, sys: 60, idle: 1010, irq: 0 } },
      { times: { user: 220, nice: 0, sys: 110, idle: 870, irq: 0 } },
    ]);
    expect(before).toEqual({ total: 2000, idle: 1550 });
    expect(after).toEqual({ total: 2400, idle: 1880 });
    // 400 ticks passed, 330 idle → 70 busy.
    expect(cpuPercentBetween(before, after)).toBeCloseTo(17.5, 5);
  });

  it("is null when no time passed", () => {
    const same = { total: 10, idle: 5 };
    expect(cpuPercentBetween(same, same)).toBeNull();
  });
});

describe("memory", () => {
  it("macOS: active + wired + compressor pages times the page size", () => {
    const total = 32 * 1024 ** 3;
    const usage = parseVmStat(VM_STAT, total);
    expect(usage).toEqual({
      usedBytes: (365794 + 292781 + 1016902) * 16384,
      totalBytes: total,
    });
  });

  it("macOS: null when vm_stat output is not recognised", () => {
    expect(parseVmStat("garbage", 1024)).toBeNull();
  });

  it("Linux: MemTotal − MemAvailable", () => {
    expect(parseProcMeminfo(PROC_MEMINFO)).toEqual({
      usedBytes: (16303428 - 9876544) * 1024,
      totalBytes: 16303428 * 1024,
    });
  });

  it("Linux: null without MemAvailable", () => {
    expect(parseProcMeminfo("MemTotal: 100 kB\n")).toBeNull();
  });

  it("Windows: total − available physical", () => {
    expect(memoryFromTotals(16_000, 6_000)).toEqual({ usedBytes: 10_000, totalBytes: 16_000 });
  });
});

describe("network", () => {
  it("Linux: sums receive and transmit bytes of every interface except lo", () => {
    expect(parseProcNetDev(PROC_NET_DEV)).toEqual({ rxBytes: 1_050_000, txBytes: 307_000 });
  });

  it("macOS: one Link row per interface, loopback left out", () => {
    expect(parseNetstatIb(NETSTAT_IB)).toEqual({
      rxBytes: 5_000_000_000 + 40_000,
      txBytes: 700_000_000 + 30_000,
    });
  });

  it("Windows: the bytes row of netstat -e, in any language", () => {
    expect(parseNetstatE(NETSTAT_E)).toEqual({ rxBytes: 1_234_567_890, txBytes: 987_654_321 });
    expect(parseNetstatE(NETSTAT_E_FR)).toEqual({ rxBytes: 5_550_000, txBytes: 4_440_000 });
  });

  it("rate is bytes per second over the elapsed time", () => {
    const rate = networkRateBetween(
      { rxBytes: 1_000, txBytes: 5_000 },
      { rxBytes: 65_000, txBytes: 95_000 },
      2_000,
    );
    expect(rate).toEqual({ rxBytesPerSec: 32_000, txBytesPerSec: 45_000 });
  });

  it("a counter that went backwards reads as zero, not negative", () => {
    const rate = networkRateBetween(
      { rxBytes: 9_000, txBytes: 9_000 },
      { rxBytes: 1_000, txBytes: 11_000 },
      1_000,
    );
    expect(rate).toEqual({ rxBytesPerSec: 0, txBytesPerSec: 2_000 });
  });
});

describe("disk", () => {
  it("statfs: used = blocks − free, available for users, total", () => {
    expect(diskFromStatfs({ bsize: 4096, blocks: 1000, bfree: 300, bavail: 250 })).toEqual({
      usedBytes: 700 * 4096,
      availableBytes: 250 * 4096,
      totalBytes: 1000 * 4096,
    });
  });

  it("df -P: the mount point of the daemon home's volume, spaces kept", () => {
    expect(
      parseDfMountPoint(`Filesystem   512-blocks      Used Available Capacity  Mounted on
/dev/disk3s5  965595304 783641480  95046128    90%    /System/Volumes/Data
`),
    ).toBe("/System/Volumes/Data");
    expect(
      parseDfMountPoint(`Filesystem 1024-blocks Used Available Capacity Mounted on
/dev/sdb1 100 50 50 50% /media/My Disk
`),
    ).toBe("/media/My Disk");
  });
});
