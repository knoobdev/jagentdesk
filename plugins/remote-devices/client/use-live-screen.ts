import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { RemoteDevicesApi } from "./api";
import {
  SCREEN_FPS,
  SCREEN_VIDEO_FPS,
  watchDevice,
  type LiveCursor,
  type LiveWant,
  type LiveWatch,
} from "./live";
import type { RemoteDeviceLiveFrame, RemoteDeviceView } from "./types";
import {
  frameLatencyMs,
  videoDecodeSupport,
  VideoStats,
  useSurfaceInView,
  type LiveBadge,
  type LiveCodec,
  type VideoSurfaceHandle,
} from "../../../packages/app/src/plugins/builtin/host-api";

// The device page's live view state (ADR-0076): asks for H.264 when this app decodes it (else, or
// after a decoder gives up, JPEG), feeds video packets straight to the surface without React state,
// keeps the corner badge's numbers, sends the device's rate control its feedback once a second,
// and syncs the clipboard when the person turned that on.

const STATS_INTERVAL_MS = 1_000;

/** The device pointer, outside React state: it moves up to 60 times a second. */
export class CursorStore {
  private value: LiveCursor | null = null;
  private readonly listeners = new Set<() => void>();
  set(value: LiveCursor | null): void {
    this.value = value;
    for (const listener of this.listeners) listener();
  }
  get = (): LiveCursor | null => this.value;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
}

