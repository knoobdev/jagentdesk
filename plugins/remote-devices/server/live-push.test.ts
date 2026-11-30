import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveFramePusher } from "./live-push.js";
import type { LiveFrame } from "./service.js";

function frame(deviceKey: string, seq: number): LiveFrame {
  return {
    deviceKey,
    streamId: `lv_${deviceKey}`,
    seq,
    width: 10,
    height: 10,
    sourceWidth: 20,
    sourceHeight: 20,
    jpeg: new Uint8Array([seq]),
  };
}

describe("LiveFramePusher", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("pushes at once while the app transport keeps up", () => {
    const pushed: number[] = [];
    const pusher = new LiveFramePusher({
      push: (f) => pushed.push(f.seq),
      bufferedAmount: () => 0,
    });
    pusher.offer(frame("d1", 1));
    pusher.offer(frame("d1", 2));
    expect(pushed).toEqual([1, 2]);
  });

  it("keeps only the newest frame per device while the transport is backed up", () => {
    const pushed: string[] = [];
    let buffered = 2 * 1024 * 1024;
    const pusher = new LiveFramePusher({
      push: (f) => pushed.push(`${f.deviceKey}:${f.seq}`),
      bufferedAmount: () => buffered,
    });
    pusher.offer(frame("d1", 1));
    pusher.offer(frame("d1", 2));
    pusher.offer(frame("d2", 7));
    pusher.offer(frame("d1", 3));
    vi.advanceTimersByTime(100);
    expect(pushed).toEqual([]);
    buffered = 0;
    vi.advanceTimersByTime(30);
    expect(pushed).toEqual(["d2:7", "d1:3"]);
    expect(pusher.dropped).toBe(2);
  });

  it("drops waiting frames when the view or the session stops", () => {
    const pushed: number[] = [];
    let buffered = 2 * 1024 * 1024;
    const pusher = new LiveFramePusher({
      push: (f) => pushed.push(f.seq),
      bufferedAmount: () => buffered,
    });
    pusher.offer(frame("d1", 1));
    pusher.forget("d1");
    pusher.offer(frame("d2", 2));
    pusher.stop();
    buffered = 0;
    vi.advanceTimersByTime(100);
    pusher.offer(frame("d2", 3));
    expect(pushed).toEqual([]);
  });

  it("pushes when the transport cannot report its queue", () => {
    const pushed: number[] = [];
    const pusher = new LiveFramePusher({
      push: (f) => pushed.push(f.seq),
      bufferedAmount: () => null,
    });
    pusher.offer(frame("d1", 1));
    expect(pushed).toEqual([1]);
  });
});
