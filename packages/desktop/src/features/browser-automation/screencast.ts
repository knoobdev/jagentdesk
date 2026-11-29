import {
  BROWSER_VIEW_MAX_FPS,
  BROWSER_VIEW_MAX_FRAME_SIDE,
} from "@jagentdesk/protocol/browser-automation/rpc-schemas";

// Spec 04 §27f (ADR-0071): a client watching an agent's tab gets the tab's CDP screencast. JPEG,
// long side at most 1280 px, at most 4 frames a second, only while someone watches. Frames go to
// the window that asked (it forwards them to the daemon) and are never written anywhere.

export const SCREENCAST_FRAME_EVENT = "jagentdesk:event:browser-screencast-frame";
export const SCREENCAST_ENDED_EVENT = "jagentdesk:event:browser-screencast-ended";
const JPEG_QUALITY = 60;
const MIN_FRAME_INTERVAL_MS = Math.ceil(1000 / BROWSER_VIEW_MAX_FPS);
// A parked webview can stop compositing; with no frame for this long, ask for a repaint. The
// repainted frame is dropped when nothing changed.
const WATCHDOG_INTERVAL_MS = 1000;

export interface ScreencastFrame {
  browserId: string;
  seq: number;
  mimeType: "image/jpeg";
  dataBase64: string;
  width: number;
  height: number;
  url: string;
  title: string;
  canGoBack: boolean;
}

export interface ScreencastGuest {
  readonly id: number;
  readonly debugger: {
    isAttached(): boolean;
    sendCommand(command: string, params?: Record<string, unknown>): Promise<unknown>;
    on(
      event: "message",
      listener: (event: unknown, method: string, params: unknown) => void,
    ): unknown;
    removeListener(event: "message", listener: (...args: never[]) => void): unknown;
  };
  isDestroyed(): boolean;
  getURL(): string;
  getTitle(): string;
  canGoBack(): boolean;
  invalidate(): void;
  once(event: "destroyed", listener: () => void): unknown;
  removeListener(event: "destroyed", listener: () => void): unknown;
}

export interface ScreencastWindow {
  readonly id: number;
  isDestroyed(): boolean;
  send(channel: string, payload: unknown): void;
}

interface Running {
  guest: ScreencastGuest;
  window: ScreencastWindow;
  seq: number;
  lastSentAt: number;
  lastSentData: string | null;
  pending: { dataBase64: string } | null;
  timer: ReturnType<typeof setTimeout> | null;
  watchdog: ReturnType<typeof setInterval> | null;
  onMessage: (event: unknown, method: string, params: unknown) => void;
  onDestroyed: () => void;
}

export interface TabScreencastsOptions {
  now?: () => number;
  /** Sends a CDP command, attaching the debugger first when needed. */
  send(guest: ScreencastGuest, command: string, params?: Record<string, unknown>): Promise<unknown>;
}

export class TabScreencasts {
  private readonly running = new Map<string, Running>();
  private readonly now: () => number;
  private readonly send: TabScreencastsOptions["send"];

  constructor(options: TabScreencastsOptions) {
    this.now = options.now ?? Date.now;
    this.send = options.send;
  }

  isRunning(browserId: string): boolean {
    return this.running.has(browserId);
  }

  async start(input: {
    browserId: string;
    guest: ScreencastGuest;
    window: ScreencastWindow;
  }): Promise<void> {
    const existing = this.running.get(input.browserId);
    if (existing && existing.guest === input.guest && existing.window === input.window) return;
    if (existing) await this.stop(input.browserId);
    const { browserId, guest, window } = input;
    const running: Running = {
      guest,
      window,
      seq: 0,
      lastSentAt: 0,
      lastSentData: null,
      pending: null,
      timer: null,
      watchdog: null,
      onMessage: (_event, method, params) => {
        if (method !== "Page.screencastFrame") return;
        this.receiveFrame(browserId, running, params);
      },
      onDestroyed: () => {
        if (this.running.get(browserId) !== running) return;
        this.clear(browserId, running);
        if (!window.isDestroyed())
          window.send(SCREENCAST_ENDED_EVENT, { browserId, reason: "closed" });
      },
    };
    this.running.set(browserId, running);
    guest.debugger.on("message", running.onMessage);
    guest.once("destroyed", running.onDestroyed);
    try {
      await this.send(guest, "Page.startScreencast", {
        format: "jpeg",
        quality: JPEG_QUALITY,
        maxWidth: BROWSER_VIEW_MAX_FRAME_SIDE,
        maxHeight: BROWSER_VIEW_MAX_FRAME_SIDE,
        everyNthFrame: 1,
      });
      // A still page paints no new frame on its own: ask for one so the viewer sees it now.
      if (!guest.isDestroyed()) guest.invalidate();
      running.watchdog = setInterval(() => {
        if (guest.isDestroyed() || this.now() - running.lastSentAt < WATCHDOG_INTERVAL_MS) return;
        guest.invalidate();
      }, WATCHDOG_INTERVAL_MS);
    } catch (error) {
      if (this.running.get(browserId) === running) this.clear(browserId, running);
      throw error;
    }
  }

