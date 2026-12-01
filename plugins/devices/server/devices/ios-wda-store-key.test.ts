import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import pino from "pino";
import { afterEach, describe, expect, it } from "vitest";
import type { GoIos } from "./go-ios.js";
import { IOS_UDID_PREFIX, IosDevice, type IosTunnelAgent, iosStoreKey } from "./ios.js";
import { PhysicalDeviceStore } from "./store.js";

const UDID = "00008110-000000000000001E";
const NOW = 1_796_000_000_000;
const BUNDLE = "dev.jagentdesk.wda.0123456789abcdef0123.xctrunner";

let home: string | null = null;

afterEach(async () => {
  if (home) await rm(home, { recursive: true, force: true });
  home = null;
});

function fakeGoIos(apps: string[]): GoIos {
  return {
    info: async () => ({ DeviceName: "Test iPhone" }),
    developerMode: async () => true,
    userApps: async () => apps,
  } as unknown as GoIos;
}

async function deviceWithStoredWda(apps: string[]): Promise<IosDevice> {
  home = await mkdtemp(path.join(tmpdir(), "jad-ios-wda-key-"));
  const store = new PhysicalDeviceStore(home);
  await store.load();
  // The hub stores the record under the protocol id ("ios:<udid>"), as signWda does.
  await store.setWda(
    IOS_UDID_PREFIX + UDID,
    {
      bundleId: BUNDLE,
      accountId: "acc_a1b2c3",
      expiresAt_ms: NOW + 86_400_000,
      installedAt_ms: NOW,
    },
    NOW,
  );
  // The backend is created with the bare udid, as describeIos does.
  return new IosDevice(UDID, 18, {
    goIos: fakeGoIos(apps),
    tunnel: {} as IosTunnelAgent,
    store,
    logger: pino({ level: "silent" }),
    developerImageDir: path.join(home, "ddi"),
  });
}

describe('iOS WDA record lookup (Enable touch → "Touch is not on for this device yet")', () => {
  it("maps a bare udid to the store key the hub writes", () => {
    expect(iosStoreKey(UDID)).toBe(`ios:${UDID}`);
    expect(iosStoreKey(`ios:${UDID}`)).toBe(`ios:${UDID}`);
  });

  it("sees the WDA the hub stored under ios:<udid> and reports the device ready", async () => {
    const device = await deviceWithStoredWda([BUNDLE]);
    const probe = await device.probe(NOW);
    expect(device.wdaInstalled).toBe(true);
    expect(probe.readiness).toBe("ready");
  });

  it("still asks for WDA when the app is gone from the phone", async () => {
    const device = await deviceWithStoredWda([]);
    const probe = await device.probe(NOW);
    expect(device.wdaInstalled).toBe(false);
    expect(probe.readiness).toBe("needs_wda");
  });
});
