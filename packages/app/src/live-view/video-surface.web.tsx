import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from "react";
import { avcCodecString } from "./h264";
import { VideoGate, type VideoPacket } from "./video";
import type { VideoSurfaceHandle, VideoSurfaceProps } from "./video-surface";

export type { VideoSurfaceHandle, VideoSurfaceProps } from "./video-surface";

// H.264 live view on Electron and browsers (ADR-0076 §1): WebCodecs VideoDecoder in low-latency
// mode, each decoded frame drawn onto a canvas as soon as the decoder hands it out (no frame queue,
// no <video> element buffering). Annex-B goes in as is: without `description` WebCodecs expects
// start codes and in-band SPS/PPS, which the device sends before every IDR.

/** A codec string every H.264 decoder takes (constrained baseline, level 3.1). */
const PROBE_CODEC = "avc1.42E01F";
let support: Promise<boolean> | null = null;

/** Whether this browser decodes H.264 with WebCodecs (cached). */
export function videoDecodeSupport(): Promise<boolean> {
  support ??= (async () => {
    if (typeof VideoDecoder !== "function" || typeof EncodedVideoChunk !== "function") return false;
    try {
      const result = await VideoDecoder.isConfigSupported({
        codec: PROBE_CODEC,
        optimizeForLatency: true,
      });
      return result.supported === true;
    } catch {
      return false;
    }
  })();
  return support;
}

export const VideoSurface = forwardRef<VideoSurfaceHandle, VideoSurfaceProps>(function VideoSurface(
  { fit, onKeyframeNeeded, onRendered, onUnsupported, testID },
  ref,
) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const latest = useRef({ onKeyframeNeeded, onRendered, onUnsupported });
  latest.current = { onKeyframeNeeded, onRendered, onUnsupported };

  const engine = useMemo(() => {
    const started = new Map<number, { atMs: number; capturedAtMs?: number }>();
    let decoder: VideoDecoder | null = null;
    let closed = false;
    const gate = new VideoGate({
      requestKeyframe: (reason) => latest.current.onKeyframeNeeded(reason),
      now: () => performance.now(),
      codecOf: (packet) => avcCodecString(packet.data),
    });
    const draw = (frame: VideoFrame) => {
      const canvas = canvasRef.current;
      const info = started.get(frame.timestamp);
      started.delete(frame.timestamp);
      if (canvas) {
        if (canvas.width !== frame.displayWidth) canvas.width = frame.displayWidth;
        if (canvas.height !== frame.displayHeight) canvas.height = frame.displayHeight;
        canvas.getContext("2d")?.drawImage(frame, 0, 0);
      }
      frame.close();
      latest.current.onRendered({
        decodeMs: info ? performance.now() - info.atMs : 0,
        ...(info?.capturedAtMs !== undefined ? { capturedAtMs: info.capturedAtMs } : {}),
      });
    };
    const create = () => {
      decoder = new VideoDecoder({
        output: draw,
        error: () => {
          // The decoder is closed now; the next keyframe configures a new one.
          decoder = null;
          started.clear();
          if (!closed) gate.decodeFailed();
        },
      });
      return decoder;
    };
    const checkSupported = async (codec: string) => {
      const config: VideoDecoderConfig = {
        codec,
        optimizeForLatency: true,
        hardwareAcceleration: "no-preference",
      };
      const result = await VideoDecoder.isConfigSupported(config).catch(() => null);
      if (!closed && !result?.supported) latest.current.onUnsupported(`H.264 ${codec}`);
    };
    return {
      push(packet: VideoPacket) {
        if (closed) return;
        const decision = gate.accept(packet, decoder?.decodeQueueSize ?? 0);
        if (decision.kind === "drop") return;
        try {
          if (decision.kind === "configure") {
            const active = decoder && decoder.state !== "closed" ? decoder : create();
            active.configure({
              codec: decision.codec,
              optimizeForLatency: true,
              hardwareAcceleration: "no-preference",
            });
            // A decoder that cannot do this profile errors asynchronously; check once so the view
            // falls back to JPEG instead of asking for keyframes forever.
            void checkSupported(decision.codec);
          }
          if (!decoder || decoder.state !== "configured") return;
          started.set(packet.tsUs, {
            atMs: performance.now(),
            ...(packet.capturedAtMs !== undefined ? { capturedAtMs: packet.capturedAtMs } : {}),
          });
          if (started.size > 64) started.delete(started.keys().next().value!);
          decoder.decode(
            new EncodedVideoChunk({
              type: packet.keyframe ? "key" : "delta",
              timestamp: packet.tsUs,
              data: packet.data,
            }),
          );
        } catch {
          gate.decodeFailed();
        }
      },
      reset() {
        gate.reset();
        started.clear();
        if (decoder && decoder.state !== "closed") decoder.reset();
      },
      takeDropped: () => gate.takeDropped(),
      close() {
        closed = true;
        if (decoder && decoder.state !== "closed") decoder.close();
        decoder = null;
      },
    };
  }, []);

  useEffect(() => () => engine.close(), [engine]);
  useImperativeHandle(
    ref,
    () => ({
      push: engine.push,
      reset: engine.reset,
      takeDropped: engine.takeDropped,
      snapshot: () => canvasRef.current?.toDataURL("image/png") ?? null,
    }),
    [engine],
  );

  const fitWidth = fit === "contain" ? null : fit.width;
  const fitHeight = fit === "contain" ? null : fit.height;
  const style = useMemo<React.CSSProperties>(
    () =>
      fitWidth === null || fitHeight === null
        ? { width: "100%", height: "100%", objectFit: "contain", display: "block" }
        : { width: fitWidth, height: fitHeight, display: "block", flexShrink: 0 },
    [fitHeight, fitWidth],
  );
  return <canvas ref={canvasRef} style={style} data-testid={testID} />;
});
