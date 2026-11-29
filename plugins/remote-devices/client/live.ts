import { useEffect, useRef, useState } from "react";
import type { RemoteDevicesApi } from "./api";
import { errorMessage } from "./api";
import type { RemoteDeviceLiveFrame } from "./types";

// Live view frames (spec 45.2, ADR-0072 §5): JPEG ≤ 4 fps, only while something shows them. The
// daemon keeps one stream per (session, device), so the device page and the grid share it here:
// the stream runs at the highest rate any viewer asked for and stops with the last viewer.

/** Device page Screen tab. */
export const SCREEN_FPS = 4;
/** Grid thumbnails: one frame every 2 s (spec 45.2). */
export const GRID_FPS = 0.5;

type Listener = (frame: RemoteDeviceLiveFrame) => void;
type ErrorListener = (message: string) => void;

interface Stream {
  viewers: Map<number, { fps: number; onFrame: Listener; onError: ErrorListener }>;
  fps: number;
  last: RemoteDeviceLiveFrame | null;
  /** When the stream was (re)started or last delivered a frame. */
  aliveAtMs: number;
}

/**
 * A device sends a frame at least every 2 s while a stream runs, even when the screen is still. A
 * stream that goes quiet longer than this ended on the daemon side (device reconnected, the
 * control session was replaced) and is started again.
 */
export function staleAfterMs(fps: number): number {
  return Math.max(6_000, 3_000 / Math.max(fps, 0.1));
}
const WATCHDOG_MS = 2_000;

interface LiveHub {
  streams: Map<string, Stream>;
  stopPush: () => void;
  watchdog: ReturnType<typeof setInterval> | null;
}

const hubs = new WeakMap<RemoteDevicesApi, LiveHub>();
let nextViewer = 1;

function hubFor(api: RemoteDevicesApi): LiveHub {
  let hub = hubs.get(api);
  if (hub) return hub;
  const streams = new Map<string, Stream>();
  const stopPush = api.subscribe((message) => {
    if (message.type !== "remote_devices.live.frame") return;
    const frame = message.payload as RemoteDeviceLiveFrame;
    const stream = streams.get(frame.key);
    if (!stream) return;
    stream.last = frame;
    stream.aliveAtMs = Date.now();
    for (const viewer of stream.viewers.values()) viewer.onFrame(frame);
  });
  hub = { streams, stopPush, watchdog: null };
  hubs.set(api, hub);
  return hub;
}

function ensureWatchdog(api: RemoteDevicesApi, hub: LiveHub): void {
  if (hub.watchdog) return;
  hub.watchdog = setInterval(() => {
    if (hub.streams.size === 0) {
      if (hub.watchdog) clearInterval(hub.watchdog);
      hub.watchdog = null;
      return;
    }
    const now = Date.now();
    for (const [key, stream] of hub.streams) {
      if (stream.fps > 0 && now - stream.aliveAtMs > staleAfterMs(stream.fps)) {
        stream.fps = 0;
        start(api, key, stream);
      }
    }
  }, WATCHDOG_MS);
}

function desiredFps(stream: Stream): number {
  let fps = 0;
  for (const viewer of stream.viewers.values()) fps = Math.max(fps, viewer.fps);
  return fps;
}

function start(api: RemoteDevicesApi, key: string, stream: Stream): void {
  const fps = desiredFps(stream);
  if (fps === stream.fps) return;
  stream.fps = fps;
  stream.aliveAtMs = Date.now();
  void api
    .call("remote_devices.live.start.request", { key, maxFps: fps })
    .then(() => undefined)
    .catch((error: unknown) => {
      stream.fps = 0;
      for (const viewer of stream.viewers.values()) viewer.onError(errorMessage(error));
    });
}

/** Starts (or joins) the live stream of `key`. Returns the release function. */
export function watchDevice(
  api: RemoteDevicesApi,
  key: string,
  fps: number,
  onFrame: Listener,
  onError: ErrorListener,
): () => void {
  const hub = hubFor(api);
  let stream = hub.streams.get(key);
  if (!stream) {
    stream = { viewers: new Map(), fps: 0, last: null, aliveAtMs: 0 };
    hub.streams.set(key, stream);
  }
  const id = nextViewer++;
  stream.viewers.set(id, { fps, onFrame, onError });
  if (stream.last) onFrame(stream.last);
  start(api, key, stream);
  ensureWatchdog(api, hub);
  const held = stream;
  return () => {
    held.viewers.delete(id);
    if (held.viewers.size > 0) {
      start(api, key, held);
      return;
    }
    hub.streams.delete(key);
    void api.call("remote_devices.live.stop.request", { key }).catch(() => {});
  };
}

export interface LiveState {
  frame: RemoteDeviceLiveFrame | null;
  error: string | null;
}

/** The latest frame of `key` while `active`; null `api` or key → nothing. */
export function useLiveFrames(
  api: RemoteDevicesApi | null,
  key: string | null,
  fps: number,
  active: boolean,
): LiveState {
  const [state, setState] = useState<LiveState>({ frame: null, error: null });
  const fpsRef = useRef(fps);
  fpsRef.current = fps;
  useEffect(() => {
    if (!api || !key || !active) return undefined;
    setState((current) => (current.frame?.key === key ? current : { frame: null, error: null }));
    return watchDevice(
      api,
      key,
      fpsRef.current,
      (frame) => setState({ frame, error: null }),
      (error) => setState((current) => ({ ...current, error })),
    );
  }, [active, api, key]);
  return state;
}

export function frameUri(frame: RemoteDeviceLiveFrame): string {
  return `data:image/jpeg;base64,${frame.jpegBase64}`;
}