export function useCursor(store: CursorStore): LiveCursor | null {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

export interface LiveScreenState {
  frame: RemoteDeviceLiveFrame | null;
  codec: LiveCodec | null;
  error: string | null;
  badge: LiveBadge;
  surface: React.RefObject<VideoSurfaceHandle | null>;
  cursor: CursorStore;
  /** For the surface's callbacks. */
  onKeyframeNeeded: (reason: string) => void;
  onRendered: (info: { decodeMs: number; capturedAtMs?: number }) => void;
  onUnsupported: (reason: string) => void;
}

/** Same size and stream → the same frame object, so the stage does not re-render per packet. */
function sameShape(a: RemoteDeviceLiveFrame | null, b: RemoteDeviceLiveFrame): boolean {
  return (
    a !== null &&
    a.key === b.key &&
    a.sourceWidth === b.sourceWidth &&
    a.sourceHeight === b.sourceHeight &&
    a.width === b.width &&
    a.height === b.height
  );
}

// oxlint-disable-next-line max-lines-per-function -- one stream's state and side channels
export function useLiveScreen(input: {
  api: RemoteDevicesApi | null;
  device: RemoteDeviceView;
  active: boolean;
  clipboard: boolean;
  display: string | undefined;
  /** The device clipboard changed (clipboard sync on). */
  onDeviceClipboard: (text: string) => void;
}): LiveScreenState {
  const { api, device, active, clipboard, display } = input;
  const [decodes, setDecodes] = useState<boolean | null>(null);
  const [fellBack, setFellBack] = useState(false);
  const [frame, setFrame] = useState<RemoteDeviceLiveFrame | null>(null);
  const [codec, setCodec] = useState<LiveCodec | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [badge, setBadge] = useState<LiveBadge>({
    fps: 0,
    latencyMs: null,
    mbps: null,
    codec: "jpeg",
  });
  const surface = useRef<VideoSurfaceHandle | null>(null);
  const cursor = useMemo(() => new CursorStore(), []);
  const stats = useMemo(() => new VideoStats(), []);
  const latestFrame = useRef<RemoteDeviceLiveFrame | null>(null);
  const appRttMs = useRef<number | null>(null);
  const codecRef = useRef<LiveCodec | null>(null);
  const watch = useRef<LiveWatch | null>(null);
  const onDeviceClipboard = useRef(input.onDeviceClipboard);
  onDeviceClipboard.current = input.onDeviceClipboard;

  useEffect(() => {
    let cancelled = false;
    void videoDecodeSupport().then((supported) => {
      if (!cancelled) setDecodes(supported);
      return supported;
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const features = device.features;
  const canClipboard = features?.clipboardText === true && device.policy.allowClipboard === true;
  const h264 = decodes === true && !fellBack;
  const want = useMemo<LiveWant>(
    () => ({
      fps: h264 ? SCREEN_VIDEO_FPS : SCREEN_FPS,
      codecs: h264 ? ["h264", "jpeg"] : ["jpeg"],
      ...(features?.cursor ? { cursor: true } : {}),
      ...(clipboard && canClipboard ? { clipboard: true } : {}),
      ...(display ? { display } : {}),
    }),
    [canClipboard, clipboard, display, features?.cursor, h264],
  );
  const wantRef = useRef(want);
  wantRef.current = want;

  const latencyOf = useCallback((capturedAtMs: number | undefined, decodeMs: number) => {
    const deviceStats = latestFrame.current?.stats;
    const encodeMs = deviceStats?.encodeMs ?? deviceStats?.captureMs;
    return frameLatencyMs({
      nowMs: Date.now(),
      ...(capturedAtMs !== undefined ? { capturedAtMs } : {}),
      ...(encodeMs !== undefined ? { encodeMs } : {}),
      ...(deviceStats?.rttMs !== undefined ? { deviceRttMs: deviceStats.rttMs } : {}),
      appRttMs: appRttMs.current,
      decodeMs,
    });
  }, []);

  const key = device.key;
  // Spec 47.1: the live view stops while the screen is off view or the window hidden.
  const inView = useSurfaceInView();
  const ready = active && inView && device.online && decodes !== null && api !== null;
  useEffect(() => {
    if (!ready || !api) return undefined;
    const accept = (next: RemoteDeviceLiveFrame) => {
      latestFrame.current = next;
      setFrame((current) => (sameShape(current, next) ? current : next));
    };
    const stop = watchDevice(api, key, wantRef.current, {
      onFrame: (next) => {
        stats.received(Math.floor((next.jpegBase64.length * 3) / 4), Date.now());
        stats.renderedFrame(Date.now(), 0, latencyOf(next.capturedAtMs, 0));
        latestFrame.current = next;
        setFrame(next);
        setError(null);
      },
      onVideo: (packet, next) => {
        stats.received(packet.data.length, Date.now());
        accept(next);
        surface.current?.push(packet);
      },
      onCodec: (next) => {
        if (codecRef.current === "h264" && next !== "h264") surface.current?.reset();
        codecRef.current = next;
        setCodec(next);
      },
      onCursor: (next) => cursor.set(next),
      onClipboard: (text) => onDeviceClipboard.current(text),
      onError: setError,
    });
    watch.current = stop;
    return () => {
      watch.current = null;
      stop();
      cursor.set(null);
    };
  }, [api, cursor, key, latencyOf, ready, stats]);

  useEffect(() => {
    watch.current?.update(want);
  }, [want]);

  // Badge once a second; feedback for the device's rate control while H.264 plays.
  useEffect(() => {
    if (!ready || !api) return undefined;
    const timer = setInterval(() => {
      const now = Date.now();
      const snapshot = stats.snapshot(now);
      const current = codecRef.current ?? "jpeg";
      setBadge({
        fps: snapshot.fps,
        latencyMs: snapshot.latencyMs,
        mbps: snapshot.kbps > 0 ? snapshot.kbps / 1000 : null,
        codec: current,
      });
      if (current !== "h264") return;
      const sentAt = now;
      void api
        .call("remote_devices.live.feedback.request", {
          key,
          fps: snapshot.fps,
          kbps: snapshot.kbps,
          dropped: surface.current?.takeDropped() ?? 0,
          ...(snapshot.decodeMs !== null ? { decodeMs: snapshot.decodeMs } : {}),
          ...(snapshot.latencyMs !== null ? { latencyMs: snapshot.latencyMs } : {}),
          ...(appRttMs.current !== null ? { rttMs: Math.round(appRttMs.current) } : {}),
        })
        .then(() => {
          const sample = Date.now() - sentAt;
          appRttMs.current =
            appRttMs.current === null ? sample : appRttMs.current * 0.7 + sample * 0.3;
          return sample;
        })
        .catch(() => {});
    }, STATS_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [api, key, ready, stats]);

  const onKeyframeNeeded = useCallback(
    (reason: string) => {
      void api?.call("remote_devices.live.keyframe.request", { key, reason }).catch(() => {});
    },
    [api, key],
  );
  const onRendered = useCallback(
    (info: { decodeMs: number; capturedAtMs?: number }) => {
      stats.renderedFrame(Date.now(), info.decodeMs, latencyOf(info.capturedAtMs, info.decodeMs));
    },
    [latencyOf, stats],
  );
  const onUnsupported = useCallback(() => setFellBack(true), []);

  return {
    frame,
    codec,
    error,
    badge,
    surface,
    cursor,
    onKeyframeNeeded,
    onRendered,
    onUnsupported,
  };
}
