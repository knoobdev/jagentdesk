import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PhysicalDeviceHub } from "../devices/hub.js";
import type { SimSnapshot, SimulatorService } from "./simulator-service.js";
import { SimulatorStreams } from "./simulator-streams.js";

// The Sims screen subscribes with `void subscribeFleet(...)`. A first sweep that rejected (the
// device hub's store unreadable) was nobody's rejection, and the daemon stops on those.

const EMPTY: SimSnapshot = {
  availability: { simctl: true, idb: false, maestro: false, xcode: true },
  devices: [],
};

function service(list: () => Promise<SimSnapshot>): SimulatorService {
  return { list } as unknown as SimulatorService;
}

function hubFailingOnce(): PhysicalDeviceHub {
  let calls = 0;
  return {
    watchFleet: () => () => {},
    availability: async () => {
      calls += 1;
      if (calls === 1) throw new Error("devices.json: Unexpected end of JSON input");
      return { adb: false, goIos: false, ffmpeg: false };
    },
    list: async () => [],
  } as unknown as PhysicalDeviceHub;
}

describe("SimulatorStreams.subscribeFleet", () => {
  const unhandled: unknown[] = [];
  const record = (reason: unknown) => unhandled.push(reason);

  beforeEach(() => {
    unhandled.length = 0;
    process.on("unhandledRejection", record);
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  });

  afterEach(() => {
    process.off("unhandledRejection", record);
    vi.useRealTimers();
  });

  it("reports a failed first sweep and retries it on the next one", async () => {
    const errors: unknown[] = [];
    const streams = new SimulatorStreams(
      service(async () => EMPTY),
      hubFailingOnce(),
      (error) => errors.push(error),
    );
    const emitted: SimSnapshot[] = [];

    void streams.subscribeFleet("sub-1", (snapshot) => emitted.push(snapshot));
    await new Promise((resolve) => setImmediate(resolve));

    expect(unhandled).toEqual([]);
    expect(errors).toHaveLength(1);
    expect(emitted).toHaveLength(0);

    vi.advanceTimersByTime(2_500);
    await new Promise((resolve) => setImmediate(resolve));
    expect(emitted).toHaveLength(1);
    expect(emitted[0]?.availability).toMatchObject({ physical: { adb: false } });
    streams.disposeAll();
  });

  it("reports a lasting failure once, again after a success or when it changes", async () => {
    const results: Array<Error | null> = [
      new Error("xcrun: error: unable to find simctl"),
      new Error("xcrun: error: unable to find simctl"),
      new Error("xcrun: error: unable to find simctl"),
      null,
      new Error("xcrun: error: unable to find simctl"),
      new Error("simctl list timed out"),
    ];
    const errors: string[] = [];
    const streams = new SimulatorStreams(
      service(async () => {
        const next = results.shift();
        if (next) throw next;
        return EMPTY;
      }),
      null,
      (error) => errors.push(String(error)),
    );
    const settle = () => new Promise((resolve) => setImmediate(resolve));

    // Two subscribers hit the same broken simctl: one warning.
    void streams.subscribeFleet("sub-a", () => {});
    await settle();
    void streams.subscribeFleet("sub-b", () => {});
    await settle();
    streams.unsubscribeFleet("sub-b");
    vi.advanceTimersByTime(2_500); // still failing
    await settle();
    expect(errors).toEqual(["Error: xcrun: error: unable to find simctl"]);

    vi.advanceTimersByTime(2_500); // works
    await settle();
    vi.advanceTimersByTime(2_500); // fails again after a success
    await settle();
    vi.advanceTimersByTime(2_500); // fails differently
    await settle();
    expect(errors).toEqual([
      "Error: xcrun: error: unable to find simctl",
      "Error: xcrun: error: unable to find simctl",
      "Error: simctl list timed out",
    ]);
    expect(unhandled).toEqual([]);
    streams.disposeAll();
  });

  it("stops pushing once the subscriber left, even for a sweep already running", async () => {
    let release: (snapshot: SimSnapshot) => void = () => {};
    const streams = new SimulatorStreams(
      service(
        () =>
          new Promise<SimSnapshot>((resolve) => {
            release = resolve;
          }),
      ),
      null,
    );
    const emitted: SimSnapshot[] = [];
    const subscribed = streams.subscribeFleet("sub-2", (snapshot) => emitted.push(snapshot));
    streams.unsubscribeFleet("sub-2");
    release(EMPTY);
    await subscribed;
    expect(emitted).toEqual([]);
  });
});
