import { useEffect, useRef, useState } from "react";
import type { RemoteDevicesApi } from "./api";
import { errorMessage } from "./api";
import type { RemoteDeviceLiveFrame } from "./types";
import type { LiveCodec, VideoPacket } from "../../../packages/app/src/plugins/builtin/host-api";

// Type-only imports from the host API: this module stays free of the app at runtime, so its unit
// tests do not load every built-in through the host API.
function decodeBase64(base64: string): Uint8Array {
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

// Live view (spec 45.2, ADR-0074 §2, ADR-0076): only while something shows it. The daemon keeps one
// stream per (session, device), so the device page and the grid share it here: the stream runs at
// the highest rate any viewer asked for, in H.264 only when every viewer decodes it (the grid's
// thumbnails stay JPEG), and stops with the last viewer. H.264 packets, the device pointer and the
// device clipboard ride the same stream.

/** Device page Screen tab on JPEG (ADR-0074 §2). */
export const SCREEN_FPS = 15;
/** Device page Screen tab on H.264 (ADR-0076 §1). */
export const SCREEN_VIDEO_FPS = 30;
/** Hosts up to v0.12.6 refuse a live.start above this. */
export const LEGACY_MAX_FPS = 4;
/** Grid thumbnails: one frame every 2 s (spec 45.2). */
export const GRID_FPS = 0.5;

/** What one viewer wants from a device's stream. */
export interface LiveWant {
  fps: number;
  /** Codecs this viewer decodes; absent = JPEG. */
  codecs?: LiveCodec[];
  /** Draw the device pointer in the app. */
  cursor?: boolean;
  /** Receive the device clipboard. */
  clipboard?: boolean;
  /** Display of a multi-display device. */
  display?: string;
}

/** The device pointer (`remote_devices.live.cursor`), its image kept across position updates. */
export interface LiveCursor {
  x: number;
  y: number;
  visible: boolean;
  /** PNG data URI of the shape, with its size and hotspot in device pixels. */
  image: { uri: string; width: number; height: number; hotX: number; hotY: number } | null;
}

export interface LiveViewer {
  onFrame: (frame: RemoteDeviceLiveFrame) => void;
  onError: (message: string) => void;
  onVideo?: (packet: VideoPacket, frame: RemoteDeviceLiveFrame) => void;
  onCursor?: (cursor: LiveCursor) => void;
  onClipboard?: (text: string) => void;
  /** The stream (re)started on this codec, or switched to it mid-stream. */
  onCodec?: (codec: LiveCodec) => void;
}

interface Stream {
  viewers: Map<number, { want: LiveWant; viewer: LiveViewer }>;
  /** The request last sent (JSON), so a viewer change only restarts when the request changes. */
  asked: string;
  fps: number;
  codec: LiveCodec | null;
  last: RemoteDeviceLiveFrame | null;
  cursor: LiveCursor | null;
  cursorImages: Map<string, NonNullable<LiveCursor["image"]>>;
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

interface VideoPush {
  key: string;
  streamId: string;
  seq: number;
  keyframe: boolean;
  tsUs: number;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  codecString?: string;
  dataBase64: string;
  capturedAtMs?: number;
  stats?: RemoteDeviceLiveFrame["stats"];
}

interface CursorPush {
  key: string;
  x: number;
  y: number;
  visible: boolean;
  shapeId?: string;
  width?: number;
  height?: number;
  hotX?: number;
  hotY?: number;
  scale?: number;
  imagePngBase64?: string;
}

function setCodec(stream: Stream, codec: LiveCodec): void {
  if (stream.codec === codec) return;
  stream.codec = codec;
  for (const { viewer } of stream.viewers.values()) viewer.onCodec?.(codec);
}

function onVideoPush(stream: Stream, push: VideoPush): void {
  // The frame-shaped part (size, stats) keeps the rest of the page — badge, input mapping — the
  // same for both codecs.
  const frame: RemoteDeviceLiveFrame = {
    key: push.key,
    streamId: push.streamId,
    seq: push.seq,
    width: push.width,
    height: push.height,
    sourceWidth: push.sourceWidth,
    sourceHeight: push.sourceHeight,
    jpegBase64: "",
    ...(push.capturedAtMs !== undefined ? { capturedAtMs: push.capturedAtMs } : {}),
    ...(push.stats ? { stats: push.stats } : {}),
  };
  const packet: VideoPacket = {
    seq: push.seq,
    tsUs: push.tsUs,
    keyframe: push.keyframe,
    data: decodeBase64(push.dataBase64),
    width: push.width,
    height: push.height,
    ...(push.codecString ? { codecString: push.codecString } : {}),
    ...(push.capturedAtMs !== undefined ? { capturedAtMs: push.capturedAtMs } : {}),
  };
  setCodec(stream, "h264");
  stream.last = frame;
  for (const { viewer } of stream.viewers.values()) viewer.onVideo?.(packet, frame);
}

function onCursorPush(stream: Stream, push: CursorPush): void {
  const scale = push.scale ?? 1;
  if (push.imagePngBase64 && push.shapeId)
    stream.cursorImages.set(push.shapeId, {
      uri: `data:image/png;base64,${push.imagePngBase64}`,
      width: (push.width ?? 0) / scale,
      height: (push.height ?? 0) / scale,
      hotX: (push.hotX ?? 0) / scale,
      hotY: (push.hotY ?? 0) / scale,
    });
  const image = push.shapeId
    ? (stream.cursorImages.get(push.shapeId) ?? stream.cursor?.image ?? null)
    : (stream.cursor?.image ?? null);
  stream.cursor = { x: push.x, y: push.y, visible: push.visible, image };
  for (const { viewer } of stream.viewers.values()) viewer.onCursor?.(stream.cursor);
}

function hubFor(api: RemoteDevicesApi): LiveHub {
  let hub = hubs.get(api);
  if (hub) return hub;
  const streams = new Map<string, Stream>();
  const stopPush = api.subscribe((message) => {
    const key = (message.payload as { key?: string } | null)?.key;
    const stream = key ? streams.get(key) : undefined;
    if (!stream) return;
    switch (message.type) {
      case "remote_devices.live.frame": {
        const frame = message.payload as RemoteDeviceLiveFrame;
        // A device whose encoder failed goes on with JPEG in the same stream.
        setCodec(stream, "jpeg");
        stream.last = frame;
        stream.aliveAtMs = Date.now();
        for (const { viewer } of stream.viewers.values()) viewer.onFrame(frame);
        return;
      }
      case "remote_devices.live.video":
        stream.aliveAtMs = Date.now();
        onVideoPush(stream, message.payload as VideoPush);
        return;
      case "remote_devices.live.cursor":
        onCursorPush(stream, message.payload as CursorPush);
        return;
      case "remote_devices.clipboard.changed": {
        const text = (message.payload as { text?: string }).text;
        if (text === undefined) return;
        for (const { viewer, want } of stream.viewers.values())
          if (want.clipboard) viewer.onClipboard?.(text);
        return;
      }
      default:
        return;
    }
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
    for (const [streamKey, stream] of hub.streams) {
      if (stream.fps > 0 && now - stream.aliveAtMs > staleAfterMs(stream.fps)) {
        stream.asked = "";
        start(api, streamKey, stream);
      }
    }
  }, WATCHDOG_MS);
}

/** The rate to ask a host for: older hosts take at most 4 fps. */
export function hostFps(fps: number, supportsLive15: boolean): number {
  return supportsLive15 ? fps : Math.min(fps, LEGACY_MAX_FPS);
}

/**
 * The `live.start` params for every viewer of a stream: the highest rate, H.264 only when every
 * viewer decodes it, the pointer/clipboard when any viewer wants them. Hosts without
 * `remoteDevicesVideo` get the JPEG request they know.
 */
export function liveStartParams(
  key: string,
  wants: LiveWant[],
  host: { live15: boolean; video: boolean },
): {
  key: string;
  maxFps: number;
  codecs?: LiveCodec[];
  cursor?: boolean;
  clipboard?: boolean;
  display?: string;
} {
  const fps = Math.max(0, ...wants.map((want) => want.fps));
  if (!host.video) return { key, maxFps: hostFps(fps, host.live15) };
  const h264 = wants.length > 0 && wants.every((want) => want.codecs?.includes("h264"));
  let display: string | undefined;
  for (const want of wants) if (want.display) display = want.display;
  return {
    key,
    maxFps: fps,
    codecs: h264 ? ["h264", "jpeg"] : ["jpeg"],
    ...(wants.some((want) => want.cursor) ? { cursor: true } : {}),
    ...(wants.some((want) => want.clipboard) ? { clipboard: true } : {}),
    ...(display ? { display } : {}),
  };
}

function start(api: RemoteDevicesApi, key: string, stream: Stream): void {
  const wants = [...stream.viewers.values()].map((entry) => entry.want);
  const features = api.client.getLastServerInfoMessage()?.features;
  // COMPAT(remoteDevicesLive15): added in v0.12.7, remove the gate after 2027-06-01.
  // COMPAT(remoteDevicesVideo): added in v0.12.7, remove the gate after 2027-06-01.
  const params = liveStartParams(key, wants, {
    live15: features?.remoteDevicesLive15 === true,
    video: features?.remoteDevicesVideo === true,
  });
  const asked = JSON.stringify(params);
  if (asked === stream.asked) return;
  stream.asked = asked;
  stream.fps = params.maxFps;
  stream.aliveAtMs = Date.now();
  void api
    .call("remote_devices.live.start.request", params)
    .then((response) => {
      if (stream.asked === asked) setCodec(stream, response.codec === "h264" ? "h264" : "jpeg");
      return response;
    })
    .catch((error: unknown) => {
      stream.asked = "";
      stream.fps = 0;
      for (const { viewer } of stream.viewers.values()) viewer.onError(errorMessage(error));
    });
}

export interface LiveWatch {
  (): void;
  /** Changes what this viewer wants; the stream retunes only when the request changes. */
  update: (want: LiveWant) => void;
}

/** Starts (or joins) the live stream of `key`. Returns the release function. */
export function watchDevice(
  api: RemoteDevicesApi,
  key: string,
  want: LiveWant,
  viewer: LiveViewer,
): LiveWatch {
  const hub = hubFor(api);
  let stream = hub.streams.get(key);
  if (!stream) {
    stream = {
      viewers: new Map(),
      asked: "",
      fps: 0,
      codec: null,
      last: null,
      cursor: null,
      cursorImages: new Map(),
      aliveAtMs: 0,
    };
    hub.streams.set(key, stream);
  }
  const id = nextViewer++;
  stream.viewers.set(id, { want, viewer });
  if (stream.last && stream.codec === "jpeg") viewer.onFrame(stream.last);
  if (stream.codec) viewer.onCodec?.(stream.codec);
  if (stream.cursor) viewer.onCursor?.(stream.cursor);
  start(api, key, stream);
  ensureWatchdog(api, hub);
  const held = stream;
  const release = () => {
    held.viewers.delete(id);
    if (held.viewers.size > 0) {
      start(api, key, held);
      return;
    }
    hub.streams.delete(key);
    void api.call("remote_devices.live.stop.request", { key }).catch(() => {});
  };
  return Object.assign(release, {
    update: (next: LiveWant) => {
      const entry = held.viewers.get(id);
      if (!entry) return;
      entry.want = next;
      start(api, key, held);
    },
  });
}

export interface LiveState {
  frame: RemoteDeviceLiveFrame | null;
  error: string | null;
}

/** The latest JPEG frame of `key` while `active` (grid thumbnails); null `api` or key → nothing. */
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
      { fps: fpsRef.current },
      {
        onFrame: (frame) => setState({ frame, error: null }),
        onError: (error) => setState((current) => ({ ...current, error })),
      },
    );
  }, [active, api, key]);
  return state;
}

