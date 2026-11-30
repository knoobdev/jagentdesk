import { forwardRef } from "react";
import type { VideoPacket } from "./video";

// The H.264 surface contract (ADR-0076 §1). Electron and browsers decode with WebCodecs
// (`video-surface.web.tsx`). The native app has no WebCodecs of its own; until its WebView decoder
// lands it reports no support and the live view stays on JPEG (docs/remote-devices.md).

export interface VideoSurfaceHandle {
  push(packet: VideoPacket): void;
  /** Forget the stream: the next packet must be a keyframe. */
  reset(): void;
  /** Packets the decoder side dropped since the last call (for `live.feedback`). */
  takeDropped(): number;
  /** PNG data URL of the last drawn frame (tests, screenshots); null when nothing drew. */
  snapshot(): string | null;
}

export interface VideoSurfaceProps {
  /** `contain` fills the stage; a size draws at that many layout pixels (100 % zoom). */
  fit: "contain" | { width: number; height: number };
  onKeyframeNeeded(reason: string): void;
  onRendered(info: { decodeMs: number; capturedAtMs?: number }): void;
  /** This platform or this stream's profile cannot be decoded: fall back to JPEG. */
  onUnsupported(reason: string): void;
  testID?: string;
}

export function videoDecodeSupport(): Promise<boolean> {
  return Promise.resolve(false);
}

export const VideoSurface = forwardRef<VideoSurfaceHandle, VideoSurfaceProps>(
  function VideoSurface() {
    return null;
  },
);
