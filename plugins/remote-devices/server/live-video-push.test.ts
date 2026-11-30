import { describe, expect, it } from "vitest";
import {
  LIVE_VIDEO_HIGH_WATER_BYTES,
  LIVE_VIDEO_HOLD_LATENCY_MS,
  LIVE_VIDEO_HOLD_MS,
  LIVE_VIDEO_KEYFRAME_RETRY_MS,
  LiveVideoPusher,
} from "./live-video-push.js";

interface Packet {
  deviceKey: string;
  seq: number;
  keyframe: boolean;
  data: Uint8Array;
}

function packet(deviceKey: string, seq: number, keyframe = false): Packet {
  return { deviceKey, seq, keyframe, data: new Uint8Array([seq]) };
}

function setup() {
  const state = { buffered: 0, now: 0 };
  const pushed: string[] = [];
  const asks: string[] = [];
  const pusher = new LiveVideoPusher<Packet>({
    push: (p) => pushed.push(`${p.deviceKey}:${p.seq}`),
    bufferedAmount: () => state.buffered,
    requestKeyframe: (key, reason) => asks.push(`${key}:${reason}`),
    now: () => state.now,
  });
  return { state, pushed, asks, pusher };
}

describe("LiveVideoPusher", () => {
  it("passes every packet through while the transport keeps up", () => {
    const { pushed, asks, pusher } = setup();
    pusher.offer(packet("d1", 0, true));
    pusher.offer(packet("d1", 1));
    pusher.offer(packet("d1", 2));
    expect(pushed).toEqual(["d1:0", "d1:1", "d1:2"]);
    expect(asks).toEqual([]);
  });

  it("drops under backpressure until the next keyframe and asks for one once", () => {
    const { state, pushed, asks, pusher } = setup();
    pusher.offer(packet("d1", 0, true));
    state.buffered = LIVE_VIDEO_HIGH_WATER_BYTES;
    pusher.offer(packet("d1", 1));
    state.buffered = 0;
    // The transport drained, but a P-frame after a gap cannot decode.
    pusher.offer(packet("d1", 2));
    pusher.offer(packet("d1", 3));
    expect(asks).toEqual(["d1:dropped"]);
    pusher.offer(packet("d1", 4, true));
    pusher.offer(packet("d1", 5));
    expect(pushed).toEqual(["d1:0", "d1:4", "d1:5"]);
    expect(pusher.dropped).toBe(3);
    expect(pusher.takeDropped("d1")).toBe(3);
    expect(pusher.takeDropped("d1")).toBe(0);
  });

  it("asks again after the retry interval when no keyframe came", () => {
    const { state, asks, pusher } = setup();
    state.buffered = LIVE_VIDEO_HIGH_WATER_BYTES;
    pusher.offer(packet("d1", 0));
    state.now = LIVE_VIDEO_KEYFRAME_RETRY_MS - 1;
    pusher.offer(packet("d1", 1));
    state.now = LIVE_VIDEO_KEYFRAME_RETRY_MS;
    pusher.offer(packet("d1", 2));
    expect(asks).toEqual(["d1:dropped", "d1:dropped"]);
  });

  it("one device's loss does not drop another's packets", () => {
    const { state, pushed, pusher } = setup();
    state.buffered = LIVE_VIDEO_HIGH_WATER_BYTES;
    pusher.offer(packet("d1", 1));
    state.buffered = 0;
    pusher.offer(packet("d2", 1));
    pusher.offer(packet("d1", 2));
    expect(pushed).toEqual(["d2:1"]);
  });

  it("a joining viewer asks for a keyframe at once", () => {
    const { asks, pusher } = setup();
    pusher.join("d1");
    expect(asks).toEqual(["d1:subscribe"]);
  });

  it("does nothing after stop", () => {
    const { pushed, pusher } = setup();
    pusher.stop();
    pusher.offer(packet("d1", 0, true));
    expect(pushed).toEqual([]);
  });

  it("holds a lagging viewer's video so the link drains, then resumes at a keyframe", () => {
    const { state, pushed, asks, pusher } = setup();
    pusher.offer(packet("d1", 0, true));
    pusher.congestion("d1", LIVE_VIDEO_HOLD_LATENCY_MS - 1);
    pusher.offer(packet("d1", 1));
    pusher.congestion("d1", LIVE_VIDEO_HOLD_LATENCY_MS + 500);
    expect(pusher.holding("d1")).toBe(true);
    pusher.offer(packet("d1", 2, true));
    pusher.offer(packet("d1", 3));
    state.now = LIVE_VIDEO_HOLD_MS;
    pusher.offer(packet("d1", 4));
    expect(asks).toEqual(["d1:resume"]);
    pusher.offer(packet("d1", 5, true));
    expect(pushed).toEqual(["d1:0", "d1:1", "d1:5"]);
    expect(pusher.takeDropped("d1")).toBe(3);
  });
});
