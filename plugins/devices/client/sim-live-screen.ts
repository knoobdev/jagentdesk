import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import type { SimDevice, SimScreenSource } from "@jagentdesk/protocol/simulator/rpc-schemas";
import {
  bytesToBase64,
  frameLatencyMs,
  videoDecodeSupport,
  VideoStats,
  useSurfaceInView,
  type LiveBadge,
  type LiveCodec,
  type VideoSurfaceHandle,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { DRIVE_LIVE_FPS, DRIVE_MAX_DIM, DRIVE_POLL_MS, isDeviceLive } from "./sim-phone";

// The open device's live view (ADR-0080): H.264 straight from the phone into the Remote devices
// viewer when this app decodes it (WebCodecs on desktop/web, the WebView decoder on phones) and
// the source is H.264 (Android scrcpy); JPEG frames otherwise (iPhone WDA MJPEG, screenshots, a
// client without a decoder). Up to 30 fps; the corner badge's numbers; the screenshot poll when
// the daemon cannot stream at all.

const STATS_INTERVAL_MS = 1_000;
// The screenshot service tops out near 6 fps (ios-screen.ts); more than this is WDA's MJPEG.
const SMOOTH_FPS = 8;

export interface DriveScreen {
  /** "h264" once video plays, "jpeg" for frames, null before anything arrived. */
  codec: LiveCodec | null;
  /** The latest JPEG frame (JPEG path only). */
  jpeg: { uri: string } | null;
  /** Width / height of the picture, once known. */
  aspect: number | null;
  /** Something to show: a JPEG frame or a decoded video size. */
  ready: boolean;
  /** Mount the video surface (an H.264 stream was asked for). */
  video: boolean;
  mode: "live" | "poll" | "off";
  /** iPhone on the screenshot service (no WebDriverAgent yet): show the Preview label. */
  preview: boolean;
  badge: LiveBadge;
  surface: RefObject<VideoSurfaceHandle | null>;
  onKeyframeNeeded: (reason: string) => void;
  onRendered: (info: { decodeMs: number; capturedAtMs?: number }) => void;
  onUnsupported: (reason: string) => void;
}

const IDLE_BADGE: LiveBadge = { fps: 0, latencyMs: null, mbps: null, codec: "jpeg" };

function randomScreenId(): string {
  return `screen-${Math.random().toString(36).slice(2)}`;
}

/** Capture (daemon clock) → now; null when the clocks disagree (another machine). */
function receiveLatency(capturedAtMs: number): number | null {
  const latency = Date.now() - capturedAtMs;
  return latency >= 0 && latency < 10_000 ? latency : null;
}

// oxlint-disable-next-line max-lines-per-function -- one stream: subscription, two codecs, stats
export function useDriveScreen(client: DaemonClient | null, device: SimDevice): DriveScreen {
  const [decodes, setDecodes] = useState<boolean | null>(null);
  const [fellBack, setFellBack] = useState(false);
  const [codec, setCodec] = useState<LiveCodec | null>(null);
  const [jpeg, setJpeg] = useState<{ uri: string } | null>(null);
  const [aspect, setAspect] = useState<number | null>(null);
  const [source, setSource] = useState<SimScreenSource | null>(null);
  const [mode, setMode] = useState<DriveScreen["mode"]>("off");
  const [badge, setBadge] = useState<LiveBadge>(IDLE_BADGE);
  const surface = useRef<VideoSurfaceHandle | null>(null);
  const stats = useMemo(() => new VideoStats(), []);
  const codecRef = useRef<LiveCodec | null>(null);
  const subscriptionRef = useRef<string | null>(null);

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

  // Spec 47.1: the live view stops while the screen is off view or the window hidden.
  const inView = useSurfaceInView();
  const live = isDeviceLive(device) && inView;
  const udid = device.udid;
  // Only Android sources are H.264; an iPhone's stream is JPEG whatever the client decodes.
  const video = decodes === true && !fellBack && device.platform === "android";
  const known = decodes !== null;

  useEffect(() => {
    setCodec(null);
    codecRef.current = null;
    setJpeg(null);
    setAspect(null);
    setSource(null);
    setMode("off");
    if (!client || !live || !known) return undefined;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const subscriptionId = randomScreenId();
    subscriptionRef.current = subscriptionId;
    const switchCodec = (next: LiveCodec) => {
      if (codecRef.current === next) return;
      if (codecRef.current === "h264") surface.current?.reset();
      codecRef.current = next;
      setCodec(next);
    };
    const offFrame = client.onSimulatorScreenFrame(subscriptionId, (frame) => {
      if (cancelled) return;
      const now = Date.now();
      stats.received(frame.jpeg.byteLength, now);
      stats.renderedFrame(now, 0, receiveLatency(frame.timestamp_ms));
      switchCodec("jpeg");
      setMode("live");
      setAspect(frame.width / frame.height);
      setJpeg({ uri: `data:image/jpeg;base64,${bytesToBase64(frame.jpeg)}` });
    });
    const offVideo = client.onSimulatorScreenVideo(subscriptionId, (frame) => {
      if (cancelled) return;
      stats.received(frame.data.byteLength, Date.now());
      switchCodec("h264");
      setMode("live");
      const next = frame.width / frame.height;
      setAspect((current) => (current === next ? current : next));
      surface.current?.push({
        seq: frame.seq,
        tsUs: frame.pts_us,
        keyframe: frame.keyframe,
        data: frame.data,
        width: frame.width,
        height: frame.height,
        capturedAtMs: frame.timestamp_ms,
      });
    });
    const poll = async () => {
      try {
        const res = await client.simulatorScreenshot({
          udid,
          format: "jpeg",
          maxDim: DRIVE_MAX_DIM,
        });
        const data = res.imageBase64 || res.pngBase64;
        if (!cancelled && data) {
          switchCodec("jpeg");
          setMode("poll");
          if (res.width && res.height) setAspect(res.width / res.height);
          setJpeg({ uri: `data:${res.mimeType ?? "image/jpeg"};base64,${data}` });
        }
      } catch {
        /* transient — next tick retries */
      }
      if (!cancelled) timer = setTimeout(() => void poll(), DRIVE_POLL_MS);
    };
    void client
      .simulatorScreenSubscribe({
        subscriptionId,
        udid,
        maxFps: DRIVE_LIVE_FPS,
        codecs: video ? ["h264", "jpeg"] : ["jpeg"],
      })
      .then((res) => {
        if (cancelled) return undefined;
        if (res.error) void poll();
        else setSource(res.source);
        return undefined;
      })
      .catch(() => {
        if (!cancelled) void poll();
      });
    return () => {
      cancelled = true;
      offFrame();
      offVideo();
      if (timer) clearTimeout(timer);
      if (subscriptionRef.current === subscriptionId) subscriptionRef.current = null;
      client.simulatorScreenUnsubscribe({ subscriptionId });
    };
  }, [client, known, live, stats, udid, video]);

  // The corner badge, once a second (ADR-0080 §4: fps · ms · H.264|JPEG).
  useEffect(() => {
    if (!live) return undefined;
    const interval = setInterval(() => {
      const snapshot = stats.snapshot(Date.now());
      setBadge({
        fps: snapshot.fps,
        latencyMs: snapshot.latencyMs,
        mbps: null,
        codec: codecRef.current ?? "jpeg",
      });
    }, STATS_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [live, stats]);

  // A screenshot-backed iPhone switches to WDA's MJPEG in place once touch is on; past the
  // screenshot service's rate the stream is smooth.
  useEffect(() => {
    if (source === "screencap" && codec === "jpeg" && badge.fps >= SMOOTH_FPS)
      setSource("wda-mjpeg");
  }, [badge.fps, codec, source]);

  const onKeyframeNeeded = useCallback(
    (reason: string) => {
      const subscriptionId = subscriptionRef.current;
      if (!client || !subscriptionId) return;
      void client.simulatorScreenRequestKeyframe({ subscriptionId, reason }).catch(() => {});
    },
    [client],
  );
  const onRendered = useCallback(
    (info: { decodeMs: number; capturedAtMs?: number }) => {
      const latency = frameLatencyMs({
        nowMs: Date.now(),
        ...(info.capturedAtMs !== undefined ? { capturedAtMs: info.capturedAtMs } : {}),
        decodeMs: info.decodeMs,
      });
      // The daemon stamps its own clock: on another machine the difference means nothing.
      stats.renderedFrame(
        Date.now(),
        info.decodeMs,
        latency !== null && latency < 10_000 ? latency : null,
      );
    },
    [stats],
  );
  const onUnsupported = useCallback(() => setFellBack(true), []);

  const ready = codec === "h264" ? aspect !== null : jpeg !== null;
  const preview = device.platform === "ios" && mode === "live" && source === "screencap";
  return {
    codec,
    jpeg,
    aspect,
    ready,
    video,
    mode,
    preview,
    badge,
    surface,
    onKeyframeNeeded,
    onRendered,
    onUnsupported,
  };
}
