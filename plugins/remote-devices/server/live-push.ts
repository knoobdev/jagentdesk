// Live frames to one app session, newest wins (ADR-0074 §2). The device paces itself on the
// daemon's acks, but the daemon → app leg has its own link: a phone on a slow network, or the
// relay. Pushing every frame there queues them in the daemon's socket buffer and in the relay,
// so the picture falls further behind with every second and the buffers keep growing. While the
// session's transport holds more than the high-water mark, the newest frame per device waits
// and replaces the one waiting before it.


/** Bytes queued on the app transport above which live frames wait (about 2–4 frames). */
export const LIVE_PUSH_HIGH_WATER_BYTES = 512 * 1024;
const RETRY_MS = 25;

export interface LiveFramePusherDeps<T extends { deviceKey: string }> {
  push(frame: T): void;
  /** Bytes queued on the session's transport; null when the transport cannot tell. */
  bufferedAmount(): number | null;
  highWaterBytes?: number;
  retryMs?: number;
}

/** Newest-wins per device for JPEG frames and pointer positions. */
export class LiveFramePusher<T extends { deviceKey: string }> {
  private readonly waiting = new Map<string, T>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  /** Frames replaced before they could be pushed (for tests and logs). */
  dropped = 0;

  constructor(private readonly deps: LiveFramePusherDeps<T>) {}

  offer(frame: T): void {
    if (this.stopped) return;
    if (this.waiting.size === 0 && this.hasRoom()) {
      this.deps.push(frame);
      return;
    }
    if (this.waiting.has(frame.deviceKey)) this.dropped += 1;
    this.waiting.delete(frame.deviceKey);
    this.waiting.set(frame.deviceKey, frame);
    this.schedule();
  }

  /** Forgets a waiting frame of a device whose view stopped. */
  forget(deviceKey: string): void {
    this.waiting.delete(deviceKey);
  }

  stop(): void {
    this.stopped = true;
    this.waiting.clear();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private hasRoom(): boolean {
    const buffered = this.deps.bufferedAmount();
    return buffered === null || buffered < (this.deps.highWaterBytes ?? LIVE_PUSH_HIGH_WATER_BYTES);
  }

  private schedule(): void {
    if (this.timer || this.stopped) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flush();
    }, this.deps.retryMs ?? RETRY_MS);
  }

  private flush(): void {
    while (this.waiting.size > 0 && this.hasRoom()) {
      const [key, frame] = this.waiting.entries().next().value as [string, T];
      this.waiting.delete(key);
      this.deps.push(frame);
    }
    if (this.waiting.size > 0) this.schedule();
  }
}