/** Frames that arrived within `windowMs` before `now`; drops older ones from `arrivals` in place. */
export function countRecent(arrivals: number[], now: number, windowMs = 1_000): number {
  while (arrivals.length > 0 && now - arrivals[0]! > windowMs) arrivals.shift();
  return arrivals.length;
}

/** Frames per second a still screen still sends (H.264 keeps one a second). */
export const IDLE_MAX_FPS = 1;

export interface LiveRateView {
  /** Frames the viewer received in the last second. */
  fps: number;
  /** Device ↔ host round trip the device measured, when it reports one. */
  rttMs: number | null;
}

/**
 * What the corner badge says. A still screen sends nothing (JPEG) or one tiny frame a second
 * (H.264), so a second with at most one frame is "Idle", not "0 fps" / "1 fps".
 */
export function liveRateLabel(
  rate: LiveRateView,
): { kind: "idle" } | { kind: "fps"; fps: number; rttMs: number | null } {
  return rate.fps <= IDLE_MAX_FPS
    ? { kind: "idle" }
    : { kind: "fps", fps: rate.fps, rttMs: rate.rttMs };
}

/** Received frame rate (updated every second, so it falls to 0 when frames stop) and latency. */
export function useLiveRate(frame: RemoteDeviceLiveFrame | null): LiveRateView {
  const arrivals = useRef<number[]>([]);
  const [fps, setFps] = useState(0);
  const seq = frame ? `${frame.streamId}:${frame.seq}` : null;
  useEffect(() => {
    if (!seq) return;
    arrivals.current.push(Date.now());
    setFps(countRecent(arrivals.current, Date.now()));
  }, [seq]);
  useEffect(() => {
    const timer = setInterval(() => setFps(countRecent(arrivals.current, Date.now())), 1_000);
    return () => clearInterval(timer);
  }, []);
  const rtt = frame?.stats?.rttMs;
  return { fps, rttMs: typeof rtt === "number" ? rtt : null };
}

export function frameUri(frame: RemoteDeviceLiveFrame): string {
  return `data:image/jpeg;base64,${frame.jpegBase64}`;
}
