import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  SCREENCAST_ENDED_EVENT,
  SCREENCAST_FRAME_EVENT,
  TabScreencasts,
  jpegSize,
  type ScreencastGuest,
  type ScreencastWindow,
} from "./screencast.js";

// Spec 04 §27f: the tab's CDP screencast, at most 4 frames a second, only while watched.

/** A minimal baseline JPEG header: SOI, an APP0 segment, then SOF0 with the given size. */
function jpegBase64(width: number, height: number, tail = 0): string {
  const header = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00];
  const startOfFrame = [0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 0xff, width >> 8];
  const rest = [width & 0xff, 0x03, ...Array.from({ length: 11 }, () => 0), tail & 0xff];
  return Buffer.from([...header, ...startOfFrame, ...rest]).toString("base64");
}

class FakeGuest implements ScreencastGuest {
  readonly id = 7;
  destroyed = false;
  invalidated = 0;
  private messageListeners = new Set<(event: unknown, method: string, params: unknown) => void>();
  private destroyedListeners = new Set<() => void>();
  readonly debugger = {
    isAttached: () => true,
    sendCommand: async () => ({}),
    on: (
      _event: "message",
      listener: (event: unknown, method: string, params: unknown) => void,
    ) => {
      this.messageListeners.add(listener);
    },
    removeListener: (_event: "message", listener: (...args: never[]) => void) => {
      this.messageListeners.delete(listener as never);
    },
  };
  isDestroyed = () => this.destroyed;
  getURL = () => "http://localhost:5173/";
  getTitle = () => "Vite App";
  canGoBack = () => false;
  invalidate = () => {
    this.invalidated += 1;
  };
  once(_event: "destroyed", listener: () => void) {
    this.destroyedListeners.add(listener);
  }
  removeListener(_event: "destroyed", listener: () => void) {
    this.destroyedListeners.delete(listener);
  }
  /** A frame whose bytes differ per `content`; the same content repeats an unchanged paint. */
  emitFrame(sessionId: number, content = sessionId) {
    for (const listener of this.messageListeners)
      listener({}, "Page.screencastFrame", { data: jpegBase64(1280, 800, content), sessionId });
  }
  destroy() {
    this.destroyed = true;
    for (const listener of this.destroyedListeners) listener();
  }
  listenerCount() {
    return this.messageListeners.size;
  }
}

class FakeWindow implements ScreencastWindow {
  readonly id = 1;
  readonly sent: Array<{ channel: string; payload: unknown }> = [];
  isDestroyed = () => false;
  send(channel: string, payload: unknown) {
    this.sent.push({ channel, payload });
  }
  frames() {
    return this.sent.filter((entry) => entry.channel === SCREENCAST_FRAME_EVENT);
  }
}

describe("TabScreencasts", () => {
  let now = 10_000;
  let commands: Array<{ command: string; params?: Record<string, unknown> }>;
  let screencasts: TabScreencasts;

  beforeEach(() => {
    vi.useFakeTimers();
    now = 10_000;
    commands = [];
    screencasts = new TabScreencasts({
      now: () => now,
      send: async (_guest, command, params) => {
        commands.push({ command, params });
        return {};
      },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("starts a JPEG screencast capped at 1280 px and asks for a first frame", async () => {
    const guest = new FakeGuest();
    await screencasts.start({ browserId: "b1", guest, window: new FakeWindow() });
    expect(commands[0]).toEqual({
      command: "Page.startScreencast",
      params: { format: "jpeg", quality: 60, maxWidth: 1280, maxHeight: 1280, everyNthFrame: 1 },
    });
    expect(guest.invalidated).toBe(1);
  });

  test("acks every frame but forwards at most 4 a second, latest frame last", async () => {
    const guest = new FakeGuest();
    const window = new FakeWindow();
    await screencasts.start({ browserId: "b1", guest, window });
    for (let index = 1; index <= 20; index += 1) {
      guest.emitFrame(index);
      now += 50;
      await vi.advanceTimersByTimeAsync(50);
    }
    // 20 frames over 1 s: every one acked, about 4 forwarded.
    expect(commands.filter((entry) => entry.command === "Page.screencastFrameAck")).toHaveLength(
      20,
    );
    expect(window.frames().length).toBeGreaterThanOrEqual(4);
    expect(window.frames().length).toBeLessThanOrEqual(5);
    expect(window.frames()[0]?.payload).toMatchObject({
      browserId: "b1",
      seq: 1,
      mimeType: "image/jpeg",
      width: 1280,
      height: 800,
      url: "http://localhost:5173/",
      title: "Vite App",
    });
  });

  test("an unchanged repaint is not sent again; a still page gets a repaint each second", async () => {
    const guest = new FakeGuest();
    const window = new FakeWindow();
    await screencasts.start({ browserId: "b1", guest, window });
    guest.emitFrame(1, 7);
    now += 300;
    await vi.advanceTimersByTimeAsync(300);
    guest.emitFrame(2, 7);
    now += 300;
    await vi.advanceTimersByTimeAsync(300);
    expect(window.frames()).toHaveLength(1);
    const invalidatedBefore = guest.invalidated;
    now += 1_500;
    await vi.advanceTimersByTimeAsync(1_500);
    expect(guest.invalidated).toBeGreaterThan(invalidatedBefore);
  });

  test("stopping ends the screencast and no frame follows", async () => {
    const guest = new FakeGuest();
    const window = new FakeWindow();
    await screencasts.start({ browserId: "b1", guest, window });
    await screencasts.stop("b1");
    expect(commands.at(-1)?.command).toBe("Page.stopScreencast");
    expect(guest.listenerCount()).toBe(0);
    guest.emitFrame(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(window.frames()).toHaveLength(0);
  });

  test("a destroyed tab ends the stream and tells the window", async () => {
    const guest = new FakeGuest();
    const window = new FakeWindow();
    await screencasts.start({ browserId: "b1", guest, window });
    guest.destroy();
    expect(screencasts.isRunning("b1")).toBe(false);
    expect(window.sent).toContainEqual({
      channel: SCREENCAST_ENDED_EVENT,
      payload: { browserId: "b1", reason: "closed" },
    });
  });

  test("closing the window stops its streams", async () => {
    const guest = new FakeGuest();
    await screencasts.start({ browserId: "b1", guest, window: new FakeWindow() });
    screencasts.stopForWindow(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(screencasts.isRunning("b1")).toBe(false);
  });
});

test("jpegSize reads the frame size from the start-of-frame marker", () => {
  expect(jpegSize(jpegBase64(1280, 800))).toEqual({ width: 1280, height: 800 });
  expect(jpegSize(Buffer.from("not a jpeg").toString("base64"))).toBeNull();
});