  async stop(browserId: string): Promise<void> {
    const running = this.running.get(browserId);
    if (!running) return;
    this.clear(browserId, running);
    if (running.guest.isDestroyed()) return;
    await this.send(running.guest, "Page.stopScreencast").catch(() => undefined);
  }

  /** The window closed or reloaded: its streams have no one to go to. */
  stopForWindow(windowId: number): void {
    for (const [browserId, running] of this.running) {
      if (running.window.id === windowId) void this.stop(browserId);
    }
  }

  private receiveFrame(browserId: string, running: Running, params: unknown): void {
    const frame = readScreencastFrame(params);
    if (!frame) return;
    // Ack every frame at once so Chromium keeps producing them; the rate limit drops extras here.
    if (!running.guest.isDestroyed()) {
      void this.send(running.guest, "Page.screencastFrameAck", {
        sessionId: frame.sessionId,
      }).catch(() => undefined);
    }
    running.pending = { dataBase64: frame.data };
    if (running.timer) return;
    const wait = running.lastSentAt + MIN_FRAME_INTERVAL_MS - this.now();
    if (wait <= 0) {
      this.flush(browserId, running);
      return;
    }
    running.timer = setTimeout(() => {
      running.timer = null;
      this.flush(browserId, running);
    }, wait);
  }

  private flush(browserId: string, running: Running): void {
    if (this.running.get(browserId) !== running || !running.pending) return;
    const { dataBase64 } = running.pending;
    running.pending = null;
    if (running.window.isDestroyed() || running.guest.isDestroyed()) return;
    if (dataBase64 === running.lastSentData) {
      // Unchanged repaint (the watchdog's): nothing new for the viewer.
      running.lastSentAt = this.now();
      return;
    }
    const size = jpegSize(dataBase64);
    if (!size) return;
    running.lastSentAt = this.now();
    running.lastSentData = dataBase64;
    running.seq += 1;
    const out: ScreencastFrame = {
      browserId,
      seq: running.seq,
      mimeType: "image/jpeg",
      dataBase64,
      width: size.width,
      height: size.height,
      url: running.guest.getURL(),
      title: running.guest.getTitle(),
      canGoBack: running.guest.canGoBack(),
    };
    running.window.send(SCREENCAST_FRAME_EVENT, out);
  }

  private clear(browserId: string, running: Running): void {
    this.running.delete(browserId);
    if (running.timer) clearTimeout(running.timer);
    if (running.watchdog) clearInterval(running.watchdog);
    running.timer = null;
    running.watchdog = null;
    running.pending = null;
    running.guest.debugger.removeListener("message", running.onMessage);
    running.guest.removeListener("destroyed", running.onDestroyed);
  }
}

function readScreencastFrame(params: unknown): { data: string; sessionId: number } | null {
  if (typeof params !== "object" || params === null) return null;
  const record = params as Record<string, unknown>;
  if (typeof record.data !== "string" || typeof record.sessionId !== "number") return null;
  return { data: record.data, sessionId: record.sessionId };
}

/** Width and height from a base64 JPEG's start-of-frame marker. */
export function jpegSize(dataBase64: string): { width: number; height: number } | null {
  // The SOF marker sits after the headers; Chromium's frames carry it within the first few KB.
  const head = Buffer.from(dataBase64.slice(0, 64 * 1024 - ((64 * 1024) % 4)), "base64");
  if (head[0] !== 0xff || head[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 < head.length) {
    if (head[offset] !== 0xff) return null;
    const marker = head[offset + 1];
    const length = head.readUInt16BE(offset + 2);
    const isStartOfFrame =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isStartOfFrame) {
      const height = head.readUInt16BE(offset + 5);
      const width = head.readUInt16BE(offset + 7);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    offset += 2 + length;
  }
  return null;
}
