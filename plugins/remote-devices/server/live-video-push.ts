// H.264 packets to one app session (ADR-0076 §4: video drops, it never slows control). JPEG frames
// can replace each other (`live-push.ts`); video packets cannot: a P-frame only decodes on top of
// every packet since its keyframe. So while the session's transport holds more than the high-water
// mark a packet is dropped, and so is every later one of that device up to its next keyframe; the
// first drop asks the device for a keyframe. Nothing waits in the daemon, so RPC responses and
// input acks on the same socket sit behind at most the high-water mark of video.

/** Bytes queued on the app transport above which video packets are dropped (≈ 0.5 s at 4 Mbit/s). */
export const LIVE_VIDEO_HIGH_WATER_BYTES = 256 * 1024;
/** One keyframe request per device this often at most. */
export const LIVE_VIDEO_KEYFRAME_RETRY_MS = 500;

export interface LiveVideoPacketLike {
  deviceKey: string;
  keyframe: boolean;
  data: Uint8Array;
}

export interface LiveVideoPusherDeps<P extends LiveVideoPacketLike> {
  push(packet: P): void;
  /** Bytes queued on the session's transport; null when the transport cannot tell. */
  bufferedAmount(): number | null;
  /** Ask the device of `deviceKey` for a keyframe (`device.live.keyframe`). */
  requestKeyframe(deviceKey: string, reason: string): void;
  now?: () => number;
  highWaterBytes?: number;
}

export class LiveVideoPusher<P extends LiveVideoPacketLike> {
  /** Devices whose stream lost a packet here: drop until their next keyframe. */
  private readonly broken = new Set<string>();
  private readonly askedAtMs = new Map<string, number>();
  private stopped = false;
  /** Packets dropped (for the viewer's feedback and tests). */
  dropped = 0;
  /** Dropped packets per device since `takeDropped`. */
  private readonly droppedByDevice = new Map<string, number>();

  constructor(private readonly deps: LiveVideoPusherDeps<P>) {}

  offer(packet: P): void {
    if (this.stopped) return;
    const key = packet.deviceKey;
    if (this.broken.has(key) && !packet.keyframe) {
      this.drop(key, "dropped");
      return;
    }
    if (!this.hasRoom()) {
      this.broken.add(key);
      this.drop(key, "dropped");
      return;
    }
    this.broken.delete(key);
    this.deps.push(packet);
  }

  /** A viewer joined an H.264 stream mid-way: it needs a keyframe before anything decodes. */
  join(deviceKey: string): void {
    this.askedAtMs.delete(deviceKey);
    this.ask(deviceKey, "subscribe");
  }

  forget(deviceKey: string): void {
    this.broken.delete(deviceKey);
    this.askedAtMs.delete(deviceKey);
    this.droppedByDevice.delete(deviceKey);
  }

  takeDropped(deviceKey: string): number {
    const count = this.droppedByDevice.get(deviceKey) ?? 0;
    this.droppedByDevice.delete(deviceKey);
    return count;
  }

  stop(): void {
    this.stopped = true;
    this.broken.clear();
  }

  private drop(deviceKey: string, reason: string): void {
    this.dropped += 1;
    this.droppedByDevice.set(deviceKey, (this.droppedByDevice.get(deviceKey) ?? 0) + 1);
    this.ask(deviceKey, reason);
  }

  private ask(deviceKey: string, reason: string): void {
    const now = this.deps.now?.() ?? Date.now();
    const last = this.askedAtMs.get(deviceKey);
    if (last !== undefined && now - last < LIVE_VIDEO_KEYFRAME_RETRY_MS) return;
    this.askedAtMs.set(deviceKey, now);
    this.deps.requestKeyframe(deviceKey, reason);
  }

  private hasRoom(): boolean {
    const buffered = this.deps.bufferedAmount();
    return (
      buffered === null || buffered < (this.deps.highWaterBytes ?? LIVE_VIDEO_HIGH_WATER_BYTES)
    );
  }
}
